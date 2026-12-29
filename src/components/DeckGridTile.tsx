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
import {
  HIERARCHY_LEVEL_LABELS,
  type DeckCategorizationRecord,
} from '../types/rush';
import { completionPercent, type DeckWithStats } from '../utils/deckOrganizer';
import { AdaptiveDeckCounters, AdaptiveFitText } from './AdaptiveFitText';

export interface DeckGridTileProps {
  item: DeckWithStats;
  noteCount?: number;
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

const RING_SIZE = 46;
const RING_STROKE = 3.5;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/**
 * Matches Android MainDeckGridTile pixel-for-pixel:
 * - Sleek fixed-height glossy obsidian card (rounded-[18px])
 * - Top row: Subdeck pill (or folder icon) + Pin badge when pinned, Star & ⋮ menu on right
 * - Bottom row: Adaptive title + X Cards + always-visible colored 0 / 0 / 0 beside circular % ring
 */
export function DeckGridTile({
  item,
  noteCount = 0,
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
    const handleOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [menuOpen]);

  const progress = completionPercent(item.totalCards, item.knownCards);
  const dashOffset = RING_CIRCUMFERENCE * (1 - progress / 100);
  const showSubdeckCount = item.deck.isMainDeck || item.subdeckCount > 0;
  const hasMenuActions = Boolean(
    onTogglePin ||
      onEditDeck ||
      onCategorizeDeck ||
      onOpenNotes ||
      onMoveDeck ||
      onExportDeck ||
      onDeleteDeck ||
      onToggleSelect,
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
      className={`relative rounded-[18px] px-[10px] sm:px-3 pt-2.5 pb-3 rush-card min-h-[9rem] h-full w-full min-w-0 flex flex-col gap-1.5 select-none transition-transform hover:-translate-y-[1px] ${menuOpen ? 'z-40' : ''}`}
      style={
        isSelected
          ? {
              borderColor: 'var(--rush-primary)',
              boxShadow: 'inset 0 0 0 1.5px var(--rush-primary), var(--rush-shadow)',
              backgroundColor: 'color-mix(in srgb, var(--rush-primary) 8%, var(--rush-surface))',
            }
          : undefined
      }
    >
      {/* Compact top row: Folder/Subdeck badge + Star & ⋮ menu */}
      <div className="flex items-center justify-between gap-[4px] min-h-[26px] shrink-0">
        <div className="flex items-center gap-[4px] min-w-0 flex-1">
          {isSelectionMode && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleSelect?.();
              }}
              aria-label={isSelected ? `Deselect ${item.deck.title}` : `Select ${item.deck.title}`}
              className="w-[18px] h-[18px] rounded-full flex items-center justify-center shrink-0 border transition-colors"
              style={{
                backgroundColor: isSelected ? 'var(--rush-primary)' : 'transparent',
                borderColor: isSelected ? 'var(--rush-primary)' : 'var(--rush-border-strong)',
                color: 'var(--rush-on-primary)',
              }}
            >
              {isSelected && <Check className="w-[11px] h-[11px] stroke-[3]" />}
            </button>
          )}

          {item.deck.isPinned && (
            <Pin
              className="w-[12px] h-[12px] shrink-0 fill-current"
              style={{ color: 'var(--rush-primary)' }}
              aria-label="Pinned deck"
            />
          )}

          {showSubdeckCount ? (
            <div
              data-testid="subdeck-count-badge"
              className="inline-flex items-center px-[5px] py-[2px] rounded-[6px] max-w-full min-w-0 border overflow-hidden"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--rush-on-surface) 11%, transparent)',
                borderColor: 'color-mix(in srgb, var(--rush-on-surface) 24%, transparent)',
                color: 'var(--rush-on-surface)',
              }}
              title={topMetaText || undefined}
            >
              <AdaptiveFitText
                as="span"
                text={`${item.subdeckCount} Subdeck${item.subdeckCount === 1 ? '' : 's'}`}
                maxFontSize={11}
                minFontSize={8.5}
                maxLines={1}
                allowEllipsis={false}
                className="font-medium tabular-nums"
              />
            </div>
          ) : !item.deck.isPinned ? (
            <Folder
              className="w-[16px] h-[16px] shrink-0"
              style={{ color: 'var(--rush-primary)' }}
              aria-hidden="true"
            />
          ) : null}
        </div>

        <div className="flex items-center shrink-0 -mr-[4px]">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleFavorite();
            }}
            aria-label={item.deck.isFavorite ? `Unfavorite ${item.deck.title}` : `Favorite ${item.deck.title}`}
            className="w-[24px] h-[24px] sm:w-[28px] sm:h-[28px] rounded-lg flex items-center justify-center hover:opacity-80"
          >
            <Star
              className="w-[16px] h-[16px] sm:w-[18px] sm:h-[18px]"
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
                className="w-[24px] h-[24px] sm:w-[28px] sm:h-[28px] rounded-lg flex items-center justify-center hover:opacity-80"
                style={{ color: 'var(--rush-on-muted)' }}
              >
                <MoreVertical className="w-[16px] h-[16px] sm:w-[18px] sm:h-[18px]" />
              </button>

              {menuOpen && (
                <div
                  className="absolute right-0 top-8 z-30 w-44 rounded-xl p-1.5 shadow-xl rush-card space-y-0.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  {onTogglePin && (
                    <button
                      type="button"
                      data-testid={`deck-pin-${item.deck.id}`}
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
                  {onOpenNotes && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenNotes();
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs font-medium flex items-center gap-2 hover:opacity-80"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>Deck Notes{noteCount > 0 ? ` (${noteCount})` : ''}</span>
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
                      className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs font-medium text-red-400 flex items-center gap-2 hover:bg-red-500/10"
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

      {/* Balanced body: full-width bold adaptive title + aligned stats & progress ring */}
      <button
        type="button"
        onClick={handleTileClick}
        className="w-full flex-1 flex flex-col justify-between gap-2 text-left focus:outline-none"
      >
        <div className="w-full flex-1 flex items-center">
          <AdaptiveFitText
            as="h3"
            text={item.deck.title}
            maxFontSize={16.5}
            minFontSize={12.5}
            maxLines={3}
            className="font-bold tracking-tight"
          />
        </div>

        <div className="w-full shrink-0 flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1 flex flex-col justify-center gap-0.5">
            <AdaptiveFitText
              as="span"
              text={`${item.totalCards} Card${item.totalCards === 1 ? '' : 's'}`}
              maxFontSize={12.5}
              minFontSize={9.5}
              maxLines={1}
              allowEllipsis={false}
              className="font-medium tabular-nums"
              style={{ color: 'var(--rush-on-muted)' }}
            />
            <AdaptiveDeckCounters
              newCards={item.newCards}
              learningCards={item.learningCards}
              reviewCards={item.reviewCards}
              maxFontSize={12.5}
              minFontSize={9.5}
            />
          </div>

          {/* Circular Progress Ring */}
          <div
            className="relative shrink-0 flex items-center justify-center w-[2.875rem] h-[2.875rem]"
            aria-label={`${progress}% completed`}
          >
            <svg
              viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
              className="w-full h-full -rotate-90"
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
              className="absolute text-[0.6875rem] font-bold tabular-nums"
              style={{ color: 'var(--rush-primary)' }}
            >
              {progress}%
            </span>
          </div>
        </div>
      </button>
    </div>
  );
}
