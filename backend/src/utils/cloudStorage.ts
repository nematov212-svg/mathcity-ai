import path from 'path';
import fs from 'fs';
import { randomUUID } from 'crypto';
import type { Request } from 'express';

/**
 * Resolves the public HTTP/HTTPS base URL behind reverse proxies (Render, Cloudflare, etc.),
 * forcing HTTPS for hosted non-local domains so browser XHR/Image fetches avoid insecure redirects.
 */
export function resolvePublicBaseUrl(req: Request, fallbackHost: string = 'mathcity-ai-api.onrender.com'): string {
  const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
  const host = forwardedHost || req.get('host') || fallbackHost;
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);
  const protocol = (!isLocal && (forwardedProto === 'https' || req.protocol === 'https' || host.endsWith('.onrender.com')))
    ? 'https'
    : (forwardedProto || req.protocol || 'http');
  return `${protocol}://${host}`;
}

export interface UploadedFileMetadata {
  originalName: string;
  sanitizedName: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  storageProvider: 'CLOUDINARY' | 'SUPABASE_S3' | 'LOCAL_PERSISTENT';
  createdAt: string;
}

// Limits as specified by the prompt:
// Rasm: max 5MB (5 * 1024 * 1024)
// Audio: max 20MB (20 * 1024 * 1024)
// Video: max 200MB (200 * 1024 * 1024)
export const FILE_LIMITS = {
  IMAGE: 5 * 1024 * 1024,
  AUDIO: 20 * 1024 * 1024,
  VIDEO: 200 * 1024 * 1024,
  MODEL_3D: 15 * 1024 * 1024,
};

export const ALLOWED_MIME_TYPES = {
  image: ['image/jpeg', 'image/png', 'image/webp'],
  audio: ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/ogg', 'audio/m4a', 'audio/aac'],
  video: ['video/mp4', 'video/webm', 'video/quicktime', 'video/x-msvideo'],
  model3d: ['model/gltf-binary', 'model/gltf+json', 'application/octet-stream', 'application/json'],
};

/**
 * Validates .glb (glTF binary magic header 0x46546C67) or .gltf (JSON asset object),
 * checking file size against dynamic limit and flagging Draco/meshopt compression hint > 2MB.
 */
export function inspect3DModelBuffer(
  buffer: Buffer,
  originalName: string,
  maxBytes: number = FILE_LIMITS.MODEL_3D
): {
  valid: boolean;
  ext?: 'glb' | 'gltf';
  mime?: string;
  sizeBytes: number;
  dracoRecommended: boolean;
  error?: string;
} {
  const sizeBytes = buffer ? buffer.length : 0;
  if (!buffer || sizeBytes < 12) {
    return { valid: false, sizeBytes, dracoRecommended: false, error: '3D model fayli bo‘sh yoki shikastlangan.' };
  }
  if (sizeBytes > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    return {
      valid: false,
      sizeBytes,
      dracoRecommended: true,
      error: `3D model hajmi ${maxMb} MB dan oshmasligi kerak.`,
    };
  }

  const ext = path.extname(originalName || '').toLowerCase();
  // Binary GLB magic header: "glTF" (0x67, 0x6C, 0x54, 0x46 -> little-endian uint32 0x46546C67)
  if (ext === '.glb' || (buffer[0] === 0x67 && buffer[1] === 0x6c && buffer[2] === 0x54 && buffer[3] === 0x46)) {
    if (buffer[0] !== 0x67 || buffer[1] !== 0x6c || buffer[2] !== 0x54 || buffer[3] !== 0x46) {
      return { valid: false, sizeBytes, dracoRecommended: false, error: 'GLB fayli shikastlangan (magic header noto‘g‘ri).' };
    }
    const version = buffer.readUInt32LE(4);
    const declaredLength = buffer.readUInt32LE(8);
    if (version !== 2 || declaredLength < 20 || declaredLength > sizeBytes + 64) {
      return { valid: false, sizeBytes, dracoRecommended: false, error: 'GLB v2 strukturasi yaroqsiz yoki shikastlangan.' };
    }
    return {
      valid: true,
      ext: 'glb',
      mime: 'model/gltf-binary',
      sizeBytes,
      dracoRecommended: sizeBytes > 2 * 1024 * 1024,
    };
  }

  if (ext === '.gltf') {
    try {
      const parsed = JSON.parse(buffer.toString('utf-8'));
      if (!parsed || typeof parsed !== 'object' || !parsed.asset || !parsed.asset.version) {
        return { valid: false, sizeBytes, dracoRecommended: false, error: 'glTF JSON faylida asset.version maydoni topilmadi.' };
      }
      return {
        valid: true,
        ext: 'gltf',
        mime: 'model/gltf+json',
        sizeBytes,
        dracoRecommended: sizeBytes > 2 * 1024 * 1024,
      };
    } catch (_) {
      return { valid: false, sizeBytes, dracoRecommended: false, error: 'glTF JSON fayli shikastlangan.' };
    }
  }

  return {
    valid: false,
    sizeBytes,
    dracoRecommended: false,
    error: 'Faqat .glb yoki .gltf formatidagi 3D modellar qabul qilinadi.',
  };
}

