package com.rush.flashcards

import com.rush.flashcards.data.backup.ApkjBackupManager
import com.rush.flashcards.data.backup.ApkjPayload
import com.rush.flashcards.data.backup.ExportScope
import com.rush.flashcards.data.backup.HierarchicalCategorizationMetadataDto
import com.rush.flashcards.data.local.entity.CardEntity
import com.rush.flashcards.data.local.entity.CardStatus
import com.rush.flashcards.data.local.entity.CategoryEntity
import com.rush.flashcards.data.local.entity.CategoryLevel
import com.rush.flashcards.data.local.entity.DeckEntity
import com.rush.flashcards.data.local.entity.ReviewHistoryEntity
import com.rush.flashcards.data.local.entity.ReviewRating
import com.rush.flashcards.domain.AnalyticsEngine
import com.rush.flashcards.domain.DeckMasterySortMode
import com.rush.flashcards.domain.DeckOrganizer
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
    fun `top-level deck is PROGRAM, immediate subdecks are COURSE, and deeper descendants cascade strictly`() {
        val nursing = DeckEntity(id = "d_nursing", title = "NURSING", isMainDeck = true)
        val chn = DeckEntity(id = "d_chn", title = "Community Health Nursing", parentDeckId = "d_nursing", isMainDeck = true)
        val ms = DeckEntity(id = "d_ms", title = "Medical-Surgical Nursing", parentDeckId = "d_nursing", isMainDeck = true)
        val resp = DeckEntity(id = "d_resp", title = "Respiratory", parentDeckId = "d_ms", isMainDeck = true)
        val asthma = DeckEntity(id = "d_asthma", title = "Asthma", parentDeckId = "d_resp", isMainDeck = true)
        val asthmaMeds = DeckEntity(id = "d_asthma_meds", title = "Medications", parentDeckId = "d_asthma")
        val copd = DeckEntity(id = "d_copd", title = "COPD", parentDeckId = "d_resp")
        val cardio = DeckEntity(id = "d_cardio", title = "Cardiovascular", parentDeckId = "d_ms", isMainDeck = true)
        val htn = DeckEntity(id = "d_htn", title = "Hypertension", parentDeckId = "d_cardio")

        val decks = listOf(nursing, chn, ms, resp, asthma, asthmaMeds, copd, cardio, htn)
        val meta = HierarchyCategorizer.reconcileMetadata(decks, emptyList(), emptyList(), existing = null)

        assertEquals(HierarchyCategorizer.CURRENT_SCHEMA_VERSION, meta.schemaVersion)
        assertEquals(HierarchyLevel.PROGRAM, HierarchyCategorizer.getAssignedLevel(meta.records["d_nursing"]))
        assertEquals(HierarchyLevel.COURSE, HierarchyCategorizer.getAssignedLevel(meta.records["d_chn"]))
        assertEquals(HierarchyLevel.COURSE, HierarchyCategorizer.getAssignedLevel(meta.records["d_ms"]))
        assertEquals(HierarchyLevel.MAJOR_TOPIC, HierarchyCategorizer.getAssignedLevel(meta.records["d_resp"]))
        assertEquals(HierarchyLevel.MAJOR_TOPIC, HierarchyCategorizer.getAssignedLevel(meta.records["d_cardio"]))
        assertEquals(HierarchyLevel.SUBTOPIC, HierarchyCategorizer.getAssignedLevel(meta.records["d_asthma"]))
        assertEquals(HierarchyLevel.SUBTOPIC, HierarchyCategorizer.getAssignedLevel(meta.records["d_copd"]))
        assertEquals(HierarchyLevel.SUBTOPIC, HierarchyCategorizer.getAssignedLevel(meta.records["d_htn"]))
        assertEquals(HierarchyLevel.SPECIFIC_LEARNING_AREA, HierarchyCategorizer.getAssignedLevel(meta.records["d_asthma_meds"]))

        assertEquals("NURSING", HierarchyCategorizer.formatHierarchyPath(meta.records["d_nursing"]))
        assertEquals(
            "NURSING › Medical-Surgical Nursing › Respiratory › Asthma › Medications",
            HierarchyCategorizer.formatHierarchyPath(meta.records["d_asthma_meds"])
        )
        assertNull(meta.records["d_resp"]?.hierarchy?.get(HierarchyLevel.SUBTOPIC.key))
    }

    @Test
    fun `moving a deck under another parent updates the deck and descendants while preventing circular references`() {
        val progA = DeckEntity(id = "d_prog_a", title = "BS Nursing", isMainDeck = true)
        val progB = DeckEntity(id = "d_prog_b", title = "Medical-Surgical Nursing", isMainDeck = true)
        val resp = DeckEntity(id = "d_resp", title = "Respiratory", parentDeckId = "d_prog_b")
        val asthma = DeckEntity(id = "d_asthma", title = "Asthma", parentDeckId = "d_resp")
        val initialDecks = listOf(progA, progB, resp, asthma)

        val initialMeta = HierarchyCategorizer.reconcileMetadata(initialDecks, emptyList(), emptyList(), null)
        assertEquals(HierarchyLevel.PROGRAM, HierarchyCategorizer.getAssignedLevel(initialMeta.records["d_prog_b"]))
        assertEquals(HierarchyLevel.COURSE, HierarchyCategorizer.getAssignedLevel(initialMeta.records["d_resp"]))
        assertEquals(HierarchyLevel.MAJOR_TOPIC, HierarchyCategorizer.getAssignedLevel(initialMeta.records["d_asthma"]))

        // Cycle protection
        assertTrue(DeckOrganizer.wouldCreateCycle("d_prog_a", "d_prog_a", initialDecks))
        assertTrue(DeckOrganizer.wouldCreateCycle("d_prog_b", "d_asthma", initialDecks))
        assertFalse(DeckOrganizer.wouldCreateCycle("d_prog_b", "d_prog_a", initialDecks))

        // Move Medical-Surgical Nursing under BS Nursing
        val movedDecks = initialDecks.map {
            if (it.id == "d_prog_b") it.copy(parentDeckId = "d_prog_a", isMainDeck = false) else it
        }
        val afterMove = HierarchyCategorizer.reconcileMetadata(movedDecks, emptyList(), emptyList(), initialMeta)
        assertEquals(HierarchyLevel.PROGRAM, HierarchyCategorizer.getAssignedLevel(afterMove.records["d_prog_a"]))
        assertEquals(HierarchyLevel.COURSE, HierarchyCategorizer.getAssignedLevel(afterMove.records["d_prog_b"]))
        assertEquals(HierarchyLevel.MAJOR_TOPIC, HierarchyCategorizer.getAssignedLevel(afterMove.records["d_resp"]))
        assertEquals(HierarchyLevel.SUBTOPIC, HierarchyCategorizer.getAssignedLevel(afterMove.records["d_asthma"]))
    }

    @Test
    fun `manual overrides persist across reconciliation and legacy v1 migration, and reset cascades cleanly`() {
        val nursing = DeckEntity(id = "d_nursing", title = "NURSING", isMainDeck = true)
        val course = DeckEntity(id = "d_course", title = "Asthma", parentDeckId = "d_nursing")
        val topic = DeckEntity(id = "d_topic", title = "Medications", parentDeckId = "d_course")
        val decks = listOf(nursing, course, topic)

        val initial = HierarchyCategorizer.reconcileMetadata(decks, emptyList(), emptyList(), null)
        assertEquals(HierarchyLevel.PROGRAM, HierarchyCategorizer.getAssignedLevel(initial.records["d_nursing"]))
        assertEquals(HierarchyLevel.COURSE, HierarchyCategorizer.getAssignedLevel(initial.records["d_course"]))
        assertEquals(HierarchyLevel.MAJOR_TOPIC, HierarchyCategorizer.getAssignedLevel(initial.records["d_topic"]))

        val overridden = HierarchyCategorizer.setManualDeckCategorization(
            existing = initial,
            decks = decks,
            cards = emptyList(),
            categories = emptyList(),
            deckId = "d_course",
            assignedLevel = HierarchyLevel.SUBTOPIC
        )
        assertEquals(HierarchyLevel.SUBTOPIC, HierarchyCategorizer.getAssignedLevel(overridden.records["d_course"]))
        assertEquals(HierarchyCategorizer.SOURCE_MANUAL, overridden.records["d_course"]?.source)
        // Non-manual child cascades beneath the manual override
        assertEquals(HierarchyLevel.SPECIFIC_LEARNING_AREA, HierarchyCategorizer.getAssignedLevel(overridden.records["d_topic"]))

        // Legacy v1 metadata migration fixes auto records without overwriting manual override
        val legacyMeta = HierarchicalCategorizationMetadataDto(
            schemaVersion = 1,
            updatedAt = 1000L,
            records = overridden.records + (
                "d_nursing" to overridden.records["d_nursing"]!!.copy(
                    assignedLevel = HierarchyLevel.COURSE.key,
                    source = HierarchyCategorizer.SOURCE_AUTO
                )
            )
        )
        val migrated = HierarchyCategorizer.reconcileMetadata(decks, emptyList(), emptyList(), legacyMeta)
        assertEquals(HierarchyCategorizer.CURRENT_SCHEMA_VERSION, migrated.schemaVersion)
        assertEquals(HierarchyLevel.PROGRAM, HierarchyCategorizer.getAssignedLevel(migrated.records["d_nursing"]))
        assertEquals(HierarchyLevel.SUBTOPIC, HierarchyCategorizer.getAssignedLevel(migrated.records["d_course"]))
        assertEquals(HierarchyCategorizer.SOURCE_MANUAL, migrated.records["d_course"]?.source)

        // Resetting manual override reverts both deck and non-manual descendant back to structural auto levels
        val reset = HierarchyCategorizer.resetDeckCategorizationToAuto(
            existing = migrated,
            decks = decks,
            cards = emptyList(),
            categories = emptyList(),
            deckId = "d_course"
        )
        assertEquals(HierarchyLevel.COURSE, HierarchyCategorizer.getAssignedLevel(reset.records["d_course"]))
        assertEquals(HierarchyCategorizer.SOURCE_AUTO, reset.records["d_course"]?.source)
        assertEquals(HierarchyLevel.MAJOR_TOPIC, HierarchyCategorizer.getAssignedLevel(reset.records["d_topic"]))
    }

    @Test
    fun `persists categorization metadata inside rush archive and builds unified mastery and nested Categorical Learning Progress tree`() {
        val now = 1_750_000_000_000L
        val bsn = DeckEntity(id = "d_bsn", title = "BS Nursing", isMainDeck = true)
        val ms = DeckEntity(id = "d_ms", title = "Medical-Surgical Nursing", parentDeckId = "d_bsn", isMainDeck = true)
        val resp = DeckEntity(id = "d_resp", title = "Respiratory", parentDeckId = "d_ms", isMainDeck = true)
        val asthma = DeckEntity(id = "d_asthma", title = "Asthma", parentDeckId = "d_resp")
        val copd = DeckEntity(id = "d_copd", title = "COPD", parentDeckId = "d_resp")
        val decks = listOf(bsn, ms, resp, asthma, copd)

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
        val manualMeta = HierarchyCategorizer.setManualDeckCategorization(
            existing = initialMeta,
            decks = decks,
            cards = cards,
            categories = emptyList(),
            deckId = "d_ms",
            assignedLevel = HierarchyLevel.COURSE,
            now = now
        )

        val backupManager = ApkjBackupManager()
        val payload = ApkjPayload(
            decks = decks,
            cards = cards,
            reviewHistory = history,
            categorizationMetadata = manualMeta
        )
        val bytes = backupManager.writeToByteArray(payload, ExportScope.FULL)
        val restored = backupManager.readFromByteArray(bytes)

        assertEquals(5, restored.manifest.classifiedDeckCount)
        assertEquals(1, restored.manifest.manualOverrideCount)
        assertNotNull(restored.payload.categorizationMetadata)
        assertEquals(
            HierarchyCategorizer.SOURCE_MANUAL,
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
        assertEquals("BS Nursing", dashboard.hierarchyTree.first().name)
        assertEquals(HierarchyLevel.PROGRAM, dashboard.hierarchyTree.first().level)
        assertEquals(2, dashboard.hierarchyTree.first().totalCards)
        assertEquals(1, dashboard.hierarchyTree.first().childCount)

        // Lazy children load on demand via computeHierarchyChildren
        val bsnChildren = AnalyticsEngine.computeHierarchyChildren(
            index = dashboard.hierarchyIndex,
            parentId = dashboard.hierarchyTree.first().id,
            offset = 0,
            limit = AnalyticsEngine.HIERARCHY_BATCH_SIZE
        )
        assertEquals(1, bsnChildren.items.size)
        assertEquals("Medical-Surgical Nursing", bsnChildren.items.first().name)
        assertEquals(HierarchyLevel.COURSE, bsnChildren.items.first().level)

        val msChildren = AnalyticsEngine.computeHierarchyChildren(
            index = dashboard.hierarchyIndex,
            parentId = bsnChildren.items.first().id,
            offset = 0,
            limit = AnalyticsEngine.HIERARCHY_BATCH_SIZE
        )
        assertEquals(1, msChildren.items.size)
        assertEquals("Respiratory", msChildren.items.first().name)
        assertEquals(HierarchyLevel.MAJOR_TOPIC, msChildren.items.first().level)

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
    fun `paginates in batches of 10 (5 for Programs), sorts pinned first, surfaces user-created categories, and syncs persistent categories idempotently`() {
        assertEquals(5, AnalyticsEngine.HIERARCHY_PROGRAM_BATCH_SIZE)
        assertEquals(10, AnalyticsEngine.HIERARCHY_BATCH_SIZE)
        val bsnDeck = DeckEntity(
            id = "d_bsn",
            title = "BSN",
            isPinned = true,
            isMainDeck = true
        )
        val courses = (1..25).map { idx ->
            DeckEntity(
                id = "d_course_$idx",
                title = "Nursing Course $idx",
                parentDeckId = "d_bsn",
                sortOrder = idx,
                isPinned = idx == 25
            )
        }
        val standaloneCat = CategoryEntity(
            id = "cat_custom_med",
            name = "Doctor of Medicine",
            level = CategoryLevel.PROGRAM
        )
        val decks = listOf(bsnDeck) + courses
        val meta = HierarchyCategorizer.reconcileMetadata(decks, emptyList(), listOf(standaloneCat), null)

        // Persistent auto-category sync creates Program/Course cleanly and is idempotent
        val syncPlan1 = HierarchyCategorizer.computeAutoCategorySyncPlan(
            decks = decks,
            cards = emptyList(),
            categories = listOf(standaloneCat),
            existingMetadata = meta
        )
        assertTrue(syncPlan1.categoriesToInsert.any {
            it.level == CategoryLevel.PROGRAM && it.name == "BSN"
        })
        assertTrue(syncPlan1.categoriesToInsert.any {
            it.level == CategoryLevel.COURSE && it.name == "Nursing Course 1"
        })
        val mergedCats = listOf(standaloneCat) + syncPlan1.categoriesToInsert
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
            categories = listOf(standaloneCat),
            today = LocalDate.of(2025, 6, 15),
            zoneId = ZoneId.of("UTC"),
            categorizationMetadata = meta
        )
        // Both BSN deck root and standalone user-created Program category appear
        assertEquals(2, dashboard.hierarchyTree.size)
        val bsnNode = dashboard.hierarchyTree.first { it.name == "BSN" }
        assertTrue(bsnNode.isPinned)
        assertEquals(25, bsnNode.childCount)
        assertTrue(bsnNode.children.isEmpty())

        val batch1 = AnalyticsEngine.computeHierarchyChildren(
            dashboard.hierarchyIndex,
            bsnNode.id,
            0,
            AnalyticsEngine.HIERARCHY_BATCH_SIZE
        )
        assertEquals(10, batch1.items.size)
        assertEquals(25, batch1.totalCount)
        assertTrue(batch1.hasMore)
        assertEquals("Nursing Course 25", batch1.items.first().name)
        assertEquals(HierarchyLevel.COURSE, batch1.items.first().level)
        assertTrue(batch1.items.first().isPinned)

        val batch2 = AnalyticsEngine.computeHierarchyChildren(
            dashboard.hierarchyIndex,
            bsnNode.id,
            10,
            AnalyticsEngine.HIERARCHY_BATCH_SIZE
        )
        assertEquals(10, batch2.items.size)
        assertTrue(batch2.hasMore)

        val batch3 = AnalyticsEngine.computeHierarchyChildren(
            dashboard.hierarchyIndex,
            bsnNode.id,
            20,
            AnalyticsEngine.HIERARCHY_BATCH_SIZE
        )
        assertEquals(5, batch3.items.size)
        assertFalse(batch3.hasMore)
    }

    @Test
    fun `nested modal stack helpers push, pop, prevent duplicates, resolve child titles, and reconcile live updates`() {
        val bsn = DeckEntity(id = "d_bsn", title = "BS Nursing", isMainDeck = true)
        val medSurg = DeckEntity(id = "d_ms", title = "Medical-Surgical", parentDeckId = "d_bsn")
        val resp = DeckEntity(id = "d_resp", title = "Respiratory", parentDeckId = "d_ms")
        val asthma = DeckEntity(id = "d_asthma", title = "Asthma", parentDeckId = "d_resp")
        val learnedCard = CardEntity(
            id = "c_1",
            deckId = "d_asthma",
            front = "Q1",
            back = "A1",
            status = CardStatus.REVIEW,
            stability = 14.0,
            difficulty = 4.0,
            reviewCount = 4,
            correctCount = 4
        )
        val newCard = CardEntity(
            id = "c_2",
            deckId = "d_asthma",
            front = "Q2",
            back = "A2",
            status = CardStatus.NEW
        )
        val decks = listOf(bsn, medSurg, resp, asthma)
        val meta = HierarchyCategorizer.reconcileMetadata(decks, listOf(learnedCard, newCard), emptyList(), null)
        val dashboard = AnalyticsEngine.buildDashboard(
            decks = decks,
            cards = listOf(learnedCard, newCard),
            history = emptyList(),
            categories = emptyList(),
            today = LocalDate.of(2025, 6, 15),
            zoneId = ZoneId.of("UTC"),
            categorizationMetadata = meta
        )

        val progNode = dashboard.hierarchyTree.first()
        assertEquals(2, progNode.totalCards)
        assertEquals(1, progNode.learnedCards)
        assertEquals("Courses", AnalyticsEngine.hierarchyLevelPluralTitle(AnalyticsEngine.nextHierarchyChildLevel(progNode.level)))

        val courseNode = AnalyticsEngine.computeHierarchyChildren(dashboard.hierarchyIndex, progNode.id).items.first()
        assertEquals("Major Topics", AnalyticsEngine.hierarchyLevelPluralTitle(AnalyticsEngine.nextHierarchyChildLevel(courseNode.level)))

        val topicNode = AnalyticsEngine.computeHierarchyChildren(dashboard.hierarchyIndex, courseNode.id).items.first()
        assertEquals("Subtopics", AnalyticsEngine.hierarchyLevelPluralTitle(AnalyticsEngine.nextHierarchyChildLevel(topicNode.level)))

        var stack = AnalyticsEngine.pushHierarchyModalNode(emptyList(), progNode)
        stack = AnalyticsEngine.pushHierarchyModalNode(stack, courseNode)
        stack = AnalyticsEngine.pushHierarchyModalNode(stack, topicNode)
        assertEquals(3, stack.size)

        // Pushing an ancestor truncates back without duplicates
        val truncated = AnalyticsEngine.pushHierarchyModalNode(stack, courseNode)
        assertEquals(listOf(progNode.id, courseNode.id), truncated.map { it.id })

        // Pop removes one level at a time
        val popped = AnalyticsEngine.popHierarchyModalNode(stack)
        assertEquals(2, popped.size)
        assertEquals(courseNode.id, popped.last().id)

        // Reconcile preserves depth and updates metrics from latest index
        val reconciled = AnalyticsEngine.reconcileHierarchyModalStack(stack, dashboard.hierarchyIndex)
        assertEquals(3, reconciled.size)
        assertEquals(1, reconciled.last().learnedCards)
    }

    @Test
    fun `uncategorized and normal decks skip auto-categories and Categorical Learning Progress until categorized or moved under a categorized parent`() {
        val nursing = DeckEntity(id = "d_nursing", title = "NURSING", isMainDeck = true)
        val quickDeck = DeckEntity(id = "d_quick", title = "12/27/26 0915", isMainDeck = false)
        val quickChild = DeckEntity(id = "d_quick_child", title = "Notes", parentDeckId = "d_quick")
        val decks = listOf(nursing, quickDeck, quickChild)
        val cards = listOf(
            CardEntity(id = "c_n", deckId = "d_nursing", front = "Q1", back = "A1"),
            CardEntity(id = "c_q", deckId = "d_quick", front = "Q2", back = "A2")
        )

        val markedMeta = HierarchyCategorizer.markDecksUncategorized(
            existing = null,
            deckIds = listOf("d_quick"),
            decks = decks
        )
        val syncPlan = HierarchyCategorizer.computeAutoCategorySyncPlan(
            decks = decks,
            cards = cards,
            categories = emptyList(),
            existingMetadata = markedMeta
        )

        // Quick deck and its child remain excluded with zero auto-cat rows created for them
        assertEquals(HierarchyCategorizer.LEVEL_UNCLASSIFIED, syncPlan.updatedMetadata.records["d_quick"]?.assignedLevel)
        assertEquals(HierarchyCategorizer.SOURCE_UNCATEGORIZED, syncPlan.updatedMetadata.records["d_quick"]?.source)
        assertEquals(HierarchyCategorizer.LEVEL_UNCLASSIFIED, syncPlan.updatedMetadata.records["d_quick_child"]?.assignedLevel)
        assertFalse(syncPlan.categoriesToInsert.any { it.name == "12/27/26 0915" })

        val dashboard = AnalyticsEngine.buildDashboard(
            decks = decks,
            cards = cards,
            history = emptyList(),
            categories = syncPlan.categoriesToInsert,
            today = LocalDate.of(2026, 12, 27),
            zoneId = ZoneId.of("UTC"),
            categorizationMetadata = syncPlan.updatedMetadata
        )
        assertEquals(1, dashboard.hierarchyTree.size)
        assertEquals("NURSING", dashboard.hierarchyTree.first().name)
        assertEquals(1, dashboard.hierarchyTree.first().totalCards)

        // Move quick deck under categorized NURSING deck -> inherits COURSE, child cascades to MAJOR_TOPIC
        val movedDecks = decks.map {
            if (it.id == "d_quick") it.copy(parentDeckId = "d_nursing") else it
        }
        val afterMove = HierarchyCategorizer.reconcileMetadata(movedDecks, cards, emptyList(), syncPlan.updatedMetadata)
        assertEquals(HierarchyLevel.COURSE, HierarchyCategorizer.getAssignedLevel(afterMove.records["d_quick"]))
        assertEquals(HierarchyLevel.MAJOR_TOPIC, HierarchyCategorizer.getAssignedLevel(afterMove.records["d_quick_child"]))

        // Direct category target inference derives level automatically without parent picker
        assertEquals(CategoryLevel.PROGRAM, HierarchyCategorizer.inferCategoryTargetForDeck("d_nursing", movedDecks, emptyList(), afterMove).first)
        assertEquals(CategoryLevel.COURSE, HierarchyCategorizer.inferCategoryTargetForDeck("d_quick", movedDecks, emptyList(), afterMove).first)
        assertEquals(CategoryLevel.TOPIC, HierarchyCategorizer.inferCategoryTargetForDeck("d_quick_child", movedDecks, emptyList(), afterMove).first)

        // Set as Normal Deck removes deck from hierarchy without losing cards
        val normalMeta = HierarchyCategorizer.setDeckAsNormal(afterMove, movedDecks, cards, emptyList(), "d_quick")
        assertEquals(HierarchyCategorizer.SOURCE_NORMAL, normalMeta.records["d_quick"]?.source)
        assertNull(HierarchyCategorizer.getAssignedLevel(normalMeta.records["d_quick"]))
    }

    @Test
    fun `marking decks uncategorized after category deletion prevents auto-sync resurrection`() {
        val deck = DeckEntity(id = "d_imp", title = "Cardiology")
        val card = CardEntity(id = "c_imp", deckId = "d_imp", front = "Q", back = "A")
        val initialPlan = HierarchyCategorizer.syncDetectedCategories(
            decks = listOf(deck),
            cards = listOf(card),
            history = emptyList(),
            existingCategories = emptyList(),
            existingMetadata = HierarchyCategorizer.reconcileMetadata(
                decks = listOf(deck),
                cards = listOf(card),
                history = emptyList(),
                existingMetadata = null
            )
        )
        assertEquals(1, initialPlan.categoriesToInsert.size)

        // Simulate deleting the category: deck loses refs and is marked UNCATEGORIZED
        val uncatMeta = HierarchyCategorizer.markDecksUncategorized(
            existingMetadata = initialPlan.updatedMetadata,
            decks = listOf(deck),
            cards = listOf(card),
            history = emptyList(),
            deckIds = setOf("d_imp")
        )
        val afterDeleteSync = HierarchyCategorizer.syncDetectedCategories(
            decks = listOf(deck),
            cards = listOf(card),
            history = emptyList(),
            existingCategories = emptyList(),
            existingMetadata = uncatMeta
        )
        assertTrue(afterDeleteSync.categoriesToInsert.isEmpty())
        assertEquals(HierarchyCategorizer.SOURCE_UNCATEGORIZED, afterDeleteSync.updatedMetadata.records["d_imp"]?.source)
    }
}


