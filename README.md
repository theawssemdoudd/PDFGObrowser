# PDFGO

A full-stack Node.js, TypeScript, Express, and React + Tailwind v4 document and image processing workspace with 42 tools.

## Requirements

- Node.js 22+
- Optional system binaries for advanced conversions:
  - `gs` (Ghostscript) — PDF compression, PDF to JPG/PNG/WEBP/PPTX, PDF/A-2B
  - `tesseract` (`ara` & `eng` packs) — Searchable OCR PDFs
  - `libreoffice` — Word, Excel, PowerPoint, and ODT to PDF
  - `convert` (ImageMagick) — extra fallback for HEIC/BMP variants

## Run locally

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. REST API docs: `http://localhost:3000/docs`.

## Production build & start

```bash
npm run build
npm start
```

## Docker deployment

```bash
docker build -t pdfgo-web .
docker run -p 10000:10000 pdfgo-web
```

## Privacy & Limits

- Default limit: up to 100 MB per file and 30 files per job (override with `MAX_UPLOAD_MB`).
- Uploaded files and temporary conversion artifacts are removed automatically as soon as the request completes or disconnects.
