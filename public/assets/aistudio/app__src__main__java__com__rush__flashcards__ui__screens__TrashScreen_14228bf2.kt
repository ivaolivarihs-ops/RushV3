package com.rush.flashcards.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Category
import androidx.compose.material.icons.rounded.CheckBox
import androidx.compose.material.icons.rounded.CheckBoxOutlineBlank
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DeleteForever
import androidx.compose.material.icons.rounded.FolderDelete
import androidx.compose.material.icons.rounded.RestoreFromTrash
import androidx.compose.material.icons.rounded.SelectAll
import androidx.compose.material.icons.rounded.Style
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
import com.rush.flashcards.domain.DeckOrganizer
import com.rush.flashcards.ui.components.RushDialog
import com.rush.flashcards.ui.components.RushGlassSubSurface
import com.rush.flashcards.ui.components.RushModernCard
import com.rush.flashcards.ui.theme.LocalRushThemeTokens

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

@Composable
fun TrashScreen(
    trashRecords: List<DeckOrganizer.TrashRecord>,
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
    var selectedKeys by remember { mutableStateOf<Set<String>>(emptySet()) }
    var selectionModeActive by remember { mutableStateOf(false) }

    var showDeleteAllDialog by remember { mutableStateOf(false) }
    var showDeleteSelectedDialog by remember { mutableStateOf(false) }
    var pendingSingleDelete by remember { mutableStateOf<DeckOrganizer.TrashRecord?>(null) }
    var pendingConflict by remember { mutableStateOf<PendingTrashConflict?>(null) }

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

    val deckRecords = remember(trashRecords) {
        trashRecords.filterIsInstance<DeckOrganizer.TrashRecord.DeckRecord>()
    }
    val cardRecords = remember(trashRecords) {
        trashRecords.filterIsInstance<DeckOrganizer.TrashRecord.CardRecord>()
    }
    val categoryRecords = remember(trashRecords) {
        trashRecords.filterIsInstance<DeckOrganizer.TrashRecord.CategoryRecord>()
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

    val isMultiSelectShowing = selectionModeActive || selectedKeys.isNotEmpty()
    val allSelected = trashRecords.isNotEmpty() && selectedKeys.size == trashRecords.size

    fun toggleSelection(key: String) {
        selectedKeys = if (key in selectedKeys) {
            selectedKeys - key
        } else {
            selectedKeys + key
        }
        if (selectedKeys.isNotEmpty()) {
            selectionModeActive = true
        }
    }

    fun selectAllOrClear() {
        if (allSelected) {
            selectedKeys = emptySet()
            selectionModeActive = false
        } else {
            selectedKeys = trashRecords.map { it.selectionKey }.toSet()
            selectionModeActive = true
        }
    }

    Column(modifier = Modifier.fillMaxSize()) {
        if (trashRecords.isNotEmpty()) {
            val headerShape = RoundedCornerShape(0.dp)
            val headerBg = if (tokens.isGlossy && tokens.isDark) {
                Color(0x26FFFFFF)
            } else {
                MaterialTheme.colorScheme.surfaceContainer
            }
            val dividerColor = if (tokens.isGlossy && tokens.isDark) {
                Color.White.copy(alpha = 0.12f)
            } else {
                MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f)
            }

            Surface(
                color = headerBg,
                contentColor = MaterialTheme.colorScheme.onSurface,
                shape = headerShape,
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.fillMaxWidth()) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 14.dp, vertical = 10.dp)
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = if (selectedKeys.isNotEmpty()) {
                                    "${selectedKeys.size} selected"
                                } else {
                                    "${trashRecords.size} ${if (trashRecords.size == 1) "item" else "items"} in Trash"
                                },
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.Bold,
                                color = MaterialTheme.colorScheme.onSurface
                            )
                            Text(
                                text = "${deckRecords.size} ${if (deckRecords.size == 1) "deck" else "decks"} • ${cardRecords.size} ${if (cardRecords.size == 1) "flashcard" else "flashcards"}" +
                                    if (categoryRecords.isNotEmpty()) " • ${categoryRecords.size} ${if (categoryRecords.size == 1) "category" else "categories"}" else "",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }

                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            OutlinedButton(
                                onClick = { selectAllOrClear() },
                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                modifier = Modifier.height(34.dp),
                                shape = RoundedCornerShape(10.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.SelectAll,
                                    contentDescription = null,
                                    modifier = Modifier.size(16.dp)
                                )
                                Spacer(Modifier.width(4.dp))
                                Text(
                                    if (allSelected) "Clear" else "Select All",
                                    style = MaterialTheme.typography.labelSmall,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }

                            if (!isMultiSelectShowing) {
                                Button(
                                    onClick = { showDeleteAllDialog = true },
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                    modifier = Modifier.height(34.dp),
                                    shape = RoundedCornerShape(10.dp),
                                    colors = ButtonDefaults.buttonColors(
                                        containerColor = MaterialTheme.colorScheme.error,
                                        contentColor = MaterialTheme.colorScheme.onError
                                    )
                                ) {
                                    Icon(
                                        Icons.Rounded.DeleteForever,
                                        contentDescription = null,
                                        modifier = Modifier.size(16.dp)
                                    )
                                    Spacer(Modifier.width(4.dp))
                                    Text(
                                        "Delete All",
                                        style = MaterialTheme.typography.labelSmall,
                                        fontWeight = FontWeight.SemiBold
                                    )
                                }
                            } else {
                                IconButton(
                                    onClick = {
                                        selectedKeys = emptySet()
                                        selectionModeActive = false
                                    },
                                    modifier = Modifier.size(34.dp)
                                ) {
                                    Icon(
                                        Icons.Rounded.Close,
                                        contentDescription = "Exit selection"
                                    )
                                }
                            }
                        }
                    }

                    // Bulk Action Bar when one or more items are selected
                    if (selectedKeys.isNotEmpty()) {
                        HorizontalDivider(color = dividerColor)
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 14.dp, vertical = 8.dp)
                        ) {
                            Button(
                                onClick = {
                                    val decks = selectedDeckIds
                                    val cards = selectedCardIds
                                    val cats = selectedCategoryIds
                                    onRestoreSelection(decks, cards, cats, false) { orphanCount ->
                                        pendingConflict = PendingTrashConflict.BulkOrphanCards(
                                            cardIds = cards,
                                            orphanCount = orphanCount
                                        )
                                    }
                                    selectedKeys = emptySet()
                                    selectionModeActive = false
                                },
                                shape = RoundedCornerShape(12.dp),
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                                modifier = Modifier.weight(1f)
                            ) {
                                Icon(
                                    Icons.Rounded.RestoreFromTrash,
                                    contentDescription = null,
                                    modifier = Modifier.size(17.dp)
                                )
                                Spacer(Modifier.width(6.dp))
                                Text(
                                    "Restore Selected (${selectedKeys.size})",
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    style = MaterialTheme.typography.labelMedium,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }

                            Button(
                                onClick = { showDeleteSelectedDialog = true },
                                shape = RoundedCornerShape(12.dp),
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = MaterialTheme.colorScheme.error,
                                    contentColor = MaterialTheme.colorScheme.onError
                                ),
                                modifier = Modifier.weight(1f)
                            ) {
                                Icon(
                                    Icons.Rounded.DeleteForever,
                                    contentDescription = null,
                                    modifier = Modifier.size(17.dp)
                                )
                                Spacer(Modifier.width(6.dp))
                                Text(
                                    "Delete Selected",
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    style = MaterialTheme.typography.labelMedium,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                        }
                    }

                    HorizontalDivider(color = dividerColor)
                }
            }
        }

        LazyColumn(
            contentPadding = PaddingValues(start = 16.dp, top = 14.dp, end = 16.dp, bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
        ) {
            if (trashRecords.isEmpty()) {
                item(key = "trash_empty_state") {
                    RushModernCard(
                        shape = RoundedCornerShape(18.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 36.dp, horizontal = 20.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.RestoreFromTrash,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.size(36.dp)
                            )
                            Text(
                                text = "Trash is empty",
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.SemiBold,
                                color = MaterialTheme.colorScheme.onSurface
                            )
                            Text(
                                text = "Deleted decks and individual flashcards appear here with their exact deletion date and time.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }
            } else {
                // Section 1: Entire Deleted Decks
                if (deckRecords.isNotEmpty()) {
                    item(key = "section_deleted_decks") {
                        TrashSectionHeader(
                            icon = Icons.Rounded.FolderDelete,
                            title = "Deleted Decks",
                            subtitle = "Complete deck deletions — restoring returns all original flashcards together",
                            count = deckRecords.size
                        )
                    }

                    items(deckRecords, key = { it.selectionKey }) { record ->
                        TrashDeckRecordCard(
                            record = record,
                            isSelected = record.selectionKey in selectedKeys,
                            onToggleSelect = { toggleSelection(record.selectionKey) },
                            onRestore = { onRestoreDeck(record.deck.id) },
                            onDeletePermanently = { pendingSingleDelete = record }
                        )
                    }
                }

                // Section 2: Individually Deleted Flashcards
                if (cardRecords.isNotEmpty()) {
                    item(key = "section_deleted_cards") {
                        TrashSectionHeader(
                            icon = Icons.Rounded.Style,
                            title = "Deleted Flashcards",
                            subtitle = "Individually deleted cards — restoring returns each card to its original deck",
                            count = cardRecords.size,
                            modifier = Modifier.padding(top = if (deckRecords.isNotEmpty()) 8.dp else 0.dp)
                        )
                    }

                    items(cardRecords, key = { it.selectionKey }) { record ->
                        TrashCardRecordCard(
                            record = record,
                            isSelected = record.selectionKey in selectedKeys,
                            onToggleSelect = { toggleSelection(record.selectionKey) },
                            onRestore = {
                                onRestoreCard(record.card.id, false, false) { conflict ->
                                    when (conflict) {
                                        is RestoreCardResult.ParentInTrash -> {
                                            pendingConflict = PendingTrashConflict.SingleCardParentInTrash(
                                                cardId = record.card.id,
                                                parentDeckTitle = conflict.parentDeckTitle
                                            )
                                        }
                                        RestoreCardResult.ParentMissing -> {
                                            pendingConflict = PendingTrashConflict.SingleCardParentMissing(
                                                cardId = record.card.id
                                            )
                                        }
                                        else -> Unit
                                    }
                                }
                            },
                            onDeletePermanently = { pendingSingleDelete = record }
                        )
                    }
                }

                // Section 3: Deleted Categories (if any)
                if (categoryRecords.isNotEmpty()) {
                    item(key = "section_deleted_categories") {
                        TrashSectionHeader(
                            icon = Icons.Rounded.Category,
                            title = "Deleted Categories",
                            subtitle = "Removed category labels",
                            count = categoryRecords.size,
                            modifier = Modifier.padding(top = if (deckRecords.isNotEmpty() || cardRecords.isNotEmpty()) 8.dp else 0.dp)
                        )
                    }

                    items(categoryRecords, key = { it.selectionKey }) { record ->
                        TrashCategoryRecordCard(
                            record = record,
                            isSelected = record.selectionKey in selectedKeys,
                            onToggleSelect = { toggleSelection(record.selectionKey) },
                            onRestore = { onRestoreCategory(record.category.id) },
                            onDeletePermanently = { pendingSingleDelete = record }
                        )
                    }
                }
            }
        }
    }

    // Confirm Permanent Delete ALL
    if (showDeleteAllDialog) {
        RushDialog(
            onDismissRequest = { showDeleteAllDialog = false },
            icon = {
                Icon(Icons.Rounded.DeleteForever, contentDescription = null, tint = MaterialTheme.colorScheme.error)
            },
            title = { Text("Permanently Delete All Trash?") },
            text = {
                Text(
                    "This will permanently delete ${deckRecords.size} deck(s), ${cardRecords.size} individual flashcard(s)" +
                        (if (categoryRecords.isNotEmpty()) ", and ${categoryRecords.size} category(ies)" else "") +
                        ". This action cannot be undone and deleted items cannot be recovered."
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        showDeleteAllDialog = false
                        selectedKeys = emptySet()
                        selectionModeActive = false
                        onEmptyTrash()
                    },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = MaterialTheme.colorScheme.error,
                        contentColor = MaterialTheme.colorScheme.onError
                    )
                ) {
                    Text("Delete Permanently")
                }
            },
            dismissButton = {
                TextButton(onClick = { showDeleteAllDialog = false }) { Text("Cancel") }
            }
        )
    }

    // Confirm Permanent Delete SELECTED
    if (showDeleteSelectedDialog) {
        RushDialog(
            onDismissRequest = { showDeleteSelectedDialog = false },
            icon = {
                Icon(Icons.Rounded.DeleteForever, contentDescription = null, tint = MaterialTheme.colorScheme.error)
            },
            title = { Text("Permanently Delete ${selectedKeys.size} Item(s)?") },
            text = {
                Text(
                    "This will permanently delete ${selectedDeckIds.size} deck(s), ${selectedCardIds.size} individual flashcard(s)" +
                        (if (selectedCategoryIds.isNotEmpty()) ", and ${selectedCategoryIds.size} category(ies)" else "") +
                        ". This action cannot be undone."
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        showDeleteSelectedDialog = false
                        val dIds = selectedDeckIds
                        val cIds = selectedCardIds
                        val catIds = selectedCategoryIds
                        selectedKeys = emptySet()
                        selectionModeActive = false
                        onPermanentDeleteSelection(dIds, cIds, catIds)
                    },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = MaterialTheme.colorScheme.error,
                        contentColor = MaterialTheme.colorScheme.onError
                    )
                ) {
                    Text("Delete Permanently")
                }
            },
            dismissButton = {
                TextButton(onClick = { showDeleteSelectedDialog = false }) { Text("Cancel") }
            }
        )
    }

    // Confirm Single Item Permanent Delete
    pendingSingleDelete?.let { target ->
        val description = when (target) {
            is DeckOrganizer.TrashRecord.DeckRecord ->
                "Permanently delete the entire deck \"${target.deck.title}\" and its ${target.totalCards} flashcard(s)? This cannot be undone."
            is DeckOrganizer.TrashRecord.CardRecord ->
                "Permanently delete this flashcard from \"${target.deckTitle}\"? This cannot be undone."
            is DeckOrganizer.TrashRecord.CategoryRecord ->
                "Permanently delete the category \"${target.category.name}\"? This cannot be undone."
        }
        RushDialog(
            onDismissRequest = { pendingSingleDelete = null },
            icon = {
                Icon(Icons.Rounded.DeleteForever, contentDescription = null, tint = MaterialTheme.colorScheme.error)
            },
            title = { Text("Delete Permanently?") },
            text = { Text(description) },
            confirmButton = {
                Button(
                    onClick = {
                        pendingSingleDelete = null
                        when (target) {
                            is DeckOrganizer.TrashRecord.DeckRecord -> onPermanentDeleteDeck(target.deck.id)
                            is DeckOrganizer.TrashRecord.CardRecord -> onPermanentDeleteCard(target.card.id)
                            is DeckOrganizer.TrashRecord.CategoryRecord -> onPermanentDeleteCategory(target.category.id)
                        }
                    },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = MaterialTheme.colorScheme.error,
                        contentColor = MaterialTheme.colorScheme.onError
                    )
                ) {
                    Text("Delete Permanently")
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingSingleDelete = null }) { Text("Cancel") }
            }
        )
    }

    // Safe Recovery Options when Original Parent Deck is in Trash or Missing
    pendingConflict?.let { conflict ->
        when (conflict) {
            is PendingTrashConflict.SingleCardParentInTrash -> {
                RushDialog(
                    onDismissRequest = { pendingConflict = null },
                    icon = { Icon(Icons.Rounded.Warning, contentDescription = null, tint = MaterialTheme.colorScheme.primary) },
                    title = { Text("Original Deck Is in Trash") },
                    text = {
                        Text(
                            "This flashcard belongs to \"${conflict.parentDeckTitle}\", which is currently in Trash. " +
                                "Choose whether to restore the entire deck along with this card, or place only this card into a \"Recovered Cards\" deck."
                        )
                    },
                    confirmButton = {
                        Button(onClick = {
                            pendingConflict = null
                            onRestoreCard(conflict.cardId, true, false) {}
                        }) {
                            Text("Restore Deck + Card")
                        }
                    },
                    dismissButton = {
                        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            TextButton(onClick = {
                                pendingConflict = null
                                onRestoreCard(conflict.cardId, false, true) {}
                            }) {
                                Text("Recovered Deck")
                            }
                            TextButton(onClick = { pendingConflict = null }) {
                                Text("Cancel")
                            }
                        }
                    }
                )
            }
            is PendingTrashConflict.SingleCardParentMissing -> {
                RushDialog(
                    onDismissRequest = { pendingConflict = null },
                    icon = { Icon(Icons.Rounded.Warning, contentDescription = null, tint = MaterialTheme.colorScheme.primary) },
                    title = { Text("Original Deck No Longer Exists") },
                    text = {
                        Text(
                            "The original parent deck was permanently deleted. Restore this flashcard into a \"Recovered Cards\" deck " +
                                "while keeping its review history and FSRS scheduling data?"
                        )
                    },
                    confirmButton = {
                        Button(onClick = {
                            pendingConflict = null
                            onRestoreCard(conflict.cardId, false, true) {}
                        }) {
                            Text("Restore to Recovered Cards")
                        }
                    },
                    dismissButton = {
                        TextButton(onClick = { pendingConflict = null }) { Text("Cancel") }
                    }
                )
            }
            is PendingTrashConflict.BulkOrphanCards -> {
                RushDialog(
                    onDismissRequest = { pendingConflict = null },
                    icon = { Icon(Icons.Rounded.Warning, contentDescription = null, tint = MaterialTheme.colorScheme.primary) },
                    title = { Text("${conflict.orphanCount} Card(s) Missing Original Deck") },
                    text = {
                        Text(
                            "${conflict.orphanCount} selected flashcard(s) could not return to their original deck because it is still in Trash or permanently deleted. " +
                                "Move those card(s) into a \"Recovered Cards\" deck?"
                        )
                    },
                    confirmButton = {
                        Button(onClick = {
                            pendingConflict = null
                            onRestoreSelection(emptyList(), conflict.cardIds, emptyList(), true) {}
                        }) {
                            Text("Restore to Recovered Cards")
                        }
                    },
                    dismissButton = {
                        TextButton(onClick = { pendingConflict = null }) { Text("Keep in Trash") }
                    }
                )
            }
        }
    }
}

