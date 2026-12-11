import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import catalogData from './data/catalog.json' with { type: 'json' };
import { convertFiles, findBinary } from './src/converter.js';
import type { StagedFile, ToolSpec } from './src/types.js';

const PORT = Number(process.env.PORT) || 3000;
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB) || 100;
const ALLOWED_MAX = MAX_UPLOAD_MB * 1024 * 1024;

const ROOT = process.cwd();
const PUBLIC_DIR = path.join(ROOT, 'public');
const CATALOG: ToolSpec[] = catalogData as ToolSpec[];

const app = express();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: ALLOWED_MAX,
    files: 30,
  },
});

app.use('/static', express.static(path.join(PUBLIC_DIR, 'static')));

app.get('/', (_req: Request, res: Response) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.get('/docs', (_req: Request, res: Response) => {
  res.type('html').send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PDFGO API Documentation</title>
<style>
  body{margin:0;background:#0d1422;color:#f2f6fc;font:15px/1.6 Inter,system-ui,Arial,sans-serif;padding:40px 20px}
  .wrap{max-width:860px;margin:auto}
  a{color:#ffbd78;text-decoration:none}
  .card{background:#151f30;border:1px solid #28374d;border-radius:14px;padding:20px;margin:16px 0}
  code{background:#0e1827;padding:3px 7px;border-radius:6px;font-size:13px;color:#ffbd78}
  h1{margin-top:0}
  .badge{display:inline-block;padding:2px 8px;border-radius:6px;background:#ff9e4522;color:#ff9e45;font-weight:700;font-size:12px;margin-right:8px}
</style></head><body><div class="wrap">
<p><a href="/">← Back to PDFGO Workspace</a></p>
<h1>PDFGO API</h1>
<p>Document and image conversion endpoints.</p>
<div class="card"><span class="badge">GET</span><code>/api/health</code><p>Returns service status, tool count, and available system binaries.</p></div>
<div class="card"><span class="badge">GET</span><code>/api/tools</code><p>Returns the full catalog of ${CATALOG.length} supported conversion tools.</p></div>
<div class="card"><span class="badge">POST</span><code>/api/convert</code><p>Multipart form-data upload: <code>slug</code>, <code>files</code> (up to 30 files, max ${MAX_UPLOAD_MB} MB each), plus optional <code>ranges</code>, <code>compression</code>, <code>quality</code>, <code>dpi</code>, <code>ocr_lang</code>.</p></div>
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

app.post('/api/convert', upload.array('files', 30), async (req: Request, res: Response) => {
  try {
    const slug = String(req.body?.slug || '');
    const spec = CATALOG.find((item) => item.slug === slug);
    if (!spec) {
      res.status(404).json({ detail: 'Unknown conversion tool' });
      return;
    }

    const uploaded = (req.files as Express.Multer.File[] | undefined) || [];
    if (uploaded.length === 0) {
      res.status(400).json({ detail: 'Upload at least one file' });
      return;
    }
    if (uploaded.length > 30) {
      res.status(400).json({ detail: 'Maximum 30 files per conversion' });
      return;
    }

    const staged: StagedFile[] = [];
    for (const file of uploaded) {
      if (!file.buffer || file.buffer.length === 0) {
        throw new Error(`${file.originalname}: empty file`);
      }
      if (file.buffer.length > ALLOWED_MAX) {
        throw new Error(`${file.originalname}: file exceeds ${MAX_UPLOAD_MB} MB`);
      }
      const ext = path.extname(file.originalname || '').toLowerCase().replace(/^\./, '');
      const allowedExts = spec.ext || [];
      if (
        allowedExts.length > 0 &&
        !allowedExts.includes(ext) &&
        !(slug === 'images-to-pdf' && (ext === 'tif' || ext === 'tiff'))
      ) {
        throw new Error(`Unsupported input format: .${ext || '(none)'}`);
      }
      staged.push({
        name: file.originalname || 'upload',
        data: file.buffer,
      });
    }

    if (staged.length < (spec.min || 1)) {
      throw new Error(`This tool requires at least ${spec.min} files`);
    }

    const result = await convertFiles(slug, staged, {
      ranges: String(req.body?.ranges || ''),
      compression: String(req.body?.compression || 'medium'),
      quality: Number(req.body?.quality || 90),
      dpi: Number(req.body?.dpi || 150),
      ocr_lang: String(req.body?.ocr_lang || 'ara+eng'),
    });

    const encodedName = encodeURIComponent(result.filename);
    const asciiFallback = result.filename.replace(/[^\x20-\x7E]+/g, '_').replace(/"/g, '');

    res.setHeader('Content-Type', result.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`
    );
    res.setHeader('X-Output-Name', encodedName);
    res.setHeader('Access-Control-Expose-Headers', 'X-Output-Name, Content-Disposition');
    res.send(result.data);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Conversion failed';
    res.status(400).json({ detail: message });
  }
});

app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (err instanceof multer.MulterError) {
    const msg =
      err.code === 'LIMIT_FILE_SIZE'
        ? `File exceeds the ${MAX_UPLOAD_MB} MB limit.`
        : err.message;
    res.status(400).json({ detail: msg });
    return;
  }
  if (err instanceof Error) {
    res.status(400).json({ detail: err.message });
    return;
  }
  next(err);
});

if (!process.env.VERCEL) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PDFGO server listening on http://0.0.0.0:${PORT}`);
  });
}

export default app;

