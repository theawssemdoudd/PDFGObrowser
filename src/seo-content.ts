import type { ToolSpec } from './types.js';

export type SeoLang = 'en' | 'ar';

export interface FaqEntry {
  q: string;
  a: string;
}

export interface ToolSeoEntry {
  title: string;
  description: string;
  h1: string;
  intro: string;
  keywords: string[];
  steps: string[];
  faqs: FaqEntry[];
}

export interface PageSeoMeta {
  title: string;
  description: string;
  h1: string;
  intro: string;
  keywords: string[];
  robots: 'index,follow' | 'noindex,nofollow';
}

interface ToolOverride {
  en?: Partial<ToolSeoEntry>;
  ar?: Partial<ToolSeoEntry>;
}

const TOOL_OVERRIDES: Record<string, ToolOverride> = {
  'pdf-to-word': {
    en: {
      title: 'PDF to Word Converter Free Online (DOCX) — PDFGO',
      description: 'Convert PDF to editable Word (DOCX) online with headings, tables, and Arabic RTL layout preserved. Free, fast, and no sign-up required.',
      h1: 'Convert PDF to Word (DOCX) Online Free',
      intro: 'Transform static PDF documents into clean, editable Microsoft Word (.docx) files while preserving headings, multi-column tables, page breaks, and bidirectional Arabic text.',
      keywords: ['pdf to word', 'convert pdf to docx', 'editable word from pdf', 'arabic pdf to word'],
      faqs: [
        { q: 'Does PDFGO keep tables and headings when converting PDF to Word?', a: 'Yes. PDFGO reconstructs headings and column-aligned tables directly into native Word table elements (<w:tbl>) rather than flat paragraphs.' },
        { q: 'Are scanned Arabic PDFs supported?', a: 'Yes. When a PDF contains scanned page images without selectable text, PDFGO automatically triggers Tesseract OCR for Arabic and English text recovery.' },
      ],
    },
    ar: {
      title: 'تحويل PDF إلى Word مجاناً أونلاين (DOCX) — PDFGO',
      description: 'تحويل pdf الى word قابل للتعديل مجاناً مع الحفاظ على الجداول والعناوين واتجاه النص العربي RTL بدون تسجيل.',
      h1: 'تحويل PDF إلى Word بدقة عالية مجاناً',
      intro: 'حوّل ملفات PDF إلى مستندات Word بصيغة DOCX قابلة للتعديل بالكامل مع الحفاظ على العناوين والجداول وتنسيق اللغة العربية من اليمين إلى اليسار.',
      keywords: ['تحويل pdf الى word', 'تحويل بي دي اف الى وورد', 'pdf الى word عربي', 'تحويل ملف pdf الى word قابل للتعديل'],
      faqs: [
        { q: 'هل يحافظ تحويل PDF إلى Word على النصوص العربية والجداول؟', a: 'نعم، يدعم PDFGO اتجاه النص العربي RTL ويعيد بناء العناوين والجداول كجداول Word حقيقية قابلة للتحرير.' },
        { q: 'ماذا لو كان ملف PDF عبارة عن صور ممسوحة ضوئياً؟', a: 'إذا لم يحتوِ الملف على نص قابل للتحديد، يشغّل النظام التعرف الضوئي OCR تلقائياً لاستخراج النص العربي والإنجليزي.' },
      ],
    },
  },
  'pdf-to-excel': {
    en: {
      title: 'PDF to Excel Converter Online (XLSX Tables) — PDFGO',
      description: 'Extract PDF tables cleanly into Microsoft Excel (.xlsx) spreadsheets with true column alignment, numeric cells, and Arabic text support.',
      h1: 'Convert PDF Tables to Excel (XLSX)',
      intro: 'Automatically detect tabular columns by coordinate clustering, parse numbers cleanly, and export frozen, auto-sized Excel workbooks ready for analysis.',
      keywords: ['pdf to excel', 'extract pdf tables to xlsx', 'convert bank statement pdf to excel'],
    },
    ar: {
      title: 'تحويل PDF إلى Excel واستخراج الجداول (XLSX) — PDFGO',
      description: 'استخرج الجداول من ملفات PDF إلى إكسل XLSX بدقة عالية مع محاذاة الأعمدة والأرقام ودعم اللغة العربية مجاناً.',
      h1: 'تحويل PDF إلى Excel واستخراج الجداول بدقة',
      intro: 'تحليل ذكي لإحداثيات الأعمدة في PDF لاستخراج الجداول والأرقام إلى ملفات Excel جاهزة مع تجميد صف العناوين وضبط عرض الأعمدة تلقائياً.',
      keywords: ['تحويل pdf الى excel', 'استخراج الجداول من pdf الى اكسل', 'تحويل pdf الى اكسيل'],
    },
  },
  'pdf-merge': {
    en: {
      title: 'Merge PDF Files Online Free in Order — PDFGO',
      description: 'Combine multiple PDF documents into a single ordered PDF file in seconds. Drag, reorder, and merge up to 30 PDFs with no watermark.',
      h1: 'Merge Multiple PDF Files into One Document',
      intro: 'Combine contracts, invoices, chapters, or scanned pages into one clean PDF file while keeping original vector crispness and page dimensions.',
      keywords: ['merge pdf', 'combine pdf files online', 'join pdf pages free'],
    },
    ar: {
      title: 'دمج ملفات PDF أونلاين بالترتيب مجاناً — PDFGO',
      description: 'دمج ملفات pdf في ملف واحد بالترتيب بسهولة وسرعة وبدون علامة مائية أو تسجيل. اجمع حتى 30 ملفاً في ثوانٍ.',
      h1: 'دمج ملفات PDF في مستند واحد بالترتيب',
      intro: 'اجمع عدة مستندات PDF أو فواتير أو أبحاث في ملف واحد مرتب مع الحفاظ الكامل على جودة النصوص والصفحات الأصلية.',
      keywords: ['دمج ملفات pdf', 'تجميع ملفات pdf', 'دمج pdf اون لاين'],
    },
  },
  'pdf-compress': {
    en: {
      title: 'Compress PDF Online — Reduce PDF File Size Free — PDFGO',
      description: 'Shrink PDF file size online without losing readability. Choose low, medium, or high compression presets for email and web sharing.',
      h1: 'Compress PDF & Reduce File Size Without Losing Quality',
      intro: 'Optimize images and object streams inside large PDFs using three tuned presets so documents upload faster and meet strict email or portal size limits.',
      keywords: ['compress pdf', 'reduce pdf size online', 'shrink pdf without losing quality'],
    },
    ar: {
      title: 'ضغط ملف PDF وتقليل حجمه بدون فقدان الجودة — PDFGO',
      description: 'ضغط pdf أونلاين وتصغير حجم الملفات الكبيرة مع الحفاظ على وضوح النصوص والصور بثلاث مستويات ضغط.',
      h1: 'ضغط ملف PDF وتقليل الحجم أونلاين',
      intro: 'قلّل حجم ملفات PDF الكبيرة بسرعة لرفعها عبر البريد الإلكتروني أو المنصات الرسمية مع اختيار مستوى الضغط المناسب (منخفض، متوسط، أو عالٍ).',
      keywords: ['ضغط pdf', 'تقليل حجم pdf', 'تصغير حجم ملف pdf بدون فقدان الجودة'],
    },
  },
  'pdf-split': {
    en: {
      title: 'Split PDF Online — Separate Pages & Ranges Free — PDFGO',
      description: 'Split a PDF into individual pages or custom page ranges (e.g. 1-5, 8, 10-12) and download everything neatly in a ZIP archive.',
      h1: 'Split PDF into Separate Pages or Ranges',
      keywords: ['split pdf', 'separate pdf pages', 'pdf page splitter'],
    },
    ar: {
      title: 'تقسيم ملف PDF إلى صفحات منفصلة مجاناً — PDFGO',
      description: 'تقسيم ملف pdf حسب نطاق الصفحات أو فصل كل صفحة في ملف مستقل وتنزيلها في أرشيف ZIP.',
      h1: 'تقسيم ملف PDF إلى صفحات أو نطاقات مخصصة',
      keywords: ['تقسيم pdf', 'فصل صفحات pdf', 'تقطيع ملف pdf'],
    },
  },
  'pdf-organize': {
    en: {
      title: 'Organize, Reorder & Rotate PDF Pages Online — PDFGO',
      description: 'Visually reorder PDF pages with drag-and-drop, rotate individual pages 90°, or delete unwanted pages with live thumbnails.',
      h1: 'Organize, Reorder, Rotate & Delete PDF Pages',
      keywords: ['organize pdf', 'reorder pdf pages', 'rotate pdf pages online', 'delete pages from pdf'],
    },
    ar: {
      title: 'ترتيب وتدوير وحذف صفحات PDF مرئياً — PDFGO',
      description: 'إعادة ترتيب صفحات pdf بالسحب والإفلات، تدوير الصفحات 90 درجة، وحذف الصفحات غير المطلوبة عبر معاينة مصغرة مباشرة.',
      h1: 'ترتيب وتدوير وحذف صفحات PDF عبر معاينة مرئية',
      keywords: ['ترتيب صفحات pdf', 'تدوير صفحات pdf', 'حذف صفحات من pdf', 'تنظيم pdf'],
    },
  },
  'pdf-sign': {
    en: {
      title: 'Edit, Sign & Annotate PDF Online Free — PDFGO',
      description: 'Draw or upload your signature, fill PDF forms with Arabic/English text, highlight clauses, and whiteout text directly in your browser.',
      h1: 'Edit, Sign & Fill PDF Forms Online',
      keywords: ['sign pdf online', 'pdf editor free', 'fill pdf form', 'annotate pdf'],
    },
    ar: {
      title: 'توقيع وتحرير ملفات PDF أونلاين مجاناً — PDFGO',
      description: 'أضف توقيعك الإلكتروني، اكتب نصوصاً عربية أو إنجليزية، ظلّل الفقرات أو اخفِ البيانات الحساسة مباشرة على صفحات PDF.',
      h1: 'تحرير وتوقيع والتعليق على ملفات PDF',
      keywords: ['توقيع pdf', 'تعديل pdf اون لاين', 'كتابة على pdf', 'ملء نماذج pdf'],
    },
  },
  'pdf-ocr': {
    en: {
      title: 'OCR PDF Online — Arabic & English Searchable PDF — PDFGO',
      description: 'Convert scanned PDFs into searchable, selectable PDFs with built-in Arabic, English, and French OCR powered by Tesseract.',
      h1: 'OCR Scanned PDF to Searchable Text (Arabic & English)',
      keywords: ['ocr pdf', 'arabic ocr pdf', 'searchable pdf converter'],
    },
    ar: {
      title: 'تحويل PDF ممسوح ضوئياً إلى نص قابل للبحث (OCR عربي) — PDFGO',
      description: 'استخرج النصوص العربية والإنجليزية من ملفات PDF المصورة واجعلها قابلة للبحث والنسخ عبر تقنية Tesseract OCR.',
      h1: 'التعرف الضوئي على النصوص (OCR) في PDF بالعربية والإنجليزية',
      keywords: ['تحويل pdf مصور الى نص عربي', 'ocr عربي pdf', 'تحويل pdf ممسوح الى قابل للبحث'],
    },
  },
  'pdf-protect': {
    en: {
      title: 'Password Protect PDF Online — Encrypt PDF Free — PDFGO',
      description: 'Lock sensitive PDF files with 128-bit password encryption so only authorized readers with the password can open the document.',
      h1: 'Protect PDF with Strong Password Encryption',
      keywords: ['protect pdf', 'password protect pdf', 'encrypt pdf online'],
    },
    ar: {
      title: 'حماية ملف PDF بكلمة مرور وتشفيره مجاناً — PDFGO',
      description: 'اقفل ملفات PDF الحساسة بكلمة مرور قوية وتشفير 128-bit لمنع فتحها أو الاطلاع عليها إلا بمصادقة كلمة السر.',
      h1: 'حماية ملف PDF بكلمة مرور وتشفير آمن',
      keywords: ['حماية pdf بكلمة مرور', 'تشفير pdf', 'قفل ملف pdf برقم سري'],
    },
  },
  'pdf-unlock': {
    en: {
      title: 'Unlock PDF Online — Remove PDF Password Free — PDFGO',
      description: 'Remove password protection from PDF documents when you have the authorized document password for easy printing and editing.',
      h1: 'Unlock Password-Protected PDF Files',
      keywords: ['unlock pdf', 'remove pdf password', 'decrypt pdf online'],
    },
    ar: {
      title: 'فك قفل PDF وإزالة كلمة المرور — PDFGO',
      description: 'إزالة حماية كلمة المرور من مستندات PDF عند توفر كلمة السر لتتمكن من الطباعة والتعديل بسهولة.',
      h1: 'فك قفل ملف PDF وإزالة كلمة السر',
      keywords: ['فك قفل pdf', 'ازالة كلمة مرور pdf', 'فتح pdf محمي'],
    },
  },
  'ai-pdf-assistant': {
    en: {
      title: 'AI PDF Assistant — Summarize, Q&A & Translate PDF — PDFGO',
      description: 'Summarize long PDFs, ask questions with exact page citations, extract structured data, and translate documents in Arabic or English.',
      h1: 'AI PDF Assistant: Summarize, Chat & Translate with Page Citations',
      keywords: ['ai pdf assistant', 'summarize pdf with ai', 'chat with pdf', 'translate pdf ai'],
    },
    ar: {
      title: 'مساعد PDF الذكي — تلخيص وأسئلة وترجمة مع أرقام الصفحات — PDFGO',
      description: 'لخّص ملفات PDF الطويلة، اطرح أسئلة واحصل على إجابات موثقة بأرقام الصفحات، استخرج البيانات، وترجم المستندات بالذكاء الاصطناعي.',
      h1: 'مساعد PDF الذكي: تلخيص وأسئلة وترجمة بدقة الصفحات',
      keywords: ['تلخيص pdf بالذكاء الاصطناعي', 'الدردشة مع pdf', 'ترجمة pdf ذكية', 'مساعد pdf الذكي'],
    },
  },
  'word-to-pdf': {
    en: {
      title: 'Word to PDF Converter Online (DOCX to PDF) — PDFGO',
      description: 'Convert Microsoft Word DOC and DOCX documents to clean, print-ready PDF files preserving fonts, tables, and formatting.',
      h1: 'Convert Word (DOC / DOCX) to PDF Online',
      keywords: ['word to pdf', 'docx to pdf converter', 'convert doc to pdf free'],
    },
    ar: {
      title: 'تحويل Word إلى PDF أونلاين مجاناً (DOCX إلى PDF) — PDFGO',
      description: 'تحويل ملفات وورد DOC و DOCX إلى PDF مع الحفاظ على التنسيق والخطوط العربية والجداول بجودة جاهزة للطباعة.',
      h1: 'تحويل Word إلى PDF أونلاين مع الحفاظ على التنسيق',
      keywords: ['تحويل word الى pdf', 'تحويل وورد الى بي دي اف', 'docx الى pdf'],
    },
  },
  'images-to-pdf': {
    en: {
      title: 'Images to PDF Converter — JPG, PNG, WEBP, HEIC to PDF — PDFGO',
      description: 'Combine JPG, PNG, WEBP, HEIC, BMP, or SVG photos and scans into a single multi-page PDF document in seconds.',
      h1: 'Convert Images & Scans to Multi-Page PDF',
      keywords: ['images to pdf', 'photos to pdf', 'combine images into pdf'],
    },
    ar: {
      title: 'تحويل الصور إلى PDF — جمع الصور في ملف PDF واحد — PDFGO',
      description: 'تحويل صور JPG و PNG و WEBP و HEIC ولقطات الشاشة إلى ملف PDF متعدد الصفحات بسرعة ومجاناً.',
      h1: 'تحويل الصور والمسح الضوئي إلى ملف PDF واحد',
      keywords: ['تحويل الصور الى pdf', 'دمج الصور في pdf', 'تحويل jpg الى pdf'],
    },
  },
  'pdf-to-pdfa': {
    en: {
      title: 'PDF to PDF/A Converter — ISO Archival Compliance — PDFGO',
      description: 'Convert regular PDF documents into archival ISO PDF/A standard with embedded color profiles and fonts for long-term preservation.',
      h1: 'Convert PDF to Archival ISO PDF/A Format',
      keywords: ['pdf to pdfa', 'archival pdf converter', 'iso pdf/a'],
    },
    ar: {
      title: 'تحويل PDF إلى PDF/A للأرشفة الرسمية طويلة الأمد — PDFGO',
      description: 'تحويل ملفات PDF إلى معيار الأرشفة القياسي ISO PDF/A مع تضمين الخطوط وأنماط الألوان للحفظ طويل الأمد.',
      h1: 'تحويل PDF إلى معيار الأرشفة PDF/A',
      keywords: ['تحويل pdf الى pdf/a', 'ارشفة pdf', 'pdfa عربي'],
    },
  },
  'image-enhance-edit': {
    en: {
      title: 'Enhance & Edit Images Online Free (AI Auto-Tune) — PDFGO',
      description: 'Enhance image clarity, upscale 2x, denoise, crop, rotate, adjust brightness/contrast/colors, and draw or add text online free.',
      h1: 'Enhance Image Quality & Edit Photos Online Free',
      intro: 'Automatically improve photo clarity, contrast, and sharpness, upscale resolution 2x with Lanczos3, apply filters, crop, rotate, or add text and drawings in one clean studio.',
      keywords: ['enhance image quality online', 'ai image enhancer', 'online photo editor', 'upscale image free', 'crop and adjust image'],
      faqs: [
        { q: 'Can I enhance and edit photos without creating an account?', a: 'Yes. Upload JPG, PNG, WEBP, HEIC, or BMP images, adjust colors, crop, rotate, or run 1-click Auto Enhance and export immediately with no watermark.' },
        { q: 'What does AI Smart Tune do?', a: 'When configured with GEMINI_API_KEY, Gemini analyzes your image lighting, contrast, and scene type to recommend tailored color and clarity settings.' },
      ],
    },
    ar: {
      title: 'تحسين وتعديل الصور بالذكاء الاصطناعي مجاناً أونلاين — PDFGO',
      description: 'حسّن جودة الصور ووضوحها وكبّر الدقة مع إمكانية القص والتدوير وتعديل الإضاءة والألوان وإضافة النصوص والرسومات مجاناً.',
      h1: 'تحسين جودة الصور وتعديلها أونلاين مجاناً',
      intro: 'ارفع جودة صورك بضغطة واحدة عبر تحسين التباين والحدة وتقليل التشويش والتكبير حتى 2x، مع محرر صور متكامل للقص والتدوير وتعديل الألوان وإضافة النصوص العربية والإنجليزية.',
      keywords: ['تحسين جودة الصور بالذكاء الاصطناعي', 'تعديل الصور اون لاين', 'توضيح الصور المشوشة', 'قص وتدوير الصور', 'تكبير الصور بدون فقدان الجودة'],
      faqs: [
        { q: 'ما هي تعديلات الصور المتوفرة في الأداة؟', a: 'تشمل التحسين التلقائي، التكبير حتى 2x، تقليل التشويش، القص والتدوير والقلب، تعديل السطوع والتباين والتشبع والحدة والفلاتر، بالإضافة إلى الرسم وإضافة نصوص.' },
        { q: 'هل تدعم الأداة مقارنة الصورة قبل وبعد التعديل؟', a: 'نعم، تتضمن شاشة التعديل منزلق مقارنة تفاعلياً (قبل / بعد) لرؤية الفرق مباشرة قبل التصدير بصيغة PNG أو JPG أو WEBP.' },
      ],
    },
  },
};

