import { randomInt } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { Router, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { repository } from '../../utils/repository.js';
import { prisma, isDatabaseHealthy } from '../../db/client.js';
import { paymentDataStore } from '../payments/paymentStore.js';
import { LessonModel } from '../../utils/dataStore.js';
import { broadcastLessonEvent } from '../lessons/lessons.routes.js';
import {
  mathQuestionBank,
  addQuestionToBank,
  updateQuestionInBank,
  deleteQuestionFromBank,
  findQuestionById,
  getAllAdminQuestions,
  QuestionBankItem,
} from '../../utils/questionBank.js';
import { adminStore } from './adminStore.js';
import { config } from '../../config/env.js';
import { bonusStore } from './bonusStore.js';
import { aiAnalyticsStore } from './aiAnalyticsStore.js';
import { ragKnowledgeStore } from './ragKnowledgeStore.js';
import { platformConfigStore } from './platformConfigStore.js';
import { aiQuotaStore } from '../ai_teacher/aiQuotaStore.js';
import { securityStore } from './securityStore.js';
import { discountStore } from '../pricing/discountStore.js';
import { supportSocketManager } from '../support/support.socket.js';
import { notifyUserOnAdminSupportMessage } from '../support/supportSmsNotifier.js';
import { loadAllExercises } from '../exercises/exercises.routes.js';
import multer from 'multer';
import {
  inspectImageMagicBytes,
  inspectAudioBuffer,
  inspect3DModelBuffer,
  uploadToStorage,
  resolvePublicBaseUrl,
  FILE_LIMITS,
} from '../../utils/cloudStorage.js';
import {
  HouseCatalogItem,
  HouseItemCategory,
  HouseTierRestriction,
  HOUSE_CATEGORY_STAGE_MAP,
  enrichHouseCatalogItem,
  toHouseCatalogDto,
  formatDependencyLabel,
} from '../../config/houseBuildingCatalog.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: FILE_LIMITS.IMAGE },
});

const uploadModel = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: FILE_LIMITS.MODEL_3D },
});

export const adminRouter = Router();
const ADMIN_SESSION_TTL = '15m';

export interface AuthenticatedAdminRequest extends Request {
  adminUser?: {
    id: string;
    username: string;
    role: string;
    mustChangePassword: boolean;
  };
}

// ---------------------------------------------------------------------------
// ADMIN AUTHORIZATION MIDDLEWARE
// Admin endpoints accept only short-lived JWT sessions.
// Rejects ordinary student accounts
// ---------------------------------------------------------------------------
export function adminAuth(req: AuthenticatedAdminRequest, res: Response, next: Function) {
  const authHeader = req.headers['authorization'];
  if (!authHeader) {
    return res.status(401).json({
      success: false,
      error: 'Administrator ruxsati talab qilinadi. Iltimos, tizimga kiring.',
    });
  }

  const [scheme, rawToken] = authHeader.toString().trim().split(/\s+/, 2);
  if (scheme?.toLowerCase() !== 'bearer' || !rawToken) {
    return res.status(401).json({
      success: false,
      error: 'Administrator ruxsati talab qilinadi. Iltimos, tizimga kiring.',
    });
  }

  try {
    const decoded = jwt.verify(rawToken, config.jwtSecret) as jwt.JwtPayload & {
      id?: string;
      username?: string;
      role?: string;
      mustChangePassword?: boolean;
    };
    if (decoded && (decoded.role === 'SUPER_ADMIN' || decoded.role === 'ADMIN')) {
      req.adminUser = {
        id: decoded.id || 'admin-session',
        username: decoded.username || 'system',
        role: decoded.role,
        mustChangePassword: !!decoded.mustChangePassword,
      };
      return next();
    }

    // Explicitly reject student tokens attempting to access admin endpoints
    return res.status(403).json({
      success: false,
      error: 'Ruxsat etilmadi: O‘quvchi hisoblari administrator boshqaruviga kira olmaydi.',
    });
  } catch (err: any) {
    return res.status(401).json({
      success: false,
      error: 'Administrator sessiyasi eskirgan yoki yaroqsiz. Qaytadan kiring.',
    });
  }
}

// ---------------------------------------------------------------------------
// 0. ADMIN AUTHENTICATION (Login, Password Change, Session)
// ---------------------------------------------------------------------------
adminRouter.post('/login', (req: Request, res: Response) => {
  const clientIp = req.ip || '127.0.0.1';
  if (securityStore.isIpBlocked(clientIp)) {
    return res.status(403).json({
      success: false,
      error: 'Xavfsizlik tizimi: Sizning IP manzilingiz bloklangan. 15 daqiqadan so‘ng qayta urinib ko‘ring yoki bosh administratorga murojaat qiling.',
    });
  }

  const { username, login, email, password, twoFactorCode } = req.body || {};
  const identifier = username || login || email;

  // Username/email and password login
  if (typeof identifier !== 'string' || !identifier.trim() || typeof password !== 'string' || !password || password.length > 128) {
    return res.status(400).json({
      success: false,
      error: 'Administrator foydalanuvchi nomi (yoki email) va parolini kiriting.',
    });
  }

  const result = adminStore.verifyCredentials(identifier.trim(), password);
  if (result.notConfigured) {
    return res.status(503).json({
      success: false,
      error: result.error || 'Administrator hisobi server muhitida sozlanmagan.',
    });
  }
  if (!result.success || !result.admin) {
    const failStatus = securityStore.recordFailedLogin(clientIp);
    return res.status(401).json({
      success: false,
      error: failStatus.isNowBlocked
        ? 'Ketma-ket 5 marta xato kiritildi. Xavfsizlik yuzasidan IP manzilingiz 15 daqiqaga bloklandi!'
        : `${result.error || 'Kirish taqiqlandi: Noto‘g‘ri login yoki parol.'} (Qolgan urinishlar: ${failStatus.remainingAttempts})`,
    });
  }

  if (securityStore.is2FAEnabled && (!twoFactorCode || twoFactorCode.trim().length < 6)) {
    return res.status(403).json({
      success: false,
      require2FA: true,
      error: '2-bosqichli autentifikatsiya (2FA) kodi talab qilinadi.',
    });
  }

  securityStore.resetFailedAttempts(clientIp);

  const admin = result.admin;
  const token = jwt.sign(
    { id: admin.id, username: admin.username, email: admin.email, role: admin.role, mustChangePassword: admin.mustChangePassword },
    config.jwtSecret,
    { expiresIn: ADMIN_SESSION_TTL }
  );

  return res.json({
    success: true,
    data: {
      token,
      role: admin.role,
      username: admin.username,
      email: admin.email,
      name: admin.name,
      mustChangePassword: admin.mustChangePassword,
      expiresIn: ADMIN_SESSION_TTL,
    },
  });
});

adminRouter.post('/change-password', adminAuth, (_req: AuthenticatedAdminRequest, res: Response) => {
  return res.status(409).json({
    success: false,
    error: 'Administrator paroli Render Environment dagi ADMIN_PASSWORD_HASH orqali boshqariladi.',
  });
});

adminRouter.post('/logout', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'ADMIN_LOGOUT',
    targetType: 'AUTH',
  });
  return res.json({ success: true, message: 'Tizimdan muvaffaqiyatli chiqildi.' });
});

adminRouter.get('/me', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const admin = adminStore.getAdmin();
  return res.json({
    success: true,
    data: {
      id: admin.id,
      username: admin.username,
      email: admin.email,
      name: admin.name,
      role: admin.role,
      mustChangePassword: admin.mustChangePassword,
      lastLoginAt: admin.lastLoginAt,
    },
  });
});

// ---------------------------------------------------------------------------
// 1. MAIN ANALYTICS DASHBOARD (Section 8)
// Aggregated data based on real Tashkent time business day
// ---------------------------------------------------------------------------
adminRouter.get('/dashboard', adminAuth, (req: Request, res: Response) => {
  const users = repository.getAllUsers();
  const totalStudents = users.length;

  const now = new Date();
  const nowMs = now.getTime();
  // Tashkent time (+5 UTC) for reporting boundaries
  const todayStr = new Date(nowMs + 5 * 3600000).toISOString().split('T')[0];

  const toTashkent = (dateInput: string | Date | number) => {
    const d = new Date(dateInput);
    const t = new Date(d.getTime() + 5 * 3600000);
    const iso = t.toISOString();
    return {
      dateStr: iso.substring(0, 10),
      monthStr: iso.substring(0, 7),
    };
  };

  let newUsersToday = 0;
  let activeUsersToday = 0;
  let proSubscribers = 0;
  let maxSubscribers = 0;
  let trialUsers = 0;
  let freeUsers = 0;
  let kidsCount = 0;
  let teensCount = 0;

  // 30 days & 12 months buckets
  const days30Map: Record<string, number> = {};
  const days30List: { date: string; label: string; count: number }[] = [];
  for (let i = 29; i >= 0; i--) {
    const dayMs = nowMs - i * 86400000;
    const { dateStr } = toTashkent(dayMs);
    days30Map[dateStr] = 0;
    const parts = dateStr.split('-');
    days30List.push({ date: dateStr, label: `${parts[2]}/${parts[1]}`, count: 0 });
  }

  const months12Map: Record<string, number> = {};
  const months12List: { month: string; label: string; count: number }[] = [];
  const nowDateT = new Date(nowMs + 5 * 3600000);
  const monthNames = ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'Iyun', 'Iyul', 'Avg', 'Sen', 'Okt', 'Noy', 'Dek'];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(nowDateT.getFullYear(), nowDateT.getMonth() - i, 1);
    const mStr = d.toISOString().substring(0, 7);
    months12Map[mStr] = 0;
    months12List.push({ month: mStr, label: `${monthNames[d.getMonth()]} ${d.getFullYear()}`, count: 0 });
  }

  let addedLast30Days = 0;
  let addedLast12Months = 0;

  const subscribersList: Array<{
    id: string;
    username: string;
    displayName: string;
    plan: 'PRO' | 'MAX';
    planExpiresAt?: string;
    createdAt?: string;
  }> = [];

  for (const u of users) {
    if (u.mode === 'KIDS') kidsCount++;
    else teensCount++;

    if (u.createdAt) {
      const { dateStr, monthStr } = toTashkent(u.createdAt);
      if (dateStr === todayStr) {
        newUsersToday++;
      }
      if (days30Map[dateStr] !== undefined) {
        days30Map[dateStr]++;
        addedLast30Days++;
      }
      if (months12Map[monthStr] !== undefined) {
        months12Map[monthStr]++;
        addedLast12Months++;
      }
    }

    const plan = repository.getUserPlan(u);
    if (plan === 'PRO') {
      proSubscribers++;
      subscribersList.push({
        id: u.id,
        username: u.username || 'user',
        displayName: u.displayName || u.username || 'Foydalanuvchi',
        plan: 'PRO',
        planExpiresAt: u.planExpiresAt || u.subscription?.proExpiresAt,
        createdAt: u.createdAt,
      });
    } else if (plan === 'MAX') {
      maxSubscribers++;
      subscribersList.push({
        id: u.id,
        username: u.username || 'user',
        displayName: u.displayName || u.username || 'Foydalanuvchi',
        plan: 'MAX',
        planExpiresAt: u.planExpiresAt || u.subscription?.proExpiresAt,
        createdAt: u.createdAt,
      });
    } else if (u.subscription?.status === 'FREE_TRIAL_ACTIVE') {
      trialUsers++;
    } else {
      freeUsers++;
    }
  }

  for (const item of days30List) {
    item.count = days30Map[item.date] || 0;
  }
  for (const item of months12List) {
    item.count = months12Map[item.month] || 0;
  }

  activeUsersToday = totalStudents; // In local development test environment

  const rawRange = ((req.query.range || req.query.timeframe || 'all') as string).toLowerCase();
  const revRange: 'today' | '7d' | '30d' | 'all' =
    rawRange === 'today' || rawRange === '7d' || rawRange === '30d' ? rawRange : 'all';

  const revenueOverview = paymentDataStore.getRevenueOverview(revRange, users, (u) => repository.getUserPlan(u));
  const todayRevOverview =
    revRange === 'today'
      ? revenueOverview
      : paymentDataStore.getRevenueOverview('today', users, (u) => repository.getUserPlan(u));

  const verifiedRevenueUzs = revenueOverview.totalRevenueUzs;
  const totalFeesUzs = revenueOverview.totalFeesUzs;
  const netProceedsUzs = revenueOverview.netRevenueUzs;
  const revenueTodayUzs = todayRevOverview.totalRevenueUzs;

  const transactions = paymentDataStore.getAllTransactions();
  const failedTx = transactions.filter((t) => t.status === 'FAILED');

  const activeQuestions = mathQuestionBank.filter((q) => q.isPublished);
  const kidsQuestions = activeQuestions;
  const teensQuestions: QuestionBankItem[] = [];

  const lessons = repository.getLessons(undefined, undefined, true);
  const completedLessonsCount = users.reduce((acc, u) => acc + (u.completedLessons ? u.completedLessons.length : 0), 0);

  return res.json({
    success: true,
    data: {
      totalRegisteredStudents: totalStudents,
      newUsersToday,
      activeUsersToday,
      activeStudentsLast7Days: totalStudents,
      kidsCount,
      teensCount,
      freeUsers,
      trialUsers,
      proSubscribers,
      maxSubscribers,
      subscribersList,
      addedLast30Days,
      addedLast12Months,
      growth30d: {
        total: addedLast30Days,
        days: days30List,
      },
      growth12m: {
        total: addedLast12Months,
        months: months12List,
      },
      revenueTodayUzs,
      verifiedRevenueUzs,
      totalFeesUzs,
      netProceedsUzs,
      successfulTransactionsCount: revenueOverview.totalSalesCount,
      failedTransactionsCount: failedTx.length,
      revenueOverview,
      totalLessons: lessons.length,
      completedLessonsCount,
      totalQuestions: activeQuestions.length,
      kidsQuestionsCount: kidsQuestions.length,
      teensQuestionsCount: teensQuestions.length,
      payoutDestination: {
        type: 'CARD',
        label: 'Eganing tasdiqlangan bank kartasi (boshi 4916)',
        maskedCard: paymentDataStore.ownerMaskedCard,
        settlementSchedule: 'Avtomatik haftalik / talab bo‘yicha to‘lov',
        status: 'ACTIVE_VERIFIED',
      },
      aiTutorQueriesAnswered: aiAnalyticsStore.getAnalyticsSummary().totalQueries,
      platformStatus: 'HEALTHY',
    },
  });
});

adminRouter.get('/users/growth', adminAuth, (req: Request, res: Response) => {
  const range = (req.query.range as string) || '30d';
  const users = repository.getAllUsers();
  const now = Date.now();

  const toTashkent = (dateInput: string | Date | number) => {
    const d = new Date(dateInput);
    const t = new Date(d.getTime() + 5 * 3600000);
    const iso = t.toISOString();
    return {
      dateStr: iso.substring(0, 10),
      monthStr: iso.substring(0, 7),
    };
  };

  if (range === '12m') {
    const monthsMap: Record<string, number> = {};
    const monthsList: { month: string; label: string; count: number }[] = [];
    const nowDate = new Date(now + 5 * 3600000);
    const monthNames = [
      'Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun',
      'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'
    ];

    for (let i = 11; i >= 0; i--) {
      const d = new Date(nowDate.getFullYear(), nowDate.getMonth() - i, 1);
      const mStr = d.toISOString().substring(0, 7);
      monthsMap[mStr] = 0;
      monthsList.push({
        month: mStr,
        label: `${monthNames[d.getMonth()]} ${d.getFullYear()}`,
        count: 0,
      });
    }

    let totalAdded = 0;
    for (const u of users) {
      if (u.createdAt) {
        const { monthStr } = toTashkent(u.createdAt);
        if (monthsMap[monthStr] !== undefined) {
          monthsMap[monthStr]++;
          totalAdded++;
        }
      }
    }

    for (const item of monthsList) {
      item.count = monthsMap[item.month] || 0;
    }

    return res.json({
      success: true,
      data: {
        range: '12m',
        totalAdded,
        items: monthsList,
      },
    });
  }

  // Default: 30d
  const daysMap: Record<string, number> = {};
  const daysList: { date: string; label: string; count: number }[] = [];

  for (let i = 29; i >= 0; i--) {
    const dayMs = now - i * 86400000;
    const { dateStr } = toTashkent(dayMs);
    daysMap[dateStr] = 0;
    const parts = dateStr.split('-');
    daysList.push({
      date: dateStr,
      label: `${parts[2]}/${parts[1]}`,
      count: 0,
    });
  }

  let totalAdded = 0;
  for (const u of users) {
    if (u.createdAt) {
      const { dateStr } = toTashkent(u.createdAt);
      if (daysMap[dateStr] !== undefined) {
        daysMap[dateStr]++;
        totalAdded++;
      }
    }
  }

  for (const item of daysList) {
    item.count = daysMap[item.date] || 0;
  }

  return res.json({
    success: true,
    data: {
      range: '30d',
      totalAdded,
      items: daysList,
    },
  });
});

