package com.rush.flashcards

import com.rush.flashcards.data.local.dao.DeckWithStats
import com.rush.flashcards.data.local.entity.CardEntity
import com.rush.flashcards.data.local.entity.CardStatus
import com.rush.flashcards.data.local.entity.CardType
import com.rush.flashcards.data.local.entity.CategoryEntity
import com.rush.flashcards.data.local.entity.CategoryLevel
import com.rush.flashcards.data.local.entity.CramDifficulty
import com.rush.flashcards.data.local.entity.DeckEntity
import com.rush.flashcards.data.local.entity.ReviewRating
import com.rush.flashcards.data.local.entity.StudyCardFilter
import com.rush.flashcards.domain.DeckOrganizer
import com.rush.flashcards.domain.FsrsScheduler
import com.rush.flashcards.domain.SchedulingSettings
import org.junit.Assert.*
import org.junit.Test
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import kotlin.random.Random

class DeckOrganizerTest {

    @Test
    fun `buildStudyQueue excludes future cards until due and prioritizes due before new`() {
        val now = 1_000_000L
        val futureCard = CardEntity(id = "1", deckId = "d", front = "F", back = "A", status = CardStatus.REVIEW, dueAt = now + 500_000L)
        val newCard = CardEntity(id = "2", deckId = "d", front = "N", back = "A", status = CardStatus.NEW)
        val dueCard = CardEntity(id = "3", deckId = "d", front = "D", back = "A", status = CardStatus.RELEARNING, dueAt = now - 10_000L)

        val queue = DeckOrganizer.buildStudyQueue(listOf(futureCard, newCard, dueCard), nowMs = now)
        assertEquals(listOf("3", "2"), queue.map { it.id })
        assertEquals(now + 500_000L, DeckOrganizer.nextDueTimestamp(listOf(futureCard, newCard, dueCard), nowMs = now))

        // Once the scheduled interval expires, the card becomes due for review
        val queueAfter = DeckOrganizer.buildStudyQueue(listOf(futureCard), nowMs = now + 500_000L)
        assertEquals(listOf("1"), queueAfter.map { it.id })
    }

    @Test
    fun `sortDecks places pinned and favorite decks first`() {
        val d1 = DeckWithStats(DeckEntity("1", "Alpha", isFavorite = false), 10, 2, 1, null)
        val d2 = DeckWithStats(DeckEntity("2", "Zeta", isFavorite = true), 10, 5, 0, null)

        val sorted = DeckOrganizer.sortDecks(listOf(d1, d2), DeckOrganizer.DeckSortMode.PINNED_AND_FAVORITES)
        assertEquals("2", sorted.first().deck.id)
    }

    @Test
    fun `buildCombinedMainDeckQueue includes cards from every subdeck without duplicates`() {
        val subA = listOf(
            CardEntity(id = "a1", deckId = "subA", front = "A1", back = "1"),
            CardEntity(id = "a2", deckId = "subA", front = "A2", back = "2")
        )
        val subB = listOf(
            CardEntity(id = "b1", deckId = "subB", front = "B1", back = "3"),
            CardEntity(id = "b2", deckId = "subB", front = "B2", back = "4")
        )
        val duplicateRef = CardEntity(id = "a1", deckId = "subC", front = "A1", back = "1")

        val queue = DeckOrganizer.buildCombinedMainDeckQueue(
            cardsBySubdeck = mapOf("subA" to subA, "subB" to subB, "subC" to listOf(duplicateRef)),
            nowMs = 1_000_000L,
            random = Random(42)
        )

        assertEquals(4, queue.size)
        assertEquals(setOf("a1", "a2", "b1", "b2"), queue.map { it.id }.toSet())
    }

    @Test
    fun `nested deck hierarchy collects descendants breadcrumbs and prevents cycles`() {
        val nursing = DeckEntity(id = "d1", title = "NURSING", isMainDeck = true)
        val cardio = DeckEntity(id = "d2", title = "Cardiovascular", parentDeckId = "d1")
        val diseases = DeckEntity(id = "d3", title = "Diseases", parentDeckId = "d2")
        val hallmark = DeckEntity(id = "d4", title = "Hallmark Signs", parentDeckId = "d3")
        val allDecks = listOf(nursing, cardio, diseases, hallmark)

        assertEquals(listOf("d1", "d2", "d3", "d4"), DeckOrganizer.collectDescendantDeckIds("d1", allDecks))
        assertEquals(listOf("d3", "d4"), DeckOrganizer.collectDescendantDeckIds("d3", allDecks))
        assertEquals(listOf("NURSING", "Cardiovascular", "Diseases", "Hallmark Signs"), DeckOrganizer.buildBreadcrumbs("d4", allDecks).map { it.title })
        assertTrue(DeckOrganizer.wouldCreateCycle("d1", "d4", allDecks))
        assertTrue(DeckOrganizer.wouldCreateCycle("d2", "d2", allDecks))
        assertFalse(DeckOrganizer.wouldCreateCycle("d4", "d1", allDecks))
    }