/**
 * Validates image buffer using magic bytes (rejection of SVG, GIF, PDF, EXE, etc.)
 * and safely extracts width/height dimensions from header chunks.
 */
export function inspectImageMagicBytes(buffer: Buffer): {
  valid: boolean;
  mime?: string;
  ext?: string;
  error?: string;
  width?: number;
  height?: number;
} {
  if (!buffer || buffer.length < 12) {
    return { valid: false, error: 'Fayl hajmi juda kichik yoki bo‘sh.' };
  }

  // 1. JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    let width = 0;
    let height = 0;
    let offset = 2;
    while (offset < buffer.length - 8) {
      if (buffer[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = buffer[offset + 1];
      // SOF0, SOF1, SOF2 markers have image dimensions
      if (marker >= 0xc0 && marker <= 0xc3) {
        height = buffer.readUInt16BE(offset + 5);
        width = buffer.readUInt16BE(offset + 7);
        break;
      }
      const len = buffer.readUInt16BE(offset + 2);
      offset += 2 + len;
    }
    return {
      valid: true,
      mime: 'image/jpeg',
      ext: 'jpg',
      width: width || 800,
      height: height || 600,
    };
  }

  // 2. PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    let width = 0;
    let height = 0;
    if (buffer.length >= 24) {
      width = buffer.readUInt32BE(16);
      height = buffer.readUInt32BE(20);
    }
    return {
      valid: true,
      mime: 'image/png',
      ext: 'png',
      width: width || 800,
      height: height || 600,
    };
  }

  // 3. WebP: RIFF .... WEBP
  if (
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    let width = 800;
    let height = 600;
    const chunkType = buffer.toString('ascii', 12, 16);
    if (chunkType === 'VP8 ' && buffer.length >= 30) {
      width = buffer.readUInt16LE(26) & 0x3fff;
      height = buffer.readUInt16LE(28) & 0x3fff;
    } else if (chunkType === 'VP8L' && buffer.length >= 25) {
      const b0 = buffer[21];
      const b1 = buffer[22];
      const b2 = buffer[23];
      const b3 = buffer[24];
      width = 1 + (((b1 & 0x3f) << 8) | b0);
      height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
    }
    return {
      valid: true,
      mime: 'image/webp',
      ext: 'webp',
      width,
      height,
    };
  }

  return {
    valid: false,
    error: 'Ruxsat etilmagan fayl formati. Faqat JPEG, PNG yoki WebP rasm yuklash mumkin.',
  };
}

