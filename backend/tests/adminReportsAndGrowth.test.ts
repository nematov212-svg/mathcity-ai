import request from 'supertest';
import { app } from '../src/app.js';

describe('Admin Reports and User Growth Endpoints', () => {
  let adminToken: string;

  beforeAll(async () => {
    // Authenticate as admin
    const res = await request(app)
      .post('/api/admin/login')
      .send({ username: process.env.ADMIN_LOGIN!, password: process.env.TEST_ADMIN_PASSWORD! });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    adminToken = res.body.data.token;
  });

  describe('GET /api/admin/reports/plans', () => {
    it('1. Rejects unauthenticated request with 401', async () => {
      const res = await request(app).get('/api/admin/reports/plans');
      expect(res.status).toBe(401);
    });

    it('2. Returns plan reports for range=all with pro, max and total stats', async () => {
      const res = await request(app)
        .get('/api/admin/reports/plans?range=all')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      const data = res.body.data;

      expect(data).toHaveProperty('pro');
      expect(data).toHaveProperty('max');
      expect(data).toHaveProperty('totalRevenueUzs');
      expect(data).toHaveProperty('totalSalesCount');
      expect(data).toHaveProperty('transactions');

      expect(typeof data.pro.salesCount).toBe('number');
      expect(typeof data.pro.revenueUzs).toBe('number');
      expect(data.pro.priceMonthlyUzs).toBe(29000);

      expect(typeof data.max.salesCount).toBe('number');
      expect(typeof data.max.revenueUzs).toBe('number');
      expect(data.max.priceMonthlyUzs).toBe(56000);
    });

    it('3. Supports range=today, 7d, 30d filters', async () => {
      for (const range of ['today', '7d', '30d']) {
        const res = await request(app)
          .get(`/api/admin/reports/plans?range=${range}`)
          .set('Authorization', `Bearer ${adminToken}`);

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.data.range).toBe(range);
      }
    });
  });

  describe('GET /api/admin/users/growth', () => {
    it('1. Rejects unauthenticated request with 401', async () => {
      const res = await request(app).get('/api/admin/users/growth');
      expect(res.status).toBe(401);
    });

    it('2. Returns 30-day user growth data by default', async () => {
      const res = await request(app)
        .get('/api/admin/users/growth?range=30d')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.range).toBe('30d');
      expect(typeof res.body.data.totalAdded).toBe('number');
      expect(Array.isArray(res.body.data.items)).toBe(true);
      expect(res.body.data.items.length).toBe(30);

      const firstItem = res.body.data.items[0];
      expect(firstItem).toHaveProperty('date');
      expect(firstItem).toHaveProperty('label');
      expect(typeof firstItem.count).toBe('number');
    });

    it('3. Returns 12-month user growth data for range=12m', async () => {
      const res = await request(app)
        .get('/api/admin/users/growth?range=12m')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.range).toBe('12m');
      expect(typeof res.body.data.totalAdded).toBe('number');
      expect(Array.isArray(res.body.data.items)).toBe(true);
      expect(res.body.data.items.length).toBe(12);

      const firstMonth = res.body.data.items[0];
      expect(firstMonth).toHaveProperty('month');
      expect(firstMonth).toHaveProperty('label');
      expect(typeof firstMonth.count).toBe('number');
    });
  });

  describe('Dashboard subscriber list and growth integration', () => {
    it('1. GET /api/admin/dashboard returns proSubscribers, maxSubscribers, subscribersList and growth fields', async () => {
      const res = await request(app)
        .get('/api/admin/dashboard')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      const d = res.body.data;

      expect(typeof d.proSubscribers).toBe('number');
      expect(typeof d.maxSubscribers).toBe('number');
      expect(Array.isArray(d.subscribersList)).toBe(true);
      expect(typeof d.addedLast30Days).toBe('number');
      expect(typeof d.addedLast12Months).toBe('number');
      expect(d.growth30d).toBeDefined();
      expect(d.growth12m).toBeDefined();
    });
  });
});