adminRouter.get('/reports/plans', adminAuth, async (req: Request, res: Response) => {
  const range = (req.query.range as string) || 'all';
  const users = repository.getAllUsers();
  const memTransactions = paymentDataStore.getAllTransactions();
  const orders = paymentDataStore.getAllOrders();

  const now = Date.now();
  let fromMs = 0;
  if (range === 'today') {
    const tashkentNow = new Date(now + 5 * 3600000);
    const todayStartUtc = Date.UTC(tashkentNow.getUTCFullYear(), tashkentNow.getUTCMonth(), tashkentNow.getUTCDate()) - 5 * 3600000;
    fromMs = todayStartUtc;
  } else if (range === '7d') {
    fromMs = now - 7 * 86400000;
  } else if (range === '30d') {
    fromMs = now - 30 * 86400000;
  }

  interface NormalizedReportTx {
    id: string;
    orderId: string;
    userId: string;
    userName?: string;
    amountUzs: number;
    plan: 'PRO' | 'MAX';
    method: string;
    maskedCard: string;
    status: string;
    createdAt: string;
  }

  const combinedMap = new Map<string, NormalizedReportTx>();

  // 1. Authoritative PostgreSQL purchase_events table
  if (isDatabaseHealthy()) {
    try {
      const dbEvents = await prisma.purchaseEvent.findMany({
        where: {
          status: { in: ['COMPLETED', 'SUCCESS'] },
          ...(fromMs > 0 ? { createdAt: { gte: new Date(fromMs) } } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 200,
        include: {
          user: {
            select: {
              id: true,
              username: true,
              studentProfile: { select: { displayName: true } },
            },
          },
        },
      });

      for (const ev of dbEvents) {
        let meta: Record<string, any> = {};
        if (ev.metadata) {
          try {
            meta = JSON.parse(ev.metadata);
          } catch (_) { }
        }
        const planStr = (ev.planName || '').toUpperCase();
        const planType: 'PRO' | 'MAX' = (planStr.includes('MAX') || ev.amountUzs >= 56000) ? 'MAX' : 'PRO';
        const dedupeKey = ev.transactionId || ev.id;
        combinedMap.set(dedupeKey, {
          id: ev.id,
          orderId: meta.orderId || ev.transactionId,
          userId: ev.userId,
          userName: ev.user?.studentProfile?.displayName || ev.user?.username || undefined,
          amountUzs: ev.amountUzs,
          plan: planType,
          method: (meta.method || ev.provider || 'CLICK').toUpperCase(),
          maskedCard: meta.maskedCard || '',
          status: 'SUCCESS',
          createdAt: ev.createdAt.toISOString(),
        });
      }
    } catch (_) {
      // Fallback safely to in-memory payment store if DB query fails
    }
  }

  // 2. Include in-memory session transactions not yet in DB (deduplicated, excluding GIFT)
  const successfulMemTx = memTransactions.filter((t) => t.status === 'SUCCESS' && t.paymentMethod !== 'GIFT' && t.amountUzs > 0);
  const filteredMemTx = fromMs > 0
    ? successfulMemTx.filter((t) => new Date(t.createdAt).getTime() >= fromMs)
    : successfulMemTx;

  for (const tx of filteredMemTx) {
    const dedupeKey = tx.clickTransId || tx.orderId || tx.id;
    if (combinedMap.has(dedupeKey)) continue;
    const order = orders.find((o) => o.id === tx.orderId);
    const planStr = (order?.plan || order?.planType || '').toUpperCase();
    const planType: 'PRO' | 'MAX' = (planStr.includes('MAX') || tx.amountUzs >= 56000) ? 'MAX' : 'PRO';
    const userObj = users.find((u) => u.id === tx.userId);
    combinedMap.set(dedupeKey, {
      id: tx.id,
      orderId: tx.orderId,
      userId: tx.userId,
      userName: userObj?.displayName || userObj?.username || undefined,
      amountUzs: tx.amountUzs,
      plan: planType,
      method: tx.paymentMethod,
      maskedCard: tx.maskedCard,
      status: tx.status,
      createdAt: tx.createdAt,
    });
  }

  const allTransactions = Array.from(combinedMap.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  let proSalesCount = 0;
  let proRevenueUzs = 0;
  let maxSalesCount = 0;
  let maxRevenueUzs = 0;

  for (const tx of allTransactions) {
    if (tx.plan === 'MAX') {
      maxSalesCount++;
      maxRevenueUzs += tx.amountUzs;
    } else {
      proSalesCount++;
      proRevenueUzs += tx.amountUzs;
    }
  }

  let activeProSubscribers = 0;
  let activeMaxSubscribers = 0;
  for (const u of users) {
    const p = repository.getUserPlan(u);
    if (p === 'PRO') activeProSubscribers++;
    else if (p === 'MAX') activeMaxSubscribers++;
  }

  const totalRevenueUzs = proRevenueUzs + maxRevenueUzs;
  const totalSalesCount = proSalesCount + maxSalesCount;
  const avgOrderValueUzs = totalSalesCount > 0 ? Math.round(totalRevenueUzs / totalSalesCount) : 0;

  return res.json({
    success: true,
    data: {
      range,
      pro: {
        salesCount: proSalesCount,
        revenueUzs: proRevenueUzs,
        activeSubscribers: activeProSubscribers,
        priceMonthlyUzs: 29000,
        priceYearlyUzs: 348000,
      },
      max: {
        salesCount: maxSalesCount,
        revenueUzs: maxRevenueUzs,
        activeSubscribers: activeMaxSubscribers,
        priceMonthlyUzs: 56000,
        priceYearlyUzs: 672000,
      },
      totalRevenueUzs,
      totalSalesCount,
      avgOrderValueUzs,
      transactions: allTransactions.slice(0, 50),
    },
  });
});

// ---------------------------------------------------------------------------
// 2. REAL STUDENT REGISTRATIONS & MANAGEMENT (Section 6)
// ---------------------------------------------------------------------------
adminRouter.get('/students', adminAuth, (req: Request, res: Response) => {
  const users = repository.getAllUsers();
  const search = req.query.search ? (req.query.search as string).toLowerCase().trim() : '';
  const mode = req.query.mode as string | undefined;
  const grade = req.query.grade ? parseInt(req.query.grade as string, 10) : undefined;

  let filtered = users;
  if (search) {
    filtered = filtered.filter(
      (u) =>
        u.displayName.toLowerCase().includes(search) ||
        (u.username && u.username.toLowerCase().includes(search)) ||
        u.email.toLowerCase().includes(search)
    );
  }
  if (mode && mode === 'KIDS') {
    filtered = filtered.filter((u) => u.mode === mode);
  }
  if (grade && grade >= 1 && grade <= 11) {
    filtered = filtered.filter((u) => u.grade === grade);
  }

  const onlineData = repository.getOnlineUsers(30);
  const onlineIds = new Set(onlineData.users.map((u) => u.id));

  const list = filtered.map((u) => {
    const parts = u.email.split('@');
    const maskedEmail = parts.length === 2 ? `${parts[0].slice(0, 2)}***@${parts[1]}` : u.email;
    const plan = repository.getUserPlan(u);
    const quota = aiQuotaStore.checkQuota(u.id, plan);

    return {
      id: u.id,
      displayName: u.displayName,
      username: u.username || '—',
      maskedEmail,
      age: u.age,
      dateOfBirth: u.dateOfBirth,
      mode: u.mode,
      grade: u.grade,
      coinBalance: u.coinBalance,
      totalXP: u.totalXP,
      level: u.level,
      cityLevel: u.cityLevel,
      currentStreak: u.currentStreak || 1,
      plan,
      subscriptionPlan: u.subscription.planName,
      subscriptionStatus: u.subscription.status,
      proExpiresAt: u.planExpiresAt || u.subscription.proExpiresAt,
      planExpiresAt: u.planExpiresAt || u.subscription.proExpiresAt,
      aiUsedToday: quota.used,
      aiDailyLimit: quota.limit,
      aiIsUnlimited: quota.isUnlimited,
      isBlocked: !!u.isBlocked,
      isOnline: onlineIds.has(u.id),
      completedLessonsCount: u.completedLessons ? u.completedLessons.length : 0,
      solvedQuestionsCount: u.solvedQuestions ? u.solvedQuestions.length : 0,
      createdAt: u.createdAt,
      lastActivityAt: u.createdAt,
    };
  });

  // Sort descending by createdAt so newly registered students appear at the top in real-time
  list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  return res.json({
    success: true,
    total: list.length,
    data: list,
  });
});

adminRouter.get('/students/stats', adminAuth, (req: Request, res: Response) => {
  const users = repository.getAllUsers();
  const now = new Date();
  const todayStr = new Date(now.getTime() + 5 * 3600000).toISOString().split('T')[0];
  const weekAgo = new Date(now.getTime() - 7 * 86400000).toISOString();

  let newToday = 0;
  let newThisWeek = 0;
  let kidsCount = 0;
  let teensCount = 0;
  let proCount = 0;

  for (const u of users) {
    if (u.mode === 'KIDS') kidsCount++;
    else teensCount++;

    if (u.subscription.status === 'PRO_ACTIVE') proCount++;
    if (u.createdAt && u.createdAt.startsWith(todayStr)) newToday++;
    if (u.createdAt && u.createdAt >= weekAgo) newThisWeek++;
  }

  return res.json({
    success: true,
    data: {
      totalRegistered: users.length,
      newToday,
      newThisWeek,
      activeToday: users.length,
      activeThisMonth: users.length,
      kidsCount,
      teensCount,
      proCount,
    },
  });
});

adminRouter.get(['/students/:id', '/users/:id'], adminAuth, async (req: AuthenticatedAdminRequest, res: Response) => {
  const studentId = String(req.params.id);
  const user = await repository.ensureUserLoaded(studentId);
  if (!user) {
    return res.status(404).json({ success: false, error: 'O‘quvchi hisobi topilmadi.' });
  }

  // Audit logging: Viewing sensitive personal information
  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'VIEW_STUDENT_PRIVATE_DATA',
    targetType: 'STUDENT',
    targetId: user.id,
    details: {
      displayName: user.displayName,
      username: user.username,
      email: user.email,
    },
  });

  const isOnline = supportSocketManager.isUserOnline(user.id) || repository.getOnlineUsers(30).users.some((u) => u.id === user.id);
  const aiLogs = aiAnalyticsStore.getAllLogs({ search: user.username || user.displayName });
  const payments = paymentDataStore.getAllTransactions().filter((t) => t.userId === user.id);
  const bonuses = bonusStore.getRecordsByUserId(user.id);
  const activePlan = repository.getUserPlan(user);
  const planExpiresAt = user.planExpiresAt || user.subscription?.proExpiresAt;
  const aiQuota = aiQuotaStore.checkQuota(user.id, activePlan);

  return res.json({
    success: true,
    data: {
      id: user.id,
      displayName: user.displayName,
      username: user.username || '—',
      email: user.email, // Unmasked for admin detail view
      avatarUrl: user.avatarUrl,
      dateOfBirth: user.dateOfBirth,
      age: user.age,
      mode: user.mode,
      grade: user.grade,
      plan: activePlan,
      planExpiresAt,
      aiQuota,
      coinBalance: user.coinBalance,
      coins: user.coinBalance,
      totalXP: user.totalXP,
      xp: user.totalXP,
      level: user.level,
      cityLevel: user.cityLevel,
      currentStreak: user.currentStreak || 1,
      longestStreak: user.longestStreak || 1,
      subscription: user.subscription,
      isBlocked: !!user.isBlocked,
      isOnline,
      lastActiveAt: user.lastActiveAt || user.createdAt,
      completedLessonsCount: user.completedLessons ? user.completedLessons.length : 0,
      completedLessons: user.completedLessons || [],
      solvedQuestionsCount: user.solvedQuestions ? user.solvedQuestions.length : 0,
      attemptedQuestionCount: user.attemptedQuestionCount || 0,
      correctQuestionCount: user.correctQuestionCount || 0,
      aiQuestionsCount: aiLogs.length,
      payments,
      bonuses,
      createdAt: user.createdAt,
    },
  });
});

adminRouter.post('/students/:id/bonus', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const studentId = String(req.params.id);
  const user = repository.getUserById(studentId);
  if (!user) {
    return res.status(404).json({ success: false, error: 'O‘quvchi hisobi topilmadi.' });
  }

  const { coins, xp, proDays, maxDays, bonusType, reason } = req.body;
  if (!reason || !String(reason).trim()) {
    return res.status(400).json({ success: false, error: 'Bonus berish sababi kiritilishi shart.' });
  }

  const coinsAdded = Math.max(0, Math.round(Number(coins) || 0));
  const xpAdded = Math.max(0, Math.round(Number(xp) || 0));
  const proDaysAdded = Math.max(0, Math.round(Number(proDays) || 0));
  const maxDaysAdded = Math.max(0, Math.round(Number(maxDays) || 0));

  if (coinsAdded <= 0 && xpAdded <= 0 && proDaysAdded <= 0 && maxDaysAdded <= 0) {
    return res.status(400).json({ success: false, error: 'Kamida bitta bonus turi (Coin, XP, Pro yoki Max kun) kiritilishi shart.' });
  }

  // Enforce configurable daily & monthly admin bonus caps
  const cfg = platformConfigStore.getSettings();
  const usage = bonusStore.getUsageWindowStats();
  if (coinsAdded > 0) {
    if (usage.dailyCoins + coinsAdded > cfg.bonusDailyLimitCoins) {
      return res.status(400).json({
        success: false,
        error: `Kunlik admin bonus coin limiti oshib ketdi (${usage.dailyCoins}/${cfg.bonusDailyLimitCoins}).`,
      });
    }
    if (usage.monthlyCoins + coinsAdded > cfg.bonusMonthlyLimitCoins) {
      return res.status(400).json({
        success: false,
        error: `Oylik admin bonus coin limiti oshib ketdi (${usage.monthlyCoins}/${cfg.bonusMonthlyLimitCoins}).`,
      });
    }
  }
  if (proDaysAdded + maxDaysAdded > cfg.bonusMaxDaysLimit) {
    return res.status(400).json({
      success: false,
      error: `Bir martalik obuna kunlari limiti ${cfg.bonusMaxDaysLimit} kundan oshmasligi kerak.`,
    });
  }

  if (maxDaysAdded > 0 || proDaysAdded > 0) {
    const tariffPlan: 'PRO' | 'MAX' = maxDaysAdded > 0 ? 'MAX' : 'PRO';
    const targetDays = maxDaysAdded > 0 ? maxDaysAdded : proDaysAdded;
    const targetPeriod: 'MONTHLY' | 'YEARLY' = targetDays >= 360 ? 'YEARLY' : 'MONTHLY';
    try {
      repository.applyTariff(user.id, tariffPlan, targetPeriod, {
        customDays: targetDays,
        adminGranted: true,
        source: 'BONUS',
        reason: String(reason).trim(),
      });
    } catch (tariffErr: any) {
      return res.status(400).json({
        success: false,
        error: tariffErr?.message || 'Tarifni qo‘llab bo‘lmadi.',
      });
    }
  }

  if (coinsAdded > 0) {
    repository.creditCoins(user.id, coinsAdded, String(reason).trim());
  }
  if (xpAdded > 0) {
    repository.addXP(user.id, xpAdded);
  }

  repository.updateUser(user.id, {
    coinBalance: user.coinBalance,
    totalXP: user.totalXP,
    plan: user.plan,
    planExpiresAt: user.planExpiresAt,
    subscription: user.subscription,
  });

  const adminName = adminStore.getAdmin().name || req.adminUser?.username || 'MathCity Bosh Administrator';
  const resolvedType =
    bonusType ||
    (maxDaysAdded > 0 ? 'MAX_DAYS' : proDaysAdded > 0 ? 'PRO_DAYS' : xpAdded > 0 && coinsAdded === 0 ? 'XP' : 'COIN');

  const record = bonusStore.recordBonus({
    userId: user.id,
    studentName: user.displayName || user.username || 'O‘quvchi',
    studentUsername: user.username || '—',
    adminId: req.adminUser?.id || 'admin-01',
    adminUsername: req.adminUser?.username || 'system',
    adminName,
    bonusType: resolvedType,
    amount: coinsAdded || xpAdded || maxDaysAdded || proDaysAdded,
    coinsGranted: coinsAdded,
    xpGranted: xpAdded,
    proDaysGranted: proDaysAdded,
    maxDaysGranted: maxDaysAdded,
    reason: String(reason).trim(),
  });

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin-01',
    adminUsername: req.adminUser?.username || 'system',
    action: 'GRANT_STUDENT_BONUS',
    targetType: 'STUDENT',
    targetId: user.id,
    details: { coinsAdded, xpAdded, proDaysAdded, maxDaysAdded, reason: String(reason).trim(), isRevenueIncluded: false },
  });

  try {
    supportSocketManager.sendToUser(user.id, {
      type: 'user_updated',
      data: {
        coinBalance: user.coinBalance,
        totalXP: user.totalXP,
        plan: repository.getUserPlan(user),
        planExpiresAt: user.planExpiresAt,
        bonusNotification: {
          title: 'Admin bonusi berildi!',
          reason: String(reason).trim(),
          coins: coinsAdded,
          xp: xpAdded,
          proDays: proDaysAdded,
          maxDays: maxDaysAdded,
        },
      },
    });
    supportSocketManager.sendToAdmins({
      type: 'revenue:updated',
      data: { kind: 'bonus_granted', bonusId: record.id },
    });
  } catch (_) { }

  return res.json({
    success: true,
    message: 'O‘quvchiga bonus muvaffaqiyatli berildi.',
    data: {
      id: user.id,
      coinBalance: user.coinBalance,
      totalXP: user.totalXP,
      plan: repository.getUserPlan(user),
      subscription: user.subscription,
      bonusRecord: record,
    },
  });
});

// 1. Grant Plan (Pro / Max: 1 month / 1 year) via unified applyTariff()
adminRouter.post(['/students/:id/grant-plan', '/users/:id/subscription'], adminAuth, async (req: AuthenticatedAdminRequest, res: Response) => {
  const studentId = String(req.params.id);
  const user = repository.getUserById(studentId);
  if (!user) {
    return res.status(404).json({ success: false, error: 'O‘quvchi hisobi topilmadi.' });
  }

  const rawPlan = String(req.body.plan || req.body.tier || 'PRO').toUpperCase();
  const targetPlan: 'PRO' | 'MAX' = rawPlan === 'MAX' ? 'MAX' : 'PRO';
  const rawPeriod = String(req.body.period || req.body.planType || req.body.duration || 'MONTHLY').toUpperCase();
  const durationType: 'MONTHLY' | 'YEARLY' = rawPeriod.includes('YEAR') ? 'YEARLY' : 'MONTHLY';
  const effectiveReason = String(req.body.reason || `Admin tomonidan berilgan ${targetPlan} obunasi`).trim();

  const customDays = req.body.customDays ? Number(req.body.customDays) : undefined;
  const days = customDays || (durationType === 'YEARLY' ? 365 : 30);

  let result;
  try {
    result = repository.applyTariff(user.id, targetPlan, durationType, {
      customDays: customDays ? days : undefined,
      adminGranted: true,
      source: 'ADMIN',
      reason: effectiveReason,
    });
  } catch (err: any) {
    return res.status(400).json({
      success: false,
      error: err?.message || 'Tarifni faollashtirib bo‘lmadi.',
    });
  }

  paymentDataStore.recordTransaction({
    orderId: `adm_grant_${user.id.slice(0, 6)}_${Date.now()}`,
    userId: user.id,
    planTier: targetPlan,
    billingCycle: durationType,
    periodDays: days,
    source: 'gift',
    expiresAt: result.planExpiresAt,
    amountUzs: 0,
    feeUzs: 0,
    netAmountUzs: 0,
    status: 'GIFT',
    paymentMethod: 'GIFT',
    provider: 'GIFT',
    maskedCard: 'SOVG‘A (ADMIN)',
    planName: `MATHCITY_${targetPlan}_GIFT`,
    days,
    settled: true,
  });

  bonusStore.recordBonus({
    userId: user.id,
    studentName: user.displayName,
    studentUsername: user.username || '—',
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    coinsGranted: 0,
    xpGranted: 0,
    proDaysGranted: targetPlan === 'PRO' ? days : 0,
    maxDaysGranted: targetPlan === 'MAX' ? days : 0,
    reason: `[ADMIN_GRANT_${targetPlan}] ${effectiveReason}`,
  });

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: targetPlan === 'MAX' ? 'GRANT_MAX_PLAN' : 'GRANT_PRO_PLAN',
    targetType: 'USER',
    targetId: user.id,
    details: { plan: targetPlan, duration: durationType, days, reason: effectiveReason, expiresAt: result.planExpiresAt },
  });

  try {
    await repository.createSupportMessage(
      user.id,
      'ADMIN',
      `Sizga administrator tomonidan MathCity ${targetPlan} (${durationType === 'YEARLY' ? '1 Yillik' : '1 Oylik'}) tarifi taqdim etildi 🎉`,
      { type: 'system' }
    );
  } catch (_) { }

  // Real-time WebSocket emission to user's app
  supportSocketManager.sendToUser(user.id, {
    type: 'plan_granted',
    plan: targetPlan,
    period: durationType,
    planExpiresAt: result.planExpiresAt,
    daysRemaining: result.daysRemaining,
    totalDays: result.totalDays,
    badgeText: targetPlan,
    message: `Tabriklaymiz! Sizga admin tomonidan MathCity ${targetPlan === 'MAX' ? 'Max' : 'Pro'} tarifi taqdim etildi! 🎉`,
  });

  return res.json({
    success: true,
    message: `O‘quvchiga ${targetPlan} tarifi muvaffaqiyatli berildi.`,
    data: {
      userId: user.id,
      plan: targetPlan,
      period: durationType,
      planExpiresAt: result.planExpiresAt,
      daysRemaining: result.daysRemaining,
      totalDays: result.totalDays,
      proratedDaysAdded: result.proratedDaysAdded,
    },
  });
});

// 2. Grant Coins to single user
adminRouter.post('/students/:id/grant-coins', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const studentId = String(req.params.id);
  const user = repository.getUserById(studentId);
  if (!user) {
    return res.status(404).json({ success: false, error: 'O‘quvchi hisobi topilmadi.' });
  }

  const { coins, reason } = req.body;
  const coinsNum = Number(coins);
  if (isNaN(coinsNum) || coinsNum <= 0) {
    return res.status(400).json({ success: false, error: 'Coin miqdori musbat son bo‘lishi lozim.' });
  }

  const effectiveReason = (reason || 'Admin tomonidan taqdim etilgan coin').trim();
  repository.creditCoins(user.id, coinsNum, effectiveReason);

  bonusStore.recordBonus({
    userId: user.id,
    studentName: user.displayName,
    studentUsername: user.username || '—',
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    coinsGranted: coinsNum,
    xpGranted: 0,
    proDaysGranted: 0,
    reason: `[ADMIN_COINS] ${effectiveReason}`,
  });

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'GRANT_COINS',
    targetType: 'USER',
    targetId: user.id,
    details: { coins: coinsNum, reason: effectiveReason },
  });

  // Real-time WebSocket emission to user's app
  supportSocketManager.sendToUser(user.id, {
    type: 'coins_granted',
    coins: coinsNum,
    newBalance: user.coinBalance,
    message: `Sizga ${coinsNum} coin taqdim etildi! 🪙`,
  });

  return res.json({
    success: true,
    message: `O‘quvchiga ${coinsNum} coin muvaffaqiyatli berildi.`,
    data: {
      userId: user.id,
      coinsAdded: coinsNum,
      newBalance: user.coinBalance,
    },
  });
});

// 3. Bulk Grant Coins to all users
adminRouter.post('/students/bulk-grant-coins', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const { coins, reason } = req.body;
  const coinsNum = Number(coins);
  if (isNaN(coinsNum) || coinsNum <= 0) {
    return res.status(400).json({ success: false, error: 'Coin miqdori musbat son bo‘lishi lozim.' });
  }

  const effectiveReason = (reason || 'Barcha foydalanuvchilar uchun ommaviy bonus coin').trim();
  const allUsers = repository.getAllUsers();

  for (const u of allUsers) {
    repository.creditCoins(u.id, coinsNum, effectiveReason);
    bonusStore.recordBonus({
      userId: u.id,
      studentName: u.displayName,
      studentUsername: u.username || '—',
      adminId: req.adminUser?.id || 'admin',
      adminUsername: req.adminUser?.username || 'system',
      coinsGranted: coinsNum,
      xpGranted: 0,
      proDaysGranted: 0,
      reason: `[BULK_COINS] ${effectiveReason}`,
    });
  }

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'BULK_GRANT_COINS',
    targetType: 'ALL_USERS',
    details: { usersCount: allUsers.length, coins: coinsNum, reason: effectiveReason },
  });

  // Broadcast to all connected clients
  supportSocketManager.broadcastAll({
    type: 'bulk_coins_granted',
    coins: coinsNum,
    message: `Barcha o‘quvchilarga ${coinsNum} tadan coin berildi! 🪙`,
  });

  return res.json({
    success: true,
    message: `Barcha (${allUsers.length} ta) foydalanuvchilarga ${coinsNum} coin muvaffaqiyatli berildi.`,
    data: {
      affectedUsersCount: allUsers.length,
      coinsAddedPerUser: coinsNum,
    },
  });
});

// 4. Admin Support Conversations / Threads Endpoints
const adminSupportRateLimits = new Map<string, { count: number; resetAt: number }>();
function checkAdminSupportRateLimit(adminKey: string): boolean {
  const now = Date.now();
  let b = adminSupportRateLimits.get(adminKey);
  if (!b || now > b.resetAt) {
    b = { count: 0, resetAt: now + 60 * 1000 };
    adminSupportRateLimits.set(adminKey, b);
  }
  b.count += 1;
  return b.count <= 60;
}

const adminSupportBodySchema = z.object({
  text: z.string().max(2000, 'Xabar uzunligi 2000 belgidan oshmasligi kerak.').optional(),
  message: z.string().max(2000, 'Xabar uzunligi 2000 belgidan oshmasligi kerak.').optional(),
  body: z.string().max(2000, 'Xabar uzunligi 2000 belgidan oshmasligi kerak.').optional(),
  content: z.string().max(2000, 'Xabar uzunligi 2000 belgidan oshmasligi kerak.').optional(),
  imageUrl: z.string().optional(),
  audioUrl: z.string().optional(),
  voiceUrl: z.string().optional(),
  url: z.string().optional(),
  attachmentUrl: z.string().optional(),
  type: z.string().optional(),
  duration: z.union([z.number(), z.string()]).optional(),
  durationSec: z.union([z.number(), z.string()]).optional(),
  waveform: z.union([z.array(z.number()), z.string()]).optional(),
  replyToId: z.string().optional(),
  replyToText: z.string().optional(),
  replyToSender: z.string().optional(),
});

