import { randomUUID } from 'node:crypto';
import { Prisma, Plan } from '@prisma/client';
import { prisma, isDatabaseHealthy } from '../db/client.js';
import { getAuthoritativeBillingPrice, type BillingPlanId } from './pricing.service.js';

export interface StoredQuoteInput {
  id: string;
  userId: string;
  planId: string;
  provider: string;
  baseAmountUzs: number;
  discountAmountUzs: number;
  finalAmountUzs: number;
  discountExpiresAt: Date | null;
  checkoutUrl: string;
  expiresAt: Date;
}

export async function persistPaymentQuote(input: StoredQuoteInput): Promise<void> {
  if (!isDatabaseHealthy()) {
    if (process.env.NODE_ENV === 'test') return;
    throw new Error('Billing database is unavailable');
  }
  await prisma.paymentQuote.create({
    data: {
      ...input,
      status: 'PENDING',
    },
  });
}

export async function getStoredQuote(id: string) {
  if (!isDatabaseHealthy()) return null;
  return prisma.paymentQuote.findUnique({ where: { id }, include: { transaction: true } });
}

export async function recordPaymentEvent(input: {
  provider: string;
  method: string;
  payload: unknown;
  userId?: string;
  transactionId?: string;
  ipAddress?: string;
}): Promise<void> {
  if (!isDatabaseHealthy()) {
    if (process.env.NODE_ENV === 'test') return;
    throw new Error('Billing database is unavailable');
  }
  await prisma.paymentEvent.create({
    data: {
      provider: input.provider,
      method: input.method,
      payload: JSON.parse(JSON.stringify(input.payload ?? {})) as Prisma.InputJsonValue,
      userId: input.userId,
      transactionId: input.transactionId,
      ipAddress: input.ipAddress,
    },
  });
}

