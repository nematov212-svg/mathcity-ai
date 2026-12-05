import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { config } from '../../config/env.js';
import { authMiddleware, AuthenticatedRequest } from '../../middleware/auth.js';
import {
  googlePlayBillingRateLimiter,
  googlePlayRtdnRateLimiter,
} from '../../middleware/rateLimit.js';
import {
  createGooglePlayPurchaseIntent,
  getGooglePlayCatalog,
  GooglePlayBillingError,
  handleGooglePlayRtdn,
  isGooglePlayBillingEnabled,
  recordGooglePlayEvent,
  syncUserGooglePlayPurchases,
  verifyGooglePlayPurchase,
} from '../../billing/googlePlay.billing.js';
import { googlePlayPublisher } from '../../billing/googlePlay.client.js';
import { hashGooglePlayToken } from '../../billing/googlePlay.crypto.js';

export const googlePlayRouter = Router();

const intentSchema = z.object({
  planId: z.enum(['pro_monthly', 'pro_yearly', 'max_monthly', 'max_yearly']),
});

const verifySchema = z.object({
  intentId: z.string().uuid().optional(),
  purchaseToken: z.string().min(16).max(8192),
});

const restoreSchema = z.object({
  purchaseTokens: z.array(z.string().min(16).max(8192)).max(10),
});

const pubsubEnvelopeSchema = z.object({
  message: z.object({
    messageId: z.string().min(1).max(512),
    data: z.string().min(1).max(65536),
  }),
}).passthrough();

function errorResponse(res: Response, error: unknown) {
  if (error instanceof GooglePlayBillingError) {
    return res.status(error.statusCode).json({ success: false, error: error.message });
  }
  console.error('[Google Play Billing] Request failed:', error instanceof Error ? error.message : 'unknown error');
  return res.status(500).json({
    success: false,
    error: 'Google Play xaridini qayta ishlashda xatolik yuz berdi.',
  });
}

function safeTokenFingerprint(token: string): string | null {
  try {
    return hashGooglePlayToken(token);
  } catch {
    return null;
  }
}

googlePlayRouter.get(
  '/catalog',
  authMiddleware,
  googlePlayBillingRateLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const catalog = await getGooglePlayCatalog(req.user!.id);
      return res.json({ success: true, data: catalog });
    } catch (error) {
      return errorResponse(res, error);
    }
  }
);

googlePlayRouter.post(
  '/intent',
  authMiddleware,
  googlePlayBillingRateLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    if (!isGooglePlayBillingEnabled()) {
      return res.status(503).json({ success: false, error: 'Google Play Billing vaqtincha o‘chirilgan.' });
    }
    const parsed = intentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, error: 'Xarid tarifi noto‘g‘ri.' });
    }
    try {
      const intent = await createGooglePlayPurchaseIntent(req.user!.id, parsed.data.planId);
      return res.json({ success: true, data: intent });
    } catch (error) {
      return errorResponse(res, error);
    }
  }
);

googlePlayRouter.post(
  '/sync',
  authMiddleware,
  googlePlayBillingRateLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const refreshedCount = await syncUserGooglePlayPurchases(req.user!.id);
      return res.json({ success: true, data: { refreshedCount } });
    } catch (error) {
      return errorResponse(res, error);
    }
  }
);

googlePlayRouter.post(
  '/verify',
  authMiddleware,
  googlePlayBillingRateLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = verifySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, error: 'Google Play xarid ma’lumoti noto‘g‘ri.' });
    }
    try {
      const result = await verifyGooglePlayPurchase({
        userId: req.user!.id,
        purchaseToken: parsed.data.purchaseToken,
        intentId: parsed.data.intentId,
      });
      return res.json({ success: true, data: result });
    } catch (error) {
      try {
        await recordGooglePlayEvent({
          userId: req.user!.id,
          eventType: 'PURCHASE_VERIFICATION_REJECTED',
          payload: {
            intentId: parsed.data.intentId || null,
            tokenHash: safeTokenFingerprint(parsed.data.purchaseToken),
            reason: error instanceof GooglePlayBillingError ? error.message : 'internal_error',
          },
        });
      } catch (recordError) {
        console.error(
          '[Google Play Billing] Failed to record rejected verification:',
          recordError instanceof Error ? recordError.message : 'unknown error'
        );
        return res.status(503).json({
          success: false,
          error: 'Xarid natijasini saqlab bo‘lmadi. Keyinroq qayta urinib ko‘ring.',
        });
      }
      return errorResponse(res, error);
    }
  }
);