function parseAdminWaveform(raw: any): number[] | undefined {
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

adminRouter.get(['/support/conversations', '/support/threads'], adminAuth, async (req: Request, res: Response) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const filter = typeof req.query.filter === 'string' ? req.query.filter : 'all';
    const rawThreads = await repository.getAllSupportThreads({ search, filter });
    const allThreads = (!search && (!filter || filter === 'all'))
      ? rawThreads
      : await repository.getAllSupportThreads();
    const totalUnread = allThreads.reduce((acc, t) => acc + (t.unreadCount || 0), 0);
    const onlineIds = new Set(repository.getOnlineUsers(30).users.map((u) => u.id));
    const threads = rawThreads.map((t) => ({
      ...t,
      isOnline: supportSocketManager.isUserOnline(t.userId) || onlineIds.has(t.userId),
    }));
    return res.json({ success: true, data: threads, totalUnread });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

adminRouter.get('/support/unread-count', adminAuth, async (_req: Request, res: Response) => {
  try {
    const threads = await repository.getAllSupportThreads();
    const unreadCount = threads.reduce((acc, t) => acc + (t.unreadCount || 0), 0);
    return res.json({ success: true, data: { unreadCount } });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

adminRouter.get(
  ['/support/:threadId/messages', '/support/threads/:threadId/messages', '/support/threads/:threadId'],
  adminAuth,
  async (req: Request, res: Response) => {
    const threadOrUserId = String(req.params.threadId);
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;
    try {
      const userId = await repository.resolveSupportUserIdAsync(threadOrUserId);
      const user = await repository.ensureUserLoaded(userId);
      const paginated = await repository.getSupportMessagesPaginated(userId, { cursor, limit });
      const messages = paginated.messages;

      const hadUnreadUserMsgs = messages.some((m) => m.senderRole === 'USER' && (!m.readAt || m.status !== 'READ'));
      let markedCount = 0;
      let readAtIso: string | undefined;
      if (!cursor) {
        const markRes = await repository.markSupportMessagesRead(userId, 'USER');
        markedCount = markRes.markedCount;
        readAtIso = markRes.readAt;
        for (const msg of messages) {
          if (msg.senderRole === 'USER' && (!msg.readAt || msg.status !== 'READ')) {
            msg.status = 'READ';
            msg.readAt = readAtIso;
          }
        }
        if (hadUnreadUserMsgs || markedCount > 0) {
          supportSocketManager.sendToUser(userId, { type: 'support:messages_read', userId, readAt: readAtIso, readMessageIds: markRes.readMessageIds });
          supportSocketManager.sendToUser(userId, { type: 'read', userId, readAt: readAtIso, readMessageIds: markRes.readMessageIds });
          supportSocketManager.sendToAdmins({ type: 'thread_read', userId, unreadCount: 0, readAt: readAtIso, readMessageIds: markRes.readMessageIds });
        }
      }

      const allThreads = await repository.getAllSupportThreads();
      const totalUnread = allThreads.reduce((acc, t) => acc + (t.unreadCount || 0), 0);

      const isOnline = supportSocketManager.isUserOnline(userId) || repository.getOnlineUsers(30).users.some((u) => u.id === userId);
      const activePlan = repository.getUserPlan(user);
      const planExpiresAt = user?.planExpiresAt || user?.subscription?.proExpiresAt;

      return res.json({
        success: true,
        data: {
          conversationId: messages[0]?.threadId || threadOrUserId,
          threadId: messages[0]?.threadId || threadOrUserId,
          nextCursor: paginated.nextCursor,
          hasMore: paginated.hasMore,
          unreadCount: 0,
          markedCount,
          readAt: readAtIso,
          totalUnread,
          user: user ? {
            id: user.id,
            username: user.username,
            displayName: user.displayName,
            email: user.email,
            avatarUrl: user.avatarUrl,
            age: user.age,
            mode: user.mode,
            grade: user.grade,
            plan: activePlan,
            planExpiresAt,
            subscription: user.subscription,
            coinBalance: user.coinBalance,
            coins: user.coinBalance,
            totalXP: user.totalXP,
            xp: user.totalXP,
            level: user.level,
            isOnline,
            lastActiveAt: user.lastActiveAt || user.createdAt,
            createdAt: user.createdAt,
            phone: user.phone,
          } : null,
          messages,
        },
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminRouter.post(
  '/support/upload-audio',
  adminAuth,
  (req, res, next) => {
    upload.fields([
      { name: 'audio', maxCount: 1 },
      { name: 'voice', maxCount: 1 },
      { name: 'file', maxCount: 1 },
    ])(req, res, (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({ success: false, error: 'Ovozli xabar hajmi 5 MB dan oshmasligi kerak.' });
        }
        return res.status(400).json({ success: false, error: `Audio yuklashda xatolik: ${err.message}` });
      }
      next();
    });
  },
  async (req: Request, res: Response) => {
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
        file.originalname || `admin_voice_${Date.now()}.${audioCheck.ext}`,
        audioCheck.mime || file.mimetype,
        baseUrl
      );
      const duration = req.body?.duration !== undefined ? Number(req.body.duration) : undefined;
      const waveform = parseAdminWaveform(req.body?.waveform);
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
    } catch (_) {
      return res.status(502).json({ success: false, error: 'Ovozli faylni saqlashda xatolik yuz berdi.' });
    }
  }
);

adminRouter.post(
  ['/support/:threadId/messages', '/support/threads/:threadId/reply', '/support/threads/:threadId/messages'],
  adminAuth,
  (req, res, next) => {
    upload.fields([
      { name: 'image', maxCount: 1 },
      { name: 'audio', maxCount: 1 },
      { name: 'voice', maxCount: 1 },
      { name: 'file', maxCount: 1 },
    ])(req, res, (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({ success: false, error: 'Fayl hajmi 5 MB dan oshmasligi kerak.' });
        }
        return res.status(400).json({ success: false, error: `Fayl yuklashda xatolik: ${err.message}` });
      }
      next();
    });
  },
  async (req: AuthenticatedAdminRequest, res: Response) => {
    const adminKey = req.adminUser?.id || 'admin';
    if (!checkAdminSupportRateLimit(adminKey)) {
      return res.status(429).json({
        success: false,
        error: 'Juda ko‘p xabar yuborildi. Biroz kutib qayta urinib ko‘ring.',
      });
    }

    const threadOrUserId = String(req.params.threadId);
    const userId = await repository.resolveSupportUserIdAsync(threadOrUserId);
    const user = await repository.ensureUserLoaded(userId);
    if (!user) {
      return res.status(404).json({ success: false, error: 'Foydalanuvchi topilmadi.' });
    }

    const parsedBody = adminSupportBodySchema.safeParse(req.body || {});
    if (!parsedBody.success) {
      return res.status(400).json({
        success: false,
        error: parsedBody.error.issues[0]?.message || 'Yaroqsiz xabar ma’lumoti.',
      });
    }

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
    const reqMsgType = String(parsedBody.data.type || '').toLowerCase();
    const jsonAudioUrl = (reqMsgType === 'voice' || parsedBody.data.audioUrl || parsedBody.data.voiceUrl)
      ? String(parsedBody.data.audioUrl || parsedBody.data.voiceUrl || parsedBody.data.url || parsedBody.data.attachmentUrl || '').trim()
      : '';
    const hasVoiceUrl = Boolean(jsonAudioUrl);

    const rawMessage = String(
      parsedBody.data.text ??
      parsedBody.data.message ??
      parsedBody.data.body ??
      parsedBody.data.content ??
      ''
    ).trim();

    if (!hasFile && !hasVoiceUrl && !rawMessage && !parsedBody.data.imageUrl) {
      return res.status(400).json({ success: false, error: 'Xabar matni, rasm yoki ovoz biriktirilishi shart.' });
    }

    let attachmentUrl: string | undefined = parsedBody.data.imageUrl;
    let attachmentMime: string | undefined;
    let attachmentSize: number | undefined;
    let attachmentWidth: number | undefined;
    let attachmentHeight: number | undefined;
    let msgType: 'text' | 'image' | 'voice' = attachmentUrl ? 'image' : 'text';
    const rawDur = parsedBody.data.duration ?? parsedBody.data.durationSec;
    const durationSec = rawDur !== undefined && !isNaN(Number(rawDur)) ? Number(rawDur) : undefined;
    const waveform = parseAdminWaveform(parsedBody.data.waveform);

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
          file.originalname || `admin_voice_${Date.now()}.${audioCheck.ext}`,
          audioCheck.mime || file.mimetype,
          baseUrl
        );
        attachmentUrl = uploaded.url;
        attachmentMime = audioCheck.mime;
        attachmentSize = file.size;
        msgType = 'voice';
      } catch (err: any) {
        return res.status(502).json({ success: false, error: 'Ovozli xabarni saqlashda xatolik yuz berdi.' });
      }
    } else if (hasVoiceUrl) {
      attachmentUrl = jsonAudioUrl;
      attachmentMime = 'audio/webm';
      msgType = 'voice';
    } else if (hasFile) {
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
          file.originalname || `admin_${Date.now()}.${magic.ext}`,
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
        return res.status(502).json({ success: false, error: 'Rasmni saqlashda xatolik yuz berdi.' });
      }
    }

    try {
      const sanitized = supportSocketManager.sanitizeText(rawMessage);
      const msg = await repository.createSupportMessage(user.id, 'ADMIN', sanitized, {
        senderId: req.adminUser?.id || 'admin',
        type: msgType,
        attachmentUrl,
        attachmentMime,
        attachmentSize,
        attachmentWidth,
        attachmentHeight,
        durationSec,
        waveform,
        replyToId: parsedBody.data.replyToId,
        replyToText: parsedBody.data.replyToText,
        replyToSender: parsedBody.data.replyToSender,
        initialStatus: supportSocketManager.isUserOnline(user.id) ? 'DELIVERED' : 'SENT',
      });

      // Real-time dispatch ONLY to target user's WebSocket room (user:{userId})
      supportSocketManager.sendToUser(user.id, {
        type: 'support:new_message',
        conversationId: msg.threadId,
        threadId: msg.threadId,
        message: msg,
        data: msg,
      });

      // Real-time broadcast to connected Admins
      supportSocketManager.sendToAdmins({
        type: 'support_thread_updated',
        conversationId: msg.threadId,
        threadId: msg.threadId,
        message: msg,
        data: msg,
        targetUserId: user.id,
      });

      // Offline / 2-minute unread SMS alert (strictly to target user's phone, 30m cooldown, non-blocking)
      notifyUserOnAdminSupportMessage(user, msg).catch(() => { });

      return res.status(201).json({ success: true, data: msg });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminRouter.delete(
  ['/support/:threadId/messages/:messageId', '/support/threads/:threadId/messages/:messageId', '/support/messages/:messageId'],
  adminAuth,
  async (req: Request, res: Response) => {
    const messageId = String(req.params.messageId);
    try {
      const result = await repository.deleteSupportMessage(messageId, 'ADMIN');
      supportSocketManager.sendToUser(result.userId, {
        type: 'support:message_deleted',
        userId: result.userId,
        threadId: result.threadId,
        messageId,
      });
      supportSocketManager.sendToAdmins({
        type: 'support:message_deleted',
        userId: result.userId,
        threadId: result.threadId,
        messageId,
      });
      return res.json({ success: true, data: result });
    } catch (err: any) {
      const status = err.message?.includes('topilmadi') ? 404 : 400;
      return res.status(status).json({ success: false, error: err.message });
    }
  }
);

adminRouter.post(['/support/:threadId/read', '/support/threads/:threadId/read'], adminAuth, async (req: Request, res: Response) => {
  const threadOrUserId = String(req.params.threadId);
  try {
    const userId = await repository.resolveSupportUserIdAsync(threadOrUserId);
    const markRes = await repository.markSupportMessagesRead(userId, 'USER');
    const allThreads = await repository.getAllSupportThreads();
    const totalUnread = allThreads.reduce((acc, t) => acc + (t.unreadCount || 0), 0);

    supportSocketManager.sendToUser(userId, { type: 'support:messages_read', userId, readAt: markRes.readAt, readMessageIds: markRes.readMessageIds });
    supportSocketManager.sendToUser(userId, { type: 'read', userId, readAt: markRes.readAt, readMessageIds: markRes.readMessageIds });
    supportSocketManager.sendToAdmins({ type: 'thread_read', userId, unreadCount: 0, readAt: markRes.readAt, readMessageIds: markRes.readMessageIds, totalUnread });
    return res.json({
      success: true,
      data: {
        userId,
        markedCount: markRes.markedCount,
        readAt: markRes.readAt,
        readMessageIds: markRes.readMessageIds,
        unreadCount: 0,
        totalUnread,
      },
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

adminRouter.patch(['/support/:threadId/status', '/support/threads/:threadId/status'], adminAuth, async (req: Request, res: Response) => {
  const threadOrUserId = String(req.params.threadId);
  const status = String(req.body.status || 'OPEN').toUpperCase();
  const userId = await repository.resolveSupportUserIdAsync(threadOrUserId);
  if (isDatabaseHealthy()) {
    try {
      await prisma.supportThread.updateMany({
        where: { OR: [{ userId }, { id: threadOrUserId }] },
        data: { status },
      });
    } catch (_) { }
  }
  return res.json({ success: true, status, userId });
});

// ---------------------------------------------------------------------------
// ADMIN USER ACTIONS (COINS, XP, SUBSCRIPTIONS)
// ---------------------------------------------------------------------------

// 1. Grant/Deduct Coins
adminRouter.post(['/users/:id/coins', '/students/:id/coins'], adminAuth, async (req: AuthenticatedAdminRequest, res: Response) => {
  const userId = String(req.params.id);
  const user = repository.getUserById(userId);
  if (!user) return res.status(404).json({ success: false, error: 'Foydalanuvchi topilmadi.' });

  const rawAmount = req.body.amount !== undefined ? req.body.amount : req.body.coins;
  const amount = Number(rawAmount);
  const reason = String(req.body.reason || 'Admin amali').trim();

  if (isNaN(amount) || amount === 0) {
    return res.status(400).json({ success: false, error: 'Yaroqli coin miqdorini kiriting (0 dan farqli).' });
  }

  if (Math.abs(amount) > 100000) {
    return res.status(400).json({ success: false, error: 'Bir martalik coin miqdori 100,000 dan oshmasligi kerak.' });
  }

  const currentCoins = user.coinBalance || 0;
  if (currentCoins + amount < 0) {
    return res.status(400).json({ success: false, error: 'Foydalanuvchi balansi 0 dan pastga tusha olmaydi.' });
  }

  const newBalance = currentCoins + amount;
  user.coinBalance = newBalance;
  repository.updateUser(user.id, { coinBalance: newBalance });

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'admin',
    action: amount > 0 ? 'GRANT_COINS' : 'DEDUCT_COINS',
    targetType: 'USER',
    targetId: user.id,
    details: { amount, reason, newBalance },
  });

  // Real-time broadcast to user client
  supportSocketManager.sendToUser(user.id, {
    type: 'user_updated',
    data: { coinBalance: newBalance },
  });

  return res.json({
    success: true,
    data: {
      userId: user.id,
      coinBalance: newBalance,
      change: amount,
      message: `Foydalanuvchiga ${amount > 0 ? '+' : ''}${amount} coin muvaffaqiyatli o‘tkazildi.`,
    },
  });
});

// 2. Grant/Deduct XP (with level recalculation)
adminRouter.post(['/users/:id/xp', '/students/:id/xp'], adminAuth, async (req: AuthenticatedAdminRequest, res: Response) => {
  const userId = String(req.params.id);
  const user = repository.getUserById(userId);
  if (!user) return res.status(404).json({ success: false, error: 'Foydalanuvchi topilmadi.' });

  const rawAmount = req.body.amount !== undefined ? req.body.amount : req.body.xp;
  const amount = Number(rawAmount);
  const reason = String(req.body.reason || 'Admin amali').trim();

  if (isNaN(amount) || amount === 0) {
    return res.status(400).json({ success: false, error: 'Yaroqli XP miqdorini kiriting (0 dan farqli).' });
  }

  const currentXp = user.totalXP || 0;
  const newXp = Math.max(0, currentXp + amount);
  const newLevel = Math.max(1, Math.floor(newXp / 150) + 1);

  user.totalXP = newXp;
  user.level = newLevel;
  repository.updateUser(user.id, { totalXP: newXp, level: newLevel });

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'admin',
    action: amount > 0 ? 'GRANT_XP' : 'DEDUCT_XP',
    targetType: 'USER',
    targetId: user.id,
    details: { amount, reason, newXp, newLevel },
  });

  supportSocketManager.sendToUser(user.id, {
    type: 'user_updated',
    data: { totalXP: newXp, level: newLevel },
  });

  return res.json({
    success: true,
    data: {
      userId: user.id,
      totalXP: newXp,
      level: newLevel,
      change: amount,
      message: `XP muvaffaqiyatli yangilandi (${newXp} XP, ${newLevel}-daraja).`,
    },
  });
});

// 3B. Gift Plan (Pro / Max with custom days via unified applyTariff(), recorded as GIFT 0 UZS)
adminRouter.post(['/users/:id/gift-plan', '/students/:id/gift-plan'], adminAuth, async (req: AuthenticatedAdminRequest, res: Response) => {
  const userId = String(req.params.id);
  const user = await repository.ensureUserLoaded(userId);
  if (!user) return res.status(404).json({ success: false, error: 'Foydalanuvchi topilmadi.' });

  const rawPlan = String(req.body.plan || '').toUpperCase().trim();
  if (rawPlan !== 'PRO' && rawPlan !== 'MAX') {
    return res.status(400).json({ success: false, error: 'Tarif faqat "PRO" yoki "MAX" bo‘lishi kerak.' });
  }
  const plan: 'PRO' | 'MAX' = rawPlan;

  let days = 30;
  if (req.body.days !== undefined && req.body.days !== null && req.body.days !== '') {
    days = Number(req.body.days);
  } else if (req.body.customDays !== undefined && req.body.customDays !== null && req.body.customDays !== '') {
    days = Number(req.body.customDays);
  } else if (String(req.body.duration || '').toUpperCase().includes('YEAR')) {
    days = 365;
  }

  if (!Number.isFinite(days) || days < 1 || days > 3650) {
    return res.status(400).json({ success: false, error: 'Muddat 1 kundan 3650 kungacha bo‘lishi kerak.' });
  }
  days = Math.round(days);

  const period: 'MONTHLY' | 'YEARLY' = days >= 360 ? 'YEARLY' : 'MONTHLY';
  const reason = String(req.body.reason || 'Admin tomonidan sovg‘a qilindi').trim();

  let result;
  try {
    result = repository.applyTariff(user.id, plan, period, {
      customDays: days,
      adminGranted: true,
      source: 'GIFT',
      provider: 'GIFT',
      reason,
    });
  } catch (err: any) {
    return res.status(400).json({
      success: false,
      error: err?.message || 'Tarif sovg‘a qilib bo‘lmadi.',
    });
  }

  // Record in payments ledger as GIFT (0 UZS — strictly excluded from paid revenue)
  const giftTx = paymentDataStore.recordTransaction({
    orderId: `gift_${user.id.slice(0, 6)}_${Date.now()}`,
    userId: user.id,
    planTier: plan,
    billingCycle: days >= 360 ? 'YEARLY' : 'MONTHLY',
    periodDays: days,
    source: 'gift',
    expiresAt: result.planExpiresAt,
    amountUzs: 0,
    feeUzs: 0,
    netAmountUzs: 0,
    status: 'GIFT',
    paymentMethod: 'GIFT',
    provider: 'GIFT',
    maskedCard: 'SOVG‘A (ADMIN)',
    planName: `MATHCITY_${plan}_GIFT`,
    days,
    settled: true,
  });

  bonusStore.recordBonus({
    userId: user.id,
    studentName: user.displayName,
    studentUsername: user.username || '—',
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    coinsGranted: 0,
    xpGranted: 0,
    proDaysGranted: days,
    reason: `[GIFT_${plan}_${days}d] ${reason}`,
  });

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'GIFT_PLAN',
    targetType: 'USER',
    targetId: user.id,
    details: { plan, days, reason, expiresAt: result.planExpiresAt, transactionId: giftTx.id },
  });

  const planLabel = plan === 'MAX' ? 'Max' : 'Pro';
  const giftNoticeText = `Sizga admin tomonidan ${planLabel} (${days} kun) sovg‘a qilindi 🎁`;

  let supportMsg = null;
  try {
    supportMsg = await repository.createSupportMessage(user.id, 'SYSTEM', giftNoticeText, {
      senderId: req.adminUser?.id || 'system',
      type: 'system',
    });
    supportSocketManager.sendToUser(user.id, {
      type: 'support:new_message',
      threadId: supportMsg.threadId,
      message: supportMsg,
      data: supportMsg,
    });
    supportSocketManager.sendToAdmins({
      type: 'support_thread_updated',
      threadId: supportMsg.threadId,
      message: supportMsg,
      data: supportMsg,
      targetUserId: user.id,
    });
  } catch (_) { }

  supportSocketManager.sendToUser(user.id, {
    type: 'plan_granted',
    plan,
    days,
    planExpiresAt: result.planExpiresAt,
    daysRemaining: result.daysRemaining,
    badgeText: plan,
    message: giftNoticeText,
  });

  supportSocketManager.sendToUser(user.id, {
    type: 'user_updated',
    data: {
      plan,
      isProActive: true,
      isMaxActive: plan === 'MAX',
      planExpiresAt: result.planExpiresAt,
    },
  });

  supportSocketManager.sendToAdmins({
    type: 'user_updated',
    userId: user.id,
    plan,
    planExpiresAt: result.planExpiresAt,
  });

  return res.json({
    success: true,
    message: `Sizga admin tomonidan ${planLabel} (${days} kun) sovg‘a qilindi`,
    data: {
      userId: user.id,
      plan,
      days,
      planExpiresAt: result.planExpiresAt,
      daysRemaining: result.daysRemaining,
      transaction: giftTx,
      supportMessage: supportMsg,
    },
  });
});

async function revokeUserSubscriptionAndNotify(params: {
  user: any;
  reason: string;
  adminId: string;
  adminUsername: string;
}) {
  const { user, reason, adminId, adminUsername } = params;
  const previousPlan = repository.getUserPlan(user);
  if (previousPlan === 'FREE') {
    throw new Error('Foydalanuvchida faol Pro yoki Max tarifi yo‘q.');
  }

  const cancelResult = repository.cancelSubscription(user.id);
  const cancelledAt = cancelResult.cancelledAt || new Date().toISOString();

  adminStore.logAction({
    adminId,
    adminUsername,
    action: 'REVOKE_SUBSCRIPTION',
    targetType: 'USER',
    targetId: user.id,
    details: {
      targetUsername: user.username || user.displayName || user.email,
      targetDisplayName: user.displayName,
      previousPlan,
      newPlan: 'FREE',
      cancelledAt,
      reason,
    },
  });

  const revokeNoticeText = 'Tarifingiz admin tomonidan bekor qilindi';
  let supportMsg: any = null;
  try {
    supportMsg = await repository.createSupportMessage(user.id, 'SYSTEM', revokeNoticeText, {
      senderId: adminId,
      type: 'system',
    });
    supportSocketManager.sendToUser(user.id, {
      type: 'support:new_message',
      threadId: supportMsg.threadId,
      message: supportMsg,
      data: supportMsg,
    });
    supportSocketManager.sendToAdmins({
      type: 'support_thread_updated',
      threadId: supportMsg.threadId,
      message: supportMsg,
      data: supportMsg,
      targetUserId: user.id,
    });
  } catch (_) {}

  supportSocketManager.sendToUser(user.id, {
    type: 'subscription_revoked',
    previousPlan,
    plan: 'FREE',
    planExpiresAt: null,
    cancelledAt,
    message: revokeNoticeText,
  });

  supportSocketManager.sendToUser(user.id, {
    type: 'user_updated',
    data: {
      plan: 'FREE',
      isProActive: false,
      isMaxActive: false,
      planExpiresAt: null,
      coinMultiplier: 1,
      xpMultiplier: 1,
    },
  });

  supportSocketManager.sendToAdmins({
    type: 'user_updated',
    userId: user.id,
    plan: 'FREE',
    previousPlan,
    planExpiresAt: null,
  });

  supportSocketManager.sendToAdmins({
    type: 'revenue:updated',
    data: { kind: 'subscription_canceled', userId: user.id, previousPlan },
  });

  return {
    previousPlan,
    cancelledAt,
    supportMsg,
    aiQuota: aiQuotaStore.checkQuota(user.id, 'FREE'),
    rewardPreview: repository.getExerciseRewardPreview(user),
  };
}

// 4. Revoke Plan (PRO or MAX -> FREE, clear expiry, revert AI quota & perks, audit log, Support Chat system notice, real-time WS)
adminRouter.post(['/users/:id/subscription/revoke', '/students/:id/revoke-plan'], adminAuth, async (req: AuthenticatedAdminRequest, res: Response) => {
  const userId = String(req.params.id);
  const user = await repository.ensureUserLoaded(userId);
  if (!user) return res.status(404).json({ success: false, error: 'Foydalanuvchi topilmadi.' });

  const reason = (req.body?.reason || '').toString().trim() || 'Admin tomonidan bekor qilindi';
  const adminId = req.adminUser?.id || 'admin';
  const adminUsername = req.adminUser?.username || 'admin';

  let revoked;
  try {
    revoked = await revokeUserSubscriptionAndNotify({ user, reason, adminId, adminUsername });
  } catch (err: any) {
    return res.status(400).json({
      success: false,
      error: err?.message || 'Foydalanuvchida faol Pro yoki Max tarifi yo‘q.',
    });
  }

  return res.json({
    success: true,
    message: 'Foydalanuvchi obunasi muvaffaqiyatli bekor qilindi.',
    data: {
      userId: user.id,
      previousPlan: revoked.previousPlan,
      plan: 'FREE',
      planExpiresAt: null,
      cancelledAt: revoked.cancelledAt,
      aiQuota: revoked.aiQuota,
      rewardPreview: revoked.rewardPreview,
      supportMessage: revoked.supportMsg,
      message: 'Foydalanuvchi obunasi muvaffaqiyatli bekor qilindi.',
    },
  });
});

adminRouter.get('/sms-logs', adminAuth, async (_req: Request, res: Response) => {
  try {
    const logs = await repository.getSmsLogs(100);
    return res.json({ success: true, data: logs });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

adminRouter.post('/students/:id/reset-password', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const studentId = String(req.params.id);
  const user = repository.getUserById(studentId);
  if (!user) {
    return res.status(404).json({ success: false, error: 'O‘quvchi hisobi topilmadi.' });
  }

  const tempCode = randomInt(100000, 1_000_000).toString();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

  repository.setResetToken(user.email, tempCode, expiresAt);

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'RESET_STUDENT_PASSWORD',
    targetType: 'STUDENT',
    targetId: user.id,
    details: { username: user.username, method: 'admin-generated-reset-link' },
  });

  return res.json({
    success: true,
    message: 'Parolni tiklash kodi va havolasi yaratildi.',
    data: {
      tempCode,
      resetLink: `https://mathcity.ai/reset-password?token=${tempCode}`,
      expiresAt,
    },
  });
});

adminRouter.delete('/students/:id', adminAuth, async (req: AuthenticatedAdminRequest, res: Response) => {
  const studentId = String(req.params.id);
  const user = repository.getUserById(studentId);
  if (!user) {
    return res.status(404).json({ success: false, error: 'O‘quvchi hisobi topilmadi.' });
  }

  const username = user.username || user.email;
  let deleted: boolean;
  try {
    deleted = await repository.deleteUserPersisted(studentId);
  } catch (error) {
    console.error('[Admin] Student deletion failed:', error);
    return res.status(503).json({
      success: false,
      error: 'Foydalanuvchini o‘chirish vaqtincha bajarilmadi.',
      code: 'ACCOUNT_DELETION_FAILED',
    });
  }
  if (!deleted) {
    return res.status(500).json({ success: false, error: 'Foydalanuvchini o‘chirishda xatolik yuz berdi.' });
  }

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'DELETE_STUDENT',
    targetType: 'STUDENT',
    targetId: studentId,
    details: { username },
  });

  return res.json({
    success: true,
    message: 'O‘quvchi hisobi butunlay o‘chirildi.',
    data: { id: studentId },
  });
});

adminRouter.patch('/students/:id/block', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const studentId = String(req.params.id);
  const user = repository.getUserById(studentId);
  if (!user) {
    return res.status(404).json({ success: false, error: 'O‘quvchi hisobi topilmadi.' });
  }
  user.isBlocked = true;
  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'BLOCK_STUDENT',
    targetType: 'STUDENT',
    targetId: user.id,
    details: { username: user.username || user.email },
  });
  return res.json({
    success: true,
    message: 'O‘quvchi hisobi muvaffaqiyatli bloklandi.',
    data: { id: user.id, isBlocked: true },
  });
});

adminRouter.patch('/students/:id/unblock', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const studentId = String(req.params.id);
  const user = repository.getUserById(studentId);
  if (!user) {
    return res.status(404).json({ success: false, error: 'O‘quvchi hisobi topilmadi.' });
  }
  user.isBlocked = false;
  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'UNBLOCK_STUDENT',
    targetType: 'STUDENT',
    targetId: user.id,
    details: { username: user.username || user.email },
  });
  return res.json({
    success: true,
    message: 'O‘quvchi hisobi blokdan chiqarildi.',
    data: { id: user.id, isBlocked: false },
  });
});

