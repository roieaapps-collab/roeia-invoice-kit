// Roeia Invoice Kit — demo playground logic
// Runs the real library source copied into ./lib/ from packages/js/src
// (money math, ZATCA Phase 1/2-sandbox, ETA, printable HTML).
import {
  computeTotals, buildZatcaQr, parseZatcaQr, validateSaudiVat,
  buildUblXml, hashInvoice, pihOf, signInvoiceMock, buildZatcaQrPhase2,
  buildEtaDocument, validateEtaDocument, etaSubmitMock, renderInvoiceHtml,
  INITIAL_PIH,
} from './lib/index.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ---------- Samples (from test/vectors.json) ----------
const SAMPLES = {
  inv1: {
    number: 'INV-1001', date: '2026-12-05', time: '10:30:00', currency: 'SAR',
    seller: { name: 'شركة رؤية للبرمجيات', vatNumber: '310122393500003', address: { street: 'طريق الملك فهد', city: 'الرياض', postalCode: '12212', country: 'SA' } },
    buyer: { name: 'عميل تجريبي', vatNumber: '300000000000003' },
    items: [
      { name: 'خدمة تطوير تطبيق', qty: 2, unitPrice: 1000, vatRate: 15 },
      { name: 'دعم فني شهري', qty: 1, unitPrice: 500, vatRate: 15, discountPercent: 10 },
    ],
  },
  inv2: {
    number: 'INV-2001', date: '2026-12-01', time: '09:00:00', currency: 'SAR',
    seller: { name: 'Roeia Store', vatNumber: '310122393500003', address: { street: 'King Fahd Rd', city: 'Riyadh', postalCode: '12212', country: 'SA' } },
    buyer: { name: 'Walk-in' },
    items: [
      { name: 'Coffee 250g', qty: 3, unitPrice: 33.33, vatRate: 15 },
      { name: 'Free sample', qty: 1, unitPrice: 10, vatRate: 0 },
      { name: 'Service hours', qty: 2.5, unitPrice: 120, vatRate: 15, discountPercent: 5 },
    ],
  },
  etaInv: {
    number: 'EG-5001', date: '2026-12-05', time: '12:00:00', currency: 'EGP', activityCode: '6201',
    seller: { name: 'شركة رؤية مصر', taxId: '123456789', address: { buildingNumber: '10', country: 'EG', governate: 'Cairo', regionCity: 'Nasr City', street: 'Abbas El Akkad' } },
    buyer: { name: 'عميل مصري', taxId: '29901011234567', type: 'P' },
    items: [
      { name: 'اشتراك شهري', qty: 1, unitPrice: 1000, vatRate: 14, itemCode: 'EGS-001' },
      { name: 'رسوم إعداد', qty: 2, unitPrice: 250, vatRate: 14, discountPercent: 20, itemCode: 'EGS-002' },
    ],
  },
};

let state = structuredClone(SAMPLES.inv1);
let signed = null; // last mock-sign result for current XML