export async function createPaymeCatalogTransaction(input: {
  paycomId: string;
  userId: string;
  username: string;
  planId: BillingPlanId;
  quoteId: string;
  amountTiyin: number;
  createTime: number;
  baseAmountUzs: number;
  discountAmountUzs: number;
  finalAmountUzs: number;
  discountExpiresAt: Date | null;
  expiresAt: Date;
}): Promise<{ id: string; metadata: Prisma.JsonValue | null; status: string; createdAt: Date }> {
  if (!isDatabaseHealthy()) throw new Error('Billing database is unavailable');
  const now = new Date();
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.paymentTransaction.findUnique({
        where: {
          provider_providerTransactionId: {
            provider: 'PAYME',
            providerTransactionId: input.paycomId,
          },
        },
      });
      if (existing) {
        if (existing.userId !== input.userId || existing.amountUzs * 100 !== input.amountTiyin) {
          throw new Error('Provider transaction already belongs to a different payment');
        }
        return existing;
      }

      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${input.userId} FOR UPDATE`;
      const user = await tx.user.findUnique({
        where: { id: input.userId },
        include: { subscription: true },
      });
      if (!user || !user.isActive) throw new Error('Payme username is unavailable');
      if (user.plan === 'MAX' && input.planId.startsWith('pro_')) {
        throw new Error('MAX subscription cannot be downgraded to PRO');
      }

      const openTransaction = await tx.paymentTransaction.findFirst({
        where: {
          provider: 'PAYME',
          userId: input.userId,
          status: 'PENDING',
          quote: { status: 'PENDING', expiresAt: { gt: now } },
        },
        select: { id: true },
      });
      if (openTransaction) throw new Error('Open Payme transaction already exists for username');

      const currentPrice = await getAuthoritativeBillingPrice({
        id: user.id,
        createdAt: user.createdAt,
        plan: user.plan,
        subscription: { status: user.subscription?.status || 'FREE_TRIAL_ACTIVE' },
      }, input.planId, now, tx);
      if (
        input.amountTiyin % 100 !== 0 ||
        input.amountTiyin !== currentPrice.final_amount * 100 ||
        input.baseAmountUzs !== currentPrice.base_price ||
        input.discountAmountUzs !== currentPrice.discount_amount ||
        input.finalAmountUzs !== currentPrice.final_amount
      ) {
        throw new Error('Payment amount does not match current price');
      }

      await tx.paymentQuote.create({
        data: {
          id: input.quoteId,
          userId: input.userId,
          planId: input.planId,
          provider: 'PAYME',
          baseAmountUzs: input.baseAmountUzs,
          discountAmountUzs: input.discountAmountUzs,
          finalAmountUzs: input.finalAmountUzs,
          discountExpiresAt: input.discountExpiresAt,
          checkoutUrl: '',
          expiresAt: input.expiresAt,
          status: 'PENDING',
        },
      });

      return tx.paymentTransaction.create({
        data: {
          id: randomUUID(),
          userId: input.userId,
          planId: input.planId,
          quoteId: input.quoteId,
          provider: 'PAYME',
          providerTransactionId: input.paycomId,
          status: 'PENDING',
          amountUzs: input.finalAmountUzs,
          baseAmountUzs: input.baseAmountUzs,
          discountPercent: currentPrice.discount_percent,
          discountAmountUzs: input.discountAmountUzs,
          metadata: {
            state: 1,
            createTime: input.createTime,
            performTime: 0,
            cancelTime: 0,
            account: { username: input.username, order_id: input.quoteId },
          },
        },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    const existing = await prisma.paymentTransaction.findUnique({
      where: {
        provider_providerTransactionId: {
          provider: 'PAYME',
          providerTransactionId: input.paycomId,
        },
      },
    });
    if (existing) {
      if (existing.userId === input.userId && existing.amountUzs * 100 === input.amountTiyin) {
        return existing;
      }
      throw new Error('Provider transaction already belongs to a different payment');
    }

    const openTransaction = await prisma.paymentTransaction.findFirst({
      where: {
        provider: 'PAYME',
        userId: input.userId,
        status: 'PENDING',
        quote: { status: 'PENDING', expiresAt: { gt: new Date() } },
      },
      select: { id: true },
    });
    if (openTransaction) throw new Error('Open Payme transaction already exists for username');
    throw error;
  }
}

export async function createPaymeTransaction(input: {
  paycomId: string;
  quoteId: string;
  amountTiyin: number;
  createTime: number;
  username: string;
}): Promise<{ id: string; metadata: Prisma.JsonValue | null; status: string; createdAt: Date }> {
  if (!isDatabaseHealthy()) throw new Error('Billing database is unavailable');
  try {
    return await prisma.$transaction(async (tx) => {
    const existing = await tx.paymentTransaction.findUnique({
      where: {
        provider_providerTransactionId: {
          provider: 'PAYME',
          providerTransactionId: input.paycomId,
        },
      },
    });
    if (existing) {
      if (existing.quoteId !== input.quoteId || existing.amountUzs * 100 !== input.amountTiyin) {
        throw new Error('Provider transaction already belongs to a different quote');
      }
      return existing;
    }

    const quote = await tx.paymentQuote.findUnique({ where: { id: input.quoteId } });
    if (!quote || quote.provider !== 'PAYME' || quote.status !== 'PENDING' || quote.expiresAt <= new Date()) {
      throw new Error('Payment quote is unavailable or expired');
    }
    if (input.amountTiyin !== quote.finalAmountUzs * 100) {
      throw new Error('Payment amount does not match quote');
    }
    await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${quote.userId} FOR UPDATE`;
    const activeTransaction = await tx.paymentTransaction.findFirst({
      where: {
        provider: 'PAYME',
        userId: quote.userId,
        status: 'PENDING',
        quote: {
          status: 'PENDING',
          expiresAt: { gt: new Date() },
        },
      },
      select: { id: true },
    });
    if (activeTransaction) throw new Error('Open Payme transaction already exists for username');

    return tx.paymentTransaction.create({
      data: {
        id: randomUUID(),
        userId: quote.userId,
        planId: quote.planId,
        quoteId: quote.id,
        provider: 'PAYME',
        providerTransactionId: input.paycomId,
        status: 'PENDING',
        amountUzs: quote.finalAmountUzs,
        baseAmountUzs: quote.baseAmountUzs,
        discountPercent: quote.discountAmountUzs > 0
          ? Math.floor((quote.discountAmountUzs * 100) / quote.baseAmountUzs)
          : 0,
        discountAmountUzs: quote.discountAmountUzs,
        metadata: {
          state: 1,
          createTime: input.createTime,
          performTime: 0,
          cancelTime: 0,
          account: { username: input.username, order_id: quote.id },
        },
      },
    });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    const [existing, quote] = await Promise.all([
      prisma.paymentTransaction.findUnique({
        where: {
          provider_providerTransactionId: {
            provider: 'PAYME',
            providerTransactionId: input.paycomId,
          },
        },
      }),
      prisma.paymentQuote.findUnique({ where: { id: input.quoteId }, select: { userId: true } }),
    ]);
    if (existing) {
      if (existing.quoteId === input.quoteId && existing.amountUzs * 100 === input.amountTiyin) {
        return existing;
      }
      throw new Error('Provider transaction already belongs to a different quote');
    }
    if (quote) {
      const activeTransaction = await prisma.paymentTransaction.findFirst({
        where: {
          provider: 'PAYME',
          userId: quote.userId,
          status: 'PENDING',
          quote: { status: 'PENDING', expiresAt: { gt: new Date() } },
        },
        select: { id: true },
      });
      if (activeTransaction) throw new Error('Open Payme transaction already exists for username');
    }
    throw error;
  }
}

