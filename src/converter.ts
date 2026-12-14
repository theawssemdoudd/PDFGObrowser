import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import type { ConvertOptions, ConvertResult, StagedFile } from './types.js';

const execFileAsync = promisify(execFile);

const FONT_CANDIDATES = [
  path.resolve(process.cwd(), 'data/cairo.ttf'),
  path.resolve(process.cwd(), 'public/static/cairo.ttf'),
];
const SRGB_ICC_PATH = '/usr/share/color/icc/ghostscript/srgb.icc';
const MAX_EXTRACT_PIXELS = 64_000_000;
const MAX_INFLATE_BYTES = 32 * 1024 * 1024;
const OCR_LANG_PATTERN = /^[a-z]{3}(\+[a-z]{3})*$/;

export class ClientError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'ClientError';
    this.statusCode = statusCode;
  }
}

function checkAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    const err = new Error('Cancelled');
    err.name = 'AbortError';
    throw err;
  }
}

async function resolveFontBytes(): Promise<Buffer | null> {
  for (const candidate of FONT_CANDIDATES) {
    try {
      return await fs.readFile(candidate);
    } catch {
      // try next font path
    }
  }
  return null;
}

async function loadSharp() {
  try {
    const mod = await import('sharp');
    return mod.default;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new ClientError(503, `Image processing engine is unavailable on this server (${msg}).`);
  }
}

export function safeStem(name: string): string {
  const base = path.parse(name).name;
  const cleaned = base.replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(0, 90);
  return cleaned || 'converted';
}

export function parseRanges(spec: string, total: number): number[] {
  const out: number[] = [];
  for (const rawToken of (spec || '').split(',')) {
    const token = rawToken.trim();
    if (!token) continue;
    const match = token.match(/^(?:(\d*)\s*-\s*(\d*)|(\d+))$/);
    if (!match) {
      throw new ClientError(400, `Invalid page range: ${token}`);
    }
    let a: number;
    let b: number;
    if (match[3]) {
      a = b = Number.parseInt(match[3], 10);
    } else {
      a = match[1] ? Number.parseInt(match[1], 10) : 1;
      b = match[2] ? Number.parseInt(match[2], 10) : total;
    }
    if (a < 1 || b < a || b > total) {
      throw new ClientError(400, `Page range ${token} is outside 1-${total}`);
    }
    for (let i = a - 1; i < b; i++) {
      out.push(i);
    }
  }
  if (out.length === 0) {
    throw new ClientError(400, 'Please enter page numbers or ranges, e.g. 1,3,5-8');
  }
  return Array.from(new Set(out));
}

export async function findBinary(name: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('which', [name], { timeout: 5000 });
    const found = stdout.trim();
    return found || null;
  } catch {
    return null;
  }
}

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pdfgo-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

async function assertReadablePdf(pdfBuffer: Buffer, filename: string) {
  const head = pdfBuffer.subarray(0, 1024).toString('latin1');
  if (!head.includes('%PDF-')) {
    throw new ClientError(422, `${filename}: invalid or corrupted PDF file.`);
  }
  const { PDFDocument } = await import('pdf-lib');
  try {
    const doc = await PDFDocument.load(pdfBuffer, { ignoreEncryption: false });
    if (doc.isEncrypted) {
      throw new ClientError(
        422,
        `${filename}: password-protected or encrypted PDFs are not supported. Please unlock the file first.`
      );
    }
    if (doc.getPageCount() === 0) {
      throw new ClientError(422, `${filename}: PDF contains no pages.`);
    }
    return doc;
  } catch (err) {
    if (err instanceof ClientError) throw err;
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('encrypt') || msg.includes('password')) {
      throw new ClientError(
        422,
        `${filename}: password-protected or encrypted PDFs are not supported. Please unlock the file first.`
      );
    }
    throw new ClientError(422, `${filename}: invalid or corrupted PDF file.`);
  }
}

interface PositionedSpan {
  str: string;
  x: number;
  endX: number;
  y: number;
  h: number;
  hasEOL: boolean;
}

interface StructuredRow {
  text: string;
  cells: { text: string; x: number }[];
  maxH: number;
}

interface StructuredPage {
  lines: string[];
  tableRows: string[][];
  richRows: StructuredRow[];
  medianH: number;
}

function clusterColumnPositions(rows: StructuredRow[], tolerance = 18): number[] {
  const xs: number[] = [];
  for (const row of rows) {
    if (row.cells.length < 2) continue;
    for (const c of row.cells) {
      xs.push(c.x);
    }
  }
  xs.sort((a, b) => a - b);
  const clusters: number[] = [];
  for (const x of xs) {
    if (clusters.length === 0 || x - clusters[clusters.length - 1] > tolerance) {
      clusters.push(x);
    }
  }
  return clusters;
}

async function extractPdfStructuredPages(
  pdfBuffer: Buffer,
  signal?: AbortSignal
): Promise<StructuredPage[]> {
  const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  let doc;
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(pdfBuffer),
    useSystemFonts: true,
    verbosity: 0,
  });
  try {
    doc = await loadingTask.promise;
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('password') || msg.includes('encrypt')) {
      throw new ClientError(422, 'Password-protected PDFs are not supported. Please unlock the file first.');
    }
    throw new ClientError(422, 'Could not read PDF file — it may be corrupted.');
  }

  try {
    const pages: StructuredPage[] = [];
    for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
      checkAborted(signal);
      const page = await doc.getPage(pageNum);
      const textContent = await page.getTextContent();

      const rawSpans: PositionedSpan[] = [];
      const heights: number[] = [];
      for (const item of textContent.items) {
        if (!('str' in item)) continue;
        const text = item.str;
        const x = Array.isArray(item.transform) ? Number(item.transform[4]) || 0 : 0;
        const y = Array.isArray(item.transform) ? Number(item.transform[5]) || 0 : 0;
        const h = Array.isArray(item.transform) ? Math.abs(Number(item.transform[3])) || 10 : 10;
        const w = typeof item.width === 'number' && item.width >= 0 ? item.width : text.length * h * 0.5;
        if (!text && !item.hasEOL) continue;
        if (text.trim()) heights.push(h);
        rawSpans.push({ str: text, x, endX: x + w, y, h, hasEOL: Boolean(item.hasEOL) });
      }

      heights.sort((a, b) => a - b);
      const medianH = heights.length ? heights[Math.floor(heights.length / 2)] : 10;

      // Group spans onto rows by Y proximity
      const rowGroups: PositionedSpan[][] = [];
      for (const span of rawSpans) {
        const lastRow = rowGroups[rowGroups.length - 1];
        if (!lastRow) {
          rowGroups.push([span]);
          continue;
        }
        const refY = lastRow[0].y;
        const tol = Math.max(2.5, span.h * 0.35);
        if (Math.abs(span.y - refY) <= tol) {
          lastRow.push(span);
        } else {
          rowGroups.push([span]);
        }
      }

      const lines: string[] = [];
      const tableRows: string[][] = [];
      const richRows: StructuredRow[] = [];

      for (const row of rowGroups) {
        const nonEmpty = row.filter((r) => r.str.trim().length > 0);
        if (nonEmpty.length === 0) continue;
        nonEmpty.sort((a, b) => a.x - b.x);

        const rowMaxH = Math.max(...nonEmpty.map((r) => r.h));
        const cells: { text: string; x: number }[] = [];
        let curCell = nonEmpty[0].str;
        let curCellX = nonEmpty[0].x;
        let lineText = nonEmpty[0].str;
        let prevEnd = nonEmpty[0].endX;
        const gapColThreshold = Math.max(10, nonEmpty[0].h * 1.15);

        for (let i = 1; i < nonEmpty.length; i++) {
          const item = nonEmpty[i];
          const gap = item.x - prevEnd;
          if (gap > gapColThreshold) {
            cells.push({ text: curCell.trim(), x: curCellX });
            curCell = item.str;
            curCellX = item.x;
            lineText += '  ' + item.str;
          } else {
            const sep = !curCell.endsWith(' ') && !item.str.startsWith(' ') && gap > 1.2 ? ' ' : '';
            curCell += sep + item.str;
            lineText += sep + item.str;
          }
          prevEnd = Math.max(prevEnd, item.endX);
        }
        cells.push({ text: curCell.trim(), x: curCellX });

        const cleanLine = lineText.trim();
        if (cleanLine) {
          lines.push(cleanLine);
          if (cells.length === 1 && /\s{2,}/.test(cells[0].text)) {
            const splitCells = cells[0].text
              .split(/\s{2,}/)
              .map((c) => c.trim())
              .filter(Boolean);
            tableRows.push(splitCells);
            richRows.push({
              text: cleanLine,
              cells: splitCells.map((c, idx) => ({ text: c, x: cells[0].x + idx * 90 })),
              maxH: rowMaxH,
            });
          } else {
            const cleanCells = cells.filter((c) => c.text.length > 0);
            tableRows.push(cleanCells.map((c) => c.text));
            richRows.push({
              text: cleanLine,
              cells: cleanCells,
              maxH: rowMaxH,
            });
          }
        }
      }

      // Re-align sparse multi-column table rows onto detected page column X anchors
      const colAnchors = clusterColumnPositions(richRows);
      const alignedTableRows =
        colAnchors.length >= 2
          ? richRows.map((rr) => {
              if (rr.cells.length <= 1) return rr.cells.map((c) => c.text);
              const out = new Array<string>(colAnchors.length).fill('');
              for (const cell of rr.cells) {
                let bestCol = 0;
                let bestDist = Infinity;
                for (let cIdx = 0; cIdx < colAnchors.length; cIdx++) {
                  const dist = Math.abs(cell.x - colAnchors[cIdx]);
                  if (dist < bestDist) {
                    bestDist = dist;
                    bestCol = cIdx;
                  }
                }
                out[bestCol] = out[bestCol] ? `${out[bestCol]} ${cell.text}` : cell.text;
              }
              while (out.length > 0 && !out[out.length - 1]) out.pop();
              return out;
            })
          : tableRows;

      pages.push({ lines, tableRows: alignedTableRows, richRows, medianH });
    }
    return pages;
  } finally {
    await loadingTask.destroy();
  }
}

export async function extractPdfPagesText(pdfBuffer: Buffer, signal?: AbortSignal): Promise<string[]> {
  const structured = await extractPdfStructuredPages(pdfBuffer, signal);
  return structured.map((p) => p.lines.join('\n'));
}

