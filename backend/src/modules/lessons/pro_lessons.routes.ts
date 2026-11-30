import { Router, Response } from 'express';
import { authMiddleware, AuthenticatedRequest } from '../../middleware/auth.js';
import { repository } from '../../utils/repository.js';

export const proLessonsRouter = Router();

interface ProLessonItem {
  id: string;
  orderNumber: string;
  title: string;
  duration: string;
  category: 'sat' | 'mental';
  moduleId: string;
  fullContent?: {
    summary: string;
    tips: string[];
    sampleProblem: {
      question: string;
      solution: string;
      answer: string;
    };
    practiceCount: number;
  };
}

interface ProModuleItem {
  id: string;
  category: 'sat' | 'mental';
  title: string;
  description: string;
  lessonsCount: number;
  durationMinutes: number;
  difficulty: 'Oson' | 'O‘rta' | 'Ilg‘or' | 'Ekspert';
  certificateBadge?: string;
  xpReward: number;
  lessons: ProLessonItem[];
}

const SAT_MODULES: ProModuleItem[] = [
  {
    id: 'sat_algebra',
    category: 'sat',
    title: 'Heart of Algebra (Algebra asoslari)',
    description: 'Chiziqli tenglamalar, tengsizliklar va ularning grafiklarini tahlil qilish',
    lessonsCount: 4,
    durationMinutes: 85,
    difficulty: 'O‘rta',
    xpReward: 350,
    lessons: [
      {
        id: 'sat_alg_01',
        orderNumber: '01',
        title: 'Chiziqli tenglamalar va burchak koeffitsiyenti (Slope)',
        duration: '20 daqiqa',
        category: 'sat',
        moduleId: 'sat_algebra',
        fullContent: {
          summary: 'y = mx + b tenglamasidagi m (burchak koeffitsiyenti) va b (y-kesishma) qiymatlarining grafik ma’nosi.',
          tips: ['Parallel to‘g‘ri chiziqlarning burchak koeffitsiyentlari teng bo‘ladi (m1 = m2).', 'Perpendikulyar chiziqlar uchun m1 * m2 = -1.'],
          sampleProblem: {
            question: 'Agar to‘g‘ri chiziq (2, 5) va (4, 11) nuqtalardan o‘tsa, uning burchak koeffitsiyenti nechaga teng?',
            solution: 'm = (y2 - y1) / (x2 - x1) = (11 - 5) / (4 - 2) = 6 / 2 = 3.',
            answer: '3',
          },
          practiceCount: 8,
        },
      },
      {
        id: 'sat_alg_02',
        orderNumber: '02',
        title: 'Tenglamalar sistemasi va yechimlar soni',
        duration: '22 daqiqa',
        category: 'sat',
        moduleId: 'sat_algebra',
        fullContent: {
          summary: 'Tenglamalar sistemasining 0 ta, 1 ta yoki cheksiz ko‘p yechimga ega bo‘lish shartlari.',
          tips: ['Koeffitsiyentlar nisbati a1/a2 = b1/b2 != c1/c2 bo‘lsa, yechim yo‘q.', 'a1/a2 = b1/b2 = c1/c2 bo‘lsa, cheksiz yechim mavjud.'],
          sampleProblem: {
            question: '2x + 3y = 7 va 4x + 6y = k sistemasi cheksiz yechimga ega bo‘lsa, k qiymatini toping.',
            solution: 'Koeffitsiyentlar nisbati 2/4 = 3/6 = 7/k => 1/2 = 7/k => k = 14.',
            answer: '14',
          },
          practiceCount: 10,
        },
      },
      {
        id: 'sat_alg_03',
        orderNumber: '03',
        title: 'Chiziqli tengsizliklar va oraliqlar tahlili',
        duration: '18 daqiqa',
        category: 'sat',
        moduleId: 'sat_algebra',
        fullContent: {
          summary: 'Chiziqli tengsizliklar grafigini chizish va nuqtalar sohasini tekshirish usullari.',
          tips: ['Manfiy songa ko‘paytirilganda yoki bo‘linganda tengsizlik ishorasi teskarisiga o‘zgaradi.'],
          sampleProblem: {
            question: '-3x + 4 <= 19 tengsizlikning eng kichik butun yechimini toping.',
            solution: '-3x <= 15 => x >= -5. Eng kichik butun yechim: -5.',
            answer: '-5',
          },
          practiceCount: 6,
        },
      },
      {
        id: 'sat_alg_04',
        orderNumber: '04',
        title: 'Absolyut qiymatli tenglamalar va masofalar',
        duration: '25 daqiqa',
        category: 'sat',
        moduleId: 'sat_algebra',
        fullContent: {
          summary: '|x - a| = d ifodasi sonlar o‘qida x nuqtadan a nuqtagacha bo‘lgan masofa d ekanini bildiradi.',
          tips: ['Modulli tenglamani ochishda ikkita holat ko‘riladi: musbat va manfiy qiymat.'],
          sampleProblem: {
            question: '|2x - 6| = 10 tenglamaning barcha ildizlari yig‘indisini toping.',
            solution: '2x - 6 = 10 => 2x = 16 => x = 8. 2x - 6 = -10 => 2x = -4 => x = -2. Yig‘indi = 8 + (-2) = 6.',
            answer: '6',
          },
          practiceCount: 8,
        },
      },
    ],
  },
  {
    id: 'sat_problem_solving',
    category: 'sat',
    title: 'Problem Solving & Data Analysis (Ma’lumotlar tahlili)',
    description: 'Nisbat, murakkab foiz, ehtimollik va statistik diagrammalar',
    lessonsCount: 3,
    durationMinutes: 62,
    difficulty: 'Ilg‘or',
    xpReward: 320,
    lessons: [
      {
        id: 'sat_ps_01',
        orderNumber: '01',
        title: 'Nisbatlar va birliklar konversiyasi',
        duration: '18 daqiqa',
        category: 'sat',
        moduleId: 'sat_problem_solving',
        fullContent: {
          summary: 'O‘lchov birliklarini almashtirish va to‘g‘ri proporsiya tuzish qoidalari.',
          tips: ['Birliklar konversiyasida zanjirli ko‘paytirish usulidan foydalaning.'],
          sampleProblem: {
            question: 'Mashina 60 mil/soat tezlik bilan harakatlansa, 1 daqiqada necha fut masofa bosadi? (1 mil = 5280 fut)',
            solution: '(60 mil / 60 daqiqa) * 5280 fut/mil = 5280 fut/daqiqa.',
            answer: '5280',
          },
          practiceCount: 8,
        },
      },
      {
        id: 'sat_ps_02',
        orderNumber: '02',
        title: 'Murakkab foizlar va eksponensial o‘sish',
        duration: '24 daqiqa',
        category: 'sat',
        moduleId: 'sat_problem_solving',
        fullContent: {
          summary: 'A = P(1 + r/n)^(nt) formulasi yordamida o‘sish va kamayishni modellashtirish.',
          tips: ['Agar har yili 5% ga oshsa, ko‘paytiruvchi koeffitsiyent 1.05 bo‘ladi.'],
          sampleProblem: {
            question: '1000$ omonat har yili 10% ga oshsa, 2 yildan keyin qancha bo‘ladi?',
            solution: '1000 * 1.10 * 1.10 = 1210$.',
            answer: '1210',
          },
          practiceCount: 6,
        },
      },
      {
        id: 'sat_ps_03',
        orderNumber: '03',
        title: 'Gistogrammalar, o‘rtacha qiymat va mediana',
        duration: '20 daqiqa',
        category: 'sat',
        moduleId: 'sat_problem_solving',
        fullContent: {
          summary: 'Mean (o‘rtacha qiymat), Median (mediana) va Outliers (keskin farq qiluvchi sonlar).',
          tips: ['Outlier sonlar mediyanaga nisbatan o‘rtacha qiymatga (mean) ko‘proq ta’sir ko‘rsatadi.'],
          sampleProblem: {
            question: '5 ta talabaning ballari: 70, 80, 85, 90, 100. Mediana qaysi songa teng?',
            solution: 'O‘rtadagi 3-son 85 bo‘ladi.',
            answer: '85',
          },
          practiceCount: 7,
        },
      },
    ],
  },
  {
    id: 'sat_advanced_math',
    category: 'sat',
    title: 'Passport to Advanced Math (Ilg‘or matematika)',
    description: 'Kvadrat tenglamalar, ko‘phadlar va nochiziqli funksiyalar',
    lessonsCount: 3,
    durationMinutes: 67,
    difficulty: 'Ilg‘or',
    xpReward: 380,
    lessons: [
      {
        id: 'sat_adv_01',
        orderNumber: '01',
        title: 'Parabolaning cho‘qqisi va simmetriya o‘qi',
        duration: '22 daqiqa',
        category: 'sat',
        moduleId: 'sat_advanced_math',
        fullContent: {
          summary: 'y = ax^2 + bx + c da cho‘qqi nuqta x = -b / (2a) formulasidan topiladi.',
          tips: ['a > 0 bo‘lsa parabola yuqoriga qaragan (minimum), a < 0 bo‘lsa pastga (maksimum).'],
          sampleProblem: {
            question: 'f(x) = x^2 - 6x + 14 funksiyaning eng kichik qiymatini toping.',
            solution: 'x = 6/2 = 3. f(3) = 9 - 18 + 14 = 5.',
            answer: '5',
          },
          practiceCount: 8,
        },
      },
      {
        id: 'sat_adv_02',
        orderNumber: '02',
        title: 'Ko‘phadlarni ko‘paytuvchilarga ajratish va qoldiq teoremasi',
        duration: '20 daqiqa',
        category: 'sat',
        moduleId: 'sat_advanced_math',
        fullContent: {
          summary: 'P(x) ko‘phadni (x - a) ga bo‘lgandagi qoldiq P(a) ga teng bo‘ladi.',
          tips: ['Agar P(a) = 0 bo‘lsa, (x - a) ko‘phadning ko‘paytuvchisi hisoblanadi.'],
          sampleProblem: {
            question: 'x^3 - 2x + k ko‘phad (x - 2) ga qoldiqsiz bo‘linsa, k ni toping.',
            solution: 'P(2) = 8 - 4 + k = 0 => 4 + k = 0 => k = -4.',
            answer: '-4',
          },
          practiceCount: 7,
        },
      },
      {
        id: 'sat_adv_03',
        orderNumber: '03',
        title: 'Ratsional tenglamalar va yondosh ildizlar',
        duration: '25 daqiqa',
        category: 'sat',
        moduleId: 'sat_advanced_math',
        fullContent: {
          summary: 'Maxrajni nolga aylantiruvchi yot ildizlarni (extraneous solutions) tekshirish.',
          tips: ['Har doim topilgan ildizni dastlabki maxrajga qo‘yib tekshiring!'],
          sampleProblem: {
            question: '(x^2 - 9)/(x - 3) = 6 tenglamaning haqiqiy ildizlari soni nechta?',
            solution: 'x != 3 bo‘lganda x + 3 = 6 => x = 3. Ammo x = 3 maxrajni 0 qiladi, shuning uchun ildiz yo‘q (0 ta).',
            answer: '0',
          },
          practiceCount: 6,
        },
      },
    ],
  },
  {
    id: 'sat_mock_test',
    category: 'sat',
    title: 'Mock Test (To‘liq SAT Simulyatsiyasi)',
    description: 'Vaqtli sinov testi: 44 ta savol, haqiqiy SAT ballini baholash',
    lessonsCount: 2,
    durationMinutes: 70,
    difficulty: 'Ekspert',
    certificateBadge: 'SAT Math Pro Master',
    xpReward: 500,
    lessons: [
      {
        id: 'sat_mock_01',
        orderNumber: '01',
        title: 'SAT Math Module 1 — Asosiy qism (22 ta savol)',
        duration: '35 daqiqa',
        category: 'sat',
        moduleId: 'sat_mock_test',
        fullContent: {
          summary: 'Algebra, geometriya va ma’lumotlar tahlili bo‘yicha birinchi bosqich sinovi.',
          tips: ['Har bir savolga o‘rtacha 1.5 daqiqa vaqt ajrating.'],
          sampleProblem: {
            question: 'Tenglama: 3x - 5 = 16. x = ?',
            solution: '3x = 21 => x = 7.',
            answer: '7',
          },
          practiceCount: 22,
        },
      },
      {
        id: 'sat_mock_02',
        orderNumber: '02',
        title: 'SAT Math Module 2 — Qiyin adaptiv qism (22 ta savol)',
        duration: '35 daqiqa',
        category: 'sat',
        moduleId: 'sat_mock_test',
        fullContent: {
          summary: 'Ilg‘or funksiyalar, trigonometriya va tahliliy geometriya bo‘yicha sinov.',
          tips: ['Savollarni diqqat bilan o‘qib, kalit so‘zlarga e’tibor bering.'],
          sampleProblem: {
            question: 'x^2 + y^2 = 25 doira chizig‘iga (3, 4) nuqtada o‘tkazilgan urinma burchak koeffitsiyenti?',
            solution: 'Radius slope = 4/3. Urinma perpendikulyar bo‘lgani uchun m = -3/4.',
            answer: '-3/4',
          },
          practiceCount: 22,
        },
      },
    ],
  },
];

