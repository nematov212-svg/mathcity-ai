import { randomUUID } from 'node:crypto';
import { Plan, Prisma } from '@prisma/client';
import { config } from '../config/env.js';
import { isDatabaseHealthy, prisma } from '../db/client.js';
import { getAuthoritativeBillingPrice, type BillingPlanId } from './pricing.service.js';
import {
  createGooglePlayAccountId,
  decryptGooglePlayToken,
  encryptGooglePlayToken,
  hashGooglePlayToken,
} from './googlePlay.crypto.js';
import {
  googlePlayPublisher,
  type GooglePlayPublisher,
  type GooglePlaySubscriptionV2,
} from './googlePlay.client.js';
import { repository } from '../utils/repository.js';
import { supportSocketManager } from '../modules/support/support.socket.js';

const PLAN_IDS: BillingPlanId[] = [
  'pro_monthly',
  'pro_yearly',
  'max_monthly',
  'max_yearly',
];
const ENTITLED_STATES = new Set([
  'SUBSCRIPTION_STATE_ACTIVE',
  'SUBSCRIPTION_STATE_IN_GRACE_PERIOD',
  'SUBSCRIPTION_STATE_CANCELED',
]);
const RECONCILE_INTERVAL_MS = 60 * 60 * 1000;
const ENTITLEMENT_PROJECTION_CACHE_MS = 5 * 60 * 1000;
const entitlementProjectionChecks = new Map<string, number>();
let googlePlayReconciliationInProgress: Promise<number> | null = null;

export interface GooglePlayPlanConfig {
  planId: BillingPlanId;
  productId: string;
  basePlanId: string;
  offerId: string | null;
}

export interface GooglePlayPurchaseResult {
  plan: 'PRO' | 'MAX';
  expiresAt: string;
  orderId: string | null;
  idempotent: boolean;
  acknowledgementPending: boolean;
}

export class GooglePlayBillingError extends Error {
  constructor(
    message: string,
    readonly statusCode: number = 400
  ) {
    super(message);
    this.name = 'GooglePlayBillingError';
  }
}

function requireDatabase(): void {
  if (!isDatabaseHealthy()) {
    throw new GooglePlayBillingError('Billing ma’lumotlar bazasi hozir ishlamayapti.', 503);
  }
}

export function isGooglePlayBillingEnabled(): boolean {
  return config.playBillingEnabled;
}

export function getGooglePlayPlanConfig(planId: string): GooglePlayPlanConfig {
  if (!PLAN_IDS.includes(planId as BillingPlanId)) {
    throw new GooglePlayBillingError('Obuna tarifi noto‘g‘ri.');
  }
  const typedPlanId = planId as BillingPlanId;
  const configured = config.googlePlayPlanConfig[typedPlanId];
  if (!configured.productId || !configured.basePlanId) {
    throw new GooglePlayBillingError('Google Play mahsulotlari hali sozlanmagan.', 503);
  }
  return {
    planId: typedPlanId,
    productId: configured.productId,
    basePlanId: configured.basePlanId,
    offerId: configured.offerId || null,
  };
}

export async function getGooglePlayCatalog(userId: string, now = new Date()) {
  if (!isGooglePlayBillingEnabled()) {
    throw new GooglePlayBillingError('Google Play Billing vaqtincha o‘chirilgan.', 503);
  }
  requireDatabase();
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { subscription: true },
  });
  if (!user || !user.isActive) throw new GooglePlayBillingError('Foydalanuvchi topilmadi.', 404);

  const plans = await Promise.all(PLAN_IDS.map(async (planId) => {
    const configured = config.googlePlayPlanConfig[planId];
    if (!configured.productId || !configured.basePlanId) {
      return {
        planId,
        configured: false,
        productId: null,
        basePlanId: null,
        offerId: null,
        discountPercent: 0,
      };
    }
    const price = await getAuthoritativeBillingPrice(
      {
        id: user.id,
        createdAt: user.createdAt,
        plan: user.plan,
        subscription: { status: user.subscription?.status || 'FREE_TRIAL_ACTIVE' },
      },
      planId,
      now
    );
    const discounted = price.discount_available && Boolean(configured.offerId);
    return {
      planId,
      configured: true,
      productId: configured.productId,
      basePlanId: configured.basePlanId,
      offerId: discounted ? configured.offerId : null,
      discountPercent: discounted ? price.discount_percent : 0,
      basePriceUzs: price.base_price,
      discountAmountUzs: discounted ? price.discount_amount : 0,
      finalPriceUzs: discounted ? price.final_amount : price.base_price,
      discountExpiresAt: discounted ? price.discount_expires_at : null,
    };
  }));
  return {
    applicationUserName: createGooglePlayAccountId(userId),
    plans,
  };
}