async function renderPdfPagesWithGs(pdfBuffer: Buffer, dpi: number, signal?: AbortSignal): Promise<Buffer[]> {
  await assertReadablePdf(pdfBuffer, 'Input PDF');
  const gs = await findBinary('gs');
  if (!gs) {
    throw new ClientError(503, 'Ghostscript is required for PDF rasterization on this server.');
  }
  const safeDpi = Math.max(72, Math.min(300, Math.round(dpi || 150)));
  return withTempDir(async (dir) => {
    const src = path.join(dir, 'input.pdf');
    const outPattern = path.join(dir, 'page_%04d.png');
    await fs.writeFile(src, pdfBuffer);
    try {
      await execFileAsync(
        gs,
        [
          '-dSAFER',
          '-dBATCH',
          '-dNOPAUSE',
          '-dPDFSTOPONERROR',
          '-sDEVICE=png16m',
          `-r${safeDpi}`,
          `-sOutputFile=${outPattern}`,
          src,
        ],
        { timeout: 120000, signal }
      );
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') throw err;
      throw new ClientError(422, 'Failed to render PDF pages — the document may be encrypted or damaged.');
    }
    const entries = (await fs.readdir(dir))
      .filter((f) => f.startsWith('page_') && f.endsWith('.png'))
      .sort();
    if (entries.length === 0) {
      throw new ClientError(422, 'Failed to render PDF pages.');
    }
    return Promise.all(entries.map((entry) => fs.readFile(path.join(dir, entry))));
  });
}

async function decodeHeicToPng(buffer: Buffer, signal?: AbortSignal): Promise<Buffer> {
  const sharp = await loadSharp();
  try {
    return await sharp(buffer).png().toBuffer();
  } catch {
    // sharp prebuilt libvips often supports AVIF but not Apple HEVC HEIC
  }

  try {
    const { default: heicConvert } = await import('heic-convert');
    const pngBuf = await heicConvert({ buffer, format: 'PNG' });
    return await sharp(pngBuf).png().toBuffer();
  } catch {
    // Fallback to ImageMagick if available
  }

  const magick = (await findBinary('convert')) || (await findBinary('magick'));
  if (magick) {
    return withTempDir(async (dir) => {
      const src = path.join(dir, 'input.heic');
      const dst = path.join(dir, 'output.png');
      await fs.writeFile(src, buffer);
      await execFileAsync(magick, [src, dst], { timeout: 60000, signal });
      return fs.readFile(dst);
    });
  }

  throw new ClientError(422, 'Could not decode HEIC/HEIF image — unsupported codec or corrupted file.');
}

async function decodeBmpToPng(buffer: Buffer, signal?: AbortSignal): Promise<Buffer> {
  const sharp = await loadSharp();
  // Pure TypeScript uncompressed 24-bit and 32-bit BMP decoder
  if (buffer.length >= 54 && buffer.toString('ascii', 0, 2) === 'BM') {
    const pixelOffset = buffer.readUInt32LE(10);
    const dibSize = buffer.readUInt32LE(14);
    if (dibSize >= 40 && buffer.length >= 34) {
      const width = buffer.readInt32LE(18);
      const rawHeight = buffer.readInt32LE(22);
      const planes = buffer.readUInt16LE(26);
      const bpp = buffer.readUInt16LE(28);
      const compression = buffer.readUInt32LE(30);
      const topDown = rawHeight < 0;
      const height = Math.abs(rawHeight);

      if (
        planes === 1 &&
        (compression === 0 || compression === 3) &&
        (bpp === 24 || bpp === 32) &&
        width > 0 &&
        height > 0 &&
        width * height <= MAX_EXTRACT_PIXELS
      ) {
        const rowStride = Math.floor((bpp * width + 31) / 32) * 4;
        if (pixelOffset + rowStride * height <= buffer.length) {
          const rgba = Buffer.alloc(width * height * 4);
          for (let y = 0; y < height; y++) {
            const srcRow = topDown ? y : height - 1 - y;
            const rowStart = pixelOffset + srcRow * rowStride;
            for (let x = 0; x < width; x++) {
              const srcIdx = rowStart + x * (bpp / 8);
              const dstIdx = (y * width + x) * 4;
              rgba[dstIdx] = buffer[srcIdx + 2];
              rgba[dstIdx + 1] = buffer[srcIdx + 1];
              rgba[dstIdx + 2] = buffer[srcIdx];
              rgba[dstIdx + 3] = bpp === 32 && compression === 0 ? buffer[srcIdx + 3] || 255 : 255;
            }
          }
          return sharp(rgba, { raw: { width, height, channels: 4 } }).png().toBuffer();
        }
      }
    }
  }

  const magick = (await findBinary('convert')) || (await findBinary('magick'));
  if (magick) {
    return withTempDir(async (dir) => {
      const src = path.join(dir, 'input.bmp');
      const dst = path.join(dir, 'output.png');
      await fs.writeFile(src, buffer);
      await execFileAsync(magick, [src, dst], { timeout: 60000, signal });
      return fs.readFile(dst);
    });
  }

  throw new ClientError(422, 'Unsupported or corrupted BMP image.');
}

async function normalizeImageForSharp(
  file: StagedFile,
  density: number,
  signal?: AbortSignal
): Promise<{ buffer: Buffer; isSvg: boolean }> {
  const ext = path.extname(file.name).toLowerCase();
  if (ext === '.heic' || ext === '.heif') {
    return { buffer: await decodeHeicToPng(file.data, signal), isSvg: false };
  }
  if (ext === '.bmp') {
    return { buffer: await decodeBmpToPng(file.data, signal), isSvg: false };
  }
  if (ext === '.svg') {
    const rawSvg = file.data.toString('utf-8');
    if (!/<svg[\s>]/i.test(rawSvg)) {
      throw new ClientError(422, `${file.name}: invalid SVG file.`);
    }
    return { buffer: file.data, isSvg: true };
  }
  return { buffer: file.data, isSvg: false };
}

export async function prepareImageForAi(
  buffer: Buffer,
  filename: string,
  signal?: AbortSignal
): Promise<{ data: Buffer; mimeType: string }> {
  const sharp = await loadSharp();
  const normalized = await normalizeImageForSharp({ name: filename, data: buffer }, 150, signal);
  const pipeline = normalized.isSvg
    ? sharp(normalized.buffer, { density: 150 }).resize({ width: 1200, withoutEnlargement: true })
    : sharp(normalized.buffer).rotate().resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true });
  const jpegBuf = await pipeline.flatten({ background: '#ffffff' }).jpeg({ quality: 82 }).toBuffer();
  return { data: jpegBuf, mimeType: 'image/jpeg' };
}

async function textToPdf(text: string): Promise<Buffer> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const { default: fontkit } = await import('@pdf-lib/fontkit');

  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);

  const fontBytes = await resolveFontBytes();
  const font = fontBytes
    ? await pdfDoc.embedFont(fontBytes, { subset: true })
    : await pdfDoc.embedFont(StandardFonts.Helvetica);

  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const marginX = 42;
  const marginTop = 48;
  const marginBottom = 45;
  const fontSize = 10;
  const lineHeight = 15;
  const maxWidth = pageWidth - marginX * 2;

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - marginTop;

  const rawLines = (text || '').split(/\r?\n/);
  if (rawLines.length === 0) rawLines.push('');

  for (const rawLine of rawLines) {
    const chunks: string[] = [];
    if (!rawLine) {
      chunks.push('');
    } else {
      let current = '';
      for (const ch of rawLine) {
        const candidate = current + ch;
        let width = 0;
        try {
          width = font.widthOfTextAtSize(candidate, fontSize);
        } catch {
          width = candidate.length * 6;
        }
        if (width > maxWidth && current.length > 0) {
          chunks.push(current);
          current = ch;
        } else {
          current = candidate;
        }
      }
      if (current) chunks.push(current);
    }

    for (const chunk of chunks) {
      if (y < marginBottom) {
        page = pdfDoc.addPage([pageWidth, pageHeight]);
        y = pageHeight - marginTop;
      }
      if (chunk) {
        try {
          page.drawText(chunk, {
            x: marginX,
            y,
            size: fontSize,
            font,
            color: rgb(0.1, 0.12, 0.16),
          });
        } catch {
          const ascii = chunk.replace(/[^\x20-\x7E]/g, '?');
          page.drawText(ascii, {
            x: marginX,
            y,
            size: fontSize,
            font,
            color: rgb(0.1, 0.12, 0.16),
          });
        }
      }
      y -= lineHeight;
    }
  }

  const saved = await pdfDoc.save();
  return Buffer.from(saved);
}

async function imageToPdf(files: StagedFile[], dpi = 150, signal?: AbortSignal): Promise<Buffer> {
  const { PDFDocument } = await import('pdf-lib');
  const sharp = await loadSharp();
  const safeDpi = Math.max(72, Math.min(300, Math.round(dpi || 150)));
  const pdfDoc = await PDFDocument.create();

  for (const file of files) {
    checkAborted(signal);
    try {
      const normalized = await normalizeImageForSharp(file, safeDpi, signal);
      const pipeline = normalized.isSvg
        ? sharp(normalized.buffer, { density: safeDpi }).resize({ width: 1800, withoutEnlargement: true })
        : sharp(normalized.buffer);

      const meta = await pipeline.metadata();
      const useJpeg = meta.format === 'jpeg' && !meta.hasAlpha;
      const imgBuffer = useJpeg
        ? await pipeline.jpeg({ quality: 92 }).toBuffer()
        : await pipeline.flatten({ background: '#ffffff' }).png().toBuffer();

      const embedded = useJpeg
        ? await pdfDoc.embedJpg(imgBuffer)
        : await pdfDoc.embedPng(imgBuffer);

      const widthPt = (embedded.width * 72) / safeDpi;
      const heightPt = (embedded.height * 72) / safeDpi;
      const page = pdfDoc.addPage([widthPt, heightPt]);
      page.drawImage(embedded, { x: 0, y: 0, width: widthPt, height: heightPt });
    } catch (err) {
      if (err instanceof ClientError || (err instanceof Error && err.name === 'AbortError')) throw err;
      throw new ClientError(422, `Failed to process image ${file.name}. Ensure the file is valid and not corrupted.`);
    }
  }

  if (pdfDoc.getPageCount() === 0) {
    throw new ClientError(422, 'No supported images found.');
  }

  const saved = await pdfDoc.save();
  return Buffer.from(saved);
}

