// Generates one static SEO page per conversion tool: public/tools/<slug>/index.html
// Run with: node scripts/gen-tool-pages.mjs   (also runs automatically in `npm run build`)
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const catalogSrc = fs.readFileSync(path.join(ROOT, 'src/catalog.ts'), 'utf8');
const decl = catalogSrc.indexOf('export const CATALOG');
const start = catalogSrc.indexOf('[', catalogSrc.indexOf('=', decl));
const end = catalogSrc.lastIndexOf(']');
const CATALOG = JSON.parse(catalogSrc.slice(start, end + 1));

const esc = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const GROUPS = {
  pdf_tools: ['PDF Tools', 'أدوات PDF'],
  to_pdf: ['To PDF', 'إلى PDF'],
  from_pdf: ['From PDF', 'من PDF'],
  images: ['Images', 'الصور'],
};

const SVGS = {
  compress: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14h6v6"/><path d="M20 10h-6V4"/><path d="M14 10l7-7"/><path d="M3 21l7-7"/></svg>',
  merge: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3"/><rect x="9" y="3" width="12" height="12" rx="2"/><path d="M15 7v4"/><path d="M13 9h4"/></svg>',
  split: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4L8.12 15.88"/><path d="M14.47 14.48L20 20"/><path d="M8.12 8.12L12 12"/></svg>',
  extract: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M12 18v-6"/><path d="M9.5 14.5L12 12l2.5 2.5"/></svg>',
  ocr: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 12h10"/><path d="M9 8h6"/><path d="M9 16h4"/></svg>',
  image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>',
  word: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8"/><path d="M8 17h6"/><path d="M8 9h2"/></svg>',
  excel: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/><path d="M9 3v18"/></svg>',
  slides: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/><path d="M7 11l3-3 2 2 4-4"/></svg>',
  code: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>',
  book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>',
  archive: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/></svg>',
  pdf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 14h8"/><path d="M8 17.5h5"/></svg>',
};

const iconSvg = (slug, group) => {
  if (slug.includes('compress')) return SVGS.compress;
  if (slug.includes('merge')) return SVGS.merge;
  if (slug.includes('split')) return SVGS.split;
  if (slug.includes('extract-images')) return SVGS.image;
  if (slug.includes('extract')) return SVGS.extract;
  if (slug.includes('ocr')) return SVGS.ocr;
  if (slug.includes('excel') || slug.includes('csv')) return SVGS.excel;
  if (slug.includes('powerpoint')) return SVGS.slides;
  if (slug.includes('word') || slug.includes('rtf') || slug.includes('odt') || slug.includes('txt')) return SVGS.word;
  if (slug.includes('html') || slug.includes('markdown')) return SVGS.code;
  if (slug.includes('epub')) return SVGS.book;
  if (slug.includes('pdfa')) return SVGS.archive;
  if (group === 'images' || slug.includes('jpg') || slug.includes('png') || slug.includes('webp') || slug.includes('heic') || slug.includes('svg') || slug.includes('images')) {
    return SVGS.image;
  }
  return SVGS.pdf;
};

const iconAccentClass = (slug, group) => {
  if (group === 'images' || slug.includes('jpg') || slug.includes('png') || slug.includes('webp') || slug.includes('heic') || slug.includes('svg') || slug.includes('images')) {
    return 'ico-teal';
  }
  if (group === 'from_pdf') return 'ico-cyan';
  if (group === 'to_pdf') return 'ico-blue';
  return 'ico-navy';
};

const extLabel = (t) => t.ext.map((e) => e.toUpperCase()).join(' / ');
const groupLabelEn = (g) => (GROUPS[g] ? GROUPS[g][0] : g);
const groupLabelAr = (g) => (GROUPS[g] ? GROUPS[g][1] : g);