// ---------------------------------------------------------------------------
// 3. FINANCE & SUBSCRIPTION MONITORING (Section 7)
// ---------------------------------------------------------------------------
function buildFinanceSummaryPayload(req: Request) {
  repository.expireElapsedTariffs();

  const rawRange = String(req.query.range || 'all').toLowerCase();
  const range: 'today' | '7d' | '30d' | 'month' | 'all' | 'custom' =
    rawRange === 'today' || rawRange === '7d' || rawRange === '30d' || rawRange === 'month' || rawRange === 'custom'
      ? (rawRange as any)
      : 'all';
  const rawGran = String(req.query.granularity || 'daily').toLowerCase();
  const granularity: 'daily' | 'weekly' | 'monthly' =
    rawGran === 'weekly' || rawGran === 'monthly' ? (rawGran as any) : 'daily';
  const customFrom = req.query.from ? String(req.query.from) : undefined;
  const customTo = req.query.to ? String(req.query.to) : undefined;

  const users = repository.getAllUsers();
  const proSubscribers = users.filter((u) => repository.isUserPro(u) && !repository.isUserMax(u)).length;
  const maxSubscribers = users.filter((u) => repository.isUserMax(u)).length;
  const transactions = paymentDataStore.getAllTransactions();
  const successfulTx = transactions.filter(
    (t) => t.status === 'SUCCESS' && t.source !== 'gift' && t.paymentMethod !== 'GIFT' && t.amountUzs > 0
  );
  const failedTx = transactions.filter((t) => t.status === 'FAILED');

  const bonuses = bonusStore.getAllRecords();
  const adminGrantedPlans = bonuses.filter(
    (b) => (b.proDaysGranted && b.proDaysGranted > 0) || (b.maxDaysGranted && b.maxDaysGranted > 0)
  );
  const adminGrantedCoinsTotal = bonuses.reduce((sum, b) => sum + (b.coinsGranted || 0), 0);

  const summary = paymentDataStore.getFinanceSummary(
    { range, granularity, customFrom, customTo },
    users,
    (u) => repository.getUserPlan(u),
    adminGrantedPlans.length
  );
  const ownerCard = paymentDataStore.getOwnerCard();
  const payouts = paymentDataStore.getAllPayouts();
  const usageStats = bonusStore.getUsageWindowStats();
  const cfg = platformConfigStore.getSettings();

  const verifiedRevenueUzs = summary.totalRevenueUzs;
  const totalFeesUzs = summary.totalFeesUzs;
  const netProceedsUzs = summary.netRevenueUzs;
  const avgCheckUzs = summary.totalSalesCount > 0 ? Math.round(verifiedRevenueUzs / summary.totalSalesCount) : 0;

  return {
    ...summary,
    verifiedRevenueUzs,
    totalFeesUzs,
    netProceedsUzs,
    avgCheckUzs,
    commissionPercent: cfg.paymentCommissionPercent,
    proSubscribers,
    maxSubscribers,
    totalSubscribers: proSubscribers + maxSubscribers,
    successfulTransactionsCount: successfulTx.length,
    failedTransactionsCount: failedTx.length,
    ownerMaskedCard: ownerCard.maskedCard,
    ownerCard,
    payouts,
    nextPayoutDate: ownerCard.nextPayoutDate,
    pendingPayoutUzs: payouts
      .filter((p) => p.status === 'SCHEDULED' || p.status === 'PROCESSING')
      .reduce((s, p) => s + p.netPayoutUzs, 0),
    proPriceMonthlyUzs: 29000,
    maxPriceMonthlyUzs: 56000,
    planPriceUzs: 29000,
    bonusLimits: {
      dailyCoinLimit: cfg.bonusDailyLimitCoins,
      monthlyCoinLimit: cfg.bonusMonthlyLimitCoins,
      maxDaysLimit: cfg.bonusMaxDaysLimit,
      dailyCoinsUsed: usageStats.dailyCoins,
      monthlyCoinsUsed: usageStats.monthlyCoins,
    },
    adminGranted: {
      label: 'Admin tomonidan berilgan',
      plansCount: summary.giftPlansCount,
      totalCoinsGranted: adminGrantedCoinsTotal,
      recentBonusesCount: bonuses.length,
    },
  };
}

adminRouter.get('/finance/overview', adminAuth, (req: Request, res: Response) => {
  return res.json({ success: true, data: buildFinanceSummaryPayload(req) });
});

adminRouter.get('/finance/summary', adminAuth, (req: Request, res: Response) => {
  return res.json({ success: true, data: buildFinanceSummaryPayload(req) });
});