@Composable
private fun TrashSectionHeader(
    icon: ImageVector,
    title: String,
    subtitle: String,
    count: Int,
    modifier: Modifier = Modifier
) {
    Column(
        verticalArrangement = Arrangement.spacedBy(2.dp),
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 2.dp, vertical = 2.dp)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary,
                modifier = Modifier.size(18.dp)
            )
            Text(
                text = "$title ($count)",
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onBackground
            )
        }
        Text(
            text = subtitle,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}

@Composable
private fun TrashTypeLabelBadge(
    icon: ImageVector,
    label: String,
    isEmphasized: Boolean
) {
    val bg = if (isEmphasized) {
        MaterialTheme.colorScheme.primaryContainer
    } else {
        MaterialTheme.colorScheme.secondaryContainer
    }
    val fg = if (isEmphasized) {
        MaterialTheme.colorScheme.onPrimaryContainer
    } else {
        MaterialTheme.colorScheme.onSecondaryContainer
    }
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        modifier = Modifier
            .clip(RoundedCornerShape(8.dp))
            .background(bg)
            .border(1.dp, fg.copy(alpha = 0.25f), RoundedCornerShape(8.dp))
            .padding(horizontal = 8.dp, vertical = 3.dp)
    ) {
        Icon(imageVector = icon, contentDescription = null, tint = fg, modifier = Modifier.size(13.dp))
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.Bold,
            color = fg
        )
    }
}

