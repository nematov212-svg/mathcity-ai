# Google Play Console sozlash qo‘llanmasi

Ushbu ro‘yxat Developer hisob ochilgandan keyingi ishlar uchun. Hozircha Google Play Console, Google Cloud, merchant profil yoki bank hisobiga ulanilmadi; quyidagi tashqi amallarning barchasi **BAJARILMADI**. Ilova haqiqiy Play xaridi bilan sinovdan o‘tkazilmadi.

## 1. Developer hisobini ochish va tasdiqlash

- [Google Play Console](https://play.google.com/console/signup) orqali hisob oching va Console so‘ragan shaxs/tashkilot ma’lumotlari hamda tasdiqlash jarayonlarini bajaring.
- Developer profilidagi aloqa ma’lumotlarini tekshiring. Hisob tasdiqlangani va Play’da ilova e’lon qilishga yaroqli ekanini Console’dan ko‘ring.
- Hisob ochish badali, tasdiqlash usullari va muddatlar Console’da ko‘rsatilgan joriy shartlarga bog‘liq.
- Yangi shaxsiy hisoblarda yopiq test bo‘yicha talablar bo‘lishi mumkin. 2023-yil 13-noyabrdan keyin ochilgan shaxsiy hisoblar uchun hozirgi hujjat kamida 12 testerning 14 kun uzluksiz qatnashgan yopiq testini va production access so‘rovini talab qiladi. Hisob turi va sana bo‘yicha Console’dagi amaldagi talabni tasdiqlang.

## 2. Ilova yaratish va App Bundle

- Play Console’da yangi app yarating; package/application ID `com.mathcityai.mathcity_ai` bo‘lishi kerak. Mavjud app bilan package ID mos kelmasa, Play’ga alohida app sifatida chiqadi.
- Store listing, ekran rasmlari, ilova tavsifi, support kontakt va content rating ma’lumotlarini kiriting.
- Hozirgi manba `targetSdk=36` va AAB build’ni sozlagan. Console’ning release vaqtida qo‘llaydigan target API talabini qayta tekshiring.
- Play App Signing’ni Console ko‘rsatmalariga muvofiq sozlang. Upload key’ni egasi boshqarsin; release uchun debug signing ishlatmang.
- Build buyrug‘i: `cd frontend && flutter build appbundle --release --flavor play`.
- Mahalliy `frontend/android/key.properties` va keystore qiymatlarini commit qilmang yoki chat/logga chiqarmang.

## 3. Merchant, Payments Profile va bank

- Monetizatsiya uchun Play Console’dagi to‘lov profilini yarating yoki tegishli profilni ulang.
- Merchant/payment profilida yuridik shaxs yoki shaxs ma’lumotlari, soliq va bank rekvizitlarini Console talabiga ko‘ra to‘ldiring.
- Payments Center’da bank hisobini qo‘shib tasdiqlang; hisob egasi va mamlakat ma’lumotlari profil bilan mosligini tekshiring.
- O‘zbekistondan merchant sifatida ro‘yxatdan o‘tish, foydalanuvchidan UZS’da olish, bankka payout qilish va soliq talablari **TASDIQLANMAGAN**. Console va rasmiy mamlakat/valyuta ro‘yxatlarida aynan o‘z hisobingiz uchun tekshirmasdan imkoniyat bor deb hisoblamang.

## 4. Subscription product, base plan va offer

- Monetize with Play → Products → Subscriptions bo‘limida Pro va Max uchun subscription product yarating. Product ID’larni barqaror tanlang; ular ushbu repoda hali sozlanmagan.
- Har bir product ichida oylik va yillik base plan, billing period, renewal va availability’ni sozlang.
- Faqat Console ruxsat bergan hududlarda regional narxni kiriting. Quyidagi summalar koddagi maqsadli UZS katalog qiymatlari, Play tasdiqlagan narx emas:

  | Tarif | Maqsadli oddiy narx | Maqsadli 30% chegirma |
  |---|---:|---:|
  | Pro oylik | 29 000 UZS | 20 300 UZS |
  | Pro yillik | 348 000 UZS | 243 600 UZS |
  | Max oylik | 56 000 UZS | 39 200 UZS |
  | Max yillik | 672 000 UZS | 470 400 UZS |

- Backend chegirmani serverdagi `discount_expires_at`/168 soat eligibility bo‘yicha hisoblaydi. Play offer-i entitlement’ni o‘zi bermaydi. Play Console offer’ining eligibility, chegirma turi, muddati, yangilanish narxi va server quote’i o‘zaro mosligini test account bilan tekshiring. Bitta offer bir nechta yangilanish davrida chegirma bersa, checkout UI/API narx bosqichlarini to‘liq tekshirmaguncha uni yoqmang.
- Console’dagi product, base plan, offer ID’larini quyidagi backend environment nomlariga birma-bir moslang:
  - `GOOGLE_PLAY_PRODUCT_PRO_MONTHLY`, `GOOGLE_PLAY_BASE_PLAN_PRO_MONTHLY`, `GOOGLE_PLAY_OFFER_PRO_MONTHLY`
  - `GOOGLE_PLAY_PRODUCT_PRO_YEARLY`, `GOOGLE_PLAY_BASE_PLAN_PRO_YEARLY`, `GOOGLE_PLAY_OFFER_PRO_YEARLY`
  - `GOOGLE_PLAY_PRODUCT_MAX_MONTHLY`, `GOOGLE_PLAY_BASE_PLAN_MAX_MONTHLY`, `GOOGLE_PLAY_OFFER_MAX_MONTHLY`
  - `GOOGLE_PLAY_PRODUCT_MAX_YEARLY`, `GOOGLE_PLAY_BASE_PLAN_MAX_YEARLY`, `GOOGLE_PLAY_OFFER_MAX_YEARLY`
- Foydalanuvchiga billing period, avtomatik yangilanish, keyingi davr narxi, bekor qilish va boshqarish yo‘lini Play siyosatiga muvofiq, xariddan oldin aniq ko‘rsating. Haqiqiy product va renewal narxlarini license tester orqali tasdiqlang.

## 5. Google Publisher API va service account

- Google Cloud’da loyiha tanlang yoki yarating va Google Play Developer API’ni yoqing.
- Service account yarating; key JSON’ni faqat maxfiy backend konfiguratsiyasida saqlang.
- Play Console → Users and permissions’da service account email’ini kerakli minimal huquqlar bilan taklif qiling. Subscription ma’lumotini ko‘rish va acknowledge qilish uchun zarur ruxsatlarni tekshiring.
- JSON’ni `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` sifatida backend secret manager’ga kiriting. JSON faylini Flutter ichiga, repository’ga yoki issue/chat’ga qo‘ymang.
- Serverda `GOOGLE_PLAY_PACKAGE_NAME=com.mathcityai.mathcity_ai` va token encryption/HMAC/account ID uchun alohida, xavfsiz kalitlarni sozlang. Kalitlarni bir-biriga qayta ishlatmang.

## 6. Railway/Render backend sozlamalari

- Repository konfiguratsiyasida hozir backend Render’da ishlashi ko‘rsatilgan. Railway bu loyihada tasdiqlangan hosting emas; Railway’ga ko‘chirish alohida qaror va release ishi.
- Render Dashboard → backend service → Environment’da yuqoridagi service account JSON, uchta maxfiy kalit, Play product mapping, package name, RTDN audience/email va kerakli `DATABASE_URL`’ni sozlang.
- `PLAY_BILLING_ENABLED=false` va `PLAY_ALLOW_TEST_PURCHASES=false` qiymatlarini saqlang. Faqat izolyatsiyalangan staging hamda test account sozlamalari tasdiqlangandan keyin o‘zgartiring.
- Maxfiy qiymatlarni logga chiqarmang, `.env`, build artifact yoki GitHub’ga commit qilmang.

## 7. Pub/Sub va RTDN

- Google Cloud Pub/Sub topic yaratib, Play Console’da Real-time developer notifications’ga ulang.
- Authenticated push subscription sozlang va backend endpoint sifatida `/api/subscriptions/google-play/rtdn` ko‘rsating.
- Push token audience va service account email’ini `GOOGLE_PLAY_PUBSUB_AUDIENCE` hamda `GOOGLE_PLAY_PUBSUB_SERVICE_ACCOUNT_EMAIL` bilan aniq moslang.
- RTDN xabari xarid tasdig‘i emas: backend Google Play Developer API’dan obunaning yakuniy holatini qayta olishi kerak. Test notification, renew, cancel, grace, hold, revoke/refund va expire hodisalarini test topic yoki license account bilan tekshiring.
- Ushbu loyiha uchun real Pub/Sub yetkazib berish va RTDN callback **BAJARILMADI**.

## 8. Maxfiylik, Data Safety, bolalar va AI

- `frontend/web/privacy.html` va ilova ichidagi maxfiylik matnini production server, real SDK va media storage sozlamalari bilan taqqoslang. Kodga asoslangan dastlabki inventory [DATA_SAFETY_REPORT.md](./DATA_SAFETY_REPORT.md)-da; retention, region va provider’larning production sozlamalari tasdiqlanmagan.
- Data Safety formasini barcha bevosita va transitive SDK hamda server integratsiyalari bilan taqqoslab to‘ldiring. AI matn/rasm/ovoz, auth, hosting, support, billing metadata, retention va deletion’ni hisobga oling. Hisobot Play Console shaklini to‘ldirish o‘rnini bosmaydi.
- O‘zbek, rus va ingliz tillaridagi Terms of Service loyihasi ilova va `frontend/web/terms.html` sahifasiga qo‘shildi. U yuridik ko‘rikdan o‘tmagan va ro‘yxatdan o‘tish/xarid oldidan shartlarga aniq rozilik oqimi **Bajarilmadi**. Renewal, narx, bekor qilish va refund shartlarini legal review’dan keyin xarid UI bilan moslang.
- Maqsadli yosh guruhini haqiqatga mos belgilang; Families Policy, ota-ona roziligi, bolalar ma’lumotlari va target audience deklaratsiyalarini Play Console’da tekshiring.
- AI javoblarini xabar qilish, zararli natijaga munosabat, moderation/escalation va bolalarga mos xavfsizlik bo‘yicha inson ko‘rigidan o‘tkazing; ushbu siyosat auditi hali to‘liq emas.
- `frontend/web/account-deletion.html` tashqi so‘rov yo‘li sifatida qo‘shildi, lekin sahifa deploy qilinmagan, support email ishlashi tekshirilmagan va media/AI log/legacy payment/backup o‘chirilishi to‘liq tasdiqlanmagan. Amalda ochilishini, so‘rovni qabul qilish jarayonini va o‘chirish natijasini tekshirmasdan Play Console’da tayyor deb belgilang.

## 9. Test track, purchase va release

1. Internal test’ga AAB yuklang; tester’lar va license tester’larni qo‘shing.
2. To‘rtta tarif uchun test purchase, bekor qilish, pending, tiklash, acknowledgement, takroriy callback/token, boshqa hisob tokeni, yangilanish, grace period, account hold, revoke/refund va expiry’ni tekshiring.
3. Admin moliya panelida Play obuna xaridi/holatini tekshiring. Play’ning gross/net payout’i va refund summasini API ma’lumotlarisiz hisoblamang.
4. Closed test oching. Yangi personal account uchun 12 tester/14 kun talablari qo‘llansa, ularni bajarib production access’ga ariza bering.
5. Store listing, Data Safety, maxfiylik siyosati, Terms, target audience, content rating, app access, ruxsatlar, SDK deklaratsiyasi va subscription disclosure’ni yakuniy ko‘rib chiqing.
6. Console review’dan o‘tgandan so‘ng staged production rollout’ni egasi tasdiqlasin. Bu ishda app upload, test xaridi va production release **BAJARILMADI**.

## Rasmiy manbalar

- [Google Play Developer API’ga kirish](https://developers.google.com/android-publisher/getting_started)
- [Payments policy](https://support.google.com/googleplay/android-developer/answer/9858738?hl=en)
- [Subscription setup](https://support.google.com/googleplay/android-developer/answer/140504?hl=en)
- [Narx va valyuta availability](https://support.google.com/googleplay/android-developer/answer/6334373?hl=en)
- [Mamlakat narx diapazoni va valyutalari](https://support.google.com/googleplay/android-developer/answer/10532353?hl=en)
- [RTDN reference](https://developer.android.com/google/play/billing/rtdn-reference)
- [Data Safety form](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en)
- [Testing tracks](https://support.google.com/googleplay/android-developer/answer/9845334?hl=en)
- [New personal account testing requirements](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en)
- [Target API requirements](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en)
- [Families Policy](https://support.google.com/googleplay/android-developer/answer/9893335?hl=en)
