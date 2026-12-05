// Roeia Invoice Kit — money math, invoice normalization and amount-in-words.
//
// Money math is frozen by the shared contract and pinned by
// test/vectors.json: every amount is rounded half-up to 2 decimals at each
// stated step, in both the JS and PHP ports, so totals agree exactly.
//
// Amount-in-words (tafqeet) is a self-contained copy of the Roeia Arab Dev
// Kit rules for SAR and EGP, so this package stays zero-dependency.

/**
 * Round half-up (away from zero) to 2 decimals, matching PHP round($x, 2).
 * The toFixed(6) pass removes binary floating-point noise (e.g.
 * 1.005 * 100 = 100.49999...) so decimal half-up behaves as written.
 */
export function round2(value) {
  const n = Number(value) || 0;
  const sign = n < 0 ? -1 : 1;
  return (sign * Math.round(Number((Math.abs(n) * 100).toFixed(6)))) / 100;
}

/** Format an amount with exactly 2 decimals, e.g. "2817.50". */
export function formatMoney(value) {
  return round2(value).toFixed(2);
}

/** Format a quantity without trailing zeros, e.g. 2 -> "2", 2.5 -> "2.5". */
export function formatQty(value) {
  const n = Number(value) || 0;
  return String(parseFloat(n.toFixed(6)));
}

/**
 * Normalize an invoice's date/time into { date, time, timestamp } where
 * date is YYYY-MM-DD, time is HH:mm:ss and timestamp is ISO 8601 UTC
 * (YYYY-MM-DDTHH:mm:ssZ). Accepts date as YYYY-MM-DD or a full ISO
 * datetime, and an optional separate time field.
 */
export function invoiceDateParts(invoice) {
  let date = String(invoice?.date ?? '');
  let time = invoice?.time ? String(invoice.time) : '';
  const tIndex = date.indexOf('T');
  if (tIndex !== -1) {
    if (!time) time = date.slice(tIndex + 1);
    date = date.slice(0, tIndex);
  }
  date = date.slice(0, 10);
  time = time.replace(/Z$/, '').slice(0, 8);
  if (time.length === 5) time += ':00';
  if (!time) time = '00:00:00';
  return { date, time, timestamp: date + 'T' + time + 'Z' };
}

/** Raw line items of an invoice (accepts `items` or `lines`). */
export function invoiceItems(invoice) {
  if (Array.isArray(invoice?.items)) return invoice.items;
  if (Array.isArray(invoice?.lines)) return invoice.lines;
  return [];
}

function normalizeLine(raw) {
  const line = raw ?? {};
  return {
    ...line,
    name: String(line.name ?? line.description ?? ''),
    qty: Number(line.qty ?? line.quantity ?? 1) || 0,
    unitPrice: Number(line.unitPrice ?? line.price ?? 0) || 0,
    vatRate: line.vatRate === undefined || line.vatRate === null ? 15 : Number(line.vatRate) || 0,
    discountPercent:
      line.discountPercent === undefined || line.discountPercent === null
        ? Number(line.discountRate ?? 0) || 0
        : Number(line.discountPercent) || 0,
  };
}

/**
 * Compute per-line amounts and invoice totals.
 *
 * Line: gross = round2(qty * unitPrice);
 * discountAmount = round2(gross * discountPercent / 100);
 * taxable = round2(gross - discountAmount);
 * vatAmount = round2(taxable * vatRate / 100) (vatRate defaults to 15);
 * lineTotal = round2(taxable + vatAmount).
 * Totals: subtotal = sum(taxable), totalVat = sum(vatAmount),
 * totalDiscount = sum(discountAmount),
 * grandTotal = round2(subtotal + totalVat). Each sum is rounded to 2.
 */