const MENTAL_MODULES: ProModuleItem[] = [
  {
    id: 'mental_basics',
    category: 'mental',
    title: 'Boshlang‘ich daraja (Soroban & Do‘st sonlar)',
    description: 'Abakus asoslari, barmoqlar bilan sanash va "5 hamda 10 do‘stlari" formulalari',
    lessonsCount: 2,
    durationMinutes: 33,
    difficulty: 'Oson',
    xpReward: 250,
    lessons: [
      {
        id: 'men_bas_01',
        orderNumber: '01',
        title: 'Soroban abakusi va "5 do‘sti" qoidalari',
        duration: '15 daqiqa',
        category: 'mental',
        moduleId: 'mental_basics',
        fullContent: {
          summary: '1 + 4 = 5, 2 + 3 = 5 munosabatlari va abakusda pastki donalarni ko‘tarish.',
          tips: ['+4 qo‘shish uchun: +5 qo‘shib, -1 ayirish kifoya (+5 - 1).'],
          sampleProblem: {
            question: '4 ga 4 qo‘shish formulasi qanday?',
            solution: '+5 - 1 = +4.',
            answer: '+5 - 1',
          },
          practiceCount: 15,
        },
      },
      {
        id: 'men_bas_02',
        orderNumber: '02',
        title: '10 do‘sti va o‘tishli qo‘shish formulalari',
        duration: '18 daqiqa',
        category: 'mental',
        moduleId: 'mental_basics',
        fullContent: {
          summary: '10 ga to‘ldiruvchi juftliklar: 9+1, 8+2, 7+3, 6+4, 5+5.',
          tips: ['+9 qo‘shish uchun: +10 qo‘shib, -1 ayiriladi (+10 - 1).'],
          sampleProblem: {
            question: '8 ga 7 qo‘shish mental arifmetikada qanday bajariladi?',
            solution: '7 ning 10 do‘sti 3. Shuning uchun: +10 - 3 = 15.',
            answer: '15',
          },
          practiceCount: 15,
        },
      },
    ],
  },
  {
    id: 'mental_speed_add_sub',
    category: 'mental',
    title: 'Tezkor qo‘shish va ayirish (Flash Anzan)',
    description: 'Ko‘p xonali sonlarni chapdan o‘ngga qarab chaqmoqdek tezlikda xayolda hisoblash',
    lessonsCount: 2,
    durationMinutes: 36,
    difficulty: 'O‘rta',
    xpReward: 300,
    lessons: [
      {
        id: 'men_spd_01',
        orderNumber: '01',
        title: 'Ikki xonali sonlarni chapdan o‘ngga qo‘shish',
        duration: '16 daqiqa',
        category: 'mental',
        moduleId: 'mental_speed_add_sub',
        fullContent: {
          summary: 'Katta razryadlardan (o‘nliklar) boshlab qo‘shish xayolda eslab qolishni osonlashtiradi.',
          tips: ['Masalan: 47 + 38 = (40 + 30) + (7 + 8) = 70 + 15 = 85.'],
          sampleProblem: {
            question: '68 + 27 ni chapdan o‘ngga qarab yeching.',
            solution: '60 + 20 = 80; 8 + 7 = 15; 80 + 15 = 95.',
            answer: '95',
          },
          practiceCount: 20,
        },
      },
      {
        id: 'men_spd_02',
        orderNumber: '02',
        title: 'Ketma-ket 10 ta sonni yig‘ish (Flash Anzan)',
        duration: '20 daqiqa',
        category: 'mental',
        moduleId: 'mental_speed_add_sub',
        fullContent: {
          summary: 'Ekranda sekundiga almashinuvchi sonlarni ichki tasavvur abakusida qo‘shish.',
          tips: ['Ko‘zingizni yumib abakus donalarining harakatini tasavvur qiling.'],
          sampleProblem: {
            question: 'Ketma-ket yig‘indi: 5 + 7 + 3 + 8 + 2 = ?',
            solution: '5 + 10 + 10 = 25.',
            answer: '25',
          },
          practiceCount: 25,
        },
      },
    ],
  },
  {
    id: 'mental_multiplication_tricks',
    category: 'mental',
    title: 'Ko‘paytirish va bo‘lish triklari',
    description: '11, 25, 99 va 100 ga yaqin sonlarni 2 soniyada ko‘paytirish sirlari',
    lessonsCount: 3,
    durationMinutes: 48,
    difficulty: 'Ilg‘or',
    xpReward: 360,
    lessons: [
      {
        id: 'men_mul_01',
        orderNumber: '01',
        title: '11 ga ko‘paytirishning sehrli usuli',
        duration: '14 daqiqa',
        category: 'mental',
        moduleId: 'mental_multiplication_tricks',
        fullContent: {
          summary: 'Ikki xonali sonni 11 ga ko‘paytirish uchun uning raqamlari yig‘indisi o‘rtasiga yoziladi.',
          tips: ['35 * 11 = 3 _ 5 => 3 (3+5) 5 = 385.', 'Agar yig‘indi 10 dan oshsa, 1 o‘nlikka o‘tadi: 48 * 11 = 528.'],
          sampleProblem: {
            question: '63 * 11 nechaga teng?',
            solution: '6 (6+3) 3 = 693.',
            answer: '693',
          },
          practiceCount: 15,
        },
      },
      {
        id: 'men_mul_02',
        orderNumber: '02',
        title: 'Oxiri 5 bilan tugagan sonlarni kvadratga oshirish',
        duration: '16 daqiqa',
        category: 'mental',
        moduleId: 'mental_multiplication_tricks',
        fullContent: {
          summary: 'a5 ning kvadrati = a * (a + 1) va oxiriga 25 yoziladi.',
          tips: ['35^2 = 3 * 4 = 12, ketidan 25 => 1225.', '75^2 = 7 * 8 = 56, ketidan 25 => 5625.'],
          sampleProblem: {
            question: '85 ning kvadratini toping.',
            solution: '8 * 9 = 72, ketidan 25 => 7225.',
            answer: '7225',
          },
          practiceCount: 15,
        },
      },
      {
        id: 'men_mul_03',
        orderNumber: '03',
        title: '100 ga yaqin sonlarni o‘zaro ko‘paytirish (Veda matematikasi)',
        duration: '18 daqiqa',
        category: 'mental',
        moduleId: 'mental_multiplication_tricks',
        fullContent: {
          summary: '96 * 97: farqlar -4 va -3. Chap qism = 96 - 3 = 93. O‘ng qism = (-4) * (-3) = 12 => 9312.',
          tips: ['Sonlar 100 dan kichik bo‘lsa ayiriladi, katta bo‘lsa qo‘shiladi (103 * 105).'],
          sampleProblem: {
            question: '98 * 94 nechaga teng?',
            solution: 'Farqlar -2 va -6. Chap = 98 - 6 = 92. O‘ng = (-2)*(-6) = 12 => 9212.',
            answer: '9212',
          },
          practiceCount: 12,
        },
      },
    ],
  },
  {
    id: 'mental_mastery',
    category: 'mental',
    title: 'Murakkab daraja & Kvadrat ildizlar',
    description: 'Ko‘p xonali sonlarning kvadrat ildizini 5 soniyada aniqlash va chempionat',
    lessonsCount: 2,
    durationMinutes: 47,
    difficulty: 'Ekspert',
    certificateBadge: 'Mental Math Grandmaster',
    xpReward: 450,
    lessons: [
      {
        id: 'men_mas_01',
        orderNumber: '01',
        title: 'To‘liq kvadrat sonlardan ildiz chiqarish usuli',
        duration: '22 daqiqa',
        category: 'mental',
        moduleId: 'mental_mastery',
        fullContent: {
          summary: 'Oxirgi raqamga va o‘nliklar oralig‘iga qarab ildizni aniq topish.',
          tips: ['Oxiri 1 bilan tugagan kvadrat faqat 1 yoki 9 bilan tugovchi son bo‘lishi mumkin.'],
          sampleProblem: {
            question: 'Ildiz ostida 5041 qaysi songa teng?',
            solution: '70^2 = 4900 ga yaqin. Oxiri 1 bilan tugaydi => 71.',
            answer: '71',
          },
          practiceCount: 15,
        },
      },
      {
        id: 'men_mas_02',
        orderNumber: '02',
        title: 'Mental arifmetika chempionlik tezlik testi',
        duration: '25 daqiqa',
        category: 'mental',
        moduleId: 'mental_mastery',
        fullContent: {
          summary: 'Barcha o‘rganilgan formulalar bo‘yicha 30 ta aralash misol (vaqtli bellashuv).',
          tips: ['Chuqur nafas oling va miyangizdagi tasavvurni erkin qo‘yib yuboring.'],
          sampleProblem: {
            question: '115 ning kvadrati nechaga teng?',
            solution: '11 * 12 = 132, oxiriga 25 => 13225.',
            answer: '13225',
          },
          practiceCount: 30,
        },
      },
    ],
  },
];

