import { Router, Response } from 'express';
import { authMiddleware, AuthenticatedRequest } from '../../middleware/auth.js';
import { repository } from '../../utils/repository.js';
import { supportSocketManager } from '../support/support.socket.js';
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

// Paid plans are activated only by provider callbacks or server-verified receipts.
subscriptionsRouter.post('/purchase', authMiddleware, (_req: AuthenticatedRequest, res: Response) => {
  return res.status(410).json({
    success: false,
    error: 'Bu faollashtirish yo‘li o‘chirilgan. To‘lov provayderi orqali tasdiqlangan xarid talab qilinadi.',
  });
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
