import { Router, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import crypto from 'crypto';
import { z } from 'zod';
import { authMiddleware, AuthenticatedRequest } from '../../middleware/auth.js';
import { repository } from '../../utils/repository.js';
import { paymentDataStore } from './paymentStore.js';
import { config } from '../../config/env.js';
import { getAuthoritativeBillingPrice, normalizePlanId } from '../../billing/pricing.service.js';
import type { BillingPlanId } from '../../billing/pricing.service.js';
import {
  cancelPaymeTransaction,
  cancelClickTransaction,
  createPaymeTransaction,
  createPaymeCatalogTransaction,
  expirePaymeTransactionIfDue,
  getClickPreparedTransaction,
  getPaymeStatement,
  getProviderTransaction,
  getStoredQuote,
  prepareClickTransaction,
  persistPaymentQuote,
  recordPaymentEvent,
  settleProviderPayment,
} from '../../billing/billing.persistence.js';
import { isDatabaseHealthy } from '../../db/client.js';
import { createRateLimiter } from '../../middleware/rateLimit.js';

export const paymentsRouter = Router();
export const billingRouter = Router();

const usernameLookupRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 10,
  message: 'So‘rovlar soni cheklangan. Birozdan so‘ng qayta urinib ko‘ring.',
  keyGenerator: (req) => req.ip || req.socket.remoteAddress || 'anonymous-billing',
});

const USERNAME_NOT_FOUND = "MathCity AI foydalanuvchisi topilmadi. Username'ni tekshirib, qayta urinib ko‘ring.";
const PAYME_CATALOG_PLAN_IDS: BillingPlanId[] = [
  'pro_monthly',
  'pro_yearly',
  'max_monthly',
  'max_yearly',
];
type ClickQuote = {
  id: string;
  userId: string;
  planId: string;
  provider: string;
  baseAmountUzs: number;
  discountAmountUzs: number;
  finalAmountUzs: number;
  discountExpiresAt: Date | null;
  status: string;
  expiresAt: Date;
};
type TestClickPreparation = {
  id: string;
  clickTransactionId: string;
  quote: ClickQuote;
  status: 'PENDING' | 'COMPLETED' | 'CANCELED';
};
const testClickPreparations = new Map<string, TestClickPreparation>();

const paymeCallbackRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 180,
  message: 'Payme callback so‘rovlari limiti oshdi.',
  keyGenerator: (req) => req.ip || req.socket.remoteAddress || 'anonymous-payme',
});

// Click Business Merchant Credentials from environment
const CLICK_PLAN_IDS = ['pro_monthly', 'pro_yearly', 'max_monthly', 'max_yearly'] as const;
const getClickServiceIds = (): Record<string, string> => ({
  pro_monthly: (process.env.CLICK_SERVICE_ID_PRO_MONTHLY || '').trim(),
  pro_yearly: (process.env.CLICK_SERVICE_ID_PRO_YEARLY || '').trim(),
  max_monthly: (process.env.CLICK_SERVICE_ID_MAX_MONTHLY || '').trim(),
  max_yearly: (process.env.CLICK_SERVICE_ID_MAX_YEARLY || '').trim(),
});

function getClickServiceId(planId: string): string {
  return getClickServiceIds()[normalizePlanId(planId)];
}

function getClickPlanId(serviceId: unknown) {
  const serviceIds = getClickServiceIds();
  return CLICK_PLAN_IDS.find((planId) => serviceIds[planId] && serviceIds[planId] === String(serviceId));
}

const hasClickCredentials = () =>
  Boolean(
    process.env.CLICK_MERCHANT_ID?.trim() &&
    process.env.CLICK_SECRET_KEY?.trim() &&
    process.env.CLICK_MERCHANT_USER_ID?.trim() &&
    CLICK_PLAN_IDS.every((planId) => getClickServiceIds()[planId]) &&
    new Set(Object.values(getClickServiceIds())).size === CLICK_PLAN_IDS.length
  ) && process.env.CLICK_SECRET_KEY !== 'mathcity_click_secret_key_demo';

const isClickBillingEnabled = () =>
  process.env.BILLING_CLICK_ENABLED === 'true' && hasClickCredentials();

function getPaymeMerchantKey(): string {
  if (process.env.NODE_ENV === 'test') {
    return (process.env.PAYME_TEST_KEY || process.env.PAYME_KEY || '').trim();
  }
  if (process.env.PAYME_MODE === 'sandbox') {
    return (process.env.PAYME_TEST_KEY || '').trim();
  }
  return (process.env.PAYME_KEY || '').trim();
}

const isPaymeBillingEnabled = () =>
  process.env.BILLING_PAYME_ENABLED === 'true' && getPaymeMerchantKey().length > 0;

async function findPaymeCatalogPrice(user: Awaited<ReturnType<typeof repository.getUserByUsernameAsync>>, amountTiyin: number) {
  if (!user || !Number.isSafeInteger(amountTiyin) || amountTiyin <= 0 || amountTiyin % 100 !== 0) {
    return null;
  }
  const prices = await Promise.all(PAYME_CATALOG_PLAN_IDS.map(async (planId) => ({
    planId,
    price: await getAuthoritativeBillingPrice(user, planId),
  })));
  const matches = prices.filter(({ price }) => price.final_amount * 100 === amountTiyin);
  return matches.length === 1 ? matches[0] : null;
}

// Helper: Check if merchant onboarding is live
function isMerchantLive(): boolean {
  return isClickBillingEnabled() && hasClickCredentials();
}

// Helper: MD5 hashing for Click signature validation
function generateClickSignature(params: (string | number)[]): string {
  return crypto.createHash('md5').update(params.join('')).digest('hex');
}

function clickSignatureMatches(received: unknown, expected: string): boolean {
  if (typeof received !== 'string' || !/^[a-f0-9]{32}$/i.test(received)) return false;
  const receivedBytes = Buffer.from(received, 'hex');
  const expectedBytes = Buffer.from(expected, 'hex');
  return receivedBytes.length === expectedBytes.length &&
    crypto.timingSafeEqual(receivedBytes, expectedBytes);
}

function clickEventPayload(body: unknown): Prisma.InputJsonValue {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {};
  const { sign_string: _signature, ...payload } = body as Record<string, unknown>;
  return JSON.parse(JSON.stringify(payload));
}

function clickError(res: Response, code: number, note: string) {
  return res.json({ error: code, error_note: note });
}

function getTestQuoteFromOrder(order: ReturnType<typeof paymentDataStore.getOrder>): ClickQuote | null {
  if (!order) return null;
  const planId: BillingPlanId =
    order.planType === 'MAX_MONTHLY' ? 'max_monthly' :
      order.planType === 'MAX_YEARLY' ? 'max_yearly' :
        order.planType === 'YEARLY' ? 'pro_yearly' : 'pro_monthly';
  return {
    id: order.id,
    userId: order.userId,
    planId,
    provider: order.provider === 'PAYME' ? 'PAYME' : 'CLICK',
    baseAmountUzs: order.amountUzs,
    discountAmountUzs: 0,
    finalAmountUzs: order.amountUzs,
    discountExpiresAt: null,
    status: order.status === 'PAID' ? 'PAID' : order.status,
    expiresAt: new Date(new Date(order.createdAt).getTime() + 12 * 60 * 60 * 1000),
  };
}

// 1. Create Payment Order & Generate Certified Click or Payme Checkout
const createOrderSchema = z.object({
  provider: z.enum(['CLICK', 'PAYME', 'CLICK_BUSINESS', 'UZCARD_HUMO_CLICK', 'VISA_MASTERCARD_CLICK', 'CLICK_APP']).default('CLICK'),
  planType: z.string().default('MONTHLY'),
  tier: z.enum(['PRO', 'MAX']).optional(),
  plan: z.string().optional(),
  username: z.string().trim().min(1).max(64).optional(),
  paymentMethod: z.string().optional(),
  applyDiscount: z.boolean().optional(),
  amount: z.number().optional(),
  requestedPrice: z.number().optional(),
});

paymentsRouter.post('/username-lookup', usernameLookupRateLimiter, async (req: Request, res: Response) => {
  const username = z.string().trim().min(1).max(64).safeParse(req.body?.username);
  if (!username.success) {
    return res.status(400).json({ success: false, error: USERNAME_NOT_FOUND });
  }
  const user = await repository.getUserByUsernameAsync(username.data);
  if (!user) return res.status(404).json({ success: false, error: USERNAME_NOT_FOUND });
  return res.json({ success: true, data: { found: true } });
});

