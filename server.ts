import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import multer from 'multer';
import { CATALOG } from './src/catalog.js';
import { attachIdentity, createAuthRouter } from './src/auth.js';
import { chargilyWebhook, createBillingRouter, stripeWebhook } from './src/billing.js';
import { checkUploads, quotaPrecheck, recordSuccess } from './src/quota.js';
import { runAiImageTune, runAiPdfAssistant, runAiToolAdvisor, streamAiChat, type AiPdfTask } from './src/ai.js';
import { ClientError, convertFiles, findBinary } from './src/converter.js';
import {
  buildLlmsTxt,
  buildRobotsTxt,
  buildSitemapXml,
  renderSeoHtml,
  resolveSeoBaseUrl,
} from './src/seo-render.js';
import type { StagedFile } from './src/types.js';

const PORT = Number(process.env.PORT) || 3000;
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB) || 100;
const ALLOWED_MAX = MAX_UPLOAD_MB * 1024 * 1024;

const ROOT = process.cwd();
const WEB_DIST = path.join(ROOT, 'web', 'dist');
const PUBLIC_DIR = path.join(ROOT, 'public');
const UPLOAD_TMP = path.join(os.tmpdir(), 'pdfgo-uploads');
const IS_DEV = !process.env.VERCEL && process.env.NODE_ENV !== 'production';

fsSync.mkdirSync(UPLOAD_TMP, { recursive: true });

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(
  helmet({
    contentSecurityPolicy: false,
    xFrameOptions: false, // Allow iframe embedding in AI Studio preview
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: false,
    crossOriginResourcePolicy: false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  })
);

app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

const convertLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { detail: 'Too many conversion requests. Please wait a few minutes and try again.' },
});

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_TMP),
    filename: (_req, _file, cb) => cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`),
  }),
  limits: {
    fileSize: ALLOWED_MAX,
    fieldSize: 16 * 1024 * 1024,
    files: 30,
  },
});

// Payment webhooks need the raw request body for signature verification,
// so they are registered before the JSON body parser.
app.post('/api/billing/webhook/stripe', express.raw({ type: '*/*', limit: '1mb' }), stripeWebhook);
app.post('/api/billing/webhook/chargily', express.raw({ type: '*/*', limit: '1mb' }), chargilyWebhook);

app.use(express.json({ limit: '32kb' }));
app.use('/api/auth', attachIdentity, createAuthRouter());
app.use('/api/billing', attachIdentity, createBillingRouter());

app.get('/docs', (_req: Request, res: Response) => {
  res.type('html').send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PDFGO API Documentation</title>
<style>
  body{font-family:Inter,ui-sans-serif,system-ui,sans-serif;background:#fafaf9;color:#1c1917;margin:0}
  .docs-wrap{max-width:820px;margin:auto;padding:40px 20px}
  .back{color:#4f46e5;text-decoration:none;font-size:14px;font-weight:500}
  .docs-card{background:#fff;border:1px solid #e7e5e4;border-radius:12px;padding:20px;margin:14px 0}
  .docs-card p{color:#78716c;margin:10px 0 0;font-size:14px;line-height:1.6}
  .docs-code{background:#f5f5f4;color:#1c1917;padding:3px 8px;border-radius:6px;font-size:13px;font-weight:600}
  .badge{display:inline-block;padding:3px 8px;border-radius:6px;background:#eef2ff;color:#4f46e5;font-weight:700;font-size:12px;margin-right:8px}
</style></head><body><div class="docs-wrap">
<a class="back" href="/">← Back to PDFGO Workspace</a>
<h1 style="margin:18px 0 6px;font-size:28px">PDF<span style="color:#4f46e5">GO</span> API</h1>
<p style="color:#78716c;margin-top:0">Document and image conversion endpoints.</p>
<div class="docs-card"><span class="badge">GET</span><code class="docs-code">/api/health</code><p>Returns service status, tool count, upload limit, and available system binaries.</p></div>
<div class="docs-card"><span class="badge">GET</span><code class="docs-code">/api/tools</code><p>Returns the full catalog of ${CATALOG.length} supported conversion tools.</p></div>
  <div class="docs-card"><span class="badge">POST</span><code class="docs-code">/api/convert</code><p>Multipart form-data upload: <code class="docs-code">slug</code>, <code class="docs-code">files</code> (up to 30 files, max ${MAX_UPLOAD_MB} MB each), plus optional <code class="docs-code">ranges</code>, <code class="docs-code">compression</code>, <code class="docs-code">quality</code>, <code class="docs-code">dpi</code>, <code class="docs-code">ocr_lang</code>, <code class="docs-code">target_format</code>, <code class="docs-code">watermark_text</code>, <code class="docs-code">page_order</code>, <code class="docs-code">annotations</code>.</p></div>
  <div class="docs-card"><span class="badge">POST</span><code class="docs-code">/api/ai/pdf</code><p>AI PDF analysis: multipart <code class="docs-code">file</code> (PDF), <code class="docs-code">task</code> (<code class="docs-code">summarize | qa | extract | translate</code>), optional <code class="docs-code">question</code> and <code class="docs-code">target_lang</code>.</p></div>
</div></body></html>`);
});

