import { randomUUID } from 'node:crypto';
import { checkDatabaseConnection, disconnectDatabase, prisma } from '../src/db/client.js';
import {
  createPaymeCatalogTransaction,
  createPaymeTransaction,
  expireClickTransactionIfDue,
  expireElapsedSubscriptions,
  expirePaymeTransactionIfDue,
  expirePendingBillingTransactions,
  persistPaymentQuote,
  prepareClickTransaction,
  settleProviderPayment,
} from '../src/billing/billing.persistence.js';

const databaseTest = process.env.BILLING_TEST_DATABASE_URL ? describe : describe.skip;

databaseTest('database-backed billing settlement', () => {
  let userId: string;
  let quoteId: string;
  let providerTransactionId: string;

  beforeAll(async () => {
    const connection = await checkDatabaseConnection();
    if (!connection.connected) {
      throw new Error(`Billing test database is unavailable: ${connection.error}`);
    }

    userId = randomUUID();
    quoteId = randomUUID();
    providerTransactionId = `payme_test_${randomUUID()}`;
    await prisma.user.create({
      data: { id: userId, email: `${userId}@billing-test.mathcity.ai` },
    });
    await prisma.subscriptionPlan.upsert({
      where: { id: 'pro_monthly' },
      create: {
        id: 'pro_monthly',
        tier: 'PRO',
        billingCycle: 'MONTHLY',
        basePriceUzs: 29000,
        discountPercent: 30,
      },
      update: {
        tier: 'PRO',
        billingCycle: 'MONTHLY',
        basePriceUzs: 29000,
        discountPercent: 30,
        isActive: true,
      },
    });
    await persistPaymentQuote({
      id: quoteId,
      userId,
      planId: 'pro_monthly',
      provider: 'PAYME',
      baseAmountUzs: 29000,
      discountAmountUzs: 0,
      finalAmountUzs: 29000,
      discountExpiresAt: null,
      checkoutUrl: 'https://example.invalid/test',
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    });
  });

  afterAll(async () => {
    if (userId) {
      await prisma.paymentEvent.deleteMany({ where: { userId } });
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    if (process.env.BILLING_TEST_DATABASE_URL) await disconnectDatabase();
  });

  it('settles duplicate callbacks once in one database transaction', async () => {
    const input = {
      provider: 'PAYME' as const,
      providerTransactionId,
      quoteId,
      amountUzs: 29000,
      payload: { method: 'PerformTransaction' },
    };

    const [first, duplicate] = await Promise.all([
      settleProviderPayment(input),
      settleProviderPayment(input),
    ]);

    expect([first.idempotent, duplicate.idempotent].sort()).toEqual([false, true]);
    expect(await prisma.paymentTransaction.count({
      where: { provider: 'PAYME', providerTransactionId, status: 'COMPLETED' },
    })).toBe(1);
    expect(await prisma.tariffHistory.count({
      where: { userId, status: 'ACTIVE' },
    })).toBe(1);
    expect(await prisma.subscriptionHistory.count({
      where: { userId, status: 'ACTIVE' },
    })).toBe(1);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).plan).toBe('PRO');
  });

  it('expires Payme transactions at 12 hours with the protocol timeout reason', async () => {
    const timeoutQuoteId = randomUUID();
    const timeoutTransactionId = `payme_timeout_${randomUUID()}`;
    await persistPaymentQuote({
      id: timeoutQuoteId,
      userId,
      planId: 'pro_monthly',
      provider: 'PAYME',
      baseAmountUzs: 29000,
      discountAmountUzs: 0,
      finalAmountUzs: 29000,
      discountExpiresAt: null,
      checkoutUrl: 'https://example.invalid/test',
      expiresAt: new Date(Date.now() + 13 * 60 * 60 * 1000),
    });
    await createPaymeTransaction({
      paycomId: timeoutTransactionId,
      quoteId: timeoutQuoteId,
      amountTiyin: 2900000,
      createTime: Date.now() - 12 * 60 * 60 * 1000 - 1,
      username: 'billing-test-user',
    });

    expect(await expirePaymeTransactionIfDue(timeoutTransactionId)).toBe(true);
    expect(await expirePaymeTransactionIfDue(timeoutTransactionId)).toBe(false);
    const transaction = await prisma.paymentTransaction.findUniqueOrThrow({
      where: {
        provider_providerTransactionId: {
          provider: 'PAYME',
          providerTransactionId: timeoutTransactionId,
        },
      },
    });
    expect(transaction.status).toBe('CANCELED');
    expect(transaction.metadata).toMatchObject({ state: -1, reason: 4 });
    expect((await prisma.paymentQuote.findUniqueOrThrow({ where: { id: timeoutQuoteId } })).status).toBe('CANCELED');
  });

  it('expires pending Click transactions once when the scheduled job runs concurrently', async () => {
    const clickQuoteId = randomUUID();
    const clickTransactionId = `click_timeout_${randomUUID()}`;
    await persistPaymentQuote({
      id: clickQuoteId,
      userId,
      planId: 'pro_monthly',
      provider: 'CLICK',
      baseAmountUzs: 29000,
      discountAmountUzs: 0,
      finalAmountUzs: 29000,
      discountExpiresAt: null,
      checkoutUrl: 'https://example.invalid/test',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });
    await prepareClickTransaction({
      clickTransactionId,
      quoteId: clickQuoteId,
      amountUzs: 29000,
      payload: { method: 'Prepare' },
    });
    await prisma.paymentQuote.update({
      where: { id: clickQuoteId },
      data: { expiresAt: new Date(Date.now() - 1) },
    });

    const [directExpiry, scheduledExpiry] = await Promise.all([
      expireClickTransactionIfDue(clickTransactionId),
      expirePendingBillingTransactions(),
    ]);

    expect(Number(directExpiry) + scheduledExpiry).toBe(1);
    const transaction = await prisma.paymentTransaction.findUniqueOrThrow({
      where: {
        provider_providerTransactionId: {
          provider: 'CLICK',
          providerTransactionId: clickTransactionId,
        },
      },
    });
    expect(transaction.status).toBe('CANCELED');
    expect(transaction.metadata).toMatchObject({ stage: 'EXPIRED' });
    expect(await prisma.paymentEvent.count({
      where: { transactionId: transaction.id, method: 'TIMEOUT' },
    })).toBe(1);
    expect(await expirePendingBillingTransactions()).toBe(0);
  });

  it('expires subscriptions exactly once under concurrent scheduler runs', async () => {
    const now = new Date();
    const expiredAt = new Date(now.getTime() - 1);
    await prisma.user.update({
      where: { id: userId },
      data: { plan: 'PRO', planExpiresAt: expiredAt },
    });
    await prisma.subscription.upsert({
      where: { userId },
      create: {
        userId,
        status: 'PRO_ACTIVE',
        trialExpiresAt: expiredAt,
        proExpiresAt: expiredAt,
      },
      update: {
        status: 'PRO_ACTIVE',
        trialExpiresAt: expiredAt,
        proExpiresAt: expiredAt,
      },
    });

    const [firstRun, secondRun] = await Promise.all([
      expireElapsedSubscriptions(now),
      expireElapsedSubscriptions(now),
    ]);

    expect(firstRun.length + secondRun.length).toBe(1);
    expect(await expireElapsedSubscriptions(now)).toEqual([]);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).plan).toBe('FREE');
    expect((await prisma.subscription.findUniqueOrThrow({ where: { userId } })).status).toBe('PRO_EXPIRED');
  });

  it('creates and reuses a persistent Payme catalog transaction without a pre-existing quote', async () => {
    const catalogUserId = randomUUID();
    const catalogQuoteId = randomUUID();
    const catalogUsername = `billing_catalog_${catalogUserId.slice(0, 8)}`;
    const catalogPaycomId = `payme_catalog_${randomUUID()}`;
    await prisma.user.create({
      data: {
        id: catalogUserId,
        email: `${catalogUserId}@billing-test.mathcity.ai`,
        username: catalogUsername,
        usernameLower: catalogUsername.toLowerCase(),
      },
    });

    try {
      const input = {
        paycomId: catalogPaycomId,
        userId: catalogUserId,
        username: catalogUsername,
        planId: 'pro_monthly' as const,
        quoteId: catalogQuoteId,
        amountTiyin: 2900000,
        createTime: Date.now(),
        baseAmountUzs: 29000,
        discountAmountUzs: 0,
        finalAmountUzs: 29000,
        discountExpiresAt: null,
        expiresAt: new Date(Date.now() + 12 * 60 * 60 * 1000),
      };
      const [created, duplicate] = await Promise.all([
        createPaymeCatalogTransaction(input),
        createPaymeCatalogTransaction(input),
      ]);

      expect(created.id).toBe(duplicate.id);
      expect(await prisma.paymentQuote.findUniqueOrThrow({ where: { id: catalogQuoteId } })).toMatchObject({
        userId: catalogUserId,
        provider: 'PAYME',
        planId: 'pro_monthly',
        finalAmountUzs: 29000,
      });
      expect(await prisma.paymentTransaction.count({
        where: {
          provider: 'PAYME',
          providerTransactionId: catalogPaycomId,
          status: 'PENDING',
        },
      })).toBe(1);
    } finally {
      await prisma.paymentEvent.deleteMany({ where: { userId: catalogUserId } });
      await prisma.user.delete({ where: { id: catalogUserId } });
    }
  });
});