async function extractImagesFromPdf(pdfBuffer: Buffer, signal?: AbortSignal): Promise<Buffer> {
  const { PDFName, PDFNumber, PDFRawStream } = await import('pdf-lib');
  const { default: JSZip } = await import('jszip');
  const sharp = await loadSharp();

  const pdfDoc = await assertReadablePdf(pdfBuffer, 'Input PDF');
  const zip = new JSZip();
  let count = 0;

  for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    checkAborted(signal);
    if (!(obj instanceof PDFRawStream)) continue;
    const subtype = obj.dict.get(PDFName.of('Subtype'));
    if (subtype !== PDFName.of('Image')) continue;

    const filterObj = obj.dict.get(PDFName.of('Filter'));
    const filterName = filterObj instanceof PDFName ? filterObj.decodeText() : '';
    const raw = Buffer.from(obj.contents);

    if (filterName === 'DCTDecode') {
      count += 1;
      zip.file(`image_${count}.jpg`, raw);
      continue;
    }

    if (filterName === 'JPXDecode') {
      count += 1;
      zip.file(`image_${count}.jp2`, raw);
      continue;
    }

    const widthObj = obj.dict.get(PDFName.of('Width'));
    const heightObj = obj.dict.get(PDFName.of('Height'));
    const width = widthObj instanceof PDFNumber ? widthObj.asNumber() : 0;
    const height = heightObj instanceof PDFNumber ? heightObj.asNumber() : 0;

    if (width > 0 && height > 0 && width * height <= MAX_EXTRACT_PIXELS) {
      try {
        const decoded =
          filterName === 'FlateDecode'
            ? zlib.inflateSync(raw, { maxOutputLength: MAX_INFLATE_BYTES })
            : raw;
        const expectedRgb = width * height * 3;
        const expectedGray = width * height;
        const expectedRgba = width * height * 4;
        let channels: 1 | 3 | 4 | null = null;
        if (decoded.length === expectedRgb) channels = 3;
        else if (decoded.length === expectedGray) channels = 1;
        else if (decoded.length === expectedRgba) channels = 4;

        if (channels) {
          const png = await sharp(decoded, {
            raw: { width, height, channels },
          })
            .png()
            .toBuffer();
          count += 1;
          zip.file(`image_${count}.png`, png);
        }
      } catch {
        // Skip unsupported color spaces, decompression-capped streams, or predictors
      }
    }
  }

  if (count === 0) {
    throw new ClientError(422, 'No embedded images found in this PDF.');
  }

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

async function libreOfficeConvert(
  files: StagedFile[],
  outExt: string,
  signal?: AbortSignal
): Promise<{ data: Buffer; name: string }> {
  const bin = await findBinary('libreoffice');
  if (!bin) {
    throw new ClientError(503, 'Office conversion requires LibreOffice, which is not installed on this server.');
  }
  return withTempDir(async (dir) => {
    const inp = path.join(dir, 'in');
    const out = path.join(dir, 'out');
    const profile = path.join(dir, 'profile');
    await fs.mkdir(inp, { recursive: true });
    await fs.mkdir(out, { recursive: true });

    const inputPaths: string[] = [];
    for (const file of files) {
      const safeName = path.basename(file.name).replace(/[^\p{L}\p{N}._-]+/gu, '_') || 'document';
      const target = path.join(inp, safeName);
      await fs.writeFile(target, file.data);
      inputPaths.push(target);
    }

    try {
      await execFileAsync(
        bin,
        [
          `-env:UserInstallation=file://${profile}`,
          '--headless',
          '--norestore',
          '--convert-to',
          outExt,
          '--outdir',
          out,
          ...inputPaths,
        ],
        { timeout: 120000, signal }
      );
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') throw err;
      throw new ClientError(422, 'Office document conversion failed. Ensure the file is valid and not password-protected.');
    }

    const results = await fs.readdir(out);
    if (results.length === 0) {
      throw new ClientError(422, 'Office conversion produced no output.');
    }
    const resultPath = path.join(out, results[0]);
    return {
      data: await fs.readFile(resultPath),
      name: results[0],
    };
  });
}

