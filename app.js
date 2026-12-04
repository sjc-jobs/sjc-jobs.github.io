(() => {
  'use strict';

  const CFG = window.APP_CONFIG || {};
  const API = String(CFG.API_URL || '').trim();
  const DEMO = !API;
  const OLD_DRAFT_KEY = 'seasonal-apply-draft-v1'; // مسودة من نسخة سابقة، تُحذف عند فتح الصفحة
  const LISTS = window.APP_LISTS || { NATIONALITIES: [], COUNTRIES: [], CITIES: [] };
  const MAX_OTHER_FILES = 4; // + السيرة الذاتية = 5 ملفات
  const MAX_FILE_BYTES = 2 * 1024 * 1024;
  const DOC = 'application/msword';
  const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png', DOC, DOCX];
  const CITY_OTHER = 'أخرى';
  const MAX_EXPERIENCES = 8;
  const MAX_LANGUAGES = 6;
  const MAX_LINKS = 5;
  const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

  // الحقل ← رقم الخطوة (لعرض أخطاء الخادم في مكانها)
  const FIELD_STEP = {
    photo: 0, fullName: 0, nationalId: 0, nationality: 0, gender: 0, birthDate: 0, city: 0, cityOther: 0,
    phone: 1, email: 1,
    educationLevel: 2, major: 2, institution: 2, gradYear: 2, gpa: 2,
    experiences: 3,
    position: 4, availableFrom: 4, shift: 4, transport: 4,
    cv: 5, attachments: 5, links: 5,
    consent: 6,
  };
  // حقول مخفية تعرض أخطاءها على عنصر ظاهر
  const PROXY = {
    nationality: '#nationalityInput', city: '#cityInput', birthDate: '#birthDateInput',
    availableFrom: '#availableFromInput', phone: '#phoneNumber', cv: '#cvInput',
  };
  // حقول تُمسح رسالة خطئها عند تعديل حقل آخر
  const ERROR_ALIAS = { phoneNumber: 'phone', phoneCode: 'phone' };

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  const form = $('#applyForm');
  const steps = $$('.step', form);
  const LAST = steps.length - 1;
  const expList = $('#experienceList');
  const langList = $('#languageList');
  const linkList = $('#linkList');
  let BASE_TITLE = document.title;

  const state = {
    step: 0,
    maxStep: 0,
    reviewed: false,
    photo: null,        // { dataUrl }
    cv: null,           // File: السيرة الذاتية (إجبارية)
    files: [],          // File[]: مرفقات أخرى
    dirty: false,
    sending: false,
    submitted: false,
    formToken: '',
    result: null,       // { id, token }
    failedFiles: [],
    submissionKey: (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
      : String(Date.now()) + Math.random().toString(16).slice(2),
  };

  const SMOOTH = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';

  /* ---------- أدوات ---------- */

  const toLatin = s => String(s == null ? '' : s)
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0));
  const arNum = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtSize = b => b < 1024 * 1024 ? arNum(Math.max(1, Math.round(b / 1024))) + ' ك.ب' : arNum((b / 1048576).toFixed(1)) + ' م.ب';
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const val = name => String((form.elements[name] && form.elements[name].value) || '').trim();
  const pad = n => String(n).padStart(2, '0');
  const isoDate = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const yearsAgo = y => { const d = new Date(); d.setFullYear(d.getFullYear() - y); return isoDate(d); };
  const TODAY = isoDate(new Date());
  const fmtDate = iso => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    return m ? (+m[3]) + ' ' + MONTHS[+m[2] - 1] + ' ' + m[1] : iso;
  };
  const fmtMonth = ym => {
    const m = /^(\d{4})-(\d{2})$/.exec(ym || '');
    return m ? MONTHS[+m[2] - 1] + ' ' + m[1] : esc(ym || '');
  };

  // يكمل الرابط بـ https:// إذا كُتب بدونها، ويرجع '' إذا لم يكن رابطاً صالحاً
  const normalizeUrl = raw => {
    let s = String(raw || '').trim();
    if (!s) return '';
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
    try {
      const u = new URL(s);
      return /^https?:$/.test(u.protocol) && u.hostname.includes('.') ? u.href : '';
    } catch (e) {
      return '';
    }
  };

  // رقم الهوية أو الإقامة أو الجواز: حروف إنجليزية كبيرة وأرقام فقط، حتى 10 خانات
  const cleanId = v => toLatin(v).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);

  // للبحث بالعربي: أ/إ/آ = ا، ة = ه، ى = ي، وبدون تشكيل
  const normSearch = s => toLatin(String(s || ''))
    .replace(/[ً-ْـ]/g, '')
    .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ').trim().toLowerCase();

  // الرقم الأخير في الهوية/الإقامة رقم تحقق (خوارزمية لون). نستخدمه للتنبيه فقط
  const idChecksumOk = id => {
    if (!/^[12]\d{9}$/.test(id)) return false;
    let sum = 0;
    for (let i = 0; i < 10; i++) {
      let d = +id[i];
      if (i % 2 === 0) { d *= 2; if (d > 9) d -= 9; }
      sum += d;
    }
    return sum % 10 === 0;
  };

  function fileType(file) {
    if (FILE_TYPES.includes(file.type)) return file.type;
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    return { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', doc: DOC, docx: DOCX }[ext] || '';
  }
  const fileBadge = f => { const t = fileType(f); return t === 'application/pdf' ? 'PDF' : t === DOC || t === DOCX ? 'DOC' : 'IMG'; };

  function readBase64(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
      fr.onerror = () => reject(fr.error);
      fr.readAsDataURL(file);
    });
  }

  function announce(text) {
    const a = $('#announcer');
    a.textContent = '';
    setTimeout(() => { a.textContent = text; }, 50);
  }

  /* ---------- القوائم ---------- */

  // يملأ القائمة ويرجع true إذا كانت القيمة المختارة سابقاً لم تعد موجودة
  function fillSelect(el, items, placeholder) {
    const current = el.value;
    el.innerHTML = '';
    const ph = document.createElement('option');
    ph.value = '';
    ph.textContent = placeholder;
    el.appendChild(ph);
    items.forEach(item => {
      const o = document.createElement('option');
      o.textContent = item;
      el.appendChild(o);
    });
    if (current && items.includes(current)) { el.value = current; return false; }
    return !!current;
  }

  function fillPositions(positions) {
    const lostPosition = fillSelect($('#position'), positions, 'اختر الوظيفة');
    if (lostPosition) $('#positionErr').textContent = 'الوظيفة التي اخترتها لم تعد متاحة، اختر وظيفة أخرى.';
  }

  /* ---------- قائمة اختيار مع بحث (الجنسية، المدينة، مفتاح الدولة) ---------- */

  let comboSeq = 0;
  function makeCombo(root, items, opts = {}) {
    const input = $('.combo-input', root);
    const hidden = $('input[type="hidden"]', root);
    const listId = 'combo' + (++comboSeq) + '-list';
    const list = document.createElement('ul');
    list.className = 'combo-list';
    list.id = listId;
    list.dir = 'rtl';
    list.setAttribute('role', 'listbox');
    list.hidden = true;
    root.appendChild(list);
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', listId);
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('spellcheck', 'false');
    items.forEach(it => { it.norm = normSearch(it.label + ' ' + (it.keys || '')); });

    let shown = [], active = -1, selected = null;
    const textOf = it => it ? (it.display || it.label) : '';

    function setActive(n, scroll = true) {
      active = n;
      $$('.combo-opt', list).forEach((li, i) => {
        li.classList.toggle('active', i === n);
        li.setAttribute('aria-selected', String(i === n));
      });
      const el = n >= 0 ? document.getElementById(listId + '-' + n) : null;
      if (el) {
        input.setAttribute('aria-activedescendant', el.id);
        if (scroll) el.scrollIntoView({ block: 'nearest' });
      } else {
        input.removeAttribute('aria-activedescendant');
      }
    }

    function render(filter) {
      const q = normSearch(filter);
      shown = q ? items.filter(it => it.norm.includes(q)) : items.slice();
      if (q) {
        const score = it => (it.value === q.replace(/^(\+|00)/, '') || normSearch(it.display) === q) ? 0
          : normSearch(it.label).startsWith(q) ? 1 : 2;
        shown = shown.map((it, i) => ({ it, i, s: score(it) })).sort((a, b) => a.s - b.s || a.i - b.i).map(x => x.it);
      }
      list.innerHTML = '';
      if (!shown.length) {
        const li = document.createElement('li');
        li.className = 'combo-empty';
        li.setAttribute('role', 'option');
        li.setAttribute('aria-disabled', 'true');
        li.textContent = 'لا توجد نتائج';
        list.appendChild(li);
      }
      shown.forEach((it, n) => {
        const li = document.createElement('li');
        li.id = listId + '-' + n;
        li.className = 'combo-opt' + (it === selected ? ' current' : '');
        li.setAttribute('role', 'option');
        li.innerHTML = opts.renderItem ? opts.renderItem(it) : esc(it.label);
        li.addEventListener('mousedown', ev => { ev.preventDefault(); pick(it); });
        list.appendChild(li);
      });
      const cur = q ? 0 : shown.indexOf(selected);
      setActive(shown.length ? Math.max(cur, 0) : -1);
    }

    function open(filter) {
      render(filter || '');
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      root.classList.add('open');
    }

    function close() {
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      root.classList.remove('open');
    }

    function pick(it, silent) {
      selected = it || null;
      hidden.value = it ? it.value : '';
      input.value = textOf(selected);
      close();
      if (silent) return;
      input.removeAttribute('aria-invalid');
      hidden.dispatchEvent(new Event('change', { bubbles: true }));
      if (opts.onPick) opts.onPick(selected);
    }

    list.addEventListener('mousedown', ev => ev.preventDefault()); // التمرير في القائمة لا يقفلها
    input.addEventListener('focus', () => input.select());
    input.addEventListener('click', () => { if (list.hidden) open(''); });
    input.addEventListener('input', () => open(input.value));
    input.addEventListener('keydown', ev => {
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        if (list.hidden) { open(''); return; }
        if (!shown.length) return;
        const d = ev.key === 'ArrowDown' ? 1 : -1;
        setActive((active + d + shown.length) % shown.length);
      } else if (ev.key === 'Enter') {
        if (!list.hidden) {
          ev.preventDefault();
          if (active >= 0 && shown[active]) pick(shown[active]);
        }
      } else if (ev.key === 'Escape') {
        if (!list.hidden) {
          ev.preventDefault();
          close();
          input.value = textOf(selected);
        }
      } else if (ev.key === 'Tab') {
        if (!list.hidden && input.value !== textOf(selected) && normSearch(input.value) && shown[active]) pick(shown[active]);
      }
    });
    // عند الخروج: نقبل فقط اختياراً من القائمة
    input.addEventListener('blur', () => {
      if (!list.hidden) close();
      const typed = normSearch(input.value);
      if (!typed) { if (selected) pick(null); return; }
      if (selected && typed === normSearch(textOf(selected))) { input.value = textOf(selected); return; }
      const exact = items.find(it => normSearch(it.label) === typed || normSearch(it.display) === typed);
      if (exact) pick(exact); else input.value = textOf(selected);
    });

    return {
      set(value) { pick(items.find(it => it.value === value) || null, true); },
      input,
    };
  }

  /* ---------- التقويم المنبثق ---------- */

  const DAY_NAMES = [['ح', 'الأحد'], ['ن', 'الإثنين'], ['ث', 'الثلاثاء'], ['ر', 'الأربعاء'], ['خ', 'الخميس'], ['ج', 'الجمعة'], ['س', 'السبت']];
  const datePop = $('#datePop');
  const dateGrid = $('#dateGrid');
  const dateMonth = $('#dateMonth');
  const dateYear = $('#dateYear');
  let dp = null; // الخانة المفتوحة حالياً
  dateMonth.innerHTML = MONTHS.map((m, i) => '<option value="' + i + '">' + m + '</option>').join('');

  const parseIso = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? { y: +m[1], m: +m[2] - 1, d: +m[3] } : null; };
  const isoOf = (y, m, d) => y + '-' + pad(m + 1) + '-' + pad(d);
  const monthKey = (y, m) => y * 12 + m;

  function makeDateField(name, getRange, defaultView) {
    const root = $('[data-date="' + name + '"]');
    const ctl = {
      btn: $('.date-btn', root),
      text: $('.date-text', root),
      hidden: $('input[type="hidden"]', root),
      getRange,
      defaultView,
    };
    ctl.set = iso => {
      ctl.hidden.value = iso || '';
      ctl.text.textContent = iso ? fmtDate(iso) : 'اختر التاريخ';
      ctl.btn.classList.toggle('empty', !iso);
    };
    ctl.btn.addEventListener('click', () => (dp === ctl ? closeDate(true) : openDate(ctl)));
    ctl.set('');
    return ctl;
  }

  function positionDate() {
    if (!dp) return;
    const sheet = window.matchMedia('(max-width: 559px)').matches;
    datePop.classList.toggle('sheet', sheet);
    $('#dateBackdrop').hidden = !sheet;
    if (sheet) { datePop.style.top = datePop.style.left = ''; return; }
    const r = dp.btn.getBoundingClientRect();
    const w = datePop.offsetWidth;
    let left = r.right - w; // محاذاة يمين الخانة (RTL)
    left = Math.max(8, Math.min(left, document.documentElement.clientWidth - w - 8));
    datePop.style.left = (left + window.scrollX) + 'px';
    datePop.style.top = (r.bottom + window.scrollY + 6) + 'px';
  }

  function focusDay() {
    const b = $('.date-day[tabindex="0"]', dateGrid);
    (b || dateMonth).focus();
  }

  function renderDate() {
    const { y, m } = dp.view;
    const { min, max } = dp.getRange();
    const sel = dp.hidden.value;
    dateMonth.value = String(m);
    dateYear.value = String(y);
    const first = new Date(y, m, 1).getDay();
    const days = new Date(y, m + 1, 0).getDate();
    let html = '<div role="row" class="date-row">' + DAY_NAMES.map(d =>
      '<div role="columnheader" class="date-dow"><abbr title="' + d[1] + '">' + d[0] + '</abbr></div>').join('') + '</div>';
    const cells = [];
    for (let i = 0; i < first; i++) cells.push('<div role="gridcell"></div>');
    for (let d = 1; d <= days; d++) {
      const iso = isoOf(y, m, d);
      const off = iso < min || iso > max;
      const cls = 'date-day' + (iso === sel ? ' sel' : '') + (iso === TODAY ? ' today' : '');
      cells.push('<div role="gridcell"' + (iso === sel ? ' aria-selected="true"' : '') + '>' +
        '<button type="button" class="' + cls + '" data-iso="' + iso + '" tabindex="-1" aria-label="' + fmtDate(iso) + '"' +
        (iso === TODAY ? ' aria-current="date"' : '') + (off ? ' disabled' : '') + '>' + d + '</button></div>');
    }
    while (cells.length % 7) cells.push('<div role="gridcell"></div>');
    for (let r = 0; r < cells.length; r += 7) html += '<div role="row" class="date-row">' + cells.slice(r, r + 7).join('') + '</div>';
    dateGrid.innerHTML = html;

    const lo = parseIso(min), hi = parseIso(max);
    $('#datePrev').disabled = monthKey(y, m) <= monthKey(lo.y, lo.m);
    $('#dateNext').disabled = monthKey(y, m) >= monthKey(hi.y, hi.m);

    // يوم واحد فقط قابل للتركيز (roving tabindex)
    const want = $('.date-day[data-iso="' + isoOf(y, m, Math.min(dp.focusDay || 1, days)) + '"]', dateGrid);
    const target = want && !want.disabled ? want : $('.date-day:not(:disabled)', dateGrid);
    if (target) target.tabIndex = 0;
  }

  function openDate(ctl) {
    if (dp && dp !== ctl) closeDate(false);
    dp = ctl;
    const { min, max } = ctl.getRange();
    let years = '';
    for (let y = +max.slice(0, 4); y >= +min.slice(0, 4); y--) years += '<option>' + y + '</option>';
    dateYear.innerHTML = years;
    const cur = parseIso(ctl.hidden.value) || ctl.defaultView();
    dp.view = { y: cur.y, m: cur.m };
    dp.focusDay = cur.d;
    renderDate();
    datePop.hidden = false;
    ctl.btn.setAttribute('aria-expanded', 'true');
    positionDate();
    focusDay();
    if (!datePop.classList.contains('sheet')) datePop.scrollIntoView({ block: 'nearest', behavior: SMOOTH });
  }

  function closeDate(returnFocus) {
    if (!dp) return;
    const ctl = dp;
    dp = null;
    datePop.hidden = true;
    $('#dateBackdrop').hidden = true;
    ctl.btn.setAttribute('aria-expanded', 'false');
    if (returnFocus) ctl.btn.focus();
  }

  function chooseDate(iso) {
    const ctl = dp;
    ctl.set(iso);
    ctl.btn.removeAttribute('aria-invalid');
    ctl.hidden.dispatchEvent(new Event('change', { bubbles: true }));
    closeDate(true);
  }

  function moveView(months) {
    const d = new Date(dp.view.y, dp.view.m + months, 1);
    dp.view = { y: d.getFullYear(), m: d.getMonth() };
    renderDate();
  }

  dateGrid.addEventListener('click', ev => {
    const b = ev.target.closest('.date-day');
    if (b && !b.disabled) chooseDate(b.dataset.iso);
  });
  dateGrid.addEventListener('keydown', ev => {
    const b = ev.target.closest('.date-day');
    if (!b) return;
    const step = { ArrowRight: -1, ArrowLeft: 1, ArrowUp: -7, ArrowDown: 7 }[ev.key]; // الاتجاه من اليمين لليسار
    const cur = parseIso(b.dataset.iso);
    const date = new Date(cur.y, cur.m, cur.d);
    if (step !== undefined) date.setDate(date.getDate() + step);
    else if (ev.key === 'PageUp') date.setMonth(date.getMonth() - 1);
    else if (ev.key === 'PageDown') date.setMonth(date.getMonth() + 1);
    else if (ev.key === 'Home') date.setDate(date.getDate() - date.getDay());
    else if (ev.key === 'End') date.setDate(date.getDate() + 6 - date.getDay());
    else return;
    ev.preventDefault();
    const iso = isoDate(date);
    const { min, max } = dp.getRange();
    if (iso < min || iso > max) return;
    dp.view = { y: date.getFullYear(), m: date.getMonth() };
    dp.focusDay = date.getDate();
    renderDate();
    focusDay();
  });
  dateMonth.addEventListener('change', () => { dp.view.m = +dateMonth.value; renderDate(); });
  dateYear.addEventListener('change', () => { dp.view.y = +dateYear.value; renderDate(); });
  $('#datePrev').addEventListener('click', () => moveView(-1));
  $('#dateNext').addEventListener('click', () => moveView(1));
  $('#dateClose').addEventListener('click', () => closeDate(true));
  $('#dateBackdrop').addEventListener('click', () => closeDate(true));
  datePop.addEventListener('keydown', ev => { if (ev.key === 'Escape') { ev.preventDefault(); closeDate(true); } });
  datePop.addEventListener('focusout', () => {
    setTimeout(() => {
      if (dp && !datePop.contains(document.activeElement) && document.activeElement !== dp.btn) closeDate(false);
    }, 0);
  });
  document.addEventListener('mousedown', ev => {
    if (dp && !datePop.contains(ev.target) && !dp.btn.contains(ev.target)) closeDate(false);
  });
  window.addEventListener('resize', positionDate);

  async function loadRemoteConfig() {
    if (DEMO) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const res = await fetch(API, { signal: ctrl.signal });
      const c = await res.json();
      if (!c || !c.ok) return;
      if (c.formToken) state.formToken = c.formToken;
      if (c.open === false && !state.submitted) {
        showOnly('closedState');
        $('#closedText').textContent = c.closedMessage || 'تابعنا لمعرفة موعد التقديم القادم.';
        $('.rail').hidden = true;
        state.dirty = false;
        return;
      }
      fillPositions(c.positions && c.positions.length ? c.positions : CFG.DEFAULT_POSITIONS || []);
    } catch (e) {
      // نكمل بالقوائم الافتراضية
    } finally {
      clearTimeout(timer);
    }
  }

  /* ---------- التنقل بين الخطوات ---------- */

  function show(i, opts = {}) {
    const push = opts.push !== false;
    const focus = opts.focus !== false;
    if (push && i !== state.step) history.pushState({ step: i }, '', '#step-' + (i + 1));
    state.step = i;
    state.maxStep = Math.max(state.maxStep, i);
    if (i === LAST) state.reviewed = true;
    steps.forEach((s, n) => { s.hidden = n !== i; });
    $('#prevBtn').hidden = i === 0;
    $('#nextBtn').hidden = i === LAST;
    $('#submitBtn').hidden = i !== LAST;
    $('#backToReview').hidden = !(state.reviewed && i < LAST);

    const title = steps[i].dataset.title;
    const label = 'الخطوة ' + arNum(i + 1) + ' من ' + arNum(steps.length);
    $('#railCount').textContent = label;
    $('#railTitle').textContent = title;
    $('#railFill').style.width = ((i + 1) / steps.length) * 100 + '%';
    $$('#railList li').forEach((li, n) => {
      const btn = $('button', li);
      li.classList.toggle('current', n === i);
      li.classList.toggle('done', n !== i && n < state.maxStep);
      btn.disabled = n > state.maxStep;
      if (n === i) btn.setAttribute('aria-current', 'step'); else btn.removeAttribute('aria-current');
    });
    document.title = title + ' | ' + BASE_TITLE;

    if (i === LAST) renderReview();

    if (focus) {
      announce(label + ': ' + title);
      $('.step-title', steps[i]).focus({ preventScroll: true });
      const sheet = $('#sheet');
      if (sheet.getBoundingClientRect().top < 0) sheet.scrollIntoView({ behavior: SMOOTH, block: 'start' });
    }
  }

  function next() {
    if (!validateStep(state.step)) return;
    if (state.step < LAST) show(state.step + 1);
  }

  function prev() {
    if (state.step === 0) return;
    if (history.state && history.state.step === state.step) history.back();
    else show(state.step - 1);
  }

  /* ---------- التحقق ---------- */

  function expValue(item, side) {
    const m = $('[data-k="' + side + 'Month"]', item).value;
    const y = $('[data-k="' + side + 'Year"]', item).value;
    return { m, y, ym: m && y ? y + '-' + m : '' };
  }

  function errorsFor(i) {
    const e = [];
    const add = (field, msg) => e.push({ field, msg });

    if (i === 0) {
      const gender = val('gender');
      const name = val('fullName').replace(/\s+/g, ' ');
      if (!name) add('fullName', 'اكتب اسمك الكامل.');
      else if (name.split(' ').length < 3) add('fullName', 'اكتب الاسم الثلاثي على الأقل، مثل: محمد عبدالله سالم.');
      const id = cleanId(val('nationalId'));
      if (!id) add('nationalId', 'اكتب رقم الهوية أو الإقامة أو الجواز.');
      else if (id.length < 6) add('nationalId', 'الرقم قصير، تأكد منه.');
      if (!val('nationality')) add('nationality', 'اختر الجنسية من القائمة.');
      if (!gender) add('gender', 'اختر الجنس.');
      if (gender === 'ذكر' && !state.photo) add('photo', 'الصورة الشخصية مطلوبة للمتقدمين الذكور.');
      const bd = val('birthDate');
      if (!bd) add('birthDate', 'أدخل تاريخ الميلاد.');
      else if (bd > yearsAgo(15)) add('birthDate', 'يجب ألا يقل عمرك عن ١٥ سنة.');
      else if (bd < yearsAgo(80)) add('birthDate', 'تأكد من سنة الميلاد.');
      if (!val('city')) add('city', 'اختر مدينة السكن من القائمة.');
      else if (val('city') === CITY_OTHER && !val('cityOther')) add('cityOther', 'اكتب اسم مدينتك.');
    }

    if (i === 1) {
      const p = phoneParts();
      if (!p.number) add('phone', 'اكتب رقم الجوال.');
      else if (!p.code) add('phone', 'اختر مفتاح الدولة.');
      else if (p.code === '966' && !/^5\d{8}$/.test(p.number)) add('phone', 'اكتب رقم جوال سعودي صحيح، مثال: 0501234567');
      else if (p.number.length < 6) add('phone', 'اكتب رقم الجوال كاملاً.');
      const email = val('email');
      if (!email) add('email', 'اكتب بريدك الإلكتروني.');
      else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) add('email', 'صيغة البريد غير صحيحة، مثال: name@example.com');
    }

    if (i === 2) {
      if (!val('educationLevel')) add('educationLevel', 'اختر أعلى مؤهل حصلت عليه.');
      if (!val('major')) add('major', 'اكتب التخصص.');
      if (!val('institution')) add('institution', 'اكتب اسم الجامعة أو المدرسة.');
      const y = toLatin(val('gradYear'));
      const now = new Date().getFullYear();
      if (!y) add('gradYear', 'اكتب سنة التخرج.');
      else if (!/^\d{4}$/.test(y) || +y < 1960 || +y > now + 6) add('gradYear', 'اكتب السنة بأربعة أرقام، مثال: 2024');
      if (!val('gpa')) add('gpa', 'اكتب المعدل.');
    }

    if (i === 3 && !$('#noExperience').checked) {
      let any = false;
      $$('.repeat-item', expList).forEach(item => {
        const company = $('[data-k="company"]', item);
        const title = $('[data-k="title"]', item);
        const from = expValue(item, 'from');
        const to = expValue(item, 'to');
        const current = $('[data-k="current"]', item).checked;
        const msgEl = $('[data-item-error]', item);
        msgEl.textContent = '';
        const touched = [company.value, title.value, $('[data-k="tasks"]', item).value, from.m, from.y, to.m, to.y]
          .some(v => String(v).trim());
        if (!touched) return;
        let msg = '', el = null;
        if (!company.value.trim()) { msg = 'اكتب جهة العمل، أو احذف هذه الخبرة.'; el = company; }
        else if (!title.value.trim()) { msg = 'اكتب المسمى الوظيفي.'; el = title; }
        else if ((from.m && !from.y) || (!from.m && from.y)) { msg = 'اختر شهر وسنة البداية معاً.'; el = $('[data-k="' + (from.m ? 'fromYear' : 'fromMonth') + '"]', item); }
        else if (!current && ((to.m && !to.y) || (!to.m && to.y))) { msg = 'اختر شهر وسنة النهاية معاً.'; el = $('[data-k="' + (to.m ? 'toYear' : 'toMonth') + '"]', item); }
        else if (from.ym && to.ym && !current && from.ym > to.ym) { msg = 'تاريخ البداية يجب أن يكون قبل تاريخ النهاية.'; el = $('[data-k="fromYear"]', item); }
        if (msg) { msgEl.textContent = msg; e.push({ field: null, el }); }
        else any = true;
      });
      if (!any && !e.length) add('experiences', 'أضف خبرة واحدة على الأقل، أو اختر "ليس لدي خبرة عملية سابقة".');
    }

    if (i === 4) {
      if (!val('position')) add('position', 'اختر الوظيفة المطلوبة.');
      const av = val('availableFrom');
      if (!av) add('availableFrom', 'حدد تاريخ البدء المتوقع.');
      else if (av < TODAY) add('availableFrom', 'اختر تاريخاً من اليوم فصاعداً.');
      if (!val('shift')) add('shift', 'اختر الفترة المفضلة.');
      if (!val('transport')) add('transport', 'اختر نعم أو لا.');
    }

    if (i === 5) {
      if (!state.cv) add('cv', 'ارفع سيرتك الذاتية (CV).');
      const bad = $$('[data-k="url"]', linkList).filter(input => input.value.trim() && !normalizeUrl(input.value));
      if (bad.length) {
        bad.forEach(el => e.push({ field: null, el }));
        add('links', 'تأكد من الروابط المظللة، مثال: https://www.linkedin.com/in/name');
      }
    }

    if (i === 6 && !$('#consent').checked) add('consent', 'يلزم الإقرار بصحة البيانات لإرسال الطلب.');

    return e;
  }

  function clearErrors(scope) {
    $$('.error-msg', scope).forEach(m => { if (m.id !== 'uploadWarning') m.textContent = ''; });
    $$('[aria-invalid]', scope).forEach(x => x.removeAttribute('aria-invalid'));
    $('#photoField').classList.remove('invalid');
    $('#cvDrop').classList.remove('invalid');
  }

  function controlFor(field) {
    if (PROXY[field]) return $(PROXY[field]);
    if (field === 'photo') return $('#photoChoose');
    if (field === 'experiences') return $('#addExperience');
    if (field === 'attachments') return $('#fileInput');
    if (field === 'links') return $('[data-k="url"]', linkList) || $('#addLink');
    const el = form.elements[field];
    if (!el) return null;
    if (el instanceof RadioNodeList) return el[0];
    return el;
  }

  function showErrors(list) {
    list.forEach(({ field, msg, el }) => {
      if (el) { el.setAttribute('aria-invalid', 'true'); return; }
      const box = $('[data-error-for="' + field + '"]');
      if (box) box.textContent = msg;
      if (field === 'photo') { $('#photoField').classList.add('invalid'); return; }
      if (field === 'cv') $('#cvDrop').classList.add('invalid');
      const ctrl = controlFor(field);
      if (!ctrl) return;
      const group = ctrl.closest('.choices');
      (group || ctrl).setAttribute('aria-invalid', 'true');
    });
    const first = list[0];
    const target = first.el || controlFor(first.field);
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ behavior: SMOOTH, block: 'center' });
    }
  }

  function validateStep(i) {
    clearErrors(steps[i]);
    const errs = errorsFor(i);
    if (errs.length) showErrors(errs);
    return errs.length === 0;
  }

  // إزالة رسالة الخطأ أثناء التصحيح
  form.addEventListener('input', onEdit);
  form.addEventListener('change', onEdit);
  function onEdit(ev) {
    const t = ev.target;
    if (t.name === 'hp_note') return;
    state.dirty = true;
    if (!t.name && !t.dataset.k) return;
    t.removeAttribute('aria-invalid');
    const group = t.closest('.choices');
    if (group) group.removeAttribute('aria-invalid');
    if (t.name) {
      const box = $('[data-error-for="' + (ERROR_ALIAS[t.name] || t.name) + '"]');
      if (box) box.textContent = '';
    }
    const item = t.closest('.repeat-item');
    if (item) $('[data-item-error]', item).textContent = '';
    if (t.closest('.link-row')) $('#linksErr').textContent = '';
  }

  /* ---------- حقول رقمية ---------- */

  let natCombo, cityCombo, codeCombo; // تُنشأ في البداية

  const idInput = form.elements.nationalId;
  idInput.addEventListener('input', () => {
    const clean = cleanId(idInput.value);
    if (clean !== idInput.value) idInput.value = clean;
    $('#nationalIdWarn').textContent = '';
  });
  idInput.addEventListener('blur', () => {
    const id = idInput.value;
    // رقم التحقق ينطبق على الهوية والإقامة السعودية فقط، مو على الجواز
    $('#nationalIdWarn').textContent = /^[12]\d{9}$/.test(id) && !idChecksumOk(id)
      ? 'تأكد من الرقم، يبدو أن فيه خطأ في أحد الأرقام.' : '';
    if (/^1\d{9}$/.test(id) && !val('nationality')) natCombo.set('سعودي');
  });

  /* ---------- الجوال: مفتاح الدولة + الرقم ---------- */

  const phoneNumber = $('#phoneNumber');
  const MAX_PHONE_DIGITS = 20;
  const DIAL_CODES = LISTS.COUNTRIES.map(c => c[1]).filter((c, i, a) => a.indexOf(c) === i).sort((a, b) => b.length - a.length);

  function phoneParts() {
    const code = val('phoneCode');
    let number = toLatin(phoneNumber.value).replace(/\D/g, '').slice(0, MAX_PHONE_DIGITS).replace(/^0+/, '');
    if (code === '966' && /^9665\d{8}$/.test(number)) number = number.slice(3); // كتب 966 مرة ثانية
    return { code, number, e164: code && number ? '+' + code + number : '' };
  }

  function syncPhonePlaceholder() {
    phoneNumber.placeholder = val('phoneCode') === '966' ? '05xxxxxxxx' : 'رقم الجوال';
  }

  // لصق رقم دولي كامل (+20… أو 0020…): نختار الدولة تلقائياً ونترك الباقي في خانة الرقم
  function splitInternational() {
    const raw = toLatin(phoneNumber.value).trim();
    if (!/^(\+|00)/.test(raw)) return;
    let d = raw.replace(/\D/g, '');
    if (raw.startsWith('00')) d = d.slice(2);
    const code = d.startsWith('966') ? '966' : DIAL_CODES.find(c => d.startsWith(c));
    if (!code) return;
    codeCombo.set(code);
    syncPhonePlaceholder();
    phoneNumber.value = d.slice(code.length).slice(0, MAX_PHONE_DIGITS);
  }

  phoneNumber.addEventListener('input', () => {
    const raw = toLatin(phoneNumber.value);
    const plus = /^\s*\+/.test(raw) ? '+' : '';
    const clean = plus + raw.replace(/\D/g, '').slice(0, MAX_PHONE_DIGITS + 4);
    if (clean !== phoneNumber.value) phoneNumber.value = clean;
    if (!/^(\+|00)/.test(clean) && clean.length > MAX_PHONE_DIGITS) phoneNumber.value = clean.slice(0, MAX_PHONE_DIGITS);
  });
  phoneNumber.addEventListener('paste', () => setTimeout(splitInternational, 0));
  phoneNumber.addEventListener('blur', splitInternational);

  function syncCityOther() {
    const other = val('city') === CITY_OTHER;
    $('#cityOtherField').hidden = !other;
    if (!other) {
      form.elements.cityOther.value = '';
      $('#cityOtherErr').textContent = '';
    }
  }

  const yearInput = form.elements.gradYear;
  yearInput.addEventListener('input', () => {
    const clean = toLatin(yearInput.value).replace(/\D/g, '').slice(0, 4);
    if (clean !== yearInput.value) yearInput.value = clean;
  });

  /* ---------- الصورة الشخصية ---------- */

  function updatePhotoTag() {
    $('#photoTag').textContent = val('gender') === 'ذكر' ? '(مطلوبة)' : '(اختياري)';
  }

  function setPhoto(dataUrl) {
    state.photo = dataUrl ? { dataUrl } : null;
    const img = $('#photoPreview');
    img.hidden = !dataUrl;
    $('#photoEmpty').hidden = !!dataUrl;
    $('#photoRemove').hidden = !dataUrl;
    $('#photoChoose').textContent = dataUrl ? 'تغيير الصورة' : 'اختيار صورة';
    $('#photoButton').setAttribute('aria-label', dataUrl ? 'تغيير الصورة الشخصية' : 'اختيار الصورة الشخصية');
    if (dataUrl) img.src = dataUrl; else img.removeAttribute('src');
  }

  // قص 4:5 (نفس إطار المعاينة والسيرة) ثم ضغط JPEG
  async function compressImage(file, outW = 480, quality = 0.85) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = reject;
        i.src = url;
      });
      const W = img.naturalWidth, H = img.naturalHeight, ratio = 0.8;
      let sx = 0, sy = 0, sw = W, sh = H;
      if (W / H > ratio) { sw = H * ratio; sx = (W - sw) / 2; }
      else { sh = W / ratio; sy = (H - sh) * 0.3; } // نميل للأعلى حيث الوجه عادة
      const outH = Math.round(outW / ratio);
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, outW, outH);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
      return canvas.toDataURL('image/jpeg', quality);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  const openPhotoPicker = () => $('#photoInput').click();
  $('#photoButton').addEventListener('click', openPhotoPicker);
  $('#photoChoose').addEventListener('click', openPhotoPicker);
  $('#photoRemove').addEventListener('click', () => { setPhoto(null); $('#photoChoose').focus(); });
  $('#photoInput').addEventListener('change', async ev => {
    const file = ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    const box = $('#photoErr');
    const field = $('#photoField');
    box.textContent = '';
    field.classList.remove('invalid');
    if (!file.type.startsWith('image/')) { box.textContent = 'اختر صورة بصيغة JPG أو PNG.'; return; }
    if (file.size > 20 * 1024 * 1024) { box.textContent = 'حجم الصورة كبير جداً، اختر صورة أصغر من ٢٠ ميغابايت.'; return; }
    const hint = $('#photoHint');
    const hintText = hint.textContent;
    field.classList.add('busy');
    hint.textContent = 'جارٍ تجهيز الصورة…';
    try {
      setPhoto(await compressImage(file));
      state.dirty = true;
    } catch (e) {
      box.textContent = 'تعذّر قراءة الصورة. جرّب صورة بصيغة JPG أو PNG.';
    } finally {
      field.classList.remove('busy');
      hint.textContent = hintText;
    }
  });
  $$('input[name="gender"]').forEach(r => r.addEventListener('change', updatePhotoTag));

  /* ---------- الخبرات ---------- */

  let uid = 0;
  const NOW_YEAR = new Date().getFullYear();

  function fillYm(item) {
    $$('select[data-k$="Month"]', item).forEach(sel => {
      sel.innerHTML = '<option value="">الشهر</option>' + MONTHS.map((m, n) => '<option value="' + pad(n + 1) + '">' + m + '</option>').join('');
    });
    $$('select[data-k$="Year"]', item).forEach(sel => {
      let html = '<option value="">السنة</option>';
      for (let y = NOW_YEAR; y >= NOW_YEAR - 40; y--) html += '<option>' + y + '</option>';
      sel.innerHTML = html;
    });
  }

  function renumberExperiences() {
    const items = $$('.repeat-item', expList);
    items.forEach((item, n) => { $('.repeat-title', item).textContent = 'خبرة ' + arNum(n + 1); });
    $('#addExperience').disabled = items.length >= MAX_EXPERIENCES;
  }

  function addExperience(data = {}, focus = false) {
    if ($$('.repeat-item', expList).length >= MAX_EXPERIENCES) return;
    const node = $('#experienceTpl').content.firstElementChild.cloneNode(true);
    const n = ++uid;
    fillYm(node);
    $$('[data-k]', node).forEach(el => { el.id = 'exp' + n + '-' + el.dataset.k; });
    $$('label[data-for]', node).forEach(l => { l.htmlFor = 'exp' + n + '-' + l.dataset.for; });
    ['from', 'to'].forEach(side => {
      const lbl = $('[data-label="' + side + '"]', node);
      lbl.id = 'exp' + n + '-' + side + 'Lbl';
      $('[data-group="' + side + '"]', node).setAttribute('aria-labelledby', lbl.id);
    });
    const err = $('[data-item-error]', node);
    err.id = 'exp' + n + '-err';
    $$('input, select, textarea', node).forEach(el => el.setAttribute('aria-describedby', err.id));

    $('[data-k="company"]', node).value = data.company || '';
    $('[data-k="title"]', node).value = data.title || '';
    $('[data-k="tasks"]', node).value = data.tasks || '';
    ['from', 'to'].forEach(side => {
      const m = /^(\d{4})-(\d{2})$/.exec(data[side] || '');
      if (m) { $('[data-k="' + side + 'Year"]', node).value = m[1]; $('[data-k="' + side + 'Month"]', node).value = m[2]; }
    });
    const current = $('[data-k="current"]', node);
    current.checked = !!data.current;
    const syncCurrent = () => {
      $$('[data-k="toMonth"], [data-k="toYear"]', node).forEach(s => {
        s.disabled = current.checked;
        if (current.checked) s.value = '';
      });
    };
    current.addEventListener('change', syncCurrent);
    syncCurrent();
    $('[data-remove]', node).addEventListener('click', () => {
      node.remove();
      renumberExperiences();
      $('#addExperience').focus();
    });
    expList.appendChild(node);
    renumberExperiences();
    if (focus) $('[data-k="company"]', node).focus();
  }

  function syncNoExperience() {
    const none = $('#noExperience').checked;
    expList.hidden = none;
    $('#addExperience').hidden = none;
    if (!none && !$$('.repeat-item', expList).length) addExperience();
    $('#experiencesErr').textContent = '';
  }

  $('#addExperience').addEventListener('click', () => addExperience({}, true));
  $('#noExperience').addEventListener('change', syncNoExperience);

  /* ---------- اللغات ---------- */

  function addLanguage(data = {}, focus = false) {
    if ($$('.lang-row', langList).length >= MAX_LANGUAGES) return;
    const node = $('#languageTpl').content.firstElementChild.cloneNode(true);
    $('[data-k="name"]', node).value = data.name || '';
    $('[data-k="level"]', node).value = data.level || 'جيد';
    $('[data-remove]', node).addEventListener('click', () => {
      node.remove();
      $('#addLanguage').disabled = false;
      $('#addLanguage').focus();
    });
    langList.appendChild(node);
    $('#addLanguage').disabled = $$('.lang-row', langList).length >= MAX_LANGUAGES;
    if (focus) $('[data-k="name"]', node).focus();
  }
  $('#addLanguage').addEventListener('click', () => addLanguage({}, true));

  $('#about').addEventListener('input', ev => { $('#aboutCount').textContent = arNum(ev.target.value.length); });

  /* ---------- أعمالي (روابط) ---------- */

  function addLink(value = '', focus = false) {
    if ($$('.link-row', linkList).length >= MAX_LINKS) return;
    const node = $('#linkTpl').content.firstElementChild.cloneNode(true);
    const input = $('[data-k="url"]', node);
    input.value = value;
    input.setAttribute('aria-describedby', 'linksErr');
    input.addEventListener('blur', () => {
      const n = normalizeUrl(input.value);
      if (n && input.value.trim() !== n) input.value = n;
    });
    $('[data-remove]', node).addEventListener('click', () => {
      node.remove();
      $('#addLink').disabled = false;
      $('#addLink').focus();
    });
    linkList.appendChild(node);
    $('#addLink').disabled = $$('.link-row', linkList).length >= MAX_LINKS;
    if (focus) input.focus();
  }
  $('#addLink').addEventListener('click', () => addLink('', true));

  /* ---------- المرفقات ---------- */

  function fileItem(f, onRemove, focusAfter) {
    const li = document.createElement('li');
    li.innerHTML = '<span class="file-badge">' + fileBadge(f) + '</span>' +
      '<span class="file-name">' + esc(f.name) + '</span>' +
      '<span class="file-size">' + fmtSize(f.size) + '</span>' +
      '<button type="button" class="link-btn danger">حذف</button>';
    const btn = $('button', li);
    btn.setAttribute('aria-label', 'حذف ' + f.name);
    btn.addEventListener('click', () => { onRemove(); focusAfter.focus(); });
    return li;
  }

  function fileProblem(f) {
    if (!fileType(f)) return '"' + f.name + '": الصيغة غير مدعومة. المسموح PDF أو Word أو JPG أو PNG.';
    if (f.size > MAX_FILE_BYTES) return '"' + f.name + '": الحجم ' + fmtSize(f.size) + '، والحد الأقصى ٢ م.ب.';
    return '';
  }

  function renderCv() {
    const ul = $('#cvList');
    ul.innerHTML = '';
    if (state.cv) ul.appendChild(fileItem(state.cv, () => { state.cv = null; renderCv(); }, $('#cvInput')));
    $('#cvInput').disabled = !!state.cv;
    $('#cvDrop').classList.toggle('full', !!state.cv);
  }

  function setCv(list) {
    const f = list && list[0];
    if (!f) return;
    const problem = fileProblem(f);
    $('#cvErr').textContent = problem;
    if (problem) return;
    state.cv = f;
    state.dirty = true;
    $('#cvInput').removeAttribute('aria-invalid');
    $('#cvDrop').classList.remove('invalid');
    renderCv();
  }

  function renderFiles() {
    const ul = $('#fileList');
    ul.innerHTML = '';
    state.files.forEach((f, n) => {
      ul.appendChild(fileItem(f, () => { state.files.splice(n, 1); renderFiles(); }, $('#fileInput')));
    });
    const full = state.files.length >= MAX_OTHER_FILES;
    $('#fileInput').disabled = full;
    $('#dropzone').classList.toggle('full', full);
  }

  function addFiles(list) {
    const problems = [];
    Array.from(list).forEach(f => {
      if (state.files.length >= MAX_OTHER_FILES) { problems.push('لم يُضف "' + f.name + '": الحد الأقصى ' + arNum(MAX_OTHER_FILES) + ' ملفات.'); return; }
      const problem = fileProblem(f);
      if (problem) { problems.push(problem); return; }
      if (state.files.some(x => x.name === f.name && x.size === f.size)) return;
      state.files.push(f);
      state.dirty = true;
    });
    $('#attachmentsErr').textContent = problems.join(' ');
    renderFiles();
  }

  function wireDrop(zone, input, onFiles) {
    input.addEventListener('change', ev => { onFiles(ev.target.files); ev.target.value = ''; });
    ['dragenter', 'dragover'].forEach(t => zone.addEventListener(t, ev => { ev.preventDefault(); zone.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(t => zone.addEventListener(t, () => zone.classList.remove('over')));
    zone.addEventListener('drop', ev => { ev.preventDefault(); if (ev.dataTransfer && !input.disabled) onFiles(ev.dataTransfer.files); });
  }
  wireDrop($('#cvDrop'), $('#cvInput'), setCv);
  wireDrop($('#dropzone'), $('#fileInput'), addFiles);

  // السيرة الذاتية أولاً، ثم باقي المرفقات
  const uploadItems = () => (state.cv ? [{ f: state.cv, kind: 'cv' }] : []).concat(state.files.map(f => ({ f, kind: '' })));

  /* ---------- جمع البيانات ---------- */

  function collect() {
    const noExp = $('#noExperience').checked;
    return {
      fullName: val('fullName').replace(/\s+/g, ' '),
      nationalId: cleanId(val('nationalId')),
      nationality: val('nationality'),
      gender: val('gender'),
      birthDate: val('birthDate'),
      city: val('city') === CITY_OTHER ? val('cityOther').replace(/\s+/g, ' ') : val('city'),
      phone: phoneParts().e164,
      email: val('email'),
      educationLevel: val('educationLevel'),
      major: val('major'),
      institution: val('institution'),
      gradYear: toLatin(val('gradYear')),
      gpa: val('gpa'),
      noExperience: noExp,
      experiences: noExp ? [] : $$('.repeat-item', expList).map(item => ({
        company: $('[data-k="company"]', item).value.trim(),
        title: $('[data-k="title"]', item).value.trim(),
        from: expValue(item, 'from').ym,
        to: $('[data-k="current"]', item).checked ? '' : expValue(item, 'to').ym,
        current: $('[data-k="current"]', item).checked,
        tasks: $('[data-k="tasks"]', item).value.trim(),
      })).filter(x => x.company || x.title),
      position: val('position'),
      availableFrom: val('availableFrom'),
      shift: val('shift'),
      transport: val('transport'),
      skills: val('skills'),
      languages: $$('.lang-row', langList).map(r => ({
        name: $('[data-k="name"]', r).value.trim(),
        level: $('[data-k="level"]', r).value,
      })).filter(l => l.name),
      about: val('about'),
      links: $$('[data-k="url"]', linkList).map(i => normalizeUrl(i.value)).filter(Boolean),
    };
  }

  /* ---------- المراجعة ---------- */

  function renderReview() {
    const d = collect();
    const row = (k, v, ltr) => v ? '<dt>' + k + '</dt><dd dir="' + (ltr ? 'ltr' : 'auto') + '">' + esc(v) + '</dd>' : '';
    const sec = (title, step, body) =>
      '<section class="review-sec">' +
        '<div class="review-sec-head"><h4>' + title + '</h4>' +
        '<button type="button" class="link-btn" data-goto="' + step + '" aria-label="تعديل ' + title + '">تعديل</button></div>' +
        body +
      '</section>';
    const exps = d.experiences.length
      ? d.experiences.map(x => '<p class="exp"><strong>' + esc(x.title) + '</strong>' + (x.company ? '، ' + esc(x.company) : '') + '<br>' +
          '<small>' + [fmtMonth(x.from), x.current ? 'حتى الآن' : fmtMonth(x.to)].filter(Boolean).join(' إلى ') + '</small>' +
          (x.tasks ? '<br>' + esc(x.tasks) : '') + '</p>').join('')
      : '<p class="empty">لا توجد خبرة سابقة</p>';
    const files = state.cv || state.files.length
      ? '<dl>' + (state.cv ? row('السيرة الذاتية', state.cv.name, true) : '') +
        state.files.map((f, n) => row('مرفق ' + arNum(n + 1), f.name, true)).join('') + '</dl>'
      : '<p class="empty">بدون مرفقات</p>';
    const links = d.links.length
      ? '<ul class="links">' + d.links.map(u => '<li><a href="' + esc(u) + '" target="_blank" rel="noopener" dir="ltr">' + esc(u) + '</a></li>').join('') + '</ul>'
      : '<p class="empty">بدون روابط</p>';

    $('#review').innerHTML =
      '<div class="review-head">' +
        (state.photo ? '<img src="' + state.photo.dataUrl + '" alt="صورتك الشخصية">' : '') +
        '<div><h3>' + esc(d.fullName) + '</h3><p>' + esc(d.position) + (d.city ? '، ' + esc(d.city) : '') + '</p></div>' +
      '</div>' +
      sec('البيانات الشخصية', 0, '<dl>' + row('الهوية / الجواز', d.nationalId, true) + row('الجنسية', d.nationality) + row('الجنس', d.gender) + row('تاريخ الميلاد', fmtDate(d.birthDate)) + row('المدينة', d.city) + '</dl>') +
      sec('التواصل', 1, '<dl>' + row('الجوال', d.phone, true) + row('البريد', d.email, true) + '</dl>') +
      sec('التعليم', 2, '<dl>' + row('المؤهل', d.educationLevel) + row('التخصص', d.major) + row('الجهة', d.institution) + row('سنة التخرج', d.gradYear, true) + row('المعدل', d.gpa, true) + '</dl>') +
      sec('الخبرات', 3, exps) +
      sec('الوظيفة والتوفر', 4, '<dl>' + row('الوظيفة', d.position) + row('متاح من', fmtDate(d.availableFrom)) + row('الفترة', d.shift) + row('مواصلات', d.transport) + row('المهارات', d.skills) + row('اللغات', d.languages.map(l => l.name + ' (' + l.level + ')').join('، ')) + row('نبذة', d.about) + '</dl>') +
      sec('المرفقات', 5, files) +
      sec('أعمالي', 5, links);
    $$('[data-goto]', $('#review')).forEach(b => b.addEventListener('click', () => show(+b.dataset.goto)));
  }

  /* ---------- الاتصال بالخادم ---------- */

  async function api(payload, timeoutMs = 60000) {
    if (DEMO) {
      await sleep(800);
      if (payload.action === 'submit') return { ok: true, id: '1001', token: payload.data.attachmentsCount ? 'demo' : '' };
      return { ok: true };
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      if (!res.ok) return { ok: false, retry: true };
      const text = await res.text();
      try { return JSON.parse(text); } catch (e) { return { ok: false, retry: true }; } // صفحة خطأ من قوقل وقت الضغط
    } finally {
      clearTimeout(timer);
    }
  }

  // فرق عشوائي بسيط بين المحاولات، عشان وقت الضغط ما يرجع كل المتقدمين في نفس اللحظة
  const jitter = ms => ms + Math.floor(Math.random() * 2000);

  // إعادة المحاولة آمنة: الخادم يتعرّف على نفس الطلب عن طريق submissionKey
  async function submitWithRetry(data) {
    const delays = [2000, 4000, 7000, 10000, 15000].map(jitter);
    for (let attempt = 0; ; attempt++) {
      let res;
      try { res = await api({ action: 'submit', data }); } catch (e) { res = { ok: false, network: true }; }
      if (res.ok) return res;
      if ((res.retry || res.network) && attempt < delays.length) {
        $('#sendingText').textContent = res.network ? 'الاتصال ضعيف، نحاول مرة أخرى…' : 'الضغط عالٍ حالياً، نحاول مرة أخرى…';
        await sleep(delays[attempt]);
        continue;
      }
      if (res.network) return { ok: false, error: 'تعذّر الاتصال بالخادم. تحقق من الإنترنت ثم اضغط "إرسال الطلب" مرة أخرى.' };
      if (res.retry) return { ok: false, error: 'الضغط عالٍ حالياً. انتظر دقيقة ثم اضغط "إرسال الطلب" مرة أخرى.' };
      return res;
    }
  }

  function setProgress(done, total) {
    const pct = total ? Math.round((done / total) * 100) : 0;
    $('#sendingText').textContent = 'تم رفع ' + arNum(done) + ' من ' + arNum(total);
    $('#uploadFill').style.width = pct + '%';
    $('#uploadProgress').setAttribute('aria-valuenow', String(pct));
  }

  // رفع المرفقات: السيرة الذاتية أولاً، ثم الباقي ملفين في نفس الوقت. يرجع العناصر التي لم تُرفع
  async function uploadFiles(items, id, token, onProgress) {
    const failed = [];
    const total = items.length;
    let done = 0;
    const uploadOne = async item => {
      const f = item.f;
      let ok = false;
      for (let attempt = 0; attempt < 5 && !ok; attempt++) {
        try {
          const r = await api({
            action: 'upload',
            id,
            token,
            kind: item.kind || '',
            file: { name: f.name, mimeType: fileType(f), data: await readBase64(f) },
          });
          ok = !!r.ok;
          if (!ok && r.error && !r.retry) break;
        } catch (e) { /* نعيد المحاولة */ }
        if (!ok) await sleep(jitter(1500 * (attempt + 1)));
      }
      if (!ok) failed.push(item);
      done++;
      if (onProgress) onProgress(done, total);
    };
    const queue = items.filter(x => x.kind !== 'cv');
    for (const cv of items.filter(x => x.kind === 'cv')) await uploadOne(cv);
    const worker = async () => { while (queue.length) await uploadOne(queue.shift()); };
    await Promise.all([worker(), worker()]);
    return failed;
  }

  function showOnly(id) {
    form.hidden = id !== 'form';
    ['sendingState', 'successState', 'closedState'].forEach(s => { $('#' + s).hidden = s !== id; });
  }

  function uploadWarningText(failed) {
    return failed.length
      ? 'تم حفظ طلبك، لكن تعذّر رفع: ' + failed.map(x => x.f.name).join('، ') + '. اضغط "إعادة رفع الملفات"، أو أحضرها معك عند المقابلة.'
      : '';
  }

  async function submit() {
    if (state.sending || state.submitted) return;
    for (let i = 0; i <= LAST; i++) {
      if (errorsFor(i).length) { show(i); validateStep(i); return; }
    }
    state.sending = true;
    $('#formError').textContent = '';

    const data = collect();
    data.consent = true;
    data.consentVersion = CFG.CONSENT_VERSION || '';
    data.hp_note = form.elements.hp_note.value;
    data.submissionKey = state.submissionKey;
    const uploads = uploadItems();
    data.attachmentsCount = uploads.length;
    if (state.photo) data.photo = { mimeType: 'image/jpeg', data: state.photo.dataUrl.split(',')[1] };

    showOnly('sendingState');
    $('#sendingTitle').textContent = 'جارٍ إرسال طلبك';
    $('#sendingText').textContent = 'لا تغلق الصفحة.';
    $('#uploadProgress').hidden = true;
    $('#sendingTitle').focus();

    if (!DEMO && !state.formToken) await loadRemoteConfig();
    data.formToken = state.formToken;
    let res = await submitWithRetry(data);
    if (!res.ok && res.refreshToken) {
      await loadRemoteConfig();
      data.formToken = state.formToken;
      res = await submitWithRetry(data);
    }

    if (!res.ok) {
      state.sending = false;
      showOnly('form');
      if (res.field && FIELD_STEP[res.field] !== undefined && FIELD_STEP[res.field] !== LAST) {
        show(FIELD_STEP[res.field]);
        showErrors([{ field: res.field, msg: res.error }]);
      } else {
        show(LAST);
        $('#formError').textContent = res.error || 'تعذّر إرسال الطلب.';
      }
      return;
    }

    state.submitted = true;
    state.dirty = false;
    state.result = { id: res.id, token: res.token };

    let failed = [];
    if (uploads.length && res.token) {
      $('#sendingTitle').textContent = 'جارٍ رفع المرفقات';
      $('#uploadProgress').hidden = false;
      setProgress(0, uploads.length);
      failed = await uploadFiles(uploads, res.id, res.token, setProgress);
    } else if (uploads.length) {
      failed = uploads.slice();
    }
    state.failedFiles = failed;
    state.sending = false;

    history.replaceState({ done: true }, '', location.pathname + location.search);
    $('.rail').hidden = true;
    $('#refNumber').textContent = res.id;
    let warn = uploadWarningText(failed);
    if (res.photoFailed) warn = (warn ? warn + ' ' : '') + 'تعذّر حفظ صورتك الشخصية، أحضرها معك عند المقابلة.';
    $('#uploadWarning').textContent = warn;
    $('#retryUploads').hidden = !(failed.length && res.token);
    document.title = 'تم استلام طلبك | ' + BASE_TITLE;
    showOnly('successState');
    window.scrollTo({ top: 0, behavior: SMOOTH });
    $('#successTitle').focus({ preventScroll: true });
  }

  $('#retryUploads').addEventListener('click', async () => {
    const btn = $('#retryUploads');
    if (!state.result || !state.failedFiles.length) return;
    btn.disabled = true;
    btn.textContent = 'جارٍ الرفع…';
    const failed = await uploadFiles(state.failedFiles, state.result.id, state.result.token);
    state.failedFiles = failed;
    $('#uploadWarning').textContent = failed.length ? uploadWarningText(failed) : 'تم رفع كل الملفات بنجاح.';
    btn.disabled = false;
    btn.textContent = 'إعادة رفع الملفات';
    btn.hidden = !failed.length;
  });

  /* ---------- الأحداث ---------- */

  $('#nextBtn').addEventListener('click', next);
  $('#prevBtn').addEventListener('click', prev);
  $('#backToReview').addEventListener('click', () => { if (validateStep(state.step)) show(LAST); });
  form.addEventListener('submit', ev => {
    ev.preventDefault();
    if (state.step !== LAST) { next(); return; }
    submit();
  });
  $$('#railList .rail-btn').forEach(btn => btn.addEventListener('click', () => {
    const n = +btn.dataset.step;
    if (n > state.maxStep || n === state.step) return;
    if (n > state.step && !validateStep(state.step)) return;
    show(n);
  }));

  // زر الرجوع في الجوال يرجع خطوة بدل ما يطلع من الصفحة
  window.addEventListener('popstate', ev => {
    if (state.submitted || state.sending) return;
    const s = ev.state && Number.isInteger(ev.state.step) ? ev.state.step : 0;
    show(Math.min(s, state.maxStep), { push: false });
  });

  // تحذير قبل مغادرة صفحة فيها بيانات لم تُرسل (بدون حفظ أي شيء)
  window.addEventListener('beforeunload', ev => {
    if ((state.dirty && !state.submitted) || state.sending) {
      ev.preventDefault();
      ev.returnValue = '';
    }
  });

  /* ---------- البداية ---------- */

  try { localStorage.removeItem(OLD_DRAFT_KEY); } catch (e) { /* تجاهل */ }

  const company = String(CFG.COMPANY_NAME || '').trim();
  if (company && company !== 'اسم الشركة') {
    $('#companyName').textContent = company;
    BASE_TITLE = BASE_TITLE + ' | ' + company;
  }
  if (CFG.CONTACT_TEXT) {
    const line = $('#contactLine');
    line.innerHTML = '<strong>للتواصل:</strong> <bdi>' + esc(CFG.CONTACT_TEXT) + '</bdi>';
    line.hidden = false;
  }
  $('#demoBanner').hidden = !DEMO;

  natCombo = makeCombo($('[data-combo="nationality"]'), LISTS.NATIONALITIES.map(n => ({ label: n, value: n })));
  cityCombo = makeCombo($('[data-combo="city"]'), LISTS.CITIES.map(c => ({ label: c, value: c })), { onPick: syncCityOther });
  codeCombo = makeCombo($('[data-combo="phoneCode"]'),
    LISTS.COUNTRIES.map(([name, code]) => ({ label: name, value: code, display: '+' + code, keys: code + ' +' + code + ' 00' + code })),
    {
      renderItem: it => '<span>' + esc(it.label) + '</span><span class="combo-code" dir="ltr">+' + esc(it.value) + '</span>',
      onPick: syncPhonePlaceholder,
    });
  codeCombo.set('966');
  syncPhonePlaceholder();

  const yearOf = iso => +iso.slice(0, 4);
  makeDateField('birthDate',
    () => ({ min: yearsAgo(80), max: yearsAgo(15) }),
    () => ({ y: Math.min(Math.max(2000, yearOf(yearsAgo(80))), yearOf(yearsAgo(15))), m: 0, d: 1 }));
  makeDateField('availableFrom',
    () => ({ min: TODAY, max: (new Date().getFullYear() + 2) + '-12-31' }),
    () => parseIso(TODAY));

  fillPositions(CFG.DEFAULT_POSITIONS || []);
  addExperience();
  addLanguage({ name: 'العربية', level: 'اللغة الأم' });
  addLink();
  syncNoExperience();
  updatePhotoTag();

  history.replaceState({ step: 0 }, '', location.pathname + location.search);
  show(0, { push: false, focus: false });
  state.dirty = false;

  loadRemoteConfig();
})();