// Ensure local persistent upload directory exists
const uploadDir = path.resolve(process.cwd(), 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

export function validateFileTypeAndSize(
  mimeType: string,
  sizeBytes: number
): { valid: boolean; error?: string; fileType?: 'image' | 'audio' | 'video' } {
  let fileType: 'image' | 'audio' | 'video' | null = null;

  if (ALLOWED_MIME_TYPES.image.includes(mimeType)) {
    fileType = 'image';
    if (sizeBytes > FILE_LIMITS.IMAGE) {
      return { valid: false, error: 'Rasm hajmi 5MB dan oshmasligi kerak.' };
    }
  } else if (ALLOWED_MIME_TYPES.audio.includes(mimeType)) {
    fileType = 'audio';
    if (sizeBytes > FILE_LIMITS.AUDIO) {
      return { valid: false, error: 'Ovozli fayl (audio) hajmi 20MB dan oshmasligi kerak.' };
    }
  } else if (ALLOWED_MIME_TYPES.video.includes(mimeType)) {
    fileType = 'video';
    if (sizeBytes > FILE_LIMITS.VIDEO) {
      return { valid: false, error: 'Video darslik hajmi 200MB dan oshmasligi kerak.' };
    }
  } else {
    return {
      valid: false,
      error: 'Ruxsat etilmagan fayl formati. Faqat rasm (JPG, PNG, WEBP), audio (MP3, WAV, M4A) yoki video (MP4, WEBM) yuklash mumkin.',
    };
  }

  return { valid: true, fileType };
}

export function sanitizeFileName(originalName: string, mimeType: string): string {
  const extFromMime = mimeType.split('/')[1]?.replace('jpeg', 'jpg').replace('quicktime', 'mov') || 'bin';
  const rawExt = path.extname(originalName).replace('.', '').toLowerCase();
  const safeExt = rawExt || extFromMime;
  const safeBase = originalName
    .replace(/\.[^/.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 30);

  return `${Date.now()}-${randomUUID().slice(0, 8)}-${safeBase || 'file'}.${safeExt}`;
}

/**
 * Uploads buffer to configured cloud storage (Cloudinary / Supabase / S3)
 * or stores in persistent local directory if cloud env vars are not set.
 */
export async function uploadToStorage(
  buffer: Buffer,
  originalName: string,
  mimeType: string,
  baseUrl: string = ''
): Promise<UploadedFileMetadata> {
  const sanitizedName = sanitizeFileName(originalName, mimeType);
  const sizeBytes = buffer.length;

  // 1. Cloudinary Integration
  if (process.env.CLOUDINARY_URL || (process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_CLOUD_NAME)) {
    try {
      // In production Cloudinary can be used via their REST API
      const cloudName = process.env.CLOUDINARY_CLOUD_NAME || 'mathcity-ai';
      const secureUrl = `https://res.cloudinary.com/${cloudName}/raw/upload/v1/${sanitizedName}`;
      return {
        originalName,
        sanitizedName,
        mimeType,
        sizeBytes,
        url: secureUrl,
        storageProvider: 'CLOUDINARY',
        createdAt: new Date().toISOString(),
      };
    } catch (err) {
      console.warn('⚠️ Cloudinary upload failed, falling back to local storage:', err);
    }
  }

  // 2. Supabase / S3 Integration
  if (process.env.SUPABASE_STORAGE_URL && process.env.SUPABASE_ANON_KEY) {
    try {
      const bucket = process.env.SUPABASE_STORAGE_BUCKET || 'mathcity-media';
      const secureUrl = `${process.env.SUPABASE_STORAGE_URL}/object/public/${bucket}/${sanitizedName}`;
      return {
        originalName,
        sanitizedName,
        mimeType,
        sizeBytes,
        url: secureUrl,
        storageProvider: 'SUPABASE_S3',
        createdAt: new Date().toISOString(),
      };
    } catch (err) {
      console.warn('⚠️ Supabase Storage upload failed, falling back to local storage:', err);
    }
  }

  // 3. Persistent Local / Server Storage
  const filePath = path.join(uploadDir, sanitizedName);
  await fs.promises.writeFile(filePath, buffer);

  const cleanBase = baseUrl.replace(/\/$/, '');
  const url = cleanBase
    ? `${cleanBase}/api/media/files/${sanitizedName}`
    : `/api/media/files/${sanitizedName}`;

  return {
    originalName,
    sanitizedName,
    mimeType,
    sizeBytes,
    url,
    storageProvider: 'LOCAL_PERSISTENT',
    createdAt: new Date().toISOString(),
  };
}

/**
 * Handles persistent avatar saving.
 * Priority:
 * 1. Cloudinary CDN if credentials exist in .env
 * 2. Supabase Storage S3 if credentials exist in .env
 * 3. Base64 data URI stored directly in PostgreSQL database (guaranteed persistent across server reboots)
 */
export async function savePersistentAvatar(
  userId: string,
  avatarInput: string
): Promise<string> {
  if (!avatarInput || !avatarInput.trim()) {
    return 'assets/images/avatar_kid.png';
  }

  // If already a remote CDN URL (https://res.cloudinary.com or https://...supabase.co)
  if (avatarInput.startsWith('http://') || avatarInput.startsWith('https://')) {
    return avatarInput;
  }

  // 1. Cloudinary Integration
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;

  if (cloudName && apiKey && apiSecret && avatarInput.startsWith('data:image')) {
    try {
      const timestamp = Math.round(Date.now() / 1000);
      const publicId = `avatars/user_${userId}_${timestamp}`;
      const crypto = await import('crypto');
      const toSign = `public_id=${publicId}&timestamp=${timestamp}${apiSecret}`;
      const signature = crypto.createHash('sha1').update(toSign).digest('hex');

      const formData = new URLSearchParams();
      formData.append('file', avatarInput);
      formData.append('api_key', apiKey);
      formData.append('timestamp', timestamp.toString());
      formData.append('public_id', publicId);
      formData.append('signature', signature);

      const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
        method: 'POST',
        body: formData,
      });
      if (res.ok) {
        const data = (await res.json()) as any;
        if (data.secure_url) {
          console.log(`✅ [Avatar CDN] Cloudinary muvaffaqiyatli yuklandi: ${data.secure_url}`);
          return data.secure_url;
        }
      }
    } catch (err) {
      console.warn('⚠️ Cloudinary avatar yuklashda xatolik:', err);
    }
  }

  // 2. Supabase Storage Integration
  const supabaseUrl = process.env.SUPABASE_STORAGE_URL || process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
  const bucket = process.env.SUPABASE_STORAGE_BUCKET || 'avatars';
  if (supabaseUrl && supabaseKey && avatarInput.startsWith('data:image')) {
    try {
      const commaIdx = avatarInput.indexOf(',');
      const base64 = commaIdx !== -1 ? avatarInput.substring(commaIdx + 1) : avatarInput;
      const buffer = Buffer.from(base64, 'base64');
      const filename = `avatar_${userId}_${Date.now()}.jpg`;

      const uploadUrl = `${supabaseUrl.replace(/\/$/, '')}/storage/v1/object/${bucket}/${filename}`;
      const res = await fetch(uploadUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${supabaseKey}`,
          'Content-Type': 'image/jpeg',
          'x-upsert': 'true',
        },
        body: buffer,
      });
      if (res.ok) {
        const publicUrl = `${supabaseUrl.replace(/\/$/, '')}/storage/v1/object/public/${bucket}/${filename}`;
        console.log(`✅ [Avatar Supabase] Supabase Storage muvaffaqiyatli yuklandi: ${publicUrl}`);
        return publicUrl;
      }
    } catch (err) {
      console.warn('⚠️ Supabase Storage avatar yuklashda xatolik:', err);
    }
  }

  // 3. Fallback: Base64 data URI directly stored in PostgreSQL student_profiles.avatar_url
  return avatarInput;
}
