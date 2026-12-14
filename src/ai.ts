import { GoogleGenAI } from '@google/genai';
import { ClientError, extractPdfPagesText } from './converter.js';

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