export async function getProviderTransaction(provider: string, providerTransactionId: string) {
  if (!isDatabaseHealthy()) return null;
  return prisma.paymentTransaction.findUnique({
    where: { provider_providerTransactionId: { provider, providerTransactionId } },
  });
}

export async function expireClickTransactionIfDue(
  providerTransactionId: string,
  nowMs = Date.now()
): Promise<boolean> {
  if (!isDatabaseHealthy()) return false;
  const initial = await prisma.paymentTransaction.findUnique({
    where: {
      provider_providerTransactionId: {
        provider: 'CLICK',
        providerTransactionId,
      },
    },
    select: { id: true, quoteId: true },
  });
  if (!initial?.quoteId) return false;
  const quoteId = initial.quoteId;

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "payment_quotes" WHERE "id" = ${quoteId} FOR UPDATE`;
    await tx.$queryRaw`SELECT "id" FROM "payment_transactions" WHERE "id" = ${initial.id} FOR UPDATE`;
    const payment = await tx.paymentTransaction.findUnique({ where: { id: initial.id } });
    const quote = await tx.paymentQuote.findUnique({ where: { id: quoteId } });
    if (!payment || !quote || payment.status !== 'PENDING' || quote.status !== 'PENDING') return false;
    if (quote.expiresAt.getTime() > nowMs) return false;

    await tx.paymentTransaction.update({
      where: { id: payment.id },
      data: {
        status: 'CANCELED',
        metadata: {
          ...(payment.metadata && typeof payment.metadata === 'object' && !Array.isArray(payment.metadata)
            ? payment.metadata as Record<string, Prisma.JsonValue>
            : {}),
          stage: 'EXPIRED',
          expiredAt: nowMs,
        },
      },
    });
    await tx.paymentQuote.update({
      where: { id: quote.id },
      data: { status: 'CANCELED' },
    });
    await tx.paymentEvent.create({
      data: {
        userId: payment.userId,
        transactionId: payment.id,
        provider: 'CLICK',
        method: 'TIMEOUT',
        payload: { expiredAt: nowMs },
      },
    });
    return true;
  });
}

export async function expirePaymeTransactionIfDue(
  providerTransactionId: string,
  nowMs = Date.now()
): Promise<boolean> {
  if (!isDatabaseHealthy()) return false;
  const initial = await prisma.paymentTransaction.findUnique({
    where: {
      provider_providerTransactionId: {
        provider: 'PAYME',
        providerTransactionId,
      },
    },
    select: { id: true, quoteId: true },
  });
  if (!initial?.quoteId) return false;
  const quoteId = initial.quoteId;

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "payment_quotes" WHERE "id" = ${quoteId} FOR UPDATE`;
    await tx.$queryRaw`SELECT "id" FROM "payment_transactions" WHERE "id" = ${initial.id} FOR UPDATE`;
    const payment = await tx.paymentTransaction.findUnique({ where: { id: initial.id } });
    const quote = await tx.paymentQuote.findUnique({ where: { id: quoteId } });
    if (!payment || !quote || payment.status !== 'PENDING' || quote.status !== 'PENDING') return false;
    const metadata = payment.metadata && typeof payment.metadata === 'object' && !Array.isArray(payment.metadata)
      ? payment.metadata as Record<string, unknown>
      : {};
    const createTime = Number(metadata.createTime) || payment.createdAt.getTime();
    if (nowMs - createTime < 12 * 60 * 60 * 1000) return false;

    await tx.paymentTransaction.update({
      where: { id: payment.id },
      data: {
        status: 'CANCELED',
        metadata: { ...metadata, state: -1, cancelTime: nowMs, reason: 4 },
      },
    });
    await tx.paymentQuote.update({
      where: { id: payment.quoteId! },
      data: { status: 'CANCELED' },
    });
    await tx.paymentEvent.create({
      data: {
        userId: payment.userId,
        transactionId: payment.id,
        provider: 'PAYME',
        method: 'TIMEOUT',
        payload: { reason: 4, cancelTime: nowMs },
      },
    });
    return true;
  });
}

