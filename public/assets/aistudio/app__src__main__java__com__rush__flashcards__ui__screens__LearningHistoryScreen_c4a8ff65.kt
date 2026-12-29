package com.rush.flashcards.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items as gridItems
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.AccountTree
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.ArrowDownward
import androidx.compose.material.icons.rounded.ArrowUpward
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Category
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Delete
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.Insights
import androidx.compose.material.icons.rounded.OpenInNew
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Warning
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.Hyphens
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.rush.flashcards.data.backup.DeckCategorizationRecordDto
import com.rush.flashcards.data.local.dao.DeckWithStats
import com.rush.flashcards.data.local.entity.CardEntity
import com.rush.flashcards.data.local.entity.CategoryEntity
import com.rush.flashcards.data.local.entity.CategoryLevel
import com.rush.flashcards.data.local.entity.DeckEntity
import com.rush.flashcards.data.local.entity.ReviewHistoryEntity
import com.rush.flashcards.domain.AnalyticsEngine
import com.rush.flashcards.domain.CategoryDeckHierarchy
import com.rush.flashcards.domain.CategoryLearningProgress
import com.rush.flashcards.domain.CourseAttentionItem
import com.rush.flashcards.domain.DailyReviewTrend
import com.rush.flashcards.domain.DeckAnalyticsSummary
import com.rush.flashcards.domain.DeckDetailAnalytics
import com.rush.flashcards.domain.DeckMasteryCategoryTab
import com.rush.flashcards.domain.DeckMasterySortMode
import com.rush.flashcards.domain.DeckOrganizer
import com.rush.flashcards.domain.HierarchyAnalyticsNode
import com.rush.flashcards.domain.HierarchyCategorizer
import com.rush.flashcards.domain.HierarchyChildrenBatch
import com.rush.flashcards.domain.HierarchyIndexEntry
import com.rush.flashcards.domain.HierarchyLevel
import com.rush.flashcards.domain.LazyHierarchyIndex
import com.rush.flashcards.domain.MajorTopicAttentionItem
import com.rush.flashcards.domain.ProgressSortOrder
import com.rush.flashcards.domain.StudyAnalyticsDashboard
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextAlign
import com.rush.flashcards.ui.components.AdaptiveFitText
import com.rush.flashcards.ui.components.CompactDeckCounters
import com.rush.flashcards.ui.components.CramColors
import com.rush.flashcards.ui.components.RushDialog
import com.rush.flashcards.ui.components.RushGlassSubSurface
import com.rush.flashcards.ui.components.RushModernCard
import com.rush.flashcards.ui.components.StudyHeatmap
import com.rush.flashcards.domain.GuideTargets
import com.rush.flashcards.ui.guide.guideTarget
import com.rush.flashcards.ui.theme.LocalRushThemeTokens
import java.time.LocalDate
import java.util.*

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun LearningHistoryScreen(
    dashboard: StudyAnalyticsDashboard?,
    selectedDetail: DeckDetailAnalytics?,
    categories: List<CategoryEntity> = emptyList(),
    onRequestRefreshDashboard: () -> Unit = {},
    onSelectDeckForDetail: (String?) -> Unit = {},
    heatmapCounts: Map<LocalDate, Int>,
    totalCardsCount: Int,
    totalReviews: Int,
    knownReviews: Int,
    onOpenDeck: (String) -> Unit = {},
    onConfirmDeckHierarchy: (String) -> Unit = {},
    onSetManualDeckHierarchy: (String, HierarchyLevel, Map<HierarchyLevel, String>) -> Unit = { _, _, _ -> },
    onResetDeckHierarchy: (String) -> Unit = {},
    onRedetectHierarchies: () -> Unit = {},
    hierarchyChildrenByParent: Map<String, HierarchyChildrenBatch> = emptyMap(),
    onLoadHierarchyChildren: (String, Boolean) -> Unit = { _, _ -> },
    onCollapseHierarchyChildren: (String) -> Unit = {},
    onTogglePinDeck: (String, Boolean) -> Unit = { _, _ -> },
    onTogglePinCategory: (String, Boolean) -> Unit = { _, _ -> },
    onCreateCategoryWithLevel: ((String, String?, CategoryLevel) -> Unit)? = null,
    onUpdateDeckCategoryAndHierarchy: ((String, String?, String?, String?, HierarchyLevel?, Map<HierarchyLevel, String>, String?, Boolean) -> Unit)? = null,
    onUncategorizeDeck: ((String) -> Unit)? = null,
    onSetDeckAsNormal: ((String) -> Unit)? = null,
    onCreateCategoryForDeck: ((String, String) -> Unit)? = null,
    onDeleteCategory: ((CategoryEntity) -> Unit)? = null
) {
    LaunchedEffect(Unit) {
        onRequestRefreshDashboard()
    }
    var selectedDeckId by remember { mutableStateOf<String?>(null) }
    var editingHierarchyDeckId by remember { mutableStateOf<String?>(null) }
    var progressSortOrder by remember { mutableStateOf(ProgressSortOrder.HIGHEST_FIRST) }
    var showCreateCategoryDialog by remember { mutableStateOf(false) }
    var hierarchyModalStack by remember { mutableStateOf<List<HierarchyAnalyticsNode>>(emptyList()) }
    val tokens = LocalRushThemeTokens.current

    LaunchedEffect(selectedDeckId) {
        onSelectDeckForDetail(selectedDeckId)
    }

    if (dashboard == null) {
        Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize()) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                CircularProgressIndicator()
                Text("Calculating statistics...", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        return
    }

    LaunchedEffect(dashboard.hierarchyIndex) {
        if (hierarchyModalStack.isNotEmpty()) {
            val reconciled = AnalyticsEngine.reconcileHierarchyModalStack(
                stack = hierarchyModalStack,
                index = dashboard.hierarchyIndex
            )
            hierarchyModalStack = reconciled
            reconciled.forEach { openNode ->
                onLoadHierarchyChildren(openNode.id, false)
            }
        }
    }

    // Pre-sorted off the UI thread inside AnalyticsEngine.buildDashboard to avoid composition-time sorting jank.
    val filteredProgramRoots = remember(
        dashboard.programRootsHighest,
        dashboard.programRootsLowest,
        dashboard.hierarchyTree,
        progressSortOrder
    ) {
        val preSorted = when (progressSortOrder) {
            ProgressSortOrder.HIGHEST_FIRST -> dashboard.programRootsHighest
            ProgressSortOrder.LOWEST_FIRST -> dashboard.programRootsLowest
        }
        if (preSorted.isNotEmpty() || dashboard.hierarchyTree.none { it.level == HierarchyLevel.PROGRAM }) {
            preSorted
        } else {
            filterAndSortProgramRoots(
                roots = dashboard.hierarchyTree,
                index = dashboard.hierarchyIndex,
                sortOrder = progressSortOrder,
                searchQuery = ""
            )
        }
    }
    var visibleProgramLimit by remember(progressSortOrder) { mutableStateOf(40) }
    val visibleProgramRoots = remember(filteredProgramRoots, visibleProgramLimit) {
        if (filteredProgramRoots.size <= visibleProgramLimit) {
            filteredProgramRoots
        } else {
            filteredProgramRoots.take(visibleProgramLimit)
        }
    }
    val remainingProgramCount = (filteredProgramRoots.size - visibleProgramRoots.size).coerceAtLeast(0)

    val openHierarchyNodeOrDeck: (String?, String?) -> Unit = remember(dashboard.hierarchyIndex, onOpenDeck, onLoadHierarchyChildren) {
        { nodeId, deckId ->
            val resolvedNode = nodeId?.let { AnalyticsEngine.findHierarchyNode(dashboard.hierarchyIndex, it) }
            if (resolvedNode != null && resolvedNode.childCount > 0) {
                val pathIds = ArrayList<String>()
                val seen = HashSet<String>()
                var cursorId: String? = resolvedNode.id
                while (cursorId != null && seen.add(cursorId)) {
                    pathIds.add(cursorId)
                    cursorId = dashboard.hierarchyIndex.entriesById[cursorId]?.parentId
                }
                val targetStack = pathIds.reversed().mapNotNull { id ->
                    AnalyticsEngine.findHierarchyNode(dashboard.hierarchyIndex, id)
                }
                if (targetStack.isNotEmpty()) {
                    hierarchyModalStack = targetStack
                    targetStack.forEach { openNode ->
                        onLoadHierarchyChildren(openNode.id, false)
                    }
                } else if (deckId != null) {
                    onOpenDeck(deckId)
                }
            } else if (deckId != null) {
                onOpenDeck(deckId)
            } else if (resolvedNode?.primaryDeckId != null) {
                onOpenDeck(resolvedNode.primaryDeckId)
            }
        }
    }

    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(0.dp),
        modifier = Modifier.fillMaxSize()
    ) {
        item(key = "stats_heatmap", contentType = "stats_heatmap") {
            Box(modifier = Modifier.padding(bottom = 14.dp)) {
                StudyHeatmap(
                    dailyCounts = heatmapCounts,
                    totalCardsInCollection = totalCardsCount
                )
            }
        }

        // Collection-wide Learned Progress Overview
        item(key = "stats_overview", contentType = "stats_overview") {
            val ov = dashboard.collectionOverview
            RushModernCard(
                shape = RoundedCornerShape(18.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 14.dp)
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Icon(Icons.Rounded.CheckCircle, contentDescription = null, tint = CramColors.Easy)
                            Text(
                                "Learning Progress",
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold,
                                color = MaterialTheme.colorScheme.onSurface
                            )
                        }
                        Text(
                            "${ov.overallLearningPercent}%",
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.Bold,
                            color = CramColors.Easy
                        )
                    }

                    val elig = ov.eligibleCards.coerceAtLeast(1)
                    val lPct = if (ov.eligibleCards > 0) ((ov.learnedCards * 100f) / elig).toInt() else 0
                    val dPct = if (ov.eligibleCards > 0) ((ov.difficultCards * 100f) / elig).toInt() else 0
                    val nPct = (100 - lPct - dPct).coerceAtLeast(0)
                    if (ov.eligibleCards > 0) {
                        SegmentedCategoryProgressBar(
                            learnedPercent = lPct,
                            difficultPercent = dPct,
                            needsReviewPercent = nPct
                        )
                    }

                    val statsFontScale = LocalDensity.current.fontScale
                    if (statsFontScale >= 1.25f) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Max)
                            ) {
                                StatMetricBox(
                                    label = "Learned",
                                    value = "${ov.learnedCards}",
                                    sub = "of ${ov.eligibleCards} reviewed",
                                    valueColor = CramColors.Easy,
                                    modifier = Modifier.weight(1f).fillMaxHeight()
                                )
                                StatMetricBox(
                                    label = "Difficult",
                                    value = "${ov.difficultCards}",
                                    sub = "Again / lapses",
                                    valueColor = CramColors.Difficult,
                                    modifier = Modifier.weight(1f).fillMaxHeight()
                                )
                            }
                            StatMetricBox(
                                label = "Needs Review",
                                value = "${ov.needsReviewCards}",
                                sub = "${ov.newCards} new",
                                modifier = Modifier.fillMaxWidth()
                            )
                        }
                    } else {
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Max)
                        ) {
                            StatMetricBox(
                                label = "Learned",
                                value = "${ov.learnedCards}",
                                sub = "of ${ov.eligibleCards} reviewed",
                                valueColor = CramColors.Easy,
                                modifier = Modifier.weight(1f).fillMaxHeight()
                            )
                            StatMetricBox(
                                label = "Difficult",
                                value = "${ov.difficultCards}",
                                sub = "Again / lapses",
                                valueColor = CramColors.Difficult,
                                modifier = Modifier.weight(1f).fillMaxHeight()
                            )
                            StatMetricBox(
                                label = "Needs Review",
                                value = "${ov.needsReviewCards}",
                                sub = "${ov.newCards} new",
                                modifier = Modifier.weight(1f).fillMaxHeight()
                            )
                        }
                    }
                    Text(
                        "Total unique cards: ${ov.totalCards} • Formula: (Learned / Eligible) × 100 (new cards excluded)",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }

        // Personalized Daily Subtopic Review Recommendations (lazy-sliced so each row measures only as scrolled in)
        val hasRecommendations = dashboard.recommendations.isNotEmpty()
        item(key = "stats_recommendations_header", contentType = "stats_rec_header") {
            UnifiedCategoricalSlice(
                isTop = true,
                isBottom = !hasRecommendations,
                showTopDivider = false,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = if (hasRecommendations) 0.dp else 14.dp)
            ) {
                Column(
                    modifier = Modifier.padding(
                        start = 16.dp,
                        end = 16.dp,
                        top = 16.dp,
                        bottom = if (hasRecommendations) 10.dp else 16.dp
                    ),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.weight(1f)
                        ) {
                            Icon(Icons.Rounded.Warning, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                            Text(
                                "Recommended to Review",
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold,
                                color = MaterialTheme.colorScheme.onSurface,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        Text(
                            "Refreshes daily",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    if (!hasRecommendations) {
                        Text(
                            "You're caught up — no subtopics need urgent review today.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
        }
        if (hasRecommendations) {
            val lastRecIdx = dashboard.recommendations.lastIndex
            itemsIndexed(
                items = dashboard.recommendations,
                key = { _, rec -> "stats_rec_${rec.deck.id}" },
                contentType = { _, _ -> "stats_rec_row" }
            ) { idx, rec ->
                val isBottom = idx == lastRecIdx
                val displayTitle = rec.subtopicTitle.ifBlank { rec.deck.title.trim() }
                val rowShape = RoundedCornerShape(12.dp)
                UnifiedCategoricalSlice(
                    isTop = false,
                    isBottom = isBottom,
                    showTopDivider = false,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(bottom = if (isBottom) 14.dp else 0.dp)
                ) {
                    RushGlassSubSurface(
                        shape = rowShape,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(
                                start = 16.dp,
                                end = 16.dp,
                                top = 0.dp,
                                bottom = if (isBottom) 16.dp else 10.dp
                            )
                            .clip(rowShape)
                            .clickable { onOpenDeck(rec.deck.id) }
                    ) {
                        val stackReviewAction = LocalDensity.current.fontScale >= 1.15f
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(10.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                DualConcentricProgressRing(
                                    learnedPercent = rec.learnedPercent,
                                    difficultPercent = rec.difficultPercent,
                                    modifier = Modifier.size(52.dp)
                                )
                                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                    Text(
                                        text = displayTitle,
                                        style = MaterialTheme.typography.bodyMedium.copy(
                                            lineBreak = LineBreak.Heading,
                                            hyphens = Hyphens.None
                                        ),
                                        fontWeight = FontWeight.SemiBold,
                                        color = MaterialTheme.colorScheme.onSurface,
                                        maxLines = 3,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    FlowRow(
                                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                                        verticalArrangement = Arrangement.spacedBy(2.dp)
                                    ) {
                                        LegendDotLabel(color = CramColors.Easy, text = "Learned ${rec.learnedPercent}%")
                                        LegendDotLabel(color = CramColors.Difficult, text = "Difficult ${rec.difficultPercent}%")
                                    }
                                    Text(
                                        text = rec.reason,
                                        style = MaterialTheme.typography.labelSmall.copy(
                                            lineBreak = LineBreak.Paragraph,
                                            hyphens = Hyphens.None
                                        ),
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        maxLines = 3,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                                if (!stackReviewAction) {
                                    FilledTonalButton(
                                        onClick = { onOpenDeck(rec.deck.id) },
                                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp)
                                    ) {
                                        Text("Review", style = MaterialTheme.typography.labelMedium)
                                    }
                                }
                            }
                            if (stackReviewAction) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.End
                                ) {
                                    FilledTonalButton(
                                        onClick = { onOpenDeck(rec.deck.id) },
                                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp)
                                    ) {
                                        Text("Review", style = MaterialTheme.typography.labelMedium)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // Categorical Learning Progress — ONE seamless unified container with lazy-rendered Program rows
        val hasPrograms = visibleProgramRoots.isNotEmpty()
        item(key = "categorical_learning_progress_header", contentType = "clp_header") {
            UnifiedCategoricalSlice(
                isTop = true,
                isBottom = !hasPrograms,
                showTopDivider = false,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = if (hasPrograms) 0.dp else 14.dp)
                    .guideTarget(GuideTargets.STATS_CATEGORICAL_SECTION)
            ) {
                CategoricalLearningProgressSectionHeader(
                    totalRoots = filteredProgramRoots.size,
                    sortOrder = progressSortOrder,
                    canCreateCategory = onCreateCategoryWithLevel != null,
                    onChangeSortOrder = { progressSortOrder = it },
                    onCreateCategoryClick = { showCreateCategoryDialog = true }
                )
                if (!hasPrograms) {
                    HorizontalDivider(
                        color = if (tokens.isGlossy && tokens.isDark) {
                            Color.White.copy(alpha = 0.09f)
                        } else {
                            MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.45f)
                        }
                    )
                    Text(
                        text = "No categorized programs yet. Create a Program category or import decks to track learning progress.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(16.dp)
                    )
                }
            }
        }

        if (hasPrograms) {
            val lastVisibleIndex = visibleProgramRoots.lastIndex
            itemsIndexed(
                items = visibleProgramRoots,
                key = { _, node -> "clp_prog_${node.id}" },
                contentType = { _, _ -> "clp_program_row" }
            ) { index, node ->
                val isContainerBottom = index == lastVisibleIndex && remainingProgramCount == 0
                UnifiedCategoricalSlice(
                    isTop = false,
                    isBottom = isContainerBottom,
                    showTopDivider = true,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(bottom = if (isContainerBottom) 14.dp else 0.dp)
                ) {
                    CategoricalProgramRowItem(
                        node = node,
                        onPrimaryClick = {
                            if (node.childCount > 0) {
                                hierarchyModalStack = AnalyticsEngine.pushHierarchyModalNode(
                                    stack = hierarchyModalStack,
                                    node = node
                                )
                                onLoadHierarchyChildren(node.id, false)
                            } else {
                                node.primaryDeckId?.let(onOpenDeck)
                            }
                        },
                        onOpenDeck = onOpenDeck,
                        onEditDeckHierarchy = { editingHierarchyDeckId = it },
                        onTogglePin = {
                            val did = node.primaryDeckId
                            val cid = node.categoryId
                            if (did != null) {
                                onTogglePinDeck(did, node.isPinned)
                            } else if (cid != null) {
                                onTogglePinCategory(cid, node.isPinned)
                            }
                        }
                    )
                }
            }
            if (remainingProgramCount > 0) {
                item(key = "categorical_learning_progress_load_more", contentType = "clp_footer") {
                    UnifiedCategoricalSlice(
                        isTop = false,
                        isBottom = true,
                        showTopDivider = true,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(bottom = 14.dp)
                    ) {
                        Row(
                            horizontalArrangement = Arrangement.Center,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 14.dp, vertical = 10.dp)
                        ) {
                            FilledTonalButton(
                                onClick = { visibleProgramLimit += 40 }
                            ) {
                                Text("Show more programs ($remainingProgramCount remaining)")
                            }
                        }
                    }
                }
            }
        }

        // Study Improvement & Performance — lazy-sliced so scrolling into view never drops frames
        val trend = dashboard.performanceTrend
        val hasCoursesAttention = dashboard.coursesNeedingAttention.isNotEmpty()
        val hasTopicsAttention = dashboard.majorTopicsNeedingAttention.isNotEmpty()

        item(key = "stats_study_improvement_header", contentType = "stats_improvement_header") {
            UnifiedCategoricalSlice(
                isTop = true,
                isBottom = false,
                showTopDivider = false,
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(
                    modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(Icons.Rounded.Insights, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                        Text(
                            "Study Improvement & Performance",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                    }

                    val trendFontScale = LocalDensity.current.fontScale
                    val accSub = if (trend.totalReviews >= 2) {
                        val sign = if (trend.accuracyDeltaPercent >= 0) "+" else ""
                        "${trend.earlyAccuracyPercent}% → ${trend.recentAccuracyPercent}% ($sign${trend.accuracyDeltaPercent}%)"
                    } else "Need 2+ reviews"
                    val diffSub = if (trend.totalReviews >= 2) {
                        val sign = if (trend.difficultyDelta > 0) "+" else ""
                        "${String.format("%.1f", trend.earlyAvgDifficulty)} → ${String.format("%.1f", trend.recentAvgDifficulty)} ($sign${String.format("%.1f", trend.difficultyDelta)})"
                    } else "FSRS scale 1–10"

                    if (trendFontScale >= 1.25f) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Max)
                            ) {
                                StatMetricBox(
                                    label = "Reviews",
                                    value = "${trend.totalReviews}",
                                    sub = "${trend.correctCount} pass • ${trend.againCount} again",
                                    modifier = Modifier.weight(1f).fillMaxHeight()
                                )
                                StatMetricBox(
                                    label = "Accuracy",
                                    value = "${trend.accuracyPercent}%",
                                    sub = accSub,
                                    valueColor = if (trend.accuracyDeltaPercent >= 0) CramColors.Easy else CramColors.Difficult,
                                    modifier = Modifier.weight(1f).fillMaxHeight()
                                )
                            }
                            StatMetricBox(
                                label = "Avg Difficulty",
                                value = String.format("%.1f", trend.recentAvgDifficulty),
                                sub = diffSub,
                                valueColor = if (trend.difficultyDelta <= 0.0) CramColors.Easy else CramColors.Moderate,
                                modifier = Modifier.fillMaxWidth()
                            )
                        }
                    } else {
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Max)
                        ) {
                            StatMetricBox(
                                label = "Reviews",
                                value = "${trend.totalReviews}",
                                sub = "${trend.correctCount} pass • ${trend.againCount} again",
                                modifier = Modifier.weight(1f).fillMaxHeight()
                            )
                            StatMetricBox(
                                label = "Accuracy",
                                value = "${trend.accuracyPercent}%",
                                sub = accSub,
                                valueColor = if (trend.accuracyDeltaPercent >= 0) CramColors.Easy else CramColors.Difficult,
                                modifier = Modifier.weight(1f).fillMaxHeight()
                            )
                            StatMetricBox(
                                label = "Avg Difficulty",
                                value = String.format("%.1f", trend.recentAvgDifficulty),
                                sub = diffSub,
                                valueColor = if (trend.difficultyDelta <= 0.0) CramColors.Easy else CramColors.Moderate,
                                modifier = Modifier.weight(1f).fillMaxHeight()
                            )
                        }
                    }

                    Text(
                        "Last 14 Days (Recalled vs Again)",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    DailyTrendBarChart(trends = dashboard.dailyTrends)
                }
            }
        }

        // A. Courses That Need More Attention (header + lazy rows)
        item(key = "stats_courses_attention_header", contentType = "stats_attention_header") {
            UnifiedCategoricalSlice(
                isTop = false,
                isBottom = false,
                showTopDivider = true,
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(
                    modifier = Modifier.padding(
                        start = 16.dp,
                        end = 16.dp,
                        top = 12.dp,
                        bottom = if (hasCoursesAttention) 8.dp else 12.dp
                    ),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = "Courses That Need More Attention",
                            style = MaterialTheme.typography.labelLarge,
                            fontWeight = FontWeight.Bold,
                            color = CramColors.Difficult
                        )
                        if (hasCoursesAttention) {
                            Text(
                                text = "${dashboard.coursesNeedingAttention.size} course${if (dashboard.coursesNeedingAttention.size == 1) "" else "s"}",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                    if (!hasCoursesAttention) {
                        Text(
                            text = if (trend.totalReviews < AnalyticsEngine.MIN_REVIEWS_FOR_PERFORMANCE) {
                                "Complete at least ${AnalyticsEngine.MIN_REVIEWS_FOR_PERFORMANCE} Recall reviews in a course to identify courses needing attention."
                            } else {
                                "No reviewed courses are currently struggling — keep up the steady pace."
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
        }
        if (hasCoursesAttention) {
            val lastCourseIdx = dashboard.coursesNeedingAttention.lastIndex
            itemsIndexed(
                items = dashboard.coursesNeedingAttention,
                key = { _, course -> "stats_course_attn_${course.id}" },
                contentType = { _, _ -> "stats_course_attn_row" }
            ) { idx, course ->
                UnifiedCategoricalSlice(
                    isTop = false,
                    isBottom = false,
                    showTopDivider = false,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(
                                start = 16.dp,
                                end = 16.dp,
                                bottom = if (idx == lastCourseIdx) 12.dp else 8.dp
                            )
                    ) {
                        CourseAttentionRow(
                            item = course,
                            onClick = { openHierarchyNodeOrDeck(course.nodeId, course.deckId) }
                        )
                    }
                }
            }
        }

        // B. Major Topics That Need More Attention (header + lazy rows)
        item(key = "stats_topics_attention_header", contentType = "stats_attention_header") {
            UnifiedCategoricalSlice(
                isTop = false,
                isBottom = !hasTopicsAttention,
                showTopDivider = true,
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(
                    modifier = Modifier.padding(
                        start = 16.dp,
                        end = 16.dp,
                        top = 12.dp,
                        bottom = if (hasTopicsAttention) 8.dp else 16.dp
                    ),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = "Major Topics That Need More Attention",
                            style = MaterialTheme.typography.labelLarge,
                            fontWeight = FontWeight.Bold,
                            color = CramColors.Moderate
                        )
                        if (hasTopicsAttention) {
                            Text(
                                text = "${dashboard.majorTopicsNeedingAttention.size} topic${if (dashboard.majorTopicsNeedingAttention.size == 1) "" else "s"}",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                    if (!hasTopicsAttention) {
                        Text(
                            text = if (trend.totalReviews < AnalyticsEngine.MIN_REVIEWS_FOR_PERFORMANCE) {
                                "Complete at least ${AnalyticsEngine.MIN_REVIEWS_FOR_PERFORMANCE} Recall reviews in a major topic to surface weak areas."
                            } else {
                                "No reviewed major topics currently show low accuracy or recurring mistakes."
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
        }
        if (hasTopicsAttention) {
            val lastTopicIdx = dashboard.majorTopicsNeedingAttention.lastIndex
            itemsIndexed(
                items = dashboard.majorTopicsNeedingAttention,
                key = { _, topic -> "stats_topic_attn_${topic.id}" },
                contentType = { _, _ -> "stats_topic_attn_row" }
            ) { idx, topic ->
                val isBottom = idx == lastTopicIdx
                UnifiedCategoricalSlice(
                    isTop = false,
                    isBottom = isBottom,
                    showTopDivider = false,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(
                                start = 16.dp,
                                end = 16.dp,
                                bottom = if (isBottom) 16.dp else 8.dp
                            )
                    ) {
                        MajorTopicAttentionRow(
                            item = topic,
                            onClick = { openHierarchyNodeOrDeck(topic.nodeId, topic.deckId) }
                        )
                    }
                }
            }
        }
    }

    if (hierarchyModalStack.isNotEmpty()) {
        NestedCategoryProgressModalStack(
            modalStack = hierarchyModalStack,
            hierarchyIndex = dashboard.hierarchyIndex,
            childrenByParent = hierarchyChildrenByParent,
            sortOrder = progressSortOrder,
            onChangeSortOrder = { progressSortOrder = it },
            onPushNode = { childNode ->
                hierarchyModalStack = AnalyticsEngine.pushHierarchyModalNode(
                    stack = hierarchyModalStack,
                    node = childNode
                )
                onLoadHierarchyChildren(childNode.id, false)
            },
            onNavigateToPath = { targetPath ->
                if (targetPath.isNotEmpty()) {
                    hierarchyModalStack = targetPath
                    targetPath.forEach { openNode ->
                        onLoadHierarchyChildren(openNode.id, false)
                    }
                }
            },
            onJumpToStackIndex = { targetIndex ->
                if (targetIndex in hierarchyModalStack.indices) {
                    hierarchyModalStack = hierarchyModalStack.take(targetIndex + 1)
                    val target = hierarchyModalStack.last()
                    onLoadHierarchyChildren(target.id, false)
                }
            },
            onPopModal = {
                hierarchyModalStack = AnalyticsEngine.popHierarchyModalNode(hierarchyModalStack)
            },
            onCloseAll = {
                hierarchyModalStack = emptyList()
            },
            onLoadChildren = { parentId, loadMore ->
                onLoadHierarchyChildren(parentId, loadMore)
            },
            onOpenDeck = { deckId ->
                hierarchyModalStack = emptyList()
                onOpenDeck(deckId)
            },
            onEditDeckHierarchy = { deckId ->
                editingHierarchyDeckId = deckId
            },
            onTogglePin = { node ->
                val did = node.primaryDeckId
                val cid = node.categoryId
                if (did != null) {
                    onTogglePinDeck(did, node.isPinned)
                } else if (cid != null) {
                    onTogglePinCategory(cid, node.isPinned)
                }
            }
        )
    }

    if (showCreateCategoryDialog && onCreateCategoryWithLevel != null) {
        CreateCategoryHierarchyDialog(
            categories = categories,
            onCreate = { name, parentId, level ->
                onCreateCategoryWithLevel(name, parentId, level)
                showCreateCategoryDialog = false
            },
            onDismiss = { showCreateCategoryDialog = false }
        )
    }

    selectedDetail?.let { detail ->
        RushDialog(
            onDismissRequest = { selectedDeckId = null },
            title = { Text(detail.summary.pathLabel) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        "${detail.summary.totalReviews} reviews • ${detail.summary.failedAttempts} failed • ${detail.summary.accuracyPercent}% accuracy",
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.SemiBold
                    )
                    Text(
                        "FSRS Difficulty: ${String.format("%.2f", detail.summary.avgFsrsDifficulty)} / 10 • Avg Stability: ${String.format("%.1f", detail.avgStabilityDays)}d",
                        style = MaterialTheme.typography.bodySmall
                    )
                    Text(
                        "Cards (${detail.summary.cardCount}): New ${detail.newCount} • Learning ${detail.learningCount} • Review ${detail.reviewCount} • Relearning ${detail.relearningCount}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    if (detail.challengingCards.isNotEmpty()) {
                        HorizontalDivider()
                        Text("Most Challenging Cards", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
                        detail.challengingCards.forEach { ch ->
                            Text(
                                "• ${ch.card.front} (${ch.failedCount} fails, Diff ${String.format("%.1f", ch.fsrsDifficulty)})",
                                style = MaterialTheme.typography.bodySmall,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { selectedDeckId = null }) { Text("Close") }
            }
        )
    }

    editingHierarchyDeckId?.let { targetId ->
        val allDeckSummaries = remember(dashboard) {
            (dashboard.majorDecks + dashboard.subdecks).distinctBy { it.deck.id }
        }
        val allDeckEntities = remember(allDeckSummaries) {
            allDeckSummaries.map { it.deck }
        }
        val deckSummary = allDeckSummaries.firstOrNull { it.deck.id == targetId }
        val record = dashboard.categorizationMetadata.records[targetId]
        if (deckSummary != null) {
            DeckCategoryUnifiedDialog(
                deck = deckSummary.deck,
                allDecks = allDeckEntities,
                categories = categories,
                record = record,
                allRecords = dashboard.categorizationMetadata.records,
                onSave = { progId, courseId, topicId, manualLevel, customNames, newParentId, updateParent ->
                    if (onUpdateDeckCategoryAndHierarchy != null) {
                        onUpdateDeckCategoryAndHierarchy(
                            targetId,
                            progId,
                            courseId,
                            topicId,
                            manualLevel,
                            customNames,
                            newParentId,
                            updateParent
                        )
                    } else if (manualLevel != null) {
                        onSetManualDeckHierarchy(targetId, manualLevel, customNames)
                    } else {
                        onResetDeckHierarchy(targetId)
                    }
                    editingHierarchyDeckId = null
                },
                onResetToAuto = {
                    onResetDeckHierarchy(targetId)
                    editingHierarchyDeckId = null
                },
                onUncategorize = {
                    onUncategorizeDeck?.invoke(targetId)
                    editingHierarchyDeckId = null
                },
                onSetNormal = {
                    onSetDeckAsNormal?.invoke(targetId)
                    editingHierarchyDeckId = null
                },
                onCreateCategory = { name ->
                    if (onCreateCategoryForDeck != null) {
                        onCreateCategoryForDeck(targetId, name)
                    } else if (onCreateCategoryWithLevel != null) {
                        val (lvl, parentId) = HierarchyCategorizer.inferCategoryTargetForDeck(
                            deckId = targetId,
                            decks = allDeckEntities,
                            categories = categories,
                            existingMetadata = dashboard.categorizationMetadata
                        )
                        onCreateCategoryWithLevel(name, parentId, lvl)
                    }
                    editingHierarchyDeckId = null
                },
                onDeleteCategory = { cat ->
                    onDeleteCategory?.invoke(cat)
                    editingHierarchyDeckId = null
                },
                onDismiss = { editingHierarchyDeckId = null }
            )
        }
    }
}

@Composable
private fun DualConcentricProgressRing(
    learnedPercent: Int,
    difficultPercent: Int,
    modifier: Modifier = Modifier
) {
    val tokens = LocalRushThemeTokens.current
    val trackColor = if (tokens.isGlossy && tokens.isDark) {
        Color.White.copy(alpha = 0.14f)
    } else {
        MaterialTheme.colorScheme.surfaceVariant
    }
    val outerSweep = (learnedPercent.coerceIn(0, 100) / 100f) * 360f
    val innerSweep = (difficultPercent.coerceIn(0, 100) / 100f) * 360f

    Box(contentAlignment = Alignment.Center, modifier = modifier) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            val outerStroke = 5.dp.toPx()
            val innerStroke = 5.dp.toPx()
            val outerInset = outerStroke / 2f
            val innerInset = outerStroke + 4.dp.toPx() + innerStroke / 2f

            drawArc(
                color = trackColor,
                startAngle = 0f,
                sweepAngle = 360f,
                useCenter = false,
                topLeft = Offset(outerInset, outerInset),
                size = Size(size.width - outerInset * 2f, size.height - outerInset * 2f),
                style = Stroke(width = outerStroke, cap = StrokeCap.Round)
            )
            if (outerSweep > 0f) {
                drawArc(
                    color = CramColors.Easy,
                    startAngle = -90f,
                    sweepAngle = outerSweep,
                    useCenter = false,
                    topLeft = Offset(outerInset, outerInset),
                    size = Size(size.width - outerInset * 2f, size.height - outerInset * 2f),
                    style = Stroke(width = outerStroke, cap = StrokeCap.Round)
                )
            }

            if (size.width > innerInset * 2f) {
                drawArc(
                    color = trackColor,
                    startAngle = 0f,
                    sweepAngle = 360f,
                    useCenter = false,
                    topLeft = Offset(innerInset, innerInset),
                    size = Size(size.width - innerInset * 2f, size.height - innerInset * 2f),
                    style = Stroke(width = innerStroke, cap = StrokeCap.Round)
                )
                if (innerSweep > 0f) {
                    drawArc(
                        color = CramColors.Difficult,
                        startAngle = -90f,
                        sweepAngle = innerSweep,
                        useCenter = false,
                        topLeft = Offset(innerInset, innerInset),
                        size = Size(size.width - innerInset * 2f, size.height - innerInset * 2f),
                        style = Stroke(width = innerStroke, cap = StrokeCap.Round)
                    )
                }
            }
        }
    }
}

@Composable
private fun LegendDotLabel(color: Color, text: String) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        Box(modifier = Modifier.size(8.dp).clip(CircleShape).background(color))
        Text(text, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun SegmentedCategoryProgressBar(
    learnedPercent: Int,
    difficultPercent: Int,
    needsReviewPercent: Int
) {
    val tokens = LocalRushThemeTokens.current
    val track = if (tokens.isGlossy && tokens.isDark) {
        Color.White.copy(alpha = 0.14f)
    } else {
        MaterialTheme.colorScheme.surfaceVariant
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(10.dp)
            .clip(RoundedCornerShape(5.dp))
            .background(track)
    ) {
        if (learnedPercent > 0) {
            Box(
                modifier = Modifier
                    .weight(learnedPercent.toFloat())
                    .fillMaxHeight()
                    .background(CramColors.Easy)
            )
        }
        if (difficultPercent > 0) {
            Box(
                modifier = Modifier
                    .weight(difficultPercent.toFloat())
                    .fillMaxHeight()
                    .background(CramColors.Difficult)
            )
        }
        if (needsReviewPercent > 0) {
            Box(
                modifier = Modifier
                    .weight(needsReviewPercent.toFloat())
                    .fillMaxHeight()
                    .background(track)
            )
        }
    }
}

@Composable
private fun StatMetricBox(
    label: String,
    value: String,
    sub: String,
    valueColor: Color = MaterialTheme.colorScheme.primary,
    modifier: Modifier = Modifier
) {
    val fontScale = LocalDensity.current.fontScale
    val minBoxHeight = (94f * fontScale.coerceIn(0.95f, 1.25f)).dp
    RushGlassSubSurface(
        shape = RoundedCornerShape(12.dp),
        modifier = modifier.heightIn(min = minBoxHeight)
    ) {
        Column(
            modifier = Modifier.fillMaxSize().padding(10.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically)
        ) {
            Text(
                text = label,
                style = MaterialTheme.typography.labelSmall.copy(
                    lineBreak = LineBreak.Heading,
                    hyphens = Hyphens.None
                ),
                maxLines = 2,
                softWrap = true,
                overflow = TextOverflow.Clip,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.fillMaxWidth()
            )
            Text(
                text = value,
                style = MaterialTheme.typography.titleMedium,
                maxLines = 1,
                softWrap = false,
                overflow = TextOverflow.Ellipsis,
                fontWeight = FontWeight.Bold,
                color = valueColor,
                modifier = Modifier.fillMaxWidth()
            )
            Text(
                text = sub,
                style = MaterialTheme.typography.labelSmall.copy(
                    fontSize = 10.5.sp,
                    lineHeight = 13.5.sp,
                    lineBreak = LineBreak.Paragraph,
                    hyphens = Hyphens.None
                ),
                maxLines = 3,
                overflow = TextOverflow.Ellipsis,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.fillMaxWidth()
            )
        }
    }
}

@Composable
private fun CourseAttentionRow(
    item: CourseAttentionItem,
    onClick: () -> Unit
) {
    val tokens = LocalRushThemeTokens.current
    val shape = RoundedCornerShape(12.dp)
    val trackColor = if (tokens.isGlossy && tokens.isDark) {
        Color.White.copy(alpha = 0.12f)
    } else {
        MaterialTheme.colorScheme.surfaceVariant
    }
    val accColor = when {
        item.accuracyPercent < 60 -> CramColors.Difficult
        item.accuracyPercent < 75 -> CramColors.Moderate
        else -> CramColors.Easy
    }
    val barProgress = item.accuracyPercent.coerceIn(0, 100)
    RushGlassSubSurface(
        shape = shape,
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .clickable(onClick = onClick)
    ) {
        Column(
            verticalArrangement = Arrangement.spacedBy(6.dp),
            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        text = item.courseTitle,
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                    if (!item.programTitle.isNullOrBlank()) {
                        Text(
                            text = item.programTitle,
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Text(
                        text = "${item.accuracyPercent}% acc",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.Bold,
                        color = accColor
                    )
                    Icon(
                        imageVector = Icons.Rounded.ChevronRight,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(16.dp)
                    )
                }
            }

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(5.dp)
                    .clip(RoundedCornerShape(3.dp))
                    .background(trackColor)
            ) {
                if (barProgress > 0) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth(barProgress / 100f)
                            .fillMaxHeight()
                            .clip(RoundedCornerShape(3.dp))
                            .background(accColor)
                    )
                }
            }

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(
                    text = item.reason,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )
                Text(
                    text = "${item.masteryPercent}% mastered",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
}

@Composable
private fun MajorTopicAttentionRow(
    item: MajorTopicAttentionItem,
    onClick: () -> Unit
) {
    val tokens = LocalRushThemeTokens.current
    val shape = RoundedCornerShape(12.dp)
    val trackColor = if (tokens.isGlossy && tokens.isDark) {
        Color.White.copy(alpha = 0.12f)
    } else {
        MaterialTheme.colorScheme.surfaceVariant
    }
    val accColor = when {
        item.accuracyPercent < 60 -> CramColors.Difficult
        item.accuracyPercent < 75 -> CramColors.Moderate
        else -> CramColors.Easy
    }
    val barProgress = item.accuracyPercent.coerceIn(0, 100)
    RushGlassSubSurface(
        shape = shape,
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .clickable(onClick = onClick)
    ) {
        Column(
            verticalArrangement = Arrangement.spacedBy(6.dp),
            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    if (!item.courseTitle.isNullOrBlank()) {
                        Text(
                            text = item.courseTitle,
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.Medium,
                            color = MaterialTheme.colorScheme.primary,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    Text(
                        text = item.majorTopicTitle,
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Text(
                        text = "${item.accuracyPercent}% acc",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.Bold,
                        color = accColor
                    )
                    Icon(
                        imageVector = Icons.Rounded.ChevronRight,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(16.dp)
                    )
                }
            }

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(5.dp)
                    .clip(RoundedCornerShape(3.dp))
                    .background(trackColor)
            ) {
                if (barProgress > 0) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth(barProgress / 100f)
                            .fillMaxHeight()
                            .clip(RoundedCornerShape(3.dp))
                            .background(accColor)
                    )
                }
            }

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(
                    text = item.reason,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )
                Text(
                    text = "${item.masteryPercent}% mastered",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
}

/**
 * Lightweight seamless container slice for Categorical Learning Progress.
 * Renders header, lazy Program rows, and optional Load More footer inside ONE unified
 * rounded outer container with crisp hairlines — avoiding per-row card elevation, glossy
 * sheen overdraw, and visual fragmentation while preserving LazyColumn virtualization.
 */
@Composable
private fun UnifiedCategoricalSlice(
    isTop: Boolean,
    isBottom: Boolean,
    showTopDivider: Boolean,
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit
) {
    val tokens = LocalRushThemeTokens.current
    val cornerDp = 18.dp
    val sliceShape = remember(isTop, isBottom) {
        RoundedCornerShape(
            topStart = if (isTop) cornerDp else 0.dp,
            topEnd = if (isTop) cornerDp else 0.dp,
            bottomStart = if (isBottom) cornerDp else 0.dp,
            bottomEnd = if (isBottom) cornerDp else 0.dp
        )
    }
    val containerFill = if (tokens.isGlossy) {
        tokens.surfaceTop
    } else {
        MaterialTheme.colorScheme.surface
    }
    val outerBorderColor = if (tokens.isGlossy) {
        tokens.borderBottom
    } else {
        MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.55f)
    }
    val topHighlightColor = if (tokens.isGlossy) {
        tokens.borderTop
    } else {
        outerBorderColor
    }
    val dividerColor = if (tokens.isGlossy && tokens.isDark) {
        Color.White.copy(alpha = 0.09f)
    } else {
        MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.42f)
    }
    val contentColor = if (tokens.isGlossy && tokens.isDark) {
        Color.White
    } else {
        MaterialTheme.colorScheme.onSurface
    }

    Box(
        modifier = modifier
            .clip(sliceShape)
            .background(containerFill)
            .drawWithCache {
                val strokePx = 1.dp.toPx()
                val dividerPx = 0.75.dp.toPx()
                val half = strokePx / 2f
                val radiusPx = cornerDp.toPx()
                val w = size.width
                val h = size.height
                val strokeStyle = Stroke(width = strokePx)
                val cachedPath = when {
                    isTop && isBottom -> null
                    isTop -> Path().apply {
                        moveTo(half, h)
                        lineTo(half, radiusPx)
                        arcTo(
                            rect = Rect(half, half, radiusPx * 2f - half, radiusPx * 2f - half),
                            startAngleDegrees = 180f,
                            sweepAngleDegrees = 90f,
                            forceMoveTo = false
                        )
                        lineTo(w - radiusPx, half)
                        arcTo(
                            rect = Rect(w - radiusPx * 2f + half, half, w - half, radiusPx * 2f - half),
                            startAngleDegrees = 270f,
                            sweepAngleDegrees = 90f,
                            forceMoveTo = false
                        )
                        lineTo(w - half, h)
                    }
                    isBottom -> Path().apply {
                        moveTo(half, 0f)
                        lineTo(half, h - radiusPx)
                        arcTo(
                            rect = Rect(half, h - radiusPx * 2f + half, radiusPx * 2f - half, h - half),
                            startAngleDegrees = 180f,
                            sweepAngleDegrees = -90f,
                            forceMoveTo = false
                        )
                        lineTo(w - radiusPx, h - half)
                        arcTo(
                            rect = Rect(w - radiusPx * 2f + half, h - radiusPx * 2f + half, w - half, h - half),
                            startAngleDegrees = 90f,
                            sweepAngleDegrees = -90f,
                            forceMoveTo = false
                        )
                        lineTo(w - half, 0f)
                    }
                    else -> null
                }
                val topLeft = Offset(half, half)
                val roundRectSize = Size((w - strokePx).coerceAtLeast(0f), (h - strokePx).coerceAtLeast(0f))
                val cornerRadius = CornerRadius(radiusPx, radiusPx)

                onDrawWithContent {
                    drawContent()
                    if (showTopDivider) {
                        drawLine(
                            color = dividerColor,
                            start = Offset(strokePx, 0.5f),
                            end = Offset(w - strokePx, 0.5f),
                            strokeWidth = dividerPx
                        )
                    }
                    when {
                        isTop && isBottom -> {
                            drawRoundRect(
                                color = outerBorderColor,
                                topLeft = topLeft,
                                size = roundRectSize,
                                cornerRadius = cornerRadius,
                                style = strokeStyle
                            )
                        }
                        isTop && cachedPath != null -> {
                            drawPath(path = cachedPath, color = topHighlightColor, style = strokeStyle)
                        }
                        isBottom && cachedPath != null -> {
                            drawPath(path = cachedPath, color = outerBorderColor, style = strokeStyle)
                        }
                        else -> {
                            drawLine(
                                color = outerBorderColor,
                                start = Offset(half, 0f),
                                end = Offset(half, h),
                                strokeWidth = strokePx
                            )
                            drawLine(
                                color = outerBorderColor,
                                start = Offset(w - half, 0f),
                                end = Offset(w - half, h),
                                strokeWidth = strokePx
                            )
                        }
                    }
                }
            }
    ) {
        CompositionLocalProvider(LocalContentColor provides contentColor) {
            Column(modifier = Modifier.fillMaxWidth(), content = content)
        }
    }
}

@Composable
private fun DailyTrendBarChart(trends: List<DailyReviewTrend>) {
    val maxDay = remember(trends) { (trends.maxOfOrNull { it.totalCount } ?: 1).coerceAtLeast(1) }
    val tokens = LocalRushThemeTokens.current
    val emptyBarColor = if (tokens.isGlossy && tokens.isDark) {
        Color.White.copy(alpha = 0.14f)
    } else {
        MaterialTheme.colorScheme.surfaceVariant
    }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Canvas(
            modifier = Modifier
                .fillMaxWidth()
                .height(76.dp)
        ) {
            val count = trends.size
            if (count == 0) return@Canvas
            val gapPx = 4.dp.toPx()
            val barWidth = ((size.width - gapPx * (count - 1)) / count).coerceAtLeast(1f)
            val emptyHeight = 4.dp.toPx()
            val cornerSmall = CornerRadius(2.dp.toPx(), 2.dp.toPx())
            val cornerBar = CornerRadius(3.dp.toPx(), 3.dp.toPx())

            trends.forEachIndexed { idx, day ->
                val x = idx * (barWidth + gapPx)
                if (day.totalCount == 0) {
                    drawRoundRect(
                        color = emptyBarColor,
                        topLeft = Offset(x, size.height - emptyHeight),
                        size = Size(barWidth, emptyHeight),
                        cornerRadius = cornerSmall
                    )
                } else {
                    val totalFrac = (day.totalCount.toFloat() / maxDay.toFloat()).coerceIn(0.10f, 1f)
                    val barHeight = size.height * totalFrac
                    val barTop = size.height - barHeight
                    val correctFrac = (day.correctCount.toFloat() / day.totalCount.toFloat()).coerceIn(0f, 1f)
                    val againFrac = 1f - correctFrac

                    if (day.againCount > 0 && day.correctCount > 0) {
                        val againHeight = (barHeight * againFrac.coerceAtLeast(0.08f)).coerceAtMost(barHeight)
                        val correctHeight = (barHeight - againHeight).coerceAtLeast(0f)
                        drawRoundRect(
                            color = CramColors.Difficult,
                            topLeft = Offset(x, barTop),
                            size = Size(barWidth, barHeight),
                            cornerRadius = cornerBar
                        )
                        drawRoundRect(
                            color = CramColors.Easy,
                            topLeft = Offset(x, barTop + againHeight),
                            size = Size(barWidth, correctHeight),
                            cornerRadius = cornerBar
                        )
                    } else {
                        drawRoundRect(
                            color = if (day.againCount > 0) CramColors.Difficult else CramColors.Easy,
                            topLeft = Offset(x, barTop),
                            size = Size(barWidth, barHeight),
                            cornerRadius = cornerBar
                        )
                    }
                }
            }
        }
        Row(horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
            Text("14d ago", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("■ Recalled", style = MaterialTheme.typography.labelSmall, color = CramColors.Easy)
                Text("■ Again", style = MaterialTheme.typography.labelSmall, color = CramColors.Difficult)
            }
            Text("Today", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

private fun coverageHealthColor(coveragePercent: Int): Color = when {
    coveragePercent < 25 -> CramColors.Difficult
    coveragePercent < 70 -> CramColors.Moderate
    else -> CramColors.Easy
}

@Composable
private fun BatteryHealthSectionCard(
    title: String,
    subtitle: String,
    items: List<DeckAnalyticsSummary>,
    emptyText: String,
    percentSelector: (DeckAnalyticsSummary) -> Int,
    colorSelector: @Composable (Int) -> Color,
    onOpenDeck: (String) -> Unit
) {
    var expanded by remember(items.size) { mutableStateOf(false) }
    val visibleItems = if (expanded || items.size <= 8) items else items.take(8)

    RushModernCard(shape = RoundedCornerShape(18.dp), modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        title,
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    Text(subtitle, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (items.size > 8) {
                    TextButton(
                        onClick = { expanded = !expanded },
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                    ) {
                        Text(
                            text = if (expanded) "Show less" else "Show all (${items.size})",
                            style = MaterialTheme.typography.labelMedium
                        )
                    }
                }
            }

            if (items.isEmpty()) {
                Text(emptyText, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            } else {
                BatteryHealthDeckGrid(
                    items = visibleItems,
                    percentSelector = percentSelector,
                    colorSelector = colorSelector,
                    onOpenDeck = onOpenDeck
                )
            }
        }
    }
}

@Composable
private fun BatteryHealthDeckGrid(
    items: List<DeckAnalyticsSummary>,
    percentSelector: (DeckAnalyticsSummary) -> Int,
    colorSelector: @Composable (Int) -> Color,
    onOpenDeck: (String) -> Unit
) {
    BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
        val columns = when {
            maxWidth >= 780.dp -> 4
            maxWidth >= 520.dp -> 3
            else -> 2
        }
        val rows = items.chunked(columns)
        Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            rows.forEach { rowItems ->
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(IntrinsicSize.Max)
                ) {
                    rowItems.forEach { item ->
                        val percent = percentSelector(item).coerceIn(0, 100)
                        val fillColor = colorSelector(percent)
                        BatteryHealthDeckCard(
                            title = item.deck.title,
                            percent = percent,
                            fillColor = fillColor,
                            onClick = { onOpenDeck(item.deck.id) },
                            modifier = Modifier.weight(1f).fillMaxHeight()
                        )
                    }
                    repeat(columns - rowItems.size) {
                        Spacer(modifier = Modifier.weight(1f))
                    }
                }
            }
        }
    }
}

@Composable
private fun BatteryHealthDeckCard(
    title: String,
    percent: Int,
    fillColor: Color,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val clampedPercent = percent.coerceIn(0, 100)
    val fontScale = LocalDensity.current.fontScale
    val minCardHeight = (78f * fontScale.coerceIn(0.95f, 1.25f)).dp
    val shape = RoundedCornerShape(14.dp)
    val tokens = LocalRushThemeTokens.current
    val trackColor = if (tokens.isGlossy && tokens.isDark) {
        Color.White.copy(alpha = 0.14f)
    } else {
        MaterialTheme.colorScheme.surfaceVariant
    }
    RushGlassSubSurface(
        shape = shape,
        modifier = modifier
            .heightIn(min = minCardHeight)
            .clip(shape)
            .clickable(onClick = onClick)
    ) {
        Column(
            verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically),
            modifier = Modifier.fillMaxSize().padding(horizontal = 12.dp, vertical = 10.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                AdaptiveFitText(
                    text = title,
                    style = MaterialTheme.typography.bodyMedium,
                    maxFontSize = 13.5.sp,
                    minFontSize = 11.sp,
                    maxLines = 3,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.weight(1f)
                )
                Text(
                    text = "${clampedPercent}%",
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.Bold,
                    color = fillColor
                )
            }

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(8.dp)
                    .clip(RoundedCornerShape(4.dp))
                    .background(trackColor)
            ) {
                if (clampedPercent > 0) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth(clampedPercent / 100f)
                            .fillMaxHeight()
                            .clip(RoundedCornerShape(4.dp))
                            .background(fillColor)
                    )
                }
            }
        }
    }
}

@Composable
private fun ProgressSortArrowsToggle(
    sortOrder: ProgressSortOrder,
    onChangeSortOrder: (ProgressSortOrder) -> Unit,
    modifier: Modifier = Modifier
) {
    val activeColor = MaterialTheme.colorScheme.primary
    val inactiveColor = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.45f)
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        modifier = modifier
    ) {
        IconButton(
            onClick = { onChangeSortOrder(ProgressSortOrder.HIGHEST_FIRST) },
            modifier = Modifier.size(32.dp)
        ) {
            Icon(
                imageVector = Icons.Rounded.ArrowDownward,
                contentDescription = "Sort highest progress first",
                tint = if (sortOrder == ProgressSortOrder.HIGHEST_FIRST) activeColor else inactiveColor,
                modifier = Modifier.size(18.dp)
            )
        }
        IconButton(
            onClick = { onChangeSortOrder(ProgressSortOrder.LOWEST_FIRST) },
            modifier = Modifier.size(32.dp)
        ) {
            Icon(
                imageVector = Icons.Rounded.ArrowUpward,
                contentDescription = "Sort lowest progress first",
                tint = if (sortOrder == ProgressSortOrder.LOWEST_FIRST) activeColor else inactiveColor,
                modifier = Modifier.size(18.dp)
            )
        }
    }
}

private fun matchingDecksForCategory(
    category: CategoryLearningProgress,
    allDecks: List<DeckAnalyticsSummary>
): List<DeckAnalyticsSummary> {
    if (category.topLevelDeckIds.isNotEmpty()) {
        return allDecks.filter { it.deck.id in category.topLevelDeckIds }
    }
    if (category.deckIds.isNotEmpty()) {
        return allDecks.filter { it.deck.id in category.deckIds }
    }
    return allDecks.filter {
        it.deck.categoryId == category.categoryId ||
            it.deck.programCategoryId == category.categoryId ||
            it.deck.courseCategoryId == category.categoryId ||
            it.deck.topicCategoryId == category.categoryId
    }
}

@Composable
private fun ProgramCoursesOrganizerDialog(
    program: CategoryLearningProgress,
    courses: List<CategoryLearningProgress>,
    sortOrder: ProgressSortOrder,
    onChangeSortOrder: (ProgressSortOrder) -> Unit,
    onSelectCourse: (CategoryLearningProgress) -> Unit,
    onOpenProgramDetails: () -> Unit,
    onDismiss: () -> Unit
) {
    val tokens = LocalRushThemeTokens.current
    val dialogShape = RoundedCornerShape(24.dp)
    val dialogSurfaceColor = if (tokens.isDark) {
        MaterialTheme.colorScheme.surfaceContainer.copy(alpha = 1f)
    } else {
        MaterialTheme.colorScheme.surface.copy(alpha = 1f)
    }
    val tileSurfaceColor = if (tokens.isDark) {
        MaterialTheme.colorScheme.surfaceContainerHigh.copy(alpha = 1f)
    } else {
        MaterialTheme.colorScheme.surfaceContainerLow.copy(alpha = 1f)
    }
    val dialogBorderColor = if (tokens.isDark) {
        Color.White.copy(alpha = 0.16f)
    } else {
        MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.9f)
    }
    val tileBorderColor = if (tokens.isDark) {
        Color.White.copy(alpha = 0.12f)
    } else {
        MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.75f)
    }
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(
            dismissOnBackPress = true,
            dismissOnClickOutside = true,
            usePlatformDefaultWidth = false
        )
    ) {
        BackHandler(enabled = true, onBack = onDismiss)
        key(program.categoryId) {
            Surface(
                shape = dialogShape,
                color = dialogSurfaceColor,
                contentColor = MaterialTheme.colorScheme.onSurface,
                border = BorderStroke(1.dp, dialogBorderColor),
                tonalElevation = 0.dp,
                shadowElevation = 12.dp,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 24.dp)
                    .heightIn(max = 640.dp)
            ) {
                Column(
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier.fillMaxWidth().padding(16.dp)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Icon(
                            Icons.Rounded.Category,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.primary
                        )
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = program.categoryName,
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold,
                                color = MaterialTheme.colorScheme.onSurface,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                text = "${courses.size} course${if (courses.size == 1) "" else "s"} • Tap a course to view decks",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        ProgressSortArrowsToggle(
                            sortOrder = sortOrder,
                            onChangeSortOrder = onChangeSortOrder
                        )
                        IconButton(onClick = onDismiss) {
                            Icon(
                                Icons.Rounded.Close,
                                contentDescription = "Close",
                                tint = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }

                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        SegmentedCategoryProgressBar(
                            learnedPercent = program.learnedPercent,
                            difficultPercent = program.difficultPercent,
                            needsReviewPercent = program.needsReviewPercent
                        )
                        Text(
                            text = "Program: ${program.topLevelDeckCount} deck${if (program.topLevelDeckCount == 1) "" else "s"} • " +
                                "${program.studiedCards}/${program.totalCards} studied • " +
                                "Learned ${program.learnedPercent}% • Difficult ${program.difficultCards} • Needs review ${program.needsReviewCards}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }

                    HorizontalDivider(color = dialogBorderColor)

                    if (courses.isNotEmpty()) {
                        LazyVerticalGrid(
                            columns = GridCells.Fixed(2),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .weight(1f, fill = false)
                        ) {
                            gridItems(
                                items = courses,
                                key = { it.categoryId ?: it.categoryName }
                            ) { course ->
                                val deckCount = course.topLevelDeckCount
                                val accentColor = coverageHealthColor(course.learnedPercent)
                                val tileShape = RoundedCornerShape(16.dp)
                                val tileInteraction = remember(course.categoryId) { MutableInteractionSource() }
                                val tilePressed by tileInteraction.collectIsPressedAsState()
                                Surface(
                                    shape = tileShape,
                                    color = tileSurfaceColor,
                                    contentColor = MaterialTheme.colorScheme.onSurface,
                                    border = BorderStroke(
                                        width = if (tilePressed) 1.5.dp else 1.dp,
                                        color = if (tilePressed) MaterialTheme.colorScheme.primary else tileBorderColor
                                    ),
                                    tonalElevation = 0.dp,
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(tileShape)
                                        .clickable(
                                            interactionSource = tileInteraction,
                                            indication = LocalIndication.current,
                                            onClickLabel = "Open course decks"
                                        ) {
                                            onSelectCourse(course)
                                        }
                                ) {
                                    Column(
                                        verticalArrangement = Arrangement.spacedBy(7.dp),
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .padding(12.dp)
                                    ) {
                                        Row(
                                            verticalAlignment = Alignment.Top,
                                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            modifier = Modifier.fillMaxWidth()
                                        ) {
                                            Text(
                                                text = course.categoryName,
                                                style = MaterialTheme.typography.bodyMedium,
                                                fontWeight = FontWeight.Bold,
                                                color = MaterialTheme.colorScheme.onSurface,
                                                maxLines = 2,
                                                overflow = TextOverflow.Ellipsis,
                                                modifier = Modifier.weight(1f)
                                            )
                                            Text(
                                                text = "${course.learnedPercent}%",
                                                style = MaterialTheme.typography.labelLarge,
                                                fontWeight = FontWeight.Bold,
                                                color = accentColor
                                            )
                                        }

                                        SegmentedCategoryProgressBar(
                                            learnedPercent = course.learnedPercent,
                                            difficultPercent = course.difficultPercent,
                                            needsReviewPercent = course.needsReviewPercent
                                        )

                                        Text(
                                            text = "${course.studiedCards}/${course.totalCards} studied",
                                            style = MaterialTheme.typography.labelSmall,
                                            fontWeight = FontWeight.Medium,
                                            color = MaterialTheme.colorScheme.onSurface
                                        )

                                        Text(
                                            text = "L ${course.learnedCards} • D ${course.difficultCards} • R ${course.needsReviewCards}",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )

                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                            modifier = Modifier.fillMaxWidth()
                                        ) {
                                            Text(
                                                text = "$deckCount deck${if (deckCount == 1) "" else "s"}",
                                                style = MaterialTheme.typography.labelSmall,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant
                                            )
                                            Text(
                                                text = "Decks",
                                                style = MaterialTheme.typography.labelSmall,
                                                fontWeight = FontWeight.SemiBold,
                                                color = MaterialTheme.colorScheme.primary
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    } else {
                        Column(
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            modifier = Modifier.fillMaxWidth().padding(vertical = 20.dp)
                        ) {
                            Text(
                                text = "No courses assigned to this program yet.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }

                    Row(
                        horizontalArrangement = Arrangement.End,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        TextButton(onClick = onOpenProgramDetails) {
                            Text("Program Details")
                        }
                        TextButton(onClick = onDismiss) {
                            Text("Close")
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun CourseDecksOrganizerDialog(
    course: CategoryLearningProgress,
    parentProgram: CategoryLearningProgress?,
    categories: List<CategoryEntity>,
    allDecks: List<DeckAnalyticsSummary>,
    sortOrder: ProgressSortOrder,
    onChangeSortOrder: (ProgressSortOrder) -> Unit,
    onOpenDeck: (String) -> Unit,
    onOpenCourseDetails: () -> Unit,
    onBackToProgram: (() -> Unit)?,
    onDismiss: () -> Unit
) {
    val tokens = LocalRushThemeTokens.current
    val dialogShape = RoundedCornerShape(24.dp)
    val dialogSurfaceColor = if (tokens.isDark) {
        MaterialTheme.colorScheme.surfaceContainer.copy(alpha = 1f)
    } else {
        MaterialTheme.colorScheme.surface.copy(alpha = 1f)
    }
    val tileSurfaceColor = if (tokens.isDark) {
        MaterialTheme.colorScheme.surfaceContainerHigh.copy(alpha = 1f)
    } else {
        MaterialTheme.colorScheme.surfaceContainerLow.copy(alpha = 1f)
    }
    val dialogBorderColor = if (tokens.isDark) {
        Color.White.copy(alpha = 0.16f)
    } else {
        MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.9f)
    }
    val tileBorderColor = if (tokens.isDark) {
        Color.White.copy(alpha = 0.12f)
    } else {
        MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.75f)
    }
    val summariesById = remember(allDecks) {
        allDecks.associateBy { it.deck.id }
    }
    val deckEntities = remember(allDecks) {
        allDecks.map { it.deck }
    }
    val hierarchy = remember(course.categoryId, parentProgram?.categoryId, deckEntities, categories) {
        val cid = course.categoryId ?: return@remember CategoryDeckHierarchy()
        AnalyticsEngine.resolveCategoryDeckHierarchy(
            categoryId = cid,
            decks = deckEntities,
            programId = parentProgram?.categoryId,
            categories = categories
        )
    }
    val representativeMainSummary = remember(hierarchy.representativeMainDeck, summariesById) {
        hierarchy.representativeMainDeck?.id?.let { summariesById[it] }
    }
    val sortedDirectChildren = remember(hierarchy.directChildDecks, summariesById, sortOrder) {
        val mapped = hierarchy.directChildDecks.mapNotNull { summariesById[it.id] }
        AnalyticsEngine.sortDeckSummariesByProgress(mapped, sortOrder)
    }
    val sortedTopLevelDecks = remember(hierarchy.topLevelDecks, summariesById, sortOrder) {
        val mapped = hierarchy.topLevelDecks.mapNotNull { summariesById[it.id] }
        AnalyticsEngine.sortDeckSummariesByProgress(mapped, sortOrder)
    }
    val handleBack = onBackToProgram ?: onDismiss

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(
            dismissOnBackPress = true,
            dismissOnClickOutside = true,
            usePlatformDefaultWidth = false
        )
    ) {
        BackHandler(enabled = true, onBack = handleBack)
        key(course.categoryId) {
            Surface(
                shape = dialogShape,
                color = dialogSurfaceColor,
                contentColor = MaterialTheme.colorScheme.onSurface,
                border = BorderStroke(1.dp, dialogBorderColor),
                tonalElevation = 0.dp,
                shadowElevation = 12.dp,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 24.dp)
                    .heightIn(max = 640.dp)
            ) {
                Column(
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier.fillMaxWidth().padding(16.dp)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        if (onBackToProgram != null) {
                            IconButton(
                                onClick = onBackToProgram,
                                modifier = Modifier.size(36.dp)
                            ) {
                                Icon(
                                    Icons.AutoMirrored.Rounded.ArrowBack,
                                    contentDescription = "Back to program courses",
                                    tint = MaterialTheme.colorScheme.onSurface
                                )
                            }
                        } else {
                            Icon(
                                Icons.Rounded.Category,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary
                            )
                        }
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = course.categoryName,
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold,
                                color = MaterialTheme.colorScheme.onSurface
                            )
                            val subtitle = when {
                                representativeMainSummary != null && sortedDirectChildren.isNotEmpty() -> {
                                    "1 main deck • ${sortedDirectChildren.size} subdeck${if (sortedDirectChildren.size == 1) "" else "s"}"
                                }
                                representativeMainSummary != null -> "1 main deck • Tap to open"
                                sortedTopLevelDecks.isNotEmpty() -> {
                                    "${sortedTopLevelDecks.size} deck${if (sortedTopLevelDecks.size == 1) "" else "s"} • Tap a deck to open"
                                }
                                else -> "No decks assigned"
                            }
                            Text(
                                text = if (parentProgram != null) "${parentProgram.categoryName} • $subtitle" else subtitle,
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        ProgressSortArrowsToggle(
                            sortOrder = sortOrder,
                            onChangeSortOrder = onChangeSortOrder
                        )
                        IconButton(
                            onClick = onDismiss,
                            modifier = Modifier.size(36.dp)
                        ) {
                            Icon(
                                Icons.Rounded.Close,
                                contentDescription = "Close",
                                tint = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }

                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        SegmentedCategoryProgressBar(
                            learnedPercent = course.learnedPercent,
                            difficultPercent = course.difficultPercent,
                            needsReviewPercent = course.needsReviewPercent
                        )
                        Text(
                            text = "Course: ${course.studiedCards}/${course.totalCards} studied • " +
                                "Learned ${course.learnedPercent}% • Difficult ${course.difficultCards} • Needs review ${course.needsReviewCards}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }

                    HorizontalDivider(color = dialogBorderColor)

                    if (representativeMainSummary != null || sortedTopLevelDecks.isNotEmpty()) {
                        Column(
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .weight(1f, fill = false)
                                .heightIn(max = 380.dp)
                                .verticalScroll(rememberScrollState())
                        ) {
                            if (representativeMainSummary != null) {
                                OrganizerDeckTile(
                                    deckSummary = representativeMainSummary,
                                    tileSurfaceColor = tileSurfaceColor,
                                    tileBorderColor = MaterialTheme.colorScheme.primary.copy(alpha = 0.55f),
                                    badgeLabel = "Primary Deck",
                                    onClick = { onOpenDeck(representativeMainSummary.deck.id) },
                                    modifier = Modifier.fillMaxWidth()
                                )
                                if (sortedDirectChildren.isNotEmpty()) {
                                    Text(
                                        text = "Subdecks (${sortedDirectChildren.size})",
                                        style = MaterialTheme.typography.labelMedium,
                                        fontWeight = FontWeight.SemiBold,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                    val childRows = sortedDirectChildren.chunked(2)
                                    childRows.forEach { rowItems ->
                                        Row(
                                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .height(IntrinsicSize.Max)
                                        ) {
                                            rowItems.forEach { childSummary ->
                                                OrganizerDeckTile(
                                                    deckSummary = childSummary,
                                                    tileSurfaceColor = tileSurfaceColor,
                                                    tileBorderColor = tileBorderColor,
                                                    badgeLabel = null,
                                                    onClick = { onOpenDeck(childSummary.deck.id) },
                                                    modifier = Modifier.weight(1f).fillMaxHeight()
                                                )
                                            }
                                            if (rowItems.size < 2) {
                                                Spacer(modifier = Modifier.weight(1f))
                                            }
                                        }
                                    }
                                }
                            } else {
                                val deckRows = sortedTopLevelDecks.chunked(2)
                                deckRows.forEach { rowItems ->
                                    Row(
                                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .height(IntrinsicSize.Max)
                                    ) {
                                        rowItems.forEach { deckSummary ->
                                            OrganizerDeckTile(
                                                deckSummary = deckSummary,
                                                tileSurfaceColor = tileSurfaceColor,
                                                tileBorderColor = tileBorderColor,
                                                badgeLabel = null,
                                                onClick = { onOpenDeck(deckSummary.deck.id) },
                                                modifier = Modifier.weight(1f).fillMaxHeight()
                                            )
                                        }
                                        if (rowItems.size < 2) {
                                            Spacer(modifier = Modifier.weight(1f))
                                        }
                                    }
                                }
                            }
                        }
                    } else {
                        Column(
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            modifier = Modifier.fillMaxWidth().padding(vertical = 20.dp)
                        ) {
                            Text(
                                text = "No decks assigned to this course yet.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }

                    Row(
                        horizontalArrangement = Arrangement.End,
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        if (onBackToProgram != null) {
                            TextButton(onClick = onBackToProgram) {
                                Text("Back")
                            }
                        }
                        TextButton(onClick = onOpenCourseDetails) {
                            Text("Course Details")
                        }
                        TextButton(onClick = onDismiss) {
                            Text("Close")
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun OrganizerDeckTile(
    deckSummary: DeckAnalyticsSummary,
    tileSurfaceColor: Color,
    tileBorderColor: Color,
    badgeLabel: String?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val total = deckSummary.cardCount.coerceAtLeast(1)
    val learnedPct = deckSummary.learnedPercent.coerceIn(0, 100)
    val difficultPct = if (deckSummary.cardCount > 0) {
        ((deckSummary.difficultCount * 100f) / total).toInt().coerceIn(0, 100 - learnedPct)
    } else 0
    val needsReviewPct = (100 - learnedPct - difficultPct).coerceAtLeast(0)
    val accentColor = coverageHealthColor(learnedPct)
    val tileShape = RoundedCornerShape(16.dp)
    val tileInteraction = remember(deckSummary.deck.id) { MutableInteractionSource() }
    val tilePressed by tileInteraction.collectIsPressedAsState()
    val fontScale = LocalDensity.current.fontScale
    val minTileHeight = (166f * fontScale.coerceIn(0.95f, 1.25f)).dp
    Surface(
        shape = tileShape,
        color = tileSurfaceColor,
        contentColor = MaterialTheme.colorScheme.onSurface,
        border = BorderStroke(
            width = if (tilePressed || badgeLabel != null) 1.5.dp else 1.dp,
            color = if (tilePressed) MaterialTheme.colorScheme.primary else tileBorderColor
        ),
        tonalElevation = 0.dp,
        modifier = modifier
            .heightIn(min = minTileHeight)
            .clip(tileShape)
            .clickable(
                interactionSource = tileInteraction,
                indication = LocalIndication.current,
                onClickLabel = "Open deck"
            ) {
                onClick()
            }
    ) {
        Column(
            verticalArrangement = Arrangement.spacedBy(7.dp, Alignment.CenterVertically),
            modifier = Modifier
                .fillMaxSize()
                .padding(horizontal = 12.dp, vertical = 12.dp)
        ) {
            if (badgeLabel != null) {
                AdaptiveFitText(
                    text = badgeLabel,
                    style = MaterialTheme.typography.labelSmall,
                    maxFontSize = 10.5.sp,
                    minFontSize = 9.sp,
                    maxLines = 2,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.fillMaxWidth()
                )
            }
            Row(
                verticalAlignment = Alignment.Top,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                AdaptiveFitText(
                    text = deckSummary.deck.title,
                    style = MaterialTheme.typography.bodyMedium,
                    maxFontSize = 15.sp,
                    minFontSize = 12.sp,
                    maxLines = 3,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.weight(1f)
                )
                Text(
                    text = "$learnedPct%",
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.Bold,
                    color = accentColor
                )
            }

            SegmentedCategoryProgressBar(
                learnedPercent = learnedPct,
                difficultPercent = difficultPct,
                needsReviewPercent = needsReviewPct
            )

            Text(
                text = "${deckSummary.attemptedCards}/${deckSummary.cardCount} studied",
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.Medium,
                color = MaterialTheme.colorScheme.onSurface
            )

            Text(
                text = "L ${deckSummary.learnedCount} • D ${deckSummary.difficultCount} • R ${deckSummary.needsReviewCount}",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis
            )

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(
                    text = "${deckSummary.cardCount} card${if (deckSummary.cardCount == 1) "" else "s"}",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Text(
                    text = "Open",
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.primary
                )
            }
        }
    }
}

internal fun hierarchyLevelColor(level: HierarchyLevel): Color = when (level) {
    HierarchyLevel.PROGRAM -> Color(0xFF818CF8)
    HierarchyLevel.COURSE -> Color(0xFF34D399)
    HierarchyLevel.MAJOR_TOPIC -> Color(0xFF38BDF8)
    HierarchyLevel.SUBTOPIC -> Color(0xFFFBBF24)
    HierarchyLevel.SPECIFIC_LEARNING_AREA -> Color(0xFFFB7185)
}

internal fun hierarchyLevelShortLabel(level: HierarchyLevel): String = when (level) {
    HierarchyLevel.PROGRAM -> "Program"
    HierarchyLevel.COURSE -> "Course"
    HierarchyLevel.MAJOR_TOPIC -> "Major Topic"
    HierarchyLevel.SUBTOPIC -> "Subtopic"
    HierarchyLevel.SPECIFIC_LEARNING_AREA -> "Specific Area"
}

private fun sortHierarchyNodes(
    nodes: List<HierarchyAnalyticsNode>,
    sortOrder: ProgressSortOrder
): List<HierarchyAnalyticsNode> {
    val comparator = when (sortOrder) {
        ProgressSortOrder.HIGHEST_FIRST -> compareByDescending<HierarchyAnalyticsNode> { it.isPinned }
            .thenByDescending { it.masteryPercent }
            .thenBy { it.name.lowercase() }
        ProgressSortOrder.LOWEST_FIRST -> compareByDescending<HierarchyAnalyticsNode> { it.isPinned }
            .thenBy { it.masteryPercent }
            .thenBy { it.name.lowercase() }
    }
    return nodes.sortedWith(comparator)
}

private fun filterAndSortProgramRoots(
    roots: List<HierarchyAnalyticsNode>,
    index: com.rush.flashcards.domain.LazyHierarchyIndex,
    sortOrder: ProgressSortOrder,
    searchQuery: String
): List<HierarchyAnalyticsNode> {
    val programOnlyRoots = roots.filter { it.level == HierarchyLevel.PROGRAM }
    val q = searchQuery.trim().lowercase()
    val filtered = if (q.isEmpty()) {
        programOnlyRoots
    } else {
        fun matchesSubtree(entryId: String, visited: MutableSet<String>): Boolean {
            if (!visited.add(entryId)) return false
            val entry = index.entriesById[entryId] ?: return false
            if (entry.name.lowercase().contains(q) || entry.level.label.lowercase().contains(q)) {
                return true
            }
            return entry.childIds.any { childId -> matchesSubtree(childId, visited) }
        }
        programOnlyRoots.filter { root ->
            root.name.lowercase().contains(q) ||
                root.level.label.lowercase().contains(q) ||
                matchesSubtree(root.id, HashSet())
        }
    }
    return sortHierarchyNodes(filtered, sortOrder)
}

private fun subcategoryCountLabel(parentLevel: HierarchyLevel, count: Int): String {
    val nextLevel = AnalyticsEngine.nextHierarchyChildLevel(parentLevel)
    val singular = when (nextLevel) {
        HierarchyLevel.COURSE -> "course"
        HierarchyLevel.MAJOR_TOPIC -> "major topic"
        HierarchyLevel.SUBTOPIC -> "subtopic"
        HierarchyLevel.SPECIFIC_LEARNING_AREA -> "learning area"
        HierarchyLevel.PROGRAM -> "program"
    }
    val plural = when (nextLevel) {
        HierarchyLevel.COURSE -> "courses"
        HierarchyLevel.MAJOR_TOPIC -> "major topics"
        HierarchyLevel.SUBTOPIC -> "subtopics"
        HierarchyLevel.SPECIFIC_LEARNING_AREA -> "learning areas"
        HierarchyLevel.PROGRAM -> "programs"
    }
    return "$count ${if (count == 1) singular else plural}"
}

@Composable
private fun CategoricalLearningProgressSectionHeader(
    totalRoots: Int,
    sortOrder: ProgressSortOrder,
    canCreateCategory: Boolean,
    onChangeSortOrder: (ProgressSortOrder) -> Unit,
    onCreateCategoryClick: () -> Unit
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
        modifier = Modifier
            .fillMaxWidth()
            .padding(14.dp)
            .guideTarget(GuideTargets.STATS_CATEGORY_TABS)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.weight(1f)
        ) {
            Icon(
                imageVector = Icons.Rounded.Category,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary
            )
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "Categorical Learning Progress",
                    style = MaterialTheme.typography.titleMedium,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.fillMaxWidth()
                )
                Text(
                    text = "$totalRoots ${if (totalRoots == 1) "program" else "programs"} • Select a program to drill down",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            ProgressSortArrowsToggle(
                sortOrder = sortOrder,
                onChangeSortOrder = onChangeSortOrder
            )
            if (canCreateCategory) {
                FilledTonalButton(
                    onClick = onCreateCategoryClick,
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                    modifier = Modifier.heightIn(min = 32.dp)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Add,
                        contentDescription = "Create Category",
                        modifier = Modifier.size(15.dp)
                    )
                    Spacer(Modifier.width(3.dp))
                    Text("Create", style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

@Composable
private fun CategoricalProgramRowItem(
    node: HierarchyAnalyticsNode,
    onPrimaryClick: () -> Unit,
    onOpenDeck: (String) -> Unit,
    onEditDeckHierarchy: (String) -> Unit,
    onTogglePin: () -> Unit = {}
) {
    val tokens = LocalRushThemeTokens.current
    val hasChildren = node.childCount > 0
    val canPin = node.primaryDeckId != null || node.categoryId != null
    val progress = node.masteryPercent.coerceIn(0, 100)
    val levelAccent = hierarchyLevelColor(node.level)
    val trackColor = if (tokens.isGlossy && tokens.isDark) {
        Color.White.copy(alpha = 0.12f)
    } else {
        MaterialTheme.colorScheme.surfaceVariant
    }
    val subtitleMeta = if (hasChildren) {
        subcategoryCountLabel(node.level, node.childCount)
    } else {
        hierarchyLevelShortLabel(node.level)
    }

    Column(
        verticalArrangement = Arrangement.spacedBy(7.dp),
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onPrimaryClick)
            .padding(horizontal = 14.dp, vertical = 12.dp)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.fillMaxWidth()
        ) {
            Box(
                modifier = Modifier
                    .size(8.dp)
                    .clip(CircleShape)
                    .background(levelAccent)
            )
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = node.name,
                    style = MaterialTheme.typography.titleSmall,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.fillMaxWidth()
                )
                Text(
                    text = "$subtitleMeta • ${node.totalCards} ${if (node.totalCards == 1) "card" else "cards"} • ${node.learnedCards} mastered",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(2.dp)
            ) {
                Text(
                    text = "$progress%",
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold,
                    color = levelAccent
                )
                if (canPin) {
                    IconButton(
                        onClick = onTogglePin,
                        modifier = Modifier.size(26.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.PushPin,
                            contentDescription = if (node.isPinned) "Unpin ${node.name}" else "Pin ${node.name}",
                            tint = if (node.isPinned) levelAccent else MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.size(14.dp)
                        )
                    }
                }
                node.primaryDeckId?.let { did ->
                    IconButton(
                        onClick = { onEditDeckHierarchy(did) },
                        modifier = Modifier.size(26.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Edit,
                            contentDescription = "Edit deck category",
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.size(14.dp)
                        )
                    }
                    IconButton(
                        onClick = { onOpenDeck(did) },
                        modifier = Modifier.size(26.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.OpenInNew,
                            contentDescription = "Open deck",
                            tint = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.size(14.dp)
                        )
                    }
                }
                if (hasChildren) {
                    Icon(
                        imageVector = Icons.Rounded.ChevronRight,
                        contentDescription = "Open ${node.name}",
                        tint = levelAccent,
                        modifier = Modifier.size(18.dp)
                    )
                }
            }
        }

        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(4.dp)
                .clip(RoundedCornerShape(2.dp))
                .background(trackColor)
        ) {
            if (progress > 0) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth(progress / 100f)
                        .fillMaxHeight()
                        .clip(RoundedCornerShape(2.dp))
                        .background(levelAccent)
                )
            }
        }

        CompactDeckCounters(
            newCards = node.newCards,
            learningCards = node.learningCards,
            reviewCards = node.reviewCards,
            maxFontSize = 10.5.sp,
            minFontSize = 8.sp,
            useIntrinsicSafeLayout = true
        )
    }
}

@Composable
private fun CategoricalProgramCard(
    node: HierarchyAnalyticsNode,
    onPrimaryClick: () -> Unit,
    onOpenDeck: (String) -> Unit,
    onEditDeckHierarchy: (String) -> Unit,
    onTogglePin: () -> Unit = {},
    modifier: Modifier = Modifier
) {
    val tokens = LocalRushThemeTokens.current
    val tileShape = RoundedCornerShape(18.dp)
    val hasChildren = node.childCount > 0
    val canPin = node.primaryDeckId != null || node.categoryId != null
    val progress = node.masteryPercent.coerceIn(0, 100)
    val levelAccent = hierarchyLevelColor(node.level)
    val trackColor = if (tokens.isGlossy && tokens.isDark) {
        Color.White.copy(alpha = 0.12f)
    } else {
        MaterialTheme.colorScheme.surfaceVariant
    }
    val subtitleMeta = if (hasChildren) {
        subcategoryCountLabel(node.level, node.childCount)
    } else {
        hierarchyLevelShortLabel(node.level)
    }

    val cardFontScale = LocalDensity.current.fontScale
    val minProgramCardHeight = (158f * cardFontScale.coerceIn(0.95f, 1.30f)).dp
    RushModernCard(
        shape = tileShape,
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = minProgramCardHeight)
            .clip(tileShape)
            .clickable(onClick = onPrimaryClick)
    ) {
        Column(
            verticalArrangement = Arrangement.spacedBy(7.dp, Alignment.CenterVertically),
            modifier = Modifier
                .fillMaxSize()
                .padding(horizontal = 12.dp, vertical = 11.dp)
        ) {
            // Top Row: Subtle color dot + unboxed level metadata + quick icon actions
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    Box(
                        modifier = Modifier
                            .size(7.dp)
                            .clip(CircleShape)
                            .background(levelAccent)
                    )
                    AdaptiveFitText(
                        text = subtitleMeta,
                        style = MaterialTheme.typography.labelSmall,
                        maxFontSize = 10.5.sp,
                        minFontSize = 8.sp,
                        maxLines = 1,
                        fontWeight = FontWeight.SemiBold,
                        color = levelAccent,
                        modifier = Modifier.weight(1f)
                    )
                }

                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(0.dp)
                ) {
                    if (canPin) {
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier.size(22.dp).clip(CircleShape).clickable(onClick = onTogglePin)
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.PushPin,
                                contentDescription = if (node.isPinned) "Unpin ${node.name}" else "Pin ${node.name}",
                                tint = if (node.isPinned) levelAccent else MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.size(13.dp)
                            )
                        }
                    }
                    node.primaryDeckId?.let { did ->
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier.size(22.dp).clip(CircleShape).clickable { onEditDeckHierarchy(did) }
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Edit,
                                contentDescription = "Edit deck category",
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.size(13.dp)
                            )
                        }
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier.size(22.dp).clip(CircleShape).clickable { onOpenDeck(did) }
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.OpenInNew,
                                contentDescription = "Open deck",
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(13.dp)
                            )
                        }
                    }
                }
            }

            // Middle: Adaptive Title + Card/Mastered summary + Always-Visible 0/0/0 counters
            Column(
                verticalArrangement = Arrangement.spacedBy(2.5.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                AdaptiveFitText(
                    text = node.name,
                    style = MaterialTheme.typography.titleSmall,
                    maxFontSize = 15.5.sp,
                    minFontSize = 12.sp,
                    maxLines = 3,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.fillMaxWidth()
                )
                AdaptiveFitText(
                    text = "${node.totalCards} ${if (node.totalCards == 1) "card" else "cards"} • ${node.learnedCards} mastered",
                    style = MaterialTheme.typography.labelSmall,
                    maxFontSize = 11.5.sp,
                    minFontSize = 9.5.sp,
                    maxLines = 2,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.fillMaxWidth()
                )
                CompactDeckCounters(
                    newCards = node.newCards,
                    learningCards = node.learningCards,
                    reviewCards = node.reviewCards,
                    maxFontSize = 11.5.sp,
                    minFontSize = 8.sp,
                    modifier = Modifier.fillMaxWidth()
                )
            }

            // Bottom: Compact Progress Bar + % + Drill-down chevron
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(4.dp)
                        .clip(RoundedCornerShape(2.dp))
                        .background(trackColor)
                ) {
                    if (progress > 0) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth(progress / 100f)
                                .fillMaxHeight()
                                .clip(RoundedCornerShape(2.dp))
                                .background(levelAccent)
                        )
                    }
                }
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = "$progress% mastery",
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 1
                    )
                    if (hasChildren) {
                        Icon(
                            imageVector = Icons.Rounded.ChevronRight,
                            contentDescription = "Open ${node.name}",
                            tint = levelAccent,
                            modifier = Modifier.size(16.dp)
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun NestedCategoryProgressModalStack(
    modalStack: List<HierarchyAnalyticsNode>,
    hierarchyIndex: LazyHierarchyIndex,
    childrenByParent: Map<String, HierarchyChildrenBatch>,
    sortOrder: ProgressSortOrder,
    onChangeSortOrder: (ProgressSortOrder) -> Unit,
    onPushNode: (HierarchyAnalyticsNode) -> Unit,
    onNavigateToPath: (List<HierarchyAnalyticsNode>) -> Unit,
    onJumpToStackIndex: (Int) -> Unit,
    onPopModal: () -> Unit,
    onCloseAll: () -> Unit,
    onLoadChildren: (parentId: String, loadMore: Boolean) -> Unit,
    onOpenDeck: (String) -> Unit,
    onEditDeckHierarchy: (String) -> Unit,
    onTogglePin: (HierarchyAnalyticsNode) -> Unit
) {
    val activeParent = modalStack.lastOrNull() ?: return
    val tokens = LocalRushThemeTokens.current
    val childLevel = AnalyticsEngine.nextHierarchyChildLevel(activeParent.level)
    val childLevelTitle = AnalyticsEngine.hierarchyLevelPluralTitle(childLevel)
    val childAccent = hierarchyLevelColor(childLevel)
    val parentAccent = hierarchyLevelColor(activeParent.level)
    val activeBatch = childrenByParent[activeParent.id]
    var modalSearchQuery by remember(activeParent.id) { mutableStateOf("") }

    // Pre-collect all descendant entries under the active Program/category once so typing
    // in search never reloads the hierarchy or queries the database.
    val descendantEntries = remember(activeParent.id, hierarchyIndex) {
        val result = ArrayList<HierarchyIndexEntry>()
        val visited = HashSet<String>()
        val queue = ArrayDeque<String>()
        visited.add(activeParent.id)
        val rootEntry = hierarchyIndex.entriesById[activeParent.id]
        rootEntry?.childIds?.forEach { cid ->
            if (visited.add(cid)) queue.add(cid)
        }
        while (queue.isNotEmpty()) {
            val id = queue.removeFirst()
            val entry = hierarchyIndex.entriesById[id] ?: continue
            result.add(entry)
            entry.childIds.forEach { cid ->
                if (visited.add(cid)) queue.add(cid)
            }
        }
        result
    }

    // Ensure immediate children of the active modal parent are cached/loaded once
    LaunchedEffect(activeParent.id, activeBatch == null) {
        if (activeBatch == null) {
            onLoadChildren(activeParent.id, false)
        }
    }

    Dialog(
        onDismissRequest = onCloseAll,
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            dismissOnClickOutside = true,
            dismissOnBackPress = false
        )
    ) {
        BackHandler(enabled = true) {
            onPopModal()
        }

        val depthCount = modalStack.size
        val backdropCount = (depthCount - 1).coerceIn(0, 2)
        val modalShape = RoundedCornerShape(22.dp)
        val borderColor = if (tokens.isGlossy) {
            tokens.borderTop.copy(alpha = if (tokens.isDark) 0.50f else 0.75f)
        } else {
            MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.55f)
        }
        val trackColor = if (tokens.isGlossy && tokens.isDark) {
            Color.White.copy(alpha = 0.12f)
        } else {
            MaterialTheme.colorScheme.surfaceVariant
        }

        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.56f))
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClick = onCloseAll
                )
                .padding(horizontal = 12.dp, vertical = 20.dp)
        ) {
            // Visual stacked ancestor modal edges behind active modal (theme-consistent)
            for (layer in backdropCount downTo 1) {
                key(layer) {
                    val scale = 1f - (layer * 0.04f)
                    val topOffsetDp = (-layer * 12).dp
                    val peekModifier = Modifier
                        .fillMaxWidth()
                        .fillMaxHeight(0.82f)
                        .graphicsLayer {
                            scaleX = scale
                            scaleY = scale
                            translationY = topOffsetDp.toPx()
                        }
                    if (tokens.isGlossy) {
                        val peekFill = remember(tokens.surfaceTop, tokens.surfaceBottom, layer) {
                            Brush.verticalGradient(
                                colors = listOf(
                                    tokens.surfaceTop.copy(alpha = (0.86f - layer * 0.14f).coerceAtLeast(0.45f)),
                                    tokens.surfaceBottom.copy(alpha = (0.86f - layer * 0.14f).coerceAtLeast(0.45f))
                                )
                            )
                        }
                        Box(
                            modifier = peekModifier
                                .clip(modalShape)
                                .background(peekFill)
                                .border(1.dp, borderColor.copy(alpha = 0.45f), modalShape)
                        )
                    } else {
                        Surface(
                            shape = modalShape,
                            color = MaterialTheme.colorScheme.surface.copy(alpha = 0.86f - (layer * 0.14f)),
                            border = BorderStroke(1.dp, borderColor.copy(alpha = 0.4f)),
                            modifier = peekModifier
                        ) {}
                    }
                }
            }

            // Active Front Modal Card (inherits active glossy / dark / light theme over opaque base)
            Surface(
                shape = modalShape,
                color = MaterialTheme.colorScheme.background,
                contentColor = MaterialTheme.colorScheme.onBackground,
                tonalElevation = 4.dp,
                shadowElevation = 12.dp,
                modifier = Modifier
                    .fillMaxWidth()
                    .fillMaxHeight(0.84f)
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        onClick = {}
                    )
            ) {
                RushModernCard(
                    shape = modalShape,
                    modifier = Modifier.fillMaxSize()
                ) {
                Column(modifier = Modifier.fillMaxSize()) {
                    // --- PINNED MODAL HEADER ---
                    Column(
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(start = 12.dp, end = 12.dp, top = 12.dp, bottom = 10.dp)
                    ) {
                        // Navigation Row: Back + Current Level Title + Close
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                modifier = Modifier.weight(1f)
                            ) {
                                IconButton(
                                    onClick = onPopModal,
                                    modifier = Modifier.size(34.dp)
                                ) {
                                    Icon(
                                        imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
                                        contentDescription = if (depthCount > 1) "Back to previous level" else "Back to Statistics",
                                        tint = MaterialTheme.colorScheme.onSurface
                                    )
                                }
                                Box(
                                    modifier = Modifier
                                        .size(8.dp)
                                        .clip(CircleShape)
                                        .background(childAccent)
                                )
                                Text(
                                    text = childLevelTitle,
                                    style = MaterialTheme.typography.titleMedium,
                                    fontWeight = FontWeight.Bold,
                                    color = MaterialTheme.colorScheme.onSurface,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }

                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(2.dp)
                            ) {
                                activeParent.primaryDeckId?.let { parentDeckId ->
                                    TextButton(
                                        onClick = { onOpenDeck(parentDeckId) },
                                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp)
                                    ) {
                                        Text(
                                            text = "Open",
                                            style = MaterialTheme.typography.labelMedium,
                                            fontWeight = FontWeight.SemiBold,
                                            color = MaterialTheme.colorScheme.primary
                                        )
                                    }
                                }
                                IconButton(
                                    onClick = onCloseAll,
                                    modifier = Modifier.size(34.dp)
                                ) {
                                    Icon(
                                        imageVector = Icons.Rounded.Close,
                                        contentDescription = "Close",
                                        tint = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                            }
                        }

                        // Parent Category Name + Clickable Breadcrumb Trail
                        Column(
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                            modifier = Modifier.padding(horizontal = 4.dp)
                        ) {
                            if (modalStack.size > 1) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .horizontalScroll(rememberScrollState())
                                ) {
                                    modalStack.forEachIndexed { idx, crumb ->
                                        val isLast = idx == modalStack.lastIndex
                                        Text(
                                            text = crumb.name,
                                            style = MaterialTheme.typography.labelSmall,
                                            fontWeight = if (isLast) FontWeight.Bold else FontWeight.Medium,
                                            color = if (isLast) parentAccent else MaterialTheme.colorScheme.onSurfaceVariant,
                                            maxLines = 1,
                                            modifier = Modifier
                                                .clip(RoundedCornerShape(6.dp))
                                                .clickable(enabled = !isLast) { onJumpToStackIndex(idx) }
                                                .padding(horizontal = 2.dp, vertical = 1.dp)
                                        )
                                        if (!isLast) {
                                            Text(
                                                text = "›",
                                                style = MaterialTheme.typography.labelSmall,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant
                                            )
                                        }
                                    }
                                }
                            }

                            AdaptiveFitText(
                                text = activeParent.name,
                                style = MaterialTheme.typography.titleMedium,
                                maxFontSize = 17.sp,
                                minFontSize = 12.sp,
                                maxLines = 1,
                                fontWeight = FontWeight.Bold,
                                color = MaterialTheme.colorScheme.onSurface,
                                modifier = Modifier.fillMaxWidth()
                            )

                            val totalChildren = activeBatch?.totalCount ?: activeParent.childCount
                            val parentProgress = activeParent.masteryPercent.coerceIn(0, 100)
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text(
                                    text = "${subcategoryCountLabel(activeParent.level, totalChildren)} • ${activeParent.totalCards} ${if (activeParent.totalCards == 1) "card" else "cards"} • ${activeParent.learnedCards} mastered",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f)
                                )
                                Text(
                                    text = "$parentProgress%",
                                    style = MaterialTheme.typography.labelMedium,
                                    fontWeight = FontWeight.Bold,
                                    color = parentAccent
                                )
                            }

                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(4.dp)
                                    .clip(RoundedCornerShape(2.dp))
                                    .background(trackColor)
                            ) {
                                if (parentProgress > 0) {
                                    Box(
                                        modifier = Modifier
                                            .fillMaxWidth(parentProgress / 100f)
                                            .fillMaxHeight()
                                            .clip(RoundedCornerShape(2.dp))
                                            .background(parentAccent)
                                    )
                                }
                            }
                        }

                        // Always-visible In-Modal Search + Sort Row (searches all descendants without reloading)
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 4.dp)
                        ) {
                            OutlinedTextField(
                                value = modalSearchQuery,
                                onValueChange = { modalSearchQuery = it },
                                placeholder = {
                                    Text(
                                        "Search in ${activeParent.name}...",
                                        style = MaterialTheme.typography.labelSmall,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                },
                                leadingIcon = {
                                    Icon(
                                        imageVector = Icons.Rounded.Search,
                                        contentDescription = null,
                                        modifier = Modifier.size(16.dp)
                                    )
                                },
                                trailingIcon = if (modalSearchQuery.isNotEmpty()) {
                                    {
                                        IconButton(
                                            onClick = { modalSearchQuery = "" },
                                            modifier = Modifier.size(24.dp)
                                        ) {
                                            Icon(
                                                imageVector = Icons.Rounded.Close,
                                                contentDescription = "Clear modal filter",
                                                modifier = Modifier.size(14.dp)
                                            )
                                        }
                                    }
                                } else null,
                                singleLine = true,
                                shape = RoundedCornerShape(10.dp),
                                modifier = Modifier.weight(1f)
                            )
                            ProgressSortArrowsToggle(
                                sortOrder = sortOrder,
                                onChangeSortOrder = onChangeSortOrder
                            )
                        }
                    }

                    HorizontalDivider(color = borderColor)

                    // --- INDEPENDENTLY SCROLLABLE MODAL BODY ---
                    AnimatedContent(
                        targetState = activeParent.id,
                        transitionSpec = {
                            (fadeIn(tween(150)) + slideInHorizontally(tween(180)) { it / 12 }) togetherWith
                                (fadeOut(tween(120)) + slideOutHorizontally(tween(140)) { -it / 16 })
                        },
                        label = "nested_modal_level_transition",
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxWidth()
                    ) { currentParentId ->
                        val currentBatch = childrenByParent[currentParentId]
                        val isSearching = currentParentId == activeParent.id && modalSearchQuery.trim().isNotEmpty()
                        val currentSortedItems = remember(
                            currentBatch?.items,
                            descendantEntries,
                            hierarchyIndex,
                            sortOrder,
                            modalSearchQuery,
                            currentParentId
                        ) {
                            val q = if (currentParentId == activeParent.id) modalSearchQuery.trim().lowercase() else ""
                            val sourceNodes = if (q.isEmpty()) {
                                currentBatch?.items.orEmpty()
                            } else {
                                descendantEntries.asSequence()
                                    .filter {
                                        it.name.lowercase().contains(q) || it.level.label.lowercase().contains(q)
                                    }
                                    .take(60)
                                    .mapNotNull { AnalyticsEngine.findHierarchyNode(hierarchyIndex, it.id) }
                                    .toList()
                            }
                            sortHierarchyNodes(sourceNodes, sortOrder)
                        }
                        val gridState = rememberLazyGridState()

                        val shouldAutoLoadMore by remember(currentBatch, currentSortedItems.size, isSearching) {
                            derivedStateOf {
                                if (isSearching) return@derivedStateOf false
                                val batch = currentBatch ?: return@derivedStateOf false
                                if (!batch.hasMore) return@derivedStateOf false
                                val lastVisible = gridState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0
                                val totalLoaded = currentSortedItems.size
                                totalLoaded > 0 && lastVisible >= totalLoaded - 4
                            }
                        }

                        LaunchedEffect(shouldAutoLoadMore, currentBatch?.items?.size) {
                            if (shouldAutoLoadMore) {
                                onLoadChildren(currentParentId, true)
                            }
                        }

                        if (!isSearching && currentBatch == null) {
                            Box(
                                contentAlignment = Alignment.Center,
                                modifier = Modifier.fillMaxSize()
                            ) {
                                Column(
                                    horizontalAlignment = Alignment.CenterHorizontally,
                                    verticalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    CircularProgressIndicator(strokeWidth = 2.5.dp, modifier = Modifier.size(26.dp))
                                    Text(
                                        text = "Loading ${childLevelTitle.lowercase()}...",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                            }
                        } else if (currentSortedItems.isEmpty()) {
                            Box(
                                contentAlignment = Alignment.Center,
                                modifier = Modifier
                                    .fillMaxSize()
                                    .padding(24.dp)
                            ) {
                                Text(
                                    text = if (isSearching) {
                                        "No categories or decks match \"${modalSearchQuery.trim()}\" in ${activeParent.name}."
                                    } else {
                                        "No subcategories found under ${activeParent.name}."
                                    },
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    textAlign = TextAlign.Center
                                )
                            }
                        } else {
                            LazyVerticalGrid(
                                columns = GridCells.Fixed(2),
                                state = gridState,
                                contentPadding = PaddingValues(
                                    start = 12.dp,
                                    end = 12.dp,
                                    top = 12.dp,
                                    bottom = 20.dp
                                ),
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                                verticalArrangement = Arrangement.spacedBy(10.dp),
                                modifier = Modifier.fillMaxSize()
                            ) {
                                gridItems(
                                    items = currentSortedItems,
                                    key = { it.id },
                                    contentType = { "nested_category_grid_card" }
                                ) { childNode ->
                                    NestedCategoryItemCard(
                                        node = childNode,
                                        trackColor = trackColor,
                                        showLevelBadge = isSearching,
                                        onPrimaryClick = {
                                            if (childNode.childCount > 0) {
                                                if (isSearching) {
                                                    val pathIds = ArrayList<String>()
                                                    val seen = HashSet<String>()
                                                    var cursorId: String? = childNode.id
                                                    while (cursorId != null && seen.add(cursorId)) {
                                                        pathIds.add(cursorId)
                                                        cursorId = hierarchyIndex.entriesById[cursorId]?.parentId
                                                    }
                                                    val targetStack = pathIds.reversed().mapNotNull { id ->
                                                        AnalyticsEngine.findHierarchyNode(hierarchyIndex, id)
                                                    }
                                                    if (targetStack.isNotEmpty()) {
                                                        onNavigateToPath(targetStack)
                                                    } else {
                                                        onPushNode(childNode)
                                                    }
                                                } else {
                                                    onPushNode(childNode)
                                                }
                                            } else {
                                                childNode.primaryDeckId?.let(onOpenDeck)
                                            }
                                        },
                                        onOpenDeck = onOpenDeck,
                                        onEditDeckHierarchy = onEditDeckHierarchy,
                                        onTogglePin = { onTogglePin(childNode) }
                                    )
                                }

                                if (!isSearching && currentBatch != null && currentBatch.hasMore) {
                                    item(
                                        key = "load_more_$currentParentId",
                                        span = { GridItemSpan(maxLineSpan) }
                                    ) {
                                        val remaining = (currentBatch.totalCount - currentBatch.items.size).coerceAtLeast(1)
                                        OutlinedButton(
                                            onClick = { onLoadChildren(currentParentId, true) },
                                            shape = RoundedCornerShape(12.dp),
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .padding(top = 4.dp)
                                        ) {
                                            Text(
                                                text = "Load more ($remaining remaining)",
                                                style = MaterialTheme.typography.labelMedium,
                                                fontWeight = FontWeight.SemiBold
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                }
            }
        }
    }
}

@Composable
private fun NestedCategoryItemCard(
    node: HierarchyAnalyticsNode,
    trackColor: Color,
    showLevelBadge: Boolean = false,
    onPrimaryClick: () -> Unit,
    onOpenDeck: (String) -> Unit,
    onEditDeckHierarchy: (String) -> Unit,
    onTogglePin: () -> Unit
) {
    val hasChildren = node.childCount > 0
    val canPin = node.primaryDeckId != null || node.categoryId != null
    val progress = node.masteryPercent.coerceIn(0, 100)
    val levelAccent = hierarchyLevelColor(node.level)
    val cardShape = RoundedCornerShape(16.dp)
    val subMeta = if (showLevelBadge) {
        hierarchyLevelShortLabel(node.level)
    } else if (hasChildren) {
        subcategoryCountLabel(node.level, node.childCount)
    } else {
        hierarchyLevelShortLabel(node.level)
    }

    val cardFontScale = LocalDensity.current.fontScale
    val minNestedCardHeight = (156f * cardFontScale.coerceIn(0.95f, 1.32f)).dp

    RushGlassSubSurface(
        shape = cardShape,
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = minNestedCardHeight)
            .clip(cardShape)
            .clickable(onClick = onPrimaryClick)
    ) {
        Column(
            verticalArrangement = Arrangement.spacedBy(7.dp, Alignment.CenterVertically),
            modifier = Modifier
                .fillMaxSize()
                .padding(horizontal = 11.dp, vertical = 10.dp)
        ) {
            // Top Row: Level dot + label + compact icon actions
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    Box(
                        modifier = Modifier
                            .size(7.dp)
                            .clip(CircleShape)
                            .background(levelAccent)
                    )
                    Text(
                        text = subMeta,
                        style = MaterialTheme.typography.labelSmall.copy(
                            fontSize = 10.sp,
                            lineBreak = LineBreak.Heading,
                            hyphens = Hyphens.None
                        ),
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        fontWeight = FontWeight.SemiBold,
                        color = levelAccent,
                        modifier = Modifier.weight(1f)
                    )
                }

                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(0.dp)
                ) {
                    if (canPin) {
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier.size(22.dp).clip(CircleShape).clickable(onClick = onTogglePin)
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.PushPin,
                                contentDescription = if (node.isPinned) "Unpin ${node.name}" else "Pin ${node.name}",
                                tint = if (node.isPinned) levelAccent else MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.size(12.dp)
                            )
                        }
                    }
                    node.primaryDeckId?.let { did ->
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier.size(22.dp).clip(CircleShape).clickable { onEditDeckHierarchy(did) }
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Edit,
                                contentDescription = "Edit deck category",
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.size(12.dp)
                            )
                        }
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier.size(22.dp).clip(CircleShape).clickable { onOpenDeck(did) }
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.OpenInNew,
                                contentDescription = "Open deck",
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(12.dp)
                            )
                        }
                    }
                }
            }

            // Middle: Category name + cards summary + lightweight counters (no BoxWithConstraints subcomposition)
            Column(
                verticalArrangement = Arrangement.spacedBy(2.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(
                    text = node.name,
                    style = MaterialTheme.typography.titleSmall.copy(
                        fontSize = 13.5.sp,
                        lineHeight = 17.sp,
                        lineBreak = LineBreak.Heading,
                        hyphens = Hyphens.None
                    ),
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.fillMaxWidth()
                )
                Text(
                    text = "${node.totalCards} ${if (node.totalCards == 1) "card" else "cards"} • ${node.learnedCards} mastered",
                    style = MaterialTheme.typography.labelSmall.copy(
                        fontSize = 10.5.sp,
                        lineHeight = 14.sp
                    ),
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.fillMaxWidth()
                )
                CompactDeckCounters(
                    newCards = node.newCards,
                    learningCards = node.learningCards,
                    reviewCards = node.reviewCards,
                    maxFontSize = 10.5.sp,
                    minFontSize = 8.sp,
                    useIntrinsicSafeLayout = true,
                    modifier = Modifier.fillMaxWidth()
                )
            }

            // Bottom: Compact Progress Bar + % + Chevron
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(4.dp)
                        .clip(RoundedCornerShape(2.dp))
                        .background(trackColor)
                ) {
                    if (progress > 0) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth(progress / 100f)
                                .fillMaxHeight()
                                .clip(RoundedCornerShape(2.dp))
                                .background(levelAccent)
                        )
                    }
                }
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = "$progress% mastery",
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 1
                    )
                    if (hasChildren) {
                        Icon(
                            imageVector = Icons.Rounded.ChevronRight,
                            contentDescription = "Open ${node.name}",
                            tint = levelAccent,
                            modifier = Modifier.size(16.dp)
                        )
                    }
                }
            }
        }
    }
}