export async function createGooglePlayPurchaseIntent(
  userId: string,
  planId: string,
  now = new Date()
) {
  if (!isGooglePlayBillingEnabled()) {
    throw new GooglePlayBillingError('Google Play Billing vaqtincha o‘chirilgan.', 503);
  }
  requireDatabase();
  const planConfig = getGooglePlayPlanConfig(planId);

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId} FOR UPDATE`;
    const user = await tx.user.findUnique({
      where: { id: userId },
      include: { subscription: true },
    });
    if (!user || !user.isActive) {
      throw new GooglePlayBillingError('Foydalanuvchi topilmadi.', 404);
    }

    const targetPlan: Plan = planConfig.planId.startsWith('max_') ? 'MAX' : 'PRO';
    const currentExpiry = user.planExpiresAt || user.subscription?.proExpiresAt;
    if (
      user.plan === 'MAX' &&
      currentExpiry &&
      currentExpiry > now &&
      targetPlan === 'PRO'
    ) {
      throw new GooglePlayBillingError('Faol MAX tarifini PRO tarifiga almashtirib bo‘lmaydi.');
    }

    const price = await getAuthoritativeBillingPrice(
      {
        id: user.id,
        createdAt: user.createdAt,
        plan: user.plan,
        subscription: { status: user.subscription?.status || 'FREE_TRIAL_ACTIVE' },
      },
      planConfig.planId,
      now,
      tx
    );
    const hasConfiguredDiscount = price.discount_available && Boolean(planConfig.offerId);
    const discountPercent = hasConfiguredDiscount ? price.discount_percent : 0;
    const discountAmountUzs = hasConfiguredDiscount ? price.discount_amount : 0;
    const finalPriceUzs = hasConfiguredDiscount ? price.final_amount : price.base_price;
    const expiresAt = new Date(now.getTime() + 30 * 60 * 1000);

    const intent = await tx.googlePlayPurchaseIntent.create({
      data: {
        id: randomUUID(),
        userId,
        planId: planConfig.planId,
        productId: planConfig.productId,
        basePlanId: planConfig.basePlanId,
        offerId: hasConfiguredDiscount ? planConfig.offerId : null,
        discountPercent,
        basePriceUzs: price.base_price,
        discountAmountUzs,
        finalPriceUzs,
        discountExpiresAt: hasConfiguredDiscount && price.discount_expires_at
          ? new Date(price.discount_expires_at)
          : null,
        expiresAt,
      },
    });

    await tx.googlePlayEvent.create({
      data: {
        id: randomUUID(),
        userId,
        eventType: 'PURCHASE_INTENT_CREATED',
        payload: {
          intentId: intent.id,
          planId: intent.planId,
          productId: intent.productId,
          basePlanId: intent.basePlanId,
          offerId: intent.offerId,
          discountPercent: intent.discountPercent,
        },
      },
    });

    return {
      id: intent.id,
      planId: intent.planId,
      productId: intent.productId,
      basePlanId: intent.basePlanId,
      offerId: intent.offerId,
      discountPercent: intent.discountPercent,
      basePriceUzs: intent.basePriceUzs,
      discountAmountUzs: intent.discountAmountUzs,
      finalPriceUzs: intent.finalPriceUzs,
      expiresAt: intent.expiresAt.toISOString(),
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

interface VerifiedPurchase {
  userId: string;
  planId: BillingPlanId;
  productId: string;
  basePlanId: string;
  offerId: string | null;
  subscriptionState: string;
  acknowledgementState: string;
  orderId: string | null;
  startedAt: Date | null;
  expiresAt: Date;
  testPurchase: boolean;
  metadata: Prisma.InputJsonValue;
}

function toRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function parseVerifiedPurchase(
  userId: string,
  response: GooglePlaySubscriptionV2,
  planConfig: GooglePlayPlanConfig,
  expectedOfferId: string | null,
  now: Date
): VerifiedPurchase {
  const lineItems = Array.isArray(response.lineItems) ? response.lineItems : [];
  if (lineItems.length !== 1) {
    throw new GooglePlayBillingError('Google Play obuna tarkibi kutilgan formatga mos emas.');
  }
  const lineItem = lineItems[0];
  const basePlanId = lineItem.offerDetails?.basePlanId;
  const offerId = lineItem.offerDetails?.offerId || null;
  if (
    lineItem.productId !== planConfig.productId ||
    basePlanId !== planConfig.basePlanId ||
    offerId !== expectedOfferId
  ) {
    throw new GooglePlayBillingError('Google Play xaridi buyurtma qilingan tarifga mos emas.');
  }

  const accountId = response.externalAccountIdentifiers?.obfuscatedExternalAccountId;
  if (!accountId || accountId !== createGooglePlayAccountId(userId)) {
    throw new GooglePlayBillingError('Xarid ushbu foydalanuvchi hisobiga bog‘lanmagan.');
  }

  const subscriptionState = response.subscriptionState || '';
  if (!ENTITLED_STATES.has(subscriptionState)) {
    throw new GooglePlayBillingError('Google Play obunasi hozir faol emas.');
  }
  const expiryTime = lineItem.expiryTime ? new Date(lineItem.expiryTime) : null;
  if (!expiryTime || !Number.isFinite(expiryTime.getTime()) || expiryTime <= now) {
    throw new GooglePlayBillingError('Google Play obunasi muddati tugagan yoki noto‘g‘ri.');
  }

  const testPurchase = Boolean(response.testPurchase);
  if (testPurchase && !config.playAllowTestPurchases) {
    throw new GooglePlayBillingError('Test xaridlari ushbu muhitda ruxsat etilmagan.', 403);
  }

  const planId = planConfig.planId;
  const orderId = lineItem.latestSuccessfulOrderId || response.latestOrderId || null;
  const startedAt = response.startTime ? new Date(response.startTime) : null;
  const recurringPrice = lineItem.autoRenewingPlan?.recurringPrice;
  const metadata = {
    subscriptionState,
    acknowledgementState: response.acknowledgementState || 'ACKNOWLEDGEMENT_STATE_UNSPECIFIED',
    testPurchase,
    recurringPrice: recurringPrice
      ? {
          currencyCode: recurringPrice.currencyCode || null,
          units: recurringPrice.units || null,
          nanos: recurringPrice.nanos ?? null,
        }
      : null,
  } as Prisma.InputJsonValue;

  return {
    userId,
    planId,
    productId: planConfig.productId,
    basePlanId: planConfig.basePlanId,
    offerId,
    subscriptionState,
    acknowledgementState: response.acknowledgementState || 'ACKNOWLEDGEMENT_STATE_UNSPECIFIED',
    orderId,
    startedAt: startedAt && Number.isFinite(startedAt.getTime()) ? startedAt : null,
    expiresAt: expiryTime,
    testPurchase,
    metadata,
  };
}

type EntitlementCandidate = {
  plan: 'PRO' | 'MAX';
  startedAt: Date;
  expiresAt: Date;
  provider: string;
};

function resolveCandidates(candidates: EntitlementCandidate[], now: Date) {
  const active = candidates.filter((candidate) => candidate.expiresAt > now);
  const plan: 'FREE' | 'PRO' | 'MAX' = active.some((candidate) => candidate.plan === 'MAX')
    ? 'MAX'
    : active.length
      ? 'PRO'
      : 'FREE';
  const matching = active.filter((candidate) => candidate.plan === plan);
  return {
    plan,
    expiresAt: matching.length
      ? new Date(Math.max(...matching.map((candidate) => candidate.expiresAt.getTime())))
      : null,
    startedAt: matching.length
      ? new Date(Math.min(...matching.map((candidate) => candidate.startedAt.getTime())))
      : null,
    provider: matching.sort((a, b) => b.expiresAt.getTime() - a.expiresAt.getTime())[0]?.provider || null,
  };
}

async function getEntitlementCandidates(
  tx: Prisma.TransactionClient,
  userId: string,
  now: Date
): Promise<EntitlementCandidate[]> {
  const [tariffs, subscriptionHistory, playPurchases] = await Promise.all([
    tx.tariffHistory.findMany({
      where: { userId, status: 'ACTIVE', expiresAt: { gt: now } },
      select: { plan: true, activatedAt: true, expiresAt: true, source: true },
    }),
    tx.subscriptionHistory.findMany({
      where: { userId, status: 'ACTIVE', expiresAt: { gt: now } },
      include: { plan: { select: { tier: true } } },
    }),
    tx.googlePlayPurchase.findMany({
      where: {
        userId,
        subscriptionState: { in: [...ENTITLED_STATES] },
        expiresAt: { gt: now },
      },
      select: { plan: { select: { tier: true } }, startedAt: true, expiresAt: true },
    }),
  ]);
  const candidates: EntitlementCandidate[] = [
    ...tariffs.flatMap<EntitlementCandidate>((item) => item.plan === 'PRO' || item.plan === 'MAX'
      ? [{
          plan: item.plan,
          startedAt: item.activatedAt,
          expiresAt: item.expiresAt,
          provider: item.source,
        }]
      : []),
    ...subscriptionHistory.flatMap<EntitlementCandidate>((item) => item.plan.tier === 'PRO' || item.plan.tier === 'MAX'
      ? [{
          plan: item.plan.tier,
          startedAt: item.startedAt,
          expiresAt: item.expiresAt,
          provider: item.source,
        }]
      : []),
    ...playPurchases.flatMap<EntitlementCandidate>((item) => item.plan.tier === 'PRO' || item.plan.tier === 'MAX'
      ? [{
          plan: item.plan.tier,
          startedAt: item.startedAt || now,
          expiresAt: item.expiresAt,
          provider: 'GOOGLE_PLAY',
        }]
      : []),
  ];
  return candidates;
}

async function updateUserProjection(
  tx: Prisma.TransactionClient,
  userId: string,
  now: Date
) {
  const user = await tx.user.findUnique({
    where: { id: userId },
    include: { subscription: true },
  });
  if (!user) throw new GooglePlayBillingError('Foydalanuvchi topilmadi.', 404);

  const candidates = await getEntitlementCandidates(tx, userId, now);
  const currentExpiry = user.planExpiresAt || user.subscription?.proExpiresAt;
  if (
    candidates.length === 0 &&
    (user.plan === 'PRO' || user.plan === 'MAX') &&
    user.subscription?.platform !== 'GOOGLE_PLAY' &&
    currentExpiry &&
    currentExpiry > now
  ) {
    candidates.push({
      plan: user.plan,
      startedAt: user.subscription?.proStartedAt || user.createdAt,
      expiresAt: currentExpiry,
      provider: user.subscription?.platform || 'LEGACY',
    });
  }
  const entitlement = resolveCandidates(candidates, now);
  const status = entitlement.plan === 'FREE'
    ? user.subscription?.status === 'PRO_ACTIVE'
      ? 'PRO_EXPIRED'
      : user.subscription?.status || 'FREE_TRIAL_ACTIVE'
    : 'PRO_ACTIVE';

  if (
    user.plan !== entitlement.plan ||
    (user.planExpiresAt?.getTime() ?? null) !== (entitlement.expiresAt?.getTime() ?? null) ||
    user.subscription?.status !== status ||
    (user.subscription?.proExpiresAt?.getTime() ?? null) !== (entitlement.expiresAt?.getTime() ?? null)
  ) {
    await tx.user.update({
      where: { id: userId },
      data: {
        plan: entitlement.plan,
        planExpiresAt: entitlement.expiresAt,
      },
    });
    if (user.subscription || entitlement.plan !== 'FREE') {
      await tx.subscription.upsert({
        where: { userId },
        create: {
          userId,
          status: status as 'PRO_ACTIVE' | 'PRO_EXPIRED' | 'FREE_TRIAL_ACTIVE' | 'FREE_TRIAL_EXPIRED',
          trialStartedAt: user.createdAt,
          trialExpiresAt: user.createdAt,
          trialUsed: true,
          proStartedAt: entitlement.startedAt,
          proExpiresAt: entitlement.expiresAt,
          platform: entitlement.provider,
        },
        update: {
          status: status as 'PRO_ACTIVE' | 'PRO_EXPIRED' | 'FREE_TRIAL_ACTIVE' | 'FREE_TRIAL_EXPIRED',
          proStartedAt: entitlement.startedAt,
          proExpiresAt: entitlement.expiresAt,
          ...(entitlement.provider ? { platform: entitlement.provider } : {}),
        },
      });
    }
  }

  return entitlement;
}

function updateMemoryProjection(
  userId: string,
  entitlement: Awaited<ReturnType<typeof updateUserProjection>>
): void {
  const user = repository.getUserById(userId);
  if (!user) return;
  user.plan = entitlement.plan;
  user.planExpiresAt = entitlement.expiresAt?.toISOString();
  user.subscription.status = entitlement.plan === 'FREE'
    ? user.subscription.status === 'PRO_ACTIVE'
      ? 'PRO_EXPIRED'
      : user.subscription.status
    : 'PRO_ACTIVE';
  user.subscription.proStartedAt = entitlement.startedAt?.toISOString();
  user.subscription.proExpiresAt = entitlement.expiresAt?.toISOString();
}

export async function resolveAndProjectUserEntitlement(userId: string): Promise<void> {
  if (!isDatabaseHealthy()) return;
  const now = new Date();
  const user = repository.getUserById(userId);
  const currentExpiryValue = user?.planExpiresAt || user?.subscription?.proExpiresAt;
  const currentExpiry = currentExpiryValue ? new Date(currentExpiryValue).getTime() : null;
  const activePlanExpired = (user?.plan === 'PRO' || user?.plan === 'MAX') &&
    currentExpiry !== null &&
    currentExpiry <= now.getTime();
  const lastCheckedAt = entitlementProjectionChecks.get(userId) || 0;
  if (!activePlanExpired && now.getTime() - lastCheckedAt < ENTITLEMENT_PROJECTION_CACHE_MS) {
    return;
  }

  const entitlement = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId} FOR UPDATE`;
    return updateUserProjection(tx, userId, now);
  });
  updateMemoryProjection(userId, entitlement);
  entitlementProjectionChecks.set(userId, now.getTime());
  if (entitlementProjectionChecks.size > 10_000) {
    const staleBefore = now.getTime() - ENTITLEMENT_PROJECTION_CACHE_MS;
    for (const [cachedUserId, checkedAt] of entitlementProjectionChecks) {
      if (checkedAt < staleBefore) entitlementProjectionChecks.delete(cachedUserId);
    }
  }
}

