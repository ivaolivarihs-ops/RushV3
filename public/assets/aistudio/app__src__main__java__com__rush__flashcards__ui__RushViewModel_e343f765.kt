package com.rush.flashcards.ui

import android.app.Application
import android.content.res.Configuration
import android.net.Uri
import android.provider.OpenableColumns
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.rush.flashcards.RushApplication
import com.rush.flashcards.data.backup.HierarchicalCategorizationMetadataDto
import com.rush.flashcards.data.backup.TransferPhase
import com.rush.flashcards.data.backup.TransferProgressState
import com.rush.flashcards.data.drive.DriveBackupFile
import com.rush.flashcards.data.drive.DriveBackupStatus
import com.rush.flashcards.data.update.AppUpdateInstallLaunch
import com.rush.flashcards.data.update.AppUpdateUiState
import com.rush.flashcards.data.export.DetectedPackageType
import com.rush.flashcards.data.export.ExportFormat
import com.rush.flashcards.data.importer.*
import com.rush.flashcards.data.local.dao.CardSearchHit
import com.rush.flashcards.data.local.dao.DeckWithStats
import com.rush.flashcards.data.local.dao.ReviewHistoryItem
import com.rush.flashcards.data.local.entity.*
import com.rush.flashcards.data.repository.ApkgDuplicatePreview
import com.rush.flashcards.data.repository.ApkgDuplicateStrategy
import com.rush.flashcards.data.repository.ApkgImportSummary
import com.rush.flashcards.data.repository.GlobalSearchResults
import com.rush.flashcards.data.repository.RestoreCardResult
import com.rush.flashcards.data.repository.TrashCardPreview
import com.rush.flashcards.data.repository.TrashDeckPreview
import com.rush.flashcards.data.repository.TrashImpactSummary
import com.rush.flashcards.domain.*
import com.rush.flashcards.ui.theme.RushAppTheme
import com.rush.flashcards.domain.GuideCatalog
import com.rush.flashcards.ui.theme.RushLauncherIconManager
import com.rush.flashcards.ui.theme.RushThemePreferences
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import java.time.LocalDate


data class QuizletBatchDraftItem(
    val id: String,
    val url: String,
    val setId: String?,
    val subdeckTitle: String,
    val isValid: Boolean,
    val isDuplicateInBatch: Boolean,
    val existingDeckTitle: String? = null,
    val selected: Boolean = true
)

enum class QuizletBatchItemStatus {
    SUCCESS,
    AUTH_REQUIRED,
    FAILED,
    SKIPPED_DUPLICATE
}

data class QuizletBatchItemResult(
    val url: String,
    val setId: String?,
    val subdeckTitle: String,
    val status: QuizletBatchItemStatus,
    val cardCount: Int = 0,
    val createdDeckId: String? = null,
    val message: String = ""
)

data class QuizletBulkImportState(
    val drafts: List<QuizletBatchDraftItem> = emptyList(),
    val destinationMainDeckId: String? = null,
    val isRunning: Boolean = false,
    val currentIndex: Int = 0,
    val totalToImport: Int = 0,
    val currentTitle: String = "",
    val results: List<QuizletBatchItemResult> = emptyList()
)

data class QuizletFolderSetDraft(
    val url: String,
    val setId: String,
    val title: String,
    val cardCount: Int? = null,
    val existingDeckTitle: String? = null,
    val selected: Boolean = true
)

data class QuizletFolderImportState(
    val folderUrl: String = "",
    val folderTitle: String = "",
    val sets: List<QuizletFolderSetDraft> = emptyList(),
    val createdMainDeckId: String? = null,
    val isLoading: Boolean = false,
    val isImporting: Boolean = false,
    val currentIndex: Int = 0,
    val totalToImport: Int = 0,
    val currentTitle: String = "",
    val results: List<QuizletBatchItemResult> = emptyList()
)

data class DeckCardsPagingState(
    val deckId: String,
    val cards: List<CardEntity> = emptyList(),
    val totalCount: Int = 0,
    val imagesByCard: Map<String, List<CardImageEntity>> = emptyMap(),
    val isInitialLoading: Boolean = false,
    val isLoadingMore: Boolean = false,
    val hasMore: Boolean = false
)

data class PendingApkgImport(
    val uri: Uri,
    val fileName: String,
    val preview: ApkgDuplicatePreview? = null,
    val isScanning: Boolean = false,
    val keepDuplicateKeys: Set<String> = emptySet(),
    val detectedType: DetectedPackageType = DetectedPackageType.APKG
)

data class ImportDuplicateReviewItem(
    val id: String,
    val importedFront: String,
    val importedBack: String,
    val matchedFront: String,
    val matchedBack: String,
    val similarityPercent: Int,
    val keep: Boolean = true,
    val isExactMatch: Boolean = similarityPercent == 100
)

private data class PendingQuizletSetImport(
    val studySet: ImportedStudySet,
    val title: String?,
    val parentDeckId: String?,
    val url: String,
    val setId: String?
)

private enum class QuizletReviewContext { SINGLE, BULK, FOLDER }

data class ActiveMcqCramUiState(
    val deckId: String? = null,
    val difficultyFilterKey: String? = null,
    val cardFilterKey: String? = null,
    val session: CramSessionEntity? = null,
    val orderedCards: List<CardEntity> = emptyList(),
    val questionStatesByCardId: Map<String, CramQuestionStateEntity> = emptyMap(),
    val imagesByCard: Map<String, List<CardImageEntity>> = emptyMap(),
    val isLoading: Boolean = false
)

data class DiagnosticActiveSessionState(
    val assessment: DiagnosticAssessmentEntity? = null,
    val results: List<DiagnosticQuestionResultEntity> = emptyList(),
    val activeQuestion: DiagnosticQuestionResultEntity? = null,
    val imagesByCard: Map<String, List<CardImageEntity>> = emptyMap(),
    val isLoading: Boolean = false,
    val isSubmitting: Boolean = false
)

class RushViewModel(application: Application) : AndroidViewModel(application) {
    private val repo = (application as RushApplication).repository
    private val driveCoordinator = (application as RushApplication).driveBackupCoordinator
    val driveBackupStatus: StateFlow<DriveBackupStatus> = driveCoordinator.status
    private val appUpdateManager = (application as RushApplication).appUpdateManager
    val appUpdateState: StateFlow<AppUpdateUiState> = appUpdateManager.state
    private val quizletImporter = QuizletImporter()
    private val bulkImporter = BulkImporter()
    private val undoRedoManager = UndoRedoManager()

