package com.rush.flashcards.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Block
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Folder
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material.icons.rounded.StarBorder
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.Hyphens
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rush.flashcards.data.local.dao.DeckWithStats
import com.rush.flashcards.domain.DeckOrganizer
import com.rush.flashcards.ui.theme.LocalRushThemeTokens

/**
 * Detects whether a Compose [TextLayoutResult] broke any individual word mid-word across
 * consecutive lines (e.g., "Active Day\ns" or "Flashcard\ns"), while allowing clean whole-word
 * wraps ("Multiple\nChoice") and hyphen/slash boundaries ("Medical-\nSurgical").
 */
internal fun hasMidWordSplit(text: String, layoutResult: TextLayoutResult): Boolean {
    if (layoutResult.lineCount <= 1 || text.isEmpty()) return false
    for (line in 0 until layoutResult.lineCount - 1) {
        val endOffset = layoutResult.getLineEnd(line, visibleEnd = true)
        if (endOffset <= 0 || endOffset >= text.length) continue
        val prev = text[endOffset - 1]
        val next = text[endOffset]
        if (prev.isWhitespace() || next.isWhitespace()) continue
        if (prev == '-' || prev == '/' || prev == '·' || prev == '—' || prev == '–') continue
        if (next == '-' || next == '/' || next == '·' || next == '—' || next == '–') continue
        return true
    }
    return false
}

/**
 * Shared text composable that honors the global Text Size setting (`LocalDensity.fontScale`),
 * wraps complete words naturally using [LineBreak.Heading] + [Hyphens.None], and stays 100% safe
 * inside [IntrinsicSize.Max] equal-height rows (zero SubcomposeLayout / BoxWithConstraints).
 *
 * Priority rule:
 * - Complete, readable words always take priority over forcing oversized scaling.
 * - If a word would split mid-letter or overflow [maxLines] at elevated Text Size, the font size
 *   steps smoothly back toward the original unscaled size (`baseSp / fontScale`, down to
 *   `minUnscaledSp / fontScale`) instead of cutting off words or inserting `...` ellipses.
 */
@Composable
fun RushSafeScaledText(
    text: String,
    style: TextStyle,
    modifier: Modifier = Modifier,
    color: Color = Color.Unspecified,
    fontWeight: FontWeight? = null,
    textAlign: TextAlign? = null,
    maxLines: Int = 2,
    minUnscaledSp: Float? = null,
    allowEllipsis: Boolean = false,
    maxAllowedSp: Float? = null,
    onNaturalSpResolved: ((Float) -> Unit)? = null
) {
    val fontScale = LocalDensity.current.fontScale.coerceAtLeast(0.85f)
    val baseSp = if (style.fontSize != TextUnit.Unspecified) style.fontSize.value else 14f
    val lineRatio = if (
        style.fontSize != TextUnit.Unspecified &&
        style.lineHeight != TextUnit.Unspecified &&
        style.fontSize.value > 0f
    ) {
        (style.lineHeight.value / style.fontSize.value).coerceIn(1.14f, 1.45f)
    } else {
        1.24f
    }
    val unscaledFloorTarget = (minUnscaledSp ?: (baseSp * 0.88f)).coerceAtMost(baseSp)
    // Dividing by fontScale (>= 1f) lets constrained labels return to their original 1.0x
    // readable size (or slightly below on ultra-narrow devices) rather than clipping/breaking words.
    val safeFloorSp = if (fontScale > 1f) {
        (unscaledFloorTarget / fontScale).coerceAtLeast(8.5f)
    } else {
        unscaledFloorTarget.coerceAtLeast(8.5f)
    }

    var activeSp by remember(text, baseSp, maxLines, fontScale) {
        mutableFloatStateOf(baseSp)
    }
    val displayedSp = if (maxAllowedSp != null) {
        minOf(activeSp, maxAllowedSp).coerceAtLeast(safeFloorSp)
    } else {
        activeSp
    }

    val resolvedStyle = remember(style, displayedSp, lineRatio, fontWeight, textAlign) {
        style.copy(
            fontSize = displayedSp.sp,
            lineHeight = (displayedSp * lineRatio).sp,
            fontWeight = fontWeight ?: style.fontWeight,
            textAlign = textAlign ?: style.textAlign,
            lineBreak = LineBreak.Heading,
            hyphens = Hyphens.None
        )
    }

    Text(
        text = text,
        style = resolvedStyle,
        color = color,
        maxLines = maxLines,
        softWrap = maxLines > 1,
        overflow = if (allowEllipsis) TextOverflow.Ellipsis else TextOverflow.Clip,
        onTextLayout = { layoutResult ->
            val clippedOrSplit = layoutResult.didOverflowWidth ||
                layoutResult.didOverflowHeight ||
                hasMidWordSplit(text, layoutResult)
            if (clippedOrSplit && activeSp > safeFloorSp + 0.15f) {
                activeSp = (activeSp - 0.5f).coerceAtLeast(safeFloorSp)
            } else {
                onNaturalSpResolved?.invoke(activeSp)
            }
        },
        modifier = modifier
    )
}