function resolveBaseUrl(req: Request): string {
  const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol || 'https';
  const host = req.get('host') || `localhost:${PORT}`;
  return resolveSeoBaseUrl(`${proto}://${host}`);
}

app.use((req: Request, res: Response, next: NextFunction) => {
  if (
    (req.method === 'GET' || req.method === 'HEAD') &&
    req.path.length > 1 &&
    req.path.endsWith('/') &&
    !req.path.startsWith('/api/')
  ) {
    const clean = req.path.replace(/\/+$/, '') || '/';
    const qsIdx = req.originalUrl.indexOf('?');
    const qs = qsIdx >= 0 ? req.originalUrl.slice(qsIdx) : '';
    res.redirect(301, `${clean}${qs}`);
    return;
  }
  next();
});

app.get('/robots.txt', (req: Request, res: Response) => {
  res.type('text/plain').send(buildRobotsTxt(resolveBaseUrl(req)));
});

app.get('/sitemap.xml', (req: Request, res: Response) => {
  res.type('application/xml').send(buildSitemapXml(resolveBaseUrl(req)));
});

app.get('/llms.txt', (req: Request, res: Response) => {
  res.type('text/plain; charset=utf-8').send(buildLlmsTxt(resolveBaseUrl(req)));
});

app.get('/api/health', async (_req: Request, res: Response) => {
  const [libreoffice, ghostscript, tesseract] = await Promise.all([
    findBinary('libreoffice'),
    findBinary('gs'),
    findBinary('tesseract'),
  ]);
  res.json({
    status: 'ok',
    service: 'PDFGO Web',
    tools: CATALOG.length,
    libreoffice: libreoffice !== null,
    ghostscript: ghostscript !== null,
    tesseract: tesseract !== null,
    ai_available: Boolean(process.env.GEMINI_API_KEY?.trim()),
    max_upload_mb: MAX_UPLOAD_MB,
  });
});

app.get('/api/tools', (_req: Request, res: Response) => {
  res.json(CATALOG);
});