    val destinationSearchIndex: StateFlow<DestinationSearchIndex> = repo.observeDestinationSearchIndex()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), DestinationSearchIndex.EMPTY)

    private val _activeMoveSession = MutableStateFlow<InteractiveMoveSession?>(null)
    val activeMoveSession: StateFlow<InteractiveMoveSession?> = _activeMoveSession.asStateFlow()

    private val _exportProgress = MutableStateFlow(TransferProgressState())
    val exportProgress: StateFlow<TransferProgressState> = _exportProgress.asStateFlow()

    private val _importProgress = MutableStateFlow(TransferProgressState())
    val importProgress: StateFlow<TransferProgressState> = _importProgress.asStateFlow()

    private var exportJob: Job? = null
    private var importJob: Job? = null

    fun cancelExport() {
        exportJob?.cancel()
    }

    fun dismissExportProgress() {
        if (!_exportProgress.value.isActive) {
            _exportProgress.value = TransferProgressState()
        }
    }

    fun cancelImport() {
        importJob?.cancel()
    }

    fun dismissImportProgress() {
        if (!_importProgress.value.isActive) {
            _importProgress.value = TransferProgressState()
        }
    }

    private val _isExecutingMove = MutableStateFlow(false)
    val isExecutingMove: StateFlow<Boolean> = _isExecutingMove.asStateFlow()

    val blockedDeckIdsInMove: StateFlow<Set<String>> =
        combine(activeMoveSession, destinationSearchIndex) { session, index ->
            InteractiveMoveValidator.computeBlockedDeckIds(session, index)
        }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptySet())

    val currentMoveValidation: StateFlow<MoveDestinationValidation> =
        combine(activeMoveSession, destinationSearchIndex) { session, index ->
            if (session == null) {
                MoveDestinationValidation(canMoveHere = false)
            } else {
                InteractiveMoveValidator.validateMoveDestination(
                    session = session,
                    targetDeckId = session.currentBrowsingDeckId,
                    searchIndex = index
                )
            }
        }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), MoveDestinationValidation(canMoveHere = false))

    val currentMoveLocationTitle: StateFlow<String> =
        combine(activeMoveSession, destinationSearchIndex) { session, index ->
            val browsingId = session?.currentBrowsingDeckId
            if (browsingId == null) {
                "Home"
            } else {
                index.entriesById[browsingId]?.title ?: "Selected Deck"
            }
        }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), "Home")

    fun startMoveDecks(deckIds: Set<String>, initialBrowsingDeckId: String? = null) {
        if (deckIds.isEmpty()) return
        _activeMoveSession.value = InteractiveMoveSession(
            itemType = MoveItemType.DECKS,
            selectedIds = deckIds,
            sourceDeckId = initialBrowsingDeckId,
            currentBrowsingDeckId = initialBrowsingDeckId
        )
    }

    fun startMoveCards(
        cardIds: Set<String>,
        sourceDeckId: String? = null,
        initialBrowsingDeckId: String? = sourceDeckId
    ) {
        if (cardIds.isEmpty()) return
        _activeMoveSession.value = InteractiveMoveSession(
            itemType = MoveItemType.CARDS,
            selectedIds = cardIds,
            sourceDeckId = sourceDeckId,
            currentBrowsingDeckId = initialBrowsingDeckId
        )
    }

    fun updateMoveBrowsingLocation(deckId: String?) {
        val current = _activeMoveSession.value ?: return
        if (current.currentBrowsingDeckId != deckId) {
            _activeMoveSession.value = current.copy(currentBrowsingDeckId = deckId)
        }
    }

    fun cancelMoveSession() {
        if (!_isExecutingMove.value) {
            _activeMoveSession.value = null
        }
    }

    fun confirmMoveToCurrentLocation(onSuccess: (() -> Unit)? = null) {
        val session = _activeMoveSession.value ?: return
        if (_isExecutingMove.value) return
        val validation = InteractiveMoveValidator.validateMoveDestination(
            session = session,
            targetDeckId = session.currentBrowsingDeckId,
            searchIndex = destinationSearchIndex.value
        )
        if (!validation.canMoveHere) {
            _statusMessage.value = validation.reason ?: "Open a valid destination deck"
            return
        }
        viewModelScope.launch {
            _isExecutingMove.value = true
            try {
                when (session.itemType) {
                    MoveItemType.DECKS -> {
                        val action = repo.moveDecksToParentTracked(
                            deckIds = session.selectedIds.toList(),
                            newParentDeckId = session.currentBrowsingDeckId
                        )
                        if (action != null) {
                            undoRedoManager.record(action)
                            syncUndoState()
                            val movedCount = action.beforeDecks.size
                            _statusMessage.value = "Moved $movedCount deck${if (movedCount == 1) "" else "s"}"
                        } else {
                            _statusMessage.value = "Cannot move a deck into itself or its subdeck"
                        }
                    }
                    MoveItemType.CARDS -> {
                        val targetDeckId = session.currentBrowsingDeckId ?: return@launch
                        val action = repo.moveCardsToDeckTracked(
                            cardIds = session.selectedIds.toList(),
                            targetDeckId = targetDeckId
                        )
                        val count = action?.beforeCards?.size ?: session.selectedIds.size
                        if (action != null) {
                            undoRedoManager.record(action)
                            syncUndoState()
                        }
                        _statusMessage.value = "Moved $count flashcard${if (count == 1) "" else "s"}"
                    }
                }
                _activeMoveSession.value = null
                onSuccess?.invoke()
            } finally {
                _isExecutingMove.value = false
            }
        }
    }

    val allDecks: StateFlow<List<DeckWithStats>> = repo.observeAllDecks()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val totalCardCount: StateFlow<Int> = repo.observeTotalCardCount()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), 0)

    private val _analyticsDashboard = MutableStateFlow<StudyAnalyticsDashboard?>(null)
    val analyticsDashboard: StateFlow<StudyAnalyticsDashboard?> = _analyticsDashboard.asStateFlow()
    private var analyticsDirty: Boolean = true
    private var analyticsRefreshJob: Job? = null
    private var categorizationRefreshJob: Job? = null

    private val _categorizationMetadata = MutableStateFlow(HierarchicalCategorizationMetadataDto())
    val categorizationMetadata: StateFlow<HierarchicalCategorizationMetadataDto> = _categorizationMetadata.asStateFlow()

    private val _hierarchyChildrenByParent = MutableStateFlow<Map<String, HierarchyChildrenBatch>>(emptyMap())
    val hierarchyChildrenByParent: StateFlow<Map<String, HierarchyChildrenBatch>> = _hierarchyChildrenByParent.asStateFlow()

    private val _selectedDeckAnalytics = MutableStateFlow<DeckDetailAnalytics?>(null)
    val selectedDeckAnalytics: StateFlow<DeckDetailAnalytics?> = _selectedDeckAnalytics.asStateFlow()

    val topLevelDecks: StateFlow<List<DeckWithStats>> = repo.observeTopLevelDecks()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val favoriteDecks: StateFlow<List<DeckWithStats>> = repo.observeFavoriteDecks()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val recentlyStudied: StateFlow<List<DeckWithStats>> = repo.observeRecentlyStudied()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val categories: StateFlow<List<CategoryEntity>> = repo.observeCategories()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val recentHistory: StateFlow<List<ReviewHistoryItem>> = repo.observeRecentHistory()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val recentlyAddedCards: StateFlow<List<CardEntity>> = repo.observeRecentlyAddedCards(200)
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val activityLogs: StateFlow<List<ActivityLogEntity>> = repo.observeActivityLogs(150)
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val heatmapCounts: StateFlow<Map<LocalDate, Int>> = repo.observeHeatmapRecords()
        .map { stamps -> DeckOrganizer.buildHeatmapCountsFromStamps(stamps) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyMap())
    val totalReviews: StateFlow<Int> = repo.observeTotalReviews()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), 0)
    val knownReviews: StateFlow<Int> = repo.observeKnownReviews()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), 0)
    val allDecksIncludingDeleted: StateFlow<List<DeckEntity>> = repo.observeAllDecksIncludingDeleted()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val deletedDecks: StateFlow<List<DeckEntity>> = repo.observeDeletedDecks()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val deletedCards: StateFlow<List<CardEntity>> = repo.observeDeletedCards()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val deletedCategories: StateFlow<List<CategoryEntity>> = repo.observeDeletedCategories()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val hasDeletedCategories: StateFlow<Boolean> = deletedCategories
        .map { it.isNotEmpty() }
        .distinctUntilChanged()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), false)
    val trashRecords: StateFlow<List<DeckOrganizer.TrashRecord>> = combine(
        allDecksIncludingDeleted,
        deletedCards,
        deletedCategories
    ) { allDecksRaw, delCards, delCats ->
        DeckOrganizer.buildUnifiedTrashRecords(
            allDecksIncludingDeleted = allDecksRaw,
            deletedCards = delCards,
            deletedCategories = delCats
        )
    }
        .flowOn(Dispatchers.Default)
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    private val initialSavedThemeMode: String? = RushThemePreferences.getSavedThemeMode(application)
    private val initialSavedTextScale: Float = RushThemePreferences.getSavedTextScale(application)

    private val _themeMode = MutableStateFlow(initialSavedThemeMode ?: "system")
    val themeMode: StateFlow<String> = _themeMode.asStateFlow()

    private val _textScale = MutableStateFlow(initialSavedTextScale)
    val textScale: StateFlow<Float> = _textScale.asStateFlow()

    private val _isThemeReady = MutableStateFlow(initialSavedThemeMode != null)
    val isThemeReady: StateFlow<Boolean> = _isThemeReady.asStateFlow()

    @Volatile
    private var pendingThemeWrites = 0

    @Volatile
    private var pendingScaleWrites = 0

    val timerPreferences: StateFlow<StudyTimerPreferences> = repo.observeSettings()
        .map { list ->
            val settingsMap = HashMap<String, String>(list.size)
            for (item in list) {
                settingsMap[item.key] = item.value
            }
            StudyTimerConfig.parsePreferences(settingsMap)
        }
        .distinctUntilChanged()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), StudyTimerPreferences())

    val flashcardTimerEnabled: StateFlow<Boolean> = timerPreferences
        .map { it.flashcard.enabled }
        .distinctUntilChanged()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), StudyTimerKind.FLASHCARD.defaultEnabled)
    val flashcardTimerDurationSec: StateFlow<Int> = timerPreferences
        .map { it.flashcard.durationSec }
        .distinctUntilChanged()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), StudyTimerKind.FLASHCARD.defaultDurationSec)
    val mcqTimerEnabled: StateFlow<Boolean> = timerPreferences
        .map { it.multipleChoice.enabled }
        .distinctUntilChanged()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), StudyTimerKind.MULTIPLE_CHOICE.defaultEnabled)
    val mcqTimerDurationSec: StateFlow<Int> = timerPreferences
        .map { it.multipleChoice.durationSec }
        .distinctUntilChanged()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), StudyTimerKind.MULTIPLE_CHOICE.defaultDurationSec)

    val completedGuideIds: StateFlow<Set<String>> = repo.observeSettings()
        .map { list ->
            val raw = list.firstOrNull { it.key == GuideCatalog.COMPLETED_GUIDES_SETTING_KEY }?.value
            GuideCatalog.parseCompletedIds(raw)
        }
        .distinctUntilChanged()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptySet())

    private val _schedulingSettings = MutableStateFlow(SchedulingSettings())
    val schedulingSettings: StateFlow<SchedulingSettings> = _schedulingSettings.asStateFlow()
    private val _activeFsrsWeights = MutableStateFlow(FsrsScheduler.defaultWeights().toDoubleArray())

    private val _canUndo = MutableStateFlow(false)
    val canUndo: StateFlow<Boolean> = _canUndo.asStateFlow()
    private val _canRedo = MutableStateFlow(false)
    val canRedo: StateFlow<Boolean> = _canRedo.asStateFlow()
    private val _canRevertReview = MutableStateFlow(false)
    val canRevertReview: StateFlow<Boolean> = _canRevertReview.asStateFlow()
    private val _canRedoReview = MutableStateFlow(false)
    val canRedoReview: StateFlow<Boolean> = _canRedoReview.asStateFlow()

    data class ReviewerHistorySyncEvent(
        val action: UndoableAction,
        val isRedo: Boolean,
        val token: Long = System.nanoTime()
    )
    private val _reviewerHistorySyncEvent = MutableStateFlow<ReviewerHistorySyncEvent?>(null)
    val reviewerHistorySyncEvent: StateFlow<ReviewerHistorySyncEvent?> = _reviewerHistorySyncEvent.asStateFlow()

    private val _statusMessage = MutableStateFlow<String?>(null)
    val statusMessage: StateFlow<String?> = _statusMessage.asStateFlow()

    data class UndoToastEvent(val message: String, val token: Long = System.nanoTime())
    private val _undoToast = MutableStateFlow<UndoToastEvent?>(null)
    val undoToast: StateFlow<UndoToastEvent?> = _undoToast.asStateFlow()
    fun clearUndoToast() { _undoToast.value = null }

    private val _trashRetentionDays = MutableStateFlow(0)
    val trashRetentionDays: StateFlow<Int> = _trashRetentionDays.asStateFlow()

    private val deckCardsCache = object : LinkedHashMap<String, DeckCardsPagingState>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, DeckCardsPagingState>?): Boolean = size > 8
    }
    private val staleDeckIds = mutableSetOf<String>()
    private val _activeDeckCards = MutableStateFlow(DeckCardsPagingState(deckId = ""))
    val activeDeckCards: StateFlow<DeckCardsPagingState> = _activeDeckCards.asStateFlow()

    // --- Smart Weekly Diagnostic Assessment State ---
    val homeDiagnosticState: StateFlow<HomeDiagnosticState> = repo.observeHomeDiagnosticState()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), HomeDiagnosticState())

    val completedDiagnostics: StateFlow<List<DiagnosticAssessmentEntity>> = repo.observeCompletedDiagnostics()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())

    private val _diagnosticPoolPreview = MutableStateFlow<DiagnosticPoolPreview?>(null)
    val diagnosticPoolPreview: StateFlow<DiagnosticPoolPreview?> = _diagnosticPoolPreview.asStateFlow()

    private val _activeMcqCramSession = MutableStateFlow(ActiveMcqCramUiState())
    val activeMcqCramSession: StateFlow<ActiveMcqCramUiState> = _activeMcqCramSession.asStateFlow()
    private val cramWriteMutex = Mutex()
    private val undoRedoMutex = Mutex()
    private val reviewPersistMutex = Mutex()
    private val cramMutationSeq = java.util.concurrent.atomic.AtomicLong(0L)
    @Volatile private var activeReviewerSessionId: String? = null
    @Volatile private var activeReviewerDeckScopeIds: Set<String> = emptySet()

    private fun mergePersistedCramSession(
        current: CramSessionEntity,
        persisted: CramSessionEntity
    ): CramSessionEntity {
        return persisted.copy(
            currentIndex = current.currentIndex,
            cardIdsOrderJson = current.cardIdsOrderJson
        )
    }

    fun registerActiveReviewerSession(sessionId: String, deckScopeIds: Set<String>) {
        activeReviewerSessionId = sessionId
        activeReviewerDeckScopeIds = deckScopeIds
        refreshUndoFlags()
    }

    fun clearActiveReviewerSession(sessionId: String) {
        if (activeReviewerSessionId == sessionId) {
            activeReviewerSessionId = null
            activeReviewerDeckScopeIds = emptySet()
            refreshUndoFlags()
        }
    }

    private val _activeDiagnosticSession = MutableStateFlow(DiagnosticActiveSessionState())
    val activeDiagnosticSession: StateFlow<DiagnosticActiveSessionState> = _activeDiagnosticSession.asStateFlow()

    private val _diagnosticResultsReport = MutableStateFlow<DiagnosticResultsReport?>(null)
    val diagnosticResultsReport: StateFlow<DiagnosticResultsReport?> = _diagnosticResultsReport.asStateFlow()

    private val _isLoadingDiagnosticResults = MutableStateFlow(false)
    val isLoadingDiagnosticResults: StateFlow<Boolean> = _isLoadingDiagnosticResults.asStateFlow()

    init {
        val prevMutated = repo.onDataMutated
        repo.onDataMutated = {
            analyticsDirty = true
            synchronized(deckCardsCache) {
                staleDeckIds.addAll(deckCardsCache.keys)
            }
            val activeId = _activeDeckCards.value.deckId
            if (activeId.isNotBlank()) {
                refreshActiveDeckCards(activeId)
            }
            prevMutated?.invoke()
        }
        viewModelScope.launch {
            val savedUndo = repo.loadUndoRedoState()
            if (!savedUndo.isNullOrBlank()) {
                undoRedoManager.restoreSerializedState(savedUndo)
                refreshUndoFlags()
            }
        }
        viewModelScope.launch {
            repo.observeSettings().collect { list ->
                val dbTheme = list.firstOrNull { it.key == "theme_mode" }?.value?.takeIf { it.isNotBlank() }
                if (pendingThemeWrites == 0) {
                    val cachedTheme = RushThemePreferences.getSavedThemeMode(getApplication())
                    if (cachedTheme == null && dbTheme != null) {
                        _themeMode.value = dbTheme
                        RushThemePreferences.saveThemeMode(getApplication(), dbTheme)
                    } else if (cachedTheme != null && dbTheme != null && dbTheme != _themeMode.value) {
                        _themeMode.value = dbTheme
                        RushThemePreferences.saveThemeMode(getApplication(), dbTheme)
                    }
                }

                val dbScale = list.firstOrNull { it.key == "text_scale" }?.value?.toFloatOrNull()?.coerceIn(0.85f, 1.35f)
                if (pendingScaleWrites == 0 && dbScale != null && dbScale != _textScale.value) {
                    _textScale.value = dbScale
                    RushThemePreferences.saveTextScale(getApplication(), dbScale)
                }

                if (!_isThemeReady.value) {
                    _isThemeReady.value = true
                }
                val app = getApplication<Application>()
                val systemDark = (app.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
                    Configuration.UI_MODE_NIGHT_YES
                RushLauncherIconManager.syncLauncherIcon(
                    app,
                    RushAppTheme.fromKey(_themeMode.value, systemDark)
                )
            }
        }
        viewModelScope.launch {
            driveCoordinator.events.collect { msg ->
                if (msg != null) {
                    _statusMessage.value = msg
                    driveCoordinator.clearEvent()
                }
            }
        }
        viewModelScope.launch(Dispatchers.IO) {
            runCatching {
                _schedulingSettings.value = repo.getSchedulingSettings()
                _activeFsrsWeights.value = repo.getEffectiveActiveFsrsWeights()
            }
            runCatching { repo.syncDetectedCategoriesToDatabase() }
            runCatching {
                val retention = repo.getTrashRetentionDays()
                _trashRetentionDays.value = retention
                if (retention > 0) {
                    val purged = repo.purgeExpiredTrashItems()
                    val total = purged.decksDeleted + purged.cardsDeleted + purged.categoriesDeleted
                    if (total > 0) {
                        _statusMessage.value = "Auto-cleaned $total expired Trash item(s)"
                    }
                }
            }
        }
    }
    private val _searchQuery = MutableStateFlow("")
    val searchQuery: StateFlow<String> = _searchQuery.asStateFlow()
    private val _searchResults = MutableStateFlow(GlobalSearchResults())
    val searchResults: StateFlow<GlobalSearchResults> = _searchResults.asStateFlow()
    private val _isImporting = MutableStateFlow(false)
    val isImporting: StateFlow<Boolean> = _isImporting.asStateFlow()

    private val _quizletWebViewRequest = MutableStateFlow<ImportResult.RequiresWebView?>(null)
    val quizletWebViewRequest: StateFlow<ImportResult.RequiresWebView?> = _quizletWebViewRequest.asStateFlow()

    private val _quizletFolderWebViewRequest = MutableStateFlow<QuizletFolderResult.RequiresWebView?>(null)
    val quizletFolderWebViewRequest: StateFlow<QuizletFolderResult.RequiresWebView?> = _quizletFolderWebViewRequest.asStateFlow()

    private val _quizletFolderState = MutableStateFlow(QuizletFolderImportState())
    val quizletFolderState: StateFlow<QuizletFolderImportState> = _quizletFolderState.asStateFlow()

    private val _quizletBulkState = MutableStateFlow(QuizletBulkImportState())
    val quizletBulkState: StateFlow<QuizletBulkImportState> = _quizletBulkState.asStateFlow()
    private var quizletWebViewParentDeckId: String? = null

    private val _importDuplicateReview = MutableStateFlow<List<ImportDuplicateReviewItem>>(emptyList())
    val importDuplicateReview: StateFlow<List<ImportDuplicateReviewItem>> = _importDuplicateReview.asStateFlow()
    private var pendingQuizletImports: List<PendingQuizletSetImport> = emptyList()
    private var pendingQuizletContext: QuizletReviewContext? = null
    private var pendingQuizletFolderTitle: String? = null
    private var pendingSingleQuizletSuccess: ((String) -> Unit)? = null

    private val _bulkRawText = MutableStateFlow("")
    val bulkRawText: StateFlow<String> = _bulkRawText.asStateFlow()
    private val _bulkFileName = MutableStateFlow<String?>(null)
    val bulkFileName: StateFlow<String?> = _bulkFileName.asStateFlow()
    private val _bulkParseResult = MutableStateFlow<BulkParseResult?>(null)
    val bulkParseResult: StateFlow<BulkParseResult?> = _bulkParseResult.asStateFlow()

    private val _pendingApkgImport = MutableStateFlow<PendingApkgImport?>(null)
    val pendingApkgImport: StateFlow<PendingApkgImport?> = _pendingApkgImport.asStateFlow()
    val pendingApkgFileName: StateFlow<String?> = _pendingApkgImport
        .map { it?.fileName }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), null)
    private val _apkgImportSummary = MutableStateFlow<ApkgImportSummary?>(null)
    val apkgImportSummary: StateFlow<ApkgImportSummary?> = _apkgImportSummary.asStateFlow()

    fun clearStatusMessage() { _statusMessage.value = null }
    fun getImageFile(fileName: String): File? = repo.getImageFile(fileName)

    private fun refreshUndoFlags() {
        _canUndo.value = undoRedoManager.canUndo
        _canRedo.value = undoRedoManager.canRedo
        _canRevertReview.value = undoRedoManager.canUndoInReviewer(
            activeSessionId = activeReviewerSessionId,
            activeDeckScopeIds = activeReviewerDeckScopeIds
        )
        _canRedoReview.value = undoRedoManager.canRedoInReviewer(
            activeSessionId = activeReviewerSessionId,
            activeDeckScopeIds = activeReviewerDeckScopeIds
        )
    }

    private fun syncUndoState() {
        refreshUndoFlags()
        val snapshot = undoRedoManager.serializeState()
        viewModelScope.launch(Dispatchers.IO) {
            repo.saveUndoRedoState(snapshot)
        }
    }

    fun observeDeck(deckId: String): Flow<DeckEntity?> = repo.observeDeck(deckId)
    fun observeDeckModeStats(deckId: String): Flow<DeckModeStats> = repo.observeDeckModeStats(deckId)
    fun observeImagesByDeck(deckId: String): Flow<Map<String, List<CardImageEntity>>> = repo.observeImagesByDeck(deckId)
    suspend fun loadImagesForCards(cards: List<CardEntity>): Map<String, List<CardImageEntity>> =
        repo.getImagesForCardIds(cards.map { it.id })

    fun ensureDeckCardsLoaded(deckId: String, pageSize: Int = 60) {
        val cached = synchronized(deckCardsCache) {
            val isStale = deckId in staleDeckIds
            if (!isStale) deckCardsCache[deckId] else null
        }
        if (cached != null) {
            _activeDeckCards.value = cached
            return
        }
        if (_activeDeckCards.value.deckId == deckId && _activeDeckCards.value.isInitialLoading) return
        _activeDeckCards.value = DeckCardsPagingState(deckId = deckId, isInitialLoading = true)
        viewModelScope.launch {
            val loaded = withContext(Dispatchers.IO) {
                val total = repo.getDeckCardCountOnce(deckId)
                val firstPage = repo.getDeckCardsPage(deckId, limit = pageSize, offset = 0)
                val images = repo.getImagesForCardIds(firstPage.map { it.id })
                DeckCardsPagingState(
                    deckId = deckId,
                    cards = firstPage,
                    totalCount = total,
                    imagesByCard = images,
                    isInitialLoading = false,
                    isLoadingMore = false,
                    hasMore = firstPage.size < total
                )
            }
            synchronized(deckCardsCache) {
                staleDeckIds.remove(deckId)
                deckCardsCache[deckId] = loaded
            }
            if (_activeDeckCards.value.deckId == deckId) {
                _activeDeckCards.value = loaded
            }
        }
    }

    private fun refreshActiveDeckCards(deckId: String) {
        val currentCount = _activeDeckCards.value.takeIf { it.deckId == deckId }?.cards?.size ?: 60
        val limit = maxOf(60, currentCount)
        viewModelScope.launch {
            val refreshed = withContext(Dispatchers.IO) {
                val total = repo.getDeckCardCountOnce(deckId)
                val page = repo.getDeckCardsPage(deckId, limit = limit, offset = 0)
                val images = repo.getImagesForCardIds(page.map { it.id })
                DeckCardsPagingState(
                    deckId = deckId,
                    cards = page,
                    totalCount = total,
                    imagesByCard = images,
                    isInitialLoading = false,
                    isLoadingMore = false,
                    hasMore = page.size < total
                )
            }
            synchronized(deckCardsCache) {
                staleDeckIds.remove(deckId)
                deckCardsCache[deckId] = refreshed
            }
            if (_activeDeckCards.value.deckId == deckId) {
                _activeDeckCards.value = refreshed
            }
        }
    }

    fun loadMoreDeckCards(deckId: String, pageSize: Int = 60) {
        val current = _activeDeckCards.value
        if (current.deckId != deckId || current.isInitialLoading || current.isLoadingMore || !current.hasMore) return
        _activeDeckCards.value = current.copy(isLoadingMore = true)
        viewModelScope.launch {
            val nextState = withContext(Dispatchers.IO) {
                val offset = current.cards.size
                val nextPage = repo.getDeckCardsPage(deckId, limit = pageSize, offset = offset)
                val nextImages = repo.getImagesForCardIds(nextPage.map { it.id })
                val mergedCards = current.cards + nextPage
                val mergedImages = current.imagesByCard + nextImages
                val total = maxOf(current.totalCount, mergedCards.size)
                current.copy(
                    cards = mergedCards,
                    totalCount = total,
                    imagesByCard = mergedImages,
                    isLoadingMore = false,
                    hasMore = nextPage.size == pageSize && mergedCards.size < total
                )
            }
            synchronized(deckCardsCache) {
                deckCardsCache[deckId] = nextState
            }
            if (_activeDeckCards.value.deckId == deckId) {
                _activeDeckCards.value = nextState
            }
        }
    }

    suspend fun getAllCardIdsInDeck(deckId: String): List<String> = repo.getDeckCardIdsOnce(deckId)

    private val inFlightHierarchyLoads = HashSet<String>()

    fun refreshAnalyticsDashboardIfNeeded(force: Boolean = false) {
        if (!force && !analyticsDirty && _analyticsDashboard.value != null) return
        if (!force && analyticsRefreshJob?.isActive == true) return
        analyticsRefreshJob?.cancel()
        analyticsRefreshJob = viewModelScope.launch {
            val built = repo.loadAnalyticsDashboard()
            _analyticsDashboard.value = built
            _categorizationMetadata.value = built.categorizationMetadata
            synchronized(inFlightHierarchyLoads) { inFlightHierarchyLoads.clear() }
            _hierarchyChildrenByParent.value = emptyMap()
            analyticsDirty = false
        }
    }

    /**
     * Lazily loads a paginated batch of immediate child hierarchy nodes on demand when a
     * Program/Course/Topic modal opens or scrolls near the end.
     * Results stay cached per parentId across modal Back/Forward navigation until dashboard refresh,
     * and concurrent loads for the same (parentId, offset) are deduplicated.
     */
    fun loadHierarchyChildren(parentId: String, loadMore: Boolean = false) {
        val index = _analyticsDashboard.value?.hierarchyIndex ?: return
        val existing = _hierarchyChildrenByParent.value[parentId]
        if (!loadMore && existing != null) return
        if (loadMore && existing != null && !existing.hasMore) return
        val offset = if (loadMore && existing != null) existing.items.size else 0
        val requestKey = "$parentId:$offset"
        val acquired = synchronized(inFlightHierarchyLoads) {
            inFlightHierarchyLoads.add(requestKey)
        }
        if (!acquired) return
        viewModelScope.launch {
            try {
                val nextBatch = withContext(Dispatchers.Default) {
                    AnalyticsEngine.computeHierarchyChildren(
                        index = index,
                        parentId = parentId,
                        offset = offset,
                        limit = AnalyticsEngine.HIERARCHY_BATCH_SIZE
                    )
                }
                // Discard stale result if dashboard index changed while computing
                if (_analyticsDashboard.value?.hierarchyIndex !== index) return@launch
                val currentMap = _hierarchyChildrenByParent.value
                val latestExisting = currentMap[parentId]
                val mergedItems = if (loadMore && latestExisting != null) {
                    (latestExisting.items + nextBatch.items).distinctBy { it.id }
                } else {
                    nextBatch.items
                }
                _hierarchyChildrenByParent.value = currentMap + (
                    parentId to HierarchyChildrenBatch(
                        items = mergedItems,
                        totalCount = nextBatch.totalCount,
                        hasMore = mergedItems.size < nextBatch.totalCount
                    )
                    )
            } finally {
                synchronized(inFlightHierarchyLoads) {
                    inFlightHierarchyLoads.remove(requestKey)
                }
            }
        }
    }

    /** Collapses an expanded child list back down to the initial batch size. */
    fun collapseHierarchyChildrenToInitial(parentId: String) {
        val currentMap = _hierarchyChildrenByParent.value
        val existing = currentMap[parentId] ?: return
        if (existing.items.size <= AnalyticsEngine.HIERARCHY_BATCH_SIZE) return
        val trimmed = existing.items.take(AnalyticsEngine.HIERARCHY_BATCH_SIZE)
        _hierarchyChildrenByParent.value = currentMap + (
            parentId to HierarchyChildrenBatch(
                items = trimmed,
                totalCount = existing.totalCount,
                hasMore = existing.totalCount > trimmed.size
            )
            )
    }

    fun refreshCategorizationMetadata() {
        if (categorizationRefreshJob?.isActive == true) return
        categorizationRefreshJob = viewModelScope.launch {
            val meta = repo.loadReconciledCategorizationMetadata()
            _categorizationMetadata.value = meta
        }
    }

    fun confirmDeckHierarchy(deckId: String) {
        viewModelScope.launch {
            val updated = repo.confirmDeckHierarchy(deckId)
            _categorizationMetadata.value = updated
            analyticsDirty = true
            _hierarchyChildrenByParent.value = emptyMap()
            if (_analyticsDashboard.value != null) {
                refreshAnalyticsDashboardIfNeeded(force = true)
            }
            _statusMessage.value = "Hierarchy role confirmed"
        }
    }

    fun setManualDeckHierarchy(
        deckId: String,
        assignedLevel: HierarchyLevel,
        customNodeNames: Map<HierarchyLevel, String> = emptyMap()
    ) {
        viewModelScope.launch {
            val updated = repo.setManualDeckHierarchy(deckId, assignedLevel, customNodeNames)
            _categorizationMetadata.value = updated
            analyticsDirty = true
            _hierarchyChildrenByParent.value = emptyMap()
            if (_analyticsDashboard.value != null) {
                refreshAnalyticsDashboardIfNeeded(force = true)
            }
            _statusMessage.value = "Updated hierarchy to ${assignedLevel.label}"
        }
    }

    fun updateDeckCategoryAndHierarchy(
        deckId: String,
        programCategoryId: String?,
        courseCategoryId: String?,
        topicCategoryId: String?,
        manualAssignedLevel: HierarchyLevel? = null,
        customNodeNames: Map<HierarchyLevel, String> = emptyMap(),
        newParentDeckId: String? = null,
        updateParentDeck: Boolean = false
    ) {
        viewModelScope.launch {
            val before = repo.getDeckById(deckId)
            val updated = repo.updateDeckCategoryAndHierarchy(
                deckId = deckId,
                programCategoryId = programCategoryId,
                courseCategoryId = courseCategoryId,
                topicCategoryId = topicCategoryId,
                manualAssignedLevel = manualAssignedLevel,
                customNodeNames = customNodeNames,
                newParentDeckId = newParentDeckId,
                updateParentDeck = updateParentDeck
            )
            _categorizationMetadata.value = updated
            analyticsDirty = true
            _hierarchyChildrenByParent.value = emptyMap()
            val after = repo.getDeckById(deckId)
            if (before != null && after != null && before != after) {
                undoRedoManager.recordGrouped(
                    action = UndoableAction.UpdateDecks(
                        description = "Update deck category & hierarchy",
                        beforeDecks = listOf(before),
                        afterDecks = listOf(after)
                    ),
                    groupKey = "deck_category:$deckId"
                )
                syncUndoState()
            }
            if (_analyticsDashboard.value != null) {
                refreshAnalyticsDashboardIfNeeded(force = true)
            }
            _statusMessage.value = "Category updated"
        }
    }

    fun resetDeckHierarchyToAuto(deckId: String) {
        viewModelScope.launch {
            val updated = repo.resetDeckHierarchyToAuto(deckId)
            _categorizationMetadata.value = updated
            analyticsDirty = true
            _hierarchyChildrenByParent.value = emptyMap()
            if (_analyticsDashboard.value != null) {
                refreshAnalyticsDashboardIfNeeded(force = true)
            }
            _statusMessage.value = "Automatic hierarchy applied"
        }
    }

    fun uncategorizeDeck(deckId: String) {
        viewModelScope.launch {
            val updated = repo.uncategorizeDeck(deckId)
            _categorizationMetadata.value = updated
            analyticsDirty = true
            _hierarchyChildrenByParent.value = emptyMap()
            if (_analyticsDashboard.value != null) {
                refreshAnalyticsDashboardIfNeeded(force = true)
            }
            _statusMessage.value = "Category removed"
        }
    }

    fun setDeckAsNormal(deckId: String) {
        viewModelScope.launch {
            val updated = repo.setDeckAsNormal(deckId)
            _categorizationMetadata.value = updated
            analyticsDirty = true
            _hierarchyChildrenByParent.value = emptyMap()
            if (_analyticsDashboard.value != null) {
                refreshAnalyticsDashboardIfNeeded(force = true)
            }
            _statusMessage.value = "Set as normal deck"
        }
    }

    fun createCategoryForDeck(deckId: String, name: String) {
        val cleanName = name.trim()
        if (cleanName.isEmpty()) return
        viewModelScope.launch {
            val (created, updated) = repo.createCategoryForDeck(deckId, cleanName)
            _categorizationMetadata.value = updated
            analyticsDirty = true
            _hierarchyChildrenByParent.value = emptyMap()
            if (_analyticsDashboard.value != null) {
                refreshAnalyticsDashboardIfNeeded(force = true)
            }
            _statusMessage.value = "Created category \"${created.name}\""
        }
    }

    fun redetectUnconfirmedHierarchies() {
        viewModelScope.launch {
            val updated = repo.redetectUnconfirmedHierarchies()
            _categorizationMetadata.value = updated
            analyticsDirty = true
            _hierarchyChildrenByParent.value = emptyMap()
            if (_analyticsDashboard.value != null) {
                refreshAnalyticsDashboardIfNeeded(force = true)
            }
            _statusMessage.value = "Re-detected deck hierarchies"
        }
    }

    fun loadDeckDetailAnalytics(deckId: String?) {
        if (deckId == null) {
            _selectedDeckAnalytics.value = null
            return
        }
        viewModelScope.launch {
            _selectedDeckAnalytics.value = repo.loadDeckDetailAnalytics(deckId)
        }
    }

    fun observeSubdecks(parentDeckId: String): Flow<List<DeckWithStats>> = repo.observeSubdecks(parentDeckId)
    fun observeCards(deckId: String): Flow<List<CardEntity>> = repo.observeCards(deckId)
    fun observeDecksByCategory(categoryId: String): Flow<List<DeckWithStats>> = repo.observeDecksByCategory(categoryId)
    fun observeFavoriteCards(query: String): Flow<List<CardSearchHit>> = repo.observeFavoriteCards(query)

    suspend fun loadCombinedMainDeckQueue(
        mainDeckId: String,
        cardFilter: StudyCardFilter? = null
    ): List<CardEntity> {
        return withContext(Dispatchers.IO) {
            val cardsBySub = repo.getCardsBySubdeckForMainDeck(mainDeckId)
            val (newDoneToday, reviewsDoneToday) = repo.getTodayScheduledStudyCounts(cardsBySub.keys)
            DeckOrganizer.buildCombinedMainDeckQueue(
                cardsBySub,
                cardFilter = cardFilter,
                settings = _schedulingSettings.value,
                alreadyNewToday = newDoneToday,
                alreadyReviewsToday = reviewsDoneToday
            )
        }
    }

    suspend fun loadCombinedMainDeckQueueWithNextDue(
        mainDeckId: String,
        cardFilter: StudyCardFilter? = null
    ): Pair<List<CardEntity>, Long?> {
        return withContext(Dispatchers.IO) {
            val now = System.currentTimeMillis()
            val cardsBySub = repo.getCardsBySubdeckForMainDeck(mainDeckId)
            val (newDoneToday, reviewsDoneToday) = repo.getTodayScheduledStudyCounts(cardsBySub.keys)
            val queue = DeckOrganizer.buildCombinedMainDeckQueue(
                cardsBySub,
                nowMs = now,
                cardFilter = cardFilter,
                settings = _schedulingSettings.value,
                alreadyNewToday = newDoneToday,
                alreadyReviewsToday = reviewsDoneToday
            )
            val nextDue = DeckOrganizer.nextDueTimestamp(
                cardsBySub.values.flatten(),
                nowMs = now,
                cardFilter = cardFilter
            )
            queue to nextDue
        }
    }

    suspend fun loadRecallSessionSeed(
        mainDeckId: String,
        cardFilter: StudyCardFilter? = null
    ): DeckOrganizer.RecallSessionSeed {
        return withContext(Dispatchers.IO) {
            val now = System.currentTimeMillis()
            val settings = _schedulingSettings.value
            val cardsBySub = repo.getCardsBySubdeckForMainDeck(mainDeckId)
            val allCards = cardsBySub.values.flatten()
            val (newDoneToday, reviewsDoneToday) = repo.getTodayScheduledStudyCounts(cardsBySub.keys)
            val immediateQueue = DeckOrganizer.buildCombinedMainDeckQueue(
                cardsBySub,
                nowMs = now,
                cardFilter = cardFilter,
                settings = settings,
                alreadyNewToday = newDoneToday,
                alreadyReviewsToday = reviewsDoneToday
            )
            val pendingMinuteCards = if (settings.learnAheadMinutes == 0) {
                DeckOrganizer.collectPendingMinuteCards(
                    cards = allCards,
                    nowMs = now,
                    cardFilter = cardFilter
                )
            } else {
                val cutoffMs = now + settings.learnAheadMinutes * 60_000L
                DeckOrganizer.collectPendingMinuteCards(
                    cards = allCards,
                    nowMs = now,
                    cardFilter = cardFilter
                ).filter { (it.dueAt ?: Long.MAX_VALUE) > cutoffMs }
            }
            val nextDayDueAtMs = DeckOrganizer.nextDueTimestamp(
                cards = allCards,
                nowMs = now,
                cardFilter = cardFilter
            )
            DeckOrganizer.RecallSessionSeed(
                immediateQueue = immediateQueue,
                pendingMinuteCards = pendingMinuteCards,
                nextDayDueAtMs = nextDayDueAtMs
            )
        }
    }

    fun moveCardsToDeck(cardIds: List<String>, targetDeckId: String) {
        if (cardIds.isEmpty() || _isExecutingMove.value) return
        viewModelScope.launch {
            _isExecutingMove.value = true
            try {
                val action = repo.moveCardsToDeckTracked(cardIds, targetDeckId)
                if (action != null) {
                    undoRedoManager.record(action)
                    syncUndoState()
                }
                _statusMessage.value = "Moved ${action?.beforeCards?.size ?: cardIds.size} card(s)"
            } finally {
                _isExecutingMove.value = false
            }
        }
    }

    fun softDeleteCards(cardIds: List<String>) {
        if (cardIds.isEmpty()) return
        viewModelScope.launch {
            val action = repo.softDeleteCardsBatchTracked(cardIds)
            if (action != null) {
                undoRedoManager.record(action)
                syncUndoState()
            }
            _undoToast.value = UndoToastEvent("Moved ${action?.beforeCards?.size ?: cardIds.size} card(s) to Trash")
        }
    }

    suspend fun loadCombinedCramQueue(
        rootDeckId: String,
        filterDifficulty: CramDifficulty?,
        cardFilter: StudyCardFilter? = null
    ): List<CardEntity> =
        loadCombinedCramQueue(
            rootDeckId,
            if (filterDifficulty != null) setOf(filterDifficulty) else emptySet(),
            cardFilter
        )

    suspend fun loadCombinedCramQueue(
        rootDeckId: String,
        filterDifficulties: Set<CramDifficulty>,
        cardFilter: StudyCardFilter? = null
    ): List<CardEntity> {
        return withContext(Dispatchers.IO) {
            val cards = repo.getAllCardsInScope(rootDeckId)
            DeckOrganizer.buildCramQueue(cards, filterDifficulties, cardFilter = cardFilter)
        }
    }

    fun createDeck(
        title: String,
        description: String = "",
        categoryId: String? = null,
        parentDeckId: String? = null,
        isMainDeck: Boolean = false,
        programCategoryId: String? = null,
        courseCategoryId: String? = null,
        topicCategoryId: String? = null
    ) {
        if (title.isBlank()) return
        viewModelScope.launch {
            val deck = repo.createDeck(
                title = title,
                description = description,
                categoryId = categoryId,
                parentDeckId = parentDeckId,
                isMainDeck = isMainDeck,
                programCategoryId = programCategoryId,
                courseCategoryId = courseCategoryId,
                topicCategoryId = topicCategoryId
            )
            undoRedoManager.record(UndoableAction.CreateDeck(deck))
            syncUndoState()
            _statusMessage.value = "Created '$title'"
        }
    }

    fun createDeckAndOpen(
        title: String,
        description: String = "",
        categoryId: String? = null,
        parentDeckId: String? = null,
        isMainDeck: Boolean = false,
        programCategoryId: String? = null,
        courseCategoryId: String? = null,
        topicCategoryId: String? = null,
        onCreated: (String) -> Unit
    ) {
        if (title.isBlank()) return
        viewModelScope.launch {
            val deck = repo.createDeck(
                title = title,
                description = description,
                categoryId = categoryId,
                parentDeckId = parentDeckId,
                isMainDeck = isMainDeck,
                programCategoryId = programCategoryId,
                courseCategoryId = courseCategoryId,
                topicCategoryId = topicCategoryId
            )
            undoRedoManager.record(UndoableAction.CreateDeck(deck))
            syncUndoState()
            _statusMessage.value = "Created '${deck.title}'"
            onCreated(deck.id)
        }
    }

    fun moveSubdeck(deckId: String, newParentDeckId: String?) {
        viewModelScope.launch {
            val before = repo.getDeckById(deckId)
            val moved = repo.moveSubdeck(deckId, newParentDeckId)
            if (moved && before != null) {
                val after = repo.getDeckById(deckId)
                if (after != null && before != after) {
                    undoRedoManager.record(
                        UndoableAction.UpdateDecks(
                            description = "Move deck",
                            beforeDecks = listOf(before),
                            afterDecks = listOf(after)
                        )
                    )
                    syncUndoState()
                }
            }
            _statusMessage.value = if (moved) "Moved deck" else "Cannot move a deck into itself or its subdeck"
        }
    }

    fun moveDecksToParent(deckIds: List<String>, newParentDeckId: String?) {
        if (deckIds.isEmpty() || _isExecutingMove.value) return
        viewModelScope.launch {
            _isExecutingMove.value = true
            try {
                val action = repo.moveDecksToParentTracked(deckIds, newParentDeckId)
                if (action != null) {
                    undoRedoManager.record(action)
                    syncUndoState()
                    val movedCount = action.beforeDecks.size
                    _statusMessage.value = "Moved $movedCount deck(s)"
                } else {
                    _statusMessage.value = "Cannot move a deck into itself or its subdeck"
                }
            } finally {
                _isExecutingMove.value = false
            }
        }
    }

    fun deleteDecksBatch(deckIds: List<String>) {
        if (deckIds.isEmpty()) return
        viewModelScope.launch {
            val action = repo.softDeleteDecksTracked(deckIds)
            if (action != null) {
                undoRedoManager.record(action)
                syncUndoState()
            }
            _undoToast.value = UndoToastEvent("Moved ${deckIds.distinct().size} deck(s) to Trash")
        }
    }

    fun deleteCardsBatch(cardIds: List<String>) {
        if (cardIds.isEmpty()) return
        viewModelScope.launch {
            val action = repo.softDeleteCardsBatchTracked(cardIds)
            if (action != null) {
                undoRedoManager.record(action)
                syncUndoState()
            }
            _undoToast.value = UndoToastEvent("Moved ${cardIds.distinct().size} card(s) to Trash")
        }
    }

    fun reorderDecks(orderedDeckIds: List<String>) {
        if (orderedDeckIds.isEmpty()) return
        viewModelScope.launch {
            val beforeDecks = repo.getDecksByIds(orderedDeckIds)
            repo.updateDeckOrders(orderedDeckIds)
            val afterDecks = repo.getDecksByIds(orderedDeckIds)
            if (beforeDecks.isNotEmpty() && beforeDecks != afterDecks) {
                undoRedoManager.recordGrouped(
                    action = UndoableAction.UpdateDecks(
                        description = "Reorder decks",
                        beforeDecks = beforeDecks,
                        afterDecks = afterDecks
                    ),
                    groupKey = "reorder_decks:${orderedDeckIds.sorted().joinToString(",")}"
                )
                syncUndoState()
            }
        }
    }

    fun clearStudyActivity() {
        viewModelScope.launch {
            repo.clearStudyActivityDisplay()
            _statusMessage.value = "Recent study activity cleared (statistics preserved)"
        }
    }

    fun swapCardImages(cardId: String) {
        viewModelScope.launch {
            val beforeCard = repo.getCardById(cardId) ?: return@launch
            val beforeImages = repo.getImagesForCardIds(listOf(cardId))[cardId].orEmpty()
            repo.swapCardImagesSide(cardId)
            val afterImages = repo.getImagesForCardIds(listOf(cardId))[cardId].orEmpty()
            if (beforeImages != afterImages) {
                undoRedoManager.record(
                    UndoableAction.UpdateCards(
                        description = "Swap card images",
                        beforeCards = listOf(beforeCard),
                        afterCards = listOf(beforeCard),
                        beforeImages = beforeImages,
                        afterImages = afterImages,
                        includeImages = true
                    )
                )
                syncUndoState()
            }
        }
    }

    fun swapCardsFrontAndBack(cardIds: List<String>) {
        if (cardIds.isEmpty()) return
        viewModelScope.launch {
            val distinctIds = cardIds.distinct()
            val swappableBefore = repo.getCardsByIds(distinctIds)
                .filter { it.deletedAt == null && CardTypeDetector.resolveEffectiveCardType(it) != CardType.MULTIPLE_CHOICE }
            val swappableIds = swappableBefore.map { it.id }
            val beforeImages = repo.getImagesForCardIds(swappableIds).values.flatten()
            val result = repo.swapCardsFrontAndBackWithReport(distinctIds)
            if (result.swappedCount > 0 && swappableBefore.isNotEmpty()) {
                val afterCards = repo.getCardsByIds(swappableIds)
                val afterImages = repo.getImagesForCardIds(swappableIds).values.flatten()
                undoRedoManager.record(
                    UndoableAction.UpdateCards(
                        description = if (result.swappedCount == 1) "Swap front & back" else "Swap front & back (${result.swappedCount} cards)",
                        beforeCards = swappableBefore,
                        afterCards = afterCards,
                        beforeImages = beforeImages,
                        afterImages = afterImages,
                        includeImages = true
                    )
                )
                syncUndoState()
            }
            _statusMessage.value = when {
                result.swappedCount == 0 && result.skippedMcqCount > 0 ->
                    "Skipped ${result.skippedMcqCount} MCQ card(s) — only Basic & Cloze cards can be swapped"
                result.skippedMcqCount > 0 ->
                    "Swapped front & back for ${result.swappedCount} card(s) (${result.skippedMcqCount} MCQ skipped)"
                else ->
                    "Swapped front & back for ${result.swappedCount} card(s)"
            }
        }
    }

    fun swapDeckTreeFrontAndBack(rootDeckId: String) {
        viewModelScope.launch {
            val swappableBefore = repo.getAllCardsInScope(rootDeckId)
                .filter { it.deletedAt == null && CardTypeDetector.resolveEffectiveCardType(it) != CardType.MULTIPLE_CHOICE }
            val swappableIds = swappableBefore.map { it.id }
            val beforeImages = repo.getImagesForCardIds(swappableIds).values.flatten()
            val result = repo.swapDeckTreeFrontAndBackWithReport(rootDeckId)
            if (result.swappedCount > 0 && swappableBefore.isNotEmpty()) {
                val afterCards = repo.getCardsByIds(swappableIds)
                val afterImages = repo.getImagesForCardIds(swappableIds).values.flatten()
                undoRedoManager.record(
                    UndoableAction.UpdateCards(
                        description = "Swap deck front & back (${result.swappedCount} cards)",
                        beforeCards = swappableBefore,
                        afterCards = afterCards,
                        beforeImages = beforeImages,
                        afterImages = afterImages,
                        includeImages = true
                    )
                )
                syncUndoState()
            }
            _statusMessage.value = when {
                result.swappedCount == 0 && result.skippedMcqCount > 0 ->
                    "Skipped ${result.skippedMcqCount} MCQ card(s) — only Basic & Cloze cards can be swapped"
                result.skippedMcqCount > 0 ->
                    "Swapped front & back for ${result.swappedCount} card(s) (${result.skippedMcqCount} MCQ skipped)"
                else ->
                    "Swapped front & back for ${result.swappedCount} card(s)"
            }
        }
    }

    fun renameDeck(deckId: String, newTitle: String) {
        viewModelScope.launch {
            val before = repo.getDeckById(deckId)
            repo.renameDeck(deckId, newTitle)
            val after = repo.getDeckById(deckId)
            if (before != null && after != null && before != after) {
                undoRedoManager.recordGrouped(
                    action = UndoableAction.UpdateDecks(
                        description = "Rename deck",
                        beforeDecks = listOf(before),
                        afterDecks = listOf(after)
                    ),
                    groupKey = "rename_deck:$deckId"
                )
                syncUndoState()
            }
        }
    }

    fun toggleDeckFavorite(deckId: String, current: Boolean) {
        viewModelScope.launch {
            repo.toggleDeckFavorite(deckId, !current)
            undoRedoManager.record(UndoableAction.ToggleDeckFavorite(deckId, current))
            syncUndoState()
        }
    }

    fun toggleDeckPin(deckId: String, currentlyPinned: Boolean) {
        viewModelScope.launch {
            val nextPinned = !currentlyPinned
            repo.setDeckPinned(deckId, nextPinned)
            analyticsDirty = true
            if (_analyticsDashboard.value != null) {
                refreshAnalyticsDashboardIfNeeded()
            }
            _statusMessage.value = if (nextPinned) "Deck pinned to top" else "Deck unpinned"
        }
    }

    fun toggleCategoryPin(categoryId: String, currentlyPinned: Boolean) {
        viewModelScope.launch {
            val nextPinned = !currentlyPinned
            repo.toggleCategoryPin(categoryId, nextPinned)
            analyticsDirty = true
            if (_analyticsDashboard.value != null) {
                refreshAnalyticsDashboardIfNeeded()
            }
            _statusMessage.value = if (nextPinned) "Category pinned to top" else "Category unpinned"
        }
    }

    fun assignDeckCategory(deckId: String, categoryId: String?) {
        viewModelScope.launch {
            val before = repo.getDeckById(deckId)
            repo.assignDeckCategory(deckId, categoryId)
            val after = repo.getDeckById(deckId)
            if (before != null && after != null && before != after) {
                undoRedoManager.recordGrouped(
                    action = UndoableAction.UpdateDecks(
                        description = "Change deck category",
                        beforeDecks = listOf(before),
                        afterDecks = listOf(after)
                    ),
                    groupKey = "deck_category:$deckId"
                )
                syncUndoState()
            }
        }
    }

    fun assignDeckCategorization(
        deckId: String,
        programCategoryId: String?,
        courseCategoryId: String?,
        topicCategoryId: String?
    ) {
        viewModelScope.launch {
            val before = repo.getDeckById(deckId)
            repo.assignDeckCategorization(
                deckId = deckId,
                programCategoryId = programCategoryId,
                courseCategoryId = courseCategoryId,
                topicCategoryId = topicCategoryId
            )
            val after = repo.getDeckById(deckId)
            if (before != null && after != null && before != after) {
                undoRedoManager.recordGrouped(
                    action = UndoableAction.UpdateDecks(
                        description = "Update deck categorization",
                        beforeDecks = listOf(before),
                        afterDecks = listOf(after)
                    ),
                    groupKey = "deck_category:$deckId"
                )
                syncUndoState()
            }
        }
    }

    fun deleteDeck(deckId: String) {
        viewModelScope.launch {
            val deletedAt = repo.softDeleteDeck(deckId)
            undoRedoManager.record(UndoableAction.SoftDeleteDeck(deckId, deletedAt))
            syncUndoState()
            _undoToast.value = UndoToastEvent("Moved deck to Trash")
        }
    }

    fun addCard(
        deckId: String,
        front: String,
        back: String,
        notes: String = "",
        explicitCardType: CardType? = null,
        manualOverride: Boolean = false,
        mcqMetadata: McqMetadata? = null
    ) {
        if (front.isBlank() || (back.isBlank() && !ClozeParser.hasClozeSyntax(front))) return
        viewModelScope.launch {
            val created = repo.addCard(deckId, front, back, notes, explicitCardType, manualOverride, mcqMetadata)
            undoRedoManager.record(UndoableAction.CreateCard(card = created))
            syncUndoState()
        }
    }

    fun addCardWithImages(
        deckId: String,
        front: String,
        back: String,
        notes: String,
        frontImgUris: List<Uri>,
        backImgUris: List<Uri>,
        explicitCardType: CardType? = null,
        manualOverride: Boolean = false,
        mcqMetadata: McqMetadata? = null
    ) {
        if (front.isBlank() || (back.isBlank() && !ClozeParser.hasClozeSyntax(front))) return
        viewModelScope.launch {
            val card = repo.addCard(deckId, front, back, notes, explicitCardType, manualOverride, mcqMetadata)
            val savedImages = withContext(Dispatchers.IO) {
                frontImgUris.forEach { uri -> runCatching { repo.attachImageToCard(card.id, CardSide.FRONT, uri) } }
                backImgUris.forEach { uri -> runCatching { repo.attachImageToCard(card.id, CardSide.BACK, uri) } }
                repo.getImagesForCardIds(listOf(card.id))[card.id].orEmpty()
            }
            undoRedoManager.record(UndoableAction.CreateCard(card = card, images = savedImages))
            syncUndoState()
            _statusMessage.value = "Card added"
        }
    }

    private var quickCreateInFlight = false

    fun addQuickFlashcardWithImages(
        front: String,
        back: String,
        notes: String,
        frontImgUris: List<Uri>,
        backImgUris: List<Uri>,
        explicitCardType: CardType? = null,
        manualOverride: Boolean = false,
        mcqMetadata: McqMetadata? = null,
        onComplete: (DeckEntity, CardEntity) -> Unit = { _, _ -> }
    ) {
        if (quickCreateInFlight) return
        if (front.isBlank() || (back.isBlank() && !ClozeParser.hasClozeSyntax(front))) return
        quickCreateInFlight = true
        viewModelScope.launch {
            try {
                val (deck, card) = repo.addQuickFlashcard(
                    front = front,
                    back = back,
                    notes = notes,
                    explicitCardType = explicitCardType,
                    manualOverride = manualOverride,
                    mcqMetadata = mcqMetadata
                )
                val savedImages = withContext(Dispatchers.IO) {
                    frontImgUris.forEach { uri -> runCatching { repo.attachImageToCard(card.id, CardSide.FRONT, uri) } }
                    backImgUris.forEach { uri -> runCatching { repo.attachImageToCard(card.id, CardSide.BACK, uri) } }
                    repo.getImagesForCardIds(listOf(card.id))[card.id].orEmpty()
                }
                undoRedoManager.record(UndoableAction.CreateDeck(deck))
                undoRedoManager.record(UndoableAction.CreateCard(card = card, images = savedImages))
                syncUndoState()
                _statusMessage.value = "Added card to '${deck.title}'"
                onComplete(deck, card)
            } finally {
                quickCreateInFlight = false
            }
        }
    }

    fun updateCardContent(
        card: CardEntity,
        newFront: String,
        newBack: String,
        newNotes: String,
        newDeckId: String,
        resetScheduling: Boolean,
        explicitCardType: CardType? = null,
        manualOverride: Boolean? = null,
        mcqMetadata: McqMetadata? = null
    ) {
        if (newFront.isBlank() || (newBack.isBlank() && !ClozeParser.hasClozeSyntax(newFront))) return
        viewModelScope.launch {
            val beforeCard = repo.getCardById(card.id) ?: card
            val afterCard = repo.updateCardContent(
                card = card,
                newFront = newFront,
                newBack = newBack,
                newNotes = newNotes,
                newDeckId = newDeckId,
                resetScheduling = resetScheduling,
                explicitCardType = explicitCardType,
                manualOverride = manualOverride,
                mcqMetadata = mcqMetadata
            )
            undoRedoManager.recordGrouped(
                action = UndoableAction.UpdateCards(
                    description = "Edit card",
                    beforeCards = listOf(beforeCard),
                    afterCards = listOf(afterCard)
                ),
                groupKey = "update_card:${card.id}"
            )
            syncUndoState()
        }
    }

    fun duplicateCard(card: CardEntity) {
        viewModelScope.launch {
            val copy = repo.duplicateCard(card)
            val images = repo.getImagesForCardIds(listOf(copy.id))[copy.id].orEmpty()
            undoRedoManager.record(UndoableAction.CreateCard(card = copy, images = images))
            syncUndoState()
            _statusMessage.value = "Card duplicated"
        }
    }

    fun attachImageToCard(cardId: String, side: CardSide, uri: Uri) {
        viewModelScope.launch {
            runCatching {
                val beforeCard = repo.getCardById(cardId)
                val beforeImages = repo.getImagesForCardIds(listOf(cardId))[cardId].orEmpty()
                withContext(Dispatchers.IO) { repo.attachImageToCard(cardId, side, uri) }
                val afterImages = repo.getImagesForCardIds(listOf(cardId))[cardId].orEmpty()
                if (beforeCard != null && beforeImages != afterImages) {
                    undoRedoManager.record(
                        UndoableAction.UpdateCards(
                            description = "Add card image",
                            beforeCards = listOf(beforeCard),
                            afterCards = listOf(beforeCard),
                            beforeImages = beforeImages,
                            afterImages = afterImages,
                            includeImages = true
                        )
                    )
                    syncUndoState()
                }
            }.onFailure { e ->
                _statusMessage.value = "Image error: ${e.localizedMessage}"
            }
        }
    }

    fun removeCardImage(image: CardImageEntity) {
        viewModelScope.launch {
            val beforeCard = repo.getCardById(image.cardId)
            val beforeImages = repo.getImagesForCardIds(listOf(image.cardId))[image.cardId].orEmpty()
            withContext(Dispatchers.IO) { repo.removeCardImage(image) }
            val afterImages = repo.getImagesForCardIds(listOf(image.cardId))[image.cardId].orEmpty()
            if (beforeCard != null && beforeImages != afterImages) {
                undoRedoManager.record(
                    UndoableAction.UpdateCards(
                        description = "Remove card image",
                        beforeCards = listOf(beforeCard),
                        afterCards = listOf(beforeCard),
                        beforeImages = beforeImages,
                        afterImages = afterImages,
                        includeImages = true
                    )
                )
                syncUndoState()
            }
        }
    }

    fun recordCramPractice(cardId: String) {
        viewModelScope.launch {
            repo.recordCramPractice(cardId)
        }
    }

    fun toggleCardFavorite(cardId: String, current: Boolean) {
        viewModelScope.launch {
            repo.toggleCardFavorite(cardId, !current)
            undoRedoManager.record(UndoableAction.ToggleCardFavorite(cardId, current))
            syncUndoState()
        }
    }

    fun deleteCard(cardId: String) {
        viewModelScope.launch {
            repo.softDeleteCard(cardId)
            undoRedoManager.record(UndoableAction.SoftDeleteCard(cardId, System.currentTimeMillis()))
            syncUndoState()
            _undoToast.value = UndoToastEvent("Moved flashcard to Trash")
        }
    }

    fun recordReview(card: CardEntity, rating: ReviewRating, sessionId: String) {
        viewModelScope.launch {
            val action = repo.recordReview(card, rating, _schedulingSettings.value, sessionId)
            undoRedoManager.record(action)
            syncUndoState()
        }
    }

    suspend fun recordOrReplaceReview(
        card: CardEntity,
        rating: ReviewRating,
        sessionId: String,
        previousHistoryIdToReplace: String? = null,
        previousCardSnapshotOverride: CardEntity? = null,
        previousSelectedChoiceLabel: String? = null,
        previousJudgment: String? = null,
        cardIndex: Int = 0
    ): UndoableAction.ReviewAction {
        val action = repo.recordReview(
            card = card,
            rating = rating,
            settings = _schedulingSettings.value,
            sessionId = sessionId,
            previousHistoryIdToReplace = previousHistoryIdToReplace,
            previousCardSnapshotOverride = previousCardSnapshotOverride,
            previousSelectedChoiceLabel = previousSelectedChoiceLabel,
            previousJudgment = previousJudgment,
            cardIndex = cardIndex
        )
        undoRedoManager.record(action)
        syncUndoState()
        return action
    }

    fun submitReviewInScope(
        card: CardEntity,
        rating: ReviewRating,
        sessionId: String,
        resolvePreviousHistoryId: () -> String?,
        previousCardSnapshotOverride: CardEntity? = null,
        previousSelectedChoiceLabel: String? = null,
        previousJudgment: String? = null,
        cardIndex: Int = 0,
        onPersisted: ((UndoableAction.ReviewAction) -> Unit)? = null,
        onFinally: (() -> Unit)? = null
    ): Job = viewModelScope.launch {
        try {
            val action = reviewPersistMutex.withLock {
                recordOrReplaceReview(
                    card = card,
                    rating = rating,
                    sessionId = sessionId,
                    previousHistoryIdToReplace = resolvePreviousHistoryId(),
                    previousCardSnapshotOverride = previousCardSnapshotOverride,
                    previousSelectedChoiceLabel = previousSelectedChoiceLabel,
                    previousJudgment = previousJudgment,
                    cardIndex = cardIndex
                )
            }
            onPersisted?.invoke(action)
        } finally {
            onFinally?.invoke()
        }
    }

    suspend fun recordMcqAdaptiveEvidence(
        card: CardEntity,
        fallbackMcq: McqMetadata,
        selectedLabels: Collection<String>,
        isRight: Boolean,
        isMultiSelect: Boolean
    ): CardEntity {
        val nextMetadataJson = McqAdaptiveEngine.recordStudentJudgmentInMetadata(
            card = card,
            fallbackMcq = fallbackMcq,
            selectedLabels = selectedLabels,
            isRight = isRight,
            isMultiSelect = isMultiSelect
        )
        return repo.updateCardAdaptiveMetadata(card.id, nextMetadataJson)
            ?: card.copy(typeMetadataJson = nextMetadataJson)
    }

    fun revertLastReview(onRestored: ((UndoableAction) -> Unit)? = null) {
        viewModelScope.launch {
            undoRedoMutex.withLock {
                val action = undoRedoManager.peekUndo() ?: return@withLock
                if (!undoRedoManager.matchesReviewerScope(
                        action = action,
                        activeSessionId = activeReviewerSessionId,
                        activeDeckScopeIds = activeReviewerDeckScopeIds
                    )
                ) {
                    return@withLock
                }
                undoRedoManager.beginApplying()
                try {
                    if (action is UndoableAction.CramEvaluationAction) {
                        cramWriteMutex.withLock {
                            cramMutationSeq.incrementAndGet()
                            repo.applyUndo(action)
                            undoRedoManager.commitPopUndo(action)
                            analyticsDirty = true
                            val refreshedSession = _activeMcqCramSession.value.session
                            if (refreshedSession?.id == action.sessionId) {
                                val updatedCards = _activeMcqCramSession.value.orderedCards.map { c ->
                                    if (c.id == action.previousCardState.id) action.previousCardState else c
                                }
                                val prevState = _activeMcqCramSession.value.questionStatesByCardId[action.previousCardState.id]
                                val restoredEval = action.previousEvaluationName?.let {
                                    runCatching { CramEvaluation.valueOf(it) }.getOrNull()
                                }
                                val nextStates = if (prevState != null) {
                                    _activeMcqCramSession.value.questionStatesByCardId + (
                                        action.previousCardState.id to prevState.copy(
                                            selectedChoiceLabel = action.previousSelectedChoiceLabel,
                                            evaluation = restoredEval,
                                            isSkipped = action.previousIsSkipped,
                                            isRationaleRevealed = action.previousIsRationaleRevealed
                                        )
                                    )
                                } else {
                                    _activeMcqCramSession.value.questionStatesByCardId
                                }
                                val targetIndex = action.cardIndex.coerceIn(0, (updatedCards.size - 1).coerceAtLeast(0))
                                repo.updateCramSessionProgress(action.sessionId, targetIndex)
                                _activeMcqCramSession.update { st ->
                                    val summary = CramSessionEngine.computeScoreSummary(
                                        st.session?.totalQuestions ?: updatedCards.size,
                                        nextStates.values
                                    )
                                    st.copy(
                                        orderedCards = updatedCards,
                                        questionStatesByCardId = nextStates,
                                        session = st.session?.copy(
                                            status = CramSessionStatus.IN_PROGRESS,
                                            completedAt = null,
                                            currentIndex = targetIndex,
                                            evaluatedCount = summary.evaluatedCount,
                                            correctCount = summary.correctCount,
                                            wrongCount = summary.wrongCount,
                                            scoreOutOf100 = summary.scoreOutOf100,
                                            accuracyPercent = summary.accuracyPercent
                                        )
                                    )
                                }
                            }
                        }
                    } else {
                        repo.applyUndo(action)
                        undoRedoManager.commitPopUndo(action)
                        analyticsDirty = true
                    }
                    _reviewerHistorySyncEvent.value = ReviewerHistorySyncEvent(action = action, isRedo = false)
                    onRestored?.invoke(action)
                } finally {
                    undoRedoManager.endApplying()
                    syncUndoState()
                }
            }
        }
    }

    fun redoLastReview(onRestored: ((UndoableAction) -> Unit)? = null) {
        viewModelScope.launch {
            undoRedoMutex.withLock {
                val action = undoRedoManager.peekRedo() ?: return@withLock
                if (!undoRedoManager.matchesReviewerScope(
                        action = action,
                        activeSessionId = activeReviewerSessionId,
                        activeDeckScopeIds = activeReviewerDeckScopeIds
                    )
                ) {
                    return@withLock
                }
                undoRedoManager.beginApplying()
                try {
                    val committedAction: UndoableAction = if (action is UndoableAction.CramEvaluationAction) {
                        cramWriteMutex.withLock {
                            cramMutationSeq.incrementAndGet()
                            val redone = repo.applyRedo(action) as UndoableAction.CramEvaluationAction
                            undoRedoManager.commitPopRedo(action, redone)
                            analyticsDirty = true
                            val refreshedSession = _activeMcqCramSession.value.session
                            if (refreshedSession?.id == redone.sessionId) {
                                val updatedCards = _activeMcqCramSession.value.orderedCards.map { c ->
                                    if (c.id == redone.updatedCardState.id) redone.updatedCardState else c
                                }
                                val existingState = _activeMcqCramSession.value.questionStatesByCardId[redone.updatedCardState.id]
                                val nextEval = redone.newEvaluationName?.let {
                                    runCatching { CramEvaluation.valueOf(it) }.getOrNull()
                                }
                                val nextStates = if (existingState != null) {
                                    _activeMcqCramSession.value.questionStatesByCardId + (
                                        redone.updatedCardState.id to existingState.copy(
                                            selectedChoiceLabel = redone.newSelectedChoiceLabel,
                                            evaluation = nextEval,
                                            isSkipped = nextEval == null,
                                            isRationaleRevealed = if (nextEval != null) true else redone.previousIsRationaleRevealed
                                        )
                                    )
                                } else {
                                    _activeMcqCramSession.value.questionStatesByCardId
                                }
                                val targetIndex = redone.cardIndex.coerceIn(0, (updatedCards.size - 1).coerceAtLeast(0))
                                repo.updateCramSessionProgress(redone.sessionId, targetIndex)
                                val nowMs = System.currentTimeMillis()
                                _activeMcqCramSession.update { st ->
                                    val totalQ = st.session?.totalQuestions ?: updatedCards.size
                                    val summary = CramSessionEngine.computeScoreSummary(totalQ, nextStates.values)
                                    val resolvedCount = nextStates.values.count { it.evaluation != null || it.isSkipped }
                                    val allResolved = totalQ > 0 && resolvedCount >= totalQ
                                    st.copy(
                                        orderedCards = updatedCards,
                                        questionStatesByCardId = nextStates,
                                        session = st.session?.copy(
                                            status = if (allResolved) CramSessionStatus.COMPLETED else CramSessionStatus.IN_PROGRESS,
                                            completedAt = if (allResolved) (st.session.completedAt ?: nowMs) else null,
                                            currentIndex = targetIndex,
                                            evaluatedCount = summary.evaluatedCount,
                                            correctCount = summary.correctCount,
                                            wrongCount = summary.wrongCount,
                                            scoreOutOf100 = summary.scoreOutOf100,
                                            accuracyPercent = summary.accuracyPercent
                                        )
                                    )
                                }
                            }
                            redone
                        }
                    } else {
                        val redone = repo.applyRedo(action)
                        undoRedoManager.commitPopRedo(action, redone)
                        analyticsDirty = true
                        redone
                    }
                    _reviewerHistorySyncEvent.value = ReviewerHistorySyncEvent(action = committedAction, isRedo = true)
                    onRestored?.invoke(committedAction)
                } finally {
                    undoRedoManager.endApplying()
                    syncUndoState()
                }
            }
        }
    }

    private fun syncActiveCramUiForGlobalUndoRedo(
        action: UndoableAction.CramEvaluationAction,
        isRedo: Boolean
    ) {
        val currentUi = _activeMcqCramSession.value
        if (currentUi.session?.id != action.sessionId) return
        val restoredCard = if (isRedo) action.updatedCardState else action.previousCardState
        val updatedCards = currentUi.orderedCards.map { c ->
            if (c.id == restoredCard.id) restoredCard else c
        }
        val existingState = currentUi.questionStatesByCardId[restoredCard.id]
        val targetEvalName = if (isRedo) action.newEvaluationName else action.previousEvaluationName
        val targetEval = targetEvalName?.let { runCatching { CramEvaluation.valueOf(it) }.getOrNull() }
        val nextStates = if (existingState != null) {
            currentUi.questionStatesByCardId + (
                restoredCard.id to existingState.copy(
                    selectedChoiceLabel = if (isRedo) action.newSelectedChoiceLabel else action.previousSelectedChoiceLabel,
                    evaluation = targetEval,
                    isSkipped = if (isRedo) (targetEval == null) else action.previousIsSkipped,
                    isRationaleRevealed = if (isRedo && targetEval != null) true else action.previousIsRationaleRevealed
                )
            )
        } else {
            currentUi.questionStatesByCardId
        }
        val targetIndex = action.cardIndex.coerceIn(0, (updatedCards.size - 1).coerceAtLeast(0))
        val nowMs = System.currentTimeMillis()
        _activeMcqCramSession.update { st ->
            val totalQ = st.session?.totalQuestions ?: updatedCards.size
            val summary = CramSessionEngine.computeScoreSummary(totalQ, nextStates.values)
            val resolvedCount = nextStates.values.count { it.evaluation != null || it.isSkipped }
            val allResolved = isRedo && totalQ > 0 && resolvedCount >= totalQ
            st.copy(
                orderedCards = updatedCards,
                questionStatesByCardId = nextStates,
                session = st.session?.copy(
                    status = if (allResolved) CramSessionStatus.COMPLETED else CramSessionStatus.IN_PROGRESS,
                    completedAt = if (allResolved) (st.session.completedAt ?: nowMs) else null,
                    currentIndex = targetIndex,
                    evaluatedCount = summary.evaluatedCount,
                    correctCount = summary.correctCount,
                    wrongCount = summary.wrongCount,
                    scoreOutOf100 = summary.scoreOutOf100,
                    accuracyPercent = summary.accuracyPercent
                )
            )
        }
    }

    fun undo() {
        viewModelScope.launch {
            undoRedoMutex.withLock {
                val action = undoRedoManager.peekUndo() ?: return@withLock
                undoRedoManager.beginApplying()
                try {
                    if (action is UndoableAction.CramEvaluationAction) {
                        cramWriteMutex.withLock {
                            cramMutationSeq.incrementAndGet()
                            repo.applyUndo(action)
                            syncActiveCramUiForGlobalUndoRedo(action, isRedo = false)
                        }
                        _reviewerHistorySyncEvent.value = ReviewerHistorySyncEvent(action = action, isRedo = false)
                    } else {
                        repo.applyUndo(action)
                        if (action is UndoableAction.ReviewAction) {
                            _reviewerHistorySyncEvent.value = ReviewerHistorySyncEvent(action = action, isRedo = false)
                        }
                    }
                    undoRedoManager.commitPopUndo(action)
                    analyticsDirty = true
                    when (action) {
                        is UndoableAction.CategoryMutation -> {
                            if (action.beforeCategory != null && action.afterCategory?.deletedAt != null) {
                                _statusMessage.value = "Restored category '${action.beforeCategory.name}'"
                            }
                        }
                        is UndoableAction.CategoryMutationBatch -> {
                            val restoredCount = action.beforeCategories.count { before ->
                                before.deletedAt == null &&
                                    action.afterCategories.any { after -> after.id == before.id && after.deletedAt != null }
                            }
                            if (restoredCount > 0) {
                                _statusMessage.value = if (restoredCount == 1) {
                                    "Restored 1 category"
                                } else {
                                    "Restored $restoredCount categories"
                                }
                            }
                        }
                        else -> Unit
                    }
                } finally {
                    undoRedoManager.endApplying()
                    syncUndoState()
                }
            }
        }
    }

    fun redo() {
        viewModelScope.launch {
            undoRedoMutex.withLock {
                val action = undoRedoManager.peekRedo() ?: return@withLock
                undoRedoManager.beginApplying()
                try {
                    val redoneAction = if (action is UndoableAction.CramEvaluationAction) {
                        cramWriteMutex.withLock {
                            cramMutationSeq.incrementAndGet()
                            val redone = repo.applyRedo(action)
                            if (redone is UndoableAction.CramEvaluationAction) {
                                syncActiveCramUiForGlobalUndoRedo(redone, isRedo = true)
                            }
                            redone
                        }
                    } else {
                        repo.applyRedo(action)
                    }
                    undoRedoManager.commitPopRedo(action, redoneAction)
                    analyticsDirty = true
                    if (redoneAction is UndoableAction.CramEvaluationAction || redoneAction is UndoableAction.ReviewAction) {
                        _reviewerHistorySyncEvent.value = ReviewerHistorySyncEvent(action = redoneAction, isRedo = true)
                    }
                } finally {
                    undoRedoManager.endApplying()
                    syncUndoState()
                }
            }
        }
    }

    fun previewIntervals(card: CardEntity): Map<ReviewRating, SchedulingOutcome> {
        return FsrsScheduler.previewAll(
            card = card,
            settings = _schedulingSettings.value,
            weights = _activeFsrsWeights.value
        )
    }

    fun restoreDeck(deckId: String) {
        viewModelScope.launch {
            val res = withContext(Dispatchers.IO) { repo.restoreDeck(deckId) }
            _statusMessage.value = when {
                res.restoredDecks == 0 -> "Deck is already restored or unavailable"
                res.detachedFromParent -> "Restored deck (${res.restoredCards} cards) at top level"
                res.restoredDecks > 1 -> "Restored deck tree (${res.restoredDecks} decks, ${res.restoredCards} cards)"
                else -> "Restored deck (${res.restoredCards} cards)"
            }
        }
    }

    fun restoreCard(
        cardId: String,
        restoreParentDeckIfTrashed: Boolean = false,
        useRecoveredDeckIfParentMissing: Boolean = false,
        onParentConflict: (RestoreCardResult) -> Unit = {}
    ) {
        viewModelScope.launch {
            val res = withContext(Dispatchers.IO) {
                repo.restoreCardWithResult(
                    cardId = cardId,
                    restoreParentDeckIfTrashed = restoreParentDeckIfTrashed,
                    useRecoveredDeckIfParentMissing = useRecoveredDeckIfParentMissing
                )
            }
            when (res) {
                is RestoreCardResult.RestoredToOriginal -> _statusMessage.value = "Restored flashcard to '${res.deckTitle}'"
                is RestoreCardResult.RestoredWithParentDeck -> _statusMessage.value = "Restored '${res.deckTitle}' and flashcard"
                is RestoreCardResult.RestoredToRecoveredDeck -> _statusMessage.value = "Restored flashcard to '${res.deckTitle}'"
                is RestoreCardResult.ParentInTrash, is RestoreCardResult.ParentMissing -> onParentConflict(res)
                RestoreCardResult.AlreadyActive -> _statusMessage.value = "Flashcard is already restored"
                RestoreCardResult.NotFound -> _statusMessage.value = "Flashcard no longer exists"
            }
        }
    }

    fun restoreCategory(categoryId: String) {
        viewModelScope.launch {
            withContext(Dispatchers.IO) { repo.restoreCategory(categoryId) }
            _statusMessage.value = "Restored category"
        }
    }

    fun restoreTrashSelection(
        deckIds: List<String>,
        cardIds: List<String>,
        categoryIds: List<String>,
        moveOrphanCardsToRecoveredDeck: Boolean = false,
        onOrphanCardsNeedConfirmation: (Int) -> Unit = {}
    ) {
        viewModelScope.launch {
            val res = withContext(Dispatchers.IO) {
                repo.restoreTrashSelection(
                    deckIds = deckIds,
                    cardIds = cardIds,
                    categoryIds = categoryIds,
                    moveOrphanCardsToRecoveredDeck = moveOrphanCardsToRecoveredDeck
                )
            }
            if (res.skippedOrphanCards > 0 && !moveOrphanCardsToRecoveredDeck) {
                onOrphanCardsNeedConfirmation(res.skippedOrphanCards)
            } else {
                val parts = buildList {
                    if (res.restoredDecks > 0) add("${res.restoredDecks} deck(s)")
                    if (res.restoredCards > 0) add("${res.restoredCards} card(s)")
                    if (res.restoredCategories > 0) add("${res.restoredCategories} category(ies)")
                }
                _statusMessage.value = if (parts.isNotEmpty()) {
                    "Restored ${parts.joinToString(", ")}"
                } else {
                    "Nothing needed restoration"
                }
            }
        }
    }

    fun permanentlyDeleteDeck(deckId: String) {
        viewModelScope.launch {
            val res = withContext(Dispatchers.IO) { repo.permanentlyDeleteDeck(deckId) }
            _statusMessage.value = if (res.decksDeleted > 0) {
                "Permanently deleted ${res.decksDeleted} deck(s)"
            } else {
                "Deck already deleted"
            }
        }
    }

    fun permanentlyDeleteCard(cardId: String) {
        viewModelScope.launch {
            withContext(Dispatchers.IO) { repo.permanentlyDeleteCard(cardId) }
            _statusMessage.value = "Permanently deleted flashcard"
        }
    }

    fun permanentlyDeleteCategory(categoryId: String) {
        viewModelScope.launch {
            withContext(Dispatchers.IO) { repo.permanentlyDeleteCategory(categoryId) }
            _statusMessage.value = "Permanently deleted category"
        }
    }

    fun permanentlyDeleteTrashSelection(
        deckIds: List<String>,
        cardIds: List<String>,
        categoryIds: List<String>
    ) {
        viewModelScope.launch {
            val res = withContext(Dispatchers.IO) {
                repo.permanentlyDeleteTrashSelection(
                    deckIds = deckIds,
                    cardIds = cardIds,
                    categoryIds = categoryIds
                )
            }
            val total = res.decksDeleted + res.cardsDeleted + res.categoriesDeleted
            _statusMessage.value = if (total > 0) {
                "Permanently deleted selected Trash items"
            } else {
                "No items were deleted"
            }
        }
    }

    fun emptyTrash() {
        viewModelScope.launch {
            val res = withContext(Dispatchers.IO) { repo.emptyTrash() }
            val total = res.decksDeleted + res.cardsDeleted + res.categoriesDeleted
            _statusMessage.value = if (total > 0) {
                "Permanently deleted all items in Trash"
            } else {
                "Trash is already empty"
            }
        }
    }

    fun setTrashRetentionDays(days: Int) {
        viewModelScope.launch {
            val normalized = withContext(Dispatchers.IO) { repo.setTrashRetentionDays(days) }
            _trashRetentionDays.value = normalized
            if (normalized > 0) {
                val purged = withContext(Dispatchers.IO) { repo.purgeExpiredTrashItems() }
                val total = purged.decksDeleted + purged.cardsDeleted + purged.categoriesDeleted
                _statusMessage.value = if (total > 0) {
                    "Auto-cleanup set to ${normalized}d (removed $total expired item(s))"
                } else {
                    "Auto-cleanup set to ${normalized}d"
                }
            } else {
                _statusMessage.value = "Trash auto-cleanup turned off"
            }
        }
    }

    suspend fun loadTrashDeckPreview(deckId: String): TrashDeckPreview? =
        withContext(Dispatchers.IO) { repo.loadTrashDeckPreview(deckId) }

    suspend fun loadTrashCardPreview(cardId: String): TrashCardPreview? =
        withContext(Dispatchers.IO) { repo.loadTrashCardPreview(cardId) }

    suspend fun loadTrashImpactSummary(
        deckIds: List<String> = emptyList(),
        cardIds: List<String> = emptyList(),
        categoryIds: List<String> = emptyList()
    ): TrashImpactSummary = withContext(Dispatchers.IO) {
        repo.loadTrashImpactSummary(deckIds, cardIds, categoryIds)
    }

    // --- Google Drive Backup & Sync ---
    fun connectGoogleDriveFolder(linkOrId: String) = driveCoordinator.connectFolder(linkOrId)
    fun disconnectGoogleDriveFolder() = driveCoordinator.disconnectFolder()
    fun backupToGoogleDriveNow() = driveCoordinator.backupNow()
    fun refreshGoogleDriveBackups() = driveCoordinator.refreshAvailableBackups()
    fun checkGoogleDriveForChanges(force: Boolean = false) = driveCoordinator.checkForRemoteChanges(force = force)
    fun applyPendingGoogleDriveSync() = driveCoordinator.syncPendingRemoteChanges()
    fun setGoogleDriveAutoSync(enabled: Boolean) = driveCoordinator.setAutoSyncEnabled(enabled)
    fun prepareGoogleDriveRestore(file: DriveBackupFile) = driveCoordinator.prepareRestoreFromDrive(file)
    fun massImportFromGoogleDrive(files: List<DriveBackupFile>) = driveCoordinator.massImportApkgFiles(files)
    fun confirmGoogleDriveRestore(replaceExisting: Boolean) = driveCoordinator.confirmRestoreConflict(replaceExisting)
    fun cancelGoogleDriveRestore() = driveCoordinator.cancelRestoreConflict()
    fun createGoogleAccountChooserIntent() = driveCoordinator.createChooseAccountIntent()
    fun onGoogleAccountSelected(accountName: String) = driveCoordinator.onAccountSelected(accountName)
    fun onGoogleConsentCompleted() = driveCoordinator.onConsentCompleted()
    fun consumeGoogleConsentIntent() = driveCoordinator.consumeConsentIntent()
    fun consumeGoogleAccountSelectionRequest() = driveCoordinator.consumeAccountSelectionRequest()

    // --- In-App GitHub Release Updater ---
    fun checkForAppUpdates(force: Boolean = false) {
        viewModelScope.launch {
            appUpdateManager.checkForUpdates(force = force)
        }
    }

    fun downloadAppUpdate() = appUpdateManager.startDownloadUpdate()

    fun prepareInstallAppUpdate(): AppUpdateInstallLaunch = appUpdateManager.prepareInstallIntent()

    fun onAppUpdateInstallerResult(resultCode: Int) = appUpdateManager.onInstallerResult(resultCode)

    fun onAppResumedForUpdates() = appUpdateManager.onAppResumed()

    fun clearAppUpdateError() = appUpdateManager.clearError()

    fun createUnknownSourcesSettingsIntent() = appUpdateManager.createUnknownSourcesSettingsIntent()

    fun clearHistory(retainScheduling: Boolean) { viewModelScope.launch { repo.clearReviewHistory(retainScheduling) } }

    fun createCategory(
        name: String,
        parentCategoryId: String? = null,
        level: CategoryLevel = CategoryLevel.GENERAL
    ) {
        val cleanName = name.trim()
        if (cleanName.isBlank()) return
        val duplicate = categories.value.any {
            it.parentCategoryId == parentCategoryId &&
                it.level == level &&
                it.name.trim().equals(cleanName, ignoreCase = true)
        }
        if (duplicate) {
            _statusMessage.value = "'$cleanName' already exists"
            return
        }
        viewModelScope.launch {
            val created = repo.createCategory(cleanName, parentCategoryId, level)
            undoRedoManager.record(
                UndoableAction.CategoryMutation(
                    description = "Create '${created.name}'",
                    beforeCategory = null,
                    afterCategory = created
                )
            )
            syncUndoState()
            _statusMessage.value = "Created '$cleanName'"
        }
    }

    fun renameCategory(categoryId: String, newName: String) {
        val cleanName = newName.trim()
        if (cleanName.isBlank()) return
        val existing = categories.value.firstOrNull { it.id == categoryId }
        if (existing != null && categories.value.any {
                it.id != categoryId &&
                    it.parentCategoryId == existing.parentCategoryId &&
                    it.level == existing.level &&
                    it.name.trim().equals(cleanName, ignoreCase = true)
            }
        ) {
            _statusMessage.value = "'$cleanName' already exists"
            return
        }
        viewModelScope.launch {
            val before = repo.getCategoryById(categoryId)
            repo.renameCategory(categoryId, cleanName)
            val after = repo.getCategoryById(categoryId)
            if (before != null && after != null && before != after) {
                undoRedoManager.recordGrouped(
                    action = UndoableAction.CategoryMutation(
                        description = "Rename category '${after.name}'",
                        beforeCategory = before,
                        afterCategory = after
                    ),
                    groupKey = "rename_category:$categoryId"
                )
                syncUndoState()
            }
        }
    }

    fun deleteCategory(category: CategoryEntity) {
        viewModelScope.launch {
            val action = withContext(Dispatchers.IO) { repo.softDeleteCategoryTracked(category.id) }
            if (action != null) {
                undoRedoManager.record(action)
                syncUndoState()
                analyticsDirty = true
                val deckCount = action.beforeAffectedDecks.size
                val childCount = action.beforeChildCategories.size
                val parts = buildList {
                    add("$deckCount deck(s) kept")
                    if (childCount > 0) add("$childCount child category(ies) moved up")
                }
                _statusMessage.value = "Deleted category '${category.name}'. ${parts.joinToString("; ")}."
            } else {
                _statusMessage.value = "Category '${category.name}' was already deleted."
            }
        }
    }

    fun deleteCategoriesBatch(categoryIds: List<String>) {
        val uniqueIds = categoryIds.distinct()
        if (uniqueIds.isEmpty()) return
        viewModelScope.launch {
            val action = withContext(Dispatchers.IO) { repo.softDeleteCategoriesBatchTracked(uniqueIds) }
            if (action != null) {
                undoRedoManager.record(action)
                syncUndoState()
                analyticsDirty = true
                val deletedCount = action.beforeCategories.size
                val deckCount = action.beforeAffectedDecks.size
                val childCount = action.beforeChildCategories.size
                val parts = buildList {
                    add("$deckCount deck(s) kept")
                    if (childCount > 0) add("$childCount child category(ies) moved up")
                }
                val label = if (deletedCount == 1) "1 category" else "$deletedCount categories"
                _statusMessage.value = "Deleted $label. ${parts.joinToString("; ")}."
            } else {
                _statusMessage.value = "Selected categories were already deleted."
            }
        }
    }

    fun restoreLatestDeletedCategories() {
        viewModelScope.launch {
            val restoredCount = withContext(Dispatchers.IO) { repo.restoreLatestDeletedCategoriesBatch() }
            if (restoredCount > 0) {
                analyticsDirty = true
                _statusMessage.value = if (restoredCount == 1) {
                    "Restored 1 deleted category"
                } else {
                    "Restored $restoredCount deleted categories"
                }
            } else {
                _statusMessage.value = "No deleted categories to restore"
            }
        }
    }

    fun updateSearchQuery(query: String) {
        _searchQuery.value = query
        viewModelScope.launch { _searchResults.value = repo.searchAll(query) }
    }

    // --- Quizlet Import ---
    fun importQuizletUrl(url: String, customTitle: String?, onSuccess: (String) -> Unit) {
        viewModelScope.launch {
            val detection = quizletImporter.detectStudySetLink(url)
            val resolvedLink = when (detection) {
                is QuizletLinkDetectionResult.SingleMatch -> detection.link
                is QuizletLinkDetectionResult.MultipleMatches -> {
                    _statusMessage.value = detection.message
                    return@launch
                }
                is QuizletLinkDetectionResult.FolderUrlFound -> {
                    _statusMessage.value = detection.message
                    return@launch
                }
                is QuizletLinkDetectionResult.InvalidUrl -> {
                    _statusMessage.value = detection.message
                    return@launch
                }
                is QuizletLinkDetectionResult.NoLinkFound -> {
                    _statusMessage.value = detection.message
                    return@launch
                }
            }
            val cleanedUrl = resolvedLink.cleanedUrl
            // Clear any stale parent deck or blocked-link request before starting a Single Link import
            quizletWebViewParentDeckId = null
            _quizletWebViewRequest.value = null
            _isImporting.value = true
            when (val res = quizletImporter.importFromUrl(cleanedUrl)) {
                is ImportResult.Success -> {
                    stageQuizletImports(
                        imports = listOf(PendingQuizletSetImport(
                            studySet = res.studySet,
                            title = customTitle?.trim()?.takeIf { it.isNotBlank() },
                            parentDeckId = null,
                            url = cleanedUrl,
                            setId = resolvedLink.setId
                        )),
                        context = QuizletReviewContext.SINGLE,
                        onSingleSuccess = onSuccess
                    )
                }
                is ImportResult.RequiresWebView -> {
                    _quizletWebViewRequest.value = res.copy(
                        explicitTitle = customTitle?.trim()?.takeIf { it.isNotBlank() },
                        parentDeckId = null,
                        isFromBatchOrFolder = false
                    )
                }
                is ImportResult.Error -> _statusMessage.value = res.message
            }
            _isImporting.value = false
        }
    }

    fun onQuizletWebViewExtracted(payloadJson: String, customTitle: String?, onSuccess: (String) -> Unit) {
        val req = _quizletWebViewRequest.value ?: return
        viewModelScope.launch {
            when (val res = quizletImporter.parseWebViewPayload(payloadJson, req.url, req.fallbackTitle)) {
                is ImportResult.Success -> {
                    val effectiveParentDeckId = QuizletWebViewSessionPolicy.resolveParentDeckId(req)
                    val resolvedTitle = QuizletWebViewSessionPolicy.resolveTitle(
                        request = req,
                        singleLinkCustomTitle = customTitle,
                        extractedTitle = res.studySet.extractedTitle
                    )
                    _quizletWebViewRequest.value = null
                    quizletWebViewParentDeckId = null
                    stageQuizletImports(
                        imports = listOf(PendingQuizletSetImport(
                            studySet = res.studySet,
                            title = resolvedTitle,
                            parentDeckId = effectiveParentDeckId,
                            url = req.url,
                            setId = req.setId
                        )),
                        context = QuizletReviewContext.SINGLE,
                        onSingleSuccess = onSuccess
                    )
                }
                is ImportResult.Error -> {
                    _statusMessage.value = res.message
                }
                is ImportResult.RequiresWebView -> Unit
            }
        }
    }

    fun dismissQuizletWebView() {
        _quizletWebViewRequest.value = null
        quizletWebViewParentDeckId = null
    }

    private suspend fun stageQuizletImports(
        imports: List<PendingQuizletSetImport>,
        context: QuizletReviewContext,
        folderTitle: String? = null,
        onSingleSuccess: ((String) -> Unit)? = null
    ) {
        pendingQuizletImports = imports
        pendingQuizletContext = context
        pendingQuizletFolderTitle = folderTitle
        pendingSingleQuizletSuccess = onSingleSuccess

        val duplicateIndex = withContext(Dispatchers.IO) { repo.buildExactDuplicateIndexFromDb() }
        val duplicateRows = withContext(Dispatchers.Default) {
            buildList {
                imports.forEachIndexed { setIndex, item ->
                    item.studySet.cards.forEachIndexed { cardIndex, card ->
                        val match = duplicateIndex.findMatch(card.front, card.back)
                        if (match != null) {
                            add(
                                ImportDuplicateReviewItem(
                                    id = "$setIndex:$cardIndex",
                                    importedFront = card.front,
                                    importedBack = card.back,
                                    matchedFront = match.matchedFront,
                                    matchedBack = match.matchedBack,
                                    similarityPercent = match.similarityPercent,
                                    keep = true,
                                    isExactMatch = match.isExactMatch
                                )
                            )
                        }
                        duplicateIndex.add(card.front, card.back)
                    }
                }
            }
        }
        _importDuplicateReview.value = duplicateRows
        if (duplicateRows.isEmpty()) {
            commitPendingQuizletImports()
        } else {
            val incompleteHint = imports.firstOrNull { it.studySet.isIncomplete }?.studySet?.warningMessage
            _statusMessage.value = buildString {
                append("Review ${duplicateRows.size} exact duplicate card(s) (checked cards are kept by default)")
                if (!incompleteHint.isNullOrBlank()) {
                    append(" • ")
                    append(incompleteHint)
                }
            }
        }
    }

    fun setImportDuplicateKeep(id: String, keep: Boolean) {
        _importDuplicateReview.update { rows ->
            rows.map { if (it.id == id) it.copy(keep = keep) else it }
        }
    }

    fun cancelDuplicateImportReview() {
        when (pendingQuizletContext) {
            QuizletReviewContext.BULK -> _quizletBulkState.update { it.copy(isRunning = false, currentTitle = "") }
            QuizletReviewContext.FOLDER -> _quizletFolderState.update { it.copy(isImporting = false, currentTitle = "") }
            else -> Unit
        }
        pendingQuizletImports = emptyList()
        pendingQuizletContext = null
        pendingQuizletFolderTitle = null
        pendingSingleQuizletSuccess = null
        quizletWebViewParentDeckId = null
        _importDuplicateReview.value = emptyList()
        _statusMessage.value = "Import cancelled"
    }

    fun confirmDuplicateImportReview() {
        if (pendingQuizletImports.isEmpty()) return
        viewModelScope.launch { commitPendingQuizletImports() }
    }

    private suspend fun commitPendingQuizletImports() {
        val imports = pendingQuizletImports
        val context = pendingQuizletContext
        if (imports.isEmpty() || context == null) return
        val decisions = _importDuplicateReview.value.associate { it.id to it.keep }
        _isImporting.value = true
        try {
            val importableCounts = imports.mapIndexed { setIndex, item ->
                item.studySet.cards.indices.count { cardIndex -> decisions["$setIndex:$cardIndex"] != false }
            }
            val folderMainDeck = if (pendingQuizletFolderTitle != null && importableCounts.any { it > 0 }) {
                repo.createDeck(
                    title = pendingQuizletFolderTitle!!.trim().ifBlank { "Quizlet Folder" },
                    description = "Imported from Quizlet folder",
                    isMainDeck = true
                )
            } else null
            val successRows = mutableListOf<QuizletBatchItemResult>()
            imports.forEachIndexed { setIndex, item ->
                val keptCards = item.studySet.cards.filterIndexed { cardIndex, _ ->
                    decisions["$setIndex:$cardIndex"] != false
                }
                val skipped = item.studySet.cards.size - keptCards.size
                if (keptCards.isEmpty()) {
                    if (skipped > 0) successRows.add(
                        QuizletBatchItemResult(
                            url = item.url,
                            setId = item.setId,
                            subdeckTitle = item.title ?: item.studySet.title,
                            status = QuizletBatchItemStatus.SKIPPED_DUPLICATE,
                            cardCount = 0,
                            message = "$skipped duplicate card(s) skipped"
                        )
                    )
                    return@forEachIndexed
                }
                val parentId = folderMainDeck?.id ?: item.parentDeckId
                val saved = repo.saveImportedStudySet(
                    studySet = item.studySet.copy(cards = keptCards),
                    customTitle = item.title,
                    parentDeckId = parentId
                )
                val itemWarning = item.studySet.warningMessage
                val itemMessage = buildString {
                    append("Imported ${keptCards.size}")
                    if (item.studySet.expectedCardCount != null && keptCards.size < item.studySet.expectedCardCount) {
                        append(" of ${item.studySet.expectedCardCount} expected")
                    }
                    append(" card(s)")
                    if (skipped > 0) append(" • $skipped exact duplicate(s) skipped")
                    if (!itemWarning.isNullOrBlank()) append(" • $itemWarning")
                }
                successRows.add(
                    QuizletBatchItemResult(
                        url = item.url,
                        setId = item.setId,
                        subdeckTitle = saved.title,
                        status = QuizletBatchItemStatus.SUCCESS,
                        cardCount = keptCards.size,
                        createdDeckId = saved.id,
                        message = itemMessage
                    )
                )
                if (context == QuizletReviewContext.SINGLE) {
                    _statusMessage.value = buildString {
                        append("Imported '${saved.title}' (${keptCards.size} cards")
                        if (skipped > 0) append(", $skipped exact duplicate(s) skipped")
                        append(")")
                        if (!itemWarning.isNullOrBlank()) append(" • $itemWarning")
                    }
                    pendingSingleQuizletSuccess?.invoke(saved.id)
                }
            }
            val incompleteCount = imports.count { it.studySet.isIncomplete }
            when (context) {
                QuizletReviewContext.SINGLE -> if (successRows.isEmpty()) _statusMessage.value = "All exact duplicate cards were skipped"
                QuizletReviewContext.BULK -> {
                    val results = _quizletBulkState.value.results + successRows
                    _quizletBulkState.update { it.copy(results = results, isRunning = false, currentTitle = "") }
                    val ok = successRows.count { it.status == QuizletBatchItemStatus.SUCCESS }
                    val failed = results.count { it.status == QuizletBatchItemStatus.FAILED || it.status == QuizletBatchItemStatus.AUTH_REQUIRED }
                    _statusMessage.value = buildString {
                        append("Bulk Quizlet import: $ok set(s) imported, $failed failed/blocked")
                        if (incompleteCount > 0) append(", $incompleteCount incomplete")
                    }
                }
                QuizletReviewContext.FOLDER -> {
                    val results = _quizletFolderState.value.results + successRows
                    _quizletFolderState.update {
                        it.copy(
                            createdMainDeckId = folderMainDeck?.id,
                            results = results,
                            isImporting = false,
                            currentTitle = ""
                        )
                    }
                    val ok = successRows.count { it.status == QuizletBatchItemStatus.SUCCESS }
                    _statusMessage.value = buildString {
                        append("Folder '${pendingQuizletFolderTitle ?: "Quizlet Folder"}': $ok set(s) imported")
                        if (incompleteCount > 0) append(" ($incompleteCount incomplete)")
                    }
                }
            }
        } catch (e: Exception) {
            _statusMessage.value = "Import failed: ${e.localizedMessage ?: "Unknown error"}"
            when (context) {
                QuizletReviewContext.BULK -> _quizletBulkState.update { it.copy(isRunning = false, currentTitle = "") }
                QuizletReviewContext.FOLDER -> _quizletFolderState.update { it.copy(isImporting = false, currentTitle = "") }
                QuizletReviewContext.SINGLE -> Unit
            }
        } finally {
            pendingQuizletImports = emptyList()
            pendingQuizletContext = null
            pendingQuizletFolderTitle = null
            pendingSingleQuizletSuccess = null
            _importDuplicateReview.value = emptyList()
            _isImporting.value = false
            quizletWebViewParentDeckId = null
        }
    }

    fun validateQuizletLinks(rawText: String) {
        val lines = rawText.lines().map { it.trim() }.filter { it.isNotBlank() }
        val existingBySetId = allDecks.value
            .mapNotNull { d ->
                val sid = d.deck.sourceUrl?.let { quizletImporter.extractSetId(it) }
                if (sid != null) sid to d.deck.title else null
            }
            .toMap()

        val seenSetIds = HashSet<String>()
        val drafts = mutableListOf<QuizletBatchDraftItem>()
        var itemIndex = 0
        lines.forEach { line ->
            val extractedLinks = quizletImporter.extractAllStudySetLinks(line)
            if (extractedLinks.isNotEmpty()) {
                extractedLinks.forEach { link ->
                    val isDupInBatch = !seenSetIds.add(link.setId)
                    val existingTitle = existingBySetId[link.setId]
                    drafts.add(
                        QuizletBatchDraftItem(
                            id = "${itemIndex++}_${link.setId}",
                            url = link.cleanedUrl,
                            setId = link.setId,
                            subdeckTitle = link.fallbackTitle,
                            isValid = true,
                            isDuplicateInBatch = isDupInBatch,
                            existingDeckTitle = existingTitle,
                            selected = !isDupInBatch && existingTitle == null
                        )
                    )
                }
            } else {
                // Only flag lines that look like a URL or when no valid links exist anywhere in the paste
                val looksLikeUrl = line.contains("http://", ignoreCase = true) ||
                    line.contains("https://", ignoreCase = true) ||
                    line.contains(".com/", ignoreCase = true) ||
                    line.contains("quizlet", ignoreCase = true)
                if (looksLikeUrl) {
                    drafts.add(
                        QuizletBatchDraftItem(
                            id = "${itemIndex++}_${line.hashCode()}",
                            url = line,
                            setId = null,
                            subdeckTitle = "Invalid Link",
                            isValid = false,
                            isDuplicateInBatch = false,
                            existingDeckTitle = null,
                            selected = false
                        )
                    )
                }
            }
        }
        if (drafts.isEmpty() && lines.isNotEmpty()) {
            _statusMessage.value = "No valid Quizlet study set links found in the pasted text."
        }
        _quizletBulkState.update {
            it.copy(drafts = drafts, results = emptyList())
        }
    }

    fun toggleQuizletDraftSelected(id: String, selected: Boolean) {
        _quizletBulkState.update { st ->
            st.copy(drafts = st.drafts.map { if (it.id == id) it.copy(selected = selected) else it })
        }
    }

    fun renameQuizletDraft(id: String, newTitle: String) {
        _quizletBulkState.update { st ->
            st.copy(drafts = st.drafts.map { if (it.id == id) it.copy(subdeckTitle = newTitle) else it })
        }
    }

    fun setQuizletBulkDestination(mainDeckId: String?) {
        _quizletBulkState.update { it.copy(destinationMainDeckId = mainDeckId) }
    }

    fun clearQuizletBulkState() {
        _quizletBulkState.value = QuizletBulkImportState()
        if (_quizletWebViewRequest.value?.isFromBatchOrFolder == true) {
            _quizletWebViewRequest.value = null
            quizletWebViewParentDeckId = null
        }
    }

    fun openQuizletWebViewForBlockedLink(url: String, customTitle: String?, parentDeckId: String?) {
        val setId = quizletImporter.extractSetId(url) ?: return
        val fallbackTitle = quizletImporter.extractFallbackTitle(url)
        quizletWebViewParentDeckId = parentDeckId
        _quizletWebViewRequest.value = QuizletWebViewSessionPolicy.createBlockedLinkRequest(
            url = url,
            setId = setId,
            title = customTitle,
            fallbackTitle = fallbackTitle,
            parentDeckId = parentDeckId
        )
    }

    fun startQuizletBulkImport() {
        val state = _quizletBulkState.value
        if (state.isRunning) return
        val selectedDrafts = state.drafts.filter { it.selected }
        if (selectedDrafts.isEmpty()) return

        viewModelScope.launch {
            val destParentId = state.destinationMainDeckId
            val results = mutableListOf<QuizletBatchItemResult>()
            val stagedImports = mutableListOf<PendingQuizletSetImport>()

            // Mark skipped/duplicate unselected valid links clearly
            state.drafts.filter { !it.selected && it.isValid && (it.isDuplicateInBatch || it.existingDeckTitle != null) }
                .forEach { dup ->
                    results.add(
                        QuizletBatchItemResult(
                            url = dup.url,
                            setId = dup.setId,
                            subdeckTitle = dup.subdeckTitle,
                            status = QuizletBatchItemStatus.SKIPPED_DUPLICATE,
                            message = if (dup.isDuplicateInBatch) "Duplicate link in batch" else "Already imported as '${dup.existingDeckTitle}'"
                        )
                    )
                }

            _quizletBulkState.update {
                it.copy(
                    isRunning = true,
                    currentIndex = 0,
                    totalToImport = selectedDrafts.size,
                    results = results.toList()
                )
            }

            selectedDrafts.forEachIndexed { idx, draft ->
                _quizletBulkState.update {
                    it.copy(currentIndex = idx + 1, currentTitle = draft.subdeckTitle)
                }

                if (!draft.isValid) {
                    results.add(
                        QuizletBatchItemResult(
                            url = draft.url,
                            setId = null,
                            subdeckTitle = draft.subdeckTitle,
                            status = QuizletBatchItemStatus.FAILED,
                            message = "Invalid Quizlet URL"
                        )
                    )
                } else {
                    when (val res = quizletImporter.importFromUrl(draft.url)) {
                        is ImportResult.Success -> {
                            val defaultFallback = quizletImporter.extractFallbackTitle(draft.url)
                            val finalTitle = if (draft.subdeckTitle.isNotBlank() && draft.subdeckTitle != defaultFallback) {
                                draft.subdeckTitle.trim()
                            } else {
                                res.studySet.title.ifBlank { draft.subdeckTitle }
                            }
                            stagedImports.add(
                                PendingQuizletSetImport(
                                    studySet = res.studySet,
                                    title = finalTitle,
                                    parentDeckId = destParentId,
                                    url = draft.url,
                                    setId = draft.setId
                                )
                            )
                        }
                        is ImportResult.RequiresWebView -> {
                            results.add(
                                QuizletBatchItemResult(
                                    url = draft.url,
                                    setId = draft.setId,
                                    subdeckTitle = draft.subdeckTitle,
                                    status = QuizletBatchItemStatus.AUTH_REQUIRED,
                                    message = "Requires browser verification or Quizlet sign-in"
                                )
                            )
                        }
                        is ImportResult.Error -> {
                            results.add(
                                QuizletBatchItemResult(
                                    url = draft.url,
                                    setId = draft.setId,
                                    subdeckTitle = draft.subdeckTitle,
                                    status = if (res.isAccessRestricted) QuizletBatchItemStatus.AUTH_REQUIRED else QuizletBatchItemStatus.FAILED,
                                    message = res.message
                                )
                            )
                        }
                    }
                }
                _quizletBulkState.update { it.copy(results = results.toList()) }
            }

            _quizletBulkState.update { it.copy(isRunning = false, currentTitle = "") }
            if (stagedImports.isNotEmpty()) {
                stageQuizletImports(stagedImports, QuizletReviewContext.BULK)
            } else {
                val failCount = results.count { it.status == QuizletBatchItemStatus.FAILED || it.status == QuizletBatchItemStatus.AUTH_REQUIRED }
                _statusMessage.value = "Bulk Quizlet import: 0 sets imported, $failCount failed/blocked"
            }
        }
    }


    // --- Quizlet Folder Import ---
    fun loadQuizletFolder(rawUrl: String) {
        if (rawUrl.isBlank()) return
        val detection = quizletImporter.detectFolderLink(rawUrl)
        val cleanedUrl = when (detection) {
            is QuizletFolderLinkDetectionResult.SingleMatch -> detection.cleanedUrl
            is QuizletFolderLinkDetectionResult.MultipleMatches -> {
                _statusMessage.value = detection.message
                return
            }
            is QuizletFolderLinkDetectionResult.InvalidUrl -> {
                _statusMessage.value = detection.message
                return
            }
            is QuizletFolderLinkDetectionResult.NoLinkFound -> {
                _statusMessage.value = detection.message
                return
            }
        }
        viewModelScope.launch {
            _quizletFolderState.update { it.copy(folderUrl = cleanedUrl, isLoading = true, results = emptyList()) }
            when (val res = quizletImporter.fetchFolderSets(cleanedUrl)) {
                is QuizletFolderResult.Success -> applyFolderResult(res)
                is QuizletFolderResult.RequiresWebView -> {
                    _quizletFolderState.update { it.copy(isLoading = false) }
                    _quizletFolderWebViewRequest.value = res
                }
                is QuizletFolderResult.Error -> {
                    _quizletFolderState.update { it.copy(isLoading = false) }
                    _statusMessage.value = res.message
                }
            }
        }
    }

    fun onQuizletFolderWebViewExtracted(payloadJson: String) {
        val req = _quizletFolderWebViewRequest.value ?: return
        viewModelScope.launch {
            when (val res = quizletImporter.parseFolderWebViewPayload(payloadJson, req.url, req.fallbackTitle)) {
                is QuizletFolderResult.Success -> {
                    _quizletFolderWebViewRequest.value = null
                    applyFolderResult(res)
                }
                is QuizletFolderResult.Error -> {
                    _statusMessage.value = res.message
                }
                is QuizletFolderResult.RequiresWebView -> Unit
            }
        }
    }

    private fun applyFolderResult(res: QuizletFolderResult.Success) {
        val existingBySetId = allDecks.value
            .mapNotNull { d ->
                val sid = d.deck.sourceUrl?.let { quizletImporter.extractSetId(it) }
                if (sid != null) sid to d.deck.title else null
            }
            .toMap()

        val drafts = res.sets.map { set ->
            val existingTitle = existingBySetId[set.setId]
            QuizletFolderSetDraft(
                url = set.url,
                setId = set.setId,
                title = set.title,
                cardCount = set.cardCount,
                existingDeckTitle = existingTitle,
                selected = existingTitle == null
            )
        }
        _quizletFolderState.value = QuizletFolderImportState(
            folderUrl = res.folderUrl,
            folderTitle = res.folderTitle,
            sets = drafts,
            isLoading = false
        )
    }

    fun dismissQuizletFolderWebView() {
        _quizletFolderWebViewRequest.value = null
        _quizletFolderState.update { it.copy(isLoading = false) }
    }

    fun updateQuizletFolderTitle(newTitle: String) {
        _quizletFolderState.update { it.copy(folderTitle = newTitle) }
    }

    fun toggleQuizletFolderSetSelected(setId: String, selected: Boolean) {
        _quizletFolderState.update { st ->
            st.copy(sets = st.sets.map { if (it.setId == setId) it.copy(selected = selected) else it })
        }
    }

    fun selectAllQuizletFolderSets(selected: Boolean) {
        _quizletFolderState.update { st ->
            st.copy(sets = st.sets.map { it.copy(selected = selected) })
        }
    }

    fun clearQuizletFolderState() {
        _quizletFolderState.value = QuizletFolderImportState()
        if (_quizletWebViewRequest.value?.isFromBatchOrFolder == true) {
            _quizletWebViewRequest.value = null
            quizletWebViewParentDeckId = null
        }
    }

    fun startQuizletFolderImport() {
        val state = _quizletFolderState.value
        if (state.isImporting) return
        val selectedSets = state.sets.filter { it.selected }
        if (selectedSets.isEmpty()) return

        viewModelScope.launch {
            val folderName = state.folderTitle.trim().ifBlank { "Quizlet Folder" }
            val results = mutableListOf<QuizletBatchItemResult>()
            val stagedImports = mutableListOf<PendingQuizletSetImport>()

            state.sets.filter { !it.selected && it.existingDeckTitle != null }.forEach { dup ->
                results.add(
                    QuizletBatchItemResult(
                        url = dup.url,
                        setId = dup.setId,
                        subdeckTitle = dup.title,
                        status = QuizletBatchItemStatus.SKIPPED_DUPLICATE,
                        message = "Already imported as '${dup.existingDeckTitle}'"
                    )
                )
            }

            _quizletFolderState.update {
                it.copy(
                    createdMainDeckId = null,
                    isImporting = true,
                    currentIndex = 0,
                    totalToImport = selectedSets.size,
                    results = results.toList()
                )
            }

            selectedSets.forEachIndexed { idx, set ->
                _quizletFolderState.update {
                    it.copy(currentIndex = idx + 1, currentTitle = set.title)
                }
                when (val res = quizletImporter.importFromUrl(set.url)) {
                    is ImportResult.Success -> {
                        val finalTitle = set.title.ifBlank { res.studySet.title }
                        stagedImports.add(
                            PendingQuizletSetImport(
                                studySet = res.studySet,
                                title = finalTitle,
                                parentDeckId = null,
                                url = set.url,
                                setId = set.setId
                            )
                        )
                    }
                    is ImportResult.RequiresWebView -> {
                        results.add(
                            QuizletBatchItemResult(
                                url = set.url,
                                setId = set.setId,
                                subdeckTitle = set.title,
                                status = QuizletBatchItemStatus.AUTH_REQUIRED,
                                message = "Requires browser verification or Quizlet sign-in"
                            )
                        )
                    }
                    is ImportResult.Error -> {
                        results.add(
                            QuizletBatchItemResult(
                                url = set.url,
                                setId = set.setId,
                                subdeckTitle = set.title,
                                status = if (res.isAccessRestricted) QuizletBatchItemStatus.AUTH_REQUIRED else QuizletBatchItemStatus.FAILED,
                                message = res.message
                            )
                        )
                    }
                }
                _quizletFolderState.update { it.copy(results = results.toList()) }
            }

            val failCount = results.count { it.status == QuizletBatchItemStatus.FAILED || it.status == QuizletBatchItemStatus.AUTH_REQUIRED }
            if (stagedImports.isNotEmpty()) {
                stageQuizletImports(stagedImports, QuizletReviewContext.FOLDER, folderTitle = folderName)
            } else {
                _quizletFolderState.update { it.copy(isImporting = false, currentTitle = "") }
                _statusMessage.value = "Folder '$folderName': 0 set(s) imported, $failCount failed/blocked"
            }
        }
    }

    // --- Package (.rush / .apkg) & Text/Table File Import (CSV / TSV / TXT / JSON) ---
    fun handlePickedImportFile(uri: Uri, onComplete: () -> Unit = {}) {
        val displayName = queryDisplayName(uri) ?: "imported-package"
        val lower = displayName.lowercase()
        val extensionPackageType = when {
            lower.endsWith(".rush") -> DetectedPackageType.RUSH
            lower.endsWith(".apkj") || lower.endsWith(".rushfile") -> DetectedPackageType.APKJ
            lower.endsWith(".apkg") -> DetectedPackageType.APKG
            else -> null
        }
        if (extensionPackageType != null) {
            _pendingApkgImport.value = PendingApkgImport(
                uri = uri,
                fileName = displayName,
                isScanning = true,
                detectedType = extensionPackageType
            )
            viewModelScope.launch {
                val preview = runCatching {
                    withContext(Dispatchers.IO) {
                        getApplication<Application>().contentResolver.openInputStream(uri)?.use { input ->
                            repo.previewPackageDuplicates(input)
                        }
                    }
                }.getOrNull()
                if (_pendingApkgImport.value?.uri == uri) {
                    _pendingApkgImport.value = PendingApkgImport(
                        uri = uri,
                        fileName = displayName,
                        preview = preview,
                        isScanning = false,
                        detectedType = preview?.detectedType ?: extensionPackageType
                    )
                }
            }
        } else {
            viewModelScope.launch {
                val contentDetectedType = runCatching {
                    withContext(Dispatchers.IO) {
                        getApplication<Application>().contentResolver.openInputStream(uri)?.use { input ->
                            repo.detectPackageType(input)
                        }
                    }
                }.getOrNull() ?: DetectedPackageType.TEXT_OR_OTHER

                if (contentDetectedType != DetectedPackageType.TEXT_OR_OTHER) {
                    _pendingApkgImport.value = PendingApkgImport(
                        uri = uri,
                        fileName = displayName,
                        isScanning = true,
                        detectedType = contentDetectedType
                    )
                    val preview = runCatching {
                        withContext(Dispatchers.IO) {
                            getApplication<Application>().contentResolver.openInputStream(uri)?.use { input ->
                                repo.previewPackageDuplicates(input)
                            }
                        }
                    }.getOrNull()
                    if (_pendingApkgImport.value?.uri == uri) {
                        _pendingApkgImport.value = PendingApkgImport(
                            uri = uri,
                            fileName = displayName,
                            preview = preview,
                            isScanning = false,
                            detectedType = preview?.detectedType ?: contentDetectedType
                        )
                    }
                } else {
                    loadBulkFileUri(uri, queryDisplayName(uri))
                }
            }
        }
    }

    fun confirmApkgImport(
        includeProgress: Boolean,
        duplicateStrategy: ApkgDuplicateStrategy = ApkgDuplicateStrategy.KEEP_EXISTING,
        includeCategorization: Boolean = true
    ) {
        val pending = _pendingApkgImport.value ?: return
        _pendingApkgImport.value = null
        val isRushPackage = pending.detectedType == DetectedPackageType.RUSH ||
            pending.detectedType == DetectedPackageType.APKJ
        val formatLabel = if (isRushPackage) "RUSH" else "APKG"
        importJob?.cancel()
        importJob = viewModelScope.launch {
            _isImporting.value = true
            _importProgress.value = TransferProgressState(
                phase = TransferPhase.READING,
                percent = 0,
                detail = "Opening ${pending.fileName}..."
            )
            try {
                val totalBytes = queryFileSize(pending.uri)
                val summary = withContext(Dispatchers.IO) {
                    getApplication<Application>().contentResolver.openInputStream(pending.uri)?.use { input ->
                        repo.importPackage(
                            inputStream = input,
                            includeProgress = includeProgress,
                            duplicateStrategy = duplicateStrategy,
                            duplicateReviewKeys = pending.preview?.duplicates?.map { it.key }?.toSet(),
                            keepDuplicateKeys = pending.keepDuplicateKeys,
                            includeCategorization = includeCategorization,
                            totalBytesHint = totalBytes,
                            onProgress = { phase, pct, detail ->
                                _importProgress.value = TransferProgressState(
                                    phase = phase,
                                    percent = pct.coerceIn(0, 100),
                                    detail = detail
                                )
                            }
                        )
                    } ?: error("Cannot open $formatLabel file")
                }
                _apkgImportSummary.value = summary
                val summaryLabel = if (
                    summary.detectedType == DetectedPackageType.RUSH ||
                    summary.detectedType == DetectedPackageType.APKJ
                ) "RUSH" else "APKG"
                val parts = buildList {
                    if (summary.cardsAdded > 0) add("${summary.cardsAdded} added")
                    if (summary.cardsUpdated > 0) add("${summary.cardsUpdated} updated")
                    if (summary.duplicatesSkipped > 0) add("${summary.duplicatesSkipped} skipped")
                    if (summary.categoriesRestored > 0) add("${summary.categoriesRestored} categories")
                    if (summary.notesImported > 0) add("${summary.notesImported} notes")
                }.ifEmpty { listOf("0 cards added") }
                val summaryMsg = "$summaryLabel imported: ${parts.joinToString(", ")}"
                _importProgress.value = TransferProgressState(
                    phase = TransferPhase.COMPLETED,
                    percent = 100,
                    detail = summaryMsg
                )
                _statusMessage.value = summaryMsg
            } catch (_: CancellationException) {
                _importProgress.value = TransferProgressState(
                    phase = TransferPhase.CANCELLED,
                    percent = _importProgress.value.percent,
                    detail = "$formatLabel import cancelled."
                )
                _statusMessage.value = "$formatLabel import cancelled"
            } catch (e: Throwable) {
                val msg = "$formatLabel import failed: ${e.localizedMessage ?: "Unknown error"}"
                _importProgress.value = TransferProgressState(
                    phase = TransferPhase.FAILED,
                    percent = _importProgress.value.percent,
                    detail = msg,
                    errorMessage = e.localizedMessage
                )
                _statusMessage.value = msg
            } finally {
                _isImporting.value = false
            }
        }
    }

    fun cancelApkgImport() { _pendingApkgImport.value = null }
    fun toggleApkgDuplicate(key: String, keep: Boolean) {
        _pendingApkgImport.update { pending ->
            pending?.let {
                it.copy(keepDuplicateKeys = if (keep) it.keepDuplicateKeys + key else it.keepDuplicateKeys - key)
            }
        }
    }
    fun dismissApkgSummary() { _apkgImportSummary.value = null }

    fun loadBulkFileUri(uri: Uri, fileName: String?) {
        viewModelScope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    getApplication<Application>().contentResolver.openInputStream(uri)
                        ?.bufferedReader(Charsets.UTF_8)
                        ?.use { it.readText() }
                        ?: error("Cannot read file")
                }
            }.onSuccess { text ->
                _bulkFileName.value = fileName
                _bulkRawText.value = text
                parseBulkText(text, fileName)
            }.onFailure { e ->
                _statusMessage.value = "File read failed: ${e.localizedMessage}"
            }
        }
    }

    fun parseBulkText(
        rawText: String,
        fileName: String? = _bulkFileName.value,
        format: BulkFormat = BulkFormat.AUTO,
        separator: SeparatorOption = SeparatorOption.AUTO,
        frontCol: Int = 0,
        backCol: Int = 1,
        notesCol: Int? = null,
        hasHeaderRow: Boolean = false,
        targetDeckId: String? = null
    ) {
        _bulkRawText.value = rawText
        viewModelScope.launch {
            val parsed = withContext(Dispatchers.Default) {
                bulkImporter.parse(
                    rawContent = rawText,
                    fileName = fileName,
                    formatOverride = format,
                    separatorOverride = separator,
                    frontCol = frontCol,
                    backCol = backCol,
                    notesCol = notesCol,
                    hasHeaderRow = hasHeaderRow,
                    existingFronts = emptySet()
                )
            }
            val duplicateIndex = withContext(Dispatchers.IO) { repo.buildExactDuplicateIndexFromDb() }
            val reviewedRows = withContext(Dispatchers.Default) {
                parsed.previewCards.map { row ->
                    val match = duplicateIndex.findMatch(row.front, row.back)
                    duplicateIndex.add(row.front, row.back)
                    row.copy(
                        isDuplicate = match != null,
                        duplicateMatch = match,
                        keepDuplicate = true
                    )
                }
            }
            _bulkParseResult.value = parsed.copy(
                previewCards = reviewedRows,
                duplicateCount = reviewedRows.count { it.isDuplicate }
            )
        }
    }

    fun setBulkDuplicateKeep(rowNumber: Int, keep: Boolean) {
        _bulkParseResult.update { result ->
            result?.copy(
                previewCards = result.previewCards.map { row ->
                    if (row.rowNumber == rowNumber && row.isDuplicate) row.copy(keepDuplicate = keep) else row
                }
            )
        }
    }

    fun confirmBulkImport(
        targetDeckId: String?,
        newDeckTitle: String,
        categoryId: String?,
        skipDuplicates: Boolean,
        onSuccess: (String) -> Unit
    ) {
        val result = _bulkParseResult.value ?: return
        if (result.previewCards.isEmpty()) return
        val selectedRows = result.previewCards.filter { !skipDuplicates || !it.isDuplicate || it.keepDuplicate }
        val skippedCount = result.previewCards.size - selectedRows.size
        if (selectedRows.isEmpty()) {
            _statusMessage.value = "No cards imported; all $skippedCount exact duplicate card(s) were skipped"
            _bulkParseResult.value = null
            return
        }
        viewModelScope.launch {
            _isImporting.value = true
            val (deck, count) = repo.saveBulkImport(
                rows = result.previewCards,
                targetDeckId = targetDeckId,
                newDeckTitle = newDeckTitle.ifBlank {
                    _bulkFileName.value?.substringBeforeLast('.') ?: "Imported Deck"
                },
                categoryId = categoryId,
                skipDuplicates = skipDuplicates,
                sourceLabel = _bulkFileName.value?.substringAfterLast('.', "Text")?.uppercase() ?: "Text"
            )
            _bulkParseResult.value = null
            _bulkRawText.value = ""
            _bulkFileName.value = null
            _isImporting.value = false
            _statusMessage.value = buildString {
                append("Imported $count card(s) into '${deck.title}'")
                if (skippedCount > 0) append(" • $skippedCount exact duplicate(s) skipped")
            }
            onSuccess(deck.id)
        }
    }

    fun clearBulkPreview() {
        _bulkParseResult.value = null
        _bulkRawText.value = ""
        _bulkFileName.value = null
    }

    // --- Export ---
    fun exportDecksToUri(format: ExportFormat, deckIds: Set<String>?, uri: Uri, includeProgress: Boolean = true) {
        exportJob?.cancel()
        exportJob = viewModelScope.launch {
            _exportProgress.value = TransferProgressState(
                phase = TransferPhase.READING,
                percent = 0,
                detail = "Preparing ${format.label} export..."
            )
            try {
                val msg = withContext(Dispatchers.IO) {
                    getApplication<Application>().contentResolver.openOutputStream(uri)?.use { out ->
                        repo.exportDecks(
                            format = format,
                            deckIds = deckIds,
                            outputStream = out,
                            includeProgress = includeProgress,
                            onProgress = { phase, pct, detail ->
                                _exportProgress.value = TransferProgressState(
                                    phase = phase,
                                    percent = pct.coerceIn(0, 100),
                                    detail = detail
                                )
                            }
                        )
                    } ?: error("Cannot open output file")
                }
                _exportProgress.value = TransferProgressState(
                    phase = TransferPhase.COMPLETED,
                    percent = 100,
                    detail = msg
                )
                _statusMessage.value = msg
            } catch (_: CancellationException) {
                _exportProgress.value = TransferProgressState(
                    phase = TransferPhase.CANCELLED,
                    percent = _exportProgress.value.percent,
                    detail = "Export cancelled."
                )
                _statusMessage.value = "Export cancelled"
            } catch (e: Throwable) {
                val msg = "Export failed: ${e.localizedMessage ?: "Unknown error"}"
                _exportProgress.value = TransferProgressState(
                    phase = TransferPhase.FAILED,
                    percent = _exportProgress.value.percent,
                    detail = msg,
                    errorMessage = e.localizedMessage
                )
                _statusMessage.value = msg
            }
        }
    }

    fun setThemeMode(mode: String) {
        val app = getApplication<Application>()
        _themeMode.value = mode
        _isThemeReady.value = true
        RushThemePreferences.saveThemeMode(app, mode)
        pendingThemeWrites += 1
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    RushThemePreferences.saveThemeMode(app, mode, commitSync = true)
                    repo.setSetting("theme_mode", mode)
                }
                val systemDark = (app.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
                    Configuration.UI_MODE_NIGHT_YES
                RushLauncherIconManager.syncLauncherIcon(app, RushAppTheme.fromKey(mode, systemDark))
            } finally {
                pendingThemeWrites = (pendingThemeWrites - 1).coerceAtLeast(0)
            }
        }
    }
    fun setTextScale(scale: Float) {
        val app = getApplication<Application>()
        val clamped = scale.coerceIn(0.85f, 1.35f)
        _textScale.value = clamped
        RushThemePreferences.saveTextScale(app, clamped)
        pendingScaleWrites += 1
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    RushThemePreferences.saveTextScale(app, clamped, commitSync = true)
                    repo.setSetting("text_scale", clamped.toString())
                }
            } finally {
                pendingScaleWrites = (pendingScaleWrites - 1).coerceAtLeast(0)
            }
        }
    }
    fun setTimerEnabled(kind: StudyTimerKind, enabled: Boolean) {
        viewModelScope.launch {
            repo.setSetting(kind.enabledSettingKey, enabled.toString())
        }
    }

    fun setTimerDurationSec(kind: StudyTimerKind, seconds: Int) {
        val valid = StudyTimerConfig.validateDurationSec(seconds)
        viewModelScope.launch {
            repo.setSetting(kind.durationSettingKey, valid.toString())
        }
    }

    fun resetTimerDuration(kind: StudyTimerKind) {
        setTimerDurationSec(kind, kind.defaultDurationSec)
    }

    fun setFlashcardTimerEnabled(enabled: Boolean) = setTimerEnabled(StudyTimerKind.FLASHCARD, enabled)
    fun setFlashcardTimerDurationSec(seconds: Int) = setTimerDurationSec(StudyTimerKind.FLASHCARD, seconds)
    fun resetFlashcardTimerDuration() = resetTimerDuration(StudyTimerKind.FLASHCARD)

    fun setMcqTimerEnabled(enabled: Boolean) = setTimerEnabled(StudyTimerKind.MULTIPLE_CHOICE, enabled)
    fun setMcqTimerDurationSec(seconds: Int) = setTimerDurationSec(StudyTimerKind.MULTIPLE_CHOICE, seconds)
    fun resetMcqTimerDuration() = resetTimerDuration(StudyTimerKind.MULTIPLE_CHOICE)

    fun markGuideCompleted(guideId: String) {
        if (GuideCatalog.findById(guideId) == null) return
        viewModelScope.launch {
            val current = GuideCatalog.parseCompletedIds(
                repo.getSettingValue(GuideCatalog.COMPLETED_GUIDES_SETTING_KEY)
            )
            val updated = GuideCatalog.markCompleted(current, guideId)
            if (updated == current) return@launch
            repo.setSetting(
                GuideCatalog.COMPLETED_GUIDES_SETTING_KEY,
                GuideCatalog.encodeCompletedIds(updated)
            )
        }
    }

    fun resetGuideProgress() {
        viewModelScope.launch {
            repo.setSetting(GuideCatalog.COMPLETED_GUIDES_SETTING_KEY, "")
        }
    }
    fun updateSchedulingSettings(updated: SchedulingSettings) {
        val cleanLearning = updated.learningStepsMinutes.map { it.coerceIn(1, 1440) }.ifEmpty { listOf(1, 10) }
        val cleanRelearning = updated.relearningStepsMinutes.map { it.coerceIn(1, 1440) }.ifEmpty { listOf(10) }
        val sanitized = updated.copy(
            desiredRetention = updated.desiredRetention.takeIf { it.isFinite() }?.coerceIn(0.70, 0.99) ?: 0.90,
            learningStepsMinutes = cleanLearning,
            relearningStepsMinutes = cleanRelearning,
            maxIntervalDays = updated.maxIntervalDays.coerceIn(1, 36500),
            newCardsPerDay = updated.newCardsPerDay.coerceIn(0, 9999),
            maxReviewsPerDay = updated.maxReviewsPerDay.coerceIn(0, 9999),
            learnAheadMinutes = updated.learnAheadMinutes.coerceIn(0, 120)
        )
        _schedulingSettings.value = sanitized
        viewModelScope.launch(Dispatchers.IO) {
            runCatching {
                val saved = repo.setSchedulingSettings(sanitized)
                _schedulingSettings.value = saved
                _activeFsrsWeights.value = repo.getEffectiveActiveFsrsWeights()
            }
        }
    }
    fun buildQueue(cards: List<CardEntity>): List<CardEntity> = DeckOrganizer.buildStudyQueue(cards, settings = _schedulingSettings.value)
    fun nextDueTimestamp(cards: List<CardEntity>): Long? = DeckOrganizer.nextDueTimestamp(cards)

    // --- Persistent Cram Sessions (Flashcards + Multiple Choice) ---

    suspend fun getUnfinishedCramSession(
        deckId: String,
        filterDifficulties: Set<CramDifficulty>,
        cardFilter: StudyCardFilter? = StudyCardFilter.MCQ
    ): CramSessionEntity? = repo.getUnfinishedCramSession(deckId, filterDifficulties, cardFilter)

    suspend fun getUnfinishedMcqCramSession(
        deckId: String,
        filterDifficulties: Set<CramDifficulty>
    ): CramSessionEntity? = getUnfinishedCramSession(deckId, filterDifficulties, StudyCardFilter.MCQ)

    fun loadCramSession(
        deckId: String,
        filterDifficulties: Set<CramDifficulty>,
        cardFilter: StudyCardFilter? = StudyCardFilter.MCQ,
        resetExisting: Boolean
    ) {
        val difficultyKey = CramSessionEngine.canonicalDifficultyFilterKey(filterDifficulties)
        val filterKey = CramSessionEngine.canonicalCardFilterKey(cardFilter)
        _activeMcqCramSession.value = ActiveMcqCramUiState(
            deckId = deckId,
            difficultyFilterKey = difficultyKey,
            cardFilterKey = filterKey,
            isLoading = true
        )
        viewModelScope.launch {
            val loaded = repo.startOrResumeCramSession(
                deckId = deckId,
                filterDifficulties = filterDifficulties,
                cardFilter = cardFilter,
                resetExisting = resetExisting
            )
            _activeMcqCramSession.update { current ->
                if (current.deckId == deckId &&
                    current.difficultyFilterKey == difficultyKey &&
                    current.cardFilterKey == filterKey
                ) {
                    ActiveMcqCramUiState(
                        deckId = deckId,
                        difficultyFilterKey = difficultyKey,
                        cardFilterKey = filterKey,
                        session = loaded.session,
                        orderedCards = loaded.orderedCards,
                        questionStatesByCardId = loaded.questionStatesByCardId,
                        imagesByCard = loaded.imagesByCard,
                        isLoading = false
                    )
                } else {
                    current
                }
            }
        }
    }

    fun loadMcqCramSession(
        deckId: String,
        filterDifficulties: Set<CramDifficulty>,
        resetExisting: Boolean
    ) = loadCramSession(
        deckId = deckId,
        filterDifficulties = filterDifficulties,
        cardFilter = StudyCardFilter.MCQ,
        resetExisting = resetExisting
    )

    fun selectMcqCramChoice(
        sessionId: String,
        cardId: String,
        orderIndex: Int,
        choiceLabel: String,
        autoEvaluation: CramEvaluation? = null
    ) {
        val currentSnapshot = _activeMcqCramSession.value
        if (currentSnapshot.session?.id != sessionId) return
        if (currentSnapshot.questionStatesByCardId[cardId]?.isRationaleRevealed == true) return
        val now = System.currentTimeMillis()
        val normalizedLabel = choiceLabel.trim().takeIf { it.isNotEmpty() }
        _activeMcqCramSession.update { state ->
            val currentSession = state.session ?: return@update state
            if (currentSession.id != sessionId) return@update state
            if (state.questionStatesByCardId[cardId]?.isRationaleRevealed == true) return@update state
            val existingList = state.questionStatesByCardId.values.toList()
            val (updatedSession, updatedList) = CramSessionEngine.applyChoiceSelection(
                session = currentSession,
                existingStates = existingList,
                cardId = cardId,
                orderIndex = orderIndex,
                selectedChoiceLabel = normalizedLabel,
                autoEvaluation = autoEvaluation,
                nowMs = now
            )
            state.copy(
                session = updatedSession,
                questionStatesByCardId = updatedList.associateBy { it.cardId }
            )
        }
        val opSeq = cramMutationSeq.incrementAndGet()
        viewModelScope.launch {
            undoRedoMutex.withLock {
                val persisted = cramWriteMutex.withLock {
                    repo.saveCramChoiceAndScore(
                        sessionId = sessionId,
                        cardId = cardId,
                        orderIndex = orderIndex,
                        selectedChoiceLabel = normalizedLabel,
                        autoEvaluation = autoEvaluation
                    )
                }
                if (persisted != null && cramMutationSeq.get() == opSeq) {
                    _activeMcqCramSession.update { state ->
                        val current = state.session ?: return@update state
                        if (current.id != sessionId) state
                        else if (current.status == CramSessionStatus.COMPLETED && persisted.first.status != CramSessionStatus.COMPLETED) state
                        else state.copy(
                            session = mergePersistedCramSession(current, persisted.first),
                            questionStatesByCardId = persisted.second.associateBy { it.cardId }
                        )
                    }
                }
            }
        }
    }

    fun markCramQuestionSkipped(sessionId: String, cardId: String, orderIndex: Int) {
        val now = System.currentTimeMillis()
        val beforeSnapshot = _activeMcqCramSession.value
        val beforeCard = beforeSnapshot.orderedCards.firstOrNull { it.id == cardId }
        val beforeQState = beforeSnapshot.questionStatesByCardId[cardId]
        val shouldRecordSkipUndo = beforeCard != null &&
            beforeSnapshot.session?.id == sessionId &&
            beforeQState?.evaluation == null
        val opSeq = cramMutationSeq.incrementAndGet()

        _activeMcqCramSession.update { state ->
            val currentSession = state.session ?: return@update state
            if (currentSession.id != sessionId) return@update state
            val existingList = state.questionStatesByCardId.values.toList()
            val (updatedSession, updatedList) = CramSessionEngine.markQuestionSkippedIfUnevaluated(
                session = currentSession,
                existingStates = existingList,
                cardId = cardId,
                orderIndex = orderIndex,
                nowMs = now
            )
            state.copy(
                session = updatedSession,
                questionStatesByCardId = updatedList.associateBy { it.cardId }
            )
        }
        viewModelScope.launch {
            undoRedoMutex.withLock {
                val persisted = cramWriteMutex.withLock {
                    repo.markCramQuestionSkippedIfUnevaluated(sessionId, cardId, orderIndex)
                }
                if (shouldRecordSkipUndo && beforeCard != null && persisted != null) {
                    undoRedoManager.record(
                        UndoableAction.CramEvaluationAction(
                            txId = java.util.UUID.randomUUID().toString(),
                            sessionId = sessionId,
                            cardIndex = orderIndex,
                            previousCardState = beforeCard,
                            updatedCardState = beforeCard,
                            previousSelectedChoiceLabel = beforeQState?.selectedChoiceLabel,
                            newSelectedChoiceLabel = beforeQState?.selectedChoiceLabel,
                            previousEvaluationName = null,
                            newEvaluationName = null,
                            previousIsSkipped = beforeQState?.isSkipped == true,
                            previousIsRationaleRevealed = beforeQState?.isRationaleRevealed == true
                        )
                    )
                    syncUndoState()
                }
                if (persisted != null && cramMutationSeq.get() == opSeq) {
                    _activeMcqCramSession.update { state ->
                        val current = state.session ?: return@update state
                        if (current.id != sessionId) state
                        else if (current.status == CramSessionStatus.COMPLETED && persisted.first.status != CramSessionStatus.COMPLETED) state
                        else state.copy(
                            session = mergePersistedCramSession(current, persisted.first),
                            questionStatesByCardId = persisted.second.associateBy { it.cardId }
                        )
                    }
                }
            }
        }
    }

    fun revealMcqCramRationale(sessionId: String, cardId: String, orderIndex: Int) {
        val now = System.currentTimeMillis()
        val opSeq = cramMutationSeq.incrementAndGet()
        _activeMcqCramSession.update { state ->
            if (state.session?.id != sessionId) return@update state
            val prev = state.questionStatesByCardId[cardId]
            val optimistic = prev?.copy(
                orderIndex = orderIndex.coerceAtLeast(0),
                isRationaleRevealed = true,
                updatedAt = now
            ) ?: CramQuestionStateEntity(
                id = "pending_$cardId",
                sessionId = sessionId,
                cardId = cardId,
                orderIndex = orderIndex.coerceAtLeast(0),
                selectedChoiceLabel = null,
                isRationaleRevealed = true,
                evaluation = null,
                isSkipped = false,
                updatedAt = now
            )
            state.copy(
                session = state.session.copy(updatedAt = now),
                questionStatesByCardId = state.questionStatesByCardId + (cardId to optimistic)
            )
        }
        viewModelScope.launch {
            undoRedoMutex.withLock {
                val persisted = cramWriteMutex.withLock {
                    repo.saveCramRationaleRevealed(sessionId, cardId, orderIndex)
                }
                if (persisted != null && cramMutationSeq.get() == opSeq) {
                    _activeMcqCramSession.update { state ->
                        if (state.session?.id != sessionId) state
                        else state.copy(questionStatesByCardId = state.questionStatesByCardId + (cardId to persisted))
                    }
                }
            }
        }
    }

    fun evaluateMcqCramQuestion(
        sessionId: String,
        cardId: String,
        orderIndex: Int,
        evaluation: CramEvaluation
    ) {
        val now = System.currentTimeMillis()
        val beforeSnapshot = _activeMcqCramSession.value
        val beforeCard = beforeSnapshot.orderedCards.firstOrNull { it.id == cardId }
        val beforeQState = beforeSnapshot.questionStatesByCardId[cardId]
        val opSeq = cramMutationSeq.incrementAndGet()

        _activeMcqCramSession.update { state ->
            val currentSession = state.session ?: return@update state
            if (currentSession.id != sessionId) return@update state
            val existingList = state.questionStatesByCardId.values.toList()
            val (updatedSession, updatedList) = CramSessionEngine.applyManualEvaluation(
                session = currentSession,
                existingStates = existingList,
                cardId = cardId,
                orderIndex = orderIndex,
                evaluation = evaluation,
                nowMs = now
            )
            state.copy(
                session = updatedSession,
                questionStatesByCardId = updatedList.associateBy { it.cardId }
            )
        }
        viewModelScope.launch {
            undoRedoMutex.withLock {
                cramWriteMutex.withLock {
                    var updatedCardAfterEvidence: CardEntity? = beforeCard
                    if (beforeCard != null && CardTypeDetector.resolveEffectiveCardType(beforeCard) == CardType.MULTIPLE_CHOICE) {
                        val mcqMeta = CardTypeDetector.parseMcqMetadata(beforeCard.typeMetadataJson)
                            ?: CardTypeDetector.detect(
                                front = beforeCard.front,
                                back = beforeCard.back,
                                notes = beforeCard.notes,
                                existingMetadataJson = beforeCard.typeMetadataJson,
                                currentCardType = beforeCard.cardType
                            ).mcqMetadata
                        if (mcqMeta != null) {
                            val selectedLabels = McqAdaptiveEngine.decodeSelectedLabels(beforeQState?.selectedChoiceLabel)
                            val isMulti = McqAdaptiveEngine.resolveEffectiveMultiSelect(
                                mcqMeta.question.ifBlank { beforeCard.front },
                                mcqMeta
                            )
                            updatedCardAfterEvidence = recordMcqAdaptiveEvidence(
                                card = beforeCard,
                                fallbackMcq = mcqMeta,
                                selectedLabels = selectedLabels,
                                isRight = evaluation == CramEvaluation.RIGHT,
                                isMultiSelect = isMulti
                            )
                            if (cramMutationSeq.get() == opSeq) {
                                _activeMcqCramSession.update { st ->
                                    if (st.session?.id != sessionId) st
                                    else st.copy(
                                        orderedCards = st.orderedCards.map { c ->
                                            if (c.id == cardId) updatedCardAfterEvidence!! else c
                                        }
                                    )
                                }
                            }
                        }
                    }
                    val persisted = repo.saveCramManualEvaluation(sessionId, cardId, orderIndex, evaluation)
                    if (beforeCard != null) {
                        undoRedoManager.record(
                            UndoableAction.CramEvaluationAction(
                                txId = java.util.UUID.randomUUID().toString(),
                                sessionId = sessionId,
                                cardIndex = orderIndex,
                                previousCardState = beforeCard,
                                updatedCardState = updatedCardAfterEvidence ?: beforeCard,
                                previousSelectedChoiceLabel = beforeQState?.selectedChoiceLabel,
                                newSelectedChoiceLabel = beforeQState?.selectedChoiceLabel,
                                previousEvaluationName = beforeQState?.evaluation?.name,
                                newEvaluationName = evaluation.name,
                                previousIsSkipped = beforeQState?.isSkipped == true,
                                previousIsRationaleRevealed = beforeQState?.isRationaleRevealed == true
                            )
                        )
                        syncUndoState()
                    }
                    if (persisted != null && cramMutationSeq.get() == opSeq) {
                        _activeMcqCramSession.update { state ->
                            val current = state.session ?: return@update state
                            if (current.id != sessionId) state
                            else if (current.status == CramSessionStatus.COMPLETED && persisted.first.status != CramSessionStatus.COMPLETED) state
                            else state.copy(
                                session = mergePersistedCramSession(current, persisted.first),
                                questionStatesByCardId = persisted.second.associateBy { it.cardId }
                            )
                        }
                    }
                }
            }
        }
    }

    fun setMcqCramCurrentIndex(sessionId: String, nextIndex: Int) {
        val now = System.currentTimeMillis()
        _activeMcqCramSession.update { state ->
            val s = state.session ?: return@update state
            if (s.id != sessionId) return@update state
            val clamped = nextIndex.coerceIn(0, (state.orderedCards.size - 1).coerceAtLeast(0))
            state.copy(session = s.copy(currentIndex = clamped, updatedAt = now))
        }
        viewModelScope.launch {
            undoRedoMutex.withLock {
                cramWriteMutex.withLock {
                    repo.updateCramSessionProgress(sessionId, nextIndex)
                }
            }
        }
    }

    fun shuffleRemainingMcqCramQueue(sessionId: String, fromIndex: Int) {
        val cur = _activeMcqCramSession.value
        val s = cur.session ?: return
        if (s.id != sessionId) return
        val cards = cur.orderedCards
        if (fromIndex !in 0 until cards.lastIndex) return
        val prefix = cards.subList(0, fromIndex)
        val remaining = cards.subList(fromIndex, cards.size).shuffled()
        val reordered = prefix + remaining
        val reorderedIds = reordered.map { it.id }
        val now = System.currentTimeMillis()
        _activeMcqCramSession.update { state ->
            if (state.session?.id != sessionId) return@update state
            state.copy(
                session = state.session.copy(
                    currentIndex = fromIndex,
                    cardIdsOrderJson = CramSessionEngine.encodeCardIdsOrder(reorderedIds),
                    updatedAt = now
                ),
                orderedCards = reordered
            )
        }
        viewModelScope.launch {
            undoRedoMutex.withLock {
                cramWriteMutex.withLock {
                    repo.updateCramSessionProgress(sessionId, fromIndex, reorderedIds)
                }
            }
        }
    }

    fun completeMcqCramSession(sessionId: String) {
        val now = System.currentTimeMillis()
        val opSeq = cramMutationSeq.incrementAndGet()
        _activeMcqCramSession.update { state ->
            val s = state.session ?: return@update state
            if (s.id != sessionId) return@update state
            val finalized = CramSessionEngine.finalizeSession(
                session = s,
                states = state.questionStatesByCardId.values.toList(),
                nowMs = now
            )
            state.copy(session = finalized)
        }
        viewModelScope.launch {
            undoRedoMutex.withLock {
                val persisted = cramWriteMutex.withLock {
                    repo.completeCramSession(sessionId)
                }
                if (persisted != null && cramMutationSeq.get() == opSeq) {
                    _activeMcqCramSession.update { state ->
                        if (state.session?.id != sessionId) state
                        else state.copy(
                            session = persisted.first,
                            questionStatesByCardId = persisted.second.associateBy { it.cardId }
                        )
                    }
                }
            }
        }
    }

    // --- Smart Weekly Diagnostic Assessment Actions ---

    fun refreshDiagnosticPoolPreview() {
        viewModelScope.launch {
            _diagnosticPoolPreview.value = repo.getDiagnosticPoolPreview()
        }
    }

    fun startOrResumeDiagnostic(
        onStarted: (String) -> Unit,
        onEmpty: () -> Unit = {}
    ) {
        viewModelScope.launch {
            _activeDiagnosticSession.update { it.copy(isLoading = true, isSubmitting = false) }
            val started = repo.startOrResumeDiagnosticAssessment()
            if (started == null) {
                _activeDiagnosticSession.value = DiagnosticActiveSessionState()
                _statusMessage.value = "Add at least one Multiple Choice card to run a diagnostic."
                onEmpty()
                return@launch
            }
            val (assessment, results) = started
            val synced = DiagnosticEngine.syncSessionClock(assessment, results, System.currentTimeMillis())
            val images = withContext(Dispatchers.IO) {
                repo.getImagesForCardIds(synced.updatedResults.map { it.cardId })
            }
            _activeDiagnosticSession.value = DiagnosticActiveSessionState(
                assessment = synced.updatedAssessment,
                results = synced.updatedResults,
                activeQuestion = synced.activeQuestion,
                imagesByCard = images,
                isLoading = false,
                isSubmitting = false
            )
            onStarted(synced.updatedAssessment.id)
        }
    }

    fun loadDiagnosticSession(assessmentId: String, onCompleted: (String) -> Unit = {}) {
        viewModelScope.launch {
            _activeDiagnosticSession.update { it.copy(isLoading = true) }
            val synced = repo.syncDiagnosticSessionClock(assessmentId, System.currentTimeMillis())
            if (synced == null) {
                _activeDiagnosticSession.value = DiagnosticActiveSessionState()
                return@launch
            }
            val images = withContext(Dispatchers.IO) {
                repo.getImagesForCardIds(synced.updatedResults.map { it.cardId })
            }
            _activeDiagnosticSession.value = DiagnosticActiveSessionState(
                assessment = synced.updatedAssessment,
                results = synced.updatedResults,
                activeQuestion = synced.activeQuestion,
                imagesByCard = images,
                isLoading = false,
                isSubmitting = false
            )
            if (synced.updatedAssessment.status == DiagnosticAssessmentStatus.COMPLETED) {
                _diagnosticResultsReport.value = repo.loadDiagnosticResultsReport(synced.updatedAssessment.id)
                onCompleted(synced.updatedAssessment.id)
            }
        }
    }

    fun syncDiagnosticSessionClock(assessmentId: String, onCompleted: (String) -> Unit = {}) {
        viewModelScope.launch {
            val synced = repo.syncDiagnosticSessionClock(assessmentId, System.currentTimeMillis()) ?: return@launch
            _activeDiagnosticSession.update { state ->
                if (state.assessment?.id == assessmentId) {
                    state.copy(
                        assessment = synced.updatedAssessment,
                        results = synced.updatedResults,
                        activeQuestion = synced.activeQuestion,
                        isLoading = false
                    )
                } else state
            }
            if (synced.updatedAssessment.status == DiagnosticAssessmentStatus.COMPLETED) {
                _diagnosticResultsReport.value = repo.loadDiagnosticResultsReport(synced.updatedAssessment.id)
                onCompleted(synced.updatedAssessment.id)
            }
        }
    }

    fun submitDiagnosticAnswer(
        assessmentId: String,
        questionResultId: String,
        selectedChoiceLabel: String,
        onCompleted: (String) -> Unit
    ) {
        val curState = _activeDiagnosticSession.value
        if (curState.isSubmitting) return
        val currentTarget = curState.results.firstOrNull { it.id == questionResultId }
        if (currentTarget != null && (currentTarget.selectedAnswer != null || currentTarget.isUnanswered)) {
            return
        }
        _activeDiagnosticSession.update { it.copy(isSubmitting = true) }
        viewModelScope.launch {
            try {
                val synced = repo.submitDiagnosticAnswer(
                    assessmentId = assessmentId,
                    questionResultId = questionResultId,
                    selectedChoiceLabel = selectedChoiceLabel,
                    nowMs = System.currentTimeMillis()
                ) ?: return@launch
                _activeDiagnosticSession.update { state ->
                    state.copy(
                        assessment = synced.updatedAssessment,
                        results = synced.updatedResults,
                        activeQuestion = synced.activeQuestion,
                        isSubmitting = false
                    )
                }
                if (synced.updatedAssessment.status == DiagnosticAssessmentStatus.COMPLETED) {
                    _diagnosticResultsReport.value = repo.loadDiagnosticResultsReport(synced.updatedAssessment.id)
                    onCompleted(synced.updatedAssessment.id)
                }
            } finally {
                _activeDiagnosticSession.update { it.copy(isSubmitting = false) }
            }
        }
    }

    fun expireDiagnosticQuestion(
        assessmentId: String,
        questionResultId: String,
        onCompleted: (String) -> Unit
    ) {
        val curState = _activeDiagnosticSession.value
        if (curState.isSubmitting) return
        _activeDiagnosticSession.update { it.copy(isSubmitting = true) }
        viewModelScope.launch {
            try {
                val synced = repo.expireDiagnosticQuestion(
                    assessmentId = assessmentId,
                    questionResultId = questionResultId,
                    nowMs = System.currentTimeMillis()
                ) ?: return@launch
                _activeDiagnosticSession.update { state ->
                    state.copy(
                        assessment = synced.updatedAssessment,
                        results = synced.updatedResults,
                        activeQuestion = synced.activeQuestion,
                        isSubmitting = false
                    )
                }
                if (synced.updatedAssessment.status == DiagnosticAssessmentStatus.COMPLETED) {
                    _diagnosticResultsReport.value = repo.loadDiagnosticResultsReport(synced.updatedAssessment.id)
                    onCompleted(synced.updatedAssessment.id)
                }
            } finally {
                _activeDiagnosticSession.update { it.copy(isSubmitting = false) }
            }
        }
    }

    fun loadDiagnosticResults(assessmentId: String? = null) {
        viewModelScope.launch {
            _isLoadingDiagnosticResults.value = true
            try {
                _diagnosticResultsReport.value = repo.loadDiagnosticResultsReport(assessmentId)
            } finally {
                _isLoadingDiagnosticResults.value = false
            }
        }
    }

    fun assignCategoryFromDiagnostic(assessmentId: String, cardId: String, categoryId: String) {
        viewModelScope.launch {
            _diagnosticResultsReport.value = repo.assignCategoryFromDiagnostic(assessmentId, cardId, categoryId)
            _statusMessage.value = "Category assigned to question"
        }
    }

    // --- Offline Deck Notes ---

    fun observeDeckNoteCount(deckId: String): Flow<Int> = repo.observeDeckNoteCount(deckId)
        .catch { error ->
            _statusMessage.value = "Could not load deck notes: ${error.localizedMessage ?: "database error"}"
            emit(0)
        }

    fun observeDeckNotes(deckId: String): Flow<List<DeckNoteEntity>> = repo.observeDeckNotes(deckId)
        .catch { error ->
            _statusMessage.value = "Could not load deck notes: ${error.localizedMessage ?: "database error"}"
            emit(emptyList())
        }

    fun createBlankNote(deckId: String, title: String, onCreated: (DeckNoteEntity) -> Unit = {}) {
        viewModelScope.launch {
            runCatching { repo.createDeckNote(deckId = deckId, title = title) }
                .onSuccess(onCreated)
                .onFailure { error ->
                    _statusMessage.value = "Could not create note: ${error.localizedMessage ?: "database error"}"
                }
        }
    }

    suspend fun saveNoteDocument(noteId: String, title: String, document: NoteRichDocument): DeckNoteEntity? {
        return runCatching { repo.updateDeckNote(noteId, title, document) }
            .onFailure { error ->
                _statusMessage.value = "Could not save note: ${error.localizedMessage ?: "database error"}"
            }
            .getOrNull()
    }

    fun renameNote(noteId: String, newTitle: String) {
        viewModelScope.launch {
            runCatching { repo.renameDeckNote(noteId, newTitle) }
                .onFailure { error ->
                    _statusMessage.value = "Could not rename note: ${error.localizedMessage ?: "database error"}"
                }
        }
    }

    fun deleteNote(noteId: String) {
        viewModelScope.launch {
            runCatching { repo.permanentlyDeleteDeckNote(noteId) }
                .onSuccess { _statusMessage.value = "Note deleted" }
                .onFailure { error ->
                    _statusMessage.value = "Could not delete note: ${error.localizedMessage ?: "database error"}"
                }
        }
    }

    suspend fun createImageBlockFromUri(uri: Uri): NoteBlock? {
        return runCatching { repo.saveNoteImageFromUri(uri) }
            .onFailure { _statusMessage.value = "Failed to add image: ${it.localizedMessage}" }
            .getOrNull()
    }

    suspend fun createDocumentBlockFromUri(uri: Uri): NoteBlock? {
        return runCatching { repo.saveNoteDocumentFromUri(uri) }
            .onFailure { _statusMessage.value = "Failed to add document: ${it.localizedMessage}" }
            .getOrNull()
    }

    suspend fun createImageBlockFromBitmap(bitmap: android.graphics.Bitmap): NoteBlock? {
        return runCatching { repo.saveNoteBitmap(bitmap) }
            .onFailure { _statusMessage.value = "Failed to paste image: ${it.localizedMessage}" }
            .getOrNull()
    }

    fun getNoteAttachmentFile(fileName: String): File? = repo.getNoteAttachmentFile(fileName)

    private fun queryDisplayName(uri: Uri): String? {
        return runCatching {
            getApplication<Application>().contentResolver.query(uri, null, null, null, null)?.use { cursor ->
                val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (idx >= 0 && cursor.moveToFirst()) cursor.getString(idx) else null
            }
        }.getOrNull() ?: uri.lastPathSegment
    }

    private fun queryFileSize(uri: Uri): Long {
        return runCatching {
            getApplication<Application>().contentResolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { cursor ->
                val idx = cursor.getColumnIndex(OpenableColumns.SIZE)
                if (idx >= 0 && cursor.moveToFirst() && !cursor.isNull(idx)) cursor.getLong(idx) else -1L
            }
        }.getOrNull() ?: -1L
    }
}
