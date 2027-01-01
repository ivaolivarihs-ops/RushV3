package com.rush.flashcards

import com.rush.flashcards.data.local.RushDatabase
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Verifies Room schema continuity (P-03):
 * - Room @Database has BINARY retention (not RUNTIME), so runtime reflection returns null;
 *   we verify CURRENT_SCHEMA_VERSION == 18, Room KSP generated RushDatabase_Impl,
 *   ALL_MIGRATIONS covers every step from v1 -> v18 with zero gaps, and
 *   readExistingSchemaVersion accurately decodes SQLite user_version headers.
 */
class RushDatabaseMigrationTest {

    @Test
    fun `database declares schema version 18 and Room KSP generated implementation`() {
        assertEquals(18, RushDatabase.CURRENT_SCHEMA_VERSION)
        assertEquals("rush_flashcards.db", RushDatabase.DATABASE_NAME)
        val generatedImpl = Class.forName("com.rush.flashcards.data.local.RushDatabase_Impl")
        assertTrue(
            "Room KSP RushDatabase_Impl must subclass RushDatabase",
            RushDatabase::class.java.isAssignableFrom(generatedImpl)
        )
    }

    @Test
    fun `ALL_MIGRATIONS forms an unbroken step-by-step chain from version 1 to CURRENT_SCHEMA_VERSION`() {
        val migrations = RushDatabase.ALL_MIGRATIONS.toList()
        assertEquals(RushDatabase.CURRENT_SCHEMA_VERSION - 1, migrations.size)
        for (expectedStart in 1 until RushDatabase.CURRENT_SCHEMA_VERSION) {
            val match = migrations.firstOrNull {
                it.startVersion == expectedStart && it.endVersion == expectedStart + 1
            }
            assertNotNull("Missing migration $expectedStart -> ${expectedStart + 1}", match)
        }
        val uniqueStarts = migrations.map { it.startVersion }.toSet()
        assertEquals("Duplicate migration startVersion detected", migrations.size, uniqueStarts.size)
        assertEquals(RushDatabase.CURRENT_SCHEMA_VERSION, migrations.maxOf { it.endVersion })
    }

    @Test
    fun `readExistingSchemaVersion decodes SQLite user_version header and ignores truncated files`() {
        val tempFile = java.io.File.createTempFile("rush_schema_v17_", ".db")
        try {
            // Truncated file (< 100 bytes) must return null safely
            tempFile.writeBytes(ByteArray(32))
            assertNull(RushDatabase.readExistingSchemaVersion(tempFile))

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