function defaultSteps(spec: ToolSpec, lang: SeoLang): string[] {
  const exts = spec.ext.slice(0, 5).map((e) => e.toUpperCase()).join(', ');
  if (lang === 'ar') {
    const step1 = spec.multiple
      ? `ارفع ملفاً واحداً أو عدة ملفات (${exts}) بالسحب والإفلات أو النقر على منطقة الرفع.`
      : `اختر ملف ${exts} من جهازك وأسقطه في مساحة العمل.`;
    const step2 =
      spec.group === 'pdf_studio'
        ? `اضبط الخيارات المطلوبة مثل الترتيب أو التوقيع أو العلامة المائية أو الترقيم أو كلمة المرور.`
        : spec.group === 'ai_tools'
          ? `اختر المهمة (تلخيص، سؤال وجواب، استخراج بيانات، أو ترجمة) واضغط بدء التحليل.`
          : `اضبط خيارات الإخراج المناسبة مثل الجودة أو الدقة أو نطاق الصفحات إن وجدت.`;
    const step3 = `انقر على زر التنفيذ ليتم تجهيز النتيجة خلال ثوانٍ، ثم نزّل ملف ${spec.out.toUpperCase()} النهائي مباشرة.`;
    return [step1, step2, step3];
  }
  const step1 = spec.multiple
    ? `Upload one or more ${exts} files (up to 30 files) by dragging and dropping into the workspace.`
    : `Select or drag your ${exts} file into the PDFGO workspace dropzone.`;
  const step2 =
    spec.group === 'pdf_studio'
      ? `Configure your studio adjustments such as page order, annotations, watermark, page numbers, or password.`
      : spec.group === 'ai_tools'
        ? `Pick Summarize, Ask Questions, Extract Data, or Translate and enter any optional prompt.`
        : `Review optional settings like compression level, DPI, image quality, or page ranges.`;
  const step3 = `Run the tool and download your resulting ${spec.out.toUpperCase()} output immediately with zero watermarks.`;
  return [step1, step2, step3];
}

