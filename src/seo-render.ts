import { CATALOG } from './catalog.js';
import { getStaticPageSeo, getToolSeo, type SeoLang } from './seo-content.js';
import type { ToolSpec } from './types.js';

export type SeoPageKind = 'home' | 'tools' | 'tool' | 'privacy' | 'terms' | 'files' | 'settings' | 'notFound';

export interface ParsedSeoRoute {
  page: SeoPageKind;
  lang: SeoLang;
  spec?: ToolSpec;
  indexable: boolean;
}

const GROUP_LABELS: Record<SeoLang, Record<ToolSpec['group'], string>> = {
  en: {
    pdf_studio: 'PDF Studio',
    ai_tools: 'AI PDF Assistant',
    pdf_tools: 'PDF Core Tools',
    to_pdf: 'Convert to PDF',
    from_pdf: 'Convert from PDF',
    images: 'Image Converters',
  },
  ar: {
    pdf_studio: 'استوديو PDF',
    ai_tools: 'الذكاء الاصطناعي',
    pdf_tools: 'أدوات PDF الأساسية',
    to_pdf: 'التحويل إلى PDF',
    from_pdf: 'التحويل من PDF',
    images: 'محولات الصور',
  },
};

export function resolveSeoBaseUrl(requestBase?: string): string {
  const configured = process.env.APP_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  const vercelProd = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercelProd) {
    const withProto = vercelProd.startsWith('http') ? vercelProd : `https://${vercelProd}`;
    return withProto.replace(/\/+$/, '');
  }
  const vercelUrl = process.env.VERCEL_URL?.trim();
  if (vercelUrl) {
    const withProto = vercelUrl.startsWith('http') ? vercelUrl : `https://${vercelUrl}`;
    return withProto.replace(/\/+$/, '');
  }
  if (requestBase) return requestBase.replace(/\/+$/, '');
  return 'https://pdfgo.app';
}

function escHtml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escJsonLd(obj: unknown): string {
  return JSON.stringify(obj).replace(/</g, '\\u003c');
}

export function normalizePathname(rawPathname: string): string {
  const clean = (rawPathname || '/').split('?')[0].split('#')[0];
  if (clean.length > 1 && clean.endsWith('/')) return clean.slice(0, -1);
  return clean || '/';
}

export function parseSeoRoute(rawPathname: string): ParsedSeoRoute {
  const pathname = normalizePathname(rawPathname);
  const isAr = pathname === '/ar' || pathname.startsWith('/ar/');
  const lang: SeoLang = isAr ? 'ar' : 'en';
  const stripped = isAr ? (pathname === '/ar' ? '/' : pathname.slice(3)) : pathname;

  if (stripped === '/') return { page: 'home', lang, indexable: true };
  if (stripped === '/tools') return { page: 'tools', lang, indexable: true };
  if (stripped === '/privacy') return { page: 'privacy', lang, indexable: true };
  if (stripped === '/terms') return { page: 'terms', lang, indexable: true };
  if (stripped === '/files') return { page: 'files', lang, indexable: false };
  if (stripped === '/settings') return { page: 'settings', lang, indexable: false };

  const match = stripped.match(/^\/tools\/([^/]+)$/);
  if (match?.[1]) {
    const spec = CATALOG.find((t) => t.slug === match[1]);
    if (spec) return { page: 'tool', lang, spec, indexable: true };
  }

  return { page: 'notFound', lang, indexable: false };
}

export function seoPathFor(page: Exclude<SeoPageKind, 'notFound'>, lang: SeoLang, slug?: string): string {
  const prefix = lang === 'ar' ? '/ar' : '';
  switch (page) {
    case 'home':
      return prefix || '/';
    case 'tools':
      return `${prefix}/tools`;
    case 'tool':
      return `${prefix}/tools/${slug || ''}`;
    case 'privacy':
      return `${prefix}/privacy`;
    case 'terms':
      return `${prefix}/terms`;
    case 'files':
      return `${prefix}/files`;
    case 'settings':
      return `${prefix}/settings`;
  }
}

