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
- Toza, bo‘sh DB’da `prisma migrate deploy` avvalgi `20261202150000_add_house_store_finance_card_bonuses` migration’ida `"payments"` jadvali yo‘qligi sabab to‘xtaydi. Keyingi migration’lar eski `payments`/`announcements` jadvallarini kutadi.
- Tarixiy migration fayllari tahrir qilinmadi. Alohida disposable DB’da zarur eski jadval tuzilmalari bilan qolgan chain va Play migration’ni apply/rollback/redeploy qilish avval sinovdan o‘tkazilgan; bu pristine DB deploy muvaffaqiyatli degani emas.
- Repo holatidan production schema `db push` bilan yaratilganmi yoki migration tarixi buzilganmi aniqlab bo‘lmaydi; **noma’lum**. Production DB `migrate status`, backup yoki schema inspection qilinmadi.
- Play/billing DB testlari `BILLING_TEST_DATABASE_URL` orqali ishlatildi, skip qilinmadi: 2 suite, 7 test passed. Shu jumladan parallel verification/idempotency va Play `ON_HOLD` entitlement regression.
- Production uchun xavfsiz backup, `prisma migrate status`, schema compare, staging rehearsal va kerak bo‘lsa verified `migrate resolve` tartibi [BILLING_SETUP.md](./docs/BILLING_SETUP.md)-da.

## Auth, user data va maxfiylik

- Login, security/isolation va billing authorization testlari to‘liq backend suite’ga kirdi.
- Hisobni o‘chirish endpoint’lari database delete tugashini kutib muvaffaqiyat qaytaradi; DB unavailable bo‘lsa production request muvaffaqiyatli deb ko‘rsatilmaydi. Play Console’ning account deletion declaration/link tekshiruvi **Bajarilmadi**.
- Maxfiylik sahifasidagi tasdiqlanmagan COPPA/GDPR/PCI, storage-region va 48 soatlik o‘chirish kafolati kabi da’volar ehtiyotkor matn bilan almashtirildi. Hali ham ma’lumot oqimi, retention, uchinchi tomon SDK’lari va qonuniy muvofiqlikni mutaxassis bilan to‘liq tekshirish kerak.
- Terms of Service hujjati topilmadi; **Bajarilmadi**. Google Play Data Safety, Families/target audience, bolalar roziligi va AI safety declarations ham Play Console’da topshirilmadi.
- `frontend/android/key.properties` va keystore ignore qoidalari tekshirildi. Hisobotga signing qiymatlari kiritilmagan.

## Test va build natijalari

| Tekshiruv | Haqiqiy natija |
|---|---|
| `npm test` izolyatsiyalangan PostgreSQL bilan | **49 suite passed / 49 jami; 1,284 test passed / 1,284 jami; 0 failed** |
| DB billing/Play testlari | **2 suite, 7 test passed; skip yo‘q** |
| Account deletion/auth/admin regression (yakuniy error mapping’dan keyin) | **3 suite, 42 test passed** |
| `npm run build` | **Passed** (`tsc`) |
| `cd frontend && flutter analyze --no-pub` | **Passed**, issues 0 |
| `cd frontend && flutter test --no-pub` | **450 test passed; 0 failed** |
| `flutter build appbundle --release --flavor play` | **Passed**, `frontend/build/app/outputs/bundle/release/app-release.aab`, 73.7 MB |
| `flutter build apk --release --flavor standalone` | **Passed**, `frontend/build/app/outputs/flutter-apk/app-standalone-release.apk`, 84.0 MB |
| Play `applicationId` | Gradle config’da `com.mathcityai.mathcity_ai` |

Flutter test natijasi Home goldens va dars testidagi avvalgi 4 xatodan keyin deterministik Home fixture hamda `Material` surface tuzatishlaridan so‘ng to‘liq o‘tdi. Responsive va flavor testlari bor, ammo barcha qurilma, OS versiyasi, dark/light mode va real billing holatlari to‘liq qamrab olingan deb bo‘lmaydi.

## Bajarilmagan yoki tasdiqlanmagan ishlar

- Yangi shaxsiy Play account, account verification, merchant profile, payout bank, Google Cloud API/service account, Pub/Sub/RTDN, product/base plan/offer va license tester setup.
- O‘zbekistondagi Google Play merchant eligibility, UZS regional price, Play payout currency va haqiqiy xarid.
- Play purchase/renewal/cancellation/refund/revocation/grace/account hold’ni Play Console bilan end-to-end sinash.
- Click/Payme merchant sandbox callback, Payme custom account fields va provider-dan late settlement reconciliation.
- Toza DB migration chain: legacy `payments` jadvali yo‘qligidan deploy e’tirozga uchraydi. Eski migration’larni yashirincha tuzatish bajarilmadi.
- Terms of Service, to‘liq Data Safety/Families/AI privacy audit va Play Console policy submission.
- Production deploy, production DB migration, Play Store upload va release.

Play Console’dan keyingi qadamlar [PLAY_CONSOLE_SETUP.md](./PLAY_CONSOLE_SETUP.md)-da berilgan. Sozlash tugamaguncha barcha billing flags o‘chiq qolishi kerak.
