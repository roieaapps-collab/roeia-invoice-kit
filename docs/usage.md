# مرجع الاستخدام الكامل — Roeia Invoice Kit

كل الدوال متاحة بنفس الأسماء في JavaScript وPHP (في PHP كدوال ساكنة على الصنف `Roeia\InvoiceKit\InvoiceKit`). النتائج متطابقة بين اللغتين ومثبتة بمتجهات اختبار مشتركة.

## شكل مدخلات الفاتورة

كل الدوال تقبل كائن فاتورة واحداً بهذا الشكل:

| الحقل | النوع | مطلوب؟ | الوصف |
|---|---|---|---|
| `number` | string | نعم | رقم الفاتورة، مثل `INV-1001` |
| `date` | string | نعم | تاريخ الإصدار `YYYY-MM-DD` |
| `time` | string | لا | وقت الإصدار `HH:mm:ss` (افتراضياً `00:00:00`) |
| `currency` | `'SAR' \| 'EGP'` | لا | عملة الفاتورة (افتراضياً `SAR`) |
| `activityCode` | string | لا | كود نشاط المكلّف لـ ETA (افتراضياً `6201`) |
| `seller.name` | string | نعم | اسم البائع / المُصدر |
| `seller.vatNumber` | string | للسعودية | الرقم الضريبي السعودي (15 رقماً يبدأ وينتهي بـ 3) |
| `seller.taxId` | string | لمصر | الرقم الضريبي المصري (9 أرقام) |
| `seller.address` | object | لا | `street`, `city`, `postalCode`, `country` — ولمصر أيضاً `governate`, `regionCity`, `buildingNumber` |
| `buyer.name` | string | نعم | اسم المشتري / المستقبِل |
| `buyer.vatNumber` | string | لا | الرقم الضريبي السعودي للمشتري |
| `buyer.taxId` | string | لا | رقم المشتري الضريبي أو القومي (مصر) |
| `buyer.type` | `'B' \| 'P'` | لا | نوع المستقبِل لـ ETA: شركة أو فرد (افتراضياً `P`) |
| `items[]` | array | نعم | أسطر الفاتورة (انظر الجدول التالي) |

### أسطر الفاتورة `items[]`

| الحقل | النوع | مطلوب؟ | الوصف |
|---|---|---|---|
| `name` | string | نعم | وصف الصنف أو الخدمة |
| `qty` | number | نعم | الكمية (تقبل الكسور مثل 2.5) |
| `unitPrice` | number | نعم | سعر الوحدة قبل الضريبة |
| `vatRate` | number | لا | نسبة الضريبة % (افتراضياً 15؛ 14 لمصر، 0 للمعفى) |
| `discountPercent` | number | لا | نسبة الخصم % (افتراضياً 0) |
| `itemCode` | string | لا | كود الصنف لـ ETA (افتراضياً `EGS-001`…) |

### قواعد الحساب (موحّدة في اللغتين)

كل المبالغ تُقرَّب نصف-لأعلى لرقمين عشريين في كل خطوة:

```
gross          = round2(qty × unitPrice)
discountAmount = round2(gross × discountPercent / 100)
taxable        = round2(gross − discountAmount)
vatAmount      = round2(taxable × vatRate / 100)
lineTotal      = round2(taxable + vatAmount)
subtotal       = Σ taxable        totalVat = Σ vatAmount
totalDiscount  = Σ discountAmount grandTotal = round2(subtotal + totalVat)
```

## الدوال

### `computeTotals(invoice)`

يحسب إجماليات الفاتورة وأسطرها.

- **يعيد:** `{ lines, subtotal, totalVat, totalDiscount, grandTotal }` حيث كل سطر في `lines` يحمل حقوله الأصلية مضافاً إليها `gross`, `discountAmount`, `taxable`, `vatAmount`, `lineTotal`.

```js
const t = computeTotals(invoice);
// t.grandTotal === 2817.5  (للفاتورة التجريبية السعودية)
```

### `buildZatcaQr(invoice)`

