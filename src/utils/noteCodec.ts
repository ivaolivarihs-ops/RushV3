import JSZip from 'jszip';
import type {
  AnswerProvenance,
  CardEntity,
  CardType,
  CardTypeMetadata,
  DeckNoteEntity,
  McqChoice,
  McqStudentEvidence,
  NoteBlock,
  NoteBlockType,
  NoteRichDocument,
  NoteTextAlign,
} from '../types/rush';
import { createUuid, sha256Hex, syncFingerprint } from './sha256';
import {
  ensureStableChoices,
  resolveAnswerProvenance,
  resolveEffectiveMultiSelect,
} from './mcqAdaptive';

export function createNoteBlock(partial: Partial<NoteBlock> = {}): NoteBlock {
  return {
    id: partial.id || createUuid(),
    type: partial.type ?? 'PARAGRAPH',
    text: partial.text ?? '',
    headingLevel: Math.min(3, Math.max(1, partial.headingLevel ?? 1)),
    align: partial.align ?? 'LEFT',
    tableRows: partial.tableRows ?? [],
    tableColumnWidthsDp: partial.tableColumnWidthsDp ?? [],
    displayWidthFraction:
      typeof partial.displayWidthFraction === 'number' && Number.isFinite(partial.displayWidthFraction)
        ? Math.min(1, Math.max(0.28, partial.displayWidthFraction))
        : 1.0,
    attachmentFileName: partial.attachmentFileName ?? null,
    attachmentDisplayName: partial.attachmentDisplayName ?? null,
    attachmentMimeType: partial.attachmentMimeType ?? null,
    attachmentSizeBytes: Math.max(0, partial.attachmentSizeBytes ?? 0),
    attachmentSha256: partial.attachmentSha256 ?? null,
    imageWidth: Math.max(0, partial.imageWidth ?? 0),
    imageHeight: Math.max(0, partial.imageHeight ?? 0),
  };
}

export function emptyNoteDocument(): NoteRichDocument {
  return {
    version: 1,
    blocks: [createNoteBlock({ type: 'PARAGRAPH', text: '' })],
  };
}

export function sanitizeNoteDocument(doc: NoteRichDocument): NoteRichDocument {
  if (!doc || !Array.isArray(doc.blocks) || doc.blocks.length === 0) {
    return emptyNoteDocument();
  }
  const seen = new Set<string>();
  const sanitized: NoteBlock[] = doc.blocks.map((raw) => {
    const trimmed = (raw.id ?? '').trim();
    let id = trimmed;
    if (!id || seen.has(id)) {
      id = createUuid();
      while (seen.has(id)) id = createUuid();
    }
    seen.add(id);

    let tableRows = Array.isArray(raw.tableRows) ? raw.tableRows : [];
    if (raw.type === 'TABLE') {
      if (tableRows.length === 0) {
        tableRows = [
          ['Column 1', 'Column 2'],
          ['', ''],
        ];
      } else {
        const colCount = Math.max(1, ...tableRows.map((r) => (Array.isArray(r) ? r.length : 0)));
        tableRows = tableRows.map((row) => {
          const safe = Array.isArray(row) ? row.map((c) => String(c ?? '')) : [];
          if (safe.length < colCount) {
            return [...safe, ...Array(colCount - safe.length).fill('')];
          }
          return safe.slice(0, colCount);
        });
      }
    }

    const colWidths = Array.isArray(raw.tableColumnWidthsDp)
      ? raw.tableColumnWidthsDp.map((w) =>
          typeof w === 'number' && Number.isFinite(w) && w > 0 ? Math.min(360, Math.max(68, w)) : 132,
        )
      : [];

    const align: NoteTextAlign =
      raw.align === 'CENTER' || raw.align === 'RIGHT' ? raw.align : 'LEFT';

    const type: NoteBlockType = [
      'HEADING',
      'PARAGRAPH',
      'BULLET_LIST',
      'NUMBERED_LIST',
      'BLOCKQUOTE',
      'CODE_BLOCK',
      'DIVIDER',
      'TABLE',
      'IMAGE',
      'DOCUMENT',
    ].includes(raw.type)
      ? raw.type
      : 'PARAGRAPH';

    return createNoteBlock({
      ...raw,
      id,
      type,
      align,
      tableRows,
      tableColumnWidthsDp: colWidths,
    });
  });

  return {
    version: Math.max(1, doc.version || 1),
    blocks: sanitized,
  };
}

export function decodeNoteDocument(rawJson: string | null | undefined): NoteRichDocument {
  if (!rawJson || !rawJson.trim()) return emptyNoteDocument();
  try {
    const parsed = JSON.parse(rawJson) as NoteRichDocument;
    if (parsed && Array.isArray(parsed.blocks)) {
      return sanitizeNoteDocument(parsed);
    }
  } catch {
    // Fall through to plain text wrapper
  }
  return {
    version: 1,
    blocks: [createNoteBlock({ type: 'PARAGRAPH', text: rawJson })],
  };
}

export function encodeNoteDocument(doc: NoteRichDocument): string {
  return JSON.stringify(sanitizeNoteDocument(doc));
}

export function flattenNoteBlocks(doc: NoteRichDocument, maxDepth = 4): NoteBlock[] {
  const out: NoteBlock[] = [];
  const walk = (current: NoteRichDocument, depth: number) => {
    for (const block of current.blocks) {
      out.push(block);
      const trimmed = block.text.trim();
      if (
        depth < maxDepth &&
        block.type === 'DOCUMENT' &&
        trimmed.startsWith('{') &&
        trimmed.includes('"blocks"')
      ) {
        try {
          const nested = JSON.parse(trimmed) as NoteRichDocument;
          if (nested && Array.isArray(nested.blocks)) {
            walk(sanitizeNoteDocument(nested), depth + 1);
          }
        } catch {
          // Ignore invalid nested JSON
        }
      }
    }
  };
  walk(doc, 0);
  return out;
}

