package com.rush.flashcards.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Cancel
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.FactCheck
import androidx.compose.material.icons.rounded.Replay
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material.icons.rounded.Shuffle
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.rush.flashcards.data.local.entity.CardEntity
import com.rush.flashcards.data.local.entity.CardImageEntity
import com.rush.flashcards.data.local.entity.CardSide
import com.rush.flashcards.data.local.entity.CardType
import com.rush.flashcards.data.local.entity.CramEvaluation
import com.rush.flashcards.data.local.entity.CramQuestionStateEntity
import com.rush.flashcards.data.local.entity.CramSessionEntity
import com.rush.flashcards.data.local.entity.CramSessionStatus
import com.rush.flashcards.data.local.entity.ReviewRating
import com.rush.flashcards.data.local.entity.StudyMode
import com.rush.flashcards.domain.CardTypeDetector
import com.rush.flashcards.domain.ClozeParser
import com.rush.flashcards.domain.CramScoreSummary
import com.rush.flashcards.domain.CramSessionEngine
import com.rush.flashcards.domain.DeckOrganizer
import com.rush.flashcards.domain.McqAdaptiveEngine
import com.rush.flashcards.domain.McqMetadata
import com.rush.flashcards.domain.SchedulingOutcome
import com.rush.flashcards.domain.SessionNavigationController
import com.rush.flashcards.domain.StudyCardPrompt
import com.rush.flashcards.domain.StudyTimerKind
import com.rush.flashcards.domain.StudyTimerPreferences
import com.rush.flashcards.domain.UndoableAction
import com.rush.flashcards.ui.ActiveMcqCramUiState
import com.rush.flashcards.ui.RushViewModel
import com.rush.flashcards.ui.components.CramColors
import com.rush.flashcards.ui.components.FormattedCardText
import com.rush.flashcards.ui.components.LocalCardImageRow
import com.rush.flashcards.ui.components.RecallColorIndicatorBox
import com.rush.flashcards.ui.components.resolveAnswerIndicatorState
import com.rush.flashcards.ui.components.RushGlassSubSurface
import com.rush.flashcards.ui.components.RushIcons
import com.rush.flashcards.ui.components.RushModernCard
import com.rush.flashcards.ui.components.RushSafeScaledText
import com.rush.flashcards.ui.components.StudyTimerBar
import com.rush.flashcards.domain.GuideTargets
import com.rush.flashcards.ui.components.timerExpirationBorder
import com.rush.flashcards.ui.guide.guideTarget
import com.rush.flashcards.ui.theme.LocalRushThemeTokens
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.io.File
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.UUID

private data class RecallPromptState(
    val showAnswer: Boolean = false,
    val selectedChoiceLabel: String? = null,
    val recordedRating: ReviewRating? = null,
    val originalCardSnapshot: CardEntity? = null,
    val historyEntryId: String? = null,
    val studentJudgment: CramEvaluation? = null,
    val preJudgmentCardSnapshot: CardEntity? = null
)

