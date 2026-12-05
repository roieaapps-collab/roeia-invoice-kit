# حقيبة الفواتير الإلكترونية — Roeia Invoice Kit

أداة مفتوحة المصدر من [شركة رؤية](https://roeia.com) لإنشاء الفواتير الإلكترونية السعودية والمصرية من مكان واحد: حسابات ضريبية مضمونة، رموز ZATCA، ملفات UBL XML، مستندات ETA، وفواتير عربية قابلة للطباعة — بنفس النتائج في **JavaScript** و**PHP**.

> **وضع تجريبي Sandbox:** توقيع ZATCA للمرحلة الثانية وإرسال ETA في هذه الحقيبة تجريبيان (Mock) — لا توجد شهادة CSID حقيقية ولا اتصال بمصلحة الضرائب. راجع قسم [حدود النسخة التجريبية](#حدود-النسخة-التجريبية-sandbox) قبل أي استخدام إنتاجي.

**العرض التفاعلي:** جرّب منشئ الفواتير الحي في [`demo/`](demo/) — عدّل الأصناف وشاهد رمز QR وملف XML ومستند ETA والفاتورة القابلة للطباعة تتحدث فوراً.

---

## English summary

**Roeia Invoice Kit** is an open-source Saudi ZATCA + Egyptian ETA e-invoicing toolkit with identical **JavaScript** and **PHP** ports, verified by shared test vectors. It computes invoice totals (per-line VAT 15% SA / 14% EG / 0%, percent discounts, fractional quantities, half-up rounding at every step), builds ZATCA Phase 1 TLV QR payloads (byte-identical to Roeia Arab Dev Kit), generates sandbox-grade Phase 2 UBL 2.1 XML with SHA-256 hashing, ICV/PIH chaining and a **mock** signer, builds and validates Egyptian ETA JSON documents with a **mock** submission client, and renders print-ready Arabic RTL HTML invoices. **Sandbox notice:** Phase 2 signing uses no real CSID and ETA submission makes no network calls — production use requires ZATCA CSID onboarding and ETA portal credentials with a signing token. MIT licensed.

---

## ماذا تفعل الحقيبة؟

| القدرة | الوصف |
|---|---|
| حسابات الفواتير | إجماليات وخصومات وضريبة لكل سطر، تقريب نصف-لأعلى لرقمين عشريين خطوة بخطوة |
| ZATCA مرحلة 1 | حمولة QR بصيغة TLV (وسوم 1–5) + قراءة راجعة + تحقق من الرقم الضريبي السعودي |
| ZATCA مرحلة 2 (تجريبي) | UBL 2.1 XML + بصمة SHA-256 + سلسلة ICV/PIH + توقيع Mock + QR بالوسوم 1–9 |
| ETA مصر | مستند JSON بهيكل مصلحة الضرائب + تحقق من الاتساق + إرسال Mock |
| طباعة عربية | فاتورة HTML مستقلة باتجاه RTL جاهزة للطباعة أو الحفظ كـ PDF |

## اللغات المدعومة

| اللغة | الحزمة | التثبيت |
|---|---|---|
| JavaScript / Node / المتصفح | `roeia-invoice-kit` | `npm install roeia-invoice-kit` |
| PHP / Laravel | `roeia/invoice-kit` | `composer require roeia/invoice-kit` |

المنفذان متطابقان في النتائج: نفس متجهات الاختبار المشتركة تتحقق من الإجماليات وحمولة QR ومستند ETA في اللغتين.

## بدء سريع — JavaScript

```js
import {
  computeTotals, buildZatcaQr, buildUblXml, hashInvoice,
  signInvoiceMock, buildEtaDocument, validateEtaDocument,
  etaSubmitMock, renderInvoiceHtml,
} from 'roeia-invoice-kit';

const invoice = {
  number: 'INV-1001',
  date: '2026-12-05', time: '10:30:00',
  currency: 'SAR',
  seller: { name: 'شركة رؤية للبرمجيات', vatNumber: '310122393500003',
            address: { street: 'طريق الملك فهد', city: 'الرياض', postalCode: '12212', country: 'SA' } },
  buyer:  { name: 'عميل تجريبي', vatNumber: '300000000000003' },
  items: [
    { name: 'خدمة تطوير تطبيق', qty: 2, unitPrice: 1000, vatRate: 15 },
    { name: 'دعم فني شهري', qty: 1, unitPrice: 500, vatRate: 15, discountPercent: 10 },
  ],
};

const totals = computeTotals(invoice);
// { subtotal: 2450, totalVat: 367.5, totalDiscount: 50, grandTotal: 2817.5, lines: [...] }

const qr = buildZatcaQr(invoice);            // ZATCA Phase 1 (TLV → base64)
const xml = buildUblXml(invoice, { icv: 1 }); // Phase 2 sandbox UBL 2.1
const hash = await hashInvoice(xml);          // SHA-256 hex
const signed = await signInvoiceMock(xml);    // MOCK signer — no CSID

const etaDoc = buildEtaDocument(invoice);     // Egypt ETA JSON
validateEtaDocument(etaDoc);                  // { valid: true, errors: [] }
await etaSubmitMock(etaDoc);                  // MOCK response — no network

const html = renderInvoiceHtml(invoice, { qrBase64: qr }); // printable RTL invoice
```

مثال كامل قابل للتشغيل: [`examples/node-example.mjs`](examples/node-example.mjs)

## بدء سريع — PHP

```php
<?php
use Roeia\InvoiceKit\InvoiceKit;

$invoice = [
    'number' => 'INV-1001',
    'date' => '2026-12-05', 'time' => '10:30:00',
    'currency' => 'SAR',
    'seller' => ['name' => 'شركة رؤية للبرمجيات', 'vatNumber' => '310122393500003',
                 'address' => ['street' => 'طريق الملك فهد', 'city' => 'الرياض', 'postalCode' => '12212', 'country' => 'SA']],
    'buyer' => ['name' => 'عميل تجريبي', 'vatNumber' => '300000000000003'],
    'items' => [
        ['name' => 'خدمة تطوير تطبيق', 'qty' => 2, 'unitPrice' => 1000, 'vatRate' => 15],
        ['name' => 'دعم فني شهري', 'qty' => 1, 'unitPrice' => 500, 'vatRate' => 15, 'discountPercent' => 10],
    ],
];

$totals = InvoiceKit::computeTotals($invoice);
$qr = InvoiceKit::buildZatcaQr($invoice);              // ZATCA Phase 1
$xml = InvoiceKit::buildUblXml($invoice, ['icv' => 1]); // Phase 2 sandbox
$signed = InvoiceKit::signInvoiceMock($xml);            // MOCK — no CSID
$etaDoc = InvoiceKit::buildEtaDocument($invoice);       // Egypt ETA JSON
$html = InvoiceKit::renderInvoiceHtml($invoice, ['qrBase64' => $qr]);
```

مثال كامل قابل للتشغيل: [`examples/php-example.php`](examples/php-example.php)

## ZATCA: المرحلة الأولى والثانية

- **المرحلة الأولى (إنتاجية المواصفة):** حمولة QR بصيغة TLV تحمل اسم البائع ورقمه الضريبي ووقت الفاتورة وإجماليها وقيمة الضريبة. هذه الحمولة مطابقة للمواصفة المنشورة، ونتائجها مطابقة بايت-ببايت لحقيبة المبرمج العربي.
- **المرحلة الثانية (تجريبية هنا):** ننتج ملف UBL 2.1 XML وبصمة SHA-256 وسلسلة ICV/PIH وموقّعاً تجريبياً. التوقيع الإنتاجي يتطلب شهادة CSID من إعداد ZATCA الرسمي وموقّع XAdES بالمفتاح الخاص وتوحيد C14N — غير مشمولة هنا عمداً وبوضوح.

التفاصيل الكاملة: [docs/zatca.md](docs/zatca.md)

## ETA: الفوترة الإلكترونية المصرية

نبني مستند JSON بهيكل مصلحة الضرائب المصرية (مُصدر/مستقبِل/أسطر/إجماليات)، ونتحقق من الحقول المطلوبة واتساق الإجماليات، ونحاكي الإرسال برد تجريبي بنفس شكل ردود ETA. الإرسال الإنتاجي يحتاج بيانات بوابة ETA وتوقيعاً بتوكن USB معتمد.

التفاصيل الكاملة: [docs/eta.md](docs/eta.md)

## حدود النسخة التجريبية (Sandbox)

بصراحة كاملة، ما لا تفعله هذه الحقيبة:

1. **لا شهادة CSID:** توقيع المرحلة الثانية تجريبي (Mock) — لن تقبله بوابات ZATCA الإنتاجية.
2. **لا توحيد C14N كامل:** بصمة الفاتورة محسوبة على نص XML كما يُنتج؛ ZATCA الإنتاجية تشترط C14N على المستند الموقّع.
3. **لا إرسال ETA حقيقي:** عميل الإرسال تجريبي بالكامل ولا يتصل بالشبكة.
4. **لا رسم QR مرئي:** ننتج الحمولة الصحيحة (Base64)؛ رسم الرمز القابل للمسح يتم بأي مكتبة QR في مشروعك.
5. **ليست اعتماداً رسمياً:** الحقيبة أداة مفتوحة المصدر وليست معتمدة من ZATCA أو مصلحة الضرائب المصرية.

ما تحتاجه للإنتاج: إعداد ZATCA للحصول على CSID + موقّع XAdES حقيقي + إرسال عبر بوابات Reporting/Clearance؛ وحساب بوابة ETA + بيانات اعتماد + توكن توقيع معتمد.

## التوثيق

- [دليل ZATCA](docs/zatca.md) — المرحلتان 1 و2، صيغة TLV، UBL، البصمة والسلسلة
- [دليل ETA](docs/eta.md) — هيكل المستند المصري، التحقق، الإرسال التجريبي
- [مرجع الاستخدام الكامل](docs/usage.md) — كل الدوال في JavaScript وPHP مع جداول المعاملات
- [سجل التغييرات](CHANGELOG.md)

## الرخصة

[MIT](LICENSE) © 2026 شركة رؤية (Roeia) — استخدمها بحرية في مشاريعك التجارية والشخصية.
