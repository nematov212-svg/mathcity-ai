import crypto from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';

const secret = 'click-callback-test-secret';
const merchantUserId = 'click-callback-test-merchant';
const serviceIds = {
  pro_monthly: 'click-callback-pro-monthly',
  pro_yearly: 'click-callback-pro-yearly',
  max_monthly: 'click-callback-max-monthly',
  max_yearly: 'click-callback-max-yearly',
} as const;

function signature(parts: Array<string | number>): string {
  return crypto.createHash('md5').update(parts.join('')).digest('hex');
}

export async function activatePlanViaClick(
  app: Express,
  token: string,
  tier: 'PRO' | 'MAX',
  planType: 'MONTHLY' | 'YEARLY' = 'MONTHLY',
) {
  Object.assign(process.env, {
    BILLING_CLICK_ENABLED: 'true',
    CLICK_MERCHANT_ID: 'click-callback-test',
    CLICK_SECRET_KEY: secret,
    CLICK_MERCHANT_USER_ID: merchantUserId,
    CLICK_SERVICE_ID_PRO_MONTHLY: serviceIds.pro_monthly,
    CLICK_SERVICE_ID_PRO_YEARLY: serviceIds.pro_yearly,
    CLICK_SERVICE_ID_MAX_MONTHLY: serviceIds.max_monthly,
    CLICK_SERVICE_ID_MAX_YEARLY: serviceIds.max_yearly,
  });

  const orderResponse = await request(app)
    .post('/api/payments/create-order')
    .set('Authorization', `Bearer ${token}`)
    .send({ provider: 'CLICK', tier, planType, applyDiscount: false });
  if (orderResponse.status !== 200) {
    throw new Error(`Click test order creation failed: ${orderResponse.status}`);
  }

  const { orderId, amountUzs } = orderResponse.body.data as { orderId: string; amountUzs: number };
  const serviceId = serviceIds[`${tier.toLowerCase()}_${planType.toLowerCase()}` as keyof typeof serviceIds];
  const clickTransactionId = `click-test-${crypto.randomUUID()}`;
  const signTime = new Date().toISOString();
  const prepare = {
    click_trans_id: clickTransactionId,
    service_id: serviceId,
    merchant_user_id: merchantUserId,
    merchant_trans_id: orderId,
    amount: String(amountUzs),
    action: '0',
    sign_time: signTime,
    sign_string: signature([
      clickTransactionId,
      serviceId,
      secret,
      orderId,
      amountUzs,
      0,
      signTime,
    ]),
  };
  const prepareResponse = await request(app).post('/api/payments/click/prepare').send(prepare);
  if (prepareResponse.body.error !== 0) {
    throw new Error(`Click test prepare failed: ${prepareResponse.body.error}`);
  }

  const completeSignTime = new Date().toISOString();
  const merchantPrepareId = prepareResponse.body.merchant_prepare_id as string;
  const complete = {
    click_trans_id: clickTransactionId,
    service_id: serviceId,
    merchant_user_id: merchantUserId,
    merchant_trans_id: orderId,
    merchant_prepare_id: merchantPrepareId,
    amount: String(amountUzs),
    action: '1',
    error: '0',
    sign_time: completeSignTime,
    sign_string: signature([
      clickTransactionId,
      serviceId,
      secret,
      orderId,
      merchantPrepareId,
      amountUzs,
      1,
      completeSignTime,
    ]),
  };
  const completeResponse = await request(app).post('/api/payments/click/complete').send(complete);
  if (completeResponse.body.error !== 0) {
    throw new Error(`Click test complete failed: ${completeResponse.body.error}`);
  }

  const statusResponse = await request(app)
    .get('/api/subscriptions/status')
    .set('Authorization', `Bearer ${token}`);
  if (statusResponse.status !== 200) {
    throw new Error(`Subscription status lookup failed: ${statusResponse.status}`);
  }
  return statusResponse.body.data;
}
