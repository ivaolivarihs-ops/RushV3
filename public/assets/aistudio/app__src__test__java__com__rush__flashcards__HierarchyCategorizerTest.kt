package com.rush.flashcards

import com.rush.flashcards.data.backup.ApkjBackupManager
import com.rush.flashcards.data.backup.ApkjPayload
import com.rush.flashcards.data.backup.ExportScope
import com.rush.flashcards.data.local.entity.CardEntity
import com.rush.flashcards.data.local.entity.CardStatus
import com.rush.flashcards.data.local.entity.DeckEntity
import com.rush.flashcards.data.local.entity.ReviewHistoryEntity
import com.rush.flashcards.data.local.entity.ReviewRating
import com.rush.flashcards.domain.AnalyticsEngine
import com.rush.flashcards.domain.DeckMasterySortMode
import com.rush.flashcards.domain.HierarchyCategorizer
import com.rush.flashcards.domain.HierarchyLevel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId

class HierarchyCategorizerTest {

    @Test
    fun `automatically detects nursing Course, Major Topic, Subtopic, and Specific Learning Area and skips missing Program`() {
        val ms = DeckEntity(id = "d_ms", title = "Medical-Surgical Nursing", isMainDeck = true)
        val resp = DeckEntity(id = "d_resp", title = "Respiratory", parentDeckId = "d_ms", isMainDeck = true)
        val asthma = DeckEntity(id = "d_asthma", title = "Asthma", parentDeckId = "d_resp", isMainDeck = true)
        val asthmaMeds = DeckEntity(id = "d_asthma_meds", title = "Medications", parentDeckId = "d_asthma")
        val copd = DeckEntity(id = "d_copd", title = "COPD", parentDeckId = "d_resp")
        val cardio = DeckEntity(id = "d_cardio", title = "Cardiovascular", parentDeckId = "d_ms", isMainDeck = true)
        val htn = DeckEntity(id = "d_htn", title = "Hypertension", parentDeckId = "d_cardio")

        val decks = listOf(ms, resp, asthma, asthmaMeds, copd, cardio, htn)
        val meta = HierarchyCategorizer.reconcileMetadata(decks, emptyList(), emptyList(), existing = null)

        assertEquals(HierarchyLevel.COURSE, HierarchyCategorizer.getAssignedLevel(meta.records["d_ms"]))
        assertEquals(HierarchyLevel.MAJOR_TOPIC, HierarchyCategorizer.getAssignedLevel(meta.records["d_resp"]))
        assertEquals(HierarchyLevel.MAJOR_TOPIC, HierarchyCategorizer.getAssignedLevel(meta.records["d_cardio"]))
        assertEquals(HierarchyLevel.SUBTOPIC, HierarchyCategorizer.getAssignedLevel(meta.records["d_asthma"]))
        assertEquals(HierarchyLevel.SUBTOPIC, HierarchyCategorizer.getAssignedLevel(meta.records["d_copd"]))
        assertEquals(HierarchyLevel.SUBTOPIC, HierarchyCategorizer.getAssignedLevel(meta.records["d_htn"]))
        assertEquals(HierarchyLevel.SPECIFIC_LEARNING_AREA, HierarchyCategorizer.getAssignedLevel(meta.records["d_asthma_meds"]))

        // Program level should be skipped cleanly when not present
        assertNull(meta.records["d_ms"]?.hierarchy?.get(HierarchyLevel.PROGRAM.key))
        assertEquals(
            "Medical-Surgical Nursing › Respiratory › Asthma › Medications",
            HierarchyCategorizer.formatHierarchyPath(meta.records["d_asthma_meds"])
        )
    }

