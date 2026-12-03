import type { OptionLetter, QuestionItem } from '../types';

const ALLOWED_TAGS = new Set([
  'p',
  'br',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'strike',
  'sub',
  'sup',
  'ul',
  'ol',
  'li',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'blockquote',
  'code',
  'pre',
  'h3',
  'h4',
  'hr',
  'span',
  'div',
  'img',
]);

const DROP_WITH_CONTENT_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'svg',
  'math',
  'form',
  'input',
  'textarea',
  'button',
  'select',
  'link',
  'meta',
]);

const VOID_TAGS = new Set(['br', 'hr', 'img']);

export function normalizeImageDataUrlMime(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed.toLowerCase().startsWith('data:')) return trimmed;
  return trimmed
    .replace(/^data:image\/x-png(?=[;,])/i, 'data:image/png')
    .replace(/^data:image\/x-ms-bmp(?=[;,])/i, 'data:image/bmp')
    .replace(/^data:image\/jpg(?=[;,])/i, 'data:image/jpeg');
}

export function isSafeMediaUrl(rawUrl: string): boolean {
  const trimmed = normalizeImageDataUrlMime(rawUrl);
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('vbscript:')) return false;
  if (lower.startsWith('data:')) {
    return /^data:image\/(png|jpeg|jpg|webp|gif|bmp)(;[^,]*)?,/i.test(trimmed);
  }
  return /^https?:\/\//i.test(trimmed) || trimmed.startsWith('/');
}

export function detectImageMimeFromBytes(bytes: Uint8Array): string | null {
  if (bytes.length < 4) return null;
  // PNG: 89 50 4E 47
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // GIF: 47 49 46 38
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'image/gif';
  }
  // BMP: 42 4D
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'image/bmp';
  }
  // WEBP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  // TIFF: II*\0 or MM\0*
  if (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
    (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a)
  ) {
    return 'image/tiff';
  }
  // SVG text signature
  try {
    const head = new TextDecoder().decode(bytes.subarray(0, 256)).trim().toLowerCase();
    if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) {
      return 'image/svg+xml';
    }
  } catch {
    // ignore decode failure
  }
  return null;
}

function escapeHtmlAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function escapeHtmlText(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function extractAttr(attrsRaw: string, attrName: string): string | null {
  const re = new RegExp(
    `(?:^|\\s)${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`,
    'i'
  );
  const match = attrsRaw.match(re);
  if (!match) return null;
  return (match[1] ?? match[2] ?? match[3] ?? '').trim();
}

function sanitizeAttributes(tag: string, attrsRaw: string): string {
  if (!attrsRaw.trim()) return '';
  const kept: string[] = [];

  if (tag === 'img') {
    const rawSrc = extractAttr(attrsRaw, 'src');
    const src = rawSrc ? normalizeImageDataUrlMime(rawSrc) : null;
    if (!src || !isSafeMediaUrl(src)) return '';
    kept.push(`src="${escapeHtmlAttr(src)}"`);
    const alt = extractAttr(attrsRaw, 'alt') ?? 'Gambar soal';
    kept.push(`alt="${escapeHtmlAttr(alt)}"`);
  }

  if (tag === 'td' || tag === 'th') {
    const colspan = extractAttr(attrsRaw, 'colspan');
    if (colspan && /^\d{1,2}$/.test(colspan) && Number(colspan) >= 1 && Number(colspan) <= 20) {
      kept.push(`colspan="${colspan}"`);
    }
    const rowspan = extractAttr(attrsRaw, 'rowspan');
    if (rowspan && /^\d{1,2}$/.test(rowspan) && Number(rowspan) >= 1 && Number(rowspan) <= 20) {
      kept.push(`rowspan="${rowspan}"`);
    }
  }

  if (tag === 'p' || tag === 'div' || tag === 'span' || tag === 'td' || tag === 'th') {
    const dir = extractAttr(attrsRaw, 'dir')?.toLowerCase();
    if (dir === 'rtl' || dir === 'ltr' || dir === 'auto') {
      kept.push(`dir="${dir}"`);
    }
    const align = extractAttr(attrsRaw, 'align')?.toLowerCase();
    if (align === 'left' || align === 'center' || align === 'right') {
      kept.push(`data-align="${align}"`);
    }
  }

  return kept.length > 0 ? ` ${kept.join(' ')}` : '';
}

/**
 * Pure TypeScript allowlist HTML sanitizer safe for both browser & Node unit tests.
 * Strips dangerous tags (<script>, <iframe>, <style>, etc.), event handlers (on*),
 * and unsafe URIs (javascript:, data:text/html, etc.) while keeping tables, images,
 * and rich formatting intact.
 */
export function sanitizeRichHtml(input: string): string {
  if (!input || !input.trim()) return '';

  let cleaned = input.replace(/<!--[\s\S]*?-->/g, '');

  // Remove dangerous tags together with their inner content (repeat to handle nested cases)
  for (const tag of DROP_WITH_CONTENT_TAGS) {
    const pairRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi');
    const selfRe = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi');
    let prev = '';
    while (prev !== cleaned) {
      prev = cleaned;
      cleaned = cleaned.replace(pairRe, '').replace(selfRe, '');
    }
  }

  // Process remaining tags via strict allowlist
  cleaned = cleaned.replace(/<\/?([a-zA-Z0-9-]+)([^>]*)>/g, (full, rawTag: string, attrsRaw: string) => {
    const tag = rawTag.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) {
      return '';
    }
    const isClosing = full.startsWith('</');
    if (isClosing) {
      if (VOID_TAGS.has(tag)) return '';
      return `</${tag}>`;
    }

    const safeAttrs = sanitizeAttributes(tag, attrsRaw || '');
    if (tag === 'img' && !safeAttrs.includes('src=')) {
      return '';
    }
    if (VOID_TAGS.has(tag)) {
      return `<${tag}${safeAttrs} />`;
    }
    return `<${tag}${safeAttrs}>`;
  });

  return cleaned.trim();
}

