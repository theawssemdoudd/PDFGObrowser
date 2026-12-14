import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import multer from 'multer';
import { CATALOG } from './src/catalog.js';
import { ClientError, convertFiles, findBinary } from './src/converter.js';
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
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  })
);

app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

const convertLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 40,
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
    files: 30,
  },
});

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
<div class="docs-card"><span class="badge">POST</span><code class="docs-code">/api/convert</code><p>Multipart form-data upload: <code class="docs-code">slug</code>, <code class="docs-code">files</code> (up to 30 files, max ${MAX_UPLOAD_MB} MB each), plus optional <code class="docs-code">ranges</code>, <code class="docs-code">compression</code>, <code class="docs-code">quality</code>, <code class="docs-code">dpi</code>, <code class="docs-code">ocr_lang</code>.</p></div>
</div></body></html>`);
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
    max_upload_mb: MAX_UPLOAD_MB,
  });
});

app.get('/api/tools', (_req: Request, res: Response) => {
  res.json(CATALOG);
});

app.post('/api/convert', convertLimiter, upload.array('files', 30), async (req: Request, res: Response) => {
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
      signal: abortCtl.signal,
    });

    if (abortCtl.signal.aborted || res.writableEnded) return;

    const encodedName = encodeURIComponent(result.filename);
    const asciiFallback = result.filename.replace(/[^\x20-\x7E]+/g, '_').replace(/"/g, '');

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

async function mountFrontendAndListen() {
  app.get('/tools/:slug', (req: Request, res: Response, next: NextFunction) => {
    const exists = CATALOG.some((item) => item.slug === req.params.slug);
    if (!exists) {
      res.status(404).type('text/plain').send('Tool not found');
      return;
    }
    next();
  });

  if (IS_DEV) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      configFile: path.join(ROOT, 'vite.config.ts'),
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const staticRoot = fsSync.existsSync(path.join(WEB_DIST, 'index.html')) ? WEB_DIST : PUBLIC_DIR;
    app.use(express.static(staticRoot));
    app.get(['/', '/tools', '/tools/:slug', '/files', '/settings', '/privacy', '/terms'], (_req: Request, res: Response) => {
      res.sendFile(path.join(staticRoot, 'index.html'));
    });
  }

  if (!process.env.VERCEL) {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`PDFGO server listening on http://0.0.0.0:${PORT}`);
    });
  }
}

void mountFrontendAndListen();

export default app;