function defaultFaqs(spec: ToolSpec, lang: SeoLang): FaqEntry[] {
  const exts = spec.ext.slice(0, 6).map((e) => e.toUpperCase()).join(', ');
  if (lang === 'ar') {
    return [
      {
        q: `هل أداة ${spec.ar} مجانية وتعمل بدون تسجيل؟`,
        a: `نعم، يمكنك استخدام أداة ${spec.ar} مجاناً مباشرة من المتصفح دون إنشاء حساب أو إضافة علامات مائية على النتيجة.`,
      },
      {
        q: `ما هي الصيغ المدعومة وماذا يحدث لملفاتي بعد المعالجة؟`,
        a: `تقبل الأداة صيغ ${exts} وتنتج ملف ${spec.out.toUpperCase()}. تُعالج الملفات مؤقتاً وتُحذف الملفات المؤقتة من الخادم فور انتهاء العملية أو إلغائها.`,
      },
    ];
  }
  return [
    {
      q: `Is ${spec.title} free to use without registration?`,
      a: `Yes. ${spec.title} works online in any desktop or mobile browser with no sign-up required and no forced watermarks.`,
    },
    {
      q: `Which formats are accepted and are my files kept private?`,
      a: `This tool accepts ${exts} input and outputs ${spec.out.toUpperCase()}. Uploaded files reside strictly in temporary server storage during processing and are removed immediately afterward.`,
    },
  ];
}

