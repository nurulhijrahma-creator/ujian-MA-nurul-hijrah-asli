import JSZip from 'jszip';
import * as mammoth from 'mammoth';
import * as pdfjsLib from 'pdfjs-dist';
import * as XLSX from 'xlsx';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  compressImageDataUrl,
  compressImageFileToDataUrl,
  detectImageMimeFromBytes,
  normalizeImageDataUrlMime,
} from './richContent';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function escapeHtmlAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function guessMimeFromFilename(target: string): string | null {
  const lower = target.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.tif') || lower.endsWith('.tiff')) return 'image/tiff';
  if (lower.endsWith('.emf')) return 'image/x-emf';
  if (lower.endsWith('.wmf')) return 'image/x-wmf';
  return null;
}

function normalizeTextForMatch(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 64);
}

/**
 * Extracts HTML from a .docx binary using mammoth.js AND directly inspects word/document.xml
 * inside the ZIP container so images inside TextBoxes (<w:txbxContent>), VML (<v:imagedata>),
 * AlternateContent, or non-standard image MIME types (BMP, TIFF, x-png, SVG) are also recovered
 * and compressed for Firestore.
 */
export async function extractHtmlFromDocxWithAllImages(arrayBuffer: ArrayBuffer): Promise<{
  html: string;
  extractedImageCount: number;
  skippedMetafileCount: number;
}> {
  let mammothImageCount = 0;
  let skippedMetafileCount = 0;

  const mammothResult = await mammoth.convertToHtml(
    { arrayBuffer },
    {
      convertImage: mammoth.images.imgElement(async (image) => {
        const b64 = await image.read('base64');
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) {
          bytes[i] = bin.charCodeAt(i);
        }
        const detected = detectImageMimeFromBytes(bytes);
        const rawMime = normalizeImageDataUrlMime(
          `data:${detected || image.contentType || 'image/png'};base64,`
        )
          .replace(/^data:/i, '')
          .replace(/;base64,$/i, '');

        if (rawMime === 'image/x-wmf' || rawMime === 'image/x-emf' || rawMime === 'image/wmf' || rawMime === 'image/emf') {
          skippedMetafileCount++;
          return { src: '' };
        }

        const rawDataUrl = `data:${rawMime};base64,${b64}`;
        const compressed = await compressImageDataUrl(rawDataUrl, 720, 0.74, 92_000);
        mammothImageCount++;
        return { src: compressed };
      }),
    }
  );

  let html = mammothResult.value;
  let totalImageCount = mammothImageCount;

  // Fallback ZIP inspection for Word TextBoxes / VML / unextracted <a:blip> media
  try {
    const zip = await JSZip.loadAsync(arrayBuffer);
    const relsText = await zip.file('word/_rels/document.xml.rels')?.async('text');
    const docXmlText = await zip.file('word/document.xml')?.async('text');

    if (relsText && docXmlText && typeof DOMParser !== 'undefined') {
      const parser = new DOMParser();
      const relsDoc = parser.parseFromString(relsText, 'application/xml');
      const rIdToTarget = new Map<string, string>();

      for (const rel of Array.from(relsDoc.getElementsByTagName('Relationship'))) {
        const id = rel.getAttribute('Id') ?? '';
        const target = rel.getAttribute('Target') ?? '';
        if (!id || !target) continue;
        const normalizedPath = target.startsWith('/')
          ? target.slice(1)
          : target.startsWith('word/')
            ? target
            : `word/${target.replace(/^\.\//, '')}`;
        rIdToTarget.set(id, normalizedPath);
      }

      const xmlDoc = parser.parseFromString(docXmlText, 'application/xml');
      const xmlParagraphRefs: Array<{ text: string; rIds: string[] }> = [];
      const seenRIdsInXml: string[] = [];

      const isInsideAlternateFallback = (el: Element): boolean => {
        let cur: Element | null = el.parentElement;
        while (cur) {
          if (cur.localName === 'Fallback') return true;
          cur = cur.parentElement;
        }
        return false;
      };

      const paragraphs = Array.from(xmlDoc.getElementsByTagNameNS('*', 'p'));
      for (const p of paragraphs) {
        const textNodes = Array.from(p.getElementsByTagNameNS('*', 't'));
        const pText = textNodes.map((n) => n.textContent ?? '').join('').trim();

        const rIds: string[] = [];
        for (const blip of Array.from(p.getElementsByTagNameNS('*', 'blip'))) {
          if (isInsideAlternateFallback(blip)) continue;
          const rId =
            blip.getAttribute('r:embed') ||
            blip.getAttribute('r:link') ||
            blip.getAttributeNS(
              'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
              'embed'
            ) ||
            blip.getAttributeNS(
              'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
              'link'
            );
          if (rId && rIdToTarget.has(rId)) {
            rIds.push(rId);
            if (!seenRIdsInXml.includes(rId)) seenRIdsInXml.push(rId);
          }
        }

        for (const imgData of Array.from(p.getElementsByTagNameNS('*', 'imagedata'))) {
          if (isInsideAlternateFallback(imgData)) continue;
          const rId =
            imgData.getAttribute('r:id') ||
            imgData.getAttribute('o:relid') ||
            imgData.getAttributeNS(
              'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
              'id'
            );
          if (rId && rIdToTarget.has(rId)) {
            rIds.push(rId);
            if (!seenRIdsInXml.includes(rId)) seenRIdsInXml.push(rId);
          }
        }

        if (rIds.length > 0) {
          xmlParagraphRefs.push({ text: pText, rIds });
        }
      }

      const totalXmlRefs = xmlParagraphRefs.reduce((acc, p) => acc + p.rIds.length, 0);
      if (totalXmlRefs > mammothImageCount) {
        const targetToDataUrl = new Map<string, string>();
        for (const rId of seenRIdsInXml) {
          const mediaPath = rIdToTarget.get(rId);
          if (!mediaPath || targetToDataUrl.has(mediaPath)) continue;
          const fileEntry = zip.file(mediaPath);
          if (!fileEntry) continue;

          const bytes = await fileEntry.async('uint8array');
          const mime = detectImageMimeFromBytes(bytes) ?? guessMimeFromFilename(mediaPath);
          if (!mime || mime === 'image/x-wmf' || mime === 'image/x-emf') {
            skippedMetafileCount++;
            continue;
          }
          const rawDataUrl = `data:${mime};base64,${uint8ToBase64(bytes)}`;
          const compressed = await compressImageDataUrl(rawDataUrl, 720, 0.74, 92_000);
          targetToDataUrl.set(mediaPath, compressed);
        }

        // Count how many times each dataUrl was already emitted by mammoth vs expected in XML
        const emittedCounts = new Map<string, number>();
        for (const m of html.matchAll(/<img\b[^>]*src="([^"]+)"/gi)) {
          emittedCounts.set(m[1], (emittedCounts.get(m[1]) ?? 0) + 1);
        }

        const expectedCounts = new Map<string, number>();
        const orderedXmlTargets = xmlParagraphRefs.flatMap((p) =>
          p.rIds.map((rId) => {
            const dataUrl = targetToDataUrl.get(rIdToTarget.get(rId) ?? '') ?? '';
            if (dataUrl) expectedCounts.set(dataUrl, (expectedCounts.get(dataUrl) ?? 0) + 1);
            return { pText: p.text, dataUrl };
          })
        );

        const remainingMissingCounts = new Map<string, number>();
        for (const [url, exp] of expectedCounts.entries()) {
          const have = emittedCounts.get(url) ?? 0;
          if (exp > have) remainingMissingCounts.set(url, exp - have);
        }

        const htmlDoc = parser.parseFromString(`<div>${html}</div>`, 'text/html');
        const container = htmlDoc.body.firstElementChild;
        if (container) {
          const allHtmlBlocks = Array.from(container.querySelectorAll('p, td, th, li'));
          let injectedCount = 0;

          for (const item of orderedXmlTargets) {
            if (!item.dataUrl) continue;
            const leftToInject = remainingMissingCounts.get(item.dataUrl) ?? 0;
            if (leftToInject <= 0) continue;

            const normTargetText = normalizeTextForMatch(item.pText);
            const matchedBlock = normTargetText
              ? allHtmlBlocks.find((el) => {
                  const txt = normalizeTextForMatch(el.textContent ?? '');
                  return txt.length > 0 && (txt.includes(normTargetText) || normTargetText.includes(txt));
                })
              : undefined;

            if (matchedBlock && matchedBlock.querySelector('img')) {
              continue;
            }

            if (mammothImageCount > 0 && injectedCount + mammothImageCount >= totalXmlRefs) {
              break;
            }

            const imgEl = htmlDoc.createElement('img');
            imgEl.setAttribute('src', item.dataUrl);
            imgEl.setAttribute('alt', 'Gambar dokumen');
            if (matchedBlock) {
              matchedBlock.appendChild(imgEl);
            } else {
              const pWrap = htmlDoc.createElement('p');
              pWrap.appendChild(imgEl);
              container.appendChild(pWrap);
            }
            remainingMissingCounts.set(item.dataUrl, leftToInject - 1);
            injectedCount++;
            totalImageCount++;
          }

          if (injectedCount > 0) {
            html = container.innerHTML;
          }
        }
      }
    }
  } catch {
    // ZIP inspection is purely a safety enrichment; mammoth output still works
  }

  return {
    html,
    extractedImageCount: totalImageCount,
    skippedMetafileCount,
  };
}

