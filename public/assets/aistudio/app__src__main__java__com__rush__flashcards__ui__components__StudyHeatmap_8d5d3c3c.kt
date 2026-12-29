package com.rush.flashcards.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Canvas as UiCanvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.Hyphens
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rush.flashcards.domain.DeckOrganizer
import com.rush.flashcards.ui.theme.LocalRushThemeTokens
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.time.temporal.TemporalAdjusters
import java.util.Locale
import kotlin.math.ceil

private val HEATMAP_CELL_SIZE = 12.dp
private val HEATMAP_CELL_GAP = 3.dp
private val HEATMAP_CELL_STEP = HEATMAP_CELL_SIZE + HEATMAP_CELL_GAP
private val HEATMAP_CORNER_RADIUS = 3.dp
private val HEATMAP_BORDER_STROKE = 1.5.dp
private val HEATMAP_GRID_HEIGHT = HEATMAP_CELL_SIZE * 7 + HEATMAP_CELL_GAP * 6
private const val MAX_CACHED_BITMAP_DIM = 4096

private class HeatmapCellData(
    val epochDay: Long,
    val inSelectedYear: Boolean,
    val isFuture: Boolean,
    val level: Int // -2 out-of-year, -1 future, 0 empty, 1..4 intensity
)

private class HeatmapGridData(
    val weekCount: Int,
    val cells: List<HeatmapCellData>,
    val monthLabels: List<Pair<Int, String>>,
    val indexByEpochDay: Map<Long, Pair<Int, Int>>
)

private data class HeatmapGridCacheKey(
    val dailyCountsHash: Int,
    val dailyCountsSize: Int,
    val selectedYear: Int,
    val todayEpochDay: Long
)

private data class HeatmapBitmapCacheKey(
    val gridKey: HeatmapGridCacheKey,
    val density: Float,
    val widthPx: Int,
    val heightPx: Int,
    val colorSig: Int
)