    @Test
    fun `prevents misclassifying standalone disease as Course and supports manual override and reset`() {
        val asthmaOnly = DeckEntity(id = "d_asthma", title = "Asthma")
        val medsOnly = DeckEntity(id = "d_meds", title = "Nursing Management")
        val decks = listOf(asthmaOnly, medsOnly)

        val initial = HierarchyCategorizer.reconcileMetadata(decks, emptyList(), emptyList(), null)
        assertEquals(HierarchyLevel.SUBTOPIC, HierarchyCategorizer.getAssignedLevel(initial.records["d_asthma"]))
        assertEquals(HierarchyLevel.SPECIFIC_LEARNING_AREA, HierarchyCategorizer.getAssignedLevel(initial.records["d_meds"]))

        val overridden = HierarchyCategorizer.setManualDeckCategorization(
            existing = initial,
            decks = decks,
            cards = emptyList(),
            categories = emptyList(),
            deckId = "d_asthma",
            assignedLevel = HierarchyLevel.MAJOR_TOPIC
        )
        assertEquals(HierarchyLevel.MAJOR_TOPIC, HierarchyCategorizer.getAssignedLevel(overridden.records["d_asthma"]))
        assertEquals(HierarchyCategorizer.SOURCE_MANUAL, overridden.records["d_asthma"]?.source)

        val reset = HierarchyCategorizer.resetDeckCategorizationToAuto(
            existing = overridden,
            decks = decks,
            cards = emptyList(),
            categories = emptyList(),
            deckId = "d_asthma"
        )
        assertEquals(HierarchyLevel.SUBTOPIC, HierarchyCategorizer.getAssignedLevel(reset.records["d_asthma"]))
        assertEquals(HierarchyCategorizer.SOURCE_AUTO, reset.records["d_asthma"]?.source)
    }

