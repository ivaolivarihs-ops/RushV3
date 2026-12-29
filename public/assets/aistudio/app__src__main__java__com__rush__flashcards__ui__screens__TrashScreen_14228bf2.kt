package com.rush.flashcards.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Sort
import androidx.compose.material.icons.rounded.AutoDelete
import androidx.compose.material.icons.rounded.Category
import androidx.compose.material.icons.rounded.CheckBox
import androidx.compose.material.icons.rounded.CheckBoxOutlineBlank
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DeleteForever
import androidx.compose.material.icons.rounded.FolderDelete
import androidx.compose.material.icons.rounded.RestoreFromTrash
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.SelectAll
import androidx.compose.material.icons.rounded.Style
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.Warning
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.rush.flashcards.data.repository.RestoreCardResult
import com.rush.flashcards.data.repository.TrashCardPreview
import com.rush.flashcards.data.repository.TrashDeckPreview
import com.rush.flashcards.data.repository.TrashImpactSummary
import com.rush.flashcards.domain.DeckOrganizer
import com.rush.flashcards.ui.components.RushDialog
import com.rush.flashcards.ui.components.RushGlassSubSurface
import com.rush.flashcards.ui.components.RushModernCard
import com.rush.flashcards.ui.theme.LocalRushThemeTokens
import kotlinx.coroutines.launch

private sealed interface PendingTrashConflict {
    data class SingleCardParentInTrash(
        val cardId: String,
        val parentDeckTitle: String
    ) : PendingTrashConflict

    data class SingleCardParentMissing(
        val cardId: String
    ) : PendingTrashConflict

    data class BulkOrphanCards(
        val cardIds: List<String>,
        val orphanCount: Int
    ) : PendingTrashConflict
}

private sealed interface PendingTrashPreview {
    data class Deck(val deckId: String, val title: String) : PendingTrashPreview
    data class Card(val cardId: String, val deckTitle: String) : PendingTrashPreview
}