ينشئ حمولة QR للمرحلة الأولى من ZATCA (TLV وسوم 1–5 ثم Base64).

- **يعيد:** string (Base64)
- **يرمي:** خطأ برمز `INVALID_VAT` إذا كان `seller.vatNumber` غير صحيح (في PHP: `InvalidArgumentException`).

### `parseZatcaQr(base64)`

يقرأ حمولة QR راجعاً إلى حقولها.

- **يعيد:** `{ sellerName, vatNumber, timestamp, invoiceTotal, vatTotal }` أو `null` عند تلف الحمولة.

### `validateSaudiVat(v)`

- **يعيد:** `true` إذا كان الرقم 15 رقماً يبدأ وينتهي بـ 3، وإلا `false`.

### `buildUblXml(invoice, opts)`

ينتج ملف UBL 2.1 XML للمرحلة الثانية (تجريبي). خيارات `opts`:

| الخيار | الوصف |
|---|---|
| `icv` | عدّاد الفواتير الداخلي (افتراضياً 1) |
| `previousInvoiceHash` | بصمة الفاتورة السابقة PIH بصيغة Base64 (افتراضياً قيمة البداية `X+zrZv/IbzjZUnhsbWlsecLbwjndTpG0ZynXOif7V+k=`) |
| `invoiceType` | `'simplified'` (افتراضياً) أو `'standard'` |
| `uuid` | معرّف UUID محدد (للحتمية في الاختبارات)؛ يُولَّد تلقائياً إن غاب |

- **يعيد:** string (XML مع إعلان `<?xml version="1.0" encoding="UTF-8"?>`)

### `hashInvoice(xml)` / `pihOf(xml)`

- `hashInvoice` يعيد بصمة SHA-256 بصيغة Hex.
- `pihOf` يعيد نفس البصمة بصيغة Base64 لتُستخدم PIH في الفاتورة التالية.
- في JavaScript الدالتان غير متزامنتين (`await`)؛ في PHP متزامنتان.

### `signInvoiceMock(xml)`

توقيع تجريبي (Mock) — **ليست شهادة CSID**.

- **يعيد:** `{ signedXml, signatureValue, certificateHash, mock: true }`

### `buildZatcaQrPhase2(invoice, signed)`

حمولة QR للمرحلة الثانية بالوسوم 1–9 (بصمة وتوقيع ومفتاح وشهادة تجريبية).

- **يعيد:** string (Base64)

### `buildEtaDocument(invoice)`

يبني مستند ETA المصري JSON من الفاتورة.

- **يعيد:** object بهيكل ETA الكامل (انظر [دليل ETA](eta.md)).

### `validateEtaDocument(doc)`

يفحص مستند ETA: الرقم الضريبي (9 أرقام)، الحقول المطلوبة، واتساق الإجماليات.

- **يعيد:** `{ valid: boolean, errors: string[] }`

### `etaSubmitMock(doc)`

إرسال تجريبي (Mock) — لا اتصال بالشبكة.

- **يعيد:** `{ mock: true, submissionId, acceptedDocuments: [{ uuid, longId, internalId }], rejectedDocuments: [], note }`

### `renderInvoiceHtml(invoice, opts)`

ينتج فاتورة HTML مستقلة قابلة للطباعة (CSS مضمّن، بلا أصول خارجية). خيارات `opts`:

| الخيار | الوصف |
|---|---|
| `qrBase64` | حمولة QR لتظهر داخل إطار في الفاتورة (اختياري) |
| `lang` | `'ar'` (افتراضياً، RTL) أو `'en'` |

- **يعيد:** string (مستند HTML كامل)

> ملاحظة: الفاتورة تعرض **نص حمولة QR** لا رمزاً مرسوماً — مرّر الحمولة لأي مكتبة QR في مشروعك لعرض الرمز القابل للمسح.

## أمثلة كاملة

- JavaScript: [`examples/node-example.mjs`](../examples/node-example.mjs)
- PHP: [`examples/php-example.php`](../examples/php-example.php)