    @Test
    fun `persists categorization metadata inside rush archive and builds unified mastery and hierarchy tree`() {
        val now = 1_750_000_000_000L
        val ms = DeckEntity(id = "d_ms", title = "Medical-Surgical Nursing", isMainDeck = true)
        val resp = DeckEntity(id = "d_resp", title = "Respiratory", parentDeckId = "d_ms", isMainDeck = true)
        val asthma = DeckEntity(id = "d_asthma", title = "Asthma", parentDeckId = "d_resp")
        val copd = DeckEntity(id = "d_copd", title = "COPD", parentDeckId = "d_resp")
        val decks = listOf(ms, resp, asthma, copd)

        val cards = listOf(
            CardEntity(
                id = "c1",
                deckId = "d_asthma",
                front = "First-line reliever for acute asthma?",
                back = "Albuterol (SABA)",
                status = CardStatus.REVIEW,
                reviewCount = 4,
                correctCount = 4,
                stability = 14.0,
                difficulty = 3.5,
                lastReviewedAt = now - 86_400_000L
            ),
            CardEntity(
                id = "c2",
                deckId = "d_copd",
                front = "Target SpO2 in COPD?",
                back = "88-92%",
                status = CardStatus.RELEARNING,
                reviewCount = 4,
                correctCount = 1,
                lapses = 3,
                stability = 1.2,
                difficulty = 7.8,
                lastReviewedAt = now - 86_400_000L
            )
        )
        val history = listOf(
            ReviewHistoryEntity(
                id = "h1", cardId = "c1", deckId = "d_asthma", rating = ReviewRating.GOOD,
                previousIntervalDays = 1.0, newIntervalDays = 4.0, dueAt = now + 345_600_000L,
                difficultyAfter = 3.8, stabilityAfter = 4.0, reviewedAt = now - 200_000L, sessionId = "s1"
            ),
            ReviewHistoryEntity(
                id = "h2", cardId = "c1", deckId = "d_asthma", rating = ReviewRating.EASY,
                previousIntervalDays = 4.0, newIntervalDays = 10.0, dueAt = now + 864_000_000L,
                difficultyAfter = 3.4, stabilityAfter = 10.0, reviewedAt = now - 100_000L, sessionId = "s1"
            ),
            ReviewHistoryEntity(
                id = "h3", cardId = "c1", deckId = "d_asthma", rating = ReviewRating.GOOD,
                previousIntervalDays = 10.0, newIntervalDays = 14.0, dueAt = now + 1_209_600_000L,
                difficultyAfter = 3.5, stabilityAfter = 14.0, reviewedAt = now - 50_000L, sessionId = "s2"
            ),
            ReviewHistoryEntity(
                id = "h4", cardId = "c2", deckId = "d_copd", rating = ReviewRating.AGAIN,
                previousIntervalDays = 1.0, newIntervalDays = 0.2, dueAt = now + 17_280_000L,
                difficultyAfter = 7.4, stabilityAfter = 0.5, reviewedAt = now - 200_000L, sessionId = "s1"
            ),
            ReviewHistoryEntity(
                id = "h5", cardId = "c2", deckId = "d_copd", rating = ReviewRating.AGAIN,
                previousIntervalDays = 0.2, newIntervalDays = 0.1, dueAt = now + 8_640_000L,
                difficultyAfter = 8.0, stabilityAfter = 0.4, reviewedAt = now - 100_000L, sessionId = "s1"
            ),
            ReviewHistoryEntity(
                id = "h6", cardId = "c2", deckId = "d_copd", rating = ReviewRating.GOOD,
                previousIntervalDays = 0.1, newIntervalDays = 1.2, dueAt = now + 103_680_000L,
                difficultyAfter = 7.8, stabilityAfter = 1.2, reviewedAt = now - 50_000L, sessionId = "s2"
            )
        )

        val initialMeta = HierarchyCategorizer.reconcileMetadata(decks, cards, emptyList(), null, now)
        val confirmedMeta = HierarchyCategorizer.confirmDeckCategorization(initialMeta, decks, cards, emptyList(), "d_ms", now)

        val backupManager = ApkjBackupManager()
        val payload = ApkjPayload(
            decks = decks,
            cards = cards,
            reviewHistory = history,
            categorizationMetadata = confirmedMeta
        )
        val bytes = backupManager.writeToByteArray(payload, ExportScope.FULL)
        val restored = backupManager.readFromByteArray(bytes)

        assertEquals(4, restored.manifest.classifiedDeckCount)
        assertEquals(1, restored.manifest.manualOverrideCount)
        assertNotNull(restored.payload.categorizationMetadata)
        assertEquals(
            HierarchyCategorizer.SOURCE_CONFIRMED,
            restored.payload.categorizationMetadata?.records?.get("d_ms")?.source
        )

        val dashboard = AnalyticsEngine.buildDashboard(
            decks = restored.payload.decks,
            cards = restored.payload.cards,
            history = restored.payload.reviewHistory,
            today = LocalDate.of(2025, 6, 15),
            zoneId = ZoneId.of("UTC"),
            categorizationMetadata = restored.payload.categorizationMetadata
        )

        assertEquals(listOf("d_ms"), dashboard.courseMasteryDecks.map { it.deck.id })
        assertTrue(dashboard.topicMasteryDecks.map { it.deck.id }.containsAll(listOf("d_resp", "d_asthma", "d_copd")))
        assertFalse(dashboard.hierarchyTree.isEmpty())
        assertEquals("Medical-Surgical Nursing", dashboard.hierarchyTree.first().name)
        assertEquals(HierarchyLevel.COURSE, dashboard.hierarchyTree.first().level)
        assertEquals(1, dashboard.hierarchyTree.first().childCount)

        // Lazy children are loaded on demand via computeHierarchyChildren
        val msChildren = AnalyticsEngine.computeHierarchyChildren(
            index = dashboard.hierarchyIndex,
            parentId = dashboard.hierarchyTree.first().id,
            offset = 0,
            limit = AnalyticsEngine.HIERARCHY_BATCH_SIZE
        )
        assertEquals(1, msChildren.items.size)
        assertEquals("Respiratory", msChildren.items.first().name)
        assertFalse(msChildren.hasMore)

        val respChildren = AnalyticsEngine.computeHierarchyChildren(
            index = dashboard.hierarchyIndex,
            parentId = msChildren.items.first().id,
            offset = 0,
            limit = AnalyticsEngine.HIERARCHY_BATCH_SIZE
        )
        assertEquals(2, respChildren.items.size)

        val sortedByMastery = AnalyticsEngine.sortDeckMasteryItems(
            dashboard.topicMasteryDecks.filter { it.deck.id in setOf("d_asthma", "d_copd") },
            DeckMasterySortMode.HIGHEST_MASTERY
        )
        assertEquals("d_asthma", sortedByMastery.first().deck.id)

        val toggled = AnalyticsEngine.toggleDeckMasterySortDirection(DeckMasterySortMode.HIGHEST_MASTERY)
        assertEquals(DeckMasterySortMode.LOWEST_MASTERY, toggled)
    }