/**
 * Responsive text composable that honors the global Text Size setting (`LocalDensity.fontScale`),
 * wraps complete words naturally using [LineBreak.Heading] + [Hyphens.None], and stays 100% safe
 * inside [IntrinsicSize.Max] equal-height rows (no SubcomposeLayout / BoxWithConstraints).
 *
 * Detects both line-budget overflow and mid-word splits (`"Active Day\ns"`), stepping smoothly back
 * toward the original unscaled readable size rather than cutting off words or inserting ellipses.
 */
@Composable
fun AdaptiveFitText(
    text: String,
    style: TextStyle,
    maxFontSize: TextUnit,
    minFontSize: TextUnit = 10.sp,
    maxLines: Int = 3,
    maxHeight: Dp? = null,
    fontWeight: FontWeight? = null,
    color: Color = Color.Unspecified,
    textAlign: TextAlign? = null,
    allowEllipsis: Boolean = false,
    modifier: Modifier = Modifier
) {
    val fontScale = LocalDensity.current.fontScale.coerceAtLeast(0.85f)
    val baseMinSp = minFontSize.value.coerceAtMost(maxFontSize.value)
    val safeFloorSp = if (fontScale > 1f) {
        (baseMinSp / fontScale).coerceAtLeast(8.5f)
    } else {
        baseMinSp.coerceAtLeast(8.5f)
    }
    var activeSp by remember(text, maxFontSize.value, maxLines, fontScale) {
        mutableFloatStateOf(maxFontSize.value)
    }

    val resolvedStyle = remember(style, activeSp, fontWeight, textAlign) {
        style.copy(
            fontSize = activeSp.sp,
            lineHeight = (activeSp * 1.24f).sp,
            fontWeight = fontWeight ?: style.fontWeight,
            textAlign = textAlign ?: style.textAlign,
            lineBreak = LineBreak.Heading,
            hyphens = Hyphens.None
        )
    }

    Text(
        text = text,
        style = resolvedStyle,
        color = color,
        maxLines = maxLines,
        softWrap = maxLines > 1,
        overflow = if (allowEllipsis) TextOverflow.Ellipsis else TextOverflow.Clip,
        onTextLayout = { layoutResult ->
            val clippedOrSplit = layoutResult.didOverflowHeight ||
                layoutResult.didOverflowWidth ||
                hasMidWordSplit(text, layoutResult)
            if (clippedOrSplit && activeSp > safeFloorSp + 0.15f) {
                activeSp = (activeSp - 0.5f).coerceAtLeast(safeFloorSp)
            }
        },
        modifier = modifier
    )
}

/**
 * Shared reusable selectable option card (used by Flashcards & Multiple Choice and other paired
 * deck options) so neighboring cards inherit identical padding, corner radius, icon alignment,
 * typography scaling, and matched height inside `Row(Modifier.height(IntrinsicSize.Max))`.
 */