    @Test
    fun `combined recursive queue and mode stats aggregate all descendant levels without duplicates`() {
        val d1 = DeckEntity(id = "d1", title = "NURSING")
        val d2 = DeckEntity(id = "d2", title = "Cardio", parentDeckId = "d1")
        val d3 = DeckEntity(id = "d3", title = "Hallmark", parentDeckId = "d2")
        val allDecks = listOf(d1, d2, d3)

        val c1 = CardEntity(id = "c1", deckId = "d1", front = "Q1", back = "A1", cramDifficulty = CramDifficulty.EASY)
        val c2 = CardEntity(id = "c2", deckId = "d2", front = "Q2", back = "A2", cramDifficulty = CramDifficulty.MODERATE)
        val c3 = CardEntity(id = "c3", deckId = "d3", front = "Q3", back = "A3", cramDifficulty = CramDifficulty.DIFFICULT)

        val queue = DeckOrganizer.buildCombinedRecursiveQueue(
            rootDeckId = "d1",
            allDecks = allDecks,
            cardsByDeck = mapOf("d1" to listOf(c1), "d2" to listOf(c2), "d3" to listOf(c3)),
            random = Random(7)
        )
        assertEquals(3, queue.size)
        assertEquals(setOf("c1", "c2", "c3"), queue.map { it.id }.toSet())

        val stats = DeckOrganizer.computeDeckModeStats("d1", allDecks, listOf(c1, c2, c3))
        assertEquals(1, stats.childDeckCount)
        assertEquals(2, stats.totalDescendantDecks)
        assertEquals(3, stats.totalCards)
        assertEquals(1, stats.easyCount)
        assertEquals(1, stats.moderateCount)
        assertEquals(1, stats.difficultCount)
    }

    @Test
    fun `cram difficulty is automatically derived from RECALL FSRS performance and unclassified for new cards`() {
        val newCard = CardEntity(id = "0", deckId = "d", front = "New", back = "Card")
        assertEquals(CramDifficulty.NONE, FsrsScheduler.classifyRecallDifficulty(newCard))

        val settings = SchedulingSettings()
        val againCard = FsrsScheduler.schedule(newCard.copy(id = "1"), ReviewRating.AGAIN, settings, nowMs = 1_000_000L).updatedCard
        assertEquals(CramDifficulty.DIFFICULT, againCard.cramDifficulty)

        val goodOnce = FsrsScheduler.schedule(newCard.copy(id = "2"), ReviewRating.GOOD, settings, nowMs = 1_000_000L).updatedCard
        assertEquals(CramDifficulty.MODERATE, goodOnce.cramDifficulty)

        val easyCard = FsrsScheduler.schedule(newCard.copy(id = "3"), ReviewRating.EASY, settings, nowMs = 1_000_000L).updatedCard
        assertEquals(CramDifficulty.EASY, easyCard.cramDifficulty)

        val onlyDiff = DeckOrganizer.buildCramQueue(listOf(easyCard, againCard, goodOnce), CramDifficulty.DIFFICULT, Random(1))
        assertEquals(listOf("1"), onlyDiff.map { it.id })
        assertTrue(easyCard.intervalDays > againCard.intervalDays)
    }

    @Test
    fun `formatInterval formats seconds, minutes, days, and weeks`() {
        assertEquals("30s", FsrsScheduler.formatInterval(30.0 / 86400.0))
        assertEquals("10m", FsrsScheduler.formatInterval(10.0 / 1440.0))
        assertEquals("3d", FsrsScheduler.formatInterval(3.0))
        assertEquals("2w", FsrsScheduler.formatInterval(14.0))
    }

    @Test
    fun `buildHeatmapCounts aggregates review timestamps by local date`() {
        val zone = ZoneId.of("UTC")
        val day1Morning = LocalDate.of(2026, 3, 10).atTime(8, 0).atZone(zone).toInstant().toEpochMilli()
        val day1Evening = LocalDate.of(2026, 3, 10).atTime(20, 30).atZone(zone).toInstant().toEpochMilli()
        val day2Noon = LocalDate.of(2026, 3, 11).atTime(12, 0).atZone(zone).toInstant().toEpochMilli()

        val counts = DeckOrganizer.buildHeatmapCounts(
            timestamps = listOf(day1Morning, day1Evening, day2Noon),
            zoneId = zone
        )

        assertEquals(2, counts[LocalDate.of(2026, 3, 10)])
        assertEquals(1, counts[LocalDate.of(2026, 3, 11)])
    }

