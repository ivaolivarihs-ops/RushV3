package com.rush.flashcards.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items as gridItems
import androidx.compose.foundation.lazy.items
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.rush.flashcards.data.backup.DeckCategorizationRecordDto
import com.rush.flashcards.data.local.dao.DeckWithStats
import com.rush.flashcards.data.local.dao.ReviewHistoryItem
import com.rush.flashcards.data.local.entity.CardEntity
import com.rush.flashcards.data.local.entity.CategoryEntity
import com.rush.flashcards.data.local.entity.CategoryLevel
import com.rush.flashcards.data.local.entity.DeckEntity
import com.rush.flashcards.data.local.entity.ReviewHistoryEntity
import com.rush.flashcards.domain.AnalyticsEngine
import com.rush.flashcards.domain.CategoryDeckHierarchy
import com.rush.flashcards.domain.CategoryLearningProgress
import com.rush.flashcards.domain.DailyReviewTrend
import com.rush.flashcards.domain.DeckAnalyticsSummary
import com.rush.flashcards.domain.DeckDetailAnalytics
import com.rush.flashcards.domain.DeckMasteryCategoryTab
import com.rush.flashcards.domain.DeckMasterySortMode
import com.rush.flashcards.domain.DeckOrganizer
import com.rush.flashcards.domain.FsrsScheduler
import com.rush.flashcards.domain.HierarchyAnalyticsNode
import com.rush.flashcards.domain.HierarchyCategorizer
import com.rush.flashcards.domain.HierarchyChildrenBatch
import com.rush.flashcards.domain.HierarchyLevel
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
import java.text.SimpleDateFormat
import java.time.LocalDate
import java.util.*