googlePlayRouter.post(
  '/restore',
  authMiddleware,
  googlePlayBillingRateLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = restoreSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, error: 'Tiklanadigan xaridlar ro‘yxati noto‘g‘ri.' });
    }
    const results: Array<{ restored: boolean; plan?: string; expiresAt?: string }> = [];
    for (const purchaseToken of parsed.data.purchaseTokens) {
      try {
        const result = await verifyGooglePlayPurchase({
          userId: req.user!.id,
          purchaseToken,
        });
        results.push({
          restored: true,
          plan: result.plan,
          expiresAt: result.expiresAt,
        });
      } catch {
        results.push({ restored: false });
        try {
          await recordGooglePlayEvent({
            userId: req.user!.id,
            eventType: 'PURCHASE_RESTORE_REJECTED',
            payload: { tokenHash: safeTokenFingerprint(purchaseToken) },
          });
        } catch (error) {
          return errorResponse(res, error);
        }
      }
    }
    return res.json({
      success: true,
      data: {
        restoredCount: results.filter((result) => result.restored).length,
        purchases: results,
      },
    });
  }
);

googlePlayRouter.post(
  '/rtdn',
  googlePlayRtdnRateLimiter,
  async (req: Request, res: Response) => {
    const authorization = req.header('authorization') || '';
    const match = /^Bearer\s+(.+)$/i.exec(authorization);
    if (!match) {
      try {
        await recordGooglePlayEvent({
          eventType: 'RTDN_AUTH_FAILED',
          payload: { reason: 'missing_bearer_token' },
        });
      } catch (error) {
        return errorResponse(res, error);
      }
      return res.status(401).json({ success: false, error: 'Google Pub/Sub autentifikatsiyasi talab qilinadi.' });
    }

    try {
      await googlePlayPublisher.verifyPubsubToken(match[1]);
    } catch {
      try {
        await recordGooglePlayEvent({
          eventType: 'RTDN_AUTH_FAILED',
          payload: { reason: 'invalid_oidc_token' },
        });
      } catch (error) {
        return errorResponse(res, error);
      }
      return res.status(401).json({ success: false, error: 'Google Pub/Sub autentifikatsiyasi yaroqsiz.' });
    }

    const envelope = pubsubEnvelopeSchema.safeParse(req.body);
    if (!envelope.success) {
      return res.status(400).json({ success: false, error: 'RTDN xabari noto‘g‘ri.' });
    }

    let notification: Record<string, unknown>;
    try {
      const decoded = Buffer.from(envelope.data.message.data, 'base64').toString('utf8');
      const parsed: unknown = JSON.parse(decoded);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('RTDN payload is not an object');
      }
      notification = parsed as Record<string, unknown>;
    } catch {
      return res.status(400).json({ success: false, error: 'RTDN ma’lumotini o‘qib bo‘lmadi.' });
    }

    if (notification.packageName !== config.googlePlayPackageName) {
      try {
        await recordGooglePlayEvent({
          messageId: envelope.data.message.messageId,
          eventType: 'RTDN_REJECTED',
          payload: { reason: 'package_name_mismatch' },
          processedAt: new Date(),
        });
      } catch (error) {
        return errorResponse(res, error);
      }
      return res.status(400).json({ success: false, error: 'RTDN package name mos emas.' });
    }

    const subscriptionNotification = notification.subscriptionNotification;
    if (
      subscriptionNotification &&
      typeof subscriptionNotification === 'object' &&
      !Array.isArray(subscriptionNotification)
    ) {
      const body = subscriptionNotification as Record<string, unknown>;
      if (typeof body.purchaseToken !== 'string' || typeof body.notificationType !== 'number') {
        return res.status(400).json({ success: false, error: 'RTDN obuna xabari noto‘g‘ri.' });
      }
      try {
        await handleGooglePlayRtdn({
          messageId: envelope.data.message.messageId,
          packageName: String(notification.packageName),
          notificationType: body.notificationType,
          purchaseToken: body.purchaseToken,
        });
      } catch (error) {
        return errorResponse(res, error);
      }
      return res.status(200).json({ success: true });
    }

    const testNotification = notification.testNotification;
    if (testNotification && typeof testNotification === 'object') {
      try {
        await recordGooglePlayEvent({
          messageId: envelope.data.message.messageId,
          eventType: 'RTDN_TEST_RECEIVED',
          payload: { packageName: notification.packageName },
          processedAt: new Date(),
        });
        return res.status(200).json({ success: true });
      } catch (error) {
        return errorResponse(res, error);
      }
    }

    return res.status(400).json({ success: false, error: 'RTDN xabar turi qo‘llab-quvvatlanmaydi.' });
  }
);
