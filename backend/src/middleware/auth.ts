import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config/env.js';
import { repository, UserAccount } from '../utils/repository.js';
import { calculateAge } from '../utils/age.js';
import { resolveAndProjectUserEntitlement } from '../billing/googlePlay.billing.js';

export interface AuthenticatedRequest extends Request {
  user?: UserAccount;
}

export async function authMiddleware(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      success: false,
      error: 'Avtorizatsiyadan o‘tilmagan. Iltimos, hisobingizga kiring.',
    });
  }

  const token = authHeader.split(' ')[1];

  let user: UserAccount | undefined;
  try {
    const decoded = jwt.verify(token, config.jwtSecret) as any;
    const uid = decoded.userId || decoded.sub || decoded.id;
    user = repository.getUserById(uid) || undefined;
  } catch (err) {
    return res.status(401).json({
      success: false,
      error: 'Token yaroqsiz yoki muddati o‘tgan.',
    });
  }

  if (!user) {
    return res.status(401).json({
      success: false,
      error: 'Foydalanuvchi hisobi topilmadi.',
    });
  }

  if (user.isBlocked) {
    return res.status(403).json({
      success: false,
      errorCode: 'ACCOUNT_BLOCKED',
      error: 'Hisobingiz administrator tomonidan bloklangan.',
    });
  }

  try {
    await resolveAndProjectUserEntitlement(user.id);
  } catch (err) {
    console.error(
      '[Entitlement] Failed to resolve authenticated user plan:',
      err instanceof Error ? err.message : 'unknown error'
    );
    return res.status(503).json({
      success: false,
      error: 'Obuna holatini hozir tekshirib bo‘lmadi. Keyinroq qayta urinib ko‘ring.',
    });
  }

  // Dynamic age calculation for completed profiles with dateOfBirth
  if (user.dateOfBirth) {
    const dobDate = new Date(user.dateOfBirth);
    if (!isNaN(dobDate.getTime())) {
      user.age = calculateAge(dobDate);
      user.mode = 'KIDS';
    }
  }

  req.user = user;
  next();
}

/**
 * Optional Authentication Middleware:
 * If a valid Bearer token is provided, populates req.user.
 * If missing, invalid, or expired, safely sets req.user = undefined and continues with next().
 * Never sends 401 Unauthorized so public/guest screens can load without console errors.
 */
export async function optionalAuthMiddleware(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    req.user = undefined;
    return next();
  }

  const token = authHeader.split(' ')[1];

  let user: UserAccount | undefined;
  try {
    const decoded = jwt.verify(token, config.jwtSecret) as any;
    const uid = decoded.userId || decoded.sub || decoded.id;
    user = repository.getUserById(uid) || undefined;
  } catch (_) {
    user = undefined;
  }

  if (user) {
    if (user.isBlocked) {
      return res.status(403).json({
        success: false,
        errorCode: 'ACCOUNT_BLOCKED',
        error: 'Hisobingiz administrator tomonidan bloklangan.',
      });
    }
    try {
      await resolveAndProjectUserEntitlement(user.id);
    } catch (err) {
      console.error(
        '[Entitlement] Failed to resolve optional authenticated user plan:',
        err instanceof Error ? err.message : 'unknown error'
      );
      return res.status(503).json({
        success: false,
        error: 'Obuna holatini hozir tekshirib bo‘lmadi. Keyinroq qayta urinib ko‘ring.',
      });
    }
    if (user.dateOfBirth) {
      const dobDate = new Date(user.dateOfBirth);
      if (!isNaN(dobDate.getTime())) {
        user.age = calculateAge(dobDate);
        user.mode = 'KIDS';
      }
    }
  }

  req.user = user;
  next();
}

/**
 * Middleware: Blocks access to core features if user profile (username & birthdate) is incomplete
 */
export function requireCompletedProfile(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (req.user && req.user.profileCompleted === false) {
    return res.status(403).json({
      success: false,
      code: 'PROFILE_INCOMPLETE',
      error: 'Ilovadan to‘liq foydalanish uchun profilingizni to‘ldiring.',
    });
  }
  next();
}
