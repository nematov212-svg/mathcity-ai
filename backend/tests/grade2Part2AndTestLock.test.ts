import request from 'supertest';
import jwt from 'jsonwebtoken';
import fs from 'fs';
import path from 'path';
import { app } from '../src/app.js';
import { repository } from '../src/utils/repository.js';
import { config } from '../src/config/env.js';
import { grade2Part2Lessons } from '../src/utils/grade2Curriculum.js';

describe('2-sinf Matematika 2-qism, Progress, XP & Test Save/Resume Suite', () => {
  const userAId = `test_g2p2_a_${Date.now()}`;
  const userBId = `test_g2p2_b_${Date.now()}`;
  let tokenA: string;
  let tokenB: string;

  beforeAll(() => {
    repository.createUser({
      id: userAId,
      email: `${userAId}@mathcity.ai`,
      passwordHash: 'dummy_hash',
      role: 'STUDENT',
      displayName: 'Talaba A',
      username: `talabaa_${Date.now()}`,
      mode: 'KIDS',
      grade: 2,
      coinBalance: 0,
      totalXP: 0,
      completedLessons: [],
      completedSections: [],
      solvedQuestions: [],
      rewardedQuestionIds: [],
      unlockedAchievements: [],
      subscription: {
        status: 'FREE_TRIAL_ACTIVE',
        planName: 'Free Trial',
        priceMonthlyUzs: 0,
      },
    } as any);

    repository.createUser({
      id: userBId,
      email: `${userBId}@mathcity.ai`,
      passwordHash: 'dummy_hash',
      role: 'STUDENT',
      displayName: 'Talaba B',
      username: `talabab_${Date.now()}`,
      mode: 'KIDS',
      grade: 2,
      coinBalance: 0,
      totalXP: 0,
      completedLessons: [],
      completedSections: [],
      solvedQuestions: [],
      rewardedQuestionIds: [],
      unlockedAchievements: [],
      subscription: {
        status: 'FREE_TRIAL_ACTIVE',
        planName: 'Free Trial',
        priceMonthlyUzs: 0,
      },
    } as any);

    tokenA = jwt.sign({ userId: userAId, role: 'STUDENT' }, config.jwtSecret);
    tokenB = jwt.sign({ userId: userBId, role: 'STUDENT' }, config.jwtSecret);
  });

  it('1. Seed JSON files contain 35 units and 700 unique balanced test questions without raw LaTeX', () => {
    expect(grade2Part2Lessons.length).toBe(35);

    const seedDir = path.resolve(process.cwd(), 'seed/math/grade2/part2');
    const files = fs.readdirSync(seedDir).filter((f) => /^unit-\d+\.json$/.test(f)).sort();
    expect(files.length).toBe(35);

    let totalQuestions = 0;
    const seenPrompts = new Set<string>();
    const countsByLetter = [0, 0, 0, 0];

    for (let i = 0; i < files.length; i++) {
      const unit = JSON.parse(fs.readFileSync(path.join(seedDir, files[i]), 'utf-8'));
      expect(unit.bookNumber).toBe(42 + i);
      expect(unit.xpReward).toBe(90);
      expect(unit.coinReward).toBe(10);
      expect(unit.test.length).toBe(20);
      expect(unit.practice.length).toBe(3);

      expect(unit.textExplanation).not.toContain('\\dots');
      for (const q of unit.test) {
        totalQuestions++;
        expect(q.options.length).toBe(4);
        expect(new Set(q.options).size).toBe(4);
        expect(q.text).not.toContain('\\dots');
        expect(q.correctIndex).toBeGreaterThanOrEqual(0);
        expect(q.correctIndex).toBeLessThanOrEqual(3);
        countsByLetter[q.correctIndex]++;
        seenPrompts.add(q.text);
      }
    }

    expect(totalQuestions).toBe(700);
    expect(seenPrompts.size).toBe(700);
    // Equal A/B/C/D balance across 700 questions (each 175)
    expect(countsByLetter).toEqual([175, 175, 175, 175]);
  });

  it('2. GET /api/modules?grade=2 returns 1-qism (open), 2-qism (35/700/open), 3-qism & 4-qism (comingSoon)', async () => {
    const res = await request(app)
      .get('/api/modules?grade=2')
      .set('Authorization', `Bearer ${tokenA}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    const mods = res.body.data as any[];
    expect(mods.length).toBe(4);

    const p1 = mods.find((m) => m.id === 'module-g2-p1');
    const p2 = mods.find((m) => m.id === 'module-g2-p2');
    const p3 = mods.find((m) => m.id === 'module-g2-p3');
    const p4 = mods.find((m) => m.id === 'module-g2-p4');

    expect(p1.comingSoon).toBe(false);
    expect(p2.comingSoon).toBe(false);
    expect(p2.lessonCount).toBe(35);
    expect(p2.questionCount).toBe(700);
    expect(p2.totalMinutes).toBe(260);
    expect(p2.totalXp).toBe(3150);
    expect(p2.percent).toBe(0);
    expect(p2.earnedXp).toBe(0);

    expect(p3.comingSoon).toBe(true);
    expect(p3.lessonCount).toBe(0);
    expect(p4.comingSoon).toBe(true);
    expect(p4.lessonCount).toBe(0);
  });

  it('3. GET /api/modules/module-g2-p2/lessons has 35 topics numbered via orderIndex, book 42..76 in shortDesc, topic 1 unlocked', async () => {
    const res = await request(app)
      .get('/api/modules/module-g2-p2/lessons')
      .set('Authorization', `Bearer ${tokenA}`);

    expect(res.status).toBe(200);
    const lessons = res.body.data as any[];
    expect(lessons.length).toBe(35);

    expect(lessons[0].id).toBe('lesson-g2-p2-01');
    expect(lessons[0].title).toBe('Yuzlik. Yuzliklar bilan hisoblash');
    expect(lessons[0].bookNumber).toBeNull();
    expect(lessons[0].shortDesc).toContain('42-dars');
    expect(lessons[0].xpReward).toBe(90);
    expect(lessons[0].coinReward).toBe(10);
    expect(lessons[0].isLocked).toBe(false);

    expect(lessons[1].id).toBe('lesson-g2-p2-02');
    expect(lessons[1].isLocked).toBe(true);

    expect(lessons[34].id).toBe('lesson-g2-p2-35');
    expect(lessons[34].title).toContain('Mantiqiy masalalar');
    expect(lessons[34].shortDesc).toContain('76-dars');
    expect(lessons[34].isLocked).toBe(true);
  });

  it('4. Test save & resume restores saved answers, then submit computes bestPercent, proportional XP without duplicates, and unlocks lesson 2', async () => {
    // Steps 1-4 viewing must NOT grant XP before test submission
    const stepRes = await request(app)
      .post('/api/lessons/lesson-g2-p2-01/step')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ step: 4 });
    expect(stepRes.status).toBe(200);
    expect(stepRes.body.data.xpAwarded).toBe(0);

    // Start test
    const start1 = await request(app)
      .post('/api/lessons/lesson-g2-p2-01/test/start')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({});
    expect(start1.status).toBe(200);
    const attemptId = start1.body.data.attemptId;
    const questions = start1.body.data.questions as any[];
    expect(questions.length).toBe(20);

    // Save partial answers
    const partialAnswers: Record<string, number> = {
      [questions[0].id]: 1,
      [questions[1].id]: 2,
    };
    const saveRes = await request(app)
      .post('/api/lessons/lesson-g2-p2-01/test/save')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ attemptId, answers: partialAnswers });
    expect(saveRes.status).toBe(200);
    expect(saveRes.body.data.answeredCount).toBe(2);

    // Reopen / resume test
    const resumeRes = await request(app)
      .post('/api/lessons/lesson-g2-p2-01/test/start')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({});
    expect(resumeRes.status).toBe(200);
    expect(resumeRes.body.data.attemptId).toBe(attemptId);
    expect(resumeRes.body.data.resumed).toBe(true);
    expect(resumeRes.body.data.savedAnswers[questions[0].id]).toBe(1);
    expect(resumeRes.body.data.savedAnswers[questions[1].id]).toBe(2);

    // Get truth answers from repository to construct 16/20 = 80% score
    const fullLesson = repository.getLessonById('lesson-g2-p2-01')!;
    const ans16: Record<string, number> = {};
    fullLesson.test!.forEach((q, idx) => {
      ans16[q.id] = idx < 16 ? q.correctIndex! : ((q.correctIndex! + 1) % 4);
    });

    const sub1 = await request(app)
      .post('/api/lessons/lesson-g2-p2-01/test/submit')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ attemptId, answers: ans16 });
    expect(sub1.status).toBe(200);
    expect(sub1.body.data.correctCount).toBe(16);
    expect(sub1.body.data.incorrectCount).toBe(4);
    expect(sub1.body.data.percent).toBe(80);
    expect(sub1.body.data.bestPercent).toBe(80);
    expect(sub1.body.data.xpAwarded).toBe(72); // 80% of 90 XP
    expect(sub1.body.data.coinsAwarded).toBe(10);
    expect(sub1.body.data.isPassed).toBe(true);
    expect(sub1.body.data.nextLessonId).toBe('lesson-g2-p2-02');

    // Lesson 2 is now unlocked for user A, still locked for user B
    const lessonsA = await request(app)
      .get('/api/modules/module-g2-p2/lessons')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(lessonsA.body.data[0].percent).toBe(80);
    expect(lessonsA.body.data[1].isLocked).toBe(false);

    const lessonsB = await request(app)
      .get('/api/modules/module-g2-p2/lessons')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(lessonsB.body.data[0].percent).toBe(0);
    expect(lessonsB.body.data[1].isLocked).toBe(true);

    // Module percent & earnedXp reflect real averages
    const modsA = await request(app)
      .get('/api/modules?grade=2')
      .set('Authorization', `Bearer ${tokenA}`);
    const p2A = modsA.body.data.find((m: any) => m.id === 'module-g2-p2');
    expect(p2A.percent).toBe(Math.round(80 / 35)); // 2%
    expect(p2A.earnedXp).toBe(72);

    // Retake with LOWER score (12/20 = 60%): bestPercent stays 80%, 0 duplicate XP/coins
    const start2 = await request(app)
      .post('/api/lessons/lesson-g2-p2-01/test/start')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ forceNew: true });
    const ans12: Record<string, number> = {};
    fullLesson.test!.forEach((q, idx) => {
      ans12[q.id] = idx < 12 ? q.correctIndex! : ((q.correctIndex! + 1) % 4);
    });
    const sub2 = await request(app)
      .post('/api/lessons/lesson-g2-p2-01/test/submit')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ attemptId: start2.body.data.attemptId, answers: ans12 });
    expect(sub2.body.data.correctCount).toBe(12);
    expect(sub2.body.data.percent).toBe(60);
    expect(sub2.body.data.isPassed).toBe(true);
    expect(sub2.body.data.bestPercent).toBe(80);
    expect(sub2.body.data.xpAwarded).toBe(0);
    expect(sub2.body.data.coinsAwarded).toBe(0);

    // Retake with HIGHER score (20/20 = 100%): only +18 XP delta awarded (total 90 XP)
    const start3 = await request(app)
      .post('/api/lessons/lesson-g2-p2-01/test/start')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ forceNew: true });
    const ans20: Record<string, number> = {};
    fullLesson.test!.forEach((q) => {
      ans20[q.id] = q.correctIndex!;
    });
    const sub3 = await request(app)
      .post('/api/lessons/lesson-g2-p2-01/test/submit')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ attemptId: start3.body.data.attemptId, answers: ans20 });
    expect(sub3.body.data.percent).toBe(100);
    expect(sub3.body.data.bestPercent).toBe(100);
    expect(sub3.body.data.xpAwarded).toBe(18);
    expect(sub3.body.data.earnedXp).toBe(90);
    expect(sub3.body.data.coinsAwarded).toBe(0);
  });
});
