package com.rush.flashcards.ui.components

import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rush.flashcards.data.local.entity.CramDifficulty
import com.rush.flashcards.ui.theme.LocalRushThemeTokens

object CramColors {
    val Unclassified = Color.White
    val Easy = Color(0xFF16834B)
    val Moderate = Color(0xFFC99A19)
    val Difficult = Color(0xFFC43E43)

    fun colorFor(difficulty: CramDifficulty): Color = when (difficulty) {
        CramDifficulty.NONE -> Unclassified
        CramDifficulty.EASY -> Easy
        CramDifficulty.MODERATE -> Moderate
        CramDifficulty.DIFFICULT -> Difficult
    }
}

enum class AnswerIndicatorState {
    UNREVEALED,
    REVEALED_UNRATED,
    RIGHT,
    WRONG
}

fun resolveAnswerIndicatorState(
    isRevealed: Boolean,
    isRight: Boolean = false,
    isWrong: Boolean = false
): AnswerIndicatorState = when {
    !isRevealed -> AnswerIndicatorState.UNREVEALED
    isRight -> AnswerIndicatorState.RIGHT
    isWrong -> AnswerIndicatorState.WRONG
    else -> AnswerIndicatorState.REVEALED_UNRATED
}

/**
 * Minimal color-only indicator for RECALL & CRAM flashcards.
 * When [overrideState] is supplied, reflects card answer state:
 * - UNREVEALED / RIGHT -> green
 * - REVEALED_UNRATED -> white
 * - WRONG -> red
 * Otherwise falls back to [difficulty] coloring for non-reviewer callers.
 */
@Composable
fun RecallColorIndicatorBox(
    difficulty: CramDifficulty,
    modifier: Modifier = Modifier,
    overrideState: AnswerIndicatorState? = null
) {
    val tokens = LocalRushThemeTokens.current
    val targetColor = when (overrideState) {
        AnswerIndicatorState.UNREVEALED, AnswerIndicatorState.RIGHT -> CramColors.Easy
        AnswerIndicatorState.REVEALED_UNRATED -> Color.White
        AnswerIndicatorState.WRONG -> CramColors.Difficult
        null -> CramColors.colorFor(difficulty)
    }
    val animatedColor by animateColorAsState(targetValue = targetColor, label = "difficultyColor")
    // Immediate frame-0 update for reviewer states (green -> white -> green/red).
    val displayColor = if (overrideState != null) targetColor else animatedColor
    val isWhiteState = if (overrideState != null) {
        overrideState == AnswerIndicatorState.REVEALED_UNRATED
    } else {
        difficulty == CramDifficulty.NONE
    }
    val borderColor = if (isWhiteState) {
        if (tokens.isDark) Color.White.copy(alpha = 0.85f) else Color(0xFF94A3B8)
    } else {
        targetColor.copy(alpha = 0.85f)
    }
    val shape = RoundedCornerShape(6.dp)
    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(12.dp)
            .clip(shape)
            .background(displayColor)
            .border(BorderStroke(1.dp, borderColor), shape)
    )
}

@Composable
fun DifficultyIndicatorBar(
    difficulty: CramDifficulty,
    interactive: Boolean,
    onSelectDifficulty: (CramDifficulty) -> Unit = {},
    modifier: Modifier = Modifier
) {
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .then(
                    if (difficulty == CramDifficulty.NONE) {
                        Modifier
                            .border(
                                BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                                RoundedCornerShape(8.dp)
                            )
                            .padding(3.dp)
                    } else {
                        Modifier
                    }
                )
        ) {
            DifficultyPill(
                label = "EASY",
                baseColor = CramColors.Easy,
                selected = difficulty == CramDifficulty.EASY,
                unassigned = difficulty == CramDifficulty.NONE,
                interactive = interactive,
                onClick = { onSelectDifficulty(CramDifficulty.EASY) },
                modifier = Modifier.weight(1f)
            )
            DifficultyPill(
                label = "MODERATE",
                baseColor = CramColors.Moderate,
                selected = difficulty == CramDifficulty.MODERATE,
                unassigned = difficulty == CramDifficulty.NONE,
                interactive = interactive,
                onClick = { onSelectDifficulty(CramDifficulty.MODERATE) },
                modifier = Modifier.weight(1f)
            )
            DifficultyPill(
                label = "DIFFICULT",
                baseColor = CramColors.Difficult,
                selected = difficulty == CramDifficulty.DIFFICULT,
                unassigned = difficulty == CramDifficulty.NONE,
                interactive = interactive,
                onClick = { onSelectDifficulty(CramDifficulty.DIFFICULT) },
                modifier = Modifier.weight(1f)
            )
        }
        if (difficulty == CramDifficulty.NONE) {
            Text(
                text = "Unclassified — study in RECALL to classify",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth()
            )
        }
    }
}

@Composable
private fun DifficultyPill(
    label: String,
    baseColor: Color,
    selected: Boolean,
    unassigned: Boolean,
    interactive: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val tokens = LocalRushThemeTokens.current
    val bgColor = when {
        selected -> baseColor
        unassigned -> baseColor.copy(alpha = if (tokens.isDark) 0.18f else 0.14f)
        else -> baseColor.copy(alpha = if (tokens.isDark) 0.28f else 0.22f)
    }
    val textColor = when {
        selected -> Color.White
        tokens.isDark -> when (baseColor) {
            CramColors.Easy -> Color(0xFF7BE8AD)
            CramColors.Moderate -> Color(0xFFF7D56D)
            CramColors.Difficult -> Color(0xFFFF9094)
            else -> Color.White.copy(alpha = 0.92f)
        }
        else -> baseColor.copy(alpha = 0.92f)
    }
    val shape = RoundedCornerShape(6.dp)
    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .clip(shape)
            .background(bgColor)
            .then(
                if (selected) Modifier.border(BorderStroke(1.5.dp, Color.White.copy(alpha = 0.55f)), shape)
                else Modifier
            )
            .then(if (interactive) Modifier.clickable(onClick = onClick) else Modifier)
            .padding(vertical = 6.dp, horizontal = 4.dp)
    ) {
        Text(
            text = label,
            color = textColor,
            fontSize = 11.sp,
            fontWeight = if (selected) FontWeight.Bold else FontWeight.SemiBold,
            maxLines = 1
        )
    }
}
