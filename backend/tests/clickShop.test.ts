import crypto from 'node:crypto';
import request from 'supertest';
import { app } from '../src/app.js';
import { repository } from '../src/utils/repository.js';

const serviceIds = {
  pro_monthly: 'test-pro-monthly',
  pro_yearly: 'test-pro-yearly',
  max_monthly: 'test-max-monthly',
  max_yearly: 'test-max-yearly',
} as const;
const secret = 'click-shop-test-secret';
const merchantUserId = 'test-merchant-user';

type TestUser = { id: string; username: string; token: string };

function signature(parts: Array<string | number>): string {
  return crypto.createHash('md5').update(parts.join('')).digest('hex');
}

function preparePayload(clickTransactionId: string, merchantTransactionId: string, amount: number, serviceId: string) {
  const signTime = '2026-01-02 03:04:05';
  return {
    click_trans_id: clickTransactionId,
    service_id: serviceId,
    merchant_user_id: merchantUserId,
    merchant_trans_id: merchantTransactionId,
    amount: String(amount),
    action: '0',
    sign_time: signTime,
    sign_string: signature([
      clickTransactionId,
      serviceId,
      secret,
      merchantTransactionId,
      amount,
      0,
      signTime,
    ]),
  };
}

function completePayload(
  clickTransactionId: string,
  merchantTransactionId: string,
  merchantPrepareId: string,
  amount: number,
  serviceId: string,
  error = 0,
) {
  const signTime = '2026-01-02 03:04:05';
  return {
    click_trans_id: clickTransactionId,
    service_id: serviceId,
    merchant_user_id: merchantUserId,
    merchant_trans_id: merchantTransactionId,
    merchant_prepare_id: merchantPrepareId,
    amount: String(amount),
    action: '1',
    error: String(error),
    sign_time: signTime,
    sign_string: signature([
      clickTransactionId,
      serviceId,
      secret,
      merchantTransactionId,
      merchantPrepareId,
      amount,
      1,
      signTime,
    ]),
  };
}

async function registerUser(label: string): Promise<TestUser> {
  const username = `click_${label}_${crypto.randomUUID().slice(0, 8)}`;
  const response = await request(app).post('/api/auth/register').send({
    displayName: 'Click Test User',
    username,
    loginOrEmail: `${username}@mathcity.ai`,
    password: 'Password123!',
    confirmPassword: 'Password123!',
  });
  expect(response.status).toBe(201);
  return {
    id: response.body.data.user.id,
    username,
    token: response.body.data.token,
  };
}

async function createOrder(user: TestUser, planType = 'MONTHLY', tier = 'PRO', applyDiscount?: boolean) {
  return request(app)
    .post('/api/payments/create-order')
    .set('Authorization', `Bearer ${user.token}`)
    .send({ provider: 'CLICK', planType, tier, username: user.username, applyDiscount });
}

