import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileArchive,
  Upload,
  X,
} from 'lucide-react';
import { RUSH_APKG_ICON_URL } from '../data/themes';
import type { ExportFormat, RushCollection, TransferProgressState } from '../types/rush';
import {
  buildDeckCategorizationLabel,
  collectDescendantDeckIds,
} from '../utils/deckOrganizer';
import {
  RUSHFILE_CURRENT_VERSION,
  RushFileError,
  TransferCancelledError,
  applyImportPayloadToCollection,
  buildApkgArchive,
  buildRushFileArchive,
  buildStandardRushFilename,
  buildTextExportAsync,
  detectRushPackageType,
  inspectApkgArchive,
  inspectRushFileArchive,
  type ApkgInspectResult,
  type DuplicateStrategy,
  type ImportSummary,
  type RushFileInspectResult,
} from '../utils/rushfileEngine';
import {
  persistImportAttachmentsTransactionally,
  readAttachment,
  triggerFileDownload,
  type ImportAttachmentTransactionResult,
} from '../utils/storage';
import { RushExportIconBadge } from './RushSurface';

const EXPORT_DECK_BATCH_SIZE = 20;

const PHASE_LABELS: Record<TransferProgressState['phase'], string> = {
  IDLE: 'Idle',
  READING: 'Reading file',
  PROCESSING: 'Validating data',
  IMPORTING: 'Importing',
  EXPORTING: 'Exporting',
  FINALIZING: 'Finalizing import',
  COMPLETED: 'Completed',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
};

function TransferProgressCard({
  progress,
  onCancel,
  onDismiss,
}: {
  progress: TransferProgressState;
  onCancel?: () => void;
  onDismiss?: () => void;
}) {
  if (progress.phase === 'IDLE') return null;
  const isActive =
    progress.phase === 'READING' ||
    progress.phase === 'PROCESSING' ||
    progress.phase === 'IMPORTING' ||
    progress.phase === 'EXPORTING' ||
    progress.phase === 'FINALIZING';
  const isError = progress.phase === 'FAILED';
  const isCancelled = progress.phase === 'CANCELLED';
  const isComplete = progress.phase === 'COMPLETED';
  const pct = Math.max(0, Math.min(100, Math.round(progress.percent)));

  return (
    <div
      data-testid="transfer-progress-card"
      className={`rounded-xl p-4 border space-y-2.5 ${
        isError
          ? 'bg-red-500/10 border-red-500/30'
          : isComplete
            ? 'bg-emerald-500/10 border-emerald-500/30'
            : isCancelled
              ? 'bg-amber-500/10 border-amber-500/30'
              : ''
      }`}
      style={
        isActive
          ? { backgroundColor: 'var(--rush-surface-2)', borderColor: 'var(--rush-border)' }
          : undefined
      }
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 flex items-center gap-2">
          <span
            data-testid="transfer-progress-phase"
            className="text-xs font-bold uppercase tracking-wide"
            style={{
              color: isError
                ? undefined
                : isComplete
                  ? undefined
                  : 'var(--rush-primary)',
            }}
          >
            {PHASE_LABELS[progress.phase]}
          </span>
          <span
            data-testid="transfer-progress-percent"
            className="text-xs font-bold tabular-nums"
          >
            {pct}%
          </span>
        </div>
        {isActive && onCancel ? (
          <button
            type="button"
            onClick={onCancel}
            data-testid="transfer-cancel-button"
            className="px-2.5 py-1 rounded-lg text-xs font-semibold border hover:opacity-85 transition-opacity"
            style={{
              borderColor: 'var(--rush-border)',
              backgroundColor: 'var(--rush-surface)',
              color: 'var(--rush-on-surface)',
            }}
          >
            Cancel
          </button>
        ) : onDismiss ? (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss progress"
            className="p-1 rounded-lg hover:opacity-75"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        ) : null}
      </div>

      <div
        role="progressbar"
        aria-label="Transfer progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="w-full h-2 rounded-full overflow-hidden"
        style={{ backgroundColor: 'color-mix(in srgb, var(--rush-border) 75%, transparent)' }}
      >
        <div
          className="h-full rounded-full transition-[width] duration-150"
          style={{
            width: `${pct}%`,
            backgroundColor: isError
              ? '#ef4444'
              : isCancelled
                ? '#f59e0b'
                : isComplete
                  ? '#10b981'
                  : 'var(--rush-primary)',
          }}
        />
      </div>

      {progress.detail && (
        <p className="text-xs truncate" style={{ color: 'var(--rush-on-muted)' }}>
          {progress.detail}
        </p>
      )}
    </div>
  );
}

