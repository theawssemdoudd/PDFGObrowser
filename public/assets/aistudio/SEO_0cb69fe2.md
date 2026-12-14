# PDFGO — دليل السيو (SEO)

## ما الذي تغيّر في الكود

| المشكلة قبل التعديل | الحل |
|---|---|
| الموقع SPA: الزاحف يرى `<div id="root"></div>` فارغًا (محركات غير جوجل لا تنفذ JS) | كل صفحة تُرسَل الآن بـ HTML حقيقي: عنوان فريد، وصف، H1، شرح، خطوات، أسئلة شائعة، روابط داخلية (`src/seo-render.ts`) |
| صفحات الأدوات تتشارك نفس المحتوى والعنوان | 52 أداة × لغتين = محتوى فريد لكل صفحة (`src/seo-content.ts`) مع كلمات مفتاحية عربية مثل «تحويل pdf الى word» و«دمج ملفات pdf» |
| العربية بدون روابط خاصة (`?lang=ar` + localStorage) | روابط مستقلة `/ar/...` مع hreflang متبادل + x-default |
| لا canonical للصفحة الرئيسية، لا og:image | canonical + hreflang + Open Graph + Twitter Cards + `og-image.png` |
| JSON-LD بسيط | WebSite, Organization, WebApplication, ItemList, SoftwareApp/HowTo/FAQPage/BreadcrumbList لكل أداة |
| `sitemap.xml`/`robots.txt` لا تعمل على Vercel (استضافة ثابتة) | تُولَّد أثناء البناء (`scripts/prerender.ts`) + نسخة ديناميكية على Render/Docker + `llms.txt` لمحركات الذكاء الاصطناعي |
| روابط الأدوات أزرار `<button>` لا يتبعها الزاحف | تحوّلت إلى `<a href>` حقيقية + دليل أدوات في الصفحة الرئيسية |
| `/files` و`/settings` قابلة للفهرسة | `noindex` + `Disallow` |
| 404 تُرجع الصفحة الرئيسية/نص | 404 حقيقية مع `noindex`، وإعادة توجيه 301 لإزالة `/` الأخيرة |
| خطوط Google تحجب العرض، بدون كاش للأصول | تحميل غير حاجب للخطوط + `Cache-Control` طويل للأصول |

## النشر (مهم)

1. اضبط `APP_URL=https://دومينك.com` كمتغير بيئة **وقت البناء ووقت التشغيل** (على Vercel يُلتقط الدومين تلقائيًا من `VERCEL_PROJECT_PRODUCTION_URL`).
2. `npm run build` ينتج 112 صفحة ثابتة + `sitemap.xml` + `robots.txt` + `llms.txt` داخل `web/dist`.
3. تأكد بعد النشر: `https://دومينك/sitemap.xml` و`/robots.txt` و`/ar/tools/pdf-merge`.

## بعد النشر (أنت فقط تستطيع فعلها)

- **Google Search Console**: أضف الدومين (DNS) → أرسل `sitemap.xml` → اطلب فهرسة الصفحة الرئيسية و`/ar`.
- **Bing Webmaster Tools** (يغذّي Bing وDuckDuckGo وYahoo وChatGPT Search): استورد الموقع من Search Console ثم أرسل الخريطة، وفعّل **IndexNow**.
- **Yandex Webmaster** و**Baidu Ziyuan** إن أردت أسواقهما.
- راقب **Core Web Vitals** في Search Console وPageSpeed Insights.

## الخطة لرفع الترتيب فعليًا

1. **محتوى**: مقالات دليلية عربية وإنجليزية (مثال: «كيف أضغط PDF دون فقدان الجودة؟»، «الفرق بين PDF وPDF/A»، «كيف أحوّل PDF ممسوح إلى Word بالعربية؟») مع روابط داخلية إلى الأدوات.
2. **روابط خارجية**: أدلة أدوات (Product Hunt، AlternativeTo، Toolify)، منتديات عربية، مدونات تقنية، GitHub README.
3. **تجربة المستخدم**: سرعة التحويل ونجاحه هي أقوى إشارة؛ ارفع معدل الإكمال وقلّل الأخطاء.
4. **تحذير مهم — الإعلانات**: الموقع يحمّل سكربتات إعلانية (`bauval.org`) وروابط مباشرة (`araplhn.org`). الإعلانات المنبثقة/إعادة التوجيه تُبطئ الصفحة وتضرّ بـ Core Web Vitals وقد تُصنَّف كتجربة سيئة أو مواد مضللة فتُعاقَب الصفحات في البحث. الأفضل استبدالها بإعلانات عرض عادية (AdSense) أو تقليلها كثيرًا.

> لا يمكن لأي أحد ضمان المركز الأول؛ هذه التعديلات تزيل العوائق التقنية وتضع الأساس، والنتيجة تعتمد على المنافسة والمحتوى والروابط والزمن (عادة 2–6 أشهر).