@Composable
private fun TrashDeckRecordCard(
    record: DeckOrganizer.TrashRecord.DeckRecord,
    isSelected: Boolean,
    onToggleSelect: () -> Unit,
    onRestore: () -> Unit,
    onDeletePermanently: () -> Unit
) {
    val parts = remember(record.deletedAt) { DeckOrganizer.formatTrashTimestampParts(record.deletedAt) }
    val shape = RoundedCornerShape(18.dp)
    val selectedBorder = if (isSelected) {
        Modifier.border(BorderStroke(2.dp, MaterialTheme.colorScheme.primary), shape)
    } else {
        Modifier
    }

    RushModernCard(
        shape = shape,
        modifier = Modifier
            .fillMaxWidth()
            .then(selectedBorder)
            .clip(shape)
            .clickable(onClick = onToggleSelect)
    ) {
        Column(
            verticalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier
                .fillMaxWidth()
                .padding(14.dp)
        ) {
            Row(
                verticalAlignment = Alignment.Top,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                IconButton(
                    onClick = onToggleSelect,
                    modifier = Modifier.size(28.dp)
                ) {
                    Icon(
                        imageVector = if (isSelected) Icons.Rounded.CheckBox else Icons.Rounded.CheckBoxOutlineBlank,
                        contentDescription = if (isSelected) "Deselect deck" else "Select deck",
                        tint = if (isSelected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }

                Column(
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        TrashTypeLabelBadge(
                            icon = Icons.Rounded.FolderDelete,
                            label = "DECK",
                            isEmphasized = true
                        )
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
                        color = MaterialTheme.colorScheme.onSurface
                    )

                    Text(
                        text = "${record.totalCards} ${if (record.totalCards == 1) "flashcard" else "flashcards"}" +
                            if (record.subdeckCount > 0) " • includes ${record.subdeckCount} ${if (record.subdeckCount == 1) "subdeck" else "subdecks"}" else "",
                        style = MaterialTheme.typography.bodySmall,
                        fontWeight = FontWeight.Medium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )

                    Text(
                        text = "Deleted: ${parts.date}  •  Time: ${parts.time}",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.85f)
                    )
                }
            }

            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth()
            ) {
                TextButton(
                    onClick = onDeletePermanently,
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)
                ) {
                    Icon(Icons.Rounded.DeleteForever, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(4.dp))
                    Text("Delete Permanently")
                }
                FilledTonalButton(onClick = onRestore) {
                    Icon(Icons.Rounded.RestoreFromTrash, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(4.dp))
                    Text("Restore Deck")
                }
            }
        }
    }
}

