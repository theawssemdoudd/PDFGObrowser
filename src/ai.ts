import crypto from 'node:crypto';
import { GoogleGenAI, Type } from '@google/genai';
import { CATALOG } from './catalog.js';
import { ClientError, extractPdfPagesText, prepareImageForAi } from './converter.js';

export type AiPdfTask = 'summarize' | 'qa' | 'extract' | 'translate';

export interface AiPdfRequest {
  pdfBuffer: Buffer;
  filename: string;
  task: AiPdfTask;
  question?: string;
  targetLang?: string;
  uiLang?: 'en' | 'ar';
  signal?: AbortSignal;
}

export interface AiPdfResponse {
  answer: string;
  pageCount: number;
  usedVisionFallback: boolean;
}

const MAX_INLINE_PDF_BYTES = 15 * 1024 * 1024;
const MAX_PROMPT_TEXT_CHARS = 120_000;

export async function runAiPdfAssistant(req: AiPdfRequest): Promise<AiPdfResponse> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new ClientError(
      503,
      'AI PDF Assistant requires GEMINI_API_KEY on the server. Please attach your key in Settings > Secrets.'
    );
  }

  let pages: string[] = [];
  try {
    pages = await extractPdfPagesText(req.pdfBuffer, req.signal);
  } catch (err) {
    if (err instanceof ClientError) throw err;
    throw new ClientError(422, `${req.filename}: could not read PDF document.`);
  }

  const pageCount = pages.length;
  const hasSelectableText = pages.some((p) => p.trim().length > 0);
  const usedVisionFallback = !hasSelectableText;

  if (usedVisionFallback && req.pdfBuffer.length > MAX_INLINE_PDF_BYTES) {
    throw new ClientError(
      413,
      'Scanned PDF exceeds 15 MB direct AI analysis limit. Please run OCR or split pages first.'
    );
  }

  const uiIsAr = req.uiLang === 'ar';
  const taskInstruction = (() => {
    switch (req.task) {
      case 'summarize':
        return uiIsAr
          ? 'قدّم ملخصاً منظماً ودقيقاً للمستند يتضمن: الفكرة الرئيسية، وأهم النقاط الفرعية، والاستنتاجات. اذكر رقم الصفحة المرجعي مثل [ص 1] أو [Page 1] بجانب كل نقطة.'
          : 'Provide a clear, structured summary of the document covering the executive overview, key points, and conclusions. Cite exact page numbers like [Page 1] next to every claim.';
      case 'extract':
        return uiIsAr
          ? 'استخرج أهم المعلومات المهيكلة من المستند في أقسام واضحة: الأسماء والجهات، التواريخ والمواعيد، الأرقام والمبالغ، والجداول أو البنود الرئيسية. أرفق رقم الصفحة [ص N] أو [Page N] مع كل معلومة.'
          : 'Extract structured key information from the document grouped into: People & Organizations, Dates & Deadlines, Numbers & Financial Figures, and Key Tables/Items. Cite exact page numbers like [Page N] for every item.';
      case 'translate': {
        const tgt = (req.targetLang || (uiIsAr ? 'Arabic' : 'English')).trim();
        return `Translate the document content accurately into ${tgt} while preserving headings, lists, tables, and page markers ([Page 1], [Page 2], ...). Do not omit any section.`;
      }
      case 'qa': {
        const q = (req.question || '').trim();
        if (!q) {
          throw new ClientError(400, 'Please enter a question about the PDF.');
        }
        return uiIsAr
          ? `أجب عن السؤال التالي بالاعتماد حصرياً على محتوى المستند المرفق، مع ذكر أرقام الصفحات المستند إليها مثل [ص 2] أو [Page 2]. إذا لم تتوفر المعلومة في المستند فاذكر ذلك بوضوح:\n\nالسؤال: ${q}`
          : `Answer the following question strictly based on the attached document, citing exact page numbers such as [Page 2] for every fact. If the document does not contain the answer, state that clearly:\n\nQuestion: ${q}`;
      }
    }
  })();

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const systemInstruction =
    'You are PDFGO Document Analyst. Always cite exact page numbers in brackets (e.g., [Page 1] or [ص 1]) whenever referencing facts from the document. Format responses in clean Markdown with clear headings and bullet points.';

  let contents: any;
  if (usedVisionFallback) {
    contents = {
      parts: [
        {
          inlineData: {
            mimeType: 'application/pdf',
            data: req.pdfBuffer.toString('base64'),
          },
        },
        { text: taskInstruction },
      ],
    };
  } else {
    let combined = pages
      .map((text, idx) => `--- [Page ${idx + 1}] ---\n${text}`)
      .join('\n\n');
    if (combined.length > MAX_PROMPT_TEXT_CHARS) {
      combined =
        combined.slice(0, MAX_PROMPT_TEXT_CHARS) +
        `\n\n[Truncated after ${MAX_PROMPT_TEXT_CHARS} characters for prompt limits]`;
    }
    contents = `Document: ${req.filename} (${pageCount} pages)\n\n${combined}\n\nTask:\n${taskInstruction}`;
  }

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents,
      config: {
        systemInstruction,
      },
    });
    const answer = (response.text || '').trim();
    if (!answer) {
      throw new ClientError(502, 'AI assistant returned an empty response. Please try again.');
    }
    return {
      answer,
      pageCount,
      usedVisionFallback,
    };
  } catch (err) {
    if (err instanceof ClientError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    const lower = msg.toLowerCase();
    if (lower.includes('api_key') || lower.includes('permission_denied') || lower.includes('403')) {
      throw new ClientError(
        503,
        'AI API key is invalid or unauthorized. Please check GEMINI_API_KEY in Settings > Secrets.'
      );
    }
    if (lower.includes('resource_exhausted') || lower.includes('429')) {
      throw new ClientError(429, 'AI rate limit reached. Please wait a moment and try again.');
    }
    throw new ClientError(502, 'AI analysis failed due to an upstream model error.');
  }
}