export function extractAttachmentFileNames(doc: NoteRichDocument): string[] {
  const names = new Set<string>();
  for (const block of flattenNoteBlocks(doc)) {
    const name = block.attachmentFileName?.trim();
    if (name) names.add(name);
  }
  return Array.from(names);
}

export function buildPlainTextPreview(doc: NoteRichDocument, maxLength = 320): string {
  const parts: string[] = [];
  for (const block of flattenNoteBlocks(doc)) {
    if (block.type === 'TABLE') {
      for (const row of block.tableRows) {
        const line = row.map((c) => c.trim()).join(' | ').trim();
        if (line) parts.push(line);
      }
    } else if (block.type === 'IMAGE') {
      const cap = block.text.trim() || block.attachmentDisplayName || '';
      if (cap) parts.push(cap);
    } else if (block.type === 'DIVIDER') {
      continue;
    } else if (block.type === 'DOCUMENT') {
      const name = block.attachmentDisplayName?.trim() || '';
      if (name) parts.push(name);
      const embedded = block.text.trim().startsWith('{') && block.text.includes('"blocks"');
      if (block.text.trim() && !embedded) parts.push(block.text.trim());
    } else if (block.text.trim()) {
      parts.push(block.text.trim());
    }
  }
  const cleaned = parts
    .join('\n')
    .replace(/\*\*\*(.+?)\*\*\*/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/(?<!\*)\*([^\s*](?:[^*\n]*?[^\s*])?)\*(?!\*)/g, '$1')
    .trim();
  return cleaned.length <= maxLength ? cleaned : `${cleaned.slice(0, maxLength).trimEnd()}...`;
}

export function canonicalNoteHashInput(title: string, doc: NoteRichDocument): string {
  const safe = sanitizeNoteDocument(doc);
  let out = `${title.trim().toLowerCase()}\u001e`;
  for (const b of safe.blocks) {
    out += `${b.type}|${b.headingLevel}|${b.align}|${b.text.trim()}|`;
    for (const r of b.tableRows) {
      out += `${r.map((c) => c.trim()).join('\u001f')};`;
    }
    out += `|${b.attachmentSha256 || b.attachmentFileName || ''}|${b.attachmentDisplayName || ''}\n`;
  }
  return out;
}

export async function computeNoteContentHash(title: string, doc: NoteRichDocument): Promise<string> {
  return sha256Hex(canonicalNoteHashInput(title, doc));
}

export function computeNoteContentHashSync(title: string, doc: NoteRichDocument): string {
  return syncFingerprint(canonicalNoteHashInput(title, doc));
}

/**
 * Returns the primary DOCUMENT block if a DeckNote represents an uploaded PDF/DOC/DOCX file
 * that should open directly inside the in-app RUSH Document Viewer on a single tap.
 */
export function getDirectDocumentBlock(note: DeckNoteEntity): NoteBlock | null {
  const doc = decodeNoteDocument(note.contentJson);
  const firstDoc = doc.blocks.find((b) => b.type === 'DOCUMENT' && !!b.attachmentFileName);
  if (!firstDoc) return null;
  const nonDocSubstantialBlocks = doc.blocks.filter(
    (b) => b.id !== firstDoc.id && b.type !== 'DOCUMENT',
  );
  // Treat as direct-opening uploaded document when the note is primarily a document upload
  // (no separate hand-authored note blocks beyond the uploaded document itself).
  const isDocFile = isSupportedDocumentFile(
    firstDoc.attachmentDisplayName || firstDoc.attachmentFileName || '',
    firstDoc.attachmentMimeType || '',
  );
  if (!isDocFile) return null;
  if (nonDocSubstantialBlocks.length === 0) return firstDoc;
  // Also allow direct open if the note only contains empty paragraph placeholders
  const hasRealText = nonDocSubstantialBlocks.some((b) => b.text.trim().length > 0 || b.type === 'TABLE' || b.type === 'IMAGE');
  return hasRealText ? null : firstDoc;
}

export function isSupportedDocumentFile(fileName: string, mimeType = ''): boolean {
  const lower = fileName.toLowerCase();
  const mime = mimeType.toLowerCase();
  return (
    lower.endsWith('.pdf') ||
    lower.endsWith('.doc') ||
    lower.endsWith('.docx') ||
    mime.includes('pdf') ||
    mime.includes('msword') ||
    mime.includes('wordprocessingml')
  );
}