// ---------- Helpers ----------
const ICON_OK = '<svg class="result-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.2"/><path d="m8.2 12.4 2.6 2.7 5-5.6"/></svg>';
const ICON_ERR = '<svg class="result-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.2"/><path d="m9 9 6 6M15 9l-6 6"/></svg>';
const ICON_INFO = '<svg class="result-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.2"/><path d="M12 11v5"/><path d="M12 7.6v.2"/></svg>';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmtMoney(n, currency) {
  const cur = currency === 'EGP' ? 'ج.م' : 'ر.س';
  const num = Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${num} ${cur}`;
}
function setResult(el, kind, title, bodyHtml = '') {
  el.classList.remove('is-valid', 'is-invalid');
  if (kind === 'valid') el.classList.add('is-valid');
  if (kind === 'invalid') el.classList.add('is-invalid');
  const icon = kind === 'valid' ? ICON_OK : kind === 'invalid' ? ICON_ERR : ICON_INFO;
  el.innerHTML = `<p class="result-title">${icon}${esc(title)}</p>${bodyHtml}`;
}
function tintXml(xml) {
  return esc(xml)
    .replace(/(&lt;\?xml[\s\S]*?\?&gt;)/, '<span class="tok-attr">$1</span>')
    .replace(/(&lt;\/?)([A-Za-z:]+)/g, '$1<span class="tok-tag">$2</span>')
    .replace(/([A-Za-z:]+)=(&quot;[^&]*?&quot;)/g, '<span class="tok-attr">$1</span>=<span class="tok-str">$2</span>');
}
// Translate the library's stable English ETA validation errors for the Arabic UI.
const ETA_ERRORS_AR = [
  [/issuer\.id must be 9 digits/, 'الرقم الضريبي للمُصدر يجب أن يكون 9 أرقام (رقم التسجيل المصري)'],
  [/issuer\.name is required/, 'اسم المُصدر مفقود'],
  [/receiver\.name is required/, 'اسم المستقبِل مفقود'],
  [/internalID is required/, 'الرقم الداخلي للفاتورة مفقود'],
  [/invoiceLines must not be empty/, 'يجب وجود سطر واحد على الأقل'],
  [/does not match|must be|is required/, 'قيمة غير متسقة مع بقية المستند'],
];
function etaErrorAr(msg) {
  for (const [re, ar] of ETA_ERRORS_AR) if (re.test(msg)) return ar;
  return msg;
}
function etaErrorsHtml(errors) {
  return `<ul class="error-list">${errors.map((e) => `<li>${esc(etaErrorAr(e))}</li>`).join('')}</ul>`;
}
function tintJson(json) {
  return esc(json)
    .replace(/(&quot;[^&]+?&quot;)(\s*:)/g, '<span class="tok-key">$1</span>$2')
    .replace(/:\s*(-?\d+(?:\.\d+)?)/g, ': <span class="tok-num">$1</span>');
}

// ---------- Builder ----------
const itemsBody = $('#items-body');

function renderItems() {
  itemsBody.innerHTML = '';
  state.items.forEach((it, idx) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td data-label="الصنف"><input class="text-input item-name" type="text" value="${esc(it.name)}" aria-label="اسم الصنف ${idx + 1}"></td>
      <td data-label="الكمية"><input class="text-input ltr-input item-qty" type="number" dir="ltr" inputmode="decimal" step="any" min="0" value="${it.qty}" aria-label="كمية الصنف ${idx + 1}"></td>
      <td data-label="السعر"><input class="text-input ltr-input item-price" type="number" dir="ltr" inputmode="decimal" step="any" min="0" value="${it.unitPrice}" aria-label="سعر الصنف ${idx + 1}"></td>
      <td data-label="ضريبة %"><input class="text-input ltr-input item-vat" type="number" dir="ltr" inputmode="decimal" step="any" min="0" value="${it.vatRate ?? (state.currency === 'EGP' ? 14 : 15)}" aria-label="نسبة ضريبة الصنف ${idx + 1}"></td>
      <td data-label="خصم %"><input class="text-input ltr-input item-disc" type="number" dir="ltr" inputmode="decimal" step="any" min="0" max="100" value="${it.discountPercent || 0}" aria-label="خصم الصنف ${idx + 1}"></td>
      <td class="item-total" data-total data-label="إجمالي السطر"></td>
      <td data-label=""><button type="button" class="remove-btn" aria-label="حذف الصنف ${idx + 1}" ${state.items.length === 1 ? 'disabled' : ''}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m3 0-1 13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1L6 7"/></svg>
      </button></td>`;
    const on = (cls, key, num = true) => {
      tr.querySelector(cls).addEventListener('input', (e) => {
        state.items[idx][key] = num ? (parseFloat(e.target.value) || 0) : e.target.value;
        update();
      });
    };
    on('.item-name', 'name', false);
    on('.item-qty', 'qty');
    on('.item-price', 'unitPrice');
    on('.item-vat', 'vatRate');
    on('.item-disc', 'discountPercent');
    tr.querySelector('.remove-btn').addEventListener('click', () => {
      state.items.splice(idx, 1);
      renderItems();
      update();
    });
    itemsBody.appendChild(tr);
  });
}

function syncHeaderFields() {
  $('#f-number').value = state.number || '';
  $('#f-date').value = state.date || '';
  $('#f-seller').value = state.seller.name || '';
  $('#f-vat').value = state.currency === 'EGP' ? (state.seller.taxId || '') : (state.seller.vatNumber || '');
  $('#f-buyer').value = state.buyer.name || '';
  $('#f-buyer-vat').value = state.currency === 'EGP' ? (state.buyer.taxId || '') : (state.buyer.vatNumber || '');
  $('#f-vat-label').textContent = state.currency === 'EGP' ? 'الرقم الضريبي المصري (9 أرقام)' : 'الرقم الضريبي (15 رقماً)';
  $('#f-vat-hint').textContent = state.currency === 'EGP'
    ? 'رقم التسجيل الضريبي لدى مصلحة الضرائب المصرية'
    : 'يبدأ وينتهي بـ 3 — قاعدة الرقم الضريبي السعودي';
  $$('#currency-tabs .pill-tab').forEach((b) => {
    const active = b.dataset.currency === state.currency;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-pressed', String(active));
  });
}

