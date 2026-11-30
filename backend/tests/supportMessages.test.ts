import request from 'supertest';
import { app } from '../src/app.js';
import { repository } from '../src/utils/repository.js';

/**
 * POST /api/support/messages endpoint testlari
 *
 * Maqsad:
 * 1. To'g'ri `message` maydoni bilan yuborilganda 200 qaytarishi
 * 2. Noto'g'ri maydon nomi (`text`) bilan yuborilganda 400 qaytarishi
 * 3. Bo'sh body bilan 400 qaytarishi
 * 4. Bo'sh `message` string bilan 400 qaytarishi
 * 5. GET /api/support/messages — foydalanuvchi xabarlarini olish
 */

describe('Support Messages Endpoint Tests', () => {
  let authToken: string;
  const testUser = {
    displayName: 'Support Tester',
    loginOrEmail: `supp_${Date.now().toString().slice(-6)}@mathcity.ai`,
    password: 'TestPass123!',
    confirmPassword: 'TestPass123!',
  };
  
  // Avtorizatsiya token olish
  beforeAll(async () => {
    const reg = await request(app)
      .post('/api/auth/register')
      .send(testUser);

    expect(reg.status).toBe(201);
    authToken = reg.body.data?.token;
    expect(authToken).toBeDefined();
  });

  describe('POST /api/support/messages', () => {
    it('1. To\'g\'ri "message" maydoni bilan xabar yuborish → 200 success', async () => {
      const res = await request(app)
        .post('/api/support/messages')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ message: 'Salom! Yordam kerak.' });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toBeDefined();
      expect(res.body.data.message ?? res.body.data.text).toBe('Salom! Yordam kerak.');
    });

    it('2. Noto\'g\'ri maydon nomi ("text" o\'rniga "message" bo\'lishi kerak) → 400 Bad Request', async () => {
      const res = await request(app)
        .post('/api/support/messages')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ text: 'Bu noto\'g\'ri maydon nomi' });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toBeDefined();
    });

    it('3. Bo\'sh body bilan → 400 Bad Request', async () => {
      const res = await request(app)
        .post('/api/support/messages')
        .set('Authorization', `Bearer ${authToken}`)
        .send({});

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it('4. Bo\'sh "message" string bilan → 400 Bad Request', async () => {
      const res = await request(app)
        .post('/api/support/messages')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ message: '' });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it('5. Avtorizatsiya tokensiz → 401 Unauthorized', async () => {
      const res = await request(app)
        .post('/api/support/messages')
        .send({ message: 'Token yo\'q' });

      expect(res.status).toBe(401);
    });

    it('6. /api/support/send alias ham ishlashi kerak', async () => {
      const res = await request(app)
        .post('/api/support/send')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ message: 'Alias orqali yuborildi' });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });
  });

  describe('GET /api/support/messages', () => {
    it('7. Foydalanuvchi o\'z xabarlar tarixini olishi → 200 + array', async () => {
      const res = await request(app)
        .get('/api/support/messages')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.data)).toBe(true);
      // Oldin yuborilgan xabarlar bo'lishi kerak
      expect(res.body.data.length).toBeGreaterThanOrEqual(1);
    });

    it('8. Tokensiz GET → 401 Unauthorized', async () => {
      const res = await request(app)
        .get('/api/support/messages');

      expect(res.status).toBe(401);
    });
  });
});