export async function expirePendingPaymeTransactions(
  nowMs = Date.now(),
  limit = 100
): Promise<number> {
  if (!isDatabaseHealthy()) return 0;
  const cutoff = BigInt(nowMs - 12 * 60 * 60 * 1000);
  const candidates = await prisma.$queryRaw<Array<{ providerTransactionId: string }>>`
    SELECT "providerTransactionId"
    FROM "payment_transactions"
    WHERE "provider" = 'PAYME'
      AND "status" = 'PENDING'
      AND COALESCE(
        NULLIF("metadata"->>'createTime', '')::bigint,
        (EXTRACT(EPOCH FROM "createdAt") * 1000)::bigint
      ) <= ${cutoff}
    ORDER BY "createdAt" ASC
    LIMIT ${limit}
  `;
  let expiredCount = 0;
  for (const candidate of candidates) {
    if (await expirePaymeTransactionIfDue(candidate.providerTransactionId, nowMs)) {
      expiredCount += 1;
    }
  }
  return expiredCount;
}

export async function expirePendingBillingTransactions(
  nowMs = Date.now(),
  limit = 100
): Promise<number> {
  if (!isDatabaseHealthy()) return 0;
  const safeLimit = Math.min(1000, Math.max(1, Math.trunc(limit)));
  const paymeCutoff = BigInt(nowMs - 12 * 60 * 60 * 1000);
  const dueAt = new Date(nowMs);
  const candidates = await prisma.$queryRaw<Array<{
    provider: string;
    providerTransactionId: string;
  }>>`
    SELECT pt."provider", pt."providerTransactionId"
    FROM "payment_transactions" pt
    INNER JOIN "payment_quotes" pq ON pq."id" = pt."quoteId"
    WHERE pt."status" = 'PENDING'
      AND pq."status" = 'PENDING'
      AND (
        (pt."provider" = 'CLICK' AND pq."expiresAt" <= ${dueAt})
        OR (
          pt."provider" = 'PAYME'
          AND COALESCE(
            NULLIF(pt."metadata"->>'createTime', '')::bigint,
            (EXTRACT(EPOCH FROM pt."createdAt") * 1000)::bigint
          ) <= ${paymeCutoff}
        )
      )
    ORDER BY pt."createdAt" ASC
    LIMIT ${safeLimit}
  `;
  let expiredCount = 0;
  for (const candidate of candidates) {
    const expired = candidate.provider === 'CLICK'
      ? await expireClickTransactionIfDue(candidate.providerTransactionId, nowMs)
      : await expirePaymeTransactionIfDue(candidate.providerTransactionId, nowMs);
    if (expired) expiredCount++;
  }
  return expiredCount;
}

