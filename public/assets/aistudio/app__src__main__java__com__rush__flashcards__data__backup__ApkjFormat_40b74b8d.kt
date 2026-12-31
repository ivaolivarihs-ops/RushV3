package com.rush.flashcards.data.backup

import com.rush.flashcards.data.local.entity.*
import kotlinx.serialization.Serializable

enum class TransferPhase(val label: String) {
    IDLE("Idle"),
    READING("Reading"),
    PROCESSING("Processing"),
    IMPORTING("Importing"),
    EXPORTING("Exporting"),
    FINALIZING("Finalizing"),
    COMPLETED("Completed"),
    FAILED("Failed"),
    CANCELLED("Cancelled")
}

data class TransferProgressState(
    val phase: TransferPhase = TransferPhase.IDLE,
    val percent: Int = 0,
    val detail: String = "",
    val errorMessage: String? = null
) {
    val isActive: Boolean
        get() = phase == TransferPhase.READING ||
            phase == TransferPhase.PROCESSING ||
            phase == TransferPhase.IMPORTING ||
            phase == TransferPhase.EXPORTING ||
            phase == TransferPhase.FINALIZING
}

@Serializable
data class RushAttachmentDigest(
    val archivePath: String,
    val fileName: String,
    val sha256: String,
    val sizeBytes: Long = 0L
)

@Serializable
data class CardTypeBreakdownDto(
    val basic: Int = 0,
    val cloze: Int = 0,
    val multipleChoice: Int = 0
)

@Serializable
data class DeckCategoryIdsDto(
    val categoryId: String? = null,
    val programCategoryId: String? = null,
    val courseCategoryId: String? = null,
    val topicCategoryId: String? = null
)

@Serializable
data class HierarchyNodeRefDto(
    val id: String = "",
    val level: String = "UNCLASSIFIED",
    val name: String = "",
    val label: String? = null,
    val categoryId: String? = null,
    val parentId: String? = null
) {
    fun effectiveName(): String = name.ifBlank { label.orEmpty() }
}

@Serializable
data class DeckCategorizationRecordDto(
    val deckId: String = "",
    val assignedLevel: String = "UNCLASSIFIED",
    val source: String = "AUTO",
    val isManualOverride: Boolean? = null,
    val confidence: Double = 0.75,
    val reason: String = "",
    val parentDeckId: String? = null,
    val hierarchy: Map<String, HierarchyNodeRefDto> = emptyMap(),
    val program: HierarchyNodeRefDto? = null,
    val course: HierarchyNodeRefDto? = null,
    val majorTopic: HierarchyNodeRefDto? = null,
    val subtopic: HierarchyNodeRefDto? = null,
    val specificLearningArea: HierarchyNodeRefDto? = null,
    val categoryIds: DeckCategoryIdsDto? = null,
    val updatedAt: Long = System.currentTimeMillis(),
    val confirmedAt: Long? = null
)

@Serializable
data class HierarchicalCategorizationMetadataDto(
    val schemaVersion: Int = 1,
    val updatedAt: Long = System.currentTimeMillis(),
    val generatedAt: Long? = null,
    val records: Map<String, DeckCategorizationRecordDto> = emptyMap()
)

/**
 * Single source of truth separating portable study configuration (safe to export/sync in `.rush`)
 * from device-local configuration, OAuth tokens, UI preferences, and transient caches.
 */
object PortableSettingsPolicy {
    const val KEY_SCHEDULING_SETTINGS = "rush_scheduling_settings_v1"
    const val LEGACY_KEY_SCHEDULING_SETTINGS = "scheduling_settings_v1"
    const val KEY_SCHEDULING_SETTINGS_UPDATED_AT = "rush_scheduling_settings_updated_at"
    const val LEGACY_KEY_SCHEDULING_SETTINGS_UPDATED_AT = "scheduling_settings_updated_at"
    const val KEY_DIAGNOSTIC_LAST_COMPLETED_AT = "diagnostic_last_completed_at"

    val PORTABLE_KEYS: Set<String> = setOf(
        KEY_SCHEDULING_SETTINGS,
        LEGACY_KEY_SCHEDULING_SETTINGS,
        KEY_SCHEDULING_SETTINGS_UPDATED_AT,
        LEGACY_KEY_SCHEDULING_SETTINGS_UPDATED_AT,
        KEY_DIAGNOSTIC_LAST_COMPLETED_AT
    )

    val PROGRESS_ONLY_KEYS: Set<String> = setOf(
        KEY_DIAGNOSTIC_LAST_COMPLETED_AT
    )

    fun canonicalKey(key: String): String = when (key) {
        LEGACY_KEY_SCHEDULING_SETTINGS -> KEY_SCHEDULING_SETTINGS
        LEGACY_KEY_SCHEDULING_SETTINGS_UPDATED_AT -> KEY_SCHEDULING_SETTINGS_UPDATED_AT
        else -> key
    }

