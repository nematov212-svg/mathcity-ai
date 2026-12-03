/**
 * Generates Grade 2 Part 2 (Matematika · 2-qism) curriculum:
 * 35 topics (Book lessons 42..76), 700 unique multiple-choice test questions (20/topic),
 * 105 practice questions (3/topic), ~260 total minutes, +90 XP & +10 coins per topic.
 * Deterministic & idempotent.
 */
import fs from 'fs';
import path from 'path';

interface QuestionSeed {
  text: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

interface ExampleSeed {
  title: string;
  problem: string;
  solution: string;
}

interface UnitSeed {
  order: number;
  bookNumber: number;
  unitType: 'LESSON';
  title: string;
  emoji: string;
  shortDesc: string;
  intro: string;
  keyPoints: string[];
  miniExample: { emojis: string; text: string };
  textExplanation: string;
  examples: ExampleSeed[];
  xpReward: number;
  coinReward: number;
  estMinutes: number;
  practice: QuestionSeed[];
  test: QuestionSeed[];
}

// Deterministic PRNG for shuffling options evenly across 0..3
function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildQuestion(
  text: string,
  correct: string,
  distractors: string[],
  explanation: string,
  targetCorrectIndex: number
): QuestionSeed {
  // Ensure unique distractors that don't equal correct
  const uniqDistractors: string[] = [];
  for (const d of distractors) {
    if (d !== correct && !uniqDistractors.includes(d)) {
      uniqDistractors.push(d);
    }
    if (uniqDistractors.length === 3) break;
  }
  // Fallback numeric/suffix distractors if needed
  let pad = 1;
  while (uniqDistractors.length < 3) {
    const num = Number(correct);
    const candidate = !isNaN(num) && /^\d+$/.test(correct)
      ? String(Math.max(0, num + (pad % 2 === 0 ? pad : -pad)))
      : `${correct} (${pad})`;
    if (candidate !== correct && !uniqDistractors.includes(candidate)) {
      uniqDistractors.push(candidate);
    }
    pad++;
  }

  const options = new Array<string>(4);
  options[targetCorrectIndex] = correct;
  let dIdx = 0;
  for (let i = 0; i < 4; i++) {
    if (i !== targetCorrectIndex) {
      options[i] = uniqDistractors[dIdx++];
    }
  }
  return {
    text,
    options,
    correctIndex: targetCorrectIndex,
    explanation,
  };
}

function balancedTargetIndices(seed: number): number[] {
  const arr = [
    0, 0, 0, 0, 0,
    1, 1, 1, 1, 1,
    2, 2, 2, 2, 2,
    3, 3, 3, 3, 3,
  ];
  const rng = makeRng(seed);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

type QSpec = { text: string; correct: string; distractors: string[]; explanation: string };

interface TopicSpec {
  order: number;
  bookNumber: number;
  title: string;
  emoji: string;
  shortDescBody: string;
  intro: string;
  keyPoints: string[];
  miniExample: { emojis: string; text: string };
  textExplanation: string;
  examples: ExampleSeed[];
  estMinutes: number;
  generateQuestions: () => { practice: QSpec[]; test: QSpec[] };
}

function numDistractors(ans: number, step = 1, minZero = true): string[] {
  const candidates = [
    ans + step,
    ans - step,
    ans + step * 2,
    ans - step * 2,
    ans + 10,
    ans - 10,
    ans + 100,
    ans - 100,
    ans + 1,
    ans - 1,
    ans + 5,
    ans + 2,
  ];
  const out: string[] = [];
  for (const c of candidates) {
    const val = minZero ? Math.max(0, c) : c;
    if (val !== ans && !out.includes(String(val))) {
      out.push(String(val));
    }
    if (out.length === 3) break;
  }
  return out;
}

function unitDistractors(val: number, unit: string, step = 1): string[] {
  return numDistractors(val, step).map((n) => `${n} ${unit}`);
}

const TOPICS: TopicSpec[] = [
  // 1 (42-dars)
  {
    order: 1,
    bookNumber: 42,
    title: 'Yuzlik. Yuzliklar bilan hisoblash',
    emoji: '💯',
    shortDescBody: 'Yuzlik tushunchasi, 100 dan 1000 gacha yaxlit yuzliklarni sanash va qo‘shish',
    intro: '10 ta o‘nlik birlashganda bitta katta guruh — 1 yuzlik (100) hosil bo‘ladi. Bu darsda 100, 200, 300 dan 1000 gacha bo‘lgan yaxlit yuzliklarni sanash, qo‘shish va ayirishni o‘rganamiz.',
    keyPoints: [
      '10 ta o‘nlik = 1 ta yuzlik = 100.',
      '10 ta yuzlik birlashganda 1000 (ming) hosil bo‘ladi.',
      'Yaxlit yuzliklarni qo‘shish va ayirish xuddi bir xonali sonlarni hisoblashga o‘xshaydi (masalan: 3 yuzl. + 4 yuzl. = 7 yuzl. = 700).',
    ],
    miniExample: {
      emojis: '📦📦📦 + 📦📦 = 500',
      text: '3 ta yuzlik qutiga 2 ta yuzlik quti qo‘shsak, 5 ta yuzlik ya’ni 500 ta bo‘ladi!',
    },
    textExplanation: '### Yuzliklar bilan tanishuv\nHar bir 100 soni bitta yuzlikni bildiradi. 200 — ikki yuzlik, 500 — besh yuzlik, 1000 — o‘n yuzlik.\n\n### Qanday hisoblaymiz?\n- 400 + 300 ni hisoblash uchun 4 yuzlikka 3 yuzlikni qo‘shamiz: 7 yuzlik = 700.\n- 900 - 500 ni hisoblash uchun 9 yuzlikdan 5 yuzlikni ayiramiz: 4 yuzlik = 400.',
    examples: [
      { title: 'Yuzliklarni qo‘shish', problem: '300 + 500 nechaga teng?', solution: '3 yuzlik + 5 yuzlik = 8 yuzlik = 800.' },
      { title: 'O‘nlikdan yuzlikka o‘tish', problem: '6 ta yuzlik va 10 ta o‘nlik yig‘indisi necha?', solution: '10 ta o‘nlik = 1 yuzlik. Shunda 6 yuzlik + 1 yuzlik = 7 yuzlik = 700.' },
    ],
    estMinutes: 8,
    generateQuestions: () => ({
      practice: [
        { text: '4 ta yuzlik nechaga teng?', correct: '400', distractors: ['40', '4000', '140'], explanation: 'Har bir yuzlik 100 ga teng, 4 ta yuzlik = 400.' },
        { text: '200 + 500 yig‘indisini toping:', correct: '700', distractors: ['600', '800', '300'], explanation: '2 yuzlik + 5 yuzlik = 7 yuzlik = 700.' },
        { text: '900 - 400 ayirmasini hisoblang:', correct: '500', distractors: ['400', '600', '450'], explanation: '9 yuzlik - 4 yuzlik = 5 yuzlik = 500.' },
      ],
      test: [
        { text: '10 ta o‘nlik nechaga teng?', correct: '100', distractors: ['10', '200', '1000'], explanation: '10 ta o‘nlik = 1 yuzlik = 100.' },
        { text: '3 ta yuzlik qaysi son?', correct: '300', distractors: ['30', '303', '3000'], explanation: '3 ta yuzlik 300 sonini beradi.' },
        { text: '7 ta yuzlik nechta o‘nlikka teng?', correct: '70', distractors: ['7', '700', '17'], explanation: '1 yuzlik = 10 o‘nlik, demak 7 yuzlik = 70 ta o‘nlik.' },
        { text: '10 ta yuzlik nechaga teng?', correct: '1000', distractors: ['100', '500', '900'], explanation: '10 ta yuzlik 1000 (ming) ni tashkil qiladi.' },
        { text: '100 + 300 = ?', correct: '400', distractors: ['300', '500', '200'], explanation: '1 yuzlik + 3 yuzlik = 4 yuzlik = 400.' },
        { text: '500 + 400 = ?', correct: '900', distractors: ['800', '1000', '700'], explanation: '5 yuzlik + 4 yuzlik = 900.' },
        { text: '800 - 300 = ?', correct: '500', distractors: ['400', '600', '300'], explanation: '8 yuzlik - 3 yuzlik = 5 yuzlik = 500.' },
        { text: '1000 - 600 = ?', correct: '400', distractors: ['500', '300', '600'], explanation: '10 yuzlik - 6 yuzlik = 4 yuzlik = 400.' },
        { text: '600 + 400 nechaga teng?', correct: '1000', distractors: ['900', '800', '1100'], explanation: '6 yuzlik + 4 yuzlik = 10 yuzlik = 1000.' },
        { text: 'Qaysi son 500 dan 2 yuzlik katta?', correct: '700', distractors: ['300', '600', '502'], explanation: '500 + 200 = 700.' },
        { text: 'Qaysi son 800 dan 3 yuzlik kichik?', correct: '500', distractors: ['600', '400', '797'], explanation: '800 - 300 = 500.' },
        { text: '200 + 200 + 300 = ?', correct: '700', distractors: ['600', '800', '500'], explanation: '2 + 2 + 3 = 7 yuzlik = 700.' },
        { text: '900 - 200 - 100 = ?', correct: '600', distractors: ['500', '700', '800'], explanation: '900 - 200 = 700, 700 - 100 = 600.' },
        { text: 'Do‘konga 400 ta qizil va 300 ta ko‘k shar keltirildi. Jami nechta shar?', correct: '700', distractors: ['600', '800', '100'], explanation: '400 + 300 = 700 ta shar.' },
        { text: 'Qutida 900 ta daftar bor edi, 500 tasi sotildi. Nechta qoldi?', correct: '400', distractors: ['500', '300', '600'], explanation: '900 - 500 = 400 ta daftar qoldi.' },
        { text: '500 sonida nechta yuzlik bor?', correct: '5', distractors: ['50', '500', '10'], explanation: '500 = 5 × 100, demak 5 ta yuzlik.' },
        { text: '800 dan keyingi yaxlit yuzlik qaysi?', correct: '900', distractors: ['801', '700', '1000'], explanation: 'Yuzliklar qatorida 800 dan keyin 900 keladi.' },
        { text: '400 dan oldingi yaxlit yuzlik qaysi?', correct: '300', distractors: ['399', '500', '200'], explanation: 'Yuzliklar qatorida 400 dan oldin 300 keladi.' },
        { text: '300 + ... = 800 tenglikdagi tushib qolgan sonni toping:', correct: '500', distractors: ['400', '600', '300'], explanation: '800 - 300 = 500.' },
        { text: '700 - ... = 200 tenglikdagi tushib qolgan sonni toping:', correct: '500', distractors: ['400', '600', '900'], explanation: '700 - 200 = 500.' },
      ],
    }),
  },

  // 2 (43-dars)
  {
    order: 2,
    bookNumber: 43,
    title: 'Uch xonali sonlarning nomlanishi va yozilishi (1)',
    emoji: '🔢',
    shortDescBody: 'Yuzlik, o‘nlik va birliklardan uch xonali son tuzish hamda o‘qish',
    intro: 'Uch xonali sonlar uchta raqam bilan yoziladi. Chapdan birinchi raqam yuzliklarni, ikkinchisi o‘nliklarni, uchinchisi birliklarni ko‘rsatadi.',
    keyPoints: [
      'Birinchi xona (chapda) — yuzliklar, o‘rtada — o‘nliklar, o‘ngda — birliklar.',
      'Masalan: 5 yuzlik 3 o‘nlik 2 birlik = 532 ("besh yuz o‘ttiz ikki").',
      'Eng kichik uch xonali son — 100, eng kattasi — 999.',
    ],
    miniExample: {
      emojis: '🟦500 + 🟨30 + 🟩2 = 532',
      text: '5 ta yuzlik, 3 ta o‘nlik va 2 ta birlikdan 532 soni hosil bo‘ladi!',
    },
    textExplanation: '### Xonalar jadvali\nUch xonali sonni yozish uchun yuzlik, o‘nlik va birlik raqamlarini ketma-ket joylashtiramiz.\n- 2 yuzlik 4 o‘nlik 7 birlik -> 247.\n- 6 yuzlik 1 o‘nlik 5 birlik -> 615.',
    examples: [
      { title: 'Son tuzish', problem: '5 yuzlik 3 o‘nlik 2 birlik qaysi son?', solution: '500 + 30 + 2 = 532.' },
      { title: 'Sonni o‘qish', problem: '748 sonida nechta yuzlik, o‘nlik va birlik bor?', solution: '7 ta yuzlik, 4 ta o‘nlik, 8 ta birlik.' },
    ],
    estMinutes: 8,
    generateQuestions: () => {
      const combos: Array<[number, number, number]> = [
        [5, 3, 2], [2, 4, 7], [6, 1, 5], [8, 9, 3], [3, 6, 4],
        [7, 2, 8], [4, 5, 1], [9, 1, 6], [1, 8, 9], [3, 4, 5],
      ];
      const test: QSpec[] = [];
      for (let i = 0; i < 10; i++) {
        const [y, o, b] = combos[i];
        const val = y * 100 + o * 10 + b;
        test.push({
          text: `${y} yuzlik ${o} o‘nlik ${b} birlik qaysi son?`,
          correct: `${val}`,
          distractors: [`${o * 100 + y * 10 + b}`, `${y * 100 + b * 10 + o}`, `${y * 10 + o}`],
          explanation: `${y}×100 + ${o}×10 + ${b} = ${val}.`,
        });
      }
      test.push(
        { text: 'Eng kichik uch xonali son qaysi?', correct: '100', distractors: ['99', '101', '111'], explanation: 'Uch xonali sonlar 100 dan boshlanadi.' },
        { text: 'Eng katta uch xonali son qaysi?', correct: '999', distractors: ['900', '990', '1000'], explanation: '999 dan keyin 1000 (to‘rt xonali son) keladi.' },
        { text: '486 sonida yuzliklar xonasida qaysi raqam turibdi?', correct: '4', distractors: ['8', '6', '48'], explanation: 'Chapdan birinchi raqam 4 yuzliklarni bildiradi.' },
        { text: '753 sonida o‘nliklar xonasida qaysi raqam bor?', correct: '5', distractors: ['7', '3', '50'], explanation: 'O‘rtadagi raqam 5 o‘nliklarni bildiradi.' },
        { text: '921 sonida birliklar xonasida qaysi raqam turibdi?', correct: '1', distractors: ['9', '2', '21'], explanation: 'Eng o‘ngdagi raqam 1 birliklarni bildiradi.' },
        { text: '«To‘rt yuz yigirma olti» soni raqamlar bilan qanday yoziladi?', correct: '426', distractors: ['462', '246', '406'], explanation: '4 yuzlik 2 o‘nlik 6 birlik = 426.' },
        { text: '«Yetti yuz sakson besh» sonini toping:', correct: '785', distractors: ['758', '875', '705'], explanation: '7 yuzlik 8 o‘nlik 5 birlik = 785.' },
        { text: '600 + 40 + 9 yig‘indisi qaysi son?', correct: '649', distractors: ['694', '469', '640'], explanation: '600 + 40 + 9 = 649.' },
        { text: '300 + 70 + 2 yig‘indisini toping:', correct: '372', distractors: ['327', '732', '370'], explanation: '300 + 70 + 2 = 372.' },
        { text: '268 sonini xona qo‘shiluvchilari yig‘indisiga ajrating:', correct: '200 + 60 + 8', distractors: ['200 + 6 + 8', '20 + 60 + 8', '200 + 80 + 6'], explanation: '268 = 200 + 60 + 8.' }
      );
      return {
        practice: [
          { text: '3 yuzlik 5 o‘nlik 7 birlik qaysi son?', correct: '357', distractors: ['375', '537', '350'], explanation: '300 + 50 + 7 = 357.' },
          { text: '629 sonida nechta o‘nlik raqami bor?', correct: '2', distractors: ['6', '9', '29'], explanation: 'O‘rtadagi raqam 2 o‘nlikni bildiradi.' },
          { text: '500 + 80 + 4 = ?', correct: '584', distractors: ['548', '854', '504'], explanation: '500 + 80 + 4 = 584.' },
        ],
        test,
      };
    },
  },

  // 3 (44-dars)
  {
    order: 3,
    bookNumber: 44,
    title: 'Uch xonali sonlarning nomlanishi va yozilishi (2)',
    emoji: '🧮',
    shortDescBody: 'Tarkibida 0 raqami bo‘lgan uch xonali sonlarni o‘qish va yozish',
    intro: 'Ba’zi uch xonali sonlarda o‘nliklar yoki birliklar bo‘lmasligi mumkin. Bunday bo‘sh xonaning o‘rniga albatta 0 raqami yoziladi!',
    keyPoints: [
      'O‘nlik bo‘lmasa, o‘rtasiga 0 yoziladi: 4 yuzlik 7 birlik = 407.',
      'Birlik bo‘lmasa, oxiriga 0 yoziladi: 6 yuzlik 5 o‘nlik = 650.',
      '0 raqami xonani saqlab turish uchun juda muhim (407 va 47 har xil sonlar).',
    ],
    miniExample: {
      emojis: '🟦300 + ⬜0 + 🟩5 = 305',
      text: '3 ta yuzlik va 5 ta birlik bo‘lsa, o‘nlik yo‘q — o‘rtasiga 0 qo‘yamiz: 305!',
    },
    textExplanation: '### Nol qatnashgan uch xonali sonlar\nAgar son tarkibida o‘nlik bo‘lmasa, uni yozishda 0 tushib qolmaydi.\n- «Ikki yuz to‘qqiz» = 209 (2 yuzlik, 0 o‘nlik, 9 birlik).\n- «Besh yuz qirq» = 540 (5 yuzlik, 4 o‘nlik, 0 birlik).',
    examples: [
      { title: 'O‘nliksiz son', problem: '8 yuzlik va 6 birlik qaysi son?', solution: 'O‘nliklar xonasiga 0 qo‘yamiz: 806.' },
      { title: 'Birliksiz son', problem: '7 yuzlik va 3 o‘nlik qaysi son?', solution: 'Birliklar xonasiga 0 qo‘yamiz: 730.' },
    ],
    estMinutes: 7,
    generateQuestions: () => ({
      practice: [
        { text: '4 yuzlik 0 o‘nlik 8 birlik qaysi son?', correct: '408', distractors: ['480', '48', '804'], explanation: '400 + 0 + 8 = 408.' },
        { text: '«Olti yuz yetmish» soni qanday yoziladi?', correct: '670', distractors: ['607', '67', '760'], explanation: '6 yuzlik 7 o‘nlik 0 birlik = 670.' },
        { text: '509 sonini xona qo‘shiluvchilariga ajrating:', correct: '500 + 9', distractors: ['500 + 90', '50 + 9', '500 + 19'], explanation: 'O‘nlik 0 bo‘lgani uchun 509 = 500 + 9.' },
      ],
      test: [
        { text: '3 yuzlik 0 o‘nlik 4 birlik qaysi son?', correct: '304', distractors: ['340', '34', '403'], explanation: '300 + 4 = 304.' },
        { text: '7 yuzlik 2 o‘nlik 0 birlik qaysi son?', correct: '720', distractors: ['702', '270', '72'], explanation: '700 + 20 = 720.' },
        { text: '«To‘qqiz yuz besh» sonini raqamlar bilan yozing:', correct: '905', distractors: ['950', '95', '509'], explanation: '9 yuzlik va 5 birlik = 905.' },
        { text: '«Ikki yuz saksan» soni qanday yoziladi?', correct: '280', distractors: ['208', '28', '820'], explanation: '2 yuzlik 8 o‘nlik 0 birlik = 280.' },
        { text: '608 sonida nechta o‘nlik bor?', correct: '0', distractors: ['6', '8', '60'], explanation: 'O‘rtadagi raqam 0 — o‘nliklar xonasida 0 turibdi.' },
        { text: '430 sonida birliklar xonasida qaysi raqam bor?', correct: '0', distractors: ['3', '4', '30'], explanation: 'Oxirgi raqam 0 — birliklar xonasi 0.' },
        { text: '800 + 7 yig‘indisi qaysi son?', correct: '807', distractors: ['870', '87', '708'], explanation: '800 + 7 = 807.' },
        { text: '500 + 60 yig‘indisi qaysi son?', correct: '560', distractors: ['506', '56', '650'], explanation: '500 + 60 = 560.' },
        { text: '309 dan keyin keladigan son qaysi?', correct: '310', distractors: ['308', '400', '311'], explanation: '309 + 1 = 310.' },
        { text: '500 dan oldin keladigan son qaysi?', correct: '499', distractors: ['490', '501', '409'], explanation: '500 - 1 = 499.' },
        { text: '799 dan keyin keladigan son qaysi?', correct: '800', distractors: ['798', '801', '710'], explanation: '799 + 1 = 800.' },
        { text: '«Bir yuz to‘qson» sonini toping:', correct: '190', distractors: ['109', '19', '910'], explanation: '1 yuzlik 9 o‘nlik 0 birlik = 190.' },
        { text: '901 soni so‘z bilan qanday o‘qiladi?', correct: 'To‘qqiz yuz bir', distractors: ['To‘qqiz yuz o‘n', 'Bir yuz to‘qqiz', 'To‘qson bir'], explanation: '901 = 9 yuzlik 0 o‘nlik 1 birlik — to‘qqiz yuz bir.' },
        { text: '650 va 605 sonlarining qaysi birida o‘nlik 0 ga teng?', correct: '605', distractors: ['650', 'Ikkalasida ham', 'Hech birida'], explanation: '605 da o‘rtadagi o‘nlik raqami 0.' },
        { text: '4, 0, 7 raqamlaridan tuzilgan 400 dan katta va oxiri 0 bilan tugaydigan uch xonali son:', correct: '470', distractors: ['407', '704', '74'], explanation: '400 dan katta va 4 bilan boshlanib 0 bilan tugaydigan son — 470.' },
        { text: '205 soniga 10 qo‘shsak qaysi son hosil bo‘ladi?', correct: '215', distractors: ['305', '206', '250'], explanation: '205 + 10 = 215.' },
        { text: '480 sonidan 80 ni ayirsak necha chiqadi?', correct: '400', distractors: ['408', '470', '300'], explanation: '480 - 80 = 400.' },
        { text: '109 + 1 nechaga teng?', correct: '110', distractors: ['200', '108', '119'], explanation: '109 + 1 = 110.' },
        { text: '600 - 1 nechaga teng?', correct: '599', distractors: ['509', '590', '601'], explanation: '600 dan 1 ta oldingi son 599.' },
        { text: '3 ta yuzlik va 9 ta birlikdan tuzilgan sonni 1 taga oshirsak necha bo‘ladi?', correct: '310', distractors: ['391', '308', '400'], explanation: '309 + 1 = 310.' },
      ],
    }),
  },

  // 4 (45-dars)
  {
    order: 4,
    bookNumber: 45,
    title: 'Uch xonali sonlarning nomlanishi va yozilishi (3)',
    emoji: '📏',
    shortDescBody: 'Sonlar qatorida uch xonali sonlarning o‘rni, qo‘shni sonlar va yaxlit o‘nliklar',
    intro: 'Uch xonali sonlar tartib bilan bitta chiziqda joylashadi. Har bir sondan oldingi va keyingi sonni topish hisoblashni osonlashtiradi.',
    keyPoints: [
      'Sonning oldingi qo‘shnisi 1 ta kichik (n - 1), keyingi qo‘shnisi 1 ta katta (n + 1).',
      '10 tadan sanaganda o‘nliklar xonasi 1 taga ortadi: 230, 240, 250...',
      '100 tadan sanaganda yuzliklar xonasi 1 taga ortadi: 150, 250, 350...',
    ],
    miniExample: {
      emojis: '⬅️ 399 | 400 | 401 ➡️',
      text: '400 sonining oldingi qo‘shnisi 399, keyingi qo‘shnisi esa 401!',
    },
    textExplanation: '### Sonlar qatorida harakat\nUch xonali sonlarni 1 tadan, 10 tadan va 100 tadan sanash orqali tartibni mustahkamlaymiz.\n- 299 + 1 = 300\n- 456 + 10 = 466\n- 456 + 100 = 556.',
    examples: [
      { title: 'Qo‘shni sonlar', problem: '599 va 601 ning o‘rtasida qaysi son turadi?', solution: '599 dan keyin 600 keladi, 601 dan oldin ham 600.' },
      { title: '10 tadan orttirish', problem: '345 ga 20 ni qo‘shsak qaysi son chiqadi?', solution: 'O‘nliklar xonasi 4 dan 6 ga o‘zgaradi: 365.' },
    ],
    estMinutes: 7,
    generateQuestions: () => ({
      practice: [
        { text: '299 dan keyingi son qaysi?', correct: '300', distractors: ['298', '301', '290'], explanation: '299 + 1 = 300.' },
        { text: '750 dan 10 ta katta sonni toping:', correct: '760', distractors: ['740', '850', '751'], explanation: '750 + 10 = 760.' },
        { text: '412, 413, ..., 415 qatoridagi tushib qolgan son:', correct: '414', distractors: ['411', '424', '404'], explanation: '413 dan keyin 414 keladi.' },
      ],
      test: [
        { text: '199 dan keyingi son qaysi?', correct: '200', distractors: ['198', '201', '210'], explanation: '199 + 1 = 200.' },
        { text: '700 dan oldingi son qaysi?', correct: '699', distractors: ['690', '701', '609'], explanation: '700 - 1 = 699.' },
        { text: '459 dan keyingi sonni toping:', correct: '460', distractors: ['458', '469', '500'], explanation: '459 + 1 = 460.' },
        { text: '810 dan oldingi sonni toping:', correct: '809', distractors: ['811', '800', '799'], explanation: '810 - 1 = 809.' },
        { text: '325 + 10 nechaga teng?', correct: '335', distractors: ['425', '326', '315'], explanation: '10 qo‘shganda o‘nlik 2 dan 3 ga o‘zgaradi: 335.' },
        { text: '648 - 10 nechaga teng?', correct: '638', distractors: ['548', '658', '647'], explanation: '10 ayirganda o‘nlik 4 dan 3 ga kamayadi: 638.' },
        { text: '274 + 100 nechaga teng?', correct: '374', distractors: ['284', '174', '275'], explanation: '100 qo‘shganda yuzlik 2 dan 3 ga ortadi: 374.' },
        { text: '915 - 100 nechaga teng?', correct: '815', distractors: ['905', '914', '715'], explanation: '100 ayirganda yuzlik 9 dan 8 ga kamayadi: 815.' },
        { text: 'Ketma-ketlikni davom ettiring: 240, 250, 260, ...', correct: '270', distractors: ['261', '280', '360'], explanation: 'Har safar 10 taga ortmoqda: 260 + 10 = 270.' },
        { text: 'Ketma-ketlikni davom ettiring: 350, 450, 550, ...', correct: '650', distractors: ['560', '750', '600'], explanation: 'Har safar 100 taga ortmoqda: 550 + 100 = 650.' },
        { text: '589 va 591 sonlari orasida qaysi son turadi?', correct: '590', distractors: ['588', '592', '600'], explanation: '589, 590, 591.' },
        { text: '998 va 1000 sonlari orasida qaysi son bor?', correct: '999', distractors: ['997', '990', '909'], explanation: '998 dan keyin 999 keladi.' },
        { text: '400 dan 398 gacha sanaganda o‘rtada qaysi son bo‘ladi?', correct: '399', distractors: ['397', '401', '390'], explanation: '400, 399, 398.' },
        { text: '600 + 90 + 9 sonidan keyingi son qaysi?', correct: '700', distractors: ['698', '690', '701'], explanation: '699 + 1 = 700.' },
        { text: '520 dan 500 gacha 10 tadan kamaysak, 510 dan keyin nima keladi?', correct: '500', distractors: ['520', '490', '509'], explanation: '520, 510, 500.' },
        { text: '310 ga nechta qo‘shsak 320 bo‘ladi?', correct: '10', distractors: ['1', '100', '20'], explanation: '320 - 310 = 10.' },
        { text: '743 sonining o‘nliklar xonasini 2 taga oshirsak qaysi son chiqadi?', correct: '763', distractors: ['943', '745', '723'], explanation: '4 o‘nlik + 2 o‘nlik = 6 o‘nlik, ya’ni 763.' },
        { text: '865 sonining yuzliklar xonasini 3 taga kamaytirsak qaysi son chiqadi?', correct: '565', distractors: ['835', '862', '665'], explanation: '8 yuzlik - 3 yuzlik = 5 yuzlik, ya’ni 565.' },
        { text: '2, 5, 8 raqamlaridan raqamlari takrorlanmagan eng kichik uch xonali son:', correct: '258', distractors: ['285', '528', '852'], explanation: 'Eng kichik raqam 2 ni yuzlikka, 5 ni o‘nlikka, 8 ni birlikka qo‘yamiz: 258.' },
        { text: '3, 7, 1 raqamlaridan raqamlari takrorlanmagan eng katta uch xonali son:', correct: '731', distractors: ['713', '371', '777'], explanation: 'Eng katta raqam 7 ni yuzlikka, keyin 3 va 1 ni qo‘yamiz: 731.' },
      ],
    }),
  },

  // 5 (46-dars)
  {
    order: 5,
    bookNumber: 46,
    title: 'Uch xonali sonlarning nomlanishi va yozilishi (4)',
    emoji: '🧱',
    shortDescBody: 'Uch xonali sonlarni xona qo‘shiluvchilari yig‘indisi shaklida yozish va umumiy o‘nliklar soni',
    intro: 'Har bir uch xonali sonni yuzlik, o‘nlik va birlik qiymatlari yig‘indisiga ajratish mumkin. Bu keyinchalik katta sonlarni tez qo‘shishga yordam beradi.',
    keyPoints: [
      '345 = 300 + 40 + 5 (xona qo‘shiluvchilari yig‘indisi).',
      '345 sonida jami 34 ta o‘nlik (chunki 340 = 34 × 10) va 5 ta birlik bor.',
      'Sonning raqami bilan qiymatini adashtirmang: 742 da 7 raqami 700 ni bildiradi.',
    ],
    miniExample: {
      emojis: '🧩 468 = 400 + 60 + 8',
      text: '468 soni 400, 60 va 8 sonlaridan yig‘ilgan!',
    },
    textExplanation: '### Xona qiymatlari\nSon ichidagi har bir raqam turgan o‘rniga qarab har xil qiymatga ega:\n- 825 dagi 8 ning qiymati 800.\n- 825 dagi 2 ning qiymati 20.\n- 825 dagi 5 ning qiymati 5.',
    examples: [
      { title: 'Qiymat aniqlash', problem: '694 sonida 9 raqami nimani bildiradi?', solution: '9 raqami o‘nliklar xonasida, ya’ni 90 ni bildiradi.' },
      { title: 'Jami o‘nliklar', problem: '250 sonida nechta o‘nlik bor?', solution: '250 = 25 × 10, demak jami 25 ta o‘nlik bor.' },
    ],
    estMinutes: 7,
    generateQuestions: () => ({
      practice: [
        { text: '734 = 700 + ... + 4 bo‘sh joyga mos sonni toping:', correct: '30', distractors: ['3', '300', '34'], explanation: '734 = 700 + 30 + 4.' },
        { text: '582 sonida 5 raqamining qiymati nechaga teng?', correct: '500', distractors: ['5', '50', '58'], explanation: '5 yuzliklar xonasida turibdi, qiymati 500.' },
        { text: '320 sonida jami nechta o‘nlik bor?', correct: '32', distractors: ['2', '3', '320'], explanation: '320 = 32 ta o‘nlik.' },
      ],
      test: [
        { text: '846 = 800 + 40 + ... tushib qolgan sonni toping:', correct: '6', distractors: ['60', '46', '86'], explanation: '846 = 800 + 40 + 6.' },
        { text: '917 = ... + 10 + 7 tushib qolgan sonni toping:', correct: '900', distractors: ['9', '90', '910'], explanation: '917 = 900 + 10 + 7.' },
        { text: '375 sonida 7 raqami qaysi sonni bildiradi?', correct: '70', distractors: ['7', '700', '75'], explanation: '7 o‘nlik xonasida — 70 ni bildiradi.' },
        { text: '629 sonida 6 raqamining qiymati qancha?', correct: '600', distractors: ['6', '60', '62'], explanation: '6 yuzlik xonasida — 600.' },
        { text: '480 sonida jami nechta o‘nlik bor?', correct: '48', distractors: ['8', '4', '480'], explanation: '4 yuzlik (40 o‘nlik) + 8 o‘nlik = 48 o‘nlik.' },
        { text: '175 sonida jami nechta o‘nlik bor?', correct: '17', distractors: ['7', '1', '75'], explanation: '175 = 170 + 5 = 17 o‘nlik va 5 birlik.' },
        { text: '240 sm nechta detsimetrga (10 sm) teng?', correct: '24', distractors: ['4', '2', '240'], explanation: '240 da 24 ta o‘nlik bor.' },
        { text: '500 + 30 + 8 qaysi sonning yoyilmasi?', correct: '538', distractors: ['583', '358', '530'], explanation: '500 + 30 + 8 = 538.' },
        { text: '700 + 2 qaysi sonning yoyilmasi?', correct: '702', distractors: ['720', '72', '207'], explanation: '700 + 2 = 702.' },
        { text: '864 - 60 nechaga teng?', correct: '804', distractors: ['860', '800', '264'], explanation: 'O‘nlik 60 ni ayirsak, 804 qoladi.' },
        { text: '739 - 700 nechaga teng?', correct: '39', distractors: ['730', '9', '700'], explanation: 'Yuzlik 700 ni ayirsak, 39 qoladi.' },
        { text: '945 - 5 nechaga teng?', correct: '940', distractors: ['905', '445', '950'], explanation: 'Birlik 5 ni ayirsak, 940 qoladi.' },
        { text: 'Qaysi sonning yuzliklari 6, birliklari 4, o‘nliklari esa 2?', correct: '624', distractors: ['642', '264', '426'], explanation: '6 yuzlik, 2 o‘nlik, 4 birlik = 624.' },
        { text: 'Yuzliklar raqami 4, o‘nliklar raqami undan 2 ta katta, birliklar raqami 1 bo‘lgan son:', correct: '461', distractors: ['421', '641', '451'], explanation: '4 + 2 = 6 o‘nlik, shuning uchun 461.' },
        { text: 'Birliklar raqami 3, o‘nliklar raqami 5, yuzliklar raqami birlikdan 4 ta katta bo‘lgan son:', correct: '753', distractors: ['357', '453', '573'], explanation: 'Yuzlik: 3 + 4 = 7, son — 753.' },
        { text: '310 + 90 nechaga teng?', correct: '400', distractors: ['390', '410', '300'], explanation: '10 + 90 = 100, 300 + 100 = 400.' },
        { text: '200 + 50 + 5 = ?', correct: '255', distractors: ['205', '250', '525'], explanation: '200 + 50 + 5 = 255.' },
        { text: '405 soni xona qo‘shiluvchilariga to‘g‘ri ajratilgan tenglikni toping:', correct: '405 = 400 + 5', distractors: ['405 = 40 + 5', '450 = 400 + 5', '405 = 400 + 50'], explanation: '405 da 4 ta yuzlik va 5 ta birlik bor.' },
        { text: '36 ta o‘nlik va 4 ta birlikdan iborat sonni toping:', correct: '364', distractors: ['346', '634', '40'], explanation: '36 × 10 + 4 = 364.' },
        { text: '800 + 90 + 1 dan 90 ni ayirsak necha qoladi?', correct: '801', distractors: ['810', '890', '701'], explanation: '891 - 90 = 801.' },
      ],
    }),
  },

  // 6 (47-dars)
  {
    order: 6,
    bookNumber: 47,
    title: 'Uch xonali sonlarni taqqoslash (1)',
    emoji: '⚖️',
    shortDescBody: 'Uch xonali sonlarni yuzliklariga qarab taqqoslash (<, >, =)',
    intro: 'Ikki uch xonali sonni taqqoslashda avval yuzliklariga qaraymiz. Qaysi sonning yuzliklari ko‘p bo‘lsa, o‘sha son katta bo‘ladi!',
    keyPoints: [
      'Avval eng katta xona — yuzliklarni solishtiramiz.',
      'Masalan: 512 va 499 da 5 yuzlik > 4 yuzlik, shuning uchun 512 > 499.',
      'Uch xonali son har doim ikki xonali sondan katta (masalan: 100 > 99).',
    ],
    miniExample: {
      emojis: '⚖️ 605 > 598',
      text: '6 yuzlik 5 yuzlikdan katta, shuning uchun 605 > 598!',
    },
    textExplanation: '### Taqqoslashning 1-qoidasi\nSonlarni chapdan o‘ngga qarab taqqoslaymiz:\n1) Yuzliklar har xil bo‘lsa, yuzligi kattasi katta.\n2) Ikki xonali va uch xonali sonda uch xonali doim katta.',
    examples: [
      { title: 'Yuzlik bo‘yicha', problem: '301 va 299 ni taqqoslang', solution: '3 yuzlik > 2 yuzlik, demak 301 > 299.' },
      { title: 'Xonalar soni bo‘yicha', problem: '98 va 102 ni taqqoslang', solution: '102 uch xonali, 98 ikki xonali, demak 98 < 102.' },
    ],
    estMinutes: 7,
    generateQuestions: () => ({
      practice: [
        { text: '514 ... 499 qaysi belgi qo‘yiladi?', correct: '>', distractors: ['<', '=', '+'], explanation: '5 yuzlik > 4 yuzlik, demak 514 > 499.' },
        { text: '289 ... 301 taqqoslang:', correct: '<', distractors: ['>', '=', '-'], explanation: '2 yuzlik < 3 yuzlik, demak 289 < 301.' },
        { text: 'Qaysi son eng katta: 412, 399, 501, 198?', correct: '501', distractors: ['412', '399', '198'], explanation: '501 ning yuzligi eng katta (5).' },
      ],
      test: [
        { text: '405 ... 398 taqqoslang:', correct: '>', distractors: ['<', '=', '+'], explanation: '4 yuzlik > 3 yuzlik, demak 405 > 398.' },
        { text: '199 ... 200 taqqoslang:', correct: '<', distractors: ['>', '=', '-'], explanation: '1 yuzlik < 2 yuzlik.' },
        { text: '99 ... 100 taqqoslang:', correct: '<', distractors: ['>', '=', '+'], explanation: 'Ikki xonali 99 soni uch xonali 100 dan kichik.' },
        { text: '812 ... 799 taqqoslang:', correct: '>', distractors: ['<', '=', '-'], explanation: '8 yuzlik > 7 yuzlik.' },
        { text: '600 ... 599 taqqoslang:', correct: '>', distractors: ['<', '=', '+'], explanation: '600 soni 599 dan 1 ta katta.' },
        { text: 'Qaysi son eng katta?', correct: '710', distractors: ['699', '598', '495'], explanation: '710 ning yuzligi eng katta (7).' },
        { text: 'Qaysi son eng kichik?', correct: '205', distractors: ['310', '400', '298'], explanation: '205 eng kichik (205 < 298 < 310 < 400).' },
        { text: 'Qaysi tengsizlik to‘g‘ri?', correct: '450 > 399', distractors: ['399 > 450', '210 < 199', '100 < 99'], explanation: '450 soni 399 dan katta.' },
        { text: 'Qaysi tengsizlik noto‘g‘ri?', correct: '502 < 498', distractors: ['601 > 599', '300 > 299', '105 < 200'], explanation: '502 soni 498 dan katta, kichik emas.' },
        { text: '315, 290, 410, 185 sonlarining eng kattasi qaysi?', correct: '410', distractors: ['315', '290', '185'], explanation: '4 yuzlik eng katta.' },
        { text: '720, 810, 690, 599 sonlarining eng kichigi qaysi?', correct: '599', distractors: ['690', '720', '810'], explanation: '5 yuzlik eng kichik.' },
        { text: '... > 685 shartni qanoatlantiradigan sonni toping:', correct: '702', distractors: ['599', '680', '490'], explanation: '702 > 685.' },
        { text: '... < 310 shartni qanoatlantiradigan sonni toping:', correct: '295', distractors: ['400', '315', '501'], explanation: '295 < 310.' },
        { text: '300 + 40 ... 290 + 100 taqqoslang:', correct: '<', distractors: ['>', '=', '+'], explanation: '340 < 390.' },
        { text: '500 + 20 ... 400 + 120 taqqoslang:', correct: '=', distractors: ['>', '<', '+'], explanation: 'Ikkalasi ham 520 ga teng.' },
        { text: 'Alida 312 ta, Valida 298 ta stiker bor. Kimda ko‘p?', correct: 'Alida', distractors: ['Valida', 'Teng', 'Bilish mumkin emas'], explanation: '312 > 298, demak Alida ko‘p.' },
        { text: 'Birinchi savatda 405 g, ikkinchisida 399 g olma bor. Qaysi biri yengil?', correct: 'Ikkinchisi', distractors: ['Birinchisi', 'Teng', 'Ikkalasi og‘ir'], explanation: '399 < 405.' },
        { text: '100, 300, 200, 400 sonlarini o‘sish tartibida qo‘ysak, 2-o‘rinda qaysi keladi?', correct: '200', distractors: ['100', '300', '400'], explanation: '100, 200, 300, 400 — 2-o‘rinda 200.' },
        { text: '750, 550, 950 sonlarini kamayish tartibida qo‘ysak, birinchi qaysi turadi?', correct: '950', distractors: ['750', '550', '500'], explanation: 'Eng kattasi 950 birinchi turadi.' },
        { text: '8 ta yuzlik ... 799 taqqoslang:', correct: '>', distractors: ['<', '=', '+'], explanation: '800 > 799.' },
      ],
    }),
  },

  // 7 (48-dars)
  {
    order: 7,
    bookNumber: 48,
    title: 'Uch xonali sonlarni taqqoslash (2)',
    emoji: '🔍',
    shortDescBody: 'Yuzliklari teng bo‘lganda o‘nliklar va birliklar bo‘yicha taqqoslash',
    intro: 'Agar ikki sonning yuzliklari bir xil bo‘lsa, navbat o‘nliklarga keladi. O‘nliklari ham teng bo‘lsa, birliklarni solishtiramiz!',
    keyPoints: [
      'Yuzliklar teng bo‘lsa -> o‘nliklarni taqqoslaymiz (masalan: 452 < 461, chunki 5 < 6).',
      'Yuzlik va o‘nliklar teng bo‘lsa -> birliklarni taqqoslaymiz (458 > 453).',
      'Barcha raqamlari bir xil bo‘lsa, sonlar teng (=).',
    ],
    miniExample: {
      emojis: '🔎 473 vs 459 -> 473 > 459',
      text: 'Yuzliklar teng (4 = 4), o‘nliklarda 7 > 5, shuning uchun 473 > 459!',
    },
    textExplanation: '### Bosqichma-bosqich taqqoslash\n538 va 532 ni taqqoslaymiz:\n1) Yuzliklar: 5 = 5.\n2) O‘nliklar: 3 = 3.\n3) Birliklar: 8 > 2. Demak, 538 > 532.',
    examples: [
      { title: 'O‘nlik bo‘yicha', problem: '642 va 671 ni taqqoslang', solution: 'Yuzliklar 6 = 6, o‘nliklarda 4 < 7. Demak 642 < 671.' },
      { title: 'Birlik bo‘yicha', problem: '829 va 824 ni taqqoslang', solution: '82 = 82, birliklarda 9 > 4. Demak 829 > 824.' },
    ],
    estMinutes: 7,
    generateQuestions: () => ({
      practice: [
        { text: '542 ... 561 taqqoslang:', correct: '<', distractors: ['>', '=', '+'], explanation: 'Yuzliklar teng (5=5), 4 o‘nlik < 6 o‘nlik.' },
        { text: '738 ... 735 taqqoslang:', correct: '>', distractors: ['<', '=', '-'], explanation: '73 = 73, 8 birlik > 5 birlik.' },
        { text: '605 ... 650 taqqoslang:', correct: '<', distractors: ['>', '=', '+'], explanation: '0 o‘nlik < 5 o‘nlik, demak 605 < 650.' },
      ],
      test: [
        { text: '348 ... 362 taqqoslang:', correct: '<', distractors: ['>', '=', '+'], explanation: '3 = 3, 4 o‘nlik < 6 o‘nlik.' },
        { text: '781 ... 759 taqqoslang:', correct: '>', distractors: ['<', '=', '-'], explanation: '7 = 7, 8 o‘nlik > 5 o‘nlik.' },
        { text: '429 ... 424 taqqoslang:', correct: '>', distractors: ['<', '=', '+'], explanation: '42 = 42, 9 > 4.' },
        { text: '913 ... 918 taqqoslang:', correct: '<', distractors: ['>', '=', '-'], explanation: '91 = 91, 3 < 8.' },
        { text: '507 ... 570 taqqoslang:', correct: '<', distractors: ['>', '=', '+'], explanation: '507 da o‘nlik 0, 570 da o‘nlik 7.' },
        { text: '890 ... 809 taqqoslang:', correct: '>', distractors: ['<', '=', '-'], explanation: '890 da o‘nlik 9, 809 da 0.' },
        { text: '640 ... 640 taqqoslang:', correct: '=', distractors: ['>', '<', '+'], explanation: 'Hamma xonalari bir xil.' },
        { text: 'Qaysi son eng katta: 542, 524, 548, 539?', correct: '548', distractors: ['542', '524', '539'], explanation: '548 > 542 > 539 > 524.' },
        { text: 'Qaysi son eng kichik: 781, 718, 709, 790?', correct: '709', distractors: ['718', '781', '790'], explanation: '709 da o‘nlik 0 — eng kichigi.' },
        { text: '45* > 457 bo‘lishi uchun * o‘rniga qaysi raqam mos keladi?', correct: '9', distractors: ['6', '7', '4'], explanation: '459 > 457.' },
        { text: '6*2 < 632 bo‘lishi uchun * o‘rniga qaysi raqam qo‘yish mumkin?', correct: '2', distractors: ['3', '5', '8'], explanation: '622 < 632.' },
        { text: '38* < 383 bo‘lishi uchun * o‘rniga qaysi raqam bo‘ladi?', correct: '1', distractors: ['3', '5', '9'], explanation: '381 < 383.' },
        { text: '205, 250, 215, 209 sonlarining eng kattasi:', correct: '250', distractors: ['215', '209', '205'], explanation: '250 da 5 ta o‘nlik bor.' },
        { text: '842, 824, 845, 819 sonlarining eng kichigi:', correct: '819', distractors: ['824', '842', '845'], explanation: '819 da 1 ta o‘nlik bor.' },
        { text: '300 + 40 + 5 ... 300 + 50 + 4 taqqoslang:', correct: '<', distractors: ['>', '=', '+'], explanation: '345 < 354.' },
        { text: '600 + 8 ... 600 + 80 taqqoslang:', correct: '<', distractors: ['>', '=', '+'], explanation: '608 < 680.' },
        { text: '745 va 754 sonlari o‘rtasidagi to‘g‘ri belgi:', correct: '<', distractors: ['>', '=', '-'], explanation: '745 < 754.' },
        { text: 'Ikki aka-uka 435 va 453 ball to‘pladi. Kim yutdi?', correct: '453 ball olgan', distractors: ['435 ball olgan', 'Durang', 'Farqi yo‘q'], explanation: '453 > 435.' },
        { text: '472 dan katta, lekin 476 dan kichik juft sonni toping:', correct: '474', distractors: ['473', '475', '478'], explanation: '472 < 474 < 476.' },
        { text: '900 + 15 ... 915 taqqoslang:', correct: '=', distractors: ['>', '<', '+'], explanation: 'Ikkalasi ham 915 ga teng.' },
      ],
    }),
  },

  // 8 (49-dars)
  {
    order: 8,
    bookNumber: 49,
    title: 'Uch xonali sonlarni taqqoslash (3)',
    emoji: '📊',
    shortDescBody: 'Sonlarni o‘sish va kamayish tartibida joylashtirish hamda oraliqdagi sonlar',
    intro: 'Endi bir nechta uch xonali sonni kichikdan kattaga (o‘sish) va kattadan kichikka (kamayish) tartiblab, bo‘sh kataklarga mos sonlarni topamiz.',
    keyPoints: [
      'O‘sish tartibi — eng kichigidan eng kattasigacha.',
      'Kamayish tartibi — eng kattasidan eng kichigigacha.',
      'Masalalar va ifodalar qiymatini ham hisoblab taqqoslash mumkin.',
    ],
    miniExample: {
      emojis: '📈 198 < 205 < 250 < 301',
      text: 'Sonlarni kichikdan kattaga qarab joylashtirsak: 198, 205, 250, 301!',
    },
    textExplanation: '### Tartiblash siri\nSonlar guruhini tartiblash uchun avval yuzliklarga, so‘ng o‘nliklarga qaraymiz.\nIfodali taqqoslashda esa avval har ikki tomonni hisoblab olamiz, so‘ng >, < yoki = belgisini qo‘yamiz.',
    examples: [
      { title: 'O‘sish tartibi', problem: '340, 304, 430 ni o‘sish tartibida yozing', solution: '304 < 340 < 430.' },
      { title: 'Ifodali taqqoslash', problem: '500 + 20 va 500 + 2 ning qaysi katta?', solution: '520 > 502.' },
    ],
    estMinutes: 7,
    generateQuestions: () => ({
      practice: [
        { text: '215, 199, 251 sonlarini o‘sish tartibida joylashtiring:', correct: '199, 215, 251', distractors: ['251, 215, 199', '215, 199, 251', '199, 251, 215'], explanation: '199 < 215 < 251.' },
        { text: '600 + 40 ... 604 taqqoslang:', correct: '>', distractors: ['<', '=', '+'], explanation: '640 > 604.' },
        { text: '480 < ... < 490 orasiga mos sonni tanlang:', correct: '485', distractors: ['475', '495', '500'], explanation: '485 soni 480 va 490 orasida joylashgan.' },
      ],
      test: [
        { text: 'O‘sish tartibida to‘g‘ri yozilgan qatorni toping:', correct: '125, 215, 251', distractors: ['251, 215, 125', '215, 125, 251', '125, 251, 215'], explanation: '125 < 215 < 251.' },
        { text: 'Kamayish tartibida to‘g‘ri yozilgan qatorni toping:', correct: '840, 804, 480', distractors: ['480, 804, 840', '804, 840, 480', '840, 480, 804'], explanation: '840 > 804 > 480.' },
        { text: '400 + 50 ... 450 taqqoslang:', correct: '=', distractors: ['>', '<', '+'], explanation: '450 = 450.' },
        { text: '700 - 100 ... 590 taqqoslang:', correct: '>', distractors: ['<', '=', '-'], explanation: '600 > 590.' },
        { text: '320 + 30 ... 360 taqqoslang:', correct: '<', distractors: ['>', '=', '+'], explanation: '350 < 360.' },
        { text: '850 - 50 ... 799 taqqoslang:', correct: '>', distractors: ['<', '=', '-'], explanation: '800 > 799.' },
        { text: '595 < ... < 605 shartiga mos keladigan son:', correct: '600', distractors: ['590', '610', '580'], explanation: '595 < 600 < 605.' },
        { text: '299 dan katta, lekin 302 dan kichik sonlar nechta?', correct: '2', distractors: ['1', '3', '4'], explanation: '300 va 301 — jami 2 ta.' },
        { text: '450, 540, 405, 504 sonlari o‘sish tartibida yozilsa, 3-o‘rindagi son:', correct: '504', distractors: ['405', '450', '540'], explanation: '405, 450, 504, 540 — 3-o‘rinda 504.' },
        { text: '712, 721, 172, 271 sonlari kamayish tartibida yozilsa, oxirgisi:', correct: '172', distractors: ['271', '712', '721'], explanation: '721, 712, 271, 172 — eng kichigi oxirida.' },
        { text: '1, 0, 5 raqamlaridan tuziladigan eng katta uch xonali son:', correct: '510', distractors: ['501', '150', '105'], explanation: 'Eng katta raqamdan boshlab: 510.' },
        { text: '1, 0, 5 raqamlaridan tuziladigan eng kichik uch xonali son:', correct: '105', distractors: ['015', '150', '501'], explanation: '0 boshida tura olmaydi, shuning uchun 105.' },
        { text: '600 + 20 + 8 ... 682 taqqoslang:', correct: '<', distractors: ['>', '=', '+'], explanation: '628 < 682.' },
        { text: '900 + 30 ... 903 taqqoslang:', correct: '>', distractors: ['<', '=', '-'], explanation: '930 > 903.' },
        { text: '380 va 410 sonlari orasida nechta yaxlit yuzlik bor?', correct: '1', distractors: ['0', '2', '3'], explanation: 'Faqat 400 bor (1 ta).' },
        { text: 'Qaysi tengsizlik TO‘G‘RI?', correct: '708 < 780', distractors: ['780 < 708', '409 > 490', '210 = 201'], explanation: '708 < 780.' },
        { text: 'Sardorda 245, Madinada 254, Temurda 239 tanga bor. Eng kam tanga kimda?', correct: 'Temurda', distractors: ['Sardorda', 'Madinada', 'Teng'], explanation: '239 < 245 < 254.' },
        { text: '500 dan 1 ta kichik son va 498 ni taqqoslang: 499 ... 498', correct: '>', distractors: ['<', '=', '+'], explanation: '499 > 498.' },
        { text: '2 * 100 + 50 ... 250 taqqoslang:', correct: '=', distractors: ['>', '<', '-'], explanation: '250 = 250.' },
        { text: '389 < x < 392 shartga mos eng katta natural son x ni toping:', correct: '391', distractors: ['390', '392', '389'], explanation: '390 va 391 mos keladi, eng kattasi 391.' },
      ],
    }),
  },

  // 9 (50-dars)
  {
    order: 9,
    bookNumber: 50,
    title: 'Uch xonali sonlarni qo‘shish (1)',
    emoji: '➕',
    shortDescBody: 'Xonadan o‘tmasdan uch xonali sonlarni og‘zaki va ustun ko‘rinishida qo‘shish',
    intro: 'Uch xonali sonlarni qo‘shganda yuzlikka yuzlik, o‘nlikka o‘nlik va birlikka birlik qo‘shiladi. Ustun usulida hisoblash esa o‘ngdan — birliklardan boshlanadi.',
    keyPoints: [
      'Birliklar tagiga birlik, o‘nlik tagiga o‘nlik, yuzlik tagiga yuzlik yoziladi.',
      'Avval birliklarni, keyin o‘nliklarni, oxirida yuzliklarni qo‘shamiz.',
      'Masalan: 324 + 152 -> 4+2=6, 2+5=7, 3+1=4 -> 476.',
    ],
    miniExample: {
      emojis: '🧮 234 + 145 = 379',
      text: '200+100=300, 30+40=70, 4+5=9 -> Jami: 379!',
    },
    textExplanation: '### Xonadan o‘tmasdan qo‘shish\nHar bir xona alohida qo‘shilib, 10 dan oshmasa, hech narsani yodda saqlash shart emas:\n- 412 + 235 = (400+200) + (10+30) + (2+5) = 647.',
    examples: [
      { title: 'Uch xonali + uch xonali', problem: '325 + 243 = ?', solution: 'Birlik: 5+3=8; O‘nlik: 2+4=6; Yuzlik: 3+2=5. Javob: 568.' },
      { title: 'Uch xonali + ikki xonali', problem: '431 + 56 = ?', solution: '400 + (31 + 56) = 487.' },
    ],
    estMinutes: 8,
    generateQuestions: () => {
      const pairs: Array<[number, number]> = [
        [234, 145], [312, 246], [521, 134], [415, 263], [612, 254],
        [142, 325], [351, 427], [713, 142], [224, 543], [116, 472],
        [432, 54], [621, 47], [514, 75], [320, 450], [230, 540],
        [405, 234], [302, 185], [510, 208],
      ];
      const test: QSpec[] = pairs.map(([a, b]) => {
        const s = a + b;
        return {
          text: `Hisoblang: ${a} + ${b}`,
          correct: `${s}`,
          distractors: numDistractors(s, 10),
          explanation: `${a} + ${b} = ${s}.`,
        };
      });
      test.push(
        { text: 'Maktab kutubxonasida 234 ta o‘zbek va 142 ta ingliz tilidagi kitob bor. Jami nechta kitob bor?', correct: '376', distractors: ['366', '386', '276'], explanation: '234 + 142 = 376.' },
        { text: 'Bog‘ga birinchi kuni 315 ta, ikkinchi kuni 243 ta ko‘chat ekildi. Jami nechta ko‘chat ekilgan?', correct: '558', distractors: ['548', '568', '458'], explanation: '315 + 243 = 558.' }
      );
      return {
        practice: [
          { text: 'Hisoblang: 213 + 145', correct: '358', distractors: ['348', '368', '258'], explanation: '213 + 145 = 358.' },
          { text: 'Hisoblang: 432 + 56', correct: '488', distractors: ['478', '498', '588'], explanation: '432 + 56 = 488.' },
          { text: 'Hisoblang: 304 + 271', correct: '575', distractors: ['565', '585', '475'], explanation: '304 + 271 = 575.' },
        ],
        test,
      };
    },
  },

  // 10 (51-dars)
  {
    order: 10,
    bookNumber: 51,
    title: 'Uch xonali sonlarni qo‘shish (2)',
    emoji: '🚀',
    shortDescBody: 'Birliklar yoki o‘nliklar xonasidan o‘tib uch xonali sonlarni qo‘shish',
    intro: 'Ba’zan birliklarni qo‘shganda 10 yoki undan katta son chiqadi. Bunday paytda 1 ta o‘nlikni qo‘shni o‘nliklar xonasiga o‘tkazamiz ("1 dilda")!',
    keyPoints: [
      'Birliklar yig‘indisi 10 dan oshsa, o‘nligini o‘nliklar xonasiga qo‘shamiz.',
      'O‘nliklar yig‘indisi 10 dan oshsa, 1 ta yuzlikni yuzliklar xonasiga qo‘shamiz.',
      'Har doim ustunni o‘ngdan chapga — birlikdan yuzlikka qarab hisoblang.',
    ],
    miniExample: {
      emojis: '💡 248 + 135 = 383',
      text: '8 + 5 = 13 (3 ni yozamiz, 1 dilda). 4 + 3 + 1 = 8. 2 + 1 = 3 -> 383!',
    },
    textExplanation: '### Xonadan o‘tib qo‘shish qadamlari\nMasalan: 367 + 258:\n1) 7 + 8 = 15 -> 5 yoziladi, 1 dilda.\n2) 6 + 5 + 1 = 12 -> 2 yoziladi, 1 dilda.\n3) 3 + 2 + 1 = 6.\nNatija: 625.',
    examples: [
      { title: 'Birlikdan o‘tish', problem: '247 + 136 = ?', solution: '7+6=13 (3, 1 dilda); 4+3+1=8; 2+1=3 -> 383.' },
      { title: 'Ikki xonadan o‘tish', problem: '478 + 265 = ?', solution: '8+5=13 (3, 1 dilda); 7+6+1=14 (4, 1 dilda); 4+2+1=7 -> 743.' },
    ],
    estMinutes: 8,
    generateQuestions: () => {
      const pairs: Array<[number, number]> = [
        [248, 135], [327, 146], [419, 254], [536, 128], [265, 317],
        [174, 243], [382, 154], [463, 275], [291, 346], [583, 261],
        [268, 175], [379, 246], [486, 357], [195, 248], [367, 258],
        [459, 184], [284, 379], [548, 276],
      ];
      const test: QSpec[] = pairs.map(([a, b]) => {
        const s = a + b;
        return {
          text: `Hisoblang: ${a} + ${b}`,
          correct: `${s}`,
          distractors: [String(s - 10), String(s + 10), String(s - 100 > 0 ? s - 100 : s + 2)],
          explanation: `${a} + ${b} = ${s}.`,
        };
      });
      test.push(
        { text: 'Fermerda 268 ta qo‘y va 145 ta echki bor. Jami nechta mol bor?', correct: '413', distractors: ['403', '313', '423'], explanation: '268 + 145 = 413.' },
        { text: 'Po‘lat simning birinchi bo‘lagi 347 sm, ikkinchisi 286 sm. Jami uzunligi necha sm?', correct: '633', distractors: ['623', '533', '643'], explanation: '347 + 286 = 633 sm.' }
      );
      return {
        practice: [
          { text: 'Hisoblang: 147 + 236', correct: '383', distractors: ['373', '393', '381'], explanation: '7+6=13, 4+3+1=8, 1+2=3 -> 383.' },
          { text: 'Hisoblang: 274 + 152', correct: '426', distractors: ['326', '416', '436'], explanation: '4+2=6, 7+5=12 (2, 1 dilda), 2+1+1=4 -> 426.' },
          { text: 'Hisoblang: 368 + 254', correct: '622', distractors: ['612', '522', '632'], explanation: '368 + 254 = 622.' },
        ],
        test,
      };
    },
  },

  // 11 (52-dars)
  {
    order: 11,
    bookNumber: 52,
    title: 'Uch xonali sonlarni ayirish (1)',
    emoji: '➖',
    shortDescBody: 'Xonadan qarz olmasdan uch xonali sonlarni ayirish',
    intro: 'Kamayuvchining har bir xonasidagi raqam ayriluvchining mos raqamidan katta yoki teng bo‘lsa, har bir xona alohida ayiriladi.',
    keyPoints: [
      'Ustun usulida birlik tagiga birlik, o‘nlik tagiga o‘nlik, yuzlik tagiga yuzlik yoziladi.',
      'Avval birliklar, keyin o‘nliklar, so‘ng yuzliklar ayiriladi.',
      'Tekshirish uchun ayirmaga ayriluvchini qo‘shib ko‘rish mumkin.',
    ],
    miniExample: {
      emojis: '📉 687 - 243 = 444',
      text: '7 - 3 = 4, 8 - 4 = 4, 6 - 2 = 4 -> Natija: 444!',
    },
    textExplanation: '### Xonadan qarz olmasdan ayirish\nMasalan: 795 - 342:\n- Birliklar: 5 - 2 = 3.\n- O‘nliklar: 9 - 4 = 5.\n- Yuzliklar: 7 - 3 = 4.\nJavob: 453.',
    examples: [
      { title: 'To‘liq uch xonali ayirish', problem: '876 - 352 = ?', solution: '6-2=4, 7-5=2, 8-3=5 -> 524.' },
      { title: 'Ikki xonali sonni ayirish', problem: '568 - 43 = ?', solution: '500 + (68 - 43) = 525.' },
    ],
    estMinutes: 7,
    generateQuestions: () => {
      const pairs: Array<[number, number]> = [
        [687, 243], [795, 342], [864, 521], [978, 435], [586, 241],
        [497, 163], [748, 326], [659, 415], [895, 273], [964, 642],
        [578, 45], [689, 53], [476, 62], [890, 340], [760, 420],
        [938, 504], [649, 207], [785, 302],
      ];
      const test: QSpec[] = pairs.map(([a, b]) => {
        const d = a - b;
        return {
          text: `Hisoblang: ${a} - ${b}`,
          correct: `${d}`,
          distractors: numDistractors(d, 10),
          explanation: `${a} - ${b} = ${d}.`,
        };
      });
      test.push(
        { text: 'Omborda 678 kg un bor edi, 245 kg sotildi. Necha kg un qoldi?', correct: '433', distractors: ['423', '443', '333'], explanation: '678 - 245 = 433 kg.' },
        { text: 'Kitob 389 betlik. Nodir 154 betini o‘qidi. O‘qilmagan necha bet qoldi?', correct: '235', distractors: ['245', '225', '335'], explanation: '389 - 154 = 235 bet.' }
      );
      return {
        practice: [
          { text: 'Hisoblang: 579 - 243', correct: '336', distractors: ['326', '346', '236'], explanation: '579 - 243 = 336.' },
          { text: 'Hisoblang: 847 - 32', correct: '815', distractors: ['825', '805', '715'], explanation: '847 - 32 = 815.' },
          { text: 'Hisoblang: 765 - 402', correct: '363', distractors: ['353', '373', '463'], explanation: '765 - 402 = 363.' },
        ],
        test,
      };
    },
  },

  // 12 (53-dars)
  {
    order: 12,
    bookNumber: 53,
    title: 'Uch xonali sonlarni ayirish (2)',
    emoji: '✂️',
    shortDescBody: 'Birliklar yoki o‘nliklardan 1 ta xona birligini qarz olib ayirish',
    intro: 'Agar yuqoridagi raqam pastdagidan kichik bo‘lsa, chapdagi qo‘shni xonadan 1 ta qarz olamiz! 1 o‘nlik = 10 birlik, 1 yuzlik = 10 o‘nlik.',
    keyPoints: [
      'Birlik yetmasa, o‘nlikdan 1 ta olamiz (10 birlik qo‘shiladi).',
      'O‘nlik yetmasa, yuzlikdan 1 ta olamiz (10 o‘nlik qo‘shiladi).',
      'Qarz bergan xona 1 taga kamayganini unutmang!',
    ],
    miniExample: {
      emojis: '✂️ 462 - 127 = 335',
      text: '2 dan 7 ayirib bo‘lmaydi: 6 o‘nlikdan 1 o‘nlik olamiz -> 12 - 7 = 5, 5 - 2 = 3, 4 - 1 = 3 -> 335!',
    },
    textExplanation: '### Qarz olish usuli\n435 - 172 ni hisoblaymiz:\n1) Birlik: 5 - 2 = 3.\n2) O‘nlik: 3 dan 7 chiqmaydi, 4 yuzlikdan 1 yuzlik (10 o‘nlik) olamiz: 13 - 7 = 6.\n3) Yuzlik: 3 - 1 = 2.\nJavob: 263.',
    examples: [
      { title: 'O‘nlikdan qarz olish', problem: '563 - 238 = ?', solution: '13 - 8 = 5; 5 - 3 = 2; 5 - 2 = 3 -> 325.' },
      { title: 'Yuzlikdan qarz olish', problem: '628 - 254 = ?', solution: '8 - 4 = 4; 12 - 5 = 7; 5 - 2 = 3 -> 374.' },
    ],
    estMinutes: 8,
    generateQuestions: () => {
      const pairs: Array<[number, number]> = [
        [462, 127], [583, 248], [671, 326], [754, 419], [892, 347],
        [528, 173], [637, 284], [719, 365], [846, 272], [938, 485],
        [451, 217], [634, 152], [743, 281], [562, 191], [829, 356],
        [670, 235], [780, 346], [517, 264],
      ];
      const test: QSpec[] = pairs.map(([a, b]) => {
        const d = a - b;
        return {
          text: `Hisoblang: ${a} - ${b}`,
          correct: `${d}`,
          distractors: [String(d + 10), String(Math.max(0, d - 10)), String(d + 100)],
          explanation: `${a} - ${b} = ${d}.`,
        };
      });
      test.push(
        { text: 'Poyezdda 542 ta yo‘lovchi bor edi, bekatda 180 kishi tushdi. Necha kishi qoldi?', correct: '362', distractors: ['372', '462', '352'], explanation: '542 - 180 = 362.' },
        { text: 'Bog‘da 631 ta atirgul ochildi, 217 tasi uzildi. Nechta atirgul qoldi?', correct: '414', distractors: ['424', '404', '314'], explanation: '631 - 217 = 414.' }
      );
      return {
        practice: [
          { text: 'Hisoblang: 562 - 237', correct: '325', distractors: ['335', '315', '225'], explanation: '12 - 7 = 5, 5 - 3 = 2, 5 - 2 = 3 -> 325.' },
          { text: 'Hisoblang: 627 - 154', correct: '473', distractors: ['573', '463', '483'], explanation: '7 - 4 = 3, 12 - 5 = 7, 5 - 1 = 4 -> 473.' },
          { text: 'Hisoblang: 480 - 136', correct: '344', distractors: ['354', '346', '334'], explanation: '480 - 136 = 344.' },
        ],
        test,
      };
    },
  },

  // 13 (54-dars)
  {
    order: 13,
    bookNumber: 54,
    title: 'Uch xonali sonlarni ayirish (3)',
    emoji: '🎯',
    shortDescBody: 'Ikki marta qarz olib ayirish hamda yaxlit yuzliklardan (500, 700, 1000) ayirish',
    intro: 'Ba’zan ikkala xonadan ham qarz olishga to‘g‘ri keladi. Ayniqsa 500, 600, 800 kabi o‘rtasida 0 bor sonlardan ayirishda ehtiyot bo‘ling!',
    keyPoints: [
      '0 dan qarz olib bo‘lmaydi: avval yuzlikdan o‘nlikka (10 o‘nlik), keyin o‘nlikdan birlikka olamiz (o‘rtada 9 o‘nlik qoladi!).',
      'Masalan: 500 - 234 -> 10-4=6, 9-3=6, 4-2=2 -> 266.',
      'Natijani tekshirish: 266 + 234 = 500.',
    ],
    miniExample: {
      emojis: '🎯 600 - 247 = 353',
      text: '600 dan 1 yuzlik olsak, o‘nliklar 9 ga aylanadi, birlik 10 bo‘ladi: 10-7=3, 9-4=5, 5-2=3 -> 353!',
    },
    textExplanation: '### Nollardan qarz olish siri\n600 - 158 da:\n- Birliklar: 10 - 8 = 2.\n- O‘nliklar: 9 - 5 = 4.\n- Yuzliklar: 5 - 1 = 4.\nJavob: 442.',
    examples: [
      { title: 'Yaxlit yuzlikdan ayirish', problem: '500 - 163 = ?', solution: '10-3=7, 9-6=3, 4-1=3 -> 337.' },
      { title: 'O‘rtada 0 bo‘lganda', problem: '702 - 248 = ?', solution: '12-8=4, 9-4=5, 6-2=4 -> 454.' },
    ],
    estMinutes: 8,
    generateQuestions: () => {
      const pairs: Array<[number, number]> = [
        [500, 234], [600, 247], [700, 356], [800, 419], [400, 175],
        [900, 562], [300, 128], [1000, 345], [1000, 628], [702, 248],
        [604, 159], [803, 376], [501, 246], [905, 438], [623, 278],
        [714, 369], [832, 475], [541, 287],
      ];
      const test: QSpec[] = pairs.map(([a, b]) => {
        const d = a - b;
        return {
          text: `Hisoblang: ${a} - ${b}`,
          correct: `${d}`,
          distractors: [String(d + 10), String(d + 100), String(Math.max(1, d - 10))],
          explanation: `${a} - ${b} = ${d}.`,
        };
      });
      test.push(
        { text: 'Maktabga 800 ta daftar olindi, 346 tasi tarqatildi. Nechta daftar qoldi?', correct: '454', distractors: ['554', '464', '544'], explanation: '800 - 346 = 454.' },
        { text: '1000 so‘mlik puldan 475 so‘m ishlatildi. Qancha pul qoldi?', correct: '525', distractors: ['625', '535', '575'], explanation: '1000 - 475 = 525 so‘m.' }
      );
      return {
        practice: [
          { text: 'Hisoblang: 500 - 163', correct: '337', distractors: ['437', '347', '367'], explanation: '500 - 163 = 337.' },
          { text: 'Hisoblang: 703 - 258', correct: '445', distractors: ['545', '455', '555'], explanation: '703 - 258 = 445.' },
          { text: 'Hisoblang: 1000 - 250', correct: '750', distractors: ['850', '740', '650'], explanation: '1000 - 250 = 750.' },
        ],
        test,
      };
    },
  },

  // 14 (55-dars)
  {
    order: 14,
    bookNumber: 55,
    title: 'Uch xonali sonlarni qo‘shish va ayirish',
    emoji: '🔄',
    shortDescBody: 'Aralash qo‘shish va ayirish ifodalari, amallar tartibi va tekshirish',
    intro: 'Endi qo‘shish va ayirishni birgalikda bajaramiz. Qo‘shishni ayirish bilan, ayirishni esa qo‘shish bilan tekshirish xato qilmaslikning eng yaxshi yo‘lidir!',
    keyPoints: [
      'Qavssiz ifodalarda qo‘shish va ayirish chapdan o‘ngga tartibda bajariladi.',
      'Qavs ichidagi amal har doim birinchi bajariladi.',
      'a - b = c ni tekshirish: c + b = a.',
    ],
    miniExample: {
      emojis: '🔄 (450 - 120) + 270 = 600',
      text: 'Avval 450 - 120 = 330, keyin 330 + 270 = 600!',
    },
    textExplanation: '### Aralash amallar\nIfodalarni bosqichma-bosqich hisoblaymiz:\n- 300 + 250 - 180 = 550 - 180 = 370.\n- 600 - (140 + 160) = 600 - 300 = 300.',
    examples: [
      { title: 'Chapdan o‘ngga', problem: '420 + 180 - 250 = ?', solution: '420 + 180 = 600; 600 - 250 = 350.' },
      { title: 'Qavsli ifoda', problem: '750 - (230 + 120) = ?', solution: '230 + 120 = 350; 750 - 350 = 400.' },
    ],
    estMinutes: 7,
    generateQuestions: () => ({
      practice: [
        { text: 'Hisoblang: 340 + 160 - 200', correct: '300', distractors: ['200', '400', '320'], explanation: '340 + 160 = 500; 500 - 200 = 300.' },
        { text: 'Hisoblang: 600 - (150 + 250)', correct: '200', distractors: ['300', '400', '100'], explanation: '150 + 250 = 400; 600 - 400 = 200.' },
        { text: '358 + 142 = 500 tenglikni ayirish bilan qanday tekshiramiz?', correct: '500 - 142 = 358', distractors: ['358 - 142', '500 + 142', '358 + 500'], explanation: 'Yig‘indidan bir qo‘shiluvchi ayirilsa, ikkinchisi chiqadi.' },
      ],
      test: [
        { text: 'Hisoblang: 245 + 155 - 120', correct: '280', distractors: ['380', '180', '290'], explanation: '245+155=400; 400-120=280.' },
        { text: 'Hisoblang: 530 - 180 + 250', correct: '600', distractors: ['500', '550', '650'], explanation: '530-180=350; 350+250=600.' },
        { text: 'Hisoblang: 800 - (260 + 140)', correct: '400', distractors: ['500', '300', '680'], explanation: '260+140=400; 800-400=400.' },
        { text: 'Hisoblang: (620 - 220) + 175', correct: '575', distractors: ['475', '565', '675'], explanation: '620-220=400; 400+175=575.' },
        { text: 'Hisoblang: 415 + 285 - 300', correct: '400', distractors: ['300', '500', '390'], explanation: '415+285=700; 700-300=400.' },
        { text: 'Hisoblang: 900 - 450 - 150', correct: '300', distractors: ['400', '200', '350'], explanation: '900-450=450; 450-150=300.' },
        { text: 'Hisoblang: 720 - (400 - 180)', correct: '500', distractors: ['140', '400', '540'], explanation: '400-180=220; 720-220=500.' },
        { text: 'Hisoblang: 365 + (235 - 100)', correct: '500', distractors: ['400', '600', '535'], explanation: '235-100=135; 365+135=500.' },
        { text: '475 + ... = 700 bo‘lsa, bo‘sh joydagi sonni toping:', correct: '225', distractors: ['235', '325', '215'], explanation: '700 - 475 = 225.' },
        { text: '... - 240 = 360 bo‘lsa, bo‘sh joydagi sonni toping:', correct: '600', distractors: ['120', '500', '620'], explanation: '360 + 240 = 600.' },
        { text: '820 - ... = 470 bo‘lsa, noma’lum sonni toping:', correct: '350', distractors: ['450', '340', '250'], explanation: '820 - 470 = 350.' },
        { text: '238 + 362 ning natijasidan 199 ni ayirsak necha bo‘ladi?', correct: '401', distractors: ['400', '399', '411'], explanation: '600 - 199 = 401.' },
        { text: '524 va 276 sonlari yig‘indisi 900 dan nechaga kam?', correct: '100', distractors: ['200', '80', '110'], explanation: '524+276=800; 900-800=100.' },
        { text: '740 va 380 sonlari ayirmasiga 140 qo‘shing:', correct: '500', distractors: ['400', '480', '520'], explanation: '740-380=360; 360+140=500.' },
        { text: 'Hisoblang: 125 + 275 + 150', correct: '550', distractors: ['500', '450', '650'], explanation: '125+275=400; 400+150=550.' },
        { text: 'Hisoblang: 645 - 245 + 190', correct: '590', distractors: ['490', '600', '580'], explanation: '645-245=400; 400+190=590.' },
        { text: 'Do‘konda 450 ta olma bor edi. 180 tasi sotildi, yana 230 ta keltirildi. Nechta olma bo‘ldi?', correct: '500', distractors: ['400', '490', '510'], explanation: '450-180=270; 270+230=500.' },
        { text: '289 + 111 - 150 = ?', correct: '250', distractors: ['350', '240', '260'], explanation: '400 - 150 = 250.' },
        { text: '650 - 325 + 75 = ?', correct: '400', distractors: ['350', '325', '450'], explanation: '650-325=325; 325+75=400.' },
        { text: '910 - (310 + 250) = ?', correct: '350', distractors: ['850', '450', '250'], explanation: '310+250=560; 910-560=350.' },
      ],
    }),
  },

  // 15 (56-dars)
  {
    order: 15,
    bookNumber: 56,
    title: 'Bir nechta sonni ustun ko‘rinishida qo‘shish',
    emoji: '🏛️',
    shortDescBody: 'Uchta yoki undan ortiq sonni bitta ustunga yozib qo‘shish usuli',
    intro: 'Uchta yoki to‘rtta sonni alohida-alohida qo‘shmasdan, hammasini bir ustunga tagma-tag yozib bir yo‘la qo‘shishimiz mumkin!',
    keyPoints: [
      'Barcha sonlarning birliklari bir ustunda, o‘nliklari bir ustunda, yuzliklari bir ustunda turishi shart.',
      'Avval barcha birliklarni qo‘shamiz, o‘nlik qismini keyingi xonaga o‘tkazamiz (1 yoki 2 dilda bo‘lishi mumkin!).',
      'Qulay juftliklarni (10 hosil qiluvchi) avval qo‘shsangiz juda tezlashasiz.',
    ],
    miniExample: {
      emojis: '🏛️ 124 + 235 + 141 = 500',
      text: 'Birlik: 4+5+1=10 (0, 1 dilda). O‘nlik: 2+3+4+1=10 (0, 1 dilda). Yuzlik: 1+2+1+1=5 -> 500!',
    },
    textExplanation: '### Bir nechta qo‘shiluvchi\n3 ta sonni qo‘shganda yig‘indi 20 dan ham oshishi mumkin — shunda keyingi xonaga 2 dilda o‘tadi.\nMasalan: 18 + 27 + 39 da birliklar 8+7+9=24 -> 4 yoziladi, 2 dilda!',
    examples: [
      { title: '3 ta uch xonali son', problem: '132 + 245 + 113 = ?', solution: 'Birlik: 2+5+3=10 (0, 1 dilda). O‘nlik: 3+4+1+1=9. Yuzlik: 1+2+1=4 -> 490.' },
      { title: 'Har xil xonali sonlar', problem: '246 + 135 + 48 = ?', solution: 'Birliklar tagma-tag: 6+5+8=19 (9, 1 dilda); 4+3+4+1=12 (2, 1 dilda); 2+1+1=4 -> 429.' },
    ],
    estMinutes: 7,
    generateQuestions: () => {
      const triples: Array<[number, number, number]> = [
        [124, 235, 141], [132, 245, 113], [215, 142, 323], [146, 218, 124],
        [234, 152, 114], [312, 145, 223], [127, 236, 115], [248, 134, 212],
        [165, 217, 118], [325, 147, 228], [246, 135, 48], [318, 224, 53],
        [425, 162, 37], [154, 238, 65], [276, 149, 75], [120, 230, 150],
        [210, 340, 150], [180, 220, 300],
      ];
      const test: QSpec[] = triples.map(([a, b, c]) => {
        const s = a + b + c;
        return {
          text: `Ustun usulida hisoblang: ${a} + ${b} + ${c}`,
          correct: `${s}`,
          distractors: [String(s + 10), String(Math.max(1, s - 10)), String(s + 100)],
          explanation: `${a} + ${b} + ${c} = ${s}.`,
        };
      });
      test.push(
        { text: 'Sinfdagi uch qatorga 125 ta, 145 ta va 130 ta daftar berildi. Jami nechta daftar?', correct: '400', distractors: ['390', '410', '380'], explanation: '125 + 145 + 130 = 400.' },
        { text: 'Uchta savatda 214 g, 186 g va 250 g olcha bor. Jami necha gramm olcha?', correct: '650', distractors: ['640', '550', '660'], explanation: '214 + 186 + 250 = 650 g.' }
      );
      return {
        practice: [
          { text: 'Hisoblang: 120 + 240 + 140', correct: '500', distractors: ['400', '480', '520'], explanation: '120 + 240 + 140 = 500.' },
          { text: 'Hisoblang: 215 + 134 + 51', correct: '400', distractors: ['390', '410', '350'], explanation: '215 + 134 + 51 = 400.' },
          { text: 'Hisoblang: 145 + 228 + 117', correct: '490', distractors: ['480', '500', '470'], explanation: '145 + 228 + 117 = 490.' },
        ],
        test,
      };
    },
  },

  // 16 (57-dars)
  {
    order: 16,
    bookNumber: 57,
    title: 'Masalalar yechish',
    emoji: '📝',
    shortDescBody: 'Uch xonali sonlar bilan bir va ikki amalli matnli masalalarni yechish',
    intro: 'Matnli masalani yechish uchun avval nima ma’lum va nimani topish kerakligini aniqlaymiz. "Ortiq", "jami" — qo‘shish; "kam", "qoldi" — ayirishni bildiradi.',
    keyPoints: [
      'Birinchi navbatda masala shartini diqqat bilan o‘qing.',
      '"... ta ortiq" bo‘lsa qo‘shamiz, "... ta kam" bo‘lsa ayiramiz.',
      'Ikki amalli masalada avval oraliq savolga javob topib, keyin asosiy savolni yechamiz.',
    ],
    miniExample: {
      emojis: '🍎 240 + (240 - 60) = 420',
      text: '1-savatda 240 ta, 2-savatda undan 60 ta kam (180 ta) olma bor. Jami: 240 + 180 = 420 ta!',
    },
    textExplanation: '### Ikki amalli masala rejasi\n1) Ikkinchi kattalikni topish (masalan: 1-savatdan 50 ta ko‘p yoki kam).\n2) Ikkala kattalikning jami yig‘indisini yoki farqini topish.',
    examples: [
      { title: 'Ikki amalli masala', problem: 'Alida 230 ta, Valida undan 70 ta ko‘p marka bor. Ikkalasida jami nechta?', solution: '1) Valida: 230 + 70 = 300. 2) Jami: 230 + 300 = 530.' },
      { title: 'Qoldiq topish', problem: 'Kutubxonaga 450 ta kitob keltirildi. 120 tasi 1-sinfga, 130 tasi 2-sinfga berildi. Nechta qoldi?', solution: 'Berildi: 120 + 130 = 250. Qoldi: 450 - 250 = 200.' },
    ],
    estMinutes: 8,
    generateQuestions: () => ({
      practice: [
        { text: '1-kun 140 ta, 2-kun undan 60 ta ko‘p bilet sotildi. 2-kun nechta sotilgan?', correct: '200', distractors: ['80', '160', '220'], explanation: '140 + 60 = 200 ta bilet.' },
        { text: 'Bog‘da 320 ta olma va 180 ta nok daraxti bor. Olma daraxti nokdan nechta ko‘p?', correct: '140', distractors: ['500', '160', '240'], explanation: '320 - 180 = 140 ta ko‘p.' },
        { text: 'Avtobusda 120 kishi bor edi. 35 tasi tushdi, 15 tasi chiqdi. Necha kishi bo‘ldi?', correct: '100', distractors: ['90', '110', '140'], explanation: '120 - 35 + 15 = 100.' },
      ],
      test: [
        { text: 'Do‘konda 345 kg guruch va undan 125 kg kam mosh bor. Do‘konda necha kg mosh bor?', correct: '220', distractors: ['470', '210', '230'], explanation: '345 - 125 = 220 kg.' },
        { text: 'Birinchi savatda 180 ta, ikkinchisida undan 45 ta ko‘p olma bor. Ikkalasida jami nechta olma?', correct: '405', distractors: ['225', '315', '395'], explanation: '2-savat: 180+45=225. Jami: 180+225=405.' },
        { text: 'Maktabda 450 o‘quvchi bor. 210 nafari qizlar, qolgani o‘g‘il bolalar. O‘g‘il bolalar nechta?', correct: '240', distractors: ['250', '230', '660'], explanation: '450 - 210 = 240.' },
        { text: 'Po‘lat 260 betlik kitobning 1-kun 85 betini, 2-kun 75 betini o‘qidi. Necha bet qoldi?', correct: '100', distractors: ['160', '110', '90'], explanation: '85+75=160; 260-160=100 bet.' },
        { text: 'Katta bog‘da 320 ta chinor, undan 110 ta kam archa ekildi. Jami nechta daraxt ekildi?', correct: '530', distractors: ['210', '430', '540'], explanation: 'Archa: 320-110=210; Jami: 320+210=530.' },
        { text: 'Omborda 600 ta g‘isht bor edi. Ertalab 180 ta, tushdan keyin 220 ta olindi. Nechta qoldi?', correct: '200', distractors: ['400', '220', '180'], explanation: '180+220=400; 600-400=200.' },
        { text: 'Birinchi jo‘yakda 245 ta, ikkinchisida 155 ta qulupnay terildi. Uchinchi jo‘yakda esa ikkalasining yig‘indisidan 100 ta kam terildi. Uchinchi jo‘yakda nechta?', correct: '300', distractors: ['400', '500', '200'], explanation: '245+155=400; 400-100=300.' },
        { text: 'Layloda 420 so‘m, Dilnozada 280 so‘m bor. Layloning puli Dilnozanikidan qancha ko‘p?', correct: '140', distractors: ['700', '160', '240'], explanation: '420 - 280 = 140 so‘m.' },
        { text: 'Yuk mashinasi 375 km yo‘l yurishi kerak. U 195 km yurdi. Yana necha km qoldi?', correct: '180', distractors: ['190', '570', '280'], explanation: '375 - 195 = 180 km.' },
        { text: 'Fermer 240 litr sutni ertalab va 160 litrni kechqurun sog‘di. 310 litr sotildi. Necha litr qoldi?', correct: '90', distractors: ['400', '110', '80'], explanation: '240+160=400; 400-310=90 litr.' },
        { text: 'Bir qutida 165 ta, ikkinchisida 235 ta qalam bor. Jami qalamlar sonini toping:', correct: '400', distractors: ['390', '410', '300'], explanation: '165 + 235 = 400.' },
        { text: 'Bog‘bon 520 ta lola va undan 140 ta ko‘p atirgul ekdi. Nechta atirgul ekilgan?', correct: '660', distractors: ['380', '640', '680'], explanation: '520 + 140 = 660.' },
        { text: 'Sirkka 350 ta bola va 120 ta kattalar keldi. Bolalar kattalardan nechta ko‘p?', correct: '230', distractors: ['470', '220', '240'], explanation: '350 - 120 = 230.' },
        { text: 'Do‘konga 480 ta non keldi. Tushgacha 235 tasi, kechgacha 145 tasi sotildi. Nechta non qoldi?', correct: '100', distractors: ['380', '120', '90'], explanation: '235+145=380; 480-380=100.' },
        { text: 'Birinchi kunda 175 ta, ikkinchi kunda 225 ta mashina o‘tdi. Ikki kunda jami nechta mashina o‘tgan?', correct: '400', distractors: ['390', '410', '350'], explanation: '175 + 225 = 400.' },
        { text: 'Anvarda 500 ta tanga bor edi. U 185 tasiga o‘yinchoq, 115 tasiga kitob oldi. Nechta tanga qoldi?', correct: '200', distractors: ['300', '210', '190'], explanation: '185+115=300; 500-300=200.' },
        { text: 'Pechda 320 ta somsa pishdi. 140 tasi go‘shtli, qolgani kartoshkali. Kartoshkali somsa nechta?', correct: '180', distractors: ['170', '190', '460'], explanation: '320 - 140 = 180.' },
        { text: 'Shahardagi ikki maktabdan birida 430, ikkinchisida 390 o‘quvchi bor. Jami o‘quvchilar:', correct: '820', distractors: ['720', '810', '830'], explanation: '430 + 390 = 820.' },
        { text: '900 metr masofadan sportchi 565 metr yugurdi. Finishgacha necha metr qoldi?', correct: '335', distractors: ['345', '435', '325'], explanation: '900 - 565 = 335 metr.' },
        { text: '150 ta oq va 250 ta qora tugma uchta qutiga solindi. Jami nechta tugma?', correct: '400', distractors: ['300', '350', '450'], explanation: '150 + 250 = 400.' },
      ],
    }),
  },

  // 17 (58-dars)
  {
    order: 17,
    bookNumber: 58,
    title: 'Mavzu bo‘yicha yakuniy dars (1-bo‘lim: uch xonali sonlar)',
    emoji: '🏆',
    shortDescBody: '1-bo‘lim yakuni: uch xonali sonlarni o‘qish, yozish, taqqoslash, qo‘shish va ayirish',
    intro: 'Birinchi bo‘limni muvaffaqiyatli tugatyapsiz! Bu yakuniy darsda uch xonali sonlar bo‘yicha barcha bilimlarimizni takrorlaymiz va mustahkamlaymiz.',
    keyPoints: [
      'Uch xonali sonlar: yuzlik, o‘nlik va birlikdan iborat.',
      'Taqqoslashda avval yuzlikka, keyin o‘nlikka, oxirida birlikka qaraymiz.',
      'Qo‘shish va ayirishda xona tartibi va qarz olish/dilda saqlash qoidalarini qo‘llaymiz.',
    ],
    miniExample: {
      emojis: '🏆 604 > 599 | 475 + 225 = 700',
      text: 'Uch xonali sonlarning ustasi bo‘lish uchun diqqat bilan tekshiring!',
    },
    textExplanation: '### 1-bo‘lim sarhisobi\nSiz allaqachon 100 dan 1000 gacha bo‘lgan sonlarni yozishni, taqqoslashni, ustunda qo‘shish-ayirishni va masalalar yechishni o‘rgandingiz. Endi nazorat mini-testiga tayyorsiz!',
    examples: [
      { title: 'Xona tarkibi va amal', problem: '6 yuzlik 4 birlikdan 248 ni ayiring', solution: '604 - 248 = 356.' },
      { title: 'Taqqoslash va qo‘shish', problem: '398 + 202 va 599 ning qaysi katta?', solution: '398 + 202 = 600, demak 600 > 599.' },
    ],
    estMinutes: 8,
    generateQuestions: () => ({
      practice: [
        { text: '7 yuzlik 0 o‘nlik 9 birlik qaysi son?', correct: '709', distractors: ['790', '79', '907'], explanation: '700 + 9 = 709.' },
        { text: '458 + 264 = ?', correct: '722', distractors: ['712', '622', '732'], explanation: '458 + 264 = 722.' },
        { text: '700 - 285 = ?', correct: '415', distractors: ['515', '425', '585'], explanation: '700 - 285 = 415.' },
      ],
      test: [
        { text: '8 yuzlik 5 o‘nlik 3 birlik qaysi son?', correct: '853', distractors: ['835', '583', '358'], explanation: '800 + 50 + 3 = 853.' },
        { text: '4 yuzlik 7 birlik qaysi son?', correct: '407', distractors: ['470', '47', '704'], explanation: 'O‘nlik yo‘q — o‘rtada 0: 407.' },
        { text: '509 dan keyingi va 511 dan oldingi son qaysi?', correct: '510', distractors: ['508', '512', '500'], explanation: '509, 510, 511.' },
        { text: '734 sonida jami nechta o‘nlik bor?', correct: '73', distractors: ['3', '7', '734'], explanation: '734 = 73 ta o‘nlik + 4 birlik.' },
        { text: '608 ... 680 qaysi belgi to‘g‘ri?', correct: '<', distractors: ['>', '=', '+'], explanation: '608 < 680.' },
        { text: '400 + 50 ... 500 - 50 taqqoslang:', correct: '=', distractors: ['>', '<', '-'], explanation: 'Ikkalasi ham 450.' },
        { text: 'Hisoblang: 342 + 256', correct: '598', distractors: ['588', '698', '596'], explanation: '342 + 256 = 598.' },
        { text: 'Hisoblang: 478 + 265', correct: '743', distractors: ['733', '643', '753'], explanation: '478 + 265 = 743.' },
        { text: 'Hisoblang: 896 - 352', correct: '544', distractors: ['534', '554', '444'], explanation: '896 - 352 = 544.' },
        { text: 'Hisoblang: 600 - 237', correct: '363', distractors: ['463', '373', '437'], explanation: '600 - 237 = 363.' },
        { text: 'Hisoblang: 704 - 358', correct: '346', distractors: ['446', '356', '456'], explanation: '704 - 358 = 346.' },
        { text: 'Hisoblang: 145 + 230 + 125', correct: '500', distractors: ['490', '510', '400'], explanation: '145 + 125 = 270; 270 + 230 = 500.' },
        { text: 'Hisoblang: 850 - (240 + 160)', correct: '450', distractors: ['550', '350', '770'], explanation: '240 + 160 = 400; 850 - 400 = 450.' },
        { text: 'Eng katta va eng kichik uch xonali sonlarning ayirmasi:', correct: '899', distractors: ['900', '898', '999'], explanation: '999 - 100 = 899.' },
        { text: 'Qaysi son 465 dan 135 ta katta?', correct: '600', distractors: ['590', '330', '610'], explanation: '465 + 135 = 600.' },
        { text: 'Qaysi son 820 dan 270 ta kichik?', correct: '550', distractors: ['650', '560', '540'], explanation: '820 - 270 = 550.' },
        { text: '1-kun 215 ta, 2-kun 185 ta ko‘chat ekildi. Jami nechta?', correct: '400', distractors: ['390', '410', '300'], explanation: '215 + 185 = 400.' },
        { text: 'Omborda 900 kg sabzi bor edi. 340 kg va 260 kg olib ketildi. Qancha qoldi?', correct: '300', distractors: ['400', '200', '320'], explanation: '340 + 260 = 600; 900 - 600 = 300 kg.' },
        { text: '2, 8, 5 raqamlaridan tuzilgan eng katta va eng kichik uch xonali sonlar ayirmasi (852 - 258):', correct: '594', distractors: ['584', '604', '596'], explanation: '852 - 258 = 594.' },
        { text: '350 + 250 - 175 = ?', correct: '425', distractors: ['435', '525', '475'], explanation: '600 - 175 = 425.' },
      ],
    }),
  },

  // 18 (59-dars)
  {
    order: 18,
    bookNumber: 59,
    title: 'Metr, detsimetr, santimetr (1)',
    emoji: '📏',
    shortDescBody: 'Uzunlik birliklari orasidagi bog‘lanish: 1 m = 10 dm = 100 sm',
    intro: 'Xonaning bo‘yini metr (m) da, kitobni detsimetr (dm) da, qalamni esa santimetr (sm) da o‘lchash qulay. Ularning bir-biriga qanday aylanishini bilib olamiz!',
    keyPoints: [
      '1 metr = 10 detsimetr = 100 santimetr.',
      '1 detsimetr = 10 santimetr.',
      'Katta birlikdan kichigiga o‘tishda 10 ga yoki 100 ga ko‘paytiramiz.',
    ],
    miniExample: {
      emojis: '📏 1 m = 10 dm = 100 sm',
      text: '2 metr = 20 detsimetr = 200 santimetr!',
    },
    textExplanation: '### Uzunlik birliklari zinapoyasi\n1 m = 10 dm\n1 dm = 10 sm\n1 m = 100 sm\nMasalan: 3 m = 300 sm; 5 dm = 50 sm.',
    examples: [
      { title: 'Metrdan detsimetrga', problem: '4 m necha dm bo‘ladi?', solution: '1 m = 10 dm bo‘lgani uchun 4 m = 40 dm.' },
      { title: 'Metrdan santimetrga', problem: '3 m necha sm bo‘ladi?', solution: '1 m = 100 sm bo‘lgani uchun 3 m = 300 sm.' },
    ],
    estMinutes: 8,
    generateQuestions: () => ({
      practice: [
        { text: '1 m necha dm?', correct: '10 dm', distractors: ['100 dm', '1 dm', '20 dm'], explanation: '1 metrda 10 ta detsimetr bor.' },
        { text: '1 m necha sm?', correct: '100 sm', distractors: ['10 sm', '1000 sm', '50 sm'], explanation: '1 metr = 100 santimetr.' },
        { text: '4 dm necha sm?', correct: '40 sm', distractors: ['400 sm', '4 sm', '14 sm'], explanation: '1 dm = 10 sm, demak 4 dm = 40 sm.' },
      ],
      test: [
        { text: '1 m necha dm?', correct: '10 dm', distractors: ['100 dm', '5 dm', '20 dm'], explanation: '1 m = 10 dm.' },
        { text: '1 dm necha sm?', correct: '10 sm', distractors: ['100 sm', '1 sm', '5 sm'], explanation: '1 dm = 10 sm.' },
        { text: '1 m necha sm?', correct: '100 sm', distractors: ['10 sm', '1000 sm', '200 sm'], explanation: '1 m = 100 sm.' },
        { text: '3 m necha dm?', correct: '30 dm', distractors: ['300 dm', '3 dm', '13 dm'], explanation: '3 × 10 = 30 dm.' },
        { text: '6 m necha sm?', correct: '600 sm', distractors: ['60 sm', '6 sm', '6000 sm'], explanation: '6 × 100 = 600 sm.' },
        { text: '50 dm necha m ga teng?', correct: '5 m', distractors: ['50 m', '500 m', '15 m'], explanation: '50 dm = 5 m.' },
        { text: '400 sm necha m ga teng?', correct: '4 m', distractors: ['40 m', '400 m', '14 m'], explanation: '400 sm = 4 m.' },
        { text: '7 dm necha sm?', correct: '70 sm', distractors: ['700 sm', '7 sm', '17 sm'], explanation: '7 × 10 = 70 sm.' },
        { text: '80 sm necha dm?', correct: '8 dm', distractors: ['80 dm', '800 dm', '18 dm'], explanation: '80 sm = 8 dm.' },
        { text: '9 m necha dm?', correct: '90 dm', distractors: ['900 dm', '9 dm', '19 dm'], explanation: '9 m = 90 dm.' },
        { text: '2 m va 200 sm dan qaysi biri katta?', correct: 'Teng (=)', distractors: ['2 m katta', '200 sm katta', 'Bilish qiyin'], explanation: '2 m = 200 sm, demak teng.' },
        { text: '5 dm ... 45 sm taqqoslang:', correct: '>', distractors: ['<', '=', '+'], explanation: '5 dm = 50 sm > 45 sm.' },
        { text: '1 m ... 90 sm taqqoslang:', correct: '>', distractors: ['<', '=', '-'], explanation: '100 sm > 90 sm.' },
        { text: '30 dm ... 3 m taqqoslang:', correct: '=', distractors: ['>', '<', '+'], explanation: '30 dm = 3 m.' },
        { text: '10 dm dan 3 dm ni ayiring:', correct: '7 dm', distractors: ['70 dm', '13 dm', '7 sm'], explanation: '10 - 3 = 7 dm.' },
        { text: '1 m dan 40 sm ni ayirsak necha sm qoladi?', correct: '60 sm', distractors: ['40 sm', '50 sm', '140 sm'], explanation: '100 sm - 40 sm = 60 sm.' },
        { text: '1 m dan 3 dm ni ayirsak necha dm qoladi?', correct: '7 dm', distractors: ['70 dm', '97 dm', '3 dm'], explanation: '10 dm - 3 dm = 7 dm.' },
        { text: 'Qalamning uzunligi taxminan qancha bo‘ladi?', correct: '15 sm', distractors: ['15 m', '150 dm', '1 m'], explanation: 'Qalam santimetrda o‘lchanadi (~15 sm).' },
        { text: 'Sinf xonasining bo‘yi qaysi birlikda o‘lchanadi?', correct: 'Metrda', distractors: ['Millimetrda', 'Grammda', 'Sekundda'], explanation: 'Xona uzunligi metr (m) da o‘lchanadi.' },
        { text: '8 m necha sm ga teng?', correct: '800 sm', distractors: ['80 sm', '8 dm', '180 sm'], explanation: '8 m = 800 sm.' },
      ],
    }),
  },

  // 19 (60-dars)
  {
    order: 19,
    bookNumber: 60,
    title: 'Metr, detsimetr, santimetr (2)',
    emoji: '📐',
    shortDescBody: 'Murakkab uzunliklarni (m va sm, dm va sm) bir xil birlikka keltirish',
    intro: 'Ko‘pincha uzunlik ikki xil birlikda beriladi, masalan "2 m 40 sm". Bugun bunday aralash uzunliklarni faqat santimetrga yoki detsimetrga aylantirishni mashq qilamiz.',
    keyPoints: [
      '2 m 40 sm = 200 sm + 40 sm = 240 sm.',
      '3 dm 8 sm = 30 sm + 8 sm = 38 sm.',
      'Teskari aylantirish: 325 sm = 300 sm + 25 sm = 3 m 25 sm.',
    ],
    miniExample: {
      emojis: '📐 1 m 25 sm = 125 sm',
      text: '1 m = 100 sm, unga 25 sm ni qo‘shsak 125 sm bo‘ladi!',
    },
    textExplanation: '### Aralash uzunliklarni aylantirish\nMetrni 100 ga ko‘paytirib, yonidagi santimetrga qo‘shamiz:\n- 4 m 15 sm = 400 + 15 = 415 sm.\n- 1 m 3 dm = 10 dm + 3 dm = 13 dm.',
    examples: [
      { title: 'Santimetrga o‘tish', problem: '3 m 45 sm necha sm?', solution: '300 sm + 45 sm = 345 sm.' },
      { title: 'Metr va sm ajratish', problem: '560 sm necha m va sm?', solution: '500 sm + 60 sm = 5 m 60 sm.' },
    ],
    estMinutes: 7,
    generateQuestions: () => ({
      practice: [
        { text: '2 m 30 sm necha sm?', correct: '230 sm', distractors: ['23 sm', '320 sm', '203 sm'], explanation: '200 + 30 = 230 sm.' },
        { text: '4 dm 5 sm necha sm?', correct: '45 sm', distractors: ['405 sm', '54 sm', '45 dm'], explanation: '40 + 5 = 45 sm.' },
        { text: '315 sm necha m va sm?', correct: '3 m 15 sm', distractors: ['31 m 5 sm', '3 m 51 sm', '1 m 35 sm'], explanation: '300 sm = 3 m, qoldi 15 sm.' },
      ],
      test: [
        { text: '1 m 40 sm necha sm?', correct: '140 sm', distractors: ['14 sm', '104 sm', '410 sm'], explanation: '100 + 40 = 140 sm.' },
        { text: '2 m 5 sm necha sm?', correct: '205 sm', distractors: ['250 sm', '25 sm', '502 sm'], explanation: '200 + 5 = 205 sm.' },
        { text: '5 m 68 sm necha sm?', correct: '568 sm', distractors: ['586 sm', '658 sm', '56 sm'], explanation: '500 + 68 = 568 sm.' },
        { text: '3 m 4 dm necha dm?', correct: '34 dm', distractors: ['304 dm', '43 dm', '340 dm'], explanation: '30 dm + 4 dm = 34 dm.' },
        { text: '6 dm 9 sm necha sm?', correct: '69 sm', distractors: ['609 sm', '96 sm', '690 sm'], explanation: '60 + 9 = 69 sm.' },
        { text: '435 sm necha m va sm?', correct: '4 m 35 sm', distractors: ['43 m 5 sm', '4 m 53 sm', '3 m 45 sm'], explanation: '400 sm = 4 m, 35 sm.' },
        { text: '708 sm necha m va sm?', correct: '7 m 8 sm', distractors: ['7 m 80 sm', '70 m 8 sm', '8 m 7 sm'], explanation: '700 sm = 7 m, 8 sm.' },
        { text: '26 dm necha m va dm?', correct: '2 m 6 dm', distractors: ['2 m 60 dm', '6 m 2 dm', '26 m'], explanation: '20 dm = 2 m va 6 dm.' },
        { text: '54 sm necha dm va sm?', correct: '5 dm 4 sm', distractors: ['5 m 4 sm', '4 dm 5 sm', '54 dm'], explanation: '50 sm = 5 dm, qoldi 4 sm.' },
        { text: '1 m 2 dm 5 sm necha sm?', correct: '125 sm', distractors: ['152 sm', '105 sm', '215 sm'], explanation: '100 + 20 + 5 = 125 sm.' },
        { text: '3 m 4 dm ... 34 dm taqqoslang:', correct: '=', distractors: ['>', '<', '+'], explanation: 'Ikkalasi ham 34 dm.' },
        { text: '2 m 8 sm ... 280 sm taqqoslang:', correct: '<', distractors: ['>', '=', '-'], explanation: '208 sm < 280 sm.' },
        { text: '4 m 50 sm ... 405 sm taqqoslang:', correct: '>', distractors: ['<', '=', '+'], explanation: '450 sm > 405 sm.' },
        { text: '6 dm 3 sm ... 63 sm taqqoslang:', correct: '=', distractors: ['>', '<', '+'], explanation: '63 sm = 63 sm.' },
        { text: 'Qaysi uzunlik eng katta: 2 m 50 sm, 205 sm, 24 dm?', correct: '2 m 50 sm', distractors: ['205 sm', '24 dm', 'Hammasi teng'], explanation: '250 sm > 240 sm > 205 sm.' },
        { text: 'Qaysi uzunlik eng kichik: 1 m 30 sm, 12 dm, 135 sm?', correct: '12 dm', distractors: ['1 m 30 sm', '135 sm', 'Teng'], explanation: '12 dm = 120 sm < 130 sm < 135 sm.' },
        { text: 'Arqonning uzunligi 3 m 70 sm. Bu necha dm?', correct: '37 dm', distractors: ['370 dm', '307 dm', '73 dm'], explanation: '3 m = 30 dm, 70 sm = 7 dm -> 37 dm.' },
        { text: '82 dm necha m va sm ga teng?', correct: '8 m 20 sm', distractors: ['8 m 2 sm', '82 sm', '2 m 80 sm'], explanation: '80 dm = 8 m, 2 dm = 20 sm.' },
        { text: '1 m + 5 dm + 6 sm = ? (sm da)', correct: '156 sm', distractors: ['165 sm', '150 sm', '106 sm'], explanation: '100 + 50 + 6 = 156 sm.' },
        { text: '9 m 9 sm necha sm?', correct: '909 sm', distractors: ['990 sm', '99 sm', '199 sm'], explanation: '900 + 9 = 909 sm.' },
      ],
    }),
  },

  // 20 (61-dars)
  {
    order: 20,
    bookNumber: 61,
    title: 'Metr, detsimetr, santimetr (3)',
    emoji: '🪡',
    shortDescBody: 'Uzunliklar ustida qo‘shish va ayirish amallarini bajarish',
    intro: 'Ikki kesma yoki mato uzunligini qo‘shish va ayirishda bir xil birliklarni alohida qo‘shamiz yoki hammasini santimetrga aylantirib hisoblaymiz!',
    keyPoints: [
      'Metrga metr, santimetrga santimetr qo‘shiladi (yoki ayiriladi).',
      'Agar santimetr 100 dan oshsa, 100 sm ni 1 metrga aylantiramiz!',
      'Turli birliklarni qo‘shishdan oldin hammasini eng kichik birlikka (sm) keltirish juda oson.',
    ],
    miniExample: {
      emojis: '🪡 2 m 60 sm + 1 m 50 sm = 4 m 10 sm',
      text: '60 sm + 50 sm = 110 sm = 1 m 10 sm. 2 m + 1 m + 1 m = 4 m 10 sm!',
    },
    textExplanation: '### Uzunliklarni hisoblash\n- 3 m 40 sm + 2 m 35 sm = 5 m 75 sm.\n- 4 m - 1 m 30 sm = 400 sm - 130 sm = 270 sm = 2 m 70 sm.',
    examples: [
      { title: '100 sm dan oshganda', problem: '1 m 70 sm + 1 m 50 sm = ?', solution: '170 + 150 = 320 sm = 3 m 20 sm.' },
      { title: 'Metrdan sm ayirish', problem: '5 m - 2 m 40 sm = ?', solution: '500 - 240 = 260 sm = 2 m 60 sm.' },
    ],
    estMinutes: 7,
    generateQuestions: () => ({
      practice: [
        { text: '2 m 30 sm + 1 m 40 sm = ?', correct: '3 m 70 sm', distractors: ['3 m 10 sm', '4 m 70 sm', '2 m 70 sm'], explanation: '2+1=3 m, 30+40=70 sm.' },
        { text: '3 m 80 sm - 1 m 20 sm = ?', correct: '2 m 60 sm', distractors: ['2 m 40 sm', '4 m 60 sm', '1 m 60 sm'], explanation: '3-1=2 m, 80-20=60 sm.' },
        { text: '1 m 60 sm + 40 sm = ?', correct: '2 m', distractors: ['1 m 20 sm', '2 m 20 sm', '1 m 90 sm'], explanation: '60 sm + 40 sm = 100 sm = 1 m; 1+1 = 2 m.' },
      ],
      test: [
        { text: '3 m 25 sm + 2 m 45 sm = ?', correct: '5 m 70 sm', distractors: ['5 m 60 sm', '6 m 70 sm', '5 m 80 sm'], explanation: '3+2=5 m, 25+45=70 sm.' },
        { text: '4 m 70 sm + 1 m 50 sm = ?', correct: '6 m 20 sm', distractors: ['5 m 20 sm', '6 m 12 sm', '5 m 70 sm'], explanation: '470 + 150 = 620 sm = 6 m 20 sm.' },
        { text: '6 m 85 sm - 2 m 35 sm = ?', correct: '4 m 50 sm', distractors: ['4 m 40 sm', '3 m 50 sm', '4 m 60 sm'], explanation: '6-2=4 m, 85-35=50 sm.' },
        { text: '5 m - 1 m 30 sm = ?', correct: '3 m 70 sm', distractors: ['4 m 70 sm', '4 m 30 sm', '3 m 30 sm'], explanation: '500 - 130 = 370 sm = 3 m 70 sm.' },
        { text: '2 m 40 sm + 60 sm = ?', correct: '3 m', distractors: ['2 m 10 sm', '3 m 40 sm', '2 m 20 sm'], explanation: '240 + 60 = 300 sm = 3 m.' },
        { text: '7 dm + 8 dm = ? (m va dm)', correct: '1 m 5 dm', distractors: ['1 m 50 dm', '15 m', '78 dm'], explanation: '15 dm = 1 m 5 dm.' },
        { text: '4 dm 6 sm + 2 dm 4 sm = ?', correct: '7 dm', distractors: ['6 dm', '7 dm 10 sm', '6 dm 2 sm'], explanation: '46 + 24 = 70 sm = 7 dm.' },
        { text: '8 dm - 3 dm 5 sm = ?', correct: '4 dm 5 sm', distractors: ['5 dm 5 sm', '5 dm 3 sm', '4 dm 4 sm'], explanation: '80 - 35 = 45 sm = 4 dm 5 sm.' },
        { text: '3 m 20 sm + 180 sm = ? (m da)', correct: '5 m', distractors: ['4 m', '500 m', '4 m 80 sm'], explanation: '320 + 180 = 500 sm = 5 m.' },
        { text: '9 m 15 sm - 4 m 50 sm = ?', correct: '4 m 65 sm', distractors: ['5 m 65 sm', '4 m 35 sm', '5 m 35 sm'], explanation: '915 - 450 = 465 sm = 4 m 65 sm.' },
        { text: 'Kesma 2 m 80 sm edi, undan 90 sm kesildi. Qancha qoldi?', correct: '1 m 90 sm', distractors: ['2 m 10 sm', '1 m 80 sm', '2 m 90 sm'], explanation: '280 - 90 = 190 sm = 1 m 90 sm.' },
        { text: 'Ikki lenta 1 m 45 sm va 2 m 55 sm. Ular ulansa uzunligi qancha bo‘ladi?', correct: '4 m', distractors: ['3 m 90 sm', '4 m 10 sm', '3 m 100 sm'], explanation: '145 + 255 = 400 sm = 4 m.' },
        { text: '3 m 4 dm + 2 m 8 dm = ?', correct: '6 m 2 dm', distractors: ['5 m 2 dm', '6 m 12 dm', '5 m 12 dm'], explanation: '34 + 28 = 62 dm = 6 m 2 dm.' },
        { text: '6 m 2 dm - 2 m 7 dm = ?', correct: '3 m 5 dm', distractors: ['4 m 5 dm', '3 m 9 dm', '4 m 2 dm'], explanation: '62 - 27 = 35 dm = 3 m 5 dm.' },
        { text: '45 sm + 55 sm + 2 m = ?', correct: '3 m', distractors: ['2 m 10 sm', '4 m', '2 m 90 sm'], explanation: '45 + 55 = 100 sm = 1 m; 1 + 2 = 3 m.' },
        { text: '1 m - 75 sm = ?', correct: '25 sm', distractors: ['35 sm', '15 sm', '75 sm'], explanation: '100 - 75 = 25 sm.' },
        { text: '2 m 10 sm dan 5 dm ni ayirsak necha sm qoladi?', correct: '160 sm', distractors: ['205 sm', '150 sm', '170 sm'], explanation: '210 sm - 50 sm = 160 sm.' },
        { text: '3 dm + 24 sm = ? (sm da)', correct: '54 sm', distractors: ['27 sm', '324 sm', '44 sm'], explanation: '30 + 24 = 54 sm.' },
        { text: '5 m 30 sm + 2 m 70 sm = ?', correct: '8 m', distractors: ['7 m 10 sm', '8 m 10 sm', '7 m'], explanation: '530 + 270 = 800 sm = 8 m.' },
        { text: '4 m 40 sm - 140 sm = ?', correct: '3 m', distractors: ['3 m 40 sm', '2 m', '300 m'], explanation: '440 - 140 = 300 sm = 3 m.' },
      ],
    }),
  },

  // 21 (62-dars)
  {
    order: 21,
    bookNumber: 62,
    title: 'Metr, detsimetr, santimetr (4)',
    emoji: '🏗️',
    shortDescBody: 'Uzunlik birliklari bo‘yicha amaliy masalalar va taqqoslashlar',
    intro: 'Endi uzunlik o‘lchovlarini real hayotiy masalalarda qo‘llaymiz: masofa, bo‘y, mato, sakrash va arqon masalalarini yechamiz!',
    keyPoints: [
      'Masaladagi barcha o‘lchovlar bir xil birlikda bo‘lishini tekshiring.',
      'Masofa farqini topishda kattadan kichikni ayiramiz.',
      'Jami uzunlikni topishda barcha bo‘laklarni qo‘shamiz.',
    ],
    miniExample: {
      emojis: '🐸 1 m 20 sm + 85 sm = 2 m 5 sm',
      text: 'Qurbaqa 1-sakrashda 120 sm, 2-sakrashda 85 sm sakradi — jami 205 sm = 2 m 5 sm!',
    },
    textExplanation: '### Uzunlik masalalari\nHar doim birliklarga qarang! Agar biri metrda, ikkinchisi santimetrda berilgan bo‘lsa, avval ikkalasini ham santimetrga (yoki detsimetrga) o‘tkazing.',
    examples: [
      { title: 'Bo‘y o‘lchash', problem: 'Jasur bo‘yi 1 m 34 sm, ukasiniki 98 sm. Jasur necha sm baland?', solution: '134 - 98 = 36 sm baland.' },
      { title: 'Mato masalasi', problem: '5 m matodan 2 m 30 sm ko‘ylakka, 1 m 70 sm shimga ketdi. Necha m qoldi?', solution: 'Ishlatildi: 230+170=400 sm = 4 m. Qoldi: 5 - 4 = 1 m.' },
    ],
    estMinutes: 7,
    generateQuestions: () => ({
      practice: [
        { text: 'Olimning bo‘yi 1 m 28 sm, Aliniki 1 m 19 sm. Olim necha sm baland?', correct: '9 sm', distractors: ['11 sm', '19 sm', '7 sm'], explanation: '128 - 119 = 9 sm.' },
        { text: '3 m simdan 1 m 40 sm kesib olindi. Necha sm qoldi?', correct: '160 sm', distractors: ['260 sm', '140 sm', '240 sm'], explanation: '300 - 140 = 160 sm.' },
        { text: 'Sportchi uzunlikka 2 m 45 sm, ikkinchisi 2 m 30 sm sakradi. Farq necha sm?', correct: '15 sm', distractors: ['25 sm', '75 sm', '5 sm'], explanation: '245 - 230 = 15 sm.' },
      ],
      test: [
        { text: 'Madinaning bo‘yi 1 m 32 sm, singlisiniki 96 sm. Madina necha sm baland?', correct: '36 sm', distractors: ['46 sm', '26 sm', '44 sm'], explanation: '132 - 96 = 36 sm.' },
        { text: '5 m lentadan 1 m 80 sm va 2 m 20 sm kesildi. Qancha lenta qoldi?', correct: '1 m', distractors: ['2 m', '1 m 20 sm', '80 sm'], explanation: '180+220=400 sm = 4 m; 5-4=1 m.' },
        { text: 'Birinchi taxta 2 m 40 sm, ikkinchisi undan 70 sm uzun. Ikkinchi taxta uzunligi:', correct: '3 m 10 sm', distractors: ['1 m 70 sm', '2 m 90 sm', '3 m 20 sm'], explanation: '240 + 70 = 310 sm = 3 m 10 sm.' },
        { text: 'Qalam 18 sm, chizg‘ich 3 dm. Chizg‘ich qalamdan necha sm uzun?', correct: '12 sm', distractors: ['15 sm', '22 sm', '8 sm'], explanation: '3 dm = 30 sm; 30 - 18 = 12 sm.' },
        { text: 'Stolning bo‘yi 1 m 20 sm, eni 80 sm. Bo‘yi enidan necha sm uzun?', correct: '40 sm', distractors: ['20 sm', '60 sm', '1 m'], explanation: '120 - 80 = 40 sm.' },
        { text: 'Daraxtning bo‘yi 4 m, ustuni esa 2 m 50 sm. Daraxt qancha baland?', correct: '1 m 50 sm', distractors: ['2 m 50 sm', '1 m 30 sm', '2 m'], explanation: '400 - 250 = 150 sm = 1 m 50 sm.' },
        { text: '4 m 50 sm + 2 m 50 sm uzunlik necha metrga teng?', correct: '7 m', distractors: ['6 m', '6 m 50 sm', '8 m'], explanation: '450 + 250 = 700 sm = 7 m.' },
        { text: '10 m ipdan 3 m 45 sm ishlatildi. Qolgan ip uzunligi:', correct: '6 m 55 sm', distractors: ['7 m 55 sm', '6 m 45 sm', '7 m 45 sm'], explanation: '1000 - 345 = 655 sm = 6 m 55 sm.' },
        { text: 'Toshbaqa 1-daqiqada 80 sm, 2-daqiqada 1 m 20 sm yurdi. Jami necha m yurdi?', correct: '2 m', distractors: ['1 m 80 sm', '2 m 20 sm', '3 m'], explanation: '80 + 120 = 200 sm = 2 m.' },
        { text: 'Bolalar 4 m 60 sm masofaga yugurib, yana 2 m 40 sm yurishdi. Jami masofa:', correct: '7 m', distractors: ['6 m 20 sm', '7 m 20 sm', '6 m'], explanation: '460 + 240 = 700 sm = 7 m.' },
        { text: 'Eshikning balandligi 2 m, derazaniki 1 m 40 sm. Farqi qancha?', correct: '60 sm', distractors: ['40 sm', '80 sm', '1 m 60 sm'], explanation: '200 - 140 = 60 sm.' },
        { text: 'Ikki qadamimiz 1 m 10 sm. 4 qadamimiz necha sm bo‘ladi?', correct: '220 sm', distractors: ['110 sm', '200 sm', '240 sm'], explanation: '110 + 110 = 220 sm.' },
        { text: '6 dm + 1 m 4 dm = ? (m da)', correct: '2 m', distractors: ['1 m 10 dm', '3 m', '20 m'], explanation: '6 + 14 = 20 dm = 2 m.' },
        { text: '5 m 15 sm ... 515 sm taqqoslang:', correct: '=', distractors: ['>', '<', '+'], explanation: '5 m 15 sm = 515 sm.' },
        { text: '3 m 9 sm ... 39 dm taqqoslang:', correct: '<', distractors: ['>', '=', '-'], explanation: '309 sm < 390 sm.' },
        { text: 'Kuzda daraxt 2 m 40 sm edi, bahorda 35 sm o‘sdi. Bo‘yi qancha bo‘ldi?', correct: '2 m 75 sm', distractors: ['2 m 5 sm', '2 m 85 sm', '3 m 15 sm'], explanation: '240 + 35 = 275 sm = 2 m 75 sm.' },
        { text: '8 dm uzunlikdagi tasmadan 25 sm qirqildi. Necha sm qoldi?', correct: '55 sm', distractors: ['65 sm', '45 sm', '17 sm'], explanation: '80 - 25 = 55 sm.' },
        { text: 'Uchta tayoqcha uzunligi: 40 sm, 30 sm, 30 sm. Hammasi necha metr?', correct: '1 m', distractors: ['10 m', '100 m', '90 sm'], explanation: '40+30+30 = 100 sm = 1 m.' },
        { text: '6 m arqon teng ikkiga bo‘lindi. Har bir bo‘lak necha dm?', correct: '30 dm', distractors: ['3 dm', '300 dm', '60 dm'], explanation: '6 m / 2 = 3 m = 30 dm.' },
        { text: '1 m 5 sm + 95 sm necha metr?', correct: '2 m', distractors: ['1 m 10 sm', '2 m 5 sm', '3 m'], explanation: '105 + 95 = 200 sm = 2 m.' },
      ],
    }),
  },

  // 22 (63-dars)
  {
    order: 22,
    bookNumber: 63,
    title: 'Detsimetr, santimetr, millimetr',
    emoji: '🔬',
    shortDescBody: 'Eng kichik uzunlik birligi — millimetr (mm) va 1 sm = 10 mm bog‘lanishi',
    intro: 'Chizg‘ichdagi har 1 santimetr ichida 10 ta mayda bo‘lakcha bor — bu millimetr (mm)! Millimetr juda mayda narsalarni, masalan chumoli yoki tanga qalinligini o‘lchashda kerak.',
    keyPoints: [
      '1 santimetr = 10 millimetr (1 sm = 10 mm).',
      '1 detsimetr = 10 santimetr = 100 millimetr (1 dm = 100 mm).',
      'Kichik birlikdan kattasiga o‘tishda 10 ga bo‘lamiz: 40 mm = 4 sm.',
    ],
    miniExample: {
      emojis: '🐜 1 sm = 10 mm | 3 sm 5 mm = 35 mm',
      text: 'Chizg‘ichda 3 sm va yana 5 ta mayda chiziqcha — jami 35 mm!',
    },
    textExplanation: '### Millimetr bilan tanishuv\n1 sm = 10 mm\n1 dm = 10 sm = 100 mm\nMasalan: 6 sm 4 mm = 64 mm; 2 dm = 200 mm.',
    examples: [
      { title: 'Millimetrga o‘tkazish', problem: '5 sm 7 mm necha mm?', solution: '50 mm + 7 mm = 57 mm.' },
      { title: 'Santimetrga ajratish', problem: '83 mm necha sm va mm?', solution: '80 mm = 8 sm, qolgani 3 mm -> 8 sm 3 mm.' },
    ],
    estMinutes: 7,
    generateQuestions: () => ({
      practice: [
        { text: '1 sm necha mm?', correct: '10 mm', distractors: ['100 mm', '1 mm', '5 mm'], explanation: '1 santimetrda 10 millimetr bor.' },
        { text: '4 sm 3 mm necha mm?', correct: '43 mm', distractors: ['403 mm', '34 mm', '7 mm'], explanation: '40 + 3 = 43 mm.' },
        { text: '1 dm necha mm?', correct: '100 mm', distractors: ['10 mm', '1000 mm', '50 mm'], explanation: '1 dm = 10 sm = 100 mm.' },
      ],
      test: [
        { text: '1 sm necha mm?', correct: '10 mm', distractors: ['100 mm', '5 mm', '20 mm'], explanation: '1 sm = 10 mm.' },
        { text: '1 dm necha mm?', correct: '100 mm', distractors: ['10 mm', '1000 mm', '200 mm'], explanation: '1 dm = 10 sm = 100 mm.' },
        { text: '5 sm necha mm?', correct: '50 mm', distractors: ['500 mm', '5 mm', '15 mm'], explanation: '5 × 10 = 50 mm.' },
        { text: '7 sm 4 mm necha mm?', correct: '74 mm', distractors: ['704 mm', '47 mm', '11 mm'], explanation: '70 + 4 = 74 mm.' },
        { text: '9 sm 8 mm necha mm?', correct: '98 mm', distractors: ['89 mm', '908 mm', '17 mm'], explanation: '90 + 8 = 98 mm.' },
        { text: '60 mm necha sm?', correct: '6 sm', distractors: ['60 sm', '600 sm', '16 sm'], explanation: '60 mm = 6 sm.' },
        { text: '45 mm necha sm va mm?', correct: '4 sm 5 mm', distractors: ['5 sm 4 mm', '40 sm 5 mm', '4 dm 5 sm'], explanation: '40 mm = 4 sm, 5 mm.' },
        { text: '3 dm 5 sm necha mm?', correct: '350 mm', distractors: ['35 mm', '305 mm', '530 mm'], explanation: '35 sm = 350 mm.' },
        { text: '200 mm necha dm?', correct: '2 dm', distractors: ['20 dm', '200 dm', '12 dm'], explanation: '200 mm = 20 sm = 2 dm.' },
        { text: '8 sm - 30 mm = ? (sm da)', correct: '5 sm', distractors: ['50 sm', '11 sm', '22 sm'], explanation: '30 mm = 3 sm; 8 - 3 = 5 sm.' },
        { text: '4 sm 5 mm + 2 sm 5 mm = ?', correct: '7 sm', distractors: ['6 sm', '7 sm 10 mm', '6 sm 5 mm'], explanation: '45 + 25 = 70 mm = 7 sm.' },
        { text: '1 dm - 45 mm = ? (mm da)', correct: '55 mm', distractors: ['65 mm', '45 mm', '35 mm'], explanation: '100 - 45 = 55 mm.' },
        { text: '6 sm ... 58 mm taqqoslang:', correct: '>', distractors: ['<', '=', '+'], explanation: '60 mm > 58 mm.' },
        { text: '3 dm ... 300 mm taqqoslang:', correct: '=', distractors: ['>', '<', '-'], explanation: '3 dm = 30 sm = 300 mm.' },
        { text: '2 sm 8 mm ... 3 sm taqqoslang:', correct: '<', distractors: ['>', '=', '+'], explanation: '28 mm < 30 mm.' },
        { text: 'Daftar varag‘ining qalinligi taxminan qancha?', correct: '1 mm', distractors: ['1 m', '1 dm', '10 sm'], explanation: 'Yupqa qog‘oz millimetrda (hatto 1 mm dan kam) o‘lchanadi.' },
        { text: '55 mm + 45 mm necha detsimetr?', correct: '1 dm', distractors: ['10 dm', '100 dm', '2 dm'], explanation: '55+45 = 100 mm = 1 dm.' },
        { text: '2 sm 7 mm + 1 sm 8 mm = ?', correct: '4 sm 5 mm', distractors: ['3 sm 5 mm', '4 sm 15 mm', '3 sm 15 mm'], explanation: '27 + 18 = 45 mm = 4 sm 5 mm.' },
        { text: '9 sm 2 mm - 4 sm 7 mm = ?', correct: '4 sm 5 mm', distractors: ['5 sm 5 mm', '4 sm 9 mm', '5 sm 2 mm'], explanation: '92 - 47 = 45 mm = 4 sm 5 mm.' },
        { text: '1 m necha millimetrga teng?', correct: '1000 mm', distractors: ['100 mm', '10 mm', '500 mm'], explanation: '1 m = 100 sm = 1000 mm.' },
      ],
    }),
  },

  // 23 (64-dars)
  {
    order: 23,
    bookNumber: 64,
    title: 'Siniq chiziq uzunligi, ko‘pburchak perimetri',
    emoji: '⬡',
    shortDescBody: 'Siniq chiziq bo‘g‘inlari yig‘indisi va uchburchak, to‘rtburchak perimetrini topish',
    intro: 'Siniq chiziq bir nechta kesmadan (bo‘g‘indan) iborat. Ko‘pburchak esa yopiq siniq chiziqdir, uning hamma tomonlari yig‘indisi perimetr (P) deyiladi!',
    keyPoints: [
      'Siniq chiziq uzunligi = uning barcha bo‘g‘inlari uzunliklari yig‘indisi.',
      'Perimetr (P) — shaklning hamma tomonlari uzunliklari yig‘indisi.',
      'Kvadratning 4 ta tomoni teng: P = a + a + a + a = 4 × a.',
    ],
    miniExample: {
      emojis: '🔺 5 sm + 6 sm + 7 sm = 18 sm',
      text: 'Tomonlari 5 sm, 6 sm va 7 sm bo‘lgan uchburchak perimetri 18 sm!',
    },
    textExplanation: '### Perimetr qanday topiladi?\nShaklning atrofini aylanib chiqsangiz, qancha masofa bosib o‘tishingiz — uning perimetri!\n- Uchburchak: P = a + b + c.\n- To‘g‘ri to‘rtburchak: P = a + b + a + b.',
    examples: [
      { title: 'Siniq chiziq', problem: '3 ta bo‘g‘ini 4 sm, 5 sm, 6 sm bo‘lgan siniq chiziq uzunligi?', solution: '4 + 5 + 6 = 15 sm.' },
      { title: 'To‘rtburchak perimetri', problem: 'Bo‘yi 8 sm, eni 3 sm to‘g‘ri to‘rtburchak perimetri?', solution: 'P = 8 + 3 + 8 + 3 = 22 sm.' },
    ],
    estMinutes: 8,
    generateQuestions: () => ({
      practice: [
        { text: 'Bo‘g‘inlari 3 sm, 5 sm va 4 sm bo‘lgan siniq chiziq uzunligi necha sm?', correct: '12 sm', distractors: ['11 sm', '13 sm', '15 sm'], explanation: '3 + 5 + 4 = 12 sm.' },
        { text: 'Tomonlari 6 sm, 6 sm, 6 sm bo‘lgan uchburchak perimetri:', correct: '18 sm', distractors: ['12 sm', '24 sm', '36 sm'], explanation: '6 + 6 + 6 = 18 sm.' },
        { text: 'Tomoni 5 sm bo‘lgan kvadrat perimetri necha sm?', correct: '20 sm', distractors: ['10 sm', '25 sm', '15 sm'], explanation: '5 + 5 + 5 + 5 = 20 sm.' },
      ],
      test: [
        { text: 'Bo‘g‘inlari 4 sm, 7 sm, 5 sm bo‘lgan siniq chiziq uzunligini toping:', correct: '16 sm', distractors: ['15 sm', '17 sm', '14 sm'], explanation: '4 + 7 + 5 = 16 sm.' },
        { text: 'To‘rtta bo‘g‘ini 2 dm, 3 dm, 4 dm, 1 dm bo‘lgan siniq chiziq uzunligi:', correct: '10 dm', distractors: ['9 dm', '11 dm', '8 dm'], explanation: '2 + 3 + 4 + 1 = 10 dm.' },
        { text: 'Tomonlari 5 sm, 8 sm, 7 sm bo‘lgan uchburchak perimetri:', correct: '20 sm', distractors: ['18 sm', '21 sm', '15 sm'], explanation: '5 + 8 + 7 = 20 sm.' },
        { text: 'Tomoni 6 sm bo‘lgan kvadrat perimetri necha sm?', correct: '24 sm', distractors: ['12 sm', '36 sm', '18 sm'], explanation: '6 + 6 + 6 + 6 = 24 sm.' },
        { text: 'Tomoni 9 dm bo‘lgan kvadrat perimetri necha dm?', correct: '36 dm', distractors: ['18 dm', '27 dm', '81 dm'], explanation: '9 × 4 = 36 dm.' },
        { text: 'Bo‘yi 7 sm, eni 4 sm bo‘lgan to‘g‘ri to‘rtburchak perimetri:', correct: '22 sm', distractors: ['11 sm', '28 sm', '18 sm'], explanation: '7 + 4 + 7 + 4 = 22 sm.' },
        { text: 'Bo‘yi 10 sm, eni 5 sm bo‘lgan to‘g‘ri to‘rtburchak perimetri:', correct: '30 sm', distractors: ['15 sm', '50 sm', '25 sm'], explanation: '10 + 5 + 10 + 5 = 30 sm.' },
        { text: 'Tomonlari 4 sm, 4 sm, 4 sm, 4 sm, 4 sm bo‘lgan beshburchak perimetri:', correct: '20 sm', distractors: ['16 sm', '24 sm', '25 sm'], explanation: '5 × 4 = 20 sm.' },
        { text: 'Kvadratning perimetri 16 sm. Uning bitta tomoni necha sm?', correct: '4 sm', distractors: ['8 sm', '2 sm', '12 sm'], explanation: '16 / 4 = 4 sm (4+4+4+4=16).' },
        { text: 'Kvadratning perimetri 28 dm. Bitta tomoni necha dm?', correct: '7 dm', distractors: ['14 dm', '6 dm', '8 dm'], explanation: '28 / 4 = 7 dm.' },
        { text: 'Hamma tomonlari teng uchburchak perimetri 15 sm. Bitta tomoni necha sm?', correct: '5 sm', distractors: ['3 sm', '10 sm', '6 sm'], explanation: '15 / 3 = 5 sm.' },
        { text: 'Uchburchak perimetri 24 sm. Ikki tomoni 8 sm va 9 sm. Uchinchi tomoni necha sm?', correct: '7 sm', distractors: ['6 sm', '8 sm', '17 sm'], explanation: '24 - (8 + 9) = 7 sm.' },
        { text: 'Bog‘cha hovlisi to‘rtburchak shaklida: bo‘yi 30 m, eni 20 m. Atrofini o‘rash uchun necha m panjara kerak?', correct: '100 m', distractors: ['50 m', '60 m', '80 m'], explanation: '30 + 20 + 30 + 20 = 100 m.' },
        { text: 'Siniq chiziq 3 ta teng bo‘g‘indan iborat, jami uzunligi 18 sm. Bitta bo‘g‘in uzunligi:', correct: '6 sm', distractors: ['3 sm', '9 sm', '15 sm'], explanation: '18 / 3 = 6 sm.' },
        { text: 'Siniq chiziq uzunligi 1 m, ikki bo‘g‘ini 35 sm va 25 sm. Uchinchi bo‘g‘ini necha sm?', correct: '40 sm', distractors: ['60 sm', '30 sm', '50 sm'], explanation: '100 - (35 + 25) = 40 sm.' },
        { text: 'Tomonlari 12 sm, 8 sm, 10 sm, 10 sm bo‘lgan to‘rtburchak perimetri:', correct: '40 sm', distractors: ['30 sm', '38 sm', '42 sm'], explanation: '12 + 8 + 10 + 10 = 40 sm.' },
        { text: 'Perimetr qaysi harf bilan belgilanadi?', correct: 'P', distractors: ['S', 'V', 'L'], explanation: 'Perimetr odatda P harfi bilan belgilanadi.' },
        { text: 'Oltiburchakning har bir tomoni 3 sm. Uning perimetri necha sm?', correct: '18 sm', distractors: ['15 sm', '21 sm', '9 sm'], explanation: '6 × 3 = 18 sm.' },
        { text: 'Bo‘yi 12 sm, eni undan 4 sm qisqa to‘g‘ri to‘rtburchak perimetri:', correct: '40 sm', distractors: ['32 sm', '20 sm', '36 sm'], explanation: 'Eni = 8 sm; P = 12+8+12+8 = 40 sm.' },
        { text: 'Siniq chiziq bo‘g‘inlari: 1 dm, 5 sm, 5 sm. Jami uzunligi necha sm?', correct: '20 sm', distractors: ['11 sm', '15 sm', '25 sm'], explanation: '10 sm + 5 sm + 5 sm = 20 sm.' },
      ],
    }),
  },

  // 24 (65-dars)
  {
    order: 24,
    bookNumber: 65,
    title: 'Qo‘shish va ayirish operatsiyalari, ularning bog‘liqligi (1)',
    emoji: '🔗',
    shortDescBody: 'Qo‘shiluvchilar va yig‘indi orasidagi bog‘lanish: noma’lum qo‘shiluvchini topish',
    intro: 'Qo‘shish va ayirish aka-uka operatsiyalar! Agar ikkita son qo‘shilib yig‘indi hosil qilsa, yig‘indidan birini ayirish ikkinchisini beradi.',
    keyPoints: [
      'a + b = c -> c - a = b va c - b = a.',
      'Noma’lum qo‘shiluvchini topish uchun yig‘indidan ma’lum qo‘shiluvchini ayiramiz.',
      'Masalan: 120 + ? = 300 -> 300 - 120 = 180.',
    ],
    miniExample: {
      emojis: '🔗 25 + 15 = 40 -> 40 - 15 = 25',
      text: 'Yig‘indidan bir qo‘shiluvchini ayirsak, doim ikkinchi qo‘shiluvchi chiqadi!',
    },
    textExplanation: '### Qo‘shishning tarkibi\n1-qo‘shiluvchi + 2-qo‘shiluvchi = Yig‘indi.\nBitta qo‘shish misolidan ikkita ayirish misoli tuzish mumkin:\n140 + 60 = 200 -> 200 - 140 = 60 va 200 - 60 = 140.',
    examples: [
      { title: 'Noma’lumni topish', problem: '150 + ... = 400', solution: '400 - 150 = 250.' },
      { title: 'Oila tuzish', problem: '30 + 50 = 80 dan ayirish misollari tuzing', solution: '80 - 30 = 50 va 80 - 50 = 30.' },
    ],
    estMinutes: 7,
    generateQuestions: () => ({
      practice: [
        { text: '200 + ... = 550 tushib qolgan sonni toping:', correct: '350', distractors: ['750', '250', '300'], explanation: '550 - 200 = 350.' },
        { text: 'Agar 45 + 35 = 80 bo‘lsa, 80 - 35 nechaga teng?', correct: '45', distractors: ['35', '55', '25'], explanation: 'Yig‘indidan 35 ni ayirsak 45 qoladi.' },
        { text: '... + 130 = 300 bo‘sh joyga qaysi son mos?', correct: '170', distractors: ['430', '270', '180'], explanation: '300 - 130 = 170.' },
      ],
      test: [
        { text: 'Agar 140 + 260 = 400 bo‘lsa, 400 - 140 = ?', correct: '260', distractors: ['140', '240', '360'], explanation: 'Yig‘indidan 1-qo‘shiluvchini ayirsak 2-qo‘shiluvchi chiqadi.' },
        { text: '120 + ... = 350 bo‘sh joyni toping:', correct: '230', distractors: ['470', '220', '130'], explanation: '350 - 120 = 230.' },
        { text: '... + 240 = 500 bo‘sh joyni toping:', correct: '260', distractors: ['740', '360', '240'], explanation: '500 - 240 = 260.' },
        { text: '315 + ... = 600 tenglikdagi sonni toping:', correct: '285', distractors: ['295', '385', '275'], explanation: '600 - 315 = 285.' },
        { text: '... + 175 = 400 tenglikdagi sonni toping:', correct: '225', distractors: ['235', '575', '325'], explanation: '400 - 175 = 225.' },
        { text: 'Qo‘shiluvchilardan biri 180, yig‘indi 450. Ikkinchi qo‘shiluvchini toping:', correct: '270', distractors: ['630', '280', '370'], explanation: '450 - 180 = 270.' },
        { text: 'Yig‘indi 700, birinchi qo‘shiluvchi 340. Ikkinchisi qancha?', correct: '360', distractors: ['460', '340', '260'], explanation: '700 - 340 = 360.' },
        { text: '520 + 180 = 700 bo‘lsa, 700 - 520 = ?', correct: '180', distractors: ['520', '280', '80'], explanation: '700 - 520 = 180.' },
        { text: 'Noma’lum sonni 90 ga qo‘shganda 250 hosil bo‘ldi. Bu qaysi son?', correct: '160', distractors: ['340', '150', '170'], explanation: '250 - 90 = 160.' },
        { text: '68 + ... = 100 bo‘sh joydagi sonni toping:', correct: '32', distractors: ['42', '22', '168'], explanation: '100 - 68 = 32.' },
        { text: '450 + ... = 800 bo‘sh joydagi sonni toping:', correct: '350', distractors: ['450', '250', '340'], explanation: '800 - 450 = 350.' },
        { text: 'Agar a + 45 = 120 bo‘lsa, a nechaga teng?', correct: '75', distractors: ['85', '65', '165'], explanation: '120 - 45 = 75.' },
        { text: 'Savatda 130 ta olma bor edi, yana qo‘shilgandan keyin 300 ta bo‘ldi. Nechta qo‘shilgan?', correct: '170', distractors: ['430', '180', '270'], explanation: '300 - 130 = 170.' },
        { text: '234 + 166 = 400. Bundan qaysi ayirish tengligi kelib chiqadi?', correct: '400 - 166 = 234', distractors: ['234 - 166 = 400', '400 + 166 = 234', '400 - 234 = 160'], explanation: '400 - 166 = 234.' },
        { text: '... + 320 = 750 bo‘lsa, noma’lum qo‘shiluvchi:', correct: '430', distractors: ['420', '330', '530'], explanation: '750 - 320 = 430.' },
        { text: 'Ikki sonning yig‘indisi 900, biri 460. Ikkinchisi qancha?', correct: '440', distractors: ['540', '460', '340'], explanation: '900 - 460 = 440.' },
        { text: '54 + ... = 200 tenglikni yeching:', correct: '146', distractors: ['156', '136', '254'], explanation: '200 - 54 = 146.' },
        { text: 'Yig‘indi qo‘shiluvchilardan biri 0 ga teng bo‘lsa, ikkinchi qo‘shiluvchi nimaga teng?', correct: 'Yig‘indiga', distractors: ['Nolga', 'Birga', 'Yig‘indidan katta'], explanation: 'a + 0 = a.' },
        { text: '375 + ... = 500 bo‘lsa, bo‘sh katakda qaysi son?', correct: '125', distractors: ['135', '225', '115'], explanation: '500 - 375 = 125.' },
        { text: '85 + 115 = 200 bo‘lsa, 200 - 85 = ?', correct: '115', distractors: ['85', '125', '105'], explanation: '200 - 85 = 115.' },
      ],
    }),
  },

  // 25 (66-dars)
  {
    order: 25,
    bookNumber: 66,
    title: 'Qo‘shish va ayirish operatsiyalari, ularning bog‘liqligi (2)',
    emoji: '🧩',
    shortDescBody: 'Kamayuvchi, ayriluvchi va ayirma orasidagi bog‘lanish',
    intro: 'Ayirishda uchta had bor: kamayuvchi, ayriluvchi va ayirma. Ularning birortasi yashirinsa, qo‘shish yoki ayirish yordamida osongina topamiz!',
    keyPoints: [
      'Kamayuvchi - Ayriluvchi = Ayirma.',
      'Kamayuvchi = Ayriluvchi + Ayirma.',
      'Ayriluvchi = Kamayuvchi - Ayirma.',
    ],
    miniExample: {
      emojis: '🧩 ? - 40 = 60 -> 40 + 60 = 100',
      text: 'Kamayuvchini topish uchun ayriluvchiga ayirmani qo‘shamiz: 40 + 60 = 100!',
    },
    textExplanation: '### Kamayuvchi va ayriluvchi\n1) Agar boshidagi son yo‘q bo‘lsa (? - 120 = 280) -> qo‘shamiz: 120 + 280 = 400.\n2) Agar o‘rtadagi son yo‘q bo‘lsa (400 - ? = 280) -> ayiramiz: 400 - 280 = 120.',
    examples: [
      { title: 'Kamayuvchini topish', problem: '... - 150 = 250', solution: '250 + 150 = 400.' },
      { title: 'Ayriluvchini topish', problem: '500 - ... = 320', solution: '500 - 320 = 180.' },
    ],
    estMinutes: 7,
    generateQuestions: () => ({
      practice: [
        { text: '... - 140 = 260 kamayuvchini toping:', correct: '400', distractors: ['120', '300', '420'], explanation: '260 + 140 = 400.' },
        { text: '450 - ... = 200 ayriluvchini toping:', correct: '250', distractors: ['650', '150', '350'], explanation: '450 - 200 = 250.' },
        { text: 'Ayriluvchi 80, ayirma 120. Kamayuvchi necha?', correct: '200', distractors: ['40', '180', '220'], explanation: '80 + 120 = 200.' },
      ],
      test: [
        { text: '... - 120 = 280 tushib qolgan sonni toping:', correct: '400', distractors: ['160', '300', '380'], explanation: '280 + 120 = 400.' },
        { text: '600 - ... = 250 tushib qolgan sonni toping:', correct: '350', distractors: ['850', '450', '250'], explanation: '600 - 250 = 350.' },
        { text: 'Kamayuvchi 500, ayirma 180. Ayriluvchini toping:', correct: '320', distractors: ['680', '420', '220'], explanation: '500 - 180 = 320.' },
        { text: 'Ayriluvchi 145, ayirma 255. Kamayuvchini toping:', correct: '400', distractors: ['110', '390', '410'], explanation: '145 + 255 = 400.' },
        { text: '... - 75 = 125 tenglikni yeching:', correct: '200', distractors: ['50', '190', '210'], explanation: '125 + 75 = 200.' },
        { text: '720 - ... = 400 tenglikni yeching:', correct: '320', distractors: ['300', '420', '220'], explanation: '720 - 400 = 320.' },
        { text: '... - 340 = 160 tenglikdagi sonni toping:', correct: '500', distractors: ['180', '400', '520'], explanation: '340 + 160 = 500.' },
        { text: '850 - ... = 550 tenglikdagi sonni toping:', correct: '300', distractors: ['200', '400', '350'], explanation: '850 - 550 = 300.' },
        { text: 'Agar 340 - 140 = 200 bo‘lsa, 200 + 140 = ?', correct: '340', distractors: ['200', '140', '480'], explanation: 'Ayirma + Ayriluvchi = Kamayuvchi.' },
        { text: 'Savatdan 65 ta olma olindi va 135 ta qoldi. Boshida nechta olma bor edi?', correct: '200', distractors: ['70', '190', '210'], explanation: '65 + 135 = 200.' },
        { text: 'Do‘konda 480 ta daftar bor edi. Bir nechta sotilgach 180 ta qoldi. Nechta sotilgan?', correct: '300', distractors: ['660', '200', '320'], explanation: '480 - 180 = 300.' },
        { text: '... - 99 = 101 tushib qolgan son:', correct: '200', distractors: ['2', '199', '202'], explanation: '101 + 99 = 200.' },
        { text: '900 - ... = 425 tushib qolgan son:', correct: '475', distractors: ['575', '485', '375'], explanation: '900 - 425 = 475.' },
        { text: '... - 250 = 250 tushib qolgan son:', correct: '500', distractors: ['0', '400', '600'], explanation: '250 + 250 = 500.' },
        { text: 'Kamayuvchi 630, ayriluvchi 270. Ayirma necha?', correct: '360', distractors: ['900', '460', '340'], explanation: '630 - 270 = 360.' },
        { text: 'Qaysi tenglikda kamayuvchi 400 ga teng?', correct: '400 - 150 = 250', distractors: ['550 - 400 = 150', '650 - 250 = 400', '150 + 250 = 400'], explanation: '400 - 150 = 250 da 400 birinchi o‘rinda — kamayuvchi.' },
        { text: 'Qaysi tenglikda ayriluvchi 120 ga teng?', correct: '350 - 120 = 230', distractors: ['120 - 40 = 80', '200 - 80 = 120', '120 + 80 = 200'], explanation: '350 - 120 = 230 da 120 ayirilayotgan son — ayriluvchi.' },
        { text: '... - 180 = 320 bo‘lsa, bo‘sh joyda qaysi son?', correct: '500', distractors: ['140', '400', '600'], explanation: '320 + 180 = 500.' },
        { text: '410 - ... = 205 bo‘lsa, noma’lum sonni toping:', correct: '205', distractors: ['215', '195', '615'], explanation: '410 - 205 = 205.' },
        { text: '555 - ... = 500 bo‘lsa, noma’lum sonni toping:', correct: '55', distractors: ['5', '50', '155'], explanation: '555 - 500 = 55.' },
      ],
    }),
  },

  // 26 (67-dars)
  {
    order: 26,
    bookNumber: 67,
    title: 'Qo‘shish va ayirish operatsiyalari, ularning bog‘liqligi (3)',
    emoji: '🧠',
    shortDescBody: 'Sonli ifodalar va tengliklarni tez tekshirish, noma’lumni aniqlash mashqlari',
    intro: 'Endi qo‘shish va ayirish qoidalarini birgalikda qo‘llab, murakkabroq ifodalarda tushib qolgan sonlarni topamiz va javobimizni tekshiramiz!',
    keyPoints: [
      'Bir xil sonni ham qo‘shib, ham ayirsak, dastlabki son o‘zgarmaydi: a + b - b = a.',
      'Tenglikning chap va o‘ng tomoni har doim bir xil qiymatga ega bo‘lishi kerak.',
      'Noma’lumni topgandan so‘ng o‘rniga qo‘yib tekshiring.',
    ],
    miniExample: {
      emojis: '🧠 250 + 75 - 75 = 250',
      text: '75 ni qo‘shib, yana 75 ni ayirsak, son o‘zgarmaydi — 250 qoladi!',
    },
    textExplanation: '### Tengliklarni muvozanatlash\nAgar 120 + 80 = 250 - ? bo‘lsa:\nAvval chap tomonni topamiz: 120 + 80 = 200.\nEndi 250 - ? = 200 -> ? = 50.',
    examples: [
      { title: 'O‘zaro bekor qilish', problem: '348 + 129 - 129 = ?', solution: '+129 va -129 bir-birini yo‘qotadi, javob 348!' },
      { title: 'Ikki tomonlama tenglik', problem: '150 + 50 = 120 + ?', solution: '200 = 120 + ? -> ? = 80.' },
    ],
    estMinutes: 7,
    generateQuestions: () => ({
      practice: [
        { text: '427 + 85 - 85 = ?', correct: '427', distractors: ['512', '342', '400'], explanation: '+85 va -85 qisqaradi, 427 qoladi.' },
        { text: '100 + 200 = 150 + ...', correct: '150', distractors: ['300', '50', '200'], explanation: '300 = 150 + 150.' },
        { text: '500 - 100 = ... + 200', correct: '200', distractors: ['400', '300', '100'], explanation: '400 = 200 + 200.' },
      ],
      test: [
        { text: '568 + 147 - 147 = ?', correct: '568', distractors: ['715', '421', '500'], explanation: 'Bir sonni qo‘shib yana ayirsak, o‘zi qoladi.' },
        { text: '734 - 219 + 219 = ?', correct: '734', distractors: ['515', '953', '700'], explanation: '-219 va +219 o‘zaro yo‘qoladi.' },
        { text: '200 + 150 = 250 + ...', correct: '100', distractors: ['150', '200', '350'], explanation: '350 = 250 + 100.' },
        { text: '400 - 120 = 180 + ...', correct: '100', distractors: ['280', '120', '200'], explanation: '280 = 180 + 100.' },
        { text: '300 + 200 = 600 - ...', correct: '100', distractors: ['200', '500', '400'], explanation: '500 = 600 - 100.' },
        { text: '800 - 300 = 400 + ...', correct: '100', distractors: ['500', '200', '300'], explanation: '500 = 400 + 100.' },
        { text: '140 + 60 = ... - 50', correct: '250', distractors: ['200', '150', '300'], explanation: '200 = 250 - 50.' },
        { text: '450 - 150 = ... - 100', correct: '400', distractors: ['300', '200', '500'], explanation: '300 = 400 - 100.' },
        { text: 'Agar a + b = 500 bo‘lsa, (a + 20) + b nechaga teng?', correct: '520', distractors: ['480', '500', '540'], explanation: 'Qo‘shiluvchi 20 taga oshsa, yig‘indi ham 20 taga oshadi.' },
        { text: 'Agar a - b = 300 bo‘lsa, (a + 50) - b nechaga teng?', correct: '350', distractors: ['250', '300', '400'], explanation: 'Kamayuvchi 50 taga oshsa, ayirma ham 50 taga oshadi.' },
        { text: 'Ikki son yig‘indisi 250. Birinchi son 30 taga kamaysa, yig‘indi necha bo‘ladi?', correct: '220', distractors: ['280', '250', '200'], explanation: '250 - 30 = 220.' },
        { text: '125 + 75 = 140 + ?', correct: '60', distractors: ['75', '50', '80'], explanation: '200 = 140 + 60.' },
        { text: '380 - 180 = 125 + ?', correct: '75', distractors: ['85', '65', '200'], explanation: '200 = 125 + 75.' },
        { text: '240 + 160 - 160 + 60 = ?', correct: '300', distractors: ['240', '400', '360'], explanation: '+160-160=0; 240+60=300.' },
        { text: '510 - 200 + 200 - 10 = ?', correct: '500', distractors: ['510', '490', '300'], explanation: '510 - 10 = 500.' },
        { text: 'Qaysi ikki ifodaning tengligi to‘g‘ri?', correct: '240 + 160 = 500 - 100', distractors: ['240 + 160 = 500 - 200', '300 + 150 = 400 + 100', '600 - 200 = 300 + 200'], explanation: '400 = 400.' },
        { text: '900 - 400 = 250 + ?', correct: '250', distractors: ['500', '150', '300'], explanation: '500 = 250 + 250.' },
        { text: '... + 110 = 330 - 30 tenglikni yeching:', correct: '190', distractors: ['220', '200', '290'], explanation: '300 - 110 = 190.' },
        { text: '400 - ... = 180 + 20 tenglikni yeching:', correct: '200', distractors: ['180', '220', '160'], explanation: '400 - 200 = 200.' },
        { text: '750 - 250 = 1000 - ?', correct: '500', distractors: ['250', '750', '400'], explanation: '500 = 1000 - 500.' },
      ],
    }),
  },

  // 27 (68-dars)
  {
    order: 27,
    bookNumber: 68,
    title: 'Tenglamalar',
    emoji: '❓',
    shortDescBody: 'Noma’lum x ishtirok etgan sodda tenglamalarni yechish va tekshirish',
    intro: 'Tenglama — bu ichida x harfi bilan belgilangan noma’lum son bor tenglikdir. x ning qiymatini topish tenglamani yechish deyiladi!',
    keyPoints: [
      'x + a = b ko‘rinishida: x = b - a.',
      'x - a = b ko‘rinishida: x = b + a.',
      'a - x = b ko‘rinishida: x = a - b.',
    ],
    miniExample: {
      emojis: '❓ x + 120 = 350 -> x = 230',
      text: 'x = 350 - 120 = 230. Tekshiramiz: 230 + 120 = 350!',
    },
    textExplanation: '### Tenglama yechish bosqichlari\n1) Noma’lum x qaysi had (qo‘shiluvchi, kamayuvchi yoki ayriluvchi) ekanini aniqlaymiz.\n2) Mos amal (qo‘shish yoki ayirish) bilan x ni topamiz.\n3) x o‘rniga topilgan sonni qo‘yib tekshiramiz.',
    examples: [
      { title: 'Qo‘shishli tenglama', problem: 'x + 240 = 500', solution: 'x = 500 - 240 = 260.' },
      { title: 'Ayirishli tenglama', problem: 'x - 130 = 270', solution: 'x = 270 + 130 = 400.' },
    ],
    estMinutes: 8,
    generateQuestions: () => ({
      practice: [
        { text: 'x + 150 = 400 tenglamani yeching:', correct: 'x = 250', distractors: ['x = 550', 'x = 350', 'x = 150'], explanation: 'x = 400 - 150 = 250.' },
        { text: 'x - 80 = 120 tenglamani yeching:', correct: 'x = 200', distractors: ['x = 40', 'x = 180', 'x = 220'], explanation: 'x = 120 + 80 = 200.' },
        { text: '300 - x = 140 tenglamani yeching:', correct: 'x = 160', distractors: ['x = 440', 'x = 260', 'x = 140'], explanation: 'x = 300 - 140 = 160.' },
      ],
      test: [
        { text: 'x + 120 = 350 tenglamani yeching:', correct: '230', distractors: ['470', '220', '130'], explanation: 'x = 350 - 120 = 230.' },
        { text: '240 + x = 600 tenglamani yeching:', correct: '360', distractors: ['840', '460', '260'], explanation: 'x = 600 - 240 = 360.' },
        { text: 'x - 150 = 250 tenglamani yeching:', correct: '400', distractors: ['100', '300', '500'], explanation: 'x = 250 + 150 = 400.' },
        { text: '400 - x = 150 tenglamani yeching:', correct: '250', distractors: ['550', '350', '150'], explanation: 'x = 400 - 150 = 250.' },
        { text: 'x + 45 = 125 tenglamani yeching:', correct: '80', distractors: ['170', '70', '90'], explanation: 'x = 125 - 45 = 80.' },
        { text: 'x - 95 = 205 tenglamani yeching:', correct: '300', distractors: ['110', '290', '310'], explanation: 'x = 205 + 95 = 300.' },
        { text: '520 - x = 320 tenglamani yeching:', correct: '200', distractors: ['840', '220', '180'], explanation: 'x = 520 - 320 = 200.' },
        { text: '175 + x = 500 tenglamani yeching:', correct: '325', distractors: ['335', '675', '225'], explanation: 'x = 500 - 175 = 325.' },
        { text: 'x - 240 = 360 tenglamani yeching:', correct: '600', distractors: ['120', '500', '620'], explanation: 'x = 360 + 240 = 600.' },
        { text: '750 - x = 250 tenglamani yeching:', correct: '500', distractors: ['1000', '450', '550'], explanation: 'x = 750 - 250 = 500.' },
        { text: 'x + 300 = 900 tenglamani yeching:', correct: '600', distractors: ['1200', '500', '700'], explanation: 'x = 900 - 300 = 600.' },
        { text: 'x - 420 = 180 tenglamani yeching:', correct: '600', distractors: ['240', '500', '700'], explanation: 'x = 180 + 420 = 600.' },
        { text: '640 - x = 140 tenglamani yeching:', correct: '500', distractors: ['780', '400', '540'], explanation: 'x = 640 - 140 = 500.' },
        { text: 'x = 50 qiymati qaysi tenglamaning yechimi?', correct: 'x + 150 = 200', distractors: ['x - 50 = 100', '200 - x = 100', 'x + 50 = 150'], explanation: '50 + 150 = 200 to‘g‘ri.' },
        { text: 'x = 100 qiymati qaysi tenglamaning yechimi?', correct: 'x - 40 = 60', distractors: ['x + 40 = 100', '150 - x = 100', 'x - 60 = 100'], explanation: '100 - 40 = 60.' },
        { text: 'Son o‘yladim, unga 120 qo‘shsam 300 chiqdi. Qaysi tenglama mos?', correct: 'x + 120 = 300', distractors: ['x - 120 = 300', '300 + 120 = x', '120 - x = 300'], explanation: 'Noma’lum songa 120 qo‘shilgan: x + 120 = 300.' },
        { text: 'Savatda x ta olma bor edi, 35 tasi yeyilgach 65 ta qoldi. x necha?', correct: '100', distractors: ['30', '90', '110'], explanation: 'x - 35 = 65 -> x = 100.' },
        { text: 'x + 285 = 500 tenglamaning ildizini toping:', correct: '215', distractors: ['225', '785', '205'], explanation: 'x = 500 - 285 = 215.' },
        { text: '800 - x = 365 tenglamaning ildizini toping:', correct: '435', distractors: ['535', '445', '425'], explanation: 'x = 800 - 365 = 435.' },
        { text: 'x - 199 = 101 tenglamaning ildizini toping:', correct: '300', distractors: ['98', '200', '302'], explanation: 'x = 101 + 199 = 300.' },
      ],
    }),
  },

  // 28 (69-dars)
  {
    order: 28,
    bookNumber: 69,
    title: 'Teskari operatsiyalar',
    emoji: '🔁',
    shortDescBody: 'Qo‘shishga teskari — ayirish, ko‘paytirishga teskari — bo‘lish, teskari yurish masalalari',
    intro: 'Har bir amalning o‘zining teskarisi bor! Kiyim kiyishning teskarisi yechish bo‘lganidek, +50 ning teskarisi -50, ×2 ning teskarisi ÷2 dir.',
    keyPoints: [
      '+ a amaliga teskari amal: - a.',
      '− a amaliga teskari amal: + a.',
      'Oxiridan boshiga qarab teskari amallarni bajarsak, o‘ylangan boshlang‘ich son chiqadi!',
    ],
    miniExample: {
      emojis: '🔁 (? + 30) - 10 = 100 -> 100 + 10 - 30 = 80',
      text: 'Oxiridan qaytamiz: 100 + 10 = 110, 110 - 30 = 80!',
    },
    textExplanation: '### Teskari amal bilan topish\nAgar biror songa avval 40 qo‘shilib, keyin 15 ayirilib 100 chiqqan bo‘lsa, boshlang‘ich sonni topish uchun orqaga teskari yuramiz:\n100 + 15 - 40 = 75.',
    examples: [
      { title: 'Teskari amal tanlash', problem: '+125 ga teskari operatsiya nima?', solution: '-125.' },
      { title: 'O‘ylangan son', problem: 'Son o‘yladim, unga 60 qo‘shib, 20 ayirdim — 90 chiqdi. Qaysi son?', solution: '90 + 20 = 110; 110 - 60 = 50.' },
    ],
    estMinutes: 7,
    generateQuestions: () => ({
      practice: [
        { text: '«+ 75» amaliga teskari operatsiya qaysi?', correct: '- 75', distractors: ['+ 75', '× 75', '- 25'], explanation: 'Qo‘shishga teskari amal — ayirish.' },
        { text: 'Son o‘yladim, undan 30 ayirib 70 oldim. Qaysi son o‘ylaganman?', correct: '100', distractors: ['40', '90', '110'], explanation: '70 + 30 = 100.' },
        { text: '250 ga 50 qo‘shib, keyin teskari amal bajarsak necha chiqadi?', correct: '250', distractors: ['300', '200', '350'], explanation: '250 + 50 - 50 = 250.' },
      ],
      test: [
        { text: '«+ 140» amaliga teskari amal qaysi?', correct: '- 140', distractors: ['+ 140', '- 40', '+ 40'], explanation: 'Qo‘shishning teskarisi ayirishdir.' },
        { text: '«- 85» amaliga teskari amal qaysi?', correct: '+ 85', distractors: ['- 85', '+ 15', '- 15'], explanation: 'Ayirishning teskarisi qo‘shishdir.' },
        { text: '«2 qadam oldinga» amaliga teskari harakat:', correct: '2 qadam orqaga', distractors: ['2 qadam oldinga', '4 qadam oldinga', 'To‘xtash'], explanation: 'Oldinga harakatning teskarisi orqaga qaytish.' },
        { text: 'Son o‘yladim, unga 120 qo‘shsam 300 chiqdi. Qaysi son?', correct: '180', distractors: ['420', '280', '120'], explanation: '300 - 120 = 180.' },
        { text: 'Son o‘yladim, undan 90 ayirsam 110 chiqdi. Qaysi son?', correct: '200', distractors: ['20', '190', '210'], explanation: '110 + 90 = 200.' },
        { text: 'Son o‘yladim, 40 qo‘shdim, keyin 10 ayirdim — 80 chiqdi. Qaysi son?', correct: '50', distractors: ['110', '30', '60'], explanation: '80 + 10 - 40 = 50.' },
        { text: 'Son o‘yladim, 50 ayirdim, keyin 20 qo‘shdim — 70 chiqdi. Qaysi son?', correct: '100', distractors: ['40', '120', '90'], explanation: '70 - 20 + 50 = 100.' },
        { text: 'Son o‘yladim, unga 100 qo‘shib 50 qo‘shdim — 250 chiqdi. Qaysi son?', correct: '100', distractors: ['150', '200', '50'], explanation: '250 - 50 - 100 = 100.' },
        { text: '320 soniga 80 qo‘shib, keyin yana 80 ayirdik. Natija necha?', correct: '320', distractors: ['400', '240', '160'], explanation: 'O‘zaro teskari amallar sonni o‘zgartirmaydi.' },
        { text: '600 sonidan 150 ayirib, keyin 150 qo‘shsak necha chiqadi?', correct: '600', distractors: ['450', '750', '300'], explanation: '600 - 150 + 150 = 600.' },
        { text: 'Mashinadan avval 30 kishi tushdi, keyin 10 kishi chiqdi va 50 kishi qoldi. Boshida necha kishi edi?', correct: '70', distractors: ['30', '80', '60'], explanation: '50 - 10 + 30 = 70.' },
        { text: 'Hisobdan 125 so‘m olindi, so‘ng 75 so‘m solindi va 300 so‘m qoldi. Boshida qancha bor edi?', correct: '350', distractors: ['250', '400', '200'], explanation: '300 - 75 + 125 = 350 so‘m.' },
        { text: '«× 2» amaliga teskari amal:', correct: '÷ 2', distractors: ['+ 2', '- 2', '× 4'], explanation: 'Ko‘paytirishning teskarisi bo‘lish.' },
        { text: '«÷ 5» amaliga teskari amal:', correct: '× 5', distractors: ['+ 5', '- 5', '÷ 2'], explanation: 'Bo‘lishning teskarisi ko‘paytirish.' },
        { text: 'Sonni 2 ga ko‘paytirib 14 oldim. Qaysi son o‘yladim?', correct: '7', distractors: ['28', '12', '16'], explanation: '14 ÷ 2 = 7.' },
        { text: 'Sonni 3 ga bo‘lib 5 oldim. Qaysi son o‘yladim?', correct: '15', distractors: ['8', '2', '12'], explanation: '5 × 3 = 15.' },
        { text: '«+ 25» va «- 15» amallari ketma-ket bajarilsa, bitta amal bilan nimaga teng?', correct: '+ 10', distractors: ['- 10', '+ 40', '- 40'], explanation: '25 - 15 = +10.' },
        { text: 'Alida x ta konfet bor edi. 10 ta yedi va do‘sti 15 ta berdi — 35 ta bo‘ldi. Boshida nechta edi?', correct: '30', distractors: ['40', '20', '25'], explanation: '35 - 15 + 10 = 30.' },
        { text: 'Qaysi amallar o‘zaro teskari EMAS?', correct: '+ 5 va + 5', distractors: ['+ 10 va - 10', '- 20 va + 20', '× 3 va ÷ 3'], explanation: '+5 va +5 bir xil amal.' },
        { text: '(145 + 55) - 55 = ?', correct: '145', distractors: ['200', '90', '255'], explanation: '+55 va -55 teskari amallar -> 145.' },
      ],
    }),
  },

  // 29 (70-dars)
  {
    order: 29,
    bookNumber: 70,
    title: 'Soat va minut',
    emoji: '🕒',
    shortDescBody: 'Vaqt birliklari: 1 soat = 60 minut, soat strelkalari va vaqtni o‘qish',
    intro: 'Vaqt soat va minutlarda o‘lchanadi. Soatdagi qisqa strelka soatni, uzun strelka esa minutni ko‘rsatadi!',
    keyPoints: [
      '1 soat = 60 minut.',
      '1 sutkada 24 soat bor.',
      'Minut strelkasi bir raqamdan keyingi raqamga o‘tganda 5 minut o‘tadi.',
    ],
    miniExample: {
      emojis: '🕒 1 soat = 60 min | 3:20 -> 20 minut',
      text: 'Soat 3:20 da soat 3 dan 20 minut o‘tgan bo‘ladi!',
    },
    textExplanation: '### Soatga qarab vaqt o‘qish\n1 soat = 60 minut.\n- Yarim soat = 30 minut.\n- Chorak soat = 15 minut.\n- 1 soat 20 minut = 60 + 20 = 80 minut.',
    examples: [
      { title: 'Minutga o‘tkazish', problem: '1 soat 15 minut necha minut?', solution: '60 + 15 = 75 minut.' },
      { title: 'Soatni o‘qish', problem: 'Soat 3:20 da soat 3 dan necha minut o‘tdi?', solution: '20 minut.' },
    ],
    estMinutes: 8,
    generateQuestions: () => ({
      practice: [
        { text: '1 soat necha minut?', correct: '60 minut', distractors: ['100 minut', '30 minut', '24 minut'], explanation: '1 soat = 60 minut.' },
        { text: 'Soat 3:20 da soat 3 dan necha minut o‘tdi?', correct: '20 minut', distractors: ['3 minut', '40 minut', '15 minut'], explanation: '3:20 — 3 soat va 20 minut.' },
        { text: 'Yarim soat necha minutga teng?', correct: '30 minut', distractors: ['15 minut', '45 minut', '50 minut'], explanation: '60 minutning yarmi 30 minut.' },
      ],
      test: [
        { text: '1 soat necha minutga teng?', correct: '60 minut', distractors: ['100 minut', '30 minut', '24 minut'], explanation: '1 soat = 60 minut.' },
        { text: 'Soat 3:20 da soat 3 dan necha minut o‘tdi?', correct: '20 minut', distractors: ['3 minut', '40 minut', '23 minut'], explanation: 'Ikki nuqtadan keyingi son minutni bildiradi: 20 minut.' },
        { text: '2 soat necha minut?', correct: '120 minut', distractors: ['100 minut', '200 minut', '90 minut'], explanation: '60 + 60 = 120 minut.' },
        { text: '1 soat 15 minut necha minut?', correct: '75 minut', distractors: ['115 minut', '65 minut', '85 minut'], explanation: '60 + 15 = 75 minut.' },
        { text: '1 soat 40 minut necha minut?', correct: '100 minut', distractors: ['140 minut', '90 minut', '80 minut'], explanation: '60 + 40 = 100 minut.' },
        { text: '90 minut necha soat va necha minut?', correct: '1 soat 30 minut', distractors: ['1 soat 20 minut', '1 soat 40 minut', '2 soat'], explanation: '60 + 30 = 90 minut.' },
        { text: '80 minut necha soat va necha minut?', correct: '1 soat 20 minut', distractors: ['1 soat 10 minut', '1 soat 40 minut', '2 soat 20 minut'], explanation: '60 + 20 = 80 minut.' },
        { text: '150 minut necha soat va minut?', correct: '2 soat 30 minut', distractors: ['2 soat 50 minut', '1 soat 50 minut', '2 soat 20 minut'], explanation: '120 + 30 = 150 minut.' },
        { text: 'Yarim soat necha minut?', correct: '30 minut', distractors: ['15 minut', '45 minut', '60 minut'], explanation: '60 / 2 = 30 minut.' },
        { text: 'Chorak soat necha minut?', correct: '15 minut', distractors: ['25 minut', '30 minut', '20 minut'], explanation: '60 / 4 = 15 minut.' },
        { text: '1 sutkada necha soat bor?', correct: '24 soat', distractors: ['12 soat', '60 soat', '48 soat'], explanation: '1 kun-u tun (sutka) = 24 soat.' },
        { text: 'Soat strelkasi 6 da, minut strelkasi 12 da bo‘lsa soat necha?', correct: '6:00', distractors: ['12:30', '6:12', '12:06'], explanation: 'Qisqa 6 da, uzun 12 da — roppa-rosa 6:00.' },
        { text: 'Minut strelkasi 12 dan 3 gacha yursa necha minut o‘tadi?', correct: '15 minut', distractors: ['3 minut', '12 minut', '30 minut'], explanation: '3 × 5 = 15 minut.' },
        { text: 'Minut strelkasi 12 dan 6 gacha yursa necha minut o‘tadi?', correct: '30 minut', distractors: ['6 minut', '15 minut', '45 minut'], explanation: '6 × 5 = 30 minut.' },
        { text: 'Minut strelkasi 12 dan 9 gacha yursa necha minut o‘tadi?', correct: '45 minut', distractors: ['9 minut', '35 minut', '50 minut'], explanation: '9 × 5 = 45 minut.' },
        { text: 'Soat 4:45 da soat 5 bo‘lishiga necha minut qoldi?', correct: '15 minut', distractors: ['45 minut', '25 minut', '5 minut'], explanation: '60 - 45 = 15 minut.' },
        { text: '1 soat ... 55 minut taqqoslang:', correct: '>', distractors: ['<', '=', '+'], explanation: '60 minut > 55 minut.' },
        { text: '1 soat 10 minut ... 70 minut taqqoslang:', correct: '=', distractors: ['>', '<', '-'], explanation: '60 + 10 = 70 minut.' },
        { text: 'Dars 45 minut davom etadi. U 1 soatdan necha minut qisqa?', correct: '15 minut', distractors: ['25 minut', '10 minut', '55 minut'], explanation: '60 - 45 = 15 minut.' },
        { text: 'Soat 8:50 dan 10 minut keyin soat necha bo‘ladi?', correct: '9:00', distractors: ['8:60', '9:10', '8:40'], explanation: '50 + 10 = 60 minut = 1 soat -> 9:00.' },
      ],
    }),
  },

  // 30 (71-dars)
  {
    order: 30,
    bookNumber: 71,
    title: 'Soatlar va minutlar ishtirok etgan ifodalarni hisoblash (1)',
    emoji: '⏱️',
    shortDescBody: 'Soat va minutlarni qo‘shish: 60 minut to‘lganda 1 soatga o‘tish',
    intro: 'Soat va minutlarni qo‘shganda soatga soatni, minutga minutni qo‘shamiz. Agar minutlar yig‘indisi 60 ga yetsa yoki oshsa, 60 minutni 1 soatga aylantiramiz!',
    keyPoints: [
      'Minutlar yig‘indisi < 60 bo‘lsa: shunchaki qo‘shib yozamiz.',
      'Minutlar yig‘indisi ≥ 60 bo‘lsa: 60 minutni olib, soatga +1 qo‘shamiz.',
      'Masalan: 1 soat 40 min + 30 min = 1 soat 70 min = 2 soat 10 min.',
    ],
    miniExample: {
      emojis: '⏱️ 2 soat 35 min + 1 soat 45 min = 4 soat 20 min',
      text: '35 + 45 = 80 min = 1 soat 20 min! 2+1+1 = 4 soat 20 min!',
    },
    textExplanation: '### Vaqtni qo‘shish\n1) Soatlarni qo‘shamiz.\n2) Minutlarni qo‘shamiz.\n3) Minut 60 dan katta bo‘lsa, undan 60 ayirib soatga 1 qo‘shamiz.',
    examples: [
      { title: 'Oddiy qo‘shish', problem: '1 soat 20 min + 2 soat 15 min = ?', solution: '1+2=3 soat, 20+15=35 min -> 3 soat 35 min.' },
      { title: '60 dan oshganda', problem: '2 soat 45 min + 35 min = ?', solution: '45+35=80 min = 1 soat 20 min -> 3 soat 20 min.' },
    ],
    estMinutes: 7,
    generateQuestions: () => ({
      practice: [
        { text: '1 soat 15 min + 2 soat 25 min = ?', correct: '3 soat 40 min', distractors: ['3 soat 30 min', '4 soat 40 min', '3 soat 50 min'], explanation: '1+2=3 soat, 15+25=40 min.' },
        { text: '1 soat 40 min + 30 min = ?', correct: '2 soat 10 min', distractors: ['1 soat 70 min', '2 soat 20 min', '2 soat'], explanation: '40+30=70 min = 1 soat 10 min.' },
        { text: '45 min + 35 min = ?', correct: '1 soat 20 min', distractors: ['1 soat 10 min', '80 soat', '1 soat 30 min'], explanation: '45+35=80 min = 1 soat 20 min.' },
      ],
      test: [
        { text: '2 soat 15 min + 1 soat 20 min = ?', correct: '3 soat 35 min', distractors: ['3 soat 25 min', '4 soat 35 min', '3 soat 45 min'], explanation: '2+1=3 soat, 15+20=35 min.' },
        { text: '1 soat 25 min + 2 soat 35 min = ?', correct: '4 soat', distractors: ['3 soat 50 min', '3 soat 60 min', '4 soat 10 min'], explanation: '25+35=60 min = 1 soat; 1+2+1=4 soat.' },
        { text: '2 soat 50 min + 30 min = ?', correct: '3 soat 20 min', distractors: ['2 soat 80 min', '3 soat 10 min', '3 soat 30 min'], explanation: '50+30=80 min = 1 soat 20 min.' },
        { text: '3 soat 40 min + 1 soat 40 min = ?', correct: '5 soat 20 min', distractors: ['4 soat 80 min', '5 soat 10 min', '4 soat 20 min'], explanation: '40+40=80 min = 1 soat 20 min; 3+1+1=5 soat.' },
        { text: '40 min + 50 min = ?', correct: '1 soat 30 min', distractors: ['1 soat 20 min', '1 soat 40 min', '2 soat'], explanation: '40+50=90 min = 1 soat 30 min.' },
        { text: '1 soat 45 min + 1 soat 30 min = ?', correct: '3 soat 15 min', distractors: ['2 soat 75 min', '3 soat 25 min', '3 soat 5 min'], explanation: '45+30=75 min = 1 soat 15 min -> 3 soat 15 min.' },
        { text: '4 soat 10 min + 55 min = ?', correct: '5 soat 5 min', distractors: ['4 soat 65 min', '5 soat 15 min', '5 soat'], explanation: '10+55=65 min = 1 soat 5 min.' },
        { text: '35 min + 25 min = ?', correct: '1 soat', distractors: ['50 min', '1 soat 10 min', '55 min'], explanation: '35+25=60 min = 1 soat.' },
        { text: '2 soat 30 min + 2 soat 30 min = ?', correct: '5 soat', distractors: ['4 soat 30 min', '4 soat', '5 soat 30 min'], explanation: '30+30=60 min = 1 soat; 2+2+1=5 soat.' },
        { text: '5 soat 18 min + 2 soat 22 min = ?', correct: '7 soat 40 min', distractors: ['7 soat 30 min', '8 soat 40 min', '7 soat 50 min'], explanation: '5+2=7 soat, 18+22=40 min.' },
        { text: '1 soat 55 min + 25 min = ?', correct: '2 soat 20 min', distractors: ['2 soat 10 min', '2 soat 30 min', '1 soat 80 min'], explanation: '55+25=80 min = 1 soat 20 min.' },
        { text: '3 soat + 1 soat 45 min = ?', correct: '4 soat 45 min', distractors: ['4 soat 15 min', '5 soat 45 min', '3 soat 45 min'], explanation: '3+1=4 soat 45 min.' },
        { text: '50 min + 50 min = ?', correct: '1 soat 40 min', distractors: ['1 soat 20 min', '1 soat 50 min', '2 soat'], explanation: '100 min = 1 soat 40 min.' },
        { text: '2 soat 20 min + 1 soat 50 min = ?', correct: '4 soat 10 min', distractors: ['3 soat 70 min', '4 soat 20 min', '3 soat 10 min'], explanation: '20+50=70 min = 1 soat 10 min -> 4 soat 10 min.' },
        { text: '3 soat 35 min + 35 min = ?', correct: '4 soat 10 min', distractors: ['4 soat', '4 soat 20 min', '3 soat 70 min'], explanation: '35+35=70 min = 1 soat 10 min.' },
        { text: 'Soat 9:30 dan 45 minut keyin soat necha bo‘ladi?', correct: '10:15', distractors: ['9:75', '10:05', '10:25'], explanation: '30+45=75 min = 1 soat 15 min -> 10:15.' },
        { text: 'Soat 11:20 dan 1 soat 40 minut keyin soat necha bo‘ladi?', correct: '13:00', distractors: ['12:60', '12:20', '13:10'], explanation: '11:20 + 1:40 = 13:00.' },
        { text: '15 min + 25 min + 20 min = ?', correct: '1 soat', distractors: ['50 min', '1 soat 10 min', '65 min'], explanation: '15+25+20=60 min = 1 soat.' },
        { text: '2 soat 12 min + 3 soat 48 min = ?', correct: '6 soat', distractors: ['5 soat 60 min', '5 soat 50 min', '6 soat 10 min'], explanation: '12+48=60 min = 1 soat; 2+3+1=6 soat.' },
        { text: '1 soat 5 min + 55 min = ?', correct: '2 soat', distractors: ['1 soat 60 min', '2 soat 5 min', '1 soat 50 min'], explanation: '5+55=60 min = 1 soat -> 2 soat.' },
      ],
    }),
  },

  // 31 (72-dars)
  {
    order: 31,
    bookNumber: 72,
    title: 'Soatlar va minutlar ishtirok etgan ifodalarni hisoblash (2)',
    emoji: '⏳',
    shortDescBody: 'Soat va minutlarni ayirish: 1 soatni 60 minutga maydalab qarz olish',
    intro: 'Vaqtni ayirganda minut yetmay qolsa, qo‘shni soatdan 1 soat qarz olamiz — u esa 60 minutga aylanadi!',
    keyPoints: [
      'Masalan: 3 soat - 20 min -> 2 soat 60 min - 20 min = 2 soat 40 min.',
      'Agar minut kam bo‘lsa (2 soat 15 min - 40 min): 2 soat 15 min = 1 soat 75 min; 75 - 40 = 35 min -> 1 soat 35 min.',
      'Har doim: 1 soat = 60 minut (100 emas!).',
    ],
    miniExample: {
      emojis: '⏳ 3 soat 10 min - 1 soat 30 min = 1 soat 40 min',
      text: '3 soat 10 min = 2 soat 70 min. 70 - 30 = 40 min, 2 - 1 = 1 soat 40 min!',
    },
    textExplanation: '### Vaqtni ayirishda qarz olish\n2 soat 20 min - 50 min ni hisoblaymiz:\n20 dan 50 ni ayirib bo‘lmaydi. 1 soatni (60 min) olamiz: 60 + 20 = 80 min.\n80 - 50 = 30 min.\nJavob: 1 soat 30 min.',
    examples: [
      { title: 'Butun soatdan ayirish', problem: '4 soat - 35 min = ?', solution: '3 soat 60 min - 35 min = 3 soat 25 min.' },
      { title: 'Qarz olib ayirish', problem: '5 soat 15 min - 2 soat 40 min = ?', solution: '4 soat 75 min - 2 soat 40 min = 2 soat 35 min.' },
    ],
    estMinutes: 7,
    generateQuestions: () => ({
      practice: [
        { text: '1 soat - 25 min = ?', correct: '35 min', distractors: ['75 min', '45 min', '25 min'], explanation: '60 - 25 = 35 min.' },
        { text: '3 soat - 40 min = ?', correct: '2 soat 20 min', distractors: ['2 soat 60 min', '2 soat 40 min', '3 soat 20 min'], explanation: '2 soat 60 min - 40 min = 2 soat 20 min.' },
        { text: '2 soat 10 min - 30 min = ?', correct: '1 soat 40 min', distractors: ['1 soat 20 min', '2 soat 20 min', '1 soat 80 min'], explanation: '1 soat 70 min - 30 min = 1 soat 40 min.' },
      ],
      test: [
        { text: '1 soat - 15 min = ?', correct: '45 min', distractors: ['85 min', '35 min', '55 min'], explanation: '60 - 15 = 45 min.' },
        { text: '2 soat - 30 min = ?', correct: '1 soat 30 min', distractors: ['1 soat 70 min', '2 soat 30 min', '1 soat 20 min'], explanation: '1 soat 60 min - 30 min = 1 soat 30 min.' },
        { text: '4 soat - 50 min = ?', correct: '3 soat 10 min', distractors: ['3 soat 50 min', '3 soat 20 min', '4 soat 10 min'], explanation: '3 soat 60 min - 50 min = 3 soat 10 min.' },
        { text: '5 soat 45 min - 2 soat 20 min = ?', correct: '3 soat 25 min', distractors: ['3 soat 15 min', '3 soat 35 min', '2 soat 25 min'], explanation: '5-2=3 soat, 45-20=25 min.' },
        { text: '3 soat 20 min - 40 min = ?', correct: '2 soat 40 min', distractors: ['2 soat 20 min', '2 soat 80 min', '3 soat 20 min'], explanation: '2 soat 80 min - 40 min = 2 soat 40 min.' },
        { text: '4 soat 15 min - 1 soat 35 min = ?', correct: '2 soat 40 min', distractors: ['3 soat 20 min', '2 soat 20 min', '3 soat 40 min'], explanation: '3 soat 75 min - 1 soat 35 min = 2 soat 40 min.' },
        { text: '2 soat 10 min - 50 min = ?', correct: '1 soat 20 min', distractors: ['1 soat 40 min', '1 soat 60 min', '2 soat 40 min'], explanation: '1 soat 70 min - 50 min = 1 soat 20 min.' },
        { text: '6 soat 5 min - 2 soat 25 min = ?', correct: '3 soat 40 min', distractors: ['4 soat 20 min', '3 soat 20 min', '3 soat 30 min'], explanation: '5 soat 65 min - 2 soat 25 min = 3 soat 40 min.' },
        { text: '1 soat 30 min - 45 min = ?', correct: '45 min', distractors: ['55 min', '1 soat 15 min', '35 min'], explanation: '90 min - 45 min = 45 min.' },
        { text: '5 soat - 1 soat 20 min = ?', correct: '3 soat 40 min', distractors: ['4 soat 20 min', '4 soat 40 min', '3 soat 20 min'], explanation: '4 soat 60 min - 1 soat 20 min = 3 soat 40 min.' },
        { text: '7 soat 25 min - 3 soat 50 min = ?', correct: '3 soat 35 min', distractors: ['4 soat 25 min', '3 soat 25 min', '4 soat 35 min'], explanation: '6 soat 85 min - 3 soat 50 min = 3 soat 35 min.' },
        { text: 'Soat 10:00 dan 25 minut oldin soat necha edi?', correct: '9:35', distractors: ['9:75', '9:45', '9:25'], explanation: '10:00 = 9 soat 60 min; 60-25=35 -> 9:35.' },
        { text: 'Soat 8:15 dan 30 minut oldin soat necha edi?', correct: '7:45', distractors: ['7:85', '8:45', '7:35'], explanation: '7 soat 75 min - 30 min = 7:45.' },
        { text: '3 soat 40 min - 2 soat 55 min = ?', correct: '45 min', distractors: ['1 soat 15 min', '55 min', '35 min'], explanation: '2 soat 100 min - 2 soat 55 min = 45 min.' },
        { text: '2 soat - 1 soat 10 min = ?', correct: '50 min', distractors: ['1 soat 10 min', '90 min', '40 min'], explanation: '120 - 70 = 50 min.' },
        { text: '4 soat 30 min - 1 soat 45 min = ?', correct: '2 soat 45 min', distractors: ['3 soat 15 min', '2 soat 15 min', '2 soat 35 min'], explanation: '3 soat 90 min - 1 soat 45 min = 2 soat 45 min.' },
        { text: '6 soat - 2 soat 5 min = ?', correct: '3 soat 55 min', distractors: ['4 soat 5 min', '3 soat 45 min', '4 soat 55 min'], explanation: '5 soat 60 min - 2 soat 5 min = 3 soat 55 min.' },
        { text: '1 soat 12 min - 32 min = ?', correct: '40 min', distractors: ['20 min', '50 min', '30 min'], explanation: '72 - 32 = 40 min.' },
        { text: '3 soat 5 min - 15 min = ?', correct: '2 soat 50 min', distractors: ['2 soat 90 min', '2 soat 40 min', '3 soat 10 min'], explanation: '2 soat 65 min - 15 min = 2 soat 50 min.' },
        { text: '8 soat 40 min - 4 soat 40 min = ?', correct: '4 soat', distractors: ['3 soat 60 min', '4 soat 40 min', '5 soat'], explanation: '8-4=4 soat, 40-40=0.' },
      ],
    }),
  },

  // 32 (73-dars)
  {
    order: 32,
    bookNumber: 73,
    title: 'Masalalar yechish (vaqt bilan)',
    emoji: '🚌',
    shortDescBody: 'Voqeaning boshlanish vaqti, davomiyligi va tugash vaqtini topish masalalari',
    intro: 'Kino qachon tugaydi? Poyezd yo‘lda qancha vaqt yuradi? Vaqtga oid masalalarda 3 ta narsa bor: boshlanish vaqti, davomiyligi va tugash vaqti!',
    keyPoints: [
      'Tugash vaqti = Boshlanish vaqti + Davomiylik.',
      'Davomiylik = Tugash vaqti - Boshlanish vaqti.',
      'Boshlanish vaqti = Tugash vaqti - Davomiylik.',
    ],
    miniExample: {
      emojis: '🎬 14:20 + 1 soat 30 min = 15:50',
      text: 'Multfilm 14:20 da boshlandi va 1 soat 30 min davom etdi -> 15:50 da tugaydi!',
    },
    textExplanation: '### Vaqt formulalari\n1) Dars 8:30 da boshlanib 45 minut davom etsa: 8:30 + 45 min = 9:15 da tugaydi.\n2) Sayr 10:15 da boshlanib 11:00 da tugasa: 11:00 - 10:15 = 45 minut davom etgan.',
    examples: [
      { title: 'Tugash vaqtini topish', problem: 'Mashg‘ulot 15:40 da boshlandi va 45 minut davom etdi. Qachon tugaydi?', solution: '15:40 + 45 min = 16:25.' },
      { title: 'Davomiylikni topish', problem: 'Avtobus 09:20 da chiqib, 11:05 da yetib bordi. Qancha yo‘l yurdi?', solution: '11:05 - 09:20 = 10:65 - 09:20 = 1 soat 45 min.' },
    ],
    estMinutes: 8,
    generateQuestions: () => ({
      practice: [
        { text: 'Multfilm 10:15 da boshlandi va 45 minut davom etdi. Soat nechada tugaydi?', correct: '11:00', distractors: ['10:60', '10:55', '11:15'], explanation: '15 + 45 = 60 min = 1 soat -> 11:00.' },
        { text: 'O‘yin 14:00 da boshlanib 15:20 da tugadi. Qancha davom etdi?', correct: '1 soat 20 min', distractors: ['2 soat 20 min', '1 soat', '40 min'], explanation: '15:20 - 14:00 = 1 soat 20 min.' },
        { text: 'Poyezd 1 soat 30 min yurib, soat 12:00 da yetib keldi. Qachon jo‘nagan?', correct: '10:30', distractors: ['11:30', '10:00', '13:30'], explanation: '12:00 - 1:30 = 10:30.' },
      ],
      test: [
        { text: 'Dars 8:30 da boshlanib, 45 minut davom etadi. Qachon tugaydi?', correct: '9:15', distractors: ['9:05', '8:75', '9:25'], explanation: '8:30 + 45 min = 9:15.' },
        { text: 'Futbol o‘yini 16:40 da boshlandi va 1 soat 30 min davom etdi. Qachon tugaydi?', correct: '18:10', distractors: ['17:70', '18:00', '17:40'], explanation: '16:40 + 1:30 = 18:10.' },
        { text: 'Poyezd 09:15 da jo‘nab, 11:45 da manzilga yetdi. Yo‘lda necha soat yurdi?', correct: '2 soat 30 min', distractors: ['2 soat', '1 soat 30 min', '3 soat 30 min'], explanation: '11:45 - 09:15 = 2 soat 30 min.' },
        { text: 'Ali 13:50 da kitob o‘qishni boshladi va 14:25 da tugatdi. Qancha vaqt o‘qidi?', correct: '35 min', distractors: ['25 min', '45 min', '1 soat 35 min'], explanation: '14:25 - 13:50 = 13:85 - 13:50 = 35 min.' },
        { text: 'Kino 19:00 da tugadi. U 1 soat 40 min davom etgan bo‘lsa, soat nechada boshlangan?', correct: '17:20', distractors: ['17:40', '18:20', '18:40'], explanation: '19:00 - 1:40 = 18:60 - 1:40 = 17:20.' },
        { text: 'Madina 20 minut rasm chizdi va 35 minut masala yechdi. Hammasi necha minut?', correct: '55 min', distractors: ['1 soat 5 min', '45 min', '65 min'], explanation: '20 + 35 = 55 min.' },
        { text: 'Samolyot 07:45 da uchdi va 2 soat 15 min uchdi. Qachon qo‘ndi?', correct: '10:00', distractors: ['9:60', '9:50', '10:15'], explanation: '07:45 + 2:15 = 10:00.' },
        { text: 'Kutubxona 9:00 da ochiladi va 18:00 da yopiladi. Necha soat ishlaydi?', correct: '9 soat', distractors: ['8 soat', '10 soat', '7 soat'], explanation: '18 - 9 = 9 soat.' },
        { text: 'Non 10:25 da pechga qo‘yildi va 40 minutda pishdi. Soat nechada tayyor bo‘ldi?', correct: '11:05', distractors: ['10:65', '11:15', '10:55'], explanation: '10:25 + 40 min = 11:05.' },
        { text: 'Piyoda 15:10 dan 16:00 gacha sayr qildi. Qancha vaqt sayr qilgan?', correct: '50 min', distractors: ['40 min', '1 soat 10 min', '55 min'], explanation: '60 - 10 = 50 min.' },
        { text: 'Mashina 1 soat 20 min yo‘l yurib, 14:10 da yetib keldi. Qachon chiqqan?', correct: '12:50', distractors: ['13:10', '12:30', '13:50'], explanation: '14:10 - 1:20 = 13:70 - 1:20 = 12:50.' },
        { text: 'Birinchi dars 45 min, tanaffus 10 min, ikkinchi dars 45 min. Jami vaqt:', correct: '1 soat 40 min', distractors: ['1 soat 30 min', '1 soat 50 min', '2 soat'], explanation: '45 + 10 + 45 = 100 min = 1 soat 40 min.' },
        { text: 'Sportchi 11:20 da yugurishni boshlab, 45 minut yugurdi. Qachon tugatdi?', correct: '12:05', distractors: ['11:65', '12:15', '11:55'], explanation: '11:20 + 45 min = 12:05.' },
        { text: 'Tushlik 12:30 da boshlandi va 13:15 da tugadi. Tushlik qancha davom etdi?', correct: '45 min', distractors: ['35 min', '55 min', '1 soat 15 min'], explanation: '12:30 dan 13:00 gacha 30 min + 15 min = 45 min.' },
        { text: 'Soat 17:45 da do‘kon yopilishiga 35 minut qolgan edi. Do‘kon nechada yopiladi?', correct: '18:20', distractors: ['18:10', '17:80', '18:30'], explanation: '17:45 + 35 min = 18:20.' },
        { text: 'Konsert 18:30 da boshlanishi kerak, lekin 20 minut kechikdi. Qachon boshlandi?', correct: '18:50', distractors: ['18:10', '19:00', '18:40'], explanation: '18:30 + 20 min = 18:50.' },
        { text: 'Avtobus bekatga 10:15 da kelishi kerak edi, lekin 15 minut oldin keldi. Nechada kelgan?', correct: '10:00', distractors: ['10:30', '9:45', '10:05'], explanation: '10:15 - 15 min = 10:00.' },
        { text: 'Vazifani Jasur 35 minutda, Temur esa undan 15 minut tezroq bajardi. Temur necha minutda bajargan?', correct: '20 min', distractors: ['50 min', '25 min', '15 min'], explanation: '35 - 15 = 20 min.' },
        { text: 'Soat 21:30 dan 22:15 gacha necha minut o‘tdi?', correct: '45 min', distractors: ['35 min', '55 min', '1 soat 15 min'], explanation: '30 min + 15 min = 45 min.' },
        { text: 'Yomg‘ir 14:40 da boshlanib, 1 soat 20 min yog‘di. Soat nechada tindi?', correct: '16:00', distractors: ['15:60', '15:20', '16:20'], explanation: '14:40 + 1:20 = 16:00.' },
      ],
    }),
  },

  // 33 (74-dars)
  {
    order: 33,
    bookNumber: 74,
    title: 'Soatlar va minutlar ishtirok etgan ifodalarni hisoblash (3)',
    emoji: '⏰',
    shortDescBody: 'Aralash vaqt ifodalari, vaqt birliklarini taqqoslash va qavsli misollar',
    intro: 'Bu darsda soat va minutlar bilan ko‘p amalli va qavsli ifodalarni hisoblaymiz hamda vaqtlarni taqqoslashni mustahkamlaymiz!',
    keyPoints: [
      'Qavs ichidagi vaqt ifodasi birinchi hisoblanadi.',
      'Taqqoslashdan oldin ikkala tomonni ham minutga yoki bir xil ko‘rinishga keltiring.',
      '1 soat = 60 minut ekanligini har doim yodda tuting.',
    ],
    miniExample: {
      emojis: '⏰ 5 soat - (1 soat 20 min + 40 min) = 3 soat',
      text: '1 soat 20 min + 40 min = 2 soat; 5 soat - 2 soat = 3 soat!',
    },
    textExplanation: '### Murakkab vaqt ifodalari\n- 2 soat 15 min + 1 soat 45 min - 50 min = 4 soat - 50 min = 3 soat 10 min.\n- 1 soat 30 min va 85 minutni taqqoslash: 90 min > 85 min.',
    examples: [
      { title: 'Qavsli vaqt ifodasi', problem: '4 soat - (1 soat 35 min + 25 min) = ?', solution: 'Qavs ichida = 2 soat; 4 soat - 2 soat = 2 soat.' },
      { title: 'Taqqoslash', problem: '2 soat 10 min va 125 minutning qaysi katta?', solution: '2 soat 10 min = 130 min > 125 min.' },
    ],
    estMinutes: 7,
    generateQuestions: () => ({
      practice: [
        { text: '3 soat - (40 min + 20 min) = ?', correct: '2 soat', distractors: ['2 soat 20 min', '1 soat 40 min', '3 soat'], explanation: '40+20 = 60 min = 1 soat; 3 - 1 = 2 soat.' },
        { text: '1 soat 25 min ... 80 min taqqoslang:', correct: '>', distractors: ['<', '=', '+'], explanation: '85 min > 80 min.' },
        { text: '2 soat 10 min + 50 min - 30 min = ?', correct: '2 soat 30 min', distractors: ['2 soat 10 min', '3 soat', '1 soat 30 min'], explanation: '3 soat - 30 min = 2 soat 30 min.' },
      ],
      test: [
        { text: '4 soat - (1 soat 20 min + 40 min) = ?', correct: '2 soat', distractors: ['2 soat 20 min', '3 soat', '1 soat 40 min'], explanation: '1:20 + 0:40 = 2 soat; 4 - 2 = 2 soat.' },
        { text: '5 soat - (2 soat 15 min + 45 min) = ?', correct: '2 soat', distractors: ['3 soat', '2 soat 30 min', '1 soat 45 min'], explanation: '2:15 + 0:45 = 3 soat; 5 - 3 = 2 soat.' },
        { text: '1 soat 40 min + 50 min - 30 min = ?', correct: '2 soat', distractors: ['2 soat 20 min', '1 soat 50 min', '2 soat 10 min'], explanation: '2 soat 30 min - 30 min = 2 soat.' },
        { text: '3 soat 20 min - 1 soat 50 min + 30 min = ?', correct: '2 soat', distractors: ['1 soat 30 min', '2 soat 20 min', '2 soat 10 min'], explanation: '1 soat 30 min + 30 min = 2 soat.' },
        { text: '2 soat 5 min ... 125 min taqqoslang:', correct: '=', distractors: ['>', '<', '+'], explanation: '120 + 5 = 125 min.' },
        { text: '1 soat 50 min ... 105 min taqqoslang:', correct: '>', distractors: ['<', '=', '-'], explanation: '110 min > 105 min.' },
        { text: '3 soat 10 min ... 195 min taqqoslang:', correct: '<', distractors: ['>', '=', '+'], explanation: '190 min < 195 min.' },
        { text: '2 soat + 45 min + 15 min = ?', correct: '3 soat', distractors: ['2 soat 50 min', '3 soat 10 min', '2 soat 60 min'], explanation: '45 + 15 = 60 min = 1 soat -> 3 soat.' },
        { text: '(2 soat 30 min + 30 min) - 45 min = ?', correct: '2 soat 15 min', distractors: ['2 soat 45 min', '1 soat 45 min', '2 soat 35 min'], explanation: '3 soat - 45 min = 2 soat 15 min.' },
        { text: '6 soat - (3 soat - 30 min) = ?', correct: '3 soat 30 min', distractors: ['2 soat 30 min', '3 soat', '4 soat 30 min'], explanation: '6 soat - 2 soat 30 min = 3 soat 30 min.' },
        { text: '1 soat 20 min + 1 soat 20 min + 20 min = ?', correct: '3 soat', distractors: ['2 soat 60 min', '2 soat 40 min', '3 soat 20 min'], explanation: '80 + 80 + 20 = 180 min = 3 soat.' },
        { text: '4 soat 10 min - 2 soat 40 min = ?', correct: '1 soat 30 min', distractors: ['2 soat 30 min', '1 soat 50 min', '2 soat 10 min'], explanation: '3 soat 70 min - 2 soat 40 min = 1 soat 30 min.' },
        { text: 'Qaysi vaqt eng uzun: 1 soat 45 min, 110 min, 1 soat 55 min?', correct: '1 soat 55 min', distractors: ['1 soat 45 min', '110 min', 'Teng'], explanation: '115 min > 110 min > 105 min.' },
        { text: 'Qaysi vaqt eng qisqa: 2 soat 10 min, 125 min, 2 soat 5 min?', correct: '2 soat 5 min', distractors: ['2 soat 10 min', '125 min', 'Hammasi teng'], explanation: '125 min va 2 soat 5 min teng (125 min), 2:10 esa 130 min. Eng qisqa 125 min (2 soat 5 min).' },
        { text: '70 min + 50 min + 60 min necha soat?', correct: '3 soat', distractors: ['2 soat', '180 soat', '4 soat'], explanation: '180 min = 3 soat.' },
        { text: '2 soat 45 min + ... = 4 soat. Tushib qolgan vaqtni toping:', correct: '1 soat 15 min', distractors: ['1 soat 45 min', '2 soat 15 min', '1 soat 25 min'], explanation: '4:00 - 2:45 = 1 soat 15 min.' },
        { text: '3 soat - ... = 1 soat 40 min. Tushib qolgan vaqtni toping:', correct: '1 soat 20 min', distractors: ['2 soat 20 min', '1 soat 40 min', '2 soat 40 min'], explanation: '3:00 - 1:40 = 1 soat 20 min.' },
        { text: '... + 45 min = 2 soat 15 min. Tushib qolgan vaqtni toping:', correct: '1 soat 30 min', distractors: ['1 soat 45 min', '2 soat 30 min', '1 soat 15 min'], explanation: '2:15 - 0:45 = 1:75 - 0:45 = 1 soat 30 min.' },
        { text: '1 soat 10 min + 2 soat 50 min - 1 soat = ?', correct: '3 soat', distractors: ['4 soat', '2 soat 50 min', '3 soat 10 min'], explanation: '4 soat - 1 soat = 3 soat.' },
        { text: '90 min + 90 min - 1 soat = ? (soatda)', correct: '2 soat', distractors: ['3 soat', '1 soat 30 min', '2 soat 30 min'], explanation: '180 min (3 soat) - 1 soat = 2 soat.' },
      ],
    }),
  },

  // 34 (75-dars)
  {
    order: 34,
    bookNumber: 75,
    title: 'Mavzu bo‘yicha yakuniy dars (2-bo‘lim: uzunlik, amallar, vaqt)',
    emoji: '🎓',
    shortDescBody: '2-bo‘lim yakuni: uzunlik birliklari, perimetr, tenglamalar va vaqt hisoblash',
    intro: 'Ikkinchi bo‘limni ham yakunlayapsiz! Bu darsda metr-millimetr, perimetr, tenglama, teskari operatsiyalar va soat-minutlar bo‘yicha barcha ko‘nikmalarni tekshiramiz.',
    keyPoints: [
      'Uzunlik: 1 m = 10 dm = 100 sm = 1000 mm.',
      'Perimetr: ko‘pburchakning barcha tomonlari yig‘indisi.',
      'Vaqt: 1 soat = 60 minut; tenglama va teskari amallarni tekshirish.',
    ],
    miniExample: {
      emojis: '🎓 1 m = 100 sm | 1 soat = 60 min | x + 50 = 200',
      text: 'Uzunlik, perimetr, tenglama va vaqt — barchasini bitta testda mustahkamlaymiz!',
    },
    textExplanation: '### 2-bo‘lim umumlashtirish\nSiz uzunlikni o‘lchash, perimetr hisoblash, tenglama yechish va soat-minutlar ustida amallarni bajara olasiz. Testda diqqatli bo‘ling!',
    examples: [
      { title: 'Uzunlik va perimetr', problem: 'Tomoni 2 dm kvadrat perimetri necha sm?', solution: '2 dm = 20 sm; P = 20 × 4 = 80 sm.' },
      { title: 'Tenglama va vaqt', problem: 'x - 45 min = 1 soat 15 min bo‘lsa x = ?', solution: 'x = 1:15 + 0:45 = 2 soat.' },
    ],
    estMinutes: 8,
    generateQuestions: () => ({
      practice: [
        { text: '2 m 40 sm necha sm?', correct: '240 sm', distractors: ['204 sm', '24 sm', '420 sm'], explanation: '200 + 40 = 240 sm.' },
        { text: 'Tomoni 7 sm kvadrat perimetri necha sm?', correct: '28 sm', distractors: ['14 sm', '49 sm', '21 sm'], explanation: '7 × 4 = 28 sm.' },
        { text: '1 soat 30 min + 45 min = ?', correct: '2 soat 15 min', distractors: ['1 soat 75 min', '2 soat 25 min', '2 soat'], explanation: '90 + 45 = 135 min = 2 soat 15 min.' },
      ],
      test: [
        { text: '3 m 5 sm necha sm?', correct: '305 sm', distractors: ['350 sm', '35 sm', '503 sm'], explanation: '300 + 5 = 305 sm.' },
        { text: '5 dm 6 sm necha mm?', correct: '560 mm', distractors: ['56 mm', '506 mm', '650 mm'], explanation: '56 sm = 560 mm.' },
        { text: '4 m - 1 m 60 sm = ?', correct: '2 m 40 sm', distractors: ['3 m 40 sm', '2 m 60 sm', '3 m 60 sm'], explanation: '400 - 160 = 240 sm = 2 m 40 sm.' },
        { text: 'Tomonlari 6 sm, 8 sm, 10 sm bo‘lgan uchburchak perimetri:', correct: '24 sm', distractors: ['14 sm', '22 sm', '26 sm'], explanation: '6 + 8 + 10 = 24 sm.' },
        { text: 'Bo‘yi 9 sm, eni 4 sm to‘g‘ri to‘rtburchak perimetri:', correct: '26 sm', distractors: ['13 sm', '36 sm', '22 sm'], explanation: '9 + 4 + 9 + 4 = 26 sm.' },
        { text: 'Kvadratning perimetri 32 sm. Uning bitta tomoni necha sm?', correct: '8 sm', distractors: ['4 sm', '16 sm', '6 sm'], explanation: '32 / 4 = 8 sm.' },
        { text: 'x + 170 = 400 tenglamani yeching:', correct: '230', distractors: ['570', '330', '270'], explanation: 'x = 400 - 170 = 230.' },
        { text: 'x - 140 = 260 tenglamani yeching:', correct: '400', distractors: ['120', '300', '500'], explanation: 'x = 260 + 140 = 400.' },
        { text: '600 - x = 225 tenglamani yeching:', correct: '375', distractors: ['475', '385', '825'], explanation: 'x = 600 - 225 = 375.' },
        { text: 'Son o‘yladim, 80 qo‘shib 30 ayirdim — 150 chiqdi. Qaysi son?', correct: '100', distractors: ['200', '40', '120'], explanation: '150 + 30 - 80 = 100.' },
        { text: '«- 250» operatsiyasiga teskari operatsiya qaysi?', correct: '+ 250', distractors: ['- 250', '+ 50', '× 250'], explanation: 'Ayirishga teskari qo‘shish.' },
        { text: '1 soat 50 min necha minut?', correct: '110 minut', distractors: ['150 minut', '100 minut', '90 minut'], explanation: '60 + 50 = 110 minut.' },
        { text: '140 minut necha soat va necha minut?', correct: '2 soat 20 min', distractors: ['2 soat 40 min', '1 soat 40 min', '2 soat 10 min'], explanation: '120 + 20 = 140 min.' },
        { text: '2 soat 35 min + 1 soat 45 min = ?', correct: '4 soat 20 min', distractors: ['3 soat 80 min', '4 soat 10 min', '3 soat 20 min'], explanation: '35+45=80 min = 1 soat 20 min -> 4 soat 20 min.' },
        { text: '5 soat 10 min - 2 soat 30 min = ?', correct: '2 soat 40 min', distractors: ['3 soat 20 min', '2 soat 20 min', '3 soat 40 min'], explanation: '4 soat 70 min - 2 soat 30 min = 2 soat 40 min.' },
        { text: 'Poyezd 08:40 da chiqib, 2 soat 35 min yurdi. Qachon yetib bordi?', correct: '11:15', distractors: ['10:75', '11:05', '10:15'], explanation: '08:40 + 2:35 = 11:15.' },
        { text: '3 dm 4 sm + 26 sm necha detsimetr?', correct: '6 dm', distractors: ['60 dm', '5 dm', '7 dm'], explanation: '34 + 26 = 60 sm = 6 dm.' },
        { text: '450 + ... = 700 - 50 tenglikni yeching:', correct: '200', distractors: ['250', '300', '150'], explanation: '650 - 450 = 200.' },
        { text: 'Siniq chiziq 4 ta 5 sm li bo‘g‘indan iborat. Uzunligi necha dm?', correct: '2 dm', distractors: ['20 dm', '1 dm', '4 dm'], explanation: '4 × 5 = 20 sm = 2 dm.' },
        { text: '4 soat - (1 soat 15 min + 45 min) = ?', correct: '2 soat', distractors: ['2 soat 30 min', '3 soat', '1 soat'], explanation: '1:15 + 0:45 = 2 soat; 4 - 2 = 2 soat.' },
      ],
    }),
  },

  // 35 (76-dars)
  {
    order: 35,
    bookNumber: 76,
    title: 'Mantiqiy masalalar (boshqotirmalar, blits so‘rov, tarozi, qum soati)',
    emoji: '🧩',
    shortDescBody: 'Qum soati, tarozi toshlari, sonli boshqotirmalar, ketma-ketliklar va blits savollar',
    intro: 'Eng qiziqarli dars — mantiqiy boshqotirmalar! Qum soatlari yordamida vaqt o‘lchash, tarozida toshlarni muvozanatlash va tezkor blits savollar bilan aqlingizni charxlang!',
    keyPoints: [
      'Qum soati masalalarida ikkita soatni baravar ag‘darib, farqidan foydalanamiz (masalan: 5 - 3 = 2 min).',
      'Tarozi muvozanatda bo‘lishi uchun chap va o‘ng pallasidagi og‘irliklar teng bo‘lishi shart.',
      'Ketma-ketlikda qo‘shni sonlar orasidagi qonuniyatni topamiz.',
    ],
    miniExample: {
      emojis: '⏳ 5 min va 3 min -> 2 min o‘lchash!',
      text: '5 va 3 minutlik qum soatlarini bir vaqtda ag‘daring: 3 min tugaganda 5 minlikda roppa-rosa 2 min qoladi!',
    },
    textExplanation: '### Mantiq sirlari\n1) Qum soati: ikki soat farqini (5 - 3 = 2) yoki yig‘indisini (3 + 5 = 8) o‘lchash.\n2) Tarozi: bir pallaga yuk, ikkinchi pallaga toshlarni qo‘yib tenglashtirish (ba’zan yuk yoniga ham tosh qo‘yiladi!).\n3) Blits: tez va hushyor o‘ylab javob berish.',
    examples: [
      { title: 'Qum soati boshqotirmasi', problem: '3 min va 5 min qum soatlari bilan 2 minutni qanday o‘lchaymiz?', solution: 'Ikkalasini baravar ag‘daramiz. 3 minutlik tugaganda, 5 minutlikda qolgan qum roppa-rosa 2 minutni ko‘rsatadi!' },
      { title: 'Tarozi masalasi', problem: 'Chap pallada 5 kg olma va 2 kg tosh, o‘ng pallada qanday tosh bo‘lsa tenglashadi?', solution: '5 + 2 = 7 kg.' },
    ],
    estMinutes: 8,
    generateQuestions: () => ({
      practice: [
        { text: '3 min va 5 min qum soatlari birga ag‘darildi. 3 minutlik tugaganda 5 minutlikda necha minut qum qoladi?', correct: '2 minut', distractors: ['3 minut', '1 minut', '4 minut'], explanation: '5 - 3 = 2 minut.' },
        { text: 'Tarozining chap pallasida 10 kg qovun, o‘ngida 4 kg tosh bor. Muvozanat uchun o‘ngga yana necha kg tosh qo‘yish kerak?', correct: '6 kg', distractors: ['14 kg', '4 kg', '5 kg'], explanation: '10 - 4 = 6 kg.' },
        { text: 'Ketma-ketlikni davom ettiring: 2, 5, 8, 11, ...', correct: '14', distractors: ['13', '15', '12'], explanation: 'Har safar +3 qo‘shilmoqda: 11 + 3 = 14.' },
      ],
      test: [
        { text: '3 min va 5 min qum soatlari baravar ag‘darildi. 3 min tugaganda 5 minlikda necha minut qoladi?', correct: '2 minut', distractors: ['1 minut', '3 minut', '4 minut'], explanation: '5 - 3 = 2 minut.' },
        { text: '4 min va 7 min qum soatlari bilan bir marta ag‘darish farqidan necha minut o‘lchash mumkin?', correct: '3 minut', distractors: ['2 minut', '1 minut', '5 minut'], explanation: '7 - 4 = 3 minut.' },
        { text: '5 min va 8 min qum soatlari ketma-ket ishlatilsa, jami necha minut o‘lchanadi?', correct: '13 minut', distractors: ['3 minut', '12 minut', '15 minut'], explanation: '5 + 8 = 13 minut.' },
        { text: 'Tarozining chap pallasida 8 kg olma, o‘ngida 3 kg va ... kg tosh bor. Muvozanat uchun bo‘sh tosh necha kg?', correct: '5 kg', distractors: ['11 kg', '4 kg', '6 kg'], explanation: '8 - 3 = 5 kg.' },
        { text: 'Chap pallada 2 ta bir xil qovun, o‘ng pallada 10 kg tosh turibdi. Bitta qovun necha kg?', correct: '5 kg', distractors: ['20 kg', '8 kg', '4 kg'], explanation: '5 + 5 = 10 kg.' },
        { text: 'Chap pallada 3 kg tosh va 1 ta tarvuz, o‘ng pallada 12 kg tosh bo‘lib tarozi tenglashdi. Tarvuz necha kg?', correct: '9 kg', distractors: ['15 kg', '8 kg', '6 kg'], explanation: '12 - 3 = 9 kg.' },
        { text: 'Ketma-ketlikda keyingi sonni toping: 10, 20, 30, 50, 80, ...', correct: '130', distractors: ['100', '110', '120'], explanation: 'Har bir keyingi son oldingi ikkitasining yig‘indisi: 50 + 80 = 130.' },
        { text: 'Ketma-ketlikni davom ettiring: 100, 95, 85, 70, ...', correct: '50', distractors: ['55', '60', '45'], explanation: '-5, -10, -15, keyin -20: 70 - 20 = 50.' },
        { text: 'Boshqotirma: Uchburchak + Uchburchak = 16, Uchburchak + Doira = 13. Doira nechaga teng?', correct: '5', distractors: ['8', '3', '6'], explanation: 'Uchburchak = 8; 8 + Doira = 13 -> Doira = 5.' },
        { text: 'Boshqotirma: Kvadrat + 15 = 40, Yulduz - Kvadrat = 10. Yulduz nechaga teng?', correct: '35', distractors: ['25', '15', '45'], explanation: 'Kvadrat = 25; Yulduz = 25 + 10 = 35.' },
        { text: 'Blits: 2 ta mushukning nechta panjasi bor?', correct: '8 ta', distractors: ['4 ta', '6 ta', '10 ta'], explanation: 'Har mushukda 4 tadan: 4 + 4 = 8 ta.' },
        { text: 'Blits: 1 kg temir og‘irmi yoki 1 kg paxtami?', correct: 'Ikkalasi teng', distractors: ['1 kg temir og‘ir', '1 kg paxta og‘ir', 'Bilish qiyin'], explanation: 'Ikkalasi ham roppa-rosa 1 kg.' },
        { text: 'Blits: Stolning 4 ta burchagi bor. Bitta burchagini kesib tashlasak, nechta burchak qoladi?', correct: '5 ta', distractors: ['3 ta', '4 ta', '2 ta'], explanation: '1 ta burchak o‘rnida 2 ta yangi burchak hosil bo‘ladi: 3 + 2 = 5 ta.' },
        { text: 'Blits: Alining 3 ta opasi bor. Har bir opasining 1 tadan ukasi bor. Oilada nechta bola bor?', correct: '4 ta', distractors: ['6 ta', '3 ta', '7 ta'], explanation: '3 ta opa + 1 ta uka (Ali) = 4 ta bola.' },
        { text: 'Yugurish musobaqasida Jasur 2-o‘rindagi boladan o‘zib ketdi. Jasur nechanchi o‘ringa o‘tdi?', correct: '2-o‘ringa', distractors: ['1-o‘ringa', '3-o‘ringa', '4-o‘ringa'], explanation: '2-o‘rindagidan o‘zib ketsangiz, uning o‘rniga (2-o‘ringa) o‘tasiz!' },
        { text: 'Qatorda Madina chapdan 4-chi, o‘ngdan ham 4-chi. Qatorda nechta bola bor?', correct: '7 ta', distractors: ['8 ta', '6 ta', '9 ta'], explanation: '3 ta chapda + Madina + 3 ta o‘ngda = 7 ta.' },
        { text: '5 ta sham yonib turgan edi, 2 tasi o‘chirildi. Oxirida nechta sham qoldi?', correct: '2 ta', distractors: ['3 ta', '5 ta', '0 ta'], explanation: 'Yonib turgan 3 tasi erib tugaydi, o‘chirilgan 2 tasi qoladi!' },
        { text: 'Ikki xonali eng katta son bilan uch xonali eng kichik son yig‘indisi:', correct: '199', distractors: ['109', '189', '200'], explanation: '99 + 100 = 199.' },
        { text: '3 ta do‘st uchrashganda har biri bir-biri bilan qo‘l berib ko‘rishdi. Jami nechta qo‘l siqish bo‘ldi?', correct: '3 marta', distractors: ['6 marta', '2 marta', '4 marta'], explanation: 'A-B, A-C, B-C — jami 3 marta.' },
        { text: 'Qaysi so‘z sonlar qatoriga mos keladi: 100, 200, 300, ... , 500?', correct: '400', distractors: ['350', '450', '600'], explanation: '100 tadan ortuvchi qator: 400.' },
      ],
    }),
  },
];

function main() {
  const outDir = path.resolve(process.cwd(), 'seed/math/grade2/part2');
  fs.mkdirSync(outDir, { recursive: true });

  // Clean existing unit files to stay idempotent
  for (const existing of fs.readdirSync(outDir)) {
    if (existing.endsWith('.json')) {
      fs.unlinkSync(path.join(outDir, existing));
    }
  }

  let totalTestQuestions = 0;
  let totalPracticeQuestions = 0;
  let totalMinutes = 0;
  let totalXP = 0;

  for (const spec of TOPICS) {
    const { practice, test } = spec.generateQuestions();

    if (practice.length !== 3) {
      throw new Error(`Topic ${spec.order} must have 3 practice questions, got ${practice.length}`);
    }
    if (test.length !== 20) {
      throw new Error(`Topic ${spec.order} must have 20 test questions, got ${test.length}`);
    }

    // Check uniqueness of question texts inside unit
    const seenTexts = new Set<string>();
    for (const q of test) {
      if (seenTexts.has(q.text)) {
        throw new Error(`Duplicate question in Topic ${spec.order}: ${q.text}`);
      }
      seenTexts.add(q.text);
    }

    const practiceIndices = [0, 1, 2];
    const builtPractice: QuestionSeed[] = practice.map((q, idx) =>
      buildQuestion(q.text, q.correct, q.distractors, q.explanation, practiceIndices[idx])
    );

    const testIndices = balancedTargetIndices(spec.order * 97 + spec.bookNumber);
    const builtTest: QuestionSeed[] = test.map((q, idx) =>
      buildQuestion(q.text, q.correct, q.distractors, q.explanation, testIndices[idx])
    );

    const unit: UnitSeed = {
      order: spec.order,
      bookNumber: spec.bookNumber,
      unitType: 'LESSON',
      title: spec.title,
      emoji: spec.emoji,
      shortDesc: `Darslik: ${spec.bookNumber}-dars · ${spec.shortDescBody}`,
      intro: spec.intro,
      keyPoints: spec.keyPoints,
      miniExample: spec.miniExample,
      textExplanation: spec.textExplanation,
      examples: spec.examples,
      xpReward: 90,
      coinReward: 10,
      estMinutes: spec.estMinutes,
      practice: builtPractice,
      test: builtTest,
    };

    const pad = spec.order < 10 ? `0${spec.order}` : `${spec.order}`;
    fs.writeFileSync(path.join(outDir, `unit-${pad}.json`), JSON.stringify(unit, null, 2), 'utf-8');

    totalTestQuestions += builtTest.length;
    totalPracticeQuestions += builtPractice.length;
    totalMinutes += unit.estMinutes;
    totalXP += unit.xpReward;
  }

  console.log(`✅ Grade 2 Part 2 seed generated in ${outDir}`);
  console.log(`   - Topics: ${TOPICS.length}`);
  console.log(`   - Test questions: ${totalTestQuestions}`);
  console.log(`   - Practice questions: ${totalPracticeQuestions}`);
  console.log(`   - Total estMinutes: ${totalMinutes} daqiqa`);
  console.log(`   - Total XP: ${totalXP} XP`);
}

main();