/**
 * Normalizes and compresses all images in pasted/uploaded HTML (including substituting local file:///
 * clipboard Word references with any image File blobs present in DataTransfer.files).
 */
export async function extractHtmlWithCompressedImages(
  rawHtml: string,
  clipboardImages: Blob[] = []
): Promise<{ html: string; imageCount: number }> {
  const compressedBlobs: string[] = [];
  for (const blob of clipboardImages) {
    try {
      const { dataUrl } = await compressImageFileToDataUrl(blob, 720, 0.74);
      compressedBlobs.push(dataUrl);
    } catch {
      // skip non-decodable clipboard file
    }
  }

  let blobCursor = 0;
  let imageCount = 0;

  // Replace VML <v:imagedata ...> with standard <img ...> so parser picks it up uniformly
  let working = rawHtml.replace(
    /<v:imagedata\b[^>]*(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*\/?>/gi,
    (_m, d1: string, d2: string) => `<img src="${escapeHtmlAttr(d1 || d2 || '')}" alt="Gambar soal" />`
  );

  // Collect all <img ...> matches asynchronously and compress / resolve local file:/// references
  const imgMatches = [...working.matchAll(/<img\b([^>]*)>/gi)];
  const replacements: Array<{ full: string; replacement: string }> = [];

  for (const match of imgMatches) {
    const full = match[0];
    const attrs = match[1] ?? '';
    const srcMatch = attrs.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const rawSrc = (srcMatch ? (srcMatch[1] ?? srcMatch[2] ?? srcMatch[3] ?? '') : '').trim();

    if (/^data:image\//i.test(rawSrc)) {
      const compressed = await compressImageDataUrl(rawSrc, 720, 0.74, 92_000);
      imageCount++;
      replacements.push({
        full,
        replacement: `<img src="${escapeHtmlAttr(compressed)}" alt="Gambar soal" />`,
      });
    } else if (/^https?:\/\//i.test(rawSrc)) {
      imageCount++;
      replacements.push({ full, replacement: full });
    } else if (
      (/^(?:file:|cid:|blob:|webkit-fake-url:)/i.test(rawSrc) || !rawSrc) &&
      blobCursor < compressedBlobs.length
    ) {
      const nextBlob = compressedBlobs[blobCursor++];
      imageCount++;
      replacements.push({
        full,
        replacement: `<img src="${escapeHtmlAttr(nextBlob)}" alt="Gambar tempelan" />`,
      });
    }
  }

  for (const rep of replacements) {
    working = working.replace(rep.full, rep.replacement);
  }

  // Append any remaining pasted clipboard image files that weren't paired with an <img> placeholder
  while (blobCursor < compressedBlobs.length) {
    const nextBlob = compressedBlobs[blobCursor++];
    imageCount++;
    working += `<p><img src="${escapeHtmlAttr(nextBlob)}" alt="Gambar tempelan" /></p>`;
  }

  return { html: working, imageCount };
}

async function pdfImageObjToDataUrl(imgObj: unknown): Promise<string | null> {
  if (!imgObj || typeof document === 'undefined') return null;
  const obj = imgObj as {
    width?: number;
    height?: number;
    kind?: number;
    data?: Uint8ClampedArray | Uint8Array;
    bitmap?: ImageBitmap;
  };

  if (obj.bitmap) {
    const w = obj.bitmap.width;
    const h = obj.bitmap.height;
    if (w < 8 || h < 8) return null;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(obj.bitmap, 0, 0);
    return compressImageDataUrl(canvas.toDataURL('image/png'), 720, 0.74, 92_000);
  }

  if (!obj.data || !obj.width || !obj.height) return null;
  const w = obj.width;
  const h = obj.height;
  // Ignore tiny 1-5px decorative spacers or lines
  if (w < 12 || h < 12) return null;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const rgba = new Uint8ClampedArray(w * h * 4);
  const src = obj.data;
  const pixelCount = w * h;

  if (src.length === pixelCount * 4) {
    rgba.set(src);
  } else if (src.length === pixelCount * 3) {
    for (let i = 0, j = 0; i < pixelCount; i++, j += 3) {
      rgba[i * 4] = src[j];
      rgba[i * 4 + 1] = src[j + 1];
      rgba[i * 4 + 2] = src[j + 2];
      rgba[i * 4 + 3] = 255;
    }
  } else if (src.length === pixelCount) {
    for (let i = 0; i < pixelCount; i++) {
      const v = src[i];
      rgba[i * 4] = v;
      rgba[i * 4 + 1] = v;
      rgba[i * 4 + 2] = v;
      rgba[i * 4 + 3] = 255;
    }
  } else {
    return null;
  }

  const imageData = new ImageData(rgba, w, h);
  ctx.putImageData(imageData, 0, 0);
  return compressImageDataUrl(canvas.toDataURL('image/png'), 720, 0.74, 92_000);
}

function multiplyPdfMatrices(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

/**
 * Extracts text lines and embedded raster images from PDF files via pdfjs-dist,
 * ordering every image inline with its surrounding question/option text using [[IMG_N]] markers.
 */
export async function extractTaggedTextFromPdf(arrayBuffer: ArrayBuffer): Promise<{
  taggedText: string;
  embeddedImages: string[];
}> {
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
  const pdf = await loadingTask.promise;
  const embeddedImages: string[] = [];
  const pageBlocks: string[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1.0 });

    type PositionedLine = { y: number; x: number; text: string };
    const items: PositionedLine[] = [];

    // 1. Collect text items with PDF top-to-bottom coordinates
    const textContent = await page.getTextContent();
    for (const rawItem of textContent.items) {
      if (!('str' in rawItem)) continue;
      const str = rawItem.str;
      if (!str || !str.trim()) continue;
      const tr = rawItem.transform;
      // Convert PDF bottom-origin Y into top-origin Y
      const topY = viewport.height - tr[5];
      items.push({ y: topY, x: tr[4], text: str });
    }

    // Group text items that share nearly the same Y baseline into reading lines
    items.sort((a, b) => (Math.abs(a.y - b.y) > 4 ? a.y - b.y : a.x - b.x));
    const lines: Array<{ y: number; text: string }> = [];
    for (const it of items) {
      const last = lines[lines.length - 1];
      if (last && Math.abs(last.y - it.y) <= 4.5) {
        last.text = `${last.text} ${it.text}`.replace(/\s{2,}/g, ' ').trim();
      } else {
        lines.push({ y: it.y, text: it.text.trim() });
      }
    }

    // 2. Collect embedded images via operator list with CTM vertical coordinates
    let pageExtractedImages = 0;
    try {
      const opList = await page.getOperatorList();
      const OPS = pdfjsLib.OPS;
      const stack: number[][] = [];
      let ctm = [1, 0, 0, 1, 0, 0];

      for (let i = 0; i < opList.fnArray.length; i++) {
        const fn = opList.fnArray[i];
        const args = opList.argsArray[i];
        if (fn === OPS.save) {
          stack.push([...ctm]);
        } else if (fn === OPS.restore) {
          ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
        } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
          ctm = multiplyPdfMatrices(ctm, args as number[]);
        } else if (
          fn === OPS.paintImageXObject ||
          fn === OPS.paintImageMaskXObject ||
          fn === OPS.paintInlineImageXObject
        ) {
          let dataUrl: string | null = null;
          if (fn === OPS.paintInlineImageXObject && args?.[0]) {
            dataUrl = await pdfImageObjToDataUrl(args[0]);
          } else if (typeof args?.[0] === 'string') {
            const objName = args[0];
            const imgObj = await new Promise<unknown>((resolve) => {
              const targetPool = objName.startsWith('g_') ? page.commonObjs : page.objs;
              if (targetPool.has(objName)) {
                resolve(targetPool.get(objName));
              } else {
                const timer = setTimeout(() => resolve(null), 800);
                targetPool.get(objName, (loaded: unknown) => {
                  clearTimeout(timer);
                  resolve(loaded);
                });
              }
            });
            dataUrl = await pdfImageObjToDataUrl(imgObj);
          }

          if (dataUrl) {
            const idx = embeddedImages.length;
            embeddedImages.push(dataUrl);
            pageExtractedImages++;
            // Center Y of the drawn unit square under CTM
            const pdfCenterY = ctm[5] + ctm[3] * 0.5;
            const topY = Math.max(0, viewport.height - pdfCenterY);
            lines.push({ y: topY, text: `[[IMG_${idx}]]` });
          }
        }
      }
    } catch {
      // Continue with text-only if PDF operator stream fails
    }

    // 3. Fallback for scanned image-only PDF pages (< 30 selectable chars and 0 XObject images)
    const selectableCharCount = lines
      .filter((l) => !l.text.startsWith('[[IMG_'))
      .map((l) => l.text.replace(/\s+/g, ''))
      .join('').length;

    if (selectableCharCount < 30 && pageExtractedImages === 0 && typeof document !== 'undefined') {
      try {
        const renderViewport = page.getViewport({ scale: 1.4 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(renderViewport.width);
        canvas.height = Math.round(renderViewport.height);
        await page.render({ canvas, viewport: renderViewport }).promise;
        const pageDataUrl = await compressImageDataUrl(canvas.toDataURL('image/png'), 720, 0.72, 92_000);
        const idx = embeddedImages.length;
        embeddedImages.push(pageDataUrl);
        lines.push({ y: 0, text: `[[IMG_${idx}]]` });
      } catch {
        // Ignore render fallback failure
      }
    }

    lines.sort((a, b) => a.y - b.y);
    pageBlocks.push(lines.map((l) => l.text).join('\n'));
  }

  return {
    taggedText: pageBlocks.filter(Boolean).join('\n\n'),
    embeddedImages,
  };
}

function resolveZipRelativePath(baseDir: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = `${baseDir}/${target}`.split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') resolved.pop();
    else resolved.push(part);
  }
  return resolved.join('/');
}

