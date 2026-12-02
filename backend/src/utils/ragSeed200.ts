export interface SeedKnowledgeItem {
  id: string;
  title: string;
  category: 'RULE' | 'FORMULA' | 'QA' | 'SOLUTION' | 'EXPLANATION' | 'MISTAKE' | 'IMAGE_EXAMPLE';
  topic: string;
  grade?: number;
  language: 'uz' | 'ru' | 'en';
  tags: string[];
  questionVariants?: string[];
  correctAnswer?: string;
  content: string;
}

const CORE_RULES: SeedKnowledgeItem[] = [
  {
    id: 'seed-rule-1',
    title: 'Kvadrat tenglama ildizlari (Diskriminant va Viyet)',
    category: 'FORMULA',
    topic: 'Tenglamalar',
    grade: 8,
    language: 'uz',
    tags: ['kvadrat tenglama', 'diskriminant', 'viyet', 'ildiz'],
    questionVariants: ['Kvadrat tenglama qanday yechiladi?', 'Diskriminant formulasi nima?'],
    correctAnswer: 'D = b² - 4ac; x1,2 = (-b ± √D) / (2a)',
    content: 'ax² + bx + c = 0 tenglamada Diskriminant $$D = b^2 - 4ac$$. Agar D > 0 bo‘lsa, ikkita haqiqiy ildiz: $$x_{1,2} = \\frac{-b \\pm \\sqrt{D}}{2a}$$. Agar D = 0 bo‘lsa, bitta ildiz: $$x = -\\frac{b}{2a}$$. Viyet teoremasi (a=1): $$x_1 + x_2 = -b$$, $$x_1 \\cdot x_2 = c$$.',
  },
  {
    id: 'seed-rule-2',
    title: 'Pifagor teoremasi',
    category: 'RULE',
    topic: 'Geometriya',
    grade: 7,
    language: 'uz',
    tags: ['pifagor', 'uchburchak', 'gipotenuza', 'katet'],
    questionVariants: ['Pifagor teoremasi nima?', 'To‘g‘ri burchakli uchburchak gipotenuzasi qanday topiladi?'],
    correctAnswer: 'c² = a² + b²',
    content: 'To‘g‘ri burchakli uchburchakda gipotenuzaning kvadrati katetlar kvadratlari yig‘indisiga teng: $$c^2 = a^2 + b^2$$. Gipotenuzani topish: $$c = \\sqrt{a^2 + b^2}$$. Katet: $$a = \\sqrt{c^2 - b^2}$$. Pifagor uchliklari: (3,4,5), (5,12,13), (8,15,17).',
  },
  {
    id: 'seed-rule-3',
    title: 'Kasrlarni qo‘shish va ayirish qoidasi',
    category: 'RULE',
    topic: 'Kasrlar',
    grade: 5,
    language: 'uz',
    tags: ['kasr', 'ekuk', 'maxraj', 'surat'],
    questionVariants: ['Kasrlarni qanday qo‘shiladi?', 'Har xil maxrajli kasr qanday ayriladi?'],
    correctAnswer: 'a/b + c/d = (ad + bc) / bd',
    content: 'Maxrajlari har xil kasrlarni qo‘shish yoki ayirish uchun avval umumiy maxraj (EKUK) topiladi. So‘ngra suratlar qo‘shiladi yoki ayriladi, maxraj o‘zgarmaydi: $$\\frac{a}{b} \\pm \\frac{c}{d} = \\frac{ad \\pm bc}{bd}$$.',
  },
  {
    id: 'seed-rule-4',
    title: 'Kasrlarni ko‘paytirish va bo‘lish',
    category: 'FORMULA',
    topic: 'Kasrlar',
    grade: 5,
    language: 'uz',
    tags: ['kasr ko‘paytirish', 'kasr bo‘lish', 'teskari kasr'],
    questionVariants: ['Kasrni kasrga qanday bo‘linadi?', 'Kasrlar qanday ko‘paytiriladi?'],
    correctAnswer: '(a/b) ÷ (c/d) = (a/b) × (d/c)',
    content: 'Kasrlarni ko‘paytirishda surat suratga, maxraj maxrajga ko‘paytiriladi: $$\\frac{a}{b} \\cdot \\frac{c}{d} = \\frac{ac}{bd}$$. Bo‘lishda ikkinchi kasr teskarisiga aylantirilib ko‘paytiriladi: $$\\frac{a}{b} : \\frac{c}{d} = \\frac{ad}{bc}$$.',
  },
  {
    id: 'seed-rule-5',
    title: 'Sonning foizini topish formulasi',
    category: 'FORMULA',
    topic: 'Foizlar',
    grade: 6,
    language: 'uz',
    tags: ['foiz', 'chegirma', 'nisbat'],
    questionVariants: ['Sonning p foizi qanday topiladi?', 'Foiz hisoblash formulasi'],
    correctAnswer: 'N × p / 100',
    content: 'Berilgan A sonining p% ini topish uchun sonni p ga ko‘paytirib 100 ga bo‘lamiz: $$A \\cdot \\frac{p}{100}$$. Masalan, 200 ning 15% i: $$200 \\cdot \\frac{15}{100} = 30$$.',
  },
  {
    id: 'seed-rule-6',
    title: 'Chiziqli funksiya va qiyalik (SAT Slope)',
    category: 'FORMULA',
    topic: 'SAT mavzulari',
    grade: 9,
    language: 'uz',
    tags: ['sat', 'slope', 'qiyalik', 'chiziqli funksiya'],
    questionVariants: ['Chiziqli funksiya qiyaligi qanday topiladi?', 'Slope formula nima?'],
    correctAnswer: 'm = (y2 - y1) / (x2 - x1)',
    content: '$$y = mx + b$$ ko‘rinishidagi to‘g‘ri chiziqda $$m$$ — qiyalik (slope), $$b$$ — Oy o‘qi bilan kesishish nuqtasi. Ikki nuqta orqali qiyalik: $$m = \\frac{y_2 - y_1}{x_2 - x_1}$$. Parallel chiziqlarda $$m_1 = m_2$$, perpendikulyarda $$m_1 \\cdot m_2 = -1$$.',
  },
  {
    id: 'seed-rule-7',
    title: 'Mental arifmetika: 11 ga tez ko‘paytirish',
    category: 'EXPLANATION',
    topic: 'Mental arifmetika',
    grade: 4,
    language: 'uz',
    tags: ['mental', 'tez hisoblash', '11 ga ko‘paytirish'],
    questionVariants: ['Ikki xonali sonni 11 ga qanday tez ko‘paytiramiz?'],
    correctAnswer: 'Raqamlar yig‘indisini o‘rtaga yozish',
    content: 'Ikki xonali $$\\overline{ab}$$ sonini 11 ga ko‘paytirish uchun a va b raqamlari yig‘indisini ularning o‘rtasiga yozing. Masalan: 43 × 11 -> 4 (4+3=7) 3 = 473. Agar yig‘indi ≥ 10 bo‘lsa, o‘nlik chap raqamga qo‘shiladi: 78 × 11 -> 7(15)8 -> 858.',
  },
  {
    id: 'seed-rule-8',
    title: 'Qisqa ko‘paytirish formulalari',
    category: 'FORMULA',
    topic: 'Algebra',
    grade: 7,
    language: 'uz',
    tags: ['qisqa ko‘paytirish', 'kvadratlar ayirmasi', 'yig‘indi kvadrati'],
    questionVariants: ['Qisqa ko‘paytirish formulalarini yozing', '(a+b)² nimaga teng?'],
    correctAnswer: '(a±b)² = a² ± 2ab + b²; a²-b² = (a-b)(a+b)',
    content: '1) $$(a + b)^2 = a^2 + 2ab + b^2$$\n2) $$(a - b)^2 = a^2 - 2ab + b^2$$\n3) $$a^2 - b^2 = (a - b)(a + b)$$\n4) $$(a + b)^3 = a^3 + 3a^2b + 3ab^2 + b^3$$.',
  },
  {
    id: 'seed-rule-9',
    title: 'Doira yuzi va aylana uzunligi',
    category: 'FORMULA',
    topic: 'Geometriya',
    grade: 6,
    language: 'uz',
    tags: ['doira', 'aylana', 'radius', 'diametr', 'pi'],
    questionVariants: ['Doira yuzi qanday topiladi?', 'Aylana uzunligi formulasi'],
    correctAnswer: 'S = πr², C = 2πr',
    content: 'Radiusi $$r$$ bo‘lgan aylana uzunligi $$C = 2\\pi r = \\pi d$$, doira yuzi esa $$S = \\pi r^2$$ (bu yerda $$\\pi \\approx 3.14$$).',
  },
  {
    id: 'seed-rule-10',
    title: 'Keng tarqalgan xato: (a + b)² ≠ a² + b²',
    category: 'MISTAKE',
    topic: 'Algebra',
    grade: 7,
    language: 'uz',
    tags: ['xato', 'kvadrat', 'ikkilangan ko‘paytma'],
    questionVariants: ['Nima uchun (a+b)² = a² + b² xato?'],
    correctAnswer: '(a + b)² = a² + 2ab + b²',
    content: 'O‘quvchilar ko‘pincha o‘rtadagi $$2ab$$ hadni unutishadi! Masalan: $$(3 + 4)^2 = 49$$, lekin $$3^2 + 4^2 = 25$$. To‘g‘ri shakl har doim $$2ab$$ ni o‘z ichiga oladi.',
  },
];