@Composable
private fun TrashCardRecordCard(
    record: DeckOrganizer.TrashRecord.CardRecord,
    isSelected: Boolean,
    onToggleSelect: () -> Unit,
    onRestore: () -> Unit,
    onDeletePermanently: () -> Unit
) {
    val parts = remember(record.deletedAt) { DeckOrganizer.formatTrashTimestampParts(record.deletedAt) }
    val shape = RoundedCornerShape(16.dp)
    val selectedBorder = if (isSelected) {
        Modifier.border(BorderStroke(2.dp, MaterialTheme.colorScheme.primary), shape)
    } else {
        Modifier
    }

    RushGlassSubSurface(
        shape = shape,
        modifier = Modifier
            .fillMaxWidth()
            .then(selectedBorder)
            .clip(shape)
            .clickable(onClick = onToggleSelect)
    ) {
        Column(
            verticalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier
                .fillMaxWidth()
                .padding(14.dp)
        ) {
            Row(
                verticalAlignment = Alignment.Top,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                IconButton(
                    onClick = onToggleSelect,
                    modifier = Modifier.size(28.dp)
                ) {
                    Icon(
                        imageVector = if (isSelected) Icons.Rounded.CheckBox else Icons.Rounded.CheckBoxOutlineBlank,
                        contentDescription = if (isSelected) "Deselect flashcard" else "Select flashcard",
                        tint = if (isSelected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }

                Column(
                    verticalArrangement = Arrangement.spacedBy(5.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        TrashTypeLabelBadge(
                            icon = Icons.Rounded.Style,
                            label = "FLASHCARD",
                            isEmphasized = false
                        )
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
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )

                    Text(
                        text = record.card.front.ifBlank { "(Empty flashcard front)" },
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )

                    if (!record.parentDeckExists) {
                        Text(
                            text = "Original deck permanently deleted — restores to \"Recovered Cards\"",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.error
                        )
                    } else if (record.parentDeckIsDeleted) {
                        Text(
                            text = "Original deck is currently in Trash",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.primary
                        )
                    }

                    Text(
                        text = "Deleted: ${parts.date}  •  Time: ${parts.time}",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.85f)
                    )
                }
            }

            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth()
            ) {
                TextButton(
                    onClick = onDeletePermanently,
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)
                ) {
                    Text("Delete Permanently")
                }
                TextButton(onClick = onRestore) {
                    Icon(Icons.Rounded.RestoreFromTrash, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(4.dp))
                    Text("Restore")
                }
            }
        }
    }
}

