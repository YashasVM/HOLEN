package com.yashasvm.holen

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.HttpURLConnection

class DirectDownloaderResponseTest {
    @Test
    fun freshDownloadsRejectUnsolicitedPartialResponses() {
        assertTrue(
            DirectDownloader.isAcceptedTransferResponse(
                attemptedResume = false,
                responseCode = HttpURLConnection.HTTP_OK,
            ),
        )
        assertFalse(
            DirectDownloader.isAcceptedTransferResponse(
                attemptedResume = false,
                responseCode = HttpURLConnection.HTTP_PARTIAL,
            ),
        )
    }

    @Test
    fun validPartialResumeIsStillAccepted() {
        assertTrue(
            DirectDownloader.isAcceptedTransferResponse(
                attemptedResume = true,
                responseCode = HttpURLConnection.HTTP_PARTIAL,
            ),
        )
        assertFalse(
            DirectDownloader.shouldRestartAfterResume(
                existingBytes = 512,
                attemptedResume = true,
                responseCode = HttpURLConnection.HTTP_PARTIAL,
                contentRange = "bytes 512-1023/1024",
            ),
        )
    }

    @Test
    fun completed416RangeNeverPublishesUnverifiedStagingBytes() {
        assertTrue(
            DirectDownloader.shouldRestartAfterResume(
                existingBytes = 512,
                attemptedResume = true,
                responseCode = 416,
                contentRange = "bytes */512",
            ),
        )
        assertFalse(
            DirectDownloader.isAcceptedTransferResponse(
                attemptedResume = true,
                responseCode = 416,
            ),
        )
        assertTrue(
            DirectDownloader.shouldRestartAfterResume(
                existingBytes = 512,
                attemptedResume = true,
                responseCode = 416,
                contentRange = null,
            ),
        )
    }

    @Test
    fun mismatchedPartialRangeAlsoRestarts() {
        assertTrue(
            DirectDownloader.shouldRestartAfterResume(
                existingBytes = 512,
                attemptedResume = true,
                responseCode = HttpURLConnection.HTTP_PARTIAL,
                contentRange = "bytes 0-511/1024",
            ),
        )
    }

    @Test
    fun httpErrorsPreservePartialFileForRetryPolicy() {
        for (code in listOf(403, 408, 429, 500, 503)) {
            assertFalse(DirectDownloader.shouldRestartAfterResume(512, true, code, null))
        }
    }

    @Test
    fun resumeRequiresConsistentRangeLengthAndValidator() {
        for (range in listOf("bytes 512-511/512", "bytes 512-600/1024", "bytes 512-1024/1024",
            "bytes 512-1023/*", "bad bytes 512-1023/1024")) {
            assertFalse(range, DirectDownloader.shouldAppend(512, 206, range))
        }
        val range = "bytes 512-1023/1024"
        assertTrue(DirectDownloader.shouldRestartAfterResume(512, true, 206, range, 511))
        assertTrue(DirectDownloader.shouldRestartAfterResume(512, true, 206, range, 512, "\"a\"", "\"b\""))
        assertFalse(DirectDownloader.shouldRestartAfterResume(512, true, 206, range, 512, "\"a\""))
    }
}
