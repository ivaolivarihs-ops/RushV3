package com.rush.flashcards

import com.rush.flashcards.data.update.AppUpdateErrorKind
import com.rush.flashcards.data.update.AppUpdateValidator
import com.rush.flashcards.data.update.MetadataCheckOutcome
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class AppUpdateManagerTest {

    private val validSha = "a".repeat(64)

    @Test
    fun `parseAndValidateMetadata returns UpdateAvailable for valid higher versionCode`() {
        val json = """
            {
              "app": "RUSH",
              "packageName": "com.rush.flashcards",
              "versionName": "2.1.0",
              "versionCode": 5,
              "releaseDate": "2026-12-22",
              "minimumSupportedVersionCode": 1,
              "downloadUrl": "https://github.com/ivaolivarihs-ops/RUSH-Updates/releases/download/v2.1.0/RUSH-v2.1.0.apk",
              "sha256": "${validSha.uppercase()}",
              "releaseNotes": [
                "Faster flashcard image loading",
                "Automated GitHub release updates"
              ],
              "mandatoryUpdate": false
            }
        """.trimIndent()

        val outcome = AppUpdateValidator.parseAndValidateMetadata(
            rawJson = json,
            expectedPackageName = "com.rush.flashcards",
            installedVersionCode = 2L
        )

        assertTrue(outcome is MetadataCheckOutcome.UpdateAvailable)
        val available = outcome as MetadataCheckOutcome.UpdateAvailable
        assertEquals("2.1.0", available.metadata.versionName)
        assertEquals(5L, available.metadata.versionCode)
        assertEquals(validSha, available.metadata.sha256)
        assertEquals(2, available.metadata.releaseNotes.size)
    }

    @Test
    fun `parseAndValidateMetadata returns UpToDate when versionCode equals or is lower than installed`() {
        val sameVersionJson = """
            {
              "app": "RUSH",
              "packageName": "com.rush.flashcards",
              "versionName": "2.0.0",
              "versionCode": 2,
              "downloadUrl": "https://github.com/ivaolivarihs-ops/RUSH-Updates/releases/download/v2.0.0/RUSH-v2.0.0.apk",
              "sha256": "$validSha"
            }
        """.trimIndent()

        val sameOutcome = AppUpdateValidator.parseAndValidateMetadata(
            rawJson = sameVersionJson,
            expectedPackageName = "com.rush.flashcards",
            installedVersionCode = 2L
        )
        assertTrue(sameOutcome is MetadataCheckOutcome.UpToDate)

        val lowerOutcome = AppUpdateValidator.parseAndValidateMetadata(
            rawJson = sameVersionJson,
            expectedPackageName = "com.rush.flashcards",
            installedVersionCode = 4L
        )
        assertTrue(lowerOutcome is MetadataCheckOutcome.UpToDate)
    }

    @Test
    fun `parseAndValidateMetadata rejects wrong packageName`() {
        val json = """
            {
              "app": "Other",
              "packageName": "com.example.spoof",
              "versionName": "9.9.9",
              "versionCode": 99,
              "downloadUrl": "https://github.com/ivaolivarihs-ops/RUSH-Updates/releases/download/v9.9.9/app.apk",
              "sha256": "$validSha"
            }
        """.trimIndent()

        val outcome = AppUpdateValidator.parseAndValidateMetadata(
            rawJson = json,
            expectedPackageName = "com.rush.flashcards",
            installedVersionCode = 2L
        )

        assertTrue(outcome is MetadataCheckOutcome.Invalid)
        assertEquals(AppUpdateErrorKind.PACKAGE_MISMATCH, (outcome as MetadataCheckOutcome.Invalid).errorKind)
    }

    @Test
    fun `parseAndValidateMetadata rejects non-https download URL and bad sha256 and malformed JSON`() {
        val insecureUrlJson = """
            {
              "packageName": "com.rush.flashcards",
              "versionName": "2.0.1",
              "versionCode": 3,
              "downloadUrl": "http://example.com/RUSH.apk",
              "sha256": "$validSha"
            }
        """.trimIndent()

        val insecureOutcome = AppUpdateValidator.parseAndValidateMetadata(
            rawJson = insecureUrlJson,
            expectedPackageName = "com.rush.flashcards",
            installedVersionCode = 2L
        )
        assertTrue(insecureOutcome is MetadataCheckOutcome.Invalid)
        assertEquals(AppUpdateErrorKind.INVALID_METADATA, (insecureOutcome as MetadataCheckOutcome.Invalid).errorKind)

        val badShaJson = """
            {
              "packageName": "com.rush.flashcards",
              "versionName": "2.0.1",
              "versionCode": 3,
              "downloadUrl": "https://github.com/ivaolivarihs-ops/RUSH-Updates/releases/download/v2.0.1/RUSH.apk",
              "sha256": "not-a-valid-sha256"
            }
        """.trimIndent()

        val badShaOutcome = AppUpdateValidator.parseAndValidateMetadata(
            rawJson = badShaJson,
            expectedPackageName = "com.rush.flashcards",
            installedVersionCode = 2L
        )
        assertTrue(badShaOutcome is MetadataCheckOutcome.Invalid)
        assertEquals(AppUpdateErrorKind.INVALID_METADATA, (badShaOutcome as MetadataCheckOutcome.Invalid).errorKind)

        val malformedOutcome = AppUpdateValidator.parseAndValidateMetadata(
            rawJson = "{ broken json",
            expectedPackageName = "com.rush.flashcards",
            installedVersionCode = 2L
        )
        assertTrue(malformedOutcome is MetadataCheckOutcome.Invalid)
        assertEquals(AppUpdateErrorKind.INVALID_METADATA, (malformedOutcome as MetadataCheckOutcome.Invalid).errorKind)
    }

    @Test
    fun `parseAndValidateMetadata enforces minimumSupportedVersionCode`() {
        val json = """
            {
              "packageName": "com.rush.flashcards",
              "versionName": "3.0.0",
              "versionCode": 10,
              "minimumSupportedVersionCode": 5,
              "downloadUrl": "https://github.com/ivaolivarihs-ops/RUSH-Updates/releases/download/v3.0.0/RUSH-v3.0.0.apk",
              "sha256": "$validSha"
            }
        """.trimIndent()

        val blocked = AppUpdateValidator.parseAndValidateMetadata(
            rawJson = json,
            expectedPackageName = "com.rush.flashcards",
            installedVersionCode = 2L
        )
        assertTrue(blocked is MetadataCheckOutcome.Invalid)
        assertEquals(AppUpdateErrorKind.UNSUPPORTED_VERSION, (blocked as MetadataCheckOutcome.Invalid).errorKind)

        val allowed = AppUpdateValidator.parseAndValidateMetadata(
            rawJson = json,
            expectedPackageName = "com.rush.flashcards",
            installedVersionCode = 5L
        )
        assertTrue(allowed is MetadataCheckOutcome.UpdateAvailable)
    }

    @Test
    fun `verifyFileSha256 validates matching file and rejects tampered or empty files`() {
        val tmp = File.createTempFile("rush_apk_test", ".apk")
        try {
            val bytes = "RUSH-APK-CONTENT-12345".encodeToByteArray()
            tmp.writeBytes(bytes)
            val expectedSha = AppUpdateValidator.sha256Hex(bytes)

            assertTrue(AppUpdateValidator.verifyFileSha256(tmp, expectedSha))
            assertTrue(AppUpdateValidator.verifyFileSha256(tmp, expectedSha.uppercase()))
            assertFalse(AppUpdateValidator.verifyFileSha256(tmp, "b".repeat(64)))

            tmp.writeBytes("TAMPERED-CONTENT".encodeToByteArray())
            assertFalse(AppUpdateValidator.verifyFileSha256(tmp, expectedSha))

            tmp.writeBytes(ByteArray(0))
            assertFalse(AppUpdateValidator.verifyFileSha256(tmp, AppUpdateValidator.sha256Hex(ByteArray(0))))
        } finally {
            tmp.delete()
        }
    }

    @Test
    fun `doSigningCertificatesMatch requires identical non-empty certificate digests`() {
        val certA = "11".repeat(32)
        val certB = "22".repeat(32)

        assertTrue(
            AppUpdateValidator.doSigningCertificatesMatch(
                setOf(certA),
                setOf(certA.uppercase())
            )
        )
        assertFalse(
            AppUpdateValidator.doSigningCertificatesMatch(
                setOf(certA),
                setOf(certB)
            )
        )
        assertFalse(
            AppUpdateValidator.doSigningCertificatesMatch(
                emptySet(),
                setOf(certA)
            )
        )
        assertFalse(
            AppUpdateValidator.doSigningCertificatesMatch(
                setOf(certA),
                emptySet()
            )
        )
    }

    @Test
    fun `cooldown and post-install confirmation helpers behave accurately`() {
        val now = 1_000_000_000L
        val sixHours = AppUpdateValidator.DEFAULT_CHECK_INTERVAL_MS

        assertTrue(AppUpdateValidator.isAutoCheckCooldownElapsed(null, now))
        assertFalse(AppUpdateValidator.isAutoCheckCooldownElapsed(now - 60_000L, now))
        assertTrue(AppUpdateValidator.isAutoCheckCooldownElapsed(now - sixHours, now))

        assertFalse(AppUpdateValidator.evaluatePostInstallCompleted(installedVersionCode = 2L, pendingTargetVersionCode = null))
        assertFalse(AppUpdateValidator.evaluatePostInstallCompleted(installedVersionCode = 2L, pendingTargetVersionCode = 3L))
        assertTrue(AppUpdateValidator.evaluatePostInstallCompleted(installedVersionCode = 3L, pendingTargetVersionCode = 3L))
        assertTrue(AppUpdateValidator.evaluatePostInstallCompleted(installedVersionCode = 4L, pendingTargetVersionCode = 3L))
    }
}
