package com.yashasvm.holen

import java.io.File
import java.io.IOException
import java.net.ProtocolException
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import javax.net.ssl.SSLException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay

internal class DirectHttpException(
    val statusCode: Int,
    val retryAfter: String? = null,
) : IOException("Network response $statusCode")

internal suspend fun DirectDownloader.downloadWithRetry(
    job: DownloadJob,
    directory: File,
    isCancelled: () -> Boolean,
    onProgress: suspend (TransferProgress) -> Unit,
): StagedDownload {
    var retriesUsed = 0
    while (true) {
        try {
            return download(job, directory, isCancelled, onProgress)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Throwable) {
            if (isCancelled() || !DirectDownloadRetryPolicy.shouldRetry(error, retriesUsed)) {
                throw error
            }
            var remaining = DirectDownloadRetryPolicy.backoffMillis(error, retriesUsed)
            var shownSeconds = 0L
            while (remaining > 0 && !isCancelled()) {
                val seconds = (remaining + 999) / 1000
                if (seconds != shownSeconds) {
                    onProgress(TransferProgress(0, null, null, null, null, "Retrying in ${seconds}s…"))
                    shownSeconds = seconds
                }
                val step = minOf(remaining, 200L)
                delay(step)
                remaining -= step
            }
            if (isCancelled()) throw CancellationException("Download cancelled")
            onProgress(TransferProgress(0, null, null, null, null, "Reconnecting…"))
            retriesUsed++
        }
    }
}

internal object DirectDownloadRetryPolicy {
    private const val MAX_RETRIES = 2
    private const val BASE_BACKOFF_MS = 1_000L
    private const val MAX_RETRY_AFTER_MS = 30_000L
    private val RETRYABLE_HTTP_CODES = setOf(408, 500, 502, 503, 504)
    private val RETRY_AFTER_HTTP_CODES = setOf(429, 503)

    fun shouldRetry(
        error: Throwable,
        retriesUsed: Int,
        nowMillis: Long = System.currentTimeMillis(),
    ): Boolean {
        if (retriesUsed >= MAX_RETRIES || error !is IOException) return false
        if (error is StorageException || error is SSLException) return false
        // OkHttp reports an interrupted fixed-length body as a protocol error.
        if (error is ProtocolException) return error.message == "unexpected end of stream"

        val message = error.message.orEmpty()
        if (
            message.equals("Too many redirects.", ignoreCase = true) ||
            message.equals("Redirect response had no destination.", ignoreCase = true)
        ) {
            return false
        }

        if (error is DirectHttpException && error.statusCode in RETRY_AFTER_HTTP_CODES) {
            val requestedDelay = parseRetryAfterMillis(error.retryAfter, nowMillis)
            if (error.statusCode == 429) {
                return requestedDelay != null && requestedDelay <= MAX_RETRY_AFTER_MS
            }
            if (requestedDelay != null && requestedDelay > MAX_RETRY_AFTER_MS) {
                // Do not replace a valid server-requested wait with HOLEN's much shorter
                // exponential fallback. A long 503 Retry-After means automatic retry is not
                // appropriate for this foreground download attempt.
                return false
            }
        }

        if (error is DirectHttpException) return error.statusCode in RETRYABLE_HTTP_CODES
        val status = message
            .takeIf { it.startsWith("Network response ", ignoreCase = true) }
            ?.substringAfter("Network response ")
            ?.takeWhile(Char::isDigit)
            ?.toIntOrNull()
        return status?.let(RETRYABLE_HTTP_CODES::contains) ?: true
    }

    fun backoffMillis(
        error: Throwable,
        retriesUsed: Int,
        nowMillis: Long = System.currentTimeMillis(),
    ): Long {
        if (error is DirectHttpException && error.statusCode in RETRY_AFTER_HTTP_CODES) {
            retryAfterMillis(error.retryAfter, nowMillis)?.let { return it }
        }
        return BASE_BACKOFF_MS shl retriesUsed.coerceIn(0, MAX_RETRIES - 1)
    }

    internal fun retryAfterMillis(value: String?, nowMillis: Long): Long? =
        parseRetryAfterMillis(value, nowMillis)?.takeIf { it <= MAX_RETRY_AFTER_MS }

    private fun parseRetryAfterMillis(value: String?, nowMillis: Long): Long? {
        val header = value?.trim()?.takeIf {
            it.length <= 128 && '\r' !in it && '\n' !in it
        } ?: return null

        val delaySeconds = header.toLongOrNull()
        return if (delaySeconds != null) {
            if (delaySeconds < 0 || delaySeconds > Long.MAX_VALUE / 1_000L) return null
            delaySeconds * 1_000L
        } else {
            val target = runCatching {
                ZonedDateTime.parse(header, DateTimeFormatter.RFC_1123_DATE_TIME)
                    .toInstant()
                    .toEpochMilli()
            }.getOrNull() ?: return null
            (target - nowMillis).coerceAtLeast(0L)
        }
    }
}
