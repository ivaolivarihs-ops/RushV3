package com.rush.flashcards.data.local.entity

import androidx.room.Entity
import androidx.room.ForeignKey
import androidx.room.Index
import androidx.room.PrimaryKey
import com.rush.flashcards.data.backup.DeckCategorizationRecordDto
import com.rush.flashcards.data.backup.HierarchyNodeRefDto
import com.rush.flashcards.domain.HierarchyLevel
import kotlinx.serialization.Serializable

/**
 * Normalized, indexed per-deck categorization record stored in its own Room table
 * (`deck_categorization`) instead of serializing the entire library's hierarchy into a
 * single `app_settings` JSON blob.
 *
 * Each row is compact (~300–600 bytes), eliminating Android's ~2 MB SQLite CursorWindow
 * single-row limitation and allowing RUSH to scale beyond 100 MB of categorization and
 * tracking metadata across tens of thousands of decks and categories.
 */
@Serializable
@Entity(
    tableName = "deck_categorization",
    foreignKeys = [
        ForeignKey(
            entity = DeckEntity::class,
            parentColumns = ["id"],
            childColumns = ["deckId"],
            onDelete = ForeignKey.CASCADE
        )
    ],
    indices = [
        Index("assignedLevel"),
        Index("source"),
        Index("parentDeckId"),
        Index(value = ["programNodeId", "courseNodeId"]),
        Index(value = ["courseNodeId", "majorTopicNodeId"]),
        Index(value = ["majorTopicNodeId", "subtopicNodeId"]),
        Index("programCategoryId"),
        Index("courseCategoryId"),
        Index("majorTopicCategoryId")
    ]
)
data class DeckCategorizationEntity(
    @PrimaryKey val deckId: String,
    val schemaVersion: Int = 2,
    val assignedLevel: String,
    val source: String = "AUTO",
    val confidence: Double = 0.75,
    val reason: String = "",
    val parentDeckId: String? = null,
    val programNodeId: String? = null,
    val programName: String? = null,
    val programCategoryId: String? = null,
    val courseNodeId: String? = null,
    val courseName: String? = null,
    val courseCategoryId: String? = null,
    val majorTopicNodeId: String? = null,
    val majorTopicName: String? = null,
    val majorTopicCategoryId: String? = null,
    val subtopicNodeId: String? = null,
    val subtopicName: String? = null,
    val subtopicCategoryId: String? = null,
    val specificAreaNodeId: String? = null,
    val specificAreaName: String? = null,
    val specificAreaCategoryId: String? = null,
    val updatedAt: Long = System.currentTimeMillis(),
    val confirmedAt: Long? = null
) {
    fun toDto(): DeckCategorizationRecordDto {
        val hierarchy = LinkedHashMap<String, HierarchyNodeRefDto>(5)
        if (!programNodeId.isNullOrBlank() && !programName.isNullOrBlank()) {
            hierarchy[HierarchyLevel.PROGRAM.key] = HierarchyNodeRefDto(
                id = programNodeId,
                level = HierarchyLevel.PROGRAM.key,
                name = programName,
                categoryId = programCategoryId,
                parentId = null
            )
        }
        if (!courseNodeId.isNullOrBlank() && !courseName.isNullOrBlank()) {
            hierarchy[HierarchyLevel.COURSE.key] = HierarchyNodeRefDto(
                id = courseNodeId,
                level = HierarchyLevel.COURSE.key,
                name = courseName,
                categoryId = courseCategoryId,
                parentId = programNodeId
            )
        }
        if (!majorTopicNodeId.isNullOrBlank() && !majorTopicName.isNullOrBlank()) {
            hierarchy[HierarchyLevel.MAJOR_TOPIC.key] = HierarchyNodeRefDto(
                id = majorTopicNodeId,
                level = HierarchyLevel.MAJOR_TOPIC.key,
                name = majorTopicName,
                categoryId = majorTopicCategoryId,
                parentId = courseNodeId ?: programNodeId
            )
        }
        if (!subtopicNodeId.isNullOrBlank() && !subtopicName.isNullOrBlank()) {
            hierarchy[HierarchyLevel.SUBTOPIC.key] = HierarchyNodeRefDto(
                id = subtopicNodeId,
                level = HierarchyLevel.SUBTOPIC.key,
                name = subtopicName,
                categoryId = subtopicCategoryId,
                parentId = majorTopicNodeId ?: courseNodeId ?: programNodeId
            )
        }
        if (!specificAreaNodeId.isNullOrBlank() && !specificAreaName.isNullOrBlank()) {
            hierarchy[HierarchyLevel.SPECIFIC_LEARNING_AREA.key] = HierarchyNodeRefDto(
                id = specificAreaNodeId,
                level = HierarchyLevel.SPECIFIC_LEARNING_AREA.key,
                name = specificAreaName,
                categoryId = specificAreaCategoryId,
                parentId = subtopicNodeId ?: majorTopicNodeId ?: courseNodeId ?: programNodeId
            )
        }
        return DeckCategorizationRecordDto(
            deckId = deckId,
            assignedLevel = assignedLevel,
            source = source,
            confidence = confidence,
            reason = reason,
            parentDeckId = parentDeckId,
            hierarchy = hierarchy,
            updatedAt = updatedAt,
            confirmedAt = confirmedAt
        )
    }

    companion object {
        fun fromDto(
            dto: DeckCategorizationRecordDto,
            schemaVersion: Int = 2
        ): DeckCategorizationEntity {
            val program = dto.hierarchy[HierarchyLevel.PROGRAM.key]
            val course = dto.hierarchy[HierarchyLevel.COURSE.key]
            val majorTopic = dto.hierarchy[HierarchyLevel.MAJOR_TOPIC.key]
            val subtopic = dto.hierarchy[HierarchyLevel.SUBTOPIC.key]
            val specific = dto.hierarchy[HierarchyLevel.SPECIFIC_LEARNING_AREA.key]
            return DeckCategorizationEntity(
                deckId = dto.deckId,
                schemaVersion = schemaVersion,
                assignedLevel = dto.assignedLevel,
                source = dto.source,
                confidence = dto.confidence,
                reason = dto.reason,
                parentDeckId = dto.parentDeckId,
                programNodeId = program?.id,
                programName = program?.name,
                programCategoryId = program?.categoryId,
                courseNodeId = course?.id,
                courseName = course?.name,
                courseCategoryId = course?.categoryId,
                majorTopicNodeId = majorTopic?.id,
                majorTopicName = majorTopic?.name,
                majorTopicCategoryId = majorTopic?.categoryId,
                subtopicNodeId = subtopic?.id,
                subtopicName = subtopic?.name,
                subtopicCategoryId = subtopic?.categoryId,
                specificAreaNodeId = specific?.id,
                specificAreaName = specific?.name,
                specificAreaCategoryId = specific?.categoryId,
                updatedAt = dto.updatedAt,
                confirmedAt = dto.confirmedAt
            )
        }
    }
}