    @Test
    fun `computeYearlyHeatmapStats calculates yearly active days, total studied, and streak`() {
        val today = LocalDate.of(2026, 12, 12)
        val counts = mapOf(
            LocalDate.of(2025, 11, 10) to 12,
            LocalDate.of(2025, 11, 11) to 8,
            LocalDate.of(2026, 12, 10) to 5,
            LocalDate.of(2026, 12, 11) to 10,
            LocalDate.of(2026, 12, 12) to 15
        )

        val stats2026 = DeckOrganizer.computeYearlyHeatmapStats(
            dailyCounts = counts,
            selectedYear = 2026,
            totalCardsInCollection = 140,
            today = today
        )
        assertEquals(2026, stats2026.year)
        assertEquals(140, stats2026.totalCardsInCollection)
        assertEquals(3, stats2026.activeStudyDays)
        assertEquals(3, stats2026.currentStreak)
        assertEquals(30, stats2026.cardsStudiedInYear)

        val stats2025 = DeckOrganizer.computeYearlyHeatmapStats(
            dailyCounts = counts,
            selectedYear = 2025,
            totalCardsInCollection = 140,
            today = today
        )
        assertEquals(2025, stats2025.year)
        assertEquals(2, stats2025.activeStudyDays)
        assertEquals(20, stats2025.cardsStudiedInYear)
    }

    @Test
    fun `computeDeckModeStats and computeHierarchicalDeckStats track new learning and review indicators`() {
        val deck = DeckEntity(id = "d1", title = "Pharmacology")
        val child = DeckEntity(id = "d2", title = "Autonomic", parentDeckId = "d1")
        val cards = listOf(
            CardEntity(id = "c1", deckId = "d1", front = "Q1", back = "A1", status = CardStatus.NEW, cardType = CardType.BASIC),
            CardEntity(id = "c2", deckId = "d1", front = "Q2", back = "A2", status = CardStatus.LEARNING, cardType = CardType.BASIC),
            CardEntity(id = "c3", deckId = "d2", front = "Q3", back = "A3", status = CardStatus.RELEARNING, cardType = CardType.MULTIPLE_CHOICE),
            CardEntity(id = "c4", deckId = "d2", front = "Q4", back = "A4", status = CardStatus.REVIEW, cardType = CardType.MULTIPLE_CHOICE)
        )

        val modeStats = DeckOrganizer.computeDeckModeStats("d1", listOf(deck, child), cards)
        assertEquals(1, modeStats.newCards)
        assertEquals(2, modeStats.learningCards)
        assertEquals(1, modeStats.reviewCards)
        assertEquals(1, modeStats.newCardsFor(StudyCardFilter.FLASHCARDS))
        assertEquals(1, modeStats.learningCardsFor(StudyCardFilter.FLASHCARDS))
        assertEquals(0, modeStats.reviewCardsFor(StudyCardFilter.FLASHCARDS))
        assertEquals(0, modeStats.newCardsFor(StudyCardFilter.MCQ))
        assertEquals(1, modeStats.learningCardsFor(StudyCardFilter.MCQ))
        assertEquals(1, modeStats.reviewCardsFor(StudyCardFilter.MCQ))

        val hierarchical = DeckOrganizer.computeHierarchicalDeckStats(listOf(deck, child), cards, emptyList())
        val parentRow = hierarchical.getValue("d1")
        assertEquals(4, parentRow.totalCards)
        assertEquals(1, parentRow.newCards)
        assertEquals(2, parentRow.learningCards)
        assertEquals(1, parentRow.reviewCards)
    }

    @Test
    fun `buildDeckCategorizationLabel formats Program Course Topic path and falls back to legacy category`() {
        val program = CategoryEntity(id = "p1", name = "Medicine", level = CategoryLevel.PROGRAM)
        val course = CategoryEntity(id = "c1", name = "Pharmacology", parentCategoryId = "p1", level = CategoryLevel.COURSE)
        val topic = CategoryEntity(id = "t1", name = "Antibiotics", parentCategoryId = "c1", level = CategoryLevel.TOPIC)
        val legacy = CategoryEntity(id = "l1", name = "Anatomy")
        val catMap = listOf(program, course, topic, legacy).associateBy { it.id }

        val tieredDeck = DeckEntity(
            id = "d-tier",
            title = "Beta-Lactams",
            programCategoryId = "p1",
            courseCategoryId = "c1",
            topicCategoryId = "t1"
        )
        assertEquals("Medicine › Pharmacology › Antibiotics", DeckOrganizer.buildDeckCategorizationLabel(tieredDeck, catMap))

        val legacyDeck = DeckEntity(id = "d-leg", title = "Cranial Nerves", categoryId = "l1")
        assertEquals("Anatomy", DeckOrganizer.buildDeckCategorizationLabel(legacyDeck, catMap))
    }

    @Test
    fun `formatQuickDeckTimestamp formats local date and 24-hour military time without extra words`() {
        assertEquals("1/12/26 0830", DeckOrganizer.formatQuickDeckTimestamp(LocalDateTime.of(2026, 1, 12, 8, 30)))
        assertEquals("1/12/26 1435", DeckOrganizer.formatQuickDeckTimestamp(LocalDateTime.of(2026, 1, 12, 14, 35)))
        assertEquals("12/27/26 2145", DeckOrganizer.formatQuickDeckTimestamp(LocalDateTime.of(2026, 12, 27, 21, 45)))
        assertEquals("1/1/26 0005", DeckOrganizer.formatQuickDeckTimestamp(LocalDateTime.of(2026, 1, 1, 0, 5)))
    }