export function getToolSeo(spec: ToolSpec, lang: SeoLang): ToolSeoEntry {
  const ov = TOOL_OVERRIDES[spec.slug]?.[lang] || {};
  const exts = spec.ext.slice(0, 4).map((e) => e.toUpperCase()).join('/');

  if (lang === 'ar') {
    const baseTitle = `${spec.ar} أونلاين مجاناً — PDFGO`;
    const baseDesc = `${spec.ar_subtitle || spec.subtitle}. يدعم ${exts} إلى ${spec.out.toUpperCase()} بسرعة وخصوصية بدون تسجيل أو علامة مائية.`;
    return {
      title: ov.title || baseTitle,
      description: ov.description || baseDesc,
      h1: ov.h1 || spec.ar,
      intro: ov.intro || `${spec.ar_subtitle || spec.subtitle}. تتيح لك أداة ${spec.ar} في منصة PDFGO معالجة ملفات ${exts} وإنتاج ${spec.out.toUpperCase()} بسهولة على الحاسوب والجوال مع دعم كامل للغة العربية.`,
      keywords: ov.keywords || [spec.ar, `${spec.ar} اون لاين`, spec.title.toLowerCase(), 'pdfgo'],
      steps: ov.steps || defaultSteps(spec, 'ar'),
      faqs: ov.faqs || defaultFaqs(spec, 'ar'),
    };
  }

  const baseTitle = `${spec.title} Online Free — PDFGO`;
  const baseDesc = `${spec.subtitle}. Convert or process ${exts} to ${spec.out.toUpperCase()} securely online with zero sign-up.`;
  return {
    title: ov.title || baseTitle,
    description: ov.description || baseDesc,
    h1: ov.h1 || `${spec.title} Online`,
    intro: ov.intro || `${spec.subtitle}. Use ${spec.title} in PDFGO to handle ${exts} documents quickly and download clean ${spec.out.toUpperCase()} output on desktop or mobile.`,
    keywords: ov.keywords || [spec.title.toLowerCase(), `${spec.slug.replace(/-/g, ' ')} online`, 'pdfgo'],
    steps: ov.steps || defaultSteps(spec, 'en'),
    faqs: ov.faqs || defaultFaqs(spec, 'en'),
  };
}

