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
import { inspectImageMagicBytes, uploadToStorage, resolvePublicBaseUrl, FILE_LIMITS } from '../../utils/cloudStorage.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: FILE_LIMITS.IMAGE },
});

export const adminRouter = Router();

const ADMIN_API_KEY = process.env.ADMIN_API_KEY || 'mathcity_admin_master_secret_2026';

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
// Supports JWT session token and master secret fallback
// Rejects ordinary student accounts
// ---------------------------------------------------------------------------
export function adminAuth(req: AuthenticatedAdminRequest, res: Response, next: Function) {
  const authHeader = req.headers['authorization'] || req.headers['x-admin-key'];
  if (!authHeader) {
    return res.status(401).json({
      success: false,
      error: 'Administrator ruxsati talab qilinadi. Iltimos, tizimga kiring.',
    });
  }

  const rawToken = authHeader.toString().replace('Bearer ', '').trim();

  // 1. Direct API Key check (for CLI / legacy automation)
  if (rawToken === ADMIN_API_KEY) {
    const admin = adminStore.getAdmin();
    req.adminUser = {
      id: admin.id,
      username: admin.username,
      role: admin.role,
      mustChangePassword: admin.mustChangePassword,
    };
    return next();
  }

  // 2. JWT Admin Session verification
  try {
    const decoded = jwt.verify(rawToken, config.jwtSecret) as any;
    if (decoded && (decoded.role === 'SUPER_ADMIN' || decoded.role === 'ADMIN')) {
      req.adminUser = {
        id: decoded.id || 'admin-mirzobek-01',
        username: decoded.username || 'mirzobek',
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
// Default development login: mirzobek / mirzobek
// ---------------------------------------------------------------------------
adminRouter.post('/login', (req: Request, res: Response) => {
  const clientIp = ((req.headers['x-forwarded-for'] as string) || req.ip || '127.0.0.1').split(',')[0].trim();
  if (securityStore.isIpBlocked(clientIp)) {
    return res.status(403).json({
      success: false,
      error: 'Xavfsizlik tizimi: Sizning IP manzilingiz bloklangan. 15 daqiqadan so‘ng qayta urinib ko‘ring yoki bosh administratorga murojaat qiling.',
    });
  }

  const { username, login, email, password, apiKey, twoFactorCode } = req.body;
  const identifier = username || login || email;

  // Legacy API Key direct login
  if (apiKey && apiKey.trim() === ADMIN_API_KEY) {
    const admin = adminStore.getAdmin();
    const token = jwt.sign(
      { id: admin.id, username: admin.username, email: admin.email, role: admin.role, mustChangePassword: admin.mustChangePassword },
      config.jwtSecret,
      { expiresIn: '24h' }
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
        expiresIn: '24h',
      },
    });
  }

  // Username/email and password login
  if (!identifier || !password) {
    return res.status(400).json({
      success: false,
      error: 'Administrator foydalanuvchi nomi (yoki email) va parolini kiriting.',
    });
  }

  const result = adminStore.verifyCredentials(identifier.toString().trim(), password.toString().trim());
  if (!result.success || !result.admin) {
    const failStatus = securityStore.recordFailedLogin(clientIp, identifier.toString().trim());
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
    { expiresIn: '24h' }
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
      expiresIn: '24h',
    },
  });
});

adminRouter.post('/change-password', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const { oldPassword, newPassword } = req.body;
  if (!oldPassword || !newPassword) {
    return res.status(400).json({
      success: false,
      error: 'Eski parol va yangi parolni kiriting.',
    });
  }

  const result = adminStore.changePassword(oldPassword, newPassword);
  if (!result.success) {
    return res.status(400).json({
      success: false,
      error: result.error || 'Parolni o‘zgartirishda xatolik yuz berdi.',
    });
  }

  const admin = adminStore.getAdmin();
  const newToken = jwt.sign(
    { id: admin.id, username: admin.username, role: admin.role, mustChangePassword: false },
    config.jwtSecret,
    { expiresIn: '24h' }
  );

  return res.json({
    success: true,
    message: 'Administrator paroli muvaffaqiyatli yangilandi.',
    data: {
      token: newToken,
      mustChangePassword: false,
    },
  });
});