function loadSample(key) {
  state = structuredClone(SAMPLES[key]);
  signed = null;
  syncHeaderFields();
  renderItems();
  update();
}

// ---------- Outputs ----------
let updateSeq = 0;
async function update() {
  const seq = ++updateSeq;
  const t = computeTotals(state);
  const cur = state.currency;

  // Totals panel + per-row totals
  $('#t-subtotal').textContent = fmtMoney(t.subtotal, cur);
  $('#t-discount').textContent = fmtMoney(t.totalDiscount, cur);
  $('#t-vat').textContent = fmtMoney(t.totalVat, cur);
  $('#t-grand').textContent = fmtMoney(t.grandTotal, cur);
  $$('#items-body [data-total]').forEach((cell, i) => {
    cell.textContent = fmtMoney(t.lines[i] ? t.lines[i].lineTotal : 0, cur);
  });

  // Hero mini card
  $('#hero-seller').textContent = state.seller.name || '—';
  $('#hero-number').textContent = state.number || '—';
  $('#hero-total').textContent = fmtMoney(t.grandTotal, cur);
  $('#hero-vat').textContent = fmtMoney(t.totalVat, cur);

  // ZATCA QR
  const qrState = $('#qr-state');
  let qr = null;
  if (cur === 'EGP') {
    setResult(qrState, 'info', 'العملة مصرية — رمز ZATCA خاص بالسعودية',
      '<p class="result-note">بدّل العملة إلى ريال سعودي SAR لإنشاء رمز ZATCA، أو استخدم تبويب ETA JSON للمستند المصري.</p>');
    $('#qr-payload').textContent = '—';
    $('#qr-fields').innerHTML = '<tr><td colspan="3">غير متاح للعملة المصرية</td></tr>';
    $('#hero-qr').textContent = 'ETA — راجع تبويب ETA JSON';
  } else {
    try {
      qr = buildZatcaQr(state);
      const parsed = parseZatcaQr(qr);
      setResult(qrState, 'valid', 'الرمز صالح — تم إنشاؤه وقراءته راجعاً بنجاح',
        '<p class="result-note">الرقم الضريبي صحيح، والحمولة قابلة للقراءة: كل الحقول الخمسة مطابقة للفاتورة.</p>');
      $('#qr-payload').textContent = qr;
      $('#hero-qr').textContent = qr;
      const rows = [
        [1, 'اسم البائع', parsed.sellerName],
        [2, 'الرقم الضريبي', parsed.vatNumber],
        [3, 'وقت الفاتورة', parsed.timestamp],
        [4, 'الإجمالي شامل الضريبة', parsed.invoiceTotal],
        [5, 'قيمة الضريبة', parsed.vatTotal],
      ];
      $('#qr-fields').innerHTML = rows.map(([tag, name, val]) =>
        `<tr><td><span class="tag-badge">${tag}</span></td><td>${esc(name)}</td><td><bdi class="ltr-num" dir="ltr">${esc(val)}</bdi></td></tr>`).join('');
    } catch (e) {
      setResult(qrState, 'invalid', 'لا يمكن إنشاء الرمز — الرقم الضريبي غير صحيح',
        `<p class="result-note">${esc(e.message || 'تحقق من الرقم الضريبي: 15 رقماً يبدأ وينتهي بـ 3.')}</p>`);
      $('#qr-payload').textContent = '—';
      $('#qr-fields').innerHTML = '<tr><td colspan="3">صحّح الرقم الضريبي لعرض الحقول</td></tr>';
      $('#hero-qr').textContent = '—';
    }
  }

  // UBL XML + hash + PIH
  const xml = buildUblXml(state, { icv: 1 });
  $('#xml-out').innerHTML = tintXml(xml);
  const [hash, pih] = await Promise.all([hashInvoice(xml), pihOf(xml)]);
  if (seq !== updateSeq) return;
  $('#xml-hash').textContent = hash;
  $('#xml-pih').textContent = INITIAL_PIH;
  if (!signed) {
    setResult($('#sign-result'), 'info', 'لم يتم التوقيع بعد',
      `<p class="result-note">اضغط «توقيع تجريبي Mock» لإضافة كتلة التوقيع التجريبية. بصمة هذه الفاتورة (PIH للفاتورة التالية): <bdi class="ltr-num" dir="ltr">${esc(pih)}</bdi></p>`);
  }

  // ETA JSON + validation
  const etaDoc = buildEtaDocument(state);
  const etaJson = JSON.stringify(etaDoc, null, 2);
  $('#eta-out').innerHTML = tintJson(etaJson);
  const check = validateEtaDocument(etaDoc);
  if (check.valid) {
    setResult($('#eta-validate'), 'valid', 'مستند ETA صالح',
      '<p class="result-note">كل الحقول المطلوبة موجودة والإجماليات متسقة مع مجموع الأسطر والضريبة.</p>');
  } else {
    const hint = cur === 'SAR'
      ? '<p class="result-note">الفاتورة الحالية سعودية: مستند ETA يحتاج رقم تسجيل ضريبي مصري (9 أرقام). حمّل المثال المصري etaInv أو بدّل العملة إلى EGP لتجربة ETA كاملة.</p>'
      : '<p class="result-note">صحّح الحقول أعلاه في منشئ الفاتورة وسيُعاد التحقق فوراً.</p>';
    setResult($('#eta-validate'), 'invalid', 'مستند ETA يحتاج تصحيحاً',
      etaErrorsHtml(check.errors) + hint);
  }
  if (!$('#eta-response').dataset.done) {
    setResult($('#eta-response'), 'info', 'لم يتم الإرسال التجريبي بعد',
      '<p class="result-note">اضغط «إرسال تجريبي Mock» لرؤية شكل رد مصلحة الضرائب — دون أي اتصال فعلي.</p>');
  }

  // Printable invoice
  const html = renderInvoiceHtml(state, { qrBase64: qr || undefined });
  $('#print-frame').srcdoc = html;
}

