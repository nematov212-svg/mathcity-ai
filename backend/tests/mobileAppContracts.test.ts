import request from 'supertest';
import { app } from '../src/app.js';
import { addQuestionToBank, mathQuestionBank } from '../src/utils/questionBank.js';

describe('Mobile App API Contracts & Compatibility Tests', () => {
  let adminToken: string;

  beforeAll(async () => {
    const res = await request(app)
      .post('/api/admin/login')
      .send({ username: process.env.ADMIN_LOGIN!, password: process.env.TEST_ADMIN_PASSWORD! });
    adminToken = res.body.data.token;
  });

  describe('1. /api/modules Contract Compatibility with Flutter ModuleModel', () => {
    it('returns modules matching ModuleModel.fromJson schema', async () => {
      const res = await request(app).get('/api/modules?grade=1');
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data.length).toBeGreaterThan(0);

      for (const m of res.body.data) {
        expect(typeof m.id).toBe('string');
        expect(typeof m.grade).toBe('number');
        expect(typeof m.subject).toBe('string');
        expect(typeof m.part).toBe('number');
        expect(typeof m.title).toBe('string');
        expect(typeof m.orderIndex).toBe('number');
        expect(typeof m.comingSoon).toBe('boolean');
        expect(typeof m.lessonCount).toBe('number');
        expect(typeof m.questionCount).toBe('number');
        expect(typeof m.totalMinutes).toBe('number');
        expect(typeof m.percent).toBe('number');
        expect(typeof m.earnedXp).toBe('number');
        expect(typeof m.totalXp).toBe('number');
        expect(typeof m.isCompleted).toBe('boolean');
      }
    });
  });

  describe('2. /api/modules/:id/lessons Contract Compatibility with Flutter LessonModel', () => {
    it('returns lessons matching LessonModel.fromJson schema', async () => {
      const res = await request(app).get('/api/modules/module-g1-p1/lessons');
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data.length).toBe(41); // Exactly 41 lessons matching mobile fallback!

      for (const l of res.body.data) {
        expect(typeof l.id).toBe('string');
        expect(typeof l.title).toBe('string');
        expect(typeof l.grade).toBe('number');
        expect(typeof l.mode).toBe('string');
        expect(typeof l.orderIndex).toBe('number');
        expect(typeof l.isLocked).toBe('boolean');
        expect(typeof l.rewardXP).toBe('number');
        expect(typeof l.rewardCoins).toBe('number');
      }
    });
  });

  describe('3. /api/exercises Contract Compatibility with Flutter Exercise.fromJson', () => {
    it('returns exercises strictly matching Exercise model fields and types', async () => {
      const res = await request(app).get('/api/exercises?level=2&count=10');
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data.length).toBe(10);

      for (const ex of res.body.data) {
        expect(typeof ex.id).toBe('number');
        expect(typeof ex.level).toBe('number');
        expect(typeof ex.topic).toBe('string');
        expect(typeof ex.question).toBe('string');
        expect(typeof ex.hint).toBe('string');
        expect(Array.isArray(ex.options)).toBe(true);
        expect(typeof ex.correctIndex).toBe('number');
        expect(ex.correctIndex).toBeGreaterThanOrEqual(0);
        expect(ex.correctIndex).toBeLessThan(ex.options.length);
        expect(typeof ex.answer).toBe('string');
        expect(ex.options[ex.correctIndex]).toBe(ex.answer);
        expect(typeof ex.explanation).toBe('string');
      }
    });

    it('blends newly added admin question into /api/exercises', async () => {
      const uniquePrompt = `Admin Test Savol ${Date.now()}`;
      addQuestionToBank({
        id: 'q-test-blend-001',
        grade: 2,
        topic: 'Geometriya',
        difficulty: 'EASY',
        prompt: uniquePrompt,
        type: 'MULTIPLE_CHOICE',
        options: ['10 sm', '12 sm', '14 sm', '16 sm'],
        correctAnswer: '12 sm',
        explanation: 'Perimetr = 4 * 3 = 12 sm.',
        hint: 'Kvadrat tomonlari teng.',
        isPublished: true,
      });

      const res = await request(app).get('/api/exercises?level=1&count=50');
      expect(res.status).toBe(200);
      expect(res.body.data.some((e: any) => e.question === uniquePrompt)).toBe(true);
    });
  });
});