    @Test
    fun `auto-confirms valid existing categories, paginates in batches of 10 (5 for Programs), sorts pinned first, and syncs persistent categories without duplicates`() {
        assertEquals(5, AnalyticsEngine.HIERARCHY_PROGRAM_BATCH_SIZE)
        assertEquals(10, AnalyticsEngine.HIERARCHY_BATCH_SIZE)
        val catBsn = com.rush.flashcards.data.local.entity.CategoryEntity(
            id = "cat_bsn",
            name = "BSN",
            level = com.rush.flashcards.data.local.entity.CategoryLevel.PROGRAM,
            isPinned = true
        )
        val course = DeckEntity(
            id = "d_course",
            title = "Medical-Surgical Nursing",
            programCategoryId = "cat_bsn",
            categoryId = "cat_bsn",
            isMainDeck = true
        )
        val topics = (1..25).map { idx ->
            DeckEntity(
                id = "d_topic_$idx",
                title = "Respiratory Unit $idx",
                parentDeckId = "d_course",
                programCategoryId = "cat_bsn",
                categoryId = "cat_bsn",
                sortOrder = idx,
                isPinned = idx == 25
            )
        }
        val decks = listOf(course) + topics
        val meta = HierarchyCategorizer.reconcileMetadata(decks, emptyList(), listOf(catBsn), null)

        // Valid existing category automatically confirms hierarchy without prompting
        assertEquals(HierarchyCategorizer.SOURCE_CONFIRMED, meta.records["d_course"]?.source)
        assertNotNull(meta.records["d_course"]?.confirmedAt)

        // Persistent auto-category sync creates Course/Topics cleanly and is idempotent
        val syncPlan1 = HierarchyCategorizer.computeAutoCategorySyncPlan(
            decks = decks,
            cards = emptyList(),
            categories = listOf(catBsn),
            existingMetadata = meta
        )
        assertTrue(syncPlan1.categoriesToInsert.any {
            it.level == com.rush.flashcards.data.local.entity.CategoryLevel.COURSE &&
                it.name == "Medical-Surgical Nursing" &&
                it.parentCategoryId == "cat_bsn"
        })
        val mergedCats = listOf(catBsn) + syncPlan1.categoriesToInsert
        val updatedById = syncPlan1.decksToUpdate.associateBy { it.id }
        val mergedDecks = decks.map { updatedById[it.id] ?: it }
        val syncPlan2 = HierarchyCategorizer.computeAutoCategorySyncPlan(
            decks = mergedDecks,
            cards = emptyList(),
            categories = mergedCats,
            existingMetadata = syncPlan1.updatedMetadata
        )
        assertTrue(syncPlan2.categoriesToInsert.isEmpty())
        assertTrue(syncPlan2.decksToUpdate.isEmpty())

        val dashboard = AnalyticsEngine.buildDashboard(
            decks = decks,
            cards = emptyList(),
            history = emptyList(),
            categories = listOf(catBsn),
            today = LocalDate.of(2025, 6, 15),
            zoneId = ZoneId.of("UTC"),
            categorizationMetadata = meta
        )
        assertEquals(1, dashboard.hierarchyTree.size) // BSN root
        val bsnNode = dashboard.hierarchyTree.first()
        assertTrue(bsnNode.isPinned)
        assertEquals(0, bsnNode.newCards)
        assertEquals(0, bsnNode.learningCards)
        assertEquals(0, bsnNode.reviewCards)
        assertTrue(bsnNode.children.isEmpty()) // Eager tree stays lightweight

        val coursesBatch = AnalyticsEngine.computeHierarchyChildren(
            dashboard.hierarchyIndex,
            bsnNode.id,
            0,
            AnalyticsEngine.HIERARCHY_BATCH_SIZE
        )
        assertEquals(1, coursesBatch.items.size)
        val courseNode = coursesBatch.items.first()
        assertEquals(25, courseNode.childCount)

        val batch1 = AnalyticsEngine.computeHierarchyChildren(
            dashboard.hierarchyIndex,
            courseNode.id,
            0,
            AnalyticsEngine.HIERARCHY_BATCH_SIZE
        )
        assertEquals(10, batch1.items.size)
        assertEquals(25, batch1.totalCount)
        assertTrue(batch1.hasMore)
        // Pinned 25th deck sorts first
        assertEquals("Respiratory Unit 25", batch1.items.first().name)
        assertTrue(batch1.items.first().isPinned)

        val batch2 = AnalyticsEngine.computeHierarchyChildren(
            dashboard.hierarchyIndex,
            courseNode.id,
            10,
            AnalyticsEngine.HIERARCHY_BATCH_SIZE
        )
        assertEquals(10, batch2.items.size)
        assertTrue(batch2.hasMore)

        val batch3 = AnalyticsEngine.computeHierarchyChildren(
            dashboard.hierarchyIndex,
            courseNode.id,
            20,
            AnalyticsEngine.HIERARCHY_BATCH_SIZE
        )
        assertEquals(5, batch3.items.size)
        assertFalse(batch3.hasMore)
    }