    @Test
    fun `buildUniqueQuickDeckTitle appends minimal suffix only on collision and ignores deleted decks`() {
        val now = LocalDateTime.of(2026, 1, 12, 8, 30)
        assertEquals("1/12/26 0830", DeckOrganizer.buildUniqueQuickDeckTitle(emptyList(), now))

        val deletedSame = DeckEntity(id = "del", title = "1/12/26 0830", deletedAt = 100L)
        assertEquals("1/12/26 0830", DeckOrganizer.buildUniqueQuickDeckTitle(listOf(deletedSame), now))

        val existing1 = DeckEntity(id = "d1", title = "1/12/26 0830")
        assertEquals("1/12/26 0830 2", DeckOrganizer.buildUniqueQuickDeckTitle(listOf(existing1), now))

        val existing2 = DeckEntity(id = "d2", title = "1/12/26 0830 2")
        assertEquals("1/12/26 0830 3", DeckOrganizer.buildUniqueQuickDeckTitle(listOf(existing1, existing2), now))
    }

    @Test
    fun `newly constructed decks default to non-favorite`() {
        val deck = DeckEntity(id = "new-deck", title = "1/12/26 0830")
        assertFalse(deck.isFavorite)
    }

    @Test
    fun `formatTrashTimestamp formats local date and 24-hour military time with colon`() {
        val zone = ZoneId.of("UTC")
        val morning = LocalDateTime.of(2026, 12, 27, 9, 45).atZone(zone).toInstant().toEpochMilli()
        val afternoon = LocalDateTime.of(2026, 12, 27, 14, 32).atZone(zone).toInstant().toEpochMilli()
        val evening = LocalDateTime.of(2026, 12, 27, 21, 8).atZone(zone).toInstant().toEpochMilli()

        assertEquals("12/27/26", DeckOrganizer.formatTrashDate(morning, zone))
        assertEquals("09:45", DeckOrganizer.formatTrashTime(morning, zone))
        assertEquals("12/27/26 09:45", DeckOrganizer.formatTrashTimestamp(morning, zone))
        assertEquals("12/27/26 14:32", DeckOrganizer.formatTrashTimestamp(afternoon, zone))
        assertEquals("12/27/26 21:08", DeckOrganizer.formatTrashTimestamp(evening, zone))
    }

    @Test
    fun `buildUnifiedTrashRecords groups complete deck deletions and separates earlier individual card deletions`() {
        val earlyCardDeletedAt = 1_000L
        val deckDeletedAt = 2_000L
        val lateCardDeletedAt = 3_000L

        val parentDeck = DeckEntity(id = "d-root", title = "Medical-Surgical Nursing", deletedAt = deckDeletedAt)
        val subDeck = DeckEntity(id = "d-sub", title = "Cardiology", parentDeckId = "d-root", deletedAt = deckDeletedAt)
        val activeDeck = DeckEntity(id = "d-active", title = "Pharmacology")

        val deletedCards = listOf(
            // Deleted individually BEFORE parent deck was deleted -> must remain a separate FLASHCARD record
            CardEntity(id = "c-early", deckId = "d-root", front = "Early card", back = "A", deletedAt = earlyCardDeletedAt),
            // Deleted in SAME batch as parent deck -> grouped into DECK record, NOT listed individually
            CardEntity(id = "c-batch-1", deckId = "d-root", front = "Root batch card", back = "A", deletedAt = deckDeletedAt),
            CardEntity(id = "c-batch-2", deckId = "d-sub", front = "Sub batch card", back = "A", deletedAt = deckDeletedAt),
            // Deleted individually from active deck -> most recent record
            CardEntity(id = "c-active-del", deckId = "d-active", front = "Single card", back = "A", deletedAt = lateCardDeletedAt),
            // Orphaned card whose original deck no longer exists
            CardEntity(id = "c-orphan", deckId = "d-gone", front = "Orphan card", back = "A", deletedAt = 1_500L)
        )

        val records = DeckOrganizer.buildUnifiedTrashRecords(
            allDecksIncludingDeleted = listOf(parentDeck, subDeck, activeDeck),
            deletedCards = deletedCards,
            deletedCategories = emptyList()
        )

        // Expected order (deletedAt DESC): c-active-del (3000), d-root (2000), c-orphan (1500), c-early (1000)
        assertEquals(4, records.size)
        assertEquals(
            listOf("card:c-active-del", "deck:d-root", "card:c-orphan", "card:c-early"),
            records.map { it.selectionKey }
        )

        val deckRec = records[1] as DeckOrganizer.TrashRecord.DeckRecord
        assertEquals(DeckOrganizer.TrashItemType.DECK, deckRec.type)
        assertEquals(2, deckRec.totalCards)
        assertEquals(1, deckRec.subdeckCount)

        val earlyCardRec = records[3] as DeckOrganizer.TrashRecord.CardRecord
        assertEquals(DeckOrganizer.TrashItemType.FLASHCARD, earlyCardRec.type)
        assertEquals("Medical-Surgical Nursing", earlyCardRec.deckTitle)
        assertTrue(earlyCardRec.parentDeckExists)
        assertTrue(earlyCardRec.parentDeckIsDeleted)

        val orphanRec = records[2] as DeckOrganizer.TrashRecord.CardRecord
        assertFalse(orphanRec.parentDeckExists)
        assertFalse(orphanRec.parentDeckIsDeleted)
        assertEquals("Deleted Deck", orphanRec.deckTitle)
    }