paymentsRouter.post('/create-order', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!isDatabaseHealthy() && process.env.NODE_ENV !== 'test') {
    return res.status(503).json({ success: false, error: 'Billing database is unavailable.' });
  }
  const parse = createOrderSchema.safeParse(req.body);
  const requestedProvider = parse.success ? parse.data.provider : 'CLICK';
  const isPaymeRequest = requestedProvider === 'PAYME';
  if ((isPaymeRequest && !isPaymeBillingEnabled()) || (!isPaymeRequest && !isClickBillingEnabled())) {
    return res.status(503).json({
      success: false,
      error: 'To‘lov integratsiyasi hozircha yoqilmagan.',
      providerEnabled: false,
    });
  }
  if (isPaymeRequest && !process.env.PAYME_MERCHANT_ID?.trim()) {
    return res.status(503).json({
      success: false,
      error: 'Payme merchant ID sozlanmagan.',
      providerEnabled: false,
    });
  }
  const authenticatedUser = req.user!;
  const username = parse.success
    ? (parse.data.username || authenticatedUser.username || '')
    : (authenticatedUser.username || '');
  const user = username
    ? await repository.getUserByUsernameAsync(username)
    : undefined;
  if (!user || user.id !== authenticatedUser.id) {
    return res.status(404).json({ success: false, error: USERNAME_NOT_FOUND });
  }
  const rawPlanType = parse.success ? parse.data.planType.toUpperCase() : 'MONTHLY';
  const explicitTier = parse.success
    ? (parse.data.tier || (parse.data.plan ? (parse.data.plan.toUpperCase() as 'PRO' | 'MAX') : undefined))
    : undefined;
  const isMaxPlan = explicitTier === 'MAX' || rawPlanType.includes('MAX');
  const isYearly = rawPlanType.includes('YEAR');
  const targetTier = isMaxPlan ? 'MAX' : 'PRO';

  // Prevent downgrade if user is already MAX
  if (!isMaxPlan && repository.isUserMax(user)) {
    return res.status(400).json({
      success: false,
      error: 'Siz allaqachon eng yuqori MAX tarifidasiz. Tarifni pasaytirish mumkin emas.',
    });
  }

  const providerReq = parse.success ? parse.data.provider : 'CLICK';
  const isPayme = providerReq === 'PAYME';
  const provider = isPayme ? 'PAYME' : 'CLICK_BUSINESS';

  // Calculate authoritative pricing for user
  const planId = normalizePlanId(
    `${isMaxPlan ? 'max' : 'pro'}_${isYearly ? 'yearly' : 'monthly'}`
  );
  const pricing = await getAuthoritativeBillingPrice(user, planId);

  const requestedDiscount = parse.success ? parse.data.applyDiscount : undefined;
  const rawRequestedPrice = parse.success ? (parse.data.requestedPrice || parse.data.amount) : undefined;

  const newUserElig = repository.isNewUserDiscountEligible(user);
  const isEligibleForDiscount = pricing.discount_available;

  const isClaimingDiscount = requestedDiscount === true ||
    (rawRequestedPrice !== undefined && rawRequestedPrice < pricing.base_price);
  if (isClaimingDiscount && !isEligibleForDiscount) {
    return res.status(400).json({
      success: false,
      error: 'Chegirma muddati tugagan yoki ushbu hisob uchun amal qilmaydi.',
      details: newUserElig.reason || 'Chegirma muddati tugagan yoki ushbu hisob uchun amal qilmaydi.',
    });
  }

  const amountUzs = requestedDiscount === false
    ? pricing.base_price
    : pricing.final_amount;
  const isDiscountApplied = amountUzs < pricing.base_price;

  const appBase = process.env.APP_BASE_URL || (config.isProduction ? 'https://mathcity-ai-web.onrender.com' : 'http://localhost:8085');
  const returnUrl = `${appBase}/#/kids/profile`;

  const orderId = `order_${crypto.randomUUID().slice(0, 8)}_${Date.now()}`;

  let checkoutUrl = '';
  if (isPayme) {
    const paymeMerchant = process.env.PAYME_MERCHANT_ID!.trim();
    const paymeParams = `m=${paymeMerchant}&ac.order_id=${orderId}&ac.username=${encodeURIComponent(user.username || '')}&a=${amountUzs * 100}`;
    const base64Data = Buffer.from(paymeParams).toString('base64');
    checkoutUrl = `https://checkout.paycom.uz/${base64Data}`;
  } else {
    const serviceId = getClickServiceId(planId);
    const merchantId = process.env.CLICK_MERCHANT_ID || '';
    checkoutUrl = `https://my.click.uz/services/pay?service_id=${serviceId}&merchant_id=${merchantId}&amount=${amountUzs}&transaction_param=${orderId}&return_url=${encodeURIComponent(returnUrl)}`;
  }

  const orderPlanType = isMaxPlan ? (isYearly ? 'MAX_YEARLY' : 'MAX_MONTHLY') : (isYearly ? 'YEARLY' : 'MONTHLY');
  try {
    await persistPaymentQuote({
      id: orderId,
      userId: user.id,
      planId,
      provider: isPayme ? 'PAYME' : 'CLICK',
      baseAmountUzs: pricing.base_price,
      discountAmountUzs: pricing.base_price - amountUzs,
      finalAmountUzs: amountUzs,
      discountExpiresAt: pricing.discount_expires_at ? new Date(pricing.discount_expires_at) : null,
      checkoutUrl,
      expiresAt: new Date(Date.now() + (isPayme ? 12 * 60 * 60 : 30 * 60) * 1000),
    });
  } catch (error) {
    console.error('[Billing] Failed to persist payment quote:', error);
    return res.status(503).json({ success: false, error: 'To‘lov buyurtmasini saqlab bo‘lmadi.' });
  }
  if (!isDatabaseHealthy()) {
    paymentDataStore.createOrder(
      user.id,
      amountUzs,
      checkoutUrl,
      provider,
      orderPlanType,
      isDiscountApplied,
      orderId
    );
  }

  const planDisplayName = isMaxPlan
    ? (isYearly ? 'MathCity Max 1 Yillik' : 'MathCity Max 1 Oylik')
    : (isYearly ? 'MathCity Pro 1 Yillik' : 'MathCity Pro 1 Oylik');

  return res.json({
    success: true,
    data: {
      orderId,
      amountUzs,
      currency: 'UZS',
      checkoutUrl,
      provider,
      planType: orderPlanType,
      planName: planDisplayName,
      isSandbox: !isMerchantLive(),
      instructions: isPayme
        ? 'To‘lov Payme rasmiy xavfsiz sahifasi orqali yakunlanadi.'
        : 'To‘lov Click Business rasmiy sertifikatlangan sahifasi orqali xavfsiz yakunlanadi.',
    },
  });
});

// Backward compatible endpoint for create-invoice
paymentsRouter.post('/click/create-invoice', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!isClickBillingEnabled()) {
    return res.status(503).json({ success: false, error: 'Click to‘lov integratsiyasi hozircha yoqilmagan.' });
  }
  const user = req.user!;
  if (!isDatabaseHealthy() && process.env.NODE_ENV !== 'test') {
    return res.status(503).json({ success: false, error: 'Billing database is unavailable.' });
  }
  const username = user.username
    ? await repository.getUserByUsernameAsync(user.username)
    : undefined;
  if (!username || username.id !== user.id) {
    return res.status(404).json({ success: false, error: USERNAME_NOT_FOUND });
  }
  const price = await getAuthoritativeBillingPrice(username, 'pro_monthly');
  const amountUzs = price.final_amount;
  const orderId = `order_${crypto.randomUUID().slice(0, 8)}_${Date.now()}`;
  const serviceId = getClickServiceId('pro_monthly');
  const merchantId = process.env.CLICK_MERCHANT_ID || '';
  const appBase = process.env.APP_BASE_URL || (config.isProduction ? 'https://mathcity-ai-web.onrender.com' : 'http://localhost:8085');
  const returnUrl = `${appBase}/#/kids/profile`;
  const checkoutUrl = `https://my.click.uz/services/pay?service_id=${serviceId}&merchant_id=${merchantId}&amount=${amountUzs}&transaction_param=${orderId}&return_url=${encodeURIComponent(returnUrl)}`;

  try {
    await persistPaymentQuote({
      id: orderId,
      userId: user.id,
      planId: 'pro_monthly',
      provider: 'CLICK',
      baseAmountUzs: price.base_price,
      discountAmountUzs: price.discount_amount,
      finalAmountUzs: amountUzs,
      discountExpiresAt: price.discount_expires_at ? new Date(price.discount_expires_at) : null,
      checkoutUrl,
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    });
  } catch (error) {
    console.error('[Billing] Failed to persist Click invoice:', error);
    return res.status(503).json({ success: false, error: 'To‘lov buyurtmasini saqlab bo‘lmadi.' });
  }
  if (!isDatabaseHealthy()) {
    paymentDataStore.createOrder(
      user.id,
      amountUzs,
      checkoutUrl,
      'CLICK_BUSINESS',
      'MONTHLY',
      price.discount_available,
      orderId
    );
  }

  return res.json({
    success: true,
    data: {
      orderId,
      amountUzs,
      currency: 'UZS',
      checkoutUrl,
      provider: 'CLICK_BUSINESS',
      planName: 'MathCity Pro',
      isSandbox: !isMerchantLive(),
    },
  });
});

