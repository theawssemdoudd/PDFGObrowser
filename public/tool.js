// Shared behaviour for every /tools/<slug>/ page.
// Each page defines: SLUG (string) and TOOL ({slug,title,ar,subtitle,ar_subtitle}).
(function () {
  const $ = (s) => document.querySelector(s);
  let lang = localStorage.getItem('pdfgo_lang') || 'en';
  let chosenFiles = [];
  let resultUrl = null;

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  function tname() { return lang === 'ar' ? TOOL.ar : TOOL.title; }

  function setStatus(msg, state) {
    const el = $('#status');
    el.className = state ? 'status ' + state : 'status';
    el.textContent = msg;
  }

  function updateFiles(files) {
    chosenFiles = Array.from(files || []);
    $('#filelist').innerHTML = chosenFiles
      .map((f) => `<div class="fileitem"><span>✓ ${esc(f.name)}</span><span class="filesize">${(f.size / 1024 / 1024).toFixed(2)} MB</span></div>`)
      .join('');
    const tooBig = chosenFiles.some((f) => f.size > 100 * 1024 * 1024);
    $('#convert').disabled = !chosenFiles.length || tooBig;
    if (tooBig) {
      setStatus(lang === 'ar' ? 'أحد الملفات يتجاوز حد 100 ميغابايت.' : 'A file exceeds the 100 MB limit.', 'error');
    } else {
      setStatus('', '');
    }
  }

  $('#drop').onclick = () => $('#files').click();
  $('#files').onchange = (e) => updateFiles(e.target.files);
  $('#drop').ondragover = (e) => { e.preventDefault(); $('#drop').classList.add('over'); };
  $('#drop').ondragleave = () => $('#drop').classList.remove('over');
  $('#drop').ondrop = (e) => { e.preventDefault(); $('#drop').classList.remove('over'); updateFiles(e.dataTransfer.files); };

  $('#convert').onclick = async () => {
    if (!chosenFiles.length) return;
    const fd = new FormData();
    fd.append('slug', SLUG);
    chosenFiles.forEach((f) => fd.append('files', f));
    ['ranges', 'compression', 'quality', 'dpi', 'ocr_lang'].forEach((k) => {
      const el = document.getElementById(k);
      if (el) fd.append(k, el.value);
    });
    $('#convert').disabled = true;
    setStatus(lang === 'ar' ? 'جارٍ معالجة الملفات...' : 'Processing your files…', 'loading');
    $('#result').style.display = 'none';
    try {
      const r = await fetch('/api/convert', { method: 'POST', body: fd });
      if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.detail || 'Conversion failed'); }
      const blob = await r.blob();
      if (resultUrl) URL.revokeObjectURL(resultUrl);
      resultUrl = URL.createObjectURL(blob);
      const disp = r.headers.get('content-disposition') || '';
      const fname = decodeURIComponent(
        (disp.match(/filename\*=UTF-8''([^;]+)/i) || [])[1] ||
        (disp.match(/filename="?([^";]+)/i) || [])[1] || 'pdfgo_result'
      );
      const sizeKb = (blob.size / 1024).toFixed(1);
      const metaEl = $('#result-meta');
      if (metaEl) metaEl.textContent = `${fname} · ${sizeKb} KB`;
      $('#download').href = resultUrl;
      $('#download').download = fname;
      $('#download').textContent = (lang === 'ar' ? 'تحميل الملف' : 'Download file') + ' ↓';
      $('#result').style.display = 'block';
      setStatus(lang === 'ar' ? 'اكتمل التحويل بنجاح' : 'Conversion completed successfully', 'success');
      saveHistory(fname);
    } catch (e) {
      setStatus(e.message, 'error');
      toast(e.message);
    } finally {
      $('#convert').disabled = !chosenFiles.length;
    }
  };

  function saveHistory(name) {
    const h = JSON.parse(localStorage.getItem('pdfgo_history') || '[]');
    h.unshift({ tool: tname(), file: name, date: new Date().toLocaleString() });
    localStorage.setItem('pdfgo_history', JSON.stringify(h.slice(0, 8)));
    renderHistory();
  }

  function renderHistory() {
    const h = JSON.parse(localStorage.getItem('pdfgo_history') || '[]');
    $('#historylist').className = h.length ? '' : 'empty';
    $('#historylist').innerHTML = h.length
      ? h.map((x) => `<div class="historyitem"><b>${esc(x.tool)}</b><br>${esc(x.file)}<span class="historydate">${esc(x.date)}</span></div>`).join('')
      : (lang === 'ar' ? 'لا توجد تحويلات بعد' : 'No conversions yet');
  }

  function toast(s) {
    $('#toast').textContent = s;
    $('#toast').style.display = 'block';
    setTimeout(() => { $('#toast').style.display = 'none'; }, 3000);
  }

  function setLang(l) {
    lang = l;
    localStorage.setItem('pdfgo_lang', l);
    document.body.classList.toggle('ar', l === 'ar');
    document.documentElement.lang = l;
    $('#lang').textContent = l === 'ar' ? 'English' : 'العربية';
    document.querySelectorAll('[data-en]').forEach((el) => { el.innerHTML = el.dataset[l]; });
    renderHistory();
  }

  $('#lang').onclick = () => setLang(lang === 'en' ? 'ar' : 'en');
  if (lang === 'ar') setLang('ar'); else renderHistory();
})();
