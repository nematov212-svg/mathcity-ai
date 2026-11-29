import request from 'supertest';
import jwt from 'jsonwebtoken';
import { app } from '../src/app.js';
import { repository } from '../src/utils/repository.js';
import { config } from '../src/config/env.js';

describe('Pro Lessons Security & 3 New Games Daily Limit Test Suite', () => {
  const freeUserId = `test_free_${Date.now()}`;
  const proUserId = `test_pro_${Date.now()}`;

  let freeToken: string;
  let proToken: string;

  beforeAll(() => {
    // 1. Create Free User
    repository.createUser({
      id: freeUserId,
      email: 'free_student@mathcity.ai',
      passwordHash: 'dummy_hash',
      role: 'STUDENT',
      displayName: 'Free O‘quvchi',
      username: `freeuser_${Date.now()}`,
      mode: 'KIDS',
      coinBalance: 50,
      totalXP: 100,
      subscription: {
        status: 'FREE_TRIAL_EXPIRED',
        planName: 'MathCity Free',
        priceMonthlyUzs: 0,
        trialDaysRemaining: 0,
        isProActive: false,
      },
    } as any);
    freeToken = jwt.sign({ userId: freeUserId, role: 'STUDENT' }, config.jwtSecret);

    // 2. Create Pro User
    repository.createUser({
      id: proUserId,
      email: 'pro_student@mathcity.ai',
      passwordHash: 'dummy_hash',
      role: 'STUDENT',
      displayName: 'Pro O‘quvchi',
      username: `prouser_${Date.now()}`,
      mode: 'KIDS',
      coinBalance: 150,
      totalXP: 500,
      subscription: {
        status: 'PRO_ACTIVE',
        planName: 'MathCity Pro Yillik',
        priceMonthlyUzs: 175000,
        proStartedAt: new Date().toISOString(),
        proExpiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
        isProActive: true,
      },
    } as any);
    proToken = jwt.sign({ userId: proUserId, role: 'STUDENT' }, config.jwtSecret);
  });

  describe('Pro Lessons Security Gatekeeper', () => {
    it('1. Free user overview returns metadata with isLocked: true and strips fullContent', async () => {
      const res = await request(app)
        .get('/api/pro-lessons/overview')
        .set('Authorization', `Bearer ${freeToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.isPro).toBe(false);

      const satCat = res.body.data.categories.find((c: any) => c.id === 'sat');
      expect(satCat).toBeDefined();
      const firstModule = satCat.modules[0];
      expect(firstModule.isLocked).toBe(true);

      const firstLesson = firstModule.lessons[0];
      expect(firstLesson.title).toBeDefined();
      expect(firstLesson.isLocked).toBe(true);
      expect(firstLesson.status).toBe('Qulflangan');
      // Crucial security check: fullContent must NOT be present!
      expect(firstLesson.fullContent).toBeUndefined();
    });

    it('2. Free user is blocked with HTTP 403 when trying to access lesson details', async () => {
      const res = await request(app)
        .get('/api/pro-lessons/lesson/sat_alg_01')
        .set('Authorization', `Bearer ${freeToken}`);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.isProRequired).toBe(true);
      expect(res.body.error).toContain('Pro sotib oling');
    });

    it('3. Pro user gets full overview with isLocked: false and fullContent available', async () => {
      const res = await request(app)
        .get('/api/pro-lessons/overview')
        .set('Authorization', `Bearer ${proToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.isPro).toBe(true);

      const satCat = res.body.data.categories.find((c: any) => c.id === 'sat');
      const firstLesson = satCat.modules[0].lessons[0];
      expect(firstLesson.isLocked).toBe(false);
      expect(firstLesson.fullContent).toBeDefined();
    });

    it('4. Pro user can fetch lesson content successfully with HTTP 200', async () => {
      const res = await request(app)
        .get('/api/pro-lessons/lesson/sat_alg_01')
        .set('Authorization', `Bearer ${proToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.fullContent.summary).toContain('burchak koeffitsiyenti');
      expect(res.body.data.fullContent.sampleProblem.answer).toBe('3');
    });
  });

  describe('3 New Games Daily Limit & Sessions', () => {
    const newGames = ['tenglama_tarozisi', 'kasr_pitsa', 'qonuniyat_detektivi'];

    it('5. All 3 new games appear in GET /api/games with proper daily limits', async () => {
      const res = await request(app)
        .get('/api/games')
        .set('Authorization', `Bearer ${freeToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      for (const gKey of newGames) {
        const game = res.body.data.find((g: any) => g.key === gKey);
        expect(game).toBeDefined();
        expect(game.rewardCoins).toBe(20);
        expect(game.dailyLimit.remaining).toBe(1);
        expect(game.dailyLimit.used).toBe(0);
      }
    });

    it('6. Free user can start a session and finish with rewards', async () => {
      const startRes = await request(app)
        .post('/api/games/tenglama_tarozisi/start')
        .set('Authorization', `Bearer ${freeToken}`);

      expect(startRes.status).toBe(200);
      expect(startRes.body.data.sessionId).toBeDefined();
      const sessionId = startRes.body.data.sessionId;

      const finishRes = await request(app)
        .post('/api/games/tenglama_tarozisi/finish')
        .set('Authorization', `Bearer ${freeToken}`)
        .send({
          sessionId,
          score: 85,
          result: 'win',
        });

      expect(finishRes.status).toBe(200);
      expect(finishRes.body.data.coinsAwarded).toBe(20);
      expect(finishRes.body.data.remaining).toBe(0);

      // Subsequent start should fail with 403 limit reached
      const secondStart = await request(app)
        .post('/api/games/tenglama_tarozisi/start')
        .set('Authorization', `Bearer ${freeToken}`);

      expect(secondStart.status).toBe(403);
      expect(secondStart.body.isLimitReached).toBe(true);
    });
  });
});