export function getDocumentKind(fileName: string, mimeType = ''): 'PDF' | 'DOCX' | 'DOC' | 'FILE' {
  const lower = fileName.toLowerCase();
  const mime = mimeType.toLowerCase();
  if (lower.endsWith('.pdf') || mime.includes('pdf')) return 'PDF';
  if (lower.endsWith('.docx') || mime.includes('wordprocessingml')) return 'DOCX';
  if (lower.endsWith('.doc') || mime.includes('msword')) return 'DOC';
  return 'FILE';
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Lightweight browser & Node DOCX parser using JSZip + XML token extraction.
 * Preserves headings, paragraphs, bold/italic markers, bullet lists, and tables
 * without loading heavy third-party DOM/Word libraries (4GB RAM safe).
 */
export async function parseDocxArrayBufferToBlocks(buffer: ArrayBuffer | Uint8Array): Promise<NoteBlock[]> {
  const zip = await JSZip.loadAsync(buffer);
  const xmlEntry = zip.file('word/document.xml');
  if (!xmlEntry) {
    throw new Error('Invalid DOCX archive: missing word/document.xml');
  }
  const xml = await xmlEntry.async('text');
  return parseWordDocumentXml(xml);
}

export function parseWordDocumentXml(xml: string): NoteBlock[] {
  const blocks: NoteBlock[] = [];
  // Extract top-level tables and paragraphs in document order
  const bodyMatch = xml.match(/<w:body[^>]*>([\s\S]*?)<\/w:body>/i);
  const body = bodyMatch ? bodyMatch[1] : xml;

  const decodeEntities = (s: string) =>
    s
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'");

  const extractParagraphText = (pXml: string): string => {
    const runs = pXml.match(/<w:r[\s>][\s\S]*?<\/w:r>/g) ?? [];
    if (runs.length === 0) {
      const texts = pXml.match(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g) ?? [];
      return texts.map((t) => decodeEntities(t.replace(/<[^>]+>/g, ''))).join('');
    }
    return runs
      .map((run) => {
        const isBold = /<w:b(?:\s+w:val="(?:true|1)")?\s*\/>/i.test(run);
        const isItalic = /<w:i(?:\s+w:val="(?:true|1)")?\s*\/>/i.test(run);
        const isUnderline = /<w:u\s+w:val="(?!none)[^"]+"/i.test(run);
        const tMatches = run.match(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g) ?? [];
        const raw = tMatches.map((t) => decodeEntities(t.replace(/<[^>]+>/g, ''))).join('');
        if (!raw) return '';
        let styled = raw;
        if (raw.trim()) {
          if (isBold && isItalic) styled = `***${raw.trim()}***`;
          else if (isBold) styled = `**${raw.trim()}**`;
          else if (isItalic) styled = `*${raw.trim()}*`;
          if (isUnderline) styled = `__${styled}__`;
          const lead = raw.match(/^\s*/)?.[0] ?? '';
          const trail = raw.match(/\s*$/)?.[0] ?? '';
          styled = `${lead}${styled}${trail}`;
        }
        return styled;
      })
      .join('');
  };

  const tokenRegex = /<w:tbl[\s>][\s\S]*?<\/w:tbl>|<w:p[\s>][\s\S]*?<\/w:p>/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(body)) !== null) {
    const chunk = match[0];
    if (chunk.startsWith('<w:tbl')) {
      const rows = chunk.match(/<w:tr[\s>][\s\S]*?<\/w:tr>/g) ?? [];
      const tableRows: string[][] = [];
      for (const row of rows) {
        const cells = row.match(/<w:tc[\s>][\s\S]*?<\/w:tc>/g) ?? [];
        const parsedCells = cells.map((cell) => {
          const ps = cell.match(/<w:p[\s>][\s\S]*?<\/w:p>/g) ?? [];
          return ps
            .map((p) => extractParagraphText(p).replace(/\*\*|__|[*]/g, '').trim())
            .filter(Boolean)
            .join(' ');
        });
        if (parsedCells.length > 0) tableRows.push(parsedCells);
      }
      if (tableRows.length > 0) {
        blocks.push(createNoteBlock({ type: 'TABLE', tableRows }));
      }
    } else {
      const text = extractParagraphText(chunk).trim();
      if (!text) continue;
      const headingMatch = chunk.match(/<w:pStyle\s+w:val="Heading([1-3])"/i);
      const isTitle = /<w:pStyle\s+w:val="Title"/i.test(chunk);
      const isList = /<w:numPr[\s>]/i.test(chunk);
      const alignMatch = chunk.match(/<w:jc\s+w:val="(center|right)"/i);
      const align: NoteTextAlign =
        alignMatch?.[1]?.toLowerCase() === 'center'
          ? 'CENTER'
          : alignMatch?.[1]?.toLowerCase() === 'right'
            ? 'RIGHT'
            : 'LEFT';

      if (isTitle) {
        blocks.push(createNoteBlock({ type: 'HEADING', headingLevel: 1, text, align }));
      } else if (headingMatch) {
        blocks.push(
          createNoteBlock({
            type: 'HEADING',
            headingLevel: parseInt(headingMatch[1], 10),
            text,
            align,
          }),
        );
      } else if (isList) {
        blocks.push(createNoteBlock({ type: 'BULLET_LIST', text, align }));
      } else {
        blocks.push(createNoteBlock({ type: 'PARAGRAPH', text, align }));
      }
    }
  }
  return blocks;
}

/**
 * Extracts readable ASCII and UTF-16LE text runs from legacy binary `.doc` files without loading Office runtimes.
 */
export function extractLegacyDocBlocks(bytes: Uint8Array): NoteBlock[] {
  const maxScan = Math.min(bytes.length, 4_000_000);
  const candidates: string[] = [];

  const isValidRun = (line: string) => {
    if (line.length < 4) return false;
    const letters = (line.match(/[A-Za-z0-9]/g) ?? []).length;
    if (letters < 3) return false;
    return letters / line.length >= 0.60 && !/^[A-Z0-9_]{20,}$/.test(line);
  };

  // 1. ASCII printable runs
  let asciiBuf = '';
  for (let i = 0; i < maxScan; i++) {
    const b = bytes[i];
    if (b === 10 || b === 13 || b === 9 || (b >= 32 && b <= 126)) {
      asciiBuf += String.fromCharCode(b);
    } else if (asciiBuf) {
      for (const part of asciiBuf.split(/\r?\n+/)) {
        const cleaned = part.replace(/\s+/g, ' ').trim();
        if (isValidRun(cleaned)) candidates.push(cleaned);
      }
      asciiBuf = '';
    }
  }
  if (asciiBuf) {
    for (const part of asciiBuf.split(/\r?\n+/)) {
      const cleaned = part.replace(/\s+/g, ' ').trim();
      if (isValidRun(cleaned)) candidates.push(cleaned);
    }
  }

  // 2. UTF-16LE printable ASCII runs (used by Word 97-2003 binary .doc files)
  let utf16Buf = '';
  let idx = 0;
  while (idx + 1 < maxScan) {
    const lo = bytes[idx];
    const hi = bytes[idx + 1];
    if (hi === 0 && (lo === 10 || lo === 13 || lo === 9 || (lo >= 32 && lo <= 126))) {
      utf16Buf += String.fromCharCode(lo);
      idx += 2;
    } else {
      if (utf16Buf) {
        for (const part of utf16Buf.split(/\r?\n+/)) {
          const cleaned = part.replace(/\s+/g, ' ').trim();
          if (cleaned.length >= 4 && isValidRun(cleaned)) candidates.push(cleaned);
        }
        utf16Buf = '';
      }
      idx += hi === 0 ? 2 : 1;
    }
  }
  if (utf16Buf) {
    for (const part of utf16Buf.split(/\r?\n+/)) {
      const cleaned = part.replace(/\s+/g, ' ').trim();
      if (cleaned.length >= 4 && isValidRun(cleaned)) candidates.push(cleaned);
    }
  }

  const noiseRe =
    /^(Root Entry|WordDocument|SummaryInformation|DocumentSummaryInformation|CompObj|ObjInfo|Microsoft|Times New Roman|Normal\.dot)/i;
  const filtered: string[] = [];
  for (const line of candidates) {
    if (noiseRe.test(line)) continue;
    if (/microsoft/i.test(line) && /word/i.test(line)) continue;
    if (filtered[filtered.length - 1] === line) continue;
    filtered.push(line);
    if (filtered.length >= 2_000) break;
  }
  if (filtered.length === 0) return [];
  return filtered.map((line, i) =>
    createNoteBlock({
      type: i === 0 && line.length < 80 ? 'HEADING' : 'PARAGRAPH',
      headingLevel: 2,
      text: line,
    }),
  );
}

