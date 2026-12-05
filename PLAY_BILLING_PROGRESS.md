# Google Play Billing jarayoni

Branch: `feature/google-play-billing`, `feature/click-payme-billing` dan ochildi.

Production DB, Play Console, Google Cloud loyiha va haqiqiy xaridlarga ulanilmadi. Push va merge qilinmaydi. Xarid flagi barcha tekshiruv tugamaguncha `false` qoladi.

| Bosqich | Holat | Natija |
|---|---|---|
| 0. Audit | Bajarildi | Mavjud to‘lov va entitlement yo‘llari, Android sozlamalari, jadvallar, admin moliya paneli va Google rasmiy API hujjatlari tekshirildi. Topilmalar quyida. |
| 1. Android flavor | Kod bajarildi | `play` va `standalone` flavorlar, Play `targetSdk=36`, Play release signing guard qo‘shildi. |
| 2. Database | Kod bajarildi; DB tekshiruvi bajarilmadi | Play purchase, purchase intent va event jadvallari uchun additive migration yozildi; lokal/test DB URL yo‘qligi sabab deploy va rollback sinovdan o‘tmadi. |
| 3. Backend | Kod bajarildi; integratsiya tekshiruvi bajarilmadi | Server-side subscription verification, quote/offer matching, atomik entitlement va provider acknowledge yozildi. Google API credential/Console bilan tekshirilmadi. |
| 4. RTDN | Kod bajarildi; provider sinovi bajarilmadi | Pub/Sub OIDC claim validation, dedupe eventlar va advisory-lock bilan periodic reconciliation kiritildi. Real Pub/Sub delivery sinovdan o‘tmadi. |
| 5. Chegirma | Kod bajarildi; Play Console tasdiqlashi kutilmoqda | Mavjud PricingService 168-soat qoidasi bilan intent snapshot; faqat sozlangan Play offer chegirmasi ishlatiladi. Haqiqiy offer sozlamasi tasdiqlanmagan. |
| 6. Flutter | Kod bajarildi; qurilmada sinov bajarilmadi | Play flavor store products, localized UZS narx tekshiruvi, purchase verification, restore va app-resume sync ulanadi. |
| 7. Admin | Kod bajarildi; DB/UI runtime sinovi bajarilmadi | Google Play tasdiqlangan xaridlar ro‘yxati alohida ko‘rsatiladi; u Click/Payme cash revenue hisobiga qo‘shilmaydi. |
| 8. Xavfsizlik | Kod bajarildi; tashqi tekshiruv bajarilmadi | AES-256-GCM token, HMAC fingerprints/account ID, auth/rate limit, default-off flags va fake local activation olib tashlandi. |
| 9. Testlash | Yakuniy natija olindi | `npm test`: 49 suite, 1,284 test — barcha o‘tdi. Izolyatsiyalangan PostgreSQL bilan billing va Play testlari 7 test ham o‘tdi. `flutter test`: 446 o‘tdi, 4 yiqildi. Ikkala 1280/768 profile va Pro goldenlari yangilandi. |
| 10. Console hujjati | Kod bajarildi; operator tasdig‘i kutilmoqda | [BILLING_SETUP.md](./docs/BILLING_SETUP.md) Play operator sozlamalari va **TASDIQLANMAGAN** holatlarini o‘z ichiga oladi. |
| 11. Build | Bajarildi | Backend `npm run build` va `flutter analyze --no-pub` o‘tdi. Play AAB 70 MB, standalone APK 176 MB qurildi. `flutter test`da main'da ham bor 4 eski yiqilish qolmoqda. |
| 12. Yakuniy hisobot | Bajarildi | `BILLING_REPORT.md` va `docs/BILLING_SETUP.md`da bajarilgan, bajarilmagan va TASDIQLANMAGAN ishlar ajratildi. |

Qabul qilingan xavfsiz defaultlar:
- `PLAY_BILLING_ENABLED=false`, `PLAY_ALLOW_TEST_PURCHASES=false`.
- Google/Play Console amallarini operator bajaradi; credential o‘ylab topilmaydi, production DB o‘zgartirilmaydi, haqiqiy xarid simulyatsiya qilingan deb ko‘rsatilmaydi.
- Provider tomonidan tasdiqlanmagan yoki `PENDING` xarid entitlement bermaydi.
- Click/Payme mustaqil (`standalone`) build uchun saqlanadi; Play build tashqi to‘lovga yo‘naltirmaydi.
- Google narxi uchun faqat Play’dan olingan `ProductDetails` ko‘rsatiladi; mahsulot bo‘lmasa xarid boshlanmaydi.

Audit natijalari:
- `in_app_purchase` lock faylida `3.3.1`, Android platform paketida `0.5.5`; `google-auth-library` backend’da mavjud.
- Hozirgi Android Gradle’da flavor yo‘q, `targetSdk` Flutter default sozlamasidan olinadi, release signing key bo‘lmasa debug key bilan release build qilishga urinish bor.
- Backend’da ishonchli Google Play tekshiruvi va RTDN yo‘q. `POST /api/subscriptions/purchase` klient aytgan tarifni tekshiruvsiz faollashtiradi; `purchasePro()` xato bo‘lsa ham lokal PRO holatini muvaffaqiyat sifatida qaytaradi. Shu yo‘llar Google Play uchun xavfsiz emas.
- `subscriptions.purchaseToken` ustuni mavjud, ammo Play token fingerprint/ownership unique saqlovi yo‘q. Mavjud expiry poller bor, Google API bilan reconciliation yo‘q.
- Google rasmiy `purchases.subscriptionsv2.get` javobida `subscriptionState`, `latestOrderId`, `externalAccountIdentifiers`, `lineItems.productId`, `expiryTime`, `offerDetails` va `testPurchase` mavjud; subscription acknowledge endpoint `purchases.subscriptions.acknowledge`.
- Google Play RTDN push JWT’ni signature, issuer, `audience` hamda service-account email bo‘yicha tekshirish kerak; xabarni entitlement manbasi sifatida emas, Developer API’dan holatni qayta olish signali sifatida ishlatamiz.
- Google Play’ning 2026-08-31 dan yangi app va update uchun target API 36 talabi rasmiy Help sahifasida ko‘rsatilgan. Mavjud Gradle konfiguratsiyasining real target qiymati hali local Android SDK/build orqali aniqlanadi.
- Google Play Families yo‘riqnomasi maqsadli yosh guruhini to‘g‘ri e’lon qilish va bolalarga mo‘ljallangan ilovalar uchun maxfiylik talablari haqida; Play Console’dagi MathCity AI yosh guruhi va siyosat holati egasi tomonidan tasdiqlanishi kerak.
- Mahalliy/test DB URL yo‘q (`BILLING_TEST_DATABASE_URL` ham, `DATABASE_URL` ham unset); production DB-ga ulanilmadi.

Rasmiy manbalar:
- [Subscriptions v2 get](https://developers.google.com/android-publisher/api-ref/rest/v3/purchases.subscriptionsv2/get)
- [Subscription acknowledge](https://developers.google.com/android-publisher/api-ref/rest/v3/purchases.subscriptions/acknowledge)
- [RTDN push authentication](https://cloud.google.com/pubsub/docs/authenticate-push-subscriptions)
- [Play target API requirements](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en)
- [Families policy](https://support.google.com/googleplay/android-developer/answer/9893335)
- [Flutter appFlavor](https://api.flutter.dev/flutter/services/appFlavor-constant.html)

Har bosqich yakunida holat va tekshiruv natijasi shu faylga kiritiladi va alohida lokal commit qilinadi.