/**
 * GET /api/pro-lessons/overview
 * Returns full metadata.
 * If user is Free: lessons have isLocked: true and fullContent is OMITTED.
 * If user is Pro: lessons have isLocked: false and fullContent is provided.
 */
proLessonsRouter.get('/overview', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const isPro = repository.isUserPro(user);
  const isMax = repository.isUserMax(user);

  const sanitizeLessons = (lessons: ProLessonItem[]) => {
    return lessons.map((l) => {
      if (!isPro) {
        return {
          id: l.id,
          orderNumber: l.orderNumber,
          title: l.title,
          duration: l.duration,
          category: l.category,
          moduleId: l.moduleId,
          status: 'Qulflangan',
          isLocked: true,
          // content completely stripped for non-pro
        };
      }
      return {
        ...l,
        status: 'Boshlanmagan',
        isLocked: false,
      };
    });
  };

  const sanitizeModules = (modules: ProModuleItem[]) => {
    return modules.map((m) => ({
      ...m,
      isLocked: !isPro,
      progressPercent: isPro ? 25 : 0,
      lessons: sanitizeLessons(m.lessons),
    }));
  };

  const data = {
    isPro,
    isMax,
    plan: repository.getUserPlan(user),
    progressPercent: isPro ? 20 : 0,
    categories: [
      {
        id: 'sat',
        title: 'SAT Tayyorlov',
        subtitle: 'SAT Math: Algebra · Analiz · Geometriya · Mock testlar',
        icon: 'school',
        gradient: ['#4F46E5', '#7C3AED'],
        badge: '🎓 Xalqaro imtihon',
        totalLessons: SAT_MODULES.reduce((acc, m) => acc + m.lessonsCount, 0),
        modules: sanitizeModules(SAT_MODULES),
      },
      {
        id: 'mental',
        title: 'Mental Arifmetika',
        subtitle: 'Soroban · Do‘st sonlar · Flash Anzan · Tezkor hisob',
        icon: 'psychology',
        gradient: ['#059669', '#0D9488'],
        badge: '🧠 Xotira & Tezlik',
        totalLessons: MENTAL_MODULES.reduce((acc, m) => acc + m.lessonsCount, 0),
        modules: sanitizeModules(MENTAL_MODULES),
      },
    ],
  };

  return res.json({ success: true, data });
});