export interface AiImageTuneRequest {
  imageBuffer: Buffer;
  filename: string;
  uiLang?: 'en' | 'ar';
  signal?: AbortSignal;
}

export interface AiImageTuneResponse {
  autoEnhance: boolean;
  denoise: boolean;
  upscale: 1 | 1.5 | 2;
  brightness: number;
  contrast: number;
  saturation: number;
  sharpen: number;
  filter: 'none' | 'vivid' | 'warm' | 'cool' | 'grayscale' | 'sepia';
  summary: string;
}

const VALID_FILTERS = new Set(['none', 'vivid', 'warm', 'cool', 'grayscale', 'sepia']);

export async function runAiImageTune(req: AiImageTuneRequest): Promise<AiImageTuneResponse> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new ClientError(
      503,
      req.uiLang === 'ar'
        ? 'ميزة الضبط الذكي عبر Gemini تتطلب إضافة GEMINI_API_KEY في الإعدادات (Settings > Secrets). يمكنك الاستمرار في استخدام التحسين التلقائي وأدوات التعديل المحلية فوراً.'
        : 'AI Smart Tune requires GEMINI_API_KEY in Settings > Secrets. Local Auto-Enhance and all editing tools work immediately without a key.'
    );
  }

  let prepared: { data: Buffer; mimeType: string };
  try {
    prepared = await prepareImageForAi(req.imageBuffer, req.filename, req.signal);
  } catch (err) {
    if (err instanceof ClientError) throw err;
    throw new ClientError(422, `${req.filename}: could not decode image for AI analysis.`);
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const isAr = req.uiLang === 'ar';
  const prompt = isAr
    ? 'حلل جودة هذه الصورة (الإضاءة، التباين، التشبع اللوني، الضوضاء/التحبب، والحدة) واقترح قيماً متوازنة واحترافية لتحسينها دون مبالغة. اكتب حقل summary بجملة واحدة موجزة باللغة العربية تشرح ما تم تحسينه.'
    : 'Analyze this photo or document image for exposure, contrast, color balance, grain/noise, and sharpness. Recommend balanced, natural image enhancement parameters. Write summary as a single concise English sentence explaining the improvement.';

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: prepared.mimeType,
              data: prepared.data.toString('base64'),
            },
          },
          { text: prompt },
        ],
      },
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            autoEnhance: { type: Type.BOOLEAN },
            denoise: { type: Type.BOOLEAN },
            upscale: { type: Type.NUMBER },
            brightness: { type: Type.INTEGER },
            contrast: { type: Type.INTEGER },
            saturation: { type: Type.INTEGER },
            sharpen: { type: Type.INTEGER },
            filter: { type: Type.STRING },
            summary: { type: Type.STRING },
          },
          required: ['autoEnhance', 'denoise', 'upscale', 'brightness', 'contrast', 'saturation', 'sharpen', 'filter', 'summary'],
        },
      },
    });

    const raw = (response.text || '').trim();
    if (!raw) {
      throw new ClientError(502, 'AI image analyzer returned an empty response.');
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const clamp = (v: unknown, min: number, max: number) => {
      const n = Math.round(Number(v) || 0);
      return Math.max(min, Math.min(max, n));
    };
    const rawUpscale = Number(parsed.upscale);
    const upscale: 1 | 1.5 | 2 = rawUpscale >= 1.8 ? 2 : rawUpscale >= 1.3 ? 1.5 : 1;
    const rawFilter = String(parsed.filter || 'none').toLowerCase();
    const filter = (VALID_FILTERS.has(rawFilter) ? rawFilter : 'none') as AiImageTuneResponse['filter'];

    return {
      autoEnhance: Boolean(parsed.autoEnhance),
      denoise: Boolean(parsed.denoise),
      upscale,
      brightness: clamp(parsed.brightness, -35, 35),
      contrast: clamp(parsed.contrast, -30, 40),
      saturation: clamp(parsed.saturation, -40, 50),
      sharpen: clamp(parsed.sharpen, 0, 80),
      filter,
      summary: String(parsed.summary || '').trim().slice(0, 220) || (isAr ? 'تم ضبط الإضاءة والحدة تلقائياً.' : 'Balanced exposure, contrast, and crispness.'),
    };
  } catch (err) {
    if (err instanceof ClientError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    const lower = msg.toLowerCase();
    if (lower.includes('api_key') || lower.includes('permission_denied') || lower.includes('403')) {
      throw new ClientError(503, 'AI API key is invalid or unauthorized. Please check GEMINI_API_KEY in Settings > Secrets.');
    }
    if (lower.includes('resource_exhausted') || lower.includes('429')) {
      throw new ClientError(429, 'AI rate limit reached. Please wait a moment and try again.');
    }
    throw new ClientError(502, 'AI image analysis failed due to an upstream model error.');
  }
}