adminRouter.get('/finance/billing', adminAuth, async (req: Request, res: Response) => {
  if (!isDatabaseHealthy()) {
    return res.status(503).json({ success: false, error: 'Billing database is unavailable.' });
  }
  const provider = String(req.query.provider || '').toUpperCase();
  const status = String(req.query.status || '').toUpperCase();
  const discount = String(req.query.discount || '').toLowerCase();
  const tier = String(req.query.tier || '').toUpperCase();
  const search = String(req.query.search || '').trim().slice(0, 100);
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  const offset = Math.min(100000, Math.max(0, Number(req.query.offset) || 0));
  const where: Prisma.PaymentTransactionWhereInput = {};
  if (provider === 'CLICK' || provider === 'PAYME') where.provider = provider;
  if (status && status !== 'ALL') where.status = status;
  if (discount === 'discounted') where.discountAmountUzs = { gt: 0 };
  if (discount === 'regular') where.discountAmountUzs = 0;
  if (tier === 'PRO' || tier === 'MAX') where.plan = { is: { tier } };
  if (search) {
    where.OR = [
      { providerTransactionId: { contains: search, mode: 'insensitive' } },
      { id: { contains: search, mode: 'insensitive' } },
      {
        user: {
          is: {
            OR: [
              { username: { contains: search, mode: 'insensitive' } },
              { id: { contains: search, mode: 'insensitive' } },
            ],
          },
        },
      },
    ];
  }
  const googlePlayWhere: Prisma.GooglePlayPurchaseWhereInput = {};
  if (tier === 'PRO' || tier === 'MAX') googlePlayWhere.plan = { is: { tier } };
  if (status.startsWith('SUBSCRIPTION_STATE_')) {
    googlePlayWhere.subscriptionState = status;
  }
  if (discount === 'discounted') {
    googlePlayWhere.intents = { some: { discountAmountUzs: { gt: 0 } } };
  }
  if (discount === 'regular') {
    googlePlayWhere.intents = { some: { discountAmountUzs: 0 } };
  }
  if (search) {
    googlePlayWhere.OR = [
      { latestOrderId: { contains: search, mode: 'insensitive' } },
      { productId: { contains: search, mode: 'insensitive' } },
      {
        user: {
          is: {
            OR: [
              { username: { contains: search, mode: 'insensitive' } },
              { id: { contains: search, mode: 'insensitive' } },
            ],
          },
        },
      },
    ];
  }
  const completed: Prisma.PaymentTransactionWhereInput = { status: 'COMPLETED' };
  const now = new Date();
  const todayStart = new Date(now);
  todayStart.setUTCHours(0, 0, 0, 0);
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const yearStart = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
  const canReadGooglePlayBilling = config.playBillingEnabled;
  const [
    revenue,
    todayRevenue,
    monthRevenue,
    yearRevenue,
    transactionCount,
    providerGroups,
    discountedRevenue,
    regularRevenue,
    activeDiscounts,
    expiredDiscounts,
    usedDiscounts,
    activeProUsers,
    activeMaxUsers,
    transactions,
    googlePlayPurchases,
    googlePlayPurchaseCount,
    activeGooglePlayPurchases,
  ] = await Promise.all([
    prisma.paymentTransaction.aggregate({
      where: completed,
      _sum: { amountUzs: true },
      _count: { id: true },
    }),
    prisma.paymentTransaction.aggregate({
      where: { ...completed, createdAt: { gte: todayStart } },
      _sum: { amountUzs: true },
      _count: { id: true },
    }),
    prisma.paymentTransaction.aggregate({
      where: { ...completed, createdAt: { gte: monthStart } },
      _sum: { amountUzs: true },
      _count: { id: true },
    }),
    prisma.paymentTransaction.aggregate({
      where: { ...completed, createdAt: { gte: yearStart } },
      _sum: { amountUzs: true },
      _count: { id: true },
    }),
    prisma.paymentTransaction.count({ where }),
    prisma.paymentTransaction.groupBy({
      by: ['provider'],
      where: completed,
      _sum: { amountUzs: true },
      _count: { id: true },
    }),
    prisma.paymentTransaction.aggregate({
      where: { ...completed, discountAmountUzs: { gt: 0 } },
      _sum: { amountUzs: true },
      _count: { id: true },
    }),
    prisma.paymentTransaction.aggregate({
      where: { ...completed, discountAmountUzs: 0 },
      _sum: { amountUzs: true },
      _count: { id: true },
    }),
    prisma.userDiscount.count({
      where: { discountEligible: true, discountExpiresAt: { gt: now } },
    }),
    prisma.userDiscount.count({
      where: { discountEligible: true, discountExpiresAt: { lte: now } },
    }),
    prisma.paymentTransaction.findMany({
      where: { status: 'COMPLETED', discountAmountUzs: { gt: 0 } },
      distinct: ['userId'],
      select: { userId: true },
    }),
    prisma.user.count({
      where: {
        isActive: true,
        plan: 'PRO',
        OR: [{ planExpiresAt: null }, { planExpiresAt: { gt: now } }],
      },
    }),
    prisma.user.count({
      where: {
        isActive: true,
        plan: 'MAX',
        OR: [{ planExpiresAt: null }, { planExpiresAt: { gt: now } }],
      },
    }),
    prisma.paymentTransaction.findMany({
      where,
      include: {
        user: { select: { id: true, username: true } },
        plan: { select: { tier: true, billingCycle: true } },
        quote: { select: { checkoutUrl: true, discountExpiresAt: true } },
        events: { select: { method: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
      },
      orderBy: { createdAt: 'desc' },
      skip: offset,
      take: limit,
    }),
    canReadGooglePlayBilling ? prisma.googlePlayPurchase.findMany({
      where: googlePlayWhere,
      include: {
        user: { select: { id: true, username: true } },
        plan: { select: { tier: true, billingCycle: true } },
        intents: {
          select: {
            basePriceUzs: true,
            discountPercent: true,
            discountAmountUzs: true,
            finalPriceUzs: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
        events: {
          select: { eventType: true, createdAt: true, processedAt: true },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
      skip: offset,
    }) : Promise.resolve([]),
    canReadGooglePlayBilling
      ? prisma.googlePlayPurchase.count({ where: googlePlayWhere })
      : Promise.resolve(0),
    canReadGooglePlayBilling ? prisma.googlePlayPurchase.count({
      where: {
        subscriptionState: {
          in: [
            'SUBSCRIPTION_STATE_ACTIVE',
            'SUBSCRIPTION_STATE_IN_GRACE_PERIOD',
            'SUBSCRIPTION_STATE_CANCELED',
          ],
        },
        expiresAt: { gt: now },
      },
    }) : Promise.resolve(0),
  ]);
  return res.json({
    success: true,
    data: {
      summary: {
        revenueUzs: revenue._sum.amountUzs || 0,
        completedTransactions: revenue._count.id,
        matchingTransactions: transactionCount,
        revenueByPeriod: {
          today: {
            revenueUzs: todayRevenue._sum.amountUzs || 0,
            transactionCount: todayRevenue._count.id,
          },
          month: {
            revenueUzs: monthRevenue._sum.amountUzs || 0,
            transactionCount: monthRevenue._count.id,
          },
          year: {
            revenueUzs: yearRevenue._sum.amountUzs || 0,
            transactionCount: yearRevenue._count.id,
          },
          total: {
            revenueUzs: revenue._sum.amountUzs || 0,
            transactionCount: revenue._count.id,
          },
        },
        activeSubscribers: { pro: activeProUsers, max: activeMaxUsers },
        byProvider: providerGroups.map((group) => ({
          provider: group.provider,
          revenueUzs: group._sum.amountUzs || 0,
          transactionCount: group._count.id,
        })),
        discounted: {
          revenueUzs: discountedRevenue._sum.amountUzs || 0,
          transactionCount: discountedRevenue._count.id,
        },
        regular: {
          revenueUzs: regularRevenue._sum.amountUzs || 0,
          transactionCount: regularRevenue._count.id,
        },
      },
      discounts: {
        active: activeDiscounts,
        expired: expiredDiscounts,
        used: usedDiscounts.length,
      },
      transactions: transactions.map((transaction) => ({
        id: transaction.id,
        userId: transaction.userId,
        username: transaction.user.username,
        provider: transaction.provider,
        providerTransactionId: transaction.providerTransactionId,
        plan: transaction.plan.tier,
        billingCycle: transaction.plan.billingCycle,
        status: transaction.status,
        amountUzs: transaction.amountUzs,
        baseAmountUzs: transaction.baseAmountUzs,
        ordinaryPriceUzs: transaction.baseAmountUzs,
        discountPercent: transaction.discountPercent,
        discountAmountUzs: transaction.discountAmountUzs,
        currency: transaction.currency,
        createdAt: transaction.createdAt,
        paidAt: transaction.paidAt,
        expiresAt: transaction.expiresAt,
        subscriptionExpiresAt: transaction.expiresAt,
        checkoutUrl: transaction.quote?.checkoutUrl,
        discountExpiresAt: transaction.quote?.discountExpiresAt,
        events: transaction.events,
      })),
      googlePlay: {
        cashRevenueIncluded: false,
        verifiedPurchaseCount: googlePlayPurchaseCount,
        activePurchaseCount: activeGooglePlayPurchases,
        purchases: googlePlayPurchases.map((purchase) => ({
          id: purchase.id,
          userId: purchase.userId,
          username: purchase.user.username,
          plan: purchase.plan.tier,
          billingCycle: purchase.plan.billingCycle,
          productId: purchase.productId,
          latestOrderId: purchase.latestOrderId,
          state: purchase.subscriptionState,
          acknowledgementState: purchase.acknowledgementState,
          startedAt: purchase.startedAt,
          expiresAt: purchase.expiresAt,
          lastVerifiedAt: purchase.lastVerifiedAt,
          testPurchase: purchase.testPurchase,
          quote: purchase.intents[0] || null,
          latestEvent: purchase.events[0] || null,
        })),
      },
      pagination: { offset, limit, total: transactionCount },
    },
  });
});

adminRouter.get('/finance/subscriptions', adminAuth, (req: Request, res: Response) => {
  repository.expireElapsedTariffs();
  const tierFilter = String(req.query.tier || 'ALL').toUpperCase();
  const sourceFilter = String(req.query.source || 'ALL').toLowerCase();
  const search = String(req.query.search || '').trim().toLowerCase();
  const nowMs = Date.now();

  const users = repository.getAllUsers();
  const userMap = new Map<string, any>();
  const activeSubscriptions: Array<Record<string, any>> = [];

  for (const u of users) {
    userMap.set(u.id, u);
    const plan = repository.getUserPlan(u);
    if (plan !== 'PRO' && plan !== 'MAX') continue;

    const activeRecord = repository.getActiveTariffRecord(u.id);
    const expStr = activeRecord?.expiresAt || u.planExpiresAt || u.subscription?.proExpiresAt || null;
    const expMs = expStr ? new Date(expStr).getTime() : 0;
    const msLeft = expMs > nowMs ? expMs - nowMs : 0;
    const daysRemaining = Math.max(0, Math.ceil(msLeft / 86400000));
    const hoursRemaining = Math.max(0, Math.ceil(msLeft / 3600000));
    const rawSource = activeRecord?.source || 'PAYMENT';
    const source: 'paid' | 'gift' =
      rawSource === 'GIFT' || rawSource === 'ADMIN' || rawSource === 'BONUS' ? 'gift' : 'paid';
    const period =
      activeRecord?.period ||
      ((u.subscription?.planName || '').toUpperCase().includes('YILLIK') ? 'YEARLY' : 'MONTHLY');

    if (tierFilter !== 'ALL' && plan !== tierFilter) continue;
    if (sourceFilter !== 'all' && sourceFilter !== source) continue;
    if (search) {
      const hay = `${u.displayName || ''} ${u.username || ''} ${u.email || ''}`.toLowerCase();
      if (!hay.includes(search)) continue;
    }

    activeSubscriptions.push({
      userId: u.id,
      displayName: u.displayName || u.username || 'Foydalanuvchi',
      username: u.username || '—',
      email: u.email || '',
      avatarUrl: u.avatarUrl || '',
      plan,
      period,
      source,
      activatedAt: activeRecord?.activatedAt || u.subscription?.proStartedAt || u.createdAt,
      expiresAt: expStr,
      daysRemaining,
      hoursRemaining,
    });
  }

  activeSubscriptions.sort((a, b) => {
    const ta = a.expiresAt ? new Date(a.expiresAt).getTime() : Number.MAX_SAFE_INTEGER;
    const tb = b.expiresAt ? new Date(b.expiresAt).getTime() : Number.MAX_SAFE_INTEGER;
    return ta - tb;
  });

  // Collect recent tariff history entries across users (including CANCELED, EXPIRED, REPLACED)
  const historyRows: Array<Record<string, any>> = [];
  for (const u of users) {
    const hist = repository.getUserTariffHistory(u.id);
    for (const r of hist) {
      const src: 'paid' | 'gift' =
        r.source === 'GIFT' || r.source === 'ADMIN' || r.source === 'BONUS' ? 'gift' : 'paid';
      historyRows.push({
        id: r.id,
        userId: u.id,
        displayName: u.displayName || u.username || 'Foydalanuvchi',
        username: u.username || '—',
        plan: r.plan,
        period: r.period,
        status: r.status,
        source: src,
        activatedAt: r.activatedAt,
        expiresAt: r.expiresAt,
        reason: r.reason || null,
      });
    }
  }
  historyRows.sort(
    (a, b) => new Date(b.activatedAt).getTime() - new Date(a.activatedAt).getTime()
  );

  return res.json({
    success: true,
    data: {
      subscriptions: activeSubscriptions,
      totalActive: activeSubscriptions.length,
      proActiveCount: activeSubscriptions.filter((s) => s.plan === 'PRO').length,
      maxActiveCount: activeSubscriptions.filter((s) => s.plan === 'MAX').length,
      history: historyRows.slice(0, 40),
    },
  });
});

adminRouter.post('/finance/subscriptions/:userId/cancel', adminAuth, async (req: AuthenticatedAdminRequest, res: Response) => {
  const userId = String(req.params.userId || '');
  const user = await repository.ensureUserLoaded(userId);
  if (!user) return res.status(404).json({ success: false, error: 'Foydalanuvchi topilmadi.' });

  const reason = (req.body?.reason || '').toString().trim() || 'Moliya bo‘limidan admin bekor qildi';
  const adminId = req.adminUser?.id || 'admin';
  const adminUsername = req.adminUser?.username || 'admin';

  try {
    const revoked = await revokeUserSubscriptionAndNotify({ user, reason, adminId, adminUsername });
    return res.json({
      success: true,
      message: 'Obuna bekor qilindi va tarixga yozildi.',
      data: {
        userId: user.id,
        previousPlan: revoked.previousPlan,
        plan: 'FREE',
        cancelledAt: revoked.cancelledAt,
        history: repository.getUserTariffHistory(user.id),
      },
    });
  } catch (err: any) {
    return res.status(400).json({
      success: false,
      error: err?.message || 'Foydalanuvchida faol Pro yoki Max tarifi yo‘q.',
    });
  }
});

// Real-Time PRO & MAX Revenue Analytics Endpoints
adminRouter.get('/revenue/overview', adminAuth, (req: Request, res: Response) => {
  const rawRange = ((req.query.range || 'all') as string).toLowerCase();
  const range: 'today' | '7d' | '30d' | 'month' | 'all' | 'custom' =
    rawRange === 'today' || rawRange === '7d' || rawRange === '30d' || rawRange === 'month' || rawRange === 'custom'
      ? (rawRange as any)
      : 'all';
  const customFrom = req.query.from ? String(req.query.from) : undefined;
  const customTo = req.query.to ? String(req.query.to) : undefined;
  const users = repository.getAllUsers();
  const overview = paymentDataStore.getRevenueOverview(range, users, (u) => repository.getUserPlan(u), customFrom, customTo);
  return res.json({
    success: true,
    data: {
      ...overview,
      ownerCard: paymentDataStore.getOwnerCard(),
      payouts: paymentDataStore.getAllPayouts(),
    },
  });
});

adminRouter.post('/revenue/transactions', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const {
    userId,
    transactionId,
    planTier,
    billingCycle,
    amountUzs,
    paymentMethod,
    status,
    maskedCard,
  } = req.body || {};

  if (!userId || amountUzs === undefined) {
    return res.status(400).json({ success: false, error: 'userId va amountUzs majburiy.' });
  }
  const user = repository.getUserById(userId);
  if (!user) {
    return res.status(404).json({ success: false, error: 'Foydalanuvchi topilmadi.' });
  }

  const tier: 'PRO' | 'MAX' = String(planTier || 'PRO').toUpperCase() === 'MAX' ? 'MAX' : 'PRO';
  const cycle: 'MONTHLY' | 'YEARLY' = String(billingCycle || 'MONTHLY').toUpperCase() === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
  const txStatus = (String(status || 'SUCCESS').toUpperCase() as any);
  const method = (String(paymentMethod || 'CLICK').toUpperCase() as any);
  const txKey = transactionId ? String(transactionId) : `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  const tx = paymentDataStore.recordTransaction({
    orderId: `ord_adm_${Date.now()}`,
    transactionId: txKey,
    userId: user.id,
    planTier: tier,
    billingCycle: cycle,
    amountUzs: Math.round(Number(amountUzs) || 0),
    feeUzs: -1,
    netAmountUzs: 0,
    status: txStatus === 'CONFIRMED' ? 'SUCCESS' : txStatus,
    paymentMethod: method,
    maskedCard: maskedCard || 'Click / Karta',
    settled: txStatus === 'SUCCESS' || txStatus === 'CONFIRMED',
  });

  if ((tx.status === 'SUCCESS') && method !== 'GIFT' && tx.amountUzs > 0) {
    try {
      repository.applyTariff(user.id, tier, cycle, {
        provider: method,
        orderId: tx.transactionId || tx.id,
        source: 'PAYMENT',
      });
    } catch (_) { }
  }

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'admin',
    action: 'RECORD_PAYMENT_TRANSACTION',
    targetType: 'PAYMENT',
    targetId: tx.transactionId || tx.id,
    details: { planTier: tier, amountUzs: tx.amountUzs, status: tx.status },
  });

  return res.json({ success: true, data: tx });
});

adminRouter.post('/revenue/transactions/:txId/status', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const txId = String(req.params.txId || '');
  const nextStatus = String(req.body?.status || '').toUpperCase();
  const allowed = ['SUCCESS', 'CONFIRMED', 'PENDING', 'FAILED', 'REVERSED', 'REFUNDED', 'CANCELED'];
  if (!allowed.includes(nextStatus)) {
    return res.status(400).json({ success: false, error: 'Noto‘g‘ri tranzaksiya holati.' });
  }
  const normalizedStatus = (nextStatus === 'CONFIRMED' ? 'SUCCESS' : nextStatus) as any;
  const updated = paymentDataStore.updateTransactionStatus(txId, normalizedStatus);
  if (!updated) {
    return res.status(404).json({ success: false, error: 'Tranzaksiya topilmadi.' });
  }
  return res.json({ success: true, data: updated });
});

adminRouter.get('/revenue/export.csv', adminAuth, (req: Request, res: Response) => {
  const rawRange = ((req.query.range || 'all') as string).toLowerCase();
  const range: 'today' | '7d' | '30d' | 'month' | 'all' | 'custom' =
    rawRange === 'today' || rawRange === '7d' || rawRange === '30d' || rawRange === 'month' || rawRange === 'custom'
      ? (rawRange as any)
      : 'all';
  const customFrom = req.query.from ? String(req.query.from) : undefined;
  const customTo = req.query.to ? String(req.query.to) : undefined;
  const users = repository.getAllUsers();
  const overview = paymentDataStore.getRevenueOverview(range, users, (u) => repository.getUserPlan(u), customFrom, customTo);

  const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const header = [
    'Tranzaksiya ID',
    'Foydalanuvchi',
    'Username',
    'Tarif',
    'Davr',
    'Summa (UZS)',
    'Komissiya (UZS)',
    'Sof tushum (UZS)',
    'To‘lov usuli',
    'Sana',
    'Tugash sanasi',
    'Holat',
  ].join(',');

  const rows = overview.transactions.map((t) =>
    [
      esc(t.transactionId),
      esc(t.displayName),
      esc(`@${t.username}`),
      esc(t.planTier),
      esc(t.billingCycle),
      t.amountUzs,
      t.feeUzs,
      t.netAmountUzs,
      esc(t.method),
      esc(t.purchasedAt),
      esc(t.expiresAt || ''),
      esc(t.status),
    ].join(',')
  );

  const dateTag = new Date(Date.now() + 5 * 3600000).toISOString().split('T')[0];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="mathcity-moliya-${dateTag}.csv"`);
  return res.send(`\uFEFF${header}\n${rows.join('\n')}`);
});

function buildEnrichedTransactions(req: Request) {
  const allTx = paymentDataStore.getAllTransactions();
  const users = repository.getAllUsers();
  const userMap = new Map<string, any>();
  for (const u of users) userMap.set(u.id, u);

  const range = String(req.query.range || 'all').toLowerCase();
  const customFrom = req.query.from ? String(req.query.from) : '';
  const customTo = req.query.to ? String(req.query.to) : '';
  const tier = String(req.query.tier || 'ALL').toUpperCase();
  const method = String(req.query.method || 'ALL').toUpperCase();
  const status = String(req.query.status || 'ALL').toUpperCase();
  const search = String(req.query.search || '').trim().toLowerCase();

  const nowMs = Date.now();
  const tNow = new Date(nowMs + 5 * 3600000);
  const todayStart = Date.UTC(tNow.getUTCFullYear(), tNow.getUTCMonth(), tNow.getUTCDate()) - 5 * 3600000;
  let fromMs = 0;
  let toMs = Number.MAX_SAFE_INTEGER;
  if (range === 'today') fromMs = todayStart;
  else if (range === '7d') fromMs = nowMs - 7 * 86400000;
  else if (range === '30d') fromMs = nowMs - 30 * 86400000;
  else if (range === 'month') fromMs = Date.UTC(tNow.getUTCFullYear(), tNow.getUTCMonth(), 1) - 5 * 3600000;
  else if (range === 'custom') {
    if (customFrom) {
      const f = Date.parse(`${customFrom}T00:00:00+05:00`);
      if (!Number.isNaN(f)) fromMs = f;
    }
    if (customTo) {
      const t = Date.parse(`${customTo}T23:59:59+05:00`);
      if (!Number.isNaN(t)) toMs = t;
    }
  }

  let rows = allTx.map((t) => {
    const u = userMap.get(t.userId);
    const isGift = t.source === 'gift' || t.paymentMethod === 'GIFT' || t.status === 'GIFT';
    const pDays = t.periodDays || t.days || (t.billingCycle === 'YEARLY' ? 365 : 30);
    const periodLabel = isGift
      ? `Sovg‘a (${pDays} kun)`
      : pDays >= 360 || t.billingCycle === 'YEARLY'
        ? '1 yil'
        : `${pDays} kun`;
    return {
      ...t,
      source: isGift ? ('gift' as const) : ('paid' as const),
      periodDays: pDays,
      periodLabel,
      expiresAt: t.expiresAt || u?.planExpiresAt || u?.subscription?.proExpiresAt || null,
      displayName: u?.displayName || u?.username || 'Foydalanuvchi',
      username: u?.username || '—',
      avatarUrl: u?.avatarUrl || '',
      userPlan: u ? repository.getUserPlan(u) : 'FREE',
    };
  });

  rows = rows.filter((r) => {
    const ms = new Date(r.paidAt || r.createdAt).getTime();
    if (fromMs > 0 && ms < fromMs) return false;
    if (toMs < Number.MAX_SAFE_INTEGER && ms > toMs) return false;
    if (tier !== 'ALL' && (r.planTier || 'PRO') !== tier) return false;
    if (method !== 'ALL') {
      const m = String(r.paymentMethod || '').toUpperCase();
      if (method === 'GIFT') {
        if (r.source !== 'gift' && m !== 'GIFT') return false;
      } else if (method === 'CLICK') {
        if (!m.includes('CLICK')) return false;
      } else if (m !== method) {
        return false;
      }
    }
    if (status !== 'ALL') {
      const s = String(r.status || '').toUpperCase();
      if (status === 'CONFIRMED' || status === 'SUCCESS') {
        if (s !== 'SUCCESS' && s !== 'CONFIRMED') return false;
      } else if (status === 'CANCEL_GROUP') {
        if (s !== 'CANCELED' && s !== 'REFUNDED' && s !== 'REVERSED' && s !== 'FAILED') return false;
      } else if (s !== status) {
        return false;
      }
    }
    if (search) {
      const hay = `${r.transactionId || r.id} ${r.orderId} ${r.displayName} ${r.username} ${r.maskedCard || ''}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const sortBy = String(req.query.sortBy || 'createdAt');
  const sortDir = String(req.query.sortDir || 'desc').toLowerCase() === 'asc' ? 1 : -1;
  rows.sort((a: any, b: any) => {
    if (sortBy === 'amountUzs' || sortBy === 'netAmountUzs') {
      return ((a[sortBy] || 0) - (b[sortBy] || 0)) * sortDir;
    }
    const ta = new Date(a.paidAt || a.createdAt).getTime();
    const tb = new Date(b.paidAt || b.createdAt).getTime();
    return (ta - tb) * sortDir;
  });

  return rows;
}

adminRouter.get('/finance/transactions', adminAuth, (req: Request, res: Response) => {
  const rows = buildEnrichedTransactions(req);
  const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
  const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || '20'), 10) || 20));
  const start = (page - 1) * limit;
  const paged = rows.slice(start, start + limit);

  return res.json({
    success: true,
    data: {
      transactions: paged,
      total: rows.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(rows.length / limit)),
      ownerCard: paymentDataStore.getOwnerCard(),
      payouts: paymentDataStore.getAllPayouts(),
      payoutDestination: paymentDataStore.getOwnerCard().maskedCard,
    },
  });
});

adminRouter.get('/finance/transactions/export', adminAuth, (req: Request, res: Response) => {
  const rows = buildEnrichedTransactions(req);
  const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const header = [
    'ID',
    'Foydalanuvchi',
    'Username',
    'Tarif',
    'Davr',
    'Summa (UZS)',
    'Komissiya (UZS)',
    'Sof tushum (UZS)',
    'Usul',
    'Karta',
    'Holat',
    'Sana',
  ].join(',');
  const lines = rows.map((r) =>
    [
      esc(r.transactionId || r.id),
      esc(r.displayName),
      esc(`@${r.username}`),
      esc(r.planTier || 'PRO'),
      esc(r.billingCycle || 'MONTHLY'),
      r.amountUzs,
      r.feeUzs,
      r.netAmountUzs,
      esc(r.paymentMethod),
      esc(r.maskedCard || '—'),
      esc(r.status),
      esc(r.paidAt || r.createdAt),
    ].join(',')
  );
  const dateTag = new Date(Date.now() + 5 * 3600000).toISOString().split('T')[0];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="mathcity-tranzaksiyalar-${dateTag}.csv"`);
  return res.send(`\uFEFF${header}\n${lines.join('\n')}`);
});

adminRouter.get('/finance/transactions/:id', adminAuth, (req: Request, res: Response) => {
  const txId = String(req.params.id || '');
  const tx = paymentDataStore.getTransactionById(txId);
  if (!tx) {
    return res.status(404).json({ success: false, error: 'Tranzaksiya topilmadi.' });
  }
  const user = repository.getUserById(tx.userId);
  const userHistory = paymentDataStore.getUserTransactions(tx.userId);
  const auditTrail = paymentDataStore
    .getAuditLogs(100)
    .filter((a) => a.clickTransId === tx.clickTransId || a.orderId === tx.orderId || a.details?.transactionId === tx.transactionId);

  return res.json({
    success: true,
    data: {
      transaction: {
        ...tx,
        displayName: user?.displayName || user?.username || 'Foydalanuvchi',
        username: user?.username || '—',
        avatarUrl: user?.avatarUrl || '',
        email: user?.email || '',
        userPlan: user ? repository.getUserPlan(user) : 'FREE',
        planExpiresAt: user?.planExpiresAt || user?.subscription?.proExpiresAt || null,
      },
      userHistory,
      auditTrail,
    },
  });
});

adminRouter.post('/finance/transactions/:id/refund', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const txId = String(req.params.id || '');
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 3) {
    return res.status(400).json({ success: false, error: 'To‘lovni qaytarish sababi kamida 3 ta belgi bo‘lishi shart.' });
  }
  const adminName = adminStore.getAdmin().name || req.adminUser?.username || 'MathCity Admin';
  const result = paymentDataStore.refundTransaction(txId, reason, adminName);
  if (!result.success) {
    return res.status(400).json({ success: false, error: result.error || 'Refund amalga oshmadi.' });
  }

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin-01',
    adminUsername: req.adminUser?.username || 'system',
    action: 'REFUND_PAYMENT_TRANSACTION',
    targetType: 'PAYMENT',
    targetId: txId,
    details: { reason, refundedBy: adminName, amountUzs: result.transaction?.amountUzs },
  });

  return res.json({
    success: true,
    message: 'To‘lov muvaffaqiyatli qaytarildi (REFUNDED) va audit logga yozildi.',
    data: result.transaction,
  });
});

adminRouter.get('/finance/owner-card', adminAuth, (_req: Request, res: Response) => {
  return res.json({
    success: true,
    data: {
      ownerCard: paymentDataStore.getOwnerCard(),
      payouts: paymentDataStore.getAllPayouts(),
    },
  });
});

adminRouter.put('/finance/owner-card', adminAuth, async (req: AuthenticatedAdminRequest, res: Response) => {
  const { cardNumber, holderName, brand, adminPassword } = req.body || {};
  if (!adminPassword || !String(adminPassword).trim()) {
    return res.status(400).json({ success: false, error: 'Xavfsizlik uchun administrator parolini kiriting.' });
  }

  const admin = adminStore.getAdmin();
  const authCheck = adminStore.verifyCredentials(admin.username, String(adminPassword));
  if (!authCheck.success) {
    return res.status(403).json({ success: false, error: 'Administrator paroli noto‘g‘ri!' });
  }

  const adminName = admin.name || req.adminUser?.username || 'system';
  const updated = await paymentDataStore.updateOwnerCard({
    rawCardNumber: String(cardNumber || ''),
    holderName: String(holderName || ''),
    brand: brand ? String(brand).toUpperCase() as any : undefined,
    updatedBy: adminName,
  });

  if (!updated.success) {
    return res.status(400).json({ success: false, error: updated.error });
  }

  adminStore.logAction({
    adminId: req.adminUser?.id || admin.id,
    adminUsername: req.adminUser?.username || admin.username,
    action: 'UPDATE_OWNER_CARD',
    targetType: 'FINANCE_SECURITY',
    details: {
      maskedCard: updated.card?.maskedCard,
      brand: updated.card?.brand,
      holderName: updated.card?.holderName,
    },
  });

  return res.json({
    success: true,
    message: 'Eganing kartasi xavfsiz maskalangan holda yangilandi.',
    data: updated.card,
  });
});

adminRouter.get('/payments/transactions', adminAuth, (req: Request, res: Response) => {
  const transactions = buildEnrichedTransactions(req);
  const ownerCard = paymentDataStore.getOwnerCard();
  return res.json({
    success: true,
    data: {
      transactions,
      payoutDestination: ownerCard.maskedCard,
      ownerCard,
      payouts: paymentDataStore.getAllPayouts(),
    },
  });
});

adminRouter.get('/subscriptions', adminAuth, (req: Request, res: Response) => {
  const users = repository.getAllUsers();
  const proUsers = users
    .filter((u) => u.subscription.status === 'PRO_ACTIVE' || u.subscription.status === 'FREE_TRIAL_ACTIVE')
    .map((u) => ({
      userId: u.id,
      displayName: u.displayName,
      planName: u.subscription.planName,
      status: u.subscription.status,
      proStartedAt: u.subscription.proStartedAt,
      proExpiresAt: u.subscription.proExpiresAt,
      trialExpiresAt: u.subscription.trialExpiresAt,
      monthlyUzs: u.subscription.priceMonthlyUzs,
    }));

  return res.json({
    success: true,
    data: proUsers,
  });
});

// ---------------------------------------------------------------------------
// 4. QUESTIONS MANAGEMENT (Sections 2, 3 & 4)
// Clean Zero State initial: Jami savollar: 0, Kids: 0, O‘smirlar: 0
// Strict separation between Kids and Teens question banks
// ---------------------------------------------------------------------------
adminRouter.get('/questions', adminAuth, (req: Request, res: Response) => {
  const audience = req.query.audience as 'KIDS' | undefined;
  const grade = req.query.grade ? parseInt(req.query.grade as string, 10) : undefined;
  const status = req.query.status as string | undefined;
  const search = req.query.search ? (req.query.search as string).toLowerCase().trim() : '';
  const includeExercises = req.query.includeExercises === 'true' || req.query.source === 'exercises' || req.query.source === 'all';

  let list = getAllAdminQuestions({ audience, grade, status });

  if (includeExercises) {
    const fileExercises = loadAllExercises().map((ex) => {
      const qGrade = ex.level === 1 ? 1 : (ex.level === 2 ? 3 : 5);
      return {
        id: `ex-${ex.id}`,
        grade: qGrade,
        topic: ex.topic || 'Matematika',
        difficulty: (ex.level === 1 ? 'EASY' : (ex.level === 2 ? 'MEDIUM' : 'HARD')) as 'EASY' | 'MEDIUM' | 'HARD',
        prompt: ex.question,
        type: 'MULTIPLE_CHOICE' as const,
        options: ex.options,
        correctAnswer: ex.answer,
        explanation: ex.explanation || '',
        hint: ex.hint || '',
        isPublished: true,
        status: 'PUBLISHED' as const,
        createdAt: '2026-11-20T00:00:00.000Z',
      };
    });

    let filteredEx = fileExercises;
    if (grade !== undefined && !isNaN(grade)) {
      filteredEx = filteredEx.filter((q) => q.grade === grade);
    }
    if (req.query.source === 'exercises') {
      list = filteredEx;
    } else {
      list = [...list, ...filteredEx];
    }
  }

  if (search) {
    list = list.filter(
      (q) =>
        q.prompt.toLowerCase().includes(search) ||
        q.topic.toLowerCase().includes(search) ||
        (q.subject && q.subject.toLowerCase().includes(search))
    );
  }

  const allActive = mathQuestionBank;
  const kidsCount = allActive.filter((q) => q.audience === 'KIDS').length;
  const teensCount = 0;

  return res.json({
    success: true,
    count: list.length,
    kidsCount,
    teensCount,
    data: list,
  });
});

adminRouter.post('/questions', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const {
    audience,
    grade,
    subject,
    topic,
    difficulty,
    type,
    prompt,
    formulaLatex,
    imageUrl,
    options,
    correctAnswer,
    explanation,
    hint,
    rewardCoins,
    rewardXP,
    status,
  } = req.body;

  if (!prompt || !topic || correctAnswer === undefined || !grade) {
    return res.status(400).json({
      success: false,
      error: 'Savol matni, mavzusi, sinfi va to‘g‘ri javobini kiritish majburiy.',
    });
  }

  const resolvedAudience: 'KIDS' = 'KIDS';

  const isPublished = status !== 'DRAFT';
  const newQuestion: QuestionBankItem = {
    id: `q-${resolvedAudience.toLowerCase()}-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    audience: resolvedAudience,
    grade: Number(grade),
    subject: subject || (resolvedAudience === 'KIDS' ? 'Matematika' : 'Algebra'),
    topic: topic.trim(),
    difficulty: difficulty || 'MEDIUM',
    type: type || 'MULTIPLE_CHOICE',
    prompt: prompt.trim(),
    formulaLatex: formulaLatex ? formulaLatex.trim() : undefined,
    imageUrl: imageUrl ? imageUrl.trim() : undefined,
    options: Array.isArray(options) ? options : [],
    correctAnswer: String(correctAnswer).trim(),
    explanation: explanation ? explanation.trim() : '',
    hint: hint ? hint.trim() : '',
    rewardCoins: rewardCoins ? Number(rewardCoins) : resolvedAudience === 'KIDS' ? 1 : 2,
    rewardXP: rewardXP ? Number(rewardXP) : 10,
    status: isPublished ? 'PUBLISHED' : 'DRAFT',
    isPublished,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  addQuestionToBank(newQuestion);

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'CREATE_QUESTION',
    targetType: 'QUESTION',
    targetId: newQuestion.id,
    details: { topic: newQuestion.topic, grade: newQuestion.grade, audience: newQuestion.audience },
  });

  return res.status(201).json({
    success: true,
    message: 'Yangi savol muvaffaqiyatli saqlandi.',
    data: newQuestion,
  });
});

adminRouter.get('/questions/:id', adminAuth, (req: Request, res: Response) => {
  const id = req.params.id as string;
  const question = findQuestionById(id);
  if (!question) {
    return res.status(404).json({ success: false, error: 'Savol topilmadi.' });
  }
  return res.json({ success: true, data: question });
});

adminRouter.put('/questions/:id', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const id = req.params.id as string;
  const updated = updateQuestionInBank(id, req.body);
  if (!updated) {
    return res.status(404).json({ success: false, error: 'Savol topilmadi.' });
  }

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'UPDATE_QUESTION',
    targetType: 'QUESTION',
    targetId: id,
  });

  return res.json({ success: true, message: 'Savol muvaffaqiyatli yangilandi.', data: updated });
});

adminRouter.patch('/questions/:id/publish', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const id = req.params.id as string;
  const updated = updateQuestionInBank(id, { isPublished: true, status: 'PUBLISHED' });
  if (!updated) {
    return res.status(404).json({ success: false, error: 'Savol topilmadi.' });
  }
  return res.json({ success: true, message: 'Savol muvaffaqiyatli nashr qilindi.', data: updated });
});

adminRouter.patch('/questions/:id/unpublish', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const id = req.params.id as string;
  const updated = updateQuestionInBank(id, { isPublished: false, status: 'DRAFT' });
  if (!updated) {
    return res.status(404).json({ success: false, error: 'Savol topilmadi.' });
  }
  return res.json({ success: true, message: 'Savol qoralamaga o‘tkazildi (nashrdan olindi).', data: updated });
});

adminRouter.delete('/questions/:id', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const id = req.params.id as string;
  const deleted = deleteQuestionFromBank(id);
  if (!deleted) {
    return res.status(404).json({ success: false, error: 'Savol topilmadi.' });
  }

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'DELETE_QUESTION',
    targetType: 'QUESTION',
    targetId: id,
  });

  return res.json({ success: true, message: 'Savol muvaffaqiyatli o‘chirildi.' });
});

// ---------------------------------------------------------------------------
// 4.5. BULK QUESTION IMPORT & TEMPLATE DOWNLOAD (CSV / Excel text import)
// Format: prompt, optionA, optionB, optionC, optionD, correctAnswer, difficulty, explanation, topic, grade
// ---------------------------------------------------------------------------
adminRouter.get('/questions/template.csv', adminAuth, (_req: Request, res: Response) => {
  const csvContent =
    'savol,variantA,variantB,variantC,variantD,togriJavob,qiyinlik,tushuntirish,mavzu,sinf\n' +
    '"2x + 6 = 16 tenglamada x ni toping","4","5","6","7","5","EASY","2x = 10, demak x = 5","Chiziqli tenglamalar",6\n' +
    '"3/4 va 2/4 kasrlar yig‘indisini toping","5/4","5/8","1/4","6/8","5/4","EASY","Maxraj bir xil bo‘lsa suratlar qo‘shiladi: (3+2)/4 = 5/4","Kasrlar",5\n' +
    '"Katetlari 3 va 4 bo‘lgan to‘g‘ri burchakli uchburchak gipotenuzasini toping","5","6","7","25","5","MEDIUM","Pifagor teoremasi: 3² + 4² = 9 + 16 = 25, √25 = 5","Geometriya",8\n';

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="mathcity_savollar_shabloni.csv"');
  return res.send(csvContent);
});

adminRouter.post('/questions/import', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const { csvData, questions: rawList } = req.body;
  const importedQuestions: QuestionBankItem[] = [];
  const lineErrors: Array<{ line: number; error: string }> = [];

  // 1. Process structured JSON array if provided
  if (Array.isArray(rawList)) {
    let rowIdx = 1;
    for (const q of rawList) {
      rowIdx++;
      if (!q.prompt) {
        lineErrors.push({ line: rowIdx, error: 'Savol matni bo‘sh bo‘lishi mumkin emas.' });
        continue;
      }
      if (!Array.isArray(q.options) || q.options.length < 2) {
        lineErrors.push({ line: rowIdx, error: 'Kamida 2 ta variant bo‘lishi shart.' });
        continue;
      }
      if (!q.correctAnswer) {
        lineErrors.push({ line: rowIdx, error: 'To‘g‘ri javob ko‘rsatilmagan.' });
        continue;
      }
      const created = addQuestionToBank({
        id: q.id || `q-imp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        audience: 'KIDS',
        grade: Number(q.grade) || 4,
        topic: q.topic || 'Misollar',
        difficulty: q.difficulty || 'MEDIUM',
        prompt: String(q.prompt).trim(),
        type: 'MULTIPLE_CHOICE',
        options: q.options.map((o: any) => String(o).trim()),
        correctAnswer: String(q.correctAnswer).trim(),
        explanation: q.explanation || '',
        hint: q.hint || '',
        imageUrl: q.imageUrl || undefined,
        rewardCoins: 1,
        rewardXP: 10,
        isPublished: true,
      });
      importedQuestions.push(created);
    }
  }

  // 2. Parse CSV / Excel Delimited text if provided
  if (typeof csvData === 'string' && csvData.trim().length > 0) {
    const rawLines = csvData.split(/\r?\n/);
    let currentLineNumber = 0;
    for (const rawLine of rawLines) {
      currentLineNumber++;
      const line = rawLine.trim();
      if (line.length === 0) continue;

      // Skip header lines
      if (line.toLowerCase().startsWith('prompt') || line.toLowerCase().startsWith('savol')) continue;

      let delimiter = ',';
      if (line.includes(';') && (line.match(/;/g) || []).length >= 5) delimiter = ';';
      else if (line.includes('\t') && (line.match(/\t/g) || []).length >= 5) delimiter = '\t';

      // Parse with simple regex supporting quotes
      const parts: string[] = [];
      let cur = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (c === '"') {
          inQuotes = !inQuotes;
        } else if (c === delimiter && !inQuotes) {
          parts.push(cur.trim());
          cur = '';
        } else {
          cur += c;
        }
      }
      parts.push(cur.trim());

      if (parts.length < 3) {
        lineErrors.push({ line: currentLineNumber, error: 'Qatorda ustunlar yetarli emas (savol, variantlar va to‘g‘ri javob kerak).' });
        continue;
      }

      const prompt = parts[0]?.replace(/^"|"$/g, '').trim();
      const optA = parts[1]?.replace(/^"|"$/g, '').trim();
      const optB = parts[2]?.replace(/^"|"$/g, '').trim();
      const optC = parts[3]?.replace(/^"|"$/g, '').trim();
      const optD = parts[4]?.replace(/^"|"$/g, '').trim();
      const correctAnswer = parts[5]?.replace(/^"|"$/g, '').trim();
      const difficulty = (parts[6]?.replace(/^"|"$/g, '').toUpperCase() as 'EASY' | 'MEDIUM' | 'HARD') || 'MEDIUM';
      const explanation = parts[7]?.replace(/^"|"$/g, '').trim() || '';
      const topic = parts[8]?.replace(/^"|"$/g, '').trim() || 'Misollar';
      const grade = Number(parts[9]?.replace(/^"|"$/g, '').trim()) || 4;

      if (!prompt) {
        lineErrors.push({ line: currentLineNumber, error: 'Savol matni kiritilmagan.' });
        continue;
      }
      if (!optA || !optB) {
        lineErrors.push({ line: currentLineNumber, error: 'Kamida 2 ta variant (A va B) bo‘lishi shart.' });
        continue;
      }
      if (!correctAnswer) {
        lineErrors.push({ line: currentLineNumber, error: 'To‘g‘ri javob ko‘rsatilmagan.' });
        continue;
      }

      const options = [optA, optB, optC || '', optD || ''].filter(Boolean);
      const created = addQuestionToBank({
        id: `q-csv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        audience: 'KIDS',
        grade,
        topic,
        difficulty: ['EASY', 'MEDIUM', 'HARD'].includes(difficulty) ? difficulty : 'MEDIUM',
        prompt,
        type: 'MULTIPLE_CHOICE',
        options,
        correctAnswer,
        explanation,
        hint: '',
        rewardCoins: 1,
        rewardXP: 10,
        isPublished: true,
      });
      importedQuestions.push(created);
    }
  }

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'CREATE_QUESTION',
    targetType: 'QUESTION',
    targetId: `bulk-import-${Date.now()}`,
    details: { importedCount: importedQuestions.length, errorsCount: lineErrors.length },
  });

  return res.status(201).json({
    success: true,
    message: `${importedQuestions.length} ta savol muvaffaqiyatli import qilindi.${lineErrors.length > 0 ? ` (${lineErrors.length} ta qatorda xatolik)` : ''}`,
    importedCount: importedQuestions.length,
    count: importedQuestions.length,
    errors: lineErrors,
    data: importedQuestions,
  });
});

// ---------------------------------------------------------------------------
// 5. FULL LESSON MANAGEMENT (Section 5)
// Create, edit, save draft, publish, worked examples, exercise questions
// ---------------------------------------------------------------------------
adminRouter.get('/lessons', adminAuth, (req: Request, res: Response) => {
  const audience = req.query.audience as 'KIDS' | undefined;
  const grade = req.query.grade ? parseInt(req.query.grade as string, 10) : undefined;
  const search = req.query.search ? (req.query.search as string).toLowerCase().trim() : '';

  let lessons = repository.getLessons(audience, grade, true); // Include drafts for admin
  if (search) {
    lessons = lessons.filter(
      (l) =>
        l.title.toLowerCase().includes(search) ||
        l.chapterTitle.toLowerCase().includes(search) ||
        l.topicKey.toLowerCase().includes(search)
    );
  }

  const summary = lessons.map((l) => ({
    id: l.id,
    title: l.title,
    grade: l.grade,
    mode: l.mode,
    chapterTitle: l.chapterTitle,
    description: l.description,
    contentMd: l.contentMd,
    formulaLatex: l.formulaLatex,
    rewardXP: l.rewardXP,
    rewardCoins: l.rewardCoins,
    sectionsCount: l.sections ? l.sections.length : 0,
    examplesCount: l.examples ? l.examples.length : 0,
    totalQuestions: l.sections ? l.sections.reduce((acc, s) => acc + (s.questions ? s.questions.length : 0), 0) : 0,
    status: l.status || 'PUBLISHED',
    createdAt: l.createdAt || '2026-11-18',
    updatedAt: l.updatedAt || '2026-11-18',
  }));

  return res.json({
    success: true,
    total: summary.length,
    data: summary,
  });
});

adminRouter.get('/lessons/:id', adminAuth, (req: Request, res: Response) => {
  const id = req.params.id as string;
  const lesson = repository.getLessonById(id);
  if (!lesson) {
    return res.status(404).json({ success: false, error: 'Dars topilmadi.' });
  }
  return res.json({ success: true, data: lesson });
});

adminRouter.post('/lessons', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const {
    title,
    audience,
    grade,
    subject,
    topic,
    description,
    contentMd,
    formulaLatex,
    coverImage,
    gallery,
    videoUrl,
    audioUrl,
    textExplanation,
    orderIndex,
    examples,
    exercises,
    questions: rawQ,
    rewardCoins,
    rewardXP,
    status,
    icon,
    accentColor,
    color,
  } = req.body;

  if (!title || !grade) {
    return res.status(400).json({ success: false, error: 'Dars nomi va sinfi talab qilinadi.' });
  }

  const numGrade = Number(grade);
  const resolvedAudience: 'KIDS' = 'KIDS';
  const resolvedModuleId = req.body.moduleId || `module-g${numGrade}-p1`;

  const newLessonId = `lesson-g${numGrade}-${Date.now()}`;
  const now = new Date().toISOString();

  const rawExercises = exercises || rawQ || [];
  const formattedQuestions = Array.isArray(rawExercises)
    ? rawExercises.map((ex: any, idx: number) => ({
      id: `q-${newLessonId}-${idx + 1}`,
      lessonId: newLessonId,
      sectionId: `sec-${newLessonId}-s1`,
      prompt: ex.prompt || ex.question || '',
      type: ex.type || 'MULTIPLE_CHOICE',
      options: Array.isArray(ex.options) ? ex.options : ['A', 'B', 'C', 'D'],
      correctAnswer: String(ex.correctAnswer !== undefined ? ex.correctAnswer : ex.options ? ex.options[0] : 'A'),
      explanation: ex.explanation || '',
      hint: ex.hint || '',
      formulaLatex: ex.formulaLatex || '',
      orderIndex: idx + 1,
    }))
    : [];

  const newLesson: LessonModel = {
    id: newLessonId,
    courseId: `course-g${numGrade}-math`,
    moduleId: resolvedModuleId,
    chapterId: `chap-${Date.now()}`,
    chapterTitle: subject || (numGrade <= 4 ? 'Matematika' : 'Algebra'),
    grade: numGrade,
    mode: resolvedAudience,
    title: title.trim(),
    topicKey: topic ? topic.toLowerCase().replace(/\s+/g, '_') : `topic_${Date.now()}`,
    description: description || '',
    formulaLatex: formulaLatex || '',
    contentMd: contentMd || `## ${title}\n\n${description || ''}`,
    coverImage: coverImage || undefined,
    icon: icon || undefined,
    accentColor: accentColor || color || undefined,
    gallery: Array.isArray(gallery) ? gallery : [],
    videoUrl: videoUrl || undefined,
    audioUrl: audioUrl || undefined,
    textExplanation: textExplanation || description || '',
    rewardXP: rewardXP ? Number(rewardXP) : 50,
    rewardCoins: rewardCoins ? Number(rewardCoins) : 10,
    orderIndex: orderIndex ? Number(orderIndex) : 99,
    status: status === 'DRAFT' ? 'DRAFT' : 'PUBLISHED',
    examples: Array.isArray(examples) ? examples : [],
    createdAt: now,
    updatedAt: now,
    sections: [
      {
        id: `sec-${newLessonId}-s1`,
        lessonId: newLessonId,
        title: '1-qism: Asosiy mashqlar',
        orderIndex: 1,
        questions: formattedQuestions,
      },
    ],
  };

  repository.addLesson(newLesson);

  // Broadcast real-time event to connected apps
  broadcastLessonEvent('LESSON_CREATED', newLesson);

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'CREATE_LESSON',
    targetType: 'LESSON',
    targetId: newLesson.id,
    details: { title: newLesson.title, grade: newLesson.grade, mode: newLesson.mode },
  });

  return res.status(201).json({
    success: true,
    message: 'Yangi dars muvaffaqiyatli yaratildi va saqlandi.',
    data: newLesson,
  });
});