// 2. Click Prepare Callback (Action 0)
// Called authoritatively by Click server
paymentsRouter.post('/click/prepare', async (req: Request, res: Response) => {
  const body = req.body || {};
  const clickTransactionId = String(body.click_trans_id || '');
  const merchantTransactionId = String(body.merchant_trans_id || '').trim();
  const serviceId = String(body.service_id || '');
  const merchantUserId = String(body.merchant_user_id || '');
  const amountUzs = Number(body.amount);
  const action = String(body.action ?? '');

  try {
    await recordPaymentEvent({
      provider: 'CLICK',
      method: 'PREPARE',
      payload: clickEventPayload(body),
      ipAddress: req.ip,
    });
  } catch (eventError) {
    console.error('[Billing] Failed to record Click prepare event:', eventError);
    return clickError(res, -5, 'Callbackni saqlab bo‘lmadi');
  }

  if (!isClickBillingEnabled()) return clickError(res, -9, 'Click integration disabled');
  if (!isDatabaseHealthy() && process.env.NODE_ENV !== 'test') {
    return clickError(res, -5, 'Billing database is unavailable');
  }
  if (action !== '0') return clickError(res, -3, 'Action mismatch');

  const expectedSign = generateClickSignature([
    body.click_trans_id,
    body.service_id,
    process.env.CLICK_SECRET_KEY || '',
    body.merchant_trans_id,
    body.amount,
    body.action,
    body.sign_time,
  ]);
  if (!clickSignatureMatches(body.sign_string, expectedSign)) {
    return clickError(res, -1, 'SIGN CHECK FAILED');
  }
  if (merchantUserId !== (process.env.CLICK_MERCHANT_USER_ID || '').trim()) {
    return clickError(res, -5, 'Merchant user ID mismatch');
  }
  if (!clickTransactionId || !merchantTransactionId || !Number.isSafeInteger(amountUzs) || amountUzs <= 0) {
    return clickError(res, -5, 'Buyurtma topilmadi');
  }

  if (isDatabaseHealthy()) {
    const existing = await getProviderTransaction('CLICK', clickTransactionId);
    if (existing) {
      if (existing.status === 'COMPLETED') return clickError(res, -4, 'Already paid');
      if (existing.status === 'CANCELED') return clickError(res, -9, 'Payment was canceled');
      const prepared = await getClickPreparedTransaction(existing.id);
      if (!prepared?.quote) return clickError(res, -6, 'Prepared transaction not found');
      const user = repository.getUserById(prepared.userId) ||
        await repository.ensureUserLoaded(prepared.userId);
      if (
        !user ||
        getClickServiceId(prepared.quote.planId) !== serviceId ||
        prepared.amountUzs !== amountUzs ||
        (merchantTransactionId !== prepared.quote.id &&
          user.username?.toLowerCase() !== merchantTransactionId.toLowerCase())
      ) {
        return clickError(res, -5, 'Prepared transaction does not match callback');
      }
      return res.json({
        click_trans_id: body.click_trans_id,
        merchant_trans_id: body.merchant_trans_id,
        merchant_prepare_id: prepared.id,
        error: 0,
        error_note: 'Success',
      });
    }
  } else {
    const existing = Array.from(testClickPreparations.values())
      .find((preparation) => preparation.clickTransactionId === clickTransactionId);
    if (existing) {
      if (existing.status === 'COMPLETED') return clickError(res, -4, 'Already paid');
      if (existing.status === 'CANCELED') return clickError(res, -9, 'Payment was canceled');
      const user = repository.getUserById(existing.quote.userId);
      if (
        getClickServiceId(existing.quote.planId) !== serviceId ||
        existing.quote.finalAmountUzs !== amountUzs ||
        (merchantTransactionId !== existing.quote.id &&
          user?.username?.toLowerCase() !== merchantTransactionId.toLowerCase())
      ) {
        return clickError(res, -5, 'Prepared transaction does not match callback');
      }
      return res.json({
        click_trans_id: body.click_trans_id,
        merchant_trans_id: body.merchant_trans_id,
        merchant_prepare_id: existing.id,
        error: 0,
        error_note: 'Success',
      });
    }
  }

  let quote: ClickQuote | null = isDatabaseHealthy()
    ? await getStoredQuote(merchantTransactionId)
    : getTestQuoteFromOrder(paymentDataStore.getOrder(merchantTransactionId));
  let catalogUser: Awaited<ReturnType<typeof repository.getUserByUsernameAsync>> | undefined;
  let planId: BillingPlanId | undefined;
  if (!quote) {
    catalogUser = await repository.getUserByUsernameAsync(merchantTransactionId);
    planId = getClickPlanId(serviceId);
    if (!catalogUser || !planId) return clickError(res, -5, 'Buyurtma yoki username topilmadi');
    const price = await getAuthoritativeBillingPrice(catalogUser, planId);
    if (amountUzs !== price.final_amount) return clickError(res, -2, 'Noto‘g‘ri to‘lov summasi');
    const quoteId = crypto.randomUUID();
    try {
      await persistPaymentQuote({
        id: quoteId,
        userId: catalogUser.id,
        planId,
        provider: 'CLICK',
        baseAmountUzs: price.base_price,
        discountAmountUzs: price.discount_amount,
        finalAmountUzs: price.final_amount,
        discountExpiresAt: price.discount_expires_at ? new Date(price.discount_expires_at) : null,
        checkoutUrl: '',
        expiresAt: new Date(Date.now() + 12 * 60 * 60 * 1000),
      });
      if (isDatabaseHealthy()) {
        quote = await getStoredQuote(quoteId);
      } else {
        const planType = planId === 'max_monthly' ? 'MAX_MONTHLY' :
          planId === 'max_yearly' ? 'MAX_YEARLY' :
            planId === 'pro_yearly' ? 'YEARLY' : 'MONTHLY';
        paymentDataStore.createOrder(
          catalogUser.id,
          price.final_amount,
          '',
          'CLICK_BUSINESS',
          planType,
          price.discount_available,
          quoteId
        );
        quote = {
          id: quoteId,
          userId: catalogUser.id,
          planId,
          provider: 'CLICK',
          baseAmountUzs: price.base_price,
          discountAmountUzs: price.discount_amount,
          finalAmountUzs: price.final_amount,
          discountExpiresAt: price.discount_expires_at ? new Date(price.discount_expires_at) : null,
          status: 'PENDING',
          expiresAt: new Date(Date.now() + 12 * 60 * 60 * 1000),
        };
      }
    } catch (persistError) {
      console.error('[Billing] Failed to create Click catalog quote:', persistError);
      return clickError(res, -5, 'To‘lov buyurtmasini saqlab bo‘lmadi');
    }
  }

  if (!quote || quote.provider !== 'CLICK') return clickError(res, -5, 'Buyurtma topilmadi');
  if (getClickServiceId(quote.planId) !== serviceId) return clickError(res, -5, 'Service ID mos kelmadi');
  if (quote.finalAmountUzs !== amountUzs) return clickError(res, -2, 'Noto‘g‘ri to‘lov summasi');
  if (quote.expiresAt <= new Date() || quote.status !== 'PENDING') {
    return clickError(res, quote.status === 'PAID' ? -4 : -9, 'Buyurtma faol emas');
  }
  const user = catalogUser ||
    repository.getUserById(quote.userId) ||
    await repository.ensureUserLoaded(quote.userId);
  if (!user) return clickError(res, -5, 'Foydalanuvchi topilmadi');
  if (merchantTransactionId !== quote.id && user.username?.toLowerCase() !== merchantTransactionId.toLowerCase()) {
    return clickError(res, -5, 'Buyurtma yoki username topilmadi');
  }

  if (isDatabaseHealthy()) {
    try {
      const prepared = await prepareClickTransaction({
        clickTransactionId,
        quoteId: quote.id,
        amountUzs,
        payload: clickEventPayload(body),
      });
      if (prepared.status === 'COMPLETED') return clickError(res, -4, 'Already paid');
      if (prepared.status !== 'PENDING') return clickError(res, -9, 'Payment was canceled');
      return res.json({
        click_trans_id: body.click_trans_id,
        merchant_trans_id: body.merchant_trans_id,
        merchant_prepare_id: prepared.id,
        error: 0,
        error_note: 'Success',
      });
    } catch (prepareError) {
      const message = prepareError instanceof Error ? prepareError.message : 'Prepare failed';
      return clickError(res, message.includes('already paid') ? -4 : -5, message);
    }
  }

  const existing = Array.from(testClickPreparations.values())
    .find((preparation) => preparation.clickTransactionId === clickTransactionId);
  if (existing) {
    if (existing.quote.id !== quote.id) return clickError(res, -5, 'Click transaction is already assigned');
    if (existing.status === 'COMPLETED') return clickError(res, -4, 'Already paid');
    if (existing.status === 'CANCELED') return clickError(res, -9, 'Payment was canceled');
    return res.json({
      click_trans_id: body.click_trans_id,
      merchant_trans_id: body.merchant_trans_id,
      merchant_prepare_id: existing.id,
      error: 0,
      error_note: 'Success',
    });
  }
  const quotePreparation = Array.from(testClickPreparations.values())
    .find((preparation) => preparation.quote.id === quote!.id && preparation.status === 'PENDING');
  if (quotePreparation) return clickError(res, -5, 'Payment quote already has a prepared transaction');
  const order = paymentDataStore.getOrder(quote.id);
  if (!order || order.userId !== user.id) return clickError(res, -5, 'Buyurtma topilmadi');
  const preparedId = crypto.randomUUID();
  testClickPreparations.set(preparedId, {
    id: preparedId,
    clickTransactionId,
    quote,
    status: 'PENDING',
  });
  return res.json({
    click_trans_id: body.click_trans_id,
    merchant_trans_id: body.merchant_trans_id,
    merchant_prepare_id: preparedId,
    error: 0,
    error_note: 'Success',
  });
});

