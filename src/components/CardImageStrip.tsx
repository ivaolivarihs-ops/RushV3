import React, { useEffect, useMemo, useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import type { CardImageEntity } from '../types/rush';
import { getAttachmentObjectUrl } from '../utils/storage';

interface CardImageStripProps {
  images: readonly CardImageEntity[];
  compact?: boolean;
  testId?: string;
}

export function CardImageStrip({ images, compact = false, testId }: CardImageStripProps) {
  const sorted = useMemo(
    () =>
      [...images].sort(
        (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || (a.createdAt ?? 0) - (b.createdAt ?? 0),
      ),
    [images],
  );
  const [urlsById, setUrlsById] = useState<Record<string, string | null>>({});

  useEffect(() => {
    if (sorted.length === 0) return;
    let cancelled = false;
    void Promise.all(
      sorted.map(async (img) => {
        try {
          const url = await getAttachmentObjectUrl(img.fileName);
          return [img.id, url] as const;
        } catch {
          return [img.id, null] as const;
        }
      }),
    ).then((entries) => {
      if (cancelled) return;
      const next: Record<string, string | null> = {};
      for (const [id, url] of entries) {
        next[id] = url;
      }
      setUrlsById(next);
    });
    return () => {
      cancelled = true;
    };
  }, [sorted]);

  if (sorted.length === 0) return null;

  return (
    <div
      data-testid={testId}
      className={compact ? 'flex flex-wrap gap-2 pt-2' : 'grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1'}
    >
      {sorted.map((img) => {
        const resolved = urlsById[img.id];
        if (resolved) {
          return (
            <figure
              key={img.id}
              className={
                compact
                  ? 'overflow-hidden rounded-xl border bg-black/5'
                  : 'overflow-hidden rounded-2xl border bg-black/5 flex items-center justify-center'
              }
              style={{ borderColor: 'var(--rush-border)' }}
            >
              <img
                src={resolved}
                alt={`Card ${img.side.toLowerCase()} illustration`}
                loading="lazy"
                className={
                  compact
                    ? 'h-16 w-24 object-cover block'
                    : 'max-h-72 w-full object-contain block'
                }
              />
            </figure>
          );
        }
        return (
          <div
            key={img.id}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs"
            style={{
              borderColor: 'var(--rush-border)',
              backgroundColor: 'var(--rush-surface-2)',
              color: 'var(--rush-on-muted)',
            }}
          >
            <ImageIcon className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate max-w-[180px]">{img.fileName}</span>
          </div>
        );
      })}
    </div>
  );
}
