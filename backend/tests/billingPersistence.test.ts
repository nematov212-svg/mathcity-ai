import { randomUUID } from 'node:crypto';
import { checkDatabaseConnection, disconnectDatabase, prisma } from '../src/db/client.js';
import {
  createPaymeTransaction,
  expirePaymeTransactionIfDue,
  persistPaymentQuote,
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
});