function renderToolDirectoryHtml(lang: SeoLang): string {
  const groups: ToolSpec['group'][] = ['pdf_studio', 'ai_tools', 'pdf_tools', 'to_pdf', 'from_pdf', 'images'];
  return groups
    .map((group) => {
      const items = CATALOG.filter((t) => t.group === group);
      if (!items.length) return '';
      const heading = GROUP_LABELS[lang][group];
      const links = items
        .map((t) => {
          const href = seoPathFor('tool', lang, t.slug);
          const name = lang === 'ar' ? t.ar : t.title;
          const desc = lang === 'ar' ? t.ar_subtitle || t.subtitle : t.subtitle;
          return `<li style="margin:6px 0"><a href="${escHtml(href)}"><strong>${escHtml(name)}</strong></a> — <span>${escHtml(desc)}</span></li>`;
        })
        .join('');
      return `<section style="margin-top:20px"><h2>${escHtml(heading)}</h2><ul>${links}</ul></section>`;
    })
    .join('');
}

function renderCrawlerRootHtml(parsed: ParsedSeoRoute): string {
  const { page, lang, spec } = parsed;
  const isAr = lang === 'ar';
  const dir = isAr ? 'rtl' : 'ltr';
  const homeHref = seoPathFor('home', lang);
  const toolsHref = seoPathFor('tools', lang);
  const altLang: SeoLang = isAr ? 'en' : 'ar';
  const altHref =
    page === 'notFound'
      ? seoPathFor('home', altLang)
      : seoPathFor(page, altLang, spec?.slug);

  const nav = `<header style="max-width:960px;margin:0 auto;padding:16px 20px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #e7e5e4">
    <a href="${escHtml(homeHref)}" style="font-weight:700;font-size:18px;text-decoration:none;color:#1c1917">PDF<span style="color:#4f46e5">GO</span></a>
    <nav style="display:flex;gap:16px;font-size:14px">
      <a href="${escHtml(toolsHref)}">${isAr ? 'كل الأدوات' : 'All Tools'}</a>
      <a href="${escHtml(seoPathFor('privacy', lang))}">${isAr ? 'الخصوصية' : 'Privacy'}</a>
      <a href="${escHtml(seoPathFor('terms', lang))}">${isAr ? 'الشروط' : 'Terms'}</a>
      <a href="${escHtml(altHref)}">${isAr ? 'English' : 'العربية'}</a>
    </nav>
  </header>`;

  let body = '';
  if (page === 'tool' && spec) {
    const seo = getToolSeo(spec, lang);
    const related = CATALOG.filter((t) => t.group === spec.group && t.slug !== spec.slug).slice(0, 6);
    const stepsHtml = seo.steps.map((s) => `<li>${escHtml(s)}</li>`).join('');
    const faqsHtml = seo.faqs
      .map((f) => `<details style="margin:8px 0"><summary><strong>${escHtml(f.q)}</strong></summary><p>${escHtml(f.a)}</p></details>`)
      .join('');
    const relatedHtml = related
      .map((r) => `<li><a href="${escHtml(seoPathFor('tool', lang, r.slug))}">${escHtml(isAr ? r.ar : r.title)}</a></li>`)
      .join('');
    body = `<article>
      <p><a href="${escHtml(toolsHref)}">${isAr ? '← العودة إلى جميع الأدوات' : '← Back to all tools'}</a></p>
      <h1>${escHtml(seo.h1)}</h1>
      <p>${escHtml(seo.intro)}</p>
      <p><strong>${isAr ? 'الصيغ المدعومة:' : 'Supported formats:'}</strong> ${escHtml(spec.ext.map((e) => e.toUpperCase()).join(', '))} → ${escHtml(spec.out.toUpperCase())}</p>
      <section><h2>${isAr ? 'خطوات الاستخدام' : 'How to use'}</h2><ol>${stepsHtml}</ol></section>
      <section><h2>${isAr ? 'الأسئلة الشائعة' : 'FAQ'}</h2>${faqsHtml}</section>
      ${relatedHtml ? `<section><h2>${isAr ? 'أدوات ذات صلة' : 'Related tools'}</h2><ul>${relatedHtml}</ul></section>` : ''}
    </article>`;
  } else if (page === 'home' || page === 'tools') {
    const meta = getStaticPageSeo(page, lang, CATALOG.length);
    body = `<section>
      <h1>${escHtml(meta.h1)}</h1>
      <p>${escHtml(meta.intro)}</p>
      ${renderToolDirectoryHtml(lang)}
    </section>`;
  } else {
    const staticPage = page === 'tool' ? 'notFound' : page;
    const meta = getStaticPageSeo(staticPage, lang, CATALOG.length);
    body = `<section>
      <h1>${escHtml(meta.h1)}</h1>
      <p>${escHtml(meta.intro)}</p>
      <p><a href="${escHtml(homeHref)}">${isAr ? 'العودة للرئيسية' : 'Back to home'}</a> · <a href="${escHtml(toolsHref)}">${isAr ? 'استعرض جميع الأدوات' : 'Browse all tools'}</a></p>
    </section>`;
  }

  return `<div dir="${dir}" lang="${lang}" style="font-family:system-ui,sans-serif;color:#1c1917;background:#fafaf9">
  ${nav}
  <main style="max-width:960px;margin:0 auto;padding:28px 20px">${body}</main>
</div>`;
}