/**
 * GET /api/pro-lessons/lesson/:id
 * Server-side gatekeeper:
 * If user is NOT Pro, rejects with HTTP 403 Forbidden.
 */
proLessonsRouter.get('/lesson/:id', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const isPro = repository.isUserPro(user);

  if (!isPro) {
    return res.status(403).json({
      success: false,
      error: '🔒 Pro darslardan foydalanish uchun Pro yoki Max obunasi talab qilinadi',
      isProRequired: true,
    });
  }

  const lessonId = req.params.id;
  const allLessons = [...SAT_MODULES, ...MENTAL_MODULES].flatMap((m) => m.lessons);
  const lesson = allLessons.find((l) => l.id === lessonId);

  if (!lesson) {
    return res.status(404).json({ success: false, error: 'Dars topilmadi' });
  }

  return res.json({
    success: true,
    data: {
      ...lesson,
      isLocked: false,
      status: 'Jarayonda',
    },
  });
});

/**
 * POST /api/pro-lessons/lesson/:id/complete
 * Completes a pro lesson and awards XP and coins.
 */
proLessonsRouter.post('/lesson/:id/complete', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const isPro = repository.isUserPro(user);

  if (!isPro) {
    return res.status(403).json({
      success: false,
      error: '🔒 Ushbu darsni yakunlash uchun Pro yoki Max obunasi talab qilinadi',
      isProRequired: true,
    });
  }

  const lessonId = req.params.id;
  const xpReward = 50;
  const multiplier = repository.getCoinMultiplier(user);
  const coinsReward = 15 * multiplier;

  user.totalXP = (user.totalXP || 0) + xpReward;
  user.coinBalance = (user.coinBalance || 0) + coinsReward;
  repository.updateUser(user.id, { totalXP: user.totalXP, coinBalance: user.coinBalance });

  return res.json({
    success: true,
    data: {
      lessonId,
      xpAwarded: xpReward,
      coinsAwarded: coinsReward,
      totalXP: user.totalXP,
      coinBalance: user.coinBalance,
      message: 'Tabriklaymiz! Pro darsini muvaffaqiyatli yakunladingiz!',
    },
  });
});