function unescapePdfLiteral(s: string): string {
  return s
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\b/g, '\b')
    .replace(/\\f/g, '\f')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\')
    .replace(/\\\r?\n/g, '')
    .replace(/\\([0-7]{1,3})/g, (_, oct: string) => String.fromCharCode(parseInt(oct, 8)));
}

function decodePdfHexString(hexRaw: string): string {
  const clean = hexRaw.replace(/\s+/g, '');
  if (!clean) return '';
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  const out = new Uint8Array(padded.length / 2);
  for (let i = 0; i < out.length; i++) {
    const val = parseInt(padded.slice(i * 2, i * 2 + 2), 16);
    if (!Number.isFinite(val)) return '';
    out[i] = val;
  }
  if (out.length >= 2 && out[0] === 0xfe && out[1] === 0xff) {
    let text = '';
    for (let i = 2; i + 1 < out.length; i += 2) {
      text += String.fromCharCode((out[i] << 8) | out[i + 1]);
    }
    return text;
  }
  return new TextDecoder('latin1').decode(out);
}

function extractPdfLinesFromStreamText(raw: string, out: string[], maxLines: number): void {
  const blockRegex = /\(((?:\\.|[^\\()])+)\)\s*Tj|<([0-9A-Fa-f\s]+)>\s*Tj|\[((?:[^\]]*?))\]\s*TJ/g;
  const itemRegex = /\(((?:\\.|[^\\()])*)\)|<([0-9A-Fa-f\s]*)>|(-?\d+(?:\.\d+)?)/g;
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(raw)) !== null) {
    if (out.length >= maxLines) return;
    let text = '';
    if (match[1] !== undefined) {
      text = unescapePdfLiteral(match[1]);
    } else if (match[2] !== undefined) {
      text = decodePdfHexString(match[2]);
    } else if (match[3] !== undefined) {
      const parts: string[] = [];
      itemRegex.lastIndex = 0;
      let im: RegExpExecArray | null;
      while ((im = itemRegex.exec(match[3])) !== null) {
        if (im[1] !== undefined) {
          parts.push(unescapePdfLiteral(im[1]));
        } else if (im[2] !== undefined) {
          parts.push(decodePdfHexString(im[2]));
        } else if (im[3] !== undefined) {
          const adjust = Number(im[3]);
          const prev = parts[parts.length - 1] ?? '';
          if (Number.isFinite(adjust) && adjust <= -120 && prev && !/\s$/.test(prev)) {
            parts.push(' ');
          }
        }
      }
      text = parts.join('');
    }
    const cleaned = text.replace(/\s+/g, ' ').trim();
    if (cleaned.length >= 2) {
      out.push(cleaned);
    }
  }
}

function linesToPdfBlocks(lines: string[], maxBlocks = 5_000): NoteBlock[] {
  const filtered: string[] = [];
  for (const line of lines) {
    if (line.length < 2) continue;
    // Skip pure binary-looking noise
    const readable = (line.match(/[\x20-\x7E]/g) ?? []).length;
    if (readable / line.length < 0.70) continue;
    if (filtered[filtered.length - 1] === line) continue;
    filtered.push(line);
    if (filtered.length >= maxBlocks) break;
  }
  return filtered.map((line, idx) =>
    createNoteBlock({
      type: idx === 0 && line.length < 90 ? 'HEADING' : 'PARAGRAPH',
      headingLevel: idx === 0 ? 1 : 2,
      text: line,
    }),
  );
}

/**
 * Synchronously extracts readable text runs from uncompressed PDF content streams.
 * Preserves kerning word boundaries (`<= -120` in `TJ` arrays) and hex/UTF-16BE strings.
 */
export function extractPdfTextBlocks(bytes: Uint8Array): NoteBlock[] {
  const decoder = new TextDecoder('latin1');
  const raw = decoder.decode(bytes.subarray(0, Math.min(bytes.length, 4_000_000)));
  const lines: string[] = [];
  extractPdfLinesFromStreamText(raw, lines, 5_000);
  return linesToPdfBlocks(lines);
}

async function inflatePdfStream(
  slice: Uint8Array,
  format: 'deflate' | 'deflate-raw',
  maxOutputBytes = 2_000_000,
): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const ds = new DecompressionStream(format);
    const writer = ds.writable.getWriter();
    writer.write(slice as BufferSource).catch(() => {});
    writer.close().catch(() => {});
    const reader = ds.readable.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (total < maxOutputBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value && value.length > 0) {
        const remaining = maxOutputBytes - total;
        const chunk = value.length > remaining ? value.subarray(0, remaining) : value;
        chunks.push(chunk);
        total += chunk.length;
      }
    }
    if (total === 0) return null;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * Extracts text blocks from both uncompressed and `/FlateDecode` zlib-compressed PDF streams
 * using native Web/Node `DecompressionStream` (no heavy third-party PDF runtime required).
 */
