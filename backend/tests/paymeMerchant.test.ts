import request from 'supertest';
import { app } from '../src/app.js';
import { repository } from '../src/utils/repository.js';
import { paymentDataStore } from '../src/modules/payments/paymentStore.js';

describe('Payme Merchant JSON-RPC methods', () => {
  let token: string;
  let userId: string;
  let username: string;
  let orderId: string;
  let amountTiyin: number;
  let paycomId: string;
  const paymeKey = 'billing-test-key';
  const paymeAuth = `Basic ${Buffer.from(`Paycom:${paymeKey}`).toString('base64')}`;
  const previousEnvironment = new Map<string, string | undefined>();

  const paymeRequest = () =>
    request(app).post('/api/billing/payme').set('Authorization', paymeAuth);

  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      BILLING_PAYME_ENABLED: 'true',
      PAYME_TEST_KEY: paymeKey,
      PAYME_MERCHANT_ID: 'test-payme-merchant',
    })) {
      previousEnvironment.set(key, process.env[key]);
      process.env[key] = value;
    }
    const suffix = Date.now().toString();
    username = `payme_${suffix}`;
    const register = await request(app).post('/api/auth/register').send({
      displayName: 'Payme Merchant Test',
      username,
      loginOrEmail: `${username}@mathcity.ai`,
      password: 'Password123!',
      confirmPassword: 'Password123!',
    });
    expect(register.status).toBe(201);
    token = register.body.data.token;
    userId = register.body.data.user.id;

    const order = await request(app)
      .post('/api/payments/create-order')
      .set('Authorization', `Bearer ${token}`)
      .send({ provider: 'PAYME', planType: 'MONTHLY', tier: 'PRO' });
    expect(order.status).toBe(200);
    orderId = order.body.data.orderId;
    amountTiyin = order.body.data.amountUzs * 100;
    paycomId = `payme_merchant_${suffix}`;
  });

  it('rejects unauthenticated username lookup and mismatched or valid payment amounts', async () => {
    const invalidRpc = await paymeRequest().send({
      jsonrpc: '1.0',
      id: 18,
      method: 'CheckPerformTransaction',
      params: {},
    });
    expect(invalidRpc.body.error.code).toBe(-32600);

    const officialRpcShape = await paymeRequest().send({
      id: 19,
      method: 'CheckPerformTransaction',
      params: {
        amount: amountTiyin,
        account: { order_id: orderId, username },
      },
    });
    expect(officialRpcShape.body.result.allow).toBe(true);

    const invalidHttpMethod = await request(app)
      .get('/api/billing/payme')
      .set('Authorization', paymeAuth);
    expect(invalidHttpMethod.body.error.code).toBe(-32300);

    const unauthorized = await request(app).post('/api/billing/payme').send({
      jsonrpc: '2.0',
      id: 1,
      method: 'CheckPerformTransaction',
      params: { amount: amountTiyin, account: { order_id: orderId, username: username.toUpperCase() } },
    });
    expect(unauthorized.body.error.code).toBe(-32504);

    const invalidAuth = await request(app)
      .post('/api/billing/payme')
      .set('Authorization', `Basic ${Buffer.from('Paycom:wrong-key').toString('base64')}`)
      .send({
        jsonrpc: '2.0',
        id: 14,
        method: 'CheckPerformTransaction',
        params: { amount: amountTiyin, account: { order_id: orderId, username } },
      });
    expect(invalidAuth.body.error.code).toBe(-32504);

    const mismatched = await paymeRequest().send({
      jsonrpc: '2.0',
      id: 2,
      method: 'CheckPerformTransaction',
      params: { amount: amountTiyin + 1, account: { order_id: orderId, username } },
    });
    expect(mismatched.body.error.code).toBe(-31001);

    const checked = await paymeRequest().send({
      jsonrpc: '2.0',
      id: 3,
      method: 'CheckPerformTransaction',
      params: { amount: amountTiyin, account: { order_id: orderId, username } },
    });
    expect(checked.body.result.allow).toBe(true);

    const missingUsername = await paymeRequest().send({
      jsonrpc: '2.0',
      id: 13,
      method: 'CheckPerformTransaction',
      params: {
        amount: amountTiyin,
        account: { order_id: orderId, username: 'missing_billing_user' },
      },
    });
    expect(missingUsername.body.error.code).toBe(-31050);
    expect(missingUsername.body.error.message.uz).toBe(
      "MathCity AI foydalanuvchisi topilmadi. Username'ni tekshirib, qayta urinib ko‘ring."
    );
    expect(missingUsername.body.data).toBeUndefined();

    const unquotedCreate = await paymeRequest().send({
      jsonrpc: '2.0',
      id: 12,
      method: 'CreateTransaction',
      params: {
        id: `unquoted_${Date.now()}`,
        time: Date.now(),
        amount: amountTiyin,
        account: { user_id: userId },
      },
    });
    expect(unquotedCreate.body.error.code).toBe(-31050);

    const expiredCreate = await paymeRequest().send({
      jsonrpc: '2.0',
      id: 17,
      method: 'CreateTransaction',
      params: {
        id: `expired_${Date.now()}`,
        time: Date.now() - 12 * 60 * 60 * 1000 - 1,
        amount: amountTiyin,
        account: { order_id: orderId, username },
      },
    });
    expect(expiredCreate.body.error.code).toBe(-31008);
  });

  it('creates idempotently, performs once, checks status, cancels and returns statements', async () => {
    const createParams = {
      id: paycomId,
      time: Date.now(),
      amount: amountTiyin,
      account: { order_id: orderId, username: username.toUpperCase() },
    };
    const firstCreate = await paymeRequest().send({
      jsonrpc: '2.0',
      id: 4,
      method: 'CreateTransaction',
      params: createParams,
    });
    const secondCreate = await paymeRequest().send({
      jsonrpc: '2.0',
      id: 5,
      method: 'CreateTransaction',
      params: createParams,
    });
    expect(firstCreate.body.result.state).toBe(1);
    expect(secondCreate.body.result.transaction).toBe(firstCreate.body.result.transaction);

    const conflictingOrder = await request(app)
      .post('/api/payments/create-order')
      .set('Authorization', `Bearer ${token}`)
      .send({ provider: 'PAYME', planType: 'MONTHLY', tier: 'PRO' });
    expect(conflictingOrder.status).toBe(200);
    const conflictingCreate = await paymeRequest().send({
      jsonrpc: '2.0',
      id: 15,
      method: 'CreateTransaction',
      params: {
        id: `payme_open_${Date.now()}`,
        time: Date.now(),
        amount: conflictingOrder.body.data.amountUzs * 100,
        account: { order_id: conflictingOrder.body.data.orderId, username },
      },
    });
    expect(conflictingCreate.body.error.code).toBe(-31099);

    const perform = () => paymeRequest().send({
      jsonrpc: '2.0',
      id: 6,
      method: 'PerformTransaction',
      params: { id: paycomId },
    });
    const [performFirst, performRetry] = await Promise.all([perform(), perform()]);
    expect(performFirst.body.result.state).toBe(2);
    expect(performRetry.body.result.state).toBe(2);
    expect(repository.getUserPlan(repository.getUserById(userId)!)).toBe('PRO');
    expect(
      repository.getUserTariffHistory(userId).filter((entry) => entry.status === 'ACTIVE')
    ).toHaveLength(1);

    const createAfterPerform = await paymeRequest().send({
      jsonrpc: '2.0',
      id: 16,
      method: 'CreateTransaction',
      params: createParams,
    });
    expect(createAfterPerform.body.result.state).toBe(2);

    const checked = await paymeRequest().send({
      jsonrpc: '2.0',
      id: 7,
      method: 'CheckTransaction',
      params: { id: paycomId },
    });
    expect(checked.body.result.state).toBe(2);

    const canceled = await paymeRequest().send({
      jsonrpc: '2.0',
      id: 8,
      method: 'CancelTransaction',
      params: { id: paycomId, reason: 5 },
    });
    expect(canceled.body.error.code).toBe(-31007);
    expect(repository.getUserPlan(repository.getUserById(userId)!)).toBe('PRO');

    const statement = await paymeRequest().send({
      jsonrpc: '2.0',
      id: 9,
      method: 'GetStatement',
      params: { from: 0, to: Date.now() + 1000 },
    });
    expect(statement.body.result.transactions).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: paycomId, state: 2 })])
    );
    expect(statement.body.result.transactions[0].account.username).toBe(username);
    expect(paymentDataStore.getTransactionById(`payme_${paycomId}`)?.status).toBe('SUCCESS');
  });

  it('cancels a created transaction before it is performed', async () => {
    const order = await request(app)
      .post('/api/payments/create-order')
      .set('Authorization', `Bearer ${token}`)
      .send({ provider: 'PAYME', planType: 'MONTHLY', tier: 'PRO', applyDiscount: false });
    expect(order.status).toBe(200);
    const pendingId = `payme_cancel_${Date.now()}`;
    const create = await paymeRequest().send({
      jsonrpc: '2.0',
      id: 10,
      method: 'CreateTransaction',
      params: {
        id: pendingId,
        time: Date.now(),
        amount: order.body.data.amountUzs * 100,
        account: { order_id: order.body.data.orderId, username },
      },
    });
    expect(create.body.result.state).toBe(1);

    const canceled = await paymeRequest().send({
      jsonrpc: '2.0',
      id: 11,
      method: 'CancelTransaction',
      params: { id: pendingId, reason: 5 },
    });
    expect(canceled.body.result.state).toBe(-1);
  });

  afterAll(() => {
    for (const [key, value] of previousEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
});