adminRouter.post('/logout', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'mirzobek',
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
          } catch (_) {}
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
        priceYearlyUzs: 250000,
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
    adminUsername: req.adminUser?.username || 'mirzobek',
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

  const { coins, xp, proDays, reason } = req.body;
  if (!reason || !reason.trim()) {
    return res.status(400).json({ success: false, error: 'Bonus berish sababi kiritilishi shart.' });
  }

  const coinsAdded = Number(coins) || 0;
  const xpAdded = Number(xp) || 0;
  const daysAdded = Number(proDays) || 0;

  if (coinsAdded <= 0 && xpAdded <= 0 && daysAdded <= 0) {
    return res.status(400).json({ success: false, error: 'Kamida bitta bonus turi (Coin, XP yoki Pro kun) kiritilishi shart.' });
  }

  if (coinsAdded > 0) {
    repository.creditCoins(user.id, coinsAdded, reason);
  }
  if (xpAdded > 0) {
    repository.addXP(user.id, xpAdded);
  }
  if (daysAdded > 0) {
    const now = Date.now();
    let currentExpiry = now;
    if (user.subscription.status === 'PRO_ACTIVE' && user.subscription.proExpiresAt) {
      currentExpiry = Math.max(now, new Date(user.subscription.proExpiresAt).getTime());
    }
    const newExpiry = new Date(currentExpiry + daysAdded * 24 * 3600 * 1000).toISOString();
    user.subscription.status = 'PRO_ACTIVE';
    user.subscription.proExpiresAt = newExpiry;
    user.subscription.planName = 'Admin Bonus PRO';
    user.subscription.priceMonthlyUzs = 0;
  }

  bonusStore.recordBonus({
    userId: user.id,
    studentName: user.displayName,
    studentUsername: user.username || '—',
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'mirzobek',
    coinsGranted: coinsAdded,
    xpGranted: xpAdded,
    proDaysGranted: daysAdded,
    reason: reason.trim(),
  });

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'mirzobek',
    action: 'GRANT_STUDENT_BONUS',
    targetType: 'STUDENT',
    targetId: user.id,
    details: { coinsAdded, xpAdded, daysAdded, reason },
  });

  return res.json({
    success: true,
    message: 'O‘quvchiga bonus muvaffaqiyatli berildi.',
    data: {
      id: user.id,
      coinBalance: user.coinBalance,
      totalXP: user.totalXP,
      subscription: user.subscription,
    },
  });
});

// 1. Grant Plan (Pro / Max: 1 month / 1 year)
adminRouter.post('/students/:id/grant-plan', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const studentId = String(req.params.id);
  const user = repository.getUserById(studentId);
  if (!user) {
    return res.status(404).json({ success: false, error: 'O‘quvchi hisobi topilmadi.' });
  }

  const { plan, duration, customDays, reason } = req.body;
  const targetPlan: 'PRO' | 'MAX' = plan === 'MAX' ? 'MAX' : 'PRO';
  const isYearly = duration === '1_YEAR' || duration === 'YEARLY';
  const durationType = isYearly ? 'YEARLY' : 'MONTHLY';
  const effectiveReason = (reason || `Admin tomonidan berilgan ${targetPlan} obunasi`).trim();

  const days = customDays ? Number(customDays) : (isYearly ? 365 : 30);
  const result = repository.upgradeUserPlan(user.id, targetPlan, durationType, {
    customDays: days,
    adminGranted: true,
  });

  bonusStore.recordBonus({
    userId: user.id,
    studentName: user.displayName,
    studentUsername: user.username || '—',
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'mirzobek',
    coinsGranted: 0,
    xpGranted: 0,
    proDaysGranted: days,
    reason: `[ADMIN_GRANT_${targetPlan}] ${effectiveReason}`,
  });

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'mirzobek',
    action: targetPlan === 'MAX' ? 'GRANT_MAX_PLAN' : 'GRANT_PRO_PLAN',
    targetType: 'USER',
    targetId: user.id,
    details: { plan: targetPlan, duration: durationType, days, reason: effectiveReason },
  });

  // Real-time WebSocket emission to user's app
  supportSocketManager.sendToUser(user.id, {
    type: 'plan_granted',
    plan: targetPlan,
    planExpiresAt: result.planExpiresAt,
    daysRemaining: result.daysRemaining,
    badgeText: targetPlan,
    message: `Tabriklaymiz! Sizga admin tomonidan MathCity ${targetPlan === 'MAX' ? 'Max' : 'Pro'} tarifi taqdim etildi! 🎉`,
  });

  return res.json({
    success: true,
    message: `O‘quvchiga ${targetPlan} tarifi muvaffaqiyatli berildi.`,
    data: {
      userId: user.id,
      plan: targetPlan,
      planExpiresAt: result.planExpiresAt,
      daysRemaining: result.daysRemaining,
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
    adminUsername: req.adminUser?.username || 'mirzobek',
    coinsGranted: coinsNum,
    xpGranted: 0,
    proDaysGranted: 0,
    reason: `[ADMIN_COINS] ${effectiveReason}`,
  });

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'mirzobek',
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
      adminUsername: req.adminUser?.username || 'mirzobek',
      coinsGranted: coinsNum,
      xpGranted: 0,
      proDaysGranted: 0,
      reason: `[BULK_COINS] ${effectiveReason}`,
    });
  }

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'mirzobek',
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
  imageUrl: z.string().url().optional(),
});

