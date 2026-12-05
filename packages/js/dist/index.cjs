"use strict";
// Roeia Invoice Kit — CommonJS build (bundled from src/ by build.mjs).
const __modules = {};
const __cache = {};
function __require(id) {
  if (__cache[id]) return __cache[id].exports;
  const module = { exports: {} };
  __cache[id] = module;
  __modules[id](module, module.exports, __require);
  return module.exports;
}
__modules['totals'] = function (module, exports, __require) {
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
function round2(value) {
  const n = Number(value) || 0;
  const sign = n < 0 ? -1 : 1;
  return (sign * Math.round(Number((Math.abs(n) * 100).toFixed(6)))) / 100;
}

/** Format an amount with exactly 2 decimals, e.g. "2817.50". */
function formatMoney(value) {
  return round2(value).toFixed(2);
}

/** Format a quantity without trailing zeros, e.g. 2 -> "2", 2.5 -> "2.5". */
function formatQty(value) {
  const n = Number(value) || 0;
  return String(parseFloat(n.toFixed(6)));
}

/**
 * Normalize an invoice's date/time into { date, time, timestamp } where
 * date is YYYY-MM-DD, time is HH:mm:ss and timestamp is ISO 8601 UTC
 * (YYYY-MM-DDTHH:mm:ssZ). Accepts date as YYYY-MM-DD or a full ISO
 * datetime, and an optional separate time field.
 */
function invoiceDateParts(invoice) {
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
function invoiceItems(invoice) {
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
function computeTotals(invoice) {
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
function numberToArabicWords(value) {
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
function tafqeet(amount, currency = 'SAR') {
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
function createInvoice(input) {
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

exports.round2 = round2;
exports.formatMoney = formatMoney;
exports.formatQty = formatQty;
exports.invoiceDateParts = invoiceDateParts;
exports.invoiceItems = invoiceItems;
exports.computeTotals = computeTotals;
exports.numberToArabicWords = numberToArabicWords;
exports.tafqeet = tafqeet;
exports.createInvoice = createInvoice;
};
__modules['zatca'] = function (module, exports, __require) {
// Roeia Invoice Kit — ZATCA Phase 1 QR (TLV) plus the shared byte helpers.
//
// The QR payload is a TLV sequence (tag byte + length byte + UTF-8 bytes)
// base64-encoded. Phase 1 uses tags 1-5: seller name, VAT number,
// timestamp, invoice total, VAT total. Phase 2 tags 6-9 are added by
// buildZatcaQrPhase2 in ubl.js.
//
// UTF-8, base64 and SHA-256 are implemented by hand so the core runs
// identically in Node 18+, browsers, Deno and Bun with zero dependencies,
// and produces byte-identical output to the PHP port.

const { computeTotals, formatMoney, invoiceDateParts } = __require('totals');

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function utf8Encode(str) {
  const bytes = [];
  for (let i = 0; i < str.length; i++) {
    let codePoint = str.charCodeAt(i);
    if (codePoint >= 0xd800 && codePoint <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        codePoint = 0x10000 + ((codePoint - 0xd800) << 10) + (next - 0xdc00);
        i++;
      }
    }
    if (codePoint < 0x80) {
      bytes.push(codePoint);
    } else if (codePoint < 0x800) {
      bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
    } else if (codePoint < 0x10000) {
      bytes.push(
        0xe0 | (codePoint >> 12),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 0x3f),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    }
  }
  return bytes;
}

function utf8Decode(bytes) {
  let result = '';
  let i = 0;
  while (i < bytes.length) {
    const first = bytes[i];
    let codePoint;
    let extra;
    if (first < 0x80) {
      codePoint = first;
      extra = 0;
    } else if ((first & 0xe0) === 0xc0) {
      codePoint = first & 0x1f;
      extra = 1;
    } else if ((first & 0xf0) === 0xe0) {
      codePoint = first & 0x0f;
      extra = 2;
    } else if ((first & 0xf8) === 0xf0) {
      codePoint = first & 0x07;
      extra = 3;
    } else {
      throw new Error('utf8Decode: invalid UTF-8');
    }
    if (i + extra >= bytes.length) throw new Error('utf8Decode: truncated UTF-8');
    for (let j = 1; j <= extra; j++) {
      const cont = bytes[i + j];
      if ((cont & 0xc0) !== 0x80) throw new Error('utf8Decode: invalid UTF-8');
      codePoint = (codePoint << 6) | (cont & 0x3f);
    }
    i += extra + 1;
    if (codePoint <= 0xffff) {
      result += String.fromCharCode(codePoint);
    } else {
      const adjusted = codePoint - 0x10000;
      result += String.fromCharCode(0xd800 + (adjusted >> 10), 0xdc00 + (adjusted & 0x3ff));
    }
  }
  return result;
}

function base64Encode(bytes) {
  let result = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    result += BASE64_ALPHABET[b0 >> 2];
    result += BASE64_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)];
    result += i + 1 < bytes.length ? BASE64_ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)] : '=';
    result += i + 2 < bytes.length ? BASE64_ALPHABET[b2 & 0x3f] : '=';
  }
  return result;
}

function base64Decode(text) {
  const cleaned = String(text ?? '').replace(/\s/g, '');
  if (cleaned.length === 0 || cleaned.length % 4 !== 0) {
    throw new Error('base64Decode: invalid base64');
  }
  const bytes = [];
  for (let i = 0; i < cleaned.length; i += 4) {
    const chunk = cleaned.slice(i, i + 4);
    const values = [];
    let padding = 0;
    for (const ch of chunk) {
      if (ch === '=') {
        padding++;
        values.push(0);
      } else {
        const index = BASE64_ALPHABET.indexOf(ch);
        if (index === -1 || padding > 0) throw new Error('base64Decode: invalid base64');
        values.push(index);
      }
    }
    if (padding > 2) throw new Error('base64Decode: invalid base64');
    if (padding > 0 && i + 4 !== cleaned.length) {
      throw new Error('base64Decode: invalid base64');
    }
    bytes.push((values[0] << 2) | (values[1] >> 4));
    if (padding < 2) bytes.push(((values[1] & 0x0f) << 4) | (values[2] >> 2));
    if (padding < 1) bytes.push(((values[2] & 0x03) << 6) | values[3]);
  }
  return bytes;
}

/** Base64 of the UTF-8 bytes of a string. */
function base64OfText(text) {
  return base64Encode(utf8Encode(String(text)));
}

// ------------------------------------------------------------------ SHA-256

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function rotr(x, n) {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}

function sha256Bytes(inputBytes) {
  const bytes = inputBytes.slice();
  const bitLength = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  // 64-bit big-endian bit length (inputs here are far below 2^32 bits).
  bytes.push(0, 0, 0, 0);
  bytes.push((bitLength >>> 24) & 0xff, (bitLength >>> 16) & 0xff, (bitLength >>> 8) & 0xff, bitLength & 0xff);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;

  const w = new Array(64);
  for (let block = 0; block < bytes.length; block += 64) {
    for (let i = 0; i < 16; i++) {
      const j = block + i * 4;
      w[i] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = (rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0;
      const s1 = (rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const s1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (h + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (s0 + maj) >>> 0;
      h = g; g = f; f = e;
      e = (d + temp1) >>> 0;
      d = c; c = b; b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  const out = [];
  for (const word of [h0, h1, h2, h3, h4, h5, h6, h7]) {
    out.push((word >>> 24) & 0xff, (word >>> 16) & 0xff, (word >>> 8) & 0xff, word & 0xff);
  }
  return out;
}

/** SHA-256 of a string's UTF-8 bytes, as lowercase hex. */
function sha256Hex(text) {
  return sha256Bytes(utf8Encode(String(text)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** SHA-256 of a string's UTF-8 bytes, as base64 of the raw digest bytes. */
function sha256Base64(text) {
  return base64Encode(sha256Bytes(utf8Encode(String(text))));
}

// ------------------------------------------------------------- ZATCA Phase 1

const TAG_NAMES = {
  1: 'sellerName',
  2: 'vatNumber',
  3: 'timestamp',
  4: 'invoiceTotal',
  5: 'vatTotal',
  6: 'invoiceHash',
  7: 'signature',
  8: 'publicKey',
  9: 'certSignature',
};

/**
 * Saudi VAT registration number rule: 15 digits, starting and ending
 * with 3. Returns a boolean; never throws.
 */
function validateSaudiVat(value) {
  const v = String(value ?? '');
  return /^3\d{13}3$/.test(v);
}

/** Encode [[tag, stringValue], ...] pairs as a base64 TLV payload. */
function tlvEncode(pairs) {
  const bytes = [];
  for (const [tag, value] of pairs) {
    const valueBytes = utf8Encode(String(value));
    if (valueBytes.length > 255) {
      throw new RangeError('tlvEncode: value for tag ' + tag + ' exceeds 255 UTF-8 bytes');
    }
    bytes.push(tag, valueBytes.length, ...valueBytes);
  }
  return base64Encode(bytes);
}

function zatcaPhase1Pairs(invoice) {
  const seller = invoice?.seller ?? {};
  const vatNumber = String(seller.vatNumber ?? seller.taxId ?? '');
  if (!validateSaudiVat(vatNumber)) {
    const err = new Error('buildZatcaQr: invalid Saudi VAT number "' + vatNumber + '"');
    err.code = 'INVALID_VAT';
    throw err;
  }
  const totals = computeTotals(invoice);
  const parts = invoiceDateParts(invoice);
  return [
    [1, String(seller.name ?? '')],
    [2, vatNumber],
    [3, parts.timestamp],
    [4, formatMoney(totals.grandTotal)],
    [5, formatMoney(totals.totalVat)],
  ];
}

/**
 * Build the ZATCA Phase 1 QR payload (base64 TLV, tags 1-5) for an
 * invoice. Throws an Error with .code === 'INVALID_VAT' when the seller
 * VAT number fails the Saudi rule (15 digits, starts/ends with 3).
 */
function buildZatcaQr(invoice) {
  return tlvEncode(zatcaPhase1Pairs(invoice));
}

/**
 * Parse a ZATCA QR payload (Phase 1 or Phase 2). Returns
 * { sellerName, vatNumber, timestamp, invoiceTotal, vatTotal } plus, when
 * present, { invoiceHash, signature, publicKey, certSignature } for tags
 * 6-9. Returns null on any malformed input (bad base64, truncated TLV,
 * duplicate known tag, invalid UTF-8, or a missing tag 1-5).
 */
function parseZatcaQr(base64) {
  let bytes;
  try {
    bytes = base64Decode(base64);
  } catch {
    return null;
  }
  const fields = {};
  let offset = 0;
  while (offset < bytes.length) {
    if (offset + 1 >= bytes.length) return null;
    const tag = bytes[offset];
    const length = bytes[offset + 1];
    const start = offset + 2;
    const end = start + length;
    if (end > bytes.length) return null;
    const name = TAG_NAMES[tag];
    if (name !== undefined) {
      if (fields[name] !== undefined) return null;
      try {
        fields[name] = utf8Decode(bytes.slice(start, end));
      } catch {
        return null;
      }
    }
    offset = end;
  }
  for (const required of ['sellerName', 'vatNumber', 'timestamp', 'invoiceTotal', 'vatTotal']) {
    if (fields[required] === undefined) return null;
  }
  return fields;
}

exports.utf8Encode = utf8Encode;
exports.utf8Decode = utf8Decode;
exports.base64Encode = base64Encode;
exports.base64Decode = base64Decode;
exports.base64OfText = base64OfText;
exports.sha256Bytes = sha256Bytes;
exports.sha256Hex = sha256Hex;
exports.sha256Base64 = sha256Base64;
exports.validateSaudiVat = validateSaudiVat;
exports.tlvEncode = tlvEncode;
exports.zatcaPhase1Pairs = zatcaPhase1Pairs;
exports.buildZatcaQr = buildZatcaQr;
exports.parseZatcaQr = parseZatcaQr;
};
__modules['ubl'] = function (module, exports, __require) {
// Roeia Invoice Kit — ZATCA Phase 2 (SANDBOX-GRADE).
//
// HONEST LIMITS: this module generates UBL 2.1 invoice XML, an invoice
// hash / PIH chain, and a MOCK signature. It does NOT produce a
// ZATCA-compliant signed invoice: there is no CSID, no real XAdES
// signature, and no production submission. Real Phase 2 onboarding
// requires a CSID from ZATCA and C14N canonicalization over the signed
// document; here the hash is taken over the XML exactly as emitted
// (documented simplification). The JS and PHP ports emit byte-identical
// XML for the same input — that parity is pinned by the shared vectors.

const { computeTotals, formatMoney, formatQty, invoiceDateParts, round2 } = __require('totals');
const { base64OfText, sha256Base64, sha256Hex, tlvEncode, zatcaPhase1Pairs } = __require('zatca');

/**
 * PIH (Previous Invoice Hash) for the first invoice in a chain:
 * base64 of the raw SHA-256 bytes of "0"
 * (hex 5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9).
 */
const INITIAL_PIH = 'X+zrZv/IbzjZUnhsbWlsecLbwjndTpG0ZynXOif7V+k=';

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function generateUuid() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const hex = '0123456789abcdef';
  let out = '';
  for (let i = 0; i < 36; i++) {
    if (i === 8 || i === 13 || i === 18 || i === 23) out += '-';
    else if (i === 14) out += '4';
    else if (i === 19) out += hex[(Math.floor(Math.random() * 4) + 8) & 0xf];
    else out += hex[Math.floor(Math.random() * 16)];
  }
  return out;
}

function postalAddressLines(lines, level, address, defaultCountry) {
  const addr = address ?? {};
  const hasAny = addr.street || addr.city || addr.postalCode || addr.country || defaultCountry;
  if (!hasAny) return;
  lines.push('  '.repeat(level) + '<cac:PostalAddress>');
  if (addr.street) lines.push('  '.repeat(level + 1) + '<cbc:StreetName>' + escapeXml(addr.street) + '</cbc:StreetName>');
  if (addr.city) lines.push('  '.repeat(level + 1) + '<cbc:CityName>' + escapeXml(addr.city) + '</cbc:CityName>');
  if (addr.postalCode) lines.push('  '.repeat(level + 1) + '<cbc:PostalZone>' + escapeXml(addr.postalCode) + '</cbc:PostalZone>');
  const country = addr.country ?? defaultCountry;
  if (country) {
    lines.push('  '.repeat(level + 1) + '<cac:Country>');
    lines.push('  '.repeat(level + 2) + '<cbc:IdentificationCode>' + escapeXml(country) + '</cbc:IdentificationCode>');
    lines.push('  '.repeat(level + 1) + '</cac:Country>');
  }
  lines.push('  '.repeat(level) + '</cac:PostalAddress>');
}

function partyTaxSchemeLines(lines, level, vatNumber) {
  if (!vatNumber) return;
  lines.push('  '.repeat(level) + '<cac:PartyTaxScheme>');
  lines.push('  '.repeat(level + 1) + '<cbc:CompanyID>' + escapeXml(vatNumber) + '</cbc:CompanyID>');
  lines.push('  '.repeat(level + 1) + '<cac:TaxScheme>');
  lines.push('  '.repeat(level + 2) + '<cbc:ID>VAT</cbc:ID>');
  lines.push('  '.repeat(level + 1) + '</cac:TaxScheme>');
  lines.push('  '.repeat(level) + '</cac:PartyTaxScheme>');
}

function taxCategoryLines(lines, level, vatRate) {
  lines.push('  '.repeat(level) + '<cbc:ID>' + (Number(vatRate) === 0 ? 'Z' : 'S') + '</cbc:ID>');
  lines.push('  '.repeat(level) + '<cbc:Percent>' + formatMoney(vatRate) + '</cbc:Percent>');
  lines.push('  '.repeat(level) + '<cac:TaxScheme>');
  lines.push('  '.repeat(level + 1) + '<cbc:ID>VAT</cbc:ID>');
  lines.push('  '.repeat(level) + '</cac:TaxScheme>');
}

/**
 * Build a UBL 2.1 Invoice XML string (sandbox-grade Phase 2 shape).
 *
 * opts: { icv = 1, previousInvoiceHash = INITIAL_PIH, uuid (generated
 * when omitted), invoiceType = 'simplified' | 'standard' }.
 * Simplified uses ProfileID "reporting:1.0" and InvoiceTypeCode
 * name="0200000"; standard uses "clearance:1.0" and name="0100000".
 * Formatting is frozen for JS/PHP byte parity: XML declaration, 2-space
 * indent, amounts with 2 decimals, trailing newline.
 */
function buildUblXml(invoice, opts = {}) {
  const inv = invoice ?? {};
  const options = opts ?? {};
  const totals = computeTotals(inv);
  const parts = invoiceDateParts(inv);
  const currency = inv.currency ?? 'SAR';
  const invoiceType = options.invoiceType === 'standard' ? 'standard' : 'simplified';
  const profileId = invoiceType === 'standard' ? 'clearance:1.0' : 'reporting:1.0';
  const typeCodeName = invoiceType === 'standard' ? '0100000' : '0200000';
  const uuid = options.uuid ? String(options.uuid) : generateUuid();
  const icv = options.icv === undefined || options.icv === null ? 1 : options.icv;
  const pih = options.previousInvoiceHash ? String(options.previousInvoiceHash) : INITIAL_PIH;

  const seller = inv.seller ?? {};
  const buyer = inv.buyer ?? {};
  const sellerVat = seller.vatNumber ?? seller.taxId ?? '';
  const buyerVat = buyer.vatNumber ?? buyer.taxId ?? '';

  // One TaxSubtotal per distinct VAT rate, in first-seen order.
  const groups = [];
  const groupByRate = new Map();
  for (const line of totals.lines) {
    const key = String(line.vatRate);
    if (!groupByRate.has(key)) {
      const group = { vatRate: line.vatRate, taxable: 0, vatAmount: 0 };
      groupByRate.set(key, group);
      groups.push(group);
    }
    const group = groupByRate.get(key);
    group.taxable = round2(group.taxable + line.taxable);
    group.vatAmount = round2(group.vatAmount + line.vatAmount);
  }

  const lines = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push('<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">');
  lines.push('  <cbc:ProfileID>' + profileId + '</cbc:ProfileID>');
  lines.push('  <cbc:ID>' + escapeXml(inv.number ?? '') + '</cbc:ID>');
  lines.push('  <cbc:UUID>' + escapeXml(uuid) + '</cbc:UUID>');
  lines.push('  <cbc:IssueDate>' + escapeXml(parts.date) + '</cbc:IssueDate>');
  lines.push('  <cbc:IssueTime>' + escapeXml(parts.time) + '</cbc:IssueTime>');
  lines.push('  <cbc:InvoiceTypeCode name="' + typeCodeName + '">388</cbc:InvoiceTypeCode>');
  lines.push('  <cbc:DocumentCurrencyCode>' + escapeXml(currency) + '</cbc:DocumentCurrencyCode>');
  lines.push('  <cbc:TaxCurrencyCode>' + escapeXml(currency) + '</cbc:TaxCurrencyCode>');

  lines.push('  <cac:AdditionalDocumentReference>');
  lines.push('    <cbc:ID>ICV</cbc:ID>');
  lines.push('    <cbc:UUID>' + escapeXml(icv) + '</cbc:UUID>');
  lines.push('  </cac:AdditionalDocumentReference>');

  lines.push('  <cac:AdditionalDocumentReference>');
  lines.push('    <cbc:ID>PIH</cbc:ID>');
  lines.push('    <cac:Attachment>');
  lines.push('      <cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">' + escapeXml(pih) + '</cbc:EmbeddedDocumentBinaryObject>');
  lines.push('    </cac:Attachment>');
  lines.push('  </cac:AdditionalDocumentReference>');

  lines.push('  <cac:AccountingSupplierParty>');
  lines.push('    <cac:Party>');
  postalAddressLines(lines, 3, seller.address, 'SA');
  partyTaxSchemeLines(lines, 3, sellerVat ? String(sellerVat) : '');
  if (seller.name) {
    lines.push('      <cac:PartyLegalEntity>');
    lines.push('        <cbc:RegistrationName>' + escapeXml(seller.name) + '</cbc:RegistrationName>');
    lines.push('      </cac:PartyLegalEntity>');
  }
  lines.push('    </cac:Party>');
  lines.push('  </cac:AccountingSupplierParty>');

  lines.push('  <cac:AccountingCustomerParty>');
  lines.push('    <cac:Party>');
  if (buyer.address) postalAddressLines(lines, 3, buyer.address, null);
  partyTaxSchemeLines(lines, 3, buyerVat ? String(buyerVat) : '');
  if (buyer.name) {
    lines.push('      <cac:PartyLegalEntity>');
    lines.push('        <cbc:RegistrationName>' + escapeXml(buyer.name) + '</cbc:RegistrationName>');
    lines.push('      </cac:PartyLegalEntity>');
  }
  lines.push('    </cac:Party>');
  lines.push('  </cac:AccountingCustomerParty>');

  lines.push('  <cac:TaxTotal>');
  lines.push('    <cbc:TaxAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(totals.totalVat) + '</cbc:TaxAmount>');
  for (const group of groups) {
    lines.push('    <cac:TaxSubtotal>');
    lines.push('      <cbc:TaxableAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(group.taxable) + '</cbc:TaxableAmount>');
    lines.push('      <cbc:TaxAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(group.vatAmount) + '</cbc:TaxAmount>');
    lines.push('      <cac:TaxCategory>');
    taxCategoryLines(lines, 4, group.vatRate);
    lines.push('      </cac:TaxCategory>');
    lines.push('    </cac:TaxSubtotal>');
  }
  lines.push('  </cac:TaxTotal>');

  lines.push('  <cac:LegalMonetaryTotal>');
  lines.push('    <cbc:LineExtensionAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(totals.subtotal) + '</cbc:LineExtensionAmount>');
  lines.push('    <cbc:TaxExclusiveAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(totals.subtotal) + '</cbc:TaxExclusiveAmount>');
  lines.push('    <cbc:TaxInclusiveAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(totals.grandTotal) + '</cbc:TaxInclusiveAmount>');
  lines.push('    <cbc:AllowanceTotalAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(totals.totalDiscount) + '</cbc:AllowanceTotalAmount>');
  lines.push('    <cbc:PayableAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(totals.grandTotal) + '</cbc:PayableAmount>');
  lines.push('  </cac:LegalMonetaryTotal>');

  totals.lines.forEach((line, index) => {
    lines.push('  <cac:InvoiceLine>');
    lines.push('    <cbc:ID>' + (index + 1) + '</cbc:ID>');
    lines.push('    <cbc:InvoicedQuantity unitCode="PCE">' + formatQty(line.qty) + '</cbc:InvoicedQuantity>');
    lines.push('    <cbc:LineExtensionAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(line.taxable) + '</cbc:LineExtensionAmount>');
    lines.push('    <cac:TaxTotal>');
    lines.push('      <cbc:TaxAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(line.vatAmount) + '</cbc:TaxAmount>');
    lines.push('      <cbc:RoundingAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(line.lineTotal) + '</cbc:RoundingAmount>');
    lines.push('    </cac:TaxTotal>');
    if (line.discountPercent > 0) {
      lines.push('    <cac:AllowanceCharge>');
      lines.push('      <cbc:ChargeIndicator>false</cbc:ChargeIndicator>');
      lines.push('      <cbc:Amount currencyID="' + escapeXml(currency) + '">' + formatMoney(line.discountAmount) + '</cbc:Amount>');
      lines.push('    </cac:AllowanceCharge>');
    }
    lines.push('    <cac:Item>');
    lines.push('      <cbc:Name>' + escapeXml(line.name) + '</cbc:Name>');
    lines.push('      <cac:ClassifiedTaxCategory>');
    taxCategoryLines(lines, 4, line.vatRate);
    lines.push('      </cac:ClassifiedTaxCategory>');
    lines.push('    </cac:Item>');
    lines.push('    <cac:Price>');
    lines.push('      <cbc:PriceAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(line.unitPrice) + '</cbc:PriceAmount>');
    lines.push('    </cac:Price>');
    lines.push('  </cac:InvoiceLine>');
  });

  lines.push('</Invoice>');
  return lines.join('\n') + '\n';
}

/**
 * Invoice hash: SHA-256 hex of the XML exactly as emitted.
 * Sandbox simplification — real ZATCA hashing uses C14N canonicalization
 * over the signed document with UBLExtensions removed.
 */
function hashInvoice(xml) {
  return sha256Hex(String(xml));
}

/** PIH value for the next invoice: base64 of the raw SHA-256 of this XML. */
function pihOf(xml) {
  return sha256Base64(String(xml));
}

function replaceFirst(text, search, replacement) {
  const index = text.indexOf(search);
  if (index === -1) return text;
  return text.slice(0, index) + replacement + text.slice(index + search.length);
}

/**
 * MOCK signer (sandbox only). Returns { signedXml, signatureValue,
 * certificateHash, invoiceHash, publicKey, certSignature, mock: true }.
 *
 * signatureValue is base64(SHA-256(xml + 'ROEIA-MOCK')) — deterministic
 * and clearly not a real signature. signedXml gains a UBLExtensions
 * placeholder and a cac:Signature block. This is NOT a ZATCA-compliant
 * signature and carries no CSID; production signing needs real ZATCA
 * onboarding. opts.certificatePem, when given, only changes
 * certificateHash (SHA-256 hex of the PEM text).
 */
function signInvoiceMock(xml, opts = {}) {
  const source = String(xml);
  const options = opts ?? {};
  const signatureValue = sha256Base64(source + 'ROEIA-MOCK');
  const certificateHash = sha256Hex(options.certificatePem ?? 'ROEIA-MOCK-CERTIFICATE');
  const invoiceHash = pihOf(source);
  const publicKey = base64OfText('ROEIA-MOCK-KEY');
  const certSignature = sha256Base64('ROEIA-MOCK-CERT-SIGNATURE');

  const extensions = [
    '  <ext:UBLExtensions>',
    '    <ext:UBLExtension>',
    '      <ext:ExtensionURI>urn:oasis:names:specification:ubl:dsig:enveloped:xades</ext:ExtensionURI>',
    '      <ext:ExtensionContent>',
    '        <!-- MOCK signature (sandbox only): not ZATCA-compliant, no CSID. -->',
    '        <ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#">',
    '          <ds:SignatureValue>' + signatureValue + '</ds:SignatureValue>',
    '          <ds:KeyInfo>',
    '            <ds:X509Data>',
    '              <ds:X509Certificate>ROEIA-MOCK-CERTIFICATE</ds:X509Certificate>',
    '            </ds:X509Data>',
    '          </ds:KeyInfo>',
    '        </ds:Signature>',
    '      </ext:ExtensionContent>',
    '    </ext:UBLExtension>',
    '  </ext:UBLExtensions>',
  ].join('\n');

  const signatureBlock = [
    '  <cac:Signature>',
    '    <cbc:ID>urn:oasis:names:specification:signature:1</cbc:ID>',
    '    <cbc:SignatureMethod>urn:oasis:names:specification:ubl:dsig:enveloped:xades</cbc:SignatureMethod>',
    '  </cac:Signature>',
  ].join('\n');

  let signedXml = replaceFirst(
    source,
    '<Invoice xmlns=',
    '<Invoice xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2" xmlns=',
  );
  const rootEnd = signedXml.indexOf('>\n', signedXml.indexOf('<Invoice'));
  if (rootEnd !== -1) {
    signedXml = signedXml.slice(0, rootEnd + 2) + extensions + '\n' + signedXml.slice(rootEnd + 2);
  }
  signedXml = replaceFirst(signedXml, '\n</Invoice>', '\n' + signatureBlock + '\n</Invoice>');

  return { signedXml, signatureValue, certificateHash, invoiceHash, publicKey, certSignature, mock: true };
}

/**
 * ZATCA Phase 2 QR payload (sandbox-grade): Phase 1 tags 1-5 plus
 * tag 6 invoice hash (base64), tag 7 signature (base64), tag 8 public
 * key (base64, mock value from the mock signer) and tag 9 certificate
 * signature (base64, mock). `signed` is the result of signInvoiceMock.
 * Throws INVALID_VAT like buildZatcaQr when the seller VAT is invalid.
 */
function buildZatcaQrPhase2(invoice, signed) {
  const signedObj = signed ?? {};
  const pairs = zatcaPhase1Pairs(invoice);
  const invoiceHash = signedObj.invoiceHash ?? pihOf(signedObj.signedXml ?? '');
  pairs.push([6, String(invoiceHash)]);
  pairs.push([7, String(signedObj.signatureValue ?? '')]);
  pairs.push([8, String(signedObj.publicKey ?? base64OfText('ROEIA-MOCK-KEY'))]);
  pairs.push([9, String(signedObj.certSignature ?? sha256Base64('ROEIA-MOCK-CERT-SIGNATURE'))]);
  return tlvEncode(pairs);
}

exports.INITIAL_PIH = INITIAL_PIH;
exports.escapeXml = escapeXml;
exports.buildUblXml = buildUblXml;
exports.hashInvoice = hashInvoice;
exports.pihOf = pihOf;
exports.signInvoiceMock = signInvoiceMock;
exports.buildZatcaQrPhase2 = buildZatcaQrPhase2;
};
__modules['eta'] = function (module, exports, __require) {
// Roeia Invoice Kit — Egyptian ETA (e-invoicing) document builder.
//
// HONEST LIMITS: buildEtaDocument produces the ETA invoice JSON document
// shape and validateEtaDocument checks it locally. Submission here is a
// MOCK client only — no network call is made. Real ETA submission needs
// ETA portal credentials and a signing token (USB token / HSM) plus the
// document signature step, none of which this sandbox kit performs.

const { computeTotals, invoiceDateParts, round2 } = __require('totals');
const { sha256Hex } = __require('zatca');

function etaAddress(address, includeBranch) {
  const addr = address ?? {};
  const out = {};
  if (includeBranch) out.branchID = String(addr.branchID ?? '0');
  out.country = String(addr.country ?? 'EG');
  if (addr.governate) out.governate = String(addr.governate);
  if (addr.regionCity) out.regionCity = String(addr.regionCity);
  if (addr.street) out.street = String(addr.street);
  if (addr.buildingNumber) out.buildingNumber = String(addr.buildingNumber);
  return out;
}

/**
 * Build an ETA invoice JSON document (documentType "I", version "1.0")
 * from a kit invoice. Amounts follow the frozen money math; VAT is
 * reported as tax type T1 / subType V009. taxpayerActivityCode defaults
 * to "6201".
 */
function buildEtaDocument(invoice) {
  const inv = invoice ?? {};
  const totals = computeTotals(inv);
  const parts = invoiceDateParts(inv);
  const seller = inv.seller ?? {};
  const buyer = inv.buyer ?? {};

  const invoiceLines = totals.lines.map((line, index) => {
    const itemCode = String(line.itemCode ?? 'EGS-' + String(index + 1).padStart(3, '0'));
    return {
      description: line.name,
      itemType: 'EGS',
      itemCode,
      unitType: String(line.unitType ?? 'EA'),
      quantity: line.qty,
      internalCode: String(line.internalCode ?? itemCode),
      salesTotal: line.gross,
      total: line.lineTotal,
      valueDifference: 0,
      totalTaxableFees: 0,
      netTotal: line.taxable,
      itemsDiscount: line.discountAmount,
      unitValue: { currencySold: 'EGP', amountEGP: line.unitPrice },
      discount: { rate: line.discountPercent, amount: line.discountAmount },
      taxableItems: [
        { taxType: 'T1', amount: line.vatAmount, subType: 'V009', rate: line.vatRate },
      ],
    };
  });

  const receiver = {
    type: String(buyer.type ?? 'B'),
    name: String(buyer.name ?? ''),
    address: etaAddress(buyer.address, false),
  };
  const buyerId = buyer.taxId ?? buyer.vatNumber;
  if (buyerId) receiver.id = String(buyerId);

  const doc = {
    issuer: {
      type: 'B',
      id: String(seller.taxId ?? seller.vatNumber ?? ''),
      name: String(seller.name ?? ''),
      address: etaAddress(seller.address, true),
    },
    receiver,
    documentType: 'I',
    documentTypeVersion: '1.0',
    dateTimeIssued: parts.timestamp,
    taxpayerActivityCode: String(inv.activityCode ?? '6201'),
    internalID: String(inv.number ?? ''),
    invoiceLines,
    totalDiscountAmount: totals.totalDiscount,
    totalSalesAmount: round2(totals.subtotal + totals.totalDiscount),
    netAmount: totals.subtotal,
    totalAmount: totals.grandTotal,
    extraDiscountAmount: 0,
    totalItemsDiscountAmount: totals.totalDiscount,
    taxTotals: [{ taxType: 'T1', amount: totals.totalVat }],
  };
  if (inv.purchaseOrderReference) doc.purchaseOrderReference = String(inv.purchaseOrderReference);
  return doc;
}

function closeTo(a, b) {
  return Math.abs(Number(a) - Number(b)) <= 0.01;
}

/**
 * Validate an ETA document locally: required fields, issuer tax id
 * (9 digits), and totals consistency recomputed from the lines.
 * Returns { valid, errors } with stable English error strings.
 */
function validateEtaDocument(doc) {
  const errors = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return { valid: false, errors: ['document must be an object'] };
  }

  const issuer = doc.issuer ?? {};
  if (!/^\d{9}$/.test(String(issuer.id ?? ''))) errors.push('issuer.id must be 9 digits');
  if (!issuer.name) errors.push('issuer.name is required');
  if (!issuer.type) errors.push('issuer.type is required');

  const receiver = doc.receiver ?? {};
  if (!receiver.name) errors.push('receiver.name is required');
  if (!receiver.type) errors.push('receiver.type is required');

  if (doc.documentType !== 'I') errors.push('documentType must be "I"');
  if (!doc.documentTypeVersion) errors.push('documentTypeVersion is required');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(String(doc.dateTimeIssued ?? ''))) {
    errors.push('dateTimeIssued must be ISO 8601 UTC');
  }
  if (!doc.internalID) errors.push('internalID is required');
  if (!doc.taxpayerActivityCode) errors.push('taxpayerActivityCode is required');

  const lines = Array.isArray(doc.invoiceLines) ? doc.invoiceLines : [];
  if (lines.length === 0) errors.push('invoiceLines must not be empty');

  let sumSales = 0;
  let sumNet = 0;
  let sumDiscount = 0;
  let sumTax = 0;
  let sumTotal = 0;

  lines.forEach((line, i) => {
    const label = 'invoiceLines[' + i + ']';
    if (!line.description) errors.push(label + '.description is required');
    const qty = Number(line.quantity);
    const unitPrice = Number(line.unitValue?.amountEGP);
    if (!Number.isFinite(qty) || qty <= 0) errors.push(label + '.quantity must be positive');
    if (!Number.isFinite(unitPrice)) errors.push(label + '.unitValue.amountEGP is required');

    const gross = round2(qty * unitPrice);
    if (!closeTo(line.salesTotal, gross)) errors.push(label + '.salesTotal does not match quantity * unitValue');
    const discountAmount = Number(line.itemsDiscount ?? 0);
    const net = round2(gross - discountAmount);
    if (!closeTo(line.netTotal, net)) errors.push(label + '.netTotal does not match salesTotal - itemsDiscount');

    let lineTax = 0;
    const taxableItems = Array.isArray(line.taxableItems) ? line.taxableItems : [];
    for (const item of taxableItems) {
      const expectedTax = round2((net * Number(item.rate ?? 0)) / 100);
      if (!closeTo(item.amount, expectedTax)) errors.push(label + '.taxableItems amount does not match netTotal * rate');
      lineTax = round2(lineTax + Number(item.amount ?? 0));
    }
    if (!closeTo(line.total, round2(net + lineTax))) errors.push(label + '.total does not match netTotal + tax');

    sumSales = round2(sumSales + Number(line.salesTotal ?? 0));
    sumNet = round2(sumNet + Number(line.netTotal ?? 0));
    sumDiscount = round2(sumDiscount + discountAmount);
    sumTax = round2(sumTax + lineTax);
    sumTotal = round2(sumTotal + Number(line.total ?? 0));
  });

  if (lines.length > 0) {
    if (!closeTo(doc.totalSalesAmount, sumSales)) errors.push('totalSalesAmount does not match sum of salesTotal');
    if (!closeTo(doc.netAmount, sumNet)) errors.push('netAmount does not match sum of netTotal');
    if (!closeTo(doc.totalDiscountAmount, sumDiscount)) errors.push('totalDiscountAmount does not match sum of itemsDiscount');
    if (!closeTo(doc.totalAmount, sumTotal)) errors.push('totalAmount does not match sum of line totals');
    const taxTotal = Array.isArray(doc.taxTotals)
      ? doc.taxTotals.reduce((sum, t) => round2(sum + Number(t.amount ?? 0)), 0)
      : 0;
    if (!closeTo(taxTotal, sumTax)) errors.push('taxTotals does not match sum of taxableItems');
  }

  return { valid: errors.length === 0, errors };
}

// ------------------------------------------------------------ mock submission

function canonicalNumber(n) {
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  return String(parseFloat(n.toFixed(6)));
}

/**
 * Deterministic JSON serialization (sorted keys, stable numbers) used
 * only for mock-submission hashing, so JS and PHP derive the same
 * submission id for the same document.
 */
function canonicalJson(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number') return Number.isFinite(value) ? canonicalNumber(value) : 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map((v) => canonicalJson(v)).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}

function mockUuid(hash) {
  const variant = ['8', '9', 'a', 'b'][parseInt(hash[16], 16) % 4];
  return (
    hash.slice(0, 8) + '-' + hash.slice(8, 12) + '-4' + hash.slice(13, 16) +
    '-' + variant + hash.slice(17, 20) + '-' + hash.slice(20, 32)
  );
}

/**
 * MOCK ETA submission (no network). Deterministic: the same document
 * always yields the same submissionId ('MOCK-' + first 16 hex chars of
 * SHA-256 of the canonical JSON), a hash-derived document uuid and longId.
 * Real submission requires ETA portal credentials and a signing token.
 */
function etaSubmitMock(doc) {
  const hash = sha256Hex(canonicalJson(doc ?? {}));
  return {
    submissionId: 'MOCK-' + hash.slice(0, 16),
    acceptedDocuments: [
      {
        uuid: mockUuid(hash),
        longId: hash.slice(0, 32).toUpperCase(),
        internalId: String(doc?.internalID ?? ''),
      },
    ],
    rejectedDocuments: [],
    mock: true,
  };
}

/** Mock ETA client with the same deterministic behaviour as etaSubmitMock. */
class MockEtaClient {
  submit(doc) {
    return etaSubmitMock(doc);
  }
}

exports.buildEtaDocument = buildEtaDocument;
exports.validateEtaDocument = validateEtaDocument;
exports.canonicalJson = canonicalJson;
exports.etaSubmitMock = etaSubmitMock;
exports.MockEtaClient = MockEtaClient;
};
__modules['html'] = function (module, exports, __require) {
// Roeia Invoice Kit — printable standalone HTML invoice.
//
// renderInvoiceHtml returns one self-contained HTML string (inline CSS,
// no external assets) suitable for saving or printing. All user text is
// HTML-escaped. The QR payload is shown honestly as a Base64 text box:
// drawing an actual QR symbol needs a QR library, which this
// zero-dependency kit deliberately does not bundle — pass the payload
// (or let it be computed) to any QR renderer to draw the symbol.

const { computeTotals, formatMoney, formatQty, invoiceDateParts, tafqeet } = __require('totals');
const { buildZatcaQr } = __require('zatca');

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const LABELS = {
  ar: {
    title: 'فاتورة ضريبية',
    invoiceNo: 'رقم الفاتورة',
    date: 'التاريخ',
    seller: 'البائع',
    buyer: 'المشتري',
    taxId: 'الرقم الضريبي',
    item: 'الصنف',
    qty: 'الكمية',
    unitPrice: 'سعر الوحدة',
    discount: 'الخصم',
    taxable: 'الخاضع للضريبة',
    vat: 'ضريبة القيمة المضافة',
    lineTotal: 'الإجمالي',
    subtotal: 'الإجمالي قبل الضريبة',
    totalDiscount: 'إجمالي الخصم',
    totalVat: 'إجمالي الضريبة',
    grandTotal: 'الإجمالي المستحق',
    inWords: 'المبلغ كتابة',
    scanQr: 'امسح رمز QR',
    qrNote: 'حمولة رمز QR (نص Base64) — اربط أي مكتبة QR لرسم الرمز نفسه.',
  },
  en: {
    title: 'Tax Invoice',
    invoiceNo: 'Invoice No.',
    date: 'Date',
    seller: 'Seller',
    buyer: 'Buyer',
    taxId: 'Tax ID',
    item: 'Item',
    qty: 'Qty',
    unitPrice: 'Unit Price',
    discount: 'Discount',
    taxable: 'Taxable',
    vat: 'VAT',
    lineTotal: 'Total',
    subtotal: 'Subtotal',
    totalDiscount: 'Total Discount',
    totalVat: 'Total VAT',
    grandTotal: 'Grand Total',
    inWords: 'Amount in words',
    scanQr: 'Scan the QR code',
    qrNote: 'QR payload (Base64 text) — plug in any QR library to draw the symbol itself.',
  },
};

function addressText(address, lang) {
  const addr = address ?? {};
  const parts = [addr.street, addr.city, addr.regionCity, addr.governate, addr.buildingNumber, addr.postalCode, addr.country]
    .filter((p) => p !== undefined && p !== null && String(p) !== '')
    .map((p) => String(p));
  return parts.join(lang === 'ar' ? '، ' : ', ');
}

function partyBlock(title, party, lang, labels) {
  const taxId = party?.vatNumber ?? party?.taxId ?? '';
  const address = addressText(party?.address, lang);
  const rows = ['<section class="party">', '<h2>' + escapeHtml(title) + '</h2>'];
  rows.push('<p class="party-name">' + escapeHtml(party?.name ?? '') + '</p>');
  if (taxId) rows.push('<p>' + escapeHtml(labels.taxId) + ': <span dir="ltr">' + escapeHtml(taxId) + '</span></p>');
  if (address) rows.push('<p>' + escapeHtml(address) + '</p>');
  rows.push('</section>');
  return rows.join('\n');
}

/**
 * Render a print-ready standalone HTML invoice.
 * opts: { qrBase64 (computed as a ZATCA Phase 1 payload when omitted and
 * the seller VAT is valid), lang = 'ar' | 'en', dir (defaults to rtl for
 * ar, ltr for en) }.
 */
function renderInvoiceHtml(invoice, opts = {}) {
  const inv = invoice ?? {};
  const options = opts ?? {};
  const lang = options.lang === 'en' ? 'en' : 'ar';
  const dir = options.dir ?? (lang === 'ar' ? 'rtl' : 'ltr');
  const labels = LABELS[lang];
  const totals = computeTotals(inv);
  const parts = invoiceDateParts(inv);
  const currency = inv.currency ?? 'SAR';

  let qrBase64 = options.qrBase64 ? String(options.qrBase64) : '';
  if (!qrBase64) {
    try {
      qrBase64 = buildZatcaQr(inv);
    } catch {
      qrBase64 = '';
    }
  }

  let amountInWords = '';
  if (lang === 'ar') {
    try {
      amountInWords = tafqeet(totals.grandTotal, currency);
    } catch {
      amountInWords = '';
    }
  }

  const rows = totals.lines
    .map((line, index) => [
      '<tr>',
      '<td>' + (index + 1) + '</td>',
      '<td>' + escapeHtml(line.name) + '</td>',
      '<td>' + formatQty(line.qty) + '</td>',
      '<td>' + formatMoney(line.unitPrice) + '</td>',
      '<td>' + formatMoney(line.discountAmount) + '</td>',
      '<td>' + formatMoney(line.taxable) + '</td>',
      '<td>' + formatMoney(line.vatAmount) + '</td>',
      '<td>' + formatMoney(line.lineTotal) + '</td>',
      '</tr>',
    ].join(''))
    .join('\n');

  const qrBlock = qrBase64
    ? [
        '<div class="qr">',
        '<p class="qr-title">' + escapeHtml(labels.scanQr) + '</p>',
        '<code dir="ltr">' + escapeHtml(qrBase64) + '</code>',
        '<p class="qr-note">' + escapeHtml(labels.qrNote) + '</p>',
        '</div>',
      ].join('\n')
    : '';

  const wordsBlock = amountInWords
    ? '<p class="words">' + escapeHtml(labels.inWords) + ': ' + escapeHtml(amountInWords) + '</p>'
    : '';

  return [
    '<!DOCTYPE html>',
    '<html lang="' + lang + '" dir="' + escapeHtml(dir) + '">',
    '<head>',
    '<meta charset="utf-8">',
    '<title>' + escapeHtml(labels.title) + ' ' + escapeHtml(inv.number ?? '') + '</title>',
    '<style>',
    'body{font-family:system-ui,"Segoe UI",Tahoma,Arial,sans-serif;margin:24px;color:#14202e;background:#fff}',
    '.invoice{max-width:820px;margin:0 auto;border:1px solid #d7dee8;border-radius:12px;padding:28px}',
    'h1{font-size:22px;margin:0 0 4px}',
    'h2{font-size:15px;margin:0 0 6px;color:#0b3b66}',
    '.meta{color:#4a5a6d;font-size:14px;margin:2px 0}',
    '.parties{display:flex;gap:24px;flex-wrap:wrap;margin:20px 0}',
    '.party{flex:1 1 260px;border:1px solid #e4eaf1;border-radius:8px;padding:14px}',
    '.party-name{font-weight:700;font-size:16px;margin:0 0 6px}',
    '.party p{margin:3px 0;font-size:14px}',
    'table{width:100%;border-collapse:collapse;margin:16px 0;font-size:14px}',
    'th,td{border:1px solid #d7dee8;padding:8px;text-align:start}',
    'th{background:#eef3f8}',
    '.totals{margin-inline-start:auto;width:min(360px,100%)}',
    '.totals td:last-child{text-align:end;font-variant-numeric:tabular-nums}',
    '.grand td{font-weight:800;background:#eef3f8}',
    '.words{font-size:14px;background:#f7fafc;border:1px dashed #b9c7d6;border-radius:8px;padding:10px}',
    '.qr{margin-top:20px;border:2px solid #14202e;border-radius:8px;padding:14px;text-align:center}',
    '.qr-title{font-weight:700;margin:0 0 8px}',
    '.qr code{display:block;word-break:break-all;font-size:12px;background:#f2f5f8;padding:10px;border-radius:6px}',
    '.qr-note{font-size:12px;color:#4a5a6d;margin:8px 0 0}',
    '@media print{body{margin:0}.invoice{border:none}}',
    '</style>',
    '</head>',
    '<body>',
    '<main class="invoice">',
    '<h1>' + escapeHtml(labels.title) + '</h1>',
    '<p class="meta">' + escapeHtml(labels.invoiceNo) + ': <span dir="ltr">' + escapeHtml(inv.number ?? '') + '</span></p>',
    '<p class="meta">' + escapeHtml(labels.date) + ': <span dir="ltr">' + escapeHtml(parts.date + ' ' + parts.time) + '</span></p>',
    '<div class="parties">',
    partyBlock(labels.seller, inv.seller ?? {}, lang, labels),
    partyBlock(labels.buyer, inv.buyer ?? {}, lang, labels),
    '</div>',
    '<table>',
    '<thead><tr><th>#</th><th>' + escapeHtml(labels.item) + '</th><th>' + escapeHtml(labels.qty) + '</th><th>' + escapeHtml(labels.unitPrice) + '</th><th>' + escapeHtml(labels.discount) + '</th><th>' + escapeHtml(labels.taxable) + '</th><th>' + escapeHtml(labels.vat) + '</th><th>' + escapeHtml(labels.lineTotal) + '</th></tr></thead>',
    '<tbody>',
    rows,
    '</tbody>',
    '</table>',
    '<table class="totals">',
    '<tr><td>' + escapeHtml(labels.subtotal) + '</td><td>' + formatMoney(totals.subtotal) + ' ' + escapeHtml(currency) + '</td></tr>',
    '<tr><td>' + escapeHtml(labels.totalDiscount) + '</td><td>' + formatMoney(totals.totalDiscount) + ' ' + escapeHtml(currency) + '</td></tr>',
    '<tr><td>' + escapeHtml(labels.totalVat) + '</td><td>' + formatMoney(totals.totalVat) + ' ' + escapeHtml(currency) + '</td></tr>',
    '<tr class="grand"><td>' + escapeHtml(labels.grandTotal) + '</td><td>' + formatMoney(totals.grandTotal) + ' ' + escapeHtml(currency) + '</td></tr>',
    '</table>',
    wordsBlock,
    qrBlock,
    '</main>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

exports.escapeHtml = escapeHtml;
exports.renderInvoiceHtml = renderInvoiceHtml;
};
__modules['index'] = function (module, exports, __require) {
// Roeia Invoice Kit — unified Saudi ZATCA + Egyptian ETA e-invoicing toolkit.
//
// SANDBOX LIMITS (plainly): ZATCA Phase 2 here is sandbox-grade — UBL XML,
// hash/PIH chaining and a mock signer. There is no CSID and no production
// submission. ETA submission is a mock client. Production use needs real
// ZATCA onboarding (CSID) and ETA portal credentials with a signing token.
//
// Zero runtime dependencies; runs in Node 18+, browsers, Deno and Bun.
// The PHP port (packages/php) mirrors this API and is proven byte-identical
// for UBL output by the shared vectors in test/vectors.json.

const __mod_totals = __require('totals');
exports.computeTotals = __mod_totals.computeTotals;
exports.createInvoice = __mod_totals.createInvoice;
exports.formatMoney = __mod_totals.formatMoney;
exports.formatQty = __mod_totals.formatQty;
exports.invoiceDateParts = __mod_totals.invoiceDateParts;
exports.invoiceItems = __mod_totals.invoiceItems;
exports.numberToArabicWords = __mod_totals.numberToArabicWords;
exports.round2 = __mod_totals.round2;
exports.tafqeet = __mod_totals.tafqeet;
const __mod_zatca = __require('zatca');
exports.base64Decode = __mod_zatca.base64Decode;
exports.base64Encode = __mod_zatca.base64Encode;
exports.base64OfText = __mod_zatca.base64OfText;
exports.buildZatcaQr = __mod_zatca.buildZatcaQr;
exports.parseZatcaQr = __mod_zatca.parseZatcaQr;
exports.sha256Base64 = __mod_zatca.sha256Base64;
exports.sha256Bytes = __mod_zatca.sha256Bytes;
exports.sha256Hex = __mod_zatca.sha256Hex;
exports.tlvEncode = __mod_zatca.tlvEncode;
exports.utf8Decode = __mod_zatca.utf8Decode;
exports.utf8Encode = __mod_zatca.utf8Encode;
exports.validateSaudiVat = __mod_zatca.validateSaudiVat;
exports.zatcaPhase1Pairs = __mod_zatca.zatcaPhase1Pairs;
const __mod_ubl = __require('ubl');
exports.INITIAL_PIH = __mod_ubl.INITIAL_PIH;
exports.buildUblXml = __mod_ubl.buildUblXml;
exports.buildZatcaQrPhase2 = __mod_ubl.buildZatcaQrPhase2;
exports.escapeXml = __mod_ubl.escapeXml;
exports.hashInvoice = __mod_ubl.hashInvoice;
exports.pihOf = __mod_ubl.pihOf;
exports.signInvoiceMock = __mod_ubl.signInvoiceMock;
const __mod_eta = __require('eta');
exports.MockEtaClient = __mod_eta.MockEtaClient;
exports.buildEtaDocument = __mod_eta.buildEtaDocument;
exports.canonicalJson = __mod_eta.canonicalJson;
exports.etaSubmitMock = __mod_eta.etaSubmitMock;
exports.validateEtaDocument = __mod_eta.validateEtaDocument;
const __mod_html = __require('html');
exports.escapeHtml = __mod_html.escapeHtml;
exports.renderInvoiceHtml = __mod_html.renderInvoiceHtml;

};
module.exports = __require('index');