function readFileWithProgress(
  file: File,
  onProgress: (loaded: number, total: number) => void,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new TransferCancelledError());
      return;
    }
    const reader = new FileReader();
    const handleAbort = () => {
      try {
        reader.abort();
      } catch {
        // ignore
      }
      reject(new TransferCancelledError());
    };
    signal?.addEventListener('abort', handleAbort, { once: true });
    reader.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        onProgress(ev.loaded, ev.total);
      }
    };
    reader.onerror = () => {
      signal?.removeEventListener('abort', handleAbort);
      reject(new Error('Could not read the selected file.'));
    };
    reader.onabort = () => {
      signal?.removeEventListener('abort', handleAbort);
      reject(new TransferCancelledError());
    };
    reader.onload = () => {
      signal?.removeEventListener('abort', handleAbort);
      if (reader.result instanceof ArrayBuffer) {
        onProgress(file.size, Math.max(1, file.size));
        resolve(reader.result);
      } else {
        reject(new Error('Unexpected file reader result.'));
      }
    };
    reader.readAsArrayBuffer(file);
  });
}

const EXPORT_FORMATS: {
  id: ExportFormat;
  label: string;
  extension: string;
  description: string;
  usesPackageIcon: boolean;
}[] = [
  {
    id: 'RUSH',
    label: 'RUSH (.rush)',
    extension: 'rush',
    description:
      'Native RUSH backup preserving decks, subdecks, BASIC/CLOZE/MCQ cards, 5-tier hierarchical categorization metadata & manual overrides, FSRS scheduling, rich notes, original PDF/DOC/DOCX documents, images, versioning, and SHA-256 verification.',
    usesPackageIcon: true,
  },
  {
    id: 'APKG',
    label: 'RUSH Web Package (.apkg)',
    extension: 'apkg',
    description:
      'Web RUSH .apkg archive with decks, media, cloze cards, categorization, and deck notes. For full Android ↔ Web transfer use .rush; native SQLite Anki .apkg export is available in the Android RUSH app.',
    usesPackageIcon: true,
  },
  {
    id: 'CSV',
    label: 'CSV',
    extension: 'csv',
    description: 'Comma-separated spreadsheet export with Front, Back, Notes, CardType, and Deck.',
    usesPackageIcon: false,
  },
  {
    id: 'TSV',
    label: 'TSV',
    extension: 'tsv',
    description: 'Tab-separated text export compatible with spreadsheet and flashcard tools.',
    usesPackageIcon: false,
  },
  {
    id: 'TXT',
    label: 'TXT',
    extension: 'txt',
    description: 'Plain text export (Front [Tab] Back).',
    usesPackageIcon: false,
  },
  {
    id: 'JSON',
    label: 'JSON',
    extension: 'json',
    description: 'Structured JSON export including card types and MCQ metadata.',
    usesPackageIcon: false,
  },
];

async function fetchRushIconBytes(): Promise<Uint8Array | null> {
  try {
    const res = await fetch(RUSH_APKG_ICON_URL);
    if (!res.ok) return null;
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    return null;
  }
}

