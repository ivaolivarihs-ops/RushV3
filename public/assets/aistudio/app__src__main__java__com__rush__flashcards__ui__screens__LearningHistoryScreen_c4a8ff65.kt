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
import androidx.compose.material.icons.rounded.ArrowDownward
import androidx.compose.material.icons.rounded.ArrowUpward
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Category
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.Insights
import androidx.compose.material.icons.rounded.Refresh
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
import com.rush.flashcards.data.local.entity.ReviewHistoryEntity
import com.rush.flashcards.domain.AnalyticsEngine
import com.rush.flashcards.domain.CategoryDeckHierarchy
import com.rush.flashcards.domain.CategoryLearningProgress
import com.rush.flashcards.domain.DailyReviewTrend
import com.rush.flashcards.domain.DeckAnalyticsSummary
import com.rush.flashcards.domain.DeckDetailAnalytics
import com.rush.flashcards.domain.DeckMasteryCategoryTab
import com.rush.flashcards.domain.DeckMasterySortMode
import com.rush.flashcards.domain.FsrsScheduler
import com.rush.flashcards.domain.HierarchyAnalyticsNode
import com.rush.flashcards.domain.HierarchyCategorizer
import com.rush.flashcards.domain.HierarchyLevel
import com.rush.flashcards.domain.ProgressSortOrder
import com.rush.flashcards.domain.StudyAnalyticsDashboard
import com.rush.flashcards.ui.components.AdaptiveFitText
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
    onRedetectHierarchies: () -> Unit = {}
) {
    LaunchedEffect(Unit) {
        onRequestRefreshDashboard()
    }
    var selectedDeckId by remember { mutableStateOf<String?>(null) }
    var editingHierarchyDeckId by remember { mutableStateOf<String?>(null) }
    var selectedCategoryProgress by remember { mutableStateOf<CategoryLearningProgress?>(null) }
    var selectedCategoryTab by remember { mutableStateOf(CategoryLevel.PROGRAM) }
    var progressSortOrder by remember { mutableStateOf(ProgressSortOrder.HIGHEST_FIRST) }
    var organizerProgram by remember { mutableStateOf<CategoryLearningProgress?>(null) }
    var organizerCourse by remember { mutableStateOf<CategoryLearningProgress?>(null) }
    var organizerCourseParentProgram by remember { mutableStateOf<CategoryLearningProgress?>(null) }
    var showRawLog by remember { mutableStateOf(false) }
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
    val coursesByProgramId = remember(dashboard.categoryProgress, categories, allDeckEntities) {
        val map = LinkedHashMap<String, List<CategoryLearningProgress>>()
        val programIds = buildSet {
            dashboard.categoryProgress
                .filter { it.level == CategoryLevel.PROGRAM }
                .mapNotNullTo(this) { it.categoryId }
            categories
                .filter { it.deletedAt == null && it.level == CategoryLevel.PROGRAM }
                .mapTo(this) { it.id }
        }
        if (categories.isNotEmpty()) {
            programIds.forEach { programId ->
                val scopedCourses = AnalyticsEngine.resolveCourseEntitiesForProgram(
                    programId = programId,
                    categories = categories,
                    decks = allDeckEntities
                )
                if (scopedCourses.isNotEmpty()) {
                    map[programId] = AnalyticsEngine.buildProgramCourseProgressItems(
                        programId = programId,
                        scopedCourses = scopedCourses,
                        categoryProgress = dashboard.categoryProgress,
                        decks = allDeckEntities
                    )
                }
            }
        } else {
            val fallback = LinkedHashMap<String, MutableList<CategoryLearningProgress>>()
            dashboard.categoryProgress
                .filter { it.level == CategoryLevel.COURSE }
                .forEach { course ->
                    val parentId = course.parentCategoryId?.takeIf { it in programIds } ?: return@forEach
                    fallback.getOrPut(parentId) { ArrayList() }.add(course)
                }
            fallback.forEach { (programId, list) -> map[programId] = list }
        }
        map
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

        // Categorical Learning Progress (Programs -> Courses -> Direct Decks)
        item {
            val sortedCategoriesForTab = remember(dashboard.categoryProgress, selectedCategoryTab, progressSortOrder) {
                val filtered = dashboard.categoryProgress.filter { it.level == selectedCategoryTab }
                AnalyticsEngine.sortCategoryProgress(filtered, progressSortOrder)
            }
            val categoryRows = remember(sortedCategoriesForTab) {
                sortedCategoriesForTab.chunked(2)
            }
            RushModernCard(shape = RoundedCornerShape(18.dp), modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier
                            .fillMaxWidth()
                            .guideTarget(GuideTargets.STATS_CATEGORICAL_SECTION)
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.weight(1f)
                        ) {
                            Icon(Icons.Rounded.Category, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                            Text(
                                "Categorical Learning Progress",
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold,
                                color = MaterialTheme.colorScheme.onSurface,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        ProgressSortArrowsToggle(
                            sortOrder = progressSortOrder,
                            onChangeSortOrder = { progressSortOrder = it }
                        )
                    }
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .guideTarget(GuideTargets.STATS_CATEGORY_TABS)
                    ) {
                        FilterChip(
                            selected = selectedCategoryTab == CategoryLevel.PROGRAM,
                            onClick = { selectedCategoryTab = CategoryLevel.PROGRAM },
                            label = { Text("Programs") }
                        )
                        FilterChip(
                            selected = selectedCategoryTab == CategoryLevel.COURSE,
                            onClick = { selectedCategoryTab = CategoryLevel.COURSE },
                            label = { Text("Courses") }
                        )
                    }
                    if (sortedCategoriesForTab.isEmpty()) {
                        Text(
                            text = if (selectedCategoryTab == CategoryLevel.PROGRAM) {
                                "No programs with flashcards yet."
                            } else {
                                "No courses with flashcards yet."
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    } else {
                        Column(
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            categoryRows.forEach { rowItems ->
                                Row(
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    rowItems.forEach { cat ->
                                        val isProgram = selectedCategoryTab == CategoryLevel.PROGRAM
                                        val childCourseCount = if (isProgram) {
                                            cat.categoryId?.let { coursesByProgramId[it]?.size } ?: 0
                                        } else {
                                            0
                                        }
                                        val deckCount = cat.topLevelDeckCount
                                        val isSelected = if (isProgram) {
                                            organizerProgram?.categoryId == cat.categoryId
                                        } else {
                                            organizerCourse?.categoryId == cat.categoryId
                                        }
                                        val accentColor = coverageHealthColor(cat.learnedPercent)
                                        val tileShape = RoundedCornerShape(14.dp)
                                        val interactionSource = remember(cat.categoryId) { MutableInteractionSource() }
                                        val isPressed by interactionSource.collectIsPressedAsState()
                                        val pressScale by animateFloatAsState(
                                            targetValue = if (isPressed) 0.985f else 1f,
                                            label = "categoryCardPressScale"
                                        )
                                        RushGlassSubSurface(
                                            shape = tileShape,
                                            highlighted = isPressed || isSelected,
                                            modifier = Modifier
                                                .weight(1f)
                                                .height(142.dp)
                                                .graphicsLayer {
                                                    scaleX = pressScale
                                                    scaleY = pressScale
                                                }
                                                .clip(tileShape)
                                                .clickable(
                                                    interactionSource = interactionSource,
                                                    indication = LocalIndication.current,
                                                    onClickLabel = if (isProgram) "Open program courses" else "Open course decks"
                                                ) {
                                                    selectedCategoryProgress = null
                                                    if (isProgram) {
                                                        organizerCourse = null
                                                        organizerCourseParentProgram = null
                                                        organizerProgram = cat
                                                    } else {
                                                        organizerProgram = null
                                                        organizerCourseParentProgram = null
                                                        organizerCourse = cat
                                                    }
                                                }
                                        ) {
                                            Column(
                                                verticalArrangement = Arrangement.SpaceBetween,
                                                modifier = Modifier.fillMaxSize().padding(12.dp)
                                            ) {
                                                Row(
                                                    verticalAlignment = Alignment.Top,
                                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                    modifier = Modifier.fillMaxWidth()
                                                ) {
                                                    AdaptiveFitText(
                                                        text = cat.categoryName,
                                                        style = MaterialTheme.typography.bodyMedium,
                                                        maxFontSize = 13.5.sp,
                                                        minFontSize = 10.sp,
                                                        maxLines = 2,
                                                        fontWeight = FontWeight.Bold,
                                                        color = MaterialTheme.colorScheme.onSurface,
                                                        modifier = Modifier.weight(1f)
                                                    )
                                                    Text(
                                                        text = "${cat.learnedPercent}%",
                                                        style = MaterialTheme.typography.labelLarge,
                                                        fontWeight = FontWeight.Bold,
                                                        color = accentColor
                                                    )
                                                }

                                                SegmentedCategoryProgressBar(
                                                    learnedPercent = cat.learnedPercent,
                                                    difficultPercent = cat.difficultPercent,
                                                    needsReviewPercent = cat.needsReviewPercent
                                                )

                                                Text(
                                                    text = "${cat.studiedCards}/${cat.totalCards} studied",
                                                    style = MaterialTheme.typography.labelSmall,
                                                    fontWeight = FontWeight.Medium,
                                                    color = MaterialTheme.colorScheme.onSurface
                                                )

                                                Text(
                                                    text = "L ${cat.learnedCards} • D ${cat.difficultCards} • R ${cat.needsReviewCards}",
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
                                                        text = if (isProgram) {
                                                            if (childCourseCount > 0) {
                                                                "$childCourseCount course${if (childCourseCount == 1) "" else "s"}"
                                                            } else {
                                                                "Courses"
                                                            }
                                                        } else {
                                                            "Decks"
                                                        },
                                                        style = MaterialTheme.typography.labelSmall,
                                                        fontWeight = FontWeight.SemiBold,
                                                        color = MaterialTheme.colorScheme.primary
                                                    )
                                                }
                                            }
                                        }
                                    }
                                    if (rowItems.size < 2) {
                                        Spacer(modifier = Modifier.weight(1f))
                                    }
                                }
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

        // Interactive 5-Level Hierarchical Analytics Drill-Down
        if (dashboard.hierarchyTree.isNotEmpty()) {
            item {
                HierarchicalAnalyticsDrillDownCard(
                    roots = dashboard.hierarchyTree,
                    onOpenDeck = onOpenDeck,
                    onEditDeckHierarchy = { editingHierarchyDeckId = it },
                    onRedetectHierarchies = onRedetectHierarchies
                )
            }
        }

        item {
            UnifiedDeckMasteryOverviewCard(
                courseDecks = dashboard.courseMasteryDecks,
                topicDecks = dashboard.topicMasteryDecks,
                onOpenDeck = onOpenDeck,
                onEditDeckHierarchy = { editingHierarchyDeckId = it }
            )
        }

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

    organizerProgram?.let { program ->
        val programCourses = remember(program.categoryId, coursesByProgramId, progressSortOrder) {
            val raw = program.categoryId?.let { coursesByProgramId[it] }.orEmpty()
            AnalyticsEngine.sortCategoryProgress(raw, progressSortOrder)
        }
        ProgramCoursesOrganizerDialog(
            program = program,
            courses = programCourses,
            sortOrder = progressSortOrder,
            onChangeSortOrder = { progressSortOrder = it },
            onSelectCourse = { selectedCourse ->
                organizerCourseParentProgram = program
                organizerProgram = null
                organizerCourse = selectedCourse
            },
            onOpenProgramDetails = {
                organizerProgram = null
                selectedCategoryProgress = program
            },
            onDismiss = { organizerProgram = null }
        )
    }

    organizerCourse?.let { course ->
        val parentProgram = organizerCourseParentProgram
        CourseDecksOrganizerDialog(
            course = course,
            parentProgram = parentProgram,
            categories = categories,
            allDecks = allDeckSummaries,
            sortOrder = progressSortOrder,
            onChangeSortOrder = { progressSortOrder = it },
            onOpenDeck = { deckId ->
                organizerCourse = null
                organizerCourseParentProgram = null
                organizerProgram = null
                selectedCategoryProgress = null
                onOpenDeck(deckId)
            },
            onOpenCourseDetails = {
                organizerCourse = null
                organizerCourseParentProgram = null
                selectedCategoryProgress = course
            },
            onBackToProgram = parentProgram?.let { prevProgram ->
                {
                    organizerCourse = null
                    organizerCourseParentProgram = null
                    organizerProgram = prevProgram
                }
            },
            onDismiss = {
                organizerCourse = null
                organizerCourseParentProgram = null
            }
        )
    }

    selectedCategoryProgress?.let { cat ->
        val matchingDecks = remember(cat.categoryId, cat.topLevelDeckIds, allDeckSummaries, progressSortOrder) {
            AnalyticsEngine.sortDeckSummariesByProgress(
                matchingDecksForCategory(cat, allDeckSummaries),
                progressSortOrder
            )
        }
        RushDialog(
            onDismissRequest = { selectedCategoryProgress = null },
            title = { Text(cat.categoryName) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        "Studied: ${cat.studiedCards}/${cat.totalCards} • " +
                            "Learned: ${cat.learnedCards} (${cat.learnedPercent}%) • " +
                            "Difficult: ${cat.difficultCards} (${cat.difficultPercent}%) • " +
                            "Needs review: ${cat.needsReviewCards} (${cat.needsReviewPercent}%)",
                        style = MaterialTheme.typography.bodySmall
                    )
                    HorizontalDivider()
                    if (matchingDecks.isEmpty()) {
                        Text("No top-level decks in this category.", style = MaterialTheme.typography.bodySmall)
                    } else {
                        matchingDecks.forEach { d ->
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text(
                                    "${d.deck.title} (${d.cardCount})",
                                    style = MaterialTheme.typography.bodyMedium,
                                    modifier = Modifier.weight(1f)
                                )
                                TextButton(
                                    onClick = {
                                        selectedCategoryProgress = null
                                        organizerCourse = null
                                        organizerCourseParentProgram = null
                                        organizerProgram = null
                                        onOpenDeck(d.deck.id)
                                    }
                                ) { Text("Open") }
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { selectedCategoryProgress = null }) { Text("Close") }
            }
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
            DeckHierarchyEditDialog(
                deckTitle = deckSummary.deck.title,
                record = record,
                onConfirmAuto = {
                    onConfirmDeckHierarchy(targetId)
                    editingHierarchyDeckId = null
                },
                onSaveManual = { level, customNames ->
                    onSetManualDeckHierarchy(targetId, level, customNames)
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

@Composable
private fun HierarchicalAnalyticsDrillDownCard(
    roots: List<HierarchyAnalyticsNode>,
    onOpenDeck: (String) -> Unit,
    onEditDeckHierarchy: (String) -> Unit,
    onRedetectHierarchies: () -> Unit
) {
    var pathIds by remember(roots) { mutableStateOf<List<String>>(emptyList()) }

    val activeTrail = remember(roots, pathIds) {
        val trail = mutableListOf<HierarchyAnalyticsNode>()
        var levelNodes = roots
        for (id in pathIds) {
            val found = levelNodes.firstOrNull { it.id == id } ?: break
            trail.add(found)
            levelNodes = found.children
        }
        trail
    }
    val currentScope = activeTrail.lastOrNull()
    val visibleChildren = currentScope?.children ?: roots

    RushModernCard(shape = RoundedCornerShape(18.dp), modifier = Modifier.fillMaxWidth()) {
        Column(
            verticalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier.fillMaxWidth().padding(14.dp)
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
                    Icon(
                        imageVector = Icons.Rounded.AccountTree,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.primary
                    )
                    Column(modifier = Modifier.weight(1f)) {
                        AdaptiveFitText(
                            text = "Hierarchical Analytics",
                            style = MaterialTheme.typography.titleMedium,
                            maxFontSize = 15.5.sp,
                            minFontSize = 12.sp,
                            maxLines = 1,
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.fillMaxWidth()
                        )
                        Text(
                            text = "Program › Course › Major Topic › Subtopic › Area",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
                TextButton(
                    onClick = onRedetectHierarchies,
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.AutoAwesome,
                        contentDescription = null,
                        modifier = Modifier.size(15.dp)
                    )
                    Spacer(Modifier.width(4.dp))
                    Text("Auto-Detect", style = MaterialTheme.typography.labelSmall)
                }
            }

            // Breadcrumb bar
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState())
            ) {
                TextButton(
                    onClick = { pathIds = emptyList() },
                    contentPadding = PaddingValues(horizontal = 6.dp, vertical = 2.dp)
                ) {
                    Text(
                        text = "All Levels",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = if (activeTrail.isEmpty()) FontWeight.Bold else FontWeight.Normal
                    )
                }
                activeTrail.forEachIndexed { idx, node ->
                    Icon(
                        imageVector = Icons.Rounded.ChevronRight,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(16.dp)
                    )
                    val isLast = idx == activeTrail.lastIndex
                    TextButton(
                        onClick = { pathIds = activeTrail.take(idx + 1).map { it.id } },
                        contentPadding = PaddingValues(horizontal = 6.dp, vertical = 2.dp)
                    ) {
                        Text(
                            text = node.name,
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = if (isLast) FontWeight.Bold else FontWeight.Normal
                        )
                    }
                }
            }

            // Scope summary metrics when drilled into a node
            if (currentScope != null) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = "${currentScope.level.label} • ${currentScope.totalCards} cards",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.primary
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        currentScope.primaryDeckId?.let { did ->
                            TextButton(
                                onClick = { onEditDeckHierarchy(did) },
                                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                            ) {
                                Text("Edit Role", style = MaterialTheme.typography.labelSmall)
                            }
                            TextButton(
                                onClick = { onOpenDeck(did) },
                                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                            ) {
                                Text("Open Deck", style = MaterialTheme.typography.labelSmall)
                            }
                        }
                    }
                }

                val sign = if (currentScope.improvementDelta > 0) "+" else ""
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    StatMetricBox(
                        label = "Mastery",
                        value = "${currentScope.masteryPercent}%",
                        sub = "Progress ${currentScope.reviewProgressPercent}%",
                        valueColor = coverageHealthColor(currentScope.masteryPercent),
                        modifier = Modifier.weight(1f)
                    )
                    StatMetricBox(
                        label = "Accuracy",
                        value = "${currentScope.accuracyPercent}%",
                        sub = "Retention ${currentScope.retentionPercent}%",
                        valueColor = coverageHealthColor(currentScope.accuracyPercent),
                        modifier = Modifier.weight(1f)
                    )
                    StatMetricBox(
                        label = "Coverage",
                        value = "${currentScope.coveragePercent}%",
                        sub = "Trend $sign${currentScope.improvementDelta}%",
                        valueColor = if (currentScope.improvementDelta >= 0) CramColors.Easy else CramColors.Difficult,
                        modifier = Modifier.weight(1f)
                    )
                }
                Text(
                    text = "${currentScope.totalReviews} reviews • ${currentScope.strengthsCount} strong • ${currentScope.weaknessesCount} need attention",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }

            if (visibleChildren.isEmpty()) {
                Text(
                    text = "Leaf hierarchy level reached. Tap Open Deck above to review cards or edit its role.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            } else {
                val rows = visibleChildren.chunked(2)
                rows.forEach { pair ->
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        pair.forEach { node ->
                            val primaryColor = coverageHealthColor(node.masteryPercent)
                            RushGlassSubSurface(
                                shape = RoundedCornerShape(14.dp),
                                modifier = Modifier
                                    .weight(1f)
                                    .height(148.dp)
                                    .clip(RoundedCornerShape(14.dp))
                                    .clickable {
                                        if (node.children.isNotEmpty()) {
                                            pathIds = activeTrail.map { it.id } + node.id
                                        } else {
                                            node.primaryDeckId?.let(onOpenDeck)
                                        }
                                    }
                            ) {
                                Column(
                                    verticalArrangement = Arrangement.SpaceBetween,
                                    modifier = Modifier.fillMaxSize().padding(10.dp)
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        modifier = Modifier.fillMaxWidth()
                                    ) {
                                        AdaptiveFitText(
                                            text = node.level.label,
                                            style = MaterialTheme.typography.labelSmall,
                                            maxFontSize = 10.sp,
                                            minFontSize = 8.sp,
                                            maxLines = 1,
                                            fontWeight = FontWeight.SemiBold,
                                            color = MaterialTheme.colorScheme.primary,
                                            modifier = Modifier.weight(1f)
                                        )
                                        if (node.primaryDeckId != null) {
                                            IconButton(
                                                onClick = { onEditDeckHierarchy(node.primaryDeckId) },
                                                modifier = Modifier.size(22.dp)
                                            ) {
                                                Icon(
                                                    imageVector = Icons.Rounded.Edit,
                                                    contentDescription = "Edit hierarchy role",
                                                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                                    modifier = Modifier.size(14.dp)
                                                )
                                            }
                                        }
                                    }

                                    Row(
                                        verticalAlignment = Alignment.Top,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                        modifier = Modifier.fillMaxWidth()
                                    ) {
                                        AdaptiveFitText(
                                            text = node.name,
                                            style = MaterialTheme.typography.bodyMedium,
                                            maxFontSize = 13.5.sp,
                                            minFontSize = 9.5.sp,
                                            maxLines = 2,
                                            fontWeight = FontWeight.Bold,
                                            color = MaterialTheme.colorScheme.onSurface,
                                            modifier = Modifier.weight(1f)
                                        )
                                        Text(
                                            text = "${node.masteryPercent}%",
                                            style = MaterialTheme.typography.labelLarge,
                                            fontWeight = FontWeight.Bold,
                                            color = primaryColor
                                        )
                                    }

                                    LinearProgressIndicator(
                                        progress = { (node.masteryPercent / 100f).coerceIn(0f, 1f) },
                                        color = primaryColor,
                                        trackColor = MaterialTheme.colorScheme.surfaceVariant,
                                        modifier = Modifier.fillMaxWidth().height(5.dp).clip(RoundedCornerShape(99.dp))
                                    )

                                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                        AdaptiveFitText(
                                            text = "Acc ${node.accuracyPercent}% • Ret ${node.retentionPercent}% • Cov ${node.coveragePercent}%",
                                            style = MaterialTheme.typography.labelSmall,
                                            maxFontSize = 10.sp,
                                            minFontSize = 8.sp,
                                            maxLines = 1,
                                            color = MaterialTheme.colorScheme.onSurface,
                                            modifier = Modifier.fillMaxWidth()
                                        )
                                        val childLabel = if (node.children.isNotEmpty()) {
                                            "${node.children.size} sub-level${if (node.children.size == 1) "" else "s"}"
                                        } else {
                                            "${node.totalCards} cards"
                                        }
                                        AdaptiveFitText(
                                            text = "$childLabel • ${node.totalReviews} rev",
                                            style = MaterialTheme.typography.labelSmall,
                                            maxFontSize = 10.sp,
                                            minFontSize = 8.sp,
                                            maxLines = 1,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            modifier = Modifier.fillMaxWidth()
                                        )
                                    }
                                }
                            }
                        }
                        if (pair.size < 2) {
                            Spacer(modifier = Modifier.weight(1f))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun UnifiedDeckMasteryOverviewCard(
    courseDecks: List<DeckAnalyticsSummary>,
    topicDecks: List<DeckAnalyticsSummary>,
    onOpenDeck: (String) -> Unit,
    onEditDeckHierarchy: (String) -> Unit = {}
) {
    var activeTab by remember { mutableStateOf(DeckMasteryCategoryTab.COURSES) }
    var sortMode by remember { mutableStateOf(DeckMasterySortMode.HIGHEST_MASTERY) }
    var sortMenuExpanded by remember { mutableStateOf(false) }

    val baseItems = if (activeTab == DeckMasteryCategoryTab.COURSES) courseDecks else topicDecks
    val sortedItems = remember(baseItems, sortMode) {
        AnalyticsEngine.sortDeckMasteryItems(baseItems, sortMode)
    }

    RushModernCard(shape = RoundedCornerShape(18.dp), modifier = Modifier.fillMaxWidth()) {
        Column(
            verticalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier.fillMaxWidth().padding(14.dp)
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                AdaptiveFitText(
                    text = "Deck Mastery Overview",
                    style = MaterialTheme.typography.titleMedium,
                    maxFontSize = 16.sp,
                    minFontSize = 13.sp,
                    maxLines = 1,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.fillMaxWidth()
                )
                Text(
                    text = "FSRS mastery separated from review frequency",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    DeckMasteryCategoryTab.entries.forEach { tab ->
                        val count = if (tab == DeckMasteryCategoryTab.COURSES) courseDecks.size else topicDecks.size
                        val selected = activeTab == tab
                        FilterChip(
                            selected = selected,
                            onClick = { activeTab = tab },
                            label = {
                                Text(
                                    text = "${tab.label} ($count)",
                                    style = MaterialTheme.typography.labelSmall,
                                    maxLines = 1
                                )
                            }
                        )
                    }
                }

                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(2.dp)
                ) {
                    IconButton(
                        onClick = { sortMode = AnalyticsEngine.toggleDeckMasterySortDirection(sortMode) },
                        modifier = Modifier.size(34.dp)
                    ) {
                        Icon(
                            imageVector = if (sortMode.isDescending) Icons.Rounded.ArrowDownward else Icons.Rounded.ArrowUpward,
                            contentDescription = "Toggle sort direction",
                            tint = MaterialTheme.colorScheme.primary
                        )
                    }
                    Box {
                        OutlinedButton(
                            onClick = { sortMenuExpanded = true },
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                            shape = RoundedCornerShape(10.dp)
                        ) {
                            Text(
                                text = sortMode.label,
                                style = MaterialTheme.typography.labelSmall,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        DropdownMenu(
                            expanded = sortMenuExpanded,
                            onDismissRequest = { sortMenuExpanded = false }
                        ) {
                            DeckMasterySortMode.entries.forEach { mode ->
                                DropdownMenuItem(
                                    text = {
                                        Text(
                                            text = mode.label,
                                            fontWeight = if (mode == sortMode) FontWeight.Bold else FontWeight.Normal,
                                            color = if (mode == sortMode) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface
                                        )
                                    },
                                    onClick = {
                                        sortMode = mode
                                        sortMenuExpanded = false
                                    }
                                )
                            }
                        }
                    }
                }
            }

            if (sortedItems.isEmpty()) {
                Text(
                    text = if (activeTab == DeckMasteryCategoryTab.COURSES) {
                        "No course decks available yet."
                    } else {
                        "No topic decks available yet."
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(vertical = 8.dp)
                )
            } else {
                val rows = sortedItems.chunked(2)
                rows.forEach { pair ->
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        pair.forEach { summary ->
                            val primaryColor = coverageHealthColor(summary.masteryPercent)
                            RushGlassSubSurface(
                                shape = RoundedCornerShape(14.dp),
                                modifier = Modifier
                                    .weight(1f)
                                    .height(152.dp)
                                    .clip(RoundedCornerShape(14.dp))
                                    .clickable { onOpenDeck(summary.deck.id) }
                            ) {
                                Column(
                                    verticalArrangement = Arrangement.SpaceBetween,
                                    modifier = Modifier.fillMaxSize().padding(10.dp)
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        modifier = Modifier.fillMaxWidth()
                                    ) {
                                        AdaptiveFitText(
                                            text = summary.hierarchyLevel?.label ?: if (activeTab == DeckMasteryCategoryTab.COURSES) "Course" else "Topic",
                                            style = MaterialTheme.typography.labelSmall,
                                            maxFontSize = 10.sp,
                                            minFontSize = 8.sp,
                                            maxLines = 1,
                                            fontWeight = FontWeight.SemiBold,
                                            color = MaterialTheme.colorScheme.primary,
                                            modifier = Modifier.weight(1f)
                                        )
                                        IconButton(
                                            onClick = { onEditDeckHierarchy(summary.deck.id) },
                                            modifier = Modifier.size(22.dp)
                                        ) {
                                            Icon(
                                                imageVector = Icons.Rounded.Edit,
                                                contentDescription = "Edit deck hierarchy",
                                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                                modifier = Modifier.size(13.dp)
                                            )
                                        }
                                    }

                                    Row(
                                        verticalAlignment = Alignment.Top,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                        modifier = Modifier.fillMaxWidth()
                                    ) {
                                        AdaptiveFitText(
                                            text = summary.deck.title,
                                            style = MaterialTheme.typography.bodyMedium,
                                            maxFontSize = 13.5.sp,
                                            minFontSize = 9.5.sp,
                                            maxLines = 2,
                                            fontWeight = FontWeight.Bold,
                                            color = MaterialTheme.colorScheme.onSurface,
                                            modifier = Modifier.weight(1f)
                                        )
                                        Text(
                                            text = "${summary.masteryPercent}%",
                                            style = MaterialTheme.typography.labelLarge,
                                            fontWeight = FontWeight.Bold,
                                            color = primaryColor
                                        )
                                    }

                                    LinearProgressIndicator(
                                        progress = { (summary.masteryPercent / 100f).coerceIn(0f, 1f) },
                                        color = primaryColor,
                                        trackColor = MaterialTheme.colorScheme.surfaceVariant,
                                        modifier = Modifier.fillMaxWidth().height(5.dp).clip(RoundedCornerShape(99.dp))
                                    )

                                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                        AdaptiveFitText(
                                            text = "Acc ${summary.accuracyPercent}% • Ret ${summary.retentionPercent}% • Cov ${summary.coveragePercent}%",
                                            style = MaterialTheme.typography.labelSmall,
                                            maxFontSize = 10.sp,
                                            minFontSize = 8.sp,
                                            maxLines = 1,
                                            color = MaterialTheme.colorScheme.onSurface,
                                            modifier = Modifier.fillMaxWidth()
                                        )
                                        val deltaLabel = if (summary.totalReviews >= 2) {
                                            val sign = if (summary.accuracyTrendDelta > 0) "+" else ""
                                            "$sign${summary.accuracyTrendDelta}%"
                                        } else {
                                            "—"
                                        }
                                        AdaptiveFitText(
                                            text = "${summary.totalReviews} rev • Trend $deltaLabel",
                                            style = MaterialTheme.typography.labelSmall,
                                            maxFontSize = 10.sp,
                                            minFontSize = 8.sp,
                                            maxLines = 1,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            modifier = Modifier.fillMaxWidth()
                                        )
                                    }
                                }
                            }
                        }
                        if (pair.size < 2) {
                            Spacer(modifier = Modifier.weight(1f))
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun DeckHierarchyEditDialog(
    deckTitle: String,
    record: DeckCategorizationRecordDto?,
    onConfirmAuto: () -> Unit,
    onSaveManual: (HierarchyLevel, Map<HierarchyLevel, String>) -> Unit,
    onResetToAuto: () -> Unit,
    onDismiss: () -> Unit
) {
    val initialLevel = HierarchyCategorizer.getAssignedLevel(record) ?: HierarchyLevel.MAJOR_TOPIC
    var selectedLevel by remember(record) { mutableStateOf(initialLevel) }
    var programName by remember(record) { mutableStateOf(record?.hierarchy?.get(HierarchyLevel.PROGRAM.key)?.name ?: "") }
    var courseName by remember(record) { mutableStateOf(record?.hierarchy?.get(HierarchyLevel.COURSE.key)?.name ?: "") }
    var majorTopicName by remember(record) { mutableStateOf(record?.hierarchy?.get(HierarchyLevel.MAJOR_TOPIC.key)?.name ?: "") }
    var subtopicName by remember(record) { mutableStateOf(record?.hierarchy?.get(HierarchyLevel.SUBTOPIC.key)?.name ?: "") }
    var areaName by remember(record) { mutableStateOf(record?.hierarchy?.get(HierarchyLevel.SPECIFIC_LEARNING_AREA.key)?.name ?: "") }

    val sourceLabel = when (record?.source) {
        HierarchyCategorizer.SOURCE_MANUAL -> "Manual override"
        HierarchyCategorizer.SOURCE_CONFIRMED -> "Confirmed"
        else -> "Auto-detected (${((record?.confidence ?: 0.75) * 100).toInt()}%)"
    }

    RushDialog(
        onDismissRequest = onDismiss,
        title = {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("Hierarchy Role", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                Text(
                    text = "$deckTitle • $sourceLabel",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        },
        text = {
            Column(
                verticalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.verticalScroll(rememberScrollState())
            ) {
                if (!record?.reason.isNullOrBlank()) {
                    Text(
                        text = record?.reason.orEmpty(),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }

                Text(
                    text = "Assigned Hierarchy Level",
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.SemiBold
                )
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    HierarchyLevel.ORDERED.forEach { lvl ->
                        val isSelected = selectedLevel == lvl
                        Surface(
                            onClick = { selectedLevel = lvl },
                            shape = RoundedCornerShape(10.dp),
                            color = if (isSelected) {
                                MaterialTheme.colorScheme.primaryContainer
                            } else {
                                MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f)
                            },
                            border = BorderStroke(
                                width = if (isSelected) 1.5.dp else 1.dp,
                                color = if (isSelected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant
                            ),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                                modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 9.dp)
                            ) {
                                Text(
                                    text = lvl.label,
                                    style = MaterialTheme.typography.bodyMedium,
                                    fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Normal,
                                    color = if (isSelected) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurface
                                )
                                if (isSelected) {
                                    Icon(
                                        imageVector = Icons.Rounded.Check,
                                        contentDescription = null,
                                        tint = MaterialTheme.colorScheme.primary,
                                        modifier = Modifier.size(18.dp)
                                    )
                                }
                            }
                        }
                    }
                }

                HorizontalDivider()
                Text(
                    text = "Optional Path Labels (blank skips level)",
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.SemiBold
                )

                if (selectedLevel.depthOrder >= HierarchyLevel.PROGRAM.depthOrder) {
                    OutlinedTextField(
                        value = programName,
                        onValueChange = { programName = it },
                        label = { Text("Program (e.g. BSN, PNLE Review)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
                if (selectedLevel.depthOrder >= HierarchyLevel.COURSE.depthOrder) {
                    OutlinedTextField(
                        value = courseName,
                        onValueChange = { courseName = it },
                        label = { Text("Course (e.g. Medical-Surgical Nursing)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
                if (selectedLevel.depthOrder >= HierarchyLevel.MAJOR_TOPIC.depthOrder) {
                    OutlinedTextField(
                        value = majorTopicName,
                        onValueChange = { majorTopicName = it },
                        label = { Text("Major Topic (e.g. Respiratory)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
                if (selectedLevel.depthOrder >= HierarchyLevel.SUBTOPIC.depthOrder) {
                    OutlinedTextField(
                        value = subtopicName,
                        onValueChange = { subtopicName = it },
                        label = { Text("Subtopic (e.g. Asthma, COPD)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
                if (selectedLevel.depthOrder >= HierarchyLevel.SPECIFIC_LEARNING_AREA.depthOrder) {
                    OutlinedTextField(
                        value = areaName,
                        onValueChange = { areaName = it },
                        label = { Text("Specific Learning Area (e.g. Medications)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                }

                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    if (record?.source == HierarchyCategorizer.SOURCE_AUTO) {
                        OutlinedButton(
                            onClick = onConfirmAuto,
                            modifier = Modifier.weight(1f)
                        ) {
                            Text("Confirm Auto")
                        }
                    } else {
                        OutlinedButton(
                            onClick = onResetToAuto,
                            modifier = Modifier.weight(1f)
                        ) {
                            Icon(Icons.Rounded.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("Reset Auto")
                        }
                    }
                }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    val customNames = buildMap {
                        if (selectedLevel.depthOrder >= HierarchyLevel.PROGRAM.depthOrder) put(HierarchyLevel.PROGRAM, programName)
                        if (selectedLevel.depthOrder >= HierarchyLevel.COURSE.depthOrder) put(HierarchyLevel.COURSE, courseName)
                        if (selectedLevel.depthOrder >= HierarchyLevel.MAJOR_TOPIC.depthOrder) put(HierarchyLevel.MAJOR_TOPIC, majorTopicName)
                        if (selectedLevel.depthOrder >= HierarchyLevel.SUBTOPIC.depthOrder) put(HierarchyLevel.SUBTOPIC, subtopicName)
                        if (selectedLevel.depthOrder >= HierarchyLevel.SPECIFIC_LEARNING_AREA.depthOrder) put(HierarchyLevel.SPECIFIC_LEARNING_AREA, areaName)
                    }
                    onSaveManual(selectedLevel, customNames)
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
