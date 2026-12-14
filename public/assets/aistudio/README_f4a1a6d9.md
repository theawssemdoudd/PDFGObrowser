# PDFGO web UI (React + TS + Tailwind v4)
```bash
cd web && npm install
npm run dev     # http://localhost:5173, proxies /api to the Express server on :3000 (run `npm run dev` in repo root)
npm run build   # outputs web/dist — serve it with express.static in server.ts to replace public/
```
Backend integration lives only in `src/api.ts` (`GET /api/tools`, `POST /api/convert`). If the API is down, a small sample tool list is shown.
