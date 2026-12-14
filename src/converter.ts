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

async function extractPdfStructuredPages(
  pdfBuffer: Buffer,
  signal?: AbortSignal
): Promise<{ lines: string[]; tableRows: string[][] }[]> {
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
    const pages: { lines: string[]; tableRows: string[][] }[] = [];
    for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
      checkAborted(signal);
      const page = await doc.getPage(pageNum);
      const textContent = await page.getTextContent();

      const rawSpans: PositionedSpan[] = [];
      for (const item of textContent.items) {
        if (!('str' in item)) continue;
        const text = item.str;
        const x = Array.isArray(item.transform) ? Number(item.transform[4]) || 0 : 0;
        const y = Array.isArray(item.transform) ? Number(item.transform[5]) || 0 : 0;
        const h = Array.isArray(item.transform) ? Math.abs(Number(item.transform[3])) || 10 : 10;
        const w = typeof item.width === 'number' && item.width >= 0 ? item.width : text.length * h * 0.5;
        if (!text && !item.hasEOL) continue;
        rawSpans.push({ str: text, x, endX: x + w, y, h, hasEOL: Boolean(item.hasEOL) });
      }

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

      for (const row of rowGroups) {
        const nonEmpty = row.filter((r) => r.str.trim().length > 0);
        if (nonEmpty.length === 0) continue;
        nonEmpty.sort((a, b) => a.x - b.x);

        const cells: string[] = [];
        let curCell = nonEmpty[0].str;
        let lineText = nonEmpty[0].str;
        let prevEnd = nonEmpty[0].endX;
        const gapColThreshold = Math.max(10, nonEmpty[0].h * 1.15);

        for (let i = 1; i < nonEmpty.length; i++) {
          const item = nonEmpty[i];
          const gap = item.x - prevEnd;
          if (gap > gapColThreshold) {
            cells.push(curCell.trim());
            curCell = item.str;
            lineText += '  ' + item.str;
          } else {
            const sep = !curCell.endsWith(' ') && !item.str.startsWith(' ') && gap > 1.2 ? ' ' : '';
            curCell += sep + item.str;
            lineText += sep + item.str;
          }
          prevEnd = Math.max(prevEnd, item.endX);
        }
        cells.push(curCell.trim());

        const cleanLine = lineText.trim();
        if (cleanLine) {
          lines.push(cleanLine);
          // Also split multi-space runs when single-span rows came from tabular fixed-width PDFs
          if (cells.length === 1 && /\s{2,}/.test(cells[0])) {
            tableRows.push(cells[0].split(/\s{2,}/).map((c) => c.trim()).filter(Boolean));
          } else {
            tableRows.push(cells.filter((c) => c.length > 0));
          }
        }
      }

      pages.push({ lines, tableRows });
    }
    return pages;
  } finally {
    await loadingTask.destroy();
  }
}

async function extractPdfPagesText(pdfBuffer: Buffer, signal?: AbortSignal): Promise<string[]> {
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
    await assertReadablePdf(first.data, first.name);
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
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') throw err;
          throw new ClientError(422, 'Could not compress PDF — the file may be encrypted or damaged.');
        }
        return fs.readFile(dst);
      });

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

    const doc = await assertReadablePdf(first.data, first.name);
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
    const body = pages
      .map((p, i) => `<section><h2>Page ${i + 1}</h2><pre>${escapeHtml(p)}</pre></section>`)
      .join('');
    const htmlDoc = `<!doctype html><meta charset="utf-8"><title>${escapeHtml(stem)}</title>${body}`;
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
    const targetFmt =
      slug.endsWith('-to-jpg') ? 'jpg' : slug.endsWith('-to-png') ? 'png' : 'webp';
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
    const lo = await libreOfficeConvert(files, 'pdf', signal);
    return {
      data: lo.data,
      filename: `${stem}.pdf`,
      mimeType: 'application/pdf',
    };
  }

  if (slug === 'pdf-to-word') {
    const { Document: DocxDocument, Packer, Paragraph } = await import('docx');
    const pages = await extractPdfPagesText(first.data, signal);
    if (!pages.some((p) => p.trim().length > 0)) {
      throw new ClientError(422, 'No selectable text found in this PDF. Try OCR Searchable PDF first.');
    }
    const children: InstanceType<typeof Paragraph>[] = [];
    for (const pageText of pages) {
      for (const line of pageText.split(/\r?\n/)) {
        children.push(new Paragraph(line));
      }
    }
    const doc = new DocxDocument({
      sections: [{ children }],
    });
    const out = await Packer.toBuffer(doc);
    return {
      data: out,
      filename: `${stem}.docx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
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
    const sheet = workbook.addWorksheet('Extracted');
    for (const row of rows) {
      sheet.addRow(row);
    }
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
    const pngPages = await renderPdfPagesWithGs(first.data, dpi, signal);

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
        `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Page ${i + 1}</title></head><body><pre>${escapeHtml(text)}</pre></body></html>`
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

  throw new ClientError(404, `${slug} is not implemented on this server yet.`);
}