export async function extractPdfTextBlocksAsync(bytes: Uint8Array): Promise<NoteBlock[]> {
  const maxBytes = Math.min(bytes.length, 16_000_000);
  const view = bytes.length > maxBytes ? bytes.subarray(0, maxBytes) : bytes;
  const decoder = new TextDecoder('latin1');
  const raw = decoder.decode(view);
  const lines: string[] = [];
  const maxLines = 5_000;

  // 1. Scan uncompressed operators directly
  extractPdfLinesFromStreamText(raw, lines, maxLines);

  // 2. Scan and decompress /FlateDecode streams
  let pos = 0;
  while (pos < raw.length && lines.length < maxLines) {
    const streamKw = raw.indexOf('stream', pos);
    if (streamKw < 0) break;
    const header = raw.slice(Math.max(0, streamKw - 256), streamKw);
    let dataStart = -1;
    if (raw.startsWith('\r\n', streamKw + 6)) dataStart = streamKw + 8;
    else if (raw.startsWith('\n', streamKw + 6) || raw.startsWith('\r', streamKw + 6)) dataStart = streamKw + 7;
    else {
      pos = streamKw + 6;
      continue;
    }
    const endKw = raw.indexOf('endstream', dataStart);
    if (endKw < 0) break;
    pos = endKw + 9;

    if (!/FlateDecode/i.test(header) && !header.includes('/Fl')) continue;
    let dataEnd = endKw;
    while (dataEnd > dataStart && (view[dataEnd - 1] === 10 || view[dataEnd - 1] === 13)) {
      dataEnd--;
    }
    if (dataEnd <= dataStart) continue;
    const slice = view.subarray(dataStart, dataEnd);
    const inflated =
      (await inflatePdfStream(slice, 'deflate')) ??
      (await inflatePdfStream(slice, 'deflate-raw'));
    if (!inflated) continue;
    const streamText = decoder.decode(inflated);
    if (streamText.includes('Tj') || streamText.includes('TJ')) {
      extractPdfLinesFromStreamText(streamText, lines, maxLines);
    }
  }

  return linesToPdfBlocks(lines);
}

/**
 * Parses `{{c1::answer::hint}}` cloze syntax into segments for interactive review.
 */
export interface ClozeSegment {
  text: string;
  isCloze: boolean;
  index?: number;
  hint?: string;
}

export function hasClozeSyntax(text: string): boolean {
  return /\{\{c\d+::[^}]+?\}\}/i.test(text);
}

export function parseClozeSegments(text: string): ClozeSegment[] {
  const regex = /\{\{c(\d+)::((?:(?!::|\}\})[\s\S])+?)(?:::([^}]+?))?\}\}/gi;
  const result: ClozeSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      result.push({ text: text.slice(lastIndex, match.index), isCloze: false });
    }
    result.push({
      text: match[2],
      isCloze: true,
      index: parseInt(match[1], 10),
      hint: match[3],
    });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    result.push({ text: text.slice(lastIndex), isCloze: false });
  }
  return result;
}

export function parseCardTypeMetadata(rawJson: string | null | undefined): CardTypeMetadata | null {
  if (!rawJson) return null;
  try {
    return JSON.parse(rawJson) as CardTypeMetadata;
  } catch {
    return null;
  }
}

const MCQ_LABELS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'] as const;

interface RawMcqMarker {
  label: string;
  rawLabel: string;
  delimiter: string;
  start: number;
  contentStart: number;
  atLineStart: boolean;
}

function isConsecutiveLabelsFromA(labels: readonly string[]): boolean {
  if (labels.length < 3 || labels.length > MCQ_LABELS.length) return false;
  for (let i = 0; i < labels.length; i++) {
    if (labels[i].trim().toUpperCase() !== MCQ_LABELS[i]) return false;
  }
  return true;
}