export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

export function extractPlainTextFromHtml(html: string): string {
  if (!html || !html.trim()) return '';
  const normalized = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/t[dh]>\s*(?=<t[dh]\b)/gi, ' | ')
    .replace(/<\/(?:p|div|li|h[1-6]|tr|blockquote|pre|table|thead|tbody)>/gi, '\n')
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/<[^>]+>/g, '');

  return decodeHtmlEntities(normalized)
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function buildHtmlTable(rows: string[][], hasHeader = true): string {
  const validRows = rows.filter((r) => r.length > 0);
  if (validRows.length === 0) return '';

  const colCount = Math.max(...validRows.map((r) => r.length));
  const normalizeRow = (r: string[]) =>
    Array.from({ length: colCount }, (_, idx) => escapeHtmlText((r[idx] ?? '').trim()) || '&nbsp;');

  if (hasHeader && validRows.length >= 1) {
    const headCells = normalizeRow(validRows[0])
      .map((cell) => `<th>${cell}</th>`)
      .join('');
    const bodyRows = validRows
      .slice(1)
      .map(
        (r) =>
          `<tr>${normalizeRow(r)
            .map((cell) => `<td>${cell}</td>`)
            .join('')}</tr>`
      )
      .join('');

    return `<table><thead><tr>${headCells}</tr></thead>${
      bodyRows ? `<tbody>${bodyRows}</tbody>` : ''
    }</table>`;
  }

  const bodyRows = validRows
    .map(
      (r) =>
        `<tr>${normalizeRow(r)
          .map((cell) => `<td>${cell}</td>`)
          .join('')}</tr>`
    )
    .join('');
  return `<table><tbody>${bodyRows}</tbody></table>`;
}

