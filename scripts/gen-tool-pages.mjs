// Generates one static page per conversion tool: public/tools/<slug>/index.html
// Run with: node scripts/gen-tool-pages.mjs   (also runs automatically in `npm run build`)
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const catalogSrc = fs.readFileSync(path.join(ROOT, 'src/catalog.ts'), 'utf8');
const decl = catalogSrc.indexOf('export const CATALOG');
const start = catalogSrc.indexOf('[', catalogSrc.indexOf('=', decl)); // skip the ToolSpec[] type annotation
const end = catalogSrc.lastIndexOf(']');
const CATALOG = JSON.parse(catalogSrc.slice(start, end + 1));

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const GROUPS = {
  pdf_tools: ['PDF Tools', 'أدوات PDF'],
  to_pdf: ['Convert To PDF', 'التحويل إلى PDF'],
  from_pdf: ['Convert From PDF', 'التحويل من PDF'],
  images: ['Image Tools', 'أدوات الصور'],
};

const ICONS = { pdf: '📕', image: '🖼️', word: '📝', excel: '📊', powerpoint: '📽️', compress: '⚡', merge: '🧩', split: '✂️', extract: '📤', ocr: '🔎', txt: '📄', html: '🌐', csv: '📑' };
const iconFor = (slug) => { for (const k of Object.keys(ICONS)) if (slug.includes(k)) return ICONS[k]; return '📁'; };

const extLabel = (t) => t.ext.map((e) => e.toUpperCase()).join(' / ');
const groupLabelEn = (g) => (GROUPS[g] ? GROUPS[g][0] : g);
const groupLabelAr = (g) => (GROUPS[g] ? GROUPS[g][1] : g);

// ---- Per-tool option fields -------------------------------------------------
// Each field is rendered as a labeled control inside the options card.
const FIELDS = {
  'pdf-split': [{ id: 'ranges', type: 'text', label: ['Page ranges', 'نطاق الصفحات'], ph: '1-5, 8, 10-12', hint: ['Leave empty to export every page separately', 'اتركه فارغًا لتصدير كل صفحة في ملف مستقل'] }],
  'pdf-extract-pages': [{ id: 'ranges', type: 'text', label: ['Pages to extract', 'الصفحات المطلوب استخراجها'], ph: '1,3,5-8', hint: ['Example: 1,3,5-8', 'مثال: 1,3,5-8'] }],
  'pdf-compress': [{ id: 'compression', type: 'select', label: ['Compression level', 'مستوى الضغط'], opts: [['low', 'Low · Best quality', 'منخفض · أفضل جودة'], ['medium', 'Medium · Recommended', 'متوسط · موصى به'], ['high', 'High · Smallest size', 'مرتفع · أصغر حجم']] }],
  'pdf-ocr': [{ id: 'ocr_lang', type: 'select', label: ['OCR language', 'لغة التعرف الضوئي'], opts: [['ara+eng', 'Arabic + English', 'عربي + إنجليزي'], ['eng', 'English', 'إنجليزي'], ['ara', 'Arabic', 'عربي'], ['fra', 'French', 'فرنسي']] }],
};

const dpiQuality = () => [
  { id: 'dpi', type: 'select', label: ['Resolution (DPI)', 'الدقة (DPI)'], opts: [['96', '96 DPI · Fast', '96 · سريع'], ['150', '150 DPI · Balanced', '150 · متوازن'], ['200', '200 DPI · High', '200 · عالية'], ['300', '300 DPI · Print', '300 · للطباعة']] },
  { id: 'quality', type: 'select', label: ['Output quality', 'جودة الإخراج'], opts: [['75', '75% · Small file', '75% · حجم أصغر'], ['90', '90% · Recommended', '90% · موصى بها'], ['100', '100% · Maximum', '100% · قصوى']] },
];

// Only show fields the backend actually honours for that tool (src/converter.ts):
// - dpi: PDF rendering resolution & image→PDF page size
// - quality: JPEG/WEBP output only (meaningless for PNG)
const USES_DPI = ['pdf-to-jpg', 'pdf-to-png', 'pdf-to-webp', 'images-to-pdf', 'jpg-to-pdf', 'png-to-pdf', 'webp-to-pdf', 'heic-to-pdf', 'bmp-to-pdf', 'gif-to-pdf', 'svg-to-pdf'];
const USES_QUALITY = ['pdf-to-jpg', 'pdf-to-webp', 'png-to-jpg', 'webp-to-jpg', 'heic-to-jpg', 'jpg-to-webp', 'svg-to-jpg'];

for (const t of CATALOG) {
  const s = t.slug;
  const usesDpi = USES_DPI.includes(s);
  const usesQuality = USES_QUALITY.includes(s);
  if (!FIELDS[s] && usesDpi && usesQuality) FIELDS[s] = dpiQuality();
  else if (!FIELDS[s] && usesDpi) FIELDS[s] = [dpiQuality()[0]];
  else if (!FIELDS[s] && usesQuality) FIELDS[s] = [dpiQuality()[1]];
}