adminRouter.put('/lessons/:id', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const id = req.params.id as string;
  const existing = repository.getLessonById(id);
  if (!existing) {
    return res.status(404).json({ success: false, error: 'Dars topilmadi.' });
  }

  const {
    title,
    audience,
    grade,
    subject,
    chapterTitle,
    topic,
    description,
    contentMd,
    formulaLatex,
    coverImage,
    gallery,
    videoUrl,
    audioUrl,
    textExplanation,
    orderIndex,
    examples,
    exercises,
    questions: rawQ,
    rewardCoins,
    rewardXP,
    status,
    icon,
    accentColor,
    color,
  } = req.body;

  const updates: Partial<LessonModel> = {
    updatedAt: new Date().toISOString(),
  };

  if (title !== undefined) updates.title = title.trim();
  if (grade !== undefined) updates.grade = Number(grade);
  if (audience !== undefined) updates.mode = audience;
  if (subject !== undefined || chapterTitle !== undefined) updates.chapterTitle = subject || chapterTitle;
  if (topic !== undefined) updates.topicKey = topic;
  if (description !== undefined) updates.description = description;
  if (contentMd !== undefined) updates.contentMd = contentMd;
  if (formulaLatex !== undefined) updates.formulaLatex = formulaLatex;
  if (coverImage !== undefined) updates.coverImage = coverImage;
  if (gallery !== undefined) updates.gallery = gallery;
  if (videoUrl !== undefined) updates.videoUrl = videoUrl;
  if (audioUrl !== undefined) updates.audioUrl = audioUrl;
  if (textExplanation !== undefined) updates.textExplanation = textExplanation;
  if (orderIndex !== undefined) updates.orderIndex = Number(orderIndex);
  if (rewardXP !== undefined) updates.rewardXP = Number(rewardXP);
  if (rewardCoins !== undefined) updates.rewardCoins = Number(rewardCoins);
  if (status !== undefined) updates.status = status;
  if (icon !== undefined) updates.icon = icon;
  if (accentColor !== undefined || color !== undefined) updates.accentColor = accentColor || color;
  if (examples !== undefined) updates.examples = examples;

  const rawExercises = exercises || rawQ;
  if (Array.isArray(rawExercises)) {
    const formattedQuestions = rawExercises.map((ex: any, idx: number) => ({
      id: ex.id || `q-${id}-${idx + 1}`,
      lessonId: id,
      sectionId: existing.sections[0]?.id || `sec-${id}-s1`,
      prompt: ex.prompt || ex.question || '',
      type: ex.type || 'MULTIPLE_CHOICE',
      options: Array.isArray(ex.options) ? ex.options : ['A', 'B', 'C', 'D'],
      correctAnswer: String(ex.correctAnswer !== undefined ? ex.correctAnswer : ex.options ? ex.options[0] : 'A'),
      explanation: ex.explanation || '',
      hint: ex.hint || '',
      formulaLatex: ex.formulaLatex || '',
      orderIndex: idx + 1,
    }));

    if (existing.sections.length > 0) {
      existing.sections[0].questions = formattedQuestions;
    } else {
      existing.sections = [
        {
          id: `sec-${id}-s1`,
          lessonId: id,
          title: '1-qism: Asosiy mashqlar',
          orderIndex: 1,
          questions: formattedQuestions,
        },
      ];
    }
  }

  repository.updateLesson(id, updates);
  const updatedLesson = repository.getLessonById(id);

  broadcastLessonEvent('LESSON_UPDATED', { id, ...updates });

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'UPDATE_LESSON',
    targetType: 'LESSON',
    targetId: id,
  });

  return res.json({ success: true, message: 'Dars muvaffaqiyatli yangilandi.', data: updatedLesson });
});

adminRouter.patch('/lessons/:id/publish', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const id = req.params.id as string;
  const updated = repository.updateLesson(id, { status: 'PUBLISHED', updatedAt: new Date().toISOString() });
  if (!updated) {
    return res.status(404).json({ success: false, error: 'Dars topilmadi.' });
  }

  broadcastLessonEvent('LESSON_PUBLISHED', { id });

  return res.json({ success: true, message: 'Dars muvaffaqiyatli nashr qilindi.' });
});

adminRouter.patch('/lessons/:id/unpublish', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const id = req.params.id as string;
  const updated = repository.updateLesson(id, { status: 'DRAFT', updatedAt: new Date().toISOString() });
  if (!updated) {
    return res.status(404).json({ success: false, error: 'Dars topilmadi.' });
  }

  broadcastLessonEvent('LESSON_UNPUBLISHED', { id });

  return res.json({ success: true, message: 'Dars qoralamaga olindi.' });
});

adminRouter.delete('/lessons/:id', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const id = req.params.id as string;
  const deleted = repository.deleteLesson(id);
  if (!deleted) {
    return res.status(404).json({ success: false, error: 'Dars topilmadi.' });
  }

  broadcastLessonEvent('LESSON_DELETED', { id });

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'DELETE_LESSON',
    targetType: 'LESSON',
    targetId: id,
  });

  return res.json({ success: true, message: 'Dars muvaffaqiyatli o‘chirildi.' });
});

// ---------------------------------------------------------------------------
// 6. AUDIT LOGS
// ---------------------------------------------------------------------------
adminRouter.get('/audit-logs', adminAuth, (req: Request, res: Response) => {
  const logs = adminStore.getAuditLogs();
  return res.json({
    success: true,
    total: logs.length,
    data: logs,
  });
});

// ---------------------------------------------------------------------------
// 7. UNRECOGNIZED AI QUERIES REPORT (MathSolver Analytics)
// ---------------------------------------------------------------------------
adminRouter.get('/unrecognized-queries', adminAuth, (req: Request, res: Response) => {
  const rawList = repository.getUnrecognizedQueries();

  // Aggregate frequency of recurring queries
  const frequencyMap = new Map<string, { query: string; count: number; lastSeen: string; userIds: string[] }>();
  for (const item of rawList) {
    const q = item.query.trim();
    if (!frequencyMap.has(q)) {
      frequencyMap.set(q, {
        query: q,
        count: 1,
        lastSeen: item.createdAt,
        userIds: item.userId ? [item.userId] : [],
      });
    } else {
      const existing = frequencyMap.get(q)!;
      existing.count += 1;
      existing.lastSeen = item.createdAt;
      if (item.userId && !existing.userIds.includes(item.userId)) {
        existing.userIds.push(item.userId);
      }
    }
  }

  const aggregated = Array.from(frequencyMap.values()).sort((a, b) => b.count - a.count);

  return res.json({
    success: true,
    totalRaw: rawList.length,
    totalUnique: aggregated.length,
    topRecurring: aggregated.slice(0, 50),
    data: rawList.slice(-100).reverse(), // Last 100 queries
  });
});

// ---------------------------------------------------------------------------
// 8. ANNOUNCEMENTS & ADVERTISEMENTS MANAGEMENT
// ---------------------------------------------------------------------------
function normalizeAdminAdInput(raw: Record<string, any>) {
  const textVal = raw.text ?? raw.body;
  const delayRaw = raw.delaySeconds ?? raw.showDelaySeconds ?? raw.delaySec;
  const autoCloseRaw = raw.autoCloseSeconds ?? raw.autoCloseSec;
  const maxDailyRaw = raw.maxDailyShows ?? raw.dailyLimit;
  const totalLimitRaw = raw.totalLimit ?? raw.design?.totalLimit;
  const sessionGapRaw = raw.sessionGapSec ?? raw.design?.sessionGapSec;
  const startRaw = raw.startDate ?? raw.startAt ?? raw.startsAt;
  const endRaw = raw.endDate ?? raw.endAt ?? raw.endsAt;

  const existingDesign = (raw.design && typeof raw.design === 'object') ? { ...raw.design } : {};
  if (raw.layout !== undefined) existingDesign.layout = raw.layout;
  if (raw.theme !== undefined) existingDesign.theme = raw.theme;
  if (raw.backgroundImage !== undefined) existingDesign.backgroundImage = raw.backgroundImage;
  if (raw.textColors !== undefined) existingDesign.textColors = raw.textColors;
  if (raw.effects !== undefined) existingDesign.effects = raw.effects;
  if (raw.animations !== undefined) existingDesign.animations = raw.animations;
  if (raw.timer !== undefined) existingDesign.timer = raw.timer;
  if (raw.price !== undefined) existingDesign.price = raw.price;
  if (raw.buttons !== undefined) existingDesign.buttons = raw.buttons;
  if (sessionGapRaw !== undefined) existingDesign.sessionGapSec = Number(sessionGapRaw) || 30;
  if (totalLimitRaw !== undefined) existingDesign.totalLimit = totalLimitRaw === '' || totalLimitRaw === null ? null : Number(totalLimitRaw);

  const primaryBtn = Array.isArray(raw.buttons) && raw.buttons[0] ? raw.buttons[0] : null;
  const buttonText = raw.buttonText ?? primaryBtn?.text;
  const buttonRoute = raw.buttonRoute ?? raw.buttonAction ?? primaryBtn?.route;
  const animType = raw.animationType ?? raw.animations?.enter ?? existingDesign.animationType ?? 'zoom';

  const priceObj = raw.price || existingDesign.price;
  const discountPercent = raw.discountPercent !== undefined && raw.discountPercent !== ''
    ? Number(raw.discountPercent)
    : (priceObj?.discountPercent !== undefined ? Number(priceObj.discountPercent) : undefined);
  const discountPrice = raw.discountPrice !== undefined && raw.discountPrice !== ''
    ? Number(raw.discountPrice)
    : (priceObj?.newPrice !== undefined ? Number(priceObj.newPrice) : undefined);
  const originalPrice = raw.originalPrice !== undefined && raw.originalPrice !== ''
    ? Number(raw.originalPrice)
    : (priceObj?.oldPrice !== undefined ? Number(priceObj.oldPrice) : undefined);

  return {
    title: raw.title !== undefined ? String(raw.title).trim() : undefined,
    text: textVal !== undefined ? String(textVal).trim() : undefined,
    body: textVal !== undefined ? String(textVal).trim() : undefined,
    imageUrl: raw.imageUrl !== undefined
      ? (raw.imageUrl ? String(raw.imageUrl).trim() : undefined)
      : (raw.backgroundImage?.url ? String(raw.backgroundImage.url).trim() : undefined),
    buttonText: buttonText !== undefined ? String(buttonText).trim() : undefined,
    buttonRoute: buttonRoute !== undefined ? String(buttonRoute).trim() : undefined,
    buttonAction: buttonRoute !== undefined ? String(buttonRoute).trim() : undefined,
    type: raw.type,
    startDate: startRaw,
    startAt: startRaw,
    endDate: endRaw,
    endAt: endRaw,
    delaySeconds: delayRaw !== undefined && delayRaw !== '' ? Math.max(0, Math.round(Number(delayRaw) || 0)) : undefined,
    autoCloseSeconds: autoCloseRaw !== undefined && autoCloseRaw !== '' ? Math.max(0, Math.round(Number(autoCloseRaw) || 0)) : undefined,
    priority: raw.priority !== undefined ? Math.round(Number(raw.priority) || 0) : undefined,
    audience: raw.audience ?? raw.targeting ?? existingDesign.audience,
    frequency: raw.frequency ?? existingDesign.dismissOptions?.frequency,
    showCloseButton: raw.showCloseButton !== undefined ? (raw.showCloseButton !== false && raw.showCloseButton !== 'false') : undefined,
    maxShowsPerSession: raw.maxShowsPerSession !== undefined && raw.maxShowsPerSession !== ''
      ? Math.max(1, Math.min(20, Math.round(Number(raw.maxShowsPerSession) || 2)))
      : undefined,
    sessionGapSec: sessionGapRaw !== undefined && sessionGapRaw !== ''
      ? Math.max(0, Math.min(3600, Math.round(Number(sessionGapRaw) || 0)))
      : undefined,
    repeatIntervalMinutes: raw.repeatIntervalMinutes !== undefined && raw.repeatIntervalMinutes !== ''
      ? Math.max(1, Math.min(1440, Math.round(Number(raw.repeatIntervalMinutes) || 15)))
      : undefined,
    maxDailyShows: maxDailyRaw === '' || maxDailyRaw === null
      ? null
      : (maxDailyRaw !== undefined ? Math.max(1, Math.round(Number(maxDailyRaw) || 1)) : undefined),
    totalLimit: totalLimitRaw === '' || totalLimitRaw === null
      ? null
      : (totalLimitRaw !== undefined ? Math.max(1, Math.round(Number(totalLimitRaw) || 1)) : undefined),
    isDraft: raw.isDraft !== undefined ? Boolean(raw.isDraft) : undefined,
    animationType: animType,
    discountPercent,
    discountPrice,
    originalPrice,
    isActive: raw.isActive !== undefined ? (raw.isActive !== false && raw.isActive !== 'false') : undefined,
    design: Object.keys(existingDesign).length > 0 ? existingDesign : undefined,
  };
}

adminRouter.post(
  ['/ads/upload-image', '/announcements/upload-image'],
  adminAuth,
  upload.single('file'),
  async (req: AuthenticatedAdminRequest, res: Response) => {
    const file = req.file;
    if (!file) {
      return res.status(400).json({ success: false, error: 'Rasm fayli yuborilmadi.' });
    }
    const magic = inspectImageMagicBytes(file.buffer);
    if (!magic.valid) {
      return res.status(415).json({
        success: false,
        error: magic.error || 'Faqat haqiqiy JPEG, PNG yoki WebP rasm yuklash mumkin.',
      });
    }
    try {
      const publicBase = resolvePublicBaseUrl(
        req,
        config.isProduction ? 'mathcity-ai-api.onrender.com' : 'localhost:4000'
      );
      const uploaded = await uploadToStorage(
        file.buffer,
        file.originalname || `ad_${Date.now()}.${magic.ext}`,
        magic.mime || file.mimetype,
        publicBase
      );
      return res.status(201).json({
        success: true,
        data: {
          url: uploaded.url,
          width: magic.width,
          height: magic.height,
          mime: magic.mime,
          size: file.size,
        },
      });
    } catch (err: any) {
      return res.status(502).json({ success: false, error: err?.message || 'Rasm yuklashda xatolik yuz berdi.' });
    }
  }
);

adminRouter.get(['/announcements', '/ads'], adminAuth, (_req: Request, res: Response) => {
  const list = repository.getAllAnnouncements();
  return res.json({
    success: true,
    data: list,
  });
});

adminRouter.put(['/announcements/reorder', '/ads/reorder'], adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
  if (ids.length === 0) {
    return res.status(400).json({ success: false, error: 'Tartiblash uchun ids ro‘yxati kerak.' });
  }
  const updated = repository.reorderAnnouncements(ids);
  supportSocketManager.broadcastAllUsers({ type: 'ads:updated', action: 'reorder' });
  return res.json({ success: true, data: updated });
});

adminRouter.post(['/announcements', '/ads'], adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const norm = normalizeAdminAdInput(req.body || {});
  if (!norm.title || !norm.text) {
    return res.status(400).json({
      success: false,
      error: 'E‘lon nomi va matnini kiritish majburiy.',
    });
  }

  const item = repository.createAnnouncement({
    ...norm,
    title: norm.title,
    text: norm.text,
    type: norm.type || 'ANNOUNCEMENT',
    startDate: norm.startDate || new Date().toISOString(),
    delaySeconds: norm.delaySeconds ?? 0,
    autoCloseSeconds: norm.autoCloseSeconds ?? 0,
    priority: norm.priority ?? 0,
    audience: (norm.audience as any) || 'all',
    frequency: (norm.frequency as any) || 'every_open',
    showCloseButton: norm.showCloseButton !== false,
    maxShowsPerSession: norm.maxShowsPerSession ?? 2,
    sessionGapSec: norm.sessionGapSec ?? 30,
    repeatIntervalMinutes: norm.repeatIntervalMinutes ?? 15,
    maxDailyShows: norm.maxDailyShows ?? null,
    totalLimit: norm.totalLimit ?? null,
    isDraft: Boolean(norm.isDraft),
    animationType: norm.animationType || 'zoom',
    isActive: norm.isDraft ? false : norm.isActive !== false,
  });

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'CREATE_ANNOUNCEMENT',
    targetType: 'ANNOUNCEMENT',
    targetId: item.id,
    details: { title: item.title, type: item.type },
  });

  supportSocketManager.broadcastAllUsers({ type: 'ads:updated', action: 'created', adId: item.id });

  return res.status(201).json({
    success: true,
    data: item,
  });
});

adminRouter.put(['/announcements/:id', '/ads/:id'], adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const annId = String(req.params.id);
  try {
    const norm = normalizeAdminAdInput(req.body || {});
    const cleanPatch: Record<string, any> = {};
    Object.entries(norm).forEach(([k, v]) => {
      if (v !== undefined) cleanPatch[k] = v;
    });
    const item = repository.updateAnnouncement(annId, cleanPatch);
    adminStore.logAction({
      adminId: req.adminUser?.id || 'admin',
      adminUsername: req.adminUser?.username || 'system',
      action: 'UPDATE_ANNOUNCEMENT',
      targetType: 'ANNOUNCEMENT',
      targetId: item.id,
      details: { title: item.title },
    });
    supportSocketManager.broadcastAllUsers({ type: 'ads:updated', action: 'updated', adId: item.id });
    return res.json({ success: true, data: item });
  } catch (err: any) {
    return res.status(404).json({ success: false, error: err.message || 'E‘lon topilmadi.' });
  }
});

adminRouter.delete(['/announcements/:id', '/ads/:id'], adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const annId = String(req.params.id);
  const success = repository.deleteAnnouncement(annId);
  if (!success) {
    return res.status(404).json({ success: false, error: 'E‘lon topilmadi.' });
  }
  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'DELETE_ANNOUNCEMENT',
    targetType: 'ANNOUNCEMENT',
    targetId: annId,
  });
  supportSocketManager.broadcastAllUsers({ type: 'ads:updated', action: 'deleted', adId: annId });
  return res.json({ success: true, message: 'E‘lon o‘chirildi.' });
});

adminRouter.patch(['/announcements/:id/toggle', '/ads/:id/toggle'], adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const annId = String(req.params.id);
  const item = repository.getAnnouncementById(annId);
  if (!item) {
    return res.status(404).json({ success: false, error: 'E‘lon topilmadi.' });
  }
  const updated = repository.updateAnnouncement(annId, { isActive: !item.isActive, isDraft: false });
  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'TOGGLE_ANNOUNCEMENT',
    targetType: 'ANNOUNCEMENT',
    targetId: annId,
    details: { isActive: updated.isActive },
  });
  supportSocketManager.broadcastAllUsers({ type: 'ads:updated', action: 'toggled', adId: annId });
  return res.json({ success: true, data: updated });
});