describe('Click Shop API', () => {
  const previousEnvironment = new Map<string, string | undefined>();
  const billingEnvironment = {
    BILLING_CLICK_ENABLED: 'true',
    CLICK_MERCHANT_ID: 'test-merchant',
    CLICK_SECRET_KEY: secret,
    CLICK_MERCHANT_USER_ID: merchantUserId,
    CLICK_SERVICE_ID_PRO_MONTHLY: serviceIds.pro_monthly,
    CLICK_SERVICE_ID_PRO_YEARLY: serviceIds.pro_yearly,
    CLICK_SERVICE_ID_MAX_MONTHLY: serviceIds.max_monthly,
    CLICK_SERVICE_ID_MAX_YEARLY: serviceIds.max_yearly,
  };

  beforeAll(() => {
    for (const [key, value] of Object.entries(billingEnvironment)) {
      previousEnvironment.set(key, process.env[key]);
      process.env[key] = value;
    }
  });

  afterAll(() => {
    for (const [key, value] of previousEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('prepares and completes a quoted order once; retries return already-paid', async () => {
    const user = await registerUser('complete');
    const orderResponse = await createOrder(user);
    expect(orderResponse.status).toBe(200);
    const { orderId, amountUzs } = orderResponse.body.data;
    const clickTransactionId = `click-${crypto.randomUUID()}`;
    const prepare = preparePayload(clickTransactionId, orderId, amountUzs, serviceIds.pro_monthly);
    const preparedResponse = await request(app).post('/api/payments/click/prepare').send(prepare);
    expect(preparedResponse.body.error).toBe(0);
    const prepareRetry = await request(app).post('/api/payments/click/prepare').send(prepare);
    expect(prepareRetry.body.error).toBe(0);
    expect(prepareRetry.body.merchant_prepare_id).toBe(preparedResponse.body.merchant_prepare_id);

    const complete = completePayload(
      clickTransactionId,
      orderId,
      preparedResponse.body.merchant_prepare_id,
      amountUzs,
      serviceIds.pro_monthly,
    );
    const completedResponse = await request(app).post('/api/payments/click/complete').send(complete);
    expect(completedResponse.body.error).toBe(0);
    expect(repository.getUserPlan(repository.getUserById(user.id)!)).toBe('PRO');

    const retry = await request(app).post('/api/payments/click/complete').send(complete);
    expect(retry.body.error).toBe(-4);
    const paidPrepareRetry = await request(app).post('/api/payments/click/prepare').send(prepare);
    expect(paidPrepareRetry.body.error).toBe(-4);
  });

  it('rejects invalid signatures, incorrect amounts, invalid actions, and unknown identifiers', async () => {
    const user = await registerUser('validation');
    const orderResponse = await createOrder(user, 'MONTHLY', 'PRO', false);
    const { orderId, amountUzs } = orderResponse.body.data;
    const clickTransactionId = `click-${crypto.randomUUID()}`;
    const prepare = preparePayload(clickTransactionId, orderId, amountUzs, serviceIds.pro_monthly);

    const badSignature = await request(app)
      .post('/api/payments/click/prepare')
      .send({ ...prepare, sign_string: 'not-a-valid-signature' });
    expect(badSignature.body.error).toBe(-1);

    const wrongAmount = preparePayload(clickTransactionId, orderId, amountUzs + 1, serviceIds.pro_monthly);
    const amountResponse = await request(app).post('/api/payments/click/prepare').send(wrongAmount);
    expect(amountResponse.body.error).toBe(-2);

    const wrongAction = await request(app)
      .post('/api/payments/click/prepare')
      .send({ ...prepare, action: '1' });
    expect(wrongAction.body.error).toBe(-3);

    const unknownUser = preparePayload(clickTransactionId, 'not-a-user', amountUzs, serviceIds.pro_monthly);
    const unknownUserResponse = await request(app).post('/api/payments/click/prepare').send(unknownUser);
    expect(unknownUserResponse.body.error).toBe(-5);

    const unknownTransaction = completePayload(
      clickTransactionId,
      orderId,
      'missing-prepare-id',
      amountUzs,
      serviceIds.pro_monthly,
    );
    const unknownTransactionResponse = await request(app)
      .post('/api/payments/click/complete')
      .send(unknownTransaction);
    expect(unknownTransactionResponse.body.error).toBe(-6);
  });

  it('supports case-insensitive catalog username callbacks and does not accept user IDs', async () => {
    const user = await registerUser('catalog');
    const clickTransactionId = `click-${crypto.randomUUID()}`;
    const prepare = preparePayload(
      clickTransactionId,
      user.username.toUpperCase(),
      20300,
      serviceIds.pro_monthly,
    );
    const preparedResponse = await request(app).post('/api/payments/click/prepare').send(prepare);
    expect(preparedResponse.body.error).toBe(0);
    expect(preparedResponse.body.merchant_prepare_id).toEqual(expect.any(String));
    expect(preparedResponse.body.merchant_prepare_id).not.toBe(user.username);

    const complete = completePayload(
      clickTransactionId,
      user.username.toUpperCase(),
      preparedResponse.body.merchant_prepare_id,
      20300,
      serviceIds.pro_monthly,
    );
    const completedResponse = await request(app).post('/api/payments/click/complete').send(complete);
    expect(completedResponse.body.error).toBe(0);

    const legacyUserId = preparePayload(
      `legacy-${crypto.randomUUID()}`,
      user.id,
      20300,
      serviceIds.pro_monthly,
    );
    const legacyResponse = await request(app).post('/api/payments/click/prepare').send(legacyUserId);
    expect(legacyResponse.body.error).toBe(-5);
  });

  it('resolves each username catalog plan from its configured service ID', async () => {
    const catalogCases = [
      { plan: 'pro_monthly', service: serviceIds.pro_monthly, planType: 'MONTHLY', tier: 'PRO', amount: 29000 },
      { plan: 'pro_yearly', service: serviceIds.pro_yearly, planType: 'YEARLY', tier: 'PRO', amount: 348000 },
      { plan: 'max_monthly', service: serviceIds.max_monthly, planType: 'MAX_MONTHLY', tier: 'MAX', amount: 56000 },
      { plan: 'max_yearly', service: serviceIds.max_yearly, planType: 'MAX_YEARLY', tier: 'MAX', amount: 672000 },
    ] as const;

    for (const testCase of catalogCases) {
      const user = await registerUser(`catalog-${testCase.plan}`);
      await repository.markNewUserDiscountUsed(user.id);
      const clickTransactionId = `click-catalog-${crypto.randomUUID()}`;
      const prepared = await request(app).post('/api/payments/click/prepare').send(
        preparePayload(clickTransactionId, user.username.toUpperCase(), testCase.amount, testCase.service),
      );
      expect(prepared.body.error).toBe(0);
      expect(prepared.body.merchant_prepare_id).toEqual(expect.any(String));
      expect(prepared.body.merchant_prepare_id).not.toBe(user.username);

      const completed = await request(app).post('/api/payments/click/complete').send(
        completePayload(
          clickTransactionId,
          user.username.toUpperCase(),
          prepared.body.merchant_prepare_id,
          testCase.amount,
          testCase.service,
        ),
      );
      expect(completed.body.error).toBe(0);
      expect(repository.getUserPlan(repository.getUserById(user.id)!)).toBe(testCase.tier);
      const activeTariff = repository.getUserTariffHistory(user.id).find((entry) => entry.status === 'ACTIVE');
      expect(activeTariff?.plan).toBe(testCase.tier);
      expect(activeTariff?.period).toBe(testCase.plan.endsWith('yearly') ? 'YEARLY' : 'MONTHLY');
    }
  });

  it('cancels failed provider payments and handles concurrent completion idempotently', async () => {
    const canceledUser = await registerUser('canceled');
    const canceledOrder = await createOrder(canceledUser);
    const canceledOrderId = canceledOrder.body.data.orderId;
    const canceledAmount = canceledOrder.body.data.amountUzs;
    const canceledClickId = `click-${crypto.randomUUID()}`;
    const canceledPrepare = await request(app)
      .post('/api/payments/click/prepare')
      .send(preparePayload(canceledClickId, canceledOrderId, canceledAmount, serviceIds.pro_monthly));
    const canceledComplete = await request(app)
      .post('/api/payments/click/complete')
      .send(completePayload(
        canceledClickId,
        canceledOrderId,
        canceledPrepare.body.merchant_prepare_id,
        canceledAmount,
        serviceIds.pro_monthly,
        -1,
      ));
    expect(canceledComplete.body.error).toBe(-9);

    const erroredUser = await registerUser('provider-error');
    const erroredOrder = await createOrder(erroredUser);
    const erroredOrderId = erroredOrder.body.data.orderId;
    const erroredAmount = erroredOrder.body.data.amountUzs;
    const erroredClickId = `click-${crypto.randomUUID()}`;
    const erroredPrepare = await request(app)
      .post('/api/payments/click/prepare')
      .send(preparePayload(erroredClickId, erroredOrderId, erroredAmount, serviceIds.pro_monthly));
    const erroredComplete = await request(app)
      .post('/api/payments/click/complete')
      .send(completePayload(
        erroredClickId,
        erroredOrderId,
        erroredPrepare.body.merchant_prepare_id,
        erroredAmount,
        serviceIds.pro_monthly,
        1,
      ));
    expect(erroredComplete.body.error).toBe(-9);
    expect(repository.getUserPlan(repository.getUserById(erroredUser.id)!)).toBe('FREE');

    const raceUser = await registerUser('race');
    const raceOrder = await createOrder(raceUser);
    const raceOrderId = raceOrder.body.data.orderId;
    const raceAmount = raceOrder.body.data.amountUzs;
    const raceClickId = `click-${crypto.randomUUID()}`;
    const racePrepare = await request(app)
      .post('/api/payments/click/prepare')
      .send(preparePayload(raceClickId, raceOrderId, raceAmount, serviceIds.pro_monthly));
    const raceComplete = completePayload(
      raceClickId,
      raceOrderId,
      racePrepare.body.merchant_prepare_id,
      raceAmount,
      serviceIds.pro_monthly,
    );
    const results = await Promise.all([
      request(app).post('/api/payments/click/complete').send(raceComplete),
      request(app).post('/api/payments/click/complete').send(raceComplete),
    ]);
    expect(results.map((result) => result.body.error).sort()).toEqual([-4, 0]);
    expect(repository.getUserTariffHistory(raceUser.id).filter((entry) => entry.status === 'ACTIVE')).toHaveLength(1);
  });

  it('locks all four catalog plan prices for discounted and regular checkout', async () => {
    const cases = [
      { plan: 'MONTHLY', tier: 'PRO', base: 29000, discounted: 20300 },
      { plan: 'YEARLY', tier: 'PRO', base: 348000, discounted: 243600 },
      { plan: 'MAX_MONTHLY', tier: 'MAX', base: 56000, discounted: 39200 },
      { plan: 'MAX_YEARLY', tier: 'MAX', base: 672000, discounted: 470400 },
    ] as const;

    for (const testCase of cases) {
      const discountedUser = await registerUser(`discount-${testCase.plan}`);
      const discountedOrder = await createOrder(discountedUser, testCase.plan, testCase.tier);
      expect(discountedOrder.body.data.amountUzs).toBe(testCase.discounted);

      const regularUser = await registerUser(`regular-${testCase.plan}`);
      const regularOrder = await createOrder(regularUser, testCase.plan, testCase.tier, false);
      expect(regularOrder.body.data.amountUzs).toBe(testCase.base);
    }
  });
});
