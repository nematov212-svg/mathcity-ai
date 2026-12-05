# Google Play Billing — bajarilish holati

Branch: `feature/google-play-billing`.

Production database, production deploy, Play Console, Google Cloud va haqiqiy xarid ishlatilmadi. O‘zbekiston/UZS eligibility **TASDIQLANMAGAN**. Flags standart holatda o‘chiq.

| Ish | Holat | Natija |
|---|---|---|
| Android Play/Standalone flavor | Bajarildi va build qilindi | `play` applicationId `com.mathcityai.mathcity_ai`, `targetSdk=36`; standalone Click/Payme oqimi saqlangan. |
| Google Play backend | Kod/test bajarildi | Server verify, account binding, token encryption/HMAC, restore/sync, acknowledgement va RTDN route mavjud. Play Console bilan tekshirilmagan. |
| Play account hold | Tuzatildi va DB’da test qilindi | `ON_HOLD` obunasi `PRO` entitlement’ni saqlab qolmasligi regression test bilan tasdiqlandi. |
| Flutter billing UI | Kod va widget test bajarildi | Play flavor’da Click/Payme tashqi to‘lov CTA yo‘q; standalone provayder UI testi saqlangan. Pending holat faollik bermaydi. |
| Billing persistence | Izolyatsiyalangan PostgreSQL test bajarildi | Quote/tranzaksiya va Play xaridi DB’da saqlanadi; 2 suite / 7 test passed. |
| Toza migration | **Bajarilmadi** | Bo‘sh DB deploy eski migration’da `"payments"` jadvali yo‘qligi sabab to‘xtaydi. Hisobot va xavfsiz yo‘l `BILLING_REPORT.md`, `docs/BILLING_SETUP.md`da. |
| Flutter test/analyze | Bajarildi | `flutter test`: 450 passed, 0 failed. `flutter analyze --no-pub`: issues 0. |
| Backend test/build | Bajarildi | DB bilan `npm test`: 49 suite, 1,284 test passed; yakuniy account deletion error handling’dan keyin 3 suite/42 test passed; `npm run build` passed. |
| Play/Standalone build | Bajarildi | AAB 73.7 MB va standalone release APK 84.0 MB chiqdi. |
| Maxfiylik/huquqiy hujjatlar | Qisman | Asossiz da’volar ehtiyotkorlashtirildi. To‘liq Data Safety/Families/AI privacy audit va Terms of Service **Bajarilmadi**. |
| Play Console/real xarid | **Bajarilmadi** | Developer hisobi yo‘q; account, merchant, bank, service account, Pub/Sub, product/offer va test purchase operator tomonidan keyin bajariladi. |

Rasmiy Google Play Developer API, Billing/RTDN, Data Safety, payments policy, target API, Families va tester talablari bo‘yicha manba va qadamlar [PLAY_CONSOLE_SETUP.md](./PLAY_CONSOLE_SETUP.md)-da.