app.post('/api/convert', convertLimiter, attachIdentity, quotaPrecheck(MAX_UPLOAD_MB), upload.array('files', 30), async (req: Request, res: Response) => {
  const uploaded = (req.files as Express.Multer.File[] | undefined) || [];
  const abortCtl = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) abortCtl.abort();
  };
  res.on('close', onClose);

  try {
    const slug = String(req.body?.slug || '');
    const spec = CATALOG.find((item) => item.slug === slug);
    if (!spec) {
      res.status(404).json({ detail: 'Unknown conversion tool.' });
      return;
    }

    if (uploaded.length === 0) {
      res.status(400).json({ detail: 'Upload at least one file.' });
      return;
    }
    if (uploaded.length > 30) {
      res.status(400).json({ detail: 'Maximum 30 files per conversion.' });
      return;
    }

    const quotaFail = checkUploads(req, uploaded, slug, MAX_UPLOAD_MB);
    if (quotaFail) {
      res.status(quotaFail.status).json({ detail: quotaFail.detail, code: quotaFail.code });
      return;
    }

    const staged: StagedFile[] = [];
    for (const file of uploaded) {
      if (file.size === 0) {
        throw new ClientError(400, `${file.originalname}: file is empty.`);
      }
      if (file.size > ALLOWED_MAX) {
        throw new ClientError(413, `${file.originalname}: exceeds ${MAX_UPLOAD_MB} MB limit.`);
      }
      const ext = path.extname(file.originalname || '').toLowerCase().replace(/^\./, '');
      const allowedExts = spec.ext || [];
      if (
        allowedExts.length > 0 &&
        !allowedExts.includes(ext) &&
        !(slug === 'images-to-pdf' && (ext === 'tif' || ext === 'tiff'))
      ) {
        throw new ClientError(415, `Unsupported input format: .${ext || '(none)'}`);
      }
      const data = await fs.readFile(file.path);
      staged.push({
        name: file.originalname || 'upload',
        data,
      });
    }

    if (staged.length < (spec.min || 1)) {
      throw new ClientError(400, `This tool requires at least ${spec.min} files.`);
    }

    const result = await convertFiles(slug, staged, {
      ranges: String(req.body?.ranges || ''),
      compression: String(req.body?.compression || 'medium'),
      quality: Number(req.body?.quality || 90),
      dpi: Number(req.body?.dpi || 150),
      ocr_lang: String(req.body?.ocr_lang || 'ara+eng'),
      password: req.body?.password !== undefined ? String(req.body.password) : undefined,
      owner_password: req.body?.owner_password !== undefined ? String(req.body.owner_password) : undefined,
      watermark_text: req.body?.watermark_text !== undefined ? String(req.body.watermark_text) : undefined,
      watermark_opacity: req.body?.watermark_opacity !== undefined ? Number(req.body.watermark_opacity) : undefined,
      watermark_position: req.body?.watermark_position !== undefined ? String(req.body.watermark_position) : undefined,
      page_order: req.body?.page_order !== undefined ? String(req.body.page_order) : undefined,
      page_number_pos: req.body?.page_number_pos !== undefined ? String(req.body.page_number_pos) : undefined,
      page_number_format: req.body?.page_number_format !== undefined ? String(req.body.page_number_format) : undefined,
      page_number_start: req.body?.page_number_start !== undefined ? Number(req.body.page_number_start) : undefined,
      annotations: req.body?.annotations !== undefined ? String(req.body.annotations) : undefined,
      target_format: req.body?.target_format !== undefined ? String(req.body.target_format) : undefined,
      image_edits: req.body?.image_edits !== undefined ? String(req.body.image_edits) : undefined,
      signal: abortCtl.signal,
    });

    if (abortCtl.signal.aborted || res.writableEnded) return;

    const encodedName = encodeURIComponent(result.filename);
    const asciiFallback = result.filename.replace(/[^\x20-\x7E]+/g, '_').replace(/"/g, '');

    await recordSuccess(req, slug, result.filename, result.data.length);

    res.setHeader('Content-Type', result.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`
    );
    res.setHeader('X-Output-Name', encodedName);
    if (result.note) {
      res.setHeader('X-Pdfgo-Note', encodeURIComponent(result.note));
    }
    res.setHeader('Access-Control-Expose-Headers', 'X-Output-Name, X-Pdfgo-Note, Content-Disposition');
    res.send(result.data);
  } catch (err) {
    if (res.headersSent) return;
    if (err instanceof ClientError) {
      res.status(err.statusCode).json({ detail: err.message });
      return;
    }
    if (err instanceof Error && err.name === 'AbortError') {
      res.status(499).json({ detail: 'Conversion cancelled.' });
      return;
    }
    console.error('[PDFGO conversion error]', err);
    res.status(500).json({ detail: 'Conversion failed due to an unexpected processing error.' });
  } finally {
    res.off('close', onClose);
    await Promise.all(
      uploaded.map((file) => (file.path ? fs.rm(file.path, { force: true }).catch(() => {}) : Promise.resolve()))
    );
  }
});

app.post('/api/ai/pdf', convertLimiter, attachIdentity, quotaPrecheck(MAX_UPLOAD_MB), upload.single('file'), async (req: Request, res: Response) => {
  const file = req.file;
  const abortCtl = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) abortCtl.abort();
  };
  res.on('close', onClose);

  try {
    if (!file) {
      res.status(400).json({ detail: 'Upload a PDF file to analyze.' });
      return;
    }
    if (file.size === 0) {
      throw new ClientError(400, `${file.originalname}: file is empty.`);
    }
    const aiFail = checkUploads(req, [file], 'ai-pdf-assistant', MAX_UPLOAD_MB);
    if (aiFail) {
      res.status(aiFail.status).json({ detail: aiFail.detail, code: aiFail.code });
      return;
    }
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ext !== '.pdf') {
      throw new ClientError(415, 'AI PDF Assistant accepts PDF files only.');
    }

    const rawTask = String(req.body?.task || 'summarize') as AiPdfTask;
    if (!['summarize', 'qa', 'extract', 'translate'].includes(rawTask)) {
      throw new ClientError(400, 'Unsupported AI task.');
    }

    const pdfBuffer = await fs.readFile(file.path);
    const out = await runAiPdfAssistant({
      pdfBuffer,
      filename: file.originalname || 'document.pdf',
      task: rawTask,
      question: req.body?.question ? String(req.body.question) : undefined,
      targetLang: req.body?.target_lang ? String(req.body.target_lang) : undefined,
      uiLang: req.body?.ui_lang === 'ar' ? 'ar' : 'en',
      signal: abortCtl.signal,
    });

    if (abortCtl.signal.aborted || res.writableEnded) return;
    await recordSuccess(req, 'ai-pdf-assistant', file.originalname || 'document.pdf', file.size);
    res.json(out);
  } catch (err) {
    if (res.headersSent) return;
    if (err instanceof ClientError) {
      res.status(err.statusCode).json({ detail: err.message });
      return;
    }
    if (err instanceof Error && err.name === 'AbortError') {
      res.status(499).json({ detail: 'Request cancelled.' });
      return;
    }
    console.error('[PDFGO AI error]', err);
    res.status(500).json({ detail: 'AI PDF analysis failed unexpectedly.' });
  } finally {
    res.off('close', onClose);
    if (file?.path) {
      await fs.rm(file.path, { force: true }).catch(() => {});
    }
  }
});

app.post('/api/ai/image-tune', convertLimiter, attachIdentity, quotaPrecheck(MAX_UPLOAD_MB), upload.single('file'), async (req: Request, res: Response) => {
  const file = req.file;
  const abortCtl = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) abortCtl.abort();
  };
  res.on('close', onClose);

  try {
    if (!file) {
      res.status(400).json({ detail: 'Upload an image file to analyze.' });
      return;
    }
    if (file.size === 0) {
      throw new ClientError(400, `${file.originalname}: file is empty.`);
    }
    const imgFail = checkUploads(req, [file], 'ai-image-tune', MAX_UPLOAD_MB);
    if (imgFail) {
      res.status(imgFail.status).json({ detail: imgFail.detail, code: imgFail.code });
      return;
    }
    const ext = path.extname(file.originalname || '').toLowerCase().replace(/^\./, '');
    const allowedImg = new Set(['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'bmp', 'tiff', 'tif', 'svg']);
    if (!allowedImg.has(ext)) {
      throw new ClientError(415, `Unsupported image format: .${ext || '(none)'}`);
    }

    const imageBuffer = await fs.readFile(file.path);
    const out = await runAiImageTune({
      imageBuffer,
      filename: file.originalname || 'image.png',
      uiLang: req.body?.ui_lang === 'ar' ? 'ar' : 'en',
      signal: abortCtl.signal,
    });

    if (abortCtl.signal.aborted || res.writableEnded) return;
    await recordSuccess(req, 'ai-image-tune', file.originalname || 'image', file.size);
    res.json(out);
  } catch (err) {
    if (res.headersSent) return;
    if (err instanceof ClientError) {
      res.status(err.statusCode).json({ detail: err.message });
      return;
    }
    if (err instanceof Error && err.name === 'AbortError') {
      res.status(499).json({ detail: 'Request cancelled.' });
      return;
    }
    console.error('[PDFGO AI image-tune error]', err);
    res.status(500).json({ detail: 'AI image analysis failed unexpectedly.' });
  } finally {
    res.off('close', onClose);
    if (file?.path) {
      await fs.rm(file.path, { force: true }).catch(() => {});
    }
  }
});

app.post('/api/ai/advise', convertLimiter, attachIdentity, upload.array('files', 10), async (req: Request, res: Response) => {
  const files = ((req.files as Express.Multer.File[]) || []);
  const abortCtl = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) abortCtl.abort();
  };
  res.on('close', onClose);

  try {
    if (!files.length) {
      throw new ClientError(400, 'Please upload at least one file to analyze.');
    }
    const check = checkUploads(req, files, 'ai-advise', MAX_UPLOAD_MB);
    if (check) {
      res.status(check.status).json({ detail: check.detail, code: check.code });
      return;
    }

    const loaded = await Promise.all(
      files.map(async (f) => ({
        buffer: await fs.readFile(f.path),
        filename: f.originalname || 'file',
        size: f.size,
      }))
    );

    const out = await runAiToolAdvisor({
      files: loaded,
      toolSlug: typeof req.body?.tool_slug === 'string' ? req.body.tool_slug.trim() : undefined,
      uiLang: req.body?.ui_lang === 'ar' ? 'ar' : 'en',
      signal: abortCtl.signal,
    });

    if (abortCtl.signal.aborted || res.writableEnded) return;
    res.json(out);
  } catch (err) {
    if (res.headersSent) return;
    if (err instanceof ClientError) {
      res.status(err.statusCode).json({ detail: err.message });
      return;
    }
    if (err instanceof Error && err.name === 'AbortError') {
      res.status(499).json({ detail: 'Request cancelled.' });
      return;
    }
    console.error('[PDFGO AI advise error]', err);
    res.status(500).json({ detail: 'AI file advisor failed unexpectedly.' });
  } finally {
    res.off('close', onClose);
    await Promise.all(files.map((f) => fs.rm(f.path, { force: true }).catch(() => {})));
  }
});

app.post('/api/ai/chat', convertLimiter, attachIdentity, async (req: Request, res: Response) => {
  const abortCtl = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) abortCtl.abort();
  };
  res.on('close', onClose);

  let sseStarted = false;
  try {
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!message) {
      res.status(400).json({ detail: 'Please enter a message.' });
      return;
    }
    if (!process.env.GEMINI_API_KEY?.trim()) {
      const isAr = req.body?.ui_lang === 'ar';
      res.status(503).json({
        detail: isAr
          ? 'مساعد الدردشة يتطلب إضافة GEMINI_API_KEY في الإعدادات (Settings > Secrets).'
          : 'Chat assistant requires GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : undefined;
    const uiLang = req.body?.ui_lang === 'ar' ? 'ar' : 'en';
    const currentTool =
      req.body?.currentTool && typeof req.body.currentTool.slug === 'string'
        ? {
            slug: String(req.body.currentTool.slug).slice(0, 80),
            title: String(req.body.currentTool.title || req.body.currentTool.slug).slice(0, 120),
          }
        : undefined;

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    sseStarted = true;

    const out = await streamAiChat({
      sessionId,
      ownerKey: req.pdfgo?.usageKey || `ip:${req.ip || 'unknown'}`,
      message,
      uiLang,
      currentTool,
      signal: abortCtl.signal,
      onDelta(delta) {
        if (!res.writableEnded && !abortCtl.signal.aborted) {
          res.write(`data: ${JSON.stringify({ delta })}\n\n`);
        }
      },
    });

    if (!res.writableEnded && !abortCtl.signal.aborted) {
      res.write(`data: ${JSON.stringify({ done: true, sessionId: out.sessionId })}\n\n`);
      res.end();
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      if (sseStarted && !res.writableEnded) res.end();
      return;
    }
    const detail = err instanceof ClientError ? err.message : 'Chat assistant failed unexpectedly.';
    const status = err instanceof ClientError ? err.statusCode : 500;
    if (sseStarted) {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify({ error: detail })}\n\n`);
        res.end();
      }
      return;
    }
    if (!res.headersSent) {
      res.status(status).json({ detail });
    }
  } finally {
    res.off('close', onClose);
  }
});