export function getStaticPageSeo(
  page: 'home' | 'tools' | 'privacy' | 'terms' | 'files' | 'settings' | 'notFound',
  lang: SeoLang,
  toolCount = 52
): PageSeoMeta {
  if (lang === 'ar') {
    switch (page) {
      case 'home':
        return {
          title: 'PDFGO — استوديو PDF وتحويل المستندات والصور أونلاين مجاناً',
          description: `منصة PDFGO تضم ${toolCount} أداة مجانية لتحويل PDF إلى Word وExcel، دمج وضغط وتوقيع وترتيب صفحات PDF، والمساعد الذكي بالعربية RTL بدون تسجيل.`,
          h1: 'منصة متكاملة لتحرير وتحويل وتحليل مستندات PDF',
          intro: `حرّر ونظّم ووقّع وحلّل بالذكاء الاصطناعي، أو حوّل أكثر من ${toolCount} صيغة بين PDF وWord وExcel وPowerPoint والصور مباشرة من متصفحك بدون تسجيل.`,
          keywords: ['pdfgo', 'تحويل pdf الى word', 'دمج ملفات pdf', 'ضغط pdf', 'توقيع pdf', 'ادوات pdf عربية'],
          robots: 'index,follow',
        };
      case 'tools':
        return {
          title: `جميع أدوات PDFGO (${toolCount} أداة مجانية لتحويل وتحرير PDF)`,
          description: `تصفح جميع أدوات PDFGO الـ ${toolCount}: استوديو PDF، التحويل من وإلى PDF، محول الصور الموحد، ومساعد PDF الذكي باللغة العربية.`,
          h1: `دليل أدوات PDFGO الكامل (${toolCount} أداة)`,
          intro: 'اختر أداة لتحرير مستندات PDF أو تحويل ملفات الأوفيس والصور أو تلخيص المستندات وترجمتها بالذكاء الاصطناعي.',
          keywords: ['ادوات pdf', 'محول pdf مجاني', 'pdfgo workspace'],
          robots: 'index,follow',
        };
      case 'privacy':
        return {
          title: 'سياسة الخصوصية — PDFGO',
          description: 'تعرّف على كيفية حماية PDFGO لملفاتك: معالجة مؤقتة، حذف تلقائي للملفات المؤقتة بعد انتهاء الطلب، وسجل محلي في المتصفح فقط.',
          h1: 'سياسة الخصوصية وحماية الملفات',
          intro: 'تُستخدم الملفات المرفوعة لغرض تنفيذ التحويل أو التحليل المطلوب فقط، وتُحذف الملفات المؤقتة فور انتهاء الطلب أو إلغائه.',
          keywords: ['سياسة الخصوصية pdfgo', 'امان ملفات pdf'],
          robots: 'index,follow',
        };
      case 'terms':
        return {
          title: 'شروط الاستخدام — PDFGO',
          description: 'شروط وأحكام استخدام منصة PDFGO لتحويل وتحرير ملفات PDF والمستندات والصور عبر الإنترنت.',
          h1: 'شروط الاستخدام',
          intro: 'استخدام هذه الخدمة متاح للأغراض القانونية والشخصية والمكتبية ضمن الحدود التقنية المعلنة.',
          keywords: ['شروط استخدام pdfgo'],
          robots: 'index,follow',
        };
      case 'files':
        return {
          title: 'سجل الملفات — PDFGO',
          description: 'سجل العمليات والملفات المعالجة محلياً في متصفحك.',
          h1: 'سجل الملفات',
          intro: 'إدارة نتائج التحويل المحلية في جلستك الحالية.',
          keywords: [],
          robots: 'noindex,nofollow',
        };
      case 'settings':
        return {
          title: 'الإعدادات — PDFGO',
          description: 'تخصيص السمة واللغة والإعدادات الافتراضية للمعالجة في PDFGO.',
          h1: 'الإعدادات',
          intro: 'إدارة تفضيلات المظهر واللغة وجودة المعالجة.',
          keywords: [],
          robots: 'noindex,nofollow',
        };
      case 'notFound':
        return {
          title: 'الصفحة غير موجودة (404) — PDFGO',
          description: 'الصفحة المطلوبة غير متوفرة. تصفح جميع أدوات PDFGO للعثور على الأداة المناسبة.',
          h1: 'الصفحة غير موجودة (404)',
          intro: 'عذراً، لم نتمكن من العثور على الصفحة المطلوبة. يمكنك العودة للرئيسية أو تصفح دليل الأدوات الكامل.',
          keywords: [],
          robots: 'noindex,nofollow',
        };
    }
  }

  switch (page) {
    case 'home':
      return {
        title: 'PDFGO — Free PDF Studio, Document & File Converter Online',
        description: `Edit, organize, sign, compress, protect, analyze with AI, and convert across ${toolCount} free PDF, Office, and image tools online. Arabic RTL & English.`,
        h1: 'Every document task, one clean PDF studio.',
        intro: `Edit, organize, sign, protect, analyze with AI, and convert across ${toolCount}+ tools in English and Arabic RTL — no sign-up required.`,
        keywords: ['pdfgo', 'pdf converter online', 'pdf studio', 'pdf to word', 'merge pdf', 'compress pdf'],
        robots: 'index,follow',
      };
    case 'tools':
      return {
        title: `All ${toolCount} PDFGO Tools — PDF Studio, Office & Image Converters`,
        description: `Browse all ${toolCount} free tools in PDFGO: PDF Studio editor, PDF to Word/Excel/PPT, image converters, OCR, and AI PDF Assistant.`,
        h1: `All ${toolCount} PDFGO Tools`,
        intro: 'Select a tool below to edit, convert, protect, or analyze PDFs, Office files, and images.',
        keywords: ['all pdf tools', 'online file converter', 'pdf editor tools'],
        robots: 'index,follow',
      };
    case 'privacy':
      return {
        title: 'Privacy Policy — PDFGO',
        description: 'Learn how PDFGO protects your documents with ephemeral server processing, immediate cleanup of temporary files, and browser-only history.',
        h1: 'Privacy Policy',
        intro: 'Uploaded files are used solely to perform your conversion or analysis and are deleted from temporary storage immediately upon completion.',
        keywords: ['pdfgo privacy policy', 'secure pdf processing'],
        robots: 'index,follow',
      };
    case 'terms':
      return {
        title: 'Terms of Use — PDFGO',
        description: 'Terms and guidelines for using PDFGO online document, PDF Studio, and image conversion tools.',
        h1: 'Terms of Use',
        intro: 'You may use PDFGO for lawful personal and business document workflows within the documented processing limits.',
        keywords: ['pdfgo terms of use'],
        robots: 'index,follow',
      };
    case 'files':
      return {
        title: 'Files & History — PDFGO',
        description: 'View and manage your local browser conversion history in PDFGO.',
        h1: 'Files & History',
        intro: 'Manage processed files from your current browser session.',
        keywords: [],
        robots: 'noindex,nofollow',
      };
    case 'settings':
      return {
        title: 'Settings — PDFGO',
        description: 'Configure theme, language, and processing defaults in PDFGO.',
        h1: 'Settings',
        intro: 'Customize appearance, interface language, and conversion defaults.',
        keywords: [],
        robots: 'noindex,nofollow',
      };
    case 'notFound':
      return {
        title: 'Page Not Found (404) — PDFGO',
        description: 'The requested page could not be found. Browse all 52 PDFGO tools instead.',
        h1: 'Page Not Found (404)',
        intro: 'We could not find that page. Return to PDFGO home or browse all available document tools.',
        keywords: [],
        robots: 'noindex,nofollow',
      };
  }
}