    fun isPortableKey(key: String, includeProgress: Boolean = true): Boolean {
        val canonical = canonicalKey(key)
        if (canonical !in PORTABLE_KEYS) return false
        if (!includeProgress && canonical in PROGRESS_ONLY_KEYS) return false
        return true
    }

    fun filterPortable(
        settings: List<AppSettingsEntity>,
        includeProgress: Boolean = true
    ): List<AppSettingsEntity> {
        val byCanonical = LinkedHashMap<String, AppSettingsEntity>()
        settings.forEach { entry ->
            if (!isPortableKey(entry.key, includeProgress)) return@forEach
            val canonical = canonicalKey(entry.key)
            // Prefer canonical key over legacy alias if both appear in the same list
            if (canonical !in byCanonical || entry.key == canonical) {
                byCanonical[canonical] = if (entry.key == canonical) entry else entry.copy(key = canonical)
            }
        }
        return byCanonical.values.toList()
    }
}

@Serializable
data class ApkjManifest(
    val format: String = FORMAT_ID,
    val formatVersion: Int = CURRENT_VERSION,
    val minReaderVersion: Int = MIN_SUPPORTED_VERSION,
    val appName: String = "RUSH",
    val exportedAt: Long = System.currentTimeMillis(),
    val scope: ExportScope = ExportScope.FULL,
    val deckCount: Int = 0,
    val cardCount: Int = 0,
    val cardTypeBreakdown: CardTypeBreakdownDto = CardTypeBreakdownDto(),
    val historyCount: Int = 0,
    val reviewHistoryCount: Int? = null,
    val noteCount: Int = 0,
    val attachmentCount: Int = 0,
    val includeProgress: Boolean = true,
    val payloadSha256: String = "",
    val attachments: List<RushAttachmentDigest> = emptyList(),
    val parameterSetCount: Int = 0,
    val cramSessionCount: Int = 0,
    val cramQuestionStateCount: Int = 0,
    val diagnosticAssessmentCount: Int = 0,
    val diagnosticQuestionResultCount: Int = 0,
    val categoryCount: Int = 0,
    val categorizedDeckCount: Int = 0,
    val programCount: Int = 0,
    val courseCount: Int = 0,
    val topicCount: Int = 0,
    val categorizationSchemaVersion: Int = 1,
    val classifiedDeckCount: Int = 0,
    val manualOverrideCount: Int = 0
) {
    companion object {
        const val FORMAT_ID = "RUSH_NATIVE_ARCHIVE"
        const val LEGACY_APKJ_FORMAT_ID = "RUSH_APKJ_ARCHIVE"
        const val LEGACY_WEB_FORMAT_ID = "RUSH_FULL_ARCHIVE"
        val SUPPORTED_FORMATS = setOf(FORMAT_ID, LEGACY_APKJ_FORMAT_ID, LEGACY_WEB_FORMAT_ID)
        const val CURRENT_VERSION = 4
        const val MIN_SUPPORTED_VERSION = 1
        const val MANIFEST_ENTRY = "manifest.json"
        const val PAYLOAD_ENTRY = "payload.json"
    }
}

enum class ExportScope { FULL, SELECTED_DECKS }

@Serializable
data class ApkjPayload(
    val categories: List<CategoryEntity> = emptyList(),
    val decks: List<DeckEntity> = emptyList(),
    val cards: List<CardEntity> = emptyList(),
    val cardImages: List<CardImageEntity> = emptyList(),
    val reviewHistory: List<ReviewHistoryEntity> = emptyList(),
    val settings: List<AppSettingsEntity> = emptyList(),
    val diagnosticAssessments: List<DiagnosticAssessmentEntity> = emptyList(),
    val diagnosticQuestionResults: List<DiagnosticQuestionResultEntity> = emptyList(),
    val deckNotes: List<DeckNoteEntity> = emptyList(),
    val cramSessions: List<CramSessionEntity> = emptyList(),
    val cramQuestionStates: List<CramQuestionStateEntity> = emptyList(),
    val activityLogs: List<ActivityLogEntity> = emptyList(),
    val fsrsParameterSets: List<FsrsParameterSetEntity> = emptyList(),
    val categorizationMetadata: HierarchicalCategorizationMetadataDto? = null
)

interface StagedMediaSession {
    fun commitToLiveStorage(): Int
    fun discard()
}

data class ApkjInspectResult(
    val manifest: ApkjManifest,
    val payload: ApkjPayload,
    val restoredAttachmentCount: Int = 0,
    val missingAttachmentCount: Int = 0,
    val stagedMediaSession: StagedMediaSession? = null
)

data class ApkjRestoreSummary(
    val decksAdded: Int,
    val decksSkippedDuplicate: Int,
    val cardsAdded: Int,
    val historyEntriesRestored: Int,
    val categoriesAdded: Int,
    val notesRestored: Int = 0
)