// ---------- Wire header fields ----------
$('#f-number').addEventListener('input', (e) => { state.number = e.target.value; update(); });
$('#f-date').addEventListener('input', (e) => { state.date = e.target.value; update(); });
$('#f-seller').addEventListener('input', (e) => { state.seller.name = e.target.value; update(); });
$('#f-vat').addEventListener('input', (e) => {
  if (state.currency === 'EGP') state.seller.taxId = e.target.value.trim();
  else state.seller.vatNumber = e.target.value.trim();
  update();
});
$('#f-buyer').addEventListener('input', (e) => { state.buyer.name = e.target.value; update(); });
$('#f-buyer-vat').addEventListener('input', (e) => {
  if (state.currency === 'EGP') state.buyer.taxId = e.target.value.trim();
  else state.buyer.vatNumber = e.target.value.trim() || undefined;
  update();
});
$('#add-item').addEventListener('click', () => {
  state.items.push({ name: 'صنف جديد', qty: 1, unitPrice: 100, vatRate: state.currency === 'EGP' ? 14 : 15, discountPercent: 0 });
  renderItems();
  update();
  const inputs = $$('#items-body .item-name');
  inputs[inputs.length - 1]?.focus();
});
$$('[data-sample]').forEach((b) => b.addEventListener('click', () => loadSample(b.dataset.sample)));
$$('#currency-tabs .pill-tab').forEach((b) => b.addEventListener('click', () => {
  const next = b.dataset.currency;
  if (next === state.currency) return;
  const from = state.currency === 'EGP' ? 14 : 15;
  const to = next === 'EGP' ? 14 : 15;
  state.currency = next;
  state.items.forEach((it) => { if (it.vatRate === from || it.vatRate === undefined) it.vatRate = to; });
  if (next === 'EGP') {
    if (!state.seller.taxId) state.seller.taxId = '123456789';
    state.seller.address = { buildingNumber: '10', country: 'EG', governate: 'Cairo', regionCity: 'Nasr City', street: 'Abbas El Akkad' };
    state.activityCode = state.activityCode || '6201';
  } else {
    if (!validateSaudiVat(state.seller.vatNumber || '')) state.seller.vatNumber = '310122393500003';
    state.seller.address = { street: 'طريق الملك فهد', city: 'الرياض', postalCode: '12212', country: 'SA' };
  }
  signed = null;
  delete $('#eta-response').dataset.done;
  syncHeaderFields();
  renderItems();
  update();
}));

// ---------- Output tabs ----------
$$('#output-tabs .pill-tab').forEach((tab) => tab.addEventListener('click', () => {
  $$('#output-tabs .pill-tab').forEach((t2) => {
    const active = t2 === tab;
    t2.classList.toggle('is-active', active);
    t2.setAttribute('aria-selected', String(active));
  });
  $$('[data-output-panel]').forEach((p) => {
    const active = p.dataset.outputPanel === tab.dataset.output;
    p.classList.toggle('is-active', active);
    p.hidden = !active;
  });
}));