@Composable
fun ReviewerScreen(
    cards: List<CardEntity>,
    mode: StudyMode = StudyMode.RECALL,
    nextDueAtMs: Long? = null,
    initialPendingMinuteCards: List<CardEntity> = emptyList(),
    onRefreshDue: () -> Unit = {},
    imagesByCard: Map<String, List<CardImageEntity>>,
    imageFileProvider: (String) -> File?,
    previewProvider: (CardEntity) -> Map<ReviewRating, SchedulingOutcome>,
    timerPreferences: StudyTimerPreferences = StudyTimerPreferences(),
    onToggleTimer: (StudyTimerKind, Boolean) -> Unit = { _, _ -> },
    onSelectTimerDuration: (StudyTimerKind, Int) -> Unit = { _, _ -> },
    onResetTimerDuration: (StudyTimerKind) -> Unit = {},
    onRecordReview: (CardEntity, ReviewRating, String) -> Unit,
    schedulingSettingsKey: Any? = null,
    learnAheadMinutes: Int = 20,
    onRecordOrReplaceReview: (suspend (CardEntity, ReviewRating, String, String?) -> UndoableAction.ReviewAction)? = null,
    onRecordOrReplaceReviewFull: (suspend (CardEntity, ReviewRating, String, String?, CardEntity?, String?, String?, Int) -> UndoableAction.ReviewAction)? = null,
    onSubmitReviewInScope: ((
        card: CardEntity,
        rating: ReviewRating,
        sessionId: String,
        resolvePreviousHistoryId: () -> String?,
        previousCardSnapshotOverride: CardEntity?,
        previousSelectedChoiceLabel: String?,
        previousJudgment: String?,
        cardIndex: Int,
        onPersisted: (UndoableAction.ReviewAction) -> Unit,
        onFinally: () -> Unit
    ) -> Unit)? = null,
    onRecordMcqEvidence: (suspend (CardEntity, McqMetadata, Collection<String>, Boolean, Boolean) -> CardEntity)? = null,
    reviewerHistorySyncEvent: RushViewModel.ReviewerHistorySyncEvent? = null,
    onRegisterActiveReviewerSession: (sessionId: String, deckScopeIds: Set<String>) -> Unit = { _, _ -> },
    onClearActiveReviewerSession: (sessionId: String) -> Unit = {},
    onRecordCramPractice: (CardEntity) -> Unit = {},
    cramSessionState: ActiveMcqCramUiState? = null,
    onSelectCramChoice: (sessionId: String, cardId: String, orderIndex: Int, choiceLabel: String) -> Unit = { _, _, _, _ -> },
    onSelectCramChoiceScored: ((sessionId: String, cardId: String, orderIndex: Int, choiceLabel: String, autoEvaluation: CramEvaluation?) -> Unit)? = null,
    onRevealCramRationale: (sessionId: String, cardId: String, orderIndex: Int) -> Unit = { _, _, _ -> },
    onEvaluateCramQuestion: (sessionId: String, cardId: String, orderIndex: Int, evaluation: CramEvaluation) -> Unit = { _, _, _, _ -> },
    onMarkCramQuestionSkipped: (sessionId: String, cardId: String, orderIndex: Int) -> Unit = { _, _, _ -> },
    onChangeCramIndex: (sessionId: String, nextIndex: Int) -> Unit = { _, _ -> },
    onShuffleCramQueue: (sessionId: String, fromIndex: Int) -> Unit = { _, _ -> },
    onCompleteCramSession: (sessionId: String) -> Unit = {},
    onRestartCramSession: () -> Unit = {},
    onRegisterPreviousAction: (canGoPrevious: Boolean, goPrevious: () -> Unit) -> Unit = { _, _ -> },
    onClearPreviousAction: () -> Unit = {},
    onRegisterPreviousActionWithOwner: ((owner: String, canGoPrevious: Boolean, goPrevious: () -> Unit) -> Unit)? = null,
    onClearPreviousActionWithOwner: ((owner: String) -> Unit)? = null,
    onFinish: () -> Unit
) {
    val activeCramSession = cramSessionState?.session
    if (mode == StudyMode.CRAM && cramSessionState != null && activeCramSession != null) {
        PersistentMcqCramReviewer(
            session = activeCramSession,
            orderedCards = cramSessionState.orderedCards,
            questionStatesByCardId = cramSessionState.questionStatesByCardId,
            imagesByCard = cramSessionState.imagesByCard.ifEmpty { imagesByCard },
            imageFileProvider = imageFileProvider,
            timerPreferences = timerPreferences,
            onToggleTimer = onToggleTimer,
            onSelectTimerDuration = onSelectTimerDuration,
            onResetTimerDuration = onResetTimerDuration,
            onRecordCramPractice = onRecordCramPractice,
            onSelectChoice = { sId, cId, idx, choice, autoEval ->
                if (onSelectCramChoiceScored != null) {
                    onSelectCramChoiceScored(sId, cId, idx, choice, autoEval)
                } else {
                    onSelectCramChoice(sId, cId, idx, choice)
                }
            },
            onRevealRationale = onRevealCramRationale,
            onEvaluateQuestion = onEvaluateCramQuestion,
            onMarkQuestionSkipped = onMarkCramQuestionSkipped,
            onChangeIndex = onChangeCramIndex,
            onShuffleQueue = onShuffleCramQueue,
            onCompleteSession = onCompleteCramSession,
            onRestartSession = onRestartCramSession,
            onRegisterPreviousAction = onRegisterPreviousAction,
            onClearPreviousAction = onClearPreviousAction,
            onRegisterPreviousActionWithOwner = onRegisterPreviousActionWithOwner,
            onClearPreviousActionWithOwner = onClearPreviousActionWithOwner,
            reviewerHistorySyncEvent = reviewerHistorySyncEvent,
            onRegisterActiveReviewerSession = onRegisterActiveReviewerSession,
            onClearActiveReviewerSession = onClearActiveReviewerSession,
            onFinish = onFinish
        )
        return
    }

    // Key the session by ordered card IDs, initial pending minute cards, and mode so Room emitting
    // updated FSRS fields on an existing card never resets index or wipes revealed answers mid-session.
    val queueIdentityKey = remember(cards, initialPendingMinuteCards, mode) {
        "${mode.name}:" +
            cards.joinToString("|") { it.id } +
            "::" +
            initialPendingMinuteCards.joinToString("|") { it.id }
    }
    val sessionId = remember(queueIdentityKey) { UUID.randomUUID().toString() }
    var activeQueue by remember(queueIdentityKey) { mutableStateOf(ClozeParser.expandCardsForStudy(cards)) }
    val navController = remember(sessionId) {
        SessionNavigationController(queueSize = activeQueue.size, initialIndex = 0)
    }
    var index by remember(sessionId) { mutableIntStateOf(navController.currentIndex) }
    val promptStates = remember(sessionId) { mutableStateMapOf<String, RecallPromptState>() }
    val latestHistoryIdByPrompt = remember(sessionId) { mutableStateMapOf<String, String>() }
    val practicedCardIds = remember(sessionId) { mutableStateMapOf<String, Boolean>() }
    // Track cards in minute-based learning/relearning steps vs future day-based reviews directly
    // from initial session seed + authoritative ReviewAction.updatedCardState (zero Room polling).
    val pendingMinuteCards = remember(sessionId) {
        mutableStateMapOf<String, CardEntity>().apply {
            if (mode == StudyMode.RECALL) {
                initialPendingMinuteCards
                    .filter { DeckOrganizer.isMinuteBasedLearningCard(it) && it.dueAt != null }
                    .forEach { put(it.id, it) }
            }
        }
    }
    val sessionDayLockedDueByCard = remember(sessionId) { mutableStateMapOf<String, Long>() }
    var pendingRatingSaves by remember(sessionId) { mutableIntStateOf(0) }
    var reviewResumeTick by remember(sessionId) { mutableIntStateOf(0) }
    val reviewSaveMutex = remember(sessionId) { Mutex() }
    val coroutineScope = rememberCoroutineScope()
    val lifecycleOwner = LocalLifecycleOwner.current

    // Recalculate remaining time and catch up any elapsed minute-based cards on app resume.
    DisposableEffect(lifecycleOwner, sessionId) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                reviewResumeTick += 1
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
        }
    }

    val promotePendingCards: (List<CardEntity>) -> Unit = { toPromote ->
        if (toPromote.isNotEmpty()) {
            val existingUnreviewed = if (index >= activeQueue.size) emptySet()
            else activeQueue.subList(index, activeQueue.size).map { it.card.id }.toSet()
            val deduped = toPromote
                .filter { it.id !in existingUnreviewed }
                .distinctBy { it.id }
            if (deduped.isNotEmpty()) {
                val expanded = ClozeParser.expandCardsForStudy(deduped)
                deduped.forEach { pendingMinuteCards.remove(it.id) }
                val wasAtEnd = index >= activeQueue.size
                val updatedQueue = activeQueue + expanded
                val nextIndex = if (wasAtEnd) activeQueue.size else index
                activeQueue = updatedQueue
                navController.syncQueueSize(updatedQueue.size)
                if (wasAtEnd) {
                    navController.restoreTo(nextIndex)
                    index = nextIndex
                }
            }
        }
    }

    val refreshOrPruneUnreviewedCard: (CardEntity, Boolean) -> Unit = { updatedCard, keepIfQueued ->
        if (index < activeQueue.size) {
            if (keepIfQueued) {
                var changed = false
                val updated = activeQueue.mapIndexed { idx, item ->
                    if (idx >= index && item.card.id == updatedCard.id) {
                        changed = true
                        item.copy(card = updatedCard)
                    } else {
                        item
                    }
                }
                if (changed) {
                    activeQueue = updated
                }
            } else {
                val before = activeQueue.subList(0, (index + 1).coerceAtMost(activeQueue.size))
                val after = if (index + 1 < activeQueue.size) {
                    activeQueue.subList(index + 1, activeQueue.size).filter { it.card.id != updatedCard.id }
                } else {
                    emptyList()
                }
                val pruned = before + after
                if (pruned.size != activeQueue.size) {
                    activeQueue = pruned
                    navController.syncQueueSize(pruned.size)
                }
            }
        }
    }

    val earliestDayDueAtMs by remember(sessionId, nextDueAtMs) {
        derivedStateOf {
            val nowSnapshot = System.currentTimeMillis()
            listOfNotNull(
                nextDueAtMs?.takeIf { it > nowSnapshot },
                sessionDayLockedDueByCard.values.filter { it > nowSnapshot }.minOrNull()
            ).minOrNull()
        }
    }

    val eligibleMinuteCards: (Collection<CardEntity>, Set<String>, Long) -> List<CardEntity> = { pending, queuedIds, nowMs ->
        val cutoff = nowMs + learnAheadMinutes.coerceAtLeast(0) * 60_000L
        DeckOrganizer.collectContinuousMinuteCards(
            pendingMinuteCards = pending.filter { (it.dueAt ?: Long.MAX_VALUE) <= cutoff },
            queuedUnreviewedCardIds = queuedIds
        )
    }

    // Safety net: if the active batch ends while minute-based learning/relearning cards are pending,
    // promote any cards within learnAheadMinutes immediately, or sleep until the earliest pending
    // card enters the learn-ahead window so the session never stalls indefinitely.
    LaunchedEffect(sessionId, mode, index, activeQueue.size, pendingMinuteCards.size, learnAheadMinutes, reviewResumeTick) {
        if (mode != StudyMode.RECALL) return@LaunchedEffect
        if (index >= activeQueue.size && pendingMinuteCards.isNotEmpty()) {
            val nowMs = System.currentTimeMillis()
            val nextBatch = eligibleMinuteCards(pendingMinuteCards.values, emptySet(), nowMs)
            if (nextBatch.isNotEmpty()) {
                promotePendingCards(nextBatch)
            } else {
                val earliestPendingDue = pendingMinuteCards.values.mapNotNull { it.dueAt }.minOrNull()
                if (earliestPendingDue != null) {
                    val learnAheadMs = learnAheadMinutes.coerceAtLeast(0) * 60_000L
                    val waitMs = (earliestPendingDue - learnAheadMs) - nowMs
                    if (waitMs > 0L) {
                        delay(waitMs + 100L)
                    }
                    val readyBatch = eligibleMinuteCards(pendingMinuteCards.values, emptySet(), System.currentTimeMillis())
                    if (readyBatch.isNotEmpty()) {
                        promotePendingCards(readyBatch)
                    }
                }
            }
        }
    }

    LaunchedEffect(sessionId, activeQueue.size) {
        navController.syncQueueSize(activeQueue.size)
        index = navController.currentIndex
    }

    val canGoPrevious = activeQueue.isNotEmpty() && (index > 0 || navController.canGoPrevious)
    val currentGoPrevious by rememberUpdatedState<() -> Unit> {
        if (activeQueue.isNotEmpty() && (index > 0 || navController.canGoPrevious)) {
            index = navController.stepBack()
        }
    }
    LaunchedEffect(sessionId, canGoPrevious, index) {
        val action: () -> Unit = { currentGoPrevious() }
        if (onRegisterPreviousActionWithOwner != null) {
            onRegisterPreviousActionWithOwner(sessionId, canGoPrevious, action)
        } else {
            onRegisterPreviousAction(canGoPrevious, action)
        }
    }
    val sessionDeckScopeIds = remember(cards, initialPendingMinuteCards) {
        (cards.asSequence() + initialPendingMinuteCards.asSequence()).map { it.deckId }.toSet()
    }
    DisposableEffect(sessionId, sessionDeckScopeIds) {
        onRegisterActiveReviewerSession(sessionId, sessionDeckScopeIds)
        onDispose {
            onClearActiveReviewerSession(sessionId)
            if (onClearPreviousActionWithOwner != null) {
                onClearPreviousActionWithOwner(sessionId)
            } else {
                onClearPreviousAction()
            }
        }
    }

    // Sync per-card Undo (Revert) and Redo triggered from the main TopAppBar into this Recall session.
    var lastHandledSyncToken by remember(sessionId) { mutableStateOf(reviewerHistorySyncEvent?.token) }
    LaunchedEffect(sessionId, reviewerHistorySyncEvent?.token) {
        val event = reviewerHistorySyncEvent ?: return@LaunchedEffect
        if (event.token == lastHandledSyncToken) return@LaunchedEffect
        val action = event.action as? UndoableAction.ReviewAction ?: return@LaunchedEffect
        if (action.historyEntry.sessionId != sessionId) return@LaunchedEffect
        lastHandledSyncToken = event.token
        if (activeQueue.isEmpty()) return@LaunchedEffect
        val restoredIdx = action.cardIndex.coerceIn(0, (activeQueue.size - 1).coerceAtLeast(0))
        val updated = activeQueue.toMutableList()
        if (!event.isRedo) {
            // F-06: Clear pending minute & day-locked tracking for the reverted card, update all
            // matching sibling cloze prompts, and prune any duplicate re-promoted entries after restoredIdx.
            val revertedCard = action.previousCardState
            pendingMinuteCards.remove(revertedCard.id)
            sessionDayLockedDueByCard.remove(revertedCard.id)
            val targetPrompt = updated.getOrNull(restoredIdx)
            val seenClozeAfterRestored = HashSet<Int?>()
            if (targetPrompt != null && targetPrompt.card.id == revertedCard.id) {
                seenClozeAfterRestored.add(targetPrompt.activeClozeIndex)
            }
            val cleaned = ArrayList<StudyCardPrompt>(updated.size)
            updated.forEachIndexed { idx, item ->
                if (item.card.id != revertedCard.id) {
                    cleaned.add(item)
                } else if (idx <= restoredIdx) {
                    cleaned.add(item.copy(card = revertedCard))
                } else if (seenClozeAfterRestored.add(item.activeClozeIndex)) {
                    cleaned.add(item.copy(card = revertedCard))
                }
            }
            val safeRestoredIdx = restoredIdx.coerceIn(0, (cleaned.size - 1).coerceAtLeast(0))
            activeQueue = cleaned
            navController.syncQueueSize(cleaned.size)
            navController.restoreTo(safeRestoredIdx)
            index = safeRestoredIdx
            val pKey = "${cleaned[safeRestoredIdx].promptKey}#$safeRestoredIdx"
            val restoredEval = action.previousJudgment?.let {
                runCatching { CramEvaluation.valueOf(it) }.getOrNull()
            }
            val restoredHistoryId = action.replacedHistoryEntryId?.takeIf { it.isNotBlank() }
            if (restoredHistoryId != null) {
                latestHistoryIdByPrompt[pKey] = restoredHistoryId
            } else {
                latestHistoryIdByPrompt.remove(pKey)
            }
            promptStates[pKey] = RecallPromptState(
                showAnswer = true,
                selectedChoiceLabel = action.previousSelectedChoiceLabel,
                recordedRating = null,
                originalCardSnapshot = revertedCard,
                historyEntryId = restoredHistoryId,
                studentJudgment = restoredEval,
                preJudgmentCardSnapshot = null
            )
        } else {
            val updatedCard = action.updatedCardState
            val refreshed = updated.map { item ->
                if (item.card.id == updatedCard.id) item.copy(card = updatedCard) else item
            }
            val nowOnRedo = System.currentTimeMillis()
            if (DeckOrganizer.isMinuteBasedLearningCard(updatedCard) && updatedCard.dueAt != null) {
                sessionDayLockedDueByCard.remove(updatedCard.id)
                pendingMinuteCards[updatedCard.id] = updatedCard
            } else if (updatedCard.dueAt != null && updatedCard.dueAt > nowOnRedo) {
                pendingMinuteCards.remove(updatedCard.id)
                sessionDayLockedDueByCard[updatedCard.id] = updatedCard.dueAt
            } else {
                pendingMinuteCards.remove(updatedCard.id)
                sessionDayLockedDueByCard.remove(updatedCard.id)
            }
            activeQueue = refreshed
            navController.syncQueueSize(refreshed.size)
            val pKey = "${refreshed[restoredIdx].promptKey}#$restoredIdx"
            val existingPrompt = promptStates[pKey] ?: RecallPromptState()
            latestHistoryIdByPrompt[pKey] = action.historyEntry.id
            promptStates[pKey] = existingPrompt.copy(
                showAnswer = true,
                recordedRating = action.historyEntry.rating,
                originalCardSnapshot = action.previousCardState,
                historyEntryId = action.historyEntry.id
            )
            val nextIdx = (restoredIdx + 1).coerceAtMost(refreshed.size)
            navController.restoreTo(nextIdx)
            index = nextIdx
        }
    }

    // If the session started completely empty with only future day-based cards, wait until dueAt.
    LaunchedEffect(activeQueue.size, index, nextDueAtMs, mode, pendingMinuteCards.size) {
        if (mode == StudyMode.RECALL && activeQueue.isEmpty() && pendingMinuteCards.isEmpty() && nextDueAtMs != null) {
            val waitMs = nextDueAtMs - System.currentTimeMillis()
            if (waitMs > 0L) {
                delay(waitMs + 100L)
            }
            onRefreshDue()
        }
    }

    if (activeQueue.isEmpty() || index >= activeQueue.size) {
        val nowForEnd = System.currentTimeMillis()
        val hasEligibleMinuteNow = mode == StudyMode.RECALL &&
            pendingMinuteCards.isNotEmpty() &&
            eligibleMinuteCards(pendingMinuteCards.values, emptySet(), nowForEnd).isNotEmpty()
        if (mode == StudyMode.RECALL && (pendingRatingSaves > 0 || hasEligibleMinuteNow)) {
            Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize()) {
                CircularProgressIndicator()
            }
            return
        }
        val earliestPendingMinuteDueAt = if (mode == StudyMode.RECALL && pendingMinuteCards.isNotEmpty()) {
            val learnAheadMs = learnAheadMinutes.coerceAtLeast(0) * 60_000L
            pendingMinuteCards.values
                .mapNotNull { it.dueAt }
                .minOrNull()
                ?.let { due -> (due - learnAheadMs).coerceAtLeast(nowForEnd) }
        } else null
        val resolvedDayDueAtMs = earliestDayDueAtMs
        val waitingDueAt = listOfNotNull(earliestPendingMinuteDueAt, resolvedDayDueAtMs).minOrNull()
        val isWaitingForMinuteCard = earliestPendingMinuteDueAt != null &&
            (resolvedDayDueAtMs == null || earliestPendingMinuteDueAt <= resolvedDayDueAtMs)
        val dayDueAt = waitingDueAt
        var remainingSeconds by remember(dayDueAt, reviewResumeTick) {
            mutableLongStateOf(
                dayDueAt?.let { DeckOrganizer.remainingSecondsUntil(it, System.currentTimeMillis()) } ?: 0L
            )
        }
        LaunchedEffect(dayDueAt, reviewResumeTick) {
            while (dayDueAt != null) {
                val now = System.currentTimeMillis()
                val diffMs = dayDueAt - now
                val secs = DeckOrganizer.remainingSecondsUntil(dayDueAt, now)
                remainingSeconds = secs
                if (diffMs <= 0L || secs <= 0L) {
                    if (activeQueue.isEmpty()) {
                        onRefreshDue()
                    }
                    break
                }
                val msToNextBoundary = (((diffMs - 1L) % 1000L) + 1L).coerceIn(100L, 1000L)
                delay(msToNextBoundary)
            }
        }

        Box(modifier = Modifier.fillMaxSize().padding(16.dp)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.Start,
                modifier = Modifier.fillMaxWidth().align(Alignment.TopCenter)
            ) {
                TextButton(onClick = onFinish) {
                    Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = "Back")
                    Spacer(Modifier.width(4.dp))
                    Text("BACK", fontWeight = FontWeight.SemiBold)
                }
            }
            Column(
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
                modifier = Modifier.align(Alignment.Center).padding(24.dp)
            ) {
                Text(
                    text = when {
                        mode == StudyMode.RECALL && activeQueue.isEmpty() && dayDueAt != null -> "No cards due right now"
                        activeQueue.isEmpty() -> "No cards to study."
                        else -> "Session Complete!"
                    },
                    style = MaterialTheme.typography.headlineSmall,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onBackground,
                    textAlign = TextAlign.Center
                )
                Spacer(Modifier.height(10.dp))
                if (mode == StudyMode.RECALL && dayDueAt != null) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Icon(
                            Icons.Rounded.Schedule,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.size(18.dp)
                        )
                        Text(
                            text = "Next review due ${formatScheduledDueDate(dayDueAt)} (${formatRemainingCountdown(remainingSeconds)})",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.primary,
                            fontWeight = FontWeight.Medium,
                            textAlign = TextAlign.Center
                        )
                    }
                    Spacer(Modifier.height(4.dp))
                    Text(
                        if (isWaitingForMinuteCard) {
                            "A learning card is scheduled beyond your learn-ahead window and will resume automatically when ready."
                        } else {
                            "Day-based review cards remain locked until their FSRS interval expires."
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center
                    )
                    Spacer(Modifier.height(14.dp))
                    Button(
                        onClick = onFinish,
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier.heightIn(min = 46.dp)
                    ) { Text("Done") }
                } else {
                    Text(
                        if (mode == StudyMode.RECALL) "RECALL FSRS-6 spaced repetition" else "CRAM exam preparation",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(Modifier.height(14.dp))
                    Button(
                        onClick = onFinish,
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier.heightIn(min = 46.dp)
                    ) { Text("Done") }
                }
            }
        }
        return
    }

    val prompt: StudyCardPrompt = activeQueue[index]
    val card = prompt.card
    val currentPromptKey = "${prompt.promptKey}#$index"
    val currentPromptState = promptStates[currentPromptKey] ?: RecallPromptState()
    val showAnswer = currentPromptState.showAnswer
    val selectedChoiceLabel = currentPromptState.selectedChoiceLabel
    val recordedRating = currentPromptState.recordedRating
    val baseCardSnapshot = currentPromptState.originalCardSnapshot ?: card
    val previews = remember(
        baseCardSnapshot.id,
        baseCardSnapshot.reviewCount,
        baseCardSnapshot.intervalDays,
        baseCardSnapshot.status,
        baseCardSnapshot.difficulty,
        baseCardSnapshot.stability,
        baseCardSnapshot.lastReviewedAt,
        baseCardSnapshot.learningStepIndex,
        schedulingSettingsKey,
        reviewResumeTick
    ) {
        previewProvider(baseCardSnapshot)
    }
    val cardImgs = imagesByCard[card.id].orEmpty()
    val frontFiles = cardImgs.filter { it.side == CardSide.FRONT }.mapNotNull { imageFileProvider(it.fileName) }
    val backFiles = cardImgs.filter { it.side == CardSide.BACK }.mapNotNull { imageFileProvider(it.fileName) }

    val tokens = LocalRushThemeTokens.current
    val mcqMetadata = remember(card.id, card.cardType, card.typeMetadataJson, card.front, card.back, card.notes) {
        resolveReviewerMcqMetadata(card)
    }
    val isMcqCard = mcqMetadata != null
    val activeTimerKind = if (isMcqCard) StudyTimerKind.MULTIPLE_CHOICE else StudyTimerKind.FLASHCARD
    val activeTimerPref = timerPreferences.forKind(activeTimerKind)
    val currentCardTimerKey = "${prompt.promptKey}_$index"
    val expiredTimerCards = remember(sessionId) { mutableStateMapOf<String, Boolean>() }
    var activeTimerPulseCardKey by remember(sessionId) { mutableStateOf<String?>(null) }
    var activeTimerPulseToken by remember(sessionId) { mutableIntStateOf(0) }
    LaunchedEffect(currentCardTimerKey) {
        if (activeTimerPulseCardKey != currentCardTimerKey) {
            activeTimerPulseCardKey = null
        }
    }
    val isCurrentTimerExpired = activeTimerPref.enabled && expiredTimerCards[currentCardTimerKey] == true
    val currentTimerPulseToken = if (isCurrentTimerExpired && activeTimerPulseCardKey == currentCardTimerKey) {
        activeTimerPulseToken
    } else {
        0
    }

    Column(
        verticalArrangement = Arrangement.SpaceBetween,
        modifier = Modifier.fillMaxSize().padding(16.dp)
    ) {
        ReviewerTopChrome(
            modeLabel = if (mode == StudyMode.RECALL) "RECALL" else "CRAM",
            currentIndex = index,
            totalCount = activeQueue.size,
            onFinish = onFinish,
            cardKey = currentCardTimerKey,
            sessionKey = sessionId,
            timerKind = activeTimerKind,
            timerEnabled = activeTimerPref.enabled,
            timerDurationSec = activeTimerPref.durationSec,
            onToggleTimer = { enabled -> onToggleTimer(activeTimerKind, enabled) },
            onSelectTimerDuration = { seconds -> onSelectTimerDuration(activeTimerKind, seconds) },
            onRestoreTimerDefault = { onResetTimerDuration(activeTimerKind) },
            isAnswerRevealed = showAnswer,
            onTimerExpired = { expiredKey ->
                // Do not auto-skip or force-reveal; keep the user on the card with a red pop alert.
                expiredTimerCards[expiredKey] = true
                activeTimerPulseCardKey = expiredKey
                activeTimerPulseToken += 1
            },
            onTimerExpiredStateChanged = { expired ->
                if (expired) {
                    expiredTimerCards[currentCardTimerKey] = true
                } else {
                    if (activeTimerPulseCardKey == currentCardTimerKey) {
                        activeTimerPulseCardKey = null
                    }
                    if (activeTimerPref.enabled) {
                        expiredTimerCards.remove(currentCardTimerKey)
                    }
                }
            },
            onShuffleRemaining = if (mode == StudyMode.CRAM && activeQueue.size - index > 1) {
                {
                    val remaining = activeQueue.subList(index, activeQueue.size).shuffled()
                    activeQueue = activeQueue.subList(0, index) + remaining
                    navController.onShuffleRemaining(index)
                    promptStates.remove("${activeQueue[index].promptKey}#$index")
                }
            } else null
        )

        RushModernCard(
            shape = RoundedCornerShape(22.dp),
            modifier = Modifier
                .fillMaxWidth()
                .weight(1f)
                .padding(vertical = 12.dp)
                .timerExpirationBorder(
                    isExpired = isCurrentTimerExpired,
                    expirationToken = currentTimerPulseToken,
                    cornerRadius = 22.dp
                )
                .then(
                    if (!isMcqCard) {
                        Modifier.clickable {
                            if (!showAnswer) {
                                promptStates[currentPromptKey] = currentPromptState.copy(showAnswer = true)
                            }
                        }
                    } else {
                        Modifier
                    }
                )
        ) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    RecallColorIndicatorBox(
                        difficulty = card.cramDifficulty,
                        overrideState = resolveAnswerIndicatorState(isRevealed = showAnswer),
                        modifier = Modifier.weight(1f)
                    )
                    if (isMcqCard) {
                        AssistChip(
                            onClick = {},
                            leadingIcon = {
                                Icon(
                                    imageVector = RushIcons.MultipleChoice,
                                    contentDescription = null,
                                    modifier = Modifier.size(16.dp)
                                )
                            },
                            label = {
                                Text(
                                    "Multiple Choice",
                                    style = MaterialTheme.typography.labelSmall
                                )
                            },
                            colors = AssistChipDefaults.assistChipColors(
                                labelColor = MaterialTheme.colorScheme.onSurface,
                                leadingIconContentColor = MaterialTheme.colorScheme.primary
                            )
                        )
                    } else if (prompt.activeClozeIndex != null) {
                        AssistChip(
                            onClick = {},
                            label = {
                                Text(
                                    "Cloze c${prompt.activeClozeIndex}" +
                                        if (prompt.totalClozeCount > 1) " (${prompt.totalClozeCount})" else "",
                                    style = MaterialTheme.typography.labelSmall
                                )
                            },
                            colors = AssistChipDefaults.assistChipColors(
                                labelColor = MaterialTheme.colorScheme.onSurface
                            )
                        )
                    }
                }

                if (mcqMetadata != null) {
                    val stemText = mcqMetadata.question.ifBlank { card.front }
                    val isMultiSelect = remember(card.id, stemText, mcqMetadata) {
                        McqAdaptiveEngine.resolveEffectiveMultiSelect(stemText, mcqMetadata)
                    }
                    val selectedLabels = remember(selectedChoiceLabel) {
                        McqAdaptiveEngine.decodeSelectedLabels(selectedChoiceLabel)
                    }

                    if (isMultiSelect) {
                        Surface(
                            shape = RoundedCornerShape(8.dp),
                            color = MaterialTheme.colorScheme.surfaceVariant,
                            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)
                        ) {
                            Text(
                                text = "SELECT ALL THAT APPLY",
                                style = MaterialTheme.typography.labelSmall,
                                fontWeight = FontWeight.Bold,
                                color = MaterialTheme.colorScheme.onSurface,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                            )
                        }
                    }

                    FormattedCardText(
                        text = stemText,
                        style = MaterialTheme.typography.titleLarge,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    if (frontFiles.isNotEmpty()) {
                        LocalCardImageRow(files = frontFiles)
                    }

                    // Selected choice gets a crisp white rounded edge in dark mode (high-contrast neutral edge in light mode), with no green/red glow or checkmarks; independent from card-level answer indicator
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        mcqMetadata.choices.forEach { choice ->
                            val normalizedChoiceLabel = choice.label.trim().uppercase()
                            val isSelected = normalizedChoiceLabel in selectedLabels
                            val choiceShape = RoundedCornerShape(12.dp)

                            val containerColor = when {
                                isSelected && tokens.isDark -> Color.White.copy(alpha = 0.14f)
                                isSelected -> MaterialTheme.colorScheme.onSurface.copy(alpha = 0.08f)
                                tokens.isGlossy && tokens.isDark -> Color(0x18FFFFFF)
                                else -> MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f)
                            }
                            val borderColor = when {
                                isSelected -> if (tokens.isDark) Color.White else MaterialTheme.colorScheme.onSurface
                                tokens.isGlossy -> tokens.borderTop.copy(alpha = 0.65f)
                                else -> MaterialTheme.colorScheme.outlineVariant
                            }

                            Surface(
                                shape = choiceShape,
                                color = containerColor,
                                contentColor = MaterialTheme.colorScheme.onSurface,
                                border = BorderStroke(
                                    width = if (isSelected) 2.5.dp else 1.dp,
                                    color = borderColor
                                ),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(choiceShape)
                                    .clickable(enabled = !showAnswer) {
                                        if (showAnswer) return@clickable
                                        val nextList = McqAdaptiveEngine.toggleSelectedChoice(
                                            selectedLabels,
                                            normalizedChoiceLabel,
                                            isMultiSelect
                                        )
                                        promptStates[currentPromptKey] = currentPromptState.copy(
                                            selectedChoiceLabel = McqAdaptiveEngine.encodeSelectedLabels(nextList)
                                        )
                                    }
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp)
                                ) {
                                    Surface(
                                        shape = if (isMultiSelect) RoundedCornerShape(6.dp) else RoundedCornerShape(50),
                                        color = Color.White,
                                        border = BorderStroke(
                                            width = if (isSelected) 2.dp else 1.dp,
                                            color = if (isSelected) Color(0xFF0F172A) else Color(0xFFCBD5E1)
                                        ),
                                        modifier = Modifier.size(26.dp)
                                    ) {
                                        Box(contentAlignment = Alignment.Center) {
                                            Text(
                                                text = normalizedChoiceLabel,
                                                style = MaterialTheme.typography.labelMedium,
                                                fontWeight = FontWeight.Bold,
                                                color = Color(0xFF0F172A)
                                            )
                                        }
                                    }
                                    Box(modifier = Modifier.weight(1f)) {
                                        FormattedCardText(
                                            text = if (isMultiSelect) "$normalizedChoiceLabel. ${choice.text}" else choice.text,
                                            style = MaterialTheme.typography.bodyLarge,
                                            color = MaterialTheme.colorScheme.onSurface
                                        )
                                    }
                                }
                            }
                        }
                    }

                    if (showAnswer) {
                        HorizontalDivider()
                        val answerText = mcqMetadata.rationale?.takeIf { it.isNotBlank() }
                            ?: card.back.takeIf { it.isNotBlank() }
                            ?: ""
                        val revealSections = remember(card.id, card.back, card.notes, mcqMetadata, answerText) {
                            buildMcqBackRevealSections(card, mcqMetadata, answerText)
                        }
                        SelectionContainer {
                            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                Surface(
                                    shape = RoundedCornerShape(10.dp),
                                    color = if (tokens.isGlossy && tokens.isDark) Color(0x1EFFFFFF) else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f),
                                    contentColor = MaterialTheme.colorScheme.onSurface,
                                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Column(
                                        modifier = Modifier.padding(12.dp),
                                        verticalArrangement = Arrangement.spacedBy(6.dp)
                                    ) {
                                        Row(
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                            verticalAlignment = Alignment.CenterVertically,
                                            modifier = Modifier.fillMaxWidth()
                                        ) {
                                            Text(
                                                text = "Answer & Rationale",
                                                style = MaterialTheme.typography.titleSmall,
                                                fontWeight = FontWeight.Bold,
                                                color = MaterialTheme.colorScheme.onSurface
                                            )
                                        }
                                        if (answerText.isNotBlank()) {
                                            FormattedCardText(
                                                text = answerText,
                                                style = MaterialTheme.typography.bodyMedium,
                                                color = MaterialTheme.colorScheme.onSurface
                                            )
                                        }
                                    }
                                }

                                revealSections.forEach { (sectionTitle, sectionBody) ->
                                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                        Text(
                                            text = sectionTitle,
                                            style = MaterialTheme.typography.labelLarge,
                                            fontWeight = FontWeight.SemiBold,
                                            color = MaterialTheme.colorScheme.primary
                                        )
                                        FormattedCardText(
                                            text = sectionBody,
                                            style = MaterialTheme.typography.bodyMedium,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant
                                        )
                                    }
                                }
                            }
                        }
                        if (backFiles.isNotEmpty()) {
                            LocalCardImageRow(files = backFiles)
                        }
                    } else {
                        Text(
                            text = if (selectedLabels.isEmpty()) {
                                "Select an answer choice or tap Show Answer"
                            } else {
                                "Selected ${selectedLabels.joinToString(", ")} — tap Show Answer when ready"
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                } else {
                    val questionText = if (prompt.activeClozeIndex != null) {
                        if (showAnswer) {
                            ClozeParser.renderRevealed(card.front, prompt.activeClozeIndex)
                        } else {
                            ClozeParser.renderPrompt(card.front, prompt.activeClozeIndex)
                        }
                    } else {
                        card.front
                    }

                    FormattedCardText(
                        text = questionText,
                        style = MaterialTheme.typography.titleLarge,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    if (frontFiles.isNotEmpty()) {
                        LocalCardImageRow(files = frontFiles)
                    }
                    if (showAnswer) {
                        HorizontalDivider()
                        if (prompt.activeClozeIndex != null) {
                            val targetAns = ClozeParser.extractTargetAnswers(card.front, prompt.activeClozeIndex)
                            if (targetAns.isNotBlank()) {
                                FormattedCardText(
                                    text = targetAns,
                                    style = MaterialTheme.typography.titleMedium,
                                    color = MaterialTheme.colorScheme.primary
                                )
                            }
                        }
                        if (card.back.isNotBlank() && (prompt.activeClozeIndex == null || card.back != "Cloze deletion card")) {
                            FormattedCardText(
                                text = card.back,
                                style = MaterialTheme.typography.bodyLarge,
                                color = MaterialTheme.colorScheme.primary
                            )
                        }
                        if (backFiles.isNotEmpty()) {
                            LocalCardImageRow(files = backFiles)
                        }
                        if (card.notes.isNotBlank()) {
                            Text(
                                card.notes,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    } else {
                        Spacer(Modifier.height(12.dp))
                        Text(
                            "Tap card to reveal",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
        }

        val submitRecallRating: (ReviewRating) -> Unit = { rating ->
            val promptKey = currentPromptKey
            val prevState = promptStates[promptKey] ?: RecallPromptState()
            val snapshot = prevState.originalCardSnapshot ?: card
            promptStates[promptKey] = prevState.copy(
                showAnswer = true,
                recordedRating = rating,
                originalCardSnapshot = snapshot
            )
            // Immediately classify the predicted next state so minute-based cards continue seamlessly
            // in the active Recall session with zero waiting screen or spinner; Room's authoritative
            // updatedCardState reconciles right after without disturbing the active card.
            val predictedCard = previews[rating]?.updatedCard
            val nowOnSubmit = System.currentTimeMillis()
            if (predictedCard != null) {
                if (DeckOrganizer.isMinuteBasedLearningCard(predictedCard) && predictedCard.dueAt != null) {
                    sessionDayLockedDueByCard.remove(predictedCard.id)
                    pendingMinuteCards[predictedCard.id] = predictedCard
                    // Keep any queued sibling cloze prompts synchronized with predicted state so
                    // advancing immediately cannot rate cloze 2 against cloze 1's stale snapshot.
                    refreshOrPruneUnreviewedCard(predictedCard, true)
                } else if (predictedCard.dueAt != null && predictedCard.dueAt > nowOnSubmit) {
                    pendingMinuteCards.remove(predictedCard.id)
                    sessionDayLockedDueByCard[predictedCard.id] = predictedCard.dueAt
                    refreshOrPruneUnreviewedCard(predictedCard, false)
                } else {
                    pendingMinuteCards.remove(predictedCard.id)
                    sessionDayLockedDueByCard.remove(predictedCard.id)
                    refreshOrPruneUnreviewedCard(predictedCard, false)
                }
            }
            if (mode == StudyMode.RECALL && index + 1 >= activeQueue.size && pendingMinuteCards.isNotEmpty()) {
                val continuousBatch = eligibleMinuteCards(
                    pendingMinuteCards.values,
                    emptySet(),
                    nowOnSubmit
                )
                if (continuousBatch.isNotEmpty()) {
                    val expanded = ClozeParser.expandCardsForStudy(continuousBatch)
                    continuousBatch.forEach { pendingMinuteCards.remove(it.id) }
                    val updatedQueue = activeQueue + expanded
                    activeQueue = updatedQueue
                    navController.syncQueueSize(updatedQueue.size)
                }
            }
            val applyPersistedReview: (UndoableAction.ReviewAction) -> Unit = { action ->
                latestHistoryIdByPrompt[promptKey] = action.historyEntry.id
                val latest = promptStates[promptKey] ?: RecallPromptState()
                val capturedPreSnapshotForState = currentPromptState.preJudgmentCardSnapshot ?: snapshot
                promptStates[promptKey] = latest.copy(
                    showAnswer = true,
                    originalCardSnapshot = capturedPreSnapshotForState,
                    historyEntryId = action.historyEntry.id
                )
                val updatedCard = action.updatedCardState
                val nowAfterSave = System.currentTimeMillis()
                if (DeckOrganizer.isMinuteBasedLearningCard(updatedCard) && updatedCard.dueAt != null) {
                    sessionDayLockedDueByCard.remove(updatedCard.id)
                    val alreadyUnreviewed = index < activeQueue.size &&
                        activeQueue.subList(index, activeQueue.size).any { it.card.id == updatedCard.id }
                    if (alreadyUnreviewed) {
                        pendingMinuteCards.remove(updatedCard.id)
                        refreshOrPruneUnreviewedCard(updatedCard, true)
                    } else {
                        pendingMinuteCards[updatedCard.id] = updatedCard
                        if (index >= activeQueue.size) {
                            val nextBatch = eligibleMinuteCards(
                                pendingMinuteCards.values,
                                emptySet(),
                                nowAfterSave
                            )
                            promotePendingCards(nextBatch)
                        }
                    }
                } else if (updatedCard.dueAt != null && updatedCard.dueAt > nowAfterSave) {
                    pendingMinuteCards.remove(updatedCard.id)
                    sessionDayLockedDueByCard[updatedCard.id] = updatedCard.dueAt
                    refreshOrPruneUnreviewedCard(updatedCard, false)
                } else {
                    pendingMinuteCards.remove(updatedCard.id)
                    sessionDayLockedDueByCard.remove(updatedCard.id)
                    refreshOrPruneUnreviewedCard(updatedCard, false)
                }
            }
            if (onSubmitReviewInScope != null) {
                val capturedSelected = currentPromptState.selectedChoiceLabel
                val capturedJudgment = currentPromptState.studentJudgment?.name
                val capturedPreSnapshot = currentPromptState.preJudgmentCardSnapshot ?: snapshot
                val capturedCardIndex = index
                pendingRatingSaves += 1
                // F-02: Persist via viewModelScope + reviewPersistMutex so leaving ReviewerScreen
                // never cancels an in-flight Room review transaction.
                onSubmitReviewInScope(
                    snapshot,
                    rating,
                    sessionId,
                    { latestHistoryIdByPrompt[promptKey] ?: promptStates[promptKey]?.historyEntryId },
                    capturedPreSnapshot,
                    capturedSelected,
                    capturedJudgment,
                    capturedCardIndex,
                    { action -> applyPersistedReview(action) },
                    { pendingRatingSaves = (pendingRatingSaves - 1).coerceAtLeast(0) }
                )
            } else if (onRecordOrReplaceReviewFull != null || onRecordOrReplaceReview != null) {
                val capturedSelected = currentPromptState.selectedChoiceLabel
                val capturedJudgment = currentPromptState.studentJudgment?.name
                val capturedPreSnapshot = currentPromptState.preJudgmentCardSnapshot ?: snapshot
                val capturedCardIndex = index
                pendingRatingSaves += 1
                coroutineScope.launch {
                    try {
                        reviewSaveMutex.withLock {
                            val prevHistoryId = latestHistoryIdByPrompt[promptKey] ?: promptStates[promptKey]?.historyEntryId
                            val action = if (onRecordOrReplaceReviewFull != null) {
                                onRecordOrReplaceReviewFull(
                                    snapshot,
                                    rating,
                                    sessionId,
                                    prevHistoryId,
                                    capturedPreSnapshot,
                                    capturedSelected,
                                    capturedJudgment,
                                    capturedCardIndex
                                )
                            } else {
                                onRecordOrReplaceReview!!(snapshot, rating, sessionId, prevHistoryId)
                            }
                            applyPersistedReview(action)
                        }
                    } finally {
                        pendingRatingSaves = (pendingRatingSaves - 1).coerceAtLeast(0)
                    }
                }
            } else {
                onRecordReview(snapshot, rating, sessionId)
            }
            index = navController.advance()
        }

        if (mode == StudyMode.RECALL) {
            if (showAnswer) {
                Column(
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.guideTarget(GuideTargets.REVIEWER_CONTROLS)
                ) {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Max)
                    ) {
                        RatingTile(
                            label = "Again",
                            interval = previews[ReviewRating.AGAIN]?.previewLabel ?: "1m",
                            isSelected = recordedRating == ReviewRating.AGAIN,
                            onClick = { submitRecallRating(ReviewRating.AGAIN) },
                            modifier = Modifier.weight(1f).fillMaxHeight()
                        )
                        RatingTile(
                            label = "Hard",
                            interval = previews[ReviewRating.HARD]?.previewLabel ?: "6m",
                            isSelected = recordedRating == ReviewRating.HARD,
                            onClick = { submitRecallRating(ReviewRating.HARD) },
                            modifier = Modifier.weight(1f).fillMaxHeight()
                        )
                    }
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Max)
                    ) {
                        RatingTile(
                            label = "Good",
                            interval = previews[ReviewRating.GOOD]?.previewLabel ?: "10m",
                            isSelected = recordedRating == ReviewRating.GOOD,
                            onClick = { submitRecallRating(ReviewRating.GOOD) },
                            modifier = Modifier.weight(1f).fillMaxHeight()
                        )
                        RatingTile(
                            label = "Easy",
                            interval = previews[ReviewRating.EASY]?.previewLabel ?: "8d",
                            isSelected = recordedRating == ReviewRating.EASY,
                            onClick = { submitRecallRating(ReviewRating.EASY) },
                            modifier = Modifier.weight(1f).fillMaxHeight()
                        )
                    }
                    if (recordedRating != null) {
                        Button(
                            onClick = { index = navController.advance() },
                            shape = RoundedCornerShape(14.dp),
                            modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp)
                        ) {
                            Text(if (index == activeQueue.lastIndex) "Finish" else "Next")
                        }
                    }
                }
            } else {
                Button(
                    onClick = { promptStates[currentPromptKey] = currentPromptState.copy(showAnswer = true) },
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .guideTarget(GuideTargets.REVIEWER_CONTROLS)
                ) {
                    Text("Show Answer")
                }
            }
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (!showAnswer) {
                    OutlinedButton(
                        onClick = { promptStates[currentPromptKey] = currentPromptState.copy(showAnswer = true) },
                        shape = RoundedCornerShape(14.dp),
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.onBackground),
                        modifier = Modifier.fillMaxWidth().heightIn(min = 46.dp)
                    ) {
                        Text("Show Answer")
                    }
                }
                Button(
                    onClick = {
                        if (practicedCardIds[card.id] != true) {
                            practicedCardIds[card.id] = true
                            onRecordCramPractice(card)
                        }
                        index = navController.advance()
                    },
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)
                ) {
                    Text(if (index == activeQueue.lastIndex) "Finish Cram" else "Next Card")
                }
            }
        }
    }
}