/**
 * Extracts a 2D spreadsheet grid from .xlsx/.xls AND extracts embedded floating Excel images
 * from xl/drawings/drawing*.xml, mapping each picture directly into [[IMG_N]] at its anchor (row, col).
 */
export async function extractGridFromXlsxWithImages(arrayBuffer: ArrayBuffer): Promise<{
  grid: string[][];
  embeddedImages: string[];
}> {
  const wb = XLSX.read(arrayBuffer, { type: 'array' });
  const sheetName =
    wb.SheetNames.find((name) => {
      const sheet = wb.Sheets[name];
      const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
      return rows.some((r) => Array.isArray(r) && r.some((c) => String(c ?? '').trim() !== ''));
    }) ?? wb.SheetNames[0];

  const ws = wb.Sheets[sheetName];
  const rawGrid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
  const grid: string[][] = rawGrid.map((row) =>
    Array.isArray(row) ? row.map((cell) => String(cell ?? '').trim()) : []
  );
  const embeddedImages: string[] = [];

  try {
    const zip = await JSZip.loadAsync(arrayBuffer);
    const parser = typeof DOMParser !== 'undefined' ? new DOMParser() : null;
    if (parser && zip.file('xl/workbook.xml')) {
      const sheetIdx = Math.max(0, wb.SheetNames.indexOf(sheetName));
      const sheetXmlPath = `xl/worksheets/sheet${sheetIdx + 1}.xml`;
      const sheetRelsPath = `xl/worksheets/_rels/sheet${sheetIdx + 1}.xml.rels`;
      const sheetRelsText = await zip.file(sheetRelsPath)?.async('text');

      if (sheetRelsText) {
        const sheetRelsDoc = parser.parseFromString(sheetRelsText, 'application/xml');
        const drawingPaths: string[] = [];
        for (const rel of Array.from(sheetRelsDoc.getElementsByTagName('Relationship'))) {
          const type = rel.getAttribute('Type') ?? '';
          const target = rel.getAttribute('Target') ?? '';
          if (type.includes('/drawing') && target) {
            drawingPaths.push(resolveZipRelativePath('xl/worksheets', target));
          }
        }

        for (const drawingPath of drawingPaths) {
          const drawingText = await zip.file(drawingPath)?.async('text');
          const drawingFile = drawingPath.split('/').pop() ?? '';
          const drawingDir = drawingPath.slice(0, drawingPath.lastIndexOf('/'));
          const drawingRelsPath = `${drawingDir}/_rels/${drawingFile}.rels`;
          const drawingRelsText = await zip.file(drawingRelsPath)?.async('text');
          if (!drawingText || !drawingRelsText) continue;

          const relsDoc = parser.parseFromString(drawingRelsText, 'application/xml');
          const rIdToMedia = new Map<string, string>();
          for (const rel of Array.from(relsDoc.getElementsByTagName('Relationship'))) {
            const id = rel.getAttribute('Id') ?? '';
            const target = rel.getAttribute('Target') ?? '';
            if (id && target) {
              rIdToMedia.set(id, resolveZipRelativePath(drawingDir, target));
            }
          }

          const drawingDoc = parser.parseFromString(drawingText, 'application/xml');
          const anchors = [
            ...Array.from(drawingDoc.getElementsByTagNameNS('*', 'twoCellAnchor')),
            ...Array.from(drawingDoc.getElementsByTagNameNS('*', 'oneCellAnchor')),
          ];

          for (const anchor of anchors) {
            const fromEl = anchor.getElementsByTagNameNS('*', 'from')[0];
            if (!fromEl) continue;
            const colEl = fromEl.getElementsByTagNameNS('*', 'col')[0];
            const rowEl = fromEl.getElementsByTagNameNS('*', 'row')[0];
            const col = parseInt(colEl?.textContent ?? '', 10);
            const row = parseInt(rowEl?.textContent ?? '', 10);
            if (Number.isNaN(col) || Number.isNaN(row)) continue;

            const blip = anchor.getElementsByTagNameNS('*', 'blip')[0];
            const rId =
              blip?.getAttribute('r:embed') ||
              blip?.getAttributeNS(
                'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
                'embed'
              );
            if (!rId) continue;

            const mediaPath = rIdToMedia.get(rId);
            if (!mediaPath) continue;
            const fileEntry = zip.file(mediaPath);
            if (!fileEntry) continue;

            const bytes = await fileEntry.async('uint8array');
            const mime = detectImageMimeFromBytes(bytes) ?? guessMimeFromFilename(mediaPath);
            if (!mime || mime === 'image/x-wmf' || mime === 'image/x-emf') continue;

            const rawDataUrl = `data:${mime};base64,${uint8ToBase64(bytes)}`;
            const compressed = await compressImageDataUrl(rawDataUrl, 720, 0.74, 92_000);
            const imgIdx = embeddedImages.length;
            embeddedImages.push(compressed);

            while (grid.length <= row) grid.push([]);
            while (grid[row].length <= col) grid[row].push('');
            grid[row][col] = `${grid[row][col]} [[IMG_${imgIdx}]]`.trim();
          }
        }
      }
      void sheetXmlPath;
    }
  } catch {
    // ZIP inspection is additive; sheet cell values remain intact
  }

  return { grid, embeddedImages };
}