export interface AiChatRequest {
  sessionId?: string;
  ownerKey: string;
  message: string;
  uiLang?: 'en' | 'ar';
  currentTool?: { slug: string; title: string };
  signal?: AbortSignal;
  onDelta: (chunk: string) => void;
}

export interface AiChatResponse {
  sessionId: string;
  reply: string;
}

interface ChatSessionState {
  ownerKey: string;
  interactionId?: string;
  turns: Array<{ role: 'user' | 'assistant'; text: string }>;
  updatedAt: number;
}

const MAX_CHAT_SESSIONS = 400;
const chatSessions = new Map<string, ChatSessionState>();

function pruneChatSessions() {
  if (chatSessions.size <= MAX_CHAT_SESSIONS) return;
  const oldest = Array.from(chatSessions.entries()).sort((a, b) => a[1].updatedAt - b[1].updatedAt);
  while (chatSessions.size > MAX_CHAT_SESSIONS && oldest.length > 0) {
    const next = oldest.shift();
    if (next) chatSessions.delete(next[0]);
  }
}

const TOOL_DIRECTORY_HINT = CATALOG.map((t) => `- ${t.slug}: ${t.title} (${t.ar})`).join('\n');

export async function streamAiChat(req: AiChatRequest): Promise<AiChatResponse> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new ClientError(
      503,
      req.uiLang === 'ar'
        ? 'مساعد الدردشة يتطلب إضافة GEMINI_API_KEY في الإعدادات (Settings > Secrets).'
        : 'Chat assistant requires GEMINI_API_KEY in Settings > Secrets.'
    );
  }

  const userMessage = String(req.message || '').trim();
  if (!userMessage) {
    throw new ClientError(400, req.uiLang === 'ar' ? 'اكتب رسالتك أولاً.' : 'Please enter a message.');
  }
  if (userMessage.length > 8000) {
    throw new ClientError(400, req.uiLang === 'ar' ? 'الرسالة طويلة جداً (الحد الأقصى 8000 حرف).' : 'Message exceeds 8000 characters.');
  }

  let sessionId = req.sessionId && chatSessions.has(req.sessionId) ? req.sessionId : '';
  let session = sessionId ? chatSessions.get(sessionId) : undefined;
  if (!session || session.ownerKey !== req.ownerKey) {
    sessionId = crypto.randomUUID();
    session = { ownerKey: req.ownerKey, turns: [], updatedAt: Date.now() };
    chatSessions.set(sessionId, session);
    pruneChatSessions();
  }
  session.updatedAt = Date.now();

  const isAr = req.uiLang === 'ar';
  const activeToolNote = req.currentTool?.slug
    ? `\nThe user is currently viewing the tool: ${req.currentTool.title} (/tools/${req.currentTool.slug}).`
    : '';

  const systemInstruction =
    `You are PDFGO Smart Assistant, a helpful, concise bilingual (Arabic & English) AI chat assistant built into PDFGO.
Reply in the user's language (${isAr ? 'Arabic by default unless they write in English' : 'English by default unless they write in Arabic'}).
Help with:
1. Choosing and using any of PDFGO's ${CATALOG.length} PDF, document, and image tools (when recommending a tool, mention its path like /tools/<slug> so the UI can turn it into a clickable link).
2. Summarizing, rewriting, translating, drafting emails/documents, or answering general questions.${activeToolNote}

Available PDFGO tools:
${TOOL_DIRECTORY_HINT}`;

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const runInteractionStream = async (input: string, prevId?: string) => {
    const stream = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input,
      previous_interaction_id: prevId,
      system_instruction: systemInstruction,
      stream: true,
    });

    let nextInteractionId = prevId || '';
    let fullReply = '';
    for await (const event of stream) {
      if (req.signal?.aborted) {
        const err = new Error('Cancelled');
        err.name = 'AbortError';
        throw err;
      }
      if (event.event_type === 'interaction.created' || event.event_type === 'interaction.completed') {
        if (event.interaction?.id) nextInteractionId = event.interaction.id;
      } else if (event.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta.text) {
        fullReply += event.delta.text;
        req.onDelta(event.delta.text);
      }
    }
    return { nextInteractionId, fullReply };
  };

  try {
    let result: { nextInteractionId: string; fullReply: string };
    try {
      result = await runInteractionStream(userMessage, session.interactionId);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') throw err;
      // Fallback to stateless replay from stored turns if previous_interaction_id expired (400/404)
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      if (session.interactionId && (msg.includes('404') || msg.includes('400') || msg.includes('not_found'))) {
        const recent = session.turns.slice(-12);
        const transcript = recent
          .map((t) => `${t.role === 'user' ? 'User' : 'Assistant'}: ${t.text}`)
          .join('\n\n');
        const replayInput = transcript
          ? `Previous conversation:\n${transcript}\n\nUser: ${userMessage}`
          : userMessage;
        result = await runInteractionStream(replayInput, undefined);
      } else {
        throw err;
      }
    }

    const cleanReply = result.fullReply.trim();
    if (cleanReply) {
      session.interactionId = result.nextInteractionId || session.interactionId;
      session.turns.push({ role: 'user', text: userMessage }, { role: 'assistant', text: cleanReply });
      if (session.turns.length > 24) {
        session.turns = session.turns.slice(-24);
      }
    }
    return { sessionId, reply: cleanReply };
  } catch (err) {
    if (err instanceof ClientError) throw err;
    if (err instanceof Error && err.name === 'AbortError') throw err;
    const msg = err instanceof Error ? err.message : String(err);
    const lower = msg.toLowerCase();
    if (lower.includes('api_key') || lower.includes('permission_denied') || lower.includes('403')) {
      throw new ClientError(
        503,
        isAr
          ? 'مفتاح GEMINI_API_KEY غير صالح أو غير مصرح به. يرجى التحقق منه في Settings > Secrets.'
          : 'AI API key is invalid or unauthorized. Please check GEMINI_API_KEY in Settings > Secrets.'
      );
    }
    if (lower.includes('resource_exhausted') || lower.includes('429')) {
      throw new ClientError(429, isAr ? 'تم تجاوز حد الطلبات مؤقتاً. حاول بعد لحظات.' : 'AI rate limit reached. Please wait a moment and try again.');
    }
    throw new ClientError(502, isAr ? 'تعذر الحصول على رد من المساعد الذكي.' : 'Chat assistant failed due to an upstream error.');
  }
}

