# MathCity AI — Billing va release tayyorgarligi hisoboti

## Qisqa holat

- Branch: `feature/google-play-billing`.
- Production database, Play Console, Google Cloud merchant sozlamalari va real to‘lovga ulanilmadi.
- Click, Payme va Google Play billing server-side tekshiruv bilan ishlashga mo‘ljallangan; provider flags standart holatda o‘chiq.
- Haqiqiy Google Play xaridi, refund, Play Console product/offer yoki O‘zbekistondagi UZS sotuv imkoniyati bajarilgan yoki tasdiqlangan deb ko‘rsatilmaydi.

## Billing implementatsiyasi

### Click va Payme

- Click Prepare/Complete va Payme JSON-RPC `CheckPerformTransaction`, `CreateTransaction`, `PerformTransaction`, `CancelTransaction`, `CheckTransaction`, `GetStatement` oqimlari backend’da mavjud.
- Quote, tranzaksiya va eventlar PostgreSQL’da saqlanadi; narx serverdagi `PricingService` bilan tekshiriladi va Create/Prepare vaqtida qulflanadi. Provider tranzaksiya ID’si unique.
- Faqat imzosi/to‘lov holati tasdiqlangan callback obunani faollashtiradi; takroriy callback idempotent.
- Click signature formulasi va username catalog flow’i Click sandbox’da tasdiqlanmagan. Payme `account.username`/`account.order_id` maydonlari merchant bilan tasdiqlanmagan. Ikki provayder uchun live/sandbox to‘lov bajarilmadi; flags o‘chiq qolishi kerak.
- Payme pending timeout 12 soat; completed Payme refund ilova ichida avtomatlashtirilmagan va merchant cabinet orqali hal qilinishi kerak.

### Chegirma va obuna

- Server yagona manba: `user_discounts` va server vaqtidan boshlangan 168 soat. Eski foydalanuvchilar chegirmaga yaroqli emas qilib belgilanadi.
- Standart narxlar: Pro oyiga 29 000, yiliga 348 000; Max oyiga 56 000, yiliga 672 000 UZS. Maqsadli 30% narxlar mos ravishda 20 300, 243 600, 39 200 va 470 400 UZS.
- Obuna va provider tranzaksiyasi yagona DB transaction’da yangilanadi. Expiry va pending timeout job’lari lokal DB holatini idempotent yangilaydi. Provider’dan kechikkan settlement’ni tashqaridan qayta so‘rash Click/Payme uchun to‘liq reconciliation sifatida **Bajarilmadi**.

### Google Play

- `play` flavor’da Google Play purchase, server verification, restore/sync, acknowledgement va RTDN/reconciliation kodi mavjud. `PENDING` yoki server tasdiqlamagan purchase entitlement bermaydi.
- Purchase token encrypted saqlanadi; alohida HMAC fingerprint va account binding ishlatiladi. `ON_HOLD` paytida entitlement olib tashlanishini to‘g‘rilab, DB regression testi qo‘shildi.
- `standalone` flavor Click/Payme oqimini saqlaydi. `play` build’da tashqi provider tugmalari ko‘rinmasligini, standalone’da esa provider tanlash imkonini tekshiruvchi widget testlar mavjud.
- Google Play merchant/product/base plan/offer sozlamalari, license tester, Publisher API, Pub/Sub RTDN delivery va real device purchase bajarilmadi. O‘zbekiston merchant eligibility va UZS xaridlari **TASDIQLANMAGAN**.
- Play listing va xarid ekranidagi offer phase/renewal narxi real Console mahsuloti bilan tekshirilmagan. Console’da maqsadli narx va offer konfiquratsiyasini tasdiqlamaguncha narxlar target qiymat xolos.
- Amaldagi Google rasmiy sahifalarida yangi app/update uchun target API 36 talabi 2026-08-31 sanasidan ko‘rsatilgan. To‘lov siyosati Play’da tarqatiladigan digital subscription uchun Google Play Billing ishlatilishini talab qiladi; aniq istisnolar va account eligibility’ni operator tekshirishi kerak.

## Database va migration

- Izolyatsiyalangan PostgreSQL test klasteri `127.0.0.1:55439` manzilida ishlatildi; production ulanishi ishlatilmadi.
- Sabab: mavjud migration’lar `"payments"` va `"announcements"` jadvallarini o‘zgartiradi, ammo ularni yaratmaydi. `20261120000000_ensure_legacy_finance_tables` nomli yangi forward migration ushbu jadvallarni oldindan yaratadi; eski migration fayllari o‘zgartirilmadi.
- Toza disposable DB’da `npx prisma migrate deploy` barcha **18 migration**ni qo‘lladi; `npx prisma migrate status` “Database schema is up to date!” qaytardi.
- Ikkinchi disposable DB’da joriy Prisma sxemasi bilan yaratilgan jadvalga namunaviy `payments` va `announcements` yozuvlari qo‘shildi. Yangi migration SQL’i mavjud sxemada takroran ishladi va ikkala yozuv saqlanib qoldi.
- Google Play migration’ining rollback SQL’i toza test DB’da bajarildi; uch Play jadvali yo‘qligi tasdiqlanib, migration SQL’i qayta qo‘llandi. Bu rollback testidir; Prisma migration history o‘zgartirilmadi.
- Repo holatidan production schema `db push` bilan yaratilganmi yoki migration tarixi buzilganmi aniqlab bo‘lmaydi; **noma’lum**. Production DB `migrate status`, backup yoki schema inspection qilinmadi.
- Play/billing DB testlari `BILLING_TEST_DATABASE_URL` orqali ishlatildi, skip qilinmadi: 2 suite, 7 test passed. Shu jumladan parallel verification/idempotency va Play `ON_HOLD` entitlement regression.
- Production uchun xavfsiz backup, `prisma migrate status`, schema compare, staging rehearsal va zarur bo‘lsa tekshirilgan `migrate resolve` tartibi [BILLING_SETUP.md](./docs/BILLING_SETUP.md)-da.