@Composable
fun RushSelectableOptionCard(
    title: String,
    subtitle: String,
    icon: ImageVector,
    selected: Boolean,
    onClick: () -> Unit,
    syncedTitleMaxSp: Float? = null,
    onTitleSpResolved: ((Float) -> Unit)? = null,
    modifier: Modifier = Modifier
) {
    val tokens = LocalRushThemeTokens.current
    val shape = RoundedCornerShape(12.dp)
    val accentTint = when {
        selected && tokens.isDark -> Color.White
        selected -> MaterialTheme.colorScheme.primary
        else -> MaterialTheme.colorScheme.onSurfaceVariant
    }
    val titleColor = when {
        selected && tokens.isDark -> Color.White
        selected -> MaterialTheme.colorScheme.primary
        else -> MaterialTheme.colorScheme.onSurface
    }
    val syncedSubtitleCapSp = syncedTitleMaxSp?.let { (it - 2f).coerceAtLeast(8.5f) }

    RushGlassSubSurface(
        highlighted = selected,
        shape = shape,
        modifier = modifier
            .heightIn(min = 60.dp)
            .clip(shape)
            .clickable(onClick = onClick)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(7.dp),
            modifier = Modifier
                .fillMaxSize()
                .padding(horizontal = 10.dp, vertical = 10.dp)
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = accentTint,
                modifier = Modifier.size(18.dp)
            )
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(2.dp, Alignment.CenterVertically)
            ) {
                RushSafeScaledText(
                    text = title,
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.Bold,
                    color = titleColor,
                    maxLines = 2,
                    minUnscaledSp = 11.5f,
                    maxAllowedSp = syncedTitleMaxSp,
                    onNaturalSpResolved = onTitleSpResolved
                )
                RushSafeScaledText(
                    text = subtitle,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    minUnscaledSp = 9.5f,
                    maxAllowedSp = syncedSubtitleCapSp
                )
            }
        }
    }
}

/**
 * Shared reusable study-mode option card (used by RECALL & CRAM) ensuring identical dimensions,
 * padding, icon alignment, and typography scaling inside equal-height rows.
 */
@Composable
fun RushStudyModeOptionCard(
    label: String,
    icon: ImageVector,
    selected: Boolean,
    enabled: Boolean,
    selectedContainerColor: Color,
    unselectedContainerColor: Color,
    selectedContentColor: Color,
    unselectedContentColor: Color,
    borderColor: Color,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val shape = RoundedCornerShape(12.dp)
    val contentTint = if (selected) selectedContentColor else unselectedContentColor

    Surface(
        shape = shape,
        color = if (selected) selectedContainerColor else unselectedContainerColor,
        border = BorderStroke(
            width = if (selected) 2.dp else 1.dp,
            color = borderColor
        ),
        modifier = modifier
            .heightIn(min = 52.dp)
            .clip(shape)
            .clickable(enabled = enabled, onClick = onClick)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
            modifier = Modifier
                .fillMaxSize()
                .padding(horizontal = 12.dp, vertical = 12.dp)
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = contentTint,
                modifier = Modifier.size(20.dp)
            )
            RushSafeScaledText(
                text = label,
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.Bold,
                color = contentTint,
                maxLines = 1,
                minUnscaledSp = 11.5f
            )
        }
    }
}

