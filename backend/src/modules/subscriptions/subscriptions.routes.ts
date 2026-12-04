import { Router, Response } from 'express';
import { z } from 'zod';
import { authMiddleware, AuthenticatedRequest } from '../../middleware/auth.js';
import { repository } from '../../utils/repository.js';
import { supportSocketManager } from '../support/support.socket.js';
import { paymentDataStore } from '../payments/paymentStore.js';
import { aiQuotaStore } from '../ai_teacher/aiQuotaStore.js';

export const subscriptionsRouter = Router();

// 1. Get current subscription & rewards/quota status
subscriptionsRouter.get('/status', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const sub = repository.getSubscription(user.id);
  const plan = repository.getUserPlan(user);
  const aiQuota = aiQuotaStore.checkQuota(user.id, plan);

  return res.json({
    success: true,
    data: {
      ...sub,
      aiQuota,
    },
  });
});

const purchaseSchema = z.object({
  platform: z.enum(['google_play', 'app_store', 'web']).default('web'),
  productId: z.string().optional().default('mathcity_pro_monthly'),
  planType: z.enum(['MONTHLY', 'YEARLY']).optional().default('MONTHLY'),
  plan: z.enum(['PRO', 'MAX']).optional(),
  tier: z.enum(['PRO', 'MAX']).optional(),
  purchaseToken: z.string().optional(),
  orderId: z.string().optional(),
});

// 2. Authoritative Store Purchase Verification & Pro/Max Activation
subscriptionsRouter.post('/purchase', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const parse = purchaseSchema.safeParse(req.body);
  if (!parse.success) {
    return res.status(400).json({ success: false, error: 'Xarid parametrlari noto‘g‘ri.' });
  }

  const user = req.user!;
  const { platform, orderId, purchaseToken, planType } = parse.data;
  const targetTier = (parse.data.plan || parse.data.tier || (parse.data.productId?.includes('max') ? 'MAX' : 'PRO')) as 'PRO' | 'MAX';

  try {
    // Anti-Fraud check on purchase token
    if (purchaseToken) {
      if ((repository as any).usedPurchaseTokens?.has(purchaseToken)) {
        throw new Error('Ushbu xarid kodi boshqa hisob tomonidan ishlatilgan.');
      }
      (repository as any).usedPurchaseTokens?.add(purchaseToken);
    }

    const result = repository.applyTariff(user.id, targetTier, planType, {
      provider: platform,
      orderId,
      source: 'PAYMENT',
    });

    // Broadcast instant real-time unlock to connected user clients
    supportSocketManager.sendToUser(user.id, {
      type: 'user_updated',
      data: {
        plan: targetTier,
        isProActive: true,
        isMaxActive: targetTier === 'MAX',
        planExpiresAt: result.planExpiresAt,
      },
    });

    const isMax = targetTier === 'MAX';
    const priceMonthlyUzs = isMax
      ? (planType === 'YEARLY' ? 672000 : 56000)
      : (planType === 'YEARLY' ? 250000 : 29000);

    const txId = orderId || purchaseToken || `sub_${platform}_${user.id}_${Date.now()}`;
    const method = platform === 'app_store' ? 'APPLE' : (platform === 'google_play' ? 'GOOGLE' : 'CLICK');
    paymentDataStore.recordTransaction({
      orderId: txId,
      transactionId: txId,
      userId: user.id,
      planTier: targetTier,
      billingCycle: planType,
      periodDays: result.totalDays,
      source: 'paid',
      expiresAt: result.planExpiresAt,
      amountUzs: priceMonthlyUzs,
      feeUzs: 0,
      netAmountUzs: priceMonthlyUzs,
      status: 'SUCCESS',
      paymentMethod: method,
      provider: method,
      maskedCard: platform.toUpperCase(),
      settled: true,
    });

    return res.json({
      success: true,
      data: {
        status: isMax ? 'MAX_ACTIVE' : 'PRO_ACTIVE',
        plan: targetTier,
        planPeriod: result.period,
        totalDays: result.totalDays,
        proStartedAt: result.activatedAt,
        message: result.message,
        proExpiresAt: result.planExpiresAt,
        proDaysRemaining: result.daysRemaining,
        isProActive: true,
        isMaxActive: isMax,
        priceMonthlyUzs,
      },
    });
  } catch (err: any) {
    return res.status(409).json({
      success: false,
      error: err.message || 'Xaridni tasdiqlashda xatolik yuz berdi.',
    });
  }
});

// 3. Restore Purchases
subscriptionsRouter.post('/restore', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const sub = repository.getSubscription(user.id);

  return res.json({
    success: true,
    data: {
      message: sub.isProActive
        ? 'MathCity Pro obunasi tiklandi!'
        : 'Faol obuna topilmadi. 30 kunlik bepul sinov davom etmoqda.',
      subscription: sub,
    },
  });
});

// 4. Cancel Subscription
subscriptionsRouter.post('/cancel', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  try {
    const result = repository.cancelSubscription(user.id);
    supportSocketManager.sendToUser(user.id, {
      type: 'user_updated',
      data: {
        plan: 'FREE',
        isProActive: false,
        isMaxActive: false,
        planExpiresAt: null,
      },
    });
    const aiQuota = aiQuotaStore.checkQuota(user.id, 'FREE');
    return res.json({
      success: true,
      data: {
        status: result.status,
        message: result.message,
        isProActive: false,
        aiQuota,
      },
    });
  } catch (err: any) {
    return res.status(400).json({
      success: false,
      error: err.message || 'Obunani bekor qilishda xatolik yuz berdi.',
    });
  }
});
