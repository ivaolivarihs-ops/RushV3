import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  Download,
  Folder,
  FolderInput,
  MoreVertical,
  Pencil,
  Pin,
  Star,
  Tags,
  Trash2,
} from 'lucide-react';
import { HIERARCHY_LEVEL_LABELS, type DeckCategorizationRecord } from '../types/rush';
import { completionPercent, type DeckWithStats } from '../utils/deckOrganizer';
import { AdaptiveDeckCounters, AdaptiveFitText } from './AdaptiveFitText';

export interface DeckGridTileProps {
  item: DeckWithStats;
  noteCount: number;
  categorizationRecord?: DeckCategorizationRecord | null;
  onOpenDeck: () => void;
  onOpenNotes?: () => void;
  onToggleFavorite: () => void;
  onTogglePin?: () => void;
  onEditDeck?: () => void;
  onCategorizeDeck?: () => void;
  onMoveDeck?: () => void;
  onExportDeck?: () => void;
  onDeleteDeck?: () => void;
  isSelectionMode?: boolean;
  isSelected?: boolean;
  onToggleSelect?: () => void;
}

const RING_SIZE = 44;
const RING_STROKE = 4;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export function DeckGridTile({
  item,
  noteCount,
  categorizationRecord,
  onOpenDeck,
  onOpenNotes,
  onToggleFavorite,
  onTogglePin,
  onEditDeck,
  onCategorizeDeck,
  onMoveDeck,
  onExportDeck,
  onDeleteDeck,
  isSelectionMode = false,
  isSelected = false,
  onToggleSelect,
}: DeckGridTileProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [menuOpen]);

  const progress = completionPercent(item.totalCards, item.knownCards);
  const dashOffset = RING_CIRCUMFERENCE * (1 - progress / 100);
  const showSubdeckCount = item.deck.isMainDeck || item.subdeckCount > 0;
  const hasMenuActions = Boolean(
    onTogglePin ||
      onToggleSelect ||
      onEditDeck ||
      onCategorizeDeck ||
      onMoveDeck ||
      onExportDeck ||
      onDeleteDeck,
  );

  const hierarchyLabel =
    categorizationRecord && categorizationRecord.assignedLevel !== 'UNCLASSIFIED'
      ? HIERARCHY_LEVEL_LABELS[categorizationRecord.assignedLevel]
      : null;

  const topMetaText = [
    showSubdeckCount ? `${item.subdeckCount} Subdeck${item.subdeckCount === 1 ? '' : 's'}` : null,
    hierarchyLabel,
    item.categoryName,
  ]
    .filter((v): v is string => Boolean(v))
    .join(' · ');

  const handleTileClick = () => {
    if (isSelectionMode && onToggleSelect) {
      onToggleSelect();
    } else {
      onOpenDeck();
    }
  };

  return (
    <div
      data-testid={`deck-tile-${item.deck.id}`}
      className="relative rounded-2xl p-3 sm:p-4 rush-card h-[172px] w-full min-w-0 flex flex-col justify-between select-none transition-transform hover:-translate-y-[1px]"
      style={
        isSelected
          ? {
              borderColor: 'var(--rush-primary)',
              boxShadow: 'inset 0 0 0 1px var(--rush-primary), var(--rush-shadow)',
              backgroundColor: 'color-mix(in srgb, var(--rush-primary) 7%, var(--rush-surface))',
            }
          : undefined
      }
    >
      {/* Top row: fixed height so every box aligns identically */}
      <div className="flex items-center justify-between gap-1.5 sm:gap-2 h-7 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
          {isSelectionMode && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleSelect?.();
              }}
              aria-label={isSelected ? `Deselect ${item.deck.title}` : `Select ${item.deck.title}`}
              className="w-5 h-5 rounded-full flex items-center justify-center shrink-0 border transition-colors"
              style={{
                backgroundColor: isSelected ? 'var(--rush-primary)' : 'transparent',
                borderColor: isSelected ? 'var(--rush-primary)' : 'var(--rush-border-strong)',
                color: 'var(--rush-on-primary)',
              }}
            >
              {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
            </button>
          )}

          {showSubdeckCount ? (
            <span
              className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium whitespace-nowrap truncate max-w-full border"
              style={{
                backgroundColor: 'var(--rush-surface-2)',
                borderColor: 'var(--rush-border)',
                color: 'var(--rush-on-surface)',
              }}
              title={topMetaText || undefined}
            >
              {item.subdeckCount} Subdeck{item.subdeckCount === 1 ? '' : 's'}
            </span>
          ) : (
            <>
              <Folder
                className="w-3.5 h-3.5 shrink-0"
                style={{ color: 'var(--rush-primary)' }}
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <AdaptiveFitText
                  text={hierarchyLabel || item.categoryName || 'Deck'}
                  maxFontSize={11}
                  minFontSize={9}
                  maxLines={1}
                  className="font-medium tabular-nums"
                  style={{ color: 'var(--rush-on-muted)' }}
                />
              </div>
            </>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {onTogglePin ? (
            <button
              type="button"
              data-testid={`deck-pin-${item.deck.id}`}
              onClick={(e) => {
                e.stopPropagation();
                onTogglePin();
              }}
              aria-label={item.deck.isPinned ? `Unpin ${item.deck.title}` : `Pin ${item.deck.title}`}
              title={item.deck.isPinned ? 'Unpin deck' : 'Pin deck to top'}
              className="w-7 h-7 rounded-lg flex items-center justify-center hover:opacity-80"
            >
              <Pin
                className="w-3.5 h-3.5"
                fill={item.deck.isPinned ? 'currentColor' : 'none'}
                style={{
                  color: item.deck.isPinned ? 'var(--rush-primary)' : 'var(--rush-on-muted)',
                }}
              />
            </button>
          ) : item.deck.isPinned ? (
            <span
              className="w-6 h-6 rounded-lg flex items-center justify-center"
              title="Pinned"
              aria-label="Pinned"
            >
              <Pin
                className="w-3.5 h-3.5"
                fill="currentColor"
                style={{ color: 'var(--rush-primary)' }}
              />
            </span>
          ) : null}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleFavorite();
            }}
            aria-label={item.deck.isFavorite ? `Unfavorite ${item.deck.title}` : `Favorite ${item.deck.title}`}
            className="w-7 h-7 rounded-lg flex items-center justify-center hover:opacity-80"
          >
            <Star
              className="w-4 h-4"
              fill={item.deck.isFavorite ? 'currentColor' : 'none'}
              style={{
                color: item.deck.isFavorite ? 'var(--rush-primary)' : 'var(--rush-on-muted)',
              }}
            />
          </button>

          {hasMenuActions && (
            <div ref={menuRef} className="relative">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setMenuOpen((prev) => !prev);
                }}
                aria-label={`Deck options for ${item.deck.title}`}
                className="w-7 h-7 rounded-lg flex items-center justify-center hover:opacity-80"
                style={{ color: 'var(--rush-on-muted)' }}
              >
                <MoreVertical className="w-4 h-4" />
              </button>

              {menuOpen && (
                <div
                  className="absolute right-0 top-8 z-30 w-40 rounded-xl p-1.5 shadow-xl rush-card space-y-0.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  {onTogglePin && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onTogglePin();
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs font-medium flex items-center gap-2 hover:opacity-80"
                    >
                      <Pin className="w-3.5 h-3.5" />
                      <span>{item.deck.isPinned ? 'Unpin' : 'Pin to top'}</span>
                    </button>
                  )}
                  {onToggleSelect && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onToggleSelect();
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs font-medium flex items-center gap-2 hover:opacity-80"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{isSelected ? 'Deselect' : 'Select'}</span>
                    </button>
                  )}
                  {onEditDeck && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onEditDeck();
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs font-medium flex items-center gap-2 hover:opacity-80"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>Rename / Edit</span>
                    </button>
                  )}
                  {onCategorizeDeck && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onCategorizeDeck();
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs font-medium flex items-center gap-2 hover:opacity-80"
                    >
                      <Tags className="w-3.5 h-3.5" />
                      <span>Categorize</span>
                    </button>
                  )}
                  {onMoveDeck && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onMoveDeck();
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs font-medium flex items-center gap-2 hover:opacity-80"
                    >
                      <FolderInput className="w-3.5 h-3.5" />
                      <span>Move</span>
                    </button>
                  )}
                  {onExportDeck && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onExportDeck();
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs font-medium flex items-center gap-2 hover:opacity-80"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export</span>
                    </button>
                  )}
                  {onDeleteDeck && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onDeleteDeck();
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs font-medium text-red-500 flex items-center gap-2 hover:bg-red-500/10"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Middle row: adaptive title + card count + always-visible 0 / 0 / 0 alongside circular ring */}
      <button
        type="button"
        onClick={handleTileClick}
        className="w-full flex-1 min-h-0 flex items-center justify-between gap-2.5 text-left overflow-hidden focus:outline-none py-1"
      >
        <div className="min-w-0 flex-1 flex flex-col justify-center gap-0.5 overflow-hidden">
          <div className="w-full min-w-0">
            <AdaptiveFitText
              as="h3"
              text={item.deck.title}
              maxFontSize={15}
              minFontSize={10}
              lineHeight={1.18}
              maxLines={2}
              className="font-bold tracking-tight"
            />
          </div>
          <AdaptiveFitText
            text={`${item.totalCards} Card${item.totalCards === 1 ? '' : 's'}`}
            maxFontSize={12}
            minFontSize={9.5}
            maxLines={1}
            className="font-medium tabular-nums"
            style={{ color: 'var(--rush-on-muted)' }}
          />
          <AdaptiveDeckCounters
            newCards={item.newCards}
            learningCards={item.learningCards}
            reviewCards={item.reviewCards}
            maxFontSize={12}
            minFontSize={8.5}
          />
        </div>

        {/* Circular Progress Ring */}
        <div
          className="relative shrink-0 flex items-center justify-center"
          style={{ width: `${RING_SIZE}px`, height: `${RING_SIZE}px` }}
          aria-label={`${progress}% completed`}
        >
          <svg
            width={RING_SIZE}
            height={RING_SIZE}
            viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
            className="-rotate-90"
          >
            <circle
              cx={RING_SIZE / 2}
              cy={RING_SIZE / 2}
              r={RING_RADIUS}
              fill="none"
              stroke="color-mix(in srgb, var(--rush-on-surface) 14%, transparent)"
              strokeWidth={RING_STROKE}
            />
            <circle
              cx={RING_SIZE / 2}
              cy={RING_SIZE / 2}
              r={RING_RADIUS}
              fill="none"
              stroke="var(--rush-primary)"
              strokeWidth={RING_STROKE}
              strokeLinecap="round"
              strokeDasharray={RING_CIRCUMFERENCE}
              strokeDashoffset={dashOffset}
            />
          </svg>
          <span
            className="absolute text-xs font-bold tabular-nums"
            style={{ color: 'var(--rush-primary)' }}
          >
            {progress}%
          </span>
        </div>
      </button>

      {/* Bottom row: hierarchy/category label + optional notes button */}
      {(onOpenNotes || hierarchyLabel || item.categoryName) && (
        <div
          className="pt-1.5 border-t flex items-center justify-between gap-1.5 h-7 shrink-0 overflow-hidden"
          style={{ borderColor: 'var(--rush-border)' }}
        >
          <div className="min-w-0 flex-1">
            <AdaptiveFitText
              text={[hierarchyLabel, item.categoryName].filter(Boolean).join(' · ') || 'Deck'}
              maxFontSize={11}
              minFontSize={9}
              maxLines={1}
              className="font-medium"
              style={{ color: 'var(--rush-on-muted)' }}
            />
          </div>

          {onOpenNotes && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenNotes();
              }}
              aria-label={`Open notes for ${item.deck.title}`}
              className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 hover:opacity-85"
              style={{
                backgroundColor: 'var(--rush-surface-2)',
                color: 'var(--rush-primary)',
              }}
            >
              <BookOpen className="w-3 h-3" />
              <span className="hidden min-[440px]:inline">Notes</span>
              {noteCount > 0 && <span>({noteCount})</span>}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