// 3. Click Complete Callback (Action 1)
// Called authoritatively by Click server upon genuine user payment completion
paymentsRouter.post('/click/complete', async (req: Request, res: Response) => {
  const body = req.body || {};
  const clickTransactionId = String(body.click_trans_id || '');
  const merchantTransactionId = String(body.merchant_trans_id || '').trim();
  const preparedId = String(body.merchant_prepare_id || '');
  const serviceId = String(body.service_id || '');
  const merchantUserId = String(body.merchant_user_id || '');
  const amountUzs = Number(body.amount);

  try {
    await recordPaymentEvent({
      provider: 'CLICK',
      method: 'COMPLETE',
      payload: clickEventPayload(body),
      ipAddress: req.ip,
    });
  } catch (eventError) {
    console.error('[Billing] Failed to record Click complete event:', eventError);
    return clickError(res, -5, 'Callbackni saqlab bo‘lmadi');
  }

  if (!isClickBillingEnabled()) return clickError(res, -9, 'Click integration disabled');
  if (!isDatabaseHealthy() && process.env.NODE_ENV !== 'test') {
    return clickError(res, -5, 'Billing database is unavailable');
  }

  const expectedSign = generateClickSignature([
    body.click_trans_id,
    body.service_id,
    process.env.CLICK_SECRET_KEY || '',
    body.merchant_trans_id,
    body.merchant_prepare_id,
    body.amount,
    body.action,
    body.sign_time,
  ]);
  if (!clickSignatureMatches(body.sign_string, expectedSign)) {
    return clickError(res, -1, 'SIGN CHECK FAILED');
  }
  if (String(body.action ?? '') !== '1') return clickError(res, -3, 'Action mismatch');
  if (merchantUserId !== (process.env.CLICK_MERCHANT_USER_ID || '').trim()) {
    return clickError(res, -5, 'Merchant user ID mismatch');
  }
  const providerErrorCode = Number(body.error);
  if (!Number.isInteger(providerErrorCode)) {
    return clickError(res, -3, 'Invalid provider error code');
  }
  if (!clickTransactionId || !preparedId || !Number.isSafeInteger(amountUzs) || amountUzs <= 0) {
    return clickError(res, -6, 'Transaction not found');
  }

  if (isDatabaseHealthy()) {
    const prepared = await getClickPreparedTransaction(preparedId);
    if (!prepared || prepared.provider !== 'CLICK' || !prepared.quote) {
      return clickError(res, -6, 'Prepared transaction not found');
    }
    const quote = prepared.quote;
    const user = repository.getUserById(prepared.userId) ||
      await repository.ensureUserLoaded(prepared.userId);
    if (!user) return clickError(res, -5, 'Foydalanuvchi topilmadi');
    if (
      prepared.providerTransactionId !== clickTransactionId ||
      (merchantTransactionId !== quote.id &&
        user.username?.toLowerCase() !== merchantTransactionId.toLowerCase())
    ) {
      return clickError(res, -6, 'Prepared transaction does not match callback');
    }
    if (getClickServiceId(quote.planId) !== serviceId) {
      return clickError(res, -5, 'Service ID mos kelmadi');
    }
    if (prepared.amountUzs !== amountUzs || quote.finalAmountUzs !== amountUzs) {
      return clickError(res, -2, 'Noto‘g‘ri to‘lov summasi');
    }
    if (prepared.status === 'COMPLETED') return clickError(res, -4, 'Already paid');
    if (prepared.status === 'CANCELED' || quote.status === 'CANCELED') {
      return clickError(res, -9, 'Payment was canceled');
    }
    if (providerErrorCode !== 0) {
      const canceled = await cancelClickTransaction({
        preparedTransactionId: prepared.id,
        clickTransactionId,
        payload: clickEventPayload(body),
      });
      return canceled === 'ALREADY_PAID'
        ? clickError(res, -4, 'Already paid')
        : clickError(res, -9, 'To‘lov provayder tomonidan bekor qilindi');
    }

    try {
      const settlement = await settleProviderPayment({
        provider: 'CLICK',
        providerTransactionId: clickTransactionId,
        quoteId: quote.id,
        amountUzs,
        payload: clickEventPayload(body),
      });
      if (settlement.idempotent) return clickError(res, -4, 'Already paid');
      await repository.syncVerifiedSubscription(settlement.userId);
      return res.json({
        click_trans_id: body.click_trans_id,
        merchant_trans_id: body.merchant_trans_id,
        merchant_confirm_id: `conf_${clickTransactionId}`,
        error: 0,
        error_note: 'Success',
      });
    } catch (settlementError) {
      const message = settlementError instanceof Error ? settlementError.message : 'To‘lovni tasdiqlab bo‘lmadi';
      return clickError(res, message.includes('canceled') ? -9 : -5, message);
    }
  }

  const prepared = testClickPreparations.get(preparedId);
  if (
    !prepared ||
    prepared.clickTransactionId !== clickTransactionId ||
    (merchantTransactionId !== prepared.quote.id &&
      repository.getUserById(prepared.quote.userId)?.username?.toLowerCase() !== merchantTransactionId.toLowerCase())
  ) {
    return clickError(res, -6, 'Prepared transaction not found');
  }
  if (getClickServiceId(prepared.quote.planId) !== serviceId) {
    return clickError(res, -5, 'Service ID mos kelmadi');
  }
  if (prepared.quote.finalAmountUzs !== amountUzs) {
    return clickError(res, -2, 'Noto‘g‘ri to‘lov summasi');
  }
  if (prepared.status === 'COMPLETED') return clickError(res, -4, 'Already paid');
  if (prepared.status === 'CANCELED') return clickError(res, -9, 'Payment was canceled');
  if (providerErrorCode !== 0) {
    prepared.status = 'CANCELED';
    paymentDataStore.updateOrderStatus(prepared.quote.id, 'CANCELED');
    return clickError(res, -9, 'To‘lov provayder tomonidan bekor qilindi');
  }

  const user = repository.getUserById(prepared.quote.userId);
  if (!user) return clickError(res, -5, 'Foydalanuvchi topilmadi');
  const isMaxTier = prepared.quote.planId.startsWith('max_');
  const isYearly = prepared.quote.planId.endsWith('_yearly');
  const targetTier: 'PRO' | 'MAX' = isMaxTier ? 'MAX' : 'PRO';
  const billingCycle: 'MONTHLY' | 'YEARLY' = isYearly ? 'YEARLY' : 'MONTHLY';
  try {
    const appliedTariff = repository.applyTariff(user.id, targetTier, billingCycle, {
      provider: 'CLICK',
      orderId: clickTransactionId,
      source: 'PAYMENT',
    });
    paymentDataStore.recordTransaction({
      orderId: prepared.quote.id,
      transactionId: clickTransactionId,
      userId: user.id,
      clickTransId: clickTransactionId,
      planTier: targetTier,
      billingCycle,
      periodDays: isYearly ? 365 : 30,
      source: 'paid',
      amountUzs,
      feeUzs: -1,
      netAmountUzs: 0,
      status: 'SUCCESS',
      paymentMethod: 'CLICK',
      provider: 'CLICK',
      maskedCard: 'Click Wallet / Karta',
      settled: false,
    });
    paymentDataStore.attachTransactionExpiry(
      clickTransactionId,
      appliedTariff.planExpiresAt,
      appliedTariff.totalDays
    );
    paymentDataStore.updateOrderStatus(prepared.quote.id, 'PAID');
    prepared.status = 'COMPLETED';
    if (prepared.quote.discountAmountUzs > 0) repository.markNewUserDiscountUsed(user.id);
  } catch (settlementError) {
    return clickError(
      res,
      -5,
      settlementError instanceof Error ? settlementError.message : 'To‘lovni tasdiqlab bo‘lmadi'
    );
  }

  return res.json({
    click_trans_id: body.click_trans_id,
    merchant_trans_id: body.merchant_trans_id,
    merchant_confirm_id: `conf_${clickTransactionId}`,
    error: 0,
    error_note: 'Success',
  });
});

