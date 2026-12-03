import { Router, Request, Response } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { z } from 'zod';
import { randomUUID } from 'crypto';
import { authMiddleware, AuthenticatedRequest } from '../../middleware/auth.js';
import { adminAuth, AuthenticatedAdminRequest } from '../admin/admin.routes.js';
import { config } from '../../config/env.js';
import { prisma, isDatabaseHealthy } from '../../db/client.js';
import {
  validateFileTypeAndSize,
  uploadToStorage,
  resolvePublicBaseUrl,
  FILE_LIMITS,
} from '../../utils/cloudStorage.js';

export const mediaRouter = Router();

// Memory storage for multer so we can stream or upload to cloud storage
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: FILE_LIMITS.VIDEO, // Upper bound: 200MB
  },
});

const uploadSchema = z.object({
  fileName: z.string().min(1, 'Fayl nomi kiritilishi shart.'),
  mimeType: z.string(),
  sizeBytes: z.number().positive(),
  purpose: z.string().default('LESSON_MEDIA'),
});

/**
 * POST /api/media/upload-file (Multipart Form-Data for Admin & Users)
 * Accepts 'file' field. Handles images (max 5MB), audio (max 20MB), and video (max 200MB).
 */
mediaRouter.post(
  '/upload-file',
  upload.single('file'),
  async (req: Request, res: Response) => {
    try {
      const file = req.file;
      if (!file) {
        return res.status(400).json({
          success: false,
          error: 'Hech qanday fayl tanlanmadi.',
        });
      }

      const mimeType = file.mimetype;
      const sizeBytes = file.size;
      const originalName = file.originalname;

      const validation = validateFileTypeAndSize(mimeType, sizeBytes);
      if (!validation.valid) {
        return res.status(400).json({
          success: false,
          error: validation.error,
        });
      }

      // Base URL from request behind proxy (always HTTPS in production)
      const baseUrl = resolvePublicBaseUrl(
        req,
        config.isProduction ? 'mathcity-ai-api.onrender.com' : 'localhost:4000'
      );

      const uploaded = await uploadToStorage(file.buffer, originalName, mimeType, baseUrl);

      return res.status(201).json({
        success: true,
        message: 'Fayl muvaffaqiyatli yuklandi.',
        data: uploaded,
      });
    } catch (err: any) {
      console.error('⚠️ Media upload error:', err);
      return res.status(500).json({
        success: false,
        error: `Fayl yuklashda xatolik yuz berdi: ${err?.message || 'Noma‘lum xato'}`,
      });
    }
  }
);

/**
 * GET /api/media/files/:filename
 * Streams uploaded media file with HTTP Range support for audio and video scrubbing.
 */
mediaRouter.get('/files/:filename', async (req: Request, res: Response) => {
  const filename = path.basename(String(req.params.filename));
  const filePath = path.resolve(process.cwd(), 'uploads', filename);

  let bufferData: Buffer | null = null;
  let dbMime: string | undefined;

  if (!fs.existsSync(filePath)) {
    if (isDatabaseHealthy()) {
      try {
        const blob = await prisma.mediaBlob.findUnique({ where: { fileKey: filename } });
        if (blob && blob.data) {
          bufferData = Buffer.from(blob.data);
          dbMime = blob.mimeType;
          try {
            fs.mkdirSync(path.dirname(filePath), { recursive: true });
            await fs.promises.writeFile(filePath, bufferData);
          } catch (_) {}
        }
      } catch (_) {}
    }
    if (!bufferData) {
      return res.status(404).json({ success: false, error: 'Fayl topilmadi.' });
    }
  }

  const fileSize = bufferData ? bufferData.length : fs.statSync(filePath).size;
  const range = req.headers.range;

  // Determine content type
  const ext = path.extname(filename).toLowerCase();
  let contentType = dbMime || 'application/octet-stream';
  if (!dbMime) {
    if (['.jpg', '.jpeg'].includes(ext)) contentType = 'image/jpeg';
    else if (ext === '.png') contentType = 'image/png';
    else if (ext === '.webp') contentType = 'image/webp';
    else if (ext === '.mp3') contentType = 'audio/mpeg';
    else if (ext === '.wav') contentType = 'audio/wav';
    else if (['.m4a', '.aac'].includes(ext)) contentType = ext === '.aac' ? 'audio/aac' : 'audio/mp4';
    else if (['.ogg', '.opus'].includes(ext)) contentType = 'audio/ogg';
    else if (ext === '.mp4') contentType = 'video/mp4';
    else if (ext === '.webm') contentType = 'audio/webm';
    else if (ext === '.glb') contentType = 'model/gltf-binary';
    else if (ext === '.gltf') contentType = 'model/gltf+json';
  }

  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

  if (range) {
    // HTTP 206 Partial Content for video/audio seeking
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;

    if (isNaN(start) || isNaN(end) || start < 0 || start >= fileSize || end >= fileSize || start > end) {
      res.status(416).send('Requested range not satisfiable\n' + start + ' >= ' + fileSize);
      return;
    }

    const chunksize = end - start + 1;
    res.status(206).set({
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(chunksize),
      'Content-Type': contentType,
    });
    if (bufferData) {
      res.end(bufferData.subarray(start, end + 1));
      return;
    }
    const file = fs.createReadStream(filePath, { start, end });
    file.on('error', () => {
      if (!res.headersSent) res.status(500).json({ success: false, error: 'Fayl o‘qishda xatolik.' });
    });
    file.pipe(res);
  } else {
    res.status(200).set({
      'Content-Length': String(fileSize),
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
    });
    if (bufferData) {
      res.end(bufferData);
      return;
    }
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).json({ success: false, error: 'Fayl o‘qishda xatolik.' });
    });
    stream.pipe(res);
  }
});

/**
 * Backward compatibility: POST /api/media/upload
 */
mediaRouter.post('/upload', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const parsed = uploadSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      error: parsed.error.issues[0]?.message || 'Noto‘g‘ri ma’lumot formati.',
    });
  }

  const { fileName, mimeType, sizeBytes } = parsed.data;
  const validation = validateFileTypeAndSize(mimeType, sizeBytes);
  if (!validation.valid) {
    return res.status(400).json({ success: false, error: validation.error });
  }

  const userId = req.user?.id || 'guest-user';
  const fileKey = `attachments/${userId}/${randomUUID()}-${fileName}`;
  const storageUrl = `/api/media/files/${fileKey}`;

  return res.status(201).json({
    success: true,
    message: 'Fayl muvaffaqiyatli saqlandi.',
    data: {
      fileKey,
      storageUrl,
      mimeType,
      sizeBytes,
    },
  });
});
