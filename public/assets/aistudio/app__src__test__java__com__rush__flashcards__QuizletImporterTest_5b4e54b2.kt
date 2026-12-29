package com.rush.flashcards

import com.rush.flashcards.data.importer.QuizletFolderLinkDetectionResult
import com.rush.flashcards.data.importer.QuizletImporter
import com.rush.flashcards.data.importer.QuizletLinkDetectionResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class QuizletImporterTest {

    private val importer = QuizletImporter()

    @Test
    fun `extractSetId and isValidQuizletUrl validate Quizlet set links`() {
        val valid1 = "https://quizlet.com/987654321/anatomy-cranial-nerves-flash-cards/"
        val valid2 = "https://www.quizlet.com/ph/123456/nursing-pharmacology-flash-cards/?x=1"
        val invalid = "https://example.com/not-quizlet"

        assertTrue(importer.isValidQuizletUrl(valid1))
        assertTrue(importer.isValidQuizletUrl(valid2))
        assertFalse(importer.isValidQuizletUrl(invalid))

        assertEquals("987654321", importer.extractSetId(valid1))
        assertEquals("123456", importer.extractSetId(valid2))
        assertNull(importer.extractSetId(invalid))
    }

    @Test
    fun `extractFallbackTitle parses readable title from Quizlet slug`() {
        val url = "https://quizlet.com/987654321/anatomy-cranial-nerves-flash-cards/"
        assertEquals("Anatomy Cranial Nerves", importer.extractFallbackTitle(url))
    }

    @Test
    fun `isQuizletFolderUrl and extractFolderFallbackTitle handle folder links`() {
        val folderUrl = "https://quizlet.com/user/IvanJohn00/folders/finals-brunner-based-ms-lec?i=5i1dgu&x=1xqt"
        assertTrue(importer.isQuizletFolderUrl(folderUrl))
        assertFalse(importer.isQuizletFolderUrl("https://quizlet.com/123456/sample-flash-cards/"))
        assertEquals("Finals Brunner Based Ms Lec", importer.extractFolderFallbackTitle(folderUrl))
    }

    @Test
    fun `detectStudySetLink extracts URL from full Quizlet sharing message and strips tracking params`() {
        val shared = "Studying NCLEX-Style Questions: Pacemakers and Implantable Cardioverter Defibrillators (ICDs) on Quizlet: " +
            "https://quizlet.com/ph/1238239332/nclex-style-questions-pacemakers-and-implantable-cardioverter-defibrillators-icds-flash-cards/?x=1jqU&i=5i1dgu"

        val result = importer.detectStudySetLink(shared)
        assertTrue(result is QuizletLinkDetectionResult.SingleMatch)
        val match = (result as QuizletLinkDetectionResult.SingleMatch).link
        assertEquals("1238239332", match.setId)
        assertEquals(
            "https://quizlet.com/ph/1238239332/nclex-style-questions-pacemakers-and-implantable-cardioverter-defibrillators-icds-flash-cards/",
            match.cleanedUrl
        )
        assertTrue(importer.isValidQuizletUrl(shared))
    }

    @Test
    fun `detectStudySetLink handles title prefix, spaces, line breaks, trailing punctuation, and regional paths`() {
        val titlePlusUrl = "Pharmacology Exam 2: https://quizlet.com/us/554433/pharmacology-exam-2-flash-cards/"
        val res1 = importer.detectStudySetLink(titlePlusUrl) as QuizletLinkDetectionResult.SingleMatch
        assertEquals("554433", res1.link.setId)
        assertEquals("https://quizlet.com/us/554433/pharmacology-exam-2-flash-cards/", res1.link.cleanedUrl)

        val multilineWithPunctuation = "  Check out this deck:\n\n   (https://quizlet.com/en-gb/778899/maternal%20health-flash-cards/?x=1jqU&i=5i1dgu&tab=terms).  \n"
        val res2 = importer.detectStudySetLink(multilineWithPunctuation) as QuizletLinkDetectionResult.SingleMatch
        assertEquals("778899", res2.link.setId)
        assertEquals("https://quizlet.com/en-gb/778899/maternal%20health-flash-cards/?tab=terms", res2.link.cleanedUrl)
        assertEquals("Maternal Health", res2.link.fallbackTitle)
    }

    @Test
    fun `detectStudySetLink rejects unrelated websites and text without URLs`() {
        val unrelated = importer.detectStudySetLink("Check this site: https://example.com/123456/flash-cards/")
        assertTrue(unrelated is QuizletLinkDetectionResult.InvalidUrl)

        val spoofed = importer.detectStudySetLink("https://evilquizlet.com/123456/fake-flash-cards/")
        assertTrue(spoofed is QuizletLinkDetectionResult.InvalidUrl)

        val noUrl = importer.detectStudySetLink("Studying Pacemakers and ICDs for NCLEX tonight!")
        assertTrue(noUrl is QuizletLinkDetectionResult.NoLinkFound)
    }

    @Test
    fun `detectStudySetLink detects multiple distinct Quizlet sets clearly and deduplicates identical set IDs`() {
        val twoSets = """
            Set 1: https://quizlet.com/ph/111222/cardio-flash-cards/?x=1jqU
            Set 2: https://quizlet.com/333444/respiratory-flash-cards/?i=abc
        """.trimIndent()
        val multi = importer.detectStudySetLink(twoSets)
        assertTrue(multi is QuizletLinkDetectionResult.MultipleMatches)
        val links = (multi as QuizletLinkDetectionResult.MultipleMatches).links
        assertEquals(listOf("111222", "333444"), links.map { it.setId })

        val duplicatedSameSet = """
            https://quizlet.com/ph/111222/cardio-flash-cards/?x=1jqU
            https://quizlet.com/111222/cardio-flash-cards/
        """.trimIndent()
        val deduped = importer.detectStudySetLink(duplicatedSameSet)
        assertTrue(deduped is QuizletLinkDetectionResult.SingleMatch)
        assertEquals("111222", (deduped as QuizletLinkDetectionResult.SingleMatch).link.setId)
    }

    @Test
    fun `detectFolderLink extracts folder link from pasted share message`() {
        val msg = "Check out my nursing folder on Quizlet: https://quizlet.com/user/IvanJohn00/folders/finals-brunner-based-ms-lec?i=5i1dgu&x=1xqt!"
        val res = importer.detectFolderLink(msg)
        assertTrue(res is QuizletFolderLinkDetectionResult.SingleMatch)
        val match = res as QuizletFolderLinkDetectionResult.SingleMatch
        assertEquals("https://quizlet.com/user/IvanJohn00/folders/finals-brunner-based-ms-lec", match.cleanedUrl)
        assertEquals("Finals Brunner Based Ms Lec", match.fallbackTitle)
    }
}