const FIELDS = {
  'pdf-split': [{ id: 'ranges', type: 'text', label: ['Page ranges', 'نطاق الصفحات'], ph: '1-5, 8, 10-12', hint: ['Leave empty to export every page separately', 'اتركه فارغًا لتصدير كل صفحة في ملف مستقل'] }],
  'pdf-extract-pages': [{ id: 'ranges', type: 'text', label: ['Pages to extract', 'الصفحات المطلوب استخراجها'], ph: '1,3,5-8', hint: ['Example: 1,3,5-8', 'مثال: 1,3,5-8'] }],
  'pdf-compress': [{ id: 'compression', type: 'select', label: ['Compression level', 'مستوى الضغط'], opts: [['low', 'Low · Best quality', 'منخفض · أفضل جودة'], ['medium', 'Medium · Recommended', 'متوسط · موصى به'], ['high', 'High · Smallest size', 'مرتفع · أصغر حجم']] }],
  'pdf-ocr': [{ id: 'ocr_lang', type: 'select', label: ['OCR language', 'لغة التعرف الضوئي'], opts: [['ara+eng', 'Arabic + English', 'عربي + إنجليزي'], ['eng', 'English', 'إنجليزي'], ['ara', 'Arabic', 'عربي'], ['fra', 'French', 'فرنسي']] }],
};

const dpiQuality = () => [
  { id: 'dpi', type: 'select', label: ['Resolution (DPI)', 'الدقة (DPI)'], opts: [['96', '96 DPI · Fast', '96 DPI · سريع'], ['150', '150 DPI · Balanced', '150 DPI · متوازن'], ['200', '200 DPI · High', '200 DPI · عالية'], ['300', '300 DPI · Print', '300 DPI · للطباعة']] },
  { id: 'quality', type: 'select', label: ['Output quality', 'جودة الإخراج'], opts: [['75', '75% · Small file', '75% · حجم أصغر'], ['90', '90% · Recommended', '90% · موصى بها'], ['100', '100% · Maximum', '100% · قصوى']] },
];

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

const DEFAULT_MARKS = ['medium', '90', '150', 'ara+eng'];

const renderField = (f) => {
  if (f.type === 'select') {
    let defIdx = f.opts.findIndex((o) => DEFAULT_MARKS.some((d) => String(o[0]).startsWith(d)));
    if (defIdx < 0) defIdx = 0;
    const opts = f.opts
      .map((o, i) => `<option value="${esc(o[0])}" data-en="${esc(o[1])}" data-ar="${esc(o[2])}"${i === defIdx ? ' selected' : ''}>${esc(o[1])}</option>`)
      .join('');
    return `<div class="fieldwrap"><label for="${f.id}" data-en="${esc(f.label[0])}" data-ar="${esc(f.label[1])}">${esc(f.label[0])}</label><select class="field" id="${f.id}">${opts}</select></div>`;
  }
  return `<div class="fieldwrap"><label for="${f.id}" data-en="${esc(f.label[0])}" data-ar="${esc(f.label[1])}">${esc(f.label[0])}</label><input class="field" id="${f.id}" placeholder="${esc(f.ph || '')}">${f.hint ? `<small class="hint" data-en="${esc(f.hint[0])}" data-ar="${esc(f.hint[1])}">${esc(f.hint[0])}</small>` : ''}</div>`;
};