    @Test
    fun `collectSameBatchDeletedDeckIds isolates batch timestamps and protects against cycles`() {
        val a = DeckEntity(id = "a", title = "A", parentDeckId = "b", deletedAt = 500L)
        val b = DeckEntity(id = "b", title = "B", parentDeckId = "a", deletedAt = 500L)
        val diffBatchChild = DeckEntity(id = "c", title = "C", parentDeckId = "a", deletedAt = 900L)
        val activeChild = DeckEntity(id = "d", title = "D", parentDeckId = "a", deletedAt = null)

        val ids = DeckOrganizer.collectSameBatchDeletedDeckIds("a", 500L, listOf(a, b, diffBatchChild, activeChild))
        assertEquals(setOf("a", "b"), ids.toSet())
        assertEquals(2, ids.size)

        assertTrue(DeckOrganizer.collectSameBatchDeletedDeckIds("a", 999L, listOf(a, b)).isEmpty())
    }

    @Test
    fun `filterAndSortTrashRecords supports type filters, search queries, and all sort orders`() {
        val dLarge = DeckOrganizer.TrashRecord.DeckRecord(
            deck = DeckEntity(id = "d1", title = "Pharmacology", description = "Drugs", deletedAt = 1_000L),
            totalCards = 120,
            subdeckCount = 2,
            deletedAt = 1_000L
        )
        val dSmall = DeckOrganizer.TrashRecord.DeckRecord(
            deck = DeckEntity(id = "d2", title = "Anatomy", description = "Bones", deletedAt = 3_000L),
            totalCards = 15,
            subdeckCount = 0,
            deletedAt = 3_000L
        )
        val card = DeckOrganizer.TrashRecord.CardRecord(
            card = CardEntity(id = "c1", deckId = "d3", front = "Beta blockers", back = "Lower HR", notes = "Cardio", deletedAt = 2_000L),
            deckTitle = "Cardiology",
            parentDeckExists = true,
            parentDeckIsDeleted = false,
            deletedAt = 2_000L
        )
        val all = listOf(dLarge, dSmall, card)

        assertEquals(listOf("deck:d2", "card:c1", "deck:d1"), DeckOrganizer.filterAndSortTrashRecords(all).map { it.selectionKey })
        assertEquals(listOf("deck:d1", "card:c1", "deck:d2"), DeckOrganizer.filterAndSortTrashRecords(all, sortOrder = DeckOrganizer.TrashSortOrder.OLDEST_FIRST).map { it.selectionKey })
        assertEquals(listOf("deck:d2", "card:c1", "deck:d1"), DeckOrganizer.filterAndSortTrashRecords(all, sortOrder = DeckOrganizer.TrashSortOrder.NAME_ASC).map { it.selectionKey })
        assertEquals(listOf("deck:d1", "deck:d2", "card:c1"), DeckOrganizer.filterAndSortTrashRecords(all, sortOrder = DeckOrganizer.TrashSortOrder.CARD_COUNT_DESC).map { it.selectionKey })

        assertEquals(listOf("deck:d2", "deck:d1"), DeckOrganizer.filterAndSortTrashRecords(all, filterMode = DeckOrganizer.TrashFilterMode.DECKS).map { it.selectionKey })
        assertEquals(listOf("card:c1"), DeckOrganizer.filterAndSortTrashRecords(all, filterMode = DeckOrganizer.TrashFilterMode.FLASHCARDS).map { it.selectionKey })
        assertEquals(listOf("card:c1"), DeckOrganizer.filterAndSortTrashRecords(all, searchQuery = "lower hr").map { it.selectionKey })
        assertEquals(listOf("deck:d1"), DeckOrganizer.filterAndSortTrashRecords(all, searchQuery = "pharma").map { it.selectionKey })
    }