@Composable
private fun PersistentMcqCramReviewer(
    session: CramSessionEntity,
    orderedCards: List<CardEntity>,
    questionStatesByCardId: Map<String, CramQuestionStateEntity>,
    imagesByCard: Map<String, List<CardImageEntity>>,
    imageFileProvider: (String) -> File?,
    timerPreferences: StudyTimerPreferences,
    onToggleTimer: (StudyTimerKind, Boolean) -> Unit,
    onSelectTimerDuration: (StudyTimerKind, Int) -> Unit,
    onResetTimerDuration: (StudyTimerKind) -> Unit,
    onRecordCramPractice: (CardEntity) -> Unit,
    onSelectChoice: (sessionId: String, cardId: String, orderIndex: Int, choiceLabel: String, autoEvaluation: CramEvaluation?) -> Unit,
    onRevealRationale: (sessionId: String, cardId: String, orderIndex: Int) -> Unit,
    onEvaluateQuestion: (sessionId: String, cardId: String, orderIndex: Int, evaluation: CramEvaluation) -> Unit,
    onMarkQuestionSkipped: (sessionId: String, cardId: String, orderIndex: Int) -> Unit,
    onChangeIndex: (sessionId: String, nextIndex: Int) -> Unit,
    onShuffleQueue: (sessionId: String, fromIndex: Int) -> Unit,
    onCompleteSession: (sessionId: String) -> Unit,
    onRestartSession: () -> Unit,
    onRegisterPreviousAction: (canGoPrevious: Boolean, goPrevious: () -> Unit) -> Unit = { _, _ -> },
    onClearPreviousAction: () -> Unit = {},
    onRegisterPreviousActionWithOwner: ((owner: String, canGoPrevious: Boolean, goPrevious: () -> Unit) -> Unit)? = null,
    onClearPreviousActionWithOwner: ((owner: String) -> Unit)? = null,
    reviewerHistorySyncEvent: RushViewModel.ReviewerHistorySyncEvent? = null,
    onRegisterActiveReviewerSession: (sessionId: String, deckScopeIds: Set<String>) -> Unit = { _, _ -> },
    onClearActiveReviewerSession: (sessionId: String) -> Unit = {},
    onFinish: () -> Unit
) {
    val tokens = LocalRushThemeTokens.current
    val navController = remember(session.id) {
        SessionNavigationController(
            queueSize = orderedCards.size,
            initialIndex = if (orderedCards.isEmpty()) 0 else session.currentIndex.coerceIn(0, orderedCards.lastIndex)
        )
    }
    var localIndex by remember(session.id) { mutableIntStateOf(navController.currentIndex) }
    var pendingTargetIndex by remember(session.id) { mutableStateOf<Int?>(null) }
    val practicedCardIds = remember(session.id) { mutableStateMapOf<String, Boolean>() }

    // Sync per-card Undo (Revert) and Redo triggered from the main TopAppBar into this CRAM session.
    var lastHandledSyncToken by remember(session.id) { mutableStateOf(reviewerHistorySyncEvent?.token) }
    LaunchedEffect(session.id, reviewerHistorySyncEvent?.token) {
        val event = reviewerHistorySyncEvent ?: return@LaunchedEffect
        if (event.token == lastHandledSyncToken) return@LaunchedEffect
        val action = event.action as? UndoableAction.CramEvaluationAction ?: return@LaunchedEffect
        if (action.sessionId != session.id) return@LaunchedEffect
        lastHandledSyncToken = event.token
        val restoredIdx = action.cardIndex.coerceIn(0, (orderedCards.size - 1).coerceAtLeast(0))
        navController.restoreTo(restoredIdx)
        localIndex = restoredIdx
        pendingTargetIndex = restoredIdx
    }

    LaunchedEffect(session.id, orderedCards.size) {
        navController.syncQueueSize(orderedCards.size)
        if (orderedCards.isEmpty()) {
            localIndex = 0
            pendingTargetIndex = null
        } else {
            localIndex = navController.currentIndex.coerceIn(0, orderedCards.lastIndex)
        }
    }

    LaunchedEffect(session.id, session.currentIndex, orderedCards.size) {
        if (orderedCards.isEmpty()) return@LaunchedEffect
        val persisted = session.currentIndex.coerceIn(0, orderedCards.lastIndex)
        val pending = pendingTargetIndex
        if (pending != null) {
            if (persisted == pending) {
                pendingTargetIndex = null
            }
        } else if (persisted != localIndex) {
            navController.restoreTo(persisted)
            localIndex = navController.currentIndex.coerceIn(0, orderedCards.lastIndex)
        }
    }

    val safeIndex = if (orderedCards.isEmpty()) 0 else localIndex.coerceIn(0, orderedCards.lastIndex)
    val canGoPrevious = session.status != CramSessionStatus.COMPLETED &&
        orderedCards.isNotEmpty() &&
        (safeIndex > 0 || navController.canGoPrevious)
    val currentGoPrevious by rememberUpdatedState<() -> Unit> {
        if (session.status != CramSessionStatus.COMPLETED && orderedCards.isNotEmpty() && (safeIndex > 0 || navController.canGoPrevious)) {
            val prevIdx = navController.stepBack().coerceIn(0, orderedCards.lastIndex)
            localIndex = prevIdx
            pendingTargetIndex = prevIdx
            onChangeIndex(session.id, prevIdx)
        }
    }
    LaunchedEffect(session.id, canGoPrevious, safeIndex) {
        val action: () -> Unit = { currentGoPrevious() }
        if (onRegisterPreviousActionWithOwner != null) {
            onRegisterPreviousActionWithOwner(session.id, canGoPrevious, action)
        } else {
            onRegisterPreviousAction(canGoPrevious, action)
        }
    }
    val cramDeckScopeIds = remember(orderedCards, session.deckId) {
        buildSet {
            add(session.deckId)
            orderedCards.forEach { add(it.deckId) }
        }
    }
    DisposableEffect(session.id, cramDeckScopeIds) {
        onRegisterActiveReviewerSession(session.id, cramDeckScopeIds)
        onDispose {
            onClearActiveReviewerSession(session.id)
            if (onClearPreviousActionWithOwner != null) {
                onClearPreviousActionWithOwner(session.id)
            } else {
                onClearPreviousAction()
            }
        }
    }

    if (orderedCards.isEmpty()) {
        Box(modifier = Modifier.fillMaxSize().padding(16.dp)) {
            TextButton(onClick = onFinish, modifier = Modifier.align(Alignment.TopStart)) {
                Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = "Back")
                Spacer(Modifier.width(4.dp))
                Text("BACK", fontWeight = FontWeight.SemiBold)
            }
            Column(
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
                modifier = Modifier.align(Alignment.Center).padding(24.dp)
            ) {
                Text(
                    "No Cram cards match this filter.",
                    style = MaterialTheme.typography.headlineSmall,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onBackground
                )
                Spacer(Modifier.height(14.dp))
                Button(onClick = onFinish, shape = RoundedCornerShape(14.dp)) {
                    Text("BACK TO DECK")
                }
            }
        }
        return
    }

    val scoreSummary = remember(orderedCards.size, questionStatesByCardId) {
        CramSessionEngine.computeScoreSummary(orderedCards.size, questionStatesByCardId.values)
    }

    if (session.status == CramSessionStatus.COMPLETED) {
        CramResultsScreen(
            session = session,
            summary = scoreSummary,
            orderedCards = orderedCards,
            questionStatesByCardId = questionStatesByCardId,
            onChangeEvaluation = { cardId, orderIdx, eval ->
                onEvaluateQuestion(session.id, cardId, orderIdx, eval)
            },
            onRestart = onRestartSession,
            onBackToDeck = onFinish
        )
        return
    }

    val index = safeIndex
    val card = orderedCards[index]
    val qState = questionStatesByCardId[card.id]
    val selectedChoiceLabel = qState?.selectedChoiceLabel
    val isRationaleRevealed = qState?.isRationaleRevealed == true
    val currentEvaluation = qState?.evaluation

    val cardImgs = imagesByCard[card.id].orEmpty()
    val frontFiles = cardImgs.filter { it.side == CardSide.FRONT }.mapNotNull { imageFileProvider(it.fileName) }
    val backFiles = cardImgs.filter { it.side == CardSide.BACK }.mapNotNull { imageFileProvider(it.fileName) }

    val mcqMetadata = remember(card.id, card.cardType, card.typeMetadataJson, card.front, card.back, card.notes) {
        resolveReviewerMcqMetadata(card)
    }
    val isMcqCard = mcqMetadata != null
    val activeTimerKind = if (isMcqCard) StudyTimerKind.MULTIPLE_CHOICE else StudyTimerKind.FLASHCARD
    val activeTimerPref = timerPreferences.forKind(activeTimerKind)
    val currentCardTimerKey = "${card.id}_$index"
    val expiredTimerCards = remember(session.id) { mutableStateMapOf<String, Boolean>() }
    var activeTimerPulseCardKey by remember(session.id) { mutableStateOf<String?>(null) }
    var activeTimerPulseToken by remember(session.id) { mutableIntStateOf(0) }
    LaunchedEffect(currentCardTimerKey) {
        if (activeTimerPulseCardKey != currentCardTimerKey) {
            activeTimerPulseCardKey = null
        }
    }
    val isCurrentTimerExpired = activeTimerPref.enabled && expiredTimerCards[currentCardTimerKey] == true
    val currentTimerPulseToken = if (isCurrentTimerExpired && activeTimerPulseCardKey == currentCardTimerKey) {
        activeTimerPulseToken
    } else {
        0
    }

    Column(
        verticalArrangement = Arrangement.SpaceBetween,
        modifier = Modifier.fillMaxSize().padding(16.dp)
    ) {
        val skippedPart = if (scoreSummary.skippedCount > 0) " • ${scoreSummary.skippedCount}S" else ""
        ReviewerTopChrome(
            modeLabel = "CRAM",
            currentIndex = index,
            totalCount = orderedCards.size,
            onFinish = onFinish,
            cardKey = currentCardTimerKey,
            sessionKey = session.id,
            timerKind = activeTimerKind,
            timerEnabled = activeTimerPref.enabled,
            timerDurationSec = activeTimerPref.durationSec,
            onToggleTimer = { enabled -> onToggleTimer(activeTimerKind, enabled) },
            onSelectTimerDuration = { seconds -> onSelectTimerDuration(activeTimerKind, seconds) },
            onRestoreTimerDefault = { onResetTimerDuration(activeTimerKind) },
            isAnswerRevealed = isRationaleRevealed,
            onTimerExpired = { expiredKey ->
                // Do not auto-skip or force-reveal rationale; keep the user on the question with a red pop alert.
                expiredTimerCards[expiredKey] = true
                activeTimerPulseCardKey = expiredKey
                activeTimerPulseToken += 1
            },
            onTimerExpiredStateChanged = { expired ->
                if (expired) {
                    expiredTimerCards[currentCardTimerKey] = true
                } else {
                    if (activeTimerPulseCardKey == currentCardTimerKey) {
                        activeTimerPulseCardKey = null
                    }
                    if (activeTimerPref.enabled) {
                        expiredTimerCards.remove(currentCardTimerKey)
                    }
                }
            },
            scoreBadgeText = "${scoreSummary.correctCount}R • ${scoreSummary.wrongCount}W$skippedPart • ${scoreSummary.scoreOutOf100}/100",
            onShuffleRemaining = if (orderedCards.size - index > 1) {
                {
                    navController.onShuffleRemaining(index)
                    pendingTargetIndex = index
                    onShuffleQueue(session.id, index)
                }
            } else null
        )

        RushModernCard(
            shape = RoundedCornerShape(22.dp),
            modifier = Modifier
                .fillMaxWidth()
                .weight(1f)
                .padding(vertical = 10.dp)
                .timerExpirationBorder(
                    isExpired = isCurrentTimerExpired,
                    expirationToken = currentTimerPulseToken,
                    cornerRadius = 22.dp
                )
                .then(
                    if (!isMcqCard) {
                        Modifier.clickable {
                            if (!isRationaleRevealed) {
                                onRevealRationale(session.id, card.id, index)
                            }
                        }
                    } else {
                        Modifier
                    }
                )
        ) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    RecallColorIndicatorBox(
                        difficulty = card.cramDifficulty,
                        overrideState = resolveAnswerIndicatorState(
                            isRevealed = isRationaleRevealed,
                            isRight = currentEvaluation == CramEvaluation.RIGHT,
                            isWrong = currentEvaluation == CramEvaluation.WRONG
                        ),
                        modifier = Modifier.weight(1f)
                    )
                    AssistChip(
                        onClick = {},
                        leadingIcon = {
                            Icon(
                                imageVector = if (isMcqCard) RushIcons.MultipleChoice else RushIcons.Flashcards,
                                contentDescription = null,
                                modifier = Modifier.size(16.dp)
                            )
                        },
                        label = {
                            Text(
                                text = when {
                                    isMcqCard -> "Multiple Choice"
                                    ClozeParser.hasClozeSyntax(card.front) -> "Cloze"
                                    else -> "Flashcard"
                                },
                                style = MaterialTheme.typography.labelSmall
                            )
                        },
                        colors = AssistChipDefaults.assistChipColors(
                            labelColor = MaterialTheme.colorScheme.onSurface,
                            leadingIconContentColor = MaterialTheme.colorScheme.primary
                        )
                    )
                }

                if (mcqMetadata != null) {
                    val stemText = mcqMetadata.question.ifBlank { card.front }
                    val isMultiSelect = remember(card.id, stemText, mcqMetadata) {
                        McqAdaptiveEngine.resolveEffectiveMultiSelect(stemText, mcqMetadata)
                    }
                    val selectedLabels = remember(selectedChoiceLabel) {
                        McqAdaptiveEngine.decodeSelectedLabels(selectedChoiceLabel)
                    }
                    if (isMultiSelect) {
                        Surface(
                            shape = RoundedCornerShape(8.dp),
                            color = MaterialTheme.colorScheme.surfaceVariant,
                            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)
                        ) {
                            Text(
                                text = "SELECT ALL THAT APPLY",
                                style = MaterialTheme.typography.labelSmall,
                                fontWeight = FontWeight.Bold,
                                color = MaterialTheme.colorScheme.onSurface,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                            )
                        }
                    }
                    FormattedCardText(
                        text = stemText,
                        style = MaterialTheme.typography.titleLarge,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    if (frontFiles.isNotEmpty()) {
                        LocalCardImageRow(files = frontFiles)
                    }

                    // MCQ Cram selected-choice styling: white edge before rating, GREEN when marked Right, RED when marked Wrong (no checkmarks; isolated to current card)
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        mcqMetadata.choices.forEach { choice ->
                            val normalizedChoiceLabel = choice.label.trim().uppercase()
                            val isSelected = normalizedChoiceLabel in selectedLabels
                            val isRightChoice = isSelected && currentEvaluation == CramEvaluation.RIGHT
                            val isWrongChoice = isSelected && currentEvaluation == CramEvaluation.WRONG
                            val choiceShape = RoundedCornerShape(12.dp)

                            val containerColor = when {
                                isRightChoice -> Color(0xFF22C55E).copy(alpha = if (tokens.isDark) 0.22f else 0.14f)
                                isWrongChoice -> Color(0xFFDC2626).copy(alpha = if (tokens.isDark) 0.26f else 0.14f)
                                isSelected && tokens.isDark -> Color.White.copy(alpha = 0.14f)
                                isSelected -> MaterialTheme.colorScheme.onSurface.copy(alpha = 0.08f)
                                tokens.isGlossy && tokens.isDark -> Color(0x18FFFFFF)
                                else -> MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f)
                            }
                            val borderColor = when {
                                isRightChoice -> if (tokens.isDark) Color(0xFF34D399) else Color(0xFF16834B)
                                isWrongChoice -> if (tokens.isDark) Color(0xFFEF4444) else Color(0xFFC43E43)
                                isSelected -> if (tokens.isDark) Color.White else MaterialTheme.colorScheme.onSurface
                                tokens.isGlossy -> tokens.borderTop.copy(alpha = 0.55f)
                                else -> MaterialTheme.colorScheme.outlineVariant
                            }
                            val feedbackGlowColor = when {
                                isRightChoice -> if (tokens.isDark) Color(0xFF22C55E) else Color(0xFF16A34A)
                                isWrongChoice -> if (tokens.isDark) Color(0xFFEF4444) else Color(0xFFDC2626)
                                else -> null
                            }
                            val badgeFillColor = when {
                                isRightChoice -> if (tokens.isDark) Color(0xFF22C55E) else Color(0xFF16834B)
                                isWrongChoice -> if (tokens.isDark) Color(0xFFDC2626) else Color(0xFFC43E43)
                                else -> Color.White
                            }
                            val badgeBorderColor = when {
                                isRightChoice -> if (tokens.isDark) Color(0xFF34D399) else Color(0xFF16834B)
                                isWrongChoice -> if (tokens.isDark) Color(0xFFEF4444) else Color(0xFFC43E43)
                                isSelected -> Color(0xFF0F172A)
                                else -> Color(0xFFCBD5E1)
                            }
                            val badgeTextColor = if (isRightChoice || isWrongChoice) Color.White else Color(0xFF0F172A)
                            val borderWidth = if (isSelected) 2.5.dp else 1.dp

                            Surface(
                                shape = choiceShape,
                                color = containerColor,
                                contentColor = MaterialTheme.colorScheme.onSurface,
                                border = BorderStroke(width = borderWidth, color = borderColor),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .mcqCramFeedbackGlow(glowColor = feedbackGlowColor, isDark = tokens.isDark)
                                    .clip(choiceShape)
                                    .clickable(enabled = !isRationaleRevealed) {
                                        if (isRationaleRevealed) return@clickable
                                        val nextEncoded = CramSessionEngine.toggleSelectedChoiceLabel(
                                            selectedChoiceLabel,
                                            normalizedChoiceLabel,
                                            isMultiSelect
                                        )
                                        onSelectChoice(session.id, card.id, index, nextEncoded.orEmpty(), null)
                                    }
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp)
                                ) {
                                    Surface(
                                        shape = if (isMultiSelect) RoundedCornerShape(6.dp) else RoundedCornerShape(50),
                                        color = badgeFillColor,
                                        border = BorderStroke(
                                            width = if (isSelected) 2.dp else 1.dp,
                                            color = badgeBorderColor
                                        ),
                                        modifier = Modifier.size(26.dp)
                                    ) {
                                        Box(contentAlignment = Alignment.Center) {
                                            Text(
                                                text = normalizedChoiceLabel,
                                                style = MaterialTheme.typography.labelMedium,
                                                fontWeight = FontWeight.Bold,
                                                color = badgeTextColor
                                            )
                                        }
                                    }
                                    Box(modifier = Modifier.weight(1f)) {
                                        FormattedCardText(
                                            text = if (isMultiSelect) "$normalizedChoiceLabel. ${choice.text}" else choice.text,
                                            style = MaterialTheme.typography.bodyLarge,
                                            color = MaterialTheme.colorScheme.onSurface
                                        )
                                    }
                                }
                            }
                        }
                    }

                    if (isRationaleRevealed) {
                        HorizontalDivider()
                        val answerText = mcqMetadata.rationale?.takeIf { it.isNotBlank() }
                            ?: card.back.takeIf { it.isNotBlank() }
                            ?: ""
                        val revealSections = remember(card.id, card.back, card.notes, mcqMetadata, answerText) {
                            buildMcqBackRevealSections(card, mcqMetadata, answerText)
                        }
                        SelectionContainer {
                            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                Surface(
                                    shape = RoundedCornerShape(10.dp),
                                    color = if (tokens.isGlossy && tokens.isDark) Color(0x1EFFFFFF) else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f),
                                    contentColor = MaterialTheme.colorScheme.onSurface,
                                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Column(
                                        modifier = Modifier.padding(12.dp),
                                        verticalArrangement = Arrangement.spacedBy(6.dp)
                                    ) {
                                        Row(
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                            verticalAlignment = Alignment.CenterVertically,
                                            modifier = Modifier.fillMaxWidth()
                                        ) {
                                            Text(
                                                text = "Answer & Rationale",
                                                style = MaterialTheme.typography.titleSmall,
                                                fontWeight = FontWeight.Bold,
                                                color = MaterialTheme.colorScheme.onSurface
                                            )
                                        }
                                        if (answerText.isNotBlank()) {
                                            FormattedCardText(
                                                text = answerText,
                                                style = MaterialTheme.typography.bodyMedium,
                                                color = MaterialTheme.colorScheme.onSurface
                                            )
                                        }
                                    }
                                }

                                revealSections.forEach { (sectionTitle, sectionBody) ->
                                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                        Text(
                                            text = sectionTitle,
                                            style = MaterialTheme.typography.labelLarge,
                                            fontWeight = FontWeight.SemiBold,
                                            color = MaterialTheme.colorScheme.primary
                                        )
                                        FormattedCardText(
                                            text = sectionBody,
                                            style = MaterialTheme.typography.bodyMedium,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant
                                        )
                                    }
                                }
                            }
                        }
                        if (backFiles.isNotEmpty()) {
                            LocalCardImageRow(files = backFiles)
                        }
                    } else {
                        Text(
                            text = if (selectedLabels.isEmpty()) {
                                "Select an answer choice or tap Show Answer"
                            } else {
                                "Selected ${selectedLabels.joinToString(", ")} — tap Show Answer when ready"
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                } else {
                    val isCloze = ClozeParser.hasClozeSyntax(card.front)
                    val displayFront = if (isCloze) {
                        if (isRationaleRevealed) ClozeParser.renderRevealed(card.front, null)
                        else ClozeParser.renderPrompt(card.front, null)
                    } else {
                        card.front
                    }
                    FormattedCardText(
                        text = displayFront,
                        style = MaterialTheme.typography.titleLarge,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    if (frontFiles.isNotEmpty()) {
                        LocalCardImageRow(files = frontFiles)
                    }
                    if (isRationaleRevealed) {
                        HorizontalDivider()
                        if (isCloze) {
                            val targetAns = ClozeParser.extractTargetAnswers(card.front, null)
                            if (targetAns.isNotBlank()) {
                                FormattedCardText(
                                    text = targetAns,
                                    style = MaterialTheme.typography.titleMedium,
                                    color = MaterialTheme.colorScheme.primary
                                )
                            }
                        }
                        if (card.back.isNotBlank() && (!isCloze || card.back != "Cloze deletion card")) {
                            FormattedCardText(
                                text = card.back,
                                style = MaterialTheme.typography.bodyLarge,
                                color = MaterialTheme.colorScheme.primary
                            )
                        }
                        if (backFiles.isNotEmpty()) {
                            LocalCardImageRow(files = backFiles)
                        }
                        if (card.notes.isNotBlank()) {
                            Text(
                                card.notes,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    } else {
                        Spacer(Modifier.height(12.dp))
                        Text(
                            "Tap card or Show Answer to reveal",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
        }

        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (!isRationaleRevealed) {
                OutlinedButton(
                    onClick = { onRevealRationale(session.id, card.id, index) },
                    shape = RoundedCornerShape(14.dp),
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.onBackground),
                    modifier = Modifier.fillMaxWidth().heightIn(min = 46.dp)
                ) {
                    Text(
                        text = "Show Answer",
                        fontWeight = FontWeight.SemiBold
                    )
                }
            } else {
                ManualEvaluationButtonRow(
                    currentEvaluation = currentEvaluation,
                    onSelectWrong = { onEvaluateQuestion(session.id, card.id, index, CramEvaluation.WRONG) },
                    onSelectRight = { onEvaluateQuestion(session.id, card.id, index, CramEvaluation.RIGHT) }
                )
            }

            Button(
                onClick = {
                    if (practicedCardIds[card.id] != true) {
                        practicedCardIds[card.id] = true
                        onRecordCramPractice(card)
                    }
                    if (currentEvaluation == null) {
                        onMarkQuestionSkipped(session.id, card.id, index)
                    }
                    if (index == orderedCards.lastIndex) {
                        pendingTargetIndex = null
                        onCompleteSession(session.id)
                    } else {
                        val nextIdx = navController.advance().coerceIn(0, orderedCards.lastIndex)
                        localIndex = nextIdx
                        pendingTargetIndex = nextIdx
                        onChangeIndex(session.id, nextIdx)
                    }
                },
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)
            ) {
                Text(
                    text = when {
                        index == orderedCards.lastIndex -> "Finish Cram"
                        isMcqCard -> "Next Question"
                        else -> "Next Card"
                    }
                )
            }
        }
    }
}

@Composable
private fun ManualEvaluationButtonRow(
    currentEvaluation: CramEvaluation?,
    onSelectWrong: () -> Unit,
    onSelectRight: () -> Unit
) {
    val isWrongSelected = currentEvaluation == CramEvaluation.WRONG
    val isRightSelected = currentEvaluation == CramEvaluation.RIGHT

    Row(
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Max)
    ) {
        Button(
            onClick = onSelectWrong,
            shape = RoundedCornerShape(14.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = if (isWrongSelected) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.surfaceVariant,
                contentColor = if (isWrongSelected) MaterialTheme.colorScheme.surface else MaterialTheme.colorScheme.onSurface
            ),
            border = BorderStroke(
                width = if (isWrongSelected) 2.dp else 1.dp,
                color = if (isWrongSelected) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.outlineVariant
            ),
            modifier = Modifier.weight(1f).fillMaxHeight().heightIn(min = 46.dp)
        ) {
            Icon(Icons.Rounded.Cancel, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(6.dp))
            RushSafeScaledText(
                text = "WRONG",
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.Bold,
                maxLines = 1
            )
        }

        Button(
            onClick = onSelectRight,
            shape = RoundedCornerShape(14.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = if (isRightSelected) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.surfaceVariant,
                contentColor = if (isRightSelected) MaterialTheme.colorScheme.surface else MaterialTheme.colorScheme.onSurface
            ),
            border = BorderStroke(
                width = if (isRightSelected) 2.dp else 1.dp,
                color = if (isRightSelected) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.outlineVariant
            ),
            modifier = Modifier.weight(1f).fillMaxHeight().heightIn(min = 46.dp)
        ) {
            Icon(Icons.Rounded.CheckCircle, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(6.dp))
            RushSafeScaledText(
                text = "RIGHT",
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.Bold,
                maxLines = 1
            )
        }
    }
}

@Composable
private fun CramResultsScreen(
    session: CramSessionEntity,
    summary: CramScoreSummary,
    orderedCards: List<CardEntity>,
    questionStatesByCardId: Map<String, CramQuestionStateEntity>,
    onChangeEvaluation: (cardId: String, orderIndex: Int, evaluation: CramEvaluation) -> Unit,
    onRestart: () -> Unit,
    onBackToDeck: () -> Unit
) {
    val tokens = LocalRushThemeTokens.current
    val easyInk = if (tokens.isDark) Color(0xFF66E2A0) else CramColors.Easy
    val diffInk = if (tokens.isDark) Color(0xFFFF8589) else CramColors.Difficult
    var isReviewingAnswers by remember(session.id) { mutableStateOf(false) }

    Column(
        modifier = Modifier.fillMaxSize().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier.fillMaxWidth()
        ) {
            TextButton(onClick = onBackToDeck) {
                Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = "Back to Deck")
                Spacer(Modifier.width(4.dp))
                Text("BACK TO DECK", fontWeight = FontWeight.Bold)
            }
            if (isReviewingAnswers) {
                TextButton(onClick = { isReviewingAnswers = false }) {
                    Text("Summary", fontWeight = FontWeight.SemiBold)
                }
            }
        }

        if (!isReviewingAnswers) {
            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                RushModernCard(shape = RoundedCornerShape(22.dp), modifier = Modifier.fillMaxWidth()) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                        modifier = Modifier.fillMaxWidth().padding(20.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.FactCheck,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.size(36.dp)
                        )
                        Text(
                            text = "Cram Results",
                            style = MaterialTheme.typography.headlineSmall,
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                        Text(
                            text = "${summary.scoreOutOf100}/100",
                            style = MaterialTheme.typography.displaySmall,
                            fontWeight = FontWeight.ExtraBold,
                            color = MaterialTheme.colorScheme.primary
                        )
                        Text(
                            text = "Accuracy: ${summary.accuracyPercent}%",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                    }
                }

                Column(verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Max)
                    ) {
                        CramStatTile(
                            label = "Total Questions",
                            value = "${summary.totalQuestions}",
                            valueColor = MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.weight(1f).fillMaxHeight()
                        )
                        CramStatTile(
                            label = "Correct",
                            value = "${summary.correctCount}",
                            valueColor = easyInk,
                            modifier = Modifier.weight(1f).fillMaxHeight()
                        )
                    }
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Max)
                    ) {
                        CramStatTile(
                            label = "Wrong",
                            value = "${summary.wrongCount}",
                            valueColor = diffInk,
                            modifier = Modifier.weight(1f).fillMaxHeight()
                        )
                        CramStatTile(
                            label = "Skipped / Unanswered",
                            value = "${summary.unevaluatedCount}",
                            valueColor = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.weight(1f).fillMaxHeight()
                        )
                    }
                }

                if (summary.unevaluatedCount > 0) {
                    val unansweredOnly = (summary.unevaluatedCount - summary.skippedCount).coerceAtLeast(0)
                    val breakdownText = when {
                        summary.skippedCount > 0 && unansweredOnly > 0 ->
                            "${summary.skippedCount} skipped, $unansweredOnly unanswered (${summary.evaluatedCount} scored)."
                        summary.skippedCount > 0 ->
                            "${summary.skippedCount} question(s) skipped (${summary.evaluatedCount} scored)."
                        else ->
                            "$unansweredOnly question(s) unanswered (${summary.evaluatedCount} scored)."
                    }
                    RushGlassSubSurface(shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth()) {
                        Text(
                            text = breakdownText,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(12.dp)
                        )
                    }
                }
            }
        } else {
            LazyColumn(
                verticalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.weight(1f).fillMaxWidth()
            ) {
                itemsIndexed(orderedCards, key = { _, c -> c.id }) { idx, card ->
                    val state = questionStatesByCardId[card.id]
                    val mcq = remember(card.id) { resolveReviewerMcqMetadata(card) }
                    val isCloze = remember(card.id) { ClozeParser.hasClozeSyntax(card.front) }
                    val correctLabel = remember(card.id, mcq) {
                        mcq?.let { resolveCorrectChoiceLabel(it, card.back) }
                    }
                    val correctText = remember(card.id, mcq, correctLabel, isCloze) {
                        when {
                            mcq != null -> buildCorrectAnswerDisplay(mcq, correctLabel, card.back)
                            isCloze -> ClozeParser.extractTargetAnswers(card.front, null).ifBlank { card.back }
                            else -> card.back
                        }
                    }
                    val eval = state?.evaluation

                    RushModernCard(shape = RoundedCornerShape(16.dp), modifier = Modifier.fillMaxWidth()) {
                        Column(
                            modifier = Modifier.padding(14.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text(
                                    text = "Question ${idx + 1}",
                                    style = MaterialTheme.typography.labelLarge,
                                    fontWeight = FontWeight.Bold,
                                    color = MaterialTheme.colorScheme.primary
                                )
                                val badgeColor = when (eval) {
                                    CramEvaluation.RIGHT -> easyInk
                                    CramEvaluation.WRONG -> diffInk
                                    null -> MaterialTheme.colorScheme.onSurfaceVariant
                                }
                                val badgeText = when (eval) {
                                    CramEvaluation.RIGHT -> "RIGHT"
                                    CramEvaluation.WRONG -> "WRONG"
                                    null -> if (state?.isSkipped == true) "SKIPPED" else "Unanswered"
                                }
                                Text(
                                    text = badgeText,
                                    style = MaterialTheme.typography.labelMedium,
                                    fontWeight = FontWeight.Bold,
                                    color = badgeColor
                                )
                            }

                            FormattedCardText(
                                text = when {
                                    mcq != null -> mcq.question.ifBlank { card.front }
                                    isCloze -> ClozeParser.renderRevealed(card.front, null)
                                    else -> card.front
                                },
                                style = MaterialTheme.typography.bodyLarge,
                                color = MaterialTheme.colorScheme.onSurface
                            )

                            if (mcq != null) {
                                val selLabels = McqAdaptiveEngine.decodeSelectedLabels(state?.selectedChoiceLabel)
                                val selSummary = selLabels.joinToString(", ") { label ->
                                    val text = mcq.choices.firstOrNull { it.label.equals(label, ignoreCase = true) }?.text
                                    if (!text.isNullOrBlank()) "$label. $text" else label
                                }
                                Text(
                                    text = if (selLabels.isNotEmpty()) {
                                        "Your Answer: $selSummary"
                                    } else {
                                        "Your Answer: None selected"
                                    },
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }

                            if (correctText.isNotBlank()) {
                                Text(
                                    text = "Answer: $correctText",
                                    style = MaterialTheme.typography.bodySmall,
                                    fontWeight = FontWeight.SemiBold,
                                    color = MaterialTheme.colorScheme.onSurface
                                )
                            }
                            if (mcq != null && !mcq.rationale.isNullOrBlank()) {
                                Text(
                                    text = "Rationale: ${mcq.rationale.trim()}",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }

                            ManualEvaluationButtonRow(
                                currentEvaluation = eval,
                                onSelectWrong = { onChangeEvaluation(card.id, idx, CramEvaluation.WRONG) },
                                onSelectRight = { onChangeEvaluation(card.id, idx, CramEvaluation.RIGHT) }
                            )
                        }
                    }
                }
            }
        }

        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            FilledTonalButton(
                onClick = { isReviewingAnswers = !isReviewingAnswers },
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth().heightIn(min = 46.dp)
            ) {
                Icon(Icons.Rounded.FactCheck, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text(
                    text = if (isReviewingAnswers) "HIDE ANSWERS" else "REVIEW ANSWERS",
                    fontWeight = FontWeight.Bold
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                OutlinedButton(
                    onClick = onRestart,
                    shape = RoundedCornerShape(14.dp),
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.onBackground),
                    modifier = Modifier.weight(1f).heightIn(min = 48.dp)
                ) {
                    Icon(Icons.Rounded.Replay, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("RESTART", fontWeight = FontWeight.Bold)
                }
                Button(
                    onClick = onBackToDeck,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.weight(1f).heightIn(min = 48.dp)
                ) {
                    Text("BACK TO DECK", fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

@Composable
private fun CramStatTile(
    label: String,
    value: String,
    valueColor: Color,
    modifier: Modifier = Modifier
) {
    RushGlassSubSurface(shape = RoundedCornerShape(14.dp), modifier = modifier) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically),
            modifier = Modifier.fillMaxSize().padding(horizontal = 8.dp, vertical = 12.dp)
        ) {
            RushSafeScaledText(
                text = value,
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold,
                color = valueColor,
                textAlign = TextAlign.Center,
                maxLines = 1
            )
            RushSafeScaledText(
                text = label,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
                maxLines = 2,
                minUnscaledSp = 10f
            )
        }
    }
}

@Composable
private fun RatingTile(
    label: String,
    interval: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    isSelected: Boolean = false
) {
    FilledTonalButton(
        onClick = onClick,
        shape = RoundedCornerShape(14.dp),
        border = if (isSelected) BorderStroke(2.dp, MaterialTheme.colorScheme.primary) else null,
        colors = ButtonDefaults.filledTonalButtonColors(
            containerColor = if (isSelected) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.secondaryContainer,
            contentColor = if (isSelected) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSecondaryContainer
        ),
        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 10.dp),
        modifier = modifier.heightIn(min = 48.dp)
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            RushSafeScaledText(
                text = label,
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center,
                maxLines = 1,
                minUnscaledSp = 10.5f
            )
            RushSafeScaledText(
                text = interval,
                style = MaterialTheme.typography.labelSmall,
                textAlign = TextAlign.Center,
                maxLines = 1,
                minUnscaledSp = 9.5f
            )
        }
    }
}

private fun formatRemainingCountdown(totalSec: Long): String {
    if (totalSec <= 0L) return "now..."
    val days = totalSec / 86400L
    val hours = (totalSec % 86400L) / 3600L
    val mins = (totalSec % 3600L) / 60L
    val secs = totalSec % 60L
    return when {
        days > 0 -> "${days}d ${hours}h"
        hours > 0 -> "${hours}h ${mins}m"
        mins > 0 -> "${mins}m ${secs}s"
        else -> "${secs}s"
    }
}

private fun formatScheduledAvailabilityTime(epochMs: Long): String {
    val zone = ZoneId.systemDefault()
    val target = Instant.ofEpochMilli(epochMs).atZone(zone)
    val today = LocalDate.now(zone)
    val timeFmt = DateTimeFormatter.ofPattern("h:mm a", Locale.getDefault())
    return if (target.toLocalDate() == today) {
        target.format(timeFmt)
    } else {
        target.format(DateTimeFormatter.ofPattern("MMM d, h:mm a", Locale.getDefault()))
    }
}

private fun formatScheduledDueDate(epochMs: Long): String {
    val zone = ZoneId.systemDefault()
    val target = Instant.ofEpochMilli(epochMs).atZone(zone)
    return target.format(DateTimeFormatter.ofPattern("MMM d, yyyy", Locale.getDefault()))
}

internal fun resolveReviewerMcqMetadata(card: CardEntity): McqMetadata? {
    val effectiveType = CardTypeDetector.resolveEffectiveCardType(card)
    if (effectiveType != CardType.MULTIPLE_CHOICE) return null
    val parsed = CardTypeDetector.parseMcqMetadata(card.typeMetadataJson)
        ?: CardTypeDetector.detect(
            front = card.front,
            back = card.back,
            notes = card.notes,
            existingMetadataJson = card.typeMetadataJson,
            currentCardType = card.cardType
        ).mcqMetadata
    return parsed?.takeIf { it.choices.isNotEmpty() }
}

private fun resolveCorrectChoiceLabel(mcq: McqMetadata, fallbackBack: String): String? =
    CardTypeDetector.resolveAnswerChoiceLabel(mcq, fallbackBack)

private fun buildCorrectAnswerDisplay(
    mcq: McqMetadata,
    correctChoiceLabel: String?,
    fallbackBack: String
): String {
    if (correctChoiceLabel != null) {
        val matched = mcq.choices.firstOrNull {
            it.label.trim().equals(correctChoiceLabel, ignoreCase = true)
        }
        if (matched != null) {
            return "${matched.label.trim().uppercase()}. ${matched.text.trim()}"
        }
    }
    return mcq.correctAnswer?.trim()?.takeIf { it.isNotEmpty() } ?: fallbackBack.trim()
}

internal fun buildMcqBackRevealSections(
    card: CardEntity,
    mcq: McqMetadata,
    correctDisplayText: String
): List<Pair<String, String>> {
    fun norm(value: String): String = value
        .trim()
        .removePrefix("Correct Answer:")
        .removePrefix("Answer:")
        .replace(Regex("\\s+"), " ")
        .trim()
        .lowercase()

    val sections = mutableListOf<Pair<String, String>>()
    val seenNormalized = mutableSetOf<String>()

    val normCorrectDisplay = norm(correctDisplayText)
    val normMatchedChoiceText = mcq.choices
        .firstOrNull {
            val l = it.label.trim()
            norm(correctDisplayText).startsWith("${l.lowercase()}.")
        }
        ?.text
        ?.let(::norm)

    val rawBack = card.back.trim()
    val isBareLabelOnly = rawBack.matches(Regex("^[A-Ha-h][.):]?$"))
    val normBack = norm(rawBack)
    val backRedundantWithCorrect = normBack.isEmpty() ||
        isBareLabelOnly ||
        normBack == normCorrectDisplay ||
        (normMatchedChoiceText != null && normBack == normMatchedChoiceText)

    if (!backRedundantWithCorrect) {
        sections += "Answer Details" to rawBack
        seenNormalized += normBack
    }

    val rationale = mcq.rationale?.trim().orEmpty()
    val normRationale = norm(rationale)
    if (rationale.isNotBlank() && normRationale != normCorrectDisplay && seenNormalized.add(normRationale)) {
        sections += "Rationale" to rationale
    }

    val notes = card.notes.trim()
    if (notes.isNotBlank() && seenNormalized.add(norm(notes))) {
        sections += "Notes" to notes
    }

    return sections
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ReviewerTopChrome(
    modeLabel: String,
    currentIndex: Int,
    totalCount: Int,
    onFinish: () -> Unit,
    cardKey: String,
    sessionKey: String,
    timerKind: StudyTimerKind,
    timerEnabled: Boolean,
    timerDurationSec: Int,
    onToggleTimer: (Boolean) -> Unit,
    onSelectTimerDuration: (Int) -> Unit,
    onRestoreTimerDefault: () -> Unit,
    isAnswerRevealed: Boolean,
    onTimerExpired: (String) -> Unit,
    onTimerExpiredStateChanged: (Boolean) -> Unit,
    scoreBadgeText: String? = null,
    onShuffleRemaining: (() -> Unit)? = null
) {
    val tokens = LocalRushThemeTokens.current
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        FlowRow(
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalArrangement = Arrangement.spacedBy(6.dp),
            modifier = Modifier.fillMaxWidth()
        ) {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
                modifier = Modifier.align(Alignment.CenterVertically)
            ) {
                TextButton(
                    onClick = onFinish,
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                    modifier = Modifier.align(Alignment.CenterVertically)
                ) {
                    Icon(
                        Icons.AutoMirrored.Rounded.ArrowBack,
                        contentDescription = "Back",
                        modifier = Modifier.size(20.dp)
                    )
                    Spacer(Modifier.width(4.dp))
                    Text("BACK", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
                }
                AssistChip(
                    onClick = {},
                    label = { Text(modeLabel, fontWeight = FontWeight.Bold) },
                    colors = AssistChipDefaults.assistChipColors(
                        labelColor = MaterialTheme.colorScheme.onBackground
                    ),
                    modifier = Modifier.align(Alignment.CenterVertically)
                )
                Text(
                    "${currentIndex + 1} / $totalCount",
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.onBackground,
                    modifier = Modifier.align(Alignment.CenterVertically)
                )
            }

            if (scoreBadgeText != null || onShuffleRemaining != null) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                    modifier = Modifier.align(Alignment.CenterVertically)
                ) {
                    if (scoreBadgeText != null) {
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = if (tokens.isDark) Color.White.copy(alpha = 0.14f) else MaterialTheme.colorScheme.surfaceVariant,
                            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)
                        ) {
                            Text(
                                text = scoreBadgeText,
                                style = MaterialTheme.typography.labelSmall,
                                fontWeight = FontWeight.SemiBold,
                                color = MaterialTheme.colorScheme.onSurface,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                            )
                        }
                    }
                    if (onShuffleRemaining != null) {
                        IconButton(onClick = onShuffleRemaining) {
                            Icon(
                                Icons.Rounded.Shuffle,
                                contentDescription = "Shuffle Remaining",
                                tint = MaterialTheme.colorScheme.onBackground
                            )
                        }
                    }
                }
            }
        }

        StudyTimerBar(
            cardKey = cardKey,
            sessionKey = sessionKey,
            timerKind = timerKind,
            enabled = timerEnabled,
            durationSec = timerDurationSec,
            onToggleEnabled = onToggleTimer,
            onSelectDuration = onSelectTimerDuration,
            onRestoreDefault = onRestoreTimerDefault,
            isAnswerRevealed = isAnswerRevealed,
            onTimerExpired = onTimerExpired,
            onExpiredStateChanged = onTimerExpiredStateChanged
        )

        LinearProgressIndicator(
            progress = { if (totalCount > 0) (currentIndex + 1).toFloat() / totalCount.toFloat() else 0f },
            trackColor = if (tokens.isGlossy && tokens.isDark) Color.White.copy(alpha = 0.14f) else MaterialTheme.colorScheme.surfaceVariant,
            modifier = Modifier.fillMaxWidth()
        )
    }
}

private fun Modifier.mcqCramFeedbackGlow(
    glowColor: Color?,
    isDark: Boolean
): Modifier {
    if (glowColor == null) return this
    return this.drawBehind {
        val cornerPx = 12.dp.toPx()
        val spreadOuter = 4.dp.toPx()
        val spreadInner = 2.dp.toPx()
        drawRoundRect(
            color = glowColor.copy(alpha = if (isDark) 0.24f else 0.18f),
            topLeft = Offset(-spreadOuter, -spreadOuter),
            size = Size(size.width + spreadOuter * 2f, size.height + spreadOuter * 2f),
            cornerRadius = CornerRadius(cornerPx + spreadOuter, cornerPx + spreadOuter)
        )
        drawRoundRect(
            color = glowColor.copy(alpha = if (isDark) 0.42f else 0.30f),
            topLeft = Offset(-spreadInner, -spreadInner),
            size = Size(size.width + spreadInner * 2f, size.height + spreadInner * 2f),
            cornerRadius = CornerRadius(cornerPx + spreadInner, cornerPx + spreadInner),
            style = Stroke(width = 2.dp.toPx())
        )
    }
}

