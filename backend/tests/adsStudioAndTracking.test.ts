import request from 'supertest';
import { app } from '../src/app';

describe('Ads Studio Backend API & Tracking', () => {
  let adminToken = '';
  let userToken = '';
  const createdAdIds: string[] = [];

  beforeAll(async () => {
    const adminRes = await request(app).post('/api/admin/login').send({
      username: process.env.ADMIN_LOGIN!,
      password: process.env.TEST_ADMIN_PASSWORD!,
    });
    adminToken = adminRes.body?.data?.token || '';

    const suffix = Date.now();
    const reg = await request(app).post('/api/auth/register').send({
      displayName: 'AdsTester',
      loginOrEmail: `adstester_${suffix}`,
      password: 'Password123!',
      confirmPassword: 'Password123!',
    });
    userToken = reg.body?.data?.token || '';
  });

  afterAll(async () => {
    for (const id of createdAdIds) {
      await request(app)
        .delete(`/api/admin/announcements/${id}`)
        .set('Authorization', `Bearer ${adminToken}`);
    }
  });

  it('1. Uploads background image for ads via /api/admin/ads/upload-image', async () => {
    // Minimal valid 1x1 transparent PNG
    const pngBytes = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex',
    );
    const res = await request(app)
      .post('/api/admin/ads/upload-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', pngBytes, { filename: 'ad-bg.png', contentType: 'image/png' });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(typeof res.body.data?.url).toBe('string');
    expect(res.body.data.url).toContain('/api/media/files/');
  });

  it('2. Creates 3 Studio ads (30% chegirma, Musobaqa, Yangilik), draft, and expired ad', async () => {
    const offerRes = await request(app)
      .post('/api/admin/ads')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Studio Test 30% Chegirma',
        type: 'SPECIAL_OFFER',
        text: 'PRO obuna 30% chegirmada!',
        badgeText: 'CHEGIRMA -30%',
        buttonText: 'PRO olish',
        buttonRoute: '/kids/pro',
        priority: 95,
        audience: 'free_users',
        maxShowsPerSession: 2,
        sessionGapSec: 90,
        isActive: true,
        isDraft: false,
        design: {
          layout: 'popup',
          theme: 'theme-neon',
          textColors: { title: '#FDE047', newPrice: '#22C55E', savingsText: '#38BDF8' },
          effects: {
            glow: { enabled: true, intensity: 80 },
            shimmer: { enabled: true, intensity: 60 },
            rotating_border: { enabled: true, intensity: 75 },
          },
          animations: { enter: 'elastic', button: 'heartbeat', speedMs: 500, delayMs: 0 },
          timer: {
            show: true,
            mode: 'user_duration',
            label: 'Chegirma tugashiga:',
            durationDays: 7,
          },
          price: { show: true, discountPercent: 30, oldPrice: 29000, newPrice: 20300, syncServer: true },
        },
      });
    expect(offerRes.status).toBe(201);
    createdAdIds.push(offerRes.body.data.id);

    const compRes = await request(app)
      .post('/api/admin/announcements')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Studio Test Musobaqa',
        type: 'COMPETITION',
        text: 'Top-3 g‘olibga coin mukofotlari!',
        buttonText: 'Qatnashish',
        buttonRoute: '/kids/leaderboard',
        priority: 90,
        audience: 'all',
        autoCloseSeconds: 10,
        isActive: true,
        design: {
          layout: 'popup',
          theme: 'theme-fire',
          effects: { confetti: { enabled: true, intensity: 80 } },
          animations: { enter: 'bounce', button: 'pulse' },
          price: { show: false },
          timer: { show: false },
        },
      });
    expect(compRes.status).toBe(201);
    createdAdIds.push(compRes.body.data.id);

    const newsRes = await request(app)
      .post('/api/admin/announcements')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Studio Test Yangilik',
        type: 'NEWS',
        text: 'Yangi 2-sinf darslari qo‘shildi.',
        buttonText: 'Ko‘rish',
        buttonRoute: '/kids/curriculum',
        priority: 85,
        audience: 'all',
        isActive: true,
        design: {
          layout: 'bottom_sheet',
          theme: 'theme-blue',
          effects: { floating_math: { enabled: true, intensity: 65 } },
          animations: { enter: 'slide_up', button: 'none' },
          price: { show: false },
          timer: { show: false },
        },
      });
    expect(newsRes.status).toBe(201);
    createdAdIds.push(newsRes.body.data.id);

    // Draft ad (must NOT appear in /api/ads/active)
    const draftRes = await request(app)
      .post('/api/admin/ads')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Qoralama E‘lon',
        type: 'WARNING',
        text: 'Hali e‘lon qilinmagan',
        isDraft: true,
        isActive: true,
      });
    expect(draftRes.status).toBe(201);
    createdAdIds.push(draftRes.body.data.id);

    // Expired timer ad (must auto-hide in /api/ads/active)
    const expiredRes = await request(app)
      .post('/api/admin/ads')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Muddati Tugagan Aksiya',
        type: 'SPECIAL_OFFER',
        text: 'Tugagan',
        isActive: true,
        design: {
          timer: {
            show: true,
            mode: 'exact',
            endAt: new Date(Date.now() - 60_000).toISOString(),
          },
        },
      });
    expect(expiredRes.status).toBe(201);
    createdAdIds.push(expiredRes.body.data.id);
  });

  it('3. GET /api/ads/active returns active published ads, hides drafts & expired ads, filters audience', async () => {
    const res = await request(app)
      .get('/api/ads/active')
      .set('Authorization', `Bearer ${userToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    const list = res.body.data as any[];
    const ids = list.map((x) => x.id);

    expect(ids).toContain(createdAdIds[0]); // 30% chegirma
    expect(ids).toContain(createdAdIds[1]); // Musobaqa
    expect(ids).toContain(createdAdIds[2]); // Yangilik
    expect(ids).not.toContain(createdAdIds[3]); // Draft hidden
    expect(ids).not.toContain(createdAdIds[4]); // Expired timer hidden

    const maxRes = await request(app).get('/api/ads/active?userPlan=MAX');
    const maxIds = (maxRes.body.data as any[]).map((x) => x.id);
    expect(maxIds).not.toContain(createdAdIds[0]); // free_users excluded for MAX user
  });

  it('4. Reorders priority cleanly and tracks impressions/clicks & CTR accurately', async () => {
    const reorderRes = await request(app)
      .put('/api/admin/announcements/reorder')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ids: [createdAdIds[2], createdAdIds[1], createdAdIds[0]] });
    expect(reorderRes.status).toBe(200);

    const targetId = createdAdIds[0];
    await request(app).post(`/api/ads/${targetId}/impression`).send({});
    await request(app).post(`/api/ads/${targetId}/impression`).send({});
    const clickRes = await request(app).post(`/api/ads/${targetId}/click`).send({});

    expect(clickRes.status).toBe(200);
    expect(clickRes.body.views).toBe(2);
    expect(clickRes.body.clicks).toBe(1);
    expect(clickRes.body.ctr).toBe(50);
  });
});