    @Test
    fun `findExpiredTrashRecords respects Off setting and retention day cutoff`() {
        val now = 100L * DeckOrganizer.MS_PER_DAY
        val recent = DeckOrganizer.TrashRecord.DeckRecord(
            deck = DeckEntity(id = "recent", title = "Recent", deletedAt = now - 10L * DeckOrganizer.MS_PER_DAY),
            totalCards = 5,
            subdeckCount = 0,
            deletedAt = now - 10L * DeckOrganizer.MS_PER_DAY
        )
        val old45 = DeckOrganizer.TrashRecord.DeckRecord(
            deck = DeckEntity(id = "old45", title = "Old 45", deletedAt = now - 45L * DeckOrganizer.MS_PER_DAY),
            totalCards = 5,
            subdeckCount = 0,
            deletedAt = now - 45L * DeckOrganizer.MS_PER_DAY
        )
        val records = listOf(recent, old45)

        assertTrue(DeckOrganizer.findExpiredTrashRecords(records, retentionDays = 0, nowMs = now).isEmpty())
        assertEquals(listOf("deck:old45"), DeckOrganizer.findExpiredTrashRecords(records, retentionDays = 30, nowMs = now).map { it.selectionKey })
        assertTrue(DeckOrganizer.findExpiredTrashRecords(records, retentionDays = 60, nowMs = now).isEmpty())
        assertEquals(0, DeckOrganizer.normalizeTrashRetentionDays(45))
        assertEquals(60, DeckOrganizer.normalizeTrashRetentionDays(60))
    }

    @Test
    fun `minute-based learning and relearning cards continue immediately without waiting or mutating scheduling`() {
        val now = 1_000_000L
        val learning1m = CardEntity(
            id = "l1",
            deckId = "d",
            front = "L1",
            back = "A1",
            status = CardStatus.LEARNING,
            intervalDays = 1.0 / 1440.0,
            stability = 1.2,
            difficulty = 5.4,
            dueAt = now + 60_000L
        )
        val learning5m = CardEntity(
            id = "l5",
            deckId = "d",
            front = "L5",
            back = "A5",
            status = CardStatus.LEARNING,
            intervalDays = 5.0 / 1440.0,
            stability = 1.8,
            difficulty = 5.1,
            dueAt = now + 300_000L
        )
        val relearning10m = CardEntity(
            id = "r10",
            deckId = "d",
            front = "R10",
            back = "A10",
            status = CardStatus.RELEARNING,
            intervalDays = 10.0 / 1440.0,
            stability = 2.4,
            difficulty = 6.2,
            dueAt = now + 600_000L
        )
        val dayReview = CardEntity(
            id = "rev1d",
            deckId = "d",
            front = "REV",
            back = "A",
            status = CardStatus.REVIEW,
            intervalDays = 1.0,
            dueAt = now + 86_400_000L
        )
        val dueNow = CardEntity(
            id = "due",
            deckId = "d",
            front = "DUE",
            back = "A",
            status = CardStatus.REVIEW,
            intervalDays = 2.0,
            dueAt = now - 5_000L
        )
        val newCard = CardEntity(id = "new", deckId = "d", front = "N", back = "A", status = CardStatus.NEW)

        val allCards = listOf(dayReview, relearning10m, newCard, learning5m, dueNow, learning1m)
        // Minute-based cards (1m/5m/10m) stay continuously available without waiting; day-based cards remain excluded
        val queue = DeckOrganizer.buildStudyQueue(allCards, nowMs = now)
        assertEquals(listOf("due", "l1", "l5", "r10", "new"), queue.map { it.id })

        val combined = DeckOrganizer.buildCombinedMainDeckQueue(
            cardsBySubdeck = mapOf("d" to allCards),
            nowMs = now,
            random = Random(1)
        )
        assertEquals(listOf("due", "l1", "l5", "r10", "new"), combined.map { it.id })

        // FSRS scheduling fields remain completely preserved
        val queuedL1 = queue.first { it.id == "l1" }
        assertEquals(now + 60_000L, queuedL1.dueAt)
        assertEquals(1.0 / 1440.0, queuedL1.intervalDays, 1e-9)
        assertEquals(1.2, queuedL1.stability, 1e-9)
        assertEquals(5.4, queuedL1.difficulty, 1e-9)

        // Continuous minute collector returns all minute cards immediately in dueAt order while avoiding duplicates
        val continuous = DeckOrganizer.collectContinuousMinuteCards(allCards, queuedUnreviewedCardIds = setOf("l5"))
        assertEquals(listOf("l1", "r10"), continuous.map { it.id })

        // nextDueTimestamp ignores minute-based cards and only reports future day-based cards
        assertEquals(now + 86_400_000L, DeckOrganizer.nextDueTimestamp(allCards, nowMs = now))
        assertNull(DeckOrganizer.nextDueTimestamp(listOf(learning1m, learning5m, relearning10m), nowMs = now))
    }