@Composable
internal fun CreateCategoryHierarchyDialog(
    categories: List<CategoryEntity>,
    onCreate: (name: String, parentId: String?, level: CategoryLevel) -> Unit,
    onDismiss: () -> Unit
) {
    val activeCategories = remember(categories) {
        categories.filter { it.deletedAt == null }.sortedBy { it.name.lowercase() }
    }
    val categoriesById = remember(activeCategories) {
        activeCategories.associateBy { it.id }
    }

    var name by remember { mutableStateOf("") }
    var selectedParentId by remember { mutableStateOf<String?>(null) }

    val selectedParent = selectedParentId?.let { categoriesById[it] }

    // Automatically determine the resulting hierarchy level from the selected parent category
    val resolvedHierarchyLevel = remember(selectedParent, categoriesById) {
        if (selectedParent == null) {
            HierarchyLevel.PROGRAM
        } else {
            var depth = 1
            var cur = selectedParent.parentCategoryId
            val visited = HashSet<String>().apply { add(selectedParent.id) }
            while (cur != null && visited.add(cur)) {
                val p = categoriesById[cur] ?: break
                depth += 1
                cur = p.parentCategoryId
            }
            when {
                selectedParent.level == CategoryLevel.PROGRAM -> HierarchyLevel.COURSE
                selectedParent.level == CategoryLevel.COURSE -> HierarchyLevel.MAJOR_TOPIC
                depth == 1 -> HierarchyLevel.COURSE
                depth == 2 -> HierarchyLevel.MAJOR_TOPIC
                depth == 3 -> HierarchyLevel.SUBTOPIC
                else -> HierarchyLevel.SPECIFIC_LEARNING_AREA
            }
        }
    }

    val resolvedCategoryLevel = when (resolvedHierarchyLevel) {
        HierarchyLevel.PROGRAM -> CategoryLevel.PROGRAM
        HierarchyLevel.COURSE -> CategoryLevel.COURSE
        else -> CategoryLevel.TOPIC
    }

    val levelAccent = hierarchyLevelColor(resolvedHierarchyLevel)
    val cleanName = name.trim()
    val isDuplicate = cleanName.isNotEmpty() && activeCategories.any {
        it.parentCategoryId == selectedParentId &&
            it.name.trim().equals(cleanName, ignoreCase = true)
    }

    fun buildCategoryPath(cat: CategoryEntity): String {
        val parts = ArrayList<String>()
        var cur: CategoryEntity? = cat
        val seen = HashSet<String>()
        while (cur != null && seen.add(cur.id)) {
            parts.add(cur.name.trim())
            cur = cur.parentCategoryId?.let { categoriesById[it] }
        }
        return parts.asReversed().joinToString(" › ")
    }

    RushDialog(
        onDismissRequest = onDismiss,
        title = {
            Text("Create Category", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        },
        text = {
            Column(
                verticalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.verticalScroll(rememberScrollState())
            ) {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text("Category Name") },
                    placeholder = {
                        Text(
                            when (resolvedHierarchyLevel) {
                                HierarchyLevel.PROGRAM -> "e.g., BS Nursing"
                                HierarchyLevel.COURSE -> "e.g., Medical-Surgical Nursing"
                                else -> "e.g., Respiratory System"
                            }
                        )
                    },
                    singleLine = true,
                    isError = isDuplicate,
                    modifier = Modifier.fillMaxWidth()
                )
                if (isDuplicate) {
                    Text(
                        text = "\"$cleanName\" already exists under the selected parent.",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.error
                    )
                }

                Text(
                    text = "Parent Category (optional)",
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurface
                )

                Column(
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                    modifier = Modifier
                        .heightIn(max = 170.dp)
                        .verticalScroll(rememberScrollState())
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { selectedParentId = null }
                            .padding(vertical = 2.dp)
                    ) {
                        RadioButton(selected = selectedParentId == null, onClick = { selectedParentId = null })
                        Text("None (Top-level Program)", style = MaterialTheme.typography.bodyMedium)
                    }
                    activeCategories.forEach { cat ->
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { selectedParentId = cat.id }
                                .padding(vertical = 2.dp)
                        ) {
                            RadioButton(selected = selectedParentId == cat.id, onClick = { selectedParentId = cat.id })
                            Text(
                                text = buildCategoryPath(cat),
                                style = MaterialTheme.typography.bodyMedium,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }

                Surface(
                    color = levelAccent.copy(alpha = 0.14f),
                    border = BorderStroke(1.dp, levelAccent.copy(alpha = 0.36f)),
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp)
                    ) {
                        Text(
                            text = "Automatic Level",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Text(
                            text = resolvedHierarchyLevel.label,
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.Bold,
                            color = levelAccent
                        )
                    }
                }
            }
        },
        confirmButton = {
            Button(
                enabled = cleanName.isNotEmpty() && !isDuplicate,
                onClick = {
                    onCreate(cleanName, selectedParentId, resolvedCategoryLevel)
                }
            ) {
                Text("Create")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel") }
        }
    )
}