    @Test
    fun `setting root deck to Program strictly cascades Course, Major Topic, Subtopic, and Specific Learning Area to all subdecks`() {
        val root = DeckEntity(id = "d_root", title = "Nursing Board Prep", isMainDeck = true)
        val childCourse1 = DeckEntity(id = "d_c1", title = "Asthma", parentDeckId = "d_root", isMainDeck = true)
        val childCourse2 = DeckEntity(id = "d_c2", title = "Medications", parentDeckId = "d_root")
        val majorTopic = DeckEntity(id = "d_mt", title = "Unit 1", parentDeckId = "d_c1", isMainDeck = true)
        val subtopic = DeckEntity(id = "d_st", title = "Pathophysiology", parentDeckId = "d_mt", isMainDeck = true)
        val learningArea = DeckEntity(id = "d_sla", title = "Clinical Drills", parentDeckId = "d_st")
        val decks = listOf(root, childCourse1, childCourse2, majorTopic, subtopic, learningArea)

        val initial = HierarchyCategorizer.reconcileMetadata(decks, emptyList(), emptyList(), null)
        val updated = HierarchyCategorizer.setManualDeckCategorization(
            existing = initial,
            decks = decks,
            cards = emptyList(),
            categories = emptyList(),
            deckId = "d_root",
            assignedLevel = HierarchyLevel.PROGRAM,
            customNodeNames = mapOf(HierarchyLevel.PROGRAM to "Nursing Board Prep")
        )

        assertEquals(HierarchyLevel.PROGRAM, HierarchyCategorizer.getAssignedLevel(updated.records["d_root"]))
        assertEquals(HierarchyLevel.COURSE, HierarchyCategorizer.getAssignedLevel(updated.records["d_c1"]))
        assertEquals(HierarchyLevel.COURSE, HierarchyCategorizer.getAssignedLevel(updated.records["d_c2"]))
        assertEquals(HierarchyLevel.MAJOR_TOPIC, HierarchyCategorizer.getAssignedLevel(updated.records["d_mt"]))
        assertEquals(HierarchyLevel.SUBTOPIC, HierarchyCategorizer.getAssignedLevel(updated.records["d_st"]))
        assertEquals(HierarchyLevel.SPECIFIC_LEARNING_AREA, HierarchyCategorizer.getAssignedLevel(updated.records["d_sla"]))
    }
}
