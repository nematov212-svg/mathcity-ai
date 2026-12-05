import request from 'supertest';
import { app } from '../src/app.js';
import { repository } from '../src/utils/repository.js';
import { aiQuotaStore, getTashkentTodayStartMs } from '../src/modules/ai_teacher/aiQuotaStore.js';
import { platformConfigStore } from '../src/modules/admin/platformConfigStore.js';

describe('MathCity AI — Unified Plans, Authoritative Rewards, AI Quota & History Drawer Tests (a-g)', () => {
  let adminToken = '';

  beforeAll(async () => {
    const login = await request(app).post('/api/admin/login').send({
      login: process.env.ADMIN_LOGIN,
      password: process.env.TEST_ADMIN_PASSWORD,
    });
    expect(login.status).toBe(200);
    adminToken = login.body.data.token;
  });

  let userFreeToken = '';
  let userFreeId = '';
  let userProToken = '';
  let userProId = '';
  let userMaxToken = '';
  let userMaxId = '';

  async function registerUser(prefix: string) {
    const res = await request(app).post('/api/auth/register').send({
      email: `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}@mathcity.ai`,
      password: 'StrongPassword123!',
      displayName: `${prefix} Student`,
      dateOfBirth: '2014-05-10',
    });
    expect(res.status).toBe(201);
    return {
      token: res.body.data.token as string,
      id: res.body.data.user.id as string,
    };
  }

  beforeAll(async () => {
    const freeU = await registerUser('free_tier');
    userFreeToken = freeU.token;
    userFreeId = freeU.id;

    const proU = await registerUser('pro_tier');
    userProToken = proU.token;
    userProId = proU.id;

    const maxU = await registerUser('max_tier');
    userMaxToken = maxU.token;
    userMaxId = maxU.id;

    // Grant PRO and MAX authoritatively on server
    const proUpgrade = await request(app)
      .post('/api/subscriptions/purchase')
      .set('Authorization', `Bearer ${userProToken}`)
      .send({ platform: 'web', plan: 'PRO', planType: 'MONTHLY' });
    expect(proUpgrade.status).toBe(200);

    const maxUpgrade = await request(app)
      .post('/api/subscriptions/purchase')
      .set('Authorization', `Bearer ${userMaxToken}`)
      .send({ platform: 'web', plan: 'MAX', planType: 'MONTHLY' });
    expect(maxUpgrade.status).toBe(200);
  });

  describe('(a, b, g) Plan Transitions, Pro->Max Proration, Max->Pro Block, Expiry & Leaderboard', () => {
    it('Subscription status & leaderboard expose unified FREE / PRO / MAX plans', async () => {
      const freeSub = await request(app)
        .get('/api/subscriptions/status')
        .set('Authorization', `Bearer ${userFreeToken}`);
      expect(freeSub.body.data.plan).toBe('FREE');
      expect(freeSub.body.data.coinMultiplier).toBe(1);

      const proSub = await request(app)
        .get('/api/subscriptions/status')
        .set('Authorization', `Bearer ${userProToken}`);
      expect(proSub.body.data.plan).toBe('PRO');
      expect(proSub.body.data.coinMultiplier).toBe(2);

      const maxSub = await request(app)
        .get('/api/subscriptions/status')
        .set('Authorization', `Bearer ${userMaxToken}`);
      expect(maxSub.body.data.plan).toBe('MAX');
      expect(maxSub.body.data.coinMultiplier).toBe(5);

      const lbRes = await request(app)
        .get('/api/students/leaderboard')
        .set('Authorization', `Bearer ${userMaxToken}`);
      expect(lbRes.status).toBe(200);
      const list = lbRes.body.data.leaderboard as any[];
      const maxRow = list.find((r) => r.userId === userMaxId || r.id === userMaxId);
      expect(maxRow).toBeDefined();
      expect(maxRow.plan).toBe('MAX');
    });

    it('Rejects MAX -> PRO downgrade with explicit message', async () => {
      const res = await request(app)
        .post('/api/subscriptions/purchase')
        .set('Authorization', `Bearer ${userMaxToken}`)
        .send({ platform: 'web', plan: 'PRO', planType: 'MONTHLY' });
      expect(res.status).toBe(409);
      expect(res.body.error).toContain('Sizda Max faol, Pro kerak emas');
    });

    it('Replaces active PRO cleanly with fresh 30-day MAX (no Pro days carryover)', async () => {
      const tempPro = await registerUser('pro_to_max');
      await request(app)
        .post('/api/subscriptions/purchase')
        .set('Authorization', `Bearer ${tempPro.token}`)
        .send({ platform: 'web', plan: 'PRO', planType: 'MONTHLY' });

      const upRes = await request(app)
        .post('/api/subscriptions/purchase')
        .set('Authorization', `Bearer ${tempPro.token}`)
        .send({ platform: 'web', plan: 'MAX', planType: 'MONTHLY' });
      expect(upRes.status).toBe(200);
      expect(upRes.body.data.plan).toBe('MAX');
      // Fresh 30 days from activation; Pro's remaining days are NOT added
      expect(upRes.body.data.proDaysRemaining).toBe(30);
      expect(upRes.body.data.totalDays).toBe(30);
    });

    it('Auto-reverts expired plan to FREE and emits 3-day / 1-day warning before expiry', async () => {
      const expUser = await registerUser('expiry_check');
      await request(app)
        .post('/api/subscriptions/purchase')
        .set('Authorization', `Bearer ${expUser.token}`)
        .send({ platform: 'web', plan: 'PRO', planType: 'MONTHLY' });

      // Set expiry to 2 days from now -> warning must show
      const in2Days = new Date(Date.now() + 2 * 86400000).toISOString();
      repository.updateUser(expUser.id, { planExpiresAt: in2Days });
      const u = repository.getUserById(expUser.id)!;
      u.subscription!.proExpiresAt = in2Days;

      const warnRes = await request(app)
        .get('/api/subscriptions/status')
        .set('Authorization', `Bearer ${expUser.token}`);
      expect(warnRes.body.data.plan).toBe('PRO');
      expect(warnRes.body.data.expiryWarningDays).toBeLessThanOrEqual(3);
      expect(warnRes.body.data.expiryWarningMessage).toBeTruthy();

      // Expire in the past -> reverts cleanly to FREE
      const past = new Date(Date.now() - 60000).toISOString();
      repository.updateUser(expUser.id, { planExpiresAt: past });
      u.subscription!.proExpiresAt = past;

      const revRes = await request(app)
        .get('/api/subscriptions/status')
        .set('Authorization', `Bearer ${expUser.token}`);
      expect(revRes.body.data.plan).toBe('FREE');
      expect(revRes.body.data.isProActive).toBe(false);
    });
  });

  describe('(c) Server-Authoritative Coin & XP Rewards by Plan + Difficulty', () => {
    it('Awards FREE=1/10, PRO=2/20, MAX=5/50 on EASY and scales HARD by 2x (MAX HARD -> 10 coin / 100 XP)', async () => {
      // FREE + EASY (q-add-01 -> '12')
      const rFree = await request(app)
        .post('/api/practice/submit')
        .set('Authorization', `Bearer ${userFreeToken}`)
        .send({ questionId: 'q-add-01', answer: '12' });
      expect(rFree.status).toBe(200);
      expect(rFree.body.data.coinsAwarded).toBe(1);
      expect(rFree.body.data.xpAwarded).toBe(10);
      expect(rFree.body.data.planTier).toBe('FREE');

      // PRO + EASY (q-add-02 -> '7')
      const rPro = await request(app)
        .post('/api/practice/submit')
        .set('Authorization', `Bearer ${userProToken}`)
        .send({ questionId: 'q-add-02', answer: '7' });
      expect(rPro.status).toBe(200);
      expect(rPro.body.data.coinsAwarded).toBe(2);
      expect(rPro.body.data.xpAwarded).toBe(20);
      expect(rPro.body.data.planTier).toBe('PRO');

      // MAX + EASY (q-add-03 -> '42')
      const rMaxEasy = await request(app)
        .post('/api/practice/submit')
        .set('Authorization', `Bearer ${userMaxToken}`)
        .send({ questionId: 'q-add-03', answer: '42' });
      expect(rMaxEasy.status).toBe(200);
      expect(rMaxEasy.body.data.coinsAwarded).toBe(5);
      expect(rMaxEasy.body.data.xpAwarded).toBe(50);

      // MAX + MEDIUM (q-add-05 -> '92') -> 5*1.5 = 8 coins, 50*1.5 = 75 XP
      const rMaxMed = await request(app)
        .post('/api/practice/submit')
        .set('Authorization', `Bearer ${userMaxToken}`)
        .send({ questionId: 'q-add-05', answer: '92' });
      expect(rMaxMed.status).toBe(200);
      expect(rMaxMed.body.data.coinsAwarded).toBe(8);
      expect(rMaxMed.body.data.xpAwarded).toBe(75);
      expect(rMaxMed.body.data.difficultyCoeff).toBe(1.5);

      // MAX + HARD (q-add-09 -> '49') -> 5*2 = 10 coins, 50*2 = 100 XP
      const rMaxHard = await request(app)
        .post('/api/practice/submit')
        .set('Authorization', `Bearer ${userMaxToken}`)
        .send({ questionId: 'q-add-09', answer: '49' });
      expect(rMaxHard.status).toBe(200);
      expect(rMaxHard.body.data.coinsAwarded).toBe(10);
      expect(rMaxHard.body.data.xpAwarded).toBe(100);
      expect(rMaxHard.body.data.difficultyCoeff).toBe(2);

      // Repeat idempotency -> 0
      const repeat = await request(app)
        .post('/api/practice/submit')
        .set('Authorization', `Bearer ${userMaxToken}`)
        .send({ questionId: 'q-add-09', answer: '49' });
      expect(repeat.body.data.coinsAwarded).toBe(0);
      expect(repeat.body.data.xpAwarded).toBe(0);
    });
  });

  describe('(d) AI Ustoz Daily Quota (FREE=5, PRO=50, MAX=Unlimited) & Reset', () => {
    it('Returns 5/50/Unlimited on GET /ai/quota, enforces FREE=5 limit, preserves used on upgrade & resets past midnight', async () => {
      // Fresh users for clean quota checks
      const qFree = await registerUser('q_free');
      const qMax = await registerUser('q_max');
      await request(app)
        .post('/api/subscriptions/purchase')
        .set('Authorization', `Bearer ${qMax.token}`)
        .send({ platform: 'web', plan: 'MAX' });

      const maxQuota = await request(app)
        .get('/api/ai/quota')
        .set('Authorization', `Bearer ${qMax.token}`);
      expect(maxQuota.body.data.plan).toBe('MAX');
      expect(maxQuota.body.data.isUnlimited).toBe(true);
      expect(maxQuota.body.data.displayText).toBe('∞');

      // Simulate 5 requests consumed today for FREE user
      for (let i = 0; i < 5; i++) {
        aiQuotaStore.consumeQuota(qFree.id, 'FREE', 'TEXT');
      }
      const exhaustedCheck = aiQuotaStore.checkQuota(qFree.id, 'FREE');
      expect(exhaustedCheck.allowed).toBe(false);
      expect(exhaustedCheck.used).toBe(5);
      expect(exhaustedCheck.remaining).toBe(0);

      // Sending 6th message via API returns 429 AI_QUOTA_EXCEEDED
      const blocked = await request(app)
        .post('/api/ai/chat')
        .set('Authorization', `Bearer ${qFree.token}`)
        .send({ message: '2+2 nechchi?' });
      expect(blocked.status).toBe(429);
      expect(blocked.body.code).toBe('AI_QUOTA_EXCEEDED');

      // Mid-day FREE -> PRO preserves 5 used out of 50 limit -> 45 remaining
      await request(app)
        .post('/api/subscriptions/purchase')
        .set('Authorization', `Bearer ${qFree.token}`)
        .send({ platform: 'web', plan: 'PRO' });
      const midDayPro = await request(app)
        .get('/api/ai/quota')
        .set('Authorization', `Bearer ${qFree.token}`);
      expect(midDayPro.body.data.plan).toBe('PRO');
      expect(midDayPro.body.data.used).toBe(5);
      expect(midDayPro.body.data.limit).toBe(50);
      expect(midDayPro.body.data.remaining).toBe(45);

      // Tashkent midnight boundary: requests before todayStartMs do NOT count toward today
      const logs = (aiQuotaStore as any).requestLogs as any[];
      const beforeMidnight = getTashkentTodayStartMs() - 1000;
      logs.forEach((l) => {
        if (l.userId === qFree.id) l.timestamp = beforeMidnight;
      });
      const afterReset = aiQuotaStore.checkQuota(qFree.id, 'PRO');
      expect(afterReset.used).toBe(0);
      expect(afterReset.remaining).toBe(50);
    });

    it('PRO blocks 51st message with AI_PRO_LIMIT_EXCEEDED, resets next Tashkent day, and validation errors do NOT consume quota', async () => {
      const proUser = await registerUser('pro_50_limit');
      await request(app)
        .post('/api/subscriptions/purchase')
        .set('Authorization', `Bearer ${proUser.token}`)
        .send({ platform: 'web', plan: 'PRO', planType: 'MONTHLY' });

      // Send 1 invalid empty payload -> must return 400 and NOT consume quota
      const invalidRes = await request(app)
        .post('/api/ai/chat')
        .set('Authorization', `Bearer ${proUser.token}`)
        .send({ message: '' });
      expect(invalidRes.status).toBe(400);
      expect(aiQuotaStore.checkQuota(proUser.id, 'PRO').used).toBe(0);

      // Simulate 49 prior successful AI requests today, then perform 50th via live endpoint
      for (let i = 0; i < 49; i++) {
        aiQuotaStore.consumeQuota(proUser.id, 'PRO', 'TEXT');
      }
      const q37Check = aiQuotaStore.checkQuota(proUser.id, 'PRO');
      expect(q37Check.used).toBe(49);

      const res50 = await request(app)
        .post('/api/ai/chat')
        .set('Authorization', `Bearer ${proUser.token}`)
        .send({ message: '12 + 8 nechchi?' });
      expect(res50.status).toBe(200);
      expect(res50.body.data.usedQuota).toBe(50);
      expect(res50.body.data.remainingQuota).toBe(0);

      // GET /api/ai/quota shows 50/50
      const qStatus50 = await request(app)
        .get('/api/ai/quota')
        .set('Authorization', `Bearer ${proUser.token}`);
      expect(qStatus50.body.data.displayText).toBe('50/50');
      expect(qStatus50.body.data.remaining).toBe(0);

      // 51st message MUST be blocked with 429 AI_PRO_LIMIT_EXCEEDED
      const res51 = await request(app)
        .post('/api/ai/chat')
        .set('Authorization', `Bearer ${proUser.token}`)
        .send({ message: '15 + 15 nechchi?' });
      expect(res51.status).toBe(429);
      expect(res51.body.code).toBe('AI_PRO_LIMIT_EXCEEDED');
      expect(res51.body.upgradeToMax).toBe(true);
      expect(res51.body.error).toContain("Bugungi 50 ta limit tugadi");

      // Upgrading to MAX immediately unlocks unlimited AI Ustoz without waiting for midnight
      await request(app)
        .post('/api/subscriptions/purchase')
        .set('Authorization', `Bearer ${proUser.token}`)
        .send({ platform: 'web', plan: 'MAX', planType: 'MONTHLY' });
      const unlockedMaxQuota = await request(app)
        .get('/api/ai/quota')
        .set('Authorization', `Bearer ${proUser.token}`);
      expect(unlockedMaxQuota.body.data.isUnlimited).toBe(true);
      expect(unlockedMaxQuota.body.data.displayText).toBe('∞');

      const postMaxChat = await request(app)
        .post('/api/ai/chat')
        .set('Authorization', `Bearer ${proUser.token}`)
        .send({ message: '30 + 40 nechchi?' });
      expect(postMaxChat.status).toBe(200);
      expect(postMaxChat.body.data.isUnlimited).toBe(true);

      // Next Tashkent day (UTC+5 00:00 rollover) resets PRO quota cleanly back to 0/50
      const tomorrowMs = Date.now() + 24 * 60 * 60 * 1000;
      const nextDayPro = aiQuotaStore.checkQuota(proUser.id, 'PRO', tomorrowMs);
      expect(nextDayPro.allowed).toBe(true);
      expect(nextDayPro.used).toBe(0);
      expect(nextDayPro.remaining).toBe(50);
    });

    it('MAX allows 200+ AI Ustoz messages via API without ever blocking', async () => {
      const maxUnlim = await registerUser('max_200_plus');
      await request(app)
        .post('/api/subscriptions/purchase')
        .set('Authorization', `Bearer ${maxUnlim.token}`)
        .send({ platform: 'web', plan: 'MAX', planType: 'MONTHLY' });

      for (let i = 0; i < 205; i++) {
        expect(aiQuotaStore.consumeQuota(maxUnlim.id, 'MAX', 'TEXT')).toBe(true);
      }

      const res206 = await request(app)
        .post('/api/ai/chat')
        .set('Authorization', `Bearer ${maxUnlim.token}`)
        .send({ message: '100 + 200 nechchi?' });
      expect(res206.status).toBe(200);
      expect(res206.body.data.isUnlimited).toBe(true);
      expect(res206.body.data.usedQuota).toBe(206);

      const qAfter = await request(app)
        .get('/api/ai/quota')
        .set('Authorization', `Bearer ${maxUnlim.token}`);
      expect(qAfter.body.data.isUnlimited).toBe(true);
      expect(qAfter.body.data.displayText).toBe('∞');
    });
  });

  describe('(e, f) AI History Batch Delete Ownership/Restore & Admin Config Live Update', () => {
    it('Batch deletes only owner conversations and supports restore', async () => {
      const conv1 = repository.createConversation(userFreeId, 'Algebra 1');
      const conv2 = repository.createConversation(userFreeId, 'Geometriya 2');
      const otherConv = repository.createConversation(userProId, 'Pro Only Chat');

      // Attempt batch-delete mixing userFree + other user's conversation ID -> other's is NOT deleted
      const delRes = await request(app)
        .post('/api/ai/conversations/batch-delete')
        .set('Authorization', `Bearer ${userFreeToken}`)
        .send({ ids: [conv1.id, otherConv.id] });

      expect(delRes.status).toBe(200);
      expect(delRes.body.data.deletedCount).toBe(1);
      expect(delRes.body.data.deletedIds).toEqual([conv1.id]);
      expect(repository.getConversation(userProId, otherConv.id)).toBeDefined();

      // Verify remaining list for userFree has only conv2
      const listAfter = await request(app)
        .get('/api/ai/conversations')
        .set('Authorization', `Bearer ${userFreeToken}`);
      expect(listAfter.body.data.map((c: any) => c.id)).toEqual([conv2.id]);

      // Restore via 5s Undo endpoint
      const restoreRes = await request(app)
        .post('/api/ai/conversations/restore')
        .set('Authorization', `Bearer ${userFreeToken}`)
        .send({ snapshot: delRes.body.data.snapshot });
      expect(restoreRes.status).toBe(200);
      expect(restoreRes.body.data.restoredCount).toBe(1);
      expect(repository.getConversation(userFreeId, conv1.id)).toBeDefined();
    });

    it('Admin settings update AI daily limits and rewards cleanly', async () => {
      const original = platformConfigStore.getSettings();
      const upd = await request(app)
        .put('/api/admin/settings/platform')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          aiFreeDailyLimit: 7,
          aiProDailyLimit: 60,
          rewardProCoins: 3,
        });
      expect(upd.status).toBe(200);
      expect(platformConfigStore.getSettings().aiFreeDailyLimit).toBe(7);
      expect(platformConfigStore.getSettings().rewardProCoins).toBe(3);

      // Restore defaults so other tests remain clean
      await request(app)
        .put('/api/admin/settings/platform')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          aiFreeDailyLimit: original.aiFreeDailyLimit,
          aiProDailyLimit: original.aiProDailyLimit,
          rewardProCoins: original.rewardProCoins,
        });
    });
  });
});
