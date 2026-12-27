package com.rush.flashcards

import com.rush.flashcards.data.backup.ApkjBackupManager
import com.rush.flashcards.data.backup.ApkjPayload
import com.rush.flashcards.data.backup.DeckCategorizationRecordDto
import com.rush.flashcards.data.backup.ExportScope
import com.rush.flashcards.data.backup.HierarchicalCategorizationMetadataDto
import com.rush.flashcards.data.backup.HierarchyNodeRefDto
import com.rush.flashcards.data.local.entity.CardEntity
import com.rush.flashcards.data.local.entity.CardStatus
import com.rush.flashcards.data.local.entity.CategoryEntity
import com.rush.flashcards.data.local.entity.CategoryLevel
import com.rush.flashcards.data.local.entity.DeckCategorizationEntity
import com.rush.flashcards.data.local.entity.DeckEntity
import com.rush.flashcards.domain.AnalyticsEngine
import com.rush.flashcards.domain.HierarchyCategorizer
import com.rush.flashcards.domain.HierarchyLevel
import com.rush.flashcards.domain.UndoRedoManager
import com.rush.flashcards.domain.UndoableAction
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream

class LargeDatasetScalabilityTest {

    @Test
    fun `DeckCategorizationEntity round-trips all hierarchy levels and metadata per normalized row`() {
        val dto = DeckCategorizationRecordDto(
            deckId = "deck-cardio-01",
            parentDeckId = "deck-medsurg-01",
            assignedLevel = HierarchyLevel.MAJOR_TOPIC.key,
            hierarchy = mapOf(
                HierarchyLevel.PROGRAM.key to HierarchyNodeRefDto(
                    id = "prog-nursing",
                    level = HierarchyLevel.PROGRAM.key,
                    name = "Nursing",
                    categoryId = "cat-prog-1"
                ),
                HierarchyLevel.COURSE.key to HierarchyNodeRefDto(
                    id = "course-medsurg",
                    level = HierarchyLevel.COURSE.key,
                    name = "Medical-Surgical Nursing",
                    categoryId = "cat-course-1",
                    parentId = "prog-nursing"
                ),
                HierarchyLevel.MAJOR_TOPIC.key to HierarchyNodeRefDto(
                    id = "topic-cardio",
                    level = HierarchyLevel.MAJOR_TOPIC.key,
                    name = "Cardiology",
                    categoryId = "cat-topic-1",
                    parentId = "course-medsurg"
                ),
                HierarchyLevel.SUBTOPIC.key to HierarchyNodeRefDto(
                    id = "sub-hf",
                    level = HierarchyLevel.SUBTOPIC.key,
                    name = "Heart Failure",
                    parentId = "topic-cardio"
                ),
                HierarchyLevel.SPECIFIC_LEARNING_AREA.key to HierarchyNodeRefDto(
                    id = "area-pharm",
                    level = HierarchyLevel.SPECIFIC_LEARNING_AREA.key,
                    name = "Beta Blockers",
                    parentId = "sub-hf"
                )
            ),
            source = "MANUAL",
            confidence = 0.98,
            updatedAt = 1_750_000_000_000L
        )

        val entity = DeckCategorizationEntity.fromDto(
            dto = dto,
            schemaVersion = HierarchyCategorizer.CURRENT_SCHEMA_VERSION
        )
        val restored = entity.toDto()

        assertEquals(dto.deckId, restored.deckId)
        assertEquals(dto.parentDeckId, restored.parentDeckId)
        assertEquals(dto.assignedLevel, restored.assignedLevel)
        assertEquals(dto.source, restored.source)
        assertEquals(dto.confidence, restored.confidence, 0.0001)
        assertEquals(dto.updatedAt, restored.updatedAt)
        assertEquals(dto.hierarchy.keys, restored.hierarchy.keys)
        assertEquals("Nursing", restored.hierarchy[HierarchyLevel.PROGRAM.key]?.name)
        assertEquals("cat-prog-1", restored.hierarchy[HierarchyLevel.PROGRAM.key]?.categoryId)
        assertEquals("Medical-Surgical Nursing", restored.hierarchy[HierarchyLevel.COURSE.key]?.name)
        assertEquals("cat-course-1", restored.hierarchy[HierarchyLevel.COURSE.key]?.categoryId)
        assertEquals("Cardiology", restored.hierarchy[HierarchyLevel.MAJOR_TOPIC.key]?.name)
        assertEquals("cat-topic-1", restored.hierarchy[HierarchyLevel.MAJOR_TOPIC.key]?.categoryId)
        assertEquals("Heart Failure", restored.hierarchy[HierarchyLevel.SUBTOPIC.key]?.name)
        assertEquals("Beta Blockers", restored.hierarchy[HierarchyLevel.SPECIFIC_LEARNING_AREA.key]?.name)
    }

