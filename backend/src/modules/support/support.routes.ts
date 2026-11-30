import { Router, Response } from 'express';
import { z } from 'zod';
import { authMiddleware, AuthenticatedRequest } from '../../middleware/auth.js';
import { repository } from '../../utils/repository.js';
import { supportSocketManager } from './support.socket.js';

export const supportRouter = Router();

/**
 * GET /api/support/messages
 * Retrieves support chat history for the authenticated user
 */
supportRouter.get('/messages', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  try {
    const messages = await repository.getSupportMessages(user.id);
    
    // Mark admin messages as read when user opens the chat

    await repository.markSupportMessagesRead(user.id, 'ADMIN');
    return res.json({
      success: true,
      data: messages,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

const sendSupportMessageSchema = z.object({
  message: z.string().min(1).max(1000),
});

/**
 * POST /api/support/send
 * Sends a support message from user, persists to DB, and broadcasts over WebSocket
 */
supportRouter.post(['/send', '/messages'], authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const parse = sendSupportMessageSchema.safeParse(req.body);
  if (!parse.success) {
    return res.status(400).json({
      success: false,
      error: "Xabar 'message' maydoni majburiy, uzunligi 1-1000 belgi bo'lishi kerak.",
      details: parse.error.flatten().fieldErrors,
      received: Object.keys(req.body),
    });
  }

  const rawText = parse.data.message.trim();
  const sanitized = supportSocketManager.sanitizeText(rawText);

  try {
    const msg = await repository.createSupportMessage(user.id, 'USER', sanitized);

    // Broadcast in real-time to Admins
    supportSocketManager.sendToAdmins({
      type: 'new_support_message',
      data: msg,
      user: {
        id: user.id,
        username: user.username || 'user',
        displayName: user.displayName || 'O‘quvchi',
        avatarUrl: user.avatarUrl,
        plan: repository.getUserPlan(user),
      },
    });

    return res.json({
      success: true,
      data: msg,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/support/read
 * Marks incoming admin messages as read
 */
supportRouter.post('/read', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  try {
    await repository.markSupportMessagesRead(user.id, 'ADMIN');
    return res.json({ success: true });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});
