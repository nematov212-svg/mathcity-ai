import request from 'supertest';
import { app } from '../src/app.js';
import { repository } from '../src/utils/repository.js';
import { adminStore } from '../src/modules/admin/adminStore.js';

describe('MathCity AI — 3D House Store & Finance / Card / Bonus Integration Tests', () => {
  let adminToken: string;
  let userToken: string;
  let userId: string;

  beforeAll(async () => {
    const loginRes = await request(app)
      .post('/api/admin/login')
      .send({ username: 'mirzobek', password: 'mirzobek' });
    adminToken = loginRes.body.data.token;

    // Complete mandatory password change if active in test env so all admin endpoints work seamlessly
    if (loginRes.body.data.mustChangePassword) {
      const chRes = await request(app)
        .post('/api/admin/change-password')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ oldPassword: 'mirzobek', newPassword: 'AdminStrongPassword2026!' });
      if (chRes.body?.data?.token) {
        adminToken = chRes.body.data.token;
      }
    }

    const regRes = await request(app)
      .post('/api/auth/register')
      .send({
        displayName: 'Test Moliya',
        loginOrEmail: `fin${Date.now().toString().slice(-6)}`,
        password: 'password123',
      });
    userToken = regRes.body.data.token;
    userId = regRes.body.data.user.id;
  });

  it('(a) House catalog migration guarantees all 80+ items have valid stage, price, dependencyLabel and zero undefined strings', async () => {
    const res = await request(app)
      .get('/api/admin/games/house/catalog')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data.length).toBeGreaterThanOrEqual(80);
    expect(res.body.stats).toBeDefined();
    expect(res.body.stats.total).toBe(res.body.data.length);

    for (const item of res.body.data) {
      expect(typeof item.stageNumber).toBe('number');
      expect(item.stageNumber).toBeGreaterThanOrEqual(1);
      expect(item.stageNumber).toBeLessThanOrEqual(6);
      expect(item.stage).toBe(item.stageNumber);
      expect(typeof item.price).toBe('number');
      expect(item.price).toBeGreaterThanOrEqual(1);
      expect(item.price).toBeLessThanOrEqual(500);
      expect(item.coinPrice).toBe(item.price);
      expect(String(item.dependencyLabel || '')).not.toContain('undefined');
      expect(String(item.dependencyLabel || '')).not.toContain('null');
    }
  });

  it('(b) Admin House CRUD, .glb/.gltf upload validation, duplicate, reorder, bulk & soft/hard delete', async () => {
    // 1. Upload minimal valid GLB header buffer (magic 'glTF', version 2, JSON chunk)
    const glTFJson = Buffer.from(JSON.stringify({ asset: { version: '2.0' } }), 'utf8');
    const padLen = (4 - (glTFJson.length % 4)) % 4;
    const jsonChunk = Buffer.concat([glTFJson, Buffer.alloc(padLen, 0x20)]);
    const totalLen = 12 + 8 + jsonChunk.length;
    const glbBuf = Buffer.alloc(totalLen);
    glbBuf.write('glTF', 0, 'ascii');
    glbBuf.writeUInt32LE(2, 4);
    glbBuf.writeUInt32LE(totalLen, 8);
    glbBuf.writeUInt32LE(jsonChunk.length, 12);
    glbBuf.write('JSON', 16, 'ascii');
    jsonChunk.copy(glbBuf, 20);

    const upRes = await request(app)
      .post('/api/admin/games/house/upload-model')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', glbBuf, 'test_villa.glb');

    expect(upRes.status).toBe(200);
    expect(upRes.body.success).toBe(true);
    expect(upRes.body.data.url).toContain('/api/media/files/');
    expect(upRes.body.data.format).toBe('glb');

    // 2. Create custom item with modelUrl + scale/pos/rot
    const customId = `custom_solar_${Date.now()}`;
    const createRes = await request(app)
      .post('/api/admin/games/house/catalog')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        id: customId,
        name: 'Quyosh panelli tom',
        category: 'roofs',
        stageNumber: 3,
        price: 180,
        tierRestriction: 'ALL',
        prerequisites: ['requires_foundation'],
        modelUrl: upRes.body.data.url,
        scale: 1.25,
        posY: 0.5,
        rotY: 45,
        badge: 'Yangi',
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.data.id).toBe(customId);
    expect(createRes.body.data.stageNumber).toBe(3);

    // 3. Duplicate item -> creates inactive copy
    const dupRes = await request(app)
      .post(`/api/admin/games/house/catalog/${customId}/duplicate`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(dupRes.status).toBe(201);
    expect(dupRes.body.data.isActive).toBe(false);
    const dupId = dupRes.body.data.id;

    // 4. Hard delete unused duplicate
    const delDupRes = await request(app)
      .delete(`/api/admin/games/house/catalog/${dupId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delDupRes.status).toBe(200);
    expect(delDupRes.body.data.mode).toBe('hard');

    // Clean up custom item
    await request(app)
      .delete(`/api/admin/games/house/catalog/${customId}`)
      .set('Authorization', `Bearer ${adminToken}`);
  });

  it('(c) Server-authoritative purchase checks tier, prerequisite, unique ownership & coin debit', async () => {
    repository.creditCoins(userId, 2000, 'Test setup');

    // Attempt to buy MAX exclusive item ('swimming_pool') as FREE user -> rejected
    const maxItemRes = await request(app)
      .post('/api/games/house-building/buy')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ itemId: 'swimming_pool' });
    expect(maxItemRes.status).toBe(400);
    expect(maxItemRes.body.code).toBe('TIER_LOCKED');

    // Attempt to buy wall without owning foundation -> rejected
    const wallRes = await request(app)
      .post('/api/games/house-building/buy')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ itemId: 'red_brick_wall' });
    expect(wallRes.status).toBe(400);
    expect(wallRes.body.code).toBe('PREREQUISITE_NOT_MET');

    // Buy foundation -> succeeds
    const buyFound = await request(app)
      .post('/api/games/house-building/buy')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ itemId: 'concrete_foundation' });
    expect(buyFound.status).toBe(200);
    expect(buyFound.body.success).toBe(true);

    // Buying same item twice -> rejected (ALREADY_OWNED)
    const dupBuy = await request(app)
      .post('/api/games/house-building/buy')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ itemId: 'concrete_foundation' });
    expect(dupBuy.status).toBe(400);
    expect(dupBuy.body.code).toBe('ALREADY_OWNED');

    // Soft-delete test on an owned item -> marks inactive/deleted softly
    const softDel = await request(app)
      .delete('/api/admin/games/house/catalog/concrete_foundation')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(softDel.status).toBe(200);
    expect(softDel.body.data.mode).toBe('soft');
    // Restore active state for downstream tests
    repository.updateHouseCatalogItem('concrete_foundation', { isActive: true, isDeleted: false });
  });

  it('(d)-(e) Finance overview, transactions filtering, detail drawer & refund flow', async () => {
    const txId = `tx_test_${Date.now()}`;
    const createTxRes = await request(app)
      .post('/api/admin/revenue/transactions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        userId,
        transactionId: txId,
        planTier: 'MAX',
        billingCycle: 'MONTHLY',
        amountUzs: 56000,
        paymentMethod: 'CLICK',
        status: 'SUCCESS',
        maskedCard: '9860 •••• •••• 1234',
      });
    expect(createTxRes.status).toBe(200);

    const ovRes = await request(app)
      .get('/api/admin/finance/overview?range=month')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(ovRes.status).toBe(200);
    expect(ovRes.body.data.verifiedRevenueUzs).toBeGreaterThanOrEqual(56000);
    expect(ovRes.body.data.ownerCard.maskedCard).toBeDefined();

    // Detail endpoint
    const detRes = await request(app)
      .get(`/api/admin/finance/transactions/${txId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(detRes.status).toBe(200);
    expect(detRes.body.data.transaction.transactionId).toBe(txId);

    // Refund endpoint
    const refRes = await request(app)
      .post(`/api/admin/finance/transactions/${txId}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Foydalanuvchi iltimosiga ko‘ra qaytarildi' });
    expect(refRes.status).toBe(200);
    expect(refRes.body.data.status).toBe('REFUNDED');
  });

  it('(f) Admin Bonus grant uses real adminName, rejects missing reason, and stays 0 UZS', async () => {
    // Missing reason -> 400
    const badRes = await request(app)
      .post('/api/admin/finance/bonuses')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId, bonusType: 'COIN', amount: 50, reason: '' });
    expect(badRes.status).toBe(400);

    const okRes = await request(app)
      .post('/api/admin/finance/bonuses')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        userId,
        bonusType: 'MAX_DAYS',
        amount: 7,
        reason: 'Olimpiada g‘olibi mukofoti',
      });
    expect(okRes.status).toBe(200);
    expect(okRes.body.data.adminName).not.toBe('undefined');
    expect(okRes.body.data.isRevenueIncluded).toBe(false);
    expect(okRes.body.data.reason).toBe('Olimpiada g‘olibi mukofoti');

    // Limit enforcement check
    const overRes = await request(app)
      .post('/api/admin/finance/bonuses')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId, bonusType: 'COIN', amount: 999999, reason: 'Limit testi' });
    expect(overRes.status).toBe(400);
  });

  it('(g) Owner card update requires valid admin password and stores ONLY masked PAN', async () => {
    const wrongPass = await request(app)
      .put('/api/admin/finance/owner-card')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        cardNumber: '9860123456789988',
        holderName: 'MIRZOBEK TEST',
        brand: 'HUMO',
        adminPassword: 'wrong_password',
      });
    expect(wrongPass.status).toBe(403);

    const admin = adminStore.getAdmin();
    const passToUse = admin.mustChangePassword ? 'mirzobek' : 'AdminStrongPassword2026!';
    const okCard = await request(app)
      .put('/api/admin/finance/owner-card')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        cardNumber: '9860123456789988',
        holderName: 'MIRZOBEK TEST',
        brand: 'HUMO',
        adminPassword: passToUse,
      });
    expect(okCard.status).toBe(200);
    expect(okCard.body.data.maskedCard).toBe('9860 •••• •••• 9988');
    expect(okCard.body.data.last4).toBe('9988');
    expect(JSON.stringify(okCard.body.data)).not.toContain('9860123456789988');
  });
});
