# Billing sozlash va migration xavfsizligi

## Joriy holat

- Click va Payme flag’lari standart holatda o‘chiq. Merchant sandbox tasdiqlanmaguncha yoqilmasin.
- Google Play billing ham `PLAY_BILLING_ENABLED=false` va `PLAY_ALLOW_TEST_PURCHASES=false` holatida qoladi.
- Production database, to‘lov va deploy bajarilmadi. O‘zbekiston merchant eligibility va Play UZS narxlari **TASDIQLANMAGAN**.
- Batafsil test natijasi va bajarilmagan ishlar: [BILLING_REPORT.md](../BILLING_REPORT.md). Play Console operator qadamlari: [PLAY_CONSOLE_SETUP.md](../PLAY_CONSOLE_SETUP.md).

## Backend maxfiy sozlamalari

Quyidagi qiymatlarni faqat backend hosting’ning secret/environment boshqaruvida kiriting. Flutter, Git, `.env.example`, log yoki hujjatga maxfiy qiymatlarni yozmang.

```text
BILLING_CLICK_ENABLED=false
CLICK_MERCHANT_ID=
CLICK_SECRET_KEY=
CLICK_MERCHANT_USER_ID=
CLICK_SERVICE_ID_PRO_MONTHLY=
CLICK_SERVICE_ID_PRO_YEARLY=
CLICK_SERVICE_ID_MAX_MONTHLY=
CLICK_SERVICE_ID_MAX_YEARLY=

BILLING_PAYME_ENABLED=false
PAYME_MODE=production
PAYME_MERCHANT_ID=
PAYME_KEY=
PAYME_TEST_KEY=
PAYME_ENDPOINT_PATH=/api/billing/payme

PLAY_BILLING_ENABLED=false
PLAY_ALLOW_TEST_PURCHASES=false
GOOGLE_PLAY_PACKAGE_NAME=
GOOGLE_PLAY_SERVICE_ACCOUNT_JSON=
GOOGLE_PLAY_TOKEN_ENCRYPTION_KEY=
GOOGLE_PLAY_TOKEN_HASH_KEY=
GOOGLE_PLAY_ACCOUNT_ID_KEY=
GOOGLE_PLAY_PUBSUB_AUDIENCE=
GOOGLE_PLAY_PUBSUB_SERVICE_ACCOUNT_EMAIL=
GOOGLE_PLAY_PRODUCT_PRO_MONTHLY=
GOOGLE_PLAY_BASE_PLAN_PRO_MONTHLY=
GOOGLE_PLAY_OFFER_PRO_MONTHLY=
GOOGLE_PLAY_PRODUCT_PRO_YEARLY=
GOOGLE_PLAY_BASE_PLAN_PRO_YEARLY=
GOOGLE_PLAY_OFFER_PRO_YEARLY=
GOOGLE_PLAY_PRODUCT_MAX_MONTHLY=
GOOGLE_PLAY_BASE_PLAN_MAX_MONTHLY=
GOOGLE_PLAY_OFFER_MAX_MONTHLY=
GOOGLE_PLAY_PRODUCT_MAX_YEARLY=
GOOGLE_PLAY_BASE_PLAN_MAX_YEARLY=
GOOGLE_PLAY_OFFER_MAX_YEARLY=
```

Google Play encryption, token HMAC va account ID uchun uchta alohida 32-byte kalit yarating; bitta kalitni turli maqsadlarda ishlatmang. Product, base plan va offer ID’larni faqat haqiqiy Play Console’dan oling. Hosting hozir Render sifatida ko‘rsatilgan; Railway sozlamasi ushbu loyihada tasdiqlanmagan.

## Click

- Callback endpoint’lar: `POST /api/payments/click/prepare` va `POST /api/payments/click/complete`.
- `merchant_trans_id` order ID yoki catalog oqimida username bo‘lishi mumkin. Tarif `CLICK_SERVICE_ID_*` orqali aniqlanadi; server amaldagi narxni tekshirip quote’ga qulflaydi.
- Faqat signature tekshiruvdan o‘tgan va Click `error=0` qaytargan Complete obunani faollashtiradi.
- Click’ning rasmiy sahifasi Prepare/Complete Shop API’ni tasvirlaydi. Aniq signature formulasi, error mapping va username catalog oqimini merchant sandbox’ida tasdiqlash kerak. Bu integration sandbox’da **Bajarilmadi**.

## Payme

- Endpoint: `POST /api/billing/payme` (legacy `/api/payments/payme` alias ham bor).
- JSON-RPC method’lar: `CheckPerformTransaction`, `CreateTransaction`, `PerformTransaction`, `CancelTransaction`, `CheckTransaction`, `GetStatement`.
- HTTP Basic server-side merchant key bilan tekshiriladi. Summa tiyin’da keladi; account username va narx backend user/PricingService bilan solishtiriladi. Create vaqtida tarif va narx quote/tranzaksiyaga qulflanadi.
- Obunani faqat `PerformTransaction` tasdiqlaydi. U idempotent va DB transaction ichida bajariladi. Created transaksiya 12 soatda timeout bo‘ladi.
- `account.username`, `account.order_id` hamda JSON-RPC response mosligini Payme texnik aloqa/sandbox’i bilan tasdiqlang. Bu tekshiruv **Bajarilmadi**. Completed transaction refund’i avtomatlashtirilmagan.

