import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
const execFileAsync = promisify(execFile);
const FONT_PATH = path.resolve(process.cwd(), 'public/static/cairo.ttf');
const SRGB_ICC_PATH = '/usr/share/color/icc/ghostscript/srgb.icc';
async function loadSharp() {
    try {
        const mod = await import('sharp');
        return mod.default;
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`Image processing library (sharp) is unavailable on this runtime: ${msg}`);
    }
}
export function safeStem(name) {
    const base = path.parse(name).name;
    const cleaned = base.replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(0, 90);
    return cleaned || 'converted';
}
export function parseRanges(spec, total) {
    const out = [];
    for (const rawToken of (spec || '').split(',')) {
        const token = rawToken.trim();
        if (!token)
            continue;
        const match = token.match(/^(?:(\d*)\s*-\s*(\d*)|(\d+))$/);
        if (!match) {
            throw new Error(`Invalid page range: ${token}`);
        }
        let a;
        let b;
        if (match[3]) {
            a = b = Number.parseInt(match[3], 10);
        }
        else {
            a = match[1] ? Number.parseInt(match[1], 10) : 1;
            b = match[2] ? Number.parseInt(match[2], 10) : total;
        }
        if (a < 1 || b < a || b > total) {
            throw new Error(`Page range ${token} outside 1-${total}`);
        }
        for (let i = a - 1; i < b; i++) {
            out.push(i);
        }
    }
    if (out.length === 0) {
        throw new Error('Please enter page numbers or ranges, e.g. 1,3,5-8');
    }
    return Array.from(new Set(out));
}
export async function findBinary(name) {
    try {
        const { stdout } = await execFileAsync('which', [name], { timeout: 5000 });
        const found = stdout.trim();
        return found || null;
    }
    catch {
        return null;
    }
}
async function withTempDir(fn) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pdfgo-'));
    try {
        return await fn(dir);
    }
    finally {
        await fs.rm(dir, { recursive: true, force: true });
    }
}
function escapeHtml(text) {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
function escapeCsvCell(value) {
    if (/[",\r\n]/.test(value)) {
        return `"${value.replace(/"/g, '""')}"`;
    }
    return value;
}
async function extractPdfPagesText(pdfBuffer) {
    const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const loadingTask = pdfjsLib.getDocument({
        data: new Uint8Array(pdfBuffer),
        useSystemFonts: true,
        verbosity: 0,
    });
    const doc = await loadingTask.promise;
    try {
        const pages = [];
        for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
            const page = await doc.getPage(pageNum);
            const textContent = await page.getTextContent();
            const lines = [];
            let currentLine = '';
            let lastY = null;
            for (const item of textContent.items) {
                if (!('str' in item))
                    continue;
                const y = Array.isArray(item.transform) ? item.transform[5] : null;
                if (lastY !== null && y !== null && Math.abs(y - lastY) > 2) {
                    lines.push(currentLine.trimEnd());
                    currentLine = item.str;
                }
                else {
                    if (currentLine && item.str && !currentLine.endsWith(' ') && !item.str.startsWith(' ')) {
                        currentLine += ' ';
                    }
                    currentLine += item.str;
                }
                if (item.hasEOL) {
                    lines.push(currentLine.trimEnd());
                    currentLine = '';
                    lastY = null;
                }
                else {
                    lastY = y;
                }
            }
            if (currentLine.trim()) {
                lines.push(currentLine.trimEnd());
            }
            pages.push(lines.join('\n'));
        }
        return pages;
    }
    finally {
        await loadingTask.destroy();
    }
}
async function renderPdfPagesWithGs(pdfBuffer, dpi) {
    const gs = await findBinary('gs');
    if (!gs) {
        throw new Error('Ghostscript is required for PDF rasterization on this server.');
    }
    const safeDpi = Math.max(72, Math.min(300, Math.round(dpi || 150)));
    return withTempDir(async (dir) => {
        const src = path.join(dir, 'input.pdf');
        const outPattern = path.join(dir, 'page_%04d.png');
        await fs.writeFile(src, pdfBuffer);
        await execFileAsync(gs, [
            '-dSAFER',
            '-dBATCH',
            '-dNOPAUSE',
            '-sDEVICE=png16m',
            `-r${safeDpi}`,
            `-sOutputFile=${outPattern}`,
            src,
        ], { timeout: 120000 });
        const entries = (await fs.readdir(dir))
            .filter((f) => f.startsWith('page_') && f.endsWith('.png'))
            .sort();
        if (entries.length === 0) {
            throw new Error('Failed to render PDF pages');
        }
        return Promise.all(entries.map((entry) => fs.readFile(path.join(dir, entry))));
    });
}
async function textToPdf(text) {
    const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
    const { default: fontkit } = await import('@pdf-lib/fontkit');
    const pdfDoc = await PDFDocument.create();
    pdfDoc.registerFontkit(fontkit);
    let font;
    try {
        const fontBytes = await fs.readFile(FONT_PATH);
        font = await pdfDoc.embedFont(fontBytes, { subset: true });
    }
    catch {
        font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    }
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
    if (rawLines.length === 0)
        rawLines.push('');
    for (const rawLine of rawLines) {
        const chunks = [];
        if (!rawLine) {
            chunks.push('');
        }
        else {
            let current = '';
            for (const ch of rawLine) {
                const candidate = current + ch;
                let width = 0;
                try {
                    width = font.widthOfTextAtSize(candidate, fontSize);
                }
                catch {
                    width = candidate.length * 6;
                }
                if (width > maxWidth && current.length > 0) {
                    chunks.push(current);
                    current = ch;
                }
                else {
                    current = candidate;
                }
            }
            if (current)
                chunks.push(current);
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
                }
                catch {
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
async function imageToPdf(files, dpi = 150) {
    const { PDFDocument } = await import('pdf-lib');
    const sharp = await loadSharp();
    const safeDpi = Math.max(72, Math.min(300, Math.round(dpi || 150)));
    const pdfDoc = await PDFDocument.create();
    for (const file of files) {
        const ext = path.extname(file.name).toLowerCase();
        let imgBuffer = file.data;
        try {
            const pipeline = ext === '.svg'
                ? sharp(imgBuffer, { density: safeDpi }).resize({ width: 1800, withoutEnlargement: true })
                : sharp(imgBuffer);
            const meta = await pipeline.metadata();
            const useJpeg = meta.format === 'jpeg' && !meta.hasAlpha;
            imgBuffer = useJpeg
                ? await pipeline.jpeg({ quality: 92 }).toBuffer()
                : await pipeline.flatten({ background: '#ffffff' }).png().toBuffer();
            const embedded = useJpeg
                ? await pdfDoc.embedJpg(imgBuffer)
                : await pdfDoc.embedPng(imgBuffer);
            const widthPt = (embedded.width * 72) / safeDpi;
            const heightPt = (embedded.height * 72) / safeDpi;
            const page = pdfDoc.addPage([widthPt, heightPt]);
            page.drawImage(embedded, { x: 0, y: 0, width: widthPt, height: heightPt });
        }
        catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (ext === '.heic' || ext === '.heif') {
                throw new Error(`HEIC/HEIF decoding is not supported by this server build (${msg})`);
            }
            throw new Error(`Failed to process image ${file.name}: ${msg}`);
        }
    }
    if (pdfDoc.getPageCount() === 0) {
        throw new Error('No supported images found');
    }
    const saved = await pdfDoc.save();
    return Buffer.from(saved);
}
async function extractImagesFromPdf(pdfBuffer) {
    const { PDFDocument, PDFName, PDFNumber, PDFRawStream } = await import('pdf-lib');
    const { default: JSZip } = await import('jszip');
    const sharp = await loadSharp();
    const pdfDoc = await PDFDocument.load(pdfBuffer, { ignoreEncryption: true });
    const zip = new JSZip();
    let count = 0;
    for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
        if (!(obj instanceof PDFRawStream))
            continue;
        const subtype = obj.dict.get(PDFName.of('Subtype'));
        if (subtype !== PDFName.of('Image'))
            continue;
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
        if (width > 0 && height > 0) {
            try {
                const decoded = filterName === 'FlateDecode' ? zlib.inflateSync(raw) : raw;
                const expectedRgb = width * height * 3;
                const expectedGray = width * height;
                const expectedRgba = width * height * 4;
                let channels = null;
                if (decoded.length === expectedRgb)
                    channels = 3;
                else if (decoded.length === expectedGray)
                    channels = 1;
                else if (decoded.length === expectedRgba)
                    channels = 4;
                if (channels) {
                    const png = await sharp(decoded, {
                        raw: { width, height, channels },
                    })
                        .png()
                        .toBuffer();
                    count += 1;
                    zip.file(`image_${count}.png`, png);
                }
            }
            catch {
                // Skip unsupported color spaces or predictors
            }
        }
    }
    if (count === 0) {
        throw new Error('No embedded images found in this PDF');
    }
    return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
async function libreOfficeConvert(files, outExt) {
    const bin = await findBinary('libreoffice');
    if (!bin) {
        throw new Error('Office conversion requires LibreOffice, which is not installed on this server.');
    }
    return withTempDir(async (dir) => {
        const inp = path.join(dir, 'in');
        const out = path.join(dir, 'out');
        const profile = path.join(dir, 'profile');
        await fs.mkdir(inp, { recursive: true });
        await fs.mkdir(out, { recursive: true });
        const inputPaths = [];
        for (const file of files) {
            const target = path.join(inp, path.basename(file.name));
            await fs.writeFile(target, file.data);
            inputPaths.push(target);
        }
        await execFileAsync(bin, [
            `-env:UserInstallation=file://${profile}`,
            '--headless',
            '--convert-to',
            outExt,
            '--outdir',
            out,
            ...inputPaths,
        ], { timeout: 120000 });
        const results = await fs.readdir(out);
        if (results.length === 0) {
            throw new Error('Office conversion produced no output.');
        }
        const resultPath = path.join(out, results[0]);
        return {
            data: await fs.readFile(resultPath),
            name: results[0],
        };
    });
}
function stripHtmlToText(input) {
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
function stripRtfToText(input) {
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
export async function convertFiles(slug, files, opts) {
    const [first] = files;
    const stem = safeStem(first.name);
    const ext = path.extname(first.name).toLowerCase().replace(/^\./, '');
    const quality = Math.max(10, Math.min(100, Number(opts.quality) || 90));
    const dpi = Math.max(72, Math.min(300, Number(opts.dpi) || 150));
    if (slug === 'pdf-merge') {
        const { PDFDocument } = await import('pdf-lib');
        const merged = await PDFDocument.create();
        for (const file of files) {
            const src = await PDFDocument.load(file.data, { ignoreEncryption: true });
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
        const src = await PDFDocument.load(first.data, { ignoreEncryption: true });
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
        const gs = await findBinary('gs');
        const level = opts.compression || 'medium';
        if (gs) {
            const preset = level === 'high' ? '/screen' : level === 'low' ? '/printer' : '/ebook';
            const compressed = await withTempDir(async (dir) => {
                const src = path.join(dir, 'source.pdf');
                const dst = path.join(dir, 'compressed.pdf');
                await fs.writeFile(src, first.data);
                await execFileAsync(gs, [
                    '-sDEVICE=pdfwrite',
                    '-dCompatibilityLevel=1.4',
                    `-dPDFSETTINGS=${preset}`,
                    '-dNOPAUSE',
                    '-dQUIET',
                    '-dBATCH',
                    `-sOutputFile=${dst}`,
                    src,
                ], { timeout: 120000 });
                return fs.readFile(dst);
            });
            return {
                data: compressed,
                filename: `${stem}_compressed.pdf`,
                mimeType: 'application/pdf',
            };
        }
        const { PDFDocument } = await import('pdf-lib');
        const doc = await PDFDocument.load(first.data, { ignoreEncryption: true });
        const saved = await doc.save({ useObjectStreams: true });
        return {
            data: Buffer.from(saved),
            filename: `${stem}_compressed.pdf`,
            mimeType: 'application/pdf',
        };
    }
    if (slug === 'pdf-ocr') {
        const tesseract = await findBinary('tesseract');
        if (!tesseract) {
            throw new Error('OCR engine (Tesseract) is unavailable on this server.');
        }
        const { PDFDocument } = await import('pdf-lib');
        const lang = opts.ocr_lang || 'ara+eng';
        const pngPages = await renderPdfPagesWithGs(first.data, 150);
        const merged = await PDFDocument.create();
        await withTempDir(async (dir) => {
            for (let i = 0; i < pngPages.length; i++) {
                const imgPath = path.join(dir, `page_${i}.png`);
                const outBase = path.join(dir, `page_${i}_out`);
                await fs.writeFile(imgPath, pngPages[i]);
                await execFileAsync(tesseract, [imgPath, outBase, '-l', lang, 'pdf'], {
                    timeout: 120000,
                });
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
        const zipBuffer = await extractImagesFromPdf(first.data);
        return {
            data: zipBuffer,
            filename: `${stem}_images.zip`,
            mimeType: 'application/zip',
        };
    }
    if (slug === 'pdf-to-txt') {
        const pages = await extractPdfPagesText(first.data);
        return {
            data: Buffer.from(pages.join('\n\n'), 'utf-8'),
            filename: `${stem}.txt`,
            mimeType: 'text/plain; charset=utf-8',
        };
    }
    if (slug === 'pdf-to-html') {
        const pages = await extractPdfPagesText(first.data);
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
        const pngPages = await renderPdfPagesWithGs(first.data, dpi);
        const convertPage = async (png) => {
            if (fmt === 'png')
                return png;
            if (fmt === 'jpg')
                return sharp(png).jpeg({ quality }).toBuffer();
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
            const pageBuf = await convertPage(pngPages[i]);
            zip.file(`page_${String(i + 1).padStart(3, '0')}.${fmt}`, pageBuf);
        }
        return {
            data: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }),
            filename: `${stem}_pages.zip`,
            mimeType: 'application/zip',
        };
    }
    if (slug === 'images-to-pdf' ||
        slug === 'jpg-to-pdf' ||
        slug === 'png-to-pdf' ||
        slug === 'webp-to-pdf' ||
        slug === 'heic-to-pdf' ||
        slug === 'bmp-to-pdf' ||
        slug === 'gif-to-pdf') {
        return {
            data: await imageToPdf(files, dpi),
            filename: `${stem}.pdf`,
            mimeType: 'application/pdf',
        };
    }
    if (slug === 'png-to-jpg' ||
        slug === 'webp-to-jpg' ||
        slug === 'heic-to-jpg' ||
        slug === 'jpg-to-png' ||
        slug === 'heic-to-png' ||
        slug === 'jpg-to-webp' ||
        slug === 'svg-to-png' ||
        slug === 'svg-to-jpg') {
        const sharp = await loadSharp();
        const targetFmt = slug.endsWith('-to-jpg') ? 'jpg' : slug.endsWith('-to-png') ? 'png' : 'webp';
        try {
            const pipeline = ext === 'svg'
                ? sharp(first.data, { density: 150 }).resize({ width: 1800, withoutEnlargement: true })
                : sharp(first.data);
            let out;
            if (targetFmt === 'jpg') {
                out = await pipeline.flatten({ background: '#ffffff' }).jpeg({ quality }).toBuffer();
            }
            else if (targetFmt === 'png') {
                out = await pipeline.png().toBuffer();
            }
            else {
                out = await pipeline.webp({ quality }).toBuffer();
            }
            return {
                data: out,
                filename: `${stem}.${targetFmt}`,
                mimeType: targetFmt === 'jpg' ? 'image/jpeg' : `image/${targetFmt}`,
            };
        }
        catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (ext === 'heic' || ext === 'heif') {
                throw new Error(`HEIC/HEIF conversion is not supported on this server build (${msg})`);
            }
            throw new Error(`Image conversion failed: ${msg}`);
        }
    }
    if (slug === 'svg-to-pdf') {
        return {
            data: await imageToPdf(files, dpi),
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
            const parts = [];
            for (const name of chapterNames) {
                const htmlText = await zip.files[name].async('string');
                const stripped = stripHtmlToText(htmlText);
                if (stripped)
                    parts.push(stripped);
            }
            if (parts.length === 0) {
                throw new Error('No readable text chapters found in EPUB');
            }
            return {
                data: await textToPdf(parts.join('\n\n')),
                filename: `${stem}.pdf`,
                mimeType: 'application/pdf',
            };
        }
        catch (err) {
            if (err instanceof Error && err.message.includes('No readable text'))
                throw err;
            throw new Error('Invalid EPUB archive');
        }
    }
    if (slug === 'html-to-pdf' || slug === 'markdown-to-pdf' || slug === 'csv-to-pdf' || slug === 'rtf-to-pdf') {
        const bin = await findBinary('libreoffice');
        if (bin) {
            const lo = await libreOfficeConvert(files, 'pdf');
            return { data: lo.data, filename: `${stem}.pdf`, mimeType: 'application/pdf' };
        }
        const rawText = first.data.toString('utf-8').replace(/^\uFEFF/, '');
        let formatted = rawText;
        if (slug === 'html-to-pdf') {
            formatted = stripHtmlToText(rawText) || rawText;
        }
        else if (slug === 'rtf-to-pdf') {
            formatted = stripRtfToText(rawText) || rawText;
        }
        else if (slug === 'csv-to-pdf') {
            formatted = rawText
                .split(/\r?\n/)
                .map((line) => line.split(',').map((c) => c.trim()).join('   |   '))
                .join('\n');
        }
        return {
            data: await textToPdf(formatted),
            filename: `${stem}.pdf`,
            mimeType: 'application/pdf',
        };
    }
    if (slug === 'word-to-pdf' ||
        slug === 'excel-to-pdf' ||
        slug === 'powerpoint-to-pdf' ||
        slug === 'odt-to-pdf') {
        const lo = await libreOfficeConvert(files, 'pdf');
        return {
            data: lo.data,
            filename: `${stem}.pdf`,
            mimeType: 'application/pdf',
        };
    }
    if (slug === 'pdf-to-word') {
        const { Document: DocxDocument, Packer, Paragraph } = await import('docx');
        const pages = await extractPdfPagesText(first.data);
        const children = [];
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
        const pages = await extractPdfPagesText(first.data);
        const workbook = new ExcelJS.Workbook();
        const sheet = workbook.addWorksheet('Extracted');
        for (const pageText of pages) {
            for (const line of pageText.split(/\r?\n/)) {
                sheet.addRow([line]);
            }
        }
        const arrayBuffer = await workbook.xlsx.writeBuffer();
        return {
            data: Buffer.from(arrayBuffer),
            filename: `${stem}.xlsx`,
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        };
    }
    if (slug === 'pdf-to-csv') {
        const pages = await extractPdfPagesText(first.data);
        const csvLines = [];
        for (const pageText of pages) {
            for (const line of pageText.split(/\r?\n/)) {
                csvLines.push(escapeCsvCell(line));
            }
        }
        return {
            data: Buffer.from(`\uFEFF${csvLines.join('\r\n')}`, 'utf-8'),
            filename: `${stem}.csv`,
            mimeType: 'text/csv; charset=utf-8',
        };
    }
    if (slug === 'pdf-to-rtf') {
        const pages = await extractPdfPagesText(first.data);
        const body = pages
            .map((p) => p
            .replace(/\\/g, '\\\\')
            .replace(/\{/g, '\\{')
            .replace(/\}/g, '\\}')
            .replace(/\r?\n/g, '\\par '))
            .join('\\par\\page ');
        return {
            data: Buffer.from(`{\\rtf1\\ansi ${body}}`, 'utf-8'),
            filename: `${stem}.rtf`,
            mimeType: 'application/rtf',
        };
    }
    if (slug === 'pdf-to-powerpoint') {
        const PptxGenJSModule = await import('pptxgenjs');
        const PptxGenJS = PptxGenJSModule.default ??
            PptxGenJSModule;
        const pngPages = await renderPdfPagesWithGs(first.data, dpi);
        const pptx = new PptxGenJS();
        pptx.layout = 'LAYOUT_16x9';
        for (const png of pngPages) {
            const slide = pptx.addSlide();
            slide.addImage({
                data: `data:image/png;base64,${png.toString('base64')}`,
                x: 0,
                y: 0,
                w: '100%',
                h: '100%',
            });
        }
        const out = (await pptx.write({ outputType: 'nodebuffer' }));
        return {
            data: out,
            filename: `${stem}.pptx`,
            mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        };
    }
    if (slug === 'pdf-to-epub') {
        const { default: JSZip } = await import('jszip');
        const pages = await extractPdfPagesText(first.data);
        const zip = new JSZip();
        zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
        zip.file('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
        const manifest = pages
            .map((_, i) => `<item id="p${i}" href="p${i}.xhtml" media-type="application/xhtml+xml"/>`)
            .join('');
        const spine = pages.map((_, i) => `<itemref idref="p${i}"/>`).join('');
        zip.file('OEBPS/content.opf', `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">${crypto.randomUUID()}</dc:identifier><dc:title>${escapeHtml(stem)}</dc:title><dc:language>en</dc:language></metadata><manifest>${manifest}</manifest><spine>${spine}</spine></package>`);
        pages.forEach((text, i) => {
            zip.file(`OEBPS/p${i}.xhtml`, `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Page ${i + 1}</title></head><body><pre>${escapeHtml(text)}</pre></body></html>`);
        });
        return {
            data: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }),
            filename: `${stem}.epub`,
            mimeType: 'application/epub+zip',
        };
    }
    if (slug === 'pdf-to-pdfa') {
        const gs = await findBinary('gs');
        let hasIcc = false;
        try {
            await fs.access(SRGB_ICC_PATH);
            hasIcc = true;
        }
        catch {
            hasIcc = false;
        }
        if (!gs || !hasIcc) {
            throw new Error('Ghostscript and an sRGB ICC profile are required for PDF/A conversion.');
        }
        const archival = await withTempDir(async (dir) => {
            const src = path.join(dir, 'source.pdf');
            const dst = path.join(dir, 'archival.pdf');
            await fs.writeFile(src, first.data);
            await execFileAsync(gs, [
                '-dPDFA=2',
                '-dBATCH',
                '-dNOPAUSE',
                '-dNOOUTERSAVE',
                '-sDEVICE=pdfwrite',
                '-dPDFACompatibilityPolicy=1',
                `-sOutputFile=${dst}`,
                '-sColorConversionStrategy=RGB',
                `-sOutputICCProfile=${SRGB_ICC_PATH}`,
                src,
            ], { timeout: 120000 });
            return fs.readFile(dst);
        });
        return {
            data: archival,
            filename: `${stem}_PDF-A.pdf`,
            mimeType: 'application/pdf',
        };
    }
    throw new Error(`${slug} is not implemented on this server yet.`);
}
