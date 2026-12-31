package com.rush.flashcards

import androidx.room.Database
import com.rush.flashcards.data.local.RushDatabase
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Verifies Room schema continuity (P-03):
 * - Database version is 18 with exportSchema = true
 * - ALL_MIGRATIONS covers every step from v1 -> v18 with zero gaps
 * - No destructive fallback migration is required to bridge v1..v18
 */
class RushDatabaseMigrationTest {

    @Test
    fun `database annotation declares version 18 with schema export enabled`() {
        val annotation = RushDatabase::class.java.getAnnotation(Database::class.java)
        assertNotNull("RushDatabase must be annotated with @Database", annotation)
        assertEquals(18, annotation!!.version)
        assertTrue("exportSchema must be true for Room migration verification", annotation.exportSchema)
    }

    @Test
    fun `ALL_MIGRATIONS forms an unbroken step-by-step chain from version 1 to 18`() {
        val migrations = RushDatabase.ALL_MIGRATIONS.toList()
        assertEquals(17, migrations.size)
        for (expectedStart in 1..17) {
            val match = migrations.firstOrNull { it.startVersion == expectedStart && it.endVersion == expectedStart + 1 }
            assertNotNull("Missing migration ${expectedStart} -> ${expectedStart + 1}", match)
        }
        val uniqueStarts = migrations.map { it.startVersion }.toSet()
        assertEquals("Duplicate migration startVersion detected", migrations.size, uniqueStarts.size)
    }

    @Test
    fun `CURRENT_SCHEMA_VERSION matches Database annotation and readExistingSchemaVersion decodes SQLite user_version`() {
        val annotation = RushDatabase::class.java.getAnnotation(Database::class.java)
        assertEquals(annotation!!.version, RushDatabase.CURRENT_SCHEMA_VERSION)

        val tempFile = java.io.File.createTempFile("rush_schema_v17_", ".db")
        try {
            val header = ByteArray(100)
            "SQLite format 3\u0000".toByteArray(Charsets.US_ASCII).copyInto(header, 0)
            // SQLite user_version is big-endian int32 at bytes 60..63
            header[60] = 0
            header[61] = 0
            header[62] = 0
            header[63] = 17
            tempFile.writeBytes(header)
            assertEquals(17, RushDatabase.readExistingSchemaVersion(tempFile))
        } finally {
            tempFile.delete()
        }
    }
}
