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
| Toza migration | Bajarildi, production uchun alohida tasdiq kerak | Yangi oldingi migration qo‘shildi; disposable DB’da 18/18 migration deploy va status tekshiruvi o‘tdi. Joriy db-push sxemasida mavjud yozuvlar saqlanishi ham sinovdan o‘tdi. Production tarixi noma’lum va DB’ga ulanilmadi. |
| Flutter test/analyze | Bajarildi | Toza `main` baseline: **444 passed, 4 failed / 448 jami** (Home 360/390/430 px golden’lari va dars mini-testi). Feature branch: `flutter test --no-pub` **451 passed, 0 failed**; `flutter analyze --no-pub`: issues 0. Terms havolasi qo‘shilgach 768 px login golden’dagi footer o‘zgarishi ko‘zdan kechirilib, faqat shu golden yangilandi. |
| Backend test/build | Bajarildi | DB bilan `npm test`: 49 suite, 1,284 test passed; yakuniy account deletion error handling’dan keyin 3 suite/42 test passed; `npm run build` passed. |
| Web build | Bajarildi | `flutter build web --release` o‘tdi; maxfiylik, foydalanish shartlari va hisobni o‘chirish HTML sahifalari `build/web` ichida. Wasm dry-run’da `flutter_secure_storage_web`/`flutter_tts_web` mos kelmasligi haqida ogohlantirish chiqdi; JavaScript web build muvaffaqiyatli. |
| Play/Standalone build | Bajarildi | Play AAB: `frontend/build/app/outputs/bundle/release/app-release.aab` (73,659,782 bytes). Standalone release APK: `frontend/build/app/outputs/flutter-apk/app-standalone-release.apk` (84,027,296 bytes). |
| Maxfiylik/huquqiy hujjatlar | Qisman | Kodga asoslangan Data Safety hisoboti va o‘zbek/rus/ingliz tillarida Terms loyihasi qo‘shildi. Yuridik tasdiq, Data Safety shakli, Families/AI safety ko‘rigi va tashqi account-deletion email oqimi **Bajarilmadi**. |
| Play Console/real xarid | **Bajarilmadi** | Developer hisobi yo‘q; account, merchant, bank, service account, Pub/Sub, product/offer va test purchase operator tomonidan keyin bajariladi. |

Rasmiy Google Play Developer API, Billing/RTDN, Data Safety, payments policy, target API, Families va tester talablari bo‘yicha manba va qadamlar [PLAY_CONSOLE_SETUP.md](./PLAY_CONSOLE_SETUP.md)-da. Build muvaffaqiyati release signing, Play Console upload yoki haqiqiy xaridni tasdiqlamaydi; UZS merchant eligibility **TASDIQLANMAGAN**.