export function renderSeoHtml(
  templateHtml: string,
  opts: { pathname: string; baseUrl: string }
): { html: string; statusCode: number; robots: string } {
  const parsed = parseSeoRoute(opts.pathname);
  const { page, lang, spec } = parsed;
  const baseUrl = opts.baseUrl.replace(/\/+$/, '');
  const ogImage = `${baseUrl}/og-image.png`;
  const dir = lang === 'ar' ? 'rtl' : 'ltr';

  let title = '';
  let description = '';
  let keywords: string[] = [];
  let robots: 'index,follow' | 'noindex,nofollow' = parsed.indexable ? 'index,follow' : 'noindex,nofollow';
  let canonicalUrl = `${baseUrl}${normalizePathname(opts.pathname)}`;
  let enUrl = canonicalUrl;
  let arUrl = canonicalUrl;

  if (page === 'tool' && spec) {
    const seo = getToolSeo(spec, lang);
    title = seo.title;
    description = seo.description;
    keywords = seo.keywords;
    enUrl = `${baseUrl}${seoPathFor('tool', 'en', spec.slug)}`;
    arUrl = `${baseUrl}${seoPathFor('tool', 'ar', spec.slug)}`;
    canonicalUrl = lang === 'ar' ? arUrl : enUrl;
  } else {
    const staticPage = page === 'tool' ? 'notFound' : page;
    const meta = getStaticPageSeo(staticPage, lang, CATALOG.length);
    title = meta.title;
    description = meta.description;
    keywords = meta.keywords;
    robots = meta.robots;
    if (staticPage !== 'notFound') {
      enUrl = `${baseUrl}${seoPathFor(staticPage, 'en')}`;
      arUrl = `${baseUrl}${seoPathFor(staticPage, 'ar')}`;
      canonicalUrl = lang === 'ar' ? arUrl : enUrl;
    }
  }

  const ldBlocks: unknown[] = [];
  if (page === 'home') {
    ldBlocks.push({
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'PDFGO',
      url: baseUrl,
      inLanguage: ['en', 'ar'],
      potentialAction: {
        '@type': 'SearchAction',
        target: `${baseUrl}/tools?q={search_term_string}`,
        'query-input': 'required name=search_term_string',
      },
    });
    ldBlocks.push({
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: 'PDFGO',
      url: baseUrl,
      logo: `${baseUrl}/pwa-512x512.png`,
    });
    ldBlocks.push({
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: 'PDFGO',
      url: canonicalUrl,
      applicationCategory: 'UtilitiesApplication',
      operatingSystem: 'All',
      description,
      inLanguage: lang,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    });
    ldBlocks.push({
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: lang === 'ar' ? 'أدوات PDFGO' : 'PDFGO Tools',
      numberOfItems: CATALOG.length,
      itemListElement: CATALOG.map((t, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: lang === 'ar' ? t.ar : t.title,
        url: `${baseUrl}${seoPathFor('tool', lang, t.slug)}`,
      })),
    });
  } else if (page === 'tools') {
    ldBlocks.push({
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: title,
      url: canonicalUrl,
      description,
      inLanguage: lang,
    });
    ldBlocks.push({
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      numberOfItems: CATALOG.length,
      itemListElement: CATALOG.map((t, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: lang === 'ar' ? t.ar : t.title,
        url: `${baseUrl}${seoPathFor('tool', lang, t.slug)}`,
      })),
    });
    ldBlocks.push({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'PDFGO', item: lang === 'ar' ? `${baseUrl}/ar` : `${baseUrl}/` },
        { '@type': 'ListItem', position: 2, name: lang === 'ar' ? 'الأدوات' : 'Tools', item: canonicalUrl },
      ],
    });
  } else if (page === 'tool' && spec) {
    const seo = getToolSeo(spec, lang);
    ldBlocks.push({
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: lang === 'ar' ? `${spec.ar} — PDFGO` : `${spec.title} — PDFGO`,
      applicationCategory: 'UtilitiesApplication',
      operatingSystem: 'All',
      description,
      url: canonicalUrl,
      inLanguage: lang,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    });
    ldBlocks.push({
      '@context': 'https://schema.org',
      '@type': 'HowTo',
      name: seo.h1,
      description: seo.description,
      step: seo.steps.map((text, idx) => ({
        '@type': 'HowToStep',
        position: idx + 1,
        text,
      })),
    });
    ldBlocks.push({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: seo.faqs.map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      })),
    });
    ldBlocks.push({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'PDFGO', item: lang === 'ar' ? `${baseUrl}/ar` : `${baseUrl}/` },
        {
          '@type': 'ListItem',
          position: 2,
          name: lang === 'ar' ? 'الأدوات' : 'Tools',
          item: `${baseUrl}${seoPathFor('tools', lang)}`,
        },
        { '@type': 'ListItem', position: 3, name: lang === 'ar' ? spec.ar : spec.title, item: canonicalUrl },
      ],
    });
  } else if (page === 'privacy' || page === 'terms') {
    ldBlocks.push({
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: title,
      url: canonicalUrl,
      description,
      inLanguage: lang,
    });
    ldBlocks.push({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'PDFGO', item: lang === 'ar' ? `${baseUrl}/ar` : `${baseUrl}/` },
        { '@type': 'ListItem', position: 2, name: title, item: canonicalUrl },
      ],
    });
  }

  const alternateLinks =
    page === 'notFound' || !parsed.indexable
      ? ''
      : [
          `<link rel="canonical" href="${escHtml(canonicalUrl)}" />`,
          `<link rel="alternate" hreflang="en" href="${escHtml(enUrl)}" />`,
          `<link rel="alternate" hreflang="ar" href="${escHtml(arUrl)}" />`,
          `<link rel="alternate" hreflang="x-default" href="${escHtml(enUrl)}" />`,
        ].join('\n    ');

  const ldScripts = ldBlocks
    .map((block) => `<script type="application/ld+json">${escJsonLd(block)}</script>`)
    .join('\n    ');

  const extraHead = [
    keywords.length ? `<meta name="keywords" content="${escHtml(keywords.join(', '))}" />` : '',
    `<meta property="og:url" content="${escHtml(canonicalUrl)}" />`,
    `<meta property="og:locale" content="${lang === 'ar' ? 'ar_AR' : 'en_US'}" />`,
    `<meta property="og:locale:alternate" content="${lang === 'ar' ? 'en_US' : 'ar_AR'}" />`,
    alternateLinks,
    ldScripts,
  ]
    .filter(Boolean)
    .join('\n    ');

  let html = templateHtml
    .replace(/<html\b[^>]*>/i, `<html lang="${lang}" dir="${dir}">`)
    .replace(/<script\s+type="application\/ld\+json"[\s\S]*?<\/script>/gi, '')
    .replace(/<link\s+rel="(?:canonical|alternate)"[^>]*>/gi, '')
    .replace(/<meta\s+(?:name|property)="(?:keywords|og:url|og:locale|og:locale:alternate)"[^>]*>/gi, '')
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escHtml(title)}</title>`)
    .replace(/<meta\s+name="description"[\s\S]*?\/?>/i, `<meta name="description" content="${escHtml(description)}" />`)
    .replace(/<meta\s+name="robots"[\s\S]*?\/?>/i, `<meta name="robots" content="${robots}" />`)
    .replace(/<meta\s+property="og:title"[\s\S]*?\/?>/i, `<meta property="og:title" content="${escHtml(title)}" />`)
    .replace(
      /<meta\s+property="og:description"[\s\S]*?\/?>/i,
      `<meta property="og:description" content="${escHtml(description)}" />`
    )
    .replace(/<meta\s+property="og:image"[\s\S]*?\/?>/i, `<meta property="og:image" content="${escHtml(ogImage)}" />`)
    .replace(/<meta\s+name="twitter:title"[\s\S]*?\/?>/i, `<meta name="twitter:title" content="${escHtml(title)}" />`)
    .replace(
      /<meta\s+name="twitter:description"[\s\S]*?\/?>/i,
      `<meta name="twitter:description" content="${escHtml(description)}" />`
    )
    .replace(/<meta\s+name="twitter:image"[\s\S]*?\/?>/i, `<meta name="twitter:image" content="${escHtml(ogImage)}" />`)
    .replace(/<\/head>/i, `    ${extraHead}\n  </head>`)
    .replace(
      /<div id="root">(?:<!--seo-root-start-->[\s\S]*?<!--seo-root-end-->)?<\/div>/i,
      `<div id="root"><!--seo-root-start-->${renderCrawlerRootHtml(parsed)}<!--seo-root-end--></div>`
    );

  if (!html.includes('<meta name="robots"')) {
    html = html.replace(/<\/head>/i, `    <meta name="robots" content="${robots}" />\n  </head>`);
  }

  return {
    html,
    statusCode: page === 'notFound' ? 404 : 200,
    robots,
  };
}

export function listIndexablePaths(): Array<{ path: string; enPath: string; arPath: string; priority: string }> {
  const items: Array<{ path: string; enPath: string; arPath: string; priority: string }> = [
    { path: '/', enPath: '/', arPath: '/ar', priority: '1.0' },
    { path: '/ar', enPath: '/', arPath: '/ar', priority: '1.0' },
    { path: '/tools', enPath: '/tools', arPath: '/ar/tools', priority: '0.9' },
    { path: '/ar/tools', enPath: '/tools', arPath: '/ar/tools', priority: '0.9' },
  ];

  for (const spec of CATALOG) {
    const enPath = seoPathFor('tool', 'en', spec.slug);
    const arPath = seoPathFor('tool', 'ar', spec.slug);
    items.push({ path: enPath, enPath, arPath, priority: '0.8' });
    items.push({ path: arPath, enPath, arPath, priority: '0.8' });
  }

  items.push({ path: '/privacy', enPath: '/privacy', arPath: '/ar/privacy', priority: '0.3' });
  items.push({ path: '/ar/privacy', enPath: '/privacy', arPath: '/ar/privacy', priority: '0.3' });
  items.push({ path: '/terms', enPath: '/terms', arPath: '/ar/terms', priority: '0.3' });
  items.push({ path: '/ar/terms', enPath: '/terms', arPath: '/ar/terms', priority: '0.3' });

  return items;
}

export function buildSitemapXml(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  const entries = listIndexablePaths()
    .map(
      (item) => `  <url>
    <loc>${escHtml(`${base}${item.path}`)}</loc>
    <xhtml:link rel="alternate" hreflang="en" href="${escHtml(`${base}${item.enPath}`)}" />
    <xhtml:link rel="alternate" hreflang="ar" href="${escHtml(`${base}${item.arPath}`)}" />
    <xhtml:link rel="alternate" hreflang="x-default" href="${escHtml(`${base}${item.enPath}`)}" />
    <changefreq>weekly</changefreq>
    <priority>${item.priority}</priority>
  </url>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml">
${entries}
</urlset>
`;
}

export function buildRobotsTxt(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    'Disallow: /files',
    'Disallow: /settings',
    'Disallow: /ar/files',
    'Disallow: /ar/settings',
    `Sitemap: ${base}/sitemap.xml`,
    '',
  ].join('\n');
}

export function buildLlmsTxt(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  const lines: string[] = [
    '# PDFGO',
    '',
    '> Bilingual (English & Arabic RTL) PDF Studio, Office converter, image converter, and AI PDF assistant with 52 free online tools.',
    '',
    `- English Home: ${base}/`,
    `- Arabic Home: ${base}/ar`,
    `- All Tools (EN): ${base}/tools`,
    `- All Tools (AR): ${base}/ar/tools`,
    `- Sitemap: ${base}/sitemap.xml`,
    `- API Docs: ${base}/docs`,
    '',
    `## Tools (${CATALOG.length})`,
    '',
  ];

  for (const t of CATALOG) {
    lines.push(
      `- [${t.title} / ${t.ar}](${base}${seoPathFor('tool', 'en', t.slug)}) ([AR](${base}${seoPathFor('tool', 'ar', t.slug)})): ${t.subtitle}`
    );
  }
  lines.push('');
  return lines.join('\n');
}
