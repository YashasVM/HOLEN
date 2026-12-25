package com.yashasvm.holen

import android.os.SystemClock
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.concurrent.atomic.AtomicBoolean
import okhttp3.Call
import okhttp3.Request
import okhttp3.Response

class DirectDownloader private constructor(
    private val responseOpener: ((String, Long?, ResumeState?) -> Response)?,
) {
    constructor() : this(null)

    private val cancelled = AtomicBoolean(false)

    @Volatile
    private var activeCall: Call? = null

    suspend fun download(
        job: DownloadJob,
        directory: File,
        isCancelled: () -> Boolean = { false },
        onProgress: suspend (TransferProgress) -> Unit,
    ): StagedDownload = withContext(Dispatchers.IO) {
        cancelled.set(false)
        if (isCancelled()) throw CancellationException("Download cancelled")
        preparePrivateDownloadDirectory(directory)
        // These names are deliberately not derived from the response. A hostile
        // Content-Disposition value must never collide with resumable state.
        val part = File(directory, PART_FILE_NAME)
        val validatorFile = File(directory, RESUME_VALIDATOR_FILE_NAME)
        var existing = part.takeIf(File::exists)?.length() ?: 0L
        var resumeState = if (existing > 0) readResumeState(validatorFile) else null
        if (existing > 0 && resumeState == null) {
            // Legacy or incomplete state cannot be resumed safely because a changed remote
            // object could otherwise be appended to stale bytes.
            clearResumeState(part)
            existing = 0
        }

        var connection = openResponse(
            job.sourceUrl,
            existing.takeIf { it > 0 },
            resumeState,
        )
        var attemptedResume = connection.request.header("Range") != null
        // A 416 + matching length does not prove the staged bytes are current or intact.
        // Restart instead of publishing the old .part without reading a response body.
        try {
            if (shouldRestartAfterResume(
                    existing,
                    attemptedResume,
                    connection.code,
                    connection.header("Content-Range"),
                    connection.body?.contentLength(),
                    resumeState?.validator,
                    connection.header("ETag"),
                    connection.header("Last-Modified"),
                )
            ) {
                clearResumeState(part)
                existing = 0
                resumeState = null
                // A full response can be reused when If-Range fails.
                if (connection.code != HttpURLConnection.HTTP_OK) {
                    connection.close()
                    connection = openResponse(job.sourceUrl, null, null)
                    attemptedResume = false
                }
            }

            val responseCode = connection.code
            if (!isAcceptedTransferResponse(attemptedResume, responseCode)) {
                throw DirectHttpException(responseCode, connection.header("Retry-After"))
            }
            val total = totalLength(connection, existing)
            val disposition = connection.header("Content-Disposition")
            val type = connection.header("Content-Type")?.substringBefore(';')?.trim()?.lowercase()
            if ((type == "text/html" || type == "application/xhtml+xml") &&
                !SourceAnalyzer.isDirectFile(disposition, type)
            ) {
                throw IllegalStateException("The server returned a web page instead of the file. Try a fresh download link.")
            }
            val suggested = fileNameFromDisposition(disposition)
                ?: URI(connection.request.url.toString()).path.substringAfterLast('/').ifBlank { job.title }
            val fileName = completionFileName(suggested)
            val mimeType = OutputStore.mimeTypeFor(fileName, type)
            var downloaded = existing
            var lastBytes = existing
            var lastWrite = SystemClock.elapsedRealtime()

            // A valid If-Range response may omit validators. Keep the original
            // metadata intact across repeated interruptions.
            if (resumeState == null) {
                val state = createResumeState(
                    connection.request.url.toString(),
                    connection.header("ETag"),
                    connection.header("Last-Modified"),
                    connection.header("Date"),
                )
                if (state != null) {
                    try {
                        validatorFile.writeText(encodeResumeState(state))
                    } catch (error: IOException) {
                        throw StorageException("Could not save download resume state.", error)
                    }
                } else {
                    clearResumeState(validatorFile)
                }
            }
            requireNotNull(connection.body).byteStream().use { input ->
                StorageFileOutput.open(part, existing > 0).use { output ->
                    val buffer = ByteArray(COPY_BUFFER_SIZE)
                    // OkHttp often returns a single 8 KiB segment per read. Combine
                    // segments into larger disk writes, flushing before reporting progress.
                    var pending = 0
                    val context = currentCoroutineContext()
                    while (true) {
                        context.ensureActive()
                        if (cancelled.get() || isCancelled()) {
                            throw CancellationException("Download cancelled")
                        }
                        val read = try {
                            input.read(buffer, pending, buffer.size - pending)
                        } catch (error: IOException) {
                            if (pending > 0) output.write(buffer, 0, pending)
                            throw error
                        }
                        if (read > 0) pending += read
                        val now = SystemClock.elapsedRealtime()
                        if (read >= 0 && pending < buffer.size && now - lastWrite < 1_000) continue
                        if (pending > 0) {
                            output.write(buffer, 0, pending)
                            downloaded += pending
                            pending = 0
                        }
                        if (read < 0) break
                        if (now - lastWrite >= 1_000) {
                            val speed = ((downloaded - lastBytes) * 1_000L / (now - lastWrite))
                                .coerceAtLeast(0)
                            val remaining = total?.minus(downloaded)?.coerceAtLeast(0)
                            onProgress(
                                TransferProgress(
                                    percent = total?.let {
                                        (downloaded * 100 / it.coerceAtLeast(1)).toInt()
                                    } ?: 0,
                                    bytesDownloaded = downloaded,
                                    totalBytes = total,
                                    speedBytesPerSecond = speed,
                                    etaSeconds = remaining?.let { if (speed > 0) it / speed else null },
                                ),
                            )
                            lastWrite = now
                            lastBytes = downloaded
                        }
                    }
                    output.sync()
                }
            }
            if (total != null && downloaded != total) {
                throw IOException("Network transfer ended before the expected byte count.")
            }
            onProgress(TransferProgress(100, downloaded, total ?: downloaded, null, 0))
            val completed = File(directory, fileName)
            if (completed.exists()) completed.delete()
            if (!part.renameTo(completed)) {
                throw StorageException("Could not finalize the staged file.")
            }
            validatorFile.delete()
            StagedDownload(completed, fileName, mimeType)
        } finally {
            activeCall = null
            connection.close()
        }
    }

    fun cancel() {
        cancelled.set(true)
        activeCall?.cancel()
    }

    private fun openResponse(rawUrl: String, rangeStart: Long?, resumeState: ResumeState?): Response =
        responseOpener?.invoke(rawUrl, rangeStart, resumeState) ?: open(rawUrl, rangeStart, resumeState)

    private fun open(rawUrl: String, rangeStart: Long?, resumeState: ResumeState?): Response {
        var endpoint = resolvePublicHttpsEndpoint(rawUrl)
        repeat(MAX_REDIRECTS + 1) { redirect ->
            val request = Request.Builder()
                .url(endpoint.url)
                .header("User-Agent", USER_AGENT)
                // Keep persisted byte offsets in the same representation across the initial
                // transfer and later Range requests; transparent gzip would make them differ.
                .header("Accept-Encoding", "identity")
                .apply {
                    val target = endpoint.url
                    if (rangeStart != null && resumeState != null && resumeTargetMatches(resumeState.resourceUrl, target)) {
                        header("Range", "bytes=$rangeStart-")
                        header("If-Range", resumeState.validator)
                    }
                }
                .build()
            val call = pinnedPublicHttpsClient(endpoint, TIMEOUT_MS.toLong()).newCall(request)
            activeCall = call
            val response = call.execute()
            if (response.code !in REDIRECT_CODES) return response
            if (redirect == MAX_REDIRECTS) {
                response.close()
                throw IOException("Too many redirects.")
            }
            val location = response.header("Location") ?: run {
                response.close()
                throw IOException("Redirect response had no destination.")
            }
            val next = response.use { URI(endpoint.url).resolve(location).toString() }
            // Resolve, validate, and pin every hop independently. Redirects are
            // attacker-controlled and must not inherit the previous host's trust.
            endpoint = resolvePublicHttpsEndpoint(next)
        }
        error("Unreachable")
    }

    companion object {
        // Internal response seam for deterministic file/body orchestration tests.
        // The public constructor always uses the validated, DNS-pinned HTTPS path.
        internal fun forResponseTest(
            opener: (String, Long?, ResumeState?) -> Response,
        ): DirectDownloader = DirectDownloader(opener)

        internal data class ResumeState(val resourceUrl: String, val validator: String)

        // Larger reads reduce Java/Kotlin stream overhead on fast mobile connections while
        // remaining small enough to avoid meaningful memory pressure on older devices.
        private const val COPY_BUFFER_SIZE = 256 * 1024
        // Keep the established name so installs upgrading from earlier builds can detect and
        // safely discard old unscoped resume metadata rather than trusting it.
        private const val PART_FILE_NAME = "download.part"
        private const val RESUME_VALIDATOR_FILE_NAME = "download.resume"
        private const val MAX_REDIRECTS = 5
        private const val TIMEOUT_MS = 20_000
        private const val USER_AGENT = "Holen Android/1"
        private const val LAST_MODIFIED_STRONG_GAP_SECONDS = 60L
        private val REDIRECT_CODES = setOf(301, 302, 303, 307, 308)

        internal fun preparePrivateDownloadDirectory(directory: File) {
            if (!directory.isDirectory && !directory.mkdirs()) {
                throw StorageException("Could not prepare private download storage.")
            }
        }

        internal fun clearResumeState(file: File) {
            if (file.exists() && !file.delete()) {
                throw StorageException("Could not clear stale download resume state.")
            }
        }

        internal fun isAcceptedTransferResponse(
            attemptedResume: Boolean,
            responseCode: Int,
        ): Boolean = responseCode == HttpURLConnection.HTTP_OK ||
            (attemptedResume && responseCode == HttpURLConnection.HTTP_PARTIAL)

        internal fun shouldRestartAfterResume(
            existingBytes: Long,
            attemptedResume: Boolean,
            responseCode: Int,
            contentRange: String?,
            bodyLength: Long? = null,
            validator: String? = null,
            etag: String? = null,
            lastModified: String? = null,
        ): Boolean {
            if (existingBytes <= 0) return false
            // Leave error responses (including Retry-After) and staged bytes
            // intact for the retry policy, except for an unsatisfiable range.
            if (responseCode != HttpURLConnection.HTTP_PARTIAL) {
                return responseCode == HttpURLConnection.HTTP_OK || responseCode == 416
            }
            if (!attemptedResume || !shouldAppend(existingBytes, responseCode, contentRange)) return true
            val total = contentRange!!.substringAfterLast('/').trim().toLong()
            if (bodyLength != null && bodyLength >= 0 && bodyLength != total - existingBytes) return true
            val returned = if (validator?.startsWith('"') == true) etag else lastModified
            return validator != null && returned != null && validator != returned.trim()
        }

        private val CONTENT_RANGE = Regex("""bytes\s+(\d+)-(\d+)/(\d+)""", RegexOption.IGNORE_CASE)

        fun shouldAppend(existingBytes: Long, responseCode: Int): Boolean =
            existingBytes > 0 && responseCode == HttpURLConnection.HTTP_PARTIAL

        fun shouldAppend(
            existingBytes: Long,
            responseCode: Int,
            contentRange: String?,
        ): Boolean {
            if (existingBytes <= 0 || responseCode != HttpURLConnection.HTTP_PARTIAL) return false
            val fields = CONTENT_RANGE.matchEntire(contentRange?.trim() ?: return false)?.groupValues
                ?: return false
            val end = fields[2].toLongOrNull() ?: return false
            val total = fields[3].toLongOrNull() ?: return false
            return fields[1].toLongOrNull() == existingBytes && end >= existingBytes && end == total - 1
        }

        internal fun selectResumeValidator(
            etag: String?,
            lastModified: String? = null,
            responseDate: String? = null,
        ): String? {
            val trimmedEtag = etag?.trim()
            val strongEtag = trimmedEtag?.takeIf(::isStrongEtag)
            if (strongEtag != null) return strongEtag
            // RFC 9110 only allows an HTTP-date If-Range validator when there is no entity tag
            // for the representation. Do not silently replace a weak or malformed ETag.
            if (!etag.isNullOrBlank()) return null

            val modified = lastModified?.trim()?.takeIf(::isSafeHeaderValue) ?: return null
            val sent = responseDate?.trim()?.takeIf(::isSafeHeaderValue) ?: return null
            val modifiedInstant = parseHttpDate(modified) ?: return null
            val sentInstant = parseHttpDate(sent) ?: return null
            // RFC 9110 permits a one-second gap when the client has reason to trust clock
            // alignment. HOLEN cannot establish that for arbitrary direct-download origins, so
            // keep the older conservative 60-second margin before treating Last-Modified as a
            // strong If-Range validator. A false-positive validator can corrupt resumed bytes.
            return modified.takeIf {
                sentInstant.epochSecond - modifiedInstant.epochSecond >= LAST_MODIFIED_STRONG_GAP_SECONDS
            }
        }

        private fun isStrongEtag(value: String): Boolean =
            isSafeHeaderValue(value) && value.startsWith('"') && value.endsWith('"') &&
                !value.startsWith("W/")

        private fun isSafeHeaderValue(value: String): Boolean =
            value.length <= 256 && '\r' !in value && '\n' !in value

        private fun parseHttpDate(value: String) = runCatching {
            ZonedDateTime.parse(value, DateTimeFormatter.RFC_1123_DATE_TIME).toInstant()
        }.getOrNull()

        internal fun createResumeState(
            resourceUrl: String,
            etag: String?,
            lastModified: String? = null,
            responseDate: String? = null,
        ): ResumeState? {
            val validator = selectResumeValidator(etag, lastModified, responseDate) ?: return null
            return createPersistedResumeState(resourceUrl, validator)
        }

        private fun createPersistedResumeState(resourceUrl: String, validator: String): ResumeState? {
            val target = resourceUrl.trim().takeIf {
                it.length <= 2_048 && it.startsWith("https://") && '\r' !in it && '\n' !in it
            } ?: return null
            val safeValidator = validator.trim().takeIf {
                isStrongEtag(it) || (isSafeHeaderValue(it) && parseHttpDate(it) != null)
            } ?: return null
            return ResumeState(target, safeValidator)
        }

        internal fun resumeTargetMatches(savedTarget: String, requestTarget: String): Boolean =
            savedTarget == requestTarget

        private fun encodeResumeState(state: ResumeState): String =
            "${state.resourceUrl}\n${state.validator}"

        private fun readResumeState(file: File): ResumeState? = runCatching {
            val lines = file.takeIf(File::isFile)?.readLines() ?: return@runCatching null
            if (lines.size != 2) return@runCatching null
            createPersistedResumeState(lines[0], lines[1])
        }.getOrNull()

        fun totalLength(response: Response, existingBytes: Long): Long? {
            val rangeTotal = response.header("Content-Range")
                ?.substringAfterLast('/', "")
                ?.toLongOrNull()
            if (response.code == HttpURLConnection.HTTP_PARTIAL && rangeTotal != null) return rangeTotal
            val length = response.body?.contentLength()?.takeIf { it >= 0 } ?: return null
            return if (response.code == HttpURLConnection.HTTP_PARTIAL) existingBytes + length else length
        }

        fun fileNameFromDisposition(header: String?): String? {
            if (header.isNullOrBlank()) return null
            Regex("""filename\*=UTF-8'[^\';]*'([^;]+)""", RegexOption.IGNORE_CASE)
                .find(header)?.groupValues?.get(1)?.let { encoded ->
                    runCatching {
                        // RFC 5987 percent-encoding preserves literal plus signs (unlike form data).
                        URLDecoder.decode(encoded.replace("+", "%2B"), StandardCharsets.UTF_8.name())
                    }.getOrNull()?.let { return it }
                }
            return Regex("""filename="?([^";]+)"?""", RegexOption.IGNORE_CASE)
                .find(header)?.groupValues?.get(1)
        }

        internal fun completionFileName(suggested: String): String {
            val sanitized = sanitizeFileName(suggested)
            return if (sanitized == PART_FILE_NAME || sanitized == RESUME_VALIDATOR_FILE_NAME) {
                "download-$sanitized"
            } else {
                sanitized
            }
        }
    }
}
