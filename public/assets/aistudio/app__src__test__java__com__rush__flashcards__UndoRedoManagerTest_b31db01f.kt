package com.rush.flashcards

import com.rush.flashcards.data.local.entity.*
import com.rush.flashcards.domain.UndoRedoManager
import com.rush.flashcards.domain.UndoableAction
import org.junit.Assert.*
import org.junit.Test

class UndoRedoManagerTest {
    @Test
    fun `undo and redo preserve exact action order and clear redo on new action`() {
        val mgr = UndoRedoManager()
        val a1 = UndoableAction.ToggleDeckFavorite("d1", false)
        val a2 = UndoableAction.ToggleCardFavorite("c1", false)

        mgr.record(a1)
        mgr.record(a2)
        assertTrue(mgr.canUndo)
        assertEquals(a2, mgr.popUndo())
        assertTrue(mgr.canRedo)
        assertEquals(a2, mgr.popRedo())
        assertEquals(a2, mgr.popUndo())

        mgr.record(UndoableAction.SoftDeleteCard("c2", 1234L))
        assertFalse(mgr.canRedo)
    }

    @Test
    fun `F-01 reviewer scope isolation rejects undo and redo from other sessions or decks`() {
        val mgr = UndoRedoManager()
        val cardA = CardEntity(id = "c1", deckId = "deck-A", front = "Q", back = "A")
        val cramAction = UndoableAction.CramEvaluationAction(
            txId = "tx-1",
            sessionId = "sess-A",
            cardIndex = 0,
            previousCardState = cardA,
            updatedCardState = cardA.copy(cramReviewCount = 1),
            previousSelectedChoiceLabel = "A",
            newSelectedChoiceLabel = "B"
        )
        mgr.record(cramAction)

        assertTrue(mgr.canUndoInReviewer("sess-A", setOf("deck-A")))
        assertFalse(mgr.canUndoInReviewer("sess-B", setOf("deck-A")))
        assertFalse(mgr.canUndoInReviewer("sess-A", setOf("deck-B")))
        assertEquals("B", (mgr.peekUndo() as UndoableAction.CramEvaluationAction).newSelectedChoiceLabel)
    }

    @Test
    fun `F-05 commitPopUndo and commitPopRedo only mutate stack when expected top action matches`() {
        val mgr = UndoRedoManager()
        val a1 = UndoableAction.ToggleDeckFavorite("d1", false)
        val a2 = UndoableAction.ToggleCardFavorite("c1", false)
        mgr.record(a1)
        mgr.record(a2)

        // Mismatched action must not pop the stack
        assertFalse(mgr.commitPopUndo(a1))
        assertEquals(a2, mgr.peekUndo())

        // Matching top action commits cleanly
        assertTrue(mgr.commitPopUndo(a2))
        assertEquals(a1, mgr.peekUndo())
        assertEquals(a2, mgr.peekRedo())

        assertTrue(mgr.commitPopRedo(a2))
        assertEquals(a2, mgr.peekUndo())
        assertFalse(mgr.canRedo)
    }
}
