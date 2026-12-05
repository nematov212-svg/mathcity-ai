import { randomBytes, randomUUID } from 'node:crypto';

const databaseTest = process.env.BILLING_TEST_DATABASE_URL ? describe : describe.skip;

describe('Google Play billing token protection', () => {
  let decryptGooglePlayToken: (value: string) => string;
  let encryptGooglePlayToken: (value: string) => string;
  let hashGooglePlayToken: (value: string) => string;
  let createGooglePlayAccountId: (userId: string) => string;

  beforeAll(async () => {
    process.env.GOOGLE_PLAY_TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    process.env.GOOGLE_PLAY_TOKEN_HASH_KEY = randomBytes(32).toString('base64');
    process.env.GOOGLE_PLAY_ACCOUNT_ID_KEY = randomBytes(32).toString('base64');
    const crypto = await import('../src/billing/googlePlay.crypto.js');
    decryptGooglePlayToken = crypto.decryptGooglePlayToken;
    encryptGooglePlayToken = crypto.encryptGooglePlayToken;
    hashGooglePlayToken = crypto.hashGooglePlayToken;
    createGooglePlayAccountId = crypto.createGooglePlayAccountId;
  });

  it('encrypts tokens at rest and produces stable, unlinkable identifiers', () => {
    const token = `play-token-${randomUUID()}`;
    const encrypted = encryptGooglePlayToken(token);
    expect(encrypted).not.toContain(token);
    expect(decryptGooglePlayToken(encrypted)).toBe(token);
    expect(hashGooglePlayToken(token)).toBe(hashGooglePlayToken(token));
    expect(createGooglePlayAccountId('user-one')).toBe(createGooglePlayAccountId('user-one'));
    expect(createGooglePlayAccountId('user-one')).not.toBe(createGooglePlayAccountId('user-two'));
  });
});

databaseTest('Google Play purchase verification persistence', () => {
  it('persists and projects the subscription once across concurrent verification', async () => {
    jest.resetModules();
    process.env.DATABASE_URL = process.env.BILLING_TEST_DATABASE_URL;
    process.env.PLAY_BILLING_ENABLED = 'true';
    process.env.PLAY_ALLOW_TEST_PURCHASES = 'true';
    process.env.GOOGLE_PLAY_PACKAGE_NAME = 'ai.mathcity.test';
    process.env.GOOGLE_PLAY_TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    process.env.GOOGLE_PLAY_TOKEN_HASH_KEY = randomBytes(32).toString('base64');
    process.env.GOOGLE_PLAY_ACCOUNT_ID_KEY = randomBytes(32).toString('base64');
    process.env.GOOGLE_PLAY_PRODUCT_PRO_MONTHLY = 'test.pro.monthly';
    process.env.GOOGLE_PLAY_BASE_PLAN_PRO_MONTHLY = 'monthly';
    process.env.GOOGLE_PLAY_OFFER_PRO_MONTHLY = '';

    const { checkDatabaseConnection, disconnectDatabase, prisma } =
      await import('../src/db/client.js');
    const { createGooglePlayAccountId } =
      await import('../src/billing/googlePlay.crypto.js');
    const {
      createGooglePlayPurchaseIntent,
      syncUserGooglePlayPurchases,
      verifyGooglePlayPurchase,
    } =
      await import('../src/billing/googlePlay.billing.js');
    const { googlePlayPublisher } =
      await import('../src/billing/googlePlay.client.js');
    const database = await checkDatabaseConnection();
    if (!database.connected) {
      throw new Error(`Billing test database is unavailable: ${database.error}`);
    }

    const userId = randomUUID();
    const token = `test-purchase-${randomUUID()}`;
    const purchaseTime = new Date();
    const expiresAt = new Date(purchaseTime.getTime() + 30 * 24 * 60 * 60 * 1000);
    const monthlyPlan = {
      id: 'pro_monthly',
      tier: 'PRO' as const,
      billingCycle: 'MONTHLY',
      basePriceUzs: 29000,
    };
    await prisma.subscriptionPlan.upsert({
      where: { id: monthlyPlan.id },
      create: monthlyPlan,
      update: {
        tier: monthlyPlan.tier,
        billingCycle: monthlyPlan.billingCycle,
        basePriceUzs: monthlyPlan.basePriceUzs,
      },
    });
    await prisma.user.create({
      data: { id: userId, email: `${userId}@play-test.mathcity.ai` },
    });

    try {
      const intent = await createGooglePlayPurchaseIntent(userId, 'pro_monthly', purchaseTime);
      const publisher = {
        getSubscription: jest.fn().mockResolvedValue({
          subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
          acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
          startTime: purchaseTime.toISOString(),
          latestOrderId: `GPA.test.${randomUUID()}`,
          externalAccountIdentifiers: {
            obfuscatedExternalAccountId: createGooglePlayAccountId(userId),
          },
          lineItems: [{
            productId: 'test.pro.monthly',
            expiryTime: expiresAt.toISOString(),
            offerDetails: { basePlanId: 'monthly' },
          }],
        }),
        acknowledge: jest.fn(),
        verifyPubsubToken: jest.fn(),
      };

      const [first, duplicate] = await Promise.all([
        verifyGooglePlayPurchase(
          { userId, purchaseToken: token, intentId: intent.id },
          publisher,
          purchaseTime
        ),
        verifyGooglePlayPurchase(
          { userId, purchaseToken: token, intentId: intent.id },
          publisher,
          purchaseTime
        ),
      ]);

      expect([first.idempotent, duplicate.idempotent].sort()).toEqual([false, true]);
      expect(await prisma.googlePlayPurchase.count({ where: { userId } })).toBe(1);
      expect(await prisma.googlePlayEvent.count({
        where: { userId, eventType: 'PURCHASE_VERIFIED' },
      })).toBe(2);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).plan).toBe('PRO');

      jest.spyOn(googlePlayPublisher, 'getSubscription').mockResolvedValue({
        subscriptionState: 'SUBSCRIPTION_STATE_ON_HOLD',
        acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
        startTime: purchaseTime.toISOString(),
        externalAccountIdentifiers: {
          obfuscatedExternalAccountId: createGooglePlayAccountId(userId),
        },
        lineItems: [{
          productId: 'test.pro.monthly',
          expiryTime: expiresAt.toISOString(),
          offerDetails: { basePlanId: 'monthly' },
        }],
      });
      await syncUserGooglePlayPurchases(userId);

      expect((await prisma.googlePlayPurchase.findFirstOrThrow({ where: { userId } }))
        .subscriptionState).toBe('SUBSCRIPTION_STATE_ON_HOLD');
      expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).plan)
        .toBe('FREE');
    } finally {
      await prisma.googlePlayEvent.deleteMany({ where: { userId } });
      await prisma.user.deleteMany({ where: { id: userId } });
      await disconnectDatabase();
    }
  });
});