export function computeTotals(invoice) {
  const lines = invoiceItems(invoice).map((raw) => {
    const line = normalizeLine(raw);
    const gross = round2(line.qty * line.unitPrice);
    const discountAmount = round2((gross * line.discountPercent) / 100);
    const taxable = round2(gross - discountAmount);
    const vatAmount = round2((taxable * line.vatRate) / 100);
    const lineTotal = round2(taxable + vatAmount);
    return { ...line, gross, discountAmount, taxable, vatAmount, lineTotal };
  });

  const subtotal = round2(lines.reduce((sum, l) => sum + l.taxable, 0));
  const totalVat = round2(lines.reduce((sum, l) => sum + l.vatAmount, 0));
  const totalDiscount = round2(lines.reduce((sum, l) => sum + l.discountAmount, 0));
  const grandTotal = round2(subtotal + totalVat);

  return { lines, subtotal, totalVat, totalDiscount, grandTotal };
}

// ---------------------------------------------------------- amount in words

const ONES = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة'];
const TENS = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
const HUNDREDS = [
  '', 'مئة', 'مئتان', 'ثلاثمئة', 'أربعمئة', 'خمسمئة', 'ستمئة', 'سبعمئة', 'ثمانمئة', 'تسعمئة',
];

// [singular, dual, plural, accusative]
const SCALES = [
  null, // units
  ['ألف', 'ألفان', 'آلاف', 'ألفاً'],
  ['مليون', 'مليونان', 'ملايين', 'مليوناً'],
  ['مليار', 'ملياران', 'مليارات', 'ملياراً'],
];

const CURRENCIES = {
  SAR: {
    nameForms: ['ريال سعودي', 'ريالان سعوديان', 'ريالات سعودية', 'ريالاً سعودياً'],
    subunitForms: { one: 'هللة واحدة', two: 'هللتان', plural: 'هللات', accusative: 'هللة', singular: 'هللة' },
    subunitFactor: 100,
  },
  EGP: {
    nameForms: ['جنيه مصري', 'جنيهان مصريان', 'جنيهات مصرية', 'جنيهاً مصرياً'],
    subunitForms: { one: 'قرش واحد', two: 'قرشان', plural: 'قروش', accusative: 'قرشاً', singular: 'قرش' },
    subunitFactor: 100,
  },
};

function wordsUnder100(n) {
  if (n < 10) return ONES[n];
  if (n === 10) return 'عشرة';
  if (n === 11) return 'أحد عشر';
  if (n === 12) return 'اثنا عشر';
  if (n < 20) return ONES[n - 10] + ' عشر';
  const ten = Math.floor(n / 10);
  const unit = n % 10;
  if (unit === 0) return TENS[ten];
  return ONES[unit] + ' و' + TENS[ten];
}

function wordsUnder1000(n) {
  const hundred = Math.floor(n / 100);
  const rest = n % 100;
  const parts = [];
  if (hundred > 0) parts.push(HUNDREDS[hundred]);
  if (rest > 0) parts.push(wordsUnder100(rest));
  return parts.join(' و');
}

function scaledGroup(group, scaleIndex) {
  const [singular, dual, plural, accusative] = SCALES[scaleIndex];
  if (group === 1) return singular;
  if (group === 2) return dual;
  if (group >= 3 && group <= 10) return wordsUnder1000(group) + ' ' + plural;
  if (group >= 11 && group <= 99) return wordsUnder1000(group) + ' ' + accusative;
  const words = group === 200 ? 'مئتا' : wordsUnder1000(group);
  const rest = group % 100;
  const form = rest >= 11 && rest <= 99 ? accusative : singular;
  return words + ' ' + form;
}

/**
 * Spell an integer in Arabic words: 1234567 ->
 * "مليون ومئتان وأربعة وثلاثون ألفاً وخمسمئة وسبعة وستون".
 * Supports 0..999,999,999,999; throws outside that range or for non-integers.
 */
