# دليل ETA — الفوترة الإلكترونية المصرية

تشرح هذه الصفحة كيف تبني حقيبة Roeia Invoice Kit مستندات الفاتورة الإلكترونية لمصلحة الضرائب المصرية (ETA)، وكيف تتحقق منها، وحدود الإرسال التجريبي.

## بناء المستند

`buildEtaDocument(invoice)` يحوّل فاتورتك إلى مستند JSON بهيكل ETA:

```json
{
  "issuer": {
    "type": "B", "id": "123456789", "name": "شركة رؤية مصر",
    "address": { "branchID": "0", "country": "EG", "governate": "Cairo",
                 "regionCity": "Nasr City", "street": "Abbas El Akkad", "buildingNumber": "10" }
  },
  "receiver": { "type": "P", "id": "29901011234567", "name": "عميل مصري", "address": { "country": "EG" } },
  "documentType": "I", "documentTypeVersion": "1.0",
  "dateTimeIssued": "2026-12-05T12:00:00Z",
  "taxpayerActivityCode": "6201",
  "internalID": "EG-5001",
  "invoiceLines": [
    {
      "description": "اشتراك شهري", "itemType": "EGS", "itemCode": "EGS-001",
      "unitType": "EA", "quantity": 1, "internalCode": "EGS-001",
      "salesTotal": 1000, "total": 1140, "valueDifference": 0, "totalTaxableFees": 0,
      "netTotal": 1000, "itemsDiscount": 0,
      "unitValue": { "currencySold": "EGP", "amountEGP": 1000 },
      "discount": { "rate": 0, "amount": 0 },
      "taxableItems": [{ "taxType": "T1", "amount": 140, "subType": "V009", "rate": 14 }]
    }
  ],
  "totalDiscountAmount": 100, "totalSalesAmount": 1500, "netAmount": 1400,
  "totalAmount": 1596, "extraDiscountAmount": 0, "totalItemsDiscountAmount": 100,
  "taxTotals": [{ "taxType": "T1", "amount": 196 }]
}
```

ملاحظات على الحقول:

- `issuer.id` هو الرقم الضريبي المصري (9 أرقام)، ويأتي من `seller.taxId`.
- `receiver.type`: ‏`B` لشركة أو `P` لفرد؛ ويأتي `receiver.id` من `buyer.taxId` (رقم ضريبي أو رقم قومي).
- `taxpayerActivityCode` يأتي من `invoice.activityCode` وافتراضياً `6201` — اضبطه على كود نشاطك الحقيقي.
- كل سطر يحمل `taxableItems` بنوع الضريبة `T1` (قيمة مضافة) ونوعها الفرعي `V009`، ونسبة السطر (`vatRate`، افتراضياً 14% لمصر).
- `itemCode` يأتي من `items[].itemCode`، وإن غاب يُولَّد `EGS-001`، `EGS-002`… بالترتيب. في الإنتاج استخدم أكواد EGS/GS1 الحقيقية لأصنافك.

## التحقق من المستند

`validateEtaDocument(doc)` يعيد `{ valid, errors }` ويفحص:

1. الرقم الضريبي للمُصدر: 9 أرقام بالضبط.
2. وجود اسم المُصدر والرقم الداخلي `internalID`.
3. وجود سطر واحد على الأقل.
4. اتساق الإجماليات: `totalAmount` يساوي مجموع `netTotal` للأسطر + مجموع `taxTotals`، و`netAmount` يساوي مجموع صافي الأسطر.

```js
const check = validateEtaDocument(doc);
if (!check.valid) console.error(check.errors);
```

## الإرسال التجريبي (Mock)

> **تنبيه صريح:** `etaSubmitMock(doc)` محاكاة محلية بالكامل — لا يتصل بالشبكة ولا يصل إلى مصلحة الضرائب. الغرض منه اختبار تدفق تطبيقك (شكل الرد، معالجة القبول) قبل الربط الإنتاجي.

يعيد رداً بنفس شكل ردود ETA، مشتقاً حتمياً من بصمة المستند:

```js
const res = await etaSubmitMock(doc);
// {
//   mock: true,
//   submissionId: 'MOCK-…',
//   acceptedDocuments: [{ uuid: '…', longId: '…', internalId: 'EG-5001' }],
//   rejectedDocuments: [],
//   note: 'رد تجريبي (Mock) — لم يتم الإرسال إلى مصلحة الضرائب المصرية'
// }
```

## ما يحتاجه الإنتاج

1. حساب على بوابة ETA وبيانات اعتماد واجهات برمجة التطبيقات (Client ID / Secret).
2. توقيع رقمي بتوكن USB معتمد من جهة اعتماد مصرية (مثل Egypt Trust) — مستندات ETA الإنتاجية موقّعة بصيغة CAdES.
3. أكواد أصناف حقيقية (EGS أو GS1) وكود نشاط المكلّف الصحيح.
4. الإرسال عبر واجهات ETA الرسمية ومتابعة حالات المستندات (مقبول/مرفوض/ملغي) من البوابة.

واجهة الإرسال في الحقيبة مصممة لتستبدل العميل التجريبي بعميل ETA حقيقي دون تغيير كود بناء المستند والتحقق.