// 4. Payment Order Status Check Endpoint
paymentsRouter.get('/status/:orderId', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!isDatabaseHealthy() && process.env.NODE_ENV !== 'test') {
    return res.status(503).json({ success: false, error: 'Billing database is unavailable.' });
  }
  const orderId = req.params.orderId as string;
  const user = req.user!;
  const storedQuote = isDatabaseHealthy() ? await getStoredQuote(orderId) : null;
  const order = storedQuote ? undefined : paymentDataStore.getOrder(orderId);
  const ownerId = order?.userId || storedQuote?.userId;

  if ((!order && !storedQuote) || ownerId !== user.id) {
    return res.status(404).json({ success: false, error: 'To‘lov buyurtmasi topilmadi.' });
  }

  return res.json({
    success: true,
    data: {
      orderId: order?.id || storedQuote?.id || '',
      status: order?.status || (storedQuote?.status === 'PAID' ? 'PAID' : storedQuote?.status),
      amountUzs: order?.amountUzs || storedQuote?.finalAmountUzs,
      updatedAt: order?.updatedAt || storedQuote?.createdAt,
      isProActive: storedQuote
        ? storedQuote.status === 'PAID'
        : user.subscription.status === 'PRO_ACTIVE',
    },
  });
});

// 5. Payment Order Confirmation / Verification Endpoint (Post-Checkout Callback/Verify)
paymentsRouter.post('/confirm-order', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (!isDatabaseHealthy() && process.env.NODE_ENV !== 'test') {
    return res.status(503).json({ success: false, error: 'Billing database is unavailable.' });
  }
  const { orderId } = req.body;
  const user = req.user!;
  const storedQuote = isDatabaseHealthy() ? await getStoredQuote(String(orderId || '')) : null;
  const order = storedQuote ? undefined : paymentDataStore.getOrder(orderId);
  const ownerId = order?.userId || storedQuote?.userId;

  if ((!order && !storedQuote) || ownerId !== user.id) {
    return res.status(404).json({ success: false, error: 'To‘lov buyurtmasi topilmadi.' });
  }
  return res.json({
    success: true,
    data: {
      orderId: order?.id || storedQuote?.id || '',
      status: order?.status || (storedQuote?.status === 'PAID' ? 'PAID' : storedQuote?.status),
      activated: storedQuote
        ? storedQuote.status === 'PAID'
        : order?.status === 'PAID',
      isProActive: storedQuote
        ? storedQuote.status === 'PAID'
        : order?.status === 'PAID',
      message: (storedQuote ? storedQuote.status === 'PAID' : order?.status === 'PAID')
        ? 'To‘lov provayder tomonidan tasdiqlangan.'
        : 'To‘lov hali provayder tomonidan tasdiqlanmagan.',
    },
  });
});

// 6. Payme Merchant JSON-RPC Webhook (/api/payments/payme & /api/payments/payme/webhook)
interface PaymeTxRecord {
  id: string;
  paycomId: string;
  orderId: string;
  userId: string;
  username: string;
  amountTiyin: number;
  state: number; // 1 = created, 2 = performed, -1 = canceled before, -2 = canceled after
  createTime: number;
  performTime: number;
  cancelTime: number;
  reason?: number;
  planTier: 'PRO' | 'MAX';
  billingCycle: 'MONTHLY' | 'YEARLY';
}
const paymeTxStore = new Map<string, PaymeTxRecord>();

function verifyPaymeBasicAuth(req: Request): boolean {
  const configuredKey = getPaymeMerchantKey();
  const authHeader = String(req.headers.authorization || '');
  if (!configuredKey) return false;
  if (!authHeader.startsWith('Basic ')) return false;
  try {
    const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf8');
    const separator = decoded.indexOf(':');
    if (separator < 0 || decoded.slice(0, separator) !== 'Paycom') return false;
    const suppliedKey = Buffer.from(decoded.slice(separator + 1));
    const expectedKey = Buffer.from(configuredKey);
    return suppliedKey.length === expectedKey.length && crypto.timingSafeEqual(suppliedKey, expectedKey);
  } catch {
    return false;
  }
}

