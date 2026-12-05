# Google Play Billing jarayoni

Branch: `feature/google-play-billing`, `feature/click-payme-billing` dan ochildi.

Production DB, Play Console, Google Cloud loyiha va haqiqiy xaridlarga ulanilmadi. Push va merge qilinmaydi. Xarid flagi barcha tekshiruv tugamaguncha `false` qoladi.

| Bosqich | Holat | Natija |
|---|---|---|
| 0. Audit | Bajarildi | Mavjud to‘lov va entitlement yo‘llari, Android sozlamalari, jadvallar, admin moliya paneli va Google rasmiy API hujjatlari tekshirildi. Topilmalar quyida. |
| 1. Android flavor | Kutilmoqda | `play` va `standalone` build yo‘llari, package/signing saqlanadi. |
| 2. Database | Kutilmoqda | Mavjud billing jadvallarini kengaytiruvchi migration va `rollback.sql`. |
| 3. Backend | Kutilmoqda | Google server-side verification, entitlement va acknowledge. |
| 4. RTDN | Kutilmoqda | Pub/Sub OIDC, idempotency va reconciliation. |
| 5. Chegirma | Kutilmoqda | Mavjud 168 soatlik manbadan foydalanish, offer intent snapshoti. |
| 6. Flutter | Kutilmoqda | Play xarid oqimi, server narxlari, restore va hisob sinxronlash. |
| 7. Admin | Kutilmoqda | Google Play tushum/obuna/anomaliya va import hisobotlari. |
| 8. Xavfsizlik | Kutilmoqda | Token saqlash, auth/rate limit, idempotency va flaglar. |
| 9. Testlash | Kutilmoqda | Mock Google API, DB, Flutter va regression testlari. |
| 10. Console hujjati | Kutilmoqda | O‘zbekcha operator qo‘llanma va **TASDIQLANMAGAN** bandlar. |
| 11. Build | Kutilmoqda | Play AAB va standalone build mavjud konfiguratsiya bilan. |
| 12. Yakuniy hisobot | Kutilmoqda | Haqiqiy natija, cheklov va bajarilmagan ishlar. |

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