## Narxlar va chegirma

| Tarif | Oddiy narx | 30% chegirmali narx |
|---|---:|---:|
| Pro oyiga | 29 000 UZS | 20 300 UZS |
| Pro yiliga | 348 000 UZS | 243 600 UZS |
| Max oyiga | 56 000 UZS | 39 200 UZS |
| Max yiliga | 672 000 UZS | 470 400 UZS |

Server `user_discounts` va server vaqtidan boshlangan 168 soatni yagona manba sifatida ishlatadi. Eski foydalanuvchilar chegirmaga yaroqli emas. Play’dagi localized product va offer phase Console/license tester orqali alohida tasdiqlanmaguncha haqiqiy narx deb qabul qilinmaydi.

## PostgreSQL migration holati

Toza, bo‘sh DB’da `prisma migrate deploy` `20261202150000_add_house_store_finance_card_bonuses` migration’ida `"payments"` jadvali yo‘qligi sabab to‘xtaydi. Keyingi migration’lar `payments` va `announcements` kabi avvaldan mavjud jadvallarni kutadi. Bu migration chain muammosi; production jadvali `db push` orqali yaratilganmi yoki migration tarixi to‘liq emasmi — **noma’lum**, chunki production tekshirilmadi.

Production uchun:

1. Yangi migration’dan oldin backup oling va uni alohida DB’ga restore qilib ko‘ring.
2. Faqat restore qilingan staging DB’da `npx prisma migrate status` natijasini saqlang; `_prisma_migrations` va schema’ni tekshiring.
3. Migration kutgan har bir table/column/index’ni amaldagisi bilan solishtiring. Nomiga qarab `migrate resolve` ishlatmang.
4. Repair yoki forward-only migration bo‘lsa, backup nusxada deploy va application smoke test’ni takrorlang. Eski migration SQL fayllarini o‘zgartirmang; `db push` bilan production schema’ni majburlamang.
5. Faqat owner roziligi, tiklanishi tekshirilgan backup va muvaffaqiyatli rehearsal’dan so‘ng production uchun alohida change window belgilang.

Billing migration Play testlaridan oldin disposable local database’da sinovdan o‘tkazilgan va rollback SQL ishlatilgan; ammo bu eski migration chain toza DB’dan o‘tadi degani emas. Joriy toza DB xatosini yashirish uchun production’da jadval qo‘lda yaratish yoki migration tarixini soxtalashtirish mumkin emas.

Rollback fayli: `backend/prisma/migrations/20261205200000_google_play_billing/rollback.sql`. U Play billing jadvallarini o‘chirib, ulardagi ma’lumotlarni yo‘qotishi mumkin; faqat disposable/test DB’da ishlating. Prisma migration’larda avtomatik rollback yo‘q.

## Google Play Console

- Android `play` flavor `com.mathcityai.mathcity_ai` package ID va `targetSdk=36` bilan quriladi; `standalone` flavor Click/Payme uchun ajratilgan.
- `frontend/android/key.properties` va release keystore repo’dan tashqarida bo‘lishi kerak; maxfiy qiymatlarni ulashmang.
- Google Play service account, Publisher API ruxsatlari, subscriptions/base plans/offers, regional UZS pricing, Pub/Sub RTDN va test purchase hozircha **Bajarilmadi**.
- Google billing bo‘yicha amaldagi qadamlarda Play Console’dagi `ProductDetails` narxi backend offer bilan mosligi, subscription renewal/cancel shartlari, Data Safety, Families/target audience, account deletion va AI/privacy ma’lumotlarini tekshirish shart.
- O‘zbekistonda merchant registration, UZS regional price, payout currency va eligibility **TASDIQLANMAGAN**.
- Provider flags’ni staging purchase, replay/idempotency, cancellation/expiry, RTDN va Data Safety review muvaffaqiyatli o‘tgandan keyingina yoqish haqida owner qaror qiladi.

## Rasmiy manbalar

- [Payme Merchant API](https://developer.help.paycom.uz/protokol-merchant-api/)
- [Google Play Payments policy](https://support.google.com/googleplay/android-developer/answer/9858738?hl=en)
- [Google Play Developer API sozlamasi](https://developers.google.com/android-publisher/getting_started)
- [Real-time Developer Notifications](https://developer.android.com/google/play/billing/rtdn-reference)
- [Google Play Data Safety](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en)
- [Play Console sozlash bosqichlari](../PLAY_CONSOLE_SETUP.md)