export async function expireUserSubscriptionIfDue(
  userId: string,
  now = new Date()
): Promise<boolean> {
  if (!isDatabaseHealthy()) return false;
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT u."id"
      FROM "users" u
      LEFT JOIN "subscriptions" s ON s."userId" = u."id"
      WHERE u."id" = ${userId}
      FOR UPDATE OF u
    `;
    if (locked.length === 0) return false;
    const user = await tx.user.findUnique({
      where: { id: userId },
      include: { subscription: true },
    });
    if (!user) return false;
    const expiry = user.planExpiresAt ?? user.subscription?.proExpiresAt;
    const isPaidPlan = user.plan !== 'FREE' || user.subscription?.status === 'PRO_ACTIVE';
    if (!isPaidPlan || !expiry || expiry > now) return false;

    await tx.user.update({
      where: { id: userId },
      data: { plan: 'FREE', planExpiresAt: null },
    });
    await tx.subscription.updateMany({
      where: { userId, status: 'PRO_ACTIVE' },
      data: { status: 'PRO_EXPIRED' },
    });
    await tx.tariffHistory.updateMany({
      where: { userId, status: 'ACTIVE', expiresAt: { lte: now } },
      data: { status: 'EXPIRED' },
    });
    await tx.subscriptionHistory.updateMany({
      where: { userId, status: 'ACTIVE', expiresAt: { lte: now } },
      data: { status: 'EXPIRED' },
    });
    return true;
  });
}

export async function expireElapsedSubscriptions(
  now = new Date(),
  limit = 100
): Promise<string[]> {
  if (!isDatabaseHealthy()) return [];
  const safeLimit = Math.min(1000, Math.max(1, Math.trunc(limit)));
  const candidates = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT u."id"
    FROM "users" u
    LEFT JOIN "subscriptions" s ON s."userId" = u."id"
    WHERE (
      (u."plan" <> 'FREE' OR s."status" = 'PRO_ACTIVE')
      AND COALESCE(u."plan_expires_at", s."proExpiresAt") <= ${now}
    )
    ORDER BY COALESCE(u."plan_expires_at", s."proExpiresAt") ASC
    LIMIT ${safeLimit}
  `;
  const expiredUserIds: string[] = [];
  for (const candidate of candidates) {
    if (await expireUserSubscriptionIfDue(candidate.id, now)) {
      expiredUserIds.push(candidate.id);
    }
  }
  return expiredUserIds;
}

export async function getClickPreparedTransaction(id: string) {
  if (!isDatabaseHealthy()) return null;
  return prisma.paymentTransaction.findUnique({
    where: { id },
    include: { quote: true },
  });
}