async function saveVerifiedPurchase(
  verified: VerifiedPurchase,
  tokenHash: string,
  encryptedToken: string,
  intentId: string | undefined,
  rawResponse: GooglePlaySubscriptionV2,
  now: Date
): Promise<{ purchaseId: string; idempotent: boolean }> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${verified.userId} FOR UPDATE`;
    const user = await tx.user.findUnique({
      where: { id: verified.userId },
      include: { subscription: true },
    });
    if (!user || !user.isActive) throw new GooglePlayBillingError('Foydalanuvchi topilmadi.', 404);

    const existing = await tx.googlePlayPurchase.findUnique({ where: { tokenHash } });
    if (existing && existing.userId !== verified.userId) {
      throw new GooglePlayBillingError('Bu Google Play xaridi boshqa hisobga bog‘langan.', 409);
    }

    let intent = null;
    if (intentId) {
      await tx.$queryRaw`SELECT "id" FROM "google_play_purchase_intents" WHERE "id" = ${intentId} FOR UPDATE`;
      intent = await tx.googlePlayPurchaseIntent.findFirst({
        where: { id: intentId, userId: verified.userId },
      });
      if (!intent || (intent.expiresAt <= now && !existing)) {
        throw new GooglePlayBillingError('Xarid so‘rovi topilmadi yoki muddati tugagan.', 409);
      }
      if (
        intent.productId !== verified.productId ||
        intent.basePlanId !== verified.basePlanId ||
        intent.offerId !== verified.offerId
      ) {
        throw new GooglePlayBillingError('Google Play xaridi saqlangan narx taklifiga mos emas.', 409);
      }
    } else if (!existing) {
      throw new GooglePlayBillingError('Tiklash uchun avval tasdiqlangan xarid topilmadi.', 404);
    }

    const data = {
      userId: verified.userId,
      planId: verified.planId,
      encryptedToken,
      productId: verified.productId,
      basePlanId: verified.basePlanId,
      offerId: verified.offerId,
      subscriptionState: verified.subscriptionState,
      acknowledgementState: verified.acknowledgementState,
      latestOrderId: verified.orderId,
      startedAt: verified.startedAt,
      expiresAt: verified.expiresAt,
      testPurchase: verified.testPurchase,
      metadata: verified.metadata,
      lastVerifiedAt: now,
    };
    const purchase = existing
      ? await tx.googlePlayPurchase.update({ where: { id: existing.id }, data })
      : await tx.googlePlayPurchase.create({
          data: { id: randomUUID(), tokenHash, ...data },
        });

    if (intent && intent.status !== 'COMPLETED') {
      await tx.googlePlayPurchaseIntent.update({
        where: { id: intent.id },
        data: { status: 'COMPLETED', purchaseId: purchase.id },
      });
    }

    if (intent?.discountPercent) {
      await tx.userDiscount.updateMany({
        where: { userId: verified.userId, discountEligible: true },
        data: { discountEligible: false },
      });
      await tx.user.update({
        where: { id: verified.userId },
        data: { newUserDiscountUsedAt: now },
      });
    }

    const safePayload = {
      tokenHash,
      productId: verified.productId,
      basePlanId: verified.basePlanId,
      offerId: verified.offerId,
      orderId: verified.orderId,
      subscriptionState: verified.subscriptionState,
      acknowledgementState: verified.acknowledgementState,
      testPurchase: verified.testPurchase,
      ...(intent
        ? {
            intentId: intent.id,
            discountPercent: intent.discountPercent,
            basePriceUzs: intent.basePriceUzs,
            discountAmountUzs: intent.discountAmountUzs,
            quotedPriceUzs: intent.finalPriceUzs,
          }
        : {}),
      responseHadTestPurchase: Boolean(rawResponse.testPurchase),
    };
    await tx.googlePlayEvent.create({
      data: {
        id: randomUUID(),
        userId: verified.userId,
        purchaseId: purchase.id,
        eventType: 'PURCHASE_VERIFIED',
        payload: safePayload,
        processedAt: now,
      },
    });

    const entitlement = await updateUserProjection(tx, verified.userId, now);
    return {
      purchaseId: purchase.id,
      idempotent: Boolean(existing),
      entitlement,
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }).then((result) => {
    updateMemoryProjection(verified.userId, result.entitlement);
    return result;
  });
}

export async function verifyGooglePlayPurchase(
  input: {
    userId: string;
    purchaseToken: string;
    intentId?: string;
  },
  publisher: GooglePlayPublisher = googlePlayPublisher,
  now = new Date()
): Promise<GooglePlayPurchaseResult> {
  if (!isGooglePlayBillingEnabled()) {
    throw new GooglePlayBillingError('Google Play Billing vaqtincha o‘chirilgan.', 503);
  }
  requireDatabase();
  if (!config.googlePlayPackageName) {
    throw new GooglePlayBillingError('Google Play package name hali sozlanmagan.', 503);
  }

  const tokenHash = hashGooglePlayToken(input.purchaseToken);
  const existing = await prisma.googlePlayPurchase.findUnique({ where: { tokenHash } });
  if (existing && existing.userId !== input.userId) {
    throw new GooglePlayBillingError('Bu Google Play xaridi boshqa hisobga bog‘langan.', 409);
  }
  let intent = input.intentId
    ? await prisma.googlePlayPurchaseIntent.findFirst({
        where: { id: input.intentId, userId: input.userId },
      })
    : null;
  if (input.intentId && !intent) {
    throw new GooglePlayBillingError('Xarid so‘rovi topilmadi.', 404);
  }

  let response: GooglePlaySubscriptionV2 | null = null;
  if (!intent && !existing) {
    try {
      response = await publisher.getSubscription(input.purchaseToken);
    } catch {
      await recordGooglePlayEvent({
        userId: input.userId,
        eventType: 'PURCHASE_VERIFICATION_FAILED',
        payload: {
          tokenHash,
          intentId: null,
          reason: 'google_api_error',
        },
      });
      throw new GooglePlayBillingError(
        'Google Play xaridini hozir tekshirib bo‘lmadi. Keyinroq qayta urinib ko‘ring.',
        502
      );
    }

    const lineItem = response.lineItems?.length === 1 ? response.lineItems[0] : null;
    const matchingPlanId = lineItem
      ? PLAN_IDS.find((candidate) => {
          const configured = config.googlePlayPlanConfig[candidate];
          return configured.productId === lineItem.productId &&
            configured.basePlanId === lineItem.offerDetails?.basePlanId &&
            (configured.offerId || null) === (lineItem.offerDetails?.offerId || null);
        })
      : undefined;
    if (!matchingPlanId || !lineItem) {
      throw new GooglePlayBillingError('Google Play xaridi sozlangan tarifga mos emas.');
    }
    intent = await prisma.googlePlayPurchaseIntent.findFirst({
      where: {
        userId: input.userId,
        planId: matchingPlanId,
        productId: lineItem.productId,
        basePlanId: lineItem.offerDetails?.basePlanId,
        offerId: lineItem.offerDetails?.offerId || null,
        status: 'PENDING',
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!intent) {
      throw new GooglePlayBillingError('Faol Google Play xarid so‘rovi topilmadi.', 409);
    }
  }

  const planId = intent?.planId || existing?.planId;
  if (!planId) throw new GooglePlayBillingError('Google Play tarifi aniqlanmadi.', 400);
  const planConfig = getGooglePlayPlanConfig(planId);
  const expectedOfferId = intent
    ? intent.offerId
    : existing?.offerId || null;

  if (!response) {
    try {
      response = await publisher.getSubscription(input.purchaseToken);
    } catch {
      await recordGooglePlayEvent({
        userId: input.userId,
        eventType: 'PURCHASE_VERIFICATION_FAILED',
        payload: {
          tokenHash,
          intentId: intent?.id || null,
          reason: 'google_api_error',
        },
      });
      throw new GooglePlayBillingError(
        'Google Play xaridini hozir tekshirib bo‘lmadi. Keyinroq qayta urinib ko‘ring.',
        502
      );
    }
  }

  const verified = parseVerifiedPurchase(
    input.userId,
    response,
    planConfig,
    expectedOfferId,
    now
  );
  const encryptedToken = encryptGooglePlayToken(input.purchaseToken);
  let result: { purchaseId: string; idempotent: boolean } | undefined;
  let saveError: unknown;
  for (let attempt = 0; attempt < 3 && !result; attempt++) {
    try {
      result = await saveVerifiedPurchase(
        verified,
        tokenHash,
        encryptedToken,
        intent?.id,
        response,
        now
      );
    } catch (error) {
      saveError = error;
      const prismaWriteConflict =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2034' || error.message.includes('40001'));
      if (!prismaWriteConflict || attempt === 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
    }
  }
  if (!result) throw saveError;

  let acknowledgementPending = false;
  if (verified.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_PENDING') {
    try {
      await publisher.acknowledge(
        verified.productId,
        input.purchaseToken,
        createGooglePlayAccountId(input.userId)
      );
      await prisma.googlePlayPurchase.update({
        where: { id: result.purchaseId },
        data: { acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED' },
      });
    } catch {
      acknowledgementPending = true;
      await recordGooglePlayEvent({
        userId: input.userId,
        purchaseId: result.purchaseId,
        eventType: 'ACKNOWLEDGEMENT_FAILED',
        payload: { tokenHash, productId: verified.productId },
      });
    }
  }

  const user = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { plan: true, planExpiresAt: true },
  });
  if (!user?.planExpiresAt || user.plan === 'FREE') {
    throw new GooglePlayBillingError('Obuna huquqi saqlanmadi; yordam xizmatiga murojaat qiling.', 500);
  }
  supportSocketManager.sendToUser(input.userId, {
    type: 'subscription_updated',
    data: {
      plan: user.plan,
      status: 'PRO_ACTIVE',
      planExpiresAt: user.planExpiresAt,
      proExpiresAt: user.planExpiresAt,
      provider: 'GOOGLE_PLAY',
    },
  });

  return {
    plan: user.plan,
    expiresAt: user.planExpiresAt.toISOString(),
    orderId: verified.orderId,
    idempotent: result.idempotent,
    acknowledgementPending,
  };
}

export async function recordGooglePlayEvent(input: {
  userId?: string;
  purchaseId?: string;
  messageId?: string;
  eventType: string;
  payload: Prisma.InputJsonValue;
  processedAt?: Date | null;
}): Promise<boolean> {
  requireDatabase();
  try {
    await prisma.googlePlayEvent.create({
      data: {
        id: randomUUID(),
        userId: input.userId,
        purchaseId: input.purchaseId,
        messageId: input.messageId,
        eventType: input.eventType,
        payload: input.payload,
        processedAt: input.processedAt,
      },
    });
    return true;
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code?: string }).code === 'P2002' &&
      input.messageId
    ) {
      return false;
    }
    throw error;
  }
}

export async function handleGooglePlayRtdn(input: {
  messageId: string;
  packageName: string;
  notificationType: number;
  purchaseToken: string;
}): Promise<void> {
  if (!isGooglePlayBillingEnabled()) {
    throw new GooglePlayBillingError('Google Play Billing vaqtincha o‘chirilgan.', 503);
  }
  requireDatabase();
  if (input.packageName !== config.googlePlayPackageName) {
    throw new GooglePlayBillingError('RTDN package name mos emas.', 400);
  }

  const tokenHash = hashGooglePlayToken(input.purchaseToken);
  const purchase = await prisma.googlePlayPurchase.findUnique({
    where: { tokenHash },
    select: { id: true, userId: true, encryptedToken: true },
  });
  const inserted = await recordGooglePlayEvent({
    userId: purchase?.userId,
    purchaseId: purchase?.id,
    messageId: input.messageId,
    eventType: 'RTDN_RECEIVED',
    payload: {
      notificationType: input.notificationType,
      packageName: input.packageName,
      tokenHash,
      matchedPurchase: Boolean(purchase),
    },
  });
  if (!purchase) return;
  if (!inserted) {
    const priorEvent = await prisma.googlePlayEvent.findUnique({
      where: { messageId: input.messageId },
      select: { processedAt: true },
    });
    if (priorEvent?.processedAt) return;
  }

  await refreshStoredGooglePlayPurchase(purchase.id, purchase.userId, purchase.encryptedToken);
  await prisma.googlePlayEvent.updateMany({
    where: { messageId: input.messageId, processedAt: null },
    data: { processedAt: new Date() },
  });
}

async function refreshStoredGooglePlayPurchase(
  purchaseId: string,
  userId: string,
  encryptedToken: string,
  publisher: GooglePlayPublisher = googlePlayPublisher,
  now = new Date()
): Promise<void> {
  const token = decryptGooglePlayToken(encryptedToken);
  const response = await publisher.getSubscription(token);
  const purchase = await prisma.googlePlayPurchase.findUnique({ where: { id: purchaseId } });
  if (!purchase) return;
  const planConfig = getGooglePlayPlanConfig(purchase.planId);
  const lineItem = response.lineItems?.find((item) =>
    item.productId === purchase.productId &&
    item.offerDetails?.basePlanId === purchase.basePlanId
  );
  const accountId = response.externalAccountIdentifiers?.obfuscatedExternalAccountId;
  const state = response.subscriptionState || 'SUBSCRIPTION_STATE_UNSPECIFIED';
  const expiry = lineItem?.expiryTime ? new Date(lineItem.expiryTime) : null;
  if (
    !lineItem ||
    accountId !== createGooglePlayAccountId(userId) ||
    !expiry ||
    !Number.isFinite(expiry.getTime())
  ) {
    throw new GooglePlayBillingError('Google Play reconciliation javobi yaroqsiz.', 502);
  }
  const storedState = expiry > now ? state : 'SUBSCRIPTION_STATE_EXPIRED';
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId} FOR UPDATE`;
    await tx.googlePlayPurchase.update({
      where: { id: purchaseId },
      data: {
        subscriptionState: storedState,
        acknowledgementState: response.acknowledgementState || purchase.acknowledgementState,
        latestOrderId: lineItem.latestSuccessfulOrderId || response.latestOrderId || purchase.latestOrderId,
        expiresAt: expiry,
        lastVerifiedAt: now,
        metadata: {
          subscriptionState: state,
          acknowledgementState: response.acknowledgementState || null,
          testPurchase: Boolean(response.testPurchase),
          recurringPrice: lineItem.autoRenewingPlan?.recurringPrice || null,
        },
      },
    });
    const entitlement = await updateUserProjection(tx, userId, now);
    updateMemoryProjection(userId, entitlement);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

  if (
    response.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_PENDING' &&
    ENTITLED_STATES.has(state) &&
    expiry > now
  ) {
    await publisher.acknowledge(
      planConfig.productId,
      token,
      createGooglePlayAccountId(userId)
    );
    await prisma.googlePlayPurchase.update({
      where: { id: purchaseId },
      data: { acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED' },
    });
  }
}