    @Test
    fun `day-based review and day-based learning cards stay strictly locked even alongside minute-based cards`() {
        val now = 1_000_000L
        val minuteLearning = CardEntity(
            id = "m1",
            deckId = "d",
            front = "M",
            back = "A",
            status = CardStatus.LEARNING,
            intervalDays = 5.0 / 1440.0,
            dueAt = now + 300_000L
        )
        val dayLearning = CardEntity(
            id = "dl1",
            deckId = "d",
            front = "DL",
            back = "A",
            status = CardStatus.LEARNING,
            intervalDays = 1.0,
            dueAt = now + 86_400_000L
        )
        val dayReview = CardEntity(
            id = "rev4d",
            deckId = "d",
            front = "R",
            back = "A",
            status = CardStatus.REVIEW,
            intervalDays = 4.0,
            dueAt = now + 4L * 86_400_000L
        )

        assertTrue(DeckOrganizer.isMinuteBasedLearningCard(minuteLearning))
        assertTrue(DeckOrganizer.isPendingMinuteLearningCard(minuteLearning, now))
        assertTrue(DeckOrganizer.isEarlyMinuteLearningCard(minuteLearning, now))
        assertTrue(DeckOrganizer.isCardAvailableForRecall(minuteLearning, now))
        assertFalse(DeckOrganizer.isCardDueForRecall(minuteLearning, now))

        assertFalse(DeckOrganizer.isMinuteBasedLearningCard(dayLearning))
        assertFalse(DeckOrganizer.isCardAvailableForRecall(dayLearning, now))
        assertFalse(DeckOrganizer.isCardAvailableForRecall(dayReview, now))

        // Minute card is immediately available for continuous study while 1d and 4d cards stay strictly locked
        val queue = DeckOrganizer.buildStudyQueue(listOf(minuteLearning, dayLearning, dayReview), nowMs = now)
        assertEquals(listOf("m1"), queue.map { it.id })
        assertEquals(listOf("m1"), DeckOrganizer.collectContinuousMinuteCards(listOf(minuteLearning, dayLearning, dayReview), emptySet()).map { it.id })
        assertEquals(now + 86_400_000L, DeckOrganizer.nextDueTimestamp(listOf(minuteLearning, dayLearning, dayReview), nowMs = now))
    }

    @Test
    fun `computeRecallSessionStatus orders multiple pending minute cards accurately and separates day-based reviews`() {
        val now = 1_000_000L
        val cardA = CardEntity(
            id = "A", deckId = "d", front = "A", back = "A",
            status = CardStatus.LEARNING, intervalDays = 1.0 / 1440.0, dueAt = now + 20_000L
        )
        val cardB = CardEntity(
            id = "B", deckId = "d", front = "B", back = "B",
            status = CardStatus.LEARNING, intervalDays = 5.0 / 1440.0, dueAt = now + 180_000L
        )
        val cardC = CardEntity(
            id = "C", deckId = "d", front = "C", back = "C",
            status = CardStatus.RELEARNING, intervalDays = 10.0 / 1440.0, dueAt = now + 480_000L
        )
        val dayCard = CardEntity(
            id = "DAY", deckId = "d", front = "D", back = "D",
            status = CardStatus.REVIEW, intervalDays = 3.0, dueAt = now + 3L * 86_400_000L
        )

        // Initially 3 pending minute cards; earliest is Card A (20s), day-based is tracked separately
        val initial = DeckOrganizer.computeRecallSessionStatus(listOf(cardC, dayCard, cardB, cardA), nowMs = now)
        assertEquals(3, initial.pendingMinuteCount)
        assertTrue(initial.hasPendingMinuteCards)
        assertEquals(now + 20_000L, initial.nextMinuteDueAtMs)
        assertEquals(20L, DeckOrganizer.remainingSecondsUntil(initial.nextMinuteDueAtMs!!, now))
        assertEquals(now + 3L * 86_400_000L, initial.nextDayDueAtMs)
        assertTrue(initial.dueMinuteCards.isEmpty())

        // Sub-second remainder rounds up to 1s instead of flashing 0s prematurely
        assertEquals(1L, DeckOrganizer.remainingSecondsUntil(now + 400L, now))
        assertEquals(0L, DeckOrganizer.remainingSecondsUntil(now, now))

        // After 25s: Card A is due, Card B (155s) is next; day-based card stays excluded
        val after25s = DeckOrganizer.computeRecallSessionStatus(listOf(cardC, dayCard, cardB, cardA), nowMs = now + 25_000L)
        assertEquals(listOf("A"), after25s.dueMinuteCards.map { it.id })
        assertEquals(2, after25s.pendingMinuteCount)
        assertEquals(now + 180_000L, after25s.nextMinuteDueAtMs)
        assertEquals(155L, DeckOrganizer.remainingSecondsUntil(after25s.nextMinuteDueAtMs!!, now + 25_000L))

        // Duplicate protection: if Card A is already unreviewed in queue, do not promote it again
        assertTrue(
            DeckOrganizer.collectNewlyDueMinuteCards(
                pendingMinuteCards = listOf(cardA, cardB, cardC),
                queuedUnreviewedCardIds = setOf("A"),
                nowMs = now + 25_000L
            ).isEmpty()
        )

        // Returning from background after 4 minutes promotes BOTH Card A and Card B in chronological order
        val afterResume = DeckOrganizer.collectNewlyDueMinuteCards(
            pendingMinuteCards = listOf(cardC, cardB, cardA, dayCard),
            queuedUnreviewedCardIds = emptySet(),
            nowMs = now + 240_000L
        )
        assertEquals(listOf("A", "B"), afterResume.map { it.id })

        // When only day-based card remains, no pending minute cards exist (session can complete cleanly)
        val onlyDay = DeckOrganizer.computeRecallSessionStatus(listOf(dayCard), nowMs = now + 600_000L)
        assertFalse(onlyDay.hasPendingMinuteCards)
        assertEquals(0, onlyDay.pendingMinuteCount)
        assertNull(onlyDay.nextMinuteDueAtMs)
        assertEquals(now + 3L * 86_400_000L, onlyDay.nextDayDueAtMs)
    }