export async function prepareClickTransaction(input: {
  clickTransactionId: string;
  quoteId: string;
  amountUzs: number;
  payload: Prisma.InputJsonValue;
}) {
  if (!isDatabaseHealthy()) throw new Error('Billing database is unavailable');
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "payment_quotes" WHERE "id" = ${input.quoteId} FOR UPDATE`;
    const quote = await tx.paymentQuote.findUnique({ where: { id: input.quoteId } });
    if (!quote || quote.provider !== 'CLICK' || quote.status !== 'PENDING' || quote.expiresAt <= new Date()) {
      throw new Error('Payment quote is unavailable or expired');
    }
    if (input.amountUzs !== quote.finalAmountUzs) {
      throw new Error('Payment amount does not match quote');
    }

    const existing = await tx.paymentTransaction.findUnique({
      where: {
        provider_providerTransactionId: {
          provider: 'CLICK',
          providerTransactionId: input.clickTransactionId,
        },
      },
    });
    if (existing) {
      if (existing.quoteId !== quote.id || existing.amountUzs !== input.amountUzs) {
        throw new Error('Provider transaction already belongs to a different quote');
      }
      return existing;
    }

    const quoteTransaction = await tx.paymentTransaction.findUnique({
      where: { quoteId: quote.id },
    });
    if (quoteTransaction) {
      throw new Error(
        quoteTransaction.status === 'COMPLETED'
          ? 'Payment quote is already paid'
          : 'Payment quote already has a prepared transaction'
      );
    }

    return tx.paymentTransaction.create({
      data: {
        id: randomUUID(),
        userId: quote.userId,
        planId: quote.planId,
        quoteId: quote.id,
        provider: 'CLICK',
        providerTransactionId: input.clickTransactionId,
        status: 'PENDING',
        amountUzs: quote.finalAmountUzs,
        baseAmountUzs: quote.baseAmountUzs,
        discountPercent: quote.discountAmountUzs > 0
          ? Math.floor((quote.discountAmountUzs * 100) / quote.baseAmountUzs)
          : 0,
        discountAmountUzs: quote.discountAmountUzs,
        metadata: { stage: 'PREPARED' },
      },
    });
  });
}

export async function cancelClickTransaction(input: {
  preparedTransactionId: string;
  clickTransactionId: string;
  payload: Prisma.InputJsonValue;
}): Promise<'CANCELED' | 'ALREADY_PAID' | 'NOT_FOUND'> {
  if (!isDatabaseHealthy()) throw new Error('Billing database is unavailable');
  return prisma.$transaction(async (tx) => {
    const initial = await tx.paymentTransaction.findUnique({
      where: { id: input.preparedTransactionId },
      select: { quoteId: true },
    });
    if (!initial?.quoteId) return 'NOT_FOUND';
    await tx.$queryRaw`SELECT "id" FROM "payment_quotes" WHERE "id" = ${initial.quoteId} FOR UPDATE`;
    const payment = await tx.paymentTransaction.findUnique({
      where: { id: input.preparedTransactionId },
    });
    if (
      !payment ||
      payment.provider !== 'CLICK' ||
      payment.providerTransactionId !== input.clickTransactionId
    ) {
      return 'NOT_FOUND';
    }
    if (payment.status === 'COMPLETED') return 'ALREADY_PAID';
    if (payment.status !== 'CANCELED') {
      await tx.paymentTransaction.update({
        where: { id: payment.id },
        data: { status: 'CANCELED' },
      });
      await tx.paymentQuote.update({
        where: { id: payment.quoteId! },
        data: { status: 'CANCELED' },
      });
    }
    await tx.paymentEvent.create({
      data: {
        userId: payment.userId,
        transactionId: payment.id,
        provider: 'CLICK',
        method: 'CANCEL',
        payload: input.payload,
      },
    });
    return 'CANCELED';
  });
}

export async function getPaymeStatement(from: number, to: number) {
  if (!isDatabaseHealthy()) return [];
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
    FROM "payment_transactions"
    WHERE "provider" = 'PAYME'
      AND COALESCE(
        NULLIF("metadata"->>'createTime', '')::bigint,
        (EXTRACT(EPOCH FROM "createdAt") * 1000)::bigint
      ) BETWEEN ${BigInt(from)} AND ${BigInt(to)}
    ORDER BY COALESCE(
      NULLIF("metadata"->>'createTime', '')::bigint,
      (EXTRACT(EPOCH FROM "createdAt") * 1000)::bigint
    ) ASC
  `;
  if (rows.length === 0) return [];
  const transactions = await prisma.paymentTransaction.findMany({
    where: { id: { in: rows.map((row) => row.id) } },
    include: { quote: true },
  });
  const byId = new Map(transactions.map((transaction) => [transaction.id, transaction]));
  return rows.flatMap((row) => {
    const transaction = byId.get(row.id);
    return transaction ? [transaction] : [];
  });
}