function cleanMcqChoiceText(raw: string): string {
  return raw
    .replace(/[ \t]*\n[ \t]*/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
    .replace(/[,;]+$/, '')
    .trim();
}

function buildValidatedRun(
  text: string,
  markers: readonly RawMcqMarker[],
): { question: string; choices: McqChoice[] } | null {
  if (markers.length < 3) return null;

  // Prefer line-start A anchors, then earliest A that yields the longest valid A..X run (>= 3).
  const candidateStarts: number[] = [];
  for (let i = 0; i < markers.length; i++) {
    if (markers[i].label === 'A') candidateStarts.push(i);
  }
  candidateStarts.sort((ia, ib) => {
    const lineDiff = Number(markers[ib].atLineStart) - Number(markers[ia].atLineStart);
    return lineDiff !== 0 ? lineDiff : ia - ib;
  });

  let bestResult: { question: string; choices: McqChoice[] } | null = null;
  let bestCount = 0;

  for (const startIdx of candidateStarts) {
    const slice = markers.slice(startIdx);
    const byLabel = new Map<string, McqChoice>();
    let valid = true;

    for (let i = 0; i < slice.length; i++) {
      const m = slice[i];
      if (byLabel.has(m.label)) break;
      const end = i + 1 < slice.length ? slice[i + 1].start : text.length;
      const choiceText = cleanMcqChoiceText(text.slice(m.contentStart, end));
      if (!choiceText || !/[A-Za-z0-9]/.test(choiceText)) {
        valid = false;
        break;
      }
      byLabel.set(m.label, { label: m.label, text: choiceText });
    }

    if (!valid || byLabel.size < 3) continue;
    const sortedLabels = Array.from(byLabel.keys()).sort(
      (a, b) => MCQ_LABELS.indexOf(a as (typeof MCQ_LABELS)[number]) - MCQ_LABELS.indexOf(b as (typeof MCQ_LABELS)[number]),
    );

    // Handle column-ordered layouts (e.g., a/d, b/e, c) by requiring consecutive A..X after sorting.
    if (!isConsecutiveLabelsFromA(sortedLabels)) continue;

    // Guard inline lowercase prose (e.g. "In section a. review... in section b. review... in section c. review...")
    const first = slice[0];
    if (!first.atLineStart && first.rawLabel === first.rawLabel.toLowerCase()) {
      const before = text.slice(0, first.start).trimEnd();
      if (/[a-z]$/.test(before)) continue;
    }

    if (sortedLabels.length > bestCount) {
      bestCount = sortedLabels.length;
      const stem = text.slice(0, first.start).trim();
      bestResult = {
        question: stem || text.trim(),
        choices: sortedLabels.map((lbl) => byLabel.get(lbl)!),
      };
    }
  }

  return bestResult;
}

function tryDelimitedMcq(text: string): { question: string; choices: McqChoice[] } | null {
  const regex = /([A-Ja-j])([.):])/g;
  const markers: RawMcqMarker[] = [];
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    const idx = match.index;
    const rawLabel = match[1];
    const delim = match[2];
    const prev = idx > 0 ? text[idx - 1] : '';
    const lineStart = idx === 0 || text.slice(text.lastIndexOf('\n', idx - 1) + 1, idx).trim().length === 0;

    // Must sit at start of text/line or follow whitespace (never inside words, URLs, or "(a)" prose).
    if (idx > 0 && !/\s/.test(prev)) continue;
    if (delim === ')' && prev === '(') continue;

    const afterIdx = idx + match[0].length;
    const after = text.slice(afterIdx);
    // Reject abbreviations like "a.m.", "p.m.", "e.g.", "i.e.", "b.i.d."
    if (delim === '.' && /^[A-Za-z]\./.test(after)) continue;
    // Require non-whitespace content to start after optional spaces (so "A.Sample" and "A. Sample" both pass)
    const wsLen = (after.match(/^[ \t]*/) ?? [''])[0].length;
    const restStart = afterIdx + wsLen;
    if (restStart >= text.length || text[restStart] === '\n') continue;

    markers.push({
      label: rawLabel.toUpperCase(),
      rawLabel,
      delimiter: delim,
      start: idx,
      contentStart: restStart,
      atLineStart: lineStart,
    });
  }

  return buildValidatedRun(text, markers);
}

function tryBareOrMultiColumnMcq(text: string): { question: string; choices: McqChoice[] } | null {
  const lines = text.split('\n');
  let offset = 0;
  let blockStartLine = -1;
  let blockStartOffset = 0;
  const markers: RawMcqMarker[] = [];
  let expectedCase: 'upper' | 'lower' | null = null;

  const flushBlock = (): { question: string; choices: McqChoice[] } | null => {
    if (markers.length < 3) return null;
    const res = buildValidatedRun(text, markers);
    if (res) {
      const stem = text.slice(0, blockStartOffset).trim();
      return { question: stem || text.trim(), choices: res.choices };
    }
    return null;
  };

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    if (line.trim().length === 0) {
      offset += line.length + 1;
      continue;
    }

    // Match line-start bare label "A text" / "a text" plus optional multi-column "  d text" / "\td text"
    const colMatches: RawMcqMarker[] = [];
    const colRegex = /(?:^|\t|[ \t]{2,})([A-Ja-j])[ \t]+(?=\S)/g;
    let m: RegExpExecArray | null;
    while ((m = colRegex.exec(line)) !== null) {
      const full = m[0];
      const labelPosInMatch = full.length - full.trimStart().length;
      const labelStartInLine = m.index + labelPosInMatch;
      const rawLabel = m[1];
      const contentStartInLine = m.index + full.length;
      colMatches.push({
        label: rawLabel.toUpperCase(),
        rawLabel,
        delimiter: '',
        start: offset + labelStartInLine,
        contentStart: offset + contentStartInLine,
        atLineStart: labelStartInLine === line.search(/\S/),
      });
    }

    if (colMatches.length > 0 && colMatches[0].atLineStart) {
      const firstIsUpper = colMatches[0].rawLabel === colMatches[0].rawLabel.toUpperCase();
      const lineConsistentCase = colMatches.every(
        (cm) => (cm.rawLabel === cm.rawLabel.toUpperCase()) === firstIsUpper,
      );
      const lineCase: 'upper' | 'lower' = firstIsUpper ? 'upper' : 'lower';

      if (lineConsistentCase) {
        if (markers.length === 0) {
          if (colMatches[0].label === 'A') {
            blockStartLine = li;
            blockStartOffset = offset;
            expectedCase = lineCase;
            markers.push(...colMatches);
          }
        } else if (expectedCase === lineCase) {
          markers.push(...colMatches);
        } else {
          const flushed = flushBlock();
          if (flushed) return flushed;
          markers.length = 0;
          expectedCase = null;
          if (colMatches[0].label === 'A') {
            blockStartLine = li;
            blockStartOffset = offset;
            expectedCase = lineCase;
            markers.push(...colMatches);
          }
        }
      } else if (markers.length > 0) {
        const flushed = flushBlock();
        if (flushed) return flushed;
        markers.length = 0;
        expectedCase = null;
      }
    } else if (markers.length > 0 && blockStartLine !== -1) {
      const flushed = flushBlock();
      if (flushed) return flushed;
      markers.length = 0;
      expectedCase = null;
      blockStartLine = -1;
    }

    offset += line.length + 1;
  }

  return flushBlock();
}