export function parseHtmlTableToMatrix(tableHtml: string): {
  rows: string[][];
  hasHeader: boolean;
} {
  const trMatches = [...tableHtml.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
  const rows: string[][] = [];
  let hasHeader = /<thead\b/i.test(tableHtml);

  trMatches.forEach((tr, rowIdx) => {
    const cellMatches = [...tr[1].matchAll(/<(t[dh])\b[^>]*>([\s\S]*?)<\/\1>/gi)];
    if (rowIdx === 0 && cellMatches.some((c) => c[1].toLowerCase() === 'th')) {
      hasHeader = true;
    }
    const row = cellMatches.map((c) => extractPlainTextFromHtml(c[2]));
    if (row.length > 0) rows.push(row);
  });

  return { rows, hasHeader };
}

export function sanitizeQuestionItem(item: QuestionItem): QuestionItem {
  const cleanHtml = item.pertanyaanHtml ? sanitizeRichHtml(item.pertanyaanHtml) : undefined;
  const normalizedGambar = item.gambarUrl ? normalizeImageDataUrlMime(item.gambarUrl) : undefined;
  const safeGambar = normalizedGambar && isSafeMediaUrl(normalizedGambar) ? normalizedGambar.trim() : undefined;

  let opsiImages: Partial<Record<OptionLetter, string>> | undefined;
  if (item.opsiImages) {
    const entries = (Object.entries(item.opsiImages) as Array<[OptionLetter, string | undefined]>)
      .map(([k, url]) => [k, typeof url === 'string' ? normalizeImageDataUrlMime(url) : undefined] as const)
      .filter(([, url]) => typeof url === 'string' && isSafeMediaUrl(url))
      .map(([k, url]) => [k, url!.trim()] as const);
    if (entries.length > 0) {
      opsiImages = Object.fromEntries(entries) as Partial<Record<OptionLetter, string>>;
    }
  }

  let opsiHtml: Partial<Record<OptionLetter, string>> | undefined;
  if (item.opsiHtml) {
    const entries = (Object.entries(item.opsiHtml) as Array<[OptionLetter, string | undefined]>)
      .filter(([, html]) => typeof html === 'string' && html.trim().length > 0)
      .map(([k, html]) => [k, sanitizeRichHtml(html!)] as const)
      .filter(([, sanitized]) => sanitized.length > 0);
    if (entries.length > 0) {
      opsiHtml = Object.fromEntries(entries) as Partial<Record<OptionLetter, string>>;
    }
  }

  const fallbackPlain =
    item.pertanyaan?.trim() || (cleanHtml ? extractPlainTextFromHtml(cleanHtml) : '');

  return {
    ...item,
    pertanyaan: fallbackPlain || (safeGambar ? '[Soal Bergambar]' : 'Pertanyaan'),
    ...(cleanHtml ? { pertanyaanHtml: cleanHtml } : { pertanyaanHtml: undefined }),
    ...(safeGambar ? { gambarUrl: safeGambar } : { gambarUrl: undefined }),
    ...(opsiImages ? { opsiImages } : { opsiImages: undefined }),
    ...(opsiHtml ? { opsiHtml } : { opsiHtml: undefined }),
  };
}

export function estimateJsonBytes(data: unknown): number {
  try {
    const json = JSON.stringify(data);
    return new Blob([json]).size;
  } catch {
    return 0;
  }
}

export async function compressImageDataUrl(
  rawDataUrl: string,
  maxWidth = 720,
  quality = 0.74,
  maxBytes = 95_000
): Promise<string> {
  const normalized = normalizeImageDataUrlMime(rawDataUrl);
  if (!normalized) return normalized;

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return normalized;
  }

  const lower = normalized.toLowerCase();
  const isGif = lower.startsWith('data:image/gif');
  if (isGif && normalized.length <= maxBytes) {
    return normalized;
  }
  // SVG/BMP/TIFF must be rasterized via canvas before saving so RichContent stays fast and safe
  const requiresRasterConversion =
    lower.startsWith('data:image/svg') ||
    lower.startsWith('data:image/bmp') ||
    lower.startsWith('data:image/tiff');

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      const timeout = setTimeout(() => reject(new Error('Timeout decoding image')), 4000);
      image.onload = () => {
        clearTimeout(timeout);
        resolve(image);
      };
      image.onerror = () => {
        clearTimeout(timeout);
        reject(new Error('Unsupported image format'));
      };
      image.src = normalized;
    });

    const natW = img.naturalWidth || img.width || 400;
    const natH = img.naturalHeight || img.height || 300;
    if (!requiresRasterConversion && natW <= maxWidth && normalized.length <= 42_000) {
      return normalized;
    }

    const scale = natW > maxWidth ? maxWidth / natW : 1;
    const targetW = Math.max(1, Math.round(natW * scale));
    const targetH = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return normalized;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    let q = quality;
    let outUrl = canvas.toDataURL('image/jpeg', q);
    while (outUrl.length > maxBytes && q > 0.36) {
      q -= 0.1;
      outUrl = canvas.toDataURL('image/jpeg', q);
    }
    return outUrl;
  } catch {
    return normalized;
  }
}

export async function compressImageFileToDataUrl(
  file: Blob,
  maxWidth = 720,
  quality = 0.74
): Promise<{ dataUrl: string; sizeBytes: number; width: number; height: number }> {
  const bytes = new Uint8Array(await file.slice(0, 512).arrayBuffer());
  const detectedMime = detectImageMimeFromBytes(bytes);
  const effectiveType = (file.type || detectedMime || '').toLowerCase();

  if (!effectiveType.startsWith('image/')) {
    throw new Error('File bukan gambar yang valid (mendukung PNG, JPG, WEBP, GIF, BMP, SVG).');
  }

  let readerUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(file);
  });

  if (detectedMime && readerUrl.startsWith('data:application/octet-stream')) {
    readerUrl = readerUrl.replace('data:application/octet-stream', `data:${detectedMime}`);
  }
  readerUrl = normalizeImageDataUrlMime(readerUrl);

  // Preserve animated GIFs if already tiny (< 90 KB)
  if (effectiveType === 'image/gif' && file.size <= 90_000) {
    return { dataUrl: readerUrl, sizeBytes: file.size, width: 0, height: 0 };
  }

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('File bukan gambar yang valid.'));
    image.src = readerUrl;
  });

  const natW = img.naturalWidth || img.width || 400;
  const natH = img.naturalHeight || img.height || 300;
  const scale = natW > maxWidth ? maxWidth / natW : 1;
  const targetW = Math.max(1, Math.round(natW * scale));
  const targetH = Math.max(1, Math.round(natH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { dataUrl: readerUrl, sizeBytes: file.size, width: targetW, height: targetH };
  }

  // White background for transparent PNGs converted to JPEG for small Firestore footprint
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);

  let q = quality;
  let dataUrl = canvas.toDataURL('image/jpeg', q);
  while (dataUrl.length > 95_000 && q > 0.38) {
    q -= 0.1;
    dataUrl = canvas.toDataURL('image/jpeg', q);
  }

  const approxBytes = Math.round((dataUrl.length * 3) / 4);
  return {
    dataUrl,
    sizeBytes: approxBytes,
    width: targetW,
    height: targetH,
  };
}