@Composable
fun TrashScreen(
    trashRecords: List<DeckOrganizer.TrashRecord>,
    retentionDays: Int,
    onSetRetentionDays: (Int) -> Unit,
    onLoadDeckPreview: suspend (String) -> TrashDeckPreview?,
    onLoadCardPreview: suspend (String) -> TrashCardPreview?,
    onLoadImpactSummary: suspend (
        deckIds: List<String>,
        cardIds: List<String>,
        categoryIds: List<String>
    ) -> TrashImpactSummary,
    onRestoreDeck: (String) -> Unit,
    onRestoreCard: (
        cardId: String,
        restoreParentDeckIfTrashed: Boolean,
        useRecoveredDeckIfParentMissing: Boolean,
        onParentConflict: (RestoreCardResult) -> Unit
    ) -> Unit,
    onRestoreCategory: (String) -> Unit,
    onRestoreSelection: (
        deckIds: List<String>,
        cardIds: List<String>,
        categoryIds: List<String>,
        moveOrphanCardsToRecoveredDeck: Boolean,
        onOrphanCardsNeedConfirmation: (Int) -> Unit
    ) -> Unit,
    onPermanentDeleteDeck: (String) -> Unit,
    onPermanentDeleteCard: (String) -> Unit,
    onPermanentDeleteCategory: (String) -> Unit,
    onPermanentDeleteSelection: (
        deckIds: List<String>,
        cardIds: List<String>,
        categoryIds: List<String>
    ) -> Unit,
    onEmptyTrash: () -> Unit
) {
    val tokens = LocalRushThemeTokens.current
    val scope = rememberCoroutineScope()

    var searchQuery by remember { mutableStateOf("") }
    var filterMode by remember { mutableStateOf(DeckOrganizer.TrashFilterMode.ALL) }
    var sortOrder by remember { mutableStateOf(DeckOrganizer.TrashSortOrder.NEWEST_FIRST) }
    var showSortMenu by remember { mutableStateOf(false) }

    var selectedKeys by remember { mutableStateOf<Set<String>>(emptySet()) }
    var selectionModeActive by remember { mutableStateOf(false) }

    var showDeleteAllDialog by remember { mutableStateOf(false) }
    var showDeleteSelectedDialog by remember { mutableStateOf(false) }
    var pendingSingleDelete by remember { mutableStateOf<DeckOrganizer.TrashRecord?>(null) }
    var pendingConflict by remember { mutableStateOf<PendingTrashConflict?>(null) }
    var activeImpactSummary by remember { mutableStateOf<TrashImpactSummary?>(null) }

    var pendingPreview by remember { mutableStateOf<PendingTrashPreview?>(null) }
    var loadedDeckPreview by remember { mutableStateOf<TrashDeckPreview?>(null) }
    var loadedCardPreview by remember { mutableStateOf<TrashCardPreview?>(null) }
    var isLoadingPreview by remember { mutableStateOf(false) }

    // Keep selection clean when items are restored or permanently deleted
    val validKeys = remember(trashRecords) { trashRecords.map { it.selectionKey }.toSet() }
    LaunchedEffect(validKeys) {
        val pruned = selectedKeys.intersect(validKeys)
        if (pruned != selectedKeys) {
            selectedKeys = pruned
        }
        if (validKeys.isEmpty()) {
            selectionModeActive = false
        }
    }

    val allDeckCount = remember(trashRecords) {
        trashRecords.count { it is DeckOrganizer.TrashRecord.DeckRecord }
    }
    val allCardCount = remember(trashRecords) {
        trashRecords.count { it is DeckOrganizer.TrashRecord.CardRecord }
    }
    val allCategoryCount = remember(trashRecords) {
        trashRecords.count { it is DeckOrganizer.TrashRecord.CategoryRecord }
    }

    val visibleRecords = remember(trashRecords, filterMode, sortOrder, searchQuery) {
        DeckOrganizer.filterAndSortTrashRecords(
            records = trashRecords,
            filterMode = filterMode,
            sortOrder = sortOrder,
            searchQuery = searchQuery
        )
    }

    val deckRecords = remember(visibleRecords) {
        visibleRecords.filterIsInstance<DeckOrganizer.TrashRecord.DeckRecord>()
    }
    val cardRecords = remember(visibleRecords) {
        visibleRecords.filterIsInstance<DeckOrganizer.TrashRecord.CardRecord>()
    }
    val categoryRecords = remember(visibleRecords) {
        visibleRecords.filterIsInstance<DeckOrganizer.TrashRecord.CategoryRecord>()
    }

    val selectedRecords = remember(trashRecords, selectedKeys) {
        trashRecords.filter { it.selectionKey in selectedKeys }
    }
    val selectedDeckIds = remember(selectedRecords) {
        selectedRecords.filterIsInstance<DeckOrganizer.TrashRecord.DeckRecord>().map { it.deck.id }
    }
    val selectedCardIds = remember(selectedRecords) {
        selectedRecords.filterIsInstance<DeckOrganizer.TrashRecord.CardRecord>().map { it.card.id }
    }
    val selectedCategoryIds = remember(selectedRecords) {
        selectedRecords.filterIsInstance<DeckOrganizer.TrashRecord.CategoryRecord>().map { it.category.id }
    }

    val allDeckIds = remember(trashRecords) {
        trashRecords.filterIsInstance<DeckOrganizer.TrashRecord.DeckRecord>().map { it.deck.id }
    }
    val allCardIds = remember(trashRecords) {
        trashRecords.filterIsInstance<DeckOrganizer.TrashRecord.CardRecord>().map { it.card.id }
    }
    val allCategoryIds = remember(trashRecords) {
        trashRecords.filterIsInstance<DeckOrganizer.TrashRecord.CategoryRecord>().map { it.category.id }
    }

    val selectedCount = selectedRecords.size
    val visibleKeys = remember(visibleRecords) { visibleRecords.map { it.selectionKey }.toSet() }
    val allVisibleSelected = visibleKeys.isNotEmpty() && visibleKeys.all { it in selectedKeys }

    val toggleSelect: (String) -> Unit = { key ->
        selectionModeActive = true
        selectedKeys = if (key in selectedKeys) selectedKeys - key else selectedKeys + key
    }

    val openDeckPreview: (String, String) -> Unit = { deckId, title ->
        pendingPreview = PendingTrashPreview.Deck(deckId, title)
        loadedDeckPreview = null
        loadedCardPreview = null
        isLoadingPreview = true
        scope.launch {
            loadedDeckPreview = onLoadDeckPreview(deckId)
            isLoadingPreview = false
        }
    }

    val openCardPreview: (String, String) -> Unit = { cardId, deckTitle ->
        pendingPreview = PendingTrashPreview.Card(cardId, deckTitle)
        loadedDeckPreview = null
        loadedCardPreview = null
        isLoadingPreview = true
        scope.launch {
            loadedCardPreview = onLoadCardPreview(cardId)
            isLoadingPreview = false
        }
    }

    val openSingleDeleteDialog: (DeckOrganizer.TrashRecord) -> Unit = { rec ->
        pendingSingleDelete = rec
        activeImpactSummary = null
        scope.launch {
            activeImpactSummary = when (rec) {
                is DeckOrganizer.TrashRecord.DeckRecord ->
                    onLoadImpactSummary(listOf(rec.deck.id), emptyList(), emptyList())
                is DeckOrganizer.TrashRecord.CardRecord ->
                    onLoadImpactSummary(emptyList(), listOf(rec.card.id), emptyList())
                is DeckOrganizer.TrashRecord.CategoryRecord ->
                    onLoadImpactSummary(emptyList(), emptyList(), listOf(rec.category.id))
            }
        }
    }

    val openSelectedDeleteDialog: () -> Unit = {
        showDeleteSelectedDialog = true
        activeImpactSummary = null
        scope.launch {
            activeImpactSummary = onLoadImpactSummary(selectedDeckIds, selectedCardIds, selectedCategoryIds)
        }
    }

    val openDeleteAllDialog: () -> Unit = {
        showDeleteAllDialog = true
        activeImpactSummary = null
        scope.launch {
            activeImpactSummary = onLoadImpactSummary(allDeckIds, allCardIds, allCategoryIds)
        }
    }

    val showSeparateSections = filterMode == DeckOrganizer.TrashFilterMode.ALL &&
        (sortOrder == DeckOrganizer.TrashSortOrder.NEWEST_FIRST ||
            sortOrder == DeckOrganizer.TrashSortOrder.OLDEST_FIRST)

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp)
    ) {
        Spacer(Modifier.height(10.dp))

        // Summary + Auto-cleanup header
        RushModernCard(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(20.dp)
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 14.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "Trash & Recovery",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                        val summaryText = if (trashRecords.isEmpty()) {
                            "No deleted items"
                        } else {
                            buildList {
                                add("$allDeckCount ${if (allDeckCount == 1) "deck" else "decks"}")
                                add("$allCardCount ${if (allCardCount == 1) "flashcard" else "flashcards"}")
                                if (allCategoryCount > 0) {
                                    add("$allCategoryCount ${if (allCategoryCount == 1) "category" else "categories"}")
                                }
                            }.joinToString(" • ")
                        }
                        Text(
                            text = summaryText,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }

                    if (trashRecords.isNotEmpty()) {
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            OutlinedButton(
                                onClick = {
                                    if (allVisibleSelected) {
                                        selectedKeys = selectedKeys - visibleKeys
                                    } else {
                                        selectionModeActive = true
                                        selectedKeys = selectedKeys + visibleKeys
                                    }
                                },
                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                                modifier = Modifier.heightIn(min = 34.dp),
                                border = BorderStroke(1.dp, tokens.borderBottom)
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.SelectAll,
                                    contentDescription = null,
                                    modifier = Modifier.size(15.dp)
                                )
                                Spacer(Modifier.width(4.dp))
                                Text(
                                    text = if (allVisibleSelected) "Clear" else "Select All",
                                    style = MaterialTheme.typography.labelMedium,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                            TextButton(
                                onClick = openDeleteAllDialog,
                                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
                                modifier = Modifier.heightIn(min = 34.dp),
                                colors = ButtonDefaults.textButtonColors(
                                    contentColor = MaterialTheme.colorScheme.error
                                )
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.DeleteForever,
                                    contentDescription = null,
                                    modifier = Modifier.size(16.dp)
                                )
                                Spacer(Modifier.width(3.dp))
                                Text(
                                    text = "Empty",
                                    style = MaterialTheme.typography.labelMedium,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                        }
                    }
                }

                // Auto-cleanup retention selector
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.AutoDelete,
                        contentDescription = null,
                        modifier = Modifier.size(15.dp),
                        tint = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Text(
                        text = "Auto-clean:",
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    DeckOrganizer.TRASH_RETENTION_OPTIONS.forEach { days ->
                        val active = retentionDays == days
                        FilterChip(
                            selected = active,
                            onClick = { onSetRetentionDays(days) },
                            label = {
                                Text(
                                    text = DeckOrganizer.formatTrashRetentionLabel(days),
                                    style = MaterialTheme.typography.labelSmall,
                                    fontWeight = if (active) FontWeight.Bold else FontWeight.Medium
                                )
                            },
                            modifier = Modifier.heightIn(min = 28.dp)
                        )
                    }
                }
            }
        }

        if (trashRecords.isNotEmpty()) {
            Spacer(Modifier.height(10.dp))

            // In-Trash Search + Sort button
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                OutlinedTextField(
                    value = searchQuery,
                    onValueChange = { searchQuery = it },
                    placeholder = { Text("Search Trash...", style = MaterialTheme.typography.bodySmall) },
                    leadingIcon = {
                        Icon(
                            imageVector = Icons.Rounded.Search,
                            contentDescription = null,
                            modifier = Modifier.size(18.dp)
                        )
                    },
                    trailingIcon = {
                        if (searchQuery.isNotEmpty()) {
                            IconButton(onClick = { searchQuery = "" }) {
                                Icon(
                                    imageVector = Icons.Rounded.Close,
                                    contentDescription = "Clear search",
                                    modifier = Modifier.size(16.dp)
                                )
                            }
                        }
                    },
                    singleLine = true,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.weight(1f),
                    textStyle = MaterialTheme.typography.bodyMedium
                )

                Box {
                    OutlinedButton(
                        onClick = { showSortMenu = true },
                        shape = RoundedCornerShape(14.dp),
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 10.dp),
                        border = BorderStroke(1.dp, tokens.borderBottom)
                    ) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Rounded.Sort,
                            contentDescription = "Sort Trash",
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(Modifier.width(4.dp))
                        Text(
                            text = sortOrder.label,
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1
                        )
                    }
                    DropdownMenu(
                        expanded = showSortMenu,
                        onDismissRequest = { showSortMenu = false }
                    ) {
                        DeckOrganizer.TrashSortOrder.entries.forEach { order ->
                            DropdownMenuItem(
                                text = {
                                    Text(
                                        text = order.label,
                                        fontWeight = if (order == sortOrder) FontWeight.Bold else FontWeight.Normal
                                    )
                                },
                                onClick = {
                                    sortOrder = order
                                    showSortMenu = false
                                }
                            )
                        }
                    }
                }
            }

            Spacer(Modifier.height(8.dp))

            // Type Filter Chips
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                DeckOrganizer.TrashFilterMode.entries.forEach { mode ->
                    val count = when (mode) {
                        DeckOrganizer.TrashFilterMode.ALL -> trashRecords.size
                        DeckOrganizer.TrashFilterMode.DECKS -> allDeckCount
                        DeckOrganizer.TrashFilterMode.FLASHCARDS -> allCardCount
                        DeckOrganizer.TrashFilterMode.CATEGORIES -> allCategoryCount
                    }
                    FilterChip(
                        selected = filterMode == mode,
                        onClick = { filterMode = mode },
                        label = {
                            Text(
                                text = "${mode.label} ($count)",
                                style = MaterialTheme.typography.labelSmall,
                                fontWeight = if (filterMode == mode) FontWeight.Bold else FontWeight.Medium
                            )
                        },
                        modifier = Modifier.heightIn(min = 30.dp)
                    )
                }
            }
        }

        // Bulk multi-selection action bar
        if (selectionModeActive && selectedCount > 0) {
            Spacer(Modifier.height(10.dp))
            RushGlassSubSurface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp)
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            text = "$selectedCount selected",
                            style = MaterialTheme.typography.labelLarge,
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                        IconButton(
                            onClick = {
                                selectedKeys = emptySet()
                                selectionModeActive = false
                            },
                            modifier = Modifier.size(28.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Close,
                                contentDescription = "Clear selection",
                                modifier = Modifier.size(16.dp)
                            )
                        }
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            onClick = {
                                onRestoreSelection(
                                    selectedDeckIds,
                                    selectedCardIds,
                                    selectedCategoryIds,
                                    false
                                ) { orphanCount ->
                                    pendingConflict = PendingTrashConflict.BulkOrphanCards(
                                        cardIds = selectedCardIds,
                                        orphanCount = orphanCount
                                    )
                                }
                            },
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                            modifier = Modifier.heightIn(min = 34.dp)
                        ) {
                            Icon(
                                Icons.Rounded.RestoreFromTrash,
                                contentDescription = null,
                                modifier = Modifier.size(15.dp)
                            )
                            Spacer(Modifier.width(4.dp))
                            Text("Restore", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
                        }
                        OutlinedButton(
                            onClick = openSelectedDeleteDialog,
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                            modifier = Modifier.heightIn(min = 34.dp),
                            border = BorderStroke(1.dp, MaterialTheme.colorScheme.error.copy(alpha = 0.65f)),
                            colors = ButtonDefaults.outlinedButtonColors(
                                contentColor = MaterialTheme.colorScheme.error
                            )
                        ) {
                            Icon(
                                Icons.Rounded.DeleteForever,
                                contentDescription = null,
                                modifier = Modifier.size(15.dp)
                            )
                            Spacer(Modifier.width(4.dp))
                            Text("Delete", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }
        }

        Spacer(Modifier.height(10.dp))

        if (trashRecords.isEmpty()) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f),
                contentAlignment = Alignment.Center
            ) {
                RushModernCard(shape = RoundedCornerShape(24.dp)) {
                    Column(
                        modifier = Modifier.padding(28.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.RestoreFromTrash,
                            contentDescription = null,
                            modifier = Modifier.size(44.dp),
                            tint = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Text(
                            text = "Trash is empty",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold
                        )
                        Text(
                            text = "Deleted decks and flashcards appear here with exact 24-hour timestamps so you can preview or restore them safely.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
        } else if (visibleRecords.isEmpty()) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f),
                contentAlignment = Alignment.Center
            ) {
                RushModernCard(shape = RoundedCornerShape(20.dp)) {
                    Column(
                        modifier = Modifier.padding(24.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Text(
                            text = "No matching items",
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.Bold
                        )
                        Text(
                            text = "Try a different search query or filter.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        TextButton(onClick = {
                            searchQuery = ""
                            filterMode = DeckOrganizer.TrashFilterMode.ALL
                        }) {
                            Text("Reset filters")
                        }
                    }
                }
            }
        } else {
            LazyColumn(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                contentPadding = PaddingValues(bottom = 96.dp)
            ) {
                if (showSeparateSections) {
                    if (deckRecords.isNotEmpty()) {
                        item(key = "header-decks") {
                            TrashSectionHeader(
                                icon = Icons.Rounded.FolderDelete,
                                title = "Deleted Decks (${deckRecords.size})"
                            )
                        }
                        items(deckRecords, key = { it.selectionKey }) { rec ->
                            TrashDeckRow(
                                record = rec,
                                selected = rec.selectionKey in selectedKeys,
                                onToggleSelect = { toggleSelect(rec.selectionKey) },
                                onPreview = { openDeckPreview(rec.deck.id, rec.deck.title) },
                                onRestore = { onRestoreDeck(rec.deck.id) },
                                onDelete = { openSingleDeleteDialog(rec) }
                            )
                        }
                    }

                    if (cardRecords.isNotEmpty()) {
                        item(key = "header-cards") {
                            TrashSectionHeader(
                                icon = Icons.Rounded.Style,
                                title = "Deleted Flashcards (${cardRecords.size})"
                            )
                        }
                        items(cardRecords, key = { it.selectionKey }) { rec ->
                            TrashCardRow(
                                record = rec,
                                selected = rec.selectionKey in selectedKeys,
                                onToggleSelect = { toggleSelect(rec.selectionKey) },
                                onPreview = { openCardPreview(rec.card.id, rec.deckTitle) },
                                onRestore = {
                                    onRestoreCard(rec.card.id, false, false) { conflict ->
                                        when (conflict) {
                                            is RestoreCardResult.ParentInTrash ->
                                                pendingConflict = PendingTrashConflict.SingleCardParentInTrash(
                                                    cardId = rec.card.id,
                                                    parentDeckTitle = conflict.parentDeckTitle
                                                )
                                            RestoreCardResult.ParentMissing ->
                                                pendingConflict = PendingTrashConflict.SingleCardParentMissing(
                                                    cardId = rec.card.id
                                                )
                                            else -> Unit
                                        }
                                    }
                                },
                                onDelete = { openSingleDeleteDialog(rec) }
                            )
                        }
                    }

                    if (categoryRecords.isNotEmpty()) {
                        item(key = "header-categories") {
                            TrashSectionHeader(
                                icon = Icons.Rounded.Category,
                                title = "Deleted Categories (${categoryRecords.size})"
                            )
                        }
                        items(categoryRecords, key = { it.selectionKey }) { rec ->
                            TrashCategoryRow(
                                record = rec,
                                selected = rec.selectionKey in selectedKeys,
                                onToggleSelect = { toggleSelect(rec.selectionKey) },
                                onRestore = { onRestoreCategory(rec.category.id) },
                                onDelete = { openSingleDeleteDialog(rec) }
                            )
                        }
                    }
                } else {
                    items(visibleRecords, key = { it.selectionKey }) { rec ->
                        when (rec) {
                            is DeckOrganizer.TrashRecord.DeckRecord -> TrashDeckRow(
                                record = rec,
                                selected = rec.selectionKey in selectedKeys,
                                onToggleSelect = { toggleSelect(rec.selectionKey) },
                                onPreview = { openDeckPreview(rec.deck.id, rec.deck.title) },
                                onRestore = { onRestoreDeck(rec.deck.id) },
                                onDelete = { openSingleDeleteDialog(rec) }
                            )
                            is DeckOrganizer.TrashRecord.CardRecord -> TrashCardRow(
                                record = rec,
                                selected = rec.selectionKey in selectedKeys,
                                onToggleSelect = { toggleSelect(rec.selectionKey) },
                                onPreview = { openCardPreview(rec.card.id, rec.deckTitle) },
                                onRestore = {
                                    onRestoreCard(rec.card.id, false, false) { conflict ->
                                        when (conflict) {
                                            is RestoreCardResult.ParentInTrash ->
                                                pendingConflict = PendingTrashConflict.SingleCardParentInTrash(
                                                    cardId = rec.card.id,
                                                    parentDeckTitle = conflict.parentDeckTitle
                                                )
                                            RestoreCardResult.ParentMissing ->
                                                pendingConflict = PendingTrashConflict.SingleCardParentMissing(
                                                    cardId = rec.card.id
                                                )
                                            else -> Unit
                                        }
                                    }
                                },
                                onDelete = { openSingleDeleteDialog(rec) }
                            )
                            is DeckOrganizer.TrashRecord.CategoryRecord -> TrashCategoryRow(
                                record = rec,
                                selected = rec.selectionKey in selectedKeys,
                                onToggleSelect = { toggleSelect(rec.selectionKey) },
                                onRestore = { onRestoreCategory(rec.category.id) },
                                onDelete = { openSingleDeleteDialog(rec) }
                            )
                        }
                    }
                }
            }
        }
    }

    // Recovery Preview Sheet
    pendingPreview?.let { previewTarget ->
        RushDialog(
            onDismissRequest = { pendingPreview = null },
            title = {
                Text(
                    when (previewTarget) {
                        is PendingTrashPreview.Deck -> previewTarget.title
                        is PendingTrashPreview.Card -> "Flashcard Preview"
                    }
                )
            },
            confirmButton = {
                Button(onClick = {
                    when (previewTarget) {
                        is PendingTrashPreview.Deck -> onRestoreDeck(previewTarget.deckId)
                        is PendingTrashPreview.Card -> onRestoreCard(previewTarget.cardId, false, false) { conflict ->
                            when (conflict) {
                                is RestoreCardResult.ParentInTrash ->
                                    pendingConflict = PendingTrashConflict.SingleCardParentInTrash(
                                        cardId = previewTarget.cardId,
                                        parentDeckTitle = conflict.parentDeckTitle
                                    )
                                RestoreCardResult.ParentMissing ->
                                    pendingConflict = PendingTrashConflict.SingleCardParentMissing(
                                        cardId = previewTarget.cardId
                                    )
                                else -> Unit
                            }
                        }
                    }
                    pendingPreview = null
                }) {
                    Icon(Icons.Rounded.RestoreFromTrash, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Restore")
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingPreview = null }) {
                    Text("Close")
                }
            },
            text = {
                if (isLoadingPreview) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 20.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        CircularProgressIndicator(modifier = Modifier.size(28.dp))
                    }
                } else if (previewTarget is PendingTrashPreview.Deck) {
                    val data = loadedDeckPreview
                    if (data == null) {
                        Text("Deck preview is unavailable.")
                    } else {
                        val ts = DeckOrganizer.formatTrashTimestampParts(data.deletedAt)
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(max = 360.dp)
                                .verticalScroll(rememberScrollState()),
                            verticalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Text(
                                text = "Deleted: ${ts.date} • Time: ${ts.time}",
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.SemiBold,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            Text(
                                text = buildList {
                                    add("${data.totalCardCount} flashcards")
                                    if (data.subdeckTitles.isNotEmpty()) add("${data.subdeckTitles.size} subdecks")
                                    if (data.noteCount > 0) add("${data.noteCount} notes")
                                    if (data.imageCount > 0) add("${data.imageCount} images")
                                    if (data.reviewHistoryCount > 0) add("${data.reviewHistoryCount} reviews")
                                }.joinToString(" • "),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurface
                            )
                            if (data.subdeckTitles.isNotEmpty()) {
                                Text(
                                    text = "Subdecks",
                                    style = MaterialTheme.typography.labelLarge,
                                    fontWeight = FontWeight.Bold
                                )
                                data.subdeckTitles.forEach { title ->
                                    Text(
                                        text = "• $title",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                            }
                            if (data.noteTitles.isNotEmpty()) {
                                Text(
                                    text = "Notes",
                                    style = MaterialTheme.typography.labelLarge,
                                    fontWeight = FontWeight.Bold
                                )
                                data.noteTitles.forEach { noteTitle ->
                                    Text(
                                        text = "• $noteTitle",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                            }
                            if (data.sampleCards.isNotEmpty()) {
                                Text(
                                    text = "Sample Flashcards (${data.sampleCards.size} of ${data.totalCardCount})",
                                    style = MaterialTheme.typography.labelLarge,
                                    fontWeight = FontWeight.Bold
                                )
                                data.sampleCards.forEach { card ->
                                    RushGlassSubSurface(
                                        modifier = Modifier.fillMaxWidth(),
                                        shape = RoundedCornerShape(10.dp)
                                    ) {
                                        Column(
                                            modifier = Modifier.padding(10.dp),
                                            verticalArrangement = Arrangement.spacedBy(3.dp)
                                        ) {
                                            Text(
                                                text = card.front.ifBlank { "(Empty front)" },
                                                style = MaterialTheme.typography.bodySmall,
                                                fontWeight = FontWeight.SemiBold,
                                                maxLines = 2,
                                                overflow = TextOverflow.Ellipsis
                                            )
                                            Text(
                                                text = card.back.ifBlank { "(Empty back)" },
                                                style = MaterialTheme.typography.labelSmall,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                                maxLines = 2,
                                                overflow = TextOverflow.Ellipsis
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                } else {
                    val data = loadedCardPreview
                    if (data == null) {
                        Text("Flashcard preview is unavailable.")
                    } else {
                        val ts = DeckOrganizer.formatTrashTimestampParts(data.deletedAt)
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(max = 360.dp)
                                .verticalScroll(rememberScrollState()),
                            verticalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Text(
                                text = "Original deck: ${data.deckTitle}",
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.Bold
                            )
                            Text(
                                text = "Deleted: ${ts.date} • Time: ${ts.time}",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            Text(
                                text = "Type: ${data.card.cardType.name} • Images: ${data.imageCount} • Reviews: ${data.reviewHistoryCount}",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            RushGlassSubSurface(
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(12.dp)
                            ) {
                                Column(
                                    modifier = Modifier.padding(12.dp),
                                    verticalArrangement = Arrangement.spacedBy(4.dp)
                                ) {
                                    Text("Front", style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold)
                                    Text(
                                        text = data.card.front.ifBlank { "(Empty)" },
                                        style = MaterialTheme.typography.bodyMedium
                                    )
                                }
                            }
                            RushGlassSubSurface(
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(12.dp)
                            ) {
                                Column(
                                    modifier = Modifier.padding(12.dp),
                                    verticalArrangement = Arrangement.spacedBy(4.dp)
                                ) {
                                    Text("Back", style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold)
                                    Text(
                                        text = data.card.back.ifBlank { "(Empty)" },
                                        style = MaterialTheme.typography.bodyMedium
                                    )
                                }
                            }
                            if (data.card.notes.isNotBlank()) {
                                RushGlassSubSurface(
                                    modifier = Modifier.fillMaxWidth(),
                                    shape = RoundedCornerShape(12.dp)
                                ) {
                                    Column(
                                        modifier = Modifier.padding(12.dp),
                                        verticalArrangement = Arrangement.spacedBy(4.dp)
                                    ) {
                                        Text("Notes", style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold)
                                        Text(
                                            text = data.card.notes,
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        )
    }

    // Single permanent delete confirmation dialog with impact counts
    pendingSingleDelete?.let { rec ->
        RushDialog(
            onDismissRequest = { pendingSingleDelete = null },
            title = { Text("Delete permanently?") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = when (rec) {
                            is DeckOrganizer.TrashRecord.DeckRecord ->
                                "Permanently delete \"${rec.deck.title}\" and its contents? This action cannot be undone."
                            is DeckOrganizer.TrashRecord.CardRecord ->
                                "Permanently delete this flashcard from \"${rec.deckTitle}\"? This action cannot be undone."
                            is DeckOrganizer.TrashRecord.CategoryRecord ->
                                "Permanently delete category \"${rec.category.name}\"? This action cannot be undone."
                        }
                    )
                    TrashImpactBreakdown(activeImpactSummary)
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        when (rec) {
                            is DeckOrganizer.TrashRecord.DeckRecord -> onPermanentDeleteDeck(rec.deck.id)
                            is DeckOrganizer.TrashRecord.CardRecord -> onPermanentDeleteCard(rec.card.id)
                            is DeckOrganizer.TrashRecord.CategoryRecord -> onPermanentDeleteCategory(rec.category.id)
                        }
                        pendingSingleDelete = null
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error)
                ) {
                    Text("Delete Permanently")
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingSingleDelete = null }) { Text("Cancel") }
            }
        )
    }

    // Bulk permanent delete confirmation dialog with impact counts
    if (showDeleteSelectedDialog) {
        RushDialog(
            onDismissRequest = { showDeleteSelectedDialog = false },
            title = { Text("Delete $selectedCount selected items?") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Selected items and everything inside selected decks will be permanently removed. This action cannot be undone.")
                    TrashImpactBreakdown(activeImpactSummary)
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        onPermanentDeleteSelection(selectedDeckIds, selectedCardIds, selectedCategoryIds)
                        selectedKeys = emptySet()
                        selectionModeActive = false
                        showDeleteSelectedDialog = false
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error)
                ) {
                    Text("Delete Permanently")
                }
            },
            dismissButton = {
                TextButton(onClick = { showDeleteSelectedDialog = false }) { Text("Cancel") }
            }
        )
    }

    // Delete all confirmation dialog with impact counts
    if (showDeleteAllDialog) {
        RushDialog(
            onDismissRequest = { showDeleteAllDialog = false },
            title = { Text("Empty Trash permanently?") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("All ${trashRecords.size} items currently in Trash will be permanently deleted. This action cannot be undone.")
                    TrashImpactBreakdown(activeImpactSummary)
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        onEmptyTrash()
                        selectedKeys = emptySet()
                        selectionModeActive = false
                        showDeleteAllDialog = false
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error)
                ) {
                    Text("Delete All Permanently")
                }
            },
            dismissButton = {
                TextButton(onClick = { showDeleteAllDialog = false }) { Text("Cancel") }
            }
        )
    }

    // Parent deck conflict recovery dialog
    pendingConflict?.let { conflict ->
        RushDialog(
            onDismissRequest = { pendingConflict = null },
            title = {
                Text(
                    when (conflict) {
                        is PendingTrashConflict.SingleCardParentInTrash -> "Original deck is in Trash"
                        is PendingTrashConflict.SingleCardParentMissing -> "Original deck was removed"
                        is PendingTrashConflict.BulkOrphanCards -> "Some flashcards lost their deck"
                    }
                )
            },
            text = {
                Text(
                    when (conflict) {
                        is PendingTrashConflict.SingleCardParentInTrash ->
                            "This flashcard belonged to \"${conflict.parentDeckTitle}\", which is currently in Trash. Restore the deck along with this card, or place it in \"Recovered Cards\"."
                        is PendingTrashConflict.SingleCardParentMissing ->
                            "The original deck no longer exists. Restore this flashcard into a non-favorite \"Recovered Cards\" deck?"
                        is PendingTrashConflict.BulkOrphanCards ->
                            "${conflict.orphanCount} selected flashcard(s) belong to missing or trashed decks. Move them into \"Recovered Cards\"?"
                    }
                )
            },
            confirmButton = {
                when (conflict) {
                    is PendingTrashConflict.SingleCardParentInTrash -> {
                        Button(onClick = {
                            onRestoreCard(conflict.cardId, true, false) {}
                            pendingConflict = null
                        }) {
                            Text("Restore Deck + Card")
                        }
                    }
                    is PendingTrashConflict.SingleCardParentMissing -> {
                        Button(onClick = {
                            onRestoreCard(conflict.cardId, false, true) {}
                            pendingConflict = null
                        }) {
                            Text("Recovered Cards")
                        }
                    }
                    is PendingTrashConflict.BulkOrphanCards -> {
                        Button(onClick = {
                            onRestoreSelection(selectedDeckIds, selectedCardIds, selectedCategoryIds, true) {}
                            selectedKeys = emptySet()
                            selectionModeActive = false
                            pendingConflict = null
                        }) {
                            Text("Recovered Cards")
                        }
                    }
                }
            },
            dismissButton = {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (conflict is PendingTrashConflict.SingleCardParentInTrash) {
                        TextButton(onClick = {
                            onRestoreCard(conflict.cardId, false, true) {}
                            pendingConflict = null
                        }) {
                            Text("Recovered Cards")
                        }
                    }
                    TextButton(onClick = { pendingConflict = null }) {
                        Text("Cancel")
                    }
                }
            }
        )
    }
}

@Composable
private fun TrashImpactBreakdown(summary: TrashImpactSummary?) {
    if (summary == null) return
    val lines = buildList {
        if (summary.subdeckCount > 0) add("• ${summary.subdeckCount} ${if (summary.subdeckCount == 1) "subdeck" else "subdecks"}")
        if (summary.cardCount > 0) add("• ${summary.cardCount} ${if (summary.cardCount == 1) "flashcard" else "flashcards"}")
        if (summary.noteCount > 0) add("• ${summary.noteCount} attached ${if (summary.noteCount == 1) "note" else "notes"}")
        if (summary.imageCount > 0) add("• ${summary.imageCount} attached ${if (summary.imageCount == 1) "image" else "images"}")
        if (summary.reviewHistoryCount > 0) add("• ${summary.reviewHistoryCount} review history ${if (summary.reviewHistoryCount == 1) "record" else "records"}")
        if (summary.categoryCount > 0) add("• ${summary.categoryCount} ${if (summary.categoryCount == 1) "category" else "categories"}")
    }
    if (lines.isEmpty()) return
    RushGlassSubSurface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp)
    ) {
        Column(
            modifier = Modifier.padding(10.dp),
            verticalArrangement = Arrangement.spacedBy(3.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Icon(
                    imageVector = Icons.Rounded.Warning,
                    contentDescription = null,
                    modifier = Modifier.size(15.dp),
                    tint = MaterialTheme.colorScheme.error
                )
                Text(
                    text = "This will permanently remove:",
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.Bold
                )
            }
            lines.forEach { line ->
                Text(
                    text = line,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
}

@Composable
private fun TrashSectionHeader(icon: ImageVector, title: String) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 6.dp, bottom = 2.dp, start = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            modifier = Modifier.size(17.dp),
            tint = MaterialTheme.colorScheme.primary
        )
        Text(
            text = title,
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}

@Composable
private fun TrashTypeBadge(icon: ImageVector, label: String) {
    val tokens = LocalRushThemeTokens.current
    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(6.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.72f))
            .border(0.75.dp, tokens.borderBottom, RoundedCornerShape(6.dp))
            .padding(horizontal = 7.dp, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            modifier = Modifier.size(12.dp),
            tint = MaterialTheme.colorScheme.onSurface
        )
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.onSurface
        )
    }
}

@Composable
private fun TrashDeckRow(
    record: DeckOrganizer.TrashRecord.DeckRecord,
    selected: Boolean,
    onToggleSelect: () -> Unit,
    onPreview: () -> Unit,
    onRestore: () -> Unit,
    onDelete: () -> Unit
) {
    val tokens = LocalRushThemeTokens.current
    val ts = remember(record.deletedAt) { DeckOrganizer.formatTrashTimestampParts(record.deletedAt) }

    RushModernCard(
        modifier = Modifier
            .fillMaxWidth()
            .then(
                if (selected) Modifier.border(1.5.dp, MaterialTheme.colorScheme.primary, RoundedCornerShape(18.dp))
                else Modifier
            )
            .clickable { onPreview() },
        shape = RoundedCornerShape(18.dp)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.Top,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                IconButton(
                    onClick = onToggleSelect,
                    modifier = Modifier.size(30.dp)
                ) {
                    Icon(
                        imageVector = if (selected) Icons.Rounded.CheckBox else Icons.Rounded.CheckBoxOutlineBlank,
                        contentDescription = if (selected) "Deselect deck" else "Select deck",
                        tint = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }

                Column(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        TrashTypeBadge(icon = Icons.Rounded.FolderDelete, label = "DECK")
                        Text(
                            text = "Entire deck",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    Text(
                        text = record.deck.title,
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = buildString {
                            append("${record.totalCards} ${if (record.totalCards == 1) "flashcard" else "flashcards"}")
                            if (record.subdeckCount > 0) {
                                append(" • ${record.subdeckCount} ${if (record.subdeckCount == 1) "subdeck" else "subdecks"}")
                            }
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Text(
                        text = "Deleted: ${ts.date}  •  Time: ${ts.time}",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                }
            }

            HorizontalDivider(color = tokens.borderBottom.copy(alpha = 0.5f))

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End,
                verticalAlignment = Alignment.CenterVertically
            ) {
                TextButton(
                    onClick = onPreview,
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp)
                ) {
                    Icon(Icons.Rounded.Visibility, contentDescription = null, modifier = Modifier.size(15.dp))
                    Spacer(Modifier.width(4.dp))
                    Text("Preview", style = MaterialTheme.typography.labelMedium)
                }
                Spacer(Modifier.width(4.dp))
                OutlinedButton(
                    onClick = onRestore,
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                    border = BorderStroke(1.dp, tokens.borderBottom)
                ) {
                    Icon(Icons.Rounded.RestoreFromTrash, contentDescription = null, modifier = Modifier.size(15.dp))
                    Spacer(Modifier.width(4.dp))
                    Text("Restore Deck", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
                }
                Spacer(Modifier.width(6.dp))
                TextButton(
                    onClick = onDelete,
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)
                ) {
                    Icon(Icons.Rounded.DeleteForever, contentDescription = null, modifier = Modifier.size(15.dp))
                    Spacer(Modifier.width(3.dp))
                    Text("Delete", style = MaterialTheme.typography.labelMedium)
                }
            }
        }
    }
}

@Composable
private fun TrashCardRow(
    record: DeckOrganizer.TrashRecord.CardRecord,
    selected: Boolean,
    onToggleSelect: () -> Unit,
    onPreview: () -> Unit,
    onRestore: () -> Unit,
    onDelete: () -> Unit
) {
    val tokens = LocalRushThemeTokens.current
    val ts = remember(record.deletedAt) { DeckOrganizer.formatTrashTimestampParts(record.deletedAt) }
    val snippet = remember(record.card.front) {
        record.card.front.trim().replace(Regex("\\s+"), " ").ifBlank { "(Empty flashcard front)" }
    }

    RushModernCard(
        modifier = Modifier
            .fillMaxWidth()
            .then(
                if (selected) Modifier.border(1.5.dp, MaterialTheme.colorScheme.primary, RoundedCornerShape(18.dp))
                else Modifier
            )
            .clickable { onPreview() },
        shape = RoundedCornerShape(18.dp)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.Top,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                IconButton(
                    onClick = onToggleSelect,
                    modifier = Modifier.size(30.dp)
                ) {
                    Icon(
                        imageVector = if (selected) Icons.Rounded.CheckBox else Icons.Rounded.CheckBoxOutlineBlank,
                        contentDescription = if (selected) "Deselect flashcard" else "Select flashcard",
                        tint = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }

                Column(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        TrashTypeBadge(icon = Icons.Rounded.Style, label = "FLASHCARD")
                        Text(
                            text = "1 flashcard",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    Text(
                        text = record.deckTitle,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = snippet,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                    if (!record.parentDeckExists || record.parentDeckIsDeleted) {
                        Text(
                            text = if (record.parentDeckIsDeleted) {
                                "Original deck is in Trash"
                            } else {
                                "Original deck was permanently deleted"
                            },
                            style = MaterialTheme.typography.labelSmall,
                            color = Color(0xFFF6CE5B)
                        )
                    }
                    Text(
                        text = "Deleted: ${ts.date}  •  Time: ${ts.time}",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                }
            }

            HorizontalDivider(color = tokens.borderBottom.copy(alpha = 0.5f))

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End,
                verticalAlignment = Alignment.CenterVertically
            ) {
                TextButton(
                    onClick = onPreview,
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp)
                ) {
                    Icon(Icons.Rounded.Visibility, contentDescription = null, modifier = Modifier.size(15.dp))
                    Spacer(Modifier.width(4.dp))
                    Text("Preview", style = MaterialTheme.typography.labelMedium)
                }
                Spacer(Modifier.width(4.dp))
                OutlinedButton(
                    onClick = onRestore,
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                    border = BorderStroke(1.dp, tokens.borderBottom)
                ) {
                    Icon(Icons.Rounded.RestoreFromTrash, contentDescription = null, modifier = Modifier.size(15.dp))
                    Spacer(Modifier.width(4.dp))
                    Text("Restore", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
                }
                Spacer(Modifier.width(6.dp))
                TextButton(
                    onClick = onDelete,
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)
                ) {
                    Icon(Icons.Rounded.DeleteForever, contentDescription = null, modifier = Modifier.size(15.dp))
                    Spacer(Modifier.width(3.dp))
                    Text("Delete", style = MaterialTheme.typography.labelMedium)
                }
            }
        }
    }
}

@Composable
private fun TrashCategoryRow(
    record: DeckOrganizer.TrashRecord.CategoryRecord,
    selected: Boolean,
    onToggleSelect: () -> Unit,
    onRestore: () -> Unit,
    onDelete: () -> Unit
) {
    val tokens = LocalRushThemeTokens.current
    val ts = remember(record.deletedAt) { DeckOrganizer.formatTrashTimestampParts(record.deletedAt) }

    RushModernCard(
        modifier = Modifier
            .fillMaxWidth()
            .then(
                if (selected) Modifier.border(1.5.dp, MaterialTheme.colorScheme.primary, RoundedCornerShape(18.dp))
                else Modifier
            ),
        shape = RoundedCornerShape(18.dp)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.Top,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                IconButton(onClick = onToggleSelect, modifier = Modifier.size(30.dp)) {
                    Icon(
                        imageVector = if (selected) Icons.Rounded.CheckBox else Icons.Rounded.CheckBoxOutlineBlank,
                        contentDescription = if (selected) "Deselect category" else "Select category",
                        tint = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                Column(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    TrashTypeBadge(icon = Icons.Rounded.Category, label = "CATEGORY")
                    Text(
                        text = record.category.name,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Bold
                    )
                    Text(
                        text = "Deleted: ${ts.date}  •  Time: ${ts.time}",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }

            HorizontalDivider(color = tokens.borderBottom.copy(alpha = 0.5f))

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End
            ) {
                OutlinedButton(
                    onClick = onRestore,
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                    border = BorderStroke(1.dp, tokens.borderBottom)
                ) {
                    Icon(Icons.Rounded.RestoreFromTrash, contentDescription = null, modifier = Modifier.size(15.dp))
                    Spacer(Modifier.width(4.dp))
                    Text("Restore", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
                }
                Spacer(Modifier.width(6.dp))
                TextButton(
                    onClick = onDelete,
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)
                ) {
                    Icon(Icons.Rounded.DeleteForever, contentDescription = null, modifier = Modifier.size(15.dp))
                    Spacer(Modifier.width(3.dp))
                    Text("Delete", style = MaterialTheme.typography.labelMedium)
                }
            }
        }
    }
}