@Composable
fun CompactDeckCounters(
    newCards: Int,
    learningCards: Int,
    reviewCards: Int,
    maxFontSize: TextUnit = 11.5.sp,
    minFontSize: TextUnit = 9.sp,
    modifier: Modifier = Modifier,
    useIntrinsicSafeLayout: Boolean = false
) {
    val tokens = LocalRushThemeTokens.current
    val newTint = if (tokens.isDark) Color(0xFF7BB8FF) else Color(0xFF1D4ED8)
    val learningTint = if (tokens.isDark) Color(0xFFF6CE5B) else CramColors.Moderate
    val reviewTint = if (tokens.isDark) Color(0xFF66E2A0) else CramColors.Easy
    val separatorTint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.72f)
    val baseStyle = MaterialTheme.typography.labelSmall
    val counterText = remember(newCards, learningCards, reviewCards, newTint, learningTint, reviewTint, separatorTint) {
        buildAnnotatedString {
            withStyle(SpanStyle(color = newTint, fontWeight = FontWeight.Bold)) {
                append(newCards.toString())
            }
            withStyle(SpanStyle(color = separatorTint, fontWeight = FontWeight.Normal)) {
                append(" / ")
            }
            withStyle(SpanStyle(color = learningTint, fontWeight = FontWeight.Bold)) {
                append(learningCards.toString())
            }
            withStyle(SpanStyle(color = separatorTint, fontWeight = FontWeight.Normal)) {
                append(" / ")
            }
            withStyle(SpanStyle(color = reviewTint, fontWeight = FontWeight.Bold)) {
                append(reviewCards.toString())
            }
        }
    }

    val safeMinSp = minFontSize.value.coerceAtMost(maxFontSize.value)
    val digitCount = newCards.toString().length + learningCards.toString().length + reviewCards.toString().length
    val initialSp = when {
        digitCount >= 12 -> safeMinSp
        digitCount >= 9 -> ((maxFontSize.value + safeMinSp) * 0.5f)
        else -> maxFontSize.value
    }
    var activeSp by remember(counterText, maxFontSize.value, safeMinSp, useIntrinsicSafeLayout) {
        mutableFloatStateOf(initialSp)
    }

    Text(
        text = counterText,
        style = baseStyle.copy(
            fontSize = activeSp.sp,
            lineHeight = (activeSp * 1.2f).sp,
            lineBreak = LineBreak.Heading,
            hyphens = Hyphens.None
        ),
        maxLines = 2,
        softWrap = true,
        overflow = TextOverflow.Clip,
        onTextLayout = { layoutResult ->
            if ((layoutResult.lineCount > 1 || layoutResult.didOverflowWidth) && activeSp > safeMinSp + 0.25f) {
                activeSp = (activeSp - 0.75f).coerceAtLeast(safeMinSp)
            }
        },
        modifier = modifier
    )
}

/**
 * Compact circular action button that avoids Material3 IconButton's hidden 48dp minimum
 * layout footprint, eliminating dead vertical space in compact deck headers and rows.
 */
@Composable
private fun CompactCardActionButton(
    icon: ImageVector,
    contentDescription: String,
    tint: Color,
    onClick: () -> Unit,
    enabled: Boolean = true,
    size: Dp = 28.dp,
    iconSize: Dp = 18.dp,
    modifier: Modifier = Modifier
) {
    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .size(size)
            .clip(CircleShape)
            .clickable(enabled = enabled, onClick = onClick)
    ) {
        Icon(
            imageVector = icon,
            contentDescription = contentDescription,
            tint = if (enabled) tint else tint.copy(alpha = 0.45f),
            modifier = Modifier.size(iconSize)
        )
    }
}

/**
 * Shared circular learning progress indicator used by both DeckCard and MainDeckGridTile.
 */
@Composable
private fun DeckProgressRing(
    progress: Int,
    trackColor: Color,
    baseSize: Dp = 42.dp,
    strokeWidth: Dp = 3.5.dp,
    modifier: Modifier = Modifier
) {
    val fontScale = LocalDensity.current.fontScale
    val ringSize = (baseSize.value * fontScale.coerceIn(0.92f, 1.38f)).dp
    if (fontScale >= 1.65f) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(2.dp),
            modifier = modifier
        ) {
            CircularProgressIndicator(
                progress = { progress / 100f },
                strokeWidth = strokeWidth,
                trackColor = trackColor,
                modifier = Modifier.size(34.dp)
            )
            Text(
                text = "$progress%",
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.primary,
                maxLines = 1,
                softWrap = false
            )
        }
    } else {
        Box(
            contentAlignment = Alignment.Center,
            modifier = modifier.size(ringSize)
        ) {
            CircularProgressIndicator(
                progress = { progress / 100f },
                strokeWidth = strokeWidth,
                trackColor = trackColor,
                modifier = Modifier.fillMaxSize()
            )
            Text(
                text = "$progress%",
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.primary,
                maxLines = 1,
                softWrap = false
            )
        }
    }
}

