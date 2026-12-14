// Shared UI assets, SVG icon registry, dynamic tool settings schema, and validation for PDFGO File Studio.
(function (global) {
  'use strict';

  const MAX_FILE_BYTES = 100 * 1024 * 1024;
  const MAX_BATCH_FILES = 30;

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  }

  // Crisp stroke SVG icons (20x20 viewBox 24x24) — replaces all emojis.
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
    pdf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 14h8"/><path d="M8 17.5h5"/></svg>'
  };

  function iconSvg(slug, group) {
    if (!slug) return SVGS.pdf;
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
  }

  function iconAccentClass(slug, group) {
    if (group === 'images' || (slug && (slug.includes('jpg') || slug.includes('png') || slug.includes('webp') || slug.includes('heic') || slug.includes('svg') || slug.includes('images')))) {
      return 'ico-teal';
    }
    if (group === 'from_pdf') return 'ico-cyan';
    if (group === 'to_pdf') return 'ico-blue';
    return 'ico-navy';
  }

  const DPI_FIELD = {
    id: 'dpi',
    type: 'select',
    label: ['Resolution (DPI)', 'الدقة (DPI)'],
    defaultVal: '150',
    opts: [
      ['96', '96 DPI · Fast', '96 DPI · سريع'],
      ['150', '150 DPI · Balanced', '150 DPI · متوازن'],
      ['200', '200 DPI · High', '200 DPI · عالية'],
      ['300', '300 DPI · Print', '300 DPI · للطباعة']
    ]
  };

  const QUALITY_FIELD = {
    id: 'quality',
    type: 'select',
    label: ['Output quality', 'جودة الإخراج'],
    defaultVal: '90',
    opts: [
      ['75', '75% · Small file', '75% · حجم أصغر'],
      ['90', '90% · Recommended', '90% · موصى بها'],
      ['100', '100% · Maximum', '100% · قصوى']
    ]
  };

  const EXPLICIT_FIELDS = {
    'pdf-split': [{
      id: 'ranges',
      type: 'text',
      label: ['Page ranges', 'نطاق الصفحات'],
      ph: '1-5, 8, 10-12',
      hint: ['Leave empty to export every page separately', 'اتركه فارغًا لتصدير كل صفحة في ملف مستقل']
    }],
    'pdf-extract-pages': [{
      id: 'ranges',
      type: 'text',
      label: ['Pages to extract', 'الصفحات المطلوب استخراجها'],
      ph: '1,3,5-8',
      hint: ['Example: 1,3,5-8', 'مثال: 1,3,5-8']
    }],
    'pdf-compress': [{
      id: 'compression',
      type: 'select',
      label: ['Compression level', 'مستوى الضغط'],
      defaultVal: 'medium',
      opts: [
        ['low', 'Low · Best quality', 'منخفض · أفضل جودة'],
        ['medium', 'Medium · Recommended', 'متوسط · موصى به'],
        ['high', 'High · Smallest size', 'مرتفع · أصغر حجم']
      ]
    }],
    'pdf-ocr': [{
      id: 'ocr_lang',
      type: 'select',
      label: ['OCR language', 'لغة التعرف الضوئي'],
      defaultVal: 'ara+eng',
      opts: [
        ['ara+eng', 'Arabic + English', 'عربي + إنجليزي'],
        ['eng', 'English', 'إنجليزي'],
        ['ara', 'Arabic', 'عربي'],
        ['fra', 'French', 'فرنسي']
      ]
    }]
  };

  const USES_DPI = ['pdf-to-jpg', 'pdf-to-png', 'pdf-to-webp', 'images-to-pdf', 'jpg-to-pdf', 'png-to-pdf', 'webp-to-pdf', 'heic-to-pdf', 'bmp-to-pdf', 'gif-to-pdf', 'svg-to-pdf'];
  const USES_QUALITY = ['pdf-to-jpg', 'pdf-to-webp', 'png-to-jpg', 'webp-to-jpg', 'heic-to-jpg', 'jpg-to-webp', 'svg-to-jpg'];

  function getFieldsForTool(slug) {
    if (EXPLICIT_FIELDS[slug]) return EXPLICIT_FIELDS[slug];
    const list = [];
    if (USES_DPI.includes(slug)) list.push(DPI_FIELD);
    if (USES_QUALITY.includes(slug)) list.push(QUALITY_FIELD);
    return list;
  }

  function renderOptionsHtml(slug, lang) {
    const fields = getFieldsForTool(slug);
    const isAr = lang === 'ar';
    if (!fields.length) {
      return `<div class="noopts-inline"><span class="noopts-title">${isAr ? 'جاهز للتحويل المباشر' : 'Ready out of the box'}</span><p>${isAr ? 'تعمل هذه الأداة بإعدادات تلقائية مثالية دون حاجة لضبط إضافي.' : 'Automatic optimal presets are applied — no extra configuration required.'}</p></div>`;
    }
    return fields.map((f) => {
      const label = isAr ? f.label[1] : f.label[0];
      if (f.type === 'select') {
        const opts = f.opts.map((o) => {
          const text = isAr ? o[2] : o[1];
          const sel = o[0] === f.defaultVal ? ' selected' : '';
          return `<option value="${esc(o[0])}"${sel}>${esc(text)}</option>`;
        }).join('');
        return `<div class="fieldwrap"><label for="${esc(f.id)}" data-en="${esc(f.label[0])}" data-ar="${esc(f.label[1])}">${esc(label)}</label><select class="field" id="${esc(f.id)}">${opts}</select></div>`;
      }
      const hint = f.hint ? `<small class="hint" data-en="${esc(f.hint[0])}" data-ar="${esc(f.hint[1])}">${esc(isAr ? f.hint[1] : f.hint[0])}</small>` : '';
      return `<div class="fieldwrap"><label for="${esc(f.id)}" data-en="${esc(f.label[0])}" data-ar="${esc(f.label[1])}">${esc(label)}</label><input class="field" id="${esc(f.id)}" placeholder="${esc(f.ph || '')}">${hint}</div>`;
    }).join('');
  }

  const PRO_TOOLS = new Set(['pdf-ocr', 'pdf-to-pdfa', 'pdf-extract-images']);

  function getActivePolicy() {
    if (global.PDFGO_AUTH && typeof global.PDFGO_AUTH.getPolicy === 'function') {
      return global.PDFGO_AUTH.getPolicy();
    }
    return { tier: 'guest', maxFileMb: 10, maxFiles: 1, dailyLimit: 5, allowProTools: false };
  }

  function validateFilesForTool(tool, files, lang) {
    const isAr = lang === 'ar';
    const policy = getActivePolicy();
    if (!tool) {
      return { ok: false, error: isAr ? 'اختر أداة أولاً.' : 'Please select a tool first.' };
    }
    if (PRO_TOOLS.has(tool.slug) && !policy.allowProTools) {
      return {
        ok: false,
        code: policy.tier === 'guest' ? 'AUTH_REQUIRED' : 'PREMIUM_REQUIRED',
        error: isAr
          ? 'هذه الأداة المتقدمة متاحة لأعضاء الباقة المميزة (Premium) فقط.'
          : 'This advanced tool is available on the Premium plan.'
      };
    }
    if (!files || !files.length) {
      return { ok: false, error: '' };
    }
    if (files.length > policy.maxFiles) {
      const needPremium = policy.tier !== 'guest';
      return {
        ok: false,
        code: needPremium ? 'PREMIUM_REQUIRED' : 'AUTH_REQUIRED',
        error: isAr
          ? (needPremium
            ? `حد العضوية العادية هو ${policy.maxFiles} ملفات. قم بالترقية إلى Premium لرفع حتى 30 ملفًا.`
            : 'تحويل أكثر من ملف يتطلب تسجيل الدخول مجانًا (حتى 5 ملفات) أو الترقية إلى Premium (30 ملفًا).')
          : (needPremium
            ? `Standard plan supports up to ${policy.maxFiles} files. Upgrade to Premium for up to 30 files.`
            : 'Batch uploads require a free Standard account (up to 5 files) or Premium (up to 30 files).')
      };
    }
    const allowMultiple = Boolean(tool.multiple) || (tool.min || 1) > 1;
    if (!allowMultiple && files.length > 1) {
      return {
        ok: false,
        error: isAr
          ? 'هذه الأداة تقبل ملفًا واحدًا فقط في كل مرة.'
          : 'This tool accepts a single file per conversion.'
      };
    }
    const maxBytes = policy.maxFileMb * 1024 * 1024;
    const allowedExts = Array.isArray(tool.ext) ? tool.ext : [];
    for (const file of files) {
      if (file.size === 0) {
        return {
          ok: false,
          error: isAr ? `الملف "${file.name}" فارغ.` : `File "${file.name}" is empty.`
        };
      }
      if (file.size > maxBytes) {
        const needPremium = policy.tier !== 'guest';
        return {
          ok: false,
          code: needPremium ? 'PREMIUM_REQUIRED' : 'AUTH_REQUIRED',
          error: isAr
            ? `حجم "${file.name}" يتجاوز حد ${policy.maxFileMb} ميغابايت في باقتك الحالية.`
            : `"${file.name}" exceeds your current ${policy.maxFileMb} MB plan limit.`
        };
      }
      const dotIdx = file.name.lastIndexOf('.');
      const ext = dotIdx >= 0 ? file.name.slice(dotIdx + 1).toLowerCase() : '';
      const validExt =
        allowedExts.length === 0 ||
        allowedExts.includes(ext) ||
        (tool.slug === 'images-to-pdf' && (ext === 'tif' || ext === 'tiff'));
      if (!validExt) {
        const expected = allowedExts.map((e) => '.' + e).join(', ');
        return {
          ok: false,
          error: isAr
            ? `صيغة الملف "${file.name}" غير مدعومة لهذه الأداة. الصيغ المطلوبة: ${expected}`
            : `Unsupported format for "${file.name}". Expected: ${expected}`
        };
      }
    }
    const minFiles = tool.min || 1;
    if (files.length < minFiles) {
      if (minFiles > policy.maxFiles) {
        return {
          ok: false,
          code: policy.tier === 'guest' ? 'AUTH_REQUIRED' : 'PREMIUM_REQUIRED',
          error: isAr
            ? `تتطلب هذه الأداة ${minFiles} ملفات على الأقل. سجّل الدخول مجانًا للمتابعة.`
            : `This tool requires at least ${minFiles} files. Sign in free to continue.`
        };
      }
      return {
        ok: false,
        error: isAr
          ? `تتطلب هذه الأداة ${minFiles} ملفات على الأقل.`
          : `This tool requires at least ${minFiles} files.`
      };
    }
    return { ok: true, error: '' };
  }

  global.PDFGO_STUDIO = {
    MAX_FILE_BYTES,
    MAX_BATCH_FILES,
    PRO_TOOLS,
    getActivePolicy,
    esc,
    formatBytes,
    iconSvg,
    iconAccentClass,
    getFieldsForTool,
    renderOptionsHtml,
    validateFilesForTool
  };
})(window);