// ---------------------------------------------------------------------------
// 8b. REYTING MUSOBAQASI SOZLAMALARI (LEADERBOARD CONTEST)
// ---------------------------------------------------------------------------
adminRouter.get('/contest', adminAuth, (_req: Request, res: Response) => {
  repository.checkAndAwardContestPrizes();
  return res.json({
    success: true,
    data: repository.getLeaderboardContest(),
  });
});

adminRouter.put('/contest', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const updated = repository.updateLeaderboardContest(req.body);
  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'UPDATE_CONTEST',
    targetType: 'CONTEST',
    targetId: updated.id,
    details: req.body,
  });
  return res.json({ success: true, data: updated });
});

adminRouter.post('/contest/finalize', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const result = repository.finalizeContestManually();
  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'FINALIZE_CONTEST',
    targetType: 'CONTEST',
    targetId: 'contest-season-1',
    details: { winners: result.winners },
  });
  return res.json({
    success: result.success,
    data: repository.getLeaderboardContest(),
    winners: result.winners,
    message: result.success ? 'Musobaqa yakunlandi va coinlar g‘oliblarga taqsimlandi!' : 'Musobaqa allaqachon yakunlangan.',
  });
});

// ---------------------------------------------------------------------------
// 9. AI USTOZ ANALYTICS & RAG KNOWLEDGE REPOSITORY
// ---------------------------------------------------------------------------
adminRouter.get('/ai/analytics', adminAuth, (req: Request, res: Response) => {
  const days = Number(req.query.days) === 30 ? 30 : 7;
  return res.json({
    success: true,
    data: aiAnalyticsStore.getAnalyticsSummary(days),
  });
});

adminRouter.get('/ai/logs', adminAuth, (req: Request, res: Response) => {
  const search = req.query.search as string | undefined;
  const onlySuspicious = req.query.suspicious === 'true';
  const topic = req.query.topic as string | undefined;
  const feedback = (req.query.feedback === 'UP' || req.query.feedback === 'DOWN' ? req.query.feedback : undefined) as
    | 'UP'
    | 'DOWN'
    | undefined;
  const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : 100;

  const logs = aiAnalyticsStore.getAllLogs({ search, onlySuspicious, topic, feedback, limit });
  return res.json({
    success: true,
    total: logs.length,
    data: logs,
  });
});

adminRouter.get('/ai/review-queue', adminAuth, (_req: Request, res: Response) => {
  const items = aiAnalyticsStore.getReviewQueue();
  return res.json({
    success: true,
    total: items.length,
    data: items,
  });
});

adminRouter.post('/ai/review-queue/:logId/resolve', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const logId = String(req.params.logId || '');
  const { title, category, topic, content, questionVariants, correctAnswer, tags, grade, language, force } = req.body || {};

  const check = ragKnowledgeStore.validateDocInput({ title, content, force: Boolean(force) });
  if (!check.valid) {
    return res.status(check.isDuplicate ? 409 : 400).json({
      success: false,
      isDuplicate: Boolean(check.isDuplicate),
      duplicateTitle: check.duplicateTitle,
      error: check.error,
    });
  }

  const created = ragKnowledgeStore.addDoc({
    title: String(title).trim(),
    category: category || 'QA',
    topic: String(topic || 'Umumiy matematika').trim(),
    content: String(content).trim(),
    questionVariants: Array.isArray(questionVariants) ? questionVariants : [],
    correctAnswer: correctAnswer ? String(correctAnswer).trim() : undefined,
    tags: Array.isArray(tags) ? tags : [],
    grade: grade ? Number(grade) : undefined,
    language: language || 'uz',
    isActive: true,
    addedBy: req.adminUser?.username || 'Administrator',
  });

  aiAnalyticsStore.markResolvedToKnowledge(logId, created.id);
  return res.json({
    success: true,
    message: 'Savol tuzatildi va AI xotirasiga qo‘shildi.',
    data: created,
  });
});

adminRouter.get('/ai/knowledge', adminAuth, (req: Request, res: Response) => {
  const search = req.query.search as string | undefined;
  const category = req.query.category as string | undefined;
  const topic = req.query.topic as string | undefined;
  const language = req.query.language as string | undefined;
  const page = req.query.page ? parseInt(req.query.page as string, 10) : 1;
  const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : 50;

  const result = ragKnowledgeStore.queryDocs({ search, category, topic, language, page, limit });
  return res.json({
    success: true,
    data: result.items,
    meta: {
      total: result.total,
      page: result.page,
      limit: result.limit,
      totalPages: result.totalPages,
      chunkCount: result.chunkCount,
    },
  });
});

adminRouter.post('/ai/knowledge/upload-image', adminAuth, upload.single('image'), async (req: Request, res: Response) => {
  try {
    let buffer: Buffer | null = req.file?.buffer || null;
    let fileName = req.file?.originalname || `rag_${Date.now()}.png`;
    let mimeType = req.file?.mimetype || 'image/png';

    if (!buffer && typeof req.body?.base64 === 'string') {
      const cleaned = req.body.base64.replace(/^data:image\/\w+;base64,/, '');
      buffer = Buffer.from(cleaned, 'base64');
      fileName = req.body.fileName || fileName;
      mimeType = req.body.mimeType || mimeType;
    }

    if (!buffer || buffer.length === 0) {
      return res.status(400).json({ success: false, error: 'Rasm fayli yuborilmadi.' });
    }

    const magic = inspectImageMagicBytes(buffer);
    if (!magic.valid && req.file) {
      return res.status(400).json({ success: false, error: magic.error || 'Faqat PNG/JPG/WebP rasm yuklash mumkin.' });
    }

    const uploaded = await uploadToStorage(buffer, fileName, mimeType);
    const fullUrl = uploaded.url.startsWith('http')
      ? uploaded.url
      : `${resolvePublicBaseUrl(req)}${uploaded.url.startsWith('/') ? '' : '/'}${uploaded.url}`;
    return res.json({
      success: true,
      data: {
        url: fullUrl,
        fileName: uploaded.sanitizedName,
        driver: uploaded.storageProvider,
      },
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Rasm yuklashda xatolik.' });
  }
});

adminRouter.post('/ai/knowledge', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const {
    title,
    category,
    grade,
    topic,
    content,
    questionVariants,
    correctAnswer,
    images,
    tags,
    language,
    isActive,
    force,
  } = req.body || {};

  const check = ragKnowledgeStore.validateDocInput({ title, content, force: Boolean(force) });
  if (!check.valid) {
    return res.status(check.isDuplicate ? 409 : 400).json({
      success: false,
      isDuplicate: Boolean(check.isDuplicate),
      duplicateTitle: check.duplicateTitle,
      error: check.error,
    });
  }

  const parsedTags = Array.isArray(tags)
    ? tags.map(String)
    : typeof tags === 'string'
      ? tags.split(',').map((t) => t.trim()).filter(Boolean)
      : [];

  const parsedVariants = Array.isArray(questionVariants)
    ? questionVariants.map(String).filter(Boolean)
    : typeof questionVariants === 'string'
      ? questionVariants.split('\n').map((q) => q.trim()).filter(Boolean)
      : [];

  const created = ragKnowledgeStore.addDoc({
    title: String(title).trim(),
    category: category || 'RULE',
    grade: grade ? Number(grade) : undefined,
    topic: String(topic || 'Umumiy matematika').trim(),
    content: String(content).trim(),
    questionVariants: parsedVariants,
    correctAnswer: correctAnswer ? String(correctAnswer).trim() : undefined,
    images: Array.isArray(images) ? images : [],
    tags: parsedTags,
    language: language || 'uz',
    isActive: isActive !== false,
    addedBy: req.adminUser?.username || 'Administrator',
  });

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'ADD_RAG_KNOWLEDGE',
    targetType: 'AI_KNOWLEDGE',
    targetId: created.id,
    details: { title: created.title, topic: created.topic },
  });

  return res.json({
    success: true,
    message: 'AI Ustoz xotirasiga yangi ma’lumot muvaffaqiyatli qo‘shildi.',
    data: created,
  });
});

adminRouter.put('/ai/knowledge/:id', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const id = String(req.params.id || '');
  const {
    title,
    category,
    grade,
    topic,
    content,
    questionVariants,
    correctAnswer,
    images,
    tags,
    language,
    isActive,
    force,
  } = req.body || {};

  const existing = ragKnowledgeStore.getDocById(id);
  if (!existing) {
    return res.status(404).json({ success: false, error: 'Ma’lumot topilmadi.' });
  }

  const check = ragKnowledgeStore.validateDocInput({
    title: title ?? existing.title,
    content: content ?? existing.content,
    idToExclude: id,
    force: Boolean(force),
  });
  if (!check.valid) {
    return res.status(check.isDuplicate ? 409 : 400).json({
      success: false,
      isDuplicate: Boolean(check.isDuplicate),
      duplicateTitle: check.duplicateTitle,
      error: check.error,
    });
  }

  const parsedTags = Array.isArray(tags)
    ? tags.map(String)
    : typeof tags === 'string'
      ? tags.split(',').map((t) => t.trim()).filter(Boolean)
      : existing.tags;

  const parsedVariants = Array.isArray(questionVariants)
    ? questionVariants.map(String).filter(Boolean)
    : typeof questionVariants === 'string'
      ? questionVariants.split('\n').map((q) => q.trim()).filter(Boolean)
      : existing.questionVariants;

  const updated = ragKnowledgeStore.updateDoc(id, {
    title: title !== undefined ? String(title).trim() : existing.title,
    category: category || existing.category,
    grade: grade !== undefined ? (grade ? Number(grade) : undefined) : existing.grade,
    topic: topic !== undefined ? String(topic).trim() : existing.topic,
    content: content !== undefined ? String(content).trim() : existing.content,
    questionVariants: parsedVariants,
    correctAnswer: correctAnswer !== undefined ? String(correctAnswer).trim() : existing.correctAnswer,
    images: Array.isArray(images) ? images : existing.images,
    tags: parsedTags,
    language: language || existing.language,
    isActive: isActive !== undefined ? Boolean(isActive) : existing.isActive,
  });

  return res.json({
    success: true,
    message: 'Ma’lumot yangilandi va vektor indeksi qayta qurildi.',
    data: updated,
  });
});

adminRouter.patch('/ai/knowledge/:id/toggle', adminAuth, (req: Request, res: Response) => {
  const id = String(req.params.id || '');
  const existing = ragKnowledgeStore.getDocById(id);
  if (!existing) {
    return res.status(404).json({ success: false, error: 'Ma’lumot topilmadi.' });
  }
  const nextActive = req.body?.isActive !== undefined ? Boolean(req.body.isActive) : existing.isActive === false;
  const updated = ragKnowledgeStore.updateDoc(id, { isActive: nextActive });
  return res.json({ success: true, data: updated });
});

adminRouter.post('/ai/knowledge/bulk-import', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const { items } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ success: false, error: 'Import uchun kamida 1 ta yozuv yuboring.' });
  }
  const result = ragKnowledgeStore.bulkImport(items, req.adminUser?.username || 'Bulk Import');
  return res.json({
    success: true,
    message: `${result.added.length} ta qo‘shildi, ${result.skipped} ta takroriy o‘tkazib yuborildi.`,
    data: {
      addedCount: result.added.length,
      skippedCount: result.skipped,
      errors: result.errors,
    },
  });
});

adminRouter.post('/ai/knowledge/seed-200', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const result = ragKnowledgeStore.seed200(req.adminUser?.username || '200+ Seed');
  return res.json({
    success: true,
    message: `${result.addedCount} ta tayyor matematik bilim yuklandi (jami: ${result.totalCount} ta).`,
    data: result,
  });
});

adminRouter.post('/ai/knowledge/generate', adminAuth, async (req: Request, res: Response) => {
  const topic = String(req.body?.topic || 'Matematika').trim();
  const count = Number(req.body?.count) || 20;
  const candidates = await ragKnowledgeStore.generateCandidatesByTopic(topic, count);
  return res.json({
    success: true,
    data: candidates,
  });
});

adminRouter.delete('/ai/knowledge/:id', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const id = req.params.id as string;
  const deleted = ragKnowledgeStore.deleteDoc(id);
  if (!deleted) {
    return res.status(404).json({ success: false, error: 'Ma’lumot topilmadi.' });
  }

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'DELETE_RAG_KNOWLEDGE',
    targetType: 'AI_KNOWLEDGE',
    targetId: id,
  });

  return res.json({
    success: true,
    message: 'Ma’lumot AI xotirasidan o‘chirildi.',
  });
});

// ---------------------------------------------------------------------------
// 10. FINANCE & CARD SECURITY & BONUSES
// ---------------------------------------------------------------------------
adminRouter.get('/finance/bonuses', adminAuth, (_req: Request, res: Response) => {
  const cfg = platformConfigStore.getSettings();
  return res.json({
    success: true,
    data: bonusStore.getAllRecords(),
    meta: {
      usage: bonusStore.getUsageWindowStats(),
      limits: {
        dailyCoinLimit: cfg.bonusDailyLimitCoins,
        monthlyCoinLimit: cfg.bonusMonthlyLimitCoins,
        maxDaysLimit: cfg.bonusMaxDaysLimit,
      },
    },
  });
});

adminRouter.post('/finance/bonuses', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const { userId, bonusType, amount, reason } = req.body || {};
  if (!userId) {
    return res.status(400).json({ success: false, error: 'Foydalanuvchi tanlanishi shart.' });
  }
  const user = repository.getUserById(String(userId));
  if (!user) {
    return res.status(404).json({ success: false, error: 'Foydalanuvchi topilmadi.' });
  }
  const numAmount = Math.round(Number(amount) || 0);
  if (numAmount <= 0) {
    return res.status(400).json({ success: false, error: 'Bonus miqdori musbat butun son bo‘lishi shart.' });
  }
  const cleanReason = String(reason || '').trim();
  if (cleanReason.length < 3) {
    return res.status(400).json({ success: false, error: 'Bonus berish sababi kamida 3 ta belgi bo‘lishi shart.' });
  }

  const normalizedType = String(bonusType || 'COIN').toUpperCase() as 'COIN' | 'XP' | 'PRO_DAYS' | 'MAX_DAYS';
  const cfg = platformConfigStore.getSettings();
  const usage = bonusStore.getUsageWindowStats();

  let coinsAdded = 0;
  let xpAdded = 0;
  let proDaysAdded = 0;
  let maxDaysAdded = 0;

  if (normalizedType === 'COIN') {
    if (usage.dailyCoins + numAmount > cfg.bonusDailyLimitCoins) {
      return res.status(400).json({
        success: false,
        error: `Kunlik bonus coin limiti (${cfg.bonusDailyLimitCoins}) dan oshib ketdi.`,
      });
    }
    if (usage.monthlyCoins + numAmount > cfg.bonusMonthlyLimitCoins) {
      return res.status(400).json({
        success: false,
        error: `Oylik bonus coin limiti (${cfg.bonusMonthlyLimitCoins}) dan oshib ketdi.`,
      });
    }
    coinsAdded = numAmount;
    repository.creditCoins(user.id, coinsAdded, `Admin bonusi: ${cleanReason}`);
  } else if (normalizedType === 'XP') {
    xpAdded = numAmount;
    repository.addXP(user.id, xpAdded);
  } else if (normalizedType === 'PRO_DAYS' || normalizedType === 'MAX_DAYS') {
    if (numAmount > cfg.bonusMaxDaysLimit) {
      return res.status(400).json({ success: false, error: `Maksimal bonus kuni: ${cfg.bonusMaxDaysLimit}` });
    }
    const tariffPlan: 'PRO' | 'MAX' = normalizedType === 'MAX_DAYS' ? 'MAX' : 'PRO';
    if (tariffPlan === 'MAX') maxDaysAdded = numAmount;
    else proDaysAdded = numAmount;

    try {
      const bonusTariff = repository.applyTariff(user.id, tariffPlan, numAmount >= 360 ? 'YEARLY' : 'MONTHLY', {
        customDays: numAmount,
        adminGranted: true,
        source: 'BONUS',
        reason: cleanReason,
      });
      paymentDataStore.recordTransaction({
        orderId: `bonus_${user.id.slice(0, 6)}_${Date.now()}`,
        userId: user.id,
        planTier: tariffPlan,
        billingCycle: numAmount >= 360 ? 'YEARLY' : 'MONTHLY',
        periodDays: numAmount,
        source: 'gift',
        expiresAt: bonusTariff.planExpiresAt,
        amountUzs: 0,
        feeUzs: 0,
        netAmountUzs: 0,
        status: 'GIFT',
        paymentMethod: 'GIFT',
        provider: 'GIFT',
        maskedCard: 'SOVG‘A (BONUS)',
        planName: `MATHCITY_${tariffPlan}_BONUS`,
        days: numAmount,
        settled: true,
      });
    } catch (tariffErr: any) {
      return res.status(400).json({
        success: false,
        error: tariffErr?.message || 'Tarif bonusini qo‘llab bo‘lmadi.',
      });
    }
  } else {
    return res.status(400).json({ success: false, error: 'Noto‘g‘ri bonus turi.' });
  }

  repository.updateUser(user.id, {
    coinBalance: user.coinBalance,
    totalXP: user.totalXP,
    plan: user.plan,
    planExpiresAt: user.planExpiresAt,
    subscription: user.subscription,
  });

  const adminName = adminStore.getAdmin().name || req.adminUser?.username || 'MathCity Bosh Administrator';
  const record = bonusStore.recordBonus({
    userId: user.id,
    studentName: user.displayName || user.username || 'O‘quvchi',
    studentUsername: user.username || '—',
    adminId: req.adminUser?.id || 'admin-01',
    adminUsername: req.adminUser?.username || 'system',
    adminName,
    bonusType: normalizedType,
    amount: numAmount,
    coinsGranted: coinsAdded,
    xpGranted: xpAdded,
    proDaysGranted: proDaysAdded,
    maxDaysGranted: maxDaysAdded,
    reason: cleanReason,
  });

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin-01',
    adminUsername: req.adminUser?.username || 'system',
    action: 'GRANT_FINANCE_BONUS',
    targetType: 'BONUS',
    targetId: record.id,
    details: { userId: user.id, bonusType: normalizedType, amount: numAmount, reason: cleanReason, isRevenueIncluded: false },
  });

  try {
    supportSocketManager.sendToUser(user.id, {
      type: 'user_updated',
      data: {
        coinBalance: user.coinBalance,
        totalXP: user.totalXP,
        plan: repository.getUserPlan(user),
        planExpiresAt: user.planExpiresAt,
        bonusNotification: {
          title: 'Admin bonusi berildi!',
          bonusType: normalizedType,
          amount: numAmount,
          reason: cleanReason,
        },
      },
    });
    supportSocketManager.sendToAdmins({
      type: 'revenue:updated',
      data: { kind: 'bonus_granted', bonusId: record.id },
    });
  } catch (_) { }

  return res.json({
    success: true,
    message: 'Bonus muvaffaqiyatli berildi (0 UZS — daromadga qo‘shilmadi).',
    data: record,
  });
});

// ---------------------------------------------------------------------------
// 11. SECURITY, INCIDENT MONITOR ("DIQQAT") & ONLINE REAL-TIME TRACKING
// ---------------------------------------------------------------------------
adminRouter.get('/security/status', adminAuth, (_req: Request, res: Response) => {
  return res.json({
    success: true,
    data: {
      is2FAEnabled: securityStore.is2FAEnabled,
      telegramConfigured: !!(process.env.ADMIN_TELEGRAM_CHAT_ID && process.env.TELEGRAM_BOT_TOKEN),
    },
  });
});

adminRouter.get('/security/events', adminAuth, (_req: Request, res: Response) => {
  return res.json({
    success: true,
    data: securityStore.getAllSecurityLogs(100),
  });
});

adminRouter.get('/security/blocked-ips', adminAuth, (_req: Request, res: Response) => {
  return res.json({
    success: true,
    data: securityStore.getAllBlockedIps(),
  });
});

adminRouter.post('/security/block-ip', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const { ip, reason } = req.body;
  if (!ip) {
    return res.status(400).json({ success: false, error: 'IP manzil kiritilmadi.' });
  }
  const entry = securityStore.blockIp(ip, reason || 'Administrator tomonidan qo‘lda bloklandi', undefined, true);
  return res.json({
    success: true,
    message: `IP manzil muvaffaqiyatli bloklandi: ${ip}`,
    data: entry,
  });
});

adminRouter.post('/security/unblock-ip', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const { ip } = req.body;
  if (!ip) {
    return res.status(400).json({ success: false, error: 'IP manzil kiritilmadi.' });
  }
  const success = securityStore.unblockIp(ip);
  return res.json({
    success: true,
    message: success ? `IP blokdan chiqarildi: ${ip}` : `IP bloklanganlar ro‘yxatida topilmadi`,
  });
});

adminRouter.get('/security/online-users', adminAuth, (_req: Request, res: Response) => {
  const onlineData = repository.getOnlineUsers(30);
  return res.json({
    success: true,
    data: onlineData,
  });
});

adminRouter.post('/security/2fa/toggle', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const { enable } = req.body;
  securityStore.is2FAEnabled = !!enable;

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'system',
    action: 'TOGGLE_2FA',
    targetType: 'SECURITY',
    details: { is2FAEnabled: securityStore.is2FAEnabled },
  });

  return res.json({
    success: true,
    message: securityStore.is2FAEnabled ? '2FA autentifikatsiya muvaffaqiyatli yoqildi.' : '2FA autentifikatsiya o‘chirildi.',
    data: {
      is2FAEnabled: securityStore.is2FAEnabled,
    },
  });
});

// --- Discount System Settings (Stage 1) ---
adminRouter.get('/settings/discount', adminAuth, (_req: Request, res: Response) => {
  return res.json({
    success: true,
    data: discountStore.getSettings(),
  });
});

const updateDiscountSchema = z.object({
  enabled: z.boolean().optional(),
  discountPercent: z.literal(30).optional(),
  durationDays: z.literal(7).optional(),
  applicablePlans: z.array(z.enum(['monthly', 'yearly'])).optional(),
});

adminRouter.put('/settings/discount', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const parse = updateDiscountSchema.safeParse(req.body);
  if (!parse.success) {
    return res.status(400).json({
      success: false,
      error: 'Noto‘g‘ri ma’lumotlar kiritildi.',
      details: parse.error.format(),
    });
  }

  const updated = discountStore.updateSettings(parse.data, req.adminUser?.username || 'admin');

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'admin',
    action: 'UPDATE_DISCOUNT_SETTINGS',
    targetType: 'SYSTEM_SETTINGS',
    details: updated,
  });

  return res.json({
    success: true,
    message: 'Chegirma sozlamalari muvaffaqiyatli saqlandi.',
    data: updated,
  });
});

// --- Platform AI, RAG & Payment Commission Settings ---
adminRouter.get('/settings/platform', adminAuth, (_req: Request, res: Response) => {
  return res.json({
    success: true,
    data: platformConfigStore.getSettings(),
  });
});

adminRouter.put('/settings/platform', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const b = req.body || {};
  const updated = platformConfigStore.updateSettings({
    ragSimilarityThreshold: b.ragSimilarityThreshold,
    freeImageDailyLimit: b.freeImageDailyLimit,
    proImageDailyLimit: b.proImageDailyLimit,
    paymentCommissionPercent: b.paymentCommissionPercent,
    aiFreeDailyLimit: b.aiFreeDailyLimit,
    aiProDailyLimit: b.aiProDailyLimit,
    aiMaxSoftDailyLimit: b.aiMaxSoftDailyLimit,
    rewardFreeCoins: b.rewardFreeCoins,
    rewardFreeXp: b.rewardFreeXp,
    rewardProCoins: b.rewardProCoins,
    rewardProXp: b.rewardProXp,
    rewardMaxCoins: b.rewardMaxCoins,
    rewardMaxXp: b.rewardMaxXp,
    diffEasyMult: b.diffEasyMult,
    diffMediumMult: b.diffMediumMult,
    diffHardMult: b.diffHardMult,
    houseModelMaxMb: b.houseModelMaxMb,
    bonusDailyLimitCoins: b.bonusDailyLimitCoins,
    bonusMonthlyLimitCoins: b.bonusMonthlyLimitCoins,
    bonusMaxDaysLimit: b.bonusMaxDaysLimit,
  });

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'admin',
    action: 'UPDATE_PLATFORM_SETTINGS',
    targetType: 'SYSTEM_SETTINGS',
    details: updated,
  });

  return res.json({
    success: true,
    message: 'Platforma sozlamalari saqlandi.',
    data: updated,
  });
});

/**
 * GET /api/admin/games/house/catalog
 * Retrieve full normalized 3D house store catalog with filtering, sorting, pagination & stats
 */
