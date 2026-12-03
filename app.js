(() => {
  'use strict';

  const CFG = window.APP_CONFIG || {};
  const API = String(CFG.API_URL || '').trim();
  const DEMO = !API;
  const OLD_DRAFT_KEY = 'seasonal-apply-draft-v1'; // مسودة من نسخة سابقة، تُحذف عند فتح الصفحة
  const MAX_FILES = 5;
  const MAX_FILE_BYTES = 2 * 1024 * 1024;
  const FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];
  const MAX_EXPERIENCES = 8;
  const MAX_LANGUAGES = 6;
  const MAX_LINKS = 5;

  // الحقل ← رقم الخطوة (لعرض أخطاء الخادم في مكانها)
  const FIELD_STEP = {
    photo: 0, fullName: 0, nationalId: 0, nationality: 0, gender: 0, birthDate: 0, city: 0,
    phone: 1, email: 1,
    educationLevel: 2, gradYear: 2,
    experiences: 3,
    position: 4, availableFrom: 4, shift: 4, transport: 4,
    attachments: 5, links: 5,
    consent: 6,
  };

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  const form = $('#applyForm');
  const steps = $$('.step', form);
  const LAST = steps.length - 1;
  const expList = $('#experienceList');
  const langList = $('#languageList');
  const linkList = $('#linkList');

  const state = {
    step: 0,
    maxStep: 0,
    photo: null, // { dataUrl }
    files: [],   // File[]
  };

  /* ---------- أدوات ---------- */

  const toLatin = s => String(s == null ? '' : s)
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0));
  const arNum = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtSize = b => b < 1024 * 1024 ? arNum(Math.max(1, Math.round(b / 1024))) + ' ك.ب' : arNum((b / 1048576).toFixed(1)) + ' م.ب';
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const val = name => String((form.elements[name] && form.elements[name].value) || '').trim();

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

  function fileType(file) {
    if (FILE_TYPES.includes(file.type)) return file.type;
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    return { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' }[ext] || '';
  }

  function readBase64(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
      fr.onerror = () => reject(fr.error);
      fr.readAsDataURL(file);
    });
  }

  /* ---------- القوائم ---------- */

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
    if (current && items.includes(current)) el.value = current;
  }

  function fillLists(positions, cities) {
    fillSelect($('#position'), positions, 'اختر الوظيفة');
    fillSelect($('#city'), cities, 'اختر المدينة');
  }

  async function loadRemoteConfig() {
    if (DEMO) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    try {
      const res = await fetch(API, { signal: ctrl.signal });
      const c = await res.json();
      if (!c || !c.ok) return;
      if (c.open === false) {
        showOnly('closedState');
        $('#closedText').textContent = c.closedMessage || 'تابعنا لمعرفة موعد التقديم القادم.';
        $('.rail').hidden = true;
        return;
      }
      fillLists(
        c.positions && c.positions.length ? c.positions : CFG.DEFAULT_POSITIONS || [],
        c.cities && c.cities.length ? c.cities : CFG.DEFAULT_CITIES || []
      );
    } catch (e) {
      // نكمل بالقوائم الافتراضية
    } finally {
      clearTimeout(timer);
    }
  }

  /* ---------- التنقل بين الخطوات ---------- */

  function show(i) {
    state.step = i;
    state.maxStep = Math.max(state.maxStep, i);
    steps.forEach((s, n) => { s.hidden = n !== i; });
    $('#prevBtn').hidden = i === 0;
    $('#nextBtn').hidden = i === LAST;
    $('#submitBtn').hidden = i !== LAST;

    const title = steps[i].dataset.title;
    $('#railCount').textContent = `الخطوة ${arNum(i + 1)} من ${arNum(steps.length)}`;
    $('#railTitle').textContent = title;
    $('#railFill').style.width = `${((i + 1) / steps.length) * 100}%`;
    $$('#railList li').forEach((li, n) => {
      li.classList.toggle('current', n === i);
      li.classList.toggle('done', n < i || (n <= state.maxStep && n !== i && n < state.maxStep));
      li.classList.toggle('clickable', n <= state.maxStep && n !== i);
      if (n === i) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });

    if (i === LAST) renderReview();

    const sheet = $('#sheet');
    if (sheet.getBoundingClientRect().top < 0) sheet.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function next() {
    if (!validateStep(state.step)) return;
    if (state.step < LAST) show(state.step + 1);
  }

  /* ---------- التحقق ---------- */

  function errorsFor(i) {
    const e = [];
    const add = (field, msg) => e.push({ field, msg });

    if (i === 0) {
      const gender = val('gender');
      if (gender === 'ذكر' && !state.photo) add('photo', 'الصورة الشخصية مطلوبة للمتقدمين الذكور.');
      const name = val('fullName').replace(/\s+/g, ' ');
      if (!name) add('fullName', 'اكتب اسمك الكامل.');
      else if (name.split(' ').length < 3) add('fullName', 'اكتب الاسم الثلاثي على الأقل.');
      const id = toLatin(val('nationalId'));
      if (!id) add('nationalId', 'اكتب رقم الهوية أو الإقامة.');
      else if (!/^[12]\d{9}$/.test(id)) add('nationalId', 'الرقم يتكون من ١٠ أرقام ويبدأ بـ ١ أو ٢.');
      if (!val('nationality')) add('nationality', 'اختر الجنسية.');
      if (!gender) add('gender', 'اختر الجنس.');
      const bd = val('birthDate');
      if (!bd) add('birthDate', 'أدخل تاريخ الميلاد.');
      else {
        const age = (Date.now() - new Date(bd).getTime()) / (365.25 * 864e5);
        if (!(age >= 15 && age <= 80)) add('birthDate', 'تأكد من سنة الميلاد.');
      }
      if (!val('city')) add('city', 'اختر مدينة السكن.');
    }

    if (i === 1) {
      const phone = toLatin(val('phone'));
      if (!phone) add('phone', 'اكتب رقم الجوال.');
      else if (!/^05\d{8}$/.test(phone)) add('phone', 'الرقم يتكون من ١٠ أرقام ويبدأ بـ 05.');
      const email = val('email');
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) add('email', 'صيغة البريد غير صحيحة، مثال: name@example.com');
    }

    if (i === 2) {
      if (!val('educationLevel')) add('educationLevel', 'اختر أعلى مؤهل حصلت عليه.');
      const y = toLatin(val('gradYear'));
      const now = new Date().getFullYear();
      if (y && (!/^\d{4}$/.test(y) || +y < 1960 || +y > now + 6)) add('gradYear', 'اكتب السنة بأربعة أرقام، مثال: 2024');
    }

    if (i === 3 && !$('#noExperience').checked) {
      const items = $$('.repeat-item', expList);
      let any = false;
      items.forEach(item => {
        const company = $('[data-k="company"]', item).value.trim();
        const title = $('[data-k="title"]', item).value.trim();
        const touched = $$('input[type="text"], input[type="month"], textarea', item).some(x => x.value.trim());
        const msgEl = $('[data-item-error]', item);
        msgEl.textContent = '';
        if (touched && (!company || !title)) {
          msgEl.textContent = 'اكتب جهة العمل والمسمى الوظيفي، أو احذف هذه الخبرة.';
          e.push({ field: null, el: !company ? $('[data-k="company"]', item) : $('[data-k="title"]', item) });
        }
        if (company && title) any = true;
      });
      if (!any && !e.length) add('experiences', 'أضف خبرة واحدة على الأقل، أو اختر "ليس لدي خبرة عملية سابقة".');
    }

    if (i === 4) {
      if (!val('position')) add('position', 'اختر الوظيفة المطلوبة.');
      if (!val('availableFrom')) add('availableFrom', 'حدد تاريخ البدء المتوقع.');
      if (!val('shift')) add('shift', 'اختر الفترة المفضلة.');
      if (!val('transport')) add('transport', 'اختر نعم أو لا.');
    }

    if (i === 5) {
      $$('.link-row', linkList).forEach(row => {
        const input = $('[data-k="url"]', row);
        if (input.value.trim() && !normalizeUrl(input.value)) e.push({ field: null, el: input });
      });
      if (e.length) add('links', 'تأكد من الروابط المظللة، مثال: https://www.linkedin.com/in/name');
    }

    if (i === 6 && !$('#consent').checked) add('consent', 'يلزم الموافقة لإرسال الطلب.');

    return e;
  }

  function clearErrors(scope) {
    $$('.error-msg', scope).forEach(m => { if (m.id !== 'uploadWarning') m.textContent = ''; });
    $$('[aria-invalid]', scope).forEach(x => x.removeAttribute('aria-invalid'));
    $('#photoField').classList.remove('invalid');
  }

  function controlFor(field) {
    if (field === 'photo') return $('#photoButton');
    if (field === 'experiences') return $('#addExperience');
    if (field === 'attachments') return $('#fileInput');
    const el = form.elements[field];
    if (!el) return null;
    if (el instanceof RadioNodeList) return el[0];
    return el;
  }

  function showErrors(list) {
    list.forEach(({ field, msg, el }) => {
      if (el) { el.setAttribute('aria-invalid', 'true'); return; }
      const box = $(`[data-error-for="${field}"]`);
      if (box) box.textContent = msg;
      if (field === 'photo') { $('#photoField').classList.add('invalid'); return; }
      const ctrl = controlFor(field);
      if (!ctrl) return;
      const group = ctrl.closest('.choices');
      (group || ctrl).setAttribute('aria-invalid', 'true');
    });
    const first = list[0];
    const target = first.el || controlFor(first.field);
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  function validateStep(i) {
    clearErrors(steps[i]);
    const errs = errorsFor(i);
    if (errs.length) showErrors(errs);
    return errs.length === 0;
  }

  // إزالة رسالة الخطأ أثناء التصحيح
  form.addEventListener('input', clearFieldError);
  form.addEventListener('change', clearFieldError);
  function clearFieldError(ev) {
    const t = ev.target;
    if (!t.name && !t.dataset.k) return;
    t.removeAttribute('aria-invalid');
    const group = t.closest('.choices');
    if (group) group.removeAttribute('aria-invalid');
    if (t.name) {
      const box = $(`[data-error-for="${t.name}"]`);
      if (box) box.textContent = '';
    }
    const item = t.closest('.repeat-item');
    if (item) $('[data-item-error]', item).textContent = '';
    if (t.closest('.link-row')) $('[data-error-for="links"]').textContent = '';
  }

  /* ---------- حقول رقمية ---------- */

  ['nationalId', 'phone', 'gradYear'].forEach(name => {
    form.elements[name].addEventListener('input', ev => {
      const clean = toLatin(ev.target.value).replace(/\D/g, '');
      if (clean !== ev.target.value) ev.target.value = clean;
    });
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
    if (dataUrl) img.src = dataUrl; else img.removeAttribute('src');
  }

  async function compressImage(file, maxSide = 640, quality = 0.82) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = reject;
        i.src = url;
      });
      const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.round(img.naturalWidth * scale);
      const h = Math.round(img.naturalHeight * scale);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      return canvas.toDataURL('image/jpeg', quality);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  const openPhotoPicker = () => $('#photoInput').click();
  $('#photoButton').addEventListener('click', openPhotoPicker);
  $('#photoChoose').addEventListener('click', openPhotoPicker);
  $('#photoRemove').addEventListener('click', () => setPhoto(null));
  $('#photoInput').addEventListener('change', async ev => {
    const file = ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    const box = $('[data-error-for="photo"]');
    box.textContent = '';
    $('#photoField').classList.remove('invalid');
    if (!file.type.startsWith('image/') || file.size > 20 * 1024 * 1024) {
      box.textContent = 'اختر صورة بصيغة JPG أو PNG.';
      return;
    }
    try {
      setPhoto(await compressImage(file));
    } catch (e) {
      box.textContent = 'تعذّر قراءة الصورة. جرّب صورة بصيغة JPG أو PNG.';
    }
  });
  $$('input[name="gender"]').forEach(r => r.addEventListener('change', updatePhotoTag));

  /* ---------- الخبرات ---------- */

  function renumberExperiences() {
    const items = $$('.repeat-item', expList);
    items.forEach((item, n) => { $('.repeat-title', item).textContent = `خبرة ${arNum(n + 1)}`; });
    $('#addExperience').disabled = items.length >= MAX_EXPERIENCES;
  }

  function addExperience(data = {}, focus = false) {
    if ($$('.repeat-item', expList).length >= MAX_EXPERIENCES) return;
    const node = $('#experienceTpl').content.firstElementChild.cloneNode(true);
    $$('[data-k]', node).forEach(el => {
      const k = el.dataset.k;
      if (el.type === 'checkbox') el.checked = !!data[k];
      else el.value = data[k] || '';
    });
    const current = $('[data-k="current"]', node);
    const to = $('[data-k="to"]', node);
    const syncCurrent = () => { to.disabled = current.checked; if (current.checked) to.value = ''; };
    current.addEventListener('change', syncCurrent);
    syncCurrent();
    $('[data-remove]', node).addEventListener('click', () => {
      node.remove();
      renumberExperiences();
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
    $('[data-error-for="experiences"]').textContent = '';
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
    });
    langList.appendChild(node);
    $('#addLanguage').disabled = $$('.lang-row', langList).length >= MAX_LANGUAGES;
    if (focus) $('[data-k="name"]', node).focus();
  }
  $('#addLanguage').addEventListener('click', () => addLanguage({}, true));

  $('#about').addEventListener('input', ev => { $('#aboutCount').textContent = ev.target.value.length; });

  /* ---------- أعمالي (روابط) ---------- */

  function addLink(value = '', focus = false) {
    if ($$('.link-row', linkList).length >= MAX_LINKS) return;
    const node = $('#linkTpl').content.firstElementChild.cloneNode(true);
    const input = $('[data-k="url"]', node);
    input.value = value;
    input.addEventListener('blur', () => {
      const n = normalizeUrl(input.value);
      if (n && input.value.trim() !== n) input.value = n;
    });
    $('[data-remove]', node).addEventListener('click', () => {
      node.remove();
      $('#addLink').disabled = false;
    });
    linkList.appendChild(node);
    $('#addLink').disabled = $$('.link-row', linkList).length >= MAX_LINKS;
    if (focus) input.focus();
  }
  $('#addLink').addEventListener('click', () => addLink('', true));

  /* ---------- المرفقات ---------- */

  function renderFiles() {
    const ul = $('#fileList');
    ul.innerHTML = '';
    state.files.forEach((f, n) => {
      const li = document.createElement('li');
      const type = fileType(f);
      li.innerHTML = `<span class="file-badge">${type === 'application/pdf' ? 'PDF' : 'IMG'}</span>
        <span class="file-name">${esc(f.name)}</span>
        <span class="file-size">${fmtSize(f.size)}</span>
        <button type="button" class="link-btn danger">حذف</button>`;
      $('button', li).addEventListener('click', () => { state.files.splice(n, 1); renderFiles(); });
      ul.appendChild(li);
    });
    const full = state.files.length >= MAX_FILES;
    $('#fileInput').disabled = full;
    $('#dropzone').style.opacity = full ? '.5' : '';
  }

  function addFiles(list) {
    const problems = [];
    Array.from(list).forEach(f => {
      if (state.files.length >= MAX_FILES) { problems.push(`لم يُضف "${f.name}": الحد الأقصى ${arNum(MAX_FILES)} ملفات.`); return; }
      if (!fileType(f)) { problems.push(`"${f.name}": الصيغة غير مدعومة. المسموح PDF أو JPG أو PNG.`); return; }
      if (f.size > MAX_FILE_BYTES) { problems.push(`"${f.name}": الحجم ${fmtSize(f.size)}، والحد الأقصى ٢ م.ب.`); return; }
      if (state.files.some(x => x.name === f.name && x.size === f.size)) return;
      state.files.push(f);
    });
    $('[data-error-for="attachments"]').textContent = problems.join(' ');
    renderFiles();
  }

  $('#fileInput').addEventListener('change', ev => { addFiles(ev.target.files); ev.target.value = ''; });
  const dz = $('#dropzone');
  ['dragenter', 'dragover'].forEach(t => dz.addEventListener(t, ev => { ev.preventDefault(); dz.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(t => dz.addEventListener(t, () => dz.classList.remove('over')));
  dz.addEventListener('drop', ev => { ev.preventDefault(); if (ev.dataTransfer) addFiles(ev.dataTransfer.files); });

  /* ---------- جمع البيانات ---------- */

  function collect() {
    const noExp = $('#noExperience').checked;
    return {
      fullName: val('fullName').replace(/\s+/g, ' '),
      nationalId: toLatin(val('nationalId')),
      nationality: val('nationality'),
      gender: val('gender'),
      birthDate: val('birthDate'),
      city: val('city'),
      phone: toLatin(val('phone')),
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
        from: $('[data-k="from"]', item).value,
        to: $('[data-k="to"]', item).value,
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
    const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
    const month = ym => {
      const m = /^(\d{4})-(\d{2})$/.exec(ym || '');
      return m ? `${MONTHS[+m[2] - 1]} ${m[1]}` : esc(ym || '');
    };
    const row = (k, v) => v ? `<dt>${k}</dt><dd dir="auto">${esc(v)}</dd>` : '';
    const sec = (title, step, body) => `
      <section class="review-sec">
        <div class="review-sec-head"><h4>${title}</h4><button type="button" class="link-btn" data-goto="${step}">تعديل</button></div>
        ${body}
      </section>`;
    const exps = d.experiences.length
      ? d.experiences.map(x => `<p class="exp"><strong>${esc(x.title)}</strong>، ${esc(x.company)}<br>
          <small>${[month(x.from), x.current ? 'حتى الآن' : month(x.to)].filter(Boolean).join(' إلى ')}</small>
          ${x.tasks ? `<br>${esc(x.tasks)}` : ''}</p>`).join('')
      : '<p class="empty">لا توجد خبرة سابقة</p>';
    const files = state.files.length
      ? `<dl>${state.files.map((f, n) => row(`ملف ${arNum(n + 1)}`, f.name)).join('')}</dl>`
      : '<p class="empty">بدون مرفقات</p>';
    const links = d.links.length
      ? '<ul class="links">' + d.links.map(u => `<li><a href="${esc(u)}" target="_blank" rel="noopener" dir="ltr">${esc(u)}</a></li>`).join('') + '</ul>'
      : '<p class="empty">بدون روابط</p>';

    $('#review').innerHTML = `
      <div class="review-head">
        ${state.photo ? `<img src="${state.photo.dataUrl}" alt="">` : ''}
        <div><h3>${esc(d.fullName)}</h3><p>${esc(d.position)}${d.city ? '، ' + esc(d.city) : ''}</p></div>
      </div>
      ${sec('البيانات الشخصية', 0, `<dl>${row('رقم الهوية', d.nationalId)}${row('الجنسية', d.nationality)}${row('الجنس', d.gender)}${row('تاريخ الميلاد', d.birthDate)}${row('المدينة', d.city)}</dl>`)}
      ${sec('التواصل', 1, `<dl>${row('الجوال', d.phone)}${row('البريد', d.email)}</dl>`)}
      ${sec('التعليم', 2, `<dl>${row('المؤهل', d.educationLevel)}${row('التخصص', d.major)}${row('الجهة', d.institution)}${row('سنة التخرج', d.gradYear)}${row('المعدل', d.gpa)}</dl>`)}
      ${sec('الخبرات', 3, exps)}
      ${sec('الوظيفة والتوفر', 4, `<dl>${row('الوظيفة', d.position)}${row('متاح من', d.availableFrom)}${row('الفترة', d.shift)}${row('مواصلات', d.transport)}${row('المهارات', d.skills)}${row('اللغات', d.languages.map(l => `${l.name} (${l.level})`).join('، '))}${row('نبذة', d.about)}</dl>`)}
      ${sec('المرفقات', 5, files)}
      ${sec('أعمالي', 5, links)}`;
    $$('[data-goto]', $('#review')).forEach(b => b.addEventListener('click', () => show(+b.dataset.goto)));
  }

  /* ---------- الإرسال ---------- */

  async function api(payload) {
    if (DEMO) {
      await sleep(800);
      return payload.action === 'submit' ? { ok: true, id: '1001', token: 'demo' } : { ok: true };
    }
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  function showOnly(id) {
    form.hidden = id !== 'form';
    ['sendingState', 'successState', 'closedState'].forEach(s => { $('#' + s).hidden = s !== id; });
  }

  async function submit() {
    for (let i = 0; i <= LAST; i++) {
      if (errorsFor(i).length) { show(i); validateStep(i); return; }
    }
    $('#formError').textContent = '';

    const data = collect();
    data.consent = true;
    data.website = form.elements.website.value;
    if (state.photo) data.photo = { mimeType: 'image/jpeg', data: state.photo.dataUrl.split(',')[1] };
    data.attachmentsCount = state.files.length;

    showOnly('sendingState');
    $('#sendingTitle').textContent = 'جارٍ إرسال طلبك';
    $('#sendingText').textContent = 'لا تغلق الصفحة.';
    $('#uploadProgress').hidden = true;

    let res;
    try {
      res = await api({ action: 'submit', data });
    } catch (e) {
      res = { ok: false, error: 'تعذّر الاتصال بالخادم. تحقق من الإنترنت ثم اضغط "إرسال الطلب" مرة أخرى.' };
    }

    if (!res.ok) {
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

    // رفع المرفقات: ملفين في نفس الوقت
    const failed = [];
    if (state.files.length) {
      const total = state.files.length;
      let done = 0;
      const progress = () => {
        $('#sendingText').textContent = `تم رفع ${arNum(done)} من ${arNum(total)}`;
        $('#uploadFill').style.width = `${(done / total) * 100}%`;
      };
      $('#sendingTitle').textContent = 'جارٍ رفع المرفقات';
      $('#uploadProgress').hidden = false;
      progress();
      const uploadOne = async f => {
        let ok = false;
        for (let attempt = 0; attempt < 2 && !ok; attempt++) {
          try {
            const r = await api({
              action: 'upload',
              id: res.id,
              token: res.token,
              file: { name: f.name, mimeType: fileType(f), data: await readBase64(f) },
            });
            ok = !!r.ok;
            if (!ok && r.error) break;
          } catch (e) {
            await sleep(1200);
          }
        }
        if (!ok) failed.push(f.name);
        done++;
        progress();
      };
      const queue = state.files.slice();
      const worker = async () => { while (queue.length) await uploadOne(queue.shift()); };
      await Promise.all([worker(), worker()]);
    }

    $('.rail').hidden = true;
    $('#refNumber').textContent = res.id;
    $('#uploadWarning').textContent = failed.length
      ? `تم حفظ طلبك، لكن تعذّر رفع: ${failed.join('، ')}. يمكنك إحضار هذه الملفات عند المقابلة.`
      : '';
    showOnly('successState');
    $('#successState').focus();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ---------- الأحداث ---------- */

  $('#nextBtn').addEventListener('click', next);
  $('#prevBtn').addEventListener('click', () => show(Math.max(0, state.step - 1)));
  form.addEventListener('submit', ev => {
    ev.preventDefault();
    if (state.step !== LAST) { next(); return; }
    submit();
  });
  $$('#railList li').forEach((li, n) => li.addEventListener('click', () => {
    if (n > state.maxStep || n === state.step) return;
    if (n > state.step && !validateStep(state.step)) return;
    show(n);
  }));

  /* ---------- البداية ---------- */

  $('#companyName').textContent = CFG.COMPANY_NAME || '';
  if (CFG.COMPANY_NAME) document.title = `التقديم على الوظائف الموسمية | ${CFG.COMPANY_NAME}`;
  $('#demoBanner').hidden = !DEMO;
  fillSelect($('#nationality'), CFG.NATIONALITIES || [], 'اختر الجنسية');
  fillLists(CFG.DEFAULT_POSITIONS || [], CFG.DEFAULT_CITIES || []);

  try { localStorage.removeItem(OLD_DRAFT_KEY); } catch (e) { /* تجاهل */ }
  if (!$$('.repeat-item', expList).length && !$('#noExperience').checked) addExperience();
  if (!$$('.lang-row', langList).length) {
    addLanguage({ name: 'العربية', level: 'اللغة الأم' });
    addLanguage({ name: 'الإنجليزية', level: 'متوسط' });
  }
  addLink();
  syncNoExperience();
  updatePhotoTag();
  $('#aboutCount').textContent = val('about').length;
  show(state.step);

  loadRemoteConfig();
})();