    @Test
    fun `S-03 overdue LEARNING and RELEARNING cards bypass maxReviewsPerDay while REVIEW cards remain capped`() {
        val now = 1_760_000_000_000L
        val cards = listOf(
            CardEntity(id = "learn-1", deckId = "d1", front = "L1", back = "A", status = CardStatus.LEARNING, dueAt = now - 60_000L),
            CardEntity(id = "relearn-1", deckId = "d1", front = "R1", back = "A", status = CardStatus.RELEARNING, dueAt = now - 30_000L),
            CardEntity(id = "rev-1", deckId = "d1", front = "V1", back = "A", status = CardStatus.REVIEW, dueAt = now - 120_000L),
            CardEntity(id = "rev-2", deckId = "d1", front = "V2", back = "A", status = CardStatus.REVIEW, dueAt = now - 90_000L),
            CardEntity(id = "rev-3", deckId = "d1", front = "V3", back = "A", status = CardStatus.REVIEW, dueAt = now - 60_000L)
        )
        val queue = DeckOrganizer.buildStudyQueue(
            cards = cards,
            nowMs = now,
            settings = SchedulingSettings(maxReviewsPerDay = 1, newCardsPerDay = 10)
        )
        val ids = queue.map { it.id }
        assertTrue("Overdue LEARNING card must not be capped", "learn-1" in ids)
        assertTrue("Overdue RELEARNING card must not be capped", "relearn-1" in ids)
        assertEquals(1, queue.count { it.status == CardStatus.REVIEW })
    }

    @Test
    fun `A-03 non-NEW cards with null dueAt are not counted as due in hierarchical deck stats`() {
        val now = 1_760_000_000_000L
        val deck = DeckEntity(id = "d1", title = "Parity Deck")
        val cards = listOf(
            CardEntity(id = "c-new", deckId = "d1", front = "Q1", back = "A1", status = CardStatus.NEW, dueAt = null),
            CardEntity(id = "c-learn-null", deckId = "d1", front = "Q2", back = "A2", status = CardStatus.LEARNING, dueAt = null),
            CardEntity(id = "c-learn-due", deckId = "d1", front = "Q3", back = "A3", status = CardStatus.LEARNING, dueAt = now - 1000L)
        )
        val modeStats = DeckOrganizer.computeDeckModeStats("d1", listOf(deck), cards, nowMs = now)
        assertEquals(1, modeStats.newCards)
        assertEquals(1, modeStats.dueCards)
        assertTrue(DeckOrganizer.isCardDueForRecall(cards[0], now))
        assertFalse(DeckOrganizer.isCardDueForRecall(cards[1], now))
        assertTrue(DeckOrganizer.isCardDueForRecall(cards[2], now))
    }

    @Test
    fun `archived subdecks are excluded from recursive stats and queues unless includeArchived is true`() {
        val parent = DeckEntity(id = "root", title = "Pharmacology", isMainDeck = true, isArchived = false)
        val activeChild = DeckEntity(id = "sub-active", title = "Autonomics", parentDeckId = "root", isArchived = false)
        val archivedChild = DeckEntity(id = "sub-arch", title = "Legacy Drugs", parentDeckId = "root", isArchived = true)
        val allDecks = listOf(parent, activeChild, archivedChild)
        val cards = listOf(
            CardEntity(id = "c1", deckId = "sub-active", front = "Q1", back = "A1", status = CardStatus.NEW),
            CardEntity(id = "c2", deckId = "sub-arch", front = "Q2", back = "A2", status = CardStatus.NEW)
        )

        assertEquals(
            listOf("root", "sub-active"),
            DeckOrganizer.collectDescendantDeckIds("root", allDecks, includeArchived = false)
        )
        assertEquals(
            listOf("root", "sub-active", "sub-arch"),
            DeckOrganizer.collectDescendantDeckIds("root", allDecks, includeArchived = true)
        )

        val modeStats = DeckOrganizer.computeDeckModeStats("root", allDecks, cards)
        assertEquals(1, modeStats.totalCards)
        assertEquals(1, modeStats.childDeckCount)

        val hierarchical = DeckOrganizer.computeHierarchicalDeckStats(allDecks, cards, emptyList())
        assertEquals(1, hierarchical.getValue("root").totalCards)
        assertFalse(hierarchical.containsKey("sub-arch"))
    }
}