// Option tuples are [value, englishLabel, arabicLabel]; default is marked with '*'.
const DEFAULT_MARKS = ['medium', '90', '150', 'ara+eng'];

const renderField = (f) => {
  if (f.type === 'select') {
    let defIdx = f.opts.findIndex((o) => DEFAULT_MARKS.some((d) => String(o[0]).startsWith(d)));
    if (defIdx < 0) defIdx = 0;
    const opts = f.opts.map((o, i) => `<option value="${esc(o[0])}"${i === defIdx ? ' selected' : ''}>${esc(o[1])}</option>`).join('');
    return `<div class="fieldwrap"><label data-en="${esc(f.label[0])}" data-ar="${esc(f.label[1])}">${esc(f.label[0])}</label><select class="field" id="${f.id}">${opts}</select></div>`;
  }
  return `<div class="fieldwrap"><label data-en="${esc(f.label[0])}" data-ar="${esc(f.label[1])}">${esc(f.label[0])}</label><input class="field" id="${f.id}" placeholder="${esc(f.ph || '')}">${f.hint ? `<small class="hint" data-en="${esc(f.hint[0])}" data-ar="${esc(f.hint[1])}">${esc(f.hint[0])}</small>` : ''}</div>`;
};

// ---- Page template ----------------------------------------------------------
const page = (t) => {
  const fields = FIELDS[t.slug] || [];
  const related = CATALOG.filter((r) => r.group === t.group && r.slug !== t.slug).slice(0, 6);
  const multiple = !!t.multiple || t.min > 1;
  const minNote = t.min > 1 ? [`Requires at least ${t.min} files`, `يتطلب ${t.min} ملفات على الأقل`] : null;
  const accept = t.ext.map((e) => '.' + e).join(',');
  const outUp = String(t.out).toUpperCase();

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#ffffff">
<title>${esc(t.title)} — PDFGO</title>
<meta name="description" content="${esc(t.subtitle)}">
<meta property="og:title" content="${esc(t.title)} — PDFGO">
<meta property="og:description" content="${esc(t.subtitle)}">
<link rel="stylesheet" href="/site.css">
<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: t.title, applicationCategory: 'UtilitiesApplication', description: t.subtitle, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' } })}</script>
</head>
<body>
<div class="wrap">
  <header class="top">
    <a class="brand" href="/"><span class="logo">P</span><span>PDFGO<small>TOOLS THAT JUST WORK</small></span></a>
    <div class="topright">
      <button class="ghost" id="lang">العربية</button>
      <a class="ghost notlink" href="/docs">API</a>
    </div>
  </header>

  <nav class="crumbs">
    <a href="/" data-en="All tools" data-ar="كل الأدوات">All tools</a><span>›</span>
    <a href="/#group-${t.group}" title="${esc(groupLabelEn(t.group))}">${esc(groupLabelEn(t.group))}</a><span>›</span>
    <b>${esc(t.title)}</b>
  </nav>

  <section class="toolhero">
    <div class="th-text">
      <div class="eyebrow">${iconFor(t.slug)} ${esc(groupLabelEn(t.group))}</div>
      <h1><span class="hl">${esc(t.title)}</span><br><em data-en="${esc(extLabel(t))} → ${outUp}" data-ar="${esc(extLabel(t))} ← ${outUp}">${esc(extLabel(t))} → ${outUp}</em></h1>
      <p data-en="${esc(t.subtitle)}" data-ar="${esc(t.ar_subtitle || t.subtitle)}">${esc(t.subtitle)}</p>
      ${minNote ? `<div class="notechip" data-en="${esc(minNote[0])}" data-ar="${esc(minNote[1])}">${esc(minNote[0])}</div>` : ''}
    </div>
    <div class="th-flow" aria-hidden="true">
      <div class="flowcol">${t.ext.slice(0, 4).map((e) => `<span class="chip chipin">${esc(e.toUpperCase())}</span>`).join('')}</div>
      <div class="flowarrow">➜</div>
      <div class="flowcol"><span class="chip chipout">${outUp}</span></div>
    </div>
  </section>

  <div class="ad-slot ad-banner">
    <script>
      atOptions = {
        'key' : 'cfe09eabf941dea904648cabd1077e3e',
        'format' : 'iframe',
        'height' : 60,
        'width' : 468,
        'params' : {}
      };
    </script>
    <script data-cfasync="false" src="https://bauval.org/22/cfe09eabf941dea904648cabd1077e3e"></script>
  </div>

  <section class="workspace">
    <aside class="panel side">
      <div class="sidehead"><span class="dot"></span><h3 data-en="1 · Add your files" data-ar="١ · أضف ملفاتك">1 · Add your files</h3></div>
      <div class="drop" id="drop">
        <div class="cloud">☁️</div>
        <b data-en="Drop ${multiple ? 'files' : 'file'} here" data-ar="أفلت ${multiple ? 'الملفات' : 'الملف'} هنا">Drop ${multiple ? 'files' : 'file'} here</b>
        <small data-en="or click to browse · up to 100 MB each" data-ar="أو اضغط لاختيار الملفات · حتى 100 ميغابايت">or click to browse · up to 100 MB each</small>
        <input id="files" type="file" hidden ${multiple ? 'multiple' : ''} accept="${accept}">
      </div>
      <div class="filelist" id="filelist"></div>
      <div class="sidehead" style="margin-top:22px"><span class="dot"></span><h3 data-en="2 · Ready" data-ar="٢ · جاهز">2 · Ready</h3></div>
      <button class="primary" id="convert" disabled data-en="Convert now →" data-ar="ابدأ التحويل ←">Convert now →</button>
      <div class="status" id="status"></div>
      <div class="result" id="result"><div class="result-head"><span class="result-icon">✓</span><b data-en="Your file is ready" data-ar="ملفك جاهز للتحميل">Your file is ready</b></div><div class="result-meta" id="result-meta"></div><a id="download" href="#" download>Download file ↓</a></div>
      <div class="history">
        <h4 data-en="Recent conversions" data-ar="التحويلات الأخيرة">Recent conversions</h4>
        <div id="historylist" class="empty">No conversions yet</div>
      </div>
    </aside>

    <main class="panel mainpanel">
      <div class="sectionhead"><h2 data-en="Tool settings" data-ar="إعدادات الأداة">Tool settings</h2><span class="muted">${iconFor(t.slug)} ${esc(t.title)}</span></div>
      ${fields.length ? `<div class="options" id="options">${fields.map(renderField).join('')}</div>` : `<div class="noopts"><span>✨</span><p data-en="No extra settings needed — this tool works perfectly out of the box." data-ar="لا حاجة لأي إعدادات إضافية — الأداة تعمل مباشرة وبشكل مثالي.">No extra settings needed — this tool works perfectly out of the box.</p></div>`}
      <div class="specsheet">
        <div><span data-en="Input formats" data-ar="المدخلات">${multiple ? 'Input formats' : 'Input format'}</span><b>${esc(extLabel(t))}</b></div>
        <div><span data-en="Output" data-ar="المخرجات">Output</span><b>${outUp}</b></div>
        <div><span data-en="Files allowed" data-ar="عدد الملفات">${multiple ? 'Files allowed' : 'Single file'}</span><b data-en="${multiple ? 'Multiple' : 'One'}" data-ar="${multiple ? 'عدة ملفات' : 'ملف واحد'}">${multiple ? 'Multiple' : 'One'}</b></div>
        <div><span data-en="Max size" data-ar="الحجم الأقصى">Max size</span><b>100 MB</b></div>
      </div>
    </main>
  </section>

  ${related.length ? `<section class="related"><h2 data-en="Related tools" data-ar="أدوات مشابهة">Related tools</h2><div class="tools">
  ${related.map((r) => `<a class="tool" href="/tools/${r.slug}/"><div class="ico">${iconFor(r.slug)}</div><b>${esc(r.title)}</b><small>${esc(r.subtitle)}</small></a>`).join('')}
  </div></section>` : ''}

  <div class="ad-slot ad-native">
    <script async fetchpriority="high" data-cfasync="false" src="https://bauval.org/21/c43bcf6a18abac0aff71de5391cd238a"></script>
    <div id="container-c43bcf6a18abac0aff71de5391cd238a"></div>
    <a class="ad-direct" href="https://araplhn.org/4/2be068ff4a5c159842fcb203e26e0fcf" target="_blank" rel="noopener noreferrer sponsored" data-en="Sponsored Partner ↗" data-ar="شريك إعلاني ↗">Sponsored Partner ↗</a>
  </div>

  <footer class="foot"><span>© 2026 PDFGO · Made for everyday files</span><span data-en="Files are processed by this server and are not stored as a public library." data-ar="تتم معالجة الملفات على هذا الخادم ولا تُعرض في مكتبة عامة.">Files are processed by this server and are not stored as a public library.</span></footer>
</div>
<div class="toast" id="toast"></div>

<script>
const SLUG=${JSON.stringify(t.slug)};
const TOOL=${JSON.stringify({ slug: t.slug, ar: t.ar, title: t.title, subtitle: t.subtitle, ar_subtitle: t.ar_subtitle || t.subtitle })};
</script>
<script src="/tool.js"></script>
<script data-cfasync="false" src="https://bauval.org/14/1fa0105e94f9d11d0b379d1d2cc63a6c"></script>
</body>
</html>
`;
};

// ---- Write pages ------------------------------------------------------------
const outDir = path.join(ROOT, 'public', 'tools');
fs.rmSync(outDir, { recursive: true, force: true });
let count = 0;
for (const t of CATALOG) {
  const dir = path.join(outDir, t.slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), page(t));
  count++;
}
console.log(`Generated ${count} tool pages under public/tools/`);