app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (err instanceof multer.MulterError) {
    const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    const msg =
      err.code === 'LIMIT_FILE_SIZE'
        ? `File exceeds the ${MAX_UPLOAD_MB} MB limit.`
        : err.message;
    res.status(status).json({ detail: msg });
    return;
  }
  if (err instanceof ClientError) {
    res.status(err.statusCode).json({ detail: err.message });
    return;
  }
  if (err instanceof Error) {
    res.status(400).json({ detail: err.message });
    return;
  }
  next(err);
});

function isPageHtmlRequest(req: Request): boolean {
  if (req.method !== 'GET') return false;
  const p = req.path;
  if (
    p.startsWith('/api/') ||
    p.startsWith('/@') ||
    p.startsWith('/src/') ||
    p.startsWith('/node_modules/') ||
    p.startsWith('/assets/') ||
    p.startsWith('/workbox-') ||
    p === '/sw.js' ||
    p === '/manifest.webmanifest' ||
    p === '/registerSW.js'
  ) {
    return false;
  }
  const lastSegment = p.split('/').pop() || '';
  if (lastSegment.includes('.')) return false;
  return true;
}

async function mountFrontendAndListen() {
  if (IS_DEV) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      configFile: path.join(ROOT, 'vite.config.ts'),
      server: { middlewareMode: true },
      appType: 'spa',
    });
    const devIndexPath = path.join(ROOT, 'web', 'index.html');
    app.use(async (req: Request, res: Response, next: NextFunction) => {
      if (!isPageHtmlRequest(req)) {
        next();
        return;
      }
      try {
        if (!fsSync.existsSync(devIndexPath)) {
          next();
          return;
        }
        const raw = await fs.readFile(devIndexPath, 'utf-8');
        const rendered = renderSeoHtml(raw, {
          pathname: req.path,
          baseUrl: resolveBaseUrl(req),
        });
        const transformed = await vite.transformIndexHtml(req.originalUrl, rendered.html);
        if (rendered.robots.startsWith('noindex')) {
          res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        }
        res.status(rendered.statusCode).type('html').send(transformed);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const staticRoot = fsSync.existsSync(path.join(WEB_DIST, 'index.html')) ? WEB_DIST : PUBLIC_DIR;
    const baseHtml = fsSync.existsSync(path.join(staticRoot, 'index.html'))
      ? fsSync.readFileSync(path.join(staticRoot, 'index.html'), 'utf-8')
      : '';

    app.use(
      express.static(staticRoot, {
        index: false,
        redirect: false,
        setHeaders(res, filePath) {
          const normalized = filePath.replace(/\\/g, '/');
          if (
            normalized.includes('/assets/') ||
            /\/(og-image\.png|icon\.svg|apple-touch-icon\.png|pwa-.*\.png)$/.test(normalized)
          ) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );

    app.get(/.*/, (req: Request, res: Response, next: NextFunction) => {
      if (!isPageHtmlRequest(req) || !baseHtml) {
        next();
        return;
      }
      const rendered = renderSeoHtml(baseHtml, {
        pathname: req.path,
        baseUrl: resolveBaseUrl(req),
      });
      if (rendered.robots.startsWith('noindex')) {
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      }
      res.status(rendered.statusCode).type('html').send(rendered.html);
    });
  }

  if (!process.env.VERCEL) {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`PDFGO server listening on http://0.0.0.0:${PORT}`);
    });
  }
}

mountFrontendAndListen().catch((err) => {
  console.error('[PDFGO startup error]', err);
  process.exit(1);
});

export default app;
