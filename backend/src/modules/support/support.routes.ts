import { Router, Response } from 'express';
import multer from 'multer';
import { authMiddleware, AuthenticatedRequest } from '../../middleware/auth.js';
import { repository } from '../../utils/repository.js';
import { supportSocketManager } from './support.socket.js';
import { cancelSupportSmsTimersForUser } from './supportSmsNotifier.js';
import {
  inspectImageMagicBytes,
  uploadToStorage,
  FILE_LIMITS,
} from '../../utils/cloudStorage.js';
import { config } from '../../config/env.js';

export const supportRouter = Router();

// Memory storage for multer (max 5MB image)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: FILE_LIMITS.IMAGE, // 5MB
  },
});

// Rate limiting in-memory store: max 20 messages / 5 images per minute per user
interface RateLimitBucket {
  count: number;
  imageCount: number;
  resetAt: number;
}
const userRateLimits = new Map<string, RateLimitBucket>();

function checkRateLimit(userId: string, isImage: boolean): { allowed: boolean; error?: string } {
  const now = Date.now();
  let bucket = userRateLimits.get(userId);

  if (!bucket || now > bucket.resetAt) {
    bucket = { count: 0, imageCount: 0, resetAt: now + 60 * 1000 };
    userRateLimits.set(userId, bucket);
  }

  bucket.count++;
  if (isImage) bucket.imageCount++;

  if (bucket.count > 20) {
    return {
      allowed: false,
      error: 'Xabarlar limiti oshib ketdi. Bir daqiqada ko‘pi bilan 20 ta xabar yuborish mumkin.',
    };
  }
  if (bucket.imageCount > 5) {
    return {
      allowed: false,
      error: 'Rasm yuborish limiti oshib ketdi. Bir daqiqada ko‘pi bilan 5 ta rasm yuborish mumkin.',
    };
  }

  return { allowed: true };
}

/**
 * GET /api/support/unread-count
 * Returns unread admin/system message count for the authenticated user (without marking read)
 */