@Composable
private fun TrashCategoryRecordCard(
    record: DeckOrganizer.TrashRecord.CategoryRecord,
    isSelected: Boolean,
    onToggleSelect: () -> Unit,
    onRestore: () -> Unit,
    onDeletePermanently: () -> Unit
) {
    val parts = remember(record.deletedAt) { DeckOrganizer.formatTrashTimestampParts(record.deletedAt) }
    val shape = RoundedCornerShape(16.dp)
    val selectedBorder = if (isSelected) {
        Modifier.border(BorderStroke(2.dp, MaterialTheme.colorScheme.primary), shape)
    } else {
        Modifier
    }

    RushGlassSubSurface(
        shape = shape,
        modifier = Modifier
            .fillMaxWidth()
            .then(selectedBorder)
            .clip(shape)
            .clickable(onClick = onToggleSelect)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier
                .fillMaxWidth()
                .padding(12.dp)
        ) {
            IconButton(
                onClick = onToggleSelect,
                modifier = Modifier.size(28.dp)
            ) {
                Icon(
                    imageVector = if (isSelected) Icons.Rounded.CheckBox else Icons.Rounded.CheckBoxOutlineBlank,
                    contentDescription = if (isSelected) "Deselect category" else "Select category",
                    tint = if (isSelected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            Column(
                verticalArrangement = Arrangement.spacedBy(3.dp),
                modifier = Modifier.weight(1f)
            ) {
                TrashTypeLabelBadge(
                    icon = Icons.Rounded.Category,
                    label = "CATEGORY",
                    isEmphasized = false
                )
                Text(
                    text = record.category.name,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface
                )
                Text(
                    text = "Deleted: ${parts.date}  •  Time: ${parts.time}",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            TextButton(onClick = onRestore) { Text("Restore") }
            TextButton(
                onClick = onDeletePermanently,
                colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)
            ) { Text("Delete") }
        }
    }
}