export async function reconcileGooglePlayPurchases(
  publisher: GooglePlayPublisher = googlePlayPublisher,
  now = new Date()
): Promise<number> {
  if (!isGooglePlayBillingEnabled() || !isDatabaseHealthy()) return 0;
  const staleBefore = new Date(now.getTime() - RECONCILE_INTERVAL_MS);
  const purchases = await prisma.googlePlayPurchase.findMany({
    where: {
      OR: [
        { subscriptionState: { in: [...ENTITLED_STATES] }, expiresAt: { lte: now } },
        { lastVerifiedAt: { lte: staleBefore } },
        { acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING' },
      ],
    },
    select: { id: true, userId: true, encryptedToken: true },
    take: 100,
  });
  let processed = 0;
  for (const purchase of purchases) {
    try {
      await refreshStoredGooglePlayPurchase(
        purchase.id,
        purchase.userId,
        purchase.encryptedToken,
        publisher,
        now
      );
      processed += 1;
    } catch (error) {
      await recordGooglePlayEvent({
        userId: purchase.userId,
        purchaseId: purchase.id,
        eventType: 'RECONCILIATION_FAILED',
        payload: { reason: error instanceof Error ? error.message : 'unknown_error' },
      });
    }
  }
  return processed;
}

export async function reconcileGooglePlayPurchasesWithLock(): Promise<number> {
  if (!isGooglePlayBillingEnabled() || !isDatabaseHealthy()) return 0;
  if (googlePlayReconciliationInProgress) return 0;
  googlePlayReconciliationInProgress = prisma.$transaction(async (tx) => {
    const locks = await tx.$queryRaw<Array<{ locked: boolean }>>`
      SELECT pg_try_advisory_xact_lock(731934, 1) AS locked
    `;
    if (!locks[0]?.locked) return 0;
    return reconcileGooglePlayPurchases();
  }, { maxWait: 1000, timeout: 300000 });
  try {
    return await googlePlayReconciliationInProgress;
  } finally {
    googlePlayReconciliationInProgress = null;
  }
}

export async function syncUserGooglePlayPurchases(userId: string): Promise<number> {
  if (!isGooglePlayBillingEnabled()) {
    throw new GooglePlayBillingError('Google Play Billing vaqtincha o‘chirilgan.', 503);
  }
  requireDatabase();
  const purchases = await prisma.googlePlayPurchase.findMany({
    where: { userId },
    select: { id: true, encryptedToken: true },
    orderBy: { lastVerifiedAt: 'desc' },
    take: 10,
  });
  for (const purchase of purchases) {
    await refreshStoredGooglePlayPurchase(purchase.id, userId, purchase.encryptedToken);
  }
  await resolveAndProjectUserEntitlement(userId);
  return purchases.length;
}