adminRouter.get('/games/house/catalog', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const allItems = repository.getHouseCatalog(false);
  const stats = repository.getHouseCatalogStats();

  const category = String(req.query.category || 'ALL').toLowerCase();
  const stage = req.query.stage ? parseInt(String(req.query.stage), 10) : undefined;
  const status = String(req.query.status || 'ALL').toLowerCase();
  const tier = String(req.query.tier || 'ALL').toUpperCase();
  const search = String(req.query.search || '').trim().toLowerCase();
  const sortBy = String(req.query.sortBy || 'sortOrder');
  const sortDir = String(req.query.sortDir || 'asc').toLowerCase() === 'desc' ? -1 : 1;

  let filtered = allItems.map((i) => toHouseCatalogDto(i, allItems));

  if (category !== 'all') {
    const normCat = category === 'roof' ? 'roofs' : category;
    filtered = filtered.filter((i) => i.category === normCat);
  }
  if (stage !== undefined && !Number.isNaN(stage)) {
    filtered = filtered.filter((i) => i.stageNumber === stage);
  }
  if (status === 'active') {
    filtered = filtered.filter((i) => i.isActive);
  } else if (status === 'inactive') {
    filtered = filtered.filter((i) => !i.isActive);
  }
  if (tier === 'ALL' || tier === 'PRO' || tier === 'MAX') {
    if (req.query.tier && req.query.tier !== 'ALL') {
      filtered = filtered.filter((i) => i.tierRestriction === tier);
    }
  }
  if (search) {
    filtered = filtered.filter((i) =>
      `${i.id} ${i.name} ${i.description || ''} ${i.category}`.toLowerCase().includes(search)
    );
  }

  filtered.sort((a: any, b: any) => {
    if (sortBy === 'price' || sortBy === 'coinPrice') {
      return ((a.price || 0) - (b.price || 0)) * sortDir;
    }
    if (sortBy === 'soldCount') {
      return ((a.soldCount || 0) - (b.soldCount || 0)) * sortDir;
    }
    if (sortBy === 'stageNumber' || sortBy === 'stage') {
      return ((a.stageNumber || 1) - (b.stageNumber || 1)) * sortDir || ((a.sortOrder || 0) - (b.sortOrder || 0));
    }
    return ((a.sortOrder || 0) - (b.sortOrder || 0)) * sortDir;
  });

  const page = req.query.page ? Math.max(1, parseInt(String(req.query.page), 10) || 1) : 1;
  const limit = req.query.limit ? Math.min(500, Math.max(1, parseInt(String(req.query.limit), 10) || 200)) : 200;
  const start = (page - 1) * limit;
  const paged = filtered.slice(start, start + limit);

  return res.json({
    success: true,
    data: req.query.page ? paged : filtered,
    total: allItems.length,
    filteredTotal: filtered.length,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
    stats,
    maxModelMb: platformConfigStore.getSettings().houseModelMaxMb,
  });
});

/**
 * POST /api/admin/games/house/upload-model
 * Validates .glb / .gltf file size & structure and persists to media storage
 */
adminRouter.post(
  '/games/house/upload-model',
  adminAuth,
  uploadModel.single('file'),
  async (req: AuthenticatedAdminRequest, res: Response) => {
    const file = req.file;
    if (!file) {
      return res.status(400).json({ success: false, error: '3D model fayli (.glb yoki .gltf) yuklanmadi.' });
    }
    const maxMb = platformConfigStore.getSettings().houseModelMaxMb || 15;
    const maxBytes = maxMb * 1024 * 1024;
    const inspect = inspect3DModelBuffer(file.buffer, file.originalname, maxBytes);
    if (!inspect.valid) {
      return res.status(400).json({ success: false, error: inspect.error || 'Yaroqsiz 3D model fayli.' });
    }

    try {
      const publicBase = resolvePublicBaseUrl(req, process.env.PUBLIC_URL);
      const uploaded = await uploadToStorage(
        file.buffer,
        file.originalname,
        inspect.mime || 'model/gltf-binary',
        publicBase
      );

      adminStore.logAction({
        adminId: req.adminUser?.id || 'admin-01',
        adminUsername: req.adminUser?.username || 'system',
        action: 'UPLOAD_HOUSE_3D_MODEL',
        targetType: 'GAME_CATALOG',
        details: {
          filename: file.originalname,
          sizeBytes: inspect.sizeBytes,
          format: inspect.ext || 'glb',
          dracoRecommended: inspect.dracoRecommended,
        },
      });

      return res.json({
        success: true,
        data: {
          url: uploaded.url,
          sanitizedName: uploaded.sanitizedName,
          filename: file.originalname,
          sizeBytes: inspect.sizeBytes,
          format: inspect.ext || 'glb',
          dracoRecommended: inspect.dracoRecommended,
          compressionNote: inspect.dracoRecommended
            ? 'Model hajmi 2 MB dan katta — mobil qurilmalar uchun Draco/meshopt bilan siqish tavsiya etiladi.'
            : 'Model hajmi maqbul.',
        },
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || '3D modelni saqlashda xatolik.' });
    }
  }
);

/**
 * POST /api/admin/games/house/upload-thumbnail
 * Accepts multipart image OR base64 dataUrl from live 3D canvas screenshot
 */
adminRouter.post(
  '/games/house/upload-thumbnail',
  adminAuth,
  upload.single('file'),
  async (req: AuthenticatedAdminRequest, res: Response) => {
    try {
      const publicBase = resolvePublicBaseUrl(req, process.env.PUBLIC_URL);
      let buf: Buffer | null = null;
      let filename = 'house_thumb.png';
      let mime = 'image/png';

      if (req.file) {
        const inspect = inspectImageMagicBytes(req.file.buffer);
        if (!inspect.valid) {
          return res.status(400).json({ success: false, error: 'Yaroqli PNG/JPG/WebP rasm yuklang.' });
        }
        buf = req.file.buffer;
        filename = req.file.originalname || `thumb.${inspect.ext || 'png'}`;
        mime = inspect.mime || 'image/png';
      } else if (req.body?.dataUrl && typeof req.body.dataUrl === 'string') {
        const match = req.body.dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/i);
        if (!match) {
          return res.status(400).json({ success: false, error: 'Noto‘g‘ri base64 rasm formati.' });
        }
        mime = match[1].toLowerCase();
        buf = Buffer.from(match[2], 'base64');
        filename = `house_shot_${Date.now()}.${mime.includes('png') ? 'png' : 'webp'}`;
      }

      if (!buf || buf.length < 32) {
        return res.status(400).json({ success: false, error: 'Thumbnail rasmi yuborilmadi.' });
      }
      if (buf.length > FILE_LIMITS.IMAGE) {
        return res.status(400).json({ success: false, error: 'Thumbnail hajmi 5 MB dan oshmasligi kerak.' });
      }

      const uploaded = await uploadToStorage(buf, filename, mime, publicBase);
      return res.json({
        success: true,
        data: { url: uploaded.url, sanitizedName: uploaded.sanitizedName },
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Thumbnail saqlashda xatolik.' });
    }
  }
);

const createOrUpdateHouseSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(/^[a-z0-9_]+$/, 'Texnik ID faqat kichik lotin harflari, raqamlar va _ dan iborat bo‘lishi kerak.')
    .optional(),
  name: z.string().trim().min(1, 'Buyum nomi kiritilishi shart.').optional(),
  category: z.enum(['foundation', 'walls', 'roofs', 'doors', 'windows', 'interior', 'yard', 'vehicles', 'extras']).optional(),
  stageNumber: z.number().int().min(1).max(6).optional(),
  stage: z.number().int().min(1).max(6).optional(),
  price: z.number().int().min(1, 'Narx 1–500 coin oralig‘ida bo‘lishi kerak.').max(500, 'Narx 1–500 coin oralig‘ida bo‘lishi kerak.').optional(),
  coinPrice: z.number().int().min(1).max(500).optional(),
  sortOrder: z.number().int().min(1).max(9999).optional(),
  xpReward: z.number().int().min(0).max(5000).optional(),
  icon: z.string().max(16).optional(),
  description: z.string().max(1000).optional(),
  prerequisite: z.string().nullable().optional(),
  prerequisites: z.array(z.string()).optional(),
  dependencyLabel: z.string().max(300).optional(),
  tierRestriction: z.enum(['ALL', 'PRO', 'MAX']).optional(),
  meshType: z.string().max(120).optional(),
  defaultColor: z.string().max(32).nullable().optional(),
  supportsRoofColor: z.boolean().optional(),
  modelUrl: z.string().max(1000).nullable().optional(),
  modelLodUrl: z.string().max(1000).nullable().optional(),
  thumbnailUrl: z.string().max(1000).nullable().optional(),
  scale: z.number().min(0.05).max(20).optional(),
  posX: z.number().min(-50).max(50).optional(),
  posY: z.number().min(-50).max(50).optional(),
  posZ: z.number().min(-50).max(50).optional(),
  rotX: z.number().min(-360).max(360).optional(),
  rotY: z.number().min(-360).max(360).optional(),
  rotZ: z.number().min(-360).max(360).optional(),
  badge: z.string().max(40).nullable().optional(),
  discountPercent: z.number().int().min(0).max(95).nullable().optional(),
  discountEndsAt: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
});

/**
 * POST /api/admin/games/house/catalog
 * Create a new 3D house store item
 */
adminRouter.post('/games/house/catalog', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const parse = createOrUpdateHouseSchema.safeParse(req.body);
  if (!parse.success) {
    return res.status(400).json({
      success: false,
      error: parse.error.errors[0]?.message || 'Noto‘g‘ri ma’lumotlar kiritildi.',
      details: parse.error.format(),
    });
  }

  const d = parse.data;
  if (!d.name) {
    return res.status(400).json({ success: false, error: 'Buyum nomi kiritilishi shart.' });
  }
  const category = (d.category || 'extras') as HouseItemCategory;
  const stageNumber = d.stageNumber ?? d.stage ?? HOUSE_CATEGORY_STAGE_MAP[category] ?? 1;
  const price = d.price ?? d.coinPrice ?? 50;

  let rawId = d.id;
  if (!rawId) {
    rawId = d.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || `item_${Date.now()}`;
  }
  if (repository.getHouseCatalogItem(rawId)) {
    return res.status(409).json({
      success: false,
      error: `"${rawId}" texnik ID bilan buyum allaqachon mavjud. Boshqa ID kiriting.`,
    });
  }

  const prereqs = d.prerequisites || (d.prerequisite ? [d.prerequisite] : []);
  const allCatalog = repository.getHouseCatalog();
  const newItem: HouseCatalogItem = enrichHouseCatalogItem(
    {
      id: rawId,
      name: d.name,
      category,
      stageNumber,
      price,
      sortOrder: d.sortOrder ?? allCatalog.length + 1,
      xpReward: d.xpReward ?? Math.round(price * 0.9),
      description: d.description || '',
      prerequisite: prereqs[0] || undefined,
      prerequisites: prereqs,
      dependencyLabel: d.dependencyLabel || formatDependencyLabel(prereqs[0], prereqs, stageNumber, allCatalog),
      tierRestriction: (d.tierRestriction || 'ALL') as HouseTierRestriction,
      zone: category === 'vehicles' ? 'driveway' : category === 'roofs' ? 'roof' : category === 'walls' ? 'wall' : category === 'yard' ? 'yard' : 'house',
      width: 1,
      depth: 1,
      height: 1.5,
      defaultColor: d.defaultColor || undefined,
      modelUrl: d.modelUrl || undefined,
      modelLodUrl: d.modelLodUrl || undefined,
      thumbnailUrl: d.thumbnailUrl || undefined,
      scale: d.scale ?? 1.0,
      posX: d.posX ?? 0,
      posY: d.posY ?? 0,
      posZ: d.posZ ?? 0,
      rotX: d.rotX ?? 0,
      rotY: d.rotY ?? 0,
      rotZ: d.rotZ ?? 0,
      badge: d.badge || null,
      discountPercent: d.discountPercent ?? null,
      discountEndsAt: d.discountEndsAt ?? null,
      soldCount: 0,
      isActive: d.isActive !== false,
    },
    allCatalog.length,
    allCatalog
  );

  const ok = repository.addHouseCatalogItem(newItem);
  if (!ok) {
    return res.status(409).json({ success: false, error: 'Buyum qo‘shishda takroriy ID xatosi.' });
  }

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin-01',
    adminUsername: req.adminUser?.username || 'system',
    action: 'CREATE_HOUSE_CATALOG_ITEM',
    targetType: 'GAME_CATALOG',
    targetId: newItem.id,
    details: { name: newItem.name, category: newItem.category, stageNumber: newItem.stageNumber, price: newItem.price },
  });

  return res.status(201).json({
    success: true,
    message: 'Yangi 3D buyum katalogga qo‘shildi.',
    data: toHouseCatalogDto(newItem, repository.getHouseCatalog()),
  });
});

/**
 * PUT /api/admin/games/house/catalog/reorder
 * Persist drag-and-drop sort order
 */
adminRouter.put('/games/house/catalog/reorder', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const orderedIds = Array.isArray(req.body?.orderedIds) ? req.body.orderedIds.map(String) : [];
  if (orderedIds.length === 0) {
    return res.status(400).json({ success: false, error: 'orderedIds ro‘yxati bo‘sh.' });
  }
  const updated = repository.reorderHouseCatalogItems(orderedIds);
  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin-01',
    adminUsername: req.adminUser?.username || 'system',
    action: 'REORDER_HOUSE_CATALOG',
    targetType: 'GAME_CATALOG',
    details: { count: orderedIds.length },
  });
  return res.json({ success: true, message: 'Tartib saqlandi.', data: updated.map((i) => toHouseCatalogDto(i, updated)) });
});

/**
 * POST /api/admin/games/house/catalog/bulk
 * Bulk activate, deactivate, soft/hard delete, or adjust prices by %
 */
adminRouter.post('/games/house/catalog/bulk', adminAuth, async (req: AuthenticatedAdminRequest, res: Response) => {
  const { ids, action, percent } = req.body || {};
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ success: false, error: 'Kamida bitta buyum tanlang.' });
  }
  const allowed = ['activate', 'deactivate', 'delete', 'price_adjust'];
  if (!allowed.includes(String(action))) {
    return res.status(400).json({ success: false, error: 'Noto‘g‘ri ommaviy amal.' });
  }

  const result = await repository.bulkUpdateHouseCatalogItems(ids.map(String), action, percent !== undefined ? Number(percent) : undefined);

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin-01',
    adminUsername: req.adminUser?.username || 'system',
    action: 'BULK_UPDATE_HOUSE_CATALOG',
    targetType: 'GAME_CATALOG',
    details: { idsCount: ids.length, action, percent, result },
  });

  return res.json({
    success: true,
    message: 'Ommaviy amal muvaffaqiyatli bajarildi.',
    data: result,
  });
});

/**
 * GET /api/admin/games/house/catalog/export
 */
adminRouter.get('/games/house/catalog/export', adminAuth, (req: Request, res: Response) => {
  const format = String(req.query.format || 'json').toLowerCase();
  const catalog = repository.getHouseCatalog().map((i) => toHouseCatalogDto(i));
  const dateTag = new Date(Date.now() + 5 * 3600000).toISOString().split('T')[0];

  if (format === 'csv') {
    const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = [
      'id',
      'name',
      'category',
      'stageNumber',
      'price',
      'sortOrder',
      'tierRestriction',
      'isActive',
      'soldCount',
      'dependencyLabel',
      'modelUrl',
      'thumbnailUrl',
      'description',
    ].join(',');
    const rows = catalog.map((i) =>
      [
        esc(i.id),
        esc(i.name),
        esc(i.category),
        i.stageNumber,
        i.price,
        i.sortOrder,
        esc(i.tierRestriction || 'ALL'),
        i.isActive ? 'true' : 'false',
        i.soldCount || 0,
        esc(i.dependencyLabel || ''),
        esc(i.modelUrl || ''),
        esc(i.thumbnailUrl || ''),
        esc(i.description || ''),
      ].join(',')
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="mathcity-house-catalog-${dateTag}.csv"`);
    return res.send(`\uFEFF${header}\n${rows.join('\n')}`);
  }

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="mathcity-house-catalog-${dateTag}.json"`);
  return res.json({ success: true, exportedAt: new Date().toISOString(), count: catalog.length, items: catalog });
});

/**
 * POST /api/admin/games/house/catalog/import
 */
adminRouter.post('/games/house/catalog/import', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  if (items.length === 0) {
    return res.status(400).json({ success: false, error: 'Import uchun items massivi yuboring.' });
  }
  const overwrite = req.body?.overwrite === true;
  let created = 0;
  let updated = 0;
  const errors: Array<{ index: number; id?: string; error: string }> = [];

  for (let i = 0; i < items.length; i++) {
    const raw = items[i] || {};
    const name = String(raw.name || '').trim();
    const id = String(
      raw.id ||
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
    ).trim();
    if (!id || !name) {
      errors.push({ index: i, id, error: 'id va name majburiy' });
      continue;
    }
    const category = (['foundation', 'walls', 'roofs', 'doors', 'windows', 'interior', 'yard', 'vehicles', 'extras'].includes(String(raw.category))
      ? String(raw.category)
      : 'extras') as HouseItemCategory;
    const stageNumber = Math.max(1, Math.min(6, Number(raw.stageNumber ?? raw.stage ?? HOUSE_CATEGORY_STAGE_MAP[category] ?? 1)));
    const price = Math.max(1, Math.min(500, Math.round(Number(raw.price ?? raw.coinPrice ?? 40))));

    const existing = repository.getHouseCatalogItem(id);
    if (existing) {
      if (overwrite) {
        repository.updateHouseCatalogItem(id, {
          name,
          category,
          stageNumber,
          price,
          description: raw.description ?? existing.description,
          tierRestriction: raw.tierRestriction ?? existing.tierRestriction,
          isActive: raw.isActive !== undefined ? Boolean(raw.isActive) : existing.isActive,
        });
        updated++;
      } else {
        errors.push({ index: i, id, error: 'Allaqachon mavjud (overwrite=false)' });
      }
      continue;
    }

    repository.addHouseCatalogItem({
      id,
      name,
      category,
      stageNumber,
      price,
      sortOrder: Number(raw.sortOrder) || repository.getHouseCatalog().length + 1,
      xpReward: Number(raw.xpReward) || Math.round(price * 0.9),
      description: raw.description || '',
      prerequisite: raw.prerequisite || undefined,
      prerequisites: Array.isArray(raw.prerequisites) ? raw.prerequisites : [],
      tierRestriction: raw.tierRestriction || 'ALL',
      zone: 'any',
      width: 1,
      depth: 1,
      height: 1.5,
      modelUrl: raw.modelUrl || undefined,
      thumbnailUrl: raw.thumbnailUrl || undefined,
      isActive: raw.isActive !== false,
    });
    created++;
  }

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin-01',
    adminUsername: req.adminUser?.username || 'system',
    action: 'IMPORT_HOUSE_CATALOG',
    targetType: 'GAME_CATALOG',
    details: { created, updated, errorCount: errors.length },
  });

  return res.json({
    success: true,
    message: `Import yakunlandi: ${created} ta qo‘shildi, ${updated} ta yangilandi.`,
    data: { created, updated, errors },
  });
});

/**
 * PUT /api/admin/games/house/catalog/:id
 */
adminRouter.put('/games/house/catalog/:id', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const id = String(req.params.id);
  const parse = createOrUpdateHouseSchema.safeParse(req.body);
  if (!parse.success) {
    return res.status(400).json({
      success: false,
      error: parse.error.errors[0]?.message || 'Noto‘g‘ri ma’lumotlar kiritildi.',
      details: parse.error.format(),
    });
  }

  const d = parse.data;
  const patch: Partial<HouseCatalogItem> = {};
  if (d.name !== undefined) patch.name = d.name;
  if (d.price !== undefined) patch.price = d.price;
  if (d.coinPrice !== undefined) patch.price = d.coinPrice;
  if (d.category !== undefined) patch.category = d.category;
  if (d.stageNumber !== undefined) patch.stageNumber = d.stageNumber;
  if (d.stage !== undefined && d.stageNumber === undefined) patch.stageNumber = d.stage;
  if (d.sortOrder !== undefined) patch.sortOrder = d.sortOrder;
  if (d.xpReward !== undefined) patch.xpReward = d.xpReward;
  if (d.description !== undefined) patch.description = d.description;
  if (d.prerequisites !== undefined) {
    patch.prerequisites = d.prerequisites;
    patch.prerequisite = d.prerequisites[0] || '';
  } else if (d.prerequisite !== undefined) {
    patch.prerequisite = d.prerequisite || '';
    patch.prerequisites = d.prerequisite ? [d.prerequisite] : [];
  }
  if (d.dependencyLabel !== undefined) patch.dependencyLabel = d.dependencyLabel;
  if (d.tierRestriction !== undefined) patch.tierRestriction = d.tierRestriction;
  if (d.defaultColor !== undefined) patch.defaultColor = d.defaultColor || undefined;
  if (d.modelUrl !== undefined) patch.modelUrl = d.modelUrl || undefined;
  if (d.modelLodUrl !== undefined) patch.modelLodUrl = d.modelLodUrl || undefined;
  if (d.thumbnailUrl !== undefined) patch.thumbnailUrl = d.thumbnailUrl || undefined;
  if (d.scale !== undefined) patch.scale = d.scale;
  if (d.posX !== undefined) patch.posX = d.posX;
  if (d.posY !== undefined) patch.posY = d.posY;
  if (d.posZ !== undefined) patch.posZ = d.posZ;
  if (d.rotX !== undefined) patch.rotX = d.rotX;
  if (d.rotY !== undefined) patch.rotY = d.rotY;
  if (d.rotZ !== undefined) patch.rotZ = d.rotZ;
  if (d.badge !== undefined) patch.badge = d.badge;
  if (d.discountPercent !== undefined) patch.discountPercent = d.discountPercent;
  if (d.discountEndsAt !== undefined) patch.discountEndsAt = d.discountEndsAt;
  if (d.isActive !== undefined) patch.isActive = d.isActive;

  const success = repository.updateHouseCatalogItem(id, patch);
  if (!success) {
    return res.status(404).json({
      success: false,
      error: `IDsi "${id}" bo‘lgan buyum katalogda topilmadi.`,
    });
  }

  const updatedItem = repository.getHouseCatalogItem(id);

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin-01',
    adminUsername: req.adminUser?.username || 'system',
    action: 'UPDATE_HOUSE_CATALOG_ITEM',
    targetType: 'GAME_CATALOG',
    targetId: id,
    details: updatedItem ? { id: updatedItem.id, price: updatedItem.price, isActive: updatedItem.isActive } : { id },
  });

  return res.json({
    success: true,
    message: 'Buyum muvaffaqiyatli yangilandi.',
    data: updatedItem ? toHouseCatalogDto(updatedItem, repository.getHouseCatalog()) : null,
  });
});

/**
 * POST /api/admin/games/house/catalog/:id/duplicate
 */
adminRouter.post('/games/house/catalog/:id/duplicate', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const id = String(req.params.id);
  const clone = repository.duplicateHouseCatalogItem(id);
  if (!clone) {
    return res.status(404).json({ success: false, error: 'Nusxa olinadigan buyum topilmadi.' });
  }
  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin-01',
    adminUsername: req.adminUser?.username || 'system',
    action: 'DUPLICATE_HOUSE_CATALOG_ITEM',
    targetType: 'GAME_CATALOG',
    targetId: clone.id,
    details: { sourceId: id },
  });
  return res.status(201).json({
    success: true,
    message: 'Buyum nusxasi yaratildi (nofaol qoralama holatida).',
    data: toHouseCatalogDto(clone, repository.getHouseCatalog()),
  });
});

/**
 * DELETE /api/admin/games/house/catalog/:id
 * Soft delete if owned by any student, hard delete if unused
 */
adminRouter.delete('/games/house/catalog/:id', adminAuth, async (req: AuthenticatedAdminRequest, res: Response) => {
  const id = String(req.params.id);
  const result = await repository.deleteHouseCatalogItem(id);
  if (!result.success) {
    return res.status(404).json({ success: false, error: result.error || 'Buyum topilmadi.' });
  }

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin-01',
    adminUsername: req.adminUser?.username || 'system',
    action: 'DELETE_HOUSE_CATALOG_ITEM',
    targetType: 'GAME_CATALOG',
    targetId: id,
    details: result,
  });

  return res.json({
    success: true,
    message:
      result.mode === 'soft'
        ? `Buyum ${result.usedByCount || 1} ta o‘quvchi tomonidan sotib olingani uchun yumshoq o‘chirildi (nofaol).`
        : 'Buyum bazadan butunlay o‘chirildi.',
    data: result,
  });
});




