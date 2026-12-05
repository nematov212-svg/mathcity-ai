import crypto from 'crypto';
import request from 'supertest';
import { app } from '../src/app.js';
import { repository } from '../src/utils/repository.js';
import { paymentDataStore } from '../src/modules/payments/paymentStore.js';

describe('Moliya va Karta Dashboard, Click/Payme Webhooks & Subscriptions', () => {
  const paymeKey = 'finance-payme-test-key';
  const paymeAuth = `Basic ${Buffer.from(`Paycom:${paymeKey}`).toString('base64')}`;

  const paymeRequest = () =>
    request(app).post('/api/billing/payme').set('Authorization', paymeAuth);

  let adminToken: string;
  let userPaymeToken: string;
  let userPaymeId: string;
  let userPaymeName: string;
  let userClickId: string;
  let userClickToken: string;
  let userClickName: string;
  let userGiftId: string;
  let userGiftName: string;
  let userExpiredId: string;

  beforeAll(async () => {
    process.env.BILLING_CLICK_ENABLED = 'true';
    process.env.CLICK_MERCHANT_ID = 'click-test-merchant';
    process.env.CLICK_MERCHANT_USER_ID = 'click-test-user';
    process.env.CLICK_SERVICE_ID_PRO_MONTHLY = 'test-pro-monthly';
    process.env.CLICK_SERVICE_ID_PRO_YEARLY = 'test-pro-yearly';
    process.env.CLICK_SERVICE_ID_MAX_MONTHLY = 'test-max-monthly';
    process.env.CLICK_SERVICE_ID_MAX_YEARLY = 'test-max-yearly';
    process.env.BILLING_PAYME_ENABLED = 'true';
    process.env.PAYME_TEST_KEY = paymeKey;
    process.env.PAYME_MERCHANT_ID = 'finance-payme-test-merchant';
    const adminRes = await request(app)
      .post('/api/admin/login')
      .send({ username: process.env.ADMIN_LOGIN!, password: process.env.TEST_ADMIN_PASSWORD! });
    expect(adminRes.status).toBe(200);
    adminToken = adminRes.body.data.token;

    const uniq = Date.now().toString().slice(-6);

    // 1. User A (new user eligible for 30% discount -> Payme 20 300 UZS PRO monthly)
    userPaymeName = `finpayme_${uniq}`;
    const regA = await request(app).post('/api/auth/register').send({
      displayName: 'Payme Oquvchi',
      username: userPaymeName,
      loginOrEmail: `${userPaymeName}@mathcity.ai`,
      password: 'Password123!',
      confirmPassword: 'Password123!',
    });
    expect(regA.status).toBe(201);
    userPaymeToken = regA.body.data.token;
    userPaymeId = regA.body.data.user.id;

    // 2. User B (older user >7d -> full price 29k / 250k / 56k via Click)
    userClickName = `finclick_${uniq}`;
    const regB = await request(app).post('/api/auth/register').send({
      displayName: 'Click Oquvchi',
      username: userClickName,
      loginOrEmail: `${userClickName}@mathcity.ai`,
      password: 'Password123!',
      confirmPassword: 'Password123!',
    });
    expect(regB.status).toBe(201);
    userClickToken = regB.body.data.token;
    userClickId = regB.body.data.user.id;
    const uB = repository.getUserById(userClickId)!;
    uB.createdAt = new Date(Date.now() - 10 * 86400000).toISOString();
    repository.updateUser(userClickId, { createdAt: uB.createdAt });

    // 3. User C (Gift receiver -> 0 UZS)
    userGiftName = `fingift_${uniq}`;
    const regC = await request(app).post('/api/auth/register').send({
      displayName: 'Gift Oquvchi',
      username: userGiftName,
      loginOrEmail: `${userGiftName}@mathcity.ai`,
      password: 'Password123!',
      confirmPassword: 'Password123!',
    });
    expect(regC.status).toBe(201);
    userGiftId = regC.body.data.user.id;

    // 4. User D (Expiration auto-downgrade check)
    const regD = await request(app).post('/api/auth/register').send({
      displayName: 'Expired User',
      username: `finexp_${uniq}`,
      loginOrEmail: `finexp_${uniq}@mathcity.ai`,
      password: 'Password123!',
      confirmPassword: 'Password123!',
    });
    expect(regD.status).toBe(201);
    userExpiredId = regD.body.data.user.id;
  });

  it('1. Admin-only security guard rejects student & unauthenticated requests', async () => {
    const r1 = await request(app).get('/api/admin/finance/summary');
    expect(r1.status).toBe(401);

    const r2 = await request(app)
      .get('/api/admin/finance/subscriptions')
      .set('Authorization', `Bearer ${userPaymeToken}`);
    expect([401, 403]).toContain(r2.status);

    const r3 = await request(app)
      .post(`/api/admin/finance/subscriptions/${userPaymeId}/cancel`)
      .set('Authorization', `Bearer ${userPaymeToken}`);
    expect([401, 403]).toContain(r3.status);
  });

  it('2. Payme webhook records discounted 20 300 UZS PRO order & activates 30d subscription', async () => {
    const orderRes = await request(app)
      .post('/api/payments/create-order')
      .set('Authorization', `Bearer ${userPaymeToken}`)
      .send({ provider: 'PAYME', planType: 'MONTHLY', tier: 'PRO' });
    expect(orderRes.status).toBe(200);
    const { orderId, amountUzs } = orderRes.body.data;
    expect(amountUzs).toBe(20300); // 30% off 29 000

    const paycomId = `paycom_tx_${Date.now()}`;
    const checkPerf = await paymeRequest().send({
      jsonrpc: '2.0',
      id: 1,
      method: 'CheckPerformTransaction',
      params: { amount: amountUzs * 100, account: { order_id: orderId, username: userPaymeName } },
    });
    expect(checkPerf.status).toBe(200);
    expect(checkPerf.body.result.allow).toBe(true);

    const createTx = await paymeRequest().send({
      jsonrpc: '2.0',
      id: 2,
      method: 'CreateTransaction',
      params: { id: paycomId, time: Date.now(), amount: amountUzs * 100, account: { order_id: orderId, username: userPaymeName } },
    });
    expect(createTx.status).toBe(200);
    expect(createTx.body.result.state).toBe(1);

    const performTx = await paymeRequest().send({
      jsonrpc: '2.0',
      id: 3,
      method: 'PerformTransaction',
      params: { id: paycomId },
    });
    expect(performTx.status).toBe(200);
    expect(performTx.body.result.state).toBe(2);

    const user = repository.getUserById(userPaymeId)!;
    expect(repository.getUserPlan(user)).toBe('PRO');
    const savedTx = paymentDataStore.getTransactionById(`payme_${paycomId}`);
    expect(savedTx?.status).toBe('SUCCESS');
    expect(savedTx?.amountUzs).toBe(20300);
    expect(savedTx?.paymentMethod).toBe('PAYME');
    expect(savedTx?.source).toBe('paid');
    expect(savedTx?.expiresAt).toBeTruthy();
  });

  it('3. Click webhook records full 29 000 PRO then MAX 56 000 replaces PRO without stacking days', async () => {
    const before = await request(app)
      .get('/api/admin/finance/summary')
      .set('Authorization', `Bearer ${adminToken}`);
    const revBefore = before.body.data.totalRevenueUzs;
    const proRevBefore = before.body.data.proRevenueUzs;
    const maxRevBefore = before.body.data.maxRevenueUzs;

    const settleClickOrder = async (
      orderId: string,
      amount: number,
      serviceId: string,
      transactionSuffix: string,
    ) => {
      const clickTransId = `clk_${transactionSuffix}_${Date.now()}`;
      const signTime = new Date().toISOString();
      const secretKey = process.env.CLICK_SECRET_KEY!;
      const prepareSignature = crypto.createHash('md5')
        .update(`${clickTransId}${serviceId}${secretKey}${orderId}${amount}0${signTime}`)
        .digest('hex');
      const prepared = await request(app).post('/api/payments/click/prepare').send({
        click_trans_id: clickTransId,
        service_id: serviceId,
        merchant_user_id: process.env.CLICK_MERCHANT_USER_ID,
        merchant_trans_id: orderId,
        amount,
        action: 0,
        sign_time: signTime,
        sign_string: prepareSignature,
      });
      expect(prepared.body.error).toBe(0);

      const prepareId = prepared.body.merchant_prepare_id;
      const completeSignature = crypto.createHash('md5')
        .update(`${clickTransId}${serviceId}${secretKey}${orderId}${prepareId}${amount}1${signTime}`)
        .digest('hex');
      const completed = await request(app).post('/api/payments/click/complete').send({
        click_trans_id: clickTransId,
        service_id: serviceId,
        merchant_user_id: process.env.CLICK_MERCHANT_USER_ID,
        merchant_trans_id: orderId,
        merchant_prepare_id: prepareId,
        amount,
        action: 1,
        error: 0,
        sign_time: signTime,
        sign_string: completeSignature,
      });
      expect(completed.body.error).toBe(0);
    };

    // PRO 29 000 via Click Prepare -> Complete
    const proOrder = await request(app)
      .post('/api/payments/create-order')
      .set('Authorization', `Bearer ${userClickToken}`)
      .send({ provider: 'CLICK', planType: 'MONTHLY', tier: 'PRO', applyDiscount: false, username: userClickName });
    expect(proOrder.status).toBe(200);
    await settleClickOrder(
      proOrder.body.data.orderId,
      29000,
      process.env.CLICK_SERVICE_ID_PRO_MONTHLY!,
      'pro',
    );
    expect(repository.getUserPlan(repository.getUserById(userClickId)!)).toBe('PRO');

    // Upgrade same user to MAX (56 000) -> MUST replace PRO with fresh 30d (NOT ~60d!)
    const maxOrder = await request(app)
      .post('/api/payments/create-order')
      .set('Authorization', `Bearer ${userClickToken}`)
      .send({ provider: 'CLICK', planType: 'MAX_MONTHLY', tier: 'MAX', applyDiscount: false, username: userClickName });
    expect(maxOrder.status).toBe(200);
    await settleClickOrder(
      maxOrder.body.data.orderId,
      56000,
      process.env.CLICK_SERVICE_ID_MAX_MONTHLY!,
      'max',
    );

    const uClick = repository.getUserById(userClickId)!;
    expect(repository.getUserPlan(uClick)).toBe('MAX');
    const daysLeft = Math.ceil((new Date(uClick.planExpiresAt!).getTime() - Date.now()) / 86400000);
    expect(daysLeft).toBeLessThanOrEqual(31);
    expect(daysLeft).toBeGreaterThanOrEqual(29);

    const hist = repository.getUserTariffHistory(userClickId);
    expect(hist.some((h) => h.plan === 'PRO' && h.status === 'REPLACED')).toBe(true);
    expect(hist.some((h) => h.plan === 'MAX' && h.status === 'ACTIVE')).toBe(true);

    // Summary revenue strictly reflects +29 000 PRO and +56 000 MAX = +85 000
    const after = await request(app)
      .get('/api/admin/finance/summary?granularity=monthly')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(after.status).toBe(200);
    const d = after.body.data;
    expect(d.proRevenueUzs - proRevBefore).toBe(29000);
    expect(d.maxRevenueUzs - maxRevBefore).toBe(56000);
    expect(d.totalRevenueUzs - revBefore).toBe(85000);
    expect(d.providerBreakdown.CLICK.revenueUzs).toBeGreaterThanOrEqual(85000);
    expect(d.providerBreakdown.PAYME.revenueUzs).toBeGreaterThanOrEqual(20300);
    expect(Array.isArray(d.revenueSeries)).toBe(true);
    expect(d.revenueSeries.length).toBeGreaterThanOrEqual(6);
    expect(d.pricingCatalog.proMonthlyUzs).toBe(29000);
    expect(d.pricingCatalog.maxMonthlyUzs).toBe(56000);
    expect(d.pricingCatalog.proYearlyUzs).toBe(348000);
    expect(d.pricingCatalog.discountedProMonthlyUzs).toBe(20300);
    expect(d.pricingCatalog.discountedProYearlyUzs).toBe(243600);
  });

  it('4. Admin gifts add 0 UZS to revenue, increment gift counter, and filterable in /transactions', async () => {
    const before = await request(app)
      .get('/api/admin/finance/summary')
      .set('Authorization', `Bearer ${adminToken}`);
    const revBefore = before.body.data.totalRevenueUzs;
    const giftBefore = before.body.data.giftPlansCount;

    const giftRes = await request(app)
      .post(`/api/admin/students/${userGiftId}/gift-plan`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ plan: 'PRO', days: 30, reason: 'Moliya test sovgasi' });
    expect(giftRes.status).toBe(200);

    const after = await request(app)
      .get('/api/admin/finance/summary')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(after.body.data.totalRevenueUzs).toBe(revBefore);
    expect(after.body.data.giftRevenueUzs).toBe(0);
    expect(after.body.data.giftPlansCount).toBeGreaterThan(giftBefore);

    // Filter transactions by Payme & Gift & search
    const paymeTxs = await request(app)
      .get(`/api/admin/finance/transactions?method=PAYME&search=${encodeURIComponent(userPaymeName)}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(paymeTxs.status).toBe(200);
    expect(paymeTxs.body.data.transactions.length).toBeGreaterThanOrEqual(1);
    expect(paymeTxs.body.data.transactions[0].amountUzs).toBe(20300);
    expect(paymeTxs.body.data.transactions[0].source).toBe('paid');

    const giftTxs = await request(app)
      .get(`/api/admin/finance/transactions?method=GIFT&search=${encodeURIComponent(userGiftName)}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(giftTxs.status).toBe(200);
    expect(giftTxs.body.data.transactions.length).toBeGreaterThanOrEqual(1);
    expect(giftTxs.body.data.transactions[0].amountUzs).toBe(0);
    expect(giftTxs.body.data.transactions[0].source).toBe('gift');

    // CSV export returns valid headers & rows
    const csvRes = await request(app)
      .get('/api/admin/finance/transactions/export')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.text).toContain(userPaymeName);
  });

  it('5. Subscriptions list + cancel button demotes to FREE, writes history, and expired cron auto-reverts', async () => {
    const subsRes = await request(app)
      .get(`/api/admin/finance/subscriptions?search=${encodeURIComponent(userClickName)}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(subsRes.status).toBe(200);
    const clickSub = subsRes.body.data.subscriptions.find((s: any) => s.userId === userClickId);
    expect(clickSub).toBeDefined();
    expect(clickSub.plan).toBe('MAX');
    expect(clickSub.source).toBe('paid');
    expect(clickSub.daysRemaining).toBeGreaterThanOrEqual(29);

    // Cancel via Finance endpoint
    const cancelRes = await request(app)
      .post(`/api/admin/finance/subscriptions/${userClickId}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Admin moliya test bekor qilish' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.plan).toBe('FREE');
    expect(repository.getUserPlan(repository.getUserById(userClickId)!)).toBe('FREE');

    const afterSubs = await request(app)
      .get('/api/admin/finance/subscriptions')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(afterSubs.body.data.subscriptions.some((s: any) => s.userId === userClickId)).toBe(false);
    expect(afterSubs.body.data.history.some((h: any) => h.userId === userClickId && h.status === 'CANCELED')).toBe(true);

    // Expired subscription auto-reverts to FREE via expireElapsedTariffs
    repository.applyTariff(userExpiredId, 'PRO', 'MONTHLY', { provider: 'CLICK', source: 'PAYMENT' });
    const uExp = repository.getUserById(userExpiredId)!;
    const pastIso = new Date(Date.now() - 3600000).toISOString();
    uExp.planExpiresAt = pastIso;
    uExp.subscription.proExpiresAt = pastIso;
    const reverted = repository.expireElapsedTariffs();
    expect(reverted).toBeGreaterThanOrEqual(1);
    expect(repository.getUserPlan(repository.getUserById(userExpiredId)!)).toBe('FREE');
    const expHist = repository.getUserTariffHistory(userExpiredId);
    expect(expHist.some((h) => h.status === 'EXPIRED')).toBe(true);
  });

  afterAll(() => {
    delete process.env.BILLING_CLICK_ENABLED;
    delete process.env.BILLING_PAYME_ENABLED;
    delete process.env.PAYME_TEST_KEY;
  });
});