export function numberToArabicWords(value) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isInteger(n)) {
    throw new TypeError('numberToArabicWords: value must be an integer');
  }
  if (n < 0 || n > 999999999999) {
    throw new RangeError('numberToArabicWords: value must be between 0 and 999999999999');
  }
  if (n === 0) return 'صفر';

  const groups = [];
  let remaining = n;
  for (let scale = 0; scale < 4 && remaining > 0; scale++) {
    const group = remaining % 1000;
    if (group > 0) {
      groups.unshift(scale === 0 ? wordsUnder1000(group) : scaledGroup(group, scale));
    }
    remaining = Math.floor(remaining / 1000);
  }
  return groups.join(' و');
}

function currencyNameForInt(intPart, nameForms) {
  const [singularNom, dual, plural, accusative] = nameForms;
  if (intPart === 1) return singularNom + ' واحد';
  if (intPart === 2) return dual;
  const rest = intPart % 100;
  if (rest >= 3 && rest <= 10) return numberToArabicWords(intPart) + ' ' + plural;
  if (rest >= 11 && rest <= 99) return numberToArabicWords(intPart) + ' ' + accusative;
  return numberToArabicWords(intPart) + ' ' + singularNom;
}

function subunitText(sub, subunitForms) {
  if (sub === 1) return subunitForms.one;
  if (sub === 2) return subunitForms.two;
  if (sub >= 3 && sub <= 10) return numberToArabicWords(sub) + ' ' + subunitForms.plural;
  if (sub >= 11 && sub <= 99) return numberToArabicWords(sub) + ' ' + subunitForms.accusative;
  return numberToArabicWords(sub) + ' ' + subunitForms.singular;
}

/**
 * Spell a money amount in Arabic, cheque style:
 * tafqeet(1234.5, 'SAR') ->
 * "فقط ألف ومئتان وأربعة وثلاثون ريالاً سعودياً وخمسون هللة لا غير".
 * Supported currencies: SAR, EGP. Throws for negative amounts and
 * unknown currencies.
 */
export function tafqeet(amount, currency = 'SAR') {
  const code = String(currency ?? 'SAR').toUpperCase();
  const info = CURRENCIES[code];
  if (!info) throw new Error('tafqeet: unknown currency "' + code + '"');

  const value = typeof amount === 'string' && amount.trim() !== '' ? Number(amount) : amount;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError('tafqeet: amount must be a finite number');
  }
  if (value < 0) throw new RangeError('tafqeet: amount must not be negative');

  const factor = info.subunitFactor;
  const totalMinor = Math.round(Number((value * factor).toFixed(6)));
  const intPart = Math.floor(totalMinor / factor);
  const sub = totalMinor % factor;

  if (intPart === 0 && sub === 0) {
    return 'فقط صفر ' + info.nameForms[0] + ' لا غير';
  }

  const parts = [];
  if (intPart > 0) parts.push(currencyNameForInt(intPart, info.nameForms));
  if (sub > 0) parts.push(subunitText(sub, info.subunitForms));
  return 'فقط ' + parts.join(' و') + ' لا غير';
}

/**
 * Build a computed invoice: normalized date/time, computed line amounts and
 * totals, VAT breakdown and the grand total in Arabic words.
 * Returns the input fields plus { lines, subtotal, totalVat, totalDiscount,
 * grandTotal, amountInWords, timestamp }.
 */
export function createInvoice(input) {
  const invoice = input ?? {};
  const totals = computeTotals(invoice);
  const parts = invoiceDateParts(invoice);
  const currency = invoice.currency ?? 'SAR';
  let amountInWords = '';
  try {
    amountInWords = tafqeet(totals.grandTotal, currency);
  } catch {
    amountInWords = '';
  }
  return {
    ...invoice,
    number: invoice.number ?? '',
    date: parts.date,
    time: parts.time,
    timestamp: parts.timestamp,
    seller: invoice.seller ?? {},
    buyer: invoice.buyer ?? {},
    currency,
    lines: totals.lines,
    items: totals.lines,
    subtotal: totals.subtotal,
    totalVat: totals.totalVat,
    totalDiscount: totals.totalDiscount,
    grandTotal: totals.grandTotal,
    amountInWords,
  };
}