private object HeatmapRenderCache {
    private val lock = Any()
    private val gridCache = object : LinkedHashMap<HeatmapGridCacheKey, HeatmapGridData>(4, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<HeatmapGridCacheKey, HeatmapGridData>?): Boolean =
            size > 3
    }
    private val statsCache = object : LinkedHashMap<Pair<HeatmapGridCacheKey, Int>, com.rush.flashcards.domain.YearlyHeatmapStats>(4, 0.75f, true) {
        override fun removeEldestEntry(
            eldest: MutableMap.MutableEntry<Pair<HeatmapGridCacheKey, Int>, com.rush.flashcards.domain.YearlyHeatmapStats>?
        ): Boolean = size > 3
    }
    private val bitmapCache = object : LinkedHashMap<HeatmapBitmapCacheKey, ImageBitmap>(3, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<HeatmapBitmapCacheKey, ImageBitmap>?): Boolean =
            size > 2
    }

    fun getOrPutGrid(key: HeatmapGridCacheKey, build: () -> HeatmapGridData): HeatmapGridData =
        synchronized(lock) { gridCache.getOrPut(key, build) }

    fun getOrPutStats(
        key: Pair<HeatmapGridCacheKey, Int>,
        build: () -> com.rush.flashcards.domain.YearlyHeatmapStats
    ): com.rush.flashcards.domain.YearlyHeatmapStats =
        synchronized(lock) { statsCache.getOrPut(key, build) }

    fun getOrPutBitmap(key: HeatmapBitmapCacheKey, build: () -> ImageBitmap?): ImageBitmap? =
        synchronized(lock) {
            bitmapCache[key]?.let { return it }
            val created = build() ?: return null
            bitmapCache[key] = created
            created
        }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun StudyHeatmap(
    dailyCounts: Map<LocalDate, Int>,
    totalCardsInCollection: Int = 0,
    onTitleClick: (() -> Unit)? = null,
    modifier: Modifier = Modifier,
    titleModifier: Modifier = Modifier
) {
    val today = remember { LocalDate.now() }
    var selectedYear by rememberSaveable { mutableIntStateOf(today.year) }
    var selectedDateEpoch by rememberSaveable { mutableLongStateOf(today.toEpochDay()) }
    val selectedDate = remember(selectedDateEpoch) { LocalDate.ofEpochDay(selectedDateEpoch) }

    val earliestYear = remember(dailyCounts, today) {
        (dailyCounts.keys.minOfOrNull { it.year } ?: today.year).coerceAtMost(today.year)
    }

    val gridCacheKey = remember(dailyCounts, selectedYear, today) {
        HeatmapGridCacheKey(
            dailyCountsHash = dailyCounts.hashCode(),
            dailyCountsSize = dailyCounts.size,
            selectedYear = selectedYear,
            todayEpochDay = today.toEpochDay()
        )
    }

    val yearStats = remember(gridCacheKey, totalCardsInCollection) {
        HeatmapRenderCache.getOrPutStats(gridCacheKey to totalCardsInCollection) {
            DeckOrganizer.computeYearlyHeatmapStats(
                dailyCounts = dailyCounts,
                selectedYear = selectedYear,
                totalCardsInCollection = totalCardsInCollection,
                today = today
            )
        }
    }

    val gridData = remember(gridCacheKey) {
        HeatmapRenderCache.getOrPutGrid(gridCacheKey) {
            val jan1 = LocalDate.of(selectedYear, 1, 1)
            val dec31 = LocalDate.of(selectedYear, 12, 31)
            val gridStartMonday = jan1.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
            val gridEndSunday = dec31.with(TemporalAdjusters.nextOrSame(DayOfWeek.SUNDAY))
            val locale = Locale.getDefault()

            val cells = ArrayList<HeatmapCellData>(54 * 7)
            val monthLabels = ArrayList<Pair<Int, String>>(12)
            val indexByEpochDay = HashMap<Long, Pair<Int, Int>>(370)
            var lastMonth = -1
            var weekIndex = 0
            var weekMonday = gridStartMonday

            while (!weekMonday.isAfter(gridEndSunday)) {
                val labelDate = if (weekMonday.year == selectedYear) {
                    weekMonday
                } else {
                    val weekSunday = weekMonday.plusDays(6)
                    if (weekSunday.year == selectedYear) weekSunday else null
                }
                if (labelDate != null && labelDate.monthValue != lastMonth) {
                    lastMonth = labelDate.monthValue
                    monthLabels.add(weekIndex to labelDate.month.getDisplayName(TextStyle.SHORT, locale))
                }

                for (d in 0 until 7) {
                    val cellDate = weekMonday.plusDays(d.toLong())
                    val epochDay = cellDate.toEpochDay()
                    val inSelectedYear = cellDate.year == selectedYear
                    val isFuture = cellDate.isAfter(today)
                    val count = if (!inSelectedYear || isFuture) 0 else (dailyCounts[cellDate] ?: 0)
                    val level = when {
                        !inSelectedYear -> -2
                        isFuture -> -1
                        count == 0 -> 0
                        count <= 4 -> 1
                        count <= 14 -> 2
                        count <= 29 -> 3
                        else -> 4
                    }
                    cells.add(
                        HeatmapCellData(
                            epochDay = epochDay,
                            inSelectedYear = inSelectedYear,
                            isFuture = isFuture,
                            level = level
                        )
                    )
                    if (inSelectedYear) {
                        indexByEpochDay[epochDay] = weekIndex to d
                    }
                }

                weekMonday = weekMonday.plusWeeks(1)
                weekIndex += 1
            }

            HeatmapGridData(
                weekCount = weekIndex,
                cells = cells,
                monthLabels = monthLabels,
                indexByEpochDay = indexByEpochDay
            )
        }
    }

    val scrollState = rememberScrollState()
    var lastAutoScrolledYear by rememberSaveable { mutableStateOf<Int?>(null) }
    LaunchedEffect(selectedYear, gridData.weekCount) {
        if (lastAutoScrolledYear != selectedYear) {
            if (selectedYear == today.year) {
                scrollState.scrollTo(scrollState.maxValue)
            } else {
                scrollState.scrollTo(0)
            }
            lastAutoScrolledYear = selectedYear
        }
    }

    val density = LocalDensity.current
    val dateFormatter = remember { DateTimeFormatter.ofPattern("MMM d, yyyy") }
    val selectedCount = if (selectedDate.isAfter(today)) 0 else (dailyCounts[selectedDate] ?: 0)
    val tokens = LocalRushThemeTokens.current
    val primaryColor = MaterialTheme.colorScheme.primary
    val onSurfaceColor = MaterialTheme.colorScheme.onSurface
    val emptyCellColor = if (tokens.isGlossy && tokens.isDark) {
        Color.White.copy(alpha = 0.14f)
    } else {
        MaterialTheme.colorScheme.surfaceVariant
    }
    val outOfYearColor = remember(emptyCellColor, tokens.isGlossy, tokens.isDark) {
        emptyCellColor.copy(alpha = if (tokens.isGlossy && tokens.isDark) 0.04f else 0.12f)
    }
    val futureCellColor = remember(emptyCellColor, tokens.isGlossy, tokens.isDark) {
        emptyCellColor.copy(alpha = if (tokens.isGlossy && tokens.isDark) 0.08f else 0.25f)
    }
    val level1Color = remember(primaryColor) { primaryColor.copy(alpha = 0.30f) }
    val level2Color = remember(primaryColor) { primaryColor.copy(alpha = 0.55f) }
    val level3Color = remember(primaryColor) { primaryColor.copy(alpha = 0.78f) }
    val level4Color = primaryColor
    val gridWidth = remember(gridData.weekCount) {
        if (gridData.weekCount <= 0) 0.dp
        else HEATMAP_CELL_SIZE * gridData.weekCount + HEATMAP_CELL_GAP * (gridData.weekCount - 1)
    }

    // Rasterize all ~371 rounded-rect cells once into a process-cached ImageBitmap so
    // LazyColumn scroll-back hits cache in 0ms instead of re-rasterizing 371 paths on the UI thread.
    val colorSignature = remember(
        outOfYearColor,
        futureCellColor,
        emptyCellColor,
        level1Color,
        level2Color,
        level3Color,
        level4Color
    ) {
        var h = outOfYearColor.hashCode()
        h = 31 * h + futureCellColor.hashCode()
        h = 31 * h + emptyCellColor.hashCode()
        h = 31 * h + level1Color.hashCode()
        h = 31 * h + level2Color.hashCode()
        h = 31 * h + level3Color.hashCode()
        h = 31 * h + level4Color.hashCode()
        h
    }
    val cachedGridBitmap = remember(gridCacheKey, density, colorSignature) {
        with(density) {
            val cellPx = HEATMAP_CELL_SIZE.toPx()
            val stepPx = HEATMAP_CELL_STEP.toPx()
            val cornerPx = HEATMAP_CORNER_RADIUS.toPx()
            val widthPx = ceil(gridWidth.toPx()).toInt()
            val heightPx = ceil(HEATMAP_GRID_HEIGHT.toPx()).toInt()
            if (widthPx !in 1..MAX_CACHED_BITMAP_DIM || heightPx !in 1..MAX_CACHED_BITMAP_DIM) {
                return@with null
            }
            val cacheKey = HeatmapBitmapCacheKey(
                gridKey = gridCacheKey,
                density = density.density,
                widthPx = widthPx,
                heightPx = heightPx,
                colorSig = colorSignature
            )
            HeatmapRenderCache.getOrPutBitmap(cacheKey) {
                val bitmap = ImageBitmap(widthPx, heightPx)
                val canvas = UiCanvas(bitmap)
                val drawScope = CanvasDrawScope()
                val cellDrawSize = Size(cellPx, cellPx)
                val cellCorner = CornerRadius(cornerPx, cornerPx)
                val cells = gridData.cells
                drawScope.draw(
                    density = density,
                    layoutDirection = LayoutDirection.Ltr,
                    canvas = canvas,
                    size = Size(widthPx.toFloat(), heightPx.toFloat())
                ) {
                    for (col in 0 until gridData.weekCount) {
                        val x = col * stepPx
                        val colBase = col * 7
                        for (row in 0 until 7) {
                            val y = row * stepPx
                            val cell = cells[colBase + row]
                            val bgColor = when (cell.level) {
                                -2 -> outOfYearColor
                                -1 -> futureCellColor
                                0 -> emptyCellColor
                                1 -> level1Color
                                2 -> level2Color
                                3 -> level3Color
                                else -> level4Color
                            }
                            drawRoundRect(
                                color = bgColor,
                                topLeft = Offset(x, y),
                                size = cellDrawSize,
                                cornerRadius = cellCorner
                            )
                        }
                    }
                }
                bitmap
            }
        }
    }

    RushModernCard(
        shape = RoundedCornerShape(18.dp),
        modifier = modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(2.dp),
                    modifier = Modifier
                        .weight(1f)
                        .then(titleModifier)
                        .then(
                            if (onTitleClick != null) {
                                Modifier
                                    .clip(RoundedCornerShape(8.dp))
                                    .clickable(onClick = onTitleClick)
                                    .padding(horizontal = 4.dp, vertical = 2.dp)
                            } else {
                                Modifier
                            }
                        )
                ) {
                    Text(
                        "Study Activity",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        color = if (onTitleClick != null) primaryColor else onSurfaceColor,
                        maxLines = 2
                    )
                    if (onTitleClick != null) {
                        Icon(
                            Icons.AutoMirrored.Rounded.KeyboardArrowRight,
                            contentDescription = "Open Statistics",
                            tint = primaryColor,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                }
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(2.dp)
                ) {
                    val canPrev = selectedYear > earliestYear - 5
                    IconButton(
                        onClick = {
                            selectedYear -= 1
                            selectedDateEpoch = LocalDate.of(selectedYear, 1, 1).toEpochDay()
                        },
                        enabled = canPrev,
                        modifier = Modifier.size(30.dp)
                    ) {
                        Icon(
                            Icons.AutoMirrored.Rounded.KeyboardArrowLeft,
                            contentDescription = "Previous Year",
                            tint = if (canPrev) onSurfaceColor else MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.4f)
                        )
                    }
                    Text(
                        text = selectedYear.toString(),
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Bold,
                        color = primaryColor
                    )
                    val canNext = selectedYear < today.year
                    IconButton(
                        onClick = {
                            if (selectedYear < today.year) {
                                selectedYear += 1
                                selectedDateEpoch = if (selectedYear == today.year) {
                                    today.toEpochDay()
                                } else {
                                    LocalDate.of(selectedYear, 1, 1).toEpochDay()
                                }
                            }
                        },
                        enabled = canNext,
                        modifier = Modifier.size(30.dp)
                    ) {
                        Icon(
                            Icons.AutoMirrored.Rounded.KeyboardArrowRight,
                            contentDescription = "Next Year",
                            tint = if (canNext) onSurfaceColor else MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.4f)
                        )
                    }
                }
            }

            val fontScale = density.fontScale
            BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
                val useTwoRows = maxWidth < 340.dp || fontScale >= 1.15f
                if (useTwoRows) {
                    Column(
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(IntrinsicSize.Max)
                        ) {
                            HeatmapStatTile(
                                label = "Year",
                                value = yearStats.year.toString(),
                                modifier = Modifier.weight(1f).fillMaxHeight()
                            )
                            HeatmapStatTile(
                                label = "Cards",
                                value = yearStats.totalCardsInCollection.toString(),
                                modifier = Modifier.weight(1f).fillMaxHeight()
                            )
                            HeatmapStatTile(
                                label = "Studied",
                                value = yearStats.cardsStudiedInYear.toString(),
                                modifier = Modifier.weight(1f).fillMaxHeight()
                            )
                        }
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(IntrinsicSize.Max)
                        ) {
                            HeatmapStatTile(
                                label = "Active Days",
                                value = yearStats.activeStudyDays.toString(),
                                modifier = Modifier.weight(1f).fillMaxHeight()
                            )
                            HeatmapStatTile(
                                label = "Streak",
                                value = "${yearStats.currentStreak}d",
                                modifier = Modifier.weight(1f).fillMaxHeight()
                            )
                        }
                    }
                } else {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(IntrinsicSize.Max)
                    ) {
                        HeatmapStatTile(
                            label = "Year",
                            value = yearStats.year.toString(),
                            modifier = Modifier.weight(1f).fillMaxHeight()
                        )
                        HeatmapStatTile(
                            label = "Cards",
                            value = yearStats.totalCardsInCollection.toString(),
                            modifier = Modifier.weight(1f).fillMaxHeight()
                        )
                        HeatmapStatTile(
                            label = "Active Days",
                            value = yearStats.activeStudyDays.toString(),
                            modifier = Modifier.weight(1f).fillMaxHeight()
                        )
                        HeatmapStatTile(
                            label = "Streak",
                            value = "${yearStats.currentStreak}d",
                            modifier = Modifier.weight(1f).fillMaxHeight()
                        )
                        HeatmapStatTile(
                            label = "Studied",
                            value = yearStats.cardsStudiedInYear.toString(),
                            modifier = Modifier.weight(1f).fillMaxHeight()
                        )
                    }
                }
            }

            val monthHeaderHeight = (15f * fontScale.coerceIn(1f, 1.35f)).dp
            Row(modifier = Modifier.fillMaxWidth()) {
                Column(
                    verticalArrangement = Arrangement.spacedBy(HEATMAP_CELL_GAP),
                    modifier = Modifier.padding(top = monthHeaderHeight + HEATMAP_CELL_GAP, end = 6.dp)
                ) {
                    val dayLabels = remember { listOf("M", "", "W", "", "F", "", "S") }
                    dayLabels.forEach { label ->
                        Box(
                            contentAlignment = Alignment.CenterEnd,
                            modifier = Modifier.height(HEATMAP_CELL_SIZE)
                        ) {
                            if (label.isNotEmpty()) {
                                Text(
                                    text = label,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    }
                }

                Column(
                    modifier = Modifier
                        .weight(1f)
                        .graphicsLayer()
                        .horizontalScroll(scrollState)
                ) {
                    Box(
                        modifier = Modifier
                            .width(gridWidth)
                            .height(monthHeaderHeight)
                    ) {
                        gridData.monthLabels.forEach { (weekIndex, monthName) ->
                            Text(
                                text = monthName,
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                softWrap = false,
                                maxLines = 1,
                                overflow = TextOverflow.Visible,
                                modifier = Modifier.offset(x = HEATMAP_CELL_STEP * weekIndex)
                            )
                        }
                    }

                    Spacer(Modifier.height(HEATMAP_CELL_GAP))

                    Canvas(
                        modifier = Modifier
                            .width(gridWidth)
                            .height(HEATMAP_GRID_HEIGHT)
                            .semantics {
                                contentDescription = "Study activity heatmap for $selectedYear"
                            }
                            .pointerInput(gridData) {
                                val cellPx = HEATMAP_CELL_SIZE.toPx()
                                val stepPx = HEATMAP_CELL_STEP.toPx()
                                detectTapGestures { offset ->
                                    val col = (offset.x / stepPx).toInt()
                                    val row = (offset.y / stepPx).toInt()
                                    if (col in 0 until gridData.weekCount && row in 0 until 7) {
                                        val localX = offset.x - col * stepPx
                                        val localY = offset.y - row * stepPx
                                        if (localX in 0f..cellPx && localY in 0f..cellPx) {
                                            val cell = gridData.cells[col * 7 + row]
                                            if (cell.inSelectedYear && !cell.isFuture) {
                                                selectedDateEpoch = cell.epochDay
                                            }
                                        }
                                    }
                                }
                            }
                    ) {
                        val cellPx = HEATMAP_CELL_SIZE.toPx()
                        val stepPx = HEATMAP_CELL_STEP.toPx()
                        val cornerPx = HEATMAP_CORNER_RADIUS.toPx()
                        val strokePx = HEATMAP_BORDER_STROKE.toPx()
                        val halfStroke = strokePx / 2f
                        val cellCorner = CornerRadius(cornerPx, cornerPx)

                        if (cachedGridBitmap != null) {
                            drawImage(
                                image = cachedGridBitmap,
                                dstSize = IntSize(cachedGridBitmap.width, cachedGridBitmap.height)
                            )
                        } else {
                            val cellDrawSize = Size(cellPx, cellPx)
                            val cells = gridData.cells
                            for (col in 0 until gridData.weekCount) {
                                val x = col * stepPx
                                val colBase = col * 7
                                for (row in 0 until 7) {
                                    val y = row * stepPx
                                    val cell = cells[colBase + row]
                                    val bgColor = when (cell.level) {
                                        -2 -> outOfYearColor
                                        -1 -> futureCellColor
                                        0 -> emptyCellColor
                                        1 -> level1Color
                                        2 -> level2Color
                                        3 -> level3Color
                                        else -> level4Color
                                    }
                                    drawRoundRect(
                                        color = bgColor,
                                        topLeft = Offset(x, y),
                                        size = cellDrawSize,
                                        cornerRadius = cellCorner
                                    )
                                }
                            }
                        }

                        gridData.indexByEpochDay[selectedDateEpoch]?.let { (col, row) ->
                            drawRoundRect(
                                color = onSurfaceColor,
                                topLeft = Offset(col * stepPx + halfStroke, row * stepPx + halfStroke),
                                size = Size(cellPx - strokePx, cellPx - strokePx),
                                cornerRadius = cellCorner,
                                style = Stroke(width = strokePx)
                            )
                        }
                    }
                }
            }

            FlowRow(
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(
                    "${selectedDate.format(dateFormatter)}: $selectedCount card${if (selectedCount == 1) "" else "s"} studied",
                    style = MaterialTheme.typography.labelMedium,
                    color = primaryColor,
                    fontWeight = FontWeight.Medium
                )
                Row(
                    horizontalArrangement = Arrangement.spacedBy(3.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Less", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    listOf(emptyCellColor, level1Color, level2Color, level3Color, level4Color).forEach { c ->
                        Box(modifier = Modifier.size(9.dp).clip(RoundedCornerShape(2.dp)).background(c))
                    }
                    Text("More", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}

@Composable
private fun HeatmapStatTile(
    label: String,
    value: String,
    modifier: Modifier = Modifier
) {
    val fontScale = LocalDensity.current.fontScale
    val minTileHeight = (58f * fontScale.coerceIn(0.95f, 1.25f)).dp
    RushGlassSubSurface(
        shape = RoundedCornerShape(10.dp),
        modifier = modifier.heightIn(min = minTileHeight)
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
            modifier = Modifier
                .fillMaxSize()
                .padding(horizontal = 5.dp, vertical = 6.dp)
        ) {
            Text(
                text = value,
                style = MaterialTheme.typography.titleSmall.copy(
                    fontSize = if (value.length > 5) 11.5.sp else 13.5.sp,
                    lineHeight = 16.sp
                ),
                maxLines = 1,
                softWrap = false,
                overflow = TextOverflow.Ellipsis,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.primary,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth()
            )
            Text(
                text = label,
                style = MaterialTheme.typography.labelSmall.copy(
                    fontSize = 10.5.sp,
                    lineHeight = 13.5.sp,
                    lineBreak = LineBreak.Heading,
                    hyphens = Hyphens.None
                ),
                maxLines = 2,
                softWrap = true,
                overflow = TextOverflow.Clip,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth()
            )
        }
    }
}