@OptIn(ExperimentalFoundationApi::class, ExperimentalLayoutApi::class)
@Composable
fun DeckCard(
    item: DeckWithStats,
    onOpenDeck: () -> Unit,
    onStudyDeck: () -> Unit = onOpenDeck,
    onToggleFavorite: () -> Unit,
    onTogglePin: (() -> Unit)? = null,
    onEditDeck: (() -> Unit)? = null,
    onMoveDeck: (() -> Unit)? = null,
    onDeleteDeck: (() -> Unit)? = null,
    isSelectionMode: Boolean = false,
    isSelected: Boolean = false,
    isMoveBlocked: Boolean = false,
    onLongPress: (() -> Unit)? = null,
    modifier: Modifier = Modifier
) {
    val progress = DeckOrganizer.completionPercent(item.totalCards, item.knownCards)
    val resolvedCategoryPath = remember(item.programName, item.courseName, item.topicName, item.categoryName) {
        listOfNotNull(
            item.programName?.trim()?.takeIf { it.isNotEmpty() },
            item.courseName?.trim()?.takeIf { it.isNotEmpty() },
            item.topicName?.trim()?.takeIf { it.isNotEmpty() }
        ).distinct().takeIf { it.isNotEmpty() }?.joinToString(" › ")
            ?: item.categoryName?.trim()?.takeIf { it.isNotEmpty() }
    }
    var menuExpanded by remember { mutableStateOf(false) }
    val cardShape = RoundedCornerShape(18.dp)
    val tokens = LocalRushThemeTokens.current
    val trackColor = if (tokens.isGlossy && tokens.isDark) {
        Color.White.copy(alpha = 0.14f)
    } else {
        MaterialTheme.colorScheme.surfaceVariant
    }

    val primaryTint = MaterialTheme.colorScheme.primary
    val onPrimaryTint = MaterialTheme.colorScheme.onPrimary
    val unselectedBadgeBorder = MaterialTheme.colorScheme.outline

    Box(modifier = modifier.fillMaxWidth()) {
        RushModernCard(
            shape = cardShape,
            modifier = Modifier
                .fillMaxWidth()
                .alpha(if (isMoveBlocked) 0.45f else 1f)
                .clip(cardShape)
                .drawWithContent {
                    drawContent()
                    if (isSelected) {
                        val radiusPx = 18.dp.toPx()
                        val strokePx = 2.dp.toPx()
                        val half = strokePx / 2f
                        drawRoundRect(
                            color = primaryTint.copy(alpha = 0.10f),
                            cornerRadius = CornerRadius(radiusPx, radiusPx)
                        )
                        drawRoundRect(
                            color = primaryTint,
                            topLeft = Offset(half, half),
                            size = Size(size.width - strokePx, size.height - strokePx),
                            cornerRadius = CornerRadius(radiusPx, radiusPx),
                            style = Stroke(width = strokePx)
                        )
                    }
                }
                .combinedClickable(
                    enabled = !isMoveBlocked,
                    onClick = {
                        if (isSelectionMode) onLongPress?.invoke() else onOpenDeck()
                    },
                    onLongClick = if (isMoveBlocked) null else onLongPress
                )
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 84.dp)
                    .padding(start = 14.dp, end = 10.dp, top = 12.dp, bottom = 12.dp)
            ) {
            DeckProgressRing(
                progress = progress,
                trackColor = trackColor,
                baseSize = 46.dp,
                strokeWidth = 3.5.dp
            )

            Column(
                verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically),
                modifier = Modifier.weight(1f)
            ) {
                Row(
                    verticalAlignment = Alignment.Top,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    if (isMoveBlocked) {
                        Icon(
                            Icons.Rounded.Block,
                            contentDescription = "Moving item",
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(top = 2.dp).size(16.dp)
                        )
                    } else {
                        if (item.deck.isPinned) {
                            Icon(
                                Icons.Rounded.PushPin,
                                contentDescription = "Pinned Deck",
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.padding(top = 2.dp).size(15.dp)
                            )
                        }
                        if (item.deck.isMainDeck) {
                            Icon(
                                Icons.Rounded.Folder,
                                contentDescription = "Main Deck",
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.padding(top = 2.dp).size(16.dp)
                            )
                        }
                    }
                    AdaptiveFitText(
                        text = item.deck.title,
                        style = MaterialTheme.typography.titleMedium,
                        maxFontSize = 16.sp,
                        minFontSize = 13.sp,
                        maxLines = 3,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier.weight(1f)
                    )
                }

                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    if (item.deck.isMainDeck || item.subdeckCount > 0) {
                        Surface(
                            color = if (tokens.isGlossy && tokens.isDark) Color(0x26FFFFFF) else MaterialTheme.colorScheme.secondaryContainer,
                            shape = RoundedCornerShape(6.dp),
                            border = if (tokens.isGlossy) BorderStroke(0.75.dp, tokens.borderTop.copy(alpha = 0.55f)) else null
                        ) {
                            Text(
                                text = "${item.subdeckCount} Subdeck${if (item.subdeckCount == 1) "" else "s"}",
                                style = MaterialTheme.typography.labelSmall,
                                color = if (tokens.isGlossy && tokens.isDark) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSecondaryContainer,
                                modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                            )
                        }
                    }
                    Text(
                        text = "${item.totalCards} Card${if (item.totalCards == 1) "" else "s"}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    if (!resolvedCategoryPath.isNullOrBlank()) {
                        Text(
                            text = "• $resolvedCategoryPath",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.primary
                        )
                    }
                }
                CompactDeckCounters(
                    newCards = item.newCards,
                    learningCards = item.learningCards,
                    reviewCards = item.reviewCards,
                    modifier = Modifier.fillMaxWidth()
                )
            }

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(2.dp)
            ) {
                CompactCardActionButton(
                    icon = if (item.deck.isFavorite) Icons.Rounded.Star else Icons.Rounded.StarBorder,
                    contentDescription = "Favorite Deck",
                    tint = if (item.deck.isFavorite) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                    onClick = onToggleFavorite,
                    enabled = !isMoveBlocked,
                    size = 30.dp,
                    iconSize = 19.dp
                )
                if (!isMoveBlocked && (onTogglePin != null || onEditDeck != null || onDeleteDeck != null || onMoveDeck != null)) {
                    Box {
                        CompactCardActionButton(
                            icon = Icons.Rounded.MoreVert,
                            contentDescription = "Deck Options",
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            onClick = { menuExpanded = true },
                            size = 30.dp,
                            iconSize = 19.dp
                        )
                        DropdownMenu(expanded = menuExpanded, onDismissRequest = { menuExpanded = false }) {
                            onTogglePin?.let {
                                DropdownMenuItem(
                                    text = { Text(if (item.deck.isPinned) "Unpin" else "Pin to Top") },
                                    leadingIcon = { Icon(Icons.Rounded.PushPin, contentDescription = null) },
                                    onClick = { menuExpanded = false; it() }
                                )
                            }
                            onEditDeck?.let {
                                DropdownMenuItem(
                                    text = { Text("Edit") },
                                    onClick = { menuExpanded = false; it() }
                                )
                            }
                            onMoveDeck?.let {
                                DropdownMenuItem(
                                    text = { Text("Move") },
                                    onClick = { menuExpanded = false; it() }
                                )
                            }
                            onDeleteDeck?.let {
                                DropdownMenuItem(
                                    text = { Text("Delete", color = MaterialTheme.colorScheme.error) },
                                    onClick = { menuExpanded = false; it() }
                                )
                            }
                        }
                    }
                }
            }
            }
        }
        if (isSelectionMode) {
            DeckSelectionBadge(
                isSelected = isSelected,
                primaryColor = primaryTint,
                onPrimaryColor = onPrimaryTint,
                outlineColor = unselectedBadgeBorder,
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .padding(6.dp)
            )
        }
    }
}