## Auth, user data va maxfiylik

- Login, security/isolation va billing authorization testlari to‘liq backend suite’ga kirdi.
- Ilova va veb uchun maxfiylik matni schema, AI, media, provider va account deletion kodida ko‘rilgan oqimlarga moslab qayta yozildi; aniqlanmagan storage va retention holatlari alohida ko‘rsatildi.
- O‘zbek, rus va ingliz tillarida foydalanish shartlari loyihasi ilova hamda veb sahifaga qo‘shildi. Hujjat yuridik ko‘rikdan o‘tmagan va ro‘yxatdan o‘tish/xarid oldidan shartlarga aniq rozilik oqimi **Bajarilmadi**.
- Kodga asoslangan [Data Safety hisoboti](./DATA_SAFETY_REPORT.md) qo‘shildi. Google Play Data Safety shakli, Families/target audience va AI safety deklaratsiyalari Play Console’da topshirilmadi.
- Ilova ichidagi hisob o‘chirish oqimi bor, lekin tashqi deletion sahifasi va support email hali production’da tekshirilmagan. `AiQueryLog` va `PaymentRecord` foydalanuvchiga DB relation/FK bilan bog‘lanmagan; tashqi media hamda backup o‘chirilishi tasdiqlanmadi. “Barcha ma’lumotlar butunlay o‘chadi” deb va’da berib bo‘lmaydi.
- `frontend/android/key.properties` va keystore ignore qoidalari tekshirildi. Hisobotga signing qiymatlari kiritilmagan.

## Test va build natijalari

| Tekshiruv | Haqiqiy natija |
|---|---|
| `npm test` izolyatsiyalangan PostgreSQL bilan | **49 suite passed / 49 jami; 1,284 test passed / 1,284 jami; 0 failed** |
| DB billing/Play testlari | **2 suite, 7 test passed; skip yo‘q** |
| Account deletion/auth/admin regression (yakuniy error mapping’dan keyin) | **3 suite, 42 test passed** |
| `npm run build` | **Passed** (`tsc`) |
| `cd frontend && flutter analyze --no-pub` | **Passed**, issues 0 |
| `cd frontend && flutter test --no-pub` | **451 test passed; 0 failed** |
| Clean `main` baseline (`flutter pub get && flutter test`) | **444 passed, 4 failed / 448 jami**. Main’dagi 3 ta Home golden (360/390/430 px) va 1 ta dars mini-test failure’i feature branch’da 451/451 bilan o‘tdi. |
| `flutter build appbundle --release --flavor play` | **Passed**, `frontend/build/app/outputs/bundle/release/app-release.aab`, 73.7 MB |
| `flutter build apk --release --flavor standalone` | **Passed**, `frontend/build/app/outputs/flutter-apk/app-standalone-release.apk`, 84.0 MB |
| `cd frontend && flutter build web --release` | **Passed**; `privacy.html`, `terms.html`, `account-deletion.html` included. Wasm dry-run reports existing `flutter_secure_storage_web`/`flutter_tts_web` incompatibilities; JavaScript web build succeeds. |
| Play `applicationId` | Gradle config’da `com.mathcityai.mathcity_ai` |

Toza `main` worktree’da Flutter baseline 444 passed / 4 failed bo‘ldi: Home 360, 390 va 430 px golden’lari hamda LessonReader mini-test. Feature branch’da to‘liq suite **451/451** o‘tdi. Mini-test assertion’i natijadagi `3` to‘g‘ri va `0` noto‘g‘ri javobni har bir label’ining stat kartasi ichida aniq tekshiradi. Foydalanish shartlari havolasi qo‘shilgach 768 px login golden’ida faqat footer o‘zgarishi vizual tekshirildi va shu golden yangilandi. Responsive va flavor testlari bor, ammo barcha qurilma, OS versiyasi, dark/light mode va real billing holatlari to‘liq qamrab olingan deb bo‘lmaydi.

## Bajarilmagan yoki tasdiqlanmagan ishlar

- Yangi shaxsiy Play account, account verification, merchant profile, payout bank, Google Cloud API/service account, Pub/Sub/RTDN, product/base plan/offer va license tester setup.
- O‘zbekistondagi Google Play merchant eligibility, UZS regional price, Play payout currency va haqiqiy xarid.
- Play purchase/renewal/cancellation/refund/revocation/grace/account hold’ni Play Console bilan end-to-end sinash.
- Click/Payme merchant sandbox callback, Payme custom account fields va provider-dan late settlement reconciliation.
- Production DB migration va backup/staging rehearsal; production tarixi `db push`mi yoki incomplete migration history’mi — **noma’lum**. Production’ga ataylab ulanilmadi.
- Terms loyihasining yuridik ko‘rigi va foydalanuvchidan aniq rozilik olish oqimi.
- Data Safety/Families/AI safety bo‘yicha production va SDK’lar kesimidagi yakuniy audit hamda Play Console deklaratsiyasi.
- Tashqi account-deletion email oqimi, `AiQueryLog`/legacy `PaymentRecord`, tashqi media va backup retention/o‘chirish tartibi.
- Release build Play Console’da tekshirilmagan; lokal build muvaffaqiyati haqiqiy store upload yoki xaridni tasdiqlamaydi.
- Production deploy, production DB migration, Play Store upload va release.

Play Console’dan keyingi qadamlar [PLAY_CONSOLE_SETUP.md](./PLAY_CONSOLE_SETUP.md)-da berilgan. Sozlash tugamaguncha barcha billing flags o‘chiq qolishi kerak.