    @Test
    fun `buildLazyHierarchyIndex shows strictly Programs at top level and never leaks or duplicates Major Topics`() {
        val nursing = CategoryEntity(id = "cat-prog-nursing", name = "Nursing", level = CategoryLevel.PROGRAM)
        val medSurg = CategoryEntity(
            id = "cat-course-ms",
            name = "Medical-Surgical",
            parentCategoryId = nursing.id,
            level = CategoryLevel.COURSE
        )
        val cardiology = CategoryEntity(
            id = "cat-topic-cardio",
            name = "Cardiology",
            parentCategoryId = medSurg.id,
            level = CategoryLevel.TOPIC
        )
        val orphanTopicCategory = CategoryEntity(
            id = "cat-topic-orphan",
            name = "Standalone Orphan Topic",
            parentCategoryId = null,
            level = CategoryLevel.TOPIC
        )

        val deckNested = DeckEntity(
            id = "d-nested",
            title = "Heart Failure",
            programCategoryId = nursing.id,
            courseCategoryId = medSurg.id,
            topicCategoryId = cardiology.id,
            isMainDeck = true
        )
        // Deck whose categorization record only has Major Topic (no Program in record) —
        // must attach cleanly under Nursing -> Medical-Surgical -> Cardiology instead of leaking to top level!
        val deckPartialRecord = DeckEntity(
            id = "d-partial",
            title = "Arrhythmias",
            topicCategoryId = cardiology.id,
            isMainDeck = true
        )
        val deckOrphanTopic = DeckEntity(
            id = "d-orphan",
            title = "Electrolytes",
            topicCategoryId = orphanTopicCategory.id,
            isMainDeck = true
        )

        val cards = listOf(
            CardEntity(
                id = "c1",
                deckId = deckNested.id,
                front = "Q1",
                back = "A1",
                status = CardStatus.REVIEW,
                stability = 12.0,
                intervalDays = 12.0,
                reviewCount = 3
            ),
            CardEntity(id = "c2", deckId = deckPartialRecord.id, front = "Q2", back = "A2", status = CardStatus.NEW),
            CardEntity(id = "c3", deckId = deckOrphanTopic.id, front = "Q3", back = "A3", status = CardStatus.NEW)
        )

        val metadata = HierarchicalCategorizationMetadataDto(
            schemaVersion = HierarchyCategorizer.CURRENT_SCHEMA_VERSION,
            records = mapOf(
                deckNested.id to DeckCategorizationRecordDto(
                    deckId = deckNested.id,
                    assignedLevel = HierarchyLevel.MAJOR_TOPIC.key,
                    source = HierarchyCategorizer.SOURCE_MANUAL,
                    hierarchy = mapOf(
                        HierarchyLevel.PROGRAM.key to HierarchyNodeRefDto(
                            id = "prog:nursing",
                            level = HierarchyLevel.PROGRAM.key,
                            name = "Nursing",
                            categoryId = nursing.id
                        ),
                        HierarchyLevel.COURSE.key to HierarchyNodeRefDto(
                            id = "course:medsurg",
                            level = HierarchyLevel.COURSE.key,
                            name = "Medical-Surgical",
                            categoryId = medSurg.id,
                            parentId = "prog:nursing"
                        ),
                        HierarchyLevel.MAJOR_TOPIC.key to HierarchyNodeRefDto(
                            id = "topic:cardiology",
                            level = HierarchyLevel.MAJOR_TOPIC.key,
                            name = "Cardiology",
                            categoryId = cardiology.id,
                            parentId = "course:medsurg"
                        )
                    )
                ),
                deckPartialRecord.id to DeckCategorizationRecordDto(
                    deckId = deckPartialRecord.id,
                    assignedLevel = HierarchyLevel.MAJOR_TOPIC.key,
                    hierarchy = mapOf(
                        HierarchyLevel.MAJOR_TOPIC.key to HierarchyNodeRefDto(
                            id = "topic:cardiology-alt",
                            level = HierarchyLevel.MAJOR_TOPIC.key,
                            name = "Cardiology"
                        )
                    )
                ),
                deckOrphanTopic.id to DeckCategorizationRecordDto(
                    deckId = deckOrphanTopic.id,
                    assignedLevel = HierarchyLevel.MAJOR_TOPIC.key,
                    hierarchy = mapOf(
                        HierarchyLevel.MAJOR_TOPIC.key to HierarchyNodeRefDto(
                            id = "topic:orphan",
                            level = HierarchyLevel.MAJOR_TOPIC.key,
                            name = "Standalone Orphan Topic"
                        )
                    )
                )
            )
        )

        val dashboard = AnalyticsEngine.buildDashboard(
            decks = listOf(deckNested, deckPartialRecord, deckOrphanTopic),
            cards = cards,
            history = emptyList(),
            categories = listOf(nursing, medSurg, cardiology, orphanTopicCategory),
            categorizationMetadata = metadata
        )

        // Top-level roots MUST be strictly Programs — never Major Topics!
        assertEquals(1, dashboard.hierarchyTree.size)
        assertTrue(dashboard.hierarchyTree.all { it.level == HierarchyLevel.PROGRAM })
        val nursingRoot = dashboard.hierarchyTree.single()
        assertEquals("Nursing", nursingRoot.name)
        // Both d-nested and d-partial rolled up into Nursing -> Medical-Surgical -> Cardiology (2 cards total)
        assertEquals(2, nursingRoot.totalCards)

        // Drill down: Nursing -> Medical-Surgical -> Cardiology (zero duplicates)
        val courses = AnalyticsEngine.computeHierarchyChildren(
            index = dashboard.hierarchyIndex,
            parentId = nursingRoot.id,
            limit = AnalyticsEngine.HIERARCHY_BATCH_SIZE
        ).items
        assertEquals(1, courses.size)
        assertEquals(HierarchyLevel.COURSE, courses.single().level)
        assertEquals("Medical-Surgical", courses.single().name)

        val topics = AnalyticsEngine.computeHierarchyChildren(
            index = dashboard.hierarchyIndex,
            parentId = courses.single().id,
            limit = AnalyticsEngine.HIERARCHY_BATCH_SIZE
        ).items
        assertEquals(1, topics.size)
        assertEquals(HierarchyLevel.MAJOR_TOPIC, topics.single().level)
        assertEquals("Cardiology", topics.single().name)
        assertEquals(2, topics.single().totalCards)
    }