async function handlePersistentPayme(
  req: Request,
  res: Response,
  id: unknown,
  method: string,
  params: any,
  rpcErr: (code: number, messageUz: string, data?: string) => Response
): Promise<Response> {
  const account = params?.account || {};
  const username = String(account.username || '').trim();
  const orderId = String(account.order_id || '').trim();
  const amountTiyin = Number(params?.amount);
  const paycomId = String(params?.id || '').trim();

  const quote = orderId ? await getStoredQuote(orderId) : null;
  const user = username
    ? await repository.getUserByUsernameAsync(username)
    : undefined;

  if (username && !user) return rpcErr(-31050, USERNAME_NOT_FOUND, 'username');
  if (quote && user && quote.userId !== user.id) return rpcErr(-31050, USERNAME_NOT_FOUND, 'username');

  if (method === 'CheckPerformTransaction') {
    if (!user) return rpcErr(-31050, USERNAME_NOT_FOUND, 'username');
    if (!Number.isSafeInteger(amountTiyin) || amountTiyin <= 0) {
      return rpcErr(-31001, 'To‘lov summasi noto‘g‘ri', 'amount');
    }
    let planId: string;
    if (orderId) {
      if (!quote || quote.provider !== 'PAYME' || quote.expiresAt <= new Date() || quote.status !== 'PENDING') {
        return rpcErr(-31050, 'Buyurtma muddati tugagan yoki faol emas', 'order_id');
      }
      if (amountTiyin !== quote.finalAmountUzs * 100) {
        return rpcErr(-31001, 'To‘lov summasi narxga mos emas', 'amount');
      }
      planId = quote.planId;
    } else {
      const catalogPrice = await findPaymeCatalogPrice(user, amountTiyin);
      if (!catalogPrice) return rpcErr(-31001, 'To‘lov summasi tarif narxiga mos emas', 'amount');
      planId = catalogPrice.planId;
    }
    if (repository.isUserMax(user) && !planId.startsWith('max_')) {
      return rpcErr(-31050, 'Foydalanuvchida MAX tarifi faol', 'username');
    }
    return res.json({ jsonrpc: '2.0', id: id ?? null, result: { allow: true } });
  }

  if (method === 'CreateTransaction') {
    if (!paycomId) return rpcErr(-32602, 'Payme transaction id yetishmayapti');
    const createTime = Number(params?.time);
    if (!Number.isSafeInteger(createTime) || createTime <= 0) {
      return rpcErr(-32602, 'Payme transaction time is invalid');
    }
    if (createTime > Date.now() || Date.now() - createTime > 12 * 60 * 60 * 1000) {
      return rpcErr(-31008, 'Payme tranzaksiyasi 12 soatlik muddati o‘tgan');
    }
    if (!user) return rpcErr(-31050, USERNAME_NOT_FOUND, 'username');
    if (!Number.isSafeInteger(amountTiyin) || amountTiyin <= 0 || amountTiyin % 100 !== 0) {
      return rpcErr(-31001, 'To‘lov summasi narxga mos emas', 'amount');
    }
    const existing = await getProviderTransaction('PAYME', paycomId);
    if (existing) {
      if (
        existing.userId !== user.id ||
        existing.amountUzs * 100 !== amountTiyin ||
        (orderId && existing.quoteId !== orderId)
      ) {
        return rpcErr(-31001, 'Payme tranzaksiya ma’lumotlari mos kelmadi');
      }
      const metadata = existing.metadata && typeof existing.metadata === 'object' && !Array.isArray(existing.metadata)
        ? existing.metadata as Record<string, unknown>
        : {};
      return res.json({
        jsonrpc: '2.0',
        id: id ?? null,
        result: {
          create_time: Number(metadata.createTime) || existing.createdAt.getTime(),
          transaction: existing.id,
          state: Number(metadata.state) || (existing.status === 'COMPLETED' ? 2 : existing.status === 'CANCELED' ? -1 : 1),
          perform_time: Number(metadata.performTime) || 0,
          cancel_time: Number(metadata.cancelTime) || 0,
          reason: typeof metadata.reason === 'number' ? metadata.reason : null,
        },
      });
    }

    try {
      let transaction: Awaited<ReturnType<typeof createPaymeTransaction>>;
      if (orderId) {
        if (!quote || quote.provider !== 'PAYME' || quote.expiresAt <= new Date() || quote.status !== 'PENDING') {
          return rpcErr(-31050, 'Buyurtma muddati tugagan yoki faol emas', 'order_id');
        }
        if (amountTiyin !== quote.finalAmountUzs * 100) {
          return rpcErr(-31001, 'To‘lov summasi narxga mos emas', 'amount');
        }
        if (repository.isUserMax(user) && !quote.planId.startsWith('max_')) {
          return rpcErr(-31050, 'Foydalanuvchida MAX tarifi faol', 'username');
        }
        transaction = await createPaymeTransaction({
          paycomId,
          quoteId: quote.id,
          amountTiyin,
          createTime,
          username,
        });
      } else {
        const catalogPrice = await findPaymeCatalogPrice(user, amountTiyin);
        if (!catalogPrice) return rpcErr(-31001, 'To‘lov summasi tarif narxiga mos emas', 'amount');
        if (repository.isUserMax(user) && !catalogPrice.planId.startsWith('max_')) {
          return rpcErr(-31050, 'Foydalanuvchida MAX tarifi faol', 'username');
        }
        const quoteId = `payme_catalog_${crypto.randomUUID()}`;
        transaction = await createPaymeCatalogTransaction({
          paycomId,
          userId: user.id,
          username: user.username || username,
          planId: catalogPrice.planId,
          quoteId,
          amountTiyin,
          createTime,
          baseAmountUzs: catalogPrice.price.base_price,
          discountAmountUzs: catalogPrice.price.discount_amount,
          finalAmountUzs: catalogPrice.price.final_amount,
          discountExpiresAt: catalogPrice.price.discount_expires_at
            ? new Date(catalogPrice.price.discount_expires_at)
            : null,
          expiresAt: new Date(createTime + 12 * 60 * 60 * 1000),
        });
      }
      const metadata = transaction.metadata && typeof transaction.metadata === 'object' && !Array.isArray(transaction.metadata)
        ? transaction.metadata as Record<string, unknown>
        : {};
      const state = Number(metadata.state) || (transaction.status === 'COMPLETED' ? 2 : 1);
      const metadataReason = metadata.reason;
      return res.json({
        jsonrpc: '2.0',
        id: id ?? null,
        result: {
          create_time: Number(metadata.createTime) || transaction.createdAt.getTime(),
          transaction: transaction.id,
          state,
          perform_time: Number(metadata.performTime) || 0,
          cancel_time: Number(metadata.cancelTime) || 0,
          reason: typeof metadataReason === 'number' ? metadataReason : null,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Tranzaksiyani yaratib bo‘lmadi';
      return rpcErr(
        message.includes('amount') ? -31001 :
          message.includes('Open Payme transaction') ? -31099 :
            message.includes('username') ? -31050 : -31008,
        message
      );
    }
  }

  if (method === 'PerformTransaction') {
    const transaction = paycomId ? await getProviderTransaction('PAYME', paycomId) : null;
    if (!transaction) return rpcErr(-31003, 'Payme tranzaksiyasi topilmadi');
    if (transaction.status === 'CANCELED' || transaction.status === 'REFUNDED') {
      return rpcErr(-31008, 'Bekor qilingan tranzaksiyani bajarib bo‘lmaydi');
    }
    const transactionMetadata = transaction.metadata && typeof transaction.metadata === 'object' && !Array.isArray(transaction.metadata)
      ? transaction.metadata as Record<string, unknown>
      : {};
    const createTime = Number(transactionMetadata.createTime) || transaction.createdAt.getTime();
    if (Date.now() - createTime > 12 * 60 * 60 * 1000) {
      return rpcErr(-31008, 'Payme tranzaksiyasi 12 soatlik muddati o‘tgan');
    }
    if (!transaction.quoteId) return rpcErr(-31003, 'To‘lov buyurtmasi topilmadi');
    try {
      const result = await settleProviderPayment({
        provider: 'PAYME',
        providerTransactionId: paycomId,
        quoteId: transaction.quoteId,
        amountUzs: transaction.amountUzs,
        payload: req.body,
      });
      await repository.syncVerifiedSubscription(result.userId);
      return res.json({
        jsonrpc: '2.0',
        id: id ?? null,
        result: {
          transaction: transaction.id,
          perform_time: result.performTime,
          state: 2,
        },
      });
    } catch (error) {
      return rpcErr(-31008, error instanceof Error ? error.message : 'To‘lovni bajarib bo‘lmadi');
    }
  }

  if (method === 'CancelTransaction') {
    if (!paycomId) return rpcErr(-32602, 'Payme transaction id yetishmayapti');
    const existing = await getProviderTransaction('PAYME', paycomId);
    if (!existing) return rpcErr(-31003, 'Payme tranzaksiyasi topilmadi');
    if (existing.status === 'COMPLETED' || existing.status === 'REFUNDED') {
      return rpcErr(-31007, 'Bajarilgan to‘lovni bekor qilib bo‘lmaydi; qaytarish uchun Payme kabinetidan foydalaning.');
    }
    try {
      const result = await cancelPaymeTransaction({
        providerTransactionId: paycomId,
        reason: Number(params?.reason) || 1,
        payload: req.body,
        cancelTime: Date.now(),
      });
      await repository.syncVerifiedSubscription(result.userId);
      return res.json({
        jsonrpc: '2.0',
        id: id ?? null,
        result: {
          transaction: result.transactionId,
          cancel_time: result.cancelTime,
          state: result.state,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Tranzaksiyani bekor qilib bo‘lmadi';
      return rpcErr(
        message.includes('not found') ? -31003 : message.includes('already performed') ? -31007 : -31008,
        message
      );
    }
  }

  if (method === 'CheckTransaction') {
    const transaction = paycomId ? await getProviderTransaction('PAYME', paycomId) : null;
    if (!transaction) return rpcErr(-31003, 'Payme tranzaksiyasi topilmadi');
    const metadata = transaction.metadata && typeof transaction.metadata === 'object' && !Array.isArray(transaction.metadata)
      ? transaction.metadata as Record<string, unknown>
      : {};
    return res.json({
      jsonrpc: '2.0',
      id: id ?? null,
      result: {
        create_time: Number(metadata.createTime) || transaction.createdAt.getTime(),
        perform_time: Number(metadata.performTime) || transaction.paidAt?.getTime() || 0,
        cancel_time: Number(metadata.cancelTime) || 0,
        transaction: transaction.id,
        state: Number(metadata.state) || (
          transaction.status === 'COMPLETED' ? 2 :
            transaction.status === 'CANCELED' ? -1 :
              transaction.status === 'REFUNDED' ? -2 : 1
        ),
        reason: metadata.reason ?? null,
      },
    });
  }

  if (method === 'GetStatement') {
    const from = Number(params?.from);
    const to = Number(params?.to);
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || from > to) {
      return rpcErr(-32602, 'Payme statement interval is invalid');
    }
    const transactions = await getPaymeStatement(from, to);
    return res.json({
      jsonrpc: '2.0',
      id: id ?? null,
      result: {
        transactions: transactions.map((transaction) => {
          const metadata = transaction.metadata && typeof transaction.metadata === 'object' && !Array.isArray(transaction.metadata)
            ? transaction.metadata as Record<string, unknown>
            : {};
          return {
            id: transaction.providerTransactionId,
            time: Number(metadata.createTime) || transaction.createdAt.getTime(),
            amount: transaction.amountUzs * 100,
            account: metadata.account && typeof metadata.account === 'object'
              ? metadata.account
              : { order_id: transaction.quoteId || '' },
            create_time: Number(metadata.createTime) || transaction.createdAt.getTime(),
            perform_time: Number(metadata.performTime) || transaction.paidAt?.getTime() || 0,
            cancel_time: Number(metadata.cancelTime) || 0,
            transaction: transaction.id,
            state: Number(metadata.state) || (
              transaction.status === 'COMPLETED' ? 2 :
                transaction.status === 'CANCELED' ? -1 :
                  transaction.status === 'REFUNDED' ? -2 : 1
            ),
            reason: metadata.reason ?? null,
          };
        }),
      },
    });
  }

  return rpcErr(-32601, 'Qo‘llab-quvvatlanmaydigan Payme metodi');
}

const paymeCallbackHandler = async (req: Request, res: Response) => {
  const { id, method, params } = req.body || {};
  const rpcErr = (code: number, messageUz: string, data?: string) =>
    res.json({
      jsonrpc: '2.0',
      id: id ?? null,
      error: { code, message: { uz: messageUz, ru: messageUz, en: messageUz }, data },
    });

  try {
    await recordPaymentEvent({
      provider: 'PAYME',
      method: String(method || 'UNKNOWN'),
      payload: req.body,
      ipAddress: req.ip,
    });
  } catch {
    return rpcErr(-32400, 'To‘lov so‘rovini saqlab bo‘lmadi');
  }

  if (!verifyPaymeBasicAuth(req)) {
    return rpcErr(-32504, 'Ruxsat etilmagan (Payme auth xatosi)');
  }

  if (!isPaymeBillingEnabled()) {
    return rpcErr(-32504, 'Payme to‘lov integratsiyasi hozircha yoqilmagan');
  }

  if (!isDatabaseHealthy() && process.env.NODE_ENV !== 'test') {
    return rpcErr(-32400, 'Billing database is unavailable');
  }

  if (
    !req.body ||
    typeof req.body !== 'object' ||
    Array.isArray(req.body) ||
    (req.body.jsonrpc !== undefined && req.body.jsonrpc !== '2.0') ||
    !Number.isSafeInteger(id) ||
    typeof method !== 'string' ||
    method.trim().length === 0 ||
    !params ||
    typeof params !== 'object' ||
    Array.isArray(params)
  ) {
    return rpcErr(-32600, 'JSON-RPC so‘rovi noto‘g‘ri');
  }

  if (isDatabaseHealthy()) {
    const paycomId = String(params?.id || '').trim();
    if (paycomId) await expirePaymeTransactionIfDue(paycomId);
    return handlePersistentPayme(req, res, id, String(method || ''), params, rpcErr);
  }

  const paycomId = String(params?.id || '').trim();
  const pendingPaymeTransaction = paycomId ? paymeTxStore.get(paycomId) : undefined;
  if (
    pendingPaymeTransaction?.state === 1 &&
    Date.now() - pendingPaymeTransaction.createTime >= 12 * 60 * 60 * 1000
  ) {
    pendingPaymeTransaction.state = -1;
    pendingPaymeTransaction.cancelTime = Date.now();
    pendingPaymeTransaction.reason = 4;
    paymentDataStore.updateOrderStatus(pendingPaymeTransaction.orderId, 'CANCELED');
    paymentDataStore.updateTransactionStatus(pendingPaymeTransaction.id, 'CANCELED');
  }

  const resolveOrderAndUser = (account: any) => {
    const orderKey = String(account?.order_id || '').trim();
    const order = orderKey ? paymentDataStore.getOrder(orderKey) : undefined;
    const username = String(account?.username || '').trim();
    const user = username
      ? repository.getUserByUsername(username)
      : undefined;
    const usernameMismatch = Boolean(order && user && order.userId !== user.id);
    return { orderKey, order, user, usernameMismatch };
  };

  if (method === 'CheckPerformTransaction') {
    const { orderKey, order, user, usernameMismatch } = resolveOrderAndUser(params?.account);
    if (!user) return rpcErr(-31050, USERNAME_NOT_FOUND, 'username');
    if (usernameMismatch) return rpcErr(-31050, USERNAME_NOT_FOUND, 'username');
    const amountTiyin = Number(params?.amount);
    if (!Number.isSafeInteger(amountTiyin) || amountTiyin <= 0) {
      return rpcErr(-31001, 'To‘lov summasi noto‘g‘ri', 'amount');
    }
    let planId: string;
    if (orderKey) {
      if (!order || order.provider !== 'PAYME' || order.status !== 'PENDING') {
        return rpcErr(-31050, 'Buyurtma topilmadi yoki faol emas', 'order_id');
      }
      if (amountTiyin !== order.amountUzs * 100) {
        return rpcErr(-31001, 'To‘lov summasi buyurtmaga mos emas', 'amount');
      }
      planId = order.planType.includes('MAX')
        ? (order.planType.includes('YEAR') ? 'max_yearly' : 'max_monthly')
        : (order.planType.includes('YEAR') ? 'pro_yearly' : 'pro_monthly');
    } else {
      const catalogPrice = await findPaymeCatalogPrice(user, amountTiyin);
      if (!catalogPrice) return rpcErr(-31001, 'To‘lov summasi tarif narxiga mos emas', 'amount');
      planId = catalogPrice.planId;
    }
    if (repository.isUserMax(user) && !planId.startsWith('max_')) {
      return rpcErr(-31050, 'Foydalanuvchida allaqachon MAX tarifi faol', 'username');
    }
    return res.json({ jsonrpc: '2.0', id: id ?? null, result: { allow: true } });
  }

  if (method === 'CreateTransaction') {
    const paycomId = String(params?.id || '').trim();
    if (!paycomId) return rpcErr(-32602, 'Payme transaction id yetishmayapti');

    const amountTiyin = Number(params?.amount);
    const requestOrderKey = String(params?.account?.order_id || '').trim();
    const { order: requestedOrder, user, usernameMismatch } = resolveOrderAndUser(params?.account);
    if (!user) return rpcErr(-31050, USERNAME_NOT_FOUND, 'username');
    if (usernameMismatch) return rpcErr(-31050, USERNAME_NOT_FOUND, 'username');
    const existing = paymeTxStore.get(paycomId);
    if (existing) {
      if (
        existing.userId !== user.id ||
        existing.amountTiyin !== amountTiyin ||
        (requestOrderKey && existing.orderId !== requestOrderKey)
      ) {
        return rpcErr(-31001, 'Payme tranzaksiya ma’lumotlari mos kelmadi');
      }
      return res.json({
        jsonrpc: '2.0',
        id: id ?? null,
        result: {
          create_time: existing.createTime,
          transaction: existing.id,
          state: existing.state,
          perform_time: existing.performTime,
          cancel_time: existing.cancelTime,
          reason: existing.reason ?? null,
        },
      });
    }
    const createTime = Number(params?.time);
    if (!Number.isSafeInteger(createTime) || createTime <= 0) {
      return rpcErr(-32602, 'Payme transaction time is invalid');
    }
    if (createTime > Date.now() || Date.now() - createTime > 12 * 60 * 60 * 1000) {
      return rpcErr(-31008, 'Payme tranzaksiyasi 12 soatlik muddati o‘tgan');
    }
    let order = requestedOrder;
    let catalogPrice: Awaited<ReturnType<typeof findPaymeCatalogPrice>> = null;
    let catalogPlanId: BillingPlanId | null = null;
    if (requestOrderKey) {
      if (!order || order.provider !== 'PAYME' || order.status !== 'PENDING') {
        return rpcErr(-31050, 'Buyurtma topilmadi yoki faol emas', 'order_id');
      }
      catalogPlanId = order.planType.includes('MAX')
        ? (order.planType.includes('YEAR') ? 'max_yearly' : 'max_monthly')
        : (order.planType.includes('YEAR') ? 'pro_yearly' : 'pro_monthly');
    } else {
      catalogPrice = await findPaymeCatalogPrice(user, amountTiyin);
      if (!catalogPrice) return rpcErr(-31001, 'To‘lov summasi tarif narxiga mos emas', 'amount');
      catalogPlanId = catalogPrice.planId;
    }
    if (repository.isUserMax(user) && !catalogPlanId?.startsWith('max_')) {
      return rpcErr(-31050, 'Foydalanuvchida allaqachon MAX tarifi faol', 'username');
    }
    if (Array.from(paymeTxStore.values()).some((tx) =>
      tx.userId === user.id && tx.state === 1 && Date.now() - tx.createTime <= 12 * 60 * 60 * 1000
    )) {
      return rpcErr(-31099, 'Foydalanuvchida ochiq Payme tranzaksiyasi mavjud');
    }
    if (!order && catalogPrice && catalogPlanId) {
      const planType = catalogPlanId === 'max_yearly' ? 'MAX_YEARLY' :
        catalogPlanId === 'max_monthly' ? 'MAX_MONTHLY' :
          catalogPlanId === 'pro_yearly' ? 'YEARLY' : 'MONTHLY';
      order = paymentDataStore.createOrder(
        user.id,
        catalogPrice.price.final_amount,
        '',
        'PAYME',
        planType,
        catalogPrice.price.discount_available,
        `payme_catalog_${crypto.randomUUID()}`,
      );
    }
    if (!order || order.provider !== 'PAYME' || order.status !== 'PENDING') {
      return rpcErr(-31050, 'Buyurtma topilmadi yoki faol emas', 'order_id');
    }
    const createdAtMs = new Date(order.createdAt).getTime();
    if (!Number.isFinite(createdAtMs) || Date.now() - createdAtMs > 12 * 60 * 60 * 1000) {
      return rpcErr(-31050, 'Buyurtma muddati tugagan', 'order_id');
    }
    if (!Number.isSafeInteger(amountTiyin) || amountTiyin !== order.amountUzs * 100) {
      return rpcErr(-31001, 'Noto‘g‘ri summa', 'amount');
    }
    const amountUzs = order.amountUzs;
    const isMaxOrder = order.planType.includes('MAX');
    const isYearly = order.planType.includes('YEAR');

    const rec: PaymeTxRecord = {
      id: `payme_${paycomId}`,
      paycomId,
      orderId: order.id,
      userId: user.id,
      username: user.username || '',
      amountTiyin,
      state: 1,
      createTime,
      performTime: 0,
      cancelTime: 0,
      planTier: isMaxOrder ? 'MAX' : 'PRO',
      billingCycle: isYearly ? 'YEARLY' : 'MONTHLY',
    };
    paymeTxStore.set(paycomId, rec);

    paymentDataStore.recordTransaction({
      orderId: rec.orderId,
      transactionId: `payme_${paycomId}`,
      userId: user.id,
      planTier: rec.planTier,
      billingCycle: rec.billingCycle,
      periodDays: isYearly ? 365 : 30,
      source: 'paid',
      amountUzs,
      feeUzs: 0,
      netAmountUzs: 0,
      status: 'PENDING',
      paymentMethod: 'PAYME',
      provider: 'PAYME',
      maskedCard: 'Payme Karta',
      settled: false,
    });

    return res.json({
      jsonrpc: '2.0',
      id: id ?? null,
      result: { create_time: rec.createTime, transaction: rec.id, state: rec.state },
    });
  }

  if (method === 'PerformTransaction') {
    const paycomId = String(params?.id || '').trim();
    const rec = paymeTxStore.get(paycomId);
    if (!rec) return rpcErr(-31003, 'Payme tranzaksiyasi topilmadi');
    if (rec.state === 2) {
      return res.json({
        jsonrpc: '2.0',
        id: id ?? null,
        result: { transaction: rec.id, perform_time: rec.performTime, state: 2 },
      });
    }
    if (rec.state !== 1) return rpcErr(-31008, 'Bekor qilingan tranzaksiyani bajarib bo‘lmaydi');
    if (Date.now() - rec.createTime > 12 * 60 * 60 * 1000) {
      return rpcErr(-31008, 'Payme tranzaksiyasi 12 soatlik muddati o‘tgan');
    }

    const user = repository.getUserById(rec.userId);
    if (!user) return rpcErr(-31050, 'Foydalanuvchi topilmadi');

    const amountUzs = Math.round(rec.amountTiyin / 100);
    const periodDays = rec.billingCycle === 'YEARLY' ? 365 : 30;
    let appliedTariff;
    try {
      appliedTariff = repository.applyTariff(user.id, rec.planTier, rec.billingCycle, {
        provider: 'PAYME',
        orderId: rec.orderId,
        source: 'PAYMENT',
      });
    } catch (err: any) {
      return rpcErr(-31008, err?.message || 'Tarifni faollashtirib bo‘lmadi');
    }

    rec.state = 2;
    rec.performTime = Date.now();
    paymentDataStore.updateOrderStatus(rec.orderId, 'PAID');
    const updatedTx = paymentDataStore.updateTransactionStatus(rec.id, 'SUCCESS');
    if (updatedTx) {
      paymentDataStore.attachTransactionExpiry(rec.id, appliedTariff.planExpiresAt, appliedTariff.totalDays);
    } else {
      const tx = paymentDataStore.recordTransaction({
        orderId: rec.orderId,
        transactionId: rec.id,
        userId: user.id,
        planTier: rec.planTier,
        billingCycle: rec.billingCycle,
        periodDays,
        source: 'paid',
        expiresAt: appliedTariff.planExpiresAt,
        amountUzs,
        feeUzs: -1,
        netAmountUzs: 0,
        status: 'SUCCESS',
        paymentMethod: 'PAYME',
        provider: 'PAYME',
        maskedCard: 'Payme Karta',
        settled: true,
      });
      paymentDataStore.attachTransactionExpiry(tx.transactionId || tx.id, appliedTariff.planExpiresAt, appliedTariff.totalDays);
    }

    if (repository.isNewUserDiscountEligible(user).eligible || amountUzs < 29000 || (rec.planTier === 'MAX' && amountUzs < 56000)) {
      repository.markNewUserDiscountUsed(user.id);
    }

    paymentDataStore.logAudit({
      event: 'PAYME_PERFORM_SUCCESS',
      userId: user.id,
      orderId: rec.orderId,
      details: { paycomId, amountUzs, planTier: rec.planTier, billingCycle: rec.billingCycle },
    });

    return res.json({
      jsonrpc: '2.0',
      id: id ?? null,
      result: { transaction: rec.id, perform_time: rec.performTime, state: 2 },
    });
  }

  if (method === 'CancelTransaction') {
    const paycomId = String(params?.id || '').trim();
    const rec = paymeTxStore.get(paycomId);
    if (!rec) return rpcErr(-31003, 'Payme tranzaksiyasi topilmadi');
    if (rec.state === 2 || rec.state === -2) {
      return rpcErr(-31007, 'Bajarilgan to‘lovni bekor qilib bo‘lmaydi; qaytarish uchun Payme kabinetidan foydalaning.');
    }
    if (rec.state === -1) {
      return res.json({
        jsonrpc: '2.0',
        id: id ?? null,
        result: { transaction: rec.id, cancel_time: rec.cancelTime, state: -1 },
      });
    }
    rec.state = -1;
    rec.cancelTime = rec.cancelTime || Date.now();
    rec.reason = Number(params?.reason) || 1;
    paymentDataStore.updateOrderStatus(rec.orderId, 'CANCELED');
    paymentDataStore.updateTransactionStatus(rec.id, 'CANCELED');
    return res.json({
      jsonrpc: '2.0',
      id: id ?? null,
      result: { transaction: rec.id, cancel_time: rec.cancelTime, state: rec.state },
    });
  }

  if (method === 'CheckTransaction') {
    const paycomId = String(params?.id || '').trim();
    const rec = paymeTxStore.get(paycomId);
    if (!rec) return rpcErr(-31003, 'Payme tranzaksiyasi topilmadi');
    return res.json({
      jsonrpc: '2.0',
      id: id ?? null,
      result: {
        create_time: rec.createTime,
        perform_time: rec.performTime,
        cancel_time: rec.cancelTime,
        transaction: rec.id,
        state: rec.state,
        reason: rec.reason ?? null,
      },
    });
  }

  if (method === 'GetStatement') {
    const from = Number(params?.from);
    const to = Number(params?.to);
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || from > to) {
      return rpcErr(-32602, 'Payme statement interval is invalid');
    }
    const transactions = Array.from(paymeTxStore.values())
      .filter((rec) => rec.createTime >= from && rec.createTime <= to)
      .sort((left, right) => left.createTime - right.createTime)
      .map((rec) => ({
        id: rec.paycomId,
        time: rec.createTime,
        amount: rec.amountTiyin,
        account: { username: rec.username, order_id: rec.orderId },
        create_time: rec.createTime,
        perform_time: rec.performTime,
        cancel_time: rec.cancelTime,
        transaction: rec.id,
        state: rec.state,
        reason: rec.reason ?? null,
      }));
    return res.json({ jsonrpc: '2.0', id: id ?? null, result: { transactions } });
  }

  return rpcErr(-32601, 'Qo‘llab-quvvatlanmaydigan Payme metodi');
};

const paymeHttpHandler = async (req: Request, res: Response) => {
  if (req.method === 'POST') return paymeCallbackHandler(req, res);

  const id = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
    ? req.body.id ?? null
    : null;
  try {
    await recordPaymentEvent({
      provider: 'PAYME',
      method: 'HTTP_METHOD',
      payload: { method: req.method },
      ipAddress: req.ip,
    });
  } catch {
    return res.json({
      jsonrpc: '2.0',
      id,
      error: { code: -32400, message: { uz: 'To‘lov so‘rovini saqlab bo‘lmadi' } },
    });
  }
  if (!verifyPaymeBasicAuth(req) || !isPaymeBillingEnabled()) {
    return res.json({
      jsonrpc: '2.0',
      id,
      error: { code: -32504, message: { uz: 'Ruxsat etilmagan (Payme auth xatosi)' } },
    });
  }
  return res.json({
    jsonrpc: '2.0',
    id,
    error: { code: -32300, message: { uz: 'Faqat POST so‘rovlari qo‘llab-quvvatlanadi' } },
  });
};

paymentsRouter.all(['/payme', '/payme/webhook'], paymeCallbackRateLimiter, paymeHttpHandler);
billingRouter.all('/', paymeCallbackRateLimiter, paymeHttpHandler);
