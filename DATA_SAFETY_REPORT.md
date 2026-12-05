# MathCity AI — kodga asoslangan Data Safety hisoboti

## Holat va chegaralar

Bu hisobot manba kodini ko‘rib chiqish natijasidir; Google Play Console shakli emas. Production environment, real storage provayderlari, server loglari, backup siyosati, uchinchi tomon shartlari va ilovaning yakuniy imzolangan APK/AAB’i to‘liq tekshirilmagan. Shu sababli hisobot **Play Console’ga topshirishga tayyor deb hisoblanmasin**.

Google Play Data Safety shakli ilova va undagi SDK’lar orqali qurilmadan tashqariga uzatiladigan ma’lumotlarni ham qamrab oladi. Yakuniy javoblar Play Console’da operator tomonidan tasdiqlanishi kerak: [Data Safety talablari](https://support.google.com/googleplay/android-developer/answer/10787469).

## Kodda kuzatilgan ma’lumotlar

| Ma’lumot turi | Kodda ko‘rilgan foydalanish | Tekshirish holati |
|---|---|---|
| Hisob va autentifikatsiya | Email, username, xeshlangan parol; Google/Apple identifikatorlari; sessiya/JWT. `backend/prisma/schema.prisma` dagi `User` modeli. | Kodda tasdiqlandi; tashqi login provider sozlamalari va ularning bolalar uchun yaroqliligi alohida tasdiqlanmagan. |
| Profil/yosh | Ko‘rsatiladigan ism, tug‘ilgan sana, yosh, sinf, rejim, avatar; ixtiyoriy telefon. `StudentProfile` va `User`. | Kodda tasdiqlandi; yosh/vasiylik jarayoni mustaqil tekshirilmagan. |
| Ta’lim va faollik | Dars/test/mashq natijalari, o‘yinlar, coin, XP, yutuqlar va reytingga tegishli qiymatlar. | Kodda bir nechta Prisma modeli bilan qayd etiladi; aniq retention muddati topilmadi. |
| AI so‘rovlari | Prompt, javob va ayrim metama’lumotlar `AiQueryLog` modelida saqlanadi. AI route matn va oldingi xabar kontekstini Gemini API’ga yuboradi; multimodal route rasm/ovozni ham yuborishi mumkin. | Tashqi uzatish kodi tasdiqlandi. Gemini’ning amaldagi hisob sozlamalari, retention va bolalar ma’lumotlari bo‘yicha shartlari tekshirilmagan. |
| Media va support | Ilovada rasm/ovoz tanlash/yozish mavjud. Backend S3/R2, Supabase Storage, Cloudinary yoki PostgreSQL fallback’ini qo‘llab-quvvatlaydi. | Qaysi provayder ishlab turgani, joylashuv, retention va o‘chirish holati production’dan tekshirilmagan. |
| To‘lov va obuna | Provider, tranzaksiya/order identifikatori, tarif, summa, chegirma, holat, obuna muddati; Google Play xarid tokeni shifrlangan holda saqlanadi. | To‘lov oqimlari kodda mavjud. To‘liq karta raqami/CVV uchun Prisma maydoni ko‘rilmadi; provayderning o‘z ma’lumot qayta ishlashi alohida ko‘rib chiqilishi kerak. |
| Qurilma ruxsatlari | Android manifestda internet, tarmoq holati, mikrofon, kamera, rasm o‘qish ruxsatlari bor; kodda `image_picker`, `record`, `speech_to_text` ishlatiladi. | Funksiya bilan bog‘liqligi ko‘rildi. Yakuniy merged manifest va barcha transitive SDK ruxsatlari build artifact’da tekshirilishi kerak. |

## Tashqi uzatishlar va SDK’lar

Kodda Google Sign-In, Apple Sign-In, Gemini API, Google Play Billing, Click/Payme va shartli media storage integratsiyalari aniqlandi. Backend SMS xizmati bilan ham ishlashi mumkin. Flutter’ning to‘g‘ridan-to‘g‘ri dependency ro‘yxatida alohida analytics SDK ko‘rinmadi, ammo bu transitive dependency, web skriptlari, server loglari yoki amaldagi production telemetriyasi yo‘qligini isbotlamaydi.

Google Play qoidalariga ko‘ra ilova ichidagi SDK’larning ma’lumot yig‘ishi va uchinchi tomonga uzatishi ham Data Safety javoblariga kiritilishi mumkin. Har bir provider’ning shartlari, data processing sozlamalari va ma’lumotni o‘chirish imkoniyati tekshirilmaguncha “ma’lumot ulashilmaydi” yoki “reklama kuzatuvi yo‘q” degan umumiy bayonot berilmasin.

## Bolalar xavfsizligi va hisobni o‘chirish

- Ilova o‘quvchilar va voyaga yetmaganlar uchun mo‘ljallangan. `StudentProfile` tug‘ilgan sana/yoshni saqlaydi.
- Ko‘rilgan auth/profile oqimlarida ota-ona roziligini tasdiqlaydigan alohida mexanizm aniqlanmadi. Google Families talablari, yosh guruhlari va Google/Apple SDK’larining bolalar uchun yaroqliligi mustaqil tekshirilishi kerak.
- Sozlamalarda hisobni o‘chirish oqimi bor; backend foydalanuvchini DB’dan o‘chiradi. Biroq `AiQueryLog` va eski `PaymentRecord` modellari foydalanuvchiga Prisma relation/FK bilan bog‘lanmagan. Tashqi storage obyektlari va backup’larni ham hisob o‘chirish paytida tozalash ko‘rilmadi. Shuning uchun “barcha ma’lumotlar butunlay o‘chadi” deb va’da berib bo‘lmaydi; retained moliyaviy yozuvlar uchun asos va retention siyosati aniqlanishi kerak.
- `frontend/web/account-deletion.html` tashqi so‘rov yo‘lini ko‘rsatadi, lekin undagi `support@mathcity.ai` pochta qutisi va so‘rov jarayoni hali tasdiqlanmagan. Bu manzilni tekshirish va sahifani haqiqiy hosting’da ochilishini sinash nashr oldi blokerdir.

## Play Console oldidan bajariladigan ishlar

1. Release build’ning merged Android manifestini va transitive SDK’larni tekshirib, data inventory’ni yangilang.
2. Production’da faol AI, login, storage, SMS va billing provayderlari hamda ularning hudud/retention sozlamalarini tasdiqlang.
3. AI’ga yuboriladigan matn/rasm/ovoz, profil-yosh ma’lumotlari, to‘lov metadata’si va media retention’ini amaldagi maxfiylik matnida aniq bayon qiling.
4. Account deletion’ni DB, AI loglari, billing ma’lumotlari uchun asoslangan retention, tashqi storage va backup kesimida sinang. Tashqi email so‘rov kanalini amalda tekshiring.
5. Families/target audience, ota-ona roziligi, AI kontent xavfsizligi va barcha SDK’larning bolalar bo‘yicha shartlarini ko‘rib chiqing.
6. Har bir savolga real production xatti-harakati asosida javob berib, Data Safety shaklini Play Console’da topshiring.

### Tasdiqlangan rasmiy manbalar

- [Google Play Data Safety](https://support.google.com/googleplay/android-developer/answer/10787469)
- [Google Play User Data policy](https://support.google.com/googleplay/android-developer/answer/10144311)
- [Google Play Families policy](https://support.google.com/googleplay/android-developer/answer/9893335)
- [Account deletion requirements](https://support.google.com/googleplay/android-developer/answer/13327111)

**Xulosa:** koddan ko‘rinadigan ma’lumot turlari hujjatlashtirildi, ammo Data Safety deklaratsiyasi, Families muvofiqligi, tashqi deletion oqimi, retention va faol production provider’lari **TASDIQLANMAGAN**.