supportRouter.get('/unread-count', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const requestedUserId = req.query.userId ? String(req.query.userId) : undefined;
  if (requestedUserId && requestedUserId !== user.id) {
    return res.status(403).json({
      success: false,
      error: 'Ruxsat etilmadi: Faqat o‘zingizning suhbatingizni ko‘rishingiz mumkin.',
    });
  }
  try {
    const unreadCount = await repository.getUnreadSupportCountForUser(user.id);
    return res.json({ success: true, data: { unreadCount } });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/support/messages and /api/support/thread
 * Retrieves support chat history ONLY for the authenticated user (IDOR-safe)
 */
supportRouter.get(['/messages', '/thread'], authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const requestedUserId = req.query.userId ? String(req.query.userId) : undefined;
  if (requestedUserId && requestedUserId !== user.id) {
    return res.status(403).json({
      success: false,
      error: 'Ruxsat etilmadi: Boshqa foydalanuvchi suhbatini ko‘rish mumkin emas.',
    });
  }

  try {
    const messages = await repository.getSupportMessages(user.id);

    // Mark admin/system messages as read when user opens the chat
    await repository.markSupportMessagesRead(user.id, 'ADMIN');
    cancelSupportSmsTimersForUser(user.id);
    supportSocketManager.sendToAdmins({ type: 'support:user_read', userId: user.id });

    return res.json({
      success: true,
      data: messages,
      thread: {
        userId: user.id,
        unreadCount: 0,
        lastMessage: messages.length > 0 ? messages[messages.length - 1].message : '',
      },
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/support/messages and /api/support/send
 * Sends a support message (text OR image via multipart/form-data)
 */
supportRouter.post(
  ['/send', '/messages'],
  authMiddleware,
  (req, res, next) => {
    // Wrap multer to catch file size limit gracefully (HTTP 413)
    upload.fields([
      { name: 'image', maxCount: 1 },
      { name: 'file', maxCount: 1 },
    ])(req, res, (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({
            success: false,
            error: 'Rasm hajmi 5 MB dan oshmasligi kerak.',
          });
        }
        return res.status(400).json({
          success: false,
          error: `Fayl yuklashda xatolik: ${err.message}`,
        });
      }
      next();
    });
  },
  async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    const bodyUserId = req.body?.userId ? String(req.body.userId) : undefined;
    if (bodyUserId && bodyUserId !== user.id) {
      return res.status(403).json({
        success: false,
        error: 'Ruxsat etilmadi: Boshqa foydalanuvchi nomidan xabar yuborib bo‘lmaydi.',
      });
    }

    // Extract attached file if any
    const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
    const file = files?.image?.[0] || files?.file?.[0] || (req as any).file;
    const hasImage = Boolean(file && file.buffer && file.buffer.length > 0);

    // Rate limiting check
    const rateCheck = checkRateLimit(user.id, hasImage);
    if (!rateCheck.allowed) {
      return res.status(429).json({ success: false, error: rateCheck.error });
    }

    // If no image is attached, require 'message' or 'body' field (reject other keys like only 'text')
    if (!hasImage && req.body.message === undefined && req.body.body === undefined) {
      return res.status(400).json({
        success: false,
        error: 'Xabar matni ("message" maydoni) majburiy.',
        details: { message: ['"message" maydoni majburiy'] },
      });
    }

    // Extract text from message or body
    const rawBody =
      req.body.message !== undefined
        ? req.body.message
        : req.body.body !== undefined
        ? req.body.body
        : '';
    const text = typeof rawBody === 'string' ? rawBody.trim() : '';

    let attachmentUrl: string | undefined;
    let attachmentMime: string | undefined;
    let attachmentSize: number | undefined;
    let attachmentWidth: number | undefined;
    let attachmentHeight: number | undefined;
    let msgType: 'text' | 'image' = 'text';

    // 1. Process Image if present
    if (hasImage) {
      // Validate magic bytes (JPEG, PNG, WebP)
      const magic = inspectImageMagicBytes(file.buffer);
      if (!magic.valid) {
        return res.status(415).json({
          success: false,
          error: magic.error || 'Ruxsat etilmagan rasm formati. Faqat JPEG, PNG yoki WebP yuklash mumkin.',
        });
      }

      const protocol = req.protocol;
      const host = req.get('host') || (config.isProduction ? 'mathcity-ai-api.onrender.com' : 'localhost:4000');
      const baseUrl = `${protocol}://${host}`;

      try {
        const uploaded = await uploadToStorage(
          file.buffer,
          file.originalname || `image.${magic.ext}`,
          magic.mime || file.mimetype,
          baseUrl
        );
        attachmentUrl = uploaded.url;
        attachmentMime = magic.mime;
        attachmentSize = file.size;
        attachmentWidth = magic.width;
        attachmentHeight = magic.height;
        msgType = 'image';
      } catch (err: any) {
        return res.status(502).json({
          success: false,
          error: 'Rasmni saqlashda xatolik yuz berdi. Iltimos, qayta urinib ko‘ring.',
        });
      }
    } else {
      // 2. Validate Text (no image attached)
      if (!text || text.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'Bo‘sh xabar yuborib bo‘lmaydi. Xabar matni yoki rasm kiriting.',
          details: { message: ['Xabar matni yoki rasm majburiy'] },
        });
      }
    }

    // Text length validation (max 1000)
    if (text.length > 1000) {
      return res.status(400).json({
        success: false,
        error: 'Xabar uzunligi 1000 belgidan oshmasligi kerak.',
        details: { message: ['1000 belgidan oshmasligi kerak'] },
      });
    }

    const sanitized = supportSocketManager.sanitizeText(text);

    try {
      const msg = await repository.createSupportMessage(user.id, 'USER', sanitized, {
        type: msgType,
        attachmentUrl,
        attachmentMime,
        attachmentSize,
        attachmentWidth,
        attachmentHeight,
      });

      // Broadcast in real-time to Admins via WebSocket
      supportSocketManager.sendToAdmins({
        type: 'support:new_message',
        threadId: msg.threadId,
        message: msg,
        data: msg,
        userId: user.id,
        user: {
          id: user.id,
          username: user.username || 'user',
          displayName: user.displayName || 'O‘quvchi',
          avatarUrl: user.avatarUrl,
          plan: repository.getUserPlan(user),
        },
      });

      return res.status(200).json({
        success: true,
        data: msg,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

/**
 * POST /api/support/read
 * Marks incoming admin messages as read
 */
supportRouter.post('/read', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const bodyUserId = req.body?.userId ? String(req.body.userId) : undefined;
  if (bodyUserId && bodyUserId !== user.id) {
    return res.status(403).json({
      success: false,
      error: 'Ruxsat etilmadi: Boshqa foydalanuvchi suhbatini o‘zgartirib bo‘lmaydi.',
    });
  }
  try {
    await repository.markSupportMessagesRead(user.id, 'ADMIN');
    cancelSupportSmsTimersForUser(user.id);
    supportSocketManager.sendToAdmins({ type: 'support:user_read', userId: user.id });
    return res.json({ success: true });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});
