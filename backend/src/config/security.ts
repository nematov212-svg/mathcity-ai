import { Request, Response, NextFunction } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { config } from './env.js';

export const securityHeaders = helmet({
  contentSecurityPolicy: config.isProduction
    ? {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          "'unsafe-inline'",
          'https://cdn.tailwindcss.com',
          'https://cdn.jsdelivr.net',
          'https://accounts.google.com',
          'https://apis.google.com',
        ],
        scriptSrcAttr: ["'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://cdn.jsdelivr.net'],
        fontSrc: ["'self'", 'https:', 'data:'],
        imgSrc: ["'self'", 'data:', 'https:', 'blob:'],
        mediaSrc: ["'self'", 'data:', 'blob:', 'https:'],
        connectSrc: [
          "'self'",
          ...config.allowedOrigins,
          ...config.corsOrigins,
          'https://accounts.google.com',
          'https://oauth2.googleapis.com',
          'https://www.googleapis.com',
          'https://*.onrender.com',
        ],
      },
    }
    : false,
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  crossOriginEmbedderPolicy: false,
});

export const corsOptions: cors.CorsOptions = {
  origin: (origin, callback) => {
    // 1. Allow non-browser requests (e.g. mobile apps, curl, tests) where origin is undefined
    if (!origin) return callback(null, true);
      
    // 2. Allow all localhost/127.0.0.1 ports (Flutter web dev across any port)
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
      return callback(null, true);
    }

    // 3. Allow origins from CORS_ORIGINS or ALLOWED_ORIGINS (comma-separated env)
    const allowed = [
      ...config.corsOrigins,
      ...config.allowedOrigins,
      ...(process.env.ADMIN_ORIGIN || '').split(',').map((o) => o.trim()).filter(Boolean),
      ...(process.env.CORS_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean),
      ...(process.env.ALLOWED_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean),
    ];
    if (allowed.includes('*') || allowed.includes(origin)) {
      return callback(null, true);
    }

    // 4. Allow specific authorized admin Netlify domains
    if (
      origin === 'https://mathcityais.netlify.app' ||
      origin === 'https://mathcity-admin.netlify.app' ||
      origin === 'https://mathcity-admin-nemagov.netlify.app'
    ) {
      return callback(null, true);
    }

    // 5. Allow Render, Firebase, GitHub Pages, Vercel, Surge, mathcity.uz, mathcity.ai domains (strictly no generic *.netlify.app wildcard)
    if (/^https?:\/\/([a-zA-Z0-9-]+\.)*(onrender\.com|mathcity\.uz|mathcity\.ai|web\.app|firebaseapp\.com|github\.io|vercel\.app|surge\.sh)$/.test(origin)) {
      return callback(null, true);
    }

    // Unauthorized origin rejected
    return callback(new Error(`CORS blocked: Origin ${origin} is not allowed. Please specify in ADMIN_ORIGIN or ALLOWED_ORIGINS.`), false);
  },
  credentials: true,
  optionsSuccessStatus: 204,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Requested-With',
    'Idempotency-Key',
    'Accept',
    'Origin',
    'x-warmup',
    'Range',
    'If-Range',
  ],
  exposedHeaders: ['Content-Range', 'X-Content-Range'],
  maxAge: 86400, // 24 hours preflight cache
};

export const corsMiddleware = cors(corsOptions);

export function requestTimeoutMiddleware(timeoutMs: number = 60000) {
  return (req: Request, res: Response, next: NextFunction) => {
    const timer = setTimeout(() => {
      if (!res.headersSent) {
        res.status(504).json({
          success: false,
          error: 'So‘rov vaqti tugadi (Gateway Timeout). Server uyg‘onmoqda yoki yuklama ostida.',
        });
      }
    }, timeoutMs);

    res.on('finish', () => clearTimeout(timer));
    res.on('close', () => clearTimeout(timer));
    next();
  };
}