adminRouter.get(['/support/conversations', '/support/threads'], adminAuth, async (req: Request, res: Response) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const filter = typeof req.query.filter === 'string' ? req.query.filter : 'all';
    const rawThreads = await repository.getAllSupportThreads({ search, filter });
    const onlineIds = new Set(repository.getOnlineUsers(30).users.map((u) => u.id));
    const threads = rawThreads.map((t) => ({
      ...t,
      isOnline: supportSocketManager.isUserOnline(t.userId) || onlineIds.has(t.userId),
    }));
    return res.json({ success: true, data: threads });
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

      const hadUnreadUserMsgs = messages.some((m) => m.senderRole === 'USER' && m.status !== 'READ');
      if (!cursor) {
        await repository.markSupportMessagesRead(userId, 'USER');
        if (hadUnreadUserMsgs) {
          supportSocketManager.sendToUser(userId, { type: 'support:messages_read', userId });
        }
      }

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
  ['/support/:threadId/messages', '/support/threads/:threadId/reply', '/support/threads/:threadId/messages'],
  adminAuth,
  (req, res, next) => {
    upload.fields([
      { name: 'image', maxCount: 1 },
      { name: 'file', maxCount: 1 },
    ])(req, res, (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({ success: false, error: 'Rasm hajmi 5 MB dan oshmasligi kerak.' });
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
    const file = files?.image?.[0] || files?.file?.[0] || (req as any).file;
    const hasImage = Boolean(file && file.buffer && file.buffer.length > 0);

    const rawMessage = String(
      parsedBody.data.text ??
      parsedBody.data.message ??
      parsedBody.data.body ??
      parsedBody.data.content ??
      ''
    ).trim();

    if (!hasImage && !rawMessage && !parsedBody.data.imageUrl) {
      return res.status(400).json({ success: false, error: 'Xabar matni yoki rasm biriktirilishi shart.' });
    }

    let attachmentUrl: string | undefined = parsedBody.data.imageUrl;
    let attachmentMime: string | undefined;
    let attachmentSize: number | undefined;
    let attachmentWidth: number | undefined;
    let attachmentHeight: number | undefined;
    let msgType: 'text' | 'image' = attachmentUrl ? 'image' : 'text';

    if (hasImage) {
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
      notifyUserOnAdminSupportMessage(user, msg).catch(() => {});

      return res.status(201).json({ success: true, data: msg });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminRouter.post(['/support/:threadId/read', '/support/threads/:threadId/read'], adminAuth, async (req: Request, res: Response) => {
  const threadOrUserId = String(req.params.threadId);
  try {
    const userId = await repository.resolveSupportUserIdAsync(threadOrUserId);
    await repository.markSupportMessagesRead(userId, 'USER');
    supportSocketManager.sendToUser(userId, { type: 'support:messages_read', userId });
    supportSocketManager.sendToAdmins({ type: 'thread_read', userId });
    return res.json({ success: true });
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
    } catch (_) {}
  }
  return res.json({ success: true, status, userId });
});

// ---------------------------------------------------------------------------
// ADMIN USER ACTIONS (COINS, XP, SUBSCRIPTIONS)
// ---------------------------------------------------------------------------

// 1. Grant/Deduct Coins
adminRouter.post(['/users/:id/coins', '/students/:id/coins', '/students/:id/bonus'], adminAuth, async (req: AuthenticatedAdminRequest, res: Response) => {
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

// 3. Grant Plan (Pro / Max)
adminRouter.post(['/users/:id/subscription', '/students/:id/grant-plan'], adminAuth, async (req: AuthenticatedAdminRequest, res: Response) => {
  const userId = String(req.params.id);
  const user = repository.getUserById(userId);
  if (!user) return res.status(404).json({ success: false, error: 'Foydalanuvchi topilmadi.' });

  const rawPlan = String(req.body.plan || req.body.tier || 'PRO').toUpperCase();
  const plan: 'PRO' | 'MAX' = rawPlan === 'MAX' ? 'MAX' : 'PRO';
  const rawPeriod = String(req.body.period || req.body.planType || 'MONTHLY').toUpperCase();
  const period: 'MONTHLY' | 'YEARLY' = rawPeriod.includes('YEAR') ? 'YEARLY' : 'MONTHLY';
  const reason = String(req.body.reason || 'Admin tomonidan taqdim etildi').trim();

  const result = repository.upgradeUserPlan(user.id, plan, period, {
    adminGranted: true,
    provider: 'ADMIN',
  });

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'admin',
    action: 'GRANT_SUBSCRIPTION',
    targetType: 'USER',
    targetId: user.id,
    details: { plan, period, reason, expiresAt: result.planExpiresAt },
  });

  // Real-time broadcast to user client
  supportSocketManager.sendToUser(user.id, {
    type: 'user_updated',
    data: {
      plan,
      isProActive: true,
      isMaxActive: plan === 'MAX',
      planExpiresAt: result.planExpiresAt,
    },
  });

  // Optional: add a system message in support chat
  try {
    await repository.createSupportMessage(
      user.id,
      'ADMIN',
      `Sizga administrator tomonidan MathCity ${plan} (${period === 'YEARLY' ? '1 Yillik' : '1 Oylik'}) tarifi taqdim etildi 🎉`,
      { type: 'system' }
    );
  } catch (_) { }

  return res.json({
    success: true,
    data: {
      userId: user.id,
      plan,
      period,
      planExpiresAt: result.planExpiresAt,
      daysRemaining: result.daysRemaining,
      message: `MathCity ${plan} (${period === 'YEARLY' ? '1 yillik' : '1 oylik'}) muvaffaqiyatli taqdim etildi!`,
    },
  });
});

// 3B. Gift Plan (Pro / Max with custom days, recorded as GIFT transaction with 0 revenue)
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

  const result = repository.upgradeUserPlan(user.id, plan, period, {
    customDays: days,
    adminGranted: true,
    provider: 'GIFT',
  });

  // Record in payments ledger as GIFT (0 UZS — strictly excluded from paid revenue)
  const giftTx = paymentDataStore.recordTransaction({
    orderId: `gift_${user.id.slice(0, 6)}_${Date.now()}`,
    userId: user.id,
    amountUzs: 0,
    feeUzs: 0,
    netAmountUzs: 0,
    status: 'GIFT',
    paymentMethod: 'GIFT',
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
    adminUsername: req.adminUser?.username || 'mirzobek',
    coinsGranted: 0,
    xpGranted: 0,
    proDaysGranted: days,
    reason: `[GIFT_${plan}_${days}d] ${reason}`,
  });

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'mirzobek',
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
  } catch (_) {}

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

// 4. Revoke Plan
adminRouter.post(['/users/:id/subscription/revoke', '/students/:id/revoke-plan'], adminAuth, async (req: AuthenticatedAdminRequest, res: Response) => {
  const userId = String(req.params.id);
  const user = repository.getUserById(userId);
  if (!user) return res.status(404).json({ success: false, error: 'Foydalanuvchi topilmadi.' });

  repository.cancelSubscription(user.id);

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'admin',
    action: 'REVOKE_SUBSCRIPTION',
    targetType: 'USER',
    targetId: user.id,
    details: { reason: req.body.reason || 'Admin tomonidan bekor qilindi' },
  });

  supportSocketManager.sendToUser(user.id, {
    type: 'user_updated',
    data: {
      plan: 'FREE',
      isProActive: false,
      isMaxActive: false,
    },
  });

  return res.json({
    success: true,
    data: {
      userId: user.id,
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

  const resetToken = `rst-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const tempCode = Math.floor(100000 + Math.random() * 900000).toString();
  const expiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();

  repository.setResetToken(user.email, resetToken, expiresAt);

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'mirzobek',
    action: 'RESET_STUDENT_PASSWORD',
    targetType: 'STUDENT',
    targetId: user.id,
    details: { username: user.username, email: user.email, tempCode },
  });

  return res.json({
    success: true,
    message: 'Parolni tiklash kodi va havolasi yaratildi.',
    data: {
      tempCode,
      resetToken,
      resetLink: `https://mathcity.ai/reset-password?token=${resetToken}`,
      expiresAt,
    },
  });
});

adminRouter.delete('/students/:id', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const studentId = String(req.params.id);
  const user = repository.getUserById(studentId);
  if (!user) {
    return res.status(404).json({ success: false, error: 'O‘quvchi hisobi topilmadi.' });
  }

  const username = user.username || user.email;
  const deleted = repository.deleteUser(studentId);
  if (!deleted) {
    return res.status(500).json({ success: false, error: 'Foydalanuvchini o‘chirishda xatolik yuz berdi.' });
  }

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'mirzobek',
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
    adminUsername: req.adminUser?.username || 'mirzobek',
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
    adminUsername: req.adminUser?.username || 'mirzobek',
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
adminRouter.get('/finance/overview', adminAuth, (req: Request, res: Response) => {
  const users = repository.getAllUsers();
  const proSubscribers = users.filter((u) => repository.isUserPro(u) && !repository.isUserMax(u)).length;
  const maxSubscribers = users.filter((u) => repository.isUserMax(u)).length;
  const transactions = paymentDataStore.getAllTransactions();
  const successfulTx = transactions.filter((t) => t.status === 'SUCCESS' && t.paymentMethod !== 'GIFT' && t.amountUzs > 0);
  const failedTx = transactions.filter((t) => t.status === 'FAILED');

  const commissionPct = platformConfigStore.getSettings().paymentCommissionPercent;
  const totalCardRevenue = successfulTx.reduce((sum, t) => sum + t.amountUzs, 0);
  const verifiedRevenueUzs = totalCardRevenue;
  const totalFeesUzs = Math.round((verifiedRevenueUzs * commissionPct) / 100);
  const netProceedsUzs = verifiedRevenueUzs - totalFeesUzs;

  // Admin-granted statistics (distinct from organic customer payments)
  const bonuses = bonusStore.getAllRecords();
  const adminGrantedPlans = bonuses.filter((b: any) => (b.proDaysGranted && b.proDaysGranted > 0) || b.reason?.includes('ADMIN_GRANT'));
  const adminGrantedCoinsTotal = bonuses.reduce((sum: number, b: any) => sum + (b.coinsGranted || 0), 0);

  return res.json({
    success: true,
    data: {
      verifiedRevenueUzs,
      totalFeesUzs,
      netProceedsUzs,
      commissionPercent: commissionPct,
      proSubscribers,
      maxSubscribers,
      totalSubscribers: proSubscribers + maxSubscribers,
      successfulTransactionsCount: successfulTx.length,
      failedTransactionsCount: failedTx.length,
      ownerMaskedCard: paymentDataStore.ownerMaskedCard,
      planPriceUzs: 29000,
      adminGranted: {
        label: 'Admin tomonidan berilgan',
        plansCount: adminGrantedPlans.length,
        totalCoinsGranted: adminGrantedCoinsTotal,
        recentBonusesCount: bonuses.length,
      },
    },
  });
});

// Real-Time PRO & MAX Revenue Analytics Endpoints
adminRouter.get('/revenue/overview', adminAuth, (req: Request, res: Response) => {
  const rawRange = ((req.query.range || 'all') as string).toLowerCase();
  const range: 'today' | '7d' | '30d' | 'all' =
    rawRange === 'today' || rawRange === '7d' || rawRange === '30d' ? rawRange : 'all';
  const users = repository.getAllUsers();
  const overview = paymentDataStore.getRevenueOverview(range, users, (u) => repository.getUserPlan(u));
  return res.json({
    success: true,
    data: overview,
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
    repository.upgradeUserPlan(user.id, tier, cycle, {
      provider: method,
      orderId: tx.transactionId || tx.id,
    });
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
  const range: 'today' | '7d' | '30d' | 'all' =
    rawRange === 'today' || rawRange === '7d' || rawRange === '30d' ? rawRange : 'all';
  const users = repository.getAllUsers();
  const overview = paymentDataStore.getRevenueOverview(range, users, (u) => repository.getUserPlan(u));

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

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="mathcity-revenue-${range}.csv"`);
  return res.send(`\uFEFF${header}\n${rows.join('\n')}`);
});

adminRouter.get('/payments/transactions', adminAuth, (req: Request, res: Response) => {
  const transactions = paymentDataStore.getAllTransactions();
  return res.json({
    success: true,
    data: {
      transactions,
      payoutDestination: paymentDataStore.ownerMaskedCard,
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
    adminUsername: req.adminUser?.username || 'mirzobek',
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
    adminUsername: req.adminUser?.username || 'mirzobek',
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
    adminUsername: req.adminUser?.username || 'mirzobek',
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
    adminUsername: req.adminUser?.username || 'mirzobek',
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
    adminUsername: req.adminUser?.username || 'mirzobek',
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
    adminUsername: req.adminUser?.username || 'mirzobek',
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
    adminUsername: req.adminUser?.username || 'mirzobek',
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
adminRouter.get('/announcements', adminAuth, (_req: Request, res: Response) => {
  const list = repository.getAllAnnouncements();
  return res.json({
    success: true,
    data: list,
  });
});

adminRouter.post('/announcements', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const {
    title,
    text,
    imageUrl,
    buttonText,
    buttonRoute,
    buttonAction,
    type,
    startDate,
    startAt,
    endDate,
    endAt,
    delaySeconds,
    showDelaySeconds,
    autoCloseSeconds,
    priority,
    audience,
    frequency,
    showCloseButton,
    maxShowsPerSession,
    repeatIntervalMinutes,
    maxDailyShows,
    animationType,
    discountPercent,
    discountPrice,
    originalPrice,
    isActive,
    design,
  } = req.body;

  if (!title || !text) {
    return res.status(400).json({
      success: false,
      error: 'E‘lon nomi va matnini kiritish majburiy.',
    });
  }

  const resolvedDelay = Number.isFinite(Number(delaySeconds))
    ? Number(delaySeconds)
    : Number.isFinite(Number(showDelaySeconds))
      ? Number(showDelaySeconds)
      : 0;

  const resolvedAutoClose =
    autoCloseSeconds === undefined || autoCloseSeconds === null || autoCloseSeconds === ''
      ? 0
      : Number(autoCloseSeconds);

  const item = repository.createAnnouncement({
    title: String(title).trim(),
    text: String(text).trim(),
    imageUrl: imageUrl ? String(imageUrl).trim() : undefined,
    buttonText: buttonText ? String(buttonText).trim() : undefined,
    buttonRoute: buttonRoute ? String(buttonRoute).trim() : (buttonAction ? String(buttonAction).trim() : undefined),
    buttonAction: buttonAction ? String(buttonAction).trim() : (buttonRoute ? String(buttonRoute).trim() : undefined),
    type: type || 'ANNOUNCEMENT',
    startDate: startDate || startAt || new Date().toISOString(),
    endDate: endDate || endAt || undefined,
    delaySeconds: Number.isFinite(resolvedDelay) ? Math.max(0, Math.round(resolvedDelay)) : 0,
    autoCloseSeconds: Number.isFinite(resolvedAutoClose) ? Math.max(0, Math.round(resolvedAutoClose)) : 0,
    priority: Number.isFinite(Number(priority)) ? Math.round(Number(priority)) : 0,
    audience: audience || design?.audience || 'all',
    frequency: frequency || design?.dismissOptions?.frequency || 'every_open',
    showCloseButton: showCloseButton !== false && showCloseButton !== 'false',
    maxShowsPerSession: Number.isFinite(Number(maxShowsPerSession))
      ? Math.max(1, Math.min(20, Math.round(Number(maxShowsPerSession))))
      : 2,
    repeatIntervalMinutes: Number.isFinite(Number(repeatIntervalMinutes))
      ? Math.max(1, Math.min(1440, Math.round(Number(repeatIntervalMinutes))))
      : 15,
    maxDailyShows:
      maxDailyShows === undefined || maxDailyShows === null || maxDailyShows === ''
        ? null
        : Math.max(1, Math.round(Number(maxDailyShows))),
    animationType:
      animationType === 'bottom_sheet' || animationType === 'top_slide' || animationType === 'zoom'
        ? animationType
        : 'zoom',
    discountPercent: discountPercent !== undefined && discountPercent !== '' ? Number(discountPercent) : undefined,
    discountPrice: discountPrice !== undefined && discountPrice !== '' ? Number(discountPrice) : undefined,
    originalPrice: originalPrice !== undefined && originalPrice !== '' ? Number(originalPrice) : undefined,
    isActive: isActive !== false && isActive !== 'false',
    design: design || undefined,
  });

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'mirzobek',
    action: 'CREATE_ANNOUNCEMENT',
    targetType: 'ANNOUNCEMENT',
    targetId: item.id,
    details: { title: item.title, type: item.type },
  });

  return res.status(201).json({
    success: true,
    data: item,
  });
});

adminRouter.put('/announcements/:id', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const annId = String(req.params.id);
  try {
    const body = { ...req.body };
    if (body.priority !== undefined) body.priority = Math.round(Number(body.priority) || 0);
    if (body.delaySeconds !== undefined) body.delaySeconds = Math.max(0, Math.round(Number(body.delaySeconds) || 0));
    if (body.autoCloseSeconds !== undefined && body.autoCloseSeconds !== '') {
      body.autoCloseSeconds = Math.max(0, Math.round(Number(body.autoCloseSeconds) || 0));
    }
    if (body.maxShowsPerSession !== undefined) {
      body.maxShowsPerSession = Math.max(1, Math.min(20, Math.round(Number(body.maxShowsPerSession) || 2)));
    }
    if (body.repeatIntervalMinutes !== undefined) {
      body.repeatIntervalMinutes = Math.max(1, Math.min(1440, Math.round(Number(body.repeatIntervalMinutes) || 15)));
    }
    if (body.maxDailyShows === '' || body.maxDailyShows === null) {
      body.maxDailyShows = null;
    } else if (body.maxDailyShows !== undefined) {
      body.maxDailyShows = Math.max(1, Math.round(Number(body.maxDailyShows) || 1));
    }
    const item = repository.updateAnnouncement(annId, body);
    adminStore.logAction({
      adminId: req.adminUser?.id || 'admin',
      adminUsername: req.adminUser?.username || 'mirzobek',
      action: 'UPDATE_ANNOUNCEMENT',
      targetType: 'ANNOUNCEMENT',
      targetId: item.id,
      details: { title: item.title },
    });
    return res.json({ success: true, data: item });
  } catch (err: any) {
    return res.status(404).json({ success: false, error: err.message || 'E‘lon topilmadi.' });
  }
});

adminRouter.delete('/announcements/:id', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const annId = String(req.params.id);
  const success = repository.deleteAnnouncement(annId);
  if (!success) {
    return res.status(404).json({ success: false, error: 'E‘lon topilmadi.' });
  }
  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'mirzobek',
    action: 'DELETE_ANNOUNCEMENT',
    targetType: 'ANNOUNCEMENT',
    targetId: annId,
  });
  return res.json({ success: true, message: 'E‘lon o‘chirildi.' });
});

adminRouter.patch('/announcements/:id/toggle', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const annId = String(req.params.id);
  const item = repository.getAnnouncementById(annId);
  if (!item) {
    return res.status(404).json({ success: false, error: 'E‘lon topilmadi.' });
  }
  const updated = repository.updateAnnouncement(annId, { isActive: !item.isActive });
  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'mirzobek',
    action: 'TOGGLE_ANNOUNCEMENT',
    targetType: 'ANNOUNCEMENT',
    targetId: annId,
    details: { isActive: updated.isActive },
  });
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
    adminUsername: req.adminUser?.username || 'mirzobek',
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
    adminUsername: req.adminUser?.username || 'mirzobek',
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
    adminUsername: req.adminUser?.username || 'mirzobek',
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
    adminUsername: req.adminUser?.username || 'mirzobek',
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
  return res.json({
    success: true,
    data: bonusStore.getAllRecords(),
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
      twoFactorSecret: securityStore.twoFactorSecret,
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
    adminUsername: req.adminUser?.username || 'mirzobek',
    action: 'TOGGLE_2FA',
    targetType: 'SECURITY',
    details: { is2FAEnabled: securityStore.is2FAEnabled },
  });

  return res.json({
    success: true,
    message: securityStore.is2FAEnabled ? '2FA autentifikatsiya muvaffaqiyatli yoqildi.' : '2FA autentifikatsiya o‘chirildi.',
    data: {
      is2FAEnabled: securityStore.is2FAEnabled,
      twoFactorSecret: securityStore.twoFactorSecret,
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
  discountPercent: z.number().min(0).max(100).optional(),
  durationDays: z.number().min(1).max(365).optional(),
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
 * Retrieve all 80+ items in the house building catalog for admin management
 */
adminRouter.get('/games/house/catalog', adminAuth, (_req: AuthenticatedAdminRequest, res: Response) => {
  const catalog = repository.getHouseCatalog();
  return res.json({
    success: true,
    data: catalog,
    total: catalog.length,
  });
});

const updateHouseItemSchema = z.object({
  name: z.string().min(1).optional(),
  coinPrice: z.number().int().min(1).max(5000).optional(),
  price: z.number().int().min(1).max(5000).optional(),
  category: z.enum(['foundation', 'walls', 'roofs', 'doors', 'windows', 'interior', 'yard', 'vehicles', 'extras']).optional(),
  stageNumber: z.number().int().min(1).max(6).optional(),
});

/**
 * PUT /api/admin/games/house/catalog/:id
 * Update an item's price or attributes
 */
adminRouter.put('/games/house/catalog/:id', adminAuth, (req: AuthenticatedAdminRequest, res: Response) => {
  const id = String(req.params.id);
  const parse = updateHouseItemSchema.safeParse(req.body);
  if (!parse.success) {
    return res.status(400).json({
      success: false,
      error: 'Noto‘g‘ri ma’lumotlar kiritildi.',
      details: parse.error.format(),
    });
  }

  const patch: Partial<import('../../config/houseBuildingCatalog.js').HouseCatalogItem> = {};
  if (parse.data.name) patch.name = parse.data.name;
  if (parse.data.price !== undefined) patch.price = parse.data.price;
  if (parse.data.coinPrice !== undefined) patch.price = parse.data.coinPrice;
  if (parse.data.category) patch.category = parse.data.category;
  if (parse.data.stageNumber) patch.stageNumber = parse.data.stageNumber;

  const success = repository.updateHouseCatalogItem(id, patch);
  if (!success) {
    return res.status(404).json({
      success: false,
      error: `IDsi "${id}" bo‘lgan buyum katalogda topilmadi.`,
    });
  }

  const updatedItem = repository.getHouseCatalogItem(id);

  adminStore.logAction({
    adminId: req.adminUser?.id || 'admin',
    adminUsername: req.adminUser?.username || 'admin',
    action: 'UPDATE_HOUSE_CATALOG_ITEM',
    targetType: 'GAME_CATALOG',
    targetId: id,
    details: updatedItem ? { ...updatedItem } : { id },
  });

  return res.json({
    success: true,
    message: 'Buyum muvaffaqiyatli yangilandi.',
    data: updatedItem,
  });
});