export function buildSeedKnowledge200(): SeedKnowledgeItem[] {
  const items: SeedKnowledgeItem[] = [...CORE_RULES];

  // 1. Arifmetika: ko'paytirish, bo'lish, qoldiq, bo'linish (35 items)
  for (let i = 1; i <= 35; i++) {
    const a = 12 + i * 3;
    const b = 4 + (i % 9);
    const prod = a * b;
    items.push({
      id: `seed-arith-${i}`,
      title: `Arifmetik hisob #${i}: ${a} × ${b} va bo‘lish`,
      category: 'QA',
      topic: 'Arifmetika',
      grade: (i % 4) + 2,
      language: 'uz',
      tags: ['arifmetika', 'ko‘paytirish', 'bo‘lish', 'hisoblash'],
      questionVariants: [`${a} × ${b} nechchi bo‘ladi?`, `${a} ni ${b} ga ko‘paytiring`],
      correctAnswer: `${prod}`,
      content: `1-qadam: ${a} ni o‘nlik va birliklarga ajratamiz: ${a - (a % 10)} + ${a % 10}.\n2-qadam: ${(a - (a % 10))} × ${b} = ${(a - (a % 10)) * b}, ${a % 10} × ${b} = ${(a % 10) * b}.\n3-qadam: Yig‘indi = ${prod}. Tekshirish: ${prod} ÷ ${b} = ${a}.`,
    });
  }

  // 2. Kasrlar: qo'shish, solishtirish, qisqartirish (30 items)
  for (let i = 1; i <= 30; i++) {
    const den1 = (i % 5) + 2;
    const den2 = den1 + 1;
    const num1 = 1;
    const num2 = 1;
    const topSum = num1 * den2 + num2 * den1;
    const bot = den1 * den2;
    items.push({
      id: `seed-frac-${i}`,
      title: `Kasrlar mashqi #${i}: ${num1}/${den1} + ${num2}/${den2}`,
      category: 'SOLUTION',
      topic: 'Kasrlar',
      grade: 5,
      language: 'uz',
      tags: ['kasr', 'umumiy maxraj', 'qo‘shish'],
      questionVariants: [`${num1}/${den1} + ${num2}/${den2} nechchi?`, `${num1}/${den1} ga ${num2}/${den2} ni qo‘shing`],
      correctAnswer: `${topSum}/${bot}`,
      content: `1-qadam: Umumiy maxraj = ${den1} × ${den2} = ${bot}.\n2-qadam: Suratlarni mos ko‘paytiramiz: $$\\frac{${den2}}{${bot}} + \\frac{${den1}}{${bot}}$$.\n3-qadam: Natija = $$\\frac{${topSum}}{${bot}}$$.`,
    });
  }

  // 3. Foizlar va chegirmalar (30 items)
  for (let i = 1; i <= 30; i++) {
    const base = 100 + i * 20;
    const pct = ((i % 9) + 1) * 5;
    const val = (base * pct) / 100;
    items.push({
      id: `seed-pct-${i}`,
      title: `Foiz masalasi #${i}: ${base} ning ${pct}% i`,
      category: 'QA',
      topic: 'Foizlar',
      grade: 6,
      language: 'uz',
      tags: ['foiz', 'proporsiya', 'chegirma'],
      questionVariants: [`${base} ning ${pct} foizi nechchi?`, `${base} sonidan ${pct}% toping`],
      correctAnswer: `${val}`,
      content: `Formula: $$\\text{Qiymat} = \\frac{${base} \\times ${pct}}{100} = ${val}$$. Agar bu chegirma bo‘lsa, yakuniy narx = ${base - val}.`,
    });
  }

  // 4. Chiziqli va kvadrat tenglamalar (30 items)
  for (let i = 1; i <= 30; i++) {
    const a = (i % 5) + 2;
    const x = (i % 8) + 2;
    const b = i + 3;
    const rhs = a * x + b;
    items.push({
      id: `seed-eq-${i}`,
      title: `Tenglama #${i}: ${a}x + ${b} = ${rhs}`,
      category: 'SOLUTION',
      topic: 'Tenglamalar',
      grade: 6 + (i % 3),
      language: 'uz',
      tags: ['tenglama', 'algebra', 'x ni topish'],
      questionVariants: [`${a}x + ${b} = ${rhs} tenglamani yeching`],
      correctAnswer: `x = ${x}`,
      content: `1-qadam: ${b} ni o‘ng tomonga ayirib o‘tkazamiz: $$${a}x = ${rhs} - ${b} = ${rhs - b}$$.\n2-qadam: Ikkala tomonni ${a} ga bo‘lamiz: $$x = \\frac{${rhs - b}}{${a}} = ${x}$$.`,
    });
  }

  // 5. Geometriya (25 items)
  for (let i = 1; i <= 25; i++) {
    const w = 3 + i;
    const h = 5 + (i % 7);
    const area = w * h;
    const perim = 2 * (w + h);
    items.push({
      id: `seed-geom-${i}`,
      title: `To‘g‘ri to‘rtburchak va uchburchak #${i}: a=${w}, b=${h}`,
      category: 'SOLUTION',
      topic: 'Geometriya',
      grade: 5 + (i % 4),
      language: 'uz',
      tags: ['geometriya', 'yuza', 'perimetr', 'uchburchak'],
      questionVariants: [`Tomonlari ${w} va ${h} bo‘lgan to‘rtburchak yuzi va perimetri`],
      correctAnswer: `S = ${area}, P = ${perim}`,
      content: `To‘g‘ri to‘rtburchak yuzi: $$S = a \\cdot b = ${w} \\cdot ${h} = ${area}$$. Perimetri: $$P = 2(a+b) = 2(${w}+${h}) = ${perim}$$. Shu o‘lchamdagi uchburchak yuzi esa $$S_{\\triangle} = \\frac{${area}}{2} = ${area / 2}$$.`,
    });
  }

  // 6. SAT & Algebra mavzulari (25 items)
  for (let i = 1; i <= 25; i++) {
    const m = (i % 6) + 2;
    const b = i + 1;
    const xVal = (i % 5) + 3;
    const yVal = m * xVal + b;
    items.push({
      id: `seed-sat-${i}`,
      title: `SAT Chiziqli funksiya #${i}: f(x) = ${m}x + ${b}`,
      category: 'QA',
      topic: 'SAT mavzulari',
      grade: 10,
      language: 'uz',
      tags: ['sat', 'funksiya', 'grafik', 'algebra'],
      questionVariants: [`f(x) = ${m}x + ${b} bo‘lsa f(${xVal}) nimaga teng?`],
      correctAnswer: `${yVal}`,
      content: `Funksiya formulasiga x = ${xVal} ni qo‘yamiz: $$f(${xVal}) = ${m}(${xVal}) + ${b} = ${m * xVal} + ${b} = ${yVal}$$. Bu to‘g‘ri chiziqning qiyaligi m = ${m}.`,
    });
  }

  // 7. Mental arifmetika sirlari (25 items)
  for (let i = 1; i <= 25; i++) {
    const n = 10 * (i % 8 + 1) + 5;
    const sq = n * n;
    const prefix = Math.floor(n / 10);
    items.push({
      id: `seed-mental-${i}`,
      title: `Mental sir #${i}: ${n}² ni bir soniyada topish`,
      category: 'EXPLANATION',
      topic: 'Mental arifmetika',
      grade: 4,
      language: 'uz',
      tags: ['mental arifmetika', 'kvadrat', 'tezkor usul'],
      questionVariants: [`${n} ning kvadrati tez qanday topiladi?`, `${n} × ${n}`],
      correctAnswer: `${sq}`,
      content: `5 bilan tugaydigan sonni kvadratga oshirish: o‘nlik raqami ${prefix} ni o‘zidan 1 katta son (${prefix + 1}) ga ko‘paytiring -> ${prefix * (prefix + 1)}, va oxiriga 25 yozing -> ${sq}!`,
    });
  }

  return items;
}