function stripHtmlToText(input: string): string {
  return input
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/(p|div|h1|h2|h3|h4|h5|h6|li|tr|section|article|br)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function stripRtfToText(input: string): string {
  return input
    .replace(/\\par[d]?/g, '\n')
    .replace(/\\tab/g, '\t')
    .replace(/\\'([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/\{\*?\\[^{}]*\}/g, '')
    .replace(/\\[a-zA-Z]+-?\d* ?/g, '')
    .replace(/[{}]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function stripMarkdownToReadable(input: string): string {
  return input
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '│ ')
    .replace(/^\s*[-*+]\s+/gm, '• ')
    .replace(/```[^\n]*\n([\s\S]*?)```/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .trim();
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

export async function convertFiles(
  slug: string,
  files: StagedFile[],
  opts: ConvertOptions
): Promise<ConvertResult> {
  const signal = opts.signal;
  checkAborted(signal);

  const [first] = files;
  const stem = safeStem(first.name);
  const ext = path.extname(first.name).toLowerCase().replace(/^\./, '');
  const quality = Math.max(10, Math.min(100, Number(opts.quality) || 90));
  const dpi = Math.max(72, Math.min(300, Number(opts.dpi) || 150));

  if (slug === 'pdf-merge') {
    const { PDFDocument } = await import('pdf-lib');
    const merged = await PDFDocument.create();
    for (const file of files) {
      checkAborted(signal);
      const src = await assertReadablePdf(file.data, file.name);
      const copied = await merged.copyPages(src, src.getPageIndices());
      copied.forEach((p) => merged.addPage(p));
    }
    return {
      data: Buffer.from(await merged.save()),
      filename: `${stem}_merged.pdf`,
      mimeType: 'application/pdf',
    };
  }

  if (slug === 'pdf-split' || slug === 'pdf-extract-pages') {
    const { PDFDocument } = await import('pdf-lib');
    const { default: JSZip } = await import('jszip');
    const src = await assertReadablePdf(first.data, first.name);
    const total = src.getPageCount();
    const spec = opts.ranges || (slug === 'pdf-split' ? `1-${total}` : '');
    const selected = parseRanges(spec, total);

    if (slug === 'pdf-extract-pages') {
      const out = await PDFDocument.create();
      const copied = await out.copyPages(src, selected);
      copied.forEach((p) => out.addPage(p));
      return {
        data: Buffer.from(await out.save()),
        filename: `${stem}_pages.pdf`,
        mimeType: 'application/pdf',
      };
    }

    const zip = new JSZip();
    for (const idx of selected) {
      checkAborted(signal);
      const single = await PDFDocument.create();
      const [page] = await single.copyPages(src, [idx]);
      single.addPage(page);
      zip.file(`${stem}_page_${idx + 1}.pdf`, Buffer.from(await single.save()));
    }
    return {
      data: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }),
      filename: `${stem}_split.zip`,
      mimeType: 'application/zip',
    };
  }

  if (slug === 'pdf-compress') {
    const doc = await assertReadablePdf(first.data, first.name);
    const gs = await findBinary('gs');
    const level = opts.compression || 'medium';
    if (gs) {
      const preset = level === 'high' ? '/screen' : level === 'low' ? '/printer' : '/ebook';
      const compressed = await withTempDir(async (dir) => {
        const src = path.join(dir, 'source.pdf');
        const dst = path.join(dir, 'compressed.pdf');
        await fs.writeFile(src, first.data);
        try {
          await execFileAsync(
            gs,
            [
              '-dSAFER',
              '-sDEVICE=pdfwrite',
              '-dCompatibilityLevel=1.4',
              `-dPDFSETTINGS=${preset}`,
              '-dNOPAUSE',
              '-dQUIET',
              '-dBATCH',
              '-dPDFSTOPONERROR',
              `-sOutputFile=${dst}`,
              src,
            ],
            { timeout: 120000, signal }
          );
          return await fs.readFile(dst);
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') throw err;
          return null;
        }
      });

      if (compressed && compressed.length > 0) {
        await assertReadablePdf(compressed, `${stem}_compressed.pdf`);
        if (compressed.length >= first.data.length) {
          return {
            data: first.data,
            filename: `${stem}_compressed.pdf`,
            mimeType: 'application/pdf',
            note: 'File is already well-optimized — original smaller file was kept.',
          };
        }
        return {
          data: compressed,
          filename: `${stem}_compressed.pdf`,
          mimeType: 'application/pdf',
        };
      }
    }

    const saved = Buffer.from(await doc.save({ useObjectStreams: true }));
    if (saved.length >= first.data.length) {
      return {
        data: first.data,
        filename: `${stem}_compressed.pdf`,
        mimeType: 'application/pdf',
        note: 'File is already well-optimized — original smaller file was kept.',
      };
    }
    return {
      data: saved,
      filename: `${stem}_compressed.pdf`,
      mimeType: 'application/pdf',
    };
  }

  if (slug === 'pdf-ocr') {
    const lang = String(opts.ocr_lang || 'ara+eng').trim();
    if (!OCR_LANG_PATTERN.test(lang)) {
      throw new ClientError(400, 'Invalid OCR language code.');
    }
    const tesseract = await findBinary('tesseract');
    if (!tesseract) {
      throw new ClientError(503, 'OCR engine (Tesseract) is unavailable on this server.');
    }
    const { PDFDocument } = await import('pdf-lib');
    const pngPages = await renderPdfPagesWithGs(first.data, 150, signal);
    const merged = await PDFDocument.create();
    await withTempDir(async (dir) => {
      for (let i = 0; i < pngPages.length; i++) {
        checkAborted(signal);
        const imgPath = path.join(dir, `page_${i}.png`);
        const outBase = path.join(dir, `page_${i}_out`);
        await fs.writeFile(imgPath, pngPages[i]);
        try {
          await execFileAsync(tesseract, [imgPath, outBase, '-l', lang, 'pdf'], {
            timeout: 120000,
            signal,
          });
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') throw err;
          throw new ClientError(503, `OCR failed for language "${lang}". Ensure the corresponding Tesseract language pack is installed.`);
        }
        const ocrPdf = await PDFDocument.load(await fs.readFile(`${outBase}.pdf`));
        const copied = await merged.copyPages(ocrPdf, ocrPdf.getPageIndices());
        copied.forEach((p) => merged.addPage(p));
      }
    });
    return {
      data: Buffer.from(await merged.save()),
      filename: `${stem}_searchable.pdf`,
      mimeType: 'application/pdf',
    };
  }

  if (slug === 'pdf-extract-images') {
    const zipBuffer = await extractImagesFromPdf(first.data, signal);
    return {
      data: zipBuffer,
      filename: `${stem}_images.zip`,
      mimeType: 'application/zip',
    };
  }

  if (slug === 'pdf-to-txt') {
    const pages = await extractPdfPagesText(first.data, signal);
    const joined = pages.join('\n\n').trim();
    if (!joined) {
      throw new ClientError(
        422,
        'No selectable text found in this PDF. It appears to be a scanned or image-only PDF — try OCR Searchable PDF instead.'
      );
    }
    return {
      data: Buffer.from(joined, 'utf-8'),
      filename: `${stem}.txt`,
      mimeType: 'text/plain; charset=utf-8',
    };
  }

  if (slug === 'pdf-to-html') {
    const pages = await extractPdfPagesText(first.data, signal);
    const hasText = pages.some((p) => p.trim().length > 0);
    if (!hasText) {
      throw new ClientError(422, 'No selectable text found in this PDF. Try OCR Searchable PDF first.');
    }
    const htmlDoc = `<!doctype html><html lang="en" dir="auto"><meta charset="utf-8"><title>${escapeHtml(stem)}</title><style>body{font-family:system-ui,sans-serif;max-width:860px;margin:2rem auto;padding:0 1rem;line-height:1.6}section{margin-bottom:2rem;padding-bottom:1.5rem;border-bottom:1px solid #e5e7eb}pre{white-space:pre-wrap;font-family:inherit}</style>${pages
      .map((p, i) => `<section dir="auto"><h2>Page ${i + 1}</h2><pre dir="auto">${escapeHtml(p)}</pre></section>`)
      .join('')}</html>`;
    return {
      data: Buffer.from(htmlDoc, 'utf-8'),
      filename: `${stem}.html`,
      mimeType: 'text/html; charset=utf-8',
    };
  }

  if (slug === 'pdf-to-jpg' || slug === 'pdf-to-png' || slug === 'pdf-to-webp') {
    const { default: JSZip } = await import('jszip');
    const sharp = await loadSharp();
    const fmt = slug === 'pdf-to-jpg' ? 'jpg' : slug === 'pdf-to-png' ? 'png' : 'webp';
    const pngPages = await renderPdfPagesWithGs(first.data, dpi, signal);

    const convertPage = async (png: Buffer): Promise<Buffer> => {
      if (fmt === 'png') return png;
      if (fmt === 'jpg') return sharp(png).jpeg({ quality }).toBuffer();
      return sharp(png).webp({ quality }).toBuffer();
    };

    if (pngPages.length === 1) {
      const out = await convertPage(pngPages[0]);
      return {
        data: out,
        filename: `${stem}.${fmt}`,
        mimeType: fmt === 'jpg' ? 'image/jpeg' : `image/${fmt}`,
      };
    }

    const zip = new JSZip();
    for (let i = 0; i < pngPages.length; i++) {
      checkAborted(signal);
      const pageBuf = await convertPage(pngPages[i]);
      zip.file(`page_${String(i + 1).padStart(3, '0')}.${fmt}`, pageBuf);
    }
    return {
      data: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }),
      filename: `${stem}_pages.zip`,
      mimeType: 'application/zip',
    };
  }

  if (
    slug === 'images-to-pdf' ||
    slug === 'jpg-to-pdf' ||
    slug === 'png-to-pdf' ||
    slug === 'webp-to-pdf' ||
    slug === 'heic-to-pdf' ||
    slug === 'bmp-to-pdf' ||
    slug === 'gif-to-pdf'
  ) {
    return {
      data: await imageToPdf(files, dpi, signal),
      filename: `${stem}.pdf`,
      mimeType: 'application/pdf',
    };
  }

  if (
    slug === 'image-converter' ||
    slug === 'png-to-jpg' ||
    slug === 'webp-to-jpg' ||
    slug === 'heic-to-jpg' ||
    slug === 'jpg-to-png' ||
    slug === 'heic-to-png' ||
    slug === 'jpg-to-webp' ||
    slug === 'svg-to-png' ||
    slug === 'svg-to-jpg'
  ) {
    const sharp = await loadSharp();
    const requestedTarget = String(opts.target_format || '').toLowerCase();
    const targetFmt =
      requestedTarget === 'jpg' || requestedTarget === 'png' || requestedTarget === 'webp'
        ? requestedTarget
        : slug.endsWith('-to-jpg')
          ? 'jpg'
          : slug.endsWith('-to-webp')
            ? 'webp'
            : 'png';
    try {
      const normalized = await normalizeImageForSharp(first, 150, signal);
      const pipeline = normalized.isSvg
        ? sharp(normalized.buffer, { density: 150 }).resize({ width: 1800, withoutEnlargement: true })
        : sharp(normalized.buffer);

      let out: Buffer;
      if (targetFmt === 'jpg') {
        out = await pipeline.flatten({ background: '#ffffff' }).jpeg({ quality }).toBuffer();
      } else if (targetFmt === 'png') {
        out = await pipeline.png().toBuffer();
      } else {
        out = await pipeline.webp({ quality }).toBuffer();
      }

      return {
        data: out,
        filename: `${stem}.${targetFmt}`,
        mimeType: targetFmt === 'jpg' ? 'image/jpeg' : `image/${targetFmt}`,
      };
    } catch (err) {
      if (err instanceof ClientError || (err instanceof Error && err.name === 'AbortError')) throw err;
      throw new ClientError(422, `Image conversion failed for ${first.name}. Ensure the file is a valid image.`);
    }
  }

  if (slug === 'image-enhance-edit') {
    const sharp = await loadSharp();
    const requestedTarget = String(opts.target_format || '').toLowerCase();
    const targetFmt =
      requestedTarget === 'jpg' || requestedTarget === 'webp' || requestedTarget === 'png'
        ? requestedTarget
        : 'png';

    interface ImageEditPayload {
      autoEnhance?: boolean;
      preset?: 'none' | 'clarity' | 'lowlight' | 'vivid';
      denoise?: boolean;
      upscale?: number;
      brightness?: number;
      contrast?: number;
      saturation?: number;
      hue?: number;
      sharpen?: number;
      blur?: number;
      filter?: 'none' | 'grayscale' | 'sepia' | 'warm' | 'cool' | 'vivid';
      rotate?: number;
      flipH?: boolean;
      flipV?: boolean;
      crop?: { xPct?: number; yPct?: number; wPct?: number; hPct?: number } | null;
      resizeWidth?: number;
      resizeHeight?: number;
      overlayDataUrl?: string;
    }

    let edits: ImageEditPayload = {};
    if (opts.image_edits) {
      try {
        const parsed = JSON.parse(opts.image_edits) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          edits = parsed as ImageEditPayload;
        }
      } catch {
        throw new ClientError(400, 'Invalid image edit instructions.');
      }
    }

    const clampNum = (v: unknown, min: number, max: number, fallback = 0) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
    };

    try {
      const normalized = await normalizeImageForSharp(first, 150, signal);
      const base = normalized.isSvg
        ? sharp(normalized.buffer, { density: 150 }).resize({ width: 1800, withoutEnlargement: true })
        : sharp(normalized.buffer).rotate();

      const oriented = await base.png().toBuffer({ resolveWithObject: true });
      checkAborted(signal);

      // 1. Geometric transforms (rotate / flip)
      let geo = sharp(oriented.data);
      const rot = (((Number(edits.rotate) || 0) % 360) + 360) % 360;
      if (rot === 90 || rot === 180 || rot === 270) {
        geo = geo.rotate(rot);
      }
      if (edits.flipV) geo = geo.flip();
      if (edits.flipH) geo = geo.flop();

      const geoRes = await geo.png().toBuffer({ resolveWithObject: true });
      let currBuf = geoRes.data;
      let currW = geoRes.info.width;
      let currH = geoRes.info.height;
      checkAborted(signal);

      // 2. Crop (percentage coordinates on rotated/flipped frame)
      if (edits.crop && typeof edits.crop === 'object') {
        const xPct = clampNum(edits.crop.xPct, 0, 0.98, 0);
        const yPct = clampNum(edits.crop.yPct, 0, 0.98, 0);
        const wPct = clampNum(edits.crop.wPct, 0.02, 1 - xPct, 1 - xPct);
        const hPct = clampNum(edits.crop.hPct, 0.02, 1 - yPct, 1 - yPct);
        if (xPct > 0.002 || yPct > 0.002 || wPct < 0.998 || hPct < 0.998) {
          const left = Math.min(currW - 1, Math.max(0, Math.round(xPct * currW)));
          const top = Math.min(currH - 1, Math.max(0, Math.round(yPct * currH)));
          const width = Math.min(currW - left, Math.max(1, Math.round(wPct * currW)));
          const height = Math.min(currH - top, Math.max(1, Math.round(hPct * currH)));
          const cropped = await sharp(currBuf)
            .extract({ left, top, width, height })
            .png()
            .toBuffer({ resolveWithObject: true });
          currBuf = cropped.data;
          currW = cropped.info.width;
          currH = cropped.info.height;
        }
      }
      checkAborted(signal);

      // 3. Resize or AI Lanczos3 Upscale
      const reqW = Number(edits.resizeWidth);
      const reqH = Number(edits.resizeHeight);
      const hasCustomSize = (Number.isFinite(reqW) && reqW > 0) || (Number.isFinite(reqH) && reqH > 0);
      if (hasCustomSize) {
        const targetW = Number.isFinite(reqW) && reqW > 0 ? Math.min(8000, Math.max(1, Math.round(reqW))) : undefined;
        const targetH = Number.isFinite(reqH) && reqH > 0 ? Math.min(8000, Math.max(1, Math.round(reqH))) : undefined;
        const resized = await sharp(currBuf)
          .resize({
            width: targetW,
            height: targetH,
            fit: targetW && targetH ? 'fill' : 'inside',
            kernel: sharp.kernel.lanczos3,
          })
          .png()
          .toBuffer({ resolveWithObject: true });
        currBuf = resized.data;
        currW = resized.info.width;
        currH = resized.info.height;
      } else if (edits.upscale === 1.5 || edits.upscale === 2) {
        const targetW = Math.min(8000, Math.max(1, Math.round(currW * edits.upscale)));
        const targetH = Math.min(8000, Math.max(1, Math.round(currH * edits.upscale)));
        const upscaled = await sharp(currBuf)
          .resize({
            width: targetW,
            height: targetH,
            fit: 'fill',
            kernel: sharp.kernel.lanczos3,
          })
          .png()
          .toBuffer({ resolveWithObject: true });
        currBuf = upscaled.data;
        currW = upscaled.info.width;
        currH = upscaled.info.height;
      }
      checkAborted(signal);

      // 4. Denoise, Auto-Enhance, Tone & Color Filters
      let img = sharp(currBuf);
      if (edits.denoise) {
        img = img.median(3);
      }

      let brightnessVal = clampNum(edits.brightness, -50, 50, 0);
      let contrastVal = clampNum(edits.contrast, -50, 50, 0);
      let satVal = clampNum(edits.saturation, -100, 100, 0);
      const hueVal = clampNum(edits.hue, -180, 180, 0);
      let sharpenVal = clampNum(edits.sharpen, 0, 100, 0);
      const blurVal = clampNum(edits.blur, 0, 20, 0);
      let autoEnhance = Boolean(edits.autoEnhance);

      // Apply preset defaults only if numeric sliders are neutral (for direct API callers)
      if (
        edits.preset &&
        edits.preset !== 'none' &&
        brightnessVal === 0 &&
        contrastVal === 0 &&
        satVal === 0 &&
        sharpenVal === 0
      ) {
        if (edits.preset === 'clarity') {
          autoEnhance = true;
          contrastVal = 18;
          sharpenVal = 45;
        } else if (edits.preset === 'lowlight') {
          autoEnhance = true;
          brightnessVal = 22;
          contrastVal = 12;
          sharpenVal = 18;
        } else if (edits.preset === 'vivid') {
          autoEnhance = true;
          contrastVal = 14;
          satVal = 28;
          sharpenVal = 24;
        }
      }

      if (autoEnhance) {
        img = img.normalize();
        if (sharpenVal === 0) sharpenVal = 20;
      }

      const filter = edits.filter || 'none';
      if (filter === 'grayscale') {
        img = img.grayscale();
      } else if (filter === 'sepia') {
        img = img.recomb([
          [0.393, 0.769, 0.189],
          [0.349, 0.686, 0.168],
          [0.272, 0.534, 0.131],
        ]);
      } else if (filter === 'warm') {
        img = img.recomb([
          [1.08, 0, 0],
          [0, 1.01, 0],
          [0, 0, 0.9],
        ]);
      } else if (filter === 'cool') {
        img = img.recomb([
          [0.92, 0, 0],
          [0, 1.0, 0],
          [0, 0, 1.12],
        ]);
      } else if (filter === 'vivid') {
        img = img.modulate({ saturation: 1.32 }).linear(1.08, -10);
      }

      if (brightnessVal !== 0 || satVal !== 0 || hueVal !== 0) {
        img = img.modulate({
          brightness: Math.max(0.25, 1 + brightnessVal / 100),
          saturation: Math.max(0, 1 + satVal / 100),
          hue: hueVal,
        });
      }

      if (contrastVal !== 0) {
        const cMult = Math.max(0.3, 1 + contrastVal / 60);
        const offset = 128 * (1 - cMult);
        img = img.linear(cMult, offset);
      }

      if (sharpenVal > 0) {
        img = img.sharpen({
          sigma: 0.6 + (sharpenVal / 100) * 1.8,
          m1: 0.5,
          m2: 1.5 + (sharpenVal / 100) * 2.5,
        });
      }

      if (blurVal >= 0.3) {
        img = img.blur(blurVal);
      }

      currBuf = await img.png().toBuffer();
      checkAborted(signal);

      // 5. Composite drawing/text overlay if provided
      if (typeof edits.overlayDataUrl === 'string' && edits.overlayDataUrl.startsWith('data:image/png;base64,')) {
        const b64 = edits.overlayDataUrl.slice('data:image/png;base64,'.length);
        if (/^[A-Za-z0-9+/=]+$/.test(b64) && b64.length <= 20 * 1024 * 1024) {
          const overlayRaw = Buffer.from(b64, 'base64');
          const overlayResized = await sharp(overlayRaw)
            .resize(currW, currH, { fit: 'fill' })
            .png()
            .toBuffer();
          currBuf = await sharp(currBuf)
            .composite([{ input: overlayResized, top: 0, left: 0 }])
            .png()
            .toBuffer();
        }
      }
      checkAborted(signal);

      let out: Buffer;
      if (targetFmt === 'jpg') {
        out = await sharp(currBuf).flatten({ background: '#ffffff' }).jpeg({ quality, mozjpeg: true }).toBuffer();
      } else if (targetFmt === 'webp') {
        out = await sharp(currBuf).webp({ quality }).toBuffer();
      } else {
        out = await sharp(currBuf).png().toBuffer();
      }

      return {
        data: out,
        filename: `${stem}_enhanced.${targetFmt}`,
        mimeType: targetFmt === 'jpg' ? 'image/jpeg' : `image/${targetFmt}`,
        note: `${currW} × ${currH} px · ${targetFmt.toUpperCase()}`,
      };
    } catch (err) {
      if (err instanceof ClientError || (err instanceof Error && err.name === 'AbortError')) throw err;
      throw new ClientError(422, `Image enhancement failed for ${first.name}. Ensure the file is a valid image.`);
    }
  }

  if (slug === 'svg-to-pdf') {
    return {
      data: await imageToPdf(files, dpi, signal),
      filename: `${stem}.pdf`,
      mimeType: 'application/pdf',
    };
  }

  if (slug === 'txt-to-pdf') {
    const content = first.data.toString('utf-8').replace(/^\uFEFF/, '');
    return {
      data: await textToPdf(content),
      filename: `${stem}.pdf`,
      mimeType: 'application/pdf',
    };
  }

  if (slug === 'epub-to-pdf') {
    const { default: JSZip } = await import('jszip');
    try {
      const zip = await JSZip.loadAsync(first.data);
      const chapterNames = Object.keys(zip.files)
        .filter((n) => /\.(xhtml|html|htm)$/i.test(n) && !zip.files[n].dir)
        .sort();
      const parts: string[] = [];
      for (const name of chapterNames) {
        checkAborted(signal);
        const htmlText = await zip.files[name].async('string');
        const stripped = stripHtmlToText(htmlText);
        if (stripped) parts.push(stripped);
      }
      if (parts.length === 0) {
        throw new ClientError(422, 'No readable text chapters found in EPUB.');
      }
      return {
        data: await textToPdf(parts.join('\n\n')),
        filename: `${stem}.pdf`,
        mimeType: 'application/pdf',
      };
    } catch (err) {
      if (err instanceof ClientError || (err instanceof Error && err.name === 'AbortError')) throw err;
      throw new ClientError(422, 'Invalid EPUB archive.');
    }
  }

  if (slug === 'html-to-pdf' || slug === 'markdown-to-pdf' || slug === 'csv-to-pdf' || slug === 'rtf-to-pdf') {
    const bin = await findBinary('libreoffice');
    // For local HTML, strip remote <script>/<link>/fetch URLs unless intentionally pure text/PDF fallback
    if (bin && slug !== 'html-to-pdf') {
      const lo = await libreOfficeConvert(files, 'pdf', signal);
      return { data: lo.data, filename: `${stem}.pdf`, mimeType: 'application/pdf' };
    }
    const rawText = first.data.toString('utf-8').replace(/^\uFEFF/, '');
    let formatted = rawText;
    if (slug === 'html-to-pdf') {
      formatted = stripHtmlToText(rawText) || rawText;
    } else if (slug === 'rtf-to-pdf') {
      formatted = stripRtfToText(rawText) || rawText;
    } else if (slug === 'markdown-to-pdf') {
      formatted = stripMarkdownToReadable(rawText) || rawText;
    } else if (slug === 'csv-to-pdf') {
      formatted = rawText
        .split(/\r?\n/)
        .map((line) => parseCsvLine(line).join('   |   '))
        .join('\n');
    }
    return {
      data: await textToPdf(formatted),
      filename: `${stem}.pdf`,
      mimeType: 'application/pdf',
    };
  }

  if (
    slug === 'word-to-pdf' ||
    slug === 'excel-to-pdf' ||
    slug === 'powerpoint-to-pdf' ||
    slug === 'odt-to-pdf'
  ) {
    const bin = await findBinary('libreoffice');
    if (bin) {
      const lo = await libreOfficeConvert(files, 'pdf', signal);
      return {
        data: lo.data,
        filename: `${stem}.pdf`,
        mimeType: 'application/pdf',
      };
    }

    // Pure-Node fallback for modern ZIP/XML Office formats when LibreOffice is absent
    const decodeXmlEntities = (s: string) =>
      s
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'");

    if (ext === 'docx') {
      const { default: JSZip } = await import('jszip');
      try {
        const zip = await JSZip.loadAsync(first.data);
        const xmlFile = zip.file('word/document.xml');
        if (!xmlFile) throw new Error('Missing document.xml');
        const xml = await xmlFile.async('string');
        const paragraphs = (xml.match(/<w:p[\s\S]*?<\/w:p>/g) || [])
          .map((p) => {
            const runs = Array.from(p.matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)).map((m) =>
              decodeXmlEntities(m[1])
            );
            return runs.join('');
          })
          .filter((line) => line.length > 0);
        return {
          data: await textToPdf(paragraphs.join('\n') || ' '),
          filename: `${stem}.pdf`,
          mimeType: 'application/pdf',
          note: 'Converted text layout using built-in engine (install LibreOffice for complex Office graphics).',
        };
      } catch {
        throw new ClientError(422, 'Could not read DOCX file — it may be corrupted or encrypted.');
      }
    }

    if (ext === 'xlsx') {
      const { default: ExcelJS } = await import('exceljs');
      try {
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(first.data as any);
        const lines: string[] = [];
        wb.eachSheet((sheet) => {
          lines.push(`=== ${sheet.name} ===`);
          sheet.eachRow((row) => {
            const vals = Array.isArray(row.values) ? row.values.slice(1) : [];
            const line = vals.map((v) => (v == null ? '' : String(v))).join('  |  ').trim();
            if (line) lines.push(line);
          });
          lines.push('');
        });
        return {
          data: await textToPdf(lines.join('\n') || ' '),
          filename: `${stem}.pdf`,
          mimeType: 'application/pdf',
          note: 'Converted spreadsheet rows using built-in engine (install LibreOffice for visual Excel styling).',
        };
      } catch {
        throw new ClientError(422, 'Could not read XLSX workbook — it may be corrupted or encrypted.');
      }
    }

    if (ext === 'pptx') {
      const { default: JSZip } = await import('jszip');
      try {
        const zip = await JSZip.loadAsync(first.data);
        const slidePaths = Object.keys(zip.files)
          .filter((n) => /^ppt\/slides\/slide\d+\.xml$/i.test(n))
          .sort((a, b) => {
            const na = Number(a.match(/\d+/)?.[0] || 0);
            const nb = Number(b.match(/\d+/)?.[0] || 0);
            return na - nb;
          });
        if (slidePaths.length === 0) throw new Error('No slides');
        const blocks: string[] = [];
        for (let i = 0; i < slidePaths.length; i++) {
          const xml = await zip.files[slidePaths[i]].async('string');
          const texts = Array.from(xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g))
            .map((m) => decodeXmlEntities(m[1]).trim())
            .filter(Boolean);
          blocks.push(`--- Slide ${i + 1} ---\n${texts.join('\n')}`);
        }
        return {
          data: await textToPdf(blocks.join('\n\n')),
          filename: `${stem}.pdf`,
          mimeType: 'application/pdf',
          note: 'Converted slide text using built-in engine (install LibreOffice for full slide graphics).',
        };
      } catch {
        throw new ClientError(422, 'Could not read PPTX presentation — it may be corrupted or encrypted.');
      }
    }

    if (ext === 'odt') {
      const { default: JSZip } = await import('jszip');
      try {
        const zip = await JSZip.loadAsync(first.data);
        const xmlFile = zip.file('content.xml');
        if (!xmlFile) throw new Error('Missing content.xml');
        const xml = await xmlFile.async('string');
        const text = stripHtmlToText(xml.replace(/<\/text:p>/g, '</p>').replace(/<\/text:h>/g, '</p>'));
        return {
          data: await textToPdf(text || ' '),
          filename: `${stem}.pdf`,
          mimeType: 'application/pdf',
          note: 'Converted text layout using built-in engine (install LibreOffice for full ODT styling).',
        };
      } catch {
        throw new ClientError(422, 'Could not read ODT document — it may be corrupted.');
      }
    }

    throw new ClientError(503, `Converting legacy .${ext} files requires LibreOffice on the server.`);
  }

  if (slug === 'pdf-to-word') {
    const {
      BorderStyle,
      Document: DocxDocument,
      HeadingLevel,
      Packer,
      PageBreak,
      Paragraph,
      ShadingType,
      Table,
      TableCell,
      TableRow,
      TextRun,
      WidthType,
    } = await import('docx');
    let pages = await extractPdfStructuredPages(first.data, signal);
    let usedOcr = false;

    if (!pages.some((p) => p.lines.length > 0)) {
      const tesseract = await findBinary('tesseract');
      if (!tesseract) {
        throw new ClientError(422, 'No selectable text found in this PDF. Try OCR Searchable PDF first.');
      }
      // Run OCR to produce editable Word content from scanned PDF
      const pngPages = await renderPdfPagesWithGs(first.data, 150, signal);
      const ocrPages: StructuredPage[] = [];
      await withTempDir(async (dir) => {
        for (let i = 0; i < pngPages.length; i++) {
          checkAborted(signal);
          const imgPath = path.join(dir, `p_${i}.png`);
          await fs.writeFile(imgPath, pngPages[i]);
          const { stdout } = await execFileAsync(tesseract, [imgPath, 'stdout', '-l', 'ara+eng'], {
            timeout: 120000,
            signal,
          });
          const lines = stdout
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
          ocrPages.push({
            lines,
            tableRows: lines.map((l) => [l]),
            richRows: lines.map((l) => ({ text: l, cells: [{ text: l, x: 0 }], maxH: 11 })),
            medianH: 11,
          });
        }
      });
      pages = ocrPages;
      usedOcr = true;
    }

    const hasArabic = (s: string) => /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(s);
    const children: Array<InstanceType<typeof Paragraph> | InstanceType<typeof Table>> = [];

    pages.forEach((page, pageIdx) => {
      if (pageIdx > 0) {
        children.push(new Paragraph({ children: [new PageBreak()] }));
      }
      const rows = page.richRows;
      let i = 0;
      while (i < rows.length) {
        // Detect multi-row tabular block (2+ consecutive multi-cell rows)
        if (
          rows[i].cells.length >= 2 &&
          i + 1 < rows.length &&
          rows[i + 1].cells.length >= 2
        ) {
          const tableStart = i;
          while (i < rows.length && rows[i].cells.length >= 2) i++;
          const block = page.tableRows.slice(tableStart, i);
          const maxCols = Math.max(...block.map((r) => r.length));
          const docxRows = block.map((rowCells, rIdx) => {
            const cells: InstanceType<typeof TableCell>[] = [];
            for (let c = 0; c < maxCols; c++) {
              const val = rowCells[c] || '';
              const rtl = hasArabic(val);
              cells.push(
                new TableCell({
                  shading: rIdx === 0 ? { type: ShadingType.CLEAR, fill: 'F1F5F9' } : undefined,
                  borders: {
                    top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                    bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                    left: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                    right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                  },
                  children: [
                    new Paragraph({
                      bidirectional: rtl,
                      children: [
                        new TextRun({
                          text: val,
                          bold: rIdx === 0,
                          size: 20,
                        }),
                      ],
                    }),
                  ],
                })
              );
            }
            return new TableRow({ children: cells });
          });
          children.push(
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              rows: docxRows,
            })
          );
          children.push(new Paragraph({ spacing: { after: 120 } }));
          continue;
        }

        const row = rows[i];
        const rtl = hasArabic(row.text);
        const isH1 = row.maxH >= page.medianH * 1.45 && row.text.length < 140;
        const isH2 = !isH1 && row.maxH >= page.medianH * 1.2 && row.text.length < 160;
        children.push(
          new Paragraph({
            heading: isH1 ? HeadingLevel.HEADING_1 : isH2 ? HeadingLevel.HEADING_2 : undefined,
            bidirectional: rtl,
            spacing: { after: isH1 || isH2 ? 160 : 100 },
            children: [
              new TextRun({
                text: row.text,
                bold: isH1 || isH2,
                size: isH1 ? 30 : isH2 ? 25 : 22,
              }),
            ],
          })
        );
        i++;
      }
    });

    const doc = new DocxDocument({
      sections: [{ children }],
    });
    const out = await Packer.toBuffer(doc);
    return {
      data: out,
      filename: `${stem}.docx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      note: usedOcr ? 'Scanned PDF detected — OCR was applied automatically before exporting to Word.' : undefined,
    };
  }

  if (slug === 'pdf-to-excel') {
    const { default: ExcelJS } = await import('exceljs');
    const pages = await extractPdfStructuredPages(first.data, signal);
    const rows = pages.flatMap((p) => p.tableRows);
    if (rows.length === 0) {
      throw new ClientError(422, 'No selectable text or table rows found in this PDF.');
    }
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Extracted', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });
    const maxCols = Math.max(...rows.map((r) => r.length));
    const colWidths = new Array<number>(maxCols).fill(10);

    const parseNumeric = (val: string): string | number => {
      const cleaned = val.replace(/,/g, '').trim();
      if (/^-?\d+(\.\d+)?$/.test(cleaned) && cleaned.length <= 15 && !/^0\d+/.test(cleaned)) {
        const n = Number(cleaned);
        if (Number.isFinite(n)) return n;
      }
      return val;
    };

    rows.forEach((row, rIdx) => {
      const normalized = row.map((cell, cIdx) => {
        colWidths[cIdx] = Math.min(48, Math.max(colWidths[cIdx], cell.length + 3));
        return rIdx === 0 ? cell : parseNumeric(cell);
      });
      const added = sheet.addRow(normalized);
      if (rIdx === 0 && maxCols >= 2) {
        added.font = { bold: true };
        added.eachCell((cell) => {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFEEF2FF' },
          };
        });
      }
    });

    colWidths.forEach((w, idx) => {
      sheet.getColumn(idx + 1).width = w;
    });

    const arrayBuffer = await workbook.xlsx.writeBuffer();
    return {
      data: Buffer.from(arrayBuffer),
      filename: `${stem}.xlsx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  if (slug === 'pdf-to-csv') {
    const pages = await extractPdfStructuredPages(first.data, signal);
    const rows = pages.flatMap((p) => p.tableRows);
    if (rows.length === 0) {
      throw new ClientError(422, 'No selectable text or table rows found in this PDF.');
    }
    const csvLines = rows.map((row) => row.map(escapeCsvCell).join(','));
    return {
      data: Buffer.from(`\uFEFF${csvLines.join('\r\n')}`, 'utf-8'),
      filename: `${stem}.csv`,
      mimeType: 'text/csv; charset=utf-8',
    };
  }

  if (slug === 'pdf-to-rtf') {
    const pages = await extractPdfPagesText(first.data, signal);
    if (!pages.some((p) => p.trim().length > 0)) {
      throw new ClientError(422, 'No selectable text found in this PDF. Try OCR Searchable PDF first.');
    }
    const encodeRtfText = (s: string) => {
      let out = '';
      for (const ch of s) {
        const code = ch.codePointAt(0) || 0;
        if (ch === '\\' || ch === '{' || ch === '}') out += '\\' + ch;
        else if (ch === '\n') out += '\\par ';
        else if (ch === '\r') continue;
        else if (code <= 127) out += ch;
        else if (code <= 32767) out += `\\u${code}?`;
        else out += `\\u${code - 65536}?`;
      }
      return out;
    };
    const body = pages.map((p) => encodeRtfText(p)).join('\\par\\page ');
    return {
      data: Buffer.from(`{\\rtf1\\ansi\\uc1 ${body}}`, 'utf-8'),
      filename: `${stem}.rtf`,
      mimeType: 'application/rtf',
    };
  }

  if (slug === 'pdf-to-powerpoint') {
    const PptxGenJSModule = await import('pptxgenjs');
    const PptxGenJS =
      (PptxGenJSModule as unknown as { default?: new () => any }).default ??
      (PptxGenJSModule as unknown as new () => any);
    const sharp = await loadSharp();
    const [pngPages, pageTexts] = await Promise.all([
      renderPdfPagesWithGs(first.data, dpi, signal),
      extractPdfPagesText(first.data, signal).catch(() => [] as string[]),
    ]);

    const metas = await Promise.all(pngPages.map((png) => sharp(png).metadata()));
    const firstW = metas[0]?.width || 1200;
    const firstH = metas[0]?.height || 900;
    const firstAspect = firstW / firstH;

    // Match slide layout to the document's natural aspect ratio (base height 7.5 in)
    const slideH = 7.5;
    const slideW = Math.min(13.333, Math.max(4.5, Number((slideH * firstAspect).toFixed(3))));

    const pptx = new PptxGenJS();
    pptx.defineLayout({ name: 'PDFGO_FIT', width: slideW, height: slideH });
    pptx.layout = 'PDFGO_FIT';

    for (let i = 0; i < pngPages.length; i++) {
      checkAborted(signal);
      const pw = metas[i]?.width || firstW;
      const ph = metas[i]?.height || firstH;
      const pageAspect = pw / ph;

      // Contain-fit page image proportionally within the slide without stretching
      let imgW = slideW;
      let imgH = imgW / pageAspect;
      if (imgH > slideH) {
        imgH = slideH;
        imgW = imgH * pageAspect;
      }
      const x = (slideW - imgW) / 2;
      const y = (slideH - imgH) / 2;

      const slide = pptx.addSlide();
      slide.addImage({
        data: `data:image/png;base64,${pngPages[i].toString('base64')}`,
        x,
        y,
        w: imgW,
        h: imgH,
      });
      const notes = pageTexts[i]?.trim();
      if (notes) {
        slide.addNotes(notes);
      }
    }
    const out = (await pptx.write({ outputType: 'nodebuffer' })) as Buffer;
    return {
      data: out,
      filename: `${stem}.pptx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    };
  }

  if (slug === 'pdf-to-epub') {
    const { default: JSZip } = await import('jszip');
    const pages = await extractPdfPagesText(first.data, signal);
    if (!pages.some((p) => p.trim().length > 0)) {
      throw new ClientError(422, 'No selectable text found in this PDF. Try OCR Searchable PDF first.');
    }
    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
    zip.file(
      'META-INF/container.xml',
      '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
    );
    const manifest = pages
      .map((_, i) => `<item id="p${i}" href="p${i}.xhtml" media-type="application/xhtml+xml"/>`)
      .join('');
    const spine = pages.map((_, i) => `<itemref idref="p${i}"/>`).join('');
    zip.file(
      'OEBPS/content.opf',
      `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">${crypto.randomUUID()}</dc:identifier><dc:title>${escapeHtml(stem)}</dc:title><dc:language>en</dc:language></metadata><manifest>${manifest}</manifest><spine>${spine}</spine></package>`
    );
    pages.forEach((text, i) => {
      zip.file(
        `OEBPS/p${i}.xhtml`,
        `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Page ${i + 1}</title></head><body dir="auto"><pre style="white-space:pre-wrap;font-family:sans-serif">${escapeHtml(text)}</pre></body></html>`
      );
    });
    return {
      data: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }),
      filename: `${stem}.epub`,
      mimeType: 'application/epub+zip',
    };
  }

  if (slug === 'pdf-to-pdfa') {
    await assertReadablePdf(first.data, first.name);
    const gs = await findBinary('gs');
    let hasIcc = false;
    try {
      await fs.access(SRGB_ICC_PATH);
      hasIcc = true;
    } catch {
      hasIcc = false;
    }
    if (!gs || !hasIcc) {
      throw new ClientError(503, 'Ghostscript and an sRGB ICC profile are required for PDF/A conversion.');
    }
    const archival = await withTempDir(async (dir) => {
      const src = path.join(dir, 'source.pdf');
      const dst = path.join(dir, 'archival.pdf');
      const pdfaDef = path.join(dir, 'PDFA_def.ps');
      await fs.writeFile(src, first.data);
      // Define OutputIntent ICC profile for PDF/A-2B compliance
      await fs.writeFile(
        pdfaDef,
        `[ /Title (${stem.replace(/[()\\]/g, '')})\n  /DOCINFO pdfmark\n` +
          `/ICCProfile (${SRGB_ICC_PATH}) def\n` +
          `[ /_objdef {icc_PDFA} /type /stream /OBJ pdfmark\n` +
          `[ {icc_PDFA} << /N 3 >> /PUT pdfmark\n` +
          `[ {icc_PDFA} (${SRGB_ICC_PATH}) (r) file /PUT pdfmark\n` +
          `[ /_objdef {OutputIntent_PDFA} /type /dict /OBJ pdfmark\n` +
          `[ {OutputIntent_PDFA} <<\n` +
          `  /Type /OutputIntent\n` +
          `  /S /GTS_PDFA1\n` +
          `  /OutputCondition (sRGB IEC61966-2.1)\n` +
          `  /OutputConditionIdentifier (sRGB IEC61966-2.1)\n` +
          `  /Info (sRGB IEC61966-2.1)\n` +
          `  /DestOutputProfile {icc_PDFA}\n` +
          `>> /PUT pdfmark\n` +
          `[ {Catalog} << /OutputIntents [ {OutputIntent_PDFA} ] >> /PUT pdfmark\n`,
        'utf-8'
      );
      try {
        await execFileAsync(
          gs,
          [
            '-dPDFA=2',
            '-dBATCH',
            '-dNOPAUSE',
            '-dNOOUTERSAVE',
            '-dPDFSTOPONERROR',
            '-sDEVICE=pdfwrite',
            '-dPDFACompatibilityPolicy=1',
            '-sColorConversionStrategy=RGB',
            '-sProcessColorModel=DeviceRGB',
            `--permit-file-read=${SRGB_ICC_PATH}`,
            `-sOutputFile=${dst}`,
            pdfaDef,
            src,
          ],
          { timeout: 120000, signal }
        );
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') throw err;
        throw new ClientError(422, 'PDF/A conversion failed — the source PDF may contain unsupported features.');
      }
      return fs.readFile(dst);
    });
    return {
      data: archival,
      filename: `${stem}_PDF-A.pdf`,
      mimeType: 'application/pdf',
    };
  }

  if (slug === 'pdf-organize') {
    const { PDFDocument, degrees } = await import('pdf-lib');
    const src = await assertReadablePdf(first.data, first.name);
    const total = src.getPageCount();
    let plan: Array<{ index: number; rotate?: number }> = [];
    if (opts.page_order) {
      try {
        const parsed = JSON.parse(opts.page_order) as unknown;
        if (!Array.isArray(parsed)) throw new Error('Invalid');
        plan = parsed.map((item) => {
          const obj = item as { index?: unknown; rotate?: unknown };
          const idx = Number(obj.index);
          const rot = Number(obj.rotate || 0);
          if (!Number.isInteger(idx) || idx < 0 || idx >= total) {
            throw new ClientError(400, `Page index out of range: ${idx}`);
          }
          return { index: idx, rotate: ((rot % 360) + 360) % 360 };
        });
      } catch (err) {
        if (err instanceof ClientError) throw err;
        throw new ClientError(400, 'Invalid page organization instructions.');
      }
    } else {
      plan = Array.from({ length: total }, (_, index) => ({ index, rotate: 0 }));
    }
    if (plan.length === 0) {
      throw new ClientError(400, 'Keep at least one page before saving.');
    }
    const out = await PDFDocument.create();
    const copied = await out.copyPages(
      src,
      plan.map((p) => p.index)
    );
    copied.forEach((page, i) => {
      const delta = plan[i].rotate || 0;
      if (delta) {
        const current = page.getRotation().angle || 0;
        page.setRotation(degrees((current + delta) % 360));
      }
      out.addPage(page);
    });
    return {
      data: Buffer.from(await out.save()),
      filename: `${stem}_organized.pdf`,
      mimeType: 'application/pdf',
    };
  }

  if (slug === 'pdf-sign') {
    const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
    const { default: fontkit } = await import('@pdf-lib/fontkit');
    const doc = await assertReadablePdf(first.data, first.name);
    doc.registerFontkit(fontkit);
    const fontBytes = await resolveFontBytes();
    const font = fontBytes
      ? await doc.embedFont(fontBytes, { subset: true })
      : await doc.embedFont(StandardFonts.Helvetica);

    interface AnnotationItem {
      type: 'image' | 'text' | 'highlight' | 'whiteout';
      pageIndex: number;
      x: number;
      y: number;
      w?: number;
      h?: number;
      text?: string;
      fontSize?: number;
      color?: string;
      opacity?: number;
      dataUrl?: string;
    }

    let items: AnnotationItem[] = [];
    if (opts.annotations) {
      try {
        const parsed = JSON.parse(opts.annotations) as unknown;
        if (!Array.isArray(parsed)) throw new Error('Invalid');
        items = parsed as AnnotationItem[];
      } catch {
        throw new ClientError(400, 'Invalid annotations payload.');
      }
    }
    if (items.length === 0) {
      throw new ClientError(400, 'Add at least one signature, text note, or highlight on the document.');
    }

    const parseHexRgb = (hex?: string) => {
      const clean = String(hex || '#111827').replace('#', '');
      if (!/^[0-9a-fA-F]{6}$/.test(clean)) return rgb(0.07, 0.09, 0.15);
      return rgb(
        Number.parseInt(clean.slice(0, 2), 16) / 255,
        Number.parseInt(clean.slice(2, 4), 16) / 255,
        Number.parseInt(clean.slice(4, 6), 16) / 255
      );
    };

    const pages = doc.getPages();
    for (const item of items) {
      checkAborted(signal);
      if (
        !Number.isInteger(item.pageIndex) ||
        item.pageIndex < 0 ||
        item.pageIndex >= pages.length
      ) {
        continue;
      }
      const page = pages[item.pageIndex];
      const { width: pw, height: ph } = page.getSize();
      const nx = Math.max(0, Math.min(1, Number(item.x) || 0));
      const ny = Math.max(0, Math.min(1, Number(item.y) || 0));
      const nw = Math.max(0.01, Math.min(1, Number(item.w) || 0.2));
      const nh = Math.max(0.01, Math.min(1, Number(item.h) || 0.08));

      if (item.type === 'whiteout') {
        const rw = nw * pw;
        const rh = nh * ph;
        page.drawRectangle({
          x: nx * pw,
          y: ph - ny * ph - rh,
          width: rw,
          height: rh,
          color: rgb(1, 1, 1),
        });
      } else if (item.type === 'highlight') {
        const rw = nw * pw;
        const rh = nh * ph;
        page.drawRectangle({
          x: nx * pw,
          y: ph - ny * ph - rh,
          width: rw,
          height: rh,
          color: parseHexRgb(item.color || '#facc15'),
          opacity: Math.max(0.1, Math.min(0.85, Number(item.opacity) || 0.35)),
        });
      } else if (item.type === 'text' && item.text) {
        const fsPx = Math.max(8, Math.min(48, Number(item.fontSize) || 14));
        const pdfY = Math.max(8, ph - ny * ph - fsPx);
        const content = String(item.text).slice(0, 500);
        try {
          page.drawText(content, {
            x: nx * pw,
            y: pdfY,
            size: fsPx,
            font,
            color: parseHexRgb(item.color),
          });
        } catch {
          page.drawText(content.replace(/[^\x20-\x7E]/g, '?'), {
            x: nx * pw,
            y: pdfY,
            size: fsPx,
            font,
            color: parseHexRgb(item.color),
          });
        }
      } else if (item.type === 'image' && item.dataUrl) {
        const match = String(item.dataUrl).match(/^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=]+)$/i);
        if (!match) continue;
        const imgBuf = Buffer.from(match[2], 'base64');
        const embedded =
          match[1].toLowerCase() === 'png'
            ? await doc.embedPng(imgBuf)
            : await doc.embedJpg(imgBuf);
        const rw = nw * pw;
        const rh = nh * ph;
        page.drawImage(embedded, {
          x: nx * pw,
          y: ph - ny * ph - rh,
          width: rw,
          height: rh,
        });
      }
    }

    return {
      data: Buffer.from(await doc.save()),
      filename: `${stem}_signed.pdf`,
      mimeType: 'application/pdf',
    };
  }

  if (slug === 'pdf-watermark') {
    const text = String(opts.watermark_text || '').trim();
    if (!text) {
      throw new ClientError(400, 'Enter watermark text to stamp onto the PDF.');
    }
    const { PDFDocument, StandardFonts, degrees, rgb } = await import('pdf-lib');
    const { default: fontkit } = await import('@pdf-lib/fontkit');
    const doc = await assertReadablePdf(first.data, first.name);
    doc.registerFontkit(fontkit);
    const fontBytes = await resolveFontBytes();
    const font = fontBytes
      ? await doc.embedFont(fontBytes, { subset: true })
      : await doc.embedFont(StandardFonts.HelveticaBold);

    const opacity = Math.max(0.08, Math.min(0.85, Number(opts.watermark_opacity) || 0.25));
    const position = String(opts.watermark_position || 'diagonal');

    for (const page of doc.getPages()) {
      checkAborted(signal);
      const { width, height } = page.getSize();
      const fontSize = Math.max(18, Math.min(54, Math.round(Math.min(width, height) / (position === 'diagonal' ? 12 : 22))));
      let textW = text.length * fontSize * 0.5;
      try {
        textW = font.widthOfTextAtSize(text, fontSize);
      } catch {
        // fallback width
      }

      const drawOpts =
        position === 'top'
          ? { x: Math.max(20, (width - textW) / 2), y: height - 42, rotate: degrees(0) }
          : position === 'bottom'
            ? { x: Math.max(20, (width - textW) / 2), y: 24, rotate: degrees(0) }
            : {
                x: Math.max(24, width / 2 - textW * 0.35),
                y: Math.max(40, height / 2 - textW * 0.28),
                rotate: degrees(38),
              };

      try {
        page.drawText(text, {
          ...drawOpts,
          size: fontSize,
          font,
          color: rgb(0.31, 0.27, 0.9),
          opacity,
        });
      } catch {
        page.drawText(text.replace(/[^\x20-\x7E]/g, '?'), {
          ...drawOpts,
          size: fontSize,
          font,
          color: rgb(0.31, 0.27, 0.9),
          opacity,
        });
      }
    }

    return {
      data: Buffer.from(await doc.save()),
      filename: `${stem}_watermarked.pdf`,
      mimeType: 'application/pdf',
    };
  }

  if (slug === 'pdf-page-numbers') {
    const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
    const { default: fontkit } = await import('@pdf-lib/fontkit');
    const doc = await assertReadablePdf(first.data, first.name);
    doc.registerFontkit(fontkit);
    const fontBytes = await resolveFontBytes();
    const font = fontBytes
      ? await doc.embedFont(fontBytes, { subset: true })
      : await doc.embedFont(StandardFonts.Helvetica);

    const pages = doc.getPages();
    const total = pages.length;
    const startNum = Math.max(1, Math.min(10000, Number(opts.page_number_start) || 1));
    const pos = String(opts.page_number_pos || 'bottom-center');
    const fmtStr = String(opts.page_number_format || 'n_of_total');

    pages.forEach((page, i) => {
      const n = startNum + i;
      const tot = startNum + total - 1;
      const label =
        fmtStr === 'plain'
          ? `${n}`
          : fmtStr === 'page_n'
            ? `Page ${n}`
            : fmtStr === 'ar_page'
              ? `صفحة ${n} من ${tot}`
              : `${n} / ${tot}`;
      const { width, height } = page.getSize();
      const size = 10;
      let textW = label.length * 5.5;
      try {
        textW = font.widthOfTextAtSize(label, size);
      } catch {
        // fallback width
      }
      const x = pos.endsWith('left')
        ? 32
        : pos.endsWith('right')
          ? Math.max(32, width - textW - 32)
          : Math.max(32, (width - textW) / 2);
      const y = pos.startsWith('top') ? height - 28 : 22;

      page.drawText(label, {
        x,
        y,
        size,
        font,
        color: rgb(0.25, 0.28, 0.34),
      });
    });

    return {
      data: Buffer.from(await doc.save()),
      filename: `${stem}_numbered.pdf`,
      mimeType: 'application/pdf',
    };
  }

  if (slug === 'pdf-protect') {
    await assertReadablePdf(first.data, first.name);
    const password = String(opts.password || '');
    if (password.length < 4 || password.length > 64) {
      throw new ClientError(400, 'Enter a password between 4 and 64 characters.');
    }
    const gs = await findBinary('gs');
    if (!gs) {
      throw new ClientError(503, 'Ghostscript is required to encrypt PDFs on this server.');
    }
    const owner = String(opts.owner_password || password + '_owner').slice(0, 64);
    const encrypted = await withTempDir(async (dir) => {
      const src = path.join(dir, 'source.pdf');
      const dst = path.join(dir, 'protected.pdf');
      await fs.writeFile(src, first.data);
      try {
        await execFileAsync(
          gs,
          [
            '-dSAFER',
            '-dBATCH',
            '-dNOPAUSE',
            '-dQUIET',
            '-sDEVICE=pdfwrite',
            `-sOwnerPassword=${owner}`,
            `-sUserPassword=${password}`,
            '-dEncryptionR=3',
            '-dKeyLength=128',
            `-sOutputFile=${dst}`,
            src,
          ],
          { timeout: 120000, signal }
        );
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') throw err;
        throw new ClientError(422, 'Could not password-protect this PDF.');
      }
      return fs.readFile(dst);
    });
    return {
      data: encrypted,
      filename: `${stem}_protected.pdf`,
      mimeType: 'application/pdf',
    };
  }

  if (slug === 'pdf-unlock') {
    const password = String(opts.password || '');
    if (!password) {
      throw new ClientError(400, 'Enter the document password to unlock this PDF.');
    }
    const gs = await findBinary('gs');
    if (!gs) {
      throw new ClientError(503, 'Ghostscript is required to unlock PDFs on this server.');
    }
    const unlocked = await withTempDir(async (dir) => {
      const src = path.join(dir, 'locked.pdf');
      const dst = path.join(dir, 'unlocked.pdf');
      await fs.writeFile(src, first.data);
      try {
        await execFileAsync(
          gs,
          [
            '-dSAFER',
            '-dBATCH',
            '-dNOPAUSE',
            '-dQUIET',
            '-sDEVICE=pdfwrite',
            `-sPDFPassword=${password}`,
            `-sOutputFile=${dst}`,
            src,
          ],
          { timeout: 120000, signal }
        );
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') throw err;
        throw new ClientError(422, 'Incorrect password or unreadable PDF file.');
      }
      return fs.readFile(dst);
    });
    await assertReadablePdf(unlocked, `${stem}_unlocked.pdf`);
    return {
      data: unlocked,
      filename: `${stem}_unlocked.pdf`,
      mimeType: 'application/pdf',
    };
  }

  if (slug === 'pdf-repair') {
    const head = first.data.subarray(0, 1024).toString('latin1');
    if (!head.includes('%PDF-')) {
      throw new ClientError(422, `${first.name}: missing PDF header — file cannot be repaired.`);
    }
    const gs = await findBinary('gs');
    if (gs) {
      const repaired = await withTempDir(async (dir) => {
        const src = path.join(dir, 'broken.pdf');
        const dst = path.join(dir, 'repaired.pdf');
        await fs.writeFile(src, first.data);
        try {
          await execFileAsync(
            gs,
            [
              '-dSAFER',
              '-dBATCH',
              '-dNOPAUSE',
              '-dQUIET',
              '-sDEVICE=pdfwrite',
              `-sOutputFile=${dst}`,
              src,
            ],
            { timeout: 120000, signal }
          );
          return await fs.readFile(dst);
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') throw err;
          return null;
        }
      });
      if (repaired && repaired.length > 100) {
        await assertReadablePdf(repaired, `${stem}_repaired.pdf`);
        return {
          data: repaired,
          filename: `${stem}_repaired.pdf`,
          mimeType: 'application/pdf',
          note: 'Rebuilt PDF cross-reference table and object streams.',
        };
      }
    }
    const doc = await assertReadablePdf(first.data, first.name);
    return {
      data: Buffer.from(await doc.save()),
      filename: `${stem}_repaired.pdf`,
      mimeType: 'application/pdf',
      note: 'Re-serialized PDF document structure cleanly.',
    };
  }

  if (slug === 'pdf-compare') {
    if (files.length < 2) {
      throw new ClientError(400, 'Upload two PDF files to compare.');
    }
    const [pagesA, pagesB] = await Promise.all([
      extractPdfPagesText(files[0].data, signal),
      extractPdfPagesText(files[1].data, signal),
    ]);
    const maxPages = Math.max(pagesA.length, pagesB.length);
    let addedCount = 0;
    let removedCount = 0;
    const sections: string[] = [];

    for (let p = 0; p < maxPages; p++) {
      const linesA = (pagesA[p] || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const linesB = (pagesB[p] || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const setA = new Set(linesA);
      const setB = new Set(linesB);
      const removed = linesA.filter((l) => !setB.has(l));
      const added = linesB.filter((l) => !setA.has(l));
      addedCount += added.length;
      removedCount += removed.length;

      if (removed.length === 0 && added.length === 0) {
        sections.push(
          `<section class="page same"><h3>Page ${p + 1} — Identical</h3><p class="muted">No text differences found on this page.</p></section>`
        );
      } else {
        const itemsHtml = [
          ...removed.map((l) => `<div class="diff rem" dir="auto"><span>− Removed:</span> ${escapeHtml(l)}</div>`),
          ...added.map((l) => `<div class="diff add" dir="auto"><span>+ Added:</span> ${escapeHtml(l)}</div>`),
        ].join('');
        sections.push(
          `<section class="page changed"><h3>Page ${p + 1} (${removed.length} removed, ${added.length} added)</h3>${itemsHtml}</section>`
        );
      }
    }

    const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Compare ${escapeHtml(files[0].name)} vs ${escapeHtml(files[1].name)}</title><style>body{font-family:system-ui,sans-serif;max-width:900px;margin:2rem auto;padding:0 1rem;background:#fafaf9;color:#1c1917}h1{font-size:1.25rem}.meta{color:#57534e;font-size:.9rem;margin-bottom:1.5rem}.page{background:#fff;border:1px solid #e7e5e4;border-radius:10px;padding:1rem;margin-bottom:1rem}h3{margin:0 0 .5rem;font-size:1rem}.muted{color:#78716c;margin:0;font-size:.875rem}.diff{padding:.45rem .65rem;border-radius:6px;margin:.35rem 0;font-size:.875rem;line-height:1.5}.diff span{font-weight:600;margin-inline-end:.4rem}.rem{background:#fef2f2;color:#991b1b}.add{background:#f0fdf4;color:#166534}</style><h1>PDF Comparison Report</h1><p class="meta">Base: <strong>${escapeHtml(files[0].name)}</strong> (${pagesA.length} pages) · Compare: <strong>${escapeHtml(files[1].name)}</strong> (${pagesB.length} pages) · ${removedCount} removed · ${addedCount} added</p>${sections.join('')}</html>`;

    return {
      data: Buffer.from(html, 'utf-8'),
      filename: `${safeStem(files[0].name)}_vs_${safeStem(files[1].name)}.html`,
      mimeType: 'text/html; charset=utf-8',
      note: `Comparison complete: ${addedCount} additions and ${removedCount} removals across ${maxPages} pages.`,
    };
  }

  throw new ClientError(404, `${slug} is not implemented on this server yet.`);
}
