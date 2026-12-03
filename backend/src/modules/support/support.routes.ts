import { Router, Response } from 'express';
import multer from 'multer';
import { authMiddleware, AuthenticatedRequest } from '../../middleware/auth.js';
import { repository } from '../../utils/repository.js';
import { supportSocketManager } from './support.socket.js';
import { cancelSupportSmsTimersForUser } from './supportSmsNotifier.js';
import {
  inspectImageMagicBytes,
  inspectAudioBuffer,
  uploadToStorage,
  resolvePublicBaseUrl,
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
function parseWaveformInput(raw: any): number[] | undefined {
  if (!raw) return undefined;
  let arr: any[] | null = null;
  if (Array.isArray(raw)) arr = raw;
  else if (typeof raw === 'string') {
    try {
      const p = JSON.parse(raw);
      if (Array.isArray(p)) arr = p;
    } catch (_) {}
  }
  if (!arr || arr.length === 0) return undefined;
  return arr.slice(0, 64).map((v) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0.2;
    return n > 1 ? Math.max(0.05, Math.min(1, n / 100)) : Math.max(0.05, Math.min(1, n));
  });
}

supportRouter.get(['/messages', '/thread'], authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const requestedUserId = req.query.userId ? String(req.query.userId) : undefined;
  if (requestedUserId && requestedUserId !== user.id) {
    return res.status(403).json({
      success: false,
      error: 'Ruxsat etilmadi: Boshqa foydalanuvchi suhbatini ko‘rish mumkin emas.',
    });
  }

  const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
  const limit = req.query.limit ? Number(req.query.limit) : undefined;

  try {
    const isPaginatedRequest = Boolean(cursor || (limit && limit > 0));
    const pageData = isPaginatedRequest
      ? await repository.getSupportMessagesPaginated(user.id, { cursor, limit })
      : null;
    const messages = pageData ? pageData.messages : await repository.getSupportMessages(user.id);

    // Mark admin/system messages as read when user opens or pulls latest messages
    if (!cursor) {
      const markRes = await repository.markSupportMessagesRead(user.id, 'ADMIN');
      cancelSupportSmsTimersForUser(user.id);
      if (markRes.markedCount > 0) {
        supportSocketManager.sendToAdmins({
          type: 'support:user_read',
          userId: user.id,
          readAt: markRes.readAt,
          readMessageIds: markRes.readMessageIds,
        });
      }
    }

    return res.json({
      success: true,
      data: messages,
      nextCursor: pageData?.nextCursor ?? null,
      hasMore: pageData?.hasMore ?? false,
      adminOnline: supportSocketManager.isAdminOnline(),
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
 * POST /api/support/upload-audio
 * Dedicated multipart audio upload endpoint (max 5 MB, audio MIME only)
 */
supportRouter.post(
  '/upload-audio',
  authMiddleware,
  (req, res, next) => {
    upload.fields([
      { name: 'audio', maxCount: 1 },
      { name: 'voice', maxCount: 1 },
      { name: 'file', maxCount: 1 },
    ])(req, res, (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({
            success: false,
            error: 'Ovozli xabar hajmi 5 MB dan oshmasligi kerak.',
          });
        }
        return res.status(400).json({ success: false, error: `Audio yuklashda xatolik: ${err.message}` });
      }
      next();
    });
  },
  async (req: AuthenticatedRequest, res: Response) => {
    const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
    const file = files?.audio?.[0] || files?.voice?.[0] || files?.file?.[0] || (req as any).file;
    if (!file || !file.buffer) {
      return res.status(400).json({ success: false, error: 'Audio fayl biriktirilmadi.' });
    }

    const audioCheck = inspectAudioBuffer(file.buffer, file.mimetype, file.originalname, FILE_LIMITS.AUDIO_VOICE);
    if (!audioCheck.valid) {
      return res.status(415).json({ success: false, error: audioCheck.error });
    }

    const baseUrl = resolvePublicBaseUrl(
      req,
      config.isProduction ? 'mathcity-ai-api.onrender.com' : 'localhost:4000'
    );

    try {
      const uploaded = await uploadToStorage(
        file.buffer,
        file.originalname || `voice_${Date.now()}.${audioCheck.ext}`,
        audioCheck.mime || file.mimetype,
        baseUrl
      );
      const durationRaw = req.body?.duration ?? req.body?.durationSec;
      const duration = durationRaw !== undefined ? Number(durationRaw) : undefined;
      const waveform = parseWaveformInput(req.body?.waveform);

      return res.status(201).json({
        success: true,
        data: {
          url: uploaded.url,
          mimeType: audioCheck.mime || uploaded.mimeType,
          sizeBytes: file.size,
          storageProvider: uploaded.storageProvider,
          duration: Number.isFinite(duration) ? duration : undefined,
          waveform,
        },
      });
    } catch (err: any) {
      return res.status(502).json({
        success: false,
        error: 'Ovozli faylni saqlashda xatolik yuz berdi.',
      });
    }
  }
);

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
      { name: 'audio', maxCount: 1 },
      { name: 'voice', maxCount: 1 },
      { name: 'file', maxCount: 1 },
    ])(req, res, (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({
            success: false,
            error: 'Fayl hajmi 5 MB dan oshmasligi kerak.',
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

    // Extract attached files if any
    const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
    const audioFile = files?.audio?.[0] || files?.voice?.[0];
    const genericFile = files?.file?.[0];
    const imageFile = files?.image?.[0];
    const file = audioFile || imageFile || genericFile || (req as any).file;
    const isUploadedAudio = Boolean(
      audioFile ||
      (genericFile && ((genericFile.mimetype || '').startsWith('audio/') || /\.(webm|ogg|opus|m4a|mp4|mp3|wav|aac)$/i.test(genericFile.originalname || '')))
    );
    const hasFile = Boolean(file && file.buffer && file.buffer.length > 0);
    const reqMsgType = String(req.body?.type || '').toLowerCase();
    const jsonAudioUrl = (reqMsgType === 'voice' || req.body?.audioUrl || req.body?.voiceUrl)
      ? String(req.body.audioUrl || req.body.voiceUrl || req.body.url || req.body.attachmentUrl || '').trim()
      : '';
    const hasVoiceUrl = Boolean(jsonAudioUrl);

    // Rate limiting check
    const rateCheck = checkRateLimit(user.id, hasFile || hasVoiceUrl);
    if (!rateCheck.allowed) {
      return res.status(429).json({ success: false, error: rateCheck.error });
    }

    // If no attachment/audio, require 'message' or 'body' field (reject unexpected empty keys)
    if (!hasFile && !hasVoiceUrl && req.body.message === undefined && req.body.body === undefined) {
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
    let msgType: 'text' | 'image' | 'voice' = 'text';
    const rawDur = req.body?.duration ?? req.body?.durationSec;
    const durationSec = rawDur !== undefined && !isNaN(Number(rawDur)) ? Number(rawDur) : undefined;
    const waveform = parseWaveformInput(req.body?.waveform);

    // 1. Process Audio or Image
    if (hasFile && isUploadedAudio) {
      const audioCheck = inspectAudioBuffer(file.buffer, file.mimetype, file.originalname, FILE_LIMITS.AUDIO_VOICE);
      if (!audioCheck.valid) {
        return res.status(415).json({ success: false, error: audioCheck.error });
      }
      const baseUrl = resolvePublicBaseUrl(
        req,
        config.isProduction ? 'mathcity-ai-api.onrender.com' : 'localhost:4000'
      );
      try {
        const uploaded = await uploadToStorage(
          file.buffer,
          file.originalname || `voice.${audioCheck.ext}`,
          audioCheck.mime || file.mimetype,
          baseUrl
        );
        attachmentUrl = uploaded.url;
        attachmentMime = audioCheck.mime;
        attachmentSize = file.size;
        msgType = 'voice';
      } catch (err: any) {
        return res.status(502).json({
          success: false,
          error: 'Ovozli xabarni saqlashda xatolik yuz berdi.',
        });
      }
    } else if (hasVoiceUrl) {
      attachmentUrl = jsonAudioUrl;
      attachmentMime = req.body?.mimeType ? String(req.body.mimeType) : 'audio/webm';
      msgType = 'voice';
    } else if (hasFile) {
      // Validate magic bytes (JPEG, PNG, WebP)
      const magic = inspectImageMagicBytes(file.buffer);
      if (!magic.valid) {
        return res.status(415).json({
          success: false,
          error: magic.error || 'Ruxsat etilmagan rasm formati. Faqat JPEG, PNG yoki WebP yuklash mumkin.',
        });
      }

      const baseUrl = resolvePublicBaseUrl(
        req,
        config.isProduction ? 'mathcity-ai-api.onrender.com' : 'localhost:4000'
      );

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
      // 2. Validate Text (no attachment)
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
        durationSec,
        waveform,
        replyToId: req.body?.replyToId ? String(req.body.replyToId) : undefined,
        initialStatus: supportSocketManager.isAdminOnline() ? 'DELIVERED' : 'SENT',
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
 * DELETE /api/support/messages/:messageId
 * Deletes the authenticated user's own message and syncs via WebSocket
 */
supportRouter.delete('/messages/:messageId', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const messageId = String(req.params.messageId);
  try {
    const result = await repository.deleteSupportMessage(messageId, 'USER', user.id);
    supportSocketManager.sendToUser(user.id, {
      type: 'support:message_deleted',
      userId: user.id,
      threadId: result.threadId,
      messageId,
    });
    supportSocketManager.sendToAdmins({
      type: 'support:message_deleted',
      userId: user.id,
      threadId: result.threadId,
      messageId,
    });
    return res.json({ success: true, data: result });
  } catch (err: any) {
    const status = err.message?.includes('Ruxsat') ? 403 : (err.message?.includes('topilmadi') ? 404 : 400);
    return res.status(status).json({ success: false, error: err.message });
  }
});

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
    const markRes = await repository.markSupportMessagesRead(user.id, 'ADMIN');
    cancelSupportSmsTimersForUser(user.id);
    supportSocketManager.sendToAdmins({
      type: 'support:user_read',
      userId: user.id,
      readAt: markRes.readAt,
      readMessageIds: markRes.readMessageIds,
    });
    return res.json({ success: true, data: markRes });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});