function tryCompactGluedMcq(text: string): { question: string; choices: McqChoice[] } | null {
  // Recognizes glued formats like:
  //   aSample choice / bSample choice / cSample choice
  //   ASample choice / BSample choice / CSample choice
  // Rejects ordinary words ("Apple/Banana/Cherry") and acronyms ("ARDS/BNP/COPD").
  const lines = text.split('\n');
  let offset = 0;
  let blockStartOffset = 0;
  const markers: RawMcqMarker[] = [];
  let expectedMode: 'lowerCamel' | 'upperCamel' | null = null;

  const flush = (): { question: string; choices: McqChoice[] } | null => {
    if (markers.length < 3) return null;
    const labels = markers.map((m) => m.label);
    if (!isConsecutiveLabelsFromA(labels)) return null;
    const choices: McqChoice[] = markers.map((m, i) => {
      const end = i + 1 < markers.length ? markers[i + 1].start : text.length;
      return { label: m.label, text: cleanMcqChoiceText(text.slice(m.contentStart, end)) };
    });
    if (choices.some((c) => !c.text)) return null;
    const stem = text.slice(0, blockStartOffset).trim();
    return { question: stem || text.trim(), choices };
  };

  for (const line of lines) {
    const trimmedStart = line.search(/\S/);
    if (trimmedStart === -1) {
      offset += line.length + 1;
      continue;
    }
    const content = line.slice(trimmedStart).trimEnd();
    const lowerCamel = content.match(/^([a-j])([A-Z][A-Za-z0-9].*)$/);
    const upperCamel = content.match(/^([A-J])([A-Z][a-z].*)$/);
    const matched = lowerCamel
      ? { mode: 'lowerCamel' as const, rawLabel: lowerCamel[1] }
      : upperCamel
        ? { mode: 'upperCamel' as const, rawLabel: upperCamel[1] }
        : null;

    if (matched) {
      const marker: RawMcqMarker = {
        label: matched.rawLabel.toUpperCase(),
        rawLabel: matched.rawLabel,
        delimiter: '',
        start: offset + trimmedStart,
        contentStart: offset + trimmedStart + 1,
        atLineStart: true,
      };
      if (markers.length === 0) {
        if (marker.label === 'A') {
          blockStartOffset = offset;
          expectedMode = matched.mode;
          markers.push(marker);
        }
      } else if (expectedMode === matched.mode && marker.label === MCQ_LABELS[markers.length]) {
        markers.push(marker);
      } else {
        const flushed = flush();
        if (flushed) return flushed;
        markers.length = 0;
        expectedMode = null;
        if (marker.label === 'A') {
          blockStartOffset = offset;
          expectedMode = matched.mode;
          markers.push(marker);
        }
      }
    } else if (markers.length > 0) {
      const flushed = flush();
      if (flushed) return flushed;
      markers.length = 0;
      expectedMode = null;
    }
    offset += line.length + 1;
  }

  return flush();
}

export function detectMcqChoicesFromFront(front: string): { question: string; choices: McqChoice[] } | null {
  const normalized = front.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!normalized.trim()) return null;
  return (
    tryDelimitedMcq(normalized) ??
    tryBareOrMultiColumnMcq(normalized) ??
    tryCompactGluedMcq(normalized)
  );
}

export function resolveEffectiveCardType(card: Pick<CardEntity, 'front' | 'cardType' | 'typeMetadataJson'>): CardType {
  const meta = parseCardTypeMetadata(card.typeMetadataJson);
  if (meta?.manualOverride) {
    return card.cardType;
  }
  if (card.cardType === 'MULTIPLE_CHOICE' || (meta?.mcq?.choices && meta.mcq.choices.length >= 2)) {
    return 'MULTIPLE_CHOICE';
  }
  if (card.cardType === 'CLOZE' || hasClozeSyntax(card.front)) {
    return 'CLOZE';
  }
  if (detectMcqChoicesFromFront(card.front)) {
    return 'MULTIPLE_CHOICE';
  }
  return 'BASIC';
}

function resolveCanonicalMcqCorrectLabel(
  mcq: Pick<NonNullable<CardTypeMetadata['mcq']>, 'correctLabel' | 'correctAnswer'> | null | undefined,
): string {
  if (!mcq) return '';
  const fromLabel = typeof mcq.correctLabel === 'string' ? mcq.correctLabel.trim().toUpperCase() : '';
  if (fromLabel) return fromLabel;
  const fromAnswer = typeof mcq.correctAnswer === 'string' ? mcq.correctAnswer.trim().toUpperCase() : '';
  if (fromAnswer) return fromAnswer;
  return '';
}

/**
 * Canonicalizes CardEntity.typeMetadataJson across Android (`correctAnswer`) and Web (`correctLabel`)
 * schemas while preserving all unknown properties and never fabricating missing answer keys.
 */
export function canonicalizeMcqTypeMetadataJson(
  rawJson: string | null | undefined,
  fallbackQuestion = '',
): string | null {
  if (!rawJson || !rawJson.trim()) return rawJson ?? null;
  try {
    const parsed = JSON.parse(rawJson) as CardTypeMetadata & Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || !parsed.mcq || typeof parsed.mcq !== 'object') {
      return rawJson;
    }
    const rawMcq = parsed.mcq;
    const canonicalCorrect = resolveCanonicalMcqCorrectLabel(rawMcq);
    const question = typeof rawMcq.question === 'string' ? rawMcq.question : fallbackQuestion;
    const nextMcq: NonNullable<CardTypeMetadata['mcq']> = {
      ...rawMcq,
      question,
      correctLabel: canonicalCorrect,
      correctAnswer: canonicalCorrect || (rawMcq.correctAnswer ?? null),
    };
    return JSON.stringify({
      ...parsed,
      mcq: nextMcq,
    });
  } catch {
    return rawJson;
  }
}

/**
 * Removes user-specific MCQ student judgment evidence (`mcq.studentEvidence`) for
 * `includeProgress = false` exports while preserving educational content, answer keys,
 * rationales, manualOverride, and any unknown fields.
 */