@Composable
internal fun DeckCategoryUnifiedDialog(
    deck: DeckEntity,
    allDecks: List<DeckEntity>,
    categories: List<CategoryEntity>,
    record: DeckCategorizationRecordDto?,
    allRecords: Map<String, DeckCategorizationRecordDto> = emptyMap(),
    onSave: (
        programCategoryId: String?,
        courseCategoryId: String?,
        topicCategoryId: String?,
        manualLevel: HierarchyLevel?,
        customNodeNames: Map<HierarchyLevel, String>,
        newParentDeckId: String?,
        updateParentDeck: Boolean
    ) -> Unit = { _, _, _, _, _, _, _ -> },
    onResetToAuto: () -> Unit,
    onUncategorize: () -> Unit = {},
    onSetNormal: () -> Unit = {},
    onCreateCategory: (String) -> Unit = {},
    onDeleteCategory: ((CategoryEntity) -> Unit)? = null,
    onDismiss: () -> Unit
) {
    val activeDecks = remember(allDecks) { allDecks.filter { it.deletedAt == null } }
    val activeCategories = remember(categories) { categories.filter { it.deletedAt == null } }
    val categoriesById = remember(activeCategories) { activeCategories.associateBy { it.id } }
    val linkedCategories = remember(deck, categoriesById) {
        val ids = LinkedHashSet<String>()
        listOfNotNull(
            deck.topicCategoryId,
            deck.courseCategoryId,
            deck.programCategoryId,
            deck.categoryId
        ).forEach { startId ->
            var cursor: String? = startId
            val visited = HashSet<String>()
            while (cursor != null && visited.add(cursor)) {
                val cat = categoriesById[cursor] ?: break
                ids.add(cat.id)
                cursor = cat.parentCategoryId
            }
        }
        ids.mapNotNull { categoriesById[it] }
    }
    var showCreateCategoryPrompt by remember(deck.id) { mutableStateOf(false) }
    var newCategoryName by remember(deck.id) { mutableStateOf("") }
    var showDeleteCategoryPicker by remember(deck.id) { mutableStateOf(false) }
    var deleteCategoryTarget by remember(deck.id) { mutableStateOf<CategoryEntity?>(null) }

    val assignedLevel = HierarchyCategorizer.getAssignedLevel(record)
    val isExcluded = HierarchyCategorizer.isExcludedFromCategorization(record)
    val isNormalDeck = record?.source == HierarchyCategorizer.SOURCE_NORMAL
    val isCategorized = assignedLevel != null && !isExcluded

    val autoLevelFromHierarchy = remember(deck.parentDeckId, allRecords, activeDecks, deck.id) {
        val pid = deck.parentDeckId
        if (pid == null) {
            HierarchyLevel.PROGRAM
        } else {
            val parentLvl = HierarchyCategorizer.getAssignedLevel(allRecords[pid])
            if (parentLvl != null) {
                HierarchyCategorizer.nextLevelDown(parentLvl)
            } else {
                HierarchyLevel.PROGRAM
            }
        }
    }

    val currentPath = remember(record, isCategorized) {
        if (isCategorized) HierarchyCategorizer.formatHierarchyPath(record) else ""
    }

    val accentColor = if (assignedLevel != null) {
        hierarchyLevelColor(assignedLevel)
    } else {
        MaterialTheme.colorScheme.primary
    }

    if (showCreateCategoryPrompt) {
        val inferredTarget = remember(deck.id, activeDecks, categories, allRecords) {
            val pid = deck.parentDeckId
            if (pid == null) {
                "Program"
            } else {
                val parentLvl = HierarchyCategorizer.getAssignedLevel(allRecords[pid])
                when (parentLvl) {
                    HierarchyLevel.PROGRAM -> "Course"
                    HierarchyLevel.COURSE -> "Topic"
                    null -> "Program"
                    else -> "Topic"
                }
            }
        }
        RushDialog(
            onDismissRequest = {
                showCreateCategoryPrompt = false
                newCategoryName = ""
            },
            title = {
                Text(
                    text = "Create New Category",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold
                )
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedTextField(
                        value = newCategoryName,
                        onValueChange = { newCategoryName = it },
                        label = { Text("Category name") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Text(
                        text = "Automatically saved as $inferredTarget for \"${deck.title}\".",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            },
            confirmButton = {
                Button(
                    enabled = newCategoryName.isNotBlank(),
                    onClick = {
                        val trimmed = newCategoryName.trim()
                        if (trimmed.isNotEmpty()) {
                            showCreateCategoryPrompt = false
                            onCreateCategory(trimmed)
                        }
                    }
                ) {
                    Text("Save")
                }
            },
            dismissButton = {
                TextButton(
                    onClick = {
                        showCreateCategoryPrompt = false
                        newCategoryName = ""
                    }
                ) {
                    Text("Cancel")
                }
            }
        )
        return
    }

    deleteCategoryTarget?.let { target ->
        val affectedDeckCount = remember(activeDecks, target.id) {
            activeDecks.count {
                it.categoryId == target.id ||
                    it.programCategoryId == target.id ||
                    it.courseCategoryId == target.id ||
                    it.topicCategoryId == target.id
            }
        }
        val childCount = remember(activeCategories, target.id) {
            activeCategories.count { it.parentCategoryId == target.id }
        }
        val parentLabel = target.parentCategoryId?.let { pid -> categoriesById[pid]?.name } ?: "top-level"
        RushDialog(
            onDismissRequest = { deleteCategoryTarget = null },
            title = {
                Text(
                    text = "Delete Category?",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold
                )
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = "Delete \"${target.name}\"?",
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.SemiBold
                    )
                    Text(
                        text = "$affectedDeckCount associated deck(s) will be kept with their flashcards and review history intact.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    if (childCount > 0) {
                        Text(
                            text = "$childCount child category(ies) will NOT be deleted — they will be moved up to $parentLabel.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        val toDelete = target
                        deleteCategoryTarget = null
                        onDeleteCategory?.invoke(toDelete)
                        onDismiss()
                    },
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)
                ) {
                    Text("Delete")
                }
            },
            dismissButton = {
                TextButton(onClick = { deleteCategoryTarget = null }) {
                    Text("Cancel")
                }
            }
        )
        return
    }

    if (showDeleteCategoryPicker) {
        RushDialog(
            onDismissRequest = { showDeleteCategoryPicker = false },
            title = {
                Text(
                    text = "Select Category to Delete",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold
                )
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    linkedCategories.forEach { cat ->
                        val lvlLabel = when (cat.level) {
                            CategoryLevel.PROGRAM -> "Program"
                            CategoryLevel.COURSE -> "Course"
                            CategoryLevel.TOPIC -> "Topic"
                            CategoryLevel.GENERAL -> "General"
                        }
                        val count = activeDecks.count {
                            it.categoryId == cat.id ||
                                it.programCategoryId == cat.id ||
                                it.courseCategoryId == cat.id ||
                                it.topicCategoryId == cat.id
                        }
                        CategoryActionRow(
                            icon = Icons.Rounded.Delete,
                            title = cat.name,
                            subtitle = "$lvlLabel • $count deck(s)",
                            tint = MaterialTheme.colorScheme.error,
                            onClick = {
                                showDeleteCategoryPicker = false
                                deleteCategoryTarget = cat
                            }
                        )
                    }
                }
            },
            confirmButton = {},
            dismissButton = {
                TextButton(onClick = { showDeleteCategoryPicker = false }) {
                    Text("Cancel")
                }
            }
        )
        return
    }

    RushDialog(
        onDismissRequest = onDismiss,
        title = {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("Category", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                Text(
                    text = deck.title,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        },
        text = {
            Column(
                verticalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                if (isCategorized && currentPath.isNotBlank()) {
                    Surface(
                        color = accentColor.copy(alpha = 0.12f),
                        border = BorderStroke(1.dp, accentColor.copy(alpha = 0.35f)),
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Category,
                                contentDescription = null,
                                tint = accentColor,
                                modifier = Modifier.size(16.dp)
                            )
                            Text(
                                text = currentPath,
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.onSurface,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f)
                            )
                        }
                    }
                }

                CategoryActionRow(
                    icon = Icons.Rounded.Add,
                    title = "Create New Category",
                    subtitle = "Create a category and assign it to this deck",
                    tint = MaterialTheme.colorScheme.primary,
                    onClick = { showCreateCategoryPrompt = true }
                )
                CategoryActionRow(
                    icon = Icons.Rounded.Close,
                    title = "Uncategorize",
                    subtitle = "Remove category assignment from this deck",
                    tint = MaterialTheme.colorScheme.error,
                    selected = isExcluded && !isNormalDeck,
                    onClick = {
                        onUncategorize()
                        onDismiss()
                    }
                )
                CategoryActionRow(
                    icon = Icons.Rounded.AutoAwesome,
                    title = "Automatic",
                    subtitle = "Use deck hierarchy (${autoLevelFromHierarchy.label})",
                    tint = accentColor,
                    selected = isCategorized && record?.source != HierarchyCategorizer.SOURCE_MANUAL,
                    onClick = {
                        onResetToAuto()
                        onDismiss()
                    }
                )
                CategoryActionRow(
                    icon = Icons.Rounded.AccountTree,
                    title = "Normal Deck",
                    subtitle = "Keep as an ordinary deck without a category role",
                    tint = MaterialTheme.colorScheme.secondary,
                    selected = isNormalDeck,
                    onClick = {
                        onSetNormal()
                        onDismiss()
                    }
                )
                if (onDeleteCategory != null) {
                    val canDelete = linkedCategories.isNotEmpty()
                    CategoryActionRow(
                        icon = Icons.Rounded.Delete,
                        title = "Delete Category",
                        subtitle = when {
                            linkedCategories.size == 1 -> "Delete \"${linkedCategories.first().name}\" (keeps decks & cards)"
                            linkedCategories.size > 1 -> "Choose a linked category to delete (keeps decks & cards)"
                            else -> "No category assigned to this deck"
                        },
                        tint = if (canDelete) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.5f),
                        enabled = canDelete,
                        onClick = {
                            if (linkedCategories.size == 1) {
                                deleteCategoryTarget = linkedCategories.first()
                            } else if (linkedCategories.size > 1) {
                                showDeleteCategoryPicker = true
                            }
                        }
                    )
                }
            }
        },
        confirmButton = {},
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Close") }
        }
    )
}

@Composable
private fun CategoryActionRow(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    title: String,
    subtitle: String,
    tint: Color,
    selected: Boolean = false,
    enabled: Boolean = true,
    onClick: () -> Unit
) {
    Surface(
        color = if (selected) tint.copy(alpha = 0.14f) else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.42f),
        border = BorderStroke(
            width = 1.dp,
            color = if (selected) tint.copy(alpha = 0.55f) else MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.45f)
        ),
        shape = RoundedCornerShape(12.dp),
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .clickable(enabled = enabled, onClick = onClick)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 11.dp)
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = tint,
                modifier = Modifier.size(20.dp)
            )
            Column(
                verticalArrangement = Arrangement.spacedBy(2.dp),
                modifier = Modifier.weight(1f)
            ) {
                Text(
                    text = title,
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurface
                )
                Text(
                    text = subtitle,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
            }
            if (selected) {
                Icon(
                    imageVector = Icons.Rounded.CheckCircle,
                    contentDescription = null,
                    tint = tint,
                    modifier = Modifier.size(18.dp)
                )
            } else {
                Icon(
                    imageVector = Icons.Rounded.ChevronRight,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(18.dp)
                )
            }
        }
    }
}