@Composable
private fun DeckSelectionBadge(
    isSelected: Boolean,
    primaryColor: Color,
    onPrimaryColor: Color,
    outlineColor: Color,
    modifier: Modifier = Modifier
) {
    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .size(20.dp)
            .clip(CircleShape)
            .background(if (isSelected) primaryColor else Color.Black.copy(alpha = 0.28f))
            .border(
                width = 1.5.dp,
                color = if (isSelected) primaryColor else outlineColor.copy(alpha = 0.85f),
                shape = CircleShape
            )
    ) {
        if (isSelected) {
            Icon(
                imageVector = Icons.Rounded.Check,
                contentDescription = "Selected",
                tint = onPrimaryColor,
                modifier = Modifier.size(13.dp)
            )
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun MainDeckGridTile(
    item: DeckWithStats,
    onOpenDeck: () -> Unit,
    onStudyDeck: () -> Unit = onOpenDeck,
    onToggleFavorite: () -> Unit,
    onTogglePin: (() -> Unit)? = null,
    onEditDeck: (() -> Unit)? = null,
    onMoveDeck: (() -> Unit)? = null,
    onDeleteDeck: (() -> Unit)? = null,
    isSelectionMode: Boolean = false,
    isSelected: Boolean = false,
    isMoveBlocked: Boolean = false,
    onLongPress: (() -> Unit)? = null,
    matchParentHeight: Boolean = false,
    modifier: Modifier = Modifier
) {
    val progress = DeckOrganizer.completionPercent(item.totalCards, item.knownCards)
    val fontScale = LocalDensity.current.fontScale
    val minTileHeight = (144f * fontScale.coerceIn(0.92f, 1.24f)).dp
    val ringSize = 44.dp
    var menuExpanded by remember { mutableStateOf(false) }
    val tileShape = RoundedCornerShape(18.dp)
    val tokens = LocalRushThemeTokens.current
    val trackColor = if (tokens.isGlossy && tokens.isDark) {
        Color.White.copy(alpha = 0.14f)
    } else {
        MaterialTheme.colorScheme.surfaceVariant
    }

    val primaryTint = MaterialTheme.colorScheme.primary
    val onPrimaryTint = MaterialTheme.colorScheme.onPrimary
    val unselectedBadgeBorder = MaterialTheme.colorScheme.outline

    Box(modifier = modifier) {
        RushModernCard(
            shape = tileShape,
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = minTileHeight)
                .then(if (matchParentHeight) Modifier.fillMaxHeight() else Modifier)
                .alpha(if (isMoveBlocked) 0.45f else 1f)
                .clip(tileShape)
                .drawWithContent {
                    drawContent()
                    if (isSelected) {
                        val radiusPx = 18.dp.toPx()
                        val strokePx = 2.dp.toPx()
                        val half = strokePx / 2f
                        drawRoundRect(
                            color = primaryTint.copy(alpha = 0.10f),
                            cornerRadius = CornerRadius(radiusPx, radiusPx)
                        )
                        drawRoundRect(
                            color = primaryTint,
                            topLeft = Offset(half, half),
                            size = Size(size.width - strokePx, size.height - strokePx),
                            cornerRadius = CornerRadius(radiusPx, radiusPx),
                            style = Stroke(width = strokePx)
                        )
                    }
                }
                .combinedClickable(
                    enabled = !isMoveBlocked,
                    onClick = {
                        if (isSelectionMode) onLongPress?.invoke() else onOpenDeck()
                    },
                    onLongClick = if (isMoveBlocked) null else onLongPress
                )
        ) {
            Column(
                verticalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier
                    .fillMaxWidth()
                    .then(if (matchParentHeight) Modifier.fillMaxHeight() else Modifier.heightIn(min = minTileHeight))
                    .padding(start = 12.dp, end = 10.dp, top = 10.dp, bottom = 12.dp)
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 28.dp)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                        modifier = Modifier.weight(1f)
                    ) {
                        if (isMoveBlocked) {
                            Icon(
                                imageVector = Icons.Rounded.Block,
                                contentDescription = "Moving item",
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.size(17.dp)
                            )
                        } else {
                            if (item.deck.isPinned) {
                                Icon(
                                    imageVector = Icons.Rounded.PushPin,
                                    contentDescription = "Pinned Deck",
                                    tint = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.size(14.dp)
                                )
                            }
                            if (item.deck.isMainDeck || item.subdeckCount > 0) {
                                Surface(
                                    color = if (tokens.isGlossy && tokens.isDark) Color(0x26FFFFFF) else MaterialTheme.colorScheme.secondaryContainer,
                                    shape = RoundedCornerShape(6.dp),
                                    border = if (tokens.isGlossy) BorderStroke(0.75.dp, tokens.borderTop.copy(alpha = 0.55f)) else null
                                ) {
                                    RushSafeScaledText(
                                        text = "${item.subdeckCount} Subdeck${if (item.subdeckCount == 1) "" else "s"}",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = if (tokens.isGlossy && tokens.isDark) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSecondaryContainer,
                                        maxLines = 1,
                                        minUnscaledSp = 8.5f,
                                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                                    )
                                }
                            } else if (!item.deck.isPinned) {
                                Icon(
                                    imageVector = Icons.Rounded.Folder,
                                    contentDescription = null,
                                    tint = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.size(18.dp)
                                )
                            }
                        }
                    }

                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(2.dp)
                    ) {
                        CompactCardActionButton(
                            icon = if (item.deck.isFavorite) Icons.Rounded.Star else Icons.Rounded.StarBorder,
                            contentDescription = "Favorite Deck",
                            tint = if (item.deck.isFavorite) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                            onClick = onToggleFavorite,
                            enabled = !isMoveBlocked,
                            size = 28.dp,
                            iconSize = 18.dp
                        )
                        if (!isMoveBlocked && (onTogglePin != null || onEditDeck != null || onMoveDeck != null || onDeleteDeck != null)) {
                            Box {
                                CompactCardActionButton(
                                    icon = Icons.Rounded.MoreVert,
                                    contentDescription = "Deck Options",
                                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                    onClick = { menuExpanded = true },
                                    size = 28.dp,
                                    iconSize = 18.dp
                                )
                                DropdownMenu(expanded = menuExpanded, onDismissRequest = { menuExpanded = false }) {
                                    onTogglePin?.let {
                                        DropdownMenuItem(
                                            text = { Text(if (item.deck.isPinned) "Unpin" else "Pin to Top") },
                                            leadingIcon = { Icon(Icons.Rounded.PushPin, contentDescription = null) },
                                            onClick = { menuExpanded = false; it() }
                                        )
                                    }
                                    onEditDeck?.let {
                                        DropdownMenuItem(
                                            text = { Text("Edit") },
                                            onClick = { menuExpanded = false; it() }
                                        )
                                    }
                                    onMoveDeck?.let {
                                        DropdownMenuItem(
                                            text = { Text("Move") },
                                            onClick = { menuExpanded = false; it() }
                                        )
                                    }
                                    onDeleteDeck?.let {
                                        DropdownMenuItem(
                                            text = { Text("Delete", color = MaterialTheme.colorScheme.error) },
                                            onClick = { menuExpanded = false; it() }
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                Box(
                    contentAlignment = Alignment.CenterStart,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 6.dp, horizontal = 0.dp)
                ) {
                    AdaptiveFitText(
                        text = item.deck.title,
                        style = MaterialTheme.typography.titleMedium,
                        maxFontSize = 16.sp,
                        minFontSize = 13.sp,
                        maxLines = 3,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier.fillMaxWidth()
                    )
                }

                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(end = 2.dp)
                ) {
                    Column(
                        verticalArrangement = Arrangement.spacedBy(3.dp, Alignment.CenterVertically),
                        modifier = Modifier.weight(1f)
                    ) {
                        RushSafeScaledText(
                            text = "${item.totalCards} Card${if (item.totalCards == 1) "" else "s"}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            minUnscaledSp = 9.5f,
                            modifier = Modifier.fillMaxWidth()
                        )
                        CompactDeckCounters(
                            newCards = item.newCards,
                            learningCards = item.learningCards,
                            reviewCards = item.reviewCards,
                            maxFontSize = 12.sp,
                            minFontSize = 9.5.sp,
                            modifier = Modifier.fillMaxWidth(),
                            useIntrinsicSafeLayout = true
                        )
                    }

                    DeckProgressRing(
                        progress = progress,
                        trackColor = trackColor,
                        baseSize = ringSize,
                        strokeWidth = 3.5.dp
                    )
                }
            }
        }
        if (isSelectionMode) {
            DeckSelectionBadge(
                isSelected = isSelected,
                primaryColor = primaryTint,
                onPrimaryColor = onPrimaryTint,
                outlineColor = unselectedBadgeBorder,
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .padding(6.dp)
            )
        }
    }
}