export function stripMcqStudentEvidence(rawJson: string | null | undefined): string | null {
  if (!rawJson || !rawJson.trim()) return rawJson ?? null;
  try {
    const parsed = JSON.parse(rawJson) as CardTypeMetadata & Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || !parsed.mcq || typeof parsed.mcq !== 'object') {
      return rawJson;
    }
    const { studentEvidence: _droppedEvidence, ...restMcq } = parsed.mcq;
    const canonicalCorrect = resolveCanonicalMcqCorrectLabel(restMcq);
    const normalizedMcq: NonNullable<CardTypeMetadata['mcq']> = {
      ...restMcq,
      question: typeof restMcq.question === 'string' ? restMcq.question : '',
      correctLabel: canonicalCorrect,
      correctAnswer: canonicalCorrect || (restMcq.correctAnswer ?? null),
    };
    const isMulti = resolveEffectiveMultiSelect(normalizedMcq.question ?? '', normalizedMcq);
    normalizedMcq.answerStatus = resolveAnswerProvenance(normalizedMcq, isMulti);
    return JSON.stringify({
      ...parsed,
      mcq: normalizedMcq,
    });
  } catch {
    return rawJson;
  }
}

export function resolveMcqMetadata(card: CardEntity): {
  question: string;
  choices: McqChoice[];
  correctLabel: string;
  correctAnswer?: string | null;
  rationale: string;
  isMultiSelect: boolean;
  multiSelectOverride: boolean | null;
  importedCorrectAnswer: string | null;
  importedCorrectLabels: string[];
  manuallyVerifiedLabels: string[];
  answerStatus: AnswerProvenance;
  studentEvidence?: McqStudentEvidence;
} | null {
  const effective = resolveEffectiveCardType(card);
  if (effective !== 'MULTIPLE_CHOICE') return null;

  const meta = parseCardTypeMetadata(card.typeMetadataJson);
  if (meta?.mcq && Array.isArray(meta.mcq.choices) && meta.mcq.choices.length >= 2) {
    const question = (typeof meta.mcq.question === 'string' && meta.mcq.question.trim())
      ? meta.mcq.question
      : card.front;
    const stableChoices = ensureStableChoices(meta.mcq.choices);
    const isMultiSelect = resolveEffectiveMultiSelect(question, meta.mcq);
    const canonicalCorrect = resolveCanonicalMcqCorrectLabel(meta.mcq);
    const importedCorrectAnswer =
      meta.mcq.importedCorrectAnswer !== undefined
        ? meta.mcq.importedCorrectAnswer
        : canonicalCorrect || null;
    const importedCorrectLabels = meta.mcq.importedCorrectLabels ?? [];
    const manuallyVerifiedLabels = meta.mcq.manuallyVerifiedLabels ?? [];
    const normalizedMcq: NonNullable<CardTypeMetadata['mcq']> = {
      ...meta.mcq,
      question,
      choices: stableChoices,
      correctLabel: canonicalCorrect,
      correctAnswer: canonicalCorrect || null,
      importedCorrectAnswer,
      importedCorrectLabels,
      manuallyVerifiedLabels,
      isMultiSelect,
    };
    return {
      question,
      choices: stableChoices,
      correctLabel: normalizedMcq.correctLabel,
      correctAnswer: normalizedMcq.correctAnswer,
      rationale: meta.mcq.rationale || '',
      isMultiSelect,
      multiSelectOverride: meta.mcq.multiSelectOverride ?? null,
      importedCorrectAnswer,
      importedCorrectLabels,
      manuallyVerifiedLabels,
      answerStatus: resolveAnswerProvenance(normalizedMcq, isMultiSelect),
      studentEvidence: meta.mcq.studentEvidence,
    };
  }

  const detected = detectMcqChoicesFromFront(card.front);
  if (!detected) return null;
  const stableChoices = ensureStableChoices(detected.choices);
  const backCleaned = card.back.trim().replace(/^(?:correct\s+answer|answer)\s*[:\-]\s*/i, '').trim();
  const firstLine = backCleaned.split(/\r?\n/)[0]?.trim() ?? '';
  const multiLabelMatch = firstLine.match(
    /^([A-J])(?:\s*(?:,|&|\band\b|\/)\s*([A-J]))+(?:[.):]|\s*$)/i,
  );
  const extractedLabels: string[] = multiLabelMatch
    ? Array.from(
        new Set(
          firstLine
            .replace(/\band\b/gi, ',')
            .split(/[,&/\s.):]+/)
            .map((tok) => tok.trim().toUpperCase())
            .filter((tok) => /^[A-J]$/.test(tok)),
        ),
      )
    : (() => {
        const backLabelMatch = backCleaned.match(/^([A-J])(?:[.):\s]|$)/i);
        return backLabelMatch ? [backLabelMatch[1].toUpperCase()] : [];
      })();
  const extractedLabel = extractedLabels.join(',');
  const isMultiSelect = resolveEffectiveMultiSelect(detected.question, null);
  const syntheticMcq: NonNullable<CardTypeMetadata['mcq']> = {
    question: detected.question,
    choices: stableChoices,
    // NEVER fabricate 'A' when no explicit key exists
    correctLabel: extractedLabel,
    rationale: card.back.trim(),
    importedCorrectAnswer: extractedLabel || null,
    importedCorrectLabels: extractedLabels,
    manuallyVerifiedLabels: [],
    isMultiSelect,
  };
  return {
    question: detected.question,
    choices: stableChoices,
    correctLabel: extractedLabel,
    rationale: card.back.trim(),
    isMultiSelect,
    multiSelectOverride: null,
    importedCorrectAnswer: extractedLabel || null,
    importedCorrectLabels: extractedLabels,
    manuallyVerifiedLabels: [],
    answerStatus: resolveAnswerProvenance(syntheticMcq, isMultiSelect),
    studentEvidence: undefined,
  };
}
