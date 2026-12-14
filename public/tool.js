// Shared behaviour for every /tools/<slug>/ page.
// Each page defines: SLUG (string) and TOOL ({slug,title,ar,subtitle,ar_subtitle,ext,multiple,min}).
(function () {
  const S = window.PDFGO_STUDIO;
  const $ = (s) => document.querySelector(s);
  let lang = localStorage.getItem('pdfgo_lang') || 'en';
  let chosenFiles = [];
  let resultUrl = null;

  function tname() { return lang === 'ar' ? TOOL.ar : TOOL.title; }

  function setStatus(msg, state, actionCode) {
    const el = $('#status');
    el.className = state ? 'status ' + state : 'status';
    el.textContent = msg;
    if (state === 'error' && (actionCode === 'AUTH_REQUIRED' || actionCode === 'PREMIUM_REQUIRED')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'status-cta';
      btn.textContent = actionCode === 'AUTH_REQUIRED'
        ? (lang === 'ar' ? 'تسجيل الدخول مجانًا' : 'Sign in free')
        : (lang === 'ar' ? 'الترقية إلى المميزة' : 'Upgrade to Premium');
      btn.onclick = () => {
        if (!window.PDFGO_AUTH) return;
        if (actionCode === 'AUTH_REQUIRED') window.PDFGO_AUTH.openAuthModal('login');
        else window.PDFGO_AUTH.openUpgradeModal();
      };
      el.appendChild(btn);
    }
  }

  function toast(s) {
    const el = $('#toast');
    el.textContent = s;
    el.style.display = 'block';
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.style.display = 'none'; }, 3400);
  }

  function updateDropSub() {
    const policy = S.getActivePolicy();
    const sub = $('#drop-sub');
    if (!sub) return;
    const exts = (TOOL.ext || []).map((e) => e.toUpperCase()).join(' / ');
    sub.textContent = lang === 'ar'
      ? `الصيغ المقبولة: ${exts} · حتى ${policy.maxFileMb} ميغابايت`
      : `Accepted: ${exts} · max ${policy.maxFileMb} MB`;
  }

  function refreshFilesUi() {
    const listEl = $('#filelist');
    listEl.innerHTML = chosenFiles.map((f, idx) => `
      <div class="fileitem">
        <div class="fileinfo">
          <span class="filename" title="${S.esc(f.name)}">${S.esc(f.name)}</span>
          <span class="filesize">${S.esc(S.formatBytes(f.size))}</span>
        </div>
        <button class="fileremove" type="button" data-remove="${idx}" aria-label="${lang === 'ar' ? 'إزالة الملف' : 'Remove file'}">×</button>
      </div>`).join('');

    listEl.querySelectorAll('[data-remove]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        chosenFiles.splice(Number(btn.dataset.remove), 1);
        $('#files').value = '';
        refreshFilesUi();
      };
    });

    const check = S.validateFilesForTool(TOOL, chosenFiles, lang);
    $('#convert').disabled = !check.ok;
    if (check.error) {
      setStatus(check.error, 'error', check.code);
    } else {
      setStatus('', '');
    }
  }

  function addFiles(files) {
    const arr = Array.from(files || []);
    if (!arr.length) return;
    const multiple = Boolean(TOOL.multiple) || (TOOL.min || 1) > 1;
    chosenFiles = multiple ? chosenFiles.concat(arr) : [arr[0]];
    refreshFilesUi();
  }

  const dropEl = $('#drop');
  dropEl.onclick = () => $('#files').click();
  dropEl.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      $('#files').click();
    }
  };
  $('#files').onchange = (e) => {
    addFiles(e.target.files);
    e.target.value = '';
  };
  dropEl.ondragover = (e) => { e.preventDefault(); dropEl.classList.add('over'); };
  dropEl.ondragleave = () => dropEl.classList.remove('over');
  dropEl.ondrop = (e) => {
    e.preventDefault();
    dropEl.classList.remove('over');
    addFiles(e.dataTransfer.files);
  };

  $('#convert').onclick = async () => {
    const check = S.validateFilesForTool(TOOL, chosenFiles, lang);
    if (!check.ok) {
      if (check.error) setStatus(check.error, 'error', check.code);
      return;
    }

    const fd = new FormData();
    fd.append('slug', SLUG);
    chosenFiles.forEach((f) => fd.append('files', f));
    ['ranges', 'compression', 'quality', 'dpi', 'ocr_lang'].forEach((k) => {
      const el = document.getElementById(k);
      if (el) fd.append(k, el.value);
    });

    $('#convert').disabled = true;
    const prog = $('#progress');
    if (prog) prog.classList.add('active');
    setStatus(lang === 'ar' ? 'جارٍ معالجة الملفات...' : 'Processing your files…', 'loading');
    $('#result').style.display = 'none';

    try {
      const headers = window.PDFGO_AUTH ? await window.PDFGO_AUTH.getAuthHeaders() : {};
      const r = await fetch('/api/convert', { method: 'POST', headers, body: fd });
      if (!r.ok) {
        const e = await r.json().catch(() => ({}));
        const err = new Error(e.detail || (lang === 'ar' ? 'فشل التحويل' : 'Conversion failed'));
        err.code = e.code;
        throw err;
      }
      const blob = await r.blob();
      if (resultUrl) URL.revokeObjectURL(resultUrl);
      resultUrl = URL.createObjectURL(blob);
      const disp = r.headers.get('content-disposition') || '';
      const fname = decodeURIComponent(
        (disp.match(/filename\*=UTF-8''([^;]+)/i) || [])[1] ||
        (disp.match(/filename="?([^";]+)/i) || [])[1] || 'pdfgo_result'
      );
      const metaEl = $('#result-meta');
      if (metaEl) metaEl.textContent = `${fname} · ${S.formatBytes(blob.size)}`;
      $('#download').href = resultUrl;
      $('#download').download = fname;
      $('#download').textContent = (lang === 'ar' ? 'تحميل الملف' : 'Download file') + ' ↓';
      $('#result').style.display = 'block';
      setStatus(lang === 'ar' ? 'اكتمل التحويل بنجاح' : 'Conversion completed successfully', 'success');
      saveHistory(fname, blob.size);
    } catch (e) {
      setStatus(e.message, 'error', e.code);
      toast(e.message);
    } finally {
      if (prog) prog.classList.remove('active');
      const recheck = S.validateFilesForTool(TOOL, chosenFiles, lang);
      $('#convert').disabled = !recheck.ok;
    }
  };

  function saveHistory(name, sizeBytes) {
    const authState = window.PDFGO_AUTH?.getState();
    if (authState?.user && window.PDFGO_AUTH?.recordConversion) {
      window.PDFGO_AUTH.recordConversion(SLUG, tname(), name, sizeBytes).catch(() => {});
      return;
    }
    const h = JSON.parse(localStorage.getItem('pdfgo_history') || '[]');
    h.unshift({ tool: tname(), file: name, date: new Date().toLocaleString() });
    localStorage.setItem('pdfgo_history', JSON.stringify(h.slice(0, 8)));
    renderHistory();
  }

  function renderHistory() {
    const authState = window.PDFGO_AUTH?.getState();
    let h = [];
    if (authState?.user) {
      h = (authState.cloudHistory || []).map((x) => ({
        tool: x.toolName || x.toolSlug,
        file: x.fileName,
        date: x.createdAt?.toDate ? x.createdAt.toDate().toLocaleString() : '',
      }));
    } else {
      h = JSON.parse(localStorage.getItem('pdfgo_history') || '[]');
    }
    const clearBtn = $('#clear-history');
    if (clearBtn) clearBtn.style.display = h.length ? 'inline' : 'none';
    $('#historylist').className = h.length ? '' : 'empty';
    $('#historylist').innerHTML = h.length
      ? h.map((x) => `<div class="historyitem"><b>${S.esc(x.tool)}</b><br>${S.esc(x.file)}${x.date ? `<span class="historydate">${S.esc(x.date)}</span>` : ''}</div>`).join('')
      : (lang === 'ar' ? 'لا توجد تحويلات بعد' : 'No conversions yet');
  }

  const clearBtn = $('#clear-history');
  if (clearBtn) {
    clearBtn.onclick = () => {
      const authState = window.PDFGO_AUTH?.getState();
      if (authState?.user && window.PDFGO_AUTH?.clearCloudHistory) {
        window.PDFGO_AUTH.clearCloudHistory();
        return;
      }
      localStorage.removeItem('pdfgo_history');
      renderHistory();
    };
  }

  function localizeSelectOptions(l) {
    document.querySelectorAll('#options option[data-en]').forEach((opt) => {
      opt.textContent = opt.dataset[l] || opt.textContent;
    });
  }

  function setLang(l) {
    lang = l;
    localStorage.setItem('pdfgo_lang', l);
    document.body.classList.toggle('ar', l === 'ar');
    document.documentElement.lang = l;
    document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr';
    $('#lang').textContent = l === 'ar' ? 'English' : 'العربية';
    document.querySelectorAll('[data-en]').forEach((el) => {
      el.innerHTML = el.dataset[l];
    });
    localizeSelectOptions(l);
    if (window.PDFGO_AUTH) window.PDFGO_AUTH.setLang(l);
    updateDropSub();
    refreshFilesUi();
    renderHistory();
  }

  if (window.PDFGO_AUTH) {
    window.PDFGO_AUTH.onChange(() => {
      updateDropSub();
      refreshFilesUi();
      renderHistory();
    });
  }

  $('#lang').onclick = () => setLang(lang === 'en' ? 'ar' : 'en');
  if (lang === 'ar') setLang('ar');
  else {
    updateDropSub();
    refreshFilesUi();
    renderHistory();
  }
})();