@Composable
fun LearningHistoryScreen(
    history: List<ReviewHistoryItem>,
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
    onUpdateDeckCategoryAndHierarchy: ((String, String?, String?, String?, HierarchyLevel?, Map<HierarchyLevel, String>, String?, Boolean) -> Unit)? = null
) {
    LaunchedEffect(Unit) {
        onRequestRefreshDashboard()
    }
    var selectedDeckId by remember { mutableStateOf<String?>(null) }
    var editingHierarchyDeckId by remember { mutableStateOf<String?>(null) }
    var progressSortOrder by remember { mutableStateOf(ProgressSortOrder.HIGHEST_FIRST) }
    var hierarchySearchQuery by remember { mutableStateOf("") }
    var showCreateCategoryDialog by remember { mutableStateOf(false) }
    var showRawLog by remember { mutableStateOf(false) }
    var isHierarchySectionExpanded by remember { mutableStateOf(true) }
    var expandedProgramBatches by remember { mutableStateOf(setOf(0)) }
    var expandedHierarchyIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    var expandedChildBatchKeys by remember { mutableStateOf<Set<String>>(emptySet()) }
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

    val allDeckSummaries = remember(dashboard) {
        (dashboard.majorDecks + dashboard.subdecks).distinctBy { it.deck.id }
    }
    val allDeckEntities = remember(allDeckSummaries) {
        allDeckSummaries.map { it.deck }
    }

    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
        modifier = Modifier.fillMaxSize()
    ) {
        item {
            StudyHeatmap(
                dailyCounts = heatmapCounts,
                totalCardsInCollection = totalCardsCount
            )
        }

        // Collection-wide Learned Progress Overview
        item {
            val ov = dashboard.collectionOverview
            RushModernCard(shape = RoundedCornerShape(18.dp), modifier = Modifier.fillMaxWidth()) {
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

                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        StatMetricBox(
                            label = "Learned",
                            value = "${ov.learnedCards}",
                            sub = "of ${ov.eligibleCards} reviewed",
                            valueColor = CramColors.Easy,
                            modifier = Modifier.weight(1f)
                        )
                        StatMetricBox(
                            label = "Difficult",
                            value = "${ov.difficultCards}",
                            sub = "Again / lapses",
                            valueColor = CramColors.Difficult,
                            modifier = Modifier.weight(1f)
                        )
                        StatMetricBox(
                            label = "Needs Review",
                            value = "${ov.needsReviewCards}",
                            sub = "${ov.newCards} new",
                            modifier = Modifier.weight(1f)
                        )
                    }
                    Text(
                        "Total unique cards: ${ov.totalCards} • Formula: (Learned / Eligible) × 100 (new cards excluded)",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }

        // Personalized Review Recommendations with Dual Concentric Circular Progress Rings
        item {
            RushModernCard(shape = RoundedCornerShape(18.dp), modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(Icons.Rounded.Warning, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                        Text(
                            "Recommended to Review",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                    }
                    if (dashboard.recommendations.isEmpty()) {
                        Text(
                            "You're caught up — no decks need urgent review right now.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    } else {
                        dashboard.recommendations.forEach { rec ->
                            RushGlassSubSurface(
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                                    modifier = Modifier.padding(10.dp)
                                ) {
                                    DualConcentricProgressRing(
                                        learnedPercent = rec.learnedPercent,
                                        difficultPercent = rec.difficultPercent,
                                        modifier = Modifier.size(54.dp)
                                    )
                                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                        Text(
                                            rec.pathLabel,
                                            style = MaterialTheme.typography.bodyMedium,
                                            fontWeight = FontWeight.SemiBold,
                                            color = MaterialTheme.colorScheme.onSurface,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                            LegendDotLabel(color = CramColors.Easy, text = "Learned ${rec.learnedPercent}%")
                                            LegendDotLabel(color = CramColors.Difficult, text = "Difficult ${rec.difficultPercent}%")
                                        }
                                        Text(
                                            rec.reason,
                                            style = MaterialTheme.typography.labelSmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                    }
                                    FilledTonalButton(
                                        onClick = { onOpenDeck(rec.deck.id) },
                                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp)
                                    ) {
                                        Text("Open Deck", style = MaterialTheme.typography.labelMedium)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // Unified Categorical Learning Progress (Single 5-Level Lazy Hierarchy Analytics System)
        item(key = "categorical_learning_progress_header") {
            CategoricalLearningProgressSectionHeader(
                totalRoots = dashboard.hierarchyTree.size,
                isExpanded = isHierarchySectionExpanded,
                sortOrder = progressSortOrder,
                searchQuery = hierarchySearchQuery,
                canCreateCategory = onCreateCategoryWithLevel != null,
                onToggleExpanded = { isHierarchySectionExpanded = !isHierarchySectionExpanded },
                onChangeSortOrder = { progressSortOrder = it },
                onSearchQueryChange = { hierarchySearchQuery = it },
                onCreateCategoryClick = { showCreateCategoryDialog = true }
            )
        }

        if (isHierarchySectionExpanded) {
            val flatRows = buildVisibleHierarchyRows(
                roots = dashboard.hierarchyTree,
                expandedProgramBatches = expandedProgramBatches,
                expandedIds = expandedHierarchyIds,
                expandedChildBatchKeys = expandedChildBatchKeys,
                childrenByParent = hierarchyChildrenByParent,
                sortOrder = progressSortOrder,
                searchQuery = hierarchySearchQuery
            )

            if (flatRows.isEmpty()) {
                item(key = "categorical_learning_progress_empty") {
                    RushModernCard(shape = RoundedCornerShape(16.dp), modifier = Modifier.fillMaxWidth()) {
                        Text(
                            text = if (hierarchySearchQuery.isNotBlank()) {
                                "No categories or decks match \"${hierarchySearchQuery.trim()}\"."
                            } else {
                                "No categorized programs or decks yet. Create a category or import decks to track learning progress."
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(16.dp)
                        )
                    }
                }
            } else {
                items(
                    items = flatRows,
                    key = { row -> row.rowKey }
                ) { row ->
                    when (row) {
                        is HierarchyFlatRow.ProgramBatchHeaderRow -> {
                            HierarchyCollapsibleBatchBar(
                                title = "Programs ${row.startNum}–${row.endNum}",
                                subtitle = "${row.count} ${if (row.count == 1) "program" else "programs"}",
                                isExpanded = row.isExpanded,
                                depth = 0,
                                accentColor = hierarchyLevelColor(HierarchyLevel.PROGRAM),
                                onClick = {
                                    expandedProgramBatches = if (row.batchIndex in expandedProgramBatches) {
                                        expandedProgramBatches - row.batchIndex
                                    } else {
                                        expandedProgramBatches + row.batchIndex
                                    }
                                }
                            )
                        }
                        is HierarchyFlatRow.ChildContainerHeaderRow -> {
                            val indentDp = ((row.depth - 1).coerceIn(0, 3) * 12).dp
                            val parentAccent = hierarchyLevelColor(row.parentLevel)
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(start = indentDp, top = 4.dp)
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    modifier = Modifier.weight(1f)
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .width(3.dp)
                                            .height(16.dp)
                                            .clip(RoundedCornerShape(2.dp))
                                            .background(parentAccent)
                                    )
                                    Surface(
                                        color = parentAccent.copy(alpha = 0.16f),
                                        shape = RoundedCornerShape(5.dp)
                                    ) {
                                        Text(
                                            text = hierarchyLevelShortLabel(row.parentLevel),
                                            style = MaterialTheme.typography.labelSmall,
                                            fontWeight = FontWeight.Bold,
                                            color = parentAccent,
                                            modifier = Modifier.padding(horizontal = 5.dp, vertical = 1.dp)
                                        )
                                    }
                                    Text(
                                        text = "${row.parentName} • ${row.totalCount} ${if (row.totalCount == 1) "subdeck" else "subdecks"}",
                                        style = MaterialTheme.typography.labelMedium,
                                        fontWeight = FontWeight.Bold,
                                        color = MaterialTheme.colorScheme.onSurface,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f)
                                    )
                                }
                                TextButton(
                                    onClick = { expandedHierarchyIds = expandedHierarchyIds - row.parentId },
                                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                                ) {
                                    Icon(
                                        imageVector = Icons.Rounded.ExpandLess,
                                        contentDescription = "Hide ${row.parentName}",
                                        tint = parentAccent,
                                        modifier = Modifier.size(16.dp)
                                    )
                                    Spacer(Modifier.width(2.dp))
                                    Text("Hide", style = MaterialTheme.typography.labelSmall, color = parentAccent)
                                }
                            }
                        }
                        is HierarchyFlatRow.NodePairRow -> {
                            val indentDp = (row.depth.coerceIn(0, 3) * 12).dp
                            val railAccent = row.parentLevel?.let { hierarchyLevelColor(it) }
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(start = indentDp)
                            ) {
                                if (railAccent != null && row.depth > 0) {
                                    Box(
                                        modifier = Modifier
                                            .width(2.5.dp)
                                            .height(142.dp)
                                            .clip(RoundedCornerShape(2.dp))
                                            .background(railAccent.copy(alpha = 0.55f))
                                    )
                                }
                                Row(
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                    modifier = Modifier.weight(1f)
                                ) {
                                    val renderTile: @Composable (HierarchyAnalyticsNode, Modifier) -> Unit = { node, mod ->
                                        val isNodeExpanded = node.id in expandedHierarchyIds
                                        HierarchicalAnalyticsBoxTile(
                                            node = node,
                                            isExpanded = isNodeExpanded,
                                            onPrimaryClick = {
                                                if (node.childCount > 0) {
                                                    if (isNodeExpanded) {
                                                        expandedHierarchyIds = expandedHierarchyIds - node.id
                                                    } else {
                                                        expandedHierarchyIds = expandedHierarchyIds + node.id
                                                        onLoadHierarchyChildren(node.id, false)
                                                    }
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
                                            },
                                            modifier = mod
                                        )
                                    }
                                    renderTile(row.left, Modifier.weight(1f))
                                    if (row.right != null) {
                                        renderTile(row.right, Modifier.weight(1f))
                                    } else {
                                        Spacer(Modifier.weight(1f))
                                    }
                                }
                            }
                        }
                        is HierarchyFlatRow.ChildBatchHeaderRow -> {
                            val batchKey = "${row.parentId}::batch::${row.batchIndex}"
                            HierarchyCollapsibleBatchBar(
                                title = "Decks ${row.startNum}–${row.endNum}",
                                subtitle = if (row.isExpanded) "Collapse" else "Show ${row.count}",
                                isExpanded = row.isExpanded,
                                depth = row.depth,
                                accentColor = hierarchyLevelColor(row.parentLevel),
                                onClick = {
                                    if (!row.isLoaded) {
                                        onLoadHierarchyChildren(row.parentId, true)
                                        expandedChildBatchKeys = expandedChildBatchKeys + batchKey
                                    } else {
                                        expandedChildBatchKeys = if (batchKey in expandedChildBatchKeys) {
                                            expandedChildBatchKeys - batchKey
                                        } else {
                                            expandedChildBatchKeys + batchKey
                                        }
                                    }
                                }
                            )
                        }
                        is HierarchyFlatRow.LoadingChildrenRow -> {
                            val indentDp = (row.depth.coerceIn(0, 3) * 12 + 8).dp
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(start = indentDp, top = 4.dp, bottom = 4.dp)
                            ) {
                                CircularProgressIndicator(
                                    strokeWidth = 2.dp,
                                    modifier = Modifier.size(14.dp)
                                )
                                Text(
                                    text = "Loading subdecks...",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    }
                }
            }
        }

        // Study Improvement & Performance
        item {
            val trend = dashboard.performanceTrend
            RushModernCard(shape = RoundedCornerShape(18.dp), modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(Icons.Rounded.Insights, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                        Text(
                            "Study Improvement & Performance",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        StatMetricBox(
                            label = "Reviews",
                            value = "${trend.totalReviews}",
                            sub = "${trend.correctCount} pass • ${trend.againCount} again",
                            modifier = Modifier.weight(1f)
                        )
                        StatMetricBox(
                            label = "Accuracy",
                            value = "${trend.accuracyPercent}%",
                            sub = if (trend.totalReviews >= 2) {
                                val sign = if (trend.accuracyDeltaPercent >= 0) "+" else ""
                                "${trend.earlyAccuracyPercent}% → ${trend.recentAccuracyPercent}% ($sign${trend.accuracyDeltaPercent}%)"
                            } else "Need 2+ reviews",
                            valueColor = if (trend.accuracyDeltaPercent >= 0) CramColors.Easy else CramColors.Difficult,
                            modifier = Modifier.weight(1f)
                        )
                        StatMetricBox(
                            label = "Avg Difficulty",
                            value = String.format("%.1f", trend.recentAvgDifficulty),
                            sub = if (trend.totalReviews >= 2) {
                                val sign = if (trend.difficultyDelta > 0) "+" else ""
                                "${String.format("%.1f", trend.earlyAvgDifficulty)} → ${String.format("%.1f", trend.recentAvgDifficulty)} ($sign${String.format("%.1f", trend.difficultyDelta)})"
                            } else "FSRS scale 1–10",
                            valueColor = if (trend.difficultyDelta <= 0.0) CramColors.Easy else CramColors.Moderate,
                            modifier = Modifier.weight(1f)
                        )
                    }

                    Text(
                        "Last 14 Days (Recalled vs Again)",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    DailyTrendBarChart(trends = dashboard.dailyTrends)

                    if (dashboard.attentionDecks.isNotEmpty() || dashboard.strongDecks.isNotEmpty() || dashboard.insufficientDataDecks.isNotEmpty()) {
                        HorizontalDivider()

                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(
                                text = "Needs More Attention",
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.Bold,
                                color = CramColors.Difficult
                            )
                            if (dashboard.attentionDecks.isEmpty()) {
                                Text(
                                    text = "No decks with sufficient Recall attempts (≥ ${AnalyticsEngine.MIN_REVIEWS_FOR_PERFORMANCE} reviews) need attention right now.",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            } else {
                                BatteryHealthDeckGrid(
                                    items = dashboard.attentionDecks.take(6),
                                    percentSelector = { it.accuracyPercent },
                                    colorSelector = { CramColors.Difficult },
                                    onOpenDeck = onOpenDeck
                                )
                            }
                        }

                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(
                                text = "Performing Well",
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.Bold,
                                color = CramColors.Easy
                            )
                            if (dashboard.strongDecks.isEmpty()) {
                                Text(
                                    text = "No decks have reached ≥ ${AnalyticsEngine.MIN_REVIEWS_FOR_PERFORMANCE} Recall reviews with solid accuracy yet.",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            } else {
                                BatteryHealthDeckGrid(
                                    items = dashboard.strongDecks.take(6),
                                    percentSelector = { it.accuracyPercent },
                                    colorSelector = { CramColors.Easy },
                                    onOpenDeck = onOpenDeck
                                )
                            }
                        }

                        if (dashboard.insufficientDataDecks.isNotEmpty()) {
                            Text(
                                text = "${dashboard.insufficientDataDecks.size} deck${if (dashboard.insufficientDataDecks.size == 1) "" else "s"} unstudied or under ${AnalyticsEngine.MIN_REVIEWS_FOR_PERFORMANCE} Recall reviews (insufficient data — excluded above).",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }
            }
        }

        // (Consolidated into Categorical Learning Progress above — no duplicate Hierarchical Analytics section)

        item {
            TextButton(onClick = { showRawLog = !showRawLog }) {
                Text(if (showRawLog) "Hide Recent Review Log" else "Show Recent Review Log (${history.size})")
            }
        }

        if (showRawLog) {
            val formatter = SimpleDateFormat("MMM d, yyyy HH:mm", Locale.getDefault())
            items(history.take(30), key = { it.history.id }) { item ->
                RushModernCard(shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.padding(12.dp)) {
                        Row(horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                            Text(
                                item.deckTitle,
                                style = MaterialTheme.typography.labelLarge,
                                fontWeight = FontWeight.SemiBold,
                                color = MaterialTheme.colorScheme.onSurface
                            )
                            Text(item.history.rating.name, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
                        }
                        Text(
                            item.cardFront,
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurface,
                            maxLines = 2
                        )
                        Text(
                            "${FsrsScheduler.formatInterval(item.history.previousIntervalDays)} → ${FsrsScheduler.formatInterval(item.history.newIntervalDays)} • ${formatter.format(Date(item.history.reviewedAt))}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
        }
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
    RushGlassSubSurface(
        shape = RoundedCornerShape(12.dp),
        modifier = modifier.height(94.dp)
    ) {
        Column(
            modifier = Modifier.fillMaxSize().padding(10.dp),
            verticalArrangement = Arrangement.SpaceBetween
        ) {
            AdaptiveFitText(
                text = label,
                style = MaterialTheme.typography.labelSmall,
                maxFontSize = 11.5.sp,
                minFontSize = 8.5.sp,
                maxLines = 1,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.fillMaxWidth()
            )
            AdaptiveFitText(
                text = value,
                style = MaterialTheme.typography.titleMedium,
                maxFontSize = 18.sp,
                minFontSize = 12.sp,
                maxLines = 1,
                fontWeight = FontWeight.Bold,
                color = valueColor,
                modifier = Modifier.fillMaxWidth()
            )
            AdaptiveFitText(
                text = sub,
                style = MaterialTheme.typography.labelSmall,
                maxFontSize = 10.5.sp,
                minFontSize = 8.sp,
                maxLines = 2,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.fillMaxWidth()
            )
        }
    }
}

@Composable
private fun DailyTrendBarChart(trends: List<DailyReviewTrend>) {
    val maxDay = (trends.maxOfOrNull { it.totalCount } ?: 1).coerceAtLeast(1)
    val tokens = LocalRushThemeTokens.current
    val emptyBarColor = if (tokens.isGlossy && tokens.isDark) {
        Color.White.copy(alpha = 0.14f)
    } else {
        MaterialTheme.colorScheme.surfaceVariant
    }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            verticalAlignment = Alignment.Bottom,
            modifier = Modifier.fillMaxWidth().height(76.dp)
        ) {
            trends.forEach { day ->
                val totalFrac = day.totalCount.toFloat() / maxDay.toFloat()
                val correctFrac = if (day.totalCount > 0) day.correctCount.toFloat() / day.totalCount.toFloat() else 1f
                Column(
                    verticalArrangement = Arrangement.Bottom,
                    horizontalAlignment = Alignment.CenterHorizontally,
                    modifier = Modifier.weight(1f).fillMaxHeight()
                ) {
                    if (day.totalCount == 0) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(4.dp)
                                .clip(RoundedCornerShape(2.dp))
                                .background(emptyBarColor)
                        )
                    } else {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .fillMaxHeight(totalFrac.coerceIn(0.10f, 1f))
                                .clip(RoundedCornerShape(3.dp))
                        ) {
                            if (day.againCount > 0) {
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .weight((1f - correctFrac).coerceAtLeast(0.08f))
                                        .background(CramColors.Difficult)
                                )
                            }
                            if (day.correctCount > 0) {
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .weight(correctFrac.coerceAtLeast(0.08f))
                                        .background(CramColors.Easy)
                                )
                            }
                        }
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
                    modifier = Modifier.fillMaxWidth()
                ) {
                    rowItems.forEach { item ->
                        val percent = percentSelector(item).coerceIn(0, 100)
                        val fillColor = colorSelector(percent)
                        BatteryHealthDeckCard(
                            title = item.deck.title,
                            percent = percent,
                            fillColor = fillColor,
                            onClick = { onOpenDeck(item.deck.id) },
                            modifier = Modifier.weight(1f)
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
            .height(78.dp)
            .clip(shape)
            .clickable(onClick = onClick)
    ) {
        Column(
            verticalArrangement = Arrangement.SpaceBetween,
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
                    minFontSize = 9.5.sp,
                    maxLines = 2,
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
                                            modifier = Modifier.fillMaxWidth()
                                        ) {
                                            rowItems.forEach { childSummary ->
                                                OrganizerDeckTile(
                                                    deckSummary = childSummary,
                                                    tileSurfaceColor = tileSurfaceColor,
                                                    tileBorderColor = tileBorderColor,
                                                    badgeLabel = null,
                                                    onClick = { onOpenDeck(childSummary.deck.id) },
                                                    modifier = Modifier.weight(1f)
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
                                        modifier = Modifier.fillMaxWidth()
                                    ) {
                                        rowItems.forEach { deckSummary ->
                                            OrganizerDeckTile(
                                                deckSummary = deckSummary,
                                                tileSurfaceColor = tileSurfaceColor,
                                                tileBorderColor = tileBorderColor,
                                                badgeLabel = null,
                                                onClick = { onOpenDeck(deckSummary.deck.id) },
                                                modifier = Modifier.weight(1f)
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
            .height(166.dp)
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
            verticalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier
                .fillMaxSize()
                .padding(12.dp)
        ) {
            if (badgeLabel != null) {
                AdaptiveFitText(
                    text = badgeLabel,
                    style = MaterialTheme.typography.labelSmall,
                    maxFontSize = 10.5.sp,
                    minFontSize = 8.5.sp,
                    maxLines = 1,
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
                    maxFontSize = 13.5.sp,
                    minFontSize = 10.sp,
                    maxLines = 2,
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
                maxLines = 1,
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

private sealed class HierarchyFlatRow(val rowKey: String, val depth: Int) {
    class ProgramBatchHeaderRow(
        val batchIndex: Int,
        val startNum: Int,
        val endNum: Int,
        val count: Int,
        val isExpanded: Boolean
    ) : HierarchyFlatRow("hpbatch_$batchIndex", 0)

    class ChildContainerHeaderRow(
        val parentId: String,
        val parentName: String,
        val parentLevel: HierarchyLevel,
        val totalCount: Int,
        depth: Int
    ) : HierarchyFlatRow("hchead_${parentId}_$depth", depth)

    class NodePairRow(
        val left: HierarchyAnalyticsNode,
        val right: HierarchyAnalyticsNode?,
        val parentLevel: HierarchyLevel?,
        depth: Int,
        rowSuffix: String
    ) : HierarchyFlatRow("hpair_${left.id}_${right?.id ?: "none"}_${depth}_$rowSuffix", depth)

    class ChildBatchHeaderRow(
        val parentId: String,
        val parentLevel: HierarchyLevel,
        val batchIndex: Int,
        val startNum: Int,
        val endNum: Int,
        val count: Int,
        val isLoaded: Boolean,
        val isExpanded: Boolean,
        depth: Int
    ) : HierarchyFlatRow("hcbatch_${parentId}_${batchIndex}_$depth", depth)

    class LoadingChildrenRow(
        val parentId: String,
        depth: Int
    ) : HierarchyFlatRow("hload_${parentId}_$depth", depth)
}

private fun buildVisibleHierarchyRows(
    roots: List<HierarchyAnalyticsNode>,
    expandedProgramBatches: Set<Int>,
    expandedIds: Set<String>,
    expandedChildBatchKeys: Set<String>,
    childrenByParent: Map<String, HierarchyChildrenBatch>,
    sortOrder: ProgressSortOrder = ProgressSortOrder.HIGHEST_FIRST,
    searchQuery: String = ""
): List<HierarchyFlatRow> {
    val q = searchQuery.trim().lowercase()
    val filteredRoots = if (q.isEmpty()) {
        roots
    } else {
        roots.filter { root ->
            root.name.lowercase().contains(q) ||
                root.level.label.lowercase().contains(q) ||
                childrenByParent[root.id]?.items?.any {
                    it.name.lowercase().contains(q) || it.level.label.lowercase().contains(q)
                } == true
        }
    }
    val sortedRoots = sortHierarchyNodes(filteredRoots, sortOrder)
    val out = ArrayList<HierarchyFlatRow>(sortedRoots.size + 16)
    val visited = HashSet<String>()

    fun appendBoxGrid(
        nodes: List<HierarchyAnalyticsNode>,
        depth: Int,
        parentLevel: HierarchyLevel?,
        prefix: String
    ) {
        val pairs = nodes.chunked(2)
        pairs.forEachIndexed { pairIdx, pair ->
            val left = pair[0]
            val right = pair.getOrNull(1)
            out.add(HierarchyFlatRow.NodePairRow(left, right, parentLevel, depth, "${prefix}_$pairIdx"))
            pair.forEach { node ->
                if (node.childCount > 0 && node.id in expandedIds && visited.add(node.id)) {
                    val childDepth = depth + 1
                    val batch = childrenByParent[node.id]
                    val totalCount = batch?.totalCount ?: node.childCount
                    out.add(
                        HierarchyFlatRow.ChildContainerHeaderRow(
                            parentId = node.id,
                            parentName = node.name,
                            parentLevel = node.level,
                            totalCount = totalCount,
                            depth = childDepth
                        )
                    )
                    if (batch == null) {
                        out.add(HierarchyFlatRow.LoadingChildrenRow(node.id, childDepth))
                    } else {
                        val batchSize = AnalyticsEngine.HIERARCHY_BATCH_SIZE
                        val sortedBatchItems = sortHierarchyNodes(batch.items, sortOrder)
                        // First 10 decks appear automatically
                        val firstTen = sortedBatchItems.take(batchSize)
                        appendBoxGrid(firstTen, childDepth, node.level, "${node.id}_b0")

                        // Additional decks beyond 10 appear in collapsible batches of 10 (11-20, 21-30, ...)
                        val totalBatchCount = (batch.totalCount + batchSize - 1) / batchSize
                        val loadedBatchCount = (sortedBatchItems.size + batchSize - 1) / batchSize
                        val visibleExtraBatches = (totalBatchCount - 1)
                            .coerceAtLeast(0)
                            .coerceAtMost(loadedBatchCount.coerceAtLeast(1))

                        for (bIdx in 1..visibleExtraBatches) {
                            val startIdx = bIdx * batchSize
                            val endNum = (startIdx + batchSize).coerceAtMost(batch.totalCount)
                            val chunk = sortedBatchItems.drop(startIdx).take(batchSize)
                            val isLoaded = chunk.isNotEmpty()
                            val batchKey = "${node.id}::batch::$bIdx"
                            val isBatchOpen = isLoaded && batchKey in expandedChildBatchKeys
                            out.add(
                                HierarchyFlatRow.ChildBatchHeaderRow(
                                    parentId = node.id,
                                    parentLevel = node.level,
                                    batchIndex = bIdx,
                                    startNum = startIdx + 1,
                                    endNum = endNum,
                                    count = (endNum - startIdx).coerceAtLeast(0),
                                    isLoaded = isLoaded,
                                    isExpanded = isBatchOpen,
                                    depth = childDepth
                                )
                            )
                            if (isBatchOpen) {
                                appendBoxGrid(chunk, childDepth, node.level, "${node.id}_b$bIdx")
                            }
                        }
                    }
                    visited.remove(node.id)
                }
            }
        }
    }

    val programBatchSize = AnalyticsEngine.HIERARCHY_PROGRAM_BATCH_SIZE
    val programChunks = sortedRoots.chunked(programBatchSize)
    programChunks.forEachIndexed { batchIdx, chunk ->
        val startNum = batchIdx * programBatchSize + 1
        val endNum = startNum + chunk.size - 1
        val isOpen = programChunks.size == 1 || batchIdx in expandedProgramBatches
        if (programChunks.size > 1) {
            out.add(
                HierarchyFlatRow.ProgramBatchHeaderRow(
                    batchIndex = batchIdx,
                    startNum = startNum,
                    endNum = endNum,
                    count = chunk.size,
                    isExpanded = isOpen
                )
            )
        }
        if (isOpen) {
            appendBoxGrid(chunk, 0, null, "root_b$batchIdx")
        }
    }

    return out
}

@Composable
private fun HierarchyCollapsibleBatchBar(
    title: String,
    subtitle: String,
    isExpanded: Boolean,
    depth: Int,
    accentColor: Color = MaterialTheme.colorScheme.primary,
    onClick: () -> Unit
) {
    val indentDp = (depth.coerceIn(0, 3) * 12).dp
    RushGlassSubSurface(
        shape = RoundedCornerShape(12.dp),
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = indentDp)
            .clip(RoundedCornerShape(12.dp))
            .clickable(onClick = onClick)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 9.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier.weight(1f)
            ) {
                Icon(
                    imageVector = if (isExpanded) Icons.Rounded.ExpandMore else Icons.Rounded.ChevronRight,
                    contentDescription = if (isExpanded) "Collapse $title" else "Expand $title",
                    tint = if (isExpanded) accentColor else MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(16.dp)
                )
                Text(
                    text = title,
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.SemiBold,
                    color = if (isExpanded) accentColor else MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Text(
                text = subtitle,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}

@Composable
private fun CategoricalLearningProgressSectionHeader(
    totalRoots: Int,
    isExpanded: Boolean,
    sortOrder: ProgressSortOrder,
    searchQuery: String,
    canCreateCategory: Boolean,
    onToggleExpanded: () -> Unit,
    onChangeSortOrder: (ProgressSortOrder) -> Unit,
    onSearchQueryChange: (String) -> Unit,
    onCreateCategoryClick: () -> Unit
) {
    RushModernCard(
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier
            .fillMaxWidth()
            .guideTarget(GuideTargets.STATS_CATEGORICAL_SECTION)
    ) {
        Column(
            verticalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier
                .fillMaxWidth()
                .padding(14.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(10.dp))
                        .clickable(onClick = onToggleExpanded)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Category,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.primary
                    )
                    Column(modifier = Modifier.weight(1f)) {
                        AdaptiveFitText(
                            text = "Categorical Learning Progress",
                            style = MaterialTheme.typography.titleMedium,
                            maxFontSize = 15.5.sp,
                            minFontSize = 11.5.sp,
                            maxLines = 1,
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.fillMaxWidth()
                        )
                        Text(
                            text = "$totalRoots ${if (totalRoots == 1) "program" else "programs"} • Tap any card to expand",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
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
                            modifier = Modifier.height(32.dp)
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
                    IconButton(
                        onClick = onToggleExpanded,
                        modifier = Modifier.size(30.dp)
                    ) {
                        Icon(
                            imageVector = if (isExpanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                            contentDescription = if (isExpanded) "Collapse Categorical Learning Progress" else "Expand Categorical Learning Progress",
                            tint = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }

            if (isExpanded) {
                // Color-coded hierarchy level legend
                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState())
                        .guideTarget(GuideTargets.STATS_CATEGORY_TABS)
                ) {
                    HierarchyLevel.ORDERED.forEach { lvl ->
                        val accent = hierarchyLevelColor(lvl)
                        Surface(
                            color = accent.copy(alpha = 0.14f),
                            border = BorderStroke(0.75.dp, accent.copy(alpha = 0.36f)),
                            shape = RoundedCornerShape(6.dp)
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                                modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp)
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(6.dp)
                                        .clip(CircleShape)
                                        .background(accent)
                                )
                                Text(
                                    text = hierarchyLevelShortLabel(lvl),
                                    style = MaterialTheme.typography.labelSmall,
                                    fontWeight = FontWeight.SemiBold,
                                    color = accent
                                )
                            }
                        }
                    }
                }

                // Search-only filter (never creates categories)
                OutlinedTextField(
                    value = searchQuery,
                    onValueChange = onSearchQueryChange,
                    placeholder = { Text("Filter programs or topics...", style = MaterialTheme.typography.bodySmall) },
                    leadingIcon = {
                        Icon(
                            imageVector = Icons.Rounded.Search,
                            contentDescription = null,
                            modifier = Modifier.size(18.dp)
                        )
                    },
                    trailingIcon = if (searchQuery.isNotEmpty()) {
                        {
                            IconButton(onClick = { onSearchQueryChange("") }) {
                                Icon(
                                    imageVector = Icons.Rounded.Close,
                                    contentDescription = "Clear filter",
                                    modifier = Modifier.size(16.dp)
                                )
                            }
                        }
                    } else null,
                    singleLine = true,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth()
                )
            }
        }
    }
}

@Composable
private fun HierarchicalAnalyticsBoxTile(
    node: HierarchyAnalyticsNode,
    isExpanded: Boolean,
    onPrimaryClick: () -> Unit,
    onOpenDeck: (String) -> Unit,
    onEditDeckHierarchy: (String) -> Unit,
    onTogglePin: () -> Unit = {},
    modifier: Modifier = Modifier
) {
    val tokens = LocalRushThemeTokens.current
    val tileHeight = 152.dp
    val ringSize = 38.dp
    val tileShape = RoundedCornerShape(18.dp)
    val hasChildren = node.childCount > 0
    val canPin = node.primaryDeckId != null || node.categoryId != null
    val progress = node.masteryPercent.coerceIn(0, 100)
    val levelAccent = hierarchyLevelColor(node.level)
    val trackColor = if (tokens.isGlossy && tokens.isDark) {
        Color.White.copy(alpha = 0.14f)
    } else {
        MaterialTheme.colorScheme.surfaceVariant
    }
    val pillLabel = if (hasChildren) {
        "${hierarchyLevelShortLabel(node.level)} • ${node.childCount}"
    } else {
        hierarchyLevelShortLabel(node.level)
    }

    RushModernCard(
        shape = tileShape,
        modifier = modifier
            .fillMaxWidth()
            .height(tileHeight)
            .clip(tileShape)
            .clickable(onClick = onPrimaryClick)
    ) {
        Row(modifier = Modifier.fillMaxSize()) {
            // Color-coded vertical hierarchy accent bar
            Box(
                modifier = Modifier
                    .width(3.5.dp)
                    .fillMaxHeight()
                    .background(levelAccent)
            )
            Column(
                verticalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier
                    .weight(1f)
                    .fillMaxHeight()
                    .padding(horizontal = 10.dp, vertical = 10.dp)
            ) {
                // Top Row: Color-Coded Level Badge + Pin / Edit / Open actions
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Surface(
                        color = levelAccent.copy(alpha = if (isExpanded) 0.26f else 0.15f),
                        shape = RoundedCornerShape(6.dp),
                        border = BorderStroke(
                            width = if (isExpanded) 1.dp else 0.75.dp,
                            color = levelAccent.copy(alpha = if (isExpanded) 0.9f else 0.38f)
                        ),
                        modifier = Modifier.weight(1f, fill = false)
                    ) {
                        AdaptiveFitText(
                            text = pillLabel,
                            style = MaterialTheme.typography.labelSmall,
                            maxFontSize = 10.sp,
                            minFontSize = 7.5.sp,
                            maxLines = 1,
                            fontWeight = FontWeight.Bold,
                            color = levelAccent,
                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                        )
                    }

                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(0.dp)
                    ) {
                        if (canPin) {
                            IconButton(
                                onClick = onTogglePin,
                                modifier = Modifier.size(22.dp)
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
                            IconButton(
                                onClick = { onEditDeckHierarchy(did) },
                                modifier = Modifier.size(22.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.Edit,
                                    contentDescription = "Edit deck category",
                                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.size(13.dp)
                                )
                            }
                            IconButton(
                                onClick = { onOpenDeck(did) },
                                modifier = Modifier.size(22.dp)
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

                // Middle Row: Adaptive Title + Card Count + Always-Visible 0/0/0 + Circular % Ring
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                        modifier = Modifier.weight(1f)
                    ) {
                        AdaptiveFitText(
                            text = node.name,
                            style = MaterialTheme.typography.titleSmall,
                            maxFontSize = 13.5.sp,
                            minFontSize = 7.5.sp,
                            maxLines = 2,
                            maxHeight = 34.dp,
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.fillMaxWidth()
                        )
                        AdaptiveFitText(
                            text = "${node.totalCards} Card${if (node.totalCards == 1) "" else "s"}",
                            style = MaterialTheme.typography.bodySmall,
                            maxFontSize = 11.sp,
                            minFontSize = 7.5.sp,
                            maxLines = 1,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.fillMaxWidth()
                        )
                        CompactDeckCounters(
                            newCards = node.newCards,
                            learningCards = node.learningCards,
                            reviewCards = node.reviewCards,
                            maxFontSize = 11.sp,
                            minFontSize = 7.5.sp,
                            modifier = Modifier.fillMaxWidth()
                        )
                    }

                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier.size(ringSize)
                    ) {
                        CircularProgressIndicator(
                            progress = { progress / 100f },
                            strokeWidth = 3.5.dp,
                            color = levelAccent,
                            trackColor = trackColor,
                            modifier = Modifier.fillMaxSize()
                        )
                        AdaptiveFitText(
                            text = "$progress%",
                            style = MaterialTheme.typography.labelSmall,
                            maxFontSize = 10.sp,
                            minFontSize = 7.sp,
                            maxLines = 1,
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.onSurface,
                            textAlign = TextAlign.Center,
                            modifier = Modifier.padding(horizontal = 3.dp)
                        )
                    }
                }

                // Bottom Progress Bar + Accuracy/Retention + Expand Indicator
                Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(3.5.dp)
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
                        AdaptiveFitText(
                            text = "Acc ${node.accuracyPercent}% • Ret ${node.retentionPercent}%",
                            style = MaterialTheme.typography.labelSmall,
                            maxFontSize = 10.sp,
                            minFontSize = 7.5.sp,
                            maxLines = 1,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.weight(1f)
                        )
                        if (hasChildren) {
                            Icon(
                                imageVector = if (isExpanded) Icons.Rounded.ExpandMore else Icons.Rounded.ChevronRight,
                                contentDescription = if (isExpanded) "Expanded" else "Expand",
                                tint = if (isExpanded) levelAccent else MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.size(14.dp)
                            )
                        }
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
    ) -> Unit,
    onResetToAuto: () -> Unit,
    onDismiss: () -> Unit
) {
    val activeDecks = remember(allDecks) { allDecks.filter { it.deletedAt == null } }
    val activeCategories = remember(categories) {
        categories.filter { it.deletedAt == null }.sortedBy { it.name.lowercase() }
    }
    val categoriesById = remember(activeCategories) { activeCategories.associateBy { it.id } }

    // Strictly exclude self and descendants to prevent circular parent-child references
    val validParentDecks = remember(activeDecks, deck.id) {
        activeDecks
            .filter { candidate ->
                candidate.id != deck.id && !DeckOrganizer.wouldCreateCycle(deck.id, candidate.id, activeDecks)
            }
            .sortedBy { it.title.lowercase() }
    }

    var selectedParentDeckId by remember(deck.id, deck.parentDeckId) { mutableStateOf(deck.parentDeckId) }
    val parentChanged = selectedParentDeckId != deck.parentDeckId

    val autoStructuralLevel = remember(selectedParentDeckId, allRecords, activeDecks, deck.id) {
        val pid = selectedParentDeckId
        if (pid == null) {
            HierarchyLevel.PROGRAM
        } else {
            val parentRec = allRecords[pid]
            val parentLvl = HierarchyCategorizer.getAssignedLevel(parentRec)
            if (parentLvl != null) {
                HierarchyCategorizer.nextLevelDown(parentLvl)
            } else {
                val byId = activeDecks.associateBy { it.id }
                var depth = 1
                var cur = byId[pid]?.parentDeckId
                val seen = HashSet<String>().apply { add(deck.id); add(pid) }
                while (cur != null && cur in byId && seen.add(cur)) {
                    depth += 1
                    cur = byId[cur]?.parentDeckId
                }
                when (depth) {
                    1 -> HierarchyLevel.COURSE
                    2 -> HierarchyLevel.MAJOR_TOPIC
                    3 -> HierarchyLevel.SUBTOPIC
                    else -> HierarchyLevel.SPECIFIC_LEARNING_AREA
                }
            }
        }
    }

    val isCurrentlyManual = record?.isManualOverride == true || record?.source == HierarchyCategorizer.SOURCE_MANUAL
    var manualLevelOverride by remember(deck.id, record) {
        mutableStateOf(
            if (isCurrentlyManual) HierarchyCategorizer.getAssignedLevel(record) else null
        )
    }
    val effectiveLevel = manualLevelOverride ?: autoStructuralLevel
    val effectiveAccent = hierarchyLevelColor(effectiveLevel)

    var selectedCategoryId by remember(deck.id, deck.topicCategoryId, deck.courseCategoryId, deck.programCategoryId, deck.categoryId) {
        mutableStateOf(
            deck.topicCategoryId ?: deck.courseCategoryId ?: deck.programCategoryId ?: deck.categoryId
        )
    }

    val currentPath = remember(record, deck.title) {
        HierarchyCategorizer.formatHierarchyPath(record).ifBlank { deck.title }
    }

    RushDialog(
        onDismissRequest = onDismiss,
        title = {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("Deck Category", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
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
                verticalArrangement = Arrangement.spacedBy(12.dp),
                modifier = Modifier
                    .heightIn(max = 460.dp)
                    .verticalScroll(rememberScrollState())
            ) {
                // Current Position + Automatic vs Manual Badge
                Surface(
                    color = effectiveAccent.copy(alpha = 0.12f),
                    border = BorderStroke(1.dp, effectiveAccent.copy(alpha = 0.35f)),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                        modifier = Modifier.padding(10.dp)
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                Surface(
                                    color = if (isCurrentlyManual) Color(0x2EF59E0B) else effectiveAccent.copy(alpha = 0.22f),
                                    shape = RoundedCornerShape(6.dp)
                                ) {
                                    Text(
                                        text = if (isCurrentlyManual) "MANUAL OVERRIDE" else "AUTOMATIC",
                                        style = MaterialTheme.typography.labelSmall,
                                        fontWeight = FontWeight.Bold,
                                        color = if (isCurrentlyManual) Color(0xFFF59E0B) else effectiveAccent,
                                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                                    )
                                }
                                Text(
                                    text = effectiveLevel.label,
                                    style = MaterialTheme.typography.labelMedium,
                                    fontWeight = FontWeight.Bold,
                                    color = effectiveAccent
                                )
                            }
                            if (isCurrentlyManual) {
                                TextButton(
                                    onClick = onResetToAuto,
                                    contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp),
                                    modifier = Modifier.height(26.dp)
                                ) {
                                    Icon(Icons.Rounded.Refresh, contentDescription = null, modifier = Modifier.size(13.dp))
                                    Spacer(Modifier.width(3.dp))
                                    Text("Reset", style = MaterialTheme.typography.labelSmall)
                                }
                            }
                        }
                        Text(
                            text = currentPath,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurface,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }

                // 1. Parent Deck (Move Deck in Hierarchy — cycle-safe)
                if (activeDecks.size > 1) {
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(
                            text = "Parent Deck (Position in Hierarchy)",
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                        Column(
                            verticalArrangement = Arrangement.spacedBy(2.dp),
                            modifier = Modifier
                                .heightIn(max = 136.dp)
                                .verticalScroll(rememberScrollState())
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable {
                                        selectedParentDeckId = null
                                        if (deck.parentDeckId != null) manualLevelOverride = null
                                    }
                                    .padding(vertical = 2.dp)
                            ) {
                                RadioButton(
                                    selected = selectedParentDeckId == null,
                                    onClick = {
                                        selectedParentDeckId = null
                                        if (deck.parentDeckId != null) manualLevelOverride = null
                                    }
                                )
                                Text("Top Level (Program)", style = MaterialTheme.typography.bodySmall)
                            }
                            validParentDecks.forEach { candidate ->
                                val path = DeckOrganizer.buildBreadcrumbs(candidate.id, activeDecks)
                                    .joinToString(" › ") { it.title }
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable {
                                            selectedParentDeckId = candidate.id
                                            if (candidate.id != deck.parentDeckId) manualLevelOverride = null
                                        }
                                        .padding(vertical = 2.dp)
                                ) {
                                    RadioButton(
                                        selected = selectedParentDeckId == candidate.id,
                                        onClick = {
                                            selectedParentDeckId = candidate.id
                                            if (candidate.id != deck.parentDeckId) manualLevelOverride = null
                                        }
                                    )
                                    Text(
                                        text = path,
                                        style = MaterialTheme.typography.bodySmall,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                            }
                        }
                        if (parentChanged) {
                            Text(
                                text = "Moving updates this deck to ${autoStructuralLevel.label} and cascades to subdecks.",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.primary
                            )
                        }
                    }
                }

                // 2. Unified Category Level (Automatic or Manual Override)
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        text = "Category Level",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState())
                    ) {
                        FilterChip(
                            selected = manualLevelOverride == null,
                            onClick = { manualLevelOverride = null },
                            label = {
                                Text(
                                    "Auto (${hierarchyLevelShortLabel(autoStructuralLevel)})",
                                    style = MaterialTheme.typography.labelSmall
                                )
                            }
                        )
                        HierarchyLevel.ORDERED.forEach { lvl ->
                            FilterChip(
                                selected = manualLevelOverride == lvl,
                                onClick = { manualLevelOverride = lvl },
                                label = {
                                    Text(
                                        hierarchyLevelShortLabel(lvl),
                                        style = MaterialTheme.typography.labelSmall
                                    )
                                }
                            )
                        }
                    }
                    Text(
                        text = "Manual overrides persist across restarts and backups. Subdecks cascade beneath this level.",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }

                // 3. Optional Category Group (Single unified list — no search-or-create)
                if (activeCategories.isNotEmpty()) {
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(
                            text = "Category Group (optional)",
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                        Column(
                            verticalArrangement = Arrangement.spacedBy(2.dp),
                            modifier = Modifier
                                .heightIn(max = 128.dp)
                                .verticalScroll(rememberScrollState())
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable { selectedCategoryId = null }
                                    .padding(vertical = 2.dp)
                            ) {
                                RadioButton(
                                    selected = selectedCategoryId == null,
                                    onClick = { selectedCategoryId = null }
                                )
                                Text("Automatic from Deck Hierarchy", style = MaterialTheme.typography.bodySmall)
                            }
                            activeCategories.forEach { cat ->
                                val lvlTag = when (cat.level) {
                                    CategoryLevel.PROGRAM -> "Program"
                                    CategoryLevel.COURSE -> "Course"
                                    else -> "Topic"
                                }
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable { selectedCategoryId = cat.id }
                                        .padding(vertical = 2.dp)
                                ) {
                                    RadioButton(
                                        selected = selectedCategoryId == cat.id,
                                        onClick = { selectedCategoryId = cat.id }
                                    )
                                    Text(
                                        text = "${cat.name} ($lvlTag)",
                                        style = MaterialTheme.typography.bodySmall,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    val chosen = selectedCategoryId?.let { categoriesById[it] }
                    var programId: String? = null
                    var courseId: String? = null
                    var topicId: String? = null
                    if (chosen != null) {
                        when (chosen.level) {
                            CategoryLevel.PROGRAM -> programId = chosen.id
                            CategoryLevel.COURSE -> {
                                courseId = chosen.id
                                programId = chosen.parentCategoryId
                            }
                            CategoryLevel.TOPIC, CategoryLevel.GENERAL -> {
                                topicId = chosen.id
                                courseId = chosen.parentCategoryId
                                programId = courseId?.let { categoriesById[it]?.parentCategoryId }
                            }
                        }
                    }
                    onSave(
                        programId,
                        courseId,
                        topicId,
                        manualLevelOverride,
                        emptyMap(),
                        selectedParentDeckId,
                        parentChanged
                    )
                }
            ) {
                Text("Save")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel") }
        }
    )
}
