import { Router, Response } from 'express';
import { z } from 'zod';
import { authMiddleware, AuthenticatedRequest } from '../../middleware/auth.js';
import { repository } from '../../utils/repository.js';
import { getTashkentDateString } from '../../utils/tashkentTime.js';

export const profileRouter = Router();

/**
 * GET /api/profile/summary
 * Single source of truth for Profile stats:
 * - coins & totalXP (from central ledger)
 * - friendsCount (from real friendships)
 * - studyMinutesToday (from Asia/Tashkent dailyActivity heartbeat)
 * - completedLessonsCount & completedTopicsCount
 * - currentStreak & longestStreak (Asia/Tashkent midnight boundary)
 * - isPro (PRO_ACTIVE check)
 * - unlockedAchievementsCount
 */
profileRouter.get('/summary', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const studyMinutesToday = repository.getTodayStudyMinutes(user.id);
  const streak = repository.calculateStreak(user.id);
  const userPlan = repository.getUserPlan(user);
  const isPro = repository.isUserPro(user);
  const isMax = repository.isUserMax(user);
  const coinMultiplier = repository.getCoinMultiplier(user);
  const sub = repository.getSubscription(user.id);
  const rewardPreview = repository.getExerciseRewardPreview(user);

  const allLessons = repository.getLessons();
  const completedLessons = user.completedLessons || [];
  const completedLessonsCount = completedLessons.length;

  const completedTopicIds = new Set(
    allLessons.filter((l) => completedLessons.includes(l.id)).map((l) => l.chapterId || l.topicKey)
  );

  // Compute unified rank: coinBalance DESC -> totalXP DESC -> createdAt ASC
  const allUsers = repository.getAllUsers();
  const sortedUsers = [...allUsers].sort((a, b) => {
    const coinsA = a.coinBalance || 0;
    const coinsB = b.coinBalance || 0;
    if (coinsB !== coinsA) return coinsB - coinsA;
    const xpA = a.totalXP || 0;
    const xpB = b.totalXP || 0;
    if (xpB !== xpA) return xpB - xpA;
    const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return timeA - timeB;
  });
  const myIndex = sortedUsers.findIndex((u) => u.id === user.id);
  const rank = myIndex !== -1 ? myIndex + 1 : sortedUsers.length + 1;

  return res.json({
    success: true,
    data: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      coinBalance: user.coinBalance,
      coins: user.coinBalance,
      totalXP: user.totalXP,
      xp: user.totalXP,
      level: user.level || 1,
      rank,
      friendsCount: user.friendsCount || 0,
      studyMinutesToday,
      completedLessonsCount,
      completedTopicsCount: completedTopicIds.size,
      currentStreak: streak.currentStreak,
      longestStreak: streak.longestStreak,
      isPro,
      isMax,
      plan: userPlan,
      planExpiresAt: user.planExpiresAt || user.subscription?.proExpiresAt,
      coinMultiplier,
      xpMultiplier: (sub as any).xpMultiplier ?? (isMax ? 5 : (isPro ? 2 : 1)),
      subscription: sub,
      rewardPreview,
      badgeText: isMax ? 'MAX' : (isPro ? 'PRO' : ''),
      phone: user.phone,
      reminderSmsEnabled: user.reminderSmsEnabled ?? false,
      reminderSmsTime: user.reminderSmsTime || '19:00',
      unlockedAchievementsCount: (user.unlockedAchievements || []).length,
    },
  });
});

/**
 * GET /api/profile/weekly
 * Returns 7 days (Du, Se, Ch, Pa, Ju, Sh, Ya) with study minutes, lessons done, problems solved,
 * dynamic isToday highlight and current streak.
 */
profileRouter.get('/weekly', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const weeklyData = repository.getWeeklyActivity(user.id);
  return res.json({
    success: true,
    data: weeklyData,
  });
});

/**
 * GET /api/profile/study-history
 * Returns 7 days history + total study minutes.
 */
profileRouter.get('/study-history', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const history = repository.getStudyHistory7Days(user.id);
  return res.json({
    success: true,
    data: history,
  });
});

const heartbeatSchema = z.object({
  seconds: z.number().min(1).max(30).default(15),
});

/**
 * POST /api/profile/heartbeat & POST /api/activity/heartbeat
 * Logs foreground study activity in Asia/Tashkent timezone with 16-hour cap.
 */
profileRouter.post('/heartbeat', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const parse = heartbeatSchema.safeParse(req.body);
  const seconds = parse.success ? parse.data.seconds : 15;

  repository.updateUserActive(user.id);
  const result = repository.recordHeartbeat(user.id, seconds);
  return res.json({
    success: true,
    data: result,
  });
});

const updateSettingsSchema = z.object({
  soundEnabled: z.boolean().optional(),
  animationsEnabled: z.boolean().optional(),
  dailyReminderEnabled: z.boolean().optional(),
  reminderSmsEnabled: z.boolean().optional(),
  reminderTime: z.string().optional(),
  reminderSmsTime: z.string().optional(),
  phone: z.string().optional(),
});

/**
 * POST /api/profile/settings & PUT /api/profile/settings
 * Updates user settings, reminder preferences, and phone number
 */
profileRouter.all(['/settings', '/reminders'], authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const parse = updateSettingsSchema.safeParse(req.body);
  if (!parse.success) {
    return res.status(400).json({ success: false, error: 'Sozlamalar ma’lumotlari noto‘g‘ri' });
  }

  const {
    soundEnabled,
    animationsEnabled,
    dailyReminderEnabled,
    reminderSmsEnabled,
    reminderTime,
    reminderSmsTime,
    phone,
  } = parse.data;

  user.settings = user.settings || {
    soundEnabled: true,
    animationsEnabled: true,
    dailyReminderEnabled: true,
    reminderTime: '19:00',
    mode: user.mode || 'KIDS',
    theme: 'light',
  };

  if (soundEnabled !== undefined) user.settings.soundEnabled = soundEnabled;
  if (animationsEnabled !== undefined) user.settings.animationsEnabled = animationsEnabled;
  if (dailyReminderEnabled !== undefined) user.settings.dailyReminderEnabled = dailyReminderEnabled;
  if (reminderTime !== undefined) user.settings.reminderTime = reminderTime;

  if (reminderSmsEnabled !== undefined) {
    user.reminderSmsEnabled = reminderSmsEnabled;
  } else if (dailyReminderEnabled !== undefined) {
    user.reminderSmsEnabled = dailyReminderEnabled;
  }

  if (reminderSmsTime !== undefined) {
    user.reminderSmsTime = reminderSmsTime;
  } else if (reminderTime !== undefined) {
    user.reminderSmsTime = reminderTime;
  }

  if (phone !== undefined) {
    user.phone = phone.trim();
  }

  repository.updateUser(user.id, user);
  repository.persistUserToDatabase(user).catch(() => {});

  return res.json({
    success: true,
    message: 'Sozlamalar muvaffaqiyatli saqlandi',
    data: {
      settings: user.settings,
      phone: user.phone,
      reminderSmsEnabled: user.reminderSmsEnabled,
      reminderSmsTime: user.reminderSmsTime,
    },
  });
});