export interface AiToolAdvisorRequest {
  files: Array<{ buffer: Buffer; filename: string; size: number }>;
  toolSlug?: string;
  uiLang?: 'en' | 'ar';
  signal?: AbortSignal;
}

export interface AiToolAdvisorResponse {
  summary: string;
  advice: string;
  recommendedToolSlug: string;
  recommendedToolLabel: string;
  suggestedPreset: {
    compression?: 'low' | 'medium' | 'high';
    ocr_lang?: 'ara+eng' | 'ara+eng+fra' | 'ara' | 'eng' | 'fra';
    dpi?: number;
    quality?: number;
    target_format?: 'png' | 'jpg' | 'webp';
    watermark_text?: string;
  };
  isScannedPdf: boolean;
  hasArabic: boolean;
  pageCount?: number;
}

const VALID_COMPRESSIONS = new Set(['low', 'medium', 'high']);
const VALID_OCR_LANGS = new Set(['ara+eng', 'ara+eng+fra', 'ara', 'eng', 'fra']);
const VALID_IMG_FORMATS = new Set(['png', 'jpg', 'webp']);

export async function runAiToolAdvisor(req: AiToolAdvisorRequest): Promise<AiToolAdvisorResponse> {
  const isAr = req.uiLang === 'ar';
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new ClientError(
      503,
      isAr
        ? 'الفحص الذكي بالذكاء الاصطناعي يتطلب إضافة GEMINI_API_KEY في Settings > Secrets.'
        : 'AI Smart Inspect requires GEMINI_API_KEY in Settings > Secrets.'
    );
  }

  if (!req.files.length) {
    throw new ClientError(400, isAr ? 'ارفع ملفاً واحداً على الأقل للفحص.' : 'Please upload at least one file to analyze.');
  }

  let pageCount: number | undefined;
  let isScannedPdf = false;
  let hasArabic = false;
  let pdfReadError = '';
  let textSample = '';

  const firstPdf = req.files.find((f) => f.filename.toLowerCase().endsWith('.pdf'));
  if (firstPdf) {
    try {
      const pages = await extractPdfPagesText(firstPdf.buffer, req.signal);
      pageCount = pages.length;
      const joined = pages.join('\n').trim();
      isScannedPdf = pageCount > 0 && joined.length < 30;
      hasArabic = /[\u0600-\u06FF]/.test(joined);
      textSample = joined.slice(0, 3500);
    } catch (err) {
      pdfReadError = err instanceof Error ? err.message : 'Unable to parse PDF text directly';
    }
  }

  const fileSummaryLines = req.files
    .slice(0, 10)
    .map((f, idx) => {
      const ext = f.filename.split('.').pop()?.toLowerCase() || 'file';
      const kb = Math.max(1, Math.round(f.size / 1024));
      return `${idx + 1}. ${f.filename} (${ext}, ${kb} KB)`;
    })
    .join('\n');

  const currentTool = req.toolSlug ? CATALOG.find((t) => t.slug === req.toolSlug) : undefined;
  const validSlugsList = CATALOG.map((t) => `${t.slug} (${t.title} / ${t.ar})`).join('\n');

  const prompt = `Analyze the uploaded file metadata and sample below for PDFGO and return smart, practical workflow advice and preset options.
Language for summary and advice: ${isAr ? 'Arabic (clear, helpful, concise)' : 'English (clear, helpful, concise)'}.
Current tool context: ${currentTool ? `${currentTool.slug} (${currentTool.title})` : 'Landing smart dropzone (no tool selected yet)'}

Files uploaded:
${fileSummaryLines}

PDF diagnostics:
- pageCount: ${pageCount ?? 'N/A'}
- isScannedPdf (no selectable text): ${isScannedPdf}
- hasArabicText: ${hasArabic}
- pdfReadError: ${pdfReadError || 'none'}
- extractedTextSample:
${textSample || '(none)'}

Valid tool slugs (pick the best matching slug for recommendedToolSlug; keep current tool if already optimal, or switch e.g. to pdf-ocr or ai-pdf-assistant if a scanned PDF needs OCR/AI first, or pdf-unlock if encrypted):
${validSlugsList}

Rules:
- summary: 1 concise sentence describing what was detected in the file(s).
- advice: 1-2 concrete sentences explaining the best setting or workflow step.
- recommendedToolSlug: MUST be an exact slug from the valid list above.
- compression: 'low' | 'medium' | 'high' | '' (only when relevant to PDF compression/size optimization)
- ocr_lang: 'ara+eng' | 'ara+eng+fra' | 'ara' | 'eng' | 'fra' | '' (prefer 'ara+eng' if Arabic or bilingual)
- dpi: 72, 150, 200, or 300 (0 if not applicable)
- quality: 40..100 (0 if not applicable)
- target_format: 'png' | 'jpg' | 'webp' | '' (only for image output tools)
- watermark_text: short watermark label if tool is pdf-watermark, else ''`;

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING },
            advice: { type: Type.STRING },
            recommendedToolSlug: { type: Type.STRING },
            compression: { type: Type.STRING },
            ocr_lang: { type: Type.STRING },
            dpi: { type: Type.INTEGER },
            quality: { type: Type.INTEGER },
            target_format: { type: Type.STRING },
            watermark_text: { type: Type.STRING },
          },
          required: ['summary', 'advice', 'recommendedToolSlug'],
        },
      },
    });

    const raw = (response.text || '').trim();
    if (!raw) {
      throw new ClientError(502, isAr ? 'لم يُرجع الذكاء الاصطناعي نتيجة.' : 'AI advisor returned an empty response.');
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const rawSlug = String(parsed.recommendedToolSlug || '').trim();
    const matchedTool =
      CATALOG.find((t) => t.slug === rawSlug) ||
      currentTool ||
      CATALOG.find((t) => t.slug === 'pdf-compress')!;

    const compRaw = String(parsed.compression || '').toLowerCase();
    const ocrRaw = String(parsed.ocr_lang || '').toLowerCase();
    const fmtRaw = String(parsed.target_format || '').toLowerCase();
    const dpiNum = Number(parsed.dpi) || 0;
    const qualNum = Number(parsed.quality) || 0;
    const wmText = String(parsed.watermark_text || '').trim().slice(0, 60);

    return {
      summary:
        String(parsed.summary || '').trim().slice(0, 260) ||
        (isAr ? 'تم فحص الملف بنجاح.' : 'File inspected successfully.'),
      advice:
        String(parsed.advice || '').trim().slice(0, 360) ||
        (isAr ? 'الإعدادات الحالية مناسبة للبدء.' : 'Current settings are ready to process.'),
      recommendedToolSlug: matchedTool.slug,
      recommendedToolLabel: isAr ? matchedTool.ar : matchedTool.title,
      suggestedPreset: {
        ...(VALID_COMPRESSIONS.has(compRaw) ? { compression: compRaw as 'low' | 'medium' | 'high' } : {}),
        ...(VALID_OCR_LANGS.has(ocrRaw) ? { ocr_lang: ocrRaw as 'ara+eng' | 'ara+eng+fra' | 'ara' | 'eng' | 'fra' } : {}),
        ...(dpiNum >= 72 && dpiNum <= 300 ? { dpi: dpiNum <= 100 ? 72 : dpiNum <= 175 ? 150 : dpiNum <= 250 ? 200 : 300 } : {}),
        ...(qualNum >= 40 && qualNum <= 100 ? { quality: Math.round(qualNum) } : {}),
        ...(VALID_IMG_FORMATS.has(fmtRaw) ? { target_format: fmtRaw as 'png' | 'jpg' | 'webp' } : {}),
        ...(wmText && matchedTool.slug === 'pdf-watermark' ? { watermark_text: wmText } : {}),
      },
      isScannedPdf,
      hasArabic,
      pageCount,
    };
  } catch (err) {
    if (err instanceof ClientError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    const lower = msg.toLowerCase();
    if (lower.includes('api_key') || lower.includes('permission_denied') || lower.includes('403')) {
      throw new ClientError(
        503,
        isAr
          ? 'مفتاح GEMINI_API_KEY غير صالح أو غير مصرح به. يرجى التحقق منه في Settings > Secrets.'
          : 'AI API key is invalid or unauthorized. Please check GEMINI_API_KEY in Settings > Secrets.'
      );
    }
    if (lower.includes('resource_exhausted') || lower.includes('429')) {
      throw new ClientError(429, isAr ? 'تم تجاوز حد الطلبات مؤقتاً. حاول بعد لحظات.' : 'AI rate limit reached. Please wait a moment and try again.');
    }
    throw new ClientError(502, isAr ? 'تعذر إكمال الفحص الذكي للملف.' : 'AI file analysis failed due to an upstream model error.');
  }
}