// ---------- Mock sign ----------
$('#mock-sign-btn').addEventListener('click', async () => {
  const xml = buildUblXml(state, { icv: 1 });
  signed = await signInvoiceMock(xml);
  const qr2 = state.currency === 'SAR' && validateSaudiVat(state.seller.vatNumber || '')
    ? await buildZatcaQrPhase2(state, signed) : null;
  $('#xml-out').innerHTML = tintXml(signed.signedXml);
  setResult($('#sign-result'), 'valid', 'تم التوقيع التجريبي (Mock) — ليست شهادة CSID',
    `<dl class="result-details">
       <div class="result-detail"><dt>قيمة التوقيع التجريبية</dt><dd><bdi class="ltr-num" dir="ltr">${esc(signed.signatureValue)}</bdi></dd></div>
       <div class="result-detail"><dt>بصمة الشهادة التجريبية</dt><dd><bdi class="ltr-num" dir="ltr">${esc(signed.certificateHash)}</bdi></dd></div>
       ${qr2 ? `<div class="result-detail"><dt>حمولة QR مرحلة 2 (وسوم 1–9)</dt><dd><bdi class="ltr-num" dir="ltr">${esc(qr2)}</bdi></dd></div>` : ''}
     </dl>
     <p class="result-note">التوقيع الإنتاجي يحتاج شهادة CSID من إعداد ZATCA وموقّع XAdES بالمفتاح الخاص.</p>`);
});

// ---------- ETA mock submit ----------
$('#eta-submit-btn').addEventListener('click', async () => {
  const doc = buildEtaDocument(state);
  const check = validateEtaDocument(doc);
  const el = $('#eta-response');
  el.dataset.done = '1';
  if (!check.valid) {
    setResult(el, 'invalid', 'الإرسال التجريبي مرفوض — المستند غير صالح',
      etaErrorsHtml(check.errors) + '<p class="result-note">حمّل المثال المصري etaInv أو بدّل العملة إلى EGP ثم أعد الإرسال التجريبي.</p>');
    return;
  }
  const res = await etaSubmitMock(doc);
  setResult(el, 'valid', 'قُبل المستند تجريبياً (Mock)',
    `<dl class="result-details">
       <div class="result-detail"><dt>رقم الإرسال</dt><dd><bdi class="ltr-num" dir="ltr">${esc(res.submissionId)}</bdi></dd></div>
       <div class="result-detail"><dt>UUID المستند</dt><dd><bdi class="ltr-num" dir="ltr">${esc(res.acceptedDocuments[0].uuid)}</bdi></dd></div>
       <div class="result-detail"><dt>الرقم الداخلي</dt><dd><bdi class="ltr-num" dir="ltr">${esc(res.acceptedDocuments[0].internalId)}</bdi></dd></div>
     </dl>
     <p class="result-note">رد تجريبي (Mock) — لم يتم الإرسال إلى مصلحة الضرائب المصرية. الإنتاج يحتاج بيانات بوابة ETA وتوقيعاً بتوكن معتمد.</p>`);
});

// ---------- Print ----------
$('#print-btn').addEventListener('click', () => {
  const frame = $('#print-frame');
  frame.contentWindow?.focus();
  frame.contentWindow?.print();
});

// ---------- Code + install tabs ----------
function wireTabs(tabSel, panelAttr, key) {
  $$(tabSel).forEach((tab) => tab.addEventListener('click', () => {
    $$(tabSel).forEach((t2) => {
      const active = t2 === tab;
      t2.classList.toggle('is-active', active);
      t2.setAttribute('aria-selected', String(active));
    });
    $$(`[${panelAttr}]`).forEach((p) => {
      const active = p.getAttribute(panelAttr) === tab.dataset[key];
      p.classList.toggle('is-active', active);
      p.hidden = !active;
    });
  }));
}
wireTabs('#code-tabs .pill-tab', 'data-code-panel', 'code');
wireTabs('#install-tabs .pill-tab', 'data-install-panel', 'install');

// ---------- Copy buttons ----------
$$('[data-copy], [data-copy-target]').forEach((btn) => btn.addEventListener('click', async () => {
  const text = btn.dataset.copy || document.getElementById(btn.dataset.copyTarget)?.textContent || '';
  try { await navigator.clipboard.writeText(text.trim()); } catch { /* clipboard unavailable */ }
  const old = btn.textContent;
  btn.textContent = 'تم النسخ';
  btn.classList.add('is-copied');
  setTimeout(() => { btn.textContent = old; btn.classList.remove('is-copied'); }, 1600);
}));

// ---------- Reveal on scroll ----------
const io = new IntersectionObserver((entries) => {
  entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
}, { threshold: 0.08 });
$$('.reveal').forEach((el) => io.observe(el));

// ---------- Init ----------
syncHeaderFields();
renderItems();
update();