export async function settleProviderPayment(input: {
  provider: 'CLICK' | 'PAYME';
  providerTransactionId: string;
  quoteId: string;
  amountUzs: number;
  payload: Prisma.InputJsonValue;
}): Promise<{
  idempotent: boolean;
  userId: string;
  plan: 'PRO' | 'MAX';
  planExpiresAt: Date;
  startedAt: Date;
  performTime: number;
}> {
  if (!isDatabaseHealthy()) throw new Error('Billing database is unavailable');
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "payment_quotes" WHERE "id" = ${input.quoteId} FOR UPDATE`;
    const quote = await tx.paymentQuote.findUnique({ where: { id: input.quoteId } });
    if (!quote || quote.provider !== input.provider) throw new Error('Payment quote not found');
    if (input.amountUzs !== quote.finalAmountUzs) throw new Error('Payment amount does not match quote');

    let payment = await tx.paymentTransaction.findUnique({
      where: {
        provider_providerTransactionId: {
          provider: input.provider,
          providerTransactionId: input.providerTransactionId,
        },
      },
    });
    if (payment && payment.quoteId !== quote.id) throw new Error('Provider transaction quote mismatch');
    if (payment?.status === 'COMPLETED') {
      return {
        idempotent: true,
        userId: payment.userId,
        plan: quote.planId.startsWith('max_') ? 'MAX' : 'PRO',
        planExpiresAt: payment.expiresAt || quote.createdAt,
        startedAt: payment.paidAt || quote.createdAt,
        performTime: Number(
          payment.metadata && typeof payment.metadata === 'object' && !Array.isArray(payment.metadata)
            ? (payment.metadata as Record<string, unknown>).performTime
            : 0
        ) || payment.paidAt?.getTime() || quote.createdAt.getTime(),
      };
    }
    if (!payment) {
      payment = await tx.paymentTransaction.create({
        data: {
          id: randomUUID(),
          userId: quote.userId,
          planId: quote.planId,
          quoteId: quote.id,
          provider: input.provider,
          providerTransactionId: input.providerTransactionId,
          status: 'PENDING',
          amountUzs: quote.finalAmountUzs,
          baseAmountUzs: quote.baseAmountUzs,
          discountPercent: quote.discountAmountUzs > 0
            ? Math.floor((quote.discountAmountUzs * 100) / quote.baseAmountUzs)
            : 0,
          discountAmountUzs: quote.discountAmountUzs,
        },
      });
    }
    if (quote.status !== 'PENDING') throw new Error('Payment quote already used or canceled');

    await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${quote.userId} FOR UPDATE`;
    const user = await tx.user.findUnique({
      where: { id: quote.userId },
      include: { subscription: true },
    });
    if (!user || !user.isActive) throw new Error('User is unavailable');
    if (quote.discountAmountUzs > 0) {
      const [discount, priorPaidTransaction] = await Promise.all([
        tx.userDiscount.findUnique({ where: { userId: user.id } }),
        tx.paymentTransaction.findFirst({
          where: {
            userId: user.id,
            status: { in: ['COMPLETED', 'SUCCESS'] },
            id: { not: payment.id },
          },
          select: { id: true },
        }),
      ]);
      if (!discount?.discountEligible || priorPaidTransaction) {
        throw new Error('First-purchase discount is no longer available');
      }
    }

    const targetPlan: Plan = quote.planId.startsWith('max_') ? 'MAX' : 'PRO';
    const period = quote.planId.endsWith('_yearly') ? 'YEARLY' : 'MONTHLY';
    const currentExpiry = user.planExpiresAt || user.subscription?.proExpiresAt;
    const currentActive = Boolean(currentExpiry && currentExpiry > new Date());
    if (currentActive && user.plan === 'MAX' && targetPlan === 'PRO') {
      throw new Error('MAX subscription cannot be downgraded to PRO');
    }

    const now = new Date();
    const performTime = now.getTime();
    const startedAt =
      currentActive && user.plan === targetPlan && user.subscription?.proStartedAt
        ? user.subscription.proStartedAt
        : now;
    const baseTime =
      currentActive && user.plan === targetPlan && currentExpiry
        ? currentExpiry
        : now;
    const durationDays = period === 'YEARLY' ? 365 : 30;
    const planExpiresAt = new Date(baseTime.getTime() + durationDays * 86400000);
    await tx.tariffHistory.updateMany({
      where: { userId: user.id, status: 'ACTIVE' },
      data: { status: 'REPLACED' },
    });
    await tx.subscriptionHistory.updateMany({
      where: { userId: user.id, status: 'ACTIVE' },
      data: { status: 'REPLACED' },
    });
    await tx.tariffHistory.create({
      data: {
        id: randomUUID(),
        userId: user.id,
        plan: targetPlan,
        period,
        status: 'ACTIVE',
        activatedAt: startedAt,
        expiresAt: planExpiresAt,
        source: 'PAYMENT',
        orderId: input.providerTransactionId,
      },
    });
    await tx.subscriptionHistory.create({
      data: {
        id: randomUUID(),
        userId: user.id,
        planId: quote.planId,
        status: 'ACTIVE',
        startedAt,
        expiresAt: planExpiresAt,
        source: input.provider,
        metadata: { providerTransactionId: input.providerTransactionId },
      },
    });
    await tx.user.update({
      where: { id: user.id },
      data: { plan: targetPlan, planExpiresAt },
    });
    await tx.subscription.upsert({
      where: { userId: user.id },
      create: {
        userId: user.id,
        status: 'PRO_ACTIVE',
        trialStartedAt: now,
        trialExpiresAt: now,
        trialUsed: true,
        proStartedAt: startedAt,
        proExpiresAt: planExpiresAt,
        platform: input.provider,
        storeOrderId: input.providerTransactionId,
      },
      update: {
        status: 'PRO_ACTIVE',
        proStartedAt: startedAt,
        proExpiresAt: planExpiresAt,
        platform: input.provider,
        storeOrderId: input.providerTransactionId,
      },
    });
    await tx.userDiscount.updateMany({
      where: { userId: user.id, discountEligible: true },
      data: { discountEligible: false },
    });
    await tx.paymentTransaction.update({
      where: { id: payment.id },
      data: {
        status: 'COMPLETED',
        paidAt: now,
        expiresAt: planExpiresAt,
        metadata: {
          ...(payment.metadata && typeof payment.metadata === 'object' && !Array.isArray(payment.metadata)
            ? payment.metadata as Record<string, Prisma.JsonValue>
            : {}),
          state: 2,
          performTime,
          payload: input.payload,
        },
      },
    });
    await tx.paymentQuote.update({
      where: { id: quote.id },
      data: { status: 'PAID' },
    });
    await tx.paymentEvent.create({
      data: {
        userId: user.id,
        transactionId: payment.id,
        provider: input.provider,
        method: 'PERFORM',
        payload: input.payload,
      },
    });
    return { idempotent: false, userId: user.id, plan: targetPlan, planExpiresAt, startedAt, performTime };
  });
}