/**
 * Extracts HTML & compressed images from Word-saved .doc files that use MHTML (Single File Web Page)
 * or Word 2003 XML (<w:binData>). Legacy binary OLE2 (.doc) files throw an actionable Indonesian guide.
 */
export async function extractContentFromLegacyDoc(arrayBuffer: ArrayBuffer): Promise<{
  html: string;
  imageCount: number;
}> {
  const bytes = new Uint8Array(arrayBuffer);
  // OLE2 compound file magic bytes: D0 CF 11 E0 A1 B1 1A E1
  if (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  ) {
    throw new Error(
      'File .doc biner (Word 97–2003) tidak dapat dibuka langsung di browser. Simpan ulang sebagai .docx di Microsoft Word atau salin-tempel langsung ke tab Smart Paste.'
    );
  }

  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);

  // Case 1: MHTML Word document ("MIME-Version: 1.0" + multipart boundary)
  const boundaryMatch = text.match(/boundary=["']?([^"'\r\n;]+)["']?/i);
  if (/MIME-Version:/i.test(text) && boundaryMatch) {
    const boundary = boundaryMatch[1];
    const parts = text.split(`--${boundary}`);
    let htmlPart = '';
    const partUrlMap = new Map<string, string>();

    for (const part of parts) {
      const splitIdx = part.search(/\r?\n\r?\n/);
      if (splitIdx === -1) continue;
      const headers = part.slice(0, splitIdx);
      let body = part.slice(splitIdx).replace(/^\r?\n\r?\n/, '');
      const contentType = headers.match(/Content-Type:\s*([^\r\n;]+)/i)?.[1]?.trim() ?? '';
      const encoding = headers.match(/Content-Transfer-Encoding:\s*([^\r\n]+)/i)?.[1]?.trim() ?? '';
      const location = headers.match(/Content-Location:\s*([^\r\n]+)/i)?.[1]?.trim() ?? '';
      const contentId = headers.match(/Content-ID:\s*<?([^>\r\n]+)>?/i)?.[1]?.trim() ?? '';

      if (contentType.toLowerCase().includes('text/html') && !htmlPart) {
        if (encoding.toLowerCase() === 'quoted-printable') {
          body = body
            .replace(/=\r?\n/g, '')
            .replace(/=([0-9A-F]{2})/gi, (_m, hex: string) =>
              String.fromCharCode(parseInt(hex, 16))
            );
        } else if (encoding.toLowerCase() === 'base64') {
          try {
            body = atob(body.replace(/\s+/g, ''));
          } catch {
            // keep raw
          }
        }
        htmlPart = body;
      } else if (contentType.toLowerCase().startsWith('image/')) {
        const cleanB64 = body.replace(/\s+/g, '');
        const rawDataUrl = `data:${contentType};base64,${cleanB64}`;
        const compressed = await compressImageDataUrl(rawDataUrl, 720, 0.74, 92_000);
        if (location) {
          partUrlMap.set(location, compressed);
          const basename = location.split('/').pop();
          if (basename) partUrlMap.set(basename, compressed);
        }
        if (contentId) {
          partUrlMap.set(`cid:${contentId}`, compressed);
        }
      }
    }

    if (htmlPart) {
      let resolvedCount = 0;
      const resolvedHtml = htmlPart.replace(
        /<(?:img|v:imagedata)\b[^>]*(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*\/?>/gi,
        (full, d1: string, d2: string, d3: string) => {
          const src = (d1 ?? d2 ?? d3 ?? '').trim();
          const base = src.split('/').pop() ?? '';
          const mapped = partUrlMap.get(src) ?? partUrlMap.get(base);
          if (mapped) {
            resolvedCount++;
            return `<img src="${escapeHtmlAttr(mapped)}" alt="Gambar dokumen" />`;
          }
          return full;
        }
      );
      return { html: resolvedHtml, imageCount: resolvedCount };
    }
  }

  // Case 2: Word 2003 XML (<w:wordDocument> with <w:binData>)
  if (/<(?:w:)?wordDocument\b/i.test(text) || /<w:binData\b/i.test(text)) {
    const binMap = new Map<string, string>();
    for (const m of text.matchAll(/<w:binData\b[^>]*w:name=["']([^"']+)["'][^>]*>([\s\S]*?)<\/w:binData>/gi)) {
      const name = m[1];
      const b64 = m[2].replace(/\s+/g, '');
      const mime = guessMimeFromFilename(name) ?? 'image/png';
      if (mime === 'image/x-wmf' || mime === 'image/x-emf') continue;
      const compressed = await compressImageDataUrl(`data:${mime};base64,${b64}`, 720, 0.74, 92_000);
      binMap.set(name, compressed);
    }
    let resolvedCount = 0;
    const htmlWithImgs = text.replace(
      /<v:imagedata\b[^>]*src=["']([^"']+)["'][^>]*\/?>/gi,
      (full, src: string) => {
        const mapped = binMap.get(src) ?? binMap.get(src.replace(/^wordml:\/\//i, ''));
        if (mapped) {
          resolvedCount++;
          return `<img src="${escapeHtmlAttr(mapped)}" alt="Gambar dokumen" />`;
        }
        return full;
      }
    );
    return { html: htmlWithImgs, imageCount: resolvedCount };
  }

  // Case 3: HTML disguised as .doc (common from web/Moodle exports)
  const { html, imageCount } = await extractHtmlWithCompressedImages(text);
  return { html, imageCount };
}
