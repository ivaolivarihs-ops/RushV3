package com.rush.flashcards

import com.rush.flashcards.data.importer.BulkImporter
import com.rush.flashcards.data.importer.ImportDuplicateDetector
import com.rush.flashcards.data.importer.QuizletImporter
import com.rush.flashcards.data.importer.ImportResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ImportDuplicateDetectorTest {

    @Test
    fun `100 percent identical front and back is flagged as exact duplicate`() {
        val index = ImportDuplicateDetector.index(
            listOf("What is normal serum potassium?" to "3.5 - 5.0 mEq/L")
        )
        val match = index.findMatch("  What is normal serum potassium? \r\n", "3.5 - 5.0  mEq/L")
        assertNotNull(match)
        assertEquals(100, match!!.similarityPercent)
        assertTrue(match.isExactMatch)
    }

    @Test
    fun `99 percent similar content imports normally as distinct card`() {
        val q1 = "A 64-year-old male with acute myocardial infarction presents with diaphoresis and substernal chest pain radiating to the left arm. What is the priority nursing action?"
        val q2 = "A 64-year-old male with acute myocardial infarction presents with diaphoresis and substernal chest pain radiating to the left jaw. What is the priority nursing action?"
        val index = ImportDuplicateDetector.index(listOf(q1 to "Administer oxygen and obtain ECG"))
        assertNull(index.findMatch(q2, "Administer oxygen and obtain ECG"))
    }

    @Test
    fun `different punctuation, lab values, decimal points, and patient ages are NOT duplicates`() {
        val index = ImportDuplicateDetector.index(
            listOf(
                "Potassium 3.5 mEq/L" to "Normal",
                "Patient age: 45 years" to "Assess BP",
                "pH 7.35" to "Normal lower limit"
            )
        )
        assertNull(index.findMatch("Potassium 35 mEq/L", "Normal"))
        assertNull(index.findMatch("Potassium 3.6 mEq/L", "Normal"))
        assertNull(index.findMatch("Patient age: 54 years", "Assess BP"))
        assertNull(index.findMatch("Patient age 45 years", "Assess BP"))
        assertNull(index.findMatch("pH 7.45", "Normal lower limit"))
        assertNull(index.findMatch("PH 7.35", "Normal lower limit"))
    }

    @Test
    fun `similar MCQ stems with different choices, correct answers, or rationales are NOT duplicates`() {
        val stem = "Which sign indicates hypoglycemia?\nA. Bradycardia\nB. Sweating\nC. Polyuria"
        val differentChoices = "Which sign indicates hypoglycemia?\nA. Fever\nB. Sweating\nC. Polyuria"
        val index = ImportDuplicateDetector.index(
            listOf(stem to "B. Sweating\nRationale: Sympathetic activation.")
        )
        assertNull(index.findMatch(differentChoices, "B. Sweating\nRationale: Sympathetic activation."))
        assertNull(index.findMatch(stem, "A. Bradycardia\nRationale: Sympathetic activation."))
        assertNull(index.findMatch(stem, "B. Sweating\nRationale: Different clinical explanation."))
    }

    @Test
    fun `exact duplicates within same import are detected while keeping distinct pairs`() {
        val csv = """
            Front,Back
            "Hypertension","BP >= 140/90"
            "Hypertension","BP >= 130/80"
            "Hypertension","BP >= 140/90"
        """.trimIndent()
        val parsed = BulkImporter().parse(csv, fileName = "cards.csv", hasHeaderRow = true)
        assertEquals(3, parsed.previewCards.size)
        assertFalse(parsed.previewCards[0].isDuplicate)
        assertFalse(parsed.previewCards[1].isDuplicate)
        assertTrue(parsed.previewCards[2].isDuplicate)
        assertEquals(1, parsed.duplicateCount)
        assertTrue(parsed.previewCards[2].keepDuplicate)
    }

    @Test
    fun `manual text import and duplicate detector share exact matching policy`() {
        val manual = QuizletImporter().parseManualText(
            "Test",
            "Serum sodium (mEq/L) :: 135 - 145\nSerum sodium (mEq/L) :: 136 - 145\nSerum sodium (mEq/L) :: 135 - 145"
        ) as ImportResult.Success
        val index = ImportDuplicateDetector.index()
        val dupFlags = manual.studySet.cards.map { c ->
            val match = index.findMatch(c.front, c.back)
            index.add(c.front, c.back)
            match != null
        }
        assertEquals(listOf(false, false, true), dupFlags)
    }

    @Test
    fun `scales cleanly across 1k, 10k, and 50k cards without losing distinct cards`() {
        for (size in listOf(1_000, 10_000, 50_000)) {
            val index = ImportDuplicateDetector.index()
            for (i in 0 until size) {
                index.add("Question $i: Lab K+ = ${3.0 + (i % 20) * 0.1}", "Answer $i")
            }
            assertEquals(size, index.size)
            assertNotNull(index.findMatch("Question ${size - 1}: Lab K+ = ${3.0 + ((size - 1) % 20) * 0.1}", "Answer ${size - 1}"))
            assertNull(index.findMatch("Question ${size - 1}: Lab K+ = ${3.0 + ((size - 1) % 20) * 0.1}", "Answer $size"))
        }
    }
}
