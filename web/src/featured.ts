export interface FeaturedServiceMeta {
  slug: string;
  index: string;
  kickerEn: string;
  kickerAr: string;
  aiNoteEn: string;
  aiNoteAr: string;
  bentoSpan?: string;
}

export const FEATURED_SERVICES: FeaturedServiceMeta[] = [
  {
    slug: 'pdf-to-word',
    index: '01',
    kickerEn: 'Most searched · PDF → DOCX',
    kickerAr: 'الأكثر بحثاً · PDF إلى Word',
    aiNoteEn: 'AI checks scanned pages & Arabic text before conversion to prevent layout loss.',
    aiNoteAr: 'فحص ذكي للمسح الضوئي والنصوص العربية قبل التحويل لضمان أفضل نتيجة ممكنة.',
    bentoSpan: 'md:col-span-2 lg:col-span-2',
  },
  {
    slug: 'ai-pdf-assistant',
    index: '02',
    kickerEn: 'Flagship AI · Summarize & Q&A',
    kickerAr: 'ذكاء اصطناعي · تلخيص وأسئلة',
    aiNoteEn: 'Ask questions with page citations, extract key figures, and translate full documents.',
    aiNoteAr: 'تلخيص المستندات وطرح الأسئلة مع أرقام الصفحات واستخراج البيانات والترجمة.',
  },
  {
    slug: 'pdf-compress',
    index: '03',
    kickerEn: 'High demand · Size reduction',
    kickerAr: 'طلب مرتفع · تقليل الحجم',
    aiNoteEn: 'AI inspects document density and recommends low, medium, or high compression.',
    aiNoteAr: 'يقترح الذكاء الاصطناعي مستوى الضغط الأنسب حسب نوع الملف وصوره.',
  },
  {
    slug: 'pdf-merge',
    index: '04',
    kickerEn: 'Daily workflow · Combine files',
    kickerAr: 'استخدام يومي · دمج المستندات',
    aiNoteEn: 'Reorder multiple PDFs cleanly and run an AI structure check before exporting.',
    aiNoteAr: 'ترتيب عدة ملفات PDF بدقة مع فحص ذكي لمحتوى الصفحات قبل التصدير.',
  },
  {
    slug: 'pdf-sign',
    index: '05',
    kickerEn: 'PDF Studio · Sign & edit',
    kickerAr: 'استوديو PDF · توقيع وتحرير',
    aiNoteEn: 'Insert drawn or typed signatures, form text, highlights, and whiteout annotations.',
    aiNoteAr: 'إضافة التوقيع الإلكتروني وتعبئة النصوص والتظليل مباشرة على صفحات PDF.',
  },
  {
    slug: 'pdf-to-excel',
    index: '06',
    kickerEn: 'Tables · PDF → XLSX',
    kickerAr: 'الجداول · PDF إلى Excel',
    aiNoteEn: 'Extract multi-column tables into spreadsheets with Arabic-safe formatting.',
    aiNoteAr: 'استخراج الجداول والأرقام إلى شيت إكسل متوافق مع اللغة العربية.',
  },
  {
    slug: 'image-enhance-edit',
    index: '07',
    kickerEn: 'AI Vision · Enhance & upscale',
    kickerAr: 'رؤية ذكية · تحسين وتعديل الصور',
    aiNoteEn: 'Gemini analyzes exposure, blur, and grain, then tunes brightness, denoise, and 2x upscale.',
    aiNoteAr: 'يحلل الذكاء الاصطناعي الإضاءة والضوضاء والتشويش ويضبط التحسين ورفع الدقة 2x تلقائياً.',
    bentoSpan: 'lg:col-span-2',
  },
  {
    slug: 'images-to-pdf',
    index: '08',
    kickerEn: 'Scan & photos · JPG / HEIC → PDF',
    kickerAr: 'الصور · JPG و HEIC إلى PDF',
    aiNoteEn: 'Bundle phone scans, JPG, PNG, and HEIC photos into one ordered PDF.',
    aiNoteAr: 'تجميع الصور ولقطات الشاشة وصور الآيفون في ملف PDF واحد مرتب.',
  },
  {
    slug: 'pdf-ocr',
    index: '09',
    kickerEn: 'Arabic + English · Searchable PDF',
    kickerAr: 'عربي + إنجليزي · PDF قابل للبحث',
    aiNoteEn: 'AI detects scanned pages and auto-selects Arabic + English OCR languages.',
    aiNoteAr: 'يكتشف الذكاء الاصطناعي الصفحات المصورة ويضبط لغات التعرف الضوئي تلقائياً.',
  },
];

export const FEATURED_SLUGS = new Set(FEATURED_SERVICES.map((f) => f.slug));