export function ExportView({
  collection,
  preselectedDeckId,
  onNotify,
}: {
  collection: RushCollection;
  preselectedDeckId?: string;
  onNotify: (msg: string) => void;
}) {
  const activeDecks = useMemo(
    () => collection.decks.filter((d) => !d.deletedAt),
    [collection.decks],
  );
  const categoriesById = useMemo(
    () => new Map(collection.categories.filter((c) => !c.deletedAt).map((c) => [c.id, c])),
    [collection.categories],
  );
  const [selectedFormat, setSelectedFormat] = useState<ExportFormat>('RUSH');
  const [exportAll, setExportAll] = useState(!preselectedDeckId);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => {
    if (preselectedDeckId) {
      return new Set(collectDescendantDeckIds(preselectedDeckId, activeDecks, { includeArchived: true }));
    }
    return new Set(activeDecks.map((d) => d.id));
  });
  const [includeProgress, setIncludeProgress] = useState(true);
  const [showApkgOptions, setShowApkgOptions] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [visibleDeckCount, setVisibleDeckCount] = useState(EXPORT_DECK_BATCH_SIZE);
  const [progress, setProgress] = useState<TransferProgressState>({
    phase: 'IDLE',
    percent: 0,
    detail: '',
  });
  const [lastResult, setLastResult] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const selectedMeta = EXPORT_FORMATS.find((f) => f.id === selectedFormat)!;

  const stats = useMemo(() => {
    const deckIdSet = exportAll ? new Set(activeDecks.map((d) => d.id)) : selectedIds;
    const cards = collection.cards.filter((c) => !c.deletedAt && deckIdSet.has(c.deckId));
    const notes = collection.deckNotes.filter((n) => !n.deletedAt && deckIdSet.has(n.deckId));
    return {
      deckCount: deckIdSet.size,
      cardCount: cards.length,
      basicCount: cards.filter((c) => c.cardType === 'BASIC').length,
      clozeCount: cards.filter((c) => c.cardType === 'CLOZE').length,
      mcqCount: cards.filter((c) => c.cardType === 'MULTIPLE_CHOICE').length,
      noteCount: notes.length,
    };
  }, [activeDecks, collection.cards, collection.deckNotes, exportAll, selectedIds]);

  const toggleDeck = (id: string) => {
    const familyIds = collectDescendantDeckIds(id, activeDecks, { includeArchived: true });
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        for (const fid of familyIds) next.delete(fid);
      } else {
        for (const fid of familyIds) next.add(fid);
      }
      return next;
    });
  };

  const handleCancelExport = () => {
    abortRef.current?.abort();
  };

  const runExport = async (progressFlag: boolean) => {
    const controller = new AbortController();
    abortRef.current = controller;
    setIsExporting(true);
    setLastResult(null);
    setProgress({ phase: 'READING', percent: 0, detail: 'Starting export...' });
    const scopeIds = exportAll ? null : selectedIds;
    try {
      if (selectedFormat === 'RUSH') {
        const iconBytes = await fetchRushIconBytes();
        const { blobBytes, manifest } = await buildRushFileArchive({
          collection,
          deckIds: scopeIds,
          includeProgress: progressFlag,
          readAttachment,
          iconBytes,
          onProgress: setProgress,
          signal: controller.signal,
        });
        const fileName = buildStandardRushFilename('rush');
        triggerFileDownload(blobBytes, fileName, 'application/octet-stream');
        const msg = `Exported ${fileName} (v${manifest.formatVersion} · ${manifest.deckCount} decks, ${manifest.cardCount} cards, ${manifest.classifiedDeckCount ?? 0} hierarchy records, ${manifest.manualOverrideCount ?? 0} manual override(s), ${manifest.noteCount} notes, ${manifest.attachmentCount} files)`;
        setLastResult(msg);
        onNotify('Exported .rush backup');
      } else if (selectedFormat === 'APKG') {
        const iconBytes = await fetchRushIconBytes();
        const { blobBytes, payload } = await buildApkgArchive({
          collection,
          deckIds: scopeIds,
          includeProgress: progressFlag,
          readAttachment,
          iconBytes,
          onProgress: setProgress,
          signal: controller.signal,
        });
        const fileName = buildStandardRushFilename('apkg');
        triggerFileDownload(blobBytes, fileName, 'application/octet-stream');
        const msg = `Exported ${fileName} (${payload.decks.length} decks, ${payload.cards.length} cards, ${progressFlag ? 'with' : 'without'} progress)`;
        setLastResult(msg);
        onNotify('Exported .apkg package');
      } else {
        const targetDecks = scopeIds ? activeDecks.filter((d) => scopeIds.has(d.id)) : activeDecks;
        const { content, mimeType, extension } = await buildTextExportAsync(
          selectedFormat,
          targetDecks,
          collection.cards,
          { onProgress: setProgress, signal: controller.signal },
        );
        const base = exportAll
          ? 'rush-collection'
          : (targetDecks[0]?.title || 'rush-decks').replace(/[^a-zA-Z0-9_-]/g, '_');
        const fileName = `${base}.${extension}`;
        triggerFileDownload(content, fileName, mimeType);
        const msg = `Exported ${fileName} (${stats.cardCount} cards)`;
        setLastResult(msg);
        onNotify(`Exported ${fileName}`);
      }
    } catch (err) {
      if (err instanceof TransferCancelledError) {
        setProgress({ phase: 'CANCELLED', percent: 0, detail: 'Export cancelled.' });
        onNotify('Export cancelled');
      } else {
        const detail = err instanceof Error ? err.message : 'Export failed. Please try again.';
        setProgress({ phase: 'FAILED', percent: 0, detail });
        onNotify('Export failed. Please try again.');
      }
    } finally {
      abortRef.current = null;
      setIsExporting(false);
    }
  };

  return (
    <div className="px-4 sm:px-6 py-6 max-w-4xl mx-auto space-y-5 pb-24">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight">Export</h1>
        <p className="text-sm" style={{ color: 'var(--rush-on-muted)' }}>
          Use .rush for full-fidelity Android ↔ Web backups, or export .apkg, CSV, TSV, TXT, or JSON.
        </p>
      </div>

      {/* Format selection */}
      <section className="rounded-2xl p-5 rush-card space-y-4">
        <h2 className="text-base font-semibold">Format</h2>
        <div className="flex flex-wrap gap-2">
          {EXPORT_FORMATS.map((fmt) => {
            const active = selectedFormat === fmt.id;
            return (
              <button
                key={fmt.id}
                type="button"
                onClick={() => setSelectedFormat(fmt.id)}
                data-testid={`export-format-${fmt.id.toLowerCase()}`}
                className="min-h-[40px] inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-medium whitespace-nowrap transition-colors border"
                style={{
                  backgroundColor: active ? 'var(--rush-primary-container)' : 'var(--rush-surface)',
                  color: active ? 'var(--rush-on-primary-container)' : 'var(--rush-on-surface)',
                  borderColor: active ? 'var(--rush-primary)' : 'var(--rush-border)',
                }}
              >
                {fmt.usesPackageIcon && (
                  <RushExportIconBadge
                    size={18}
                    variant={fmt.id === 'APKG' ? 'apkg' : 'rush'}
                    label={`${fmt.label} icon`}
                  />
                )}
                <span>{fmt.label}</span>
              </button>
            );
          })}
        </div>

        <div
          className="flex items-start gap-3.5 p-4 rounded-xl"
          style={{ backgroundColor: 'var(--rush-surface-2)' }}
        >
          {selectedMeta.usesPackageIcon ? (
            <RushExportIconBadge
              size={36}
              variant={selectedMeta.id === 'APKG' ? 'apkg' : 'rush'}
              label={`${selectedMeta.label} icon`}
            />
          ) : (
            <FileArchive className="w-6 h-6 shrink-0 mt-0.5" style={{ color: 'var(--rush-primary)' }} />
          )}
          <div className="space-y-1 min-w-0">
            <div className="text-sm font-semibold">
              {selectedMeta.label}
              {selectedFormat === 'RUSH' && (
                <span className="font-normal ml-2 text-xs tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
                  Format v{RUSHFILE_CURRENT_VERSION} · SHA-256 verified
                </span>
              )}
            </div>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--rush-on-muted)' }}>
              {selectedMeta.description}
            </p>
          </div>
        </div>

        {selectedFormat === 'RUSH' && (
          <label className="flex items-center gap-2.5 text-sm cursor-pointer select-none pt-1">
            <input
              type="checkbox"
              checked={includeProgress}
              onChange={(e) => setIncludeProgress(e.target.checked)}
              className="w-4 h-4 accent-current"
            />
            <span>Include FSRS scheduling, intervals, and review history</span>
          </label>
        )}
      </section>

      {/* Scope */}
      <section className="rounded-2xl p-5 rush-card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Scope</h2>
          <span className="text-xs tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
            {stats.deckCount} decks · {stats.cardCount} cards ({stats.basicCount} Basic / {stats.clozeCount} Cloze / {stats.mcqCount} MCQ) · {stats.noteCount} notes
          </span>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setExportAll(true)}
            className="min-h-[38px] px-3.5 rounded-xl text-sm font-medium border"
            style={{
              backgroundColor: exportAll ? 'var(--rush-primary-container)' : 'transparent',
              color: exportAll ? 'var(--rush-on-primary-container)' : 'var(--rush-on-surface)',
              borderColor: exportAll ? 'var(--rush-primary)' : 'var(--rush-border)',
            }}
          >
            All Decks ({activeDecks.length})
          </button>
          <button
            type="button"
            onClick={() => setExportAll(false)}
            className="min-h-[38px] px-3.5 rounded-xl text-sm font-medium border"
            style={{
              backgroundColor: !exportAll ? 'var(--rush-primary-container)' : 'transparent',
              color: !exportAll ? 'var(--rush-on-primary-container)' : 'var(--rush-on-surface)',
              borderColor: !exportAll ? 'var(--rush-primary)' : 'var(--rush-border)',
            }}
          >
            Select Decks
          </button>
        </div>

        {!exportAll && (
          <div className="border-t pt-3 space-y-1.5" style={{ borderColor: 'var(--rush-border)' }}>
            {activeDecks.slice(0, visibleDeckCount).map((d) => {
              const count = collection.cards.filter((c) => !c.deletedAt && c.deckId === d.id).length;
              const catLabel = buildDeckCategorizationLabel(d, categoriesById);
              const isSubdeck = Boolean(d.parentDeckId);
              return (
                <label
                  key={d.id}
                  className={`flex items-center gap-3 px-2 py-2 rounded-xl cursor-pointer hover:opacity-85 ${isSubdeck ? 'pl-7' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={selectedIds.has(d.id)}
                    onChange={() => toggleDeck(d.id)}
                    className="w-4 h-4 accent-current"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium truncate">
                      {isSubdeck ? `↳ ${d.title}` : d.title}
                    </div>
                    {catLabel && (
                      <div className="text-[0.6875rem] leading-snug rush-word-wrap" style={{ color: 'var(--rush-on-muted)' }}>
                        {catLabel}
                      </div>
                    )}
                  </div>
                  <span className="text-xs tabular-nums shrink-0" style={{ color: 'var(--rush-on-muted)' }}>
                    {count} cards
                  </span>
                </label>
              );
            })}
            {activeDecks.length > visibleDeckCount && (
              <button
                type="button"
                onClick={() => setVisibleDeckCount((c) => c + EXPORT_DECK_BATCH_SIZE)}
                className="w-full py-2 px-3 rounded-xl border text-xs font-semibold hover:opacity-85 tabular-nums"
                style={{
                  borderColor: 'var(--rush-border)',
                  backgroundColor: 'var(--rush-surface-2)',
                  color: 'var(--rush-primary)',
                }}
              >
                Show More (+{Math.min(EXPORT_DECK_BATCH_SIZE, activeDecks.length - visibleDeckCount)} · {activeDecks.length - visibleDeckCount} remaining)
              </button>
            )}
          </div>
        )}

        <button
          type="button"
          disabled={isExporting || stats.deckCount === 0}
          onClick={() => {
            if (selectedFormat === 'APKG') setShowApkgOptions(true);
            else runExport(includeProgress);
          }}
          data-testid="export-submit-button"
          className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-5 rounded-xl text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
          style={{
            backgroundColor: 'var(--rush-primary)',
            color: 'var(--rush-on-primary)',
          }}
        >
          <Download className="w-4 h-4" />
          <span>
            {isExporting
              ? `${PHASE_LABELS[progress.phase]} (${progress.percent}%)...`
              : `Export ${selectedMeta.label}`}
          </span>
        </button>

        <TransferProgressCard
          progress={progress}
          onCancel={isExporting ? handleCancelExport : undefined}
          onDismiss={
            !isExporting
              ? () => setProgress({ phase: 'IDLE', percent: 0, detail: '' })
              : undefined
          }
        />

        {lastResult && (
          <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-sm">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <span>{lastResult}</span>
          </div>
        )}
      </section>

      {/* APKG Progress Options Dialog (matches existing RUSH APKG export workflow) */}
      {showApkgOptions && (
        <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl p-6 space-y-4 rush-card">
            <div className="flex items-center gap-3">
              <RushExportIconBadge size={32} variant="apkg" label="APKG icon" />
              <h2 className="text-lg font-bold">APKG Export Options</h2>
            </div>

            <div className="space-y-2.5">
              <label className="flex items-start gap-3 p-3 rounded-xl border cursor-pointer" style={{ borderColor: includeProgress ? 'var(--rush-primary)' : 'var(--rush-border)' }}>
                <input
                  type="radio"
                  name="apkgProgress"
                  checked={includeProgress}
                  onChange={() => setIncludeProgress(true)}
                  className="mt-1"
                />
                <div>
                  <div className="text-sm font-semibold">Export with Progress</div>
                  <p className="text-xs" style={{ color: 'var(--rush-on-muted)' }}>
                    Includes review history, intervals, due dates, media, and cloze cards.
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-3 p-3 rounded-xl border cursor-pointer" style={{ borderColor: !includeProgress ? 'var(--rush-primary)' : 'var(--rush-border)' }}>
                <input
                  type="radio"
                  name="apkgProgress"
                  checked={!includeProgress}
                  onChange={() => setIncludeProgress(false)}
                  className="mt-1"
                />
                <div>
                  <div className="text-sm font-semibold">Export without Progress</div>
                  <p className="text-xs" style={{ color: 'var(--rush-on-muted)' }}>
                    Exports flashcard content, formatting, media, and cloze cards only.
                  </p>
                </div>
              </label>

              <p className="text-xs" style={{ color: 'var(--rush-on-muted)' }}>
                Web .apkg packages store RUSH JSON data for RUSH Web re-import. Use .rush for Android ↔ Web sync, or the Android RUSH app for native SQLite Anki .apkg export.
              </p>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowApkgOptions(false)}
                className="px-4 py-2 rounded-xl text-sm font-medium"
                style={{ backgroundColor: 'var(--rush-surface-2)' }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowApkgOptions(false);
                  runExport(includeProgress);
                }}
                className="px-4 py-2 rounded-xl text-sm font-semibold"
                style={{ backgroundColor: 'var(--rush-primary)', color: 'var(--rush-on-primary)' }}
              >
                Continue
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function ImportView({
  collection,
  onApplyImport,
  onNotify,
}: {
  collection: RushCollection;
  onApplyImport: (next: RushCollection, summary: ImportSummary) => void | Promise<void>;
  onNotify: (msg: string) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState<{ title: string; detail: string } | null>(null);
  const [pendingRush, setPendingRush] = useState<RushFileInspectResult | null>(null);
  const [pendingApkg, setPendingApkg] = useState<ApkgInspectResult | null>(null);
  const [strategy, setStrategy] = useState<DuplicateStrategy>('SKIP');
  const [includeCategorization, setIncludeCategorization] = useState(true);
  const [isWorking, setIsWorking] = useState(false);
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [lastFile, setLastFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<TransferProgressState>({
    phase: 'IDLE',
    percent: 0,
    detail: '',
  });
  const abortRef = useRef<AbortController | null>(null);

  const handleCancelImport = () => {
    abortRef.current?.abort();
  };

  const inspectUploadedFile = async (file: File) => {
    setLastFile(file);
    const controller = new AbortController();
    abortRef.current = controller;
    setError(null);
    setSummary(null);
    setPendingRush(null);
    setPendingApkg(null);
    setIsWorking(true);
    setProgress({ phase: 'READING', percent: 0, detail: `Reading file: ${file.name}...` });

    const mapInspectProgress = (st: TransferProgressState) => {
      const scaled = 25 + Math.round((st.percent / 100) * 75);
      setProgress({ ...st, percent: scaled });
    };

    try {
      const lower = file.name.toLowerCase();
      const buffer = await readFileWithProgress(
        file,
        (loaded, total) => {
          const readPct = Math.round((loaded / Math.max(1, total)) * 25);
          setProgress({
            phase: 'READING',
            percent: readPct,
            detail: `Reading ${file.name} (${Math.round((loaded / Math.max(1, total)) * 100)}%)...`,
          });
        },
        controller.signal,
      );

      const isRushExt = lower.endsWith('.rush') || lower.endsWith('.rushfile') || lower.endsWith('.apkj');
      const isApkgExt = lower.endsWith('.apkg');

      if (isRushExt) {
        const result = await inspectRushFileArchive(buffer, {
          onProgress: mapInspectProgress,
          signal: controller.signal,
        });
        setIncludeCategorization(true);
        setPendingRush(result);
      } else if (isApkgExt) {
        const result = await inspectApkgArchive(buffer, {
          onProgress: mapInspectProgress,
          signal: controller.signal,
        });
        setIncludeCategorization(result.hasCategorizationMetadata);
        setPendingApkg(result);
      } else {
        const detected = await detectRushPackageType(buffer);
        if (detected === 'RUSH') {
          const result = await inspectRushFileArchive(buffer, {
            onProgress: mapInspectProgress,
            signal: controller.signal,
          });
          setIncludeCategorization(true);
          setPendingRush(result);
        } else if (detected === 'APKG') {
          const result = await inspectApkgArchive(buffer, {
            onProgress: mapInspectProgress,
            signal: controller.signal,
          });
          setIncludeCategorization(result.hasCategorizationMetadata);
          setPendingApkg(result);
        } else {
          setProgress({ phase: 'FAILED', percent: 0, detail: 'Unsupported file format.' });
          setError({
            title: 'Unsupported file format',
            detail: `Selected "${file.name}". Please choose a .rush backup (or legacy .rushfile) or an .apkg Anki package.`,
          });
        }
      }
    } catch (err) {
      if (err instanceof TransferCancelledError) {
        setProgress({ phase: 'CANCELLED', percent: 0, detail: 'File inspection cancelled.' });
        onNotify('Import cancelled');
      } else if (err instanceof RushFileError) {
        setProgress({ phase: 'FAILED', percent: 0, detail: err.message });
        setError({
          title: `Validation failed (${err.code})`,
          detail: err.message,
        });
      } else {
        const detail = err instanceof Error ? err.message : 'The selected file could not be opened.';
        setProgress({ phase: 'FAILED', percent: 0, detail });
        setError({
          title: 'Could not read archive',
          detail,
        });
      }
    } finally {
      abortRef.current = null;
      setIsWorking(false);
    }
  };

  const handleConfirmImport = async () => {
    const active = pendingRush ?? pendingApkg;
    if (!active) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setIsWorking(true);
    setError(null);
    setProgress({ phase: 'IMPORTING', percent: 0, detail: 'Preparing to import archive...' });
    let attachmentTxn: ImportAttachmentTransactionResult | null = null;
    try {
      const attachmentList = Array.from(active.attachments.values());
      const attachmentWeight = attachmentList.length > 0 ? 30 : 0;
      const mergeWeight = 100 - attachmentWeight - 5;

      // IE-02: Validate and compute the merged collection in memory BEFORE writing binary attachments.
      const { nextCollection, summary: importSummary } = await applyImportPayloadToCollection({
        existing: collection,
        payload: active.payload,
        strategy,
        includeCategorization,
        attachmentCount: active.attachments.size,
        signal: controller.signal,
        onProgress: (st) => {
          const scaled = Math.round((st.percent / 100) * mergeWeight);
          setProgress({ ...st, percent: scaled });
        },
      });

      if (attachmentList.length > 0) {
        attachmentTxn = await persistImportAttachmentsTransactionally({
          attachments: attachmentList,
          signal: controller.signal,
          onAborted: () => new TransferCancelledError(),
          onProgress: (written, total) => {
            const pct = mergeWeight + Math.round((written / total) * attachmentWeight);
            setProgress({
              phase: 'IMPORTING',
              percent: pct,
              detail: `Saving attachment ${written}/${total}...`,
            });
          },
        });
      }

      if (controller.signal.aborted) {
        throw new TransferCancelledError();
      }

      setProgress({
        phase: 'FINALIZING',
        percent: 96,
        detail: 'Saving collection to local storage...',
      });
      // Await durable IndexedDB commit before clearing preview or reporting COMPLETED.
      await onApplyImport(nextCollection, importSummary);
      setSummary(importSummary);
      setPendingRush(null);
      setPendingApkg(null);
      setProgress({ phase: 'COMPLETED', percent: 100, detail: 'Import completed successfully.' });
      onNotify(`Imported ${importSummary.decksAdded} deck(s), ${importSummary.cardsAdded} card(s), ${importSummary.notesAdded} note(s).`);
    } catch (err) {
      if (attachmentTxn) {
        await attachmentTxn.rollback();
      }
      if (err instanceof TransferCancelledError) {
        setProgress({ phase: 'CANCELLED', percent: 0, detail: 'Import cancelled.' });
        onNotify('Import cancelled');
      } else {
        const detail = err instanceof Error ? err.message : 'Failed to restore archive contents.';
        setProgress({ phase: 'FAILED', percent: 0, detail });
        setError({
          title: 'Import failed',
          detail,
        });
      }
    } finally {
      abortRef.current = null;
      setIsWorking(false);
    }
  };

  const pending = pendingRush ?? pendingApkg;

  return (
    <div className="px-4 sm:px-6 py-6 max-w-4xl mx-auto space-y-5 pb-24">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight">Import</h1>
        <p className="text-sm" style={{ color: 'var(--rush-on-muted)' }}>
          Restore complete .rush backups (with SHA-256 verification) or import .apkg packages.
        </p>
      </div>

      {/* Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          const file = e.dataTransfer.files?.[0];
          if (file) inspectUploadedFile(file);
        }}
        className="rounded-2xl p-8 text-center border-2 border-dashed transition-colors rush-card space-y-4"
        style={{
          borderColor: isDragging ? 'var(--rush-primary)' : 'var(--rush-border-strong)',
        }}
      >
        <div className="flex justify-center">
          <RushExportIconBadge size={44} variant="rush" label="RUSH archive import icon" />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-semibold">Select a .rush or .apkg archive</h2>
          <p className="text-xs max-w-md mx-auto" style={{ color: 'var(--rush-on-muted)' }}>
            RUSH validates format version, manifest structure, payload checksum, and every embedded PDF, DOC, DOCX, or image attachment before restoring.
          </p>
        </div>
        <button
          type="button"
          disabled={isWorking}
          onClick={() => fileInputRef.current?.click()}
          className="min-h-[44px] inline-flex items-center gap-2 px-5 rounded-xl text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
          style={{
            backgroundColor: 'var(--rush-primary)',
            color: 'var(--rush-on-primary)',
          }}
        >
          <Upload className="w-4 h-4" />
          <span>
            {isWorking
              ? `${PHASE_LABELS[progress.phase]} (${progress.percent}%)...`
              : 'Choose File'}
          </span>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".rush,.apkg,.rushfile,.apkj"
          data-testid="import-file-input"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) inspectUploadedFile(file);
          }}
          className="hidden"
        />
      </div>

      {/* Live 0-100% progress banner */}
      <TransferProgressCard
        progress={progress}
        onCancel={isWorking ? handleCancelImport : undefined}
        onDismiss={
          !isWorking
            ? () => setProgress({ phase: 'IDLE', percent: 0, detail: '' })
            : undefined
        }
      />

      {/* Validation error */}
      {error && (
        <div
          role="alert"
          data-testid="import-error-banner"
          className="rounded-2xl p-4 flex items-start justify-between gap-3 bg-red-500/10 border border-red-500/30"
        >
          <div className="flex items-start gap-3 min-w-0">
            <AlertCircle className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <h3 className="text-sm font-semibold text-red-600 dark:text-red-400">{error.title}</h3>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--rush-on-surface)' }}>
                {error.detail}
              </p>
            </div>
          </div>
          {lastFile && !isWorking && (
            <button
              type="button"
              data-testid="import-retry-button"
              onClick={() => {
                if (pending) {
                  handleConfirmImport();
                } else {
                  inspectUploadedFile(lastFile);
                }
              }}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0 border hover:opacity-85"
              style={{
                borderColor: 'var(--rush-border)',
                backgroundColor: 'var(--rush-surface)',
              }}
            >
              Retry
            </button>
          )}
        </div>
      )}

      {/* Import summary */}
      {summary && (
        <div
          data-testid="import-summary-banner"
          className="rounded-2xl p-5 space-y-2 bg-emerald-500/10 border border-emerald-500/30"
        >
          <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-semibold text-sm">
            <CheckCircle2 className="w-5 h-5" />
            <span>Import Complete</span>
          </div>
          <p className="text-xs tabular-nums" style={{ color: 'var(--rush-on-surface)' }}>
            Added {summary.decksAdded} deck(s), {summary.cardsAdded} card(s), {summary.categoriesAdded} category(s), {summary.notesAdded} note(s), and restored {summary.attachmentsRestored} file(s).
            {(summary.decksSkipped > 0 || summary.cardsSkipped > 0 || summary.notesSkipped > 0) &&
              ` Skipped ${summary.decksSkipped} duplicate deck(s), ${summary.cardsSkipped} card(s), ${summary.notesSkipped} note(s).`}
          </p>
        </div>
      )}

      {/* Preview / Confirm Import Panel */}
      {pending && (
        <section className="rounded-2xl p-5 rush-card space-y-4" data-testid="import-preview-card">
          <div className="flex items-center gap-3">
            <RushExportIconBadge
              size={34}
              variant={pendingRush ? 'rush' : 'apkg'}
              label="Archive verified icon"
            />
            <div>
              <h2 className="text-base font-bold">
                {pendingRush
                  ? `Verified .rush Backup (v${pendingRush.manifest.formatVersion})`
                  : 'APKG Package Ready to Import'}
              </h2>
              <p className="text-xs tabular-nums" style={{ color: 'var(--rush-on-muted)' }}>
                {pending.payload.decks.length} decks · {pending.payload.cards.length} cards · {pending.payload.categories.length} categories · {pending.payload.deckNotes.length} notes · {pending.attachments.size} attachments
              </p>
            </div>
          </div>

          {pendingRush && (
            <div className="text-xs tabular-nums p-3 rounded-xl space-y-1" style={{ backgroundColor: 'var(--rush-surface-2)' }}>
              <div>
                Card types: {pendingRush.manifest.cardTypeBreakdown?.basic ?? 0} Basic · {pendingRush.manifest.cardTypeBreakdown?.cloze ?? 0} Cloze · {pendingRush.manifest.cardTypeBreakdown?.multipleChoice ?? 0} Multiple Choice · Integrity SHA-256 verified
              </div>
              {((pendingRush.manifest.classifiedDeckCount ?? 0) > 0 ||
                (pendingRush.manifest.programCount ?? 0) > 0 ||
                (pendingRush.manifest.courseCount ?? 0) > 0 ||
                (pendingRush.manifest.topicCount ?? 0) > 0) && (
                <div style={{ color: 'var(--rush-on-muted)' }}>
                  Hierarchical categorization preserved: {pendingRush.manifest.classifiedDeckCount ?? 0} classified deck(s)
                  {(pendingRush.manifest.manualOverrideCount ?? 0) > 0
                    ? ` · ${pendingRush.manifest.manualOverrideCount} manual override(s)`
                    : ''}
                  {' · '}
                  {pendingRush.manifest.programCount ?? 0} Program(s) · {pendingRush.manifest.courseCount ?? 0} Course(s) · {pendingRush.manifest.topicCount ?? 0} Topic(s)
                </div>
              )}
            </div>
          )}

          {pendingApkg && pendingApkg.hasCategorizationMetadata && (
            <label className="flex items-center gap-2.5 text-sm cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeCategorization}
                onChange={(e) => setIncludeCategorization(e.target.checked)}
                className="w-4 h-4 accent-current"
              />
              <span>Include RUSH Categorization ({pendingApkg.categoryCount} categories detected)</span>
            </label>
          )}

          <div className="space-y-2">
            <div className="text-xs font-semibold" style={{ color: 'var(--rush-on-muted)' }}>
              Duplicate Handling
            </div>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { id: 'SKIP', label: 'Skip Duplicates' },
                  { id: 'MERGE', label: 'Merge / Update' },
                  { id: 'KEEP_BOTH', label: 'Keep Both' },
                ] as { id: DuplicateStrategy; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setStrategy(opt.id)}
                  className="min-h-[38px] px-3.5 rounded-xl text-xs font-medium border"
                  style={{
                    backgroundColor: strategy === opt.id ? 'var(--rush-primary-container)' : 'transparent',
                    color: strategy === opt.id ? 'var(--rush-on-primary-container)' : 'var(--rush-on-surface)',
                    borderColor: strategy === opt.id ? 'var(--rush-primary)' : 'var(--rush-border)',
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setPendingRush(null);
                setPendingApkg(null);
              }}
              className="px-4 py-2 rounded-xl text-sm font-medium"
              style={{ backgroundColor: 'var(--rush-surface-2)' }}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isWorking}
              onClick={handleConfirmImport}
              data-testid="confirm-import-button"
              className="px-5 py-2 rounded-xl text-sm font-semibold disabled:opacity-50"
              style={{ backgroundColor: 'var(--rush-primary)', color: 'var(--rush-on-primary)' }}
            >
              {isWorking ? 'Restoring...' : 'Import Archive'}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