export async function cancelPaymeTransaction(input: {
  providerTransactionId: string;
  reason: number;
  payload: Prisma.InputJsonValue;
  cancelTime: number;
}): Promise<{
  transactionId: string;
  userId: string;
  state: -1;
  createTime: number;
  performTime: number;
  cancelTime: number;
}> {
  if (!isDatabaseHealthy()) throw new Error('Billing database is unavailable');
  return prisma.$transaction(async (tx) => {
    const initial = await tx.paymentTransaction.findUnique({
      where: {
        provider_providerTransactionId: {
          provider: 'PAYME',
          providerTransactionId: input.providerTransactionId,
        },
      },
      select: { id: true, quoteId: true },
    });
    if (!initial) throw new Error('Payme transaction not found');
    if (initial.quoteId) {
      await tx.$queryRaw`SELECT "id" FROM "payment_quotes" WHERE "id" = ${initial.quoteId} FOR UPDATE`;
    }
    const payment = await tx.paymentTransaction.findUnique({ where: { id: initial.id } });
    if (!payment) throw new Error('Payme transaction not found');
    const metadata = payment.metadata && typeof payment.metadata === 'object' && !Array.isArray(payment.metadata)
      ? payment.metadata as Record<string, unknown>
      : {};
    const previousState = Number(metadata.state);
    const wasPerformed =
      payment.status === 'COMPLETED' ||
      payment.status === 'REFUNDED' ||
      previousState === 2 ||
      previousState === -2;
    if (wasPerformed) throw new Error('Payme transaction already performed');
    const state = -1 as const;
    const cancelTime = Number(metadata.cancelTime) || input.cancelTime;
    const createTime = Number(metadata.createTime) || payment.createdAt.getTime();
    const performTime = Number(metadata.performTime) || payment.paidAt?.getTime() || 0;
    const updatedMetadata = {
      ...metadata,
      state,
      cancelTime,
      reason: metadata.reason ?? input.reason,
    };

    await tx.paymentTransaction.update({
      where: { id: payment.id },
      data: { status: 'CANCELED', metadata: updatedMetadata },
    });
    if (payment.quoteId) {
      await tx.paymentQuote.update({
        where: { id: payment.quoteId },
        data: { status: 'CANCELED' },
      });
    }
    await tx.paymentEvent.create({
      data: {
        userId: payment.userId,
        transactionId: payment.id,
        provider: 'PAYME',
        method: 'CANCEL',
        payload: input.payload,
      },
    });
    return { transactionId: payment.id, userId: payment.userId, state, createTime, performTime, cancelTime };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