    @Test
    fun `UndoRedoManager records and restores CategoryMutationBatch atomically`() {
        val manager = UndoRedoManager()
        val cat1 = CategoryEntity(id = "c1", name = "Nursing", level = CategoryLevel.PROGRAM, deletedAt = null)
        val cat2 = CategoryEntity(id = "c2", name = "Med-Surg", parentCategoryId = "c1", level = CategoryLevel.COURSE, deletedAt = null)
        val action = UndoableAction.CategoryMutationBatch(
            description = "Delete 2 categories",
            beforeCategories = listOf(cat1, cat2),
            afterCategories = listOf(cat1.copy(deletedAt = 1234L), cat2.copy(deletedAt = 1234L))
        )

        manager.record(action)
        assertTrue(manager.canUndo)
        assertFalse(manager.canRedo)

        val poppedUndo = manager.popUndo() as? UndoableAction.CategoryMutationBatch
        assertNotNull(poppedUndo)
        assertEquals(2, poppedUndo!!.beforeCategories.size)
        assertTrue(manager.canRedo)

        val poppedRedo = manager.popRedo() as? UndoableAction.CategoryMutationBatch
        assertNotNull(poppedRedo)
        assertEquals(listOf("c1", "c2"), poppedRedo!!.afterCategories.map { it.id })
    }

    @Test
    fun `ApkjBackupManager streaming archive round-trips large categorization metadata with monotonic progress`() {
        val manager = ApkjBackupManager()
        val deckCount = 250
        val decks = (1..deckCount).map { idx ->
            DeckEntity(
                id = "deck-$idx",
                title = "Nursing Deck $idx",
                isMainDeck = true
            )
        }
        val records = decks.associate { deck ->
            deck.id to DeckCategorizationRecordDto(
                deckId = deck.id,
                assignedLevel = HierarchyLevel.MAJOR_TOPIC.key,
                hierarchy = mapOf(
                    HierarchyLevel.PROGRAM.key to HierarchyNodeRefDto(
                        id = "prog-bsn",
                        level = HierarchyLevel.PROGRAM.key,
                        name = "BSN Nursing"
                    ),
                    HierarchyLevel.COURSE.key to HierarchyNodeRefDto(
                        id = "course-ms",
                        level = HierarchyLevel.COURSE.key,
                        name = "Med-Surg",
                        parentId = "prog-bsn"
                    ),
                    HierarchyLevel.MAJOR_TOPIC.key to HierarchyNodeRefDto(
                        id = "topic-${deck.id}",
                        level = HierarchyLevel.MAJOR_TOPIC.key,
                        name = "Topic ${deck.id}",
                        parentId = "course-ms"
                    )
                )
            )
        }

        val payload = ApkjPayload(
            decks = decks,
            categorizationMetadata = HierarchicalCategorizationMetadataDto(
                schemaVersion = HierarchyCategorizer.CURRENT_SCHEMA_VERSION,
                records = records
            )
        )

        val out = ByteArrayOutputStream()
        val exportPercents = mutableListOf<Int>()
        manager.writeArchive(
            payload = payload,
            scope = ExportScope.FULL,
            outputStream = out,
            onProgress = { _, pct, _ -> exportPercents.add(pct) }
        )

        val importPercents = mutableListOf<Int>()
        val imported = manager.readArchive(
            inputStream = ByteArrayInputStream(out.toByteArray()),
            onProgress = { _, pct, _ -> importPercents.add(pct) }
        )

        assertEquals(deckCount, imported.payload.decks.size)
        assertEquals(deckCount, imported.payload.categorizationMetadata?.records?.size)
        assertTrue(exportPercents.isNotEmpty())
        assertTrue(importPercents.isNotEmpty())
        assertTrue(importPercents.zipWithNext().all { (a, b) -> b >= a })
    }
}
