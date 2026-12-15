import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  ArrowUpRight,
  Check,
  Copy,
  Loader2,
  MessageSquare,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { streamChatWithAi, type Tool } from './api';
import { cx, toast } from './ui';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  isError?: boolean;
}

interface ChatAssistantProps {
  lang: 'en' | 'ar';
  tools: Tool[];
  activeTool?: Tool | null;
  onOpenTool: (slug: string) => void;
}

const TOOL_PATH_RE = /(\/tools\/[a-z0-9-]+(?:\/[a-z0-9-]+)?)/gi;

export function ChatAssistant({ lang, tools, activeTool, onOpenTool }: ChatAssistantProps) {
  const isAr = lang === 'ar';
  const [open, setOpen] = useState(false);
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const toolBySlug = useMemo(() => {
    const map = new Map<string, Tool>();
    for (const t of tools) map.set(t.slug.toLowerCase(), t);
    return map;
  }, [tools]);

  const starters = useMemo(() => {
    if (isAr) {
      return [
        ...(activeTool ? [`كيف أستخدم أداة ${activeTool.ar}؟`] : []),
        'ما أفضل أداة لضغط ملف PDF مع الحفاظ على الجودة؟',
        'كيف أحسّن جودة صورة ضبابية أو أعدّلها؟',
        'ساعدني في تلخيص أو إعادة صياغة نص احترافي',
      ].slice(0, 4);
    }
    return [
      ...(activeTool ? [`How do I use ${activeTool.title}?`] : []),
      'Which tool compresses a PDF without losing clarity?',
      'How can I enhance a blurry photo or edit it?',
      'Help me draft or polish a short professional email',
    ].slice(0, 4);
  }, [isAr, activeTool]);

  useEffect(() => {
    if (!open) return;
    const el = listRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, open, streaming]);

  useEffect(() => {
    if (open) {
      const id = window.setTimeout(() => inputRef.current?.focus(), 60);
      return () => window.clearTimeout(id);
    }
  }, [open]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleOpenTool = (slug: string) => {
    onOpenTool(slug);
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setOpen(false);
    }
  };

  const renderMessageContent = (text: string): ReactNode[] => {
    const parts = text.split(TOOL_PATH_RE);
    return parts.map((part, idx) => {
      const m = part.match(/^\/tools\/([a-z0-9-]+)$/i);
      if (m) {
        const slug = m[1].toLowerCase();
        const found = toolBySlug.get(slug);
        if (found) {
          return (
            <button
              key={`${slug}-${idx}`}
              type="button"
              onClick={() => handleOpenTool(found.slug)}
              className="mx-0.5 inline-flex items-center gap-1 rounded border border-accent/40 bg-accent/10 px-1.5 py-0.5 text-xs font-medium text-accent transition hover:bg-accent/20"
            >
              <span>{isAr ? found.ar : found.title}</span>
              <ArrowUpRight size={12} />
            </button>
          );
        }
      }
      return <span key={idx}>{part}</span>;
    });
  };

  const sendMessage = async (rawText?: string) => {
    const text = (rawText ?? input).trim();
    if (!text || streaming) return;

    const userMsgId = `u-${Date.now()}`;
    const botMsgId = `a-${Date.now() + 1}`;

    setInput('');
    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: 'user', text },
      { id: botMsgId, role: 'assistant', text: '' },
    ]);
    setStreaming(true);

    const ctl = new AbortController();
    abortRef.current = ctl;

    try {
      const result = await streamChatWithAi({
        message: text,
        sessionId,
        uiLang: lang,
        currentTool: activeTool
          ? { slug: activeTool.slug, title: isAr ? activeTool.ar : activeTool.title }
          : undefined,
        signal: ctl.signal,
        onDelta: (delta) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === botMsgId ? { ...m, text: m.text + delta } : m))
          );
        },
      });
      if (result.sessionId) {
        setSessionId(result.sessionId);
      }
      setMessages((prev) =>
        prev.map((m) =>
          m.id === botMsgId && !m.text.trim()
            ? {
                ...m,
                text: isAr
                  ? 'لم يصل رد نصي من المساعد. حاول إعادة صياغة سؤالك.'
                  : 'No text reply was returned. Please try phrasing your question again.',
                isError: true,
              }
            : m
        )
      );
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setMessages((prev) =>
          prev.filter((m) => !(m.id === botMsgId && !m.text.trim()))
        );
      } else {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : isAr
              ? 'تعذر الاتصال بمساعد الدردشة.'
              : 'Could not reach the chat assistant.';
        setMessages((prev) =>
          prev.map((m) =>
            m.id === botMsgId
              ? {
                  ...m,
                  text: m.text.trim() ? `${m.text}\n\n[${msg}]` : msg,
                  isError: true,
                }
              : m
          )
        );
      }
    } finally {
      if (abortRef.current === ctl) {
        abortRef.current = null;
      }
      setStreaming(false);
    }
  };

  const handleReset = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
    setSessionId(undefined);
    setMessages([]);
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      toast(isAr ? 'تم نسخ الرد' : 'Reply copied');
      window.setTimeout(() => {
        setCopiedId((cur) => (cur === id ? null : cur));
      }, 1800);
    } catch {
      toast(isAr ? 'تعذر النسخ' : 'Copy failed', true);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessage();
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={isAr ? 'فتح مساعد الدردشة' : 'Open chat assistant'}
        className="fixed bottom-5 end-5 z-40 inline-flex items-center gap-2 rounded-full bg-accent px-4 py-2.5 text-sm font-medium text-white shadow-lg transition hover:opacity-95 active:scale-[.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <MessageSquare size={18} />
        <span>{isAr ? 'مساعد الدردشة' : 'Chat Assistant'}</span>
      </button>
    );
  }

  return (
    <section
      dir={isAr ? 'rtl' : 'ltr'}
      role="dialog"
      aria-label={isAr ? 'مساعد PDFGO الذكي' : 'PDFGO AI Chat'}
      className="fixed bottom-4 end-4 z-40 flex h-[min(78vh,560px)] w-[min(94vw,410px)] flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-2xl"
    >
      <header className="flex items-center justify-between gap-2 border-b border-line bg-bg/70 px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent/15 text-accent">
            <Sparkles size={16} />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">
              {isAr ? 'مساعد PDFGO الذكي' : 'PDFGO AI Assistant'}
            </h2>
            <p className="truncate text-[11px] text-muted">
              {activeTool
                ? isAr
                  ? `الأداة الحالية: ${activeTool.ar}`
                  : `Current tool: ${activeTool.title}`
                : isAr
                  ? 'اسأل عن الأدوات أو النصوص والملفات'
                  : 'Ask about tools, text, or workflows'}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={handleReset}
            title={isAr ? 'محادثة جديدة' : 'New chat'}
            aria-label={isAr ? 'محادثة جديدة' : 'New chat'}
            className="grid size-8 place-items-center rounded-md text-muted transition hover:bg-hover hover:text-fg"
          >
            <RotateCcw size={15} />
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            title={isAr ? 'إغلاق' : 'Close'}
            aria-label={isAr ? 'إغلاق مساعد الدردشة' : 'Close chat assistant'}
            className="grid size-8 place-items-center rounded-md text-muted transition hover:bg-hover hover:text-fg"
          >
            <X size={16} />
          </button>
        </div>
      </header>

      <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto px-3.5 py-3 text-sm">
        {messages.length === 0 ? (
          <div className="space-y-3 py-2">
            <div className="rounded-xl border border-line bg-bg/70 p-3 text-xs leading-relaxed text-muted">
              {isAr
                ? 'مرحباً! أنا مساعد PDFGO الذكي. يمكنني ترشيح الأداة المناسبة لملفك، شرح خطوات الاستخدام، أو مساعدتك في التلخيص والترجمة وصياغة النصوص.'
                : "Hi! I'm the PDFGO AI Assistant. I can recommend the right tool for your file, guide you step by step, or help summarize, translate, and draft text."}
            </div>
            <div className="space-y-1.5">
              <p className="px-0.5 text-[11px] font-medium text-muted">
                {isAr ? 'اقتراحات سريعة' : 'Quick prompts'}
              </p>
              <div className="flex flex-col gap-1.5">
                {starters.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void sendMessage(prompt)}
                    className="rounded-lg border border-line bg-bg px-3 py-2 text-start text-xs font-medium text-fg transition hover:border-accent/60 hover:bg-hover"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          messages.map((msg, idx) => {
            const isLast = idx === messages.length - 1;
            const isBotStreamingEmpty = streaming && isLast && msg.role === 'assistant' && !msg.text;
            return (
              <div
                key={msg.id}
                className={cx(
                  'flex flex-col gap-1',
                  msg.role === 'user' ? 'items-end' : 'items-start'
                )}
              >
                <div
                  className={cx(
                    'max-w-[90%] rounded-2xl px-3.5 py-2 text-[13px] leading-relaxed whitespace-pre-wrap break-words',
                    msg.role === 'user'
                      ? 'rounded-ee-sm bg-accent text-white'
                      : msg.isError
                        ? 'rounded-es-sm border border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300'
                        : 'rounded-es-sm border border-line bg-bg text-fg'
                  )}
                >
                  {isBotStreamingEmpty ? (
                    <span className="inline-flex items-center gap-2 text-xs text-muted">
                      <Loader2 size={14} className="animate-spin" />
                      {isAr ? 'جاري التفكير...' : 'Thinking...'}
                    </span>
                  ) : msg.role === 'assistant' && !msg.isError ? (
                    renderMessageContent(msg.text)
                  ) : (
                    msg.text
                  )}
                </div>
                {msg.role === 'assistant' && !msg.isError && msg.text.trim() && (!streaming || !isLast) && (
                  <button
                    type="button"
                    onClick={() => void handleCopy(msg.id, msg.text)}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] text-muted transition hover:text-fg"
                  >
                    {copiedId === msg.id ? <Check size={12} /> : <Copy size={12} />}
                    <span>{copiedId === msg.id ? (isAr ? 'تم النسخ' : 'Copied') : isAr ? 'نسخ' : 'Copy'}</span>
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage();
        }}
        className="border-t border-line bg-surface p-2.5"
      >
        <div className="flex items-end gap-2 rounded-lg border border-line bg-bg px-2.5 py-1.5 focus-within:border-accent">
          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              isAr
                ? 'اكتب رسالتك هنا...'
                : 'Type your message...'
            }
            aria-label={isAr ? 'رسالتك لمساعد الدردشة' : 'Message for chat assistant'}
            className="max-h-28 min-h-[34px] flex-1 resize-none bg-transparent py-1.5 text-sm text-fg placeholder:text-muted focus:outline-none"
          />
          {streaming ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              title={isAr ? 'إيقاف' : 'Stop'}
              aria-label={isAr ? 'إيقاف الرد' : 'Stop response'}
              className="grid size-8 shrink-0 place-items-center rounded-md border border-line text-fg transition hover:bg-hover"
            >
              <Square size={14} />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              title={isAr ? 'إرسال' : 'Send'}
              aria-label={isAr ? 'إرسال' : 'Send'}
              className="grid size-8 shrink-0 place-items-center rounded-md bg-accent text-white transition hover:opacity-90 disabled:pointer-events-none disabled:opacity-40"
            >
              <Send size={14} className="rtl:-scale-x-100" />
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