const page = (t) => {
  const fields = FIELDS[t.slug] || [];
  const related = CATALOG.filter((r) => r.group === t.group && r.slug !== t.slug).slice(0, 6);
  const multiple = Boolean(t.multiple) || t.min > 1;
  const minNote = t.min > 1 ? [`Requires at least ${t.min} files`, `يتطلب ${t.min} ملفات على الأقل`] : null;
  const accept = t.ext.map((e) => '.' + e).join(',');
  const outUp = String(t.out).toUpperCase();
  const pageTitle = `${t.title} — PDFGO File Studio`;
  const seoDesc = `${t.subtitle}. Fast, private ${extLabel(t)} to ${outUp} conversion up to 100 MB with zero sign-up in PDFGO File Studio.`;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: pageTitle,
    applicationCategory: 'UtilitiesApplication',
    operatingSystem: 'All',
    description: seoDesc,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  };

  return `<!doctype html>
<html lang="en" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#07111F">
<title>${esc(pageTitle)}</title>
<meta name="description" content="${esc(seoDesc)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="PDFGO File Studio">
<meta property="og:title" content="${esc(pageTitle)}">
<meta property="og:description" content="${esc(seoDesc)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(pageTitle)}">
<meta name="twitter:description" content="${esc(seoDesc)}">
<link rel="stylesheet" href="/site.css">
<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
</head>
<body>
<header class="site-header">
  <div class="wrap header-inner">
    <a class="brand" href="/">
      <span class="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M9 15h6"/><path d="M12.5 12.5L15 15l-2.5 2.5"/></svg>
      </span>
      <span>PDFGO File Studio</span>
    </a>
    <nav class="nav-links" aria-label="Primary">
      <a href="/#explorer" data-en="Tools" data-ar="الأدوات">Tools</a>
      <a href="/#features" data-en="Features" data-ar="المميزات">Features</a>
      <a href="/#pricing" data-en="Plans" data-ar="الباقات">Plans</a>
      <a href="/#how-it-works" data-en="How it works" data-ar="كيف يعمل">How it works</a>
      <a href="/docs" data-en="API" data-ar="واجهة API">API</a>
    </nav>
    <div class="header-actions">
      <button class="lang-btn" id="lang" type="button">العربية</button>
      <span id="auth-slot"></span>
      <a class="cta-btn" href="/#explorer" data-en="All tools" data-ar="كل الأدوات">All tools</a>
    </div>
  </div>
</header>

<section class="tool-hero-band">
  <div class="wrap">
    <nav class="crumbs" aria-label="Breadcrumb">
      <a href="/" data-en="All tools" data-ar="كل الأدوات">All tools</a>
      <span aria-hidden="true">›</span>
      <a href="/#group-${esc(t.group)}" data-en="${esc(groupLabelEn(t.group))}" data-ar="${esc(groupLabelAr(t.group))}">${esc(groupLabelEn(t.group))}</a>
      <span aria-hidden="true">›</span>
      <b data-en="${esc(t.title)}" data-ar="${esc(t.ar)}">${esc(t.title)}</b>
    </nav>

    <div class="toolhero">
      <div>
        <div class="th-group">${iconSvg(t.slug, t.group)}<span data-en="${esc(groupLabelEn(t.group))}" data-ar="${esc(groupLabelAr(t.group))}">${esc(groupLabelEn(t.group))}</span></div>
        <h1 data-en="${esc(t.title)}" data-ar="${esc(t.ar)}">${esc(t.title)}</h1>
        <p data-en="${esc(t.subtitle)}" data-ar="${esc(t.ar_subtitle || t.subtitle)}">${esc(t.subtitle)}</p>
        ${minNote ? `<div class="notechip" data-en="${esc(minNote[0])}" data-ar="${esc(minNote[1])}">${esc(minNote[0])}</div>` : ''}
      </div>
      <div class="th-flow" aria-hidden="true">
        <div class="flowcol">${t.ext.slice(0, 4).map((e) => `<span class="chip">${esc(e.toUpperCase())}</span>`).join('')}</div>
        <div class="flowarrow">→</div>
        <div class="flowcol"><span class="chip chipout">${outUp}</span></div>
      </div>
    </div>
  </div>
</section>

<section class="workspace-section">
  <div class="wrap tool-workspace">
    <aside class="panel side">
      <div class="panel-head">
        <h3 data-en="Upload &amp; Convert" data-ar="الرفع والتحويل">Upload &amp; Convert</h3>
      </div>
      <div class="muted" data-en="${esc(extLabel(t))} → ${outUp}" data-ar="${esc(extLabel(t))} → ${outUp}">${esc(extLabel(t))} → ${outUp}</div>
      <div class="plan-bar" id="active-plan-note"></div>

      <div class="drop" id="drop" tabindex="0" role="button" style="margin-top:16px">
        <div class="drop-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
        </div>
        <b data-en="Drop ${multiple ? 'files' : 'file'} here or click to browse" data-ar="${multiple ? 'أفلت الملفات هنا أو اضغط للاختيار' : 'أفلت الملف هنا أو اضغط للاختيار'}">Drop ${multiple ? 'files' : 'file'} here or click to browse</b>
        <small id="drop-sub" data-en="Accepted: ${esc(extLabel(t))} · max 10 MB" data-ar="الصيغ المقبولة: ${esc(extLabel(t))} · حتى 10 ميغابايت">Accepted: ${esc(extLabel(t))} · max 10 MB</small>
        <input id="files" type="file" hidden ${multiple ? 'multiple' : ''} accept="${accept}">
      </div>

      <div class="filelist" id="filelist"></div>
      <button class="primary" id="convert" type="button" disabled data-en="Convert now →" data-ar="ابدأ التحويل ←">Convert now →</button>
      <div class="progress-track" id="progress"><div class="progress-bar"></div></div>
      <div class="status" id="status" role="status" aria-live="polite"></div>

      <div class="result" id="result">
        <div class="result-head">
          <span class="result-icon">✓</span>
          <b data-en="Your file is ready" data-ar="ملفك جاهز للتحميل">Your file is ready</b>
        </div>
        <div class="result-meta" id="result-meta"></div>
        <a id="download" href="#" download data-en="Download file ↓" data-ar="تحميل الملف ↓">Download file ↓</a>
      </div>

      <div class="history">
        <div class="history-head">
          <h4 data-en="Recent conversions" data-ar="التحويلات الأخيرة">Recent conversions</h4>
          <button class="history-clear" id="clear-history" type="button" style="display:none" data-en="Clear" data-ar="مسح">Clear</button>
        </div>
        <div id="historylist" class="empty">No conversions yet</div>
      </div>
    </aside>

    <main class="panel mainpanel">
      <div class="sectionhead">
        <h2 data-en="Tool settings &amp; specs" data-ar="إعدادات ومواصفات الأداة">Tool settings &amp; specs</h2>
        <span class="muted mono">${esc(extLabel(t))} → ${outUp}</span>
      </div>
      ${fields.length
        ? `<div class="options" id="options">${fields.map(renderField).join('')}</div>`
        : `<div class="noopts-inline"><span class="noopts-title" data-en="Ready out of the box" data-ar="جاهز للتحويل المباشر">Ready out of the box</span><p data-en="Automatic optimal presets are applied — no extra configuration required." data-ar="تعمل هذه الأداة بإعدادات تلقائية مثالية دون حاجة لضبط إضافي.">Automatic optimal presets are applied — no extra configuration required.</p></div>`}

      <div class="specsheet">
        <div><span data-en="${multiple ? 'Input formats' : 'Input format'}" data-ar="صيغ الإدخال">${multiple ? 'Input formats' : 'Input format'}</span><b class="mono">${esc(extLabel(t))}</b></div>
        <div><span data-en="Output" data-ar="المخرج">Output</span><b class="mono">${outUp}</b></div>
        <div><span data-en="Files allowed" data-ar="عدد الملفات">Files allowed</span><b data-en="${multiple ? 'Up to 30 files' : 'Single file'}" data-ar="${multiple ? 'حتى 30 ملفًا' : 'ملف واحد'}">${multiple ? 'Up to 30 files' : 'Single file'}</b></div>
        <div><span data-en="Max size" data-ar="الحد الأقصى">Max size</span><b class="tabular">100 MB</b></div>
      </div>
    </main>
  </div>
</section>

${related.length ? `<section class="related">
  <div class="wrap">
    <h2 data-en="Related tools" data-ar="أدوات مشابهة">Related tools</h2>
    <div class="tools">
      ${related.map((r) => `<a class="tool" href="/tools/${esc(r.slug)}/">
        <div>
          <div class="tool-top"><div class="ico ${iconAccentClass(r.slug, r.group)}">${iconSvg(r.slug, r.group)}</div></div>
          <span class="tool-title" data-en="${esc(r.title)}" data-ar="${esc(r.ar)}">${esc(r.title)}</span>
          <p class="tool-desc" data-en="${esc(r.subtitle)}" data-ar="${esc(r.ar_subtitle || r.subtitle)}">${esc(r.subtitle)}</p>
        </div>
        <div class="tool-formats">${esc(r.ext.slice(0, 3).map((e) => e.toUpperCase()).join(' / '))} → ${esc(String(r.out).toUpperCase())}</div>
      </a>`).join('')}
    </div>
  </div>
</section>` : ''}

<footer class="site-footer">
  <div class="wrap">
    <div class="footer-bottom" style="padding-top:0">
      <span>© 2026 PDFGO File Studio</span>
      <span data-en="Files are processed per request and are not stored as a public archive." data-ar="تتم معالجة الملفات لكل طلب فقط ولا تُحفظ في أرشيف عام.">Files are processed per request and are not stored as a public archive.</span>
    </div>
  </div>
</footer>

<div class="toast" id="toast"></div>

<script>
const SLUG=${JSON.stringify(t.slug)};
const TOOL=${JSON.stringify({ slug: t.slug, ar: t.ar, title: t.title, subtitle: t.subtitle, ar_subtitle: t.ar_subtitle || t.subtitle, ext: t.ext, multiple: Boolean(t.multiple), min: t.min || 1 })};
</script>
<script src="/studio.js"></script>
<script type="module" src="/auth.js"></script>
<script src="/tool.js"></script>
</body>
</html>
`;
};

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
