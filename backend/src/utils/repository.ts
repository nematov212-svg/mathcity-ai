import bcrypt from 'bcryptjs';
import { prisma, isDatabaseHealthy } from '../db/client.js';
import { expireUserSubscriptionIfDue } from '../billing/billing.persistence.js';
import { config } from '../config/env.js';
import { platformConfigStore } from '../modules/admin/platformConfigStore.js';
import { supportSocketManager } from '../modules/support/support.socket.js';
import { aiQuotaStore } from '../modules/ai_teacher/aiQuotaStore.js';
import { gradeTestAnswers } from '../modules/lessons/gradeTestAnswers.js';

import {
  initialLessons,
  initialBuildings,
  initialDailyTasks,
  initialAchievements,
  LessonModel,
  BuildingModel,
  DailyTaskModel,
  AchievementModel,
  QuestionModel,
  SectionModel,
  GameCarModel,
  initialGameCars,
} from './dataStore.js';
import { curriculum220Lessons } from './curriculum220.js';
import {
  allCurriculumModules,
  grade1Part1Lessons,
  grade1Part2Lessons,
  allGrade1Lessons,
  CurriculumModule,
  CurriculumLesson,
  CurriculumQuestion,
} from './grade1Curriculum.js';
import { grade2Part1Lessons, grade2Part2Lessons } from './grade2Curriculum.js';

export interface LessonStepProgress {
  userId: string;
  lessonId: string;
  completedSteps: number;
  percent: number;
  xpGiven: number;
  isCompleted: boolean;
  completedAt?: string;
  bestPercent?: number;
  lastPercent?: number;
  attempts?: number;
  coinGiven?: boolean;
}
import { mathQuestionBank, archivedDemoQuestions, QuestionBankItem } from './questionBank.js';
import { AgeMode } from './age.js';
import {
  getTashkentDateString,
  getTashkentWeekDays,
  getTashkentSecondsUntilMidnight,
  getTashkentDayOfWeek,
} from './tashkentTime.js';
import {
  ActivityLevel,
  calculateActivityScore,
  calculateActivityLevel,
  ACTIVITY_THRESHOLDS,
} from '../config/activityConfig.js';
import {
  INITIAL_HOUSE_CATALOG,
  HouseCatalogItem,
  HouseItemCategory,
  HouseTierRestriction,
  HOUSE_CATEGORY_STAGE_MAP,
  ROOF_COLORS,
  getCatalogItemById,
  enrichHouseCatalogItem,
  toHouseCatalogDto,
  formatDependencyLabel,
} from '../config/houseBuildingCatalog.js';

export interface PlacedHouseItem {
  instanceId: string;
  itemId: string;
  cellX: number;
  cellY: number;
  rotation: number;
  color?: string;
  placedAt: string;
}

export interface UserHouseState {
  ownedItems: string[];
  placedItems: PlacedHouseItem[];
  currentStage: number;
  completedStages: number[];
  isFinished: boolean;
  lastUpdated: string;
}

export type SubscriptionStatus =
  | 'FREE_TRIAL_ACTIVE'
  | 'FREE_TRIAL_EXPIRED'
  | 'PRO_ACTIVE'
  | 'PRO_EXPIRED';

export interface UserSubscription {
  status: SubscriptionStatus;
  trialStartedAt: string;
  trialExpiresAt: string;
  proStartedAt?: string;
  proExpiresAt?: string;
  planName: string;
  priceMonthlyUzs: number;
}

export type UserPlan = 'FREE' | 'PRO' | 'MAX';

export interface TariffRecord {
  id: string;
  userId: string;
  plan: 'PRO' | 'MAX';
  period: 'MONTHLY' | 'YEARLY';
  status: 'ACTIVE' | 'REPLACED' | 'EXPIRED' | 'CANCELED';
  activatedAt: string;
  expiresAt: string;
  source: 'PAYMENT' | 'ADMIN' | 'GIFT' | 'BONUS' | 'MIGRATION';
  orderId?: string;
  reason?: string;
}

export interface SupportMessageModel {
  id: string;
  threadId?: string;
  conversationId?: string;
  userId: string;
  senderRole: 'USER' | 'ADMIN' | 'SYSTEM';
  senderType?: 'USER' | 'ADMIN' | 'SYSTEM';
  senderId?: string;
  message: string;
  text?: string;
  status: 'SENT' | 'DELIVERED' | 'READ';
  createdAt: string;
  deliveredAt?: string;
  readAt?: string;
  type?: 'text' | 'image' | 'voice' | 'system';
  url?: string;
  imageUrl?: string;
  attachmentUrl?: string;
  attachmentKey?: string;
  attachmentMime?: string;
  attachmentSize?: number;
  attachmentWidth?: number;
  attachmentHeight?: number;
  duration?: number;
  durationSec?: number;
  waveform?: number[];
  replyToId?: string;
  replyToText?: string;
  replyToSender?: string;
  isDeleted?: boolean;
  deletedAt?: string;
}

export interface SupportThreadSummary {
  id: string;
  conversationId: string;
  threadId: string;
  userId: string;
  username: string;
  displayName: string;
  email?: string;
  avatarUrl?: string;
  plan: 'FREE' | 'PRO' | 'MAX';
  planExpiresAt?: string;
  unreadCount: number;
  unreadForAdmin: number;
  unreadForUser: number;
  unreadByAdmin: number;
  unreadByUser: number;
  status: 'OPEN' | 'CLOSED';
  lastMessage: string;
  lastMessageAt: string;
  lastActiveAt?: string;
}

export interface UserAccount {
  id: string;
  email: string;
  username?: string;
  usernameLower?: string;
  passwordHash?: string;
  googleId?: string;
  appleId?: string;
  appleRefreshToken?: string;
  displayName: string;
  dateOfBirth: string; // ISO string
  age: number;
  mode: AgeMode;
  grade: number;
  avatarUrl: string;
  profileCompleted?: boolean;
  parentalConsentRequired?: boolean;
  parentalAdvisoryAcknowledged?: boolean;
  coinBalance: number;
  totalXP: number;
  level: number;
  cityLevel: number;
  citizenCount?: number;
  carConfig?: {
    model: string;
    color: string;
    speed: number;
    level: number;
  };
  resetToken?: string;
  resetTokenExpiresAt?: string;
  plan?: 'FREE' | 'PRO' | 'MAX';
  planExpiresAt?: string;
  lastActiveAt?: string;
  reminderSmsEnabled?: boolean;
  reminderSmsTime?: string;
  phone?: string;
  subscription: UserSubscription;
  placedBuildings: {
    buildingKey: string;
    gridX: number;
    gridY: number;
    constructedAt: string;
  }[];
  completedLessons: string[]; // lessonIds
  completedSections: string[]; // sectionIds
  solvedQuestions: string[]; // questionIds attempted correctly
  rewardedQuestionIds: string[]; // questionIds that have ALREADY awarded their 1 coin
  attemptedQuestionCount: number;
  correctQuestionCount: number;
  incorrectQuestionCount: number;
  dailyTaskProgress: {
    [taskKey: string]: { currentCount: number; isCompleted: boolean; claimed: boolean };
  };
  unlockedAchievements: string[]; // achievementKeys
  claimedAchievements?: string[]; // achievementKeys claimed
  consecutiveCorrectAnswers?: number;
  currentStreak?: number;
  longestStreak?: number;
  maxStreak?: number;
  lastActiveDate?: string; // YYYY-MM-DD
  isBlocked?: boolean;
  friendsCount?: number;
  isTestUser?: boolean;
  houseBuildingProgress?: {
    currentStage: number;
    completedStages: number[];
    isFinished: boolean;
    lastBuiltAt?: string;
  };
  houseState?: UserHouseState;
  settings?: {
    soundEnabled: boolean;
    animationsEnabled: boolean;
    dailyReminderEnabled: boolean;
    reminderTime: string;
    mode: string;
    theme: string;
  };
  gameResults?: Array<{
    id: string;
    gameKey: string;
    score: number;
    coinsEarned: number;
    xpEarned: number;
    playedAt: string;
  }>;
  dailyGamePlays?: {
    date: string; // YYYY-MM-DD
    plays: { [gameKey: string]: number };
    dailyCoinsEarned: number;
  };
  createdAt: string;
  newUserDiscountUsedAt?: string | null;
  discountEligible?: boolean;
  discountExpiresAt?: string;
  dismissedAnnouncements?: { [announcementId: string]: string };
}

export interface DailyActivityRecord {
  id?: string;
  userId: string;
  date: string; // YYYY-MM-DD
  correctAnswers: number;
  lessonsCompleted: number;
  score: number;
  level: ActivityLevel;
  answeredQuestionIds?: string[];
  completedLessonIds?: string[];
  seconds: number;
  lessonsDone: number;
  problemsSolved: number;
  lastHeartbeat: number;
  createdAt?: string;
  updatedAt?: string;
}

export type MissionStatus = 'ACTIVE' | 'COMPLETED' | 'CLAIMED' | 'EXPIRED';

export type AnnouncementType =
  | 'urgent'
  | 'special_offer'
  | 'info'
  | 'URGENT_ANNOUNCEMENT'
  | 'SPECIAL_OFFER'
  | 'COMPETITION'
  | 'NEWS'
  | 'WARNING'
  | 'ANNOUNCEMENT'
  | 'AD';

export interface LeaderboardContest {
  id: string;
  name: string;
  durationDays: number;
  startDate: string; // ISO
  endDate: string; // ISO
  prizes: { rank: number; coins: number }[];
  isEnded: boolean;
  awardedAt?: string;
  awardedWinners?: { rank: number; userId: string; username: string; coins: number }[];
}

export interface AnnouncementModel {
  id: string;
  title: string;
  text: string;
  body?: string;
  imageUrl?: string;
  buttonText: string;
  buttonAction: string; // e.g. '/kids/leaderboard', '/kids/pro', 'url:https://...'
  buttonRoute?: string;
  type: AnnouncementType;
  startAt?: string; // ISO
  startDate: string; // ISO alias
  endAt?: string; // ISO
  endDate?: string; // ISO alias
  priority: number; // higher = shown first
  autoCloseSeconds: number; // default 5, 0 = no auto close
  showDelaySeconds: number; // 0 = immediate, 300 = 5 min
  delaySeconds: number; // alias
  audience:
    | 'all'
    | 'new_users_within_days:3'
    | 'new_users_within_days:7'
    | 'new_users'
    | 'free_users'
    | 'pro_users'
    | 'max_users'
    | 'kids'
    | 'other';
  frequency: 'once' | 'every_open' | 'once_per_day' | 'once_per_session' | 'always';
  showCloseButton?: boolean;
  maxShowsPerSession?: number;
  sessionGapSec?: number;
  repeatIntervalMinutes?: number;
  maxDailyShows?: number | null;
  totalLimit?: number | null;
  isDraft?: boolean;
  animationType?: string;
  views: number;
  clicks: number;
  discountPercent?: number; // e.g. 30
  discountPrice?: number; // e.g. 20300
  originalPrice?: number; // e.g. 29000
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  design?: any;
  rewards?: Array<{ rank: number; coins: number; label?: string }>;
  competitionStartDate?: string;
  competitionTotalDays?: number;
  daysElapsed?: number;
}

export interface DailyMissionRecord {
  id: string;
  userId: string;
  date: string; // YYYY-MM-DD
  templateId: string;
  title: string;
  description: string;
  targetCount: number;
  currentCount: number;
  rewardCoins: number;
  rewardXP: number;
  status: MissionStatus;
  isCompleted: boolean;
  claimed: boolean;
}

class DataRepository {
  private users: Map<string, UserAccount> = new Map();
  private modules: CurriculumModule[] = [...allCurriculumModules];
  private lessonStepProgress: Map<string, LessonStepProgress> = new Map();
  private testAttempts: Map<string, any> = new Map();
  private activeTestAttemptByKey: Map<string, string> = new Map();
  private lessons: LessonModel[] = (() => {
    // Map Grade 1 curriculum lessons (147 total: 41 in Part 1, 33 in Part 2, 40 in Part 3, 33 in Part 4)
    const grade1Mapped: LessonModel[] = allGrade1Lessons.map((cl) => ({
      id: cl.id,
      courseId: cl.moduleId === 'module-g1-p4' ? 'course-g1-p4' : cl.moduleId === 'module-g1-p3' ? 'course-g1-p3' : cl.moduleId === 'module-g1-p2' ? 'course-g1-p2' : 'course-g1-p1',
      chapterId: `chapter-${cl.moduleId}-${cl.order}`,
      chapterTitle: cl.chapterTitle,
      grade: 1,
      mode: 'KIDS',
      title: cl.title,
      topicKey: `topic-${cl.id}`,
      description: cl.shortDesc,
      contentMd: cl.intro,
      icon: cl.emoji,
      rewardXP: cl.xpReward,
      rewardCoins: cl.coinReward,
      orderIndex: cl.order,
      bookNumber: cl.bookNumber,
      isReview: cl.isReview || false,
      sections: [
        {
          id: `${cl.id}-s1`,
          lessonId: cl.id,
          title: cl.title,
          orderIndex: 1,
          questions: cl.questions.map((q, qIdx) => ({
            id: q.id,
            lessonId: cl.id,
            sectionId: `${cl.id}-s1`,
            prompt: q.text,
            type: 'MULTIPLE_CHOICE' as const,
            options: q.options,
            correctAnswer: q.options[q.correctIndex] || q.options[0],
            explanation: q.explanation,
            hint: '',
            orderIndex: qIdx + 1,
          })),
        },
      ],
      status: 'PUBLISHED',
      moduleId: cl.moduleId,
      emoji: cl.emoji,
      intro: cl.intro,
      keyPoints: cl.keyPoints,
      miniExample: cl.miniExample,
      xpReward: cl.xpReward,
      coinReward: cl.coinReward,
      estMinutes: cl.estMinutes,
      questionCount: cl.questionCount,
      practice: cl.practice,
      test: cl.test,
      questions: cl.questions,
    }));

    const grade2Mapped: LessonModel[] = [...grade2Part1Lessons, ...grade2Part2Lessons].map((cl) => ({
      id: cl.id,
      courseId: cl.moduleId === 'module-g2-p2' ? 'course-g2-p2' : 'course-g2-p1',
      chapterId: `chapter-${cl.moduleId}-${cl.order}`,
      chapterTitle: cl.chapterTitle,
      grade: 2,
      mode: 'KIDS',
      title: cl.title,
      topicKey: `topic-${cl.id}`,
      description: cl.shortDesc,
      contentMd: cl.intro,
      textExplanation: cl.textExplanation || cl.intro,
      examples: cl.examples,
      icon: cl.emoji,
      rewardXP: cl.xpReward,
      rewardCoins: cl.coinReward,
      orderIndex: cl.order,
      bookNumber: cl.bookNumber,
      isReview: cl.isReview || false,
      sections: [
        {
          id: `${cl.id}-s1`,
          lessonId: cl.id,
          title: cl.title,
          orderIndex: 1,
          questions: cl.questions.map((q, qIdx) => ({
            id: q.id,
            lessonId: cl.id,
            sectionId: `${cl.id}-s1`,
            prompt: q.text,
            type: 'MULTIPLE_CHOICE' as const,
            options: q.options,
            correctAnswer: q.options[q.correctIndex] || q.options[0],
            explanation: q.explanation,
            hint: '',
            orderIndex: qIdx + 1,
          })),
        },
      ],
      status: 'PUBLISHED',
      moduleId: cl.moduleId,
      emoji: cl.emoji,
      intro: cl.intro,
      keyPoints: cl.keyPoints,
      miniExample: cl.miniExample,
      xpReward: cl.xpReward,
      coinReward: cl.coinReward,
      estMinutes: cl.estMinutes,
      questionCount: cl.questionCount,
      practice: cl.practice,
      test: cl.test,
      questions: cl.questions,
    }));

    const list: LessonModel[] = [...grade1Mapped, ...grade2Mapped];
    for (const curL of curriculum220Lessons) {
      if (curL.grade !== 1 && curL.grade !== 2 && !list.some((l) => l.id === curL.id)) {
        list.push(curL);
      }
    }
    for (const initL of initialLessons) {
      if (initL.grade !== 1 && initL.grade !== 2 && !list.some((l) => l.id === initL.id)) {
        list.push(initL);
      }
    }
    return list;
  })();
  private buildings: BuildingModel[] = initialBuildings;
  private tasks: DailyTaskModel[] = initialDailyTasks;
  private achievements: AchievementModel[] = initialAchievements;
  private dailyActivities: Map<string, DailyActivityRecord> = new Map();
  private dailyMissions: Map<string, DailyMissionRecord[]> = new Map();
  private leaderboardContest: LeaderboardContest = {
    id: 'contest-season-1',
    name: '30 kunlik o‘quvchilar musobaqasi',
    durationDays: 30,
    startDate: new Date(Date.now() - 3600000).toISOString(),
    endDate: new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString(),
    prizes: [
      { rank: 1, coins: 500 },
      { rank: 2, coins: 250 },
      { rank: 3, coins: 150 },
    ],
    isEnded: false,
  };
  private announcements: AnnouncementModel[] = [
    {
      id: 'announcement-urgent-01',
      title: '30 kun ichida 1, 2 yoki 3-o‘rinni egallasangiz, ko‘plab coin yutib olishingiz mumkin!',
      text: '1-o‘rin 500 coin, 2-o‘rin 250 coin, 3-o‘rin 150 coin.',
      buttonText: '1-o‘rinni egallash uchun harakat',
      buttonAction: '/kids/leaderboard',
      buttonRoute: '/kids/leaderboard',
      type: 'urgent',
      startAt: new Date(Date.now() - 3600000).toISOString(),
      startDate: new Date(Date.now() - 3600000).toISOString(),
      endAt: new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString(),
      endDate: new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString(),
      priority: 10,
      autoCloseSeconds: 5,
      showDelaySeconds: 0,
      delaySeconds: 0,
      audience: 'all',
      frequency: 'every_open',
      showCloseButton: true,
      maxShowsPerSession: 2,
      repeatIntervalMinutes: 15,
      maxDailyShows: null,
      animationType: 'zoom',
      views: 0,
      clicks: 0,
      isActive: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'announcement-special-offer-01',
      title: 'Maxsus taklif — MathCity AI dan',
      text: 'Yangi o‘quvchilar uchun MathCity PRO obunasiga 30% chegirma! 7 kun amal qiladi.',
      buttonText: 'PRO sotib olish',
      buttonAction: '/kids/pro',
      buttonRoute: '/kids/pro',
      type: 'special_offer',
      startAt: new Date(Date.now() - 3600000).toISOString(),
      startDate: new Date(Date.now() - 3600000).toISOString(),
      endAt: new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString(),
      endDate: new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString(),
      priority: 5,
      autoCloseSeconds: 0,
      showDelaySeconds: 300,
      delaySeconds: 300,
      audience: 'new_users_within_days:7',
      frequency: 'once',
      showCloseButton: true,
      maxShowsPerSession: 2,
      repeatIntervalMinutes: 15,
      maxDailyShows: null,
      animationType: 'zoom',
      views: 0,
      clicks: 0,
      discountPercent: 30,
      discountPrice: 20300,
      originalPrice: 29000,
      isActive: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ];

  private houseCatalog: HouseCatalogItem[] = INITIAL_HOUSE_CATALOG.map((item, idx) =>
    enrichHouseCatalogItem(item, idx, INITIAL_HOUSE_CATALOG)
  );
  private tariffHistory: Map<string, TariffRecord[]> = new Map();
  public activeGameSessions = new Map<string, { sessionId: string; userId: string; gameId: string; startedAt: number; completed: boolean }>();
  private supportThreads = new Map<
    string,
    {
      id: string;
      userId: string;
      lastMessageAt: string;
      unreadForAdmin: number;
      unreadForUser: number;
      status: 'OPEN' | 'CLOSED';
    }
  >();
  private supportMessages: SupportMessageModel[] = [];
  private smsLogs: Array<{
    id: string;
    userId: string;
    phone: string;
    message: string;
    status: 'SENT' | 'FAILED';
    providerResponse?: string;
    createdAt: string;
  }> = [];

  constructor() { }

  // --- Plan & Subscription Helpers ---
  getUserPlan(user: UserAccount | null | undefined): 'FREE' | 'PRO' | 'MAX' {
    if (!user) return 'FREE';
    const now = Date.now();

    // Automatic expiration check on every read/request
    const expiryStr = user.planExpiresAt || user.subscription?.proExpiresAt;
    if (expiryStr && new Date(expiryStr).getTime() <= now) {
      if (user.plan && user.plan !== 'FREE') {
        user.plan = 'FREE';
        user.planExpiresAt = undefined;
        if (user.subscription) {
          user.subscription.status = 'PRO_EXPIRED';
          user.subscription.proExpiresAt = undefined;
        }
        this.markUserActiveTariffsInactive(user.id, 'EXPIRED', false);
        if (isDatabaseHealthy()) {
          void expireUserSubscriptionIfDue(user.id).catch((error) => {
            console.error('[Billing] Failed to expire subscription atomically:', error);
          });
        } else {
          this.persistUserToDatabase(user).catch((error) => {
            console.error('[Billing] Failed to persist in-memory subscription expiry:', error);
          });
        }
      }
      return 'FREE';
    }

    if (user.plan === 'MAX') return 'MAX';
    if (user.plan === 'PRO') return 'PRO';

    if (user.subscription && user.subscription.status === 'PRO_ACTIVE') {
      return 'PRO';
    }

    return 'FREE';
  }

  private markUserActiveTariffsInactive(
    userId: string,
    newStatus: 'REPLACED' | 'EXPIRED' | 'CANCELED',
    persistToDatabase = true
  ): void {
    const history = this.tariffHistory.get(userId);
    if (history) {
      for (const rec of history) {
        if (rec.status === 'ACTIVE') {
          rec.status = newStatus;
        }
      }
    }
    if (persistToDatabase && isDatabaseHealthy() && (prisma as any).tariffHistory) {
      void (prisma as any).tariffHistory
        .updateMany({
          where: { userId, status: 'ACTIVE' },
          data: { status: newStatus },
        })
        .catch(() => {});
    }
  }

  getUserTariffHistory(userId: string): TariffRecord[] {
    return [...(this.tariffHistory.get(userId) || [])].sort(
      (a, b) => new Date(b.activatedAt).getTime() - new Date(a.activatedAt).getTime()
    );
  }

  getActiveTariffRecord(userId: string): TariffRecord | undefined {
    const user = this.getUserById(userId);
    if (user) {
      const activePlan = this.getUserPlan(user);
      if (activePlan === 'FREE') return undefined;
    }
    return (this.tariffHistory.get(userId) || []).find((r) => r.status === 'ACTIVE');
  }

  expireElapsedTariffs(): number {
    let expiredCount = 0;
    const seen = new Set<string>();
    const now = Date.now();
    for (const u of this.users.values()) {
      if (seen.has(u.id)) continue;
      seen.add(u.id);
      const expiryStr = u.planExpiresAt || u.subscription?.proExpiresAt;
      if (
        (u.plan === 'PRO' || u.plan === 'MAX' || u.subscription?.status === 'PRO_ACTIVE') &&
        expiryStr &&
        new Date(expiryStr).getTime() <= now
      ) {
        this.getUserPlan(u);
        expiredCount++;
      }
    }
    return expiredCount;
  }

  isUserPro(user: UserAccount | null | undefined): boolean {
    const plan = this.getUserPlan(user);
    return plan === 'PRO' || plan === 'MAX';
  }

  isUserMax(user: UserAccount | null | undefined): boolean {
    return this.getUserPlan(user) === 'MAX';
  }

  getCoinMultiplier(user: UserAccount | null | undefined): number {
    const plan = this.getUserPlan(user);
    const cfg = platformConfigStore.getSettings();
    const freeCoins = Math.max(1, cfg.rewardFreeCoins || 1);
    if (plan === 'MAX') return Math.max(1, Number(((cfg.rewardMaxCoins || 5) / freeCoins).toFixed(2)));
    if (plan === 'PRO') return Math.max(1, Number(((cfg.rewardProCoins || 2) / freeCoins).toFixed(2)));
    return 1;
  }

  getDifficultyMultiplier(difficulty?: string): number {
    const cfg = platformConfigStore.getSettings();
    const d = (difficulty || 'EASY').toString().toUpperCase();
    if (d === 'HARD' || d === 'QIYIN') return cfg.diffHardMult || 2;
    if (d === 'MEDIUM' || d === 'O‘RTA' || d === "O'RTA" || d === 'ORTA') return cfg.diffMediumMult || 1.5;
    return cfg.diffEasyMult || 1;
  }

  getExerciseRewardPreview(user: UserAccount | null | undefined): {
    planTier: 'FREE' | 'PRO' | 'MAX';
    baseCoins: number;
    baseXp: number;
    coinMultiplier: number;
    xpMultiplier: number;
  } {
    const planTier = this.getUserPlan(user);
    const cfg = platformConfigStore.getSettings();
    const freeCoins = Math.max(1, cfg.rewardFreeCoins || 1);
    const freeXp = Math.max(1, cfg.rewardFreeXp || 10);
    if (planTier === 'MAX') {
      const baseCoins = cfg.rewardMaxCoins ?? 5;
      const baseXp = cfg.rewardMaxXp ?? 50;
      return {
        planTier,
        baseCoins,
        baseXp,
        coinMultiplier: Number((baseCoins / freeCoins).toFixed(2)),
        xpMultiplier: Number((baseXp / freeXp).toFixed(2)),
      };
    }
    if (planTier === 'PRO') {
      const baseCoins = cfg.rewardProCoins ?? 2;
      const baseXp = cfg.rewardProXp ?? 20;
      return {
        planTier,
        baseCoins,
        baseXp,
        coinMultiplier: Number((baseCoins / freeCoins).toFixed(2)),
        xpMultiplier: Number((baseXp / freeXp).toFixed(2)),
      };
    }
    return {
      planTier,
      baseCoins: cfg.rewardFreeCoins ?? 1,
      baseXp: cfg.rewardFreeXp ?? 10,
      coinMultiplier: 1,
      xpMultiplier: 1,
    };
  }

  /**
   * Unified Single-Entry Tariff Activation Function.
   * All payment, admin grant/gift, bonus, and IAP paths MUST go through applyTariff().
   */
  applyTariff(
    userId: string,
    targetPlan: 'PRO' | 'MAX',
    period: 'MONTHLY' | 'YEARLY' = 'MONTHLY',
    options?: {
      provider?: string;
      orderId?: string;
      customDays?: number;
      adminGranted?: boolean;
      source?: 'PAYMENT' | 'ADMIN' | 'GIFT' | 'BONUS';
      reason?: string;
    }
  ): {
    success: boolean;
    plan: 'PRO' | 'MAX';
    period: 'MONTHLY' | 'YEARLY';
    planExpiresAt: string;
    activatedAt: string;
    daysRemaining: number;
    totalDays: number;
    proratedDaysAdded: number;
    replacedPreviousPlan: boolean;
    message: string;
  } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');

    const currentPlan = this.getUserPlan(user);

    // 1. Strict downgrade block: MAX active user CANNOT be downgraded to PRO (even by admin)
    if (currentPlan === 'MAX' && targetPlan === 'PRO') {
      throw new Error('Sizda Max faol, Pro kerak emas');
    }

    const now = Date.now();
    const durationDays = options?.customDays
      ? Math.max(1, Math.round(options.customDays))
      : period === 'YEARLY'
        ? 365
        : 30;

    let activatedAtMs = now;
    let baseTimeMs = now;
    let replacedPreviousPlan = false;
    let prevReplaceStatus: 'REPLACED' | 'EXPIRED' = 'EXPIRED';

    if (currentPlan === 'PRO' && targetPlan === 'MAX') {
      // 2. PRO -> MAX: Replace active PRO immediately, NO carryover of Pro remaining days!
      // Max duration starts fresh from activation time (+30d monthly or +365d yearly).
      prevReplaceStatus = 'REPLACED';
      replacedPreviousPlan = true;
      activatedAtMs = now;
      baseTimeMs = now;
    } else if (currentPlan === targetPlan) {
      // 3. Same tariff renewal (PRO->PRO or MAX->MAX): extend existing expiry by +30/+365 days
      prevReplaceStatus = 'REPLACED';
      const currentExpiry = new Date(user.planExpiresAt || user.subscription.proExpiresAt || now).getTime();
      if (currentExpiry > now) {
        baseTimeMs = currentExpiry;
      }
      const prevStart = user.subscription?.proStartedAt ? new Date(user.subscription.proStartedAt).getTime() : NaN;
      activatedAtMs = Number.isFinite(prevStart) ? prevStart : now;
    } else {
      // 4. FREE -> PRO or FREE -> MAX
      prevReplaceStatus = 'EXPIRED';
      activatedAtMs = now;
      baseTimeMs = now;
    }

    const newExpiryMs = baseTimeMs + durationDays * 86400000;
    const activatedAt = new Date(activatedAtMs).toISOString();
    const newExpiresAt = new Date(newExpiryMs).toISOString();
    const daysRemaining = Math.max(0, Math.ceil((newExpiryMs - now) / 86400000));
    const totalDays = Math.max(durationDays, Math.ceil((newExpiryMs - activatedAtMs) / 86400000));

    // Create single ACTIVE tariff history record (older ones remain inactive in history)
    const record: TariffRecord = {
      id: `th_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      userId: user.id,
      plan: targetPlan,
      period,
      status: 'ACTIVE',
      activatedAt,
      expiresAt: newExpiresAt,
      source:
        options?.source ||
        (options?.provider === 'GIFT' ? 'GIFT' : options?.adminGranted ? 'ADMIN' : 'PAYMENT'),
      orderId: options?.orderId,
      reason: options?.reason,
    };
    const list = this.tariffHistory.get(user.id) || [];
    for (const r of list) {
      if (r.status === 'ACTIVE') r.status = prevReplaceStatus;
    }
    list.unshift(record);
    this.tariffHistory.set(user.id, list);

    // Synchronize canonical User & Subscription state
    user.plan = targetPlan;
    user.planExpiresAt = newExpiresAt;
    user.subscription.status = 'PRO_ACTIVE';
    user.subscription.planName =
      targetPlan === 'MAX'
        ? period === 'YEARLY'
          ? 'MathCity Max 1 Yillik'
          : 'MathCity Max 1 Oylik'
        : period === 'YEARLY'
          ? 'MathCity Pro 1 Yillik'
          : 'MathCity Pro 1 Oylik';
    user.subscription.proStartedAt = activatedAt;
    user.subscription.proExpiresAt = newExpiresAt;
    user.subscription.priceMonthlyUzs = targetPlan === 'MAX' ? 56000 : 29000;

    this.updateUser(user.id, user);
    this.persistUserToDatabase(user).catch(() => { });
    if (isDatabaseHealthy() && (prisma as any).tariffHistory) {
      void (prisma as any).tariffHistory
        .updateMany({
          where: { userId: user.id, status: 'ACTIVE' },
          data: { status: prevReplaceStatus },
        })
        .then(() =>
          (prisma as any).tariffHistory.create({
            data: {
              id: record.id,
              userId: record.userId,
              plan: record.plan,
              period: record.period,
              status: 'ACTIVE',
              activatedAt: new Date(record.activatedAt),
              expiresAt: new Date(record.expiresAt),
              source: record.source,
              orderId: record.orderId || null,
              reason: record.reason || null,
            },
          })
        )
        .catch(() => {});
    }

    // Broadcast real-time update to connected user sockets
    try {
      const payload = {
        type: 'plan_updated',
        plan: targetPlan,
        period,
        planExpiresAt: newExpiresAt,
        activatedAt,
        daysRemaining,
        totalDays,
        coinBalance: user.coinBalance,
        badgeText: targetPlan,
      };
      if ((global as any).broadcastUserUpdate) {
        (global as any).broadcastUserUpdate(user.id, payload);
      }
      supportSocketManager.sendToUser(user.id, {
        type: 'user_updated',
        data: {
          plan: targetPlan,
          isProActive: true,
          isMaxActive: targetPlan === 'MAX',
          planExpiresAt: newExpiresAt,
          proDaysRemaining: daysRemaining,
          totalDays,
        },
      });
      supportSocketManager.sendToUser(user.id, {
        type: 'subscription_updated',
        data: {
          plan: targetPlan,
          status: 'PRO_ACTIVE',
          proStartedAt: activatedAt,
          proExpiresAt: newExpiresAt,
          planExpiresAt: newExpiresAt,
        },
      });
    } catch (_) { }

    return {
      success: true,
      plan: targetPlan,
      period,
      planExpiresAt: newExpiresAt,
      activatedAt,
      daysRemaining,
      totalDays,
      proratedDaysAdded: 0,
      replacedPreviousPlan,
      message: `MathCity ${targetPlan === 'MAX' ? 'Max' : 'Pro'} muvaffaqiyatli faollashtirildi!`,
    };
  }

  upgradeUserPlan(
    userId: string,
    targetPlan: 'PRO' | 'MAX',
    planType: 'MONTHLY' | 'YEARLY' = 'MONTHLY',
    options?: {
      provider?: string;
      orderId?: string;
      customDays?: number;
      adminGranted?: boolean;
      source?: 'PAYMENT' | 'ADMIN' | 'GIFT' | 'BONUS';
      reason?: string;
    }
  ) {
    return this.applyTariff(userId, targetPlan, planType, options);
  }

  // --- Support Messages ---
  public resolveSupportUserId(userIdOrThreadId: string): string {
    for (const [uid, thread] of this.supportThreads.entries()) {
      if (thread.id === userIdOrThreadId || uid === userIdOrThreadId) {
        return uid;
      }
    }
    const matchedMsg = this.supportMessages.find((m) => m.threadId === userIdOrThreadId);
    if (matchedMsg) return matchedMsg.userId;
    return userIdOrThreadId;
  }

  public async resolveSupportUserIdAsync(userIdOrThreadId: string): Promise<string> {
    const localResolved = this.resolveSupportUserId(userIdOrThreadId);
    if (localResolved !== userIdOrThreadId || this.getUserById(localResolved)) {
      return localResolved;
    }
    if (isDatabaseHealthy()) {
      try {
        const dbThread = await prisma.supportThread.findFirst({
          where: {
            OR: [{ id: userIdOrThreadId }, { userId: userIdOrThreadId }],
          },
          select: { id: true, userId: true, lastMessageAt: true, unreadForAdmin: true, unreadForUser: true, status: true },
        });
        if (dbThread) {
          this.supportThreads.set(dbThread.userId, {
            id: dbThread.id,
            userId: dbThread.userId,
            lastMessageAt: dbThread.lastMessageAt.toISOString(),
            unreadForAdmin: dbThread.unreadForAdmin,
            unreadForUser: dbThread.unreadForUser,
            status: (dbThread.status as 'OPEN' | 'CLOSED') || 'OPEN',
          });
          return dbThread.userId;
        }
      } catch (_) { }
    }
    return userIdOrThreadId;
  }

  public async ensureUserLoaded(userId: string): Promise<UserAccount | undefined> {
    const existing = this.getUserById(userId);
    if (existing) return existing;
    if (!isDatabaseHealthy()) return undefined;
    try {
      const u = await prisma.user.findUnique({
        where: { id: userId },
        include: {
          studentProfile: true,
          subscription: true,
          coinWallet: true,
          studentXP: true,
          discounts: true,
        },
      });
      if (!u) return undefined;
      const prof = u.studentProfile;
      const sub = u.subscription;
      const wallet = u.coinWallet;
      const xp = u.studentXP;
      const rawPlan = ((u as any).plan || (sub?.status === 'PRO_ACTIVE' ? 'PRO' : 'FREE')) as 'FREE' | 'PRO' | 'MAX';
      const userAccount: UserAccount = {
        id: u.id,
        email: u.email,
        username: u.username || undefined,
        usernameLower: (u as any).usernameLower || (u.username ? u.username.toLowerCase() : undefined),
        passwordHash: u.passwordHash || undefined,
        googleId: u.googleId || undefined,
        appleId: u.appleId || undefined,
        displayName: prof?.displayName || u.username || 'O‘quvchi',
        dateOfBirth: prof?.dateOfBirth ? prof.dateOfBirth.toISOString().split('T')[0] : '2015-05-15',
        age: prof?.age || 10,
        mode: (prof?.mode as any) || 'KIDS',
        grade: prof?.grade || 4,
        avatarUrl: prof?.avatarUrl || 'assets/images/avatar_kid.png',
        profileCompleted: Boolean(u.username && prof?.displayName),
        coinBalance: wallet?.balance ?? 0,
        totalXP: xp?.totalXP ?? 0,
        level: xp?.level ?? 1,
        cityLevel: prof?.cityLevel ?? 1,
        plan: rawPlan,
        planExpiresAt: (u as any).planExpiresAt ? (u as any).planExpiresAt.toISOString() : (sub?.proExpiresAt ? sub.proExpiresAt.toISOString() : undefined),
        lastActiveAt: (u as any).lastActiveAt ? (u as any).lastActiveAt.toISOString() : new Date().toISOString(),
        reminderSmsEnabled: (u as any).reminderSmsEnabled ?? false,
        reminderSmsTime: (u as any).reminderSmsTime || undefined,
        phone: (u as any).phone || undefined,
        newUserDiscountUsedAt: u.newUserDiscountUsedAt?.toISOString() || null,
        discountEligible: u.discounts[0]?.discountEligible ?? false,
        discountExpiresAt: u.discounts[0]?.discountExpiresAt?.toISOString(),
        subscription: {
          status: rawPlan === 'PRO' || rawPlan === 'MAX' ? 'PRO_ACTIVE' : ((sub?.status as any) || 'FREE_TRIAL_ACTIVE'),
          trialStartedAt: sub?.trialStartedAt ? sub.trialStartedAt.toISOString() : new Date().toISOString(),
          trialExpiresAt: sub?.trialExpiresAt ? sub.trialExpiresAt.toISOString() : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
          proStartedAt: sub?.proStartedAt ? sub.proStartedAt.toISOString() : undefined,
          proExpiresAt: sub?.proExpiresAt ? sub.proExpiresAt.toISOString() : ((u as any).planExpiresAt ? (u as any).planExpiresAt.toISOString() : undefined),
          planName: rawPlan === 'MAX' ? 'MathCity Max' : (rawPlan === 'PRO' ? 'MathCity Pro' : 'MathCity Free Trial'),
          priceMonthlyUzs: rawPlan === 'MAX' ? 56000 : 29000,
        },
        placedBuildings: [],
        completedLessons: [],
        completedSections: [],
        solvedQuestions: [],
        rewardedQuestionIds: [],
        attemptedQuestionCount: 0,
        correctQuestionCount: 0,
        incorrectQuestionCount: 0,
        dailyTaskProgress: {},
        unlockedAchievements: [],
        createdAt: u.createdAt.toISOString(),
      };
      this.users.set(userAccount.id, userAccount);
      this.users.set(userAccount.email.toLowerCase(), userAccount);
      if (userAccount.username) {
        this.users.set(userAccount.username.toLowerCase(), userAccount);
      }
      return userAccount;
    } catch (_) {
      return undefined;
    }
  }

  public async refreshUserFromDatabase(userId: string): Promise<UserAccount | undefined> {
    if (!isDatabaseHealthy()) return this.getUserById(userId);
    for (const [key, cached] of this.users.entries()) {
      if (cached.id === userId) this.users.delete(key);
    }
    return this.ensureUserLoaded(userId);
  }

  public async syncVerifiedSubscription(userId: string): Promise<void> {
    const user = await this.refreshUserFromDatabase(userId);
    if (!user) return;
    supportSocketManager.sendToUser(userId, {
      type: 'subscription_updated',
      data: {
        plan: user.plan || 'FREE',
        status: user.subscription.status,
        planExpiresAt: user.planExpiresAt || user.subscription.proExpiresAt || null,
        proStartedAt: user.subscription.proStartedAt || null,
        proExpiresAt: user.subscription.proExpiresAt || null,
      },
    });
  }

  private getOrCreateMemoryThread(userId: string): {
    id: string;
    userId: string;
    lastMessageAt: string;
    unreadForAdmin: number;
    unreadForUser: number;
    status: 'OPEN' | 'CLOSED';
  } {
    let thread = this.supportThreads.get(userId);
    if (!thread) {
      thread = {
        id: `thr_${userId}`,
        userId,
        lastMessageAt: new Date().toISOString(),
        unreadForAdmin: 0,
        unreadForUser: 0,
        status: 'OPEN',
      };
      this.supportThreads.set(userId, thread);
    }
    return thread;
  }

  private mapDbSupportMessage(m: any, fallbackThreadId?: string): SupportMessageModel {
    const rawRole = (m.senderType || m.senderRole || 'USER').toUpperCase();
    const role = (rawRole === 'ADMIN' ? 'ADMIN' : (rawRole === 'SYSTEM' ? 'SYSTEM' : 'USER')) as 'USER' | 'ADMIN' | 'SYSTEM';
    const textVal = m.text ?? m.message ?? '';
    const mediaUrl = m.imageUrl
      ? String(m.imageUrl).replace(/^http:\/\/(?!(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$))/i, 'https://')
      : undefined;
    const msgType = (m.type || (mediaUrl ? 'image' : 'text')) as 'text' | 'image' | 'voice' | 'system';
    let waveform: number[] | undefined;
    if (m.waveformJson) {
      try {
        const parsed = JSON.parse(m.waveformJson);
        if (Array.isArray(parsed)) {
          waveform = parsed.map((v) => Number(v) || 0.2);
        }
      } catch (_) {}
    }
    const durSec = typeof m.durationSec === 'number' ? m.durationSec : undefined;
    return {
      id: m.id,
      threadId: m.threadId || fallbackThreadId || undefined,
      conversationId: m.threadId || fallbackThreadId || undefined,
      userId: m.userId,
      senderRole: role,
      senderType: role,
      senderId: m.senderId || undefined,
      message: textVal,
      text: textVal,
      type: msgType,
      url: mediaUrl,
      imageUrl: mediaUrl,
      attachmentUrl: mediaUrl,
      attachmentMime: m.attachmentMime || undefined,
      attachmentSize: m.attachmentSize ?? undefined,
      attachmentWidth: m.attachmentWidth ?? undefined,
      attachmentHeight: m.attachmentHeight ?? undefined,
      duration: durSec,
      durationSec: durSec,
      waveform,
      replyToId: m.replyToId || undefined,
      replyToText: m.replyToText || undefined,
      replyToSender: m.replyToSender || undefined,
      isDeleted: Boolean(m.isDeleted),
      deletedAt: m.deletedAt ? m.deletedAt.toISOString() : undefined,
      deliveredAt: m.deliveredAt ? m.deliveredAt.toISOString() : undefined,
      status: (m.readAt || m.status === 'READ') ? 'READ' : ((m.status as any) || 'SENT'),
      createdAt: m.createdAt.toISOString(),
      readAt: m.readAt ? m.readAt.toISOString() : undefined,
    };
  }

  async createSupportMessage(
    userId: string,
    senderRole: 'USER' | 'ADMIN' | 'SYSTEM',
    message: string,
    options?: {
      senderId?: string;
      type?: 'text' | 'image' | 'voice' | 'system';
      attachmentUrl?: string;
      attachmentKey?: string;
      attachmentMime?: string;
      attachmentSize?: number;
      attachmentWidth?: number;
      attachmentHeight?: number;
      durationSec?: number;
      waveform?: number[];
      replyToId?: string;
      replyToText?: string;
      replyToSender?: string;
      initialStatus?: 'SENT' | 'DELIVERED' | 'READ';
    }
  ): Promise<SupportMessageModel> {
    const user = await this.ensureUserLoaded(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');

    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    const cleanText = (message || '').trim();
    const memThread = this.getOrCreateMemoryThread(user.id);
    memThread.lastMessageAt = nowIso;
    memThread.status = 'OPEN';
    if (senderRole === 'USER') {
      memThread.unreadForAdmin += 1;
    } else {
      memThread.unreadForUser += 1;
    }

    const msgType = options?.type || (senderRole === 'SYSTEM' ? 'system' : (options?.attachmentUrl ? 'image' : 'text'));
    const resolvedSenderId = options?.senderId || (senderRole === 'USER' ? user.id : 'admin');
    const cleanWaveform = Array.isArray(options?.waveform)
      ? options!.waveform.slice(0, 64).map((n) => Math.max(0.05, Math.min(1, Number(n) || 0.15)))
      : undefined;
    const cleanDuration = typeof options?.durationSec === 'number' && !isNaN(options.durationSec)
      ? Math.max(0, Math.min(180, Number(options.durationSec.toFixed(2))))
      : undefined;

    let replyToId = options?.replyToId?.trim() || undefined;
    let replyToText = options?.replyToText?.trim() || undefined;
    let replyToSender = options?.replyToSender?.trim() || undefined;
    if (replyToId && (!replyToText || !replyToSender)) {
      const targetMsg = await this.getSupportMessageById(replyToId);
      if (targetMsg && !targetMsg.isDeleted) {
        if (!replyToSender) {
          replyToSender = targetMsg.senderRole === 'ADMIN'
            ? 'MathCity Support'
            : (targetMsg.senderRole === 'SYSTEM' ? 'Tizim' : (user.displayName || user.username || 'Foydalanuvchi'));
        }
        if (!replyToText) {
          if (targetMsg.type === 'voice') replyToText = '🎤 Ovozli xabar';
          else if (targetMsg.type === 'image') replyToText = targetMsg.message ? `📷 ${targetMsg.message}` : '📷 Rasm';
          else replyToText = targetMsg.message || targetMsg.text || '';
          if (replyToText.length > 140) replyToText = `${replyToText.slice(0, 137)}...`;
        }
      }
    }

    const status = options?.initialStatus || 'SENT';
    const msg: SupportMessageModel = {
      id: `sm_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
      threadId: memThread.id,
      conversationId: memThread.id,
      userId: user.id,
      senderRole,
      senderType: senderRole,
      senderId: resolvedSenderId,
      message: cleanText,
      text: cleanText,
      status,
      deliveredAt: status === 'DELIVERED' || status === 'READ' ? nowIso : undefined,
      createdAt: nowIso,
      type: msgType,
      url: options?.attachmentUrl,
      imageUrl: options?.attachmentUrl,
      attachmentUrl: options?.attachmentUrl,
      attachmentKey: options?.attachmentKey,
      attachmentMime: options?.attachmentMime,
      attachmentSize: options?.attachmentSize,
      attachmentWidth: options?.attachmentWidth,
      attachmentHeight: options?.attachmentHeight,
      duration: cleanDuration,
      durationSec: cleanDuration,
      waveform: cleanWaveform,
      replyToId,
      replyToText,
      replyToSender,
    };

    this.supportMessages.push(msg);

    if (isDatabaseHealthy()) {
      try {
        const dbUser = await prisma.user.findUnique({
          where: { id: user.id },
          select: { id: true },
        });
        if (!dbUser) {
          await this.persistUserToDatabase(user);
        }
        const dbThread = await prisma.supportThread.upsert({
          where: { userId: user.id },
          update: {
            lastMessageAt: nowDate,
            status: 'OPEN',
            ...(senderRole === 'USER'
              ? { unreadForAdmin: { increment: 1 } }
              : { unreadForUser: { increment: 1 } }),
          },
          create: {
            userId: user.id,
            lastMessageAt: nowDate,
            unreadForAdmin: senderRole === 'USER' ? 1 : 0,
            unreadForUser: senderRole !== 'USER' ? 1 : 0,
            status: 'OPEN',
          },
        });
        memThread.id = dbThread.id;
        memThread.unreadForAdmin = dbThread.unreadForAdmin;
        memThread.unreadForUser = dbThread.unreadForUser;
        msg.threadId = dbThread.id;
        msg.conversationId = dbThread.id;

        const dbMsg = await prisma.supportMessage.create({
          data: {
            id: msg.id,
            threadId: dbThread.id,
            userId: user.id,
            senderRole,
            senderType: senderRole,
            senderId: resolvedSenderId,
            message: msg.message,
            text: msg.message,
            type: msgType,
            imageUrl: options?.attachmentUrl || null,
            attachmentMime: options?.attachmentMime || null,
            attachmentSize: options?.attachmentSize ?? null,
            attachmentWidth: options?.attachmentWidth ?? null,
            attachmentHeight: options?.attachmentHeight ?? null,
            replyToId: replyToId || null,
            replyToText: replyToText || null,
            replyToSender: replyToSender || null,
            durationSec: cleanDuration ?? null,
            waveformJson: cleanWaveform ? JSON.stringify(cleanWaveform) : null,
            deliveredAt: status === 'DELIVERED' || status === 'READ' ? nowDate : null,
            status,
            createdAt: nowDate,
          },
        });
        msg.id = dbMsg.id;
        msg.threadId = dbMsg.threadId || dbThread.id;
        msg.conversationId = msg.threadId;
        msg.createdAt = dbMsg.createdAt.toISOString();
      } catch (e: any) {
        console.warn('Prisma createSupportMessage fallback:', e?.message);
      }
    }

    return msg;
  }

  async getSupportMessageById(messageId: string): Promise<SupportMessageModel | undefined> {
    if (isDatabaseHealthy()) {
      try {
        const m = await prisma.supportMessage.findUnique({ where: { id: messageId } });
        if (m && !(m as any).isDeleted) {
          return this.mapDbSupportMessage(m);
        }
      } catch (_) {}
    }
    return this.supportMessages.find((m) => m.id === messageId && !m.isDeleted);
  }

  async deleteSupportMessage(
    messageId: string,
    requesterRole: 'USER' | 'ADMIN',
    requesterUserId?: string
  ): Promise<{ deleted: boolean; messageId: string; userId: string; threadId?: string }> {
    const existing = await this.getSupportMessageById(messageId);
    if (!existing) {
      throw new Error('Xabar topilmadi.');
    }
    if (requesterRole === 'USER') {
      if (existing.userId !== requesterUserId || existing.senderRole !== 'USER') {
        throw new Error('Ruxsat etilmadi: Faqat o‘zingiz yuborgan xabarni o‘chirishingiz mumkin.');
      }
    }

    const now = new Date();
    this.supportMessages = this.supportMessages.filter((m) => m.id !== existing.id);

    if (isDatabaseHealthy()) {
      try {
        await prisma.supportMessage.update({
          where: { id: existing.id },
          data: { isDeleted: true, deletedAt: now },
        });
      } catch (_) {
        await prisma.supportMessage.delete({ where: { id: existing.id } }).catch(() => {});
      }
    }

    return {
      deleted: true,
      messageId: existing.id,
      userId: existing.userId,
      threadId: existing.threadId,
    };
  }

  async getSupportMessages(userIdOrThreadId: string): Promise<SupportMessageModel[]> {
    const resolvedUserId = await this.resolveSupportUserIdAsync(userIdOrThreadId);
    const map = new Map<string, SupportMessageModel>();

    if (isDatabaseHealthy()) {
      try {
        const dbMsgs = await prisma.supportMessage.findMany({
          where: {
            OR: [{ userId: resolvedUserId }, { threadId: userIdOrThreadId }],
          },
          orderBy: { createdAt: 'asc' },
        });
        for (const m of dbMsgs) {
          if ((m as any).isDeleted) continue;
          const mapped = this.mapDbSupportMessage(m);
          map.set(mapped.id, mapped);
        }
      } catch (_) { }
    }

    for (const m of this.supportMessages) {
      if (m.isDeleted) continue;
      if (m.userId === resolvedUserId || m.threadId === userIdOrThreadId) {
        if (!map.has(m.id)) {
          map.set(m.id, m);
        }
      }
    }

    return Array.from(map.values()).sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );
  }

  async getSupportMessagesPaginated(
    userIdOrThreadId: string,
    options?: { cursor?: string; limit?: number }
  ): Promise<{ messages: SupportMessageModel[]; nextCursor: string | null; hasMore: boolean }> {
    const all = await this.getSupportMessages(userIdOrThreadId);
    const limit = Math.min(200, Math.max(1, Number(options?.limit) || 100));
    const cursor = options?.cursor ? String(options.cursor).trim() : '';

    let subset = all;
    if (cursor) {
      const idx = all.findIndex((m) => m.id === cursor);
      if (idx > 0) {
        subset = all.slice(0, idx);
      } else if (idx === 0) {
        return { messages: [], nextCursor: null, hasMore: false };
      } else {
        const cursorMs = new Date(cursor).getTime();
        if (!isNaN(cursorMs)) {
          subset = all.filter((m) => new Date(m.createdAt).getTime() < cursorMs);
        }
      }
    }

    const hasMore = subset.length > limit;
    const page = hasMore ? subset.slice(subset.length - limit) : subset;
    const nextCursor = hasMore && page.length > 0 ? page[0].id : null;
    return { messages: page, nextCursor, hasMore };
  }

  async getUnreadSupportCountForUser(userId: string): Promise<number> {
    const msgs = await this.getSupportMessages(userId);
    return msgs.filter((m) => m.senderRole !== 'USER' && !m.readAt && m.status !== 'READ').length;
  }

  async markSupportMessagesDelivered(
    userIdOrThreadId: string,
    senderRoleToMark: 'USER' | 'ADMIN'
  ): Promise<{ markedCount: number; deliveredAt: string; deliveredIds: string[] }> {
    const resolvedUserId = await this.resolveSupportUserIdAsync(userIdOrThreadId);
    const now = new Date();
    const nowIso = now.toISOString();
    const rolesToMark = senderRoleToMark === 'USER' ? ['USER'] : ['ADMIN', 'SYSTEM'];
    let markedCount = 0;
    const deliveredIds: string[] = [];

    for (const m of this.supportMessages) {
      if (
        !m.isDeleted &&
        (m.userId === resolvedUserId || m.threadId === userIdOrThreadId) &&
        rolesToMark.includes(m.senderRole) &&
        m.status === 'SENT'
      ) {
        m.status = 'DELIVERED';
        m.deliveredAt = nowIso;
        markedCount++;
        deliveredIds.push(m.id);
      }
    }

    if (isDatabaseHealthy()) {
      const dbRoles =
        senderRoleToMark === 'USER'
          ? ['USER', 'user']
          : ['ADMIN', 'SYSTEM', 'admin', 'system'];
      try {
        await prisma.supportMessage.updateMany({
          where: {
            AND: [
              { OR: [{ userId: resolvedUserId }, { threadId: userIdOrThreadId }] },
              { senderRole: { in: dbRoles } },
              { status: 'SENT' },
            ],
          },
          data: { status: 'DELIVERED', deliveredAt: now },
        });
      } catch (_) {}
    }

    return { markedCount, deliveredAt: nowIso, deliveredIds };
  }

  async markSupportMessagesRead(
    userIdOrThreadId: string,
    senderRoleToMark: 'USER' | 'ADMIN'
  ): Promise<{ markedCount: number; readAt: string; readMessageIds: string[] }> {
    const resolvedUserId = await this.resolveSupportUserIdAsync(userIdOrThreadId);
    const now = new Date();
    const nowIso = now.toISOString();
    const rolesToMark = senderRoleToMark === 'USER' ? ['USER'] : ['ADMIN', 'SYSTEM'];
    let markedCount = 0;
    const readMessageIds: string[] = [];

    for (const m of this.supportMessages) {
      if (
        !m.isDeleted &&
        (m.userId === resolvedUserId || m.threadId === userIdOrThreadId) &&
        rolesToMark.includes(m.senderRole) &&
        (!m.readAt || m.status !== 'READ')
      ) {
        m.status = 'READ';
        m.readAt = nowIso;
        markedCount++;
        readMessageIds.push(m.id);
      }
    }

    const memThread = this.supportThreads.get(resolvedUserId);
    if (memThread) {
      if (senderRoleToMark === 'USER') memThread.unreadForAdmin = 0;
      else memThread.unreadForUser = 0;
    }

    if (isDatabaseHealthy()) {
      const dbRoles =
        senderRoleToMark === 'USER'
          ? ['USER', 'user']
          : ['ADMIN', 'SYSTEM', 'admin', 'system'];
      const msgWhere = {
        AND: [
          { OR: [{ userId: resolvedUserId }, { threadId: userIdOrThreadId }] },
          { senderRole: { in: dbRoles } },
          { OR: [{ status: { not: 'READ' } }, { readAt: null }] },
        ],
      };
      try {
        const dbRes = await prisma.supportMessage.updateMany({
          where: msgWhere,
          data: {
            status: 'READ',
            readAt: now,
          },
        });
        markedCount = Math.max(markedCount, dbRes.count || 0);
      } catch (err: any) {
        console.warn('⚠️ [Support Read] updateMany readAt fallback:', err?.message);
        try {
          await prisma.$executeRawUnsafe(
            `ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "read_at" TIMESTAMP(3);`
          );
          const retryRes = await prisma.supportMessage.updateMany({
            where: msgWhere,
            data: { status: 'READ', readAt: now },
          });
          markedCount = Math.max(markedCount, retryRes.count || 0);
        } catch (_) {
          await prisma.supportMessage
            .updateMany({
              where: {
                AND: [
                  { OR: [{ userId: resolvedUserId }, { threadId: userIdOrThreadId }] },
                  { senderRole: { in: dbRoles } },
                  { status: { not: 'READ' } },
                ],
              },
              data: { status: 'READ' },
            })
            .catch(() => {});
        }
      }

      try {
        await prisma.supportThread.updateMany({
          where: {
            OR: [{ userId: resolvedUserId }, { id: userIdOrThreadId }],
          },
          data: senderRoleToMark === 'USER' ? { unreadForAdmin: 0 } : { unreadForUser: 0 },
        });
      } catch (_) {}
    }

    return { markedCount, readAt: nowIso, readMessageIds };
  }

  async getAllSupportThreads(options?: { search?: string; filter?: string }): Promise<SupportThreadSummary[]> {
    const threadMap = new Map<string, SupportMessageModel[]>();
    const threadMetaMap = new Map<string, { id: string; unreadForAdmin: number; unreadForUser: number; status: 'OPEN' | 'CLOSED'; lastMessageAt: string }>();

    if (isDatabaseHealthy()) {
      try {
        const dbThreads = await prisma.supportThread.findMany({
          orderBy: { lastMessageAt: 'desc' },
        });
        for (const t of dbThreads) {
          const meta = {
            id: t.id,
            unreadForAdmin: t.unreadForAdmin,
            unreadForUser: t.unreadForUser,
            status: ((t.status as any) || 'OPEN') as 'OPEN' | 'CLOSED',
            lastMessageAt: t.lastMessageAt.toISOString(),
          };
          threadMetaMap.set(t.userId, meta);
          this.supportThreads.set(t.userId, { userId: t.userId, ...meta });
          if (!threadMap.has(t.userId)) threadMap.set(t.userId, []);
        }

        const allDb = await prisma.supportMessage.findMany({
          orderBy: { createdAt: 'asc' },
        });
        for (const m of allDb) {
          if ((m as any).isDeleted) continue;
          const list = threadMap.get(m.userId) || [];
          list.push(this.mapDbSupportMessage(m, threadMetaMap.get(m.userId)?.id));
          threadMap.set(m.userId, list);
        }
      } catch (_) { }
    }

    for (const [uid, memThread] of this.supportThreads.entries()) {
      if (!threadMetaMap.has(uid)) {
        threadMetaMap.set(uid, {
          id: memThread.id,
          unreadForAdmin: memThread.unreadForAdmin,
          unreadForUser: memThread.unreadForUser,
          status: memThread.status,
          lastMessageAt: memThread.lastMessageAt,
        });
      }
      if (!threadMap.has(uid)) threadMap.set(uid, []);
    }

    for (const m of this.supportMessages) {
      if (m.isDeleted) continue;
      const list = threadMap.get(m.userId) || [];
      const existing = list.find((item) => item.id === m.id);
      if (!existing) {
        list.push(m);
        threadMap.set(m.userId, list);
      } else if ((m.status === 'READ' || m.readAt) && (!existing.readAt || existing.status !== 'READ')) {
        existing.status = 'READ';
        existing.readAt = m.readAt || existing.readAt;
      }
    }

    let threads: SupportThreadSummary[] = [];
    for (const [userId, msgs] of threadMap.entries()) {
      const user = await this.ensureUserLoaded(userId);
      const sortedMsgs = [...msgs].sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      );
      const meta = threadMetaMap.get(userId);
      const calculatedUnread = sortedMsgs.filter(
        (m) => m.senderRole === 'USER' && !m.readAt && m.status !== 'READ'
      ).length;
      const unreadForAdmin = sortedMsgs.length > 0 ? calculatedUnread : (meta?.unreadForAdmin ?? 0);
      const unreadForUser = sortedMsgs.filter(
        (m) => m.senderRole !== 'USER' && !m.readAt && m.status !== 'READ'
      ).length;
      const lastMsg = sortedMsgs[sortedMsgs.length - 1];

      let lastPreview = '';
      if (lastMsg) {
        if (lastMsg.type === 'voice') {
          const secs = Math.round(lastMsg.durationSec || lastMsg.duration || 0);
          const mins = Math.floor(secs / 60);
          const rem = String(secs % 60).padStart(2, '0');
          lastPreview = secs > 0 ? `🎤 Ovozli xabar (${mins}:${rem})` : '🎤 Ovozli xabar';
        } else if (lastMsg.type === 'image' || lastMsg.attachmentUrl || lastMsg.imageUrl) {
          lastPreview = lastMsg.message ? `📷 ${lastMsg.message}` : '📷 Rasm';
        } else {
          lastPreview = lastMsg.message || lastMsg.text || '';
        }
      }

      const threadId = meta?.id || lastMsg?.threadId || `thr_${userId}`;
      const plan = this.getUserPlan(user);

      threads.push({
        id: threadId,
        conversationId: threadId,
        threadId,
        userId,
        username: user?.username || 'user',
        displayName: user?.displayName || user?.username || 'O‘quvchi',
        email: user?.email,
        avatarUrl: user?.avatarUrl,
        plan,
        planExpiresAt: user?.planExpiresAt || user?.subscription?.proExpiresAt,
        unreadCount: unreadForAdmin,
        unreadForAdmin,
        unreadForUser,
        unreadByAdmin: unreadForAdmin,
        unreadByUser: unreadForUser,
        status: meta?.status || 'OPEN',
        lastMessage: lastPreview,
        lastMessageAt: lastMsg ? lastMsg.createdAt : (meta?.lastMessageAt || new Date().toISOString()),
        lastActiveAt: user?.lastActiveAt || (lastMsg ? lastMsg.createdAt : undefined),
      });
    }

    const filter = (options?.filter || 'all').toLowerCase().trim();
    if (filter === 'unread') {
      threads = threads.filter((t) => (t.unreadCount || 0) > 0);
    } else if (filter === 'premium' || filter === 'vip' || filter === 'pro') {
      threads = threads.filter((t) => t.plan === 'PRO' || t.plan === 'MAX');
    }

    const search = (options?.search || '').toLowerCase().trim();
    if (search) {
      threads = threads.filter((t) => {
        const nameMatch = (t.displayName || '').toLowerCase().includes(search);
        const userMatch = (t.username || '').toLowerCase().includes(search);
        const emailMatch = (t.email || '').toLowerCase().includes(search);
        const msgMatch = (t.lastMessage || '').toLowerCase().includes(search);
        return nameMatch || userMatch || emailMatch || msgMatch;
      });
    }

    return threads.sort((a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime());
  }

  // --- SMS Logging ---
  async createSmsLog(
    userId: string,
    phone: string,
    message: string,
    status: 'SENT' | 'FAILED',
    providerResponse?: string
  ): Promise<any> {
    const item = {
      id: `sms_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      userId,
      phone,
      message,
      status,
      providerResponse,
      createdAt: new Date().toISOString(),
    };
    this.smsLogs.unshift(item);
    if (this.smsLogs.length > 500) this.smsLogs = this.smsLogs.slice(0, 500);

    if (isDatabaseHealthy()) {
      try {
        await prisma.smsLog.create({
          data: {
            id: item.id,
            userId,
            phone,
            message,
            status,
            providerResponse: providerResponse || null,
          },
        });
      } catch (_) { }
    }

    return item;
  }

  async getSmsLogs(limit = 100): Promise<any[]> {
    if (isDatabaseHealthy()) {
      try {
        const dbLogs = await prisma.smsLog.findMany({
          orderBy: { createdAt: 'desc' },
          take: limit,
          include: { user: { select: { username: true, email: true, phone: true } } },
        });
        if (dbLogs.length > 0) return dbLogs;
      } catch (_) { }
    }
    return this.smsLogs.slice(0, limit);
  }

  updateUserActive(userId: string): void {
    const user = this.getUserById(userId);
    if (user) {
      user.lastActiveAt = new Date().toISOString();
    }
  }

  // --- User Accounts ---
  getUserById(id: string): UserAccount | undefined {
    return this.users.get(id);
  }

  getUserByEmail(email: string): UserAccount | undefined {
    return this.users.get(email.toLowerCase());
  }

  getUserByUsernameOrEmail(identifier: string): UserAccount | undefined {
    const clean = identifier.trim().toLowerCase();
    const byEmail = this.getUserByEmail(clean);
    if (byEmail) return byEmail;

    for (const user of this.users.values()) {
      if (user.username && user.username.toLowerCase() === clean) return user;
      if (user.displayName.toLowerCase() === clean) return user;
    }
    return undefined;
  }

  getUserByUsername(username: string): UserAccount | undefined {
    const clean = username.trim().toLowerCase();
    if (!clean) return undefined;
    for (const user of this.users.values()) {
      if ((user.usernameLower || user.username || '').trim().toLowerCase() === clean) return user;
    }
    return undefined;
  }

  async getUserByUsernameAsync(username: string): Promise<UserAccount | undefined> {
    const clean = username.trim().toLowerCase();
    if (!clean) return undefined;
    const cached = this.getUserByUsername(clean);
    if (cached) return cached;
    if (!isDatabaseHealthy()) return undefined;
    const record = await prisma.user.findFirst({
      where: {
        OR: [
          { usernameLower: clean },
          { username: { equals: username.trim(), mode: 'insensitive' } },
        ],
      },
      select: { id: true },
    });
    return record ? this.ensureUserLoaded(record.id) : undefined;
  }

  getUserByResetToken(token: string): UserAccount | undefined {
    const nowIso = new Date().toISOString();
    for (const user of this.users.values()) {
      if (user.resetToken === token && user.resetTokenExpiresAt && user.resetTokenExpiresAt > nowIso) {
        return user;
      }
    }
    return undefined;
  }

  setResetToken(identifier: string, token: string, expiresAt: string): UserAccount | null {
    const user = this.getUserByUsernameOrEmail(identifier);
    if (!user) return null;
    user.resetToken = token;
    user.resetTokenExpiresAt = expiresAt;
    this.updateUser(user.id, { resetToken: token, resetTokenExpiresAt: expiresAt });
    return user;
  }

  clearResetToken(userId: string): void {
    const user = this.getUserById(userId);
    if (!user) return;
    delete user.resetToken;
    delete user.resetTokenExpiresAt;
    this.updateUser(userId, { resetToken: undefined, resetTokenExpiresAt: undefined });
  }

  getUserByGoogleId(googleId: string): UserAccount | undefined {
    for (const user of this.users.values()) {
      if (user.googleId === googleId) return user;
    }
    return undefined;
  }

  getUserByAppleId(appleId: string): UserAccount | undefined {
    for (const user of this.users.values()) {
      if (user.appleId === appleId) return user;
    }
    return undefined;
  }

  getAllUsers(includeTestUsers: boolean = false): UserAccount[] {
    const unique = new Map<string, UserAccount>();
    for (const user of this.users.values()) {
      if (!includeTestUsers && user.isTestUser) continue;
      unique.set(user.id, user);
    }
    return Array.from(unique.values());
  }

  isUsernameTaken(rawUsername: string, excludeUserId?: string): boolean {
    const clean = (rawUsername || '').trim().toLowerCase();
    if (!clean) return false;
    for (const user of this.getAllUsers()) {
      if (excludeUserId && user.id === excludeUserId) continue;
      const lower = (user.usernameLower || user.username || '').trim().toLowerCase();
      if (lower === clean) return true;
    }
    return false;
  }

  getTakenUsernamesBatch(rawUsernames: string[]): Set<string> {
    const set = new Set(rawUsernames.map((u) => u.trim().toLowerCase()).filter(Boolean));
    const taken = new Set<string>();
    for (const user of this.getAllUsers()) {
      const lower = (user.usernameLower || user.username || '').trim().toLowerCase();
      if (set.has(lower)) {
        taken.add(lower);
      }
    }
    return taken;
  }

  createUser(user: UserAccount): UserAccount {
    if (user.discountEligible === undefined) {
      const createdAtMs = new Date(user.createdAt).getTime();
      user.discountEligible =
        (user.plan || 'FREE') === 'FREE' && Number.isFinite(createdAtMs);
      user.discountExpiresAt = Number.isFinite(createdAtMs)
        ? new Date(createdAtMs + 168 * 60 * 60 * 1000).toISOString()
        : undefined;
    }
    if (user.username) {
      user.usernameLower = user.username.trim().toLowerCase();
    }
    if (user.passwordHash && !user.passwordHash.startsWith('$2')) {
      user.passwordHash = bcrypt.hashSync(user.passwordHash, 10);
    }
    this.users.set(user.id, user);
    this.users.set(user.email.toLowerCase(), user);
    if (user.username) {
      this.users.set(user.username.toLowerCase(), user);
    }
    if (user.googleId) {
      this.users.set(user.googleId, user);
    }
    if (user.appleId) {
      this.users.set(user.appleId, user);
    }

    if (isDatabaseHealthy()) {
      this.persistUserToDatabase(user).catch((err) => {
        console.error(`❌ [PERSISTENCE ERROR] Error persisting user ${user.id} to PostgreSQL:`, err?.message);
      });
    } else if (config.isProduction) {
      console.error(`🚨 [CRITICAL ALERT] Cannot persist user ${user.id} to PostgreSQL: Database connection is not healthy!`);
    }

    return user;
  }

  verifyPassword(user: UserAccount, plainText: string): boolean {
    if (!user.passwordHash) return false;
    if (user.passwordHash.startsWith('$2')) {
      return bcrypt.compareSync(plainText, user.passwordHash);
    }
    return user.passwordHash === plainText;
  }

  updateUser(id: string, updates: Partial<UserAccount>): UserAccount {
    const user = this.getUserById(id);
    if (!user) throw new Error('Foydalanuvchi topilmadi');
    if (updates.username) {
      updates.usernameLower = updates.username.trim().toLowerCase();
    }
    if (updates.passwordHash && !updates.passwordHash.startsWith('$2')) {
      updates.passwordHash = bcrypt.hashSync(updates.passwordHash, 10);
    }
    const updated = { ...user, ...updates };
    this.users.set(user.id, updated);
    this.users.set(user.email.toLowerCase(), updated);
    if (updated.username) {
      this.users.set(updated.username.toLowerCase(), updated);
    }
    if (updated.googleId) {
      this.users.set(updated.googleId, updated);
    }
    if (updated.appleId) {
      this.users.set(updated.appleId, updated);
    }

    if (isDatabaseHealthy()) {
      this.persistUserToDatabase(updated).catch((err) => {
        console.error(`❌ [PERSISTENCE ERROR] Error updating user ${updated.id} in PostgreSQL:`, err?.message);
      });
    } else if (config.isProduction) {
      console.error(`🚨 [CRITICAL ALERT] Cannot update user ${updated.id} in PostgreSQL: Database connection is not healthy!`);
    }

    return updated;
  }

  deleteUser(id: string): boolean {
    const user = this.getUserById(id);
    if (!user) return false;
    this.removeUserFromMemory(user);

    if (isDatabaseHealthy()) {
      prisma.user.delete({ where: { id } }).catch((err) => {
        console.error(`❌ [PERSISTENCE ERROR] Error deleting user ${id} in PostgreSQL:`, err?.message);
      });
    } else if (config.isProduction) {
      console.error(`🚨 [CRITICAL ALERT] Cannot delete user ${id} in PostgreSQL: Database connection is not healthy!`);
    }

    return true;
  }

  async deleteUserPersisted(id: string): Promise<boolean> {
    const user = this.getUserById(id);
    if (!user) return false;

    if (isDatabaseHealthy()) {
      await prisma.user.delete({ where: { id } });
    } else if (config.isProduction) {
      throw new Error('Account deletion requires a healthy database connection.');
    }

    this.removeUserFromMemory(user);
    return true;
  }

  private removeUserFromMemory(user: UserAccount): void {
    this.users.delete(user.id);
    this.users.delete(user.email.toLowerCase());
    if (user.username) {
      this.users.delete(user.username.toLowerCase());
    }
    if (user.googleId) {
      this.users.delete(user.googleId);
    }
    if (user.appleId) {
      this.users.delete(user.appleId);
    }
  }

  async persistUserToDatabase(user: UserAccount): Promise<void> {
    if (!isDatabaseHealthy()) return;
    try {
      const existingDbUser = await prisma.user.findUnique({
        where: { id: user.id },
        select: { id: true, createdAt: true },
      });
      const persistedUser = await prisma.user.upsert({
        where: { id: user.id },
        update: {
          email: user.email.toLowerCase(),
          username: user.username?.trim() || null,
          usernameLower: user.username ? user.username.trim().toLowerCase() : null,
          passwordHash: user.passwordHash || null,
          googleId: user.googleId || null,
          appleId: user.appleId || null,
          plan: ((user.plan || 'FREE') as any),
          planExpiresAt: user.planExpiresAt ? new Date(user.planExpiresAt) : null,
          lastActiveAt: user.lastActiveAt ? new Date(user.lastActiveAt) : new Date(),
          reminderSmsEnabled: user.reminderSmsEnabled ?? false,
          reminderSmsTime: user.reminderSmsTime || null,
          phone: user.phone || null,
        },
        create: {
          id: user.id,
          email: user.email.toLowerCase(),
          username: user.username?.trim() || null,
          usernameLower: user.username ? user.username.trim().toLowerCase() : null,
          passwordHash: user.passwordHash || null,
          googleId: user.googleId || null,
          appleId: user.appleId || null,
          plan: ((user.plan || 'FREE') as any),
          planExpiresAt: user.planExpiresAt ? new Date(user.planExpiresAt) : null,
          lastActiveAt: user.lastActiveAt ? new Date(user.lastActiveAt) : new Date(),
          reminderSmsEnabled: user.reminderSmsEnabled ?? false,
          reminderSmsTime: user.reminderSmsTime || null,
          phone: user.phone || null,
        },
      });
      const discountStartedAt = existingDbUser?.createdAt || persistedUser.createdAt;
      const persistedDiscount = await prisma.userDiscount.upsert({
        where: { userId: user.id },
        update: {},
        create: {
          userId: user.id,
          discountPercent: 30,
          discountStartedAt,
          discountExpiresAt: new Date(discountStartedAt.getTime() + 168 * 60 * 60 * 1000),
          discountEligible: !existingDbUser && (user.plan || 'FREE') === 'FREE',
        },
      });
      user.discountEligible = persistedDiscount.discountEligible;
      user.discountExpiresAt = persistedDiscount.discountExpiresAt.toISOString();

      const dob = user.dateOfBirth ? new Date(user.dateOfBirth) : new Date('2015-05-15');
      await prisma.studentProfile.upsert({
        where: { userId: user.id },
        update: {
          displayName: user.displayName,
          grade: user.grade || 4,
          age: user.age || 10,
          mode: (user.mode || 'KIDS') as any,
          avatarUrl: user.avatarUrl || null,
          cityLevel: user.cityLevel || 1,
        },
        create: {
          userId: user.id,
          displayName: user.displayName,
          dateOfBirth: isNaN(dob.getTime()) ? new Date('2015-05-15') : dob,
          age: user.age || 10,
          mode: (user.mode || 'KIDS') as any,
          grade: user.grade || 4,
          avatarUrl: user.avatarUrl || null,
          cityLevel: user.cityLevel || 1,
        },
      });

      await prisma.coinWallet.upsert({
        where: { userId: user.id },
        update: { balance: user.coinBalance },
        create: {
          userId: user.id,
          balance: user.coinBalance,
        },
      });

      await prisma.studentXP.upsert({
        where: { userId: user.id },
        update: { totalXP: user.totalXP, level: user.level },
        create: {
          userId: user.id,
          totalXP: user.totalXP,
          level: user.level,
        },
      });

      if (user.subscription) {
        const trialStart = user.subscription.trialStartedAt ? new Date(user.subscription.trialStartedAt) : new Date();
        const trialExpiry = user.subscription.trialExpiresAt ? new Date(user.subscription.trialExpiresAt) : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
        const proStart = user.subscription.proStartedAt ? new Date(user.subscription.proStartedAt) : null;
        const proExpiry = user.subscription.proExpiresAt ? new Date(user.subscription.proExpiresAt) : null;
        await prisma.subscription.upsert({
          where: { userId: user.id },
          update: {
            status: user.subscription.status as any,
            trialStartedAt: isNaN(trialStart.getTime()) ? new Date() : trialStart,
            trialExpiresAt: isNaN(trialExpiry.getTime()) ? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) : trialExpiry,
            proStartedAt: proStart && !isNaN(proStart.getTime()) ? proStart : null,
            proExpiresAt: proExpiry && !isNaN(proExpiry.getTime()) ? proExpiry : null,
          },
          create: {
            userId: user.id,
            status: user.subscription.status as any,
            trialStartedAt: isNaN(trialStart.getTime()) ? new Date() : trialStart,
            trialExpiresAt: isNaN(trialExpiry.getTime()) ? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) : trialExpiry,
            proStartedAt: proStart && !isNaN(proStart.getTime()) ? proStart : null,
            proExpiresAt: proExpiry && !isNaN(proExpiry.getTime()) ? proExpiry : null,
          },
        });
      }

      // Persist completed lessons
      if (user.completedLessons && user.completedLessons.length > 0) {
        for (const lessonId of user.completedLessons) {
          try {
            await prisma.lessonProgress.upsert({
              where: { userId_lessonId: { userId: user.id, lessonId } },
              update: { isCompleted: true },
              create: { userId: user.id, lessonId, isCompleted: true },
            });
          } catch (_) { }
        }
      }

      // Persist placed buildings
      if (user.placedBuildings && user.placedBuildings.length > 0) {
        for (const b of user.placedBuildings) {
          try {
            await prisma.ownedBuilding.upsert({
              where: { userId_gridX_gridY: { userId: user.id, gridX: b.gridX, gridY: b.gridY } },
              update: { buildingKey: b.buildingKey },
              create: { userId: user.id, buildingKey: b.buildingKey, gridX: b.gridX, gridY: b.gridY },
            });
          } catch (_) { }
        }
      }

      // Persist unlocked achievements
      if (user.unlockedAchievements && user.unlockedAchievements.length > 0) {
        for (const achievementKey of user.unlockedAchievements) {
          try {
            await prisma.studentAchievement.upsert({
              where: { userId_achievementKey: { userId: user.id, achievementKey } },
              update: {},
              create: { userId: user.id, achievementKey },
            });
          } catch (_) { }
        }
      }

      // Persist rewarded questions
      if (user.rewardedQuestionIds && user.rewardedQuestionIds.length > 0) {
        for (const questionId of user.rewardedQuestionIds) {
          try {
            await prisma.rewardedQuestion.upsert({
              where: { userId_questionId: { userId: user.id, questionId } },
              update: {},
              create: { userId: user.id, questionId },
            });
          } catch (_) { }
        }
      }
    } catch (persistErr: any) {
      console.warn('⚠️ [Database Sync] persistUserToDatabase notice:', persistErr?.message);
    }
  }

  async initFromDatabase(): Promise<void> {
    try {
      if (!isDatabaseHealthy()) return;
      const dbUsers = await prisma.user.findMany({
        include: {
          studentProfile: true,
          subscription: true,
          coinWallet: true,
          studentXP: true,
          lessonProgress: true,
          rewardedQuestions: true,
          ownedBuildings: true,
          achievements: true,
          dailyTasks: true,
        },
      });

      for (const u of dbUsers) {
        const prof = u.studentProfile;
        const sub = u.subscription;
        const wallet = u.coinWallet;
        const xp = u.studentXP;

        const completedLessons = (u.lessonProgress || [])
          .filter((lp) => lp.isCompleted)
          .map((lp) => lp.lessonId);
        for (const lp of u.lessonProgress || []) {
          const best = Math.max(lp.bestPercent || 0, lp.percent || 0, lp.isCompleted ? 100 : 0);
          this.lessonStepProgress.set(`${u.id}:${lp.lessonId}`, {
            userId: u.id,
            lessonId: lp.lessonId,
            completedSteps: lp.completedSteps || (lp.isCompleted ? 5 : 0),
            percent: best,
            bestPercent: best,
            lastPercent: lp.lastPercent ?? lp.percent ?? 0,
            attempts: lp.attempts ?? (lp.isCompleted ? 1 : 0),
            xpGiven: lp.xpGiven ?? 0,
            coinGiven: Boolean(lp.coinGiven),
            isCompleted: lp.isCompleted,
            completedAt: lp.completedAt ? lp.completedAt.toISOString() : undefined,
          });
        }
        const rewardedQuestionIds = (u.rewardedQuestions || []).map((rq) => rq.questionId);
        const placedBuildings = (u.ownedBuildings || []).map((b) => ({
          buildingKey: b.buildingKey,
          gridX: b.gridX,
          gridY: b.gridY,
          constructedAt: b.constructedAt.toISOString(),
        }));
        const unlockedAchievements = (u.achievements || []).map((a) => a.achievementKey);
        const dailyTaskProgress: Record<string, { currentCount: number; isCompleted: boolean; claimed: boolean }> = {};
        for (const dt of u.dailyTasks || []) {
          dailyTaskProgress[dt.taskId] = {
            currentCount: dt.currentCount,
            isCompleted: dt.isCompleted,
            claimed: Boolean(dt.claimedAt),
          };
        }

        const userAccount: UserAccount = {
          id: u.id,
          email: u.email,
          username: u.username || undefined,
          usernameLower: (u as any).usernameLower || (u.username ? u.username.toLowerCase() : undefined),
          passwordHash: u.passwordHash || undefined,
          googleId: u.googleId || undefined,
          appleId: u.appleId || undefined,
          displayName: prof?.displayName || 'O‘quvchi',
          dateOfBirth: prof?.dateOfBirth ? prof.dateOfBirth.toISOString().split('T')[0] : '2015-05-15',
          age: prof?.age || 10,
          mode: (prof?.mode as any) || 'KIDS',
          grade: prof?.grade || 4,
          avatarUrl: prof?.avatarUrl || 'assets/images/avatar_kid.png',
          profileCompleted: Boolean(u.username && prof?.displayName),
          coinBalance: wallet?.balance ?? 0,
          totalXP: xp?.totalXP ?? 0,
          level: xp?.level ?? 1,
          cityLevel: prof?.cityLevel ?? 1,
          plan: ((u as any).plan || (sub?.status === 'PRO_ACTIVE' ? 'PRO' : 'FREE')) as any,
          planExpiresAt: (u as any).planExpiresAt ? (u as any).planExpiresAt.toISOString() : (sub?.proExpiresAt ? sub.proExpiresAt.toISOString() : undefined),
          lastActiveAt: (u as any).lastActiveAt ? (u as any).lastActiveAt.toISOString() : new Date().toISOString(),
          reminderSmsEnabled: (u as any).reminderSmsEnabled ?? false,
          reminderSmsTime: (u as any).reminderSmsTime || undefined,
          phone: (u as any).phone || undefined,
          subscription: {
            status: (((u as any).plan === 'PRO' || (u as any).plan === 'MAX') ? 'PRO_ACTIVE' : ((sub?.status as any) || 'FREE_TRIAL_ACTIVE')),
            trialStartedAt: sub?.trialStartedAt ? sub.trialStartedAt.toISOString() : new Date().toISOString(),
            trialExpiresAt: sub?.trialExpiresAt ? sub.trialExpiresAt.toISOString() : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
            proStartedAt: sub?.proStartedAt ? sub.proStartedAt.toISOString() : undefined,
            proExpiresAt: sub?.proExpiresAt ? sub.proExpiresAt.toISOString() : ((u as any).planExpiresAt ? (u as any).planExpiresAt.toISOString() : undefined),
            planName: (u as any).plan === 'MAX' ? 'MathCity Max' : ((u as any).plan === 'PRO' ? 'MathCity Pro' : 'MathCity Free Trial'),
            priceMonthlyUzs: (u as any).plan === 'MAX' ? 56000 : 29000,
          },
          placedBuildings,
          completedLessons,
          completedSections: [],
          solvedQuestions: completedLessons.length > 0 ? [...completedLessons] : [],
          rewardedQuestionIds,
          attemptedQuestionCount: completedLessons.length * 4,
          correctQuestionCount: completedLessons.length * 3,
          incorrectQuestionCount: completedLessons.length,
          dailyTaskProgress,
          unlockedAchievements,
          createdAt: u.createdAt.toISOString(),
        };

        this.users.set(userAccount.id, userAccount);
        this.users.set(userAccount.email.toLowerCase(), userAccount);
        if (userAccount.username) {
          this.users.set(userAccount.username.toLowerCase(), userAccount);
        }
        if (userAccount.googleId) {
          this.users.set(userAccount.googleId, userAccount);
        }
        if (userAccount.appleId) {
          this.users.set(userAccount.appleId, userAccount);
        }
      }
      if (dbUsers.length > 0) {
        console.log(`✅ [Database Sync] PostgreSQL bazasidan ${dbUsers.length} ta foydalanuvchi xotiraga yuklandi.`);
      }

      // Restore any in-progress (unsubmitted) test attempts from PostgreSQL
      try {
        const activeDbAttempts = await prisma.testAttempt.findMany({
          where: { submittedAt: null },
          orderBy: { createdAt: 'desc' },
        });
        for (const att of activeDbAttempts) {
          let parsedAnswers: Record<string, number> = {};
          try {
            const raw = (att as any).savedAnswers;
            if (typeof raw === 'string' && raw.trim()) {
              parsedAnswers = JSON.parse(raw);
            }
          } catch (_) {}
          this.testAttempts.set(att.id, {
            id: att.id,
            userId: att.userId,
            lessonId: att.lessonId,
            savedAnswers: parsedAnswers,
            createdAt: att.createdAt.toISOString(),
          });
          const activeKey = `${att.userId}:${att.lessonId}`;
          if (!this.activeTestAttemptByKey.has(activeKey)) {
            this.activeTestAttemptByKey.set(activeKey, att.id);
          }
        }
      } catch (_) {}

      // Also preload support threads and messages from PostgreSQL
      try {
        await prisma.$executeRawUnsafe(
          `ALTER TABLE "support_messages" ADD COLUMN IF NOT EXISTS "read_at" TIMESTAMP(3);`
        ).catch(() => {});
        const dbThreads = await prisma.supportThread.findMany({ orderBy: { lastMessageAt: 'desc' } });
        for (const t of dbThreads) {
          this.supportThreads.set(t.userId, {
            id: t.id,
            userId: t.userId,
            lastMessageAt: t.lastMessageAt.toISOString(),
            unreadForAdmin: t.unreadForAdmin,
            unreadForUser: t.unreadForUser,
            status: (t.status as 'OPEN' | 'CLOSED') || 'OPEN',
          });
        }
        const dbMsgs = await prisma.supportMessage.findMany({ orderBy: { createdAt: 'asc' } });
        for (const m of dbMsgs) {
          if ((m as any).isDeleted) continue;
          if (!this.supportMessages.some((existing) => existing.id === m.id)) {
            this.supportMessages.push(this.mapDbSupportMessage(m));
          }
        }
      } catch (e: any) {
        console.warn('⚠️ [Database Sync] Support preload notice:', e?.message);
      }

      // 3. Load announcements from PostgreSQL (or seed defaults if table empty)
      try {
        const dbAnnouncements = await (prisma as any).announcement.findMany({
          orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
        });
        if (Array.isArray(dbAnnouncements) && dbAnnouncements.length > 0) {
          this.announcements = dbAnnouncements.map((row: any) => ({
            id: row.id,
            title: row.title,
            text: row.text,
            imageUrl: row.imageUrl || undefined,
            buttonText: row.buttonText || 'Batafsil',
            buttonAction: row.buttonAction || '/kids/leaderboard',
            buttonRoute: row.buttonAction || '/kids/leaderboard',
            type: (row.type as AnnouncementType) || 'ANNOUNCEMENT',
            startAt: row.startAt ? new Date(row.startAt).toISOString() : new Date().toISOString(),
            startDate: row.startAt ? new Date(row.startAt).toISOString() : new Date().toISOString(),
            endAt: row.endAt ? new Date(row.endAt).toISOString() : undefined,
            endDate: row.endAt ? new Date(row.endAt).toISOString() : undefined,
            priority: row.priority ?? 0,
            autoCloseSeconds: row.autoCloseSeconds ?? 0,
            showDelaySeconds: row.showDelaySeconds ?? 0,
            delaySeconds: row.showDelaySeconds ?? 0,
            audience: (row.audience as any) || 'all',
            frequency: (row.frequency as any) || 'every_open',
            showCloseButton: row.showCloseButton !== false,
            maxShowsPerSession: row.maxShowsPerSession ?? 2,
            sessionGapSec: row.sessionGapSec ?? row.design?.sessionGapSec ?? 30,
            repeatIntervalMinutes: row.repeatIntervalMinutes ?? 15,
            maxDailyShows: row.maxDailyShows ?? null,
            totalLimit: row.totalLimit ?? row.design?.totalLimit ?? null,
            isDraft: row.isDraft === true,
            animationType: row.animationType || 'zoom',
            views: row.views ?? 0,
            clicks: row.clicks ?? 0,
            discountPercent: row.discountPercent ?? undefined,
            discountPrice: row.discountPrice ?? undefined,
            originalPrice: row.originalPrice ?? undefined,
            isActive: row.isActive !== false,
            createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : new Date().toISOString(),
            updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : new Date().toISOString(),
            design: row.design || undefined,
          }));
        } else {
          for (const seedAnn of this.announcements) {
            await this.persistAnnouncementToDb(seedAnn);
          }
        }
      } catch (e: any) {
        console.warn('⚠️ [Database Sync] Announcements preload notice:', e?.message);
      }

      // 5. Load AI Conversations & Messages from PostgreSQL
      try {
        const dbConvs = await prisma.aIConversation.findMany({ orderBy: { updatedAt: 'desc' } });
        for (const c of dbConvs) {
          this.conversations.set(c.id, {
            id: c.id,
            userId: c.userId,
            title: c.title || 'Yangi suhbat',
            createdAt: c.createdAt.toISOString(),
            updatedAt: c.updatedAt.toISOString(),
            messageCount: 0,
            preview: 'Suhbat',
          });
          this.conversationMessages.set(c.id, []);
        }
        const dbAiMsgs = await prisma.aIMessage.findMany({ orderBy: { createdAt: 'asc' } });
        for (const m of dbAiMsgs) {
          if (!m.conversationId) continue;
          const list = this.conversationMessages.get(m.conversationId) || [];
          list.push({
            id: m.id,
            userId: m.userId,
            conversationId: m.conversationId,
            role: m.role === 'user' ? 'user' : 'assistant',
            text: m.text,
            formulaLatex: m.formulaLatex,
            step: m.step ?? undefined,
            createdAt: m.createdAt.toISOString(),
          });
          this.conversationMessages.set(m.conversationId, list);
          const conv = this.conversations.get(m.conversationId);
          if (conv) {
            conv.messageCount = list.length;
            conv.preview = m.text.length > 60 ? `${m.text.substring(0, 60)}...` : m.text;
          }
        }
      } catch (e: any) {
        console.warn('⚠️ [Database Sync] AI Conversations preload notice:', e?.message);
      }

      // 6. Load & migrate 3D House Store catalog in PostgreSQL
      try {
        await this.initHouseStoreFromDatabase();
      } catch (e: any) {
        console.warn('⚠️ [Database Sync] House store preload notice:', e?.message);
      }

      // 7. Load tariff_history & repair any oversized (>31d monthly) active tariffs
      try {
        await this.initTariffHistoryAndRepair();
      } catch (e: any) {
        console.warn('⚠️ [Database Sync] Tariff history preload notice:', e?.message);
      }

      // 8. Hydrate daily AI Ustoz usage counters from PostgreSQL
      try {
        await aiQuotaStore.initFromDatabase();
      } catch (e: any) {
        console.warn('⚠️ [Database Sync] AI daily usage preload notice:', e?.message);
      }
    } catch (err: any) {
      console.warn('⚠️ [Database Sync] initFromDatabase notice:', err?.message);
    }
  }

  // --- Curriculum Hierarchy Queries ---
  getModules(grade?: number, userId?: string) {
    let mods = this.modules;
    if (grade !== undefined && !isNaN(grade)) {
      mods = mods.filter((m) => m.grade === grade);
    }

    return mods.map((m) => {
      const lessons = this.getModuleLessons(m.id, userId);
      const lessonCount = lessons.length;
      const questionCount = lessons.reduce((acc, l) => acc + (l.questionCount || 20), 0);
      const totalMinutes = lessons.reduce((acc, l) => acc + (l.estMinutes || 7), 0);
      const totalXp = lessons.reduce((acc, l) => acc + (l.rewardXP || 100), 0);
      const completedCount = lessons.filter((l) => l.isCompleted || (l.bestPercent && l.bestPercent >= 60)).length;
      const totalBestPercent = lessons.reduce((acc, l) => acc + (l.bestPercent || 0), 0);
      const percent = lessonCount > 0 ? Math.round(totalBestPercent / lessonCount) : 0;
      const earnedXp = lessons.reduce((acc, l) => acc + (l.earnedXp || 0), 0);

      return {
        id: m.id,
        grade: m.grade,
        subject: m.subject,
        part: m.part,
        title: m.title,
        orderIndex: m.orderIndex,
        comingSoon: m.comingSoon,
        lessonCount,
        questionCount,
        totalMinutes,
        percent,
        earnedXp,
        totalXp,
        isCompleted: lessonCount > 0 && completedCount === lessonCount,
      };
    });
  }

  getModuleLessons(moduleId: string, userId?: string) {
    const user = userId ? this.users.get(userId) : undefined;
    const isPro = !!(user && (user.subscription?.status === 'PRO_ACTIVE' || (user as any).isPro));
    const completedLessonIds = user?.completedLessons || [];

    // Filter lessons strictly by moduleId
    let moduleLessons = this.lessons.filter((l) => l.moduleId === moduleId);
    if (moduleLessons.length === 0 && (moduleId === 'module-g1-p1')) {
      moduleLessons = this.lessons.filter((l) => l.moduleId === 'module-g1-p1' || (!l.moduleId && l.grade === 1));
    }

    // Sort by orderIndex asc
    moduleLessons.sort((a, b) => (a.orderIndex || 0) - (b.orderIndex || 0));

    // For Part 2 (module-g1-p2), check if Part 1 Lesson 41 has been passed:
    let prevLessonPassed = true;
    if (moduleId === 'module-g1-p2') {
      const l41Prog = userId ? this.lessonStepProgress.get(`${userId}:lesson-g1-41`) : null;
      const l41Passed = completedLessonIds.includes('lesson-g1-41') || ((l41Prog?.bestPercent ?? 0) >= 60);
      prevLessonPassed = l41Passed;
    } else if (moduleId === 'module-g1-p3') {
      const l74Prog = userId ? this.lessonStepProgress.get(`${userId}:lesson-g1-74`) : null;
      const l74Passed = completedLessonIds.includes('lesson-g1-74') || ((l74Prog?.bestPercent ?? 0) >= 60);
      prevLessonPassed = l74Passed;
    } else if (moduleId === 'module-g1-p4') {
      const lP3LastProg = userId ? this.lessonStepProgress.get(`${userId}:lesson-g1-p3-43`) : null;
      const lP3LastPassed = completedLessonIds.includes('lesson-g1-p3-43') || ((lP3LastProg?.bestPercent ?? 0) >= 60);
      prevLessonPassed = lP3LastPassed;
    }

    return moduleLessons.map((l, index) => {
      const stepProgKey = userId ? `${userId}:${l.id}` : null;
      const stepProg = stepProgKey ? this.lessonStepProgress.get(stepProgKey) : null;

      const isCompleted = completedLessonIds.includes(l.id) || (stepProg?.isCompleted ?? false);
      const completedSteps = stepProg ? stepProg.completedSteps : (isCompleted ? 5 : 0);
      const bestPercent = stepProg?.bestPercent ?? (isCompleted ? 100 : 0);
      const lastPercent = stepProg?.lastPercent ?? 0;
      const attempts = stepProg?.attempts ?? (isCompleted ? 1 : 0);
      const isPassed = bestPercent >= 60 || isCompleted;
      const percent = bestPercent;
      const earnedXp = stepProg ? stepProg.xpGiven : (isCompleted ? (l.rewardXP || 100) : 0);

      // Sequential unlocking:
      // Part 1: Lesson 1 is always unlocked. Lesson k unlocked if k-1 passed.
      // Part 2: Lesson 1 (Lesson 42) unlocked only if Lesson 41 passed. Lesson k unlocked if k-1 passed.
      // Pro users have all lessons unlocked!
      let isLocked = false;
      if (!isPro) {
        if ((moduleId === 'module-g1-p1' || moduleId === 'module-g2-p1' || moduleId === 'module-g2-p2') && index === 0) {
          isLocked = false;
        } else {
          isLocked = !prevLessonPassed;
        }
      }

      // Update for next lesson
      prevLessonPassed = isPassed;

      let status = 'NOT_STARTED';
      if (isLocked) {
        status = 'LOCKED';
      } else if (isPassed) {
        status = 'COMPLETED';
      } else if (attempts > 0 && bestPercent < 60) {
        status = 'RETRY';
      } else if (completedSteps > 0) {
        status = 'IN_PROGRESS';
      }

      return {
        id: l.id,
        courseId: l.courseId || `course-g${l.grade || 1}-math`,
        moduleId: l.moduleId || moduleId,
        grade: l.grade ?? (moduleId.includes('g2') ? 2 : 1),
        mode: l.mode || 'KIDS',
        order: l.orderIndex,
        orderIndex: l.orderIndex,
        bookNumber: (moduleId === 'module-g2-p1' || moduleId === 'module-g2-p2')
          ? (l.bookNumber ?? null)
          : (l.bookNumber || (moduleId === 'module-g1-p4' ? (l.orderIndex + 111) : moduleId === 'module-g1-p2' ? (l.orderIndex + 41) : l.orderIndex)),
        isReview: l.isReview || false,
        title: l.title,
        topicKey: l.topicKey || l.id,
        chapterTitle: l.chapterTitle,
        shortDesc: l.description,
        description: l.description,
        emoji: l.emoji || l.icon || '📘',
        intro: l.intro || l.description,
        keyPoints: l.keyPoints || [],
        miniExample: l.miniExample || '',
        xpReward: l.rewardXP || 100,
        rewardXP: l.rewardXP || 100,
        coinReward: l.rewardCoins || 12,
        rewardCoins: l.rewardCoins || 12,
        estMinutes: l.estMinutes || 7,
        questionCount: l.questionCount || (l.test ? l.test.length : 20),
        completedSteps,
        percent,
        bestPercent,
        lastPercent,
        attempts,
        earnedXp,
        isCompleted: isPassed,
        isLocked,
        hasActiveTestAttempt: Boolean(this.getActiveTestAttemptSummary(userId, l.id)),
        status,
        practice: l.practice || [],
        test: l.test || [],
        questions: l.questions || [],
      };
    });
  }

  getNextLessonId(lessonId: string): string | null {
    const current = this.getLessonById(lessonId);
    if (!current || !current.moduleId) return null;
    const modLessons = this.lessons
      .filter((l) => l.moduleId === current.moduleId)
      .sort((a, b) => (a.orderIndex || 0) - (b.orderIndex || 0));
    const idx = modLessons.findIndex((l) => l.id === current.id);
    if (idx >= 0 && idx + 1 < modLessons.length) {
      return modLessons[idx + 1].id;
    }
    return null;
  }

  getActiveTestAttemptSummary(userId?: string, lessonId?: string) {
    if (!userId || !lessonId) return null;
    const lesson = this.getLessonById(lessonId);
    const resolvedId = lesson?.id || lessonId;
    const key = `${userId}:${resolvedId}`;
    const attemptId = this.activeTestAttemptByKey.get(key);
    if (!attemptId) return null;
    const att = this.testAttempts.get(attemptId);
    if (!att || att.submittedAt) {
      this.activeTestAttemptByKey.delete(key);
      return null;
    }
    return {
      attemptId: att.id,
      lessonId: resolvedId,
      savedAnswers: (att.savedAnswers || {}) as Record<string, number>,
      createdAt: att.createdAt,
    };
  }

  startTestAttempt(userId: string, lessonId: string, forceNew: boolean = false) {
    const user = this.users.get(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi.');

    const lesson = this.getLessonById(lessonId);
    if (!lesson) throw new Error('Dars topilmadi.');

    const questions = (lesson.test && lesson.test.length > 0)
      ? lesson.test
      : (lesson.questions || []);

    const safeQuestions = questions.map((q, idx) => ({
      id: q.id || `q-${lesson.id}-${idx + 1}`,
      order: q.order || idx + 1,
      text: q.text || (q as any).prompt,
      prompt: q.text || (q as any).prompt,
      options: q.options,
    }));

    const activeKey = `${userId}:${lesson.id}`;
    if (!forceNew) {
      const existingId = this.activeTestAttemptByKey.get(activeKey);
      const existing = existingId ? this.testAttempts.get(existingId) : null;
      if (existing && !existing.submittedAt) {
        return {
          attemptId: existing.id,
          lessonId: lesson.id,
          lessonTitle: lesson.title,
          totalCount: safeQuestions.length,
          questions: safeQuestions,
          savedAnswers: existing.savedAnswers || {},
          resumed: true,
        };
      }
    }

    const attemptId = `att_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

    const testAttempt = {
      id: attemptId,
      userId,
      lessonId: lesson.id,
      savedAnswers: {} as Record<string, number>,
      createdAt: new Date().toISOString(),
    };
    this.testAttempts.set(attemptId, testAttempt);
    this.activeTestAttemptByKey.set(activeKey, attemptId);

    if (isDatabaseHealthy()) {
      prisma.testAttempt.create({
        data: {
          id: attemptId,
          userId,
          lessonId: lesson.id,
          questionOrder: JSON.stringify(questions.map((q) => q.id)),
          optionOrder: '{}',
        },
      }).catch(() => { });
    }

    return {
      attemptId,
      lessonId: lesson.id,
      lessonTitle: lesson.title,
      totalCount: safeQuestions.length,
      questions: safeQuestions,
      savedAnswers: {},
      resumed: false,
    };
  }

  saveTestAttemptProgress(
    userId: string,
    lessonId: string,
    attemptId: string | undefined,
    answers: { [key: string]: number } | number[]
  ) {
    const user = this.users.get(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi.');

    const lesson = this.getLessonById(lessonId);
    if (!lesson) throw new Error('Dars topilmadi.');

    const activeKey = `${userId}:${lesson.id}`;
    const resolvedAttemptId = attemptId || this.activeTestAttemptByKey.get(activeKey) || `att_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    let attempt = this.testAttempts.get(resolvedAttemptId);
    if (!attempt) {
      attempt = {
        id: resolvedAttemptId,
        userId,
        lessonId: lesson.id,
        savedAnswers: {} as Record<string, number>,
        createdAt: new Date().toISOString(),
      };
      this.testAttempts.set(resolvedAttemptId, attempt);
    }
    if (!attempt.submittedAt) {
      this.activeTestAttemptByKey.set(activeKey, attempt.id);
    }

    const normalized: Record<string, number> = { ...(attempt.savedAnswers || {}) };
    if (Array.isArray(answers)) {
      const questions = (lesson.test && lesson.test.length > 0) ? lesson.test : (lesson.questions || []);
      answers.forEach((optIdx, idx) => {
        if (typeof optIdx === 'number' && optIdx >= 0 && questions[idx]) {
          normalized[questions[idx].id] = optIdx;
        }
      });
    } else if (answers && typeof answers === 'object') {
      for (const [qId, optIdx] of Object.entries(answers)) {
        if (typeof optIdx === 'number' && optIdx >= 0) {
          normalized[qId] = optIdx;
        }
      }
    }
    attempt.savedAnswers = normalized;

    if (isDatabaseHealthy()) {
      prisma.$executeRawUnsafe(
        `UPDATE "test_attempts" SET "saved_answers" = $1 WHERE "id" = $2`,
        JSON.stringify(normalized),
        attempt.id
      ).catch(() => { });
    }

    return {
      attemptId: attempt.id,
      lessonId: lesson.id,
      savedAnswers: normalized,
      answeredCount: Object.keys(normalized).length,
    };
  }

  submitTestAttempt(
    userId: string,
    lessonId: string,
    attemptId: string,
    answers: { [key: string]: number } | number[]
  ) {
    const user = this.users.get(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi.');

    const lesson = this.getLessonById(lessonId);
    if (!lesson) throw new Error('Dars topilmadi.');

    const questions = (lesson.test && lesson.test.length > 0)
      ? lesson.test
      : (lesson.questions || []);

    const {
      correctCount,
      totalCount,
      percent,
      isPassed,
      reviews,
    } = gradeTestAnswers(lesson.id, questions, answers);

    // Progress update
    const key = `${userId}:${lesson.id}`;
    let prog = this.lessonStepProgress.get(key);
    if (!prog) {
      prog = {
        userId,
        lessonId: lesson.id,
        completedSteps: isPassed ? 5 : 4,
        percent,
        xpGiven: 0,
        isCompleted: isPassed,
        completedAt: isPassed ? new Date().toISOString() : undefined,
        bestPercent: percent,
        lastPercent: percent,
        attempts: 1,
        coinGiven: false,
      };
    } else {
      prog.attempts = (prog.attempts || 0) + 1;
      prog.lastPercent = percent;
      const oldBest = prog.bestPercent || 0;
      prog.bestPercent = Math.max(oldBest, percent);
      prog.percent = prog.bestPercent;
      if (isPassed) {
        prog.isCompleted = true;
        prog.completedSteps = 5;
        if (!prog.completedAt) {
          prog.completedAt = new Date().toISOString();
        }
      } else {
        prog.completedSteps = Math.max(prog.completedSteps || 0, 4);
      }
    }

    // Proportional XP tied to bestPercent (never exceeds rewardXP across retakes)
    const totalXp = lesson.rewardXP || lesson.xpReward || 100;
    const targetTotalXp = Math.round((totalXp * (prog.bestPercent || 0)) / 100);
    const prevXpGiven = prog.xpGiven || 0;
    const incrementalXp = Math.max(0, targetTotalXp - prevXpGiven);

    if (incrementalXp > 0) {
      user.totalXP += incrementalXp;
      prog.xpGiven = prevXpGiven + incrementalXp;
    }

    // Coins: awarded once on first pass (>= 60%)
    let coinsAwarded = 0;
    if (isPassed && !prog.coinGiven) {
      coinsAwarded = lesson.rewardCoins || lesson.coinReward || 12;
      user.coinBalance += coinsAwarded;
      prog.coinGiven = true;
    }

    if (isPassed) {
      user.completedLessons = user.completedLessons || [];
      user.unlockedAchievements = user.unlockedAchievements || [];
      if (!user.completedLessons.includes(lesson.id)) {
        user.completedLessons.push(lesson.id);
      }
      this.advanceMissionProgress(user.id, 'COMPLETE_LESSON', 1);
      if (!user.unlockedAchievements.includes('ach_first_step')) {
        user.unlockedAchievements.push('ach_first_step');
      }
      this.recordDailyLessonCompleted(user.id, lesson.id);
    }

    this.lessonStepProgress.set(key, prog);
    this.activeTestAttemptByKey.delete(`${userId}:${lesson.id}`);

    const attempt = this.testAttempts.get(attemptId);
    if (attempt) {
      attempt.submittedAt = new Date().toISOString();
      attempt.correctCount = correctCount;
      attempt.totalCount = totalCount;
      attempt.percent = percent;
    }

    if (isDatabaseHealthy()) {
      prisma.testAttempt.update({
        where: { id: attemptId },
        data: {
          submittedAt: new Date(),
          correct: correctCount,
          total: totalCount,
          percent,
        },
      }).catch(() => { });

      const coinGivenInt = prog.coinGiven ? 1 : 0;
      prisma.lessonProgress.upsert({
        where: { userId_lessonId: { userId, lessonId: lesson.id } },
        update: {
          bestPercent: prog.bestPercent,
          lastPercent: prog.lastPercent,
          percent: prog.percent,
          attempts: prog.attempts,
          coinGiven: coinGivenInt,
          completedSteps: prog.completedSteps,
          isCompleted: prog.isCompleted,
          completedAt: prog.completedAt ? new Date(prog.completedAt) : undefined,
          xpGiven: prog.xpGiven,
        },
        create: {
          userId,
          lessonId: lesson.id,
          bestPercent: prog.bestPercent,
          lastPercent: prog.lastPercent,
          percent: prog.percent,
          attempts: prog.attempts,
          coinGiven: coinGivenInt,
          completedSteps: prog.completedSteps,
          isCompleted: prog.isCompleted,
          completedAt: prog.completedAt ? new Date(prog.completedAt) : undefined,
          xpGiven: prog.xpGiven,
        },
      }).catch(() => { });

      this.persistUserToDatabase(user).catch(() => { });
    }

    const nextLessonId = this.getNextLessonId(lesson.id);

    return {
      attemptId,
      lessonId: lesson.id,
      lessonTitle: lesson.title,
      correctCount,
      incorrectCount: totalCount - correctCount,
      totalCount,
      percent,
      isPassed,
      nextLessonId,
      unlockedNextLesson: isPassed,
      xpAwarded: incrementalXp,
      earnedXp: prog.xpGiven || 0,
      coinsAwarded,
      bestPercent: prog.bestPercent,
      lastPercent: prog.lastPercent,
      attempts: prog.attempts,
      coinBalance: user.coinBalance,
      totalXP: user.totalXP,
      questions: reviews,
    };
  }

  getLessonStepProgress(userId: string, lessonId: string): LessonStepProgress {
    const key = `${userId}:${lessonId}`;
    let prog = this.lessonStepProgress.get(key);
    if (!prog) {
      const user = this.users.get(userId);
      const isCompleted = (user?.completedLessons || []).includes(lessonId);
      prog = {
        userId,
        lessonId,
        completedSteps: isCompleted ? 5 : 0,
        percent: isCompleted ? 100 : 0,
        xpGiven: isCompleted ? 100 : 0,
        isCompleted,
      };
      this.lessonStepProgress.set(key, prog);
    }
    return prog;
  }

  recordLessonStep(userId: string, lessonId: string, step: number) {
    const user = this.users.get(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi.');

    const lesson = this.getLessonById(lessonId);
    if (!lesson) throw new Error('Dars topilmadi.');

    if (lesson.isReview) {
      return {
        lessonId,
        completedSteps: step,
        percent: 0,
        xpAwarded: 0,
        coinsAwarded: 0,
        isFirstCompletion: false,
        isCompleted: false,
      };
    }

    const clampedStep = Math.max(1, Math.min(5, Math.floor(step)));
    const key = `${userId}:${lesson.id}`;
    let prog = this.lessonStepProgress.get(key);
    if (!prog) {
      const isCompleted = (user.completedLessons || []).includes(lesson.id);
      prog = {
        userId,
        lessonId: lesson.id,
        completedSteps: isCompleted ? 5 : 0,
        percent: isCompleted ? 100 : 0,
        bestPercent: isCompleted ? 100 : 0,
        lastPercent: isCompleted ? 100 : 0,
        attempts: isCompleted ? 1 : 0,
        xpGiven: isCompleted ? (lesson.rewardXP || 90) : 0,
        coinGiven: isCompleted,
        isCompleted,
      };
    }

    // Track visited step (reading steps 1-4, or entering mini-test step 5).
    // Completion, percent (bestPercent), coins, and XP strictly come from submitting the mini-test!
    prog.completedSteps = Math.max(prog.completedSteps, clampedStep);
    prog.percent = prog.bestPercent ?? (prog.isCompleted ? 100 : 0);
    this.lessonStepProgress.set(key, prog);

    if (isDatabaseHealthy()) {
      prisma.lessonProgress
        .upsert({
          where: { userId_lessonId: { userId: user.id, lessonId: lesson.id } },
          update: {
            completedSteps: prog.completedSteps,
            percent: prog.percent,
          },
          create: {
            userId: user.id,
            lessonId: lesson.id,
            completedSteps: prog.completedSteps,
            percent: prog.percent,
            bestPercent: prog.bestPercent ?? 0,
            lastPercent: prog.lastPercent ?? 0,
            attempts: prog.attempts ?? 0,
            xpGiven: prog.xpGiven ?? 0,
            coinGiven: prog.coinGiven ? 1 : 0,
            isCompleted: prog.isCompleted,
          },
        })
        .catch(() => { });
    }

    return {
      lessonId: lesson.id,
      step: clampedStep,
      completedSteps: prog.completedSteps,
      percent: prog.percent,
      xpAwarded: 0,
      coinsAwarded: 0,
      totalXP: user.totalXP,
      coinBalance: user.coinBalance,
      isCompleted: prog.isCompleted,
      isFirstCompletion: false,
      message: `${clampedStep}-qadam ko‘rildi.`,
    };
  }

  getLessons(mode?: 'KIDS', grade?: number, includeDrafts: boolean = false): LessonModel[] {
    let list = this.lessons;
    if (!includeDrafts) {
      list = list.filter((l) => l.status !== 'DRAFT');
    }
    if (mode) {
      list = list.filter((l) => l.mode === mode);
    }
    if (grade) {
      list = list.filter((l) => l.grade === grade);
    }
    return list;
  }

  getLessonById(id: string): LessonModel | undefined {
    if (!id) return undefined;
    const direct = this.lessons.find((l) => l.id === id);
    if (direct) return direct;

    // 1. Direct prefix translation: lesson-k{grade}-{index} -> lesson-g{grade}-{index}
    // e.g. lesson-k2-01 -> lesson-g2-01, lesson-k1-01 -> lesson-g1-01
    const kidMatch = id.match(/^lesson-k(\d+)-(\d+)$/i);
    if (kidMatch) {
      const grade = parseInt(kidMatch[1], 10);
      const idx = kidMatch[2];
      const gId = `lesson-g${grade}-${idx}`;
      const foundG = this.lessons.find((l) => l.id === gId);
      if (foundG) return foundG;
    }

    // 2. Specific known aliases
    if (id === 'lesson-k3-01') {
      const g3 = this.lessons.find((l) => l.id === 'lesson-g3-addsub' || l.id === 'lesson-g3-01');
      if (g3) return g3;
    }
    if (id === 'lesson-k2-01') {
      const g2 = this.lessons.find((l) => l.id === 'lesson-g2-01');
      if (g2) return g2;
    }
    if (id === 'lesson-k1-01') {
      const g1 = this.lessons.find((l) => l.id === 'lesson-g1-01');
      if (g1) return g1;
    }
    if (id === 'lesson-k4-01') {
      const g4 = this.lessons.find((l) => l.id === 'lesson-g4-01');
      if (g4) return g4;
    }

    // 3. Match by case-insensitive ID
    const ci = this.lessons.find((l) => l.id.toLowerCase() === id.toLowerCase());
    if (ci) return ci;

    return undefined;
  }

  getSectionById(sectionId: string): { lesson: LessonModel; section: SectionModel } | undefined {
    // 1. Exact match
    for (const l of this.lessons) {
      const s = l.sections.find((sec) => sec.id === sectionId);
      if (s) return { lesson: l, section: s };
    }
    // 2. Fuzzy / alias match (e.g. 'section-k3-01-s1' or 'sec-k3-01-s1')
    for (const l of this.lessons) {
      for (const s of l.sections) {
        if (s.id.includes(sectionId) || sectionId.includes(s.id)) {
          return { lesson: l, section: s };
        }
      }
    }
    // 3. Fallback to first available section
    if (this.lessons.length > 0 && this.lessons[0].sections.length > 0) {
      return { lesson: this.lessons[0], section: this.lessons[0].sections[0] };
    }
    return undefined;
  }

  findQuestionById(questionId: string): { lesson?: LessonModel; section?: SectionModel; question: QuestionModel } | undefined {
    // 0. Check Question Bank (active and archived)
    const qBank = mathQuestionBank.find((q) => q.id === questionId) || archivedDemoQuestions.find((q) => q.id === questionId);
    if (qBank) {
      return {
        question: {
          id: qBank.id,
          lessonId: `grade-${qBank.grade}-bank`,
          sectionId: `topic-${qBank.topic}`,
          prompt: qBank.prompt,
          type: qBank.type,
          options: qBank.options,
          correctAnswer: qBank.correctAnswer,
          explanation: qBank.explanation,
          hint: qBank.hint,
          formulaLatex: qBank.formulaLatex,
          difficulty: qBank.difficulty,
          orderIndex: 1,
        },
      };
    }

    // 1. Exact match in lessons
    for (const l of this.lessons) {
      for (const s of l.sections) {
        const q = s.questions.find((item) => item.id === questionId);
        if (q) return { lesson: l, section: s, question: q };
      }
    }
    // 2. Fallback to first available question (for 'q-math-01' or dynamic practice)
    if (
      this.lessons.length > 0 &&
      this.lessons[0].sections.length > 0 &&
      this.lessons[0].sections[0].questions.length > 0
    ) {
      const l = this.lessons[0];
      const s = l.sections[0];
      const q = s.questions[0];
      return { lesson: l, section: s, question: { ...q, id: questionId } };
    }
    return undefined;
  }

  // --- Admin Curriculum & Question Management ---
  addLesson(lesson: LessonModel): void {
    this.lessons.push(lesson);
    if (lesson.moduleId) {
      const mod = this.modules.find((m) => m.id === lesson.moduleId);
      if (mod) {
        mod.comingSoon = false;
      }
    }
  }

  updateLesson(id: string, updates: Partial<LessonModel>): boolean {
    const idx = this.lessons.findIndex((l) => l.id === id);
    if (idx === -1) return false;
    this.lessons[idx] = { ...this.lessons[idx], ...updates };
    return true;
  }

  deleteLesson(id: string): boolean {
    const idx = this.lessons.findIndex((l) => l.id === id);
    if (idx === -1) return false;
    this.lessons.splice(idx, 1);
    return true;
  }

  getAllQuestions(): QuestionModel[] {
    const questions: QuestionModel[] = [];
    for (const l of this.lessons) {
      for (const s of l.sections) {
        questions.push(...s.questions);
      }
    }
    return questions;
  }

  addQuestion(sectionId: string, question: QuestionModel): boolean {
    for (const l of this.lessons) {
      const s = l.sections.find((sec) => sec.id === sectionId);
      if (s) {
        s.questions.push(question);
        return true;
      }
    }
    return false;
  }

  getQuestionsForTest(grade?: number, count = 10, topic?: string, audience?: 'KIDS'): QuestionBankItem[] {
    let pool = mathQuestionBank.filter((q) => q.isPublished);

    // If active question bank is empty and running under Jest automated test suite, use archived bank
    if (pool.length === 0 && process.env.NODE_ENV === 'test') {
      pool = archivedDemoQuestions.filter((q) => q.isPublished);
    }

    if (audience) {
      pool = pool.filter((q) => q.audience === audience || (!q.audience && (audience === 'KIDS' ? q.grade <= 4 : q.grade >= 5)));
    }

    if (topic && topic.trim() !== '') {
      const topicMatches = pool.filter((q) => q.topic.toLowerCase().includes(topic.toLowerCase()));
      if (topicMatches.length >= count) {
        pool = topicMatches;
      }
    }
    if (grade && grade > 0) {
      const gradeMatches = pool.filter((q) => Math.abs(q.grade - grade) <= 1);
      if (gradeMatches.length >= count) {
        pool = gradeMatches;
      }
    }
    // Shuffle and pick requested count
    const shuffled = [...pool].sort(() => 0.5 - Math.random());
    return shuffled.slice(0, count);
  }

  // --- Coin Wallet Transactions ---
  creditCoins(userId: string, amount: number, reason: string): { newBalance: number } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');
    user.coinBalance += amount;
    this.persistUserToDatabase(user).catch(() => { });
    return { newBalance: user.coinBalance };
  }

  debitCoins(userId: string, amount: number, reason: string): { newBalance: number } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');
    if (user.coinBalance < amount) {
      throw new Error('Yetarli oltin tanga mavjud emas');
    }
    user.coinBalance -= amount;
    this.persistUserToDatabase(user).catch(() => { });
    return { newBalance: user.coinBalance };
  }

  // --- 1 COIN PER QUESTION CRITICAL BUSINESS LOGIC ---
  submitQuestionAnswer(
    userId: string,
    questionId: string,
    isCorrect: boolean,
    forceSingleCoin: boolean = false,
    difficultyOverride?: string
  ): {
    coinsAwarded: number;
    xpAwarded: number;
    planTier: 'FREE' | 'PRO' | 'MAX';
    coinMultiplier: number;
    difficultyCoeff: number;
    newCoinBalance: number;
    newTotalXP: number;
    newLevel: number;
    isFirstTimeCorrect: boolean;
    accuracyPercentage: number;
    totalAttempted: number;
    totalCorrect: number;
  } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');

    user.attemptedQuestionCount++;

    let coinsAwarded = 0;
    let xpAwarded = 0;
    let isFirstTimeCorrect = false;
    const rewardMeta = this.getExerciseRewardPreview(user);
    const qLookup = this.findQuestionById(questionId)?.question;
    const difficultyCoeff = this.getDifficultyMultiplier(difficultyOverride || (qLookup as any)?.difficulty);

    if (isCorrect) {
      user.correctQuestionCount++;

      if (!user.solvedQuestions.includes(questionId)) {
        user.solvedQuestions.push(questionId);
      }

      const eligibleCoinReward = forceSingleCoin
        ? 1
        : Math.max(0, Math.round(rewardMeta.baseCoins * difficultyCoeff));
      const eligibleXpReward = forceSingleCoin
        ? 10
        : Math.max(0, Math.round(rewardMeta.baseXp * difficultyCoeff));

      // STRICT RULE: Award coins & XP ONLY if this question has NOT previously awarded rewards
      if (!user.rewardedQuestionIds.includes(questionId)) {
        user.rewardedQuestionIds.push(questionId);
        coinsAwarded = eligibleCoinReward;
        xpAwarded = eligibleXpReward;
        user.coinBalance += eligibleCoinReward;
        isFirstTimeCorrect = true;
      } else {
        // Repeated solve: 0 extra coins, 0 extra XP (strictly idempotent)
        coinsAwarded = 0;
        xpAwarded = 0;
      }

      // Add XP & level check
      if (xpAwarded > 0) {
        this.addXP(userId, xpAwarded);
      }

      // Update daily task: task_solve_5
      if (user.dailyTaskProgress['task_solve_5']) {
        const t = user.dailyTaskProgress['task_solve_5'];
        t.currentCount = Math.min(5, t.currentCount + 1);
        if (t.currentCount >= 5) t.isCompleted = true;
      }

      // Consecutive correct answers & achievement: ach_math_whiz
      user.consecutiveCorrectAnswers = (user.consecutiveCorrectAnswers || 0) + 1;
      if (user.consecutiveCorrectAnswers >= 10 && !user.unlockedAchievements.includes('ach_math_whiz')) {
        user.unlockedAchievements.push('ach_math_whiz');
      }

      // Check achievement: ach_sharp_shooter (>= 50 attempts, >= 90% accuracy)
      if (user.attemptedQuestionCount >= 50) {
        const acc = Math.round((user.correctQuestionCount / user.attemptedQuestionCount) * 100);
        if (acc >= 90 && !user.unlockedAchievements.includes('ach_sharp_shooter')) {
          user.unlockedAchievements.push('ach_sharp_shooter');
        }
      }

      // Advance daily mission & record activity
      this.advanceMissionProgress(userId, 'SOLVE_PROBLEM', 1);
      this.recordDailyCorrectAnswer(userId, questionId);
    } else {
      user.incorrectQuestionCount++;
      user.consecutiveCorrectAnswers = 0;
    }

    const accuracyPercentage =
      user.attemptedQuestionCount > 0
        ? Math.round((user.correctQuestionCount / user.attemptedQuestionCount) * 100)
        : 100;

    this.persistUserToDatabase(user).catch(() => { });

    return {
      coinsAwarded,
      xpAwarded,
      planTier: rewardMeta.planTier,
      coinMultiplier: rewardMeta.coinMultiplier,
      difficultyCoeff,
      newCoinBalance: user.coinBalance,
      newTotalXP: user.totalXP,
      newLevel: user.level,
      isFirstTimeCorrect,
      accuracyPercentage,
      totalAttempted: user.attemptedQuestionCount,
      totalCorrect: user.correctQuestionCount,
    };
  }

  // --- XP Progression ---
  addXP(userId: string, amount: number): { totalXP: number; level: number; leveledUp: boolean } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');
    const oldLevel = user.level;
    user.totalXP += amount;
    user.level = Math.floor(user.totalXP / 200) + 1;
    const leveledUp = user.level > oldLevel;
    this.persistUserToDatabase(user).catch(() => { });
    return { totalXP: user.totalXP, level: user.level, leveledUp };
  }

  // --- City Buildings & Purchase ---
  getBuildings(mode?: 'KIDS'): BuildingModel[] {
    if (!mode) return this.buildings;
    return this.buildings.filter((b) => b.mode === mode);
  }

  getBuildingByKey(key: string): BuildingModel | undefined {
    return this.buildings.find((b) => b.key === key);
  }

  purchaseAndPlaceBuilding(
    userId: string,
    buildingKey: string,
    gridX: number,
    gridY: number
  ): {
    buildingKey: string;
    buildingName: string;
    newCoinBalance: number;
    newCityLevel: number;
    placedBuildings: UserAccount['placedBuildings'];
  } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');

    const def = this.getBuildingByKey(buildingKey);
    if (!def) throw new Error('Bino turi topilmadi');

    // Cost verification (100 coins)
    if (user.coinBalance < def.costInCoins) {
      throw new Error(
        `Oltin tangalar yetarli emas. Sizda: ${user.coinBalance} ta, talab etiladi: ${def.costInCoins} ta.`
      );
    }

    // Atomically deduct coins
    user.coinBalance -= def.costInCoins;

    // Remove any existing building on those coordinates
    user.placedBuildings = user.placedBuildings.filter(
      (b) => !(b.gridX === gridX && b.gridY === gridY)
    );

    // Place new building
    user.placedBuildings.push({
      buildingKey,
      gridX,
      gridY,
      constructedAt: new Date().toISOString(),
    });

    // Update city level
    user.cityLevel = Math.max(1, Math.floor(user.placedBuildings.length / 2) + 1);

    return {
      buildingKey,
      buildingName: def.name,
      newCoinBalance: user.coinBalance,
      newCityLevel: user.cityLevel,
      placedBuildings: user.placedBuildings,
    };
  }

  recruitCitizens(userId: string, count = 5, cost = 25): { newCitizenCount: number; newCoinBalance: number } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi.');
    if (user.coinBalance < cost) {
      throw new Error(`Fuqarolarni taklif qilish uchun ${cost} tanga talab qilinadi. Balansingiz: ${user.coinBalance}`);
    }
    user.coinBalance -= cost;
    user.citizenCount = (user.citizenCount || 15) + count;
    return { newCitizenCount: user.citizenCount, newCoinBalance: user.coinBalance };
  }

  upgradeCar(userId: string, cost = 50): { newCarConfig: any; newCoinBalance: number } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi.');
    if (user.coinBalance < cost) {
      throw new Error(`Mashinani yangilash uchun ${cost} tanga talab qilinadi. Balansingiz: ${user.coinBalance}`);
    }
    user.coinBalance -= cost;
    const currentLvl = user.carConfig?.level || 1;
    const newLvl = currentLvl + 1;
    const models = ['Sedan', 'Sportkar', 'Cyber-avto', 'Superkar', 'Uchuvchi avto'];
    const colors = ['#E53E3E', '#3182CE', '#38A169', '#D69E2E', '#805AD5'];
    const modelName = models[(newLvl - 1) % models.length];
    const colorHex = colors[(newLvl - 1) % colors.length];
    const newSpeed = 1.0 + (newLvl * 0.25);

    user.carConfig = {
      level: newLvl,
      model: modelName,
      color: colorHex,
      speed: newSpeed,
    };

    return { newCarConfig: user.carConfig, newCoinBalance: user.coinBalance };
  }

  syncCityState(userId: string, data: { placedBuildings?: any[]; citizenCount?: number; carConfig?: any }): any {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi.');

    if (Array.isArray(data.placedBuildings)) {
      user.placedBuildings = data.placedBuildings;
      user.cityLevel = Math.max(1, Math.floor(user.placedBuildings.length / 2) + 1);
    }
    if (typeof data.citizenCount === 'number') {
      user.citizenCount = data.citizenCount;
    }
    if (data.carConfig) {
      user.carConfig = data.carConfig;
    }

    return {
      cityLevel: user.cityLevel,
      coinBalance: user.coinBalance,
      placedBuildings: user.placedBuildings,
      citizenCount: user.citizenCount || 15,
      carConfig: user.carConfig,
    };
  }

  // --- Subscriptions & 30-Day Free Trial ---
  getSubscription(userId: string): {
    status: SubscriptionStatus;
    plan: UserPlan;
    planName: string;
    trialDaysRemaining: number;
    isTrialActive: boolean;
    isProActive: boolean;
    isMaxActive: boolean;
    coinMultiplier: number;
    priceMonthlyUzs: number;
    trialExpiresAt: string;
    proStartedAt?: string;
    proExpiresAt?: string;
    proDaysRemaining?: number;
    planPeriod?: 'MONTHLY' | 'YEARLY';
    totalDays?: number;
    originalPriceMonthlyUzs?: number;
    hasNewUserDiscount?: boolean;
    discountPercent?: number;
    discountPriceUzs?: number;
    discountExpiresAt?: string;
    discountDaysRemaining?: number;
    discountSecondsRemaining?: number;
    xpMultiplier?: number;
    rewardPreview?: {
      planTier: 'FREE' | 'PRO' | 'MAX';
      baseCoins: number;
      baseXp: number;
      coinMultiplier: number;
      xpMultiplier: number;
    };
    expiryWarningDays?: number | null;
    expiryWarningMessage?: string | null;
  } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');

    // Enforce expiry & single active tariff state on every read
    const activePlan = this.getUserPlan(user);
    const now = new Date();
    const trialExpiry = new Date(user.subscription.trialExpiresAt);
    const msDiff = trialExpiry.getTime() - now.getTime();
    const trialDaysRemaining = Math.max(0, Math.ceil(msDiff / (1000 * 60 * 60 * 24)));

    let status = user.subscription.status;

    if (status === 'PRO_ACTIVE') {
      if (activePlan === 'FREE') {
        status = 'PRO_EXPIRED';
        user.subscription.status = status;
      }
    } else if (status === 'FREE_TRIAL_ACTIVE') {
      if (now > trialExpiry) {
        status = 'FREE_TRIAL_EXPIRED';
        user.subscription.status = status;
      }
    }

    const activeExpiryStr = user.planExpiresAt || user.subscription.proExpiresAt;
    let proDaysRemaining = 0;
    if (activePlan !== 'FREE' && activeExpiryStr) {
      const pDiff = new Date(activeExpiryStr).getTime() - now.getTime();
      proDaysRemaining = Math.max(0, Math.ceil(pDiff / (1000 * 60 * 60 * 24)));
    }

    const activeRec = this.getActiveTariffRecord(userId);
    const isYearly =
      activeRec?.period === 'YEARLY' ||
      (user.subscription.planName || '').toUpperCase().includes('YILLIK') ||
      proDaysRemaining > 35;
    const planPeriod: 'MONTHLY' | 'YEARLY' = isYearly ? 'YEARLY' : 'MONTHLY';
    const totalDays = isYearly ? 365 : 30;

    // Discount eligibility is copied from user_discounts when the user is loaded.
    const discountExpiresAtMs = user.discountExpiresAt
      ? new Date(user.discountExpiresAt).getTime()
      : Number.NaN;
    const isNewUserDiscountActive =
      user.discountEligible === true &&
      !user.newUserDiscountUsedAt &&
      activePlan === 'FREE' &&
      Number.isFinite(discountExpiresAtMs) &&
      now.getTime() < discountExpiresAtMs;
    const discountSecondsRemaining = isNewUserDiscountActive
      ? Math.max(0, Math.floor((discountExpiresAtMs - now.getTime()) / 1000))
      : 0;
    const discountDaysRemaining = Math.ceil(discountSecondsRemaining / 86400);

    const priceMonthlyUzs = user.subscription.priceMonthlyUzs || 29000;
    const isMax = activePlan === 'MAX';
    const isPro = activePlan === 'PRO' || isMax;
    const rewardPreview = this.getExerciseRewardPreview(user);
    const expiryWarningDays =
      isPro && proDaysRemaining > 0 && proDaysRemaining <= 3 ? proDaysRemaining : null;
    const expiryWarningMessage =
      expiryWarningDays === 1
        ? `Diqqat! MathCity ${isMax ? 'Max' : 'Pro'} obunangiz ertaga tugaydi.`
        : expiryWarningDays
          ? `Eslatma: MathCity ${isMax ? 'Max' : 'Pro'} obunangiz tugashiga ${expiryWarningDays} kun qoldi.`
          : null;

    return {
      status,
      plan: activePlan,
      planName: isMax
        ? (user.subscription.planName || 'MathCity Max')
        : (isPro ? (user.subscription.planName || 'MathCity Pro') : 'MathCity Free Trial'),
      trialDaysRemaining,
      isTrialActive: status === 'FREE_TRIAL_ACTIVE',
      isProActive: status === 'PRO_ACTIVE' || isPro,
      isMaxActive: isMax,
      coinMultiplier: rewardPreview.coinMultiplier,
      xpMultiplier: rewardPreview.xpMultiplier,
      rewardPreview,
      expiryWarningDays,
      expiryWarningMessage,
      priceMonthlyUzs,
      originalPriceMonthlyUzs: 29000,
      hasNewUserDiscount: isNewUserDiscountActive,
      discountPercent: isNewUserDiscountActive ? 30 : 0,
      discountPriceUzs: 20300,
      discountExpiresAt: new Date(discountExpiresAtMs).toISOString(),
      discountDaysRemaining,
      discountSecondsRemaining,
      trialExpiresAt: user.subscription.trialExpiresAt,
      proStartedAt: activePlan !== 'FREE' ? user.subscription.proStartedAt : undefined,
      proExpiresAt: activePlan !== 'FREE' ? activeExpiryStr : undefined,
      proDaysRemaining,
      planPeriod,
      totalDays,
    };
  }

  private async initTariffHistoryAndRepair(): Promise<void> {
    if (!isDatabaseHealthy() || !(prisma as any).tariffHistory) return;
    const rows = await (prisma as any).tariffHistory.findMany({
      orderBy: { activatedAt: 'desc' },
      take: 5000,
    });
    for (const r of rows) {
      const rec: TariffRecord = {
        id: r.id,
        userId: r.userId,
        plan: r.plan === 'MAX' ? 'MAX' : 'PRO',
        period: r.period === 'YEARLY' ? 'YEARLY' : 'MONTHLY',
        status: (r.status || 'ACTIVE') as any,
        activatedAt: new Date(r.activatedAt).toISOString(),
        expiresAt: new Date(r.expiresAt).toISOString(),
        source: (r.source || 'PAYMENT') as any,
        orderId: r.orderId || undefined,
        reason: r.reason || undefined,
      };
      const list = this.tariffHistory.get(r.userId) || [];
      if (!list.some((x) => x.id === rec.id)) {
        list.push(rec);
        this.tariffHistory.set(r.userId, list);
      }
    }

    // Check & repair any oversized monthly active users (> 31 days) left from legacy proration
    const nowMs = Date.now();
    const seen = new Set<string>();
    let fixedCount = 0;
    for (const u of this.users.values()) {
      if (seen.has(u.id)) continue;
      seen.add(u.id);
      if (u.plan !== 'PRO' && u.plan !== 'MAX') continue;
      const expStr = u.planExpiresAt || u.subscription?.proExpiresAt;
      if (!expStr) continue;
      const expMs = new Date(expStr).getTime();
      const startStr = u.subscription?.proStartedAt || u.createdAt;
      const startMs = startStr ? new Date(startStr).getTime() : nowMs;
      const durDays = Math.ceil((expMs - startMs) / 86400000);
      const activeRec = (this.tariffHistory.get(u.id) || []).find((r) => r.status === 'ACTIVE');
      const isYearly = activeRec?.period === 'YEARLY' || durDays >= 180;
      if (!isYearly && (expMs > nowMs + 31 * 86400000 || durDays > 31)) {
        const clampedMs = Math.min(startMs + 30 * 86400000, nowMs + 30 * 86400000);
        const fixedIso = new Date(clampedMs).toISOString();
        u.planExpiresAt = fixedIso;
        if (u.subscription) u.subscription.proExpiresAt = fixedIso;
        if (activeRec) {
          activeRec.expiresAt = fixedIso;
          await (prisma as any).tariffHistory
            .updateMany({
              where: { id: activeRec.id },
              data: { expiresAt: new Date(fixedIso) },
            })
            .catch(() => {});
        }
        await this.persistUserToDatabase(u);
        fixedCount++;
      }
    }
    if (fixedCount > 0) {
      console.log(`🔧 [Tariff Repair] Tuzatilgan >30 kunlik oylik PRO/MAX yozuvlar: ${fixedCount}`);
    }
  }

  // --- Leaderboard Contest Management (Idempotent 500/250/150 rewards) ---
  getLeaderboardContest(): LeaderboardContest {
    return { ...this.leaderboardContest };
  }

  updateLeaderboardContest(data: any): LeaderboardContest {
    let normalizedPrizes = this.leaderboardContest.prizes;
    if (data.prizes) {
      if (Array.isArray(data.prizes)) {
        normalizedPrizes = data.prizes;
      } else if (typeof data.prizes === 'object') {
        normalizedPrizes = [
          { rank: 1, coins: Number(data.prizes.first || data.prizes['1'] || 500) },
          { rank: 2, coins: Number(data.prizes.second || data.prizes['2'] || 250) },
          { rank: 3, coins: Number(data.prizes.third || data.prizes['3'] || 150) },
        ];
      }
    }
    this.leaderboardContest = {
      ...this.leaderboardContest,
      ...data,
      prizes: normalizedPrizes,
      id: this.leaderboardContest.id,
    };
    return { ...this.leaderboardContest };
  }

  checkAndAwardContestPrizes(): boolean {
    const now = Date.now();
    const end = new Date(this.leaderboardContest.endDate).getTime();
    if (now < end || this.leaderboardContest.isEnded) {
      return false;
    }

    const allUsers = this.getAllUsers();
    const sorted = [...allUsers].sort((a, b) => {
      const cA = a.coinBalance || 0;
      const cB = b.coinBalance || 0;
      if (cB !== cA) return cB - cA;
      const xA = a.totalXP || 0;
      const xB = b.totalXP || 0;
      if (xB !== xA) return xB - xA;
      const tA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const tB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return tA - tB;
    });

    const winners: { rank: number; userId: string; username: string; coins: number }[] = [];
    const prizeMap: Record<number, number> = { 1: 500, 2: 250, 3: 150 };
    for (const p of this.leaderboardContest.prizes) {
      prizeMap[p.rank] = p.coins;
    }

    for (let i = 0; i < Math.min(3, sorted.length); i++) {
      const rank = i + 1;
      const winner = sorted[i];
      const coins = prizeMap[rank] || (rank === 1 ? 500 : rank === 2 ? 250 : 150);
      winner.coinBalance = (winner.coinBalance || 0) + coins;
      this.updateUser(winner.id, { coinBalance: winner.coinBalance });
      winners.push({
        rank,
        userId: winner.id,
        username: winner.username || winner.displayName || `user_${winner.id.slice(0, 6)}`,
        coins,
      });
    }

    this.leaderboardContest.isEnded = true;
    this.leaderboardContest.awardedAt = new Date().toISOString();
    this.leaderboardContest.awardedWinners = winners;
    return true;
  }

  finalizeContestManually(): { success: boolean; winners: any[] } {
    if (this.leaderboardContest.isEnded) {
      return { success: false, winners: this.leaderboardContest.awardedWinners || [] };
    }
    this.leaderboardContest.endDate = new Date().toISOString();
    this.checkAndAwardContestPrizes();
    return { success: true, winners: this.leaderboardContest.awardedWinners || [] };
  }

  // --- Announcements & Advertisements Management ---
  serializeAnnouncement(a: AnnouncementModel): AnnouncementModel & Record<string, any> {
    const d = a.design || {};
    const bgImg = d.backgroundImage || (d.background?.imageUrl ? { url: d.background.imageUrl } : undefined);
    const delaySec = a.showDelaySeconds ?? a.delaySeconds ?? 0;
    const autoCloseSec = a.autoCloseSeconds ?? 0;
    const views = a.views ?? 0;
    const clicks = a.clicks ?? 0;
    const ctrPercent = views > 0 ? Number(((clicks / views) * 100).toFixed(1)) : 0;
    return {
      ...a,
      body: a.body || a.text,
      layout: d.layout || 'popup',
      theme: d.theme || d.background?.value || 'theme-neon',
      backgroundImageUrl: bgImg?.url || a.imageUrl || null,
      backgroundImage: bgImg || null,
      textColors: d.textColors || null,
      effects: Array.isArray(d.effects) ? d.effects : [],
      animations: d.animations || { enter: a.animationType || 'zoom', button: 'none', background: 'none', speedMs: 420, delayMs: 0 },
      timer: d.timer || { enabled: Boolean(d.showTimer), mode: 'user_duration', durationDays: 7, label: 'Taklif tugashiga qoldi:' },
      price: d.price || {
        show: Boolean(d.livePricing || a.type === 'SPECIAL_OFFER' || a.type === 'special_offer'),
        discountPercent: a.discountPercent ?? 30,
        newPrice: a.discountPrice ?? 20300,
        oldPrice: a.originalPrice ?? 29000,
        livePricing: Boolean(d.livePricing),
      },
      buttons: Array.isArray(d.buttons) && d.buttons.length > 0
        ? d.buttons
        : [{ text: a.buttonText || 'Batafsil', route: a.buttonRoute || a.buttonAction || '/kids/home', style: 'gradient', action: 'navigate' }],
      targeting: a.audience || d.audience || 'all',
      delaySec,
      autoCloseSec,
      sessionGapSec: a.sessionGapSec ?? d.sessionGapSec ?? 30,
      dailyLimit: a.maxDailyShows ?? null,
      totalLimit: a.totalLimit ?? d.totalLimit ?? null,
      startsAt: a.startAt || a.startDate,
      endsAt: a.endAt || a.endDate || null,
      isDraft: Boolean(a.isDraft),
      ctrPercent,
    };
  }

  getAllAnnouncements(): AnnouncementModel[] {
    return this.announcements
      .map((a) => this.serializeAnnouncement(a))
      .sort((a, b) => (b.priority || 0) - (a.priority || 0));
  }

  getActiveAnnouncements(
    userOrCreatedAt?: UserAccount | string,
    userCreatedAt?: string,
    userPlanOverride?: string
  ): AnnouncementModel[] {
    const now = Date.now();
    const user = typeof userOrCreatedAt === 'object' && userOrCreatedAt !== null ? userOrCreatedAt : undefined;
    const effectiveCreatedAt = user?.createdAt || (typeof userOrCreatedAt === 'string' ? userOrCreatedAt : userCreatedAt);
    const contest = this.getLeaderboardContest();
    const contestStartMs = new Date(contest.startDate).getTime();
    const contestDaysElapsed = Math.min(
      contest.durationDays,
      Math.max(1, Math.floor((now - (isNaN(contestStartMs) ? now : contestStartMs)) / (24 * 3600 * 1000)) + 1)
    );

    return this.announcements
      .filter((a) => {
        if (!a.isActive || a.isDraft) return false;

        // Enforce total impression cap
        const totalCap = a.totalLimit ?? a.design?.totalLimit;
        if (typeof totalCap === 'number' && totalCap > 0 && (a.views || 0) >= totalCap) {
          return false;
        }

        // Hide if dismissed by user within the last 24 hours
        if (user && this.isAnnouncementDismissedByUser(user.id, a.id, now)) {
          return false;
        }

        const startStr = a.startAt || a.startDate;
        if (startStr) {
          const start = new Date(startStr).getTime();
          if (!isNaN(start) && now < start) return false;
        }
        const endStr = a.endAt || a.endDate;
        if (endStr) {
          const end = new Date(endStr).getTime();
          if (!isNaN(end) && now > end) return false;
        }

        // Exact countdown timer auto-hide on expiration
        const timerCfg = a.design?.timer;
        if ((timerCfg?.enabled || timerCfg?.show) && timerCfg?.mode === 'exact' && timerCfg?.endAt) {
          const timerEnd = new Date(timerCfg.endAt).getTime();
          if (!isNaN(timerEnd) && now > timerEnd) return false;
        }

        // Audience targeting (all | free_users | pro_users | max_users | kids | other | new_users*)
        const audience = (a.audience || a.design?.audience || 'all') as string;
        const resolvedPlan = (user ? this.getUserPlan(user) : (userPlanOverride || 'FREE')).toUpperCase();
        const userIsPro = resolvedPlan === 'PRO' || resolvedPlan === 'MAX';
        const userIsMax = resolvedPlan === 'MAX';
        const userIsKid = !user || user.mode === 'KIDS' || (typeof user.age === 'number' && user.age <= 12);

        if (audience === 'free_users' && userIsPro) {
          return false;
        }
        if (audience === 'pro_users' && !userIsPro) {
          return false;
        }
        if (audience === 'max_users' && !userIsMax) {
          return false;
        }
        if (audience === 'kids' && !userIsKid) {
          return false;
        }
        if (audience === 'other' && userIsKid) {
          return false;
        }
        if (audience === 'new_users' || audience.startsWith('new_users_within_days:')) {
          const daysLimit = audience === 'new_users_within_days:3' ? 3 : 7;
          if (user) {
            if (a.type === 'SPECIAL_OFFER' || a.type === 'special_offer') {
              const elig = this.isNewUserDiscountEligible(user, now);
              if (!elig.eligible) return false;
            } else {
              const regTime = new Date(user.createdAt).getTime();
              if (isNaN(regTime) || now - regTime > daysLimit * 24 * 3600 * 1000) {
                return false;
              }
            }
          } else if (effectiveCreatedAt) {
            const regTime = new Date(effectiveCreatedAt).getTime();
            if (isNaN(regTime) || now - regTime > daysLimit * 24 * 3600 * 1000) {
              return false;
            }
          }
        } else if (a.id === 'announcement-special-offer-01' && user) {
          const elig = this.isNewUserDiscountEligible(user, now);
          if (!elig.eligible) return false;
        }

        return true;
      })
      .map((a) => {
        const serialized = this.serializeAnnouncement(a);
        if (a.type === 'urgent' || a.type === 'URGENT_ANNOUNCEMENT' || a.type === 'COMPETITION') {
          return {
            ...serialized,
            rewards: contest.prizes,
            competitionStartDate: contest.startDate,
            competitionTotalDays: contest.durationDays,
            daysElapsed: contestDaysElapsed,
          };
        }
        if (a.type === 'special_offer' || a.type === 'SPECIAL_OFFER') {
          return {
            ...serialized,
            discountPercent: a.discountPercent ?? 30,
            discountPrice: a.discountPrice ?? 20300,
            originalPrice: a.originalPrice ?? 29000,
          };
        }
        return serialized;
      })
      .sort((a, b) => (b.priority || 0) - (a.priority || 0));
  }

  async dismissAnnouncement(userId: string, announcementId: string): Promise<void> {
    const user = this.getUserById(userId);
    const nowIso = new Date().toISOString();
    if (user) {
      if (!user.dismissedAnnouncements) {
        user.dismissedAnnouncements = {};
      }
      user.dismissedAnnouncements[announcementId] = nowIso;
    }
    if (isDatabaseHealthy()) {
      try {
        await (prisma as any).userAnnouncementDismissal.upsert({
          where: {
            userId_announcementId: { userId, announcementId },
          },
          update: { dismissedAt: new Date() },
          create: { userId, announcementId, dismissedAt: new Date() },
        });
      } catch (err) {
        console.warn(`[Repository] Failed to persist announcement dismissal in DB: ${err}`);
      }
    }
  }

  isAnnouncementDismissedByUser(userId: string, announcementId: string, nowMs: number = Date.now()): boolean {
    const user = this.getUserById(userId);
    if (!user || !user.dismissedAnnouncements) return false;
    const dismissedAtStr = user.dismissedAnnouncements[announcementId];
    if (!dismissedAtStr) return false;
    const dismissedAt = new Date(dismissedAtStr).getTime();
    if (isNaN(dismissedAt)) return false;
    return (nowMs - dismissedAt) < 24 * 3600 * 1000;
  }

  isNewUserDiscountEligible(
    user?: UserAccount,
    nowMs: number = Date.now()
  ): { eligible: boolean; expiresAt: string | null; discountPercent: number; reason: string } {
    const discountPercent = 30;

    if (!user) {
      return { eligible: false, expiresAt: null, discountPercent, reason: 'Foydalanuvchi tizimga kirmagan.' };
    }
    if (user.newUserDiscountUsedAt) {
      return { eligible: false, expiresAt: null, discountPercent, reason: 'Chegirma allaqachon ishlatilgan.' };
    }
    if (user.subscription && user.subscription.status === 'PRO_ACTIVE') {
      return { eligible: false, expiresAt: null, discountPercent, reason: 'MathCity Pro allaqachon faol.' };
    }
    if (user.plan && user.plan !== 'FREE') {
      return { eligible: false, expiresAt: null, discountPercent, reason: 'Chegirma faqat bepul tarif uchun amal qiladi.' };
    }

    const expiryMs = user.discountExpiresAt
      ? new Date(user.discountExpiresAt).getTime()
      : Number.NaN;
    if (user.discountEligible !== true || !Number.isFinite(expiryMs)) {
      return { eligible: false, expiresAt: null, discountPercent, reason: 'Chegirma ushbu foydalanuvchi uchun faol emas.' };
    }
    const createdAtMs = new Date(user.createdAt).getTime();
    if (!Number.isFinite(createdAtMs) || nowMs < createdAtMs) {
      return { eligible: false, expiresAt: null, discountPercent, reason: 'Foydalanuvchi yaratilgan sana noto‘g‘ri.' };
    }
    if (nowMs >= expiryMs) {
      return { eligible: false, expiresAt: null, discountPercent, reason: '168 soatlik muddat tugagan.' };
    }

    return {
      eligible: true,
      expiresAt: new Date(expiryMs).toISOString(),
      discountPercent,
      reason: 'Yangi foydalanuvchi uchun 30% chegirma faol.',
    };
  }

  async markNewUserDiscountUsed(userId: string): Promise<void> {
    const user = this.getUserById(userId);
    const nowIso = new Date().toISOString();
    if (user) {
      user.newUserDiscountUsedAt = nowIso;
      user.discountEligible = false;
    }
    if (isDatabaseHealthy()) {
      try {
        await (prisma as any).user.update({
          where: { id: userId },
          data: { newUserDiscountUsedAt: new Date() },
        });
        await prisma.userDiscount.updateMany({
          where: { userId, discountEligible: true },
          data: { discountEligible: false },
        });
      } catch (err) {
        console.warn(`[Repository] Failed to update newUserDiscountUsedAt in DB: ${err}`);
      }
    }
  }

  private async persistAnnouncementToDb(item: AnnouncementModel): Promise<void> {
    if (!isDatabaseHealthy()) return;
    try {
      const startAtDate = item.startAt || item.startDate ? new Date(item.startAt || item.startDate) : new Date();
      const endAtDate = item.endAt || item.endDate ? new Date((item.endAt || item.endDate) as string) : null;
      await (prisma as any).announcement.upsert({
        where: { id: item.id },
        update: {
          title: item.title,
          text: item.text,
          imageUrl: item.imageUrl ?? null,
          buttonText: item.buttonText || 'Batafsil',
          buttonAction: item.buttonAction || item.buttonRoute || '/kids/leaderboard',
          type: item.type || 'ANNOUNCEMENT',
          startAt: isNaN(startAtDate.getTime()) ? new Date() : startAtDate,
          endAt: endAtDate && !isNaN(endAtDate.getTime()) ? endAtDate : null,
          priority: item.priority ?? 0,
          autoCloseSeconds: item.autoCloseSeconds ?? 0,
          showDelaySeconds: item.showDelaySeconds ?? item.delaySeconds ?? 0,
          audience: item.audience || 'all',
          frequency: item.frequency || 'every_open',
          showCloseButton: item.showCloseButton !== false,
          maxShowsPerSession: item.maxShowsPerSession ?? 2,
          repeatIntervalMinutes: item.repeatIntervalMinutes ?? 15,
          maxDailyShows: item.maxDailyShows ?? null,
          totalLimit: item.totalLimit ?? null,
          sessionGapSec: item.sessionGapSec ?? 30,
          isDraft: item.isDraft === true,
          animationType: item.animationType || 'zoom',
          views: item.views ?? 0,
          clicks: item.clicks ?? 0,
          discountPercent: item.discountPercent ?? null,
          discountPrice: item.discountPrice ?? null,
          originalPrice: item.originalPrice ?? null,
          isActive: item.isActive !== false,
          design: item.design ?? undefined,
        },
        create: {
          id: item.id,
          title: item.title,
          text: item.text,
          imageUrl: item.imageUrl ?? null,
          buttonText: item.buttonText || 'Batafsil',
          buttonAction: item.buttonAction || item.buttonRoute || '/kids/leaderboard',
          type: item.type || 'ANNOUNCEMENT',
          startAt: isNaN(startAtDate.getTime()) ? new Date() : startAtDate,
          endAt: endAtDate && !isNaN(endAtDate.getTime()) ? endAtDate : null,
          priority: item.priority ?? 0,
          autoCloseSeconds: item.autoCloseSeconds ?? 0,
          showDelaySeconds: item.showDelaySeconds ?? item.delaySeconds ?? 0,
          audience: item.audience || 'all',
          frequency: item.frequency || 'every_open',
          showCloseButton: item.showCloseButton !== false,
          maxShowsPerSession: item.maxShowsPerSession ?? 2,
          repeatIntervalMinutes: item.repeatIntervalMinutes ?? 15,
          maxDailyShows: item.maxDailyShows ?? null,
          totalLimit: item.totalLimit ?? null,
          sessionGapSec: item.sessionGapSec ?? 30,
          isDraft: item.isDraft === true,
          animationType: item.animationType || 'zoom',
          views: item.views ?? 0,
          clicks: item.clicks ?? 0,
          discountPercent: item.discountPercent ?? null,
          discountPrice: item.discountPrice ?? null,
          originalPrice: item.originalPrice ?? null,
          isActive: item.isActive !== false,
          design: item.design ?? undefined,
        },
      });
    } catch {
      // Safe fallback when offline/unit test without Postgres
    }
  }

  getAnnouncementById(id: string): AnnouncementModel | undefined {
    return this.announcements.find((a) => a.id === id);
  }

  createAnnouncement(data: Partial<AnnouncementModel>): AnnouncementModel {
    const id = `announcement-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const now = new Date().toISOString();
    const btnAct = data.buttonAction || data.buttonRoute || '/kids/leaderboard';
    const delay = typeof data.showDelaySeconds === 'number'
      ? data.showDelaySeconds
      : (typeof data.delaySeconds === 'number' ? data.delaySeconds : 0);
    const item: AnnouncementModel = {
      id,
      title: data.title || 'E‘lon',
      text: data.text || data.body || '',
      body: data.body || data.text || '',
      imageUrl: data.imageUrl,
      buttonText: data.buttonText || 'Batafsil',
      buttonAction: btnAct,
      buttonRoute: btnAct,
      type: data.type || 'info',
      startAt: data.startAt || data.startDate || now,
      startDate: data.startDate || data.startAt || now,
      endAt: data.endAt || data.endDate,
      endDate: data.endDate || data.endAt,
      priority: typeof data.priority === 'number' ? data.priority : 0,
      autoCloseSeconds: typeof data.autoCloseSeconds === 'number' ? data.autoCloseSeconds : 0,
      showDelaySeconds: delay,
      delaySeconds: delay,
      audience: data.audience || 'all',
      frequency: data.frequency || 'every_open',
      showCloseButton: data.showCloseButton !== false,
      maxShowsPerSession: typeof data.maxShowsPerSession === 'number' ? Math.max(1, data.maxShowsPerSession) : 2,
      sessionGapSec: typeof data.sessionGapSec === 'number' ? Math.max(0, data.sessionGapSec) : 30,
      repeatIntervalMinutes: typeof data.repeatIntervalMinutes === 'number' ? Math.max(1, data.repeatIntervalMinutes) : 15,
      maxDailyShows: data.maxDailyShows ?? null,
      totalLimit: data.totalLimit ?? null,
      isDraft: Boolean(data.isDraft),
      animationType: data.animationType || 'zoom',
      views: typeof data.views === 'number' ? data.views : 0,
      clicks: typeof data.clicks === 'number' ? data.clicks : 0,
      discountPercent: data.discountPercent,
      discountPrice: data.discountPrice,
      originalPrice: data.originalPrice,
      isActive: data.isDraft ? false : data.isActive !== false,
      createdAt: now,
      updatedAt: now,
      design: data.design,
    };
    this.announcements.unshift(item);
    void this.persistAnnouncementToDb(item);
    return this.serializeAnnouncement(item);
  }

  updateAnnouncement(id: string, data: Partial<AnnouncementModel>): AnnouncementModel {
    const index = this.announcements.findIndex((a) => a.id === id);
    if (index === -1) {
      throw new Error('E‘lon topilmadi');
    }
    const current = this.announcements[index];
    const btnAct = data.buttonAction || data.buttonRoute || current.buttonAction || current.buttonRoute || '/kids/leaderboard';
    const delay = typeof data.showDelaySeconds === 'number'
      ? data.showDelaySeconds
      : (typeof data.delaySeconds === 'number' ? data.delaySeconds : current.showDelaySeconds);
    const updated: AnnouncementModel = {
      ...current,
      ...data,
      text: data.text !== undefined ? data.text : (data.body !== undefined ? data.body : current.text),
      body: data.body !== undefined ? data.body : (data.text !== undefined ? data.text : current.body || current.text),
      buttonAction: btnAct,
      buttonRoute: btnAct,
      startAt: data.startAt || data.startDate || current.startAt || current.startDate,
      startDate: data.startDate || data.startAt || current.startDate || current.startAt || current.createdAt,
      endAt: data.endAt !== undefined ? data.endAt : (data.endDate !== undefined ? data.endDate : current.endAt),
      endDate: data.endDate !== undefined ? data.endDate : (data.endAt !== undefined ? data.endAt : current.endDate),
      showDelaySeconds: delay,
      delaySeconds: delay,
      showCloseButton: data.showCloseButton !== undefined ? data.showCloseButton !== false : (current.showCloseButton !== false),
      maxShowsPerSession: data.maxShowsPerSession !== undefined ? Math.max(1, data.maxShowsPerSession) : (current.maxShowsPerSession ?? 2),
      sessionGapSec: data.sessionGapSec !== undefined ? Math.max(0, data.sessionGapSec) : (current.sessionGapSec ?? 30),
      repeatIntervalMinutes: data.repeatIntervalMinutes !== undefined ? Math.max(1, data.repeatIntervalMinutes) : (current.repeatIntervalMinutes ?? 15),
      maxDailyShows: data.maxDailyShows !== undefined ? data.maxDailyShows : (current.maxDailyShows ?? null),
      totalLimit: data.totalLimit !== undefined ? data.totalLimit : (current.totalLimit ?? null),
      isDraft: data.isDraft !== undefined ? Boolean(data.isDraft) : Boolean(current.isDraft),
      isActive: data.isDraft ? false : (data.isActive !== undefined ? data.isActive !== false : current.isActive),
      animationType: data.animationType || current.animationType || 'zoom',
      id: current.id,
      updatedAt: new Date().toISOString(),
    };
    this.announcements[index] = updated;
    void this.persistAnnouncementToDb(updated);
    return this.serializeAnnouncement(updated);
  }

  reorderAnnouncements(orderedIds: string[]): AnnouncementModel[] {
    if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
      return this.getAllAnnouncements();
    }
    const base = orderedIds.length * 10 + 10;
    orderedIds.forEach((id, idx) => {
      const target = this.announcements.find((a) => a.id === id);
      if (target) {
        target.priority = Math.max(1, base - idx * 10);
        target.updatedAt = new Date().toISOString();
        void this.persistAnnouncementToDb(target);
      }
    });
    return this.getAllAnnouncements();
  }

  deleteAnnouncement(id: string): boolean {
    const index = this.announcements.findIndex((a) => a.id === id);
    if (index === -1) return false;
    this.announcements.splice(index, 1);
    if (isDatabaseHealthy()) {
      const model = (prisma as any).announcement;
      if (model && typeof model.delete === 'function') {
        void model.delete({ where: { id } }).catch(() => {});
      }
    }
    return true;
  }

  incrementAnnouncementView(id: string): boolean {
    const item = this.announcements.find((a) => a.id === id);
    if (!item) return false;
    item.views = (item.views || 0) + 1;
    item.updatedAt = new Date().toISOString();
    if (isDatabaseHealthy()) {
      const model = (prisma as any).announcement;
      if (model && typeof model.update === 'function') {
        void model
          .update({ where: { id }, data: { views: { increment: 1 } } })
          .catch(() => this.persistAnnouncementToDb(item));
      }
    }
    return true;
  }

  incrementAnnouncementClick(id: string): boolean {
    const item = this.announcements.find((a) => a.id === id);
    if (!item) return false;
    item.clicks = (item.clicks || 0) + 1;
    item.updatedAt = new Date().toISOString();
    if (isDatabaseHealthy()) {
      const model = (prisma as any).announcement;
      if (model && typeof model.update === 'function') {
        void model
          .update({ where: { id }, data: { clicks: { increment: 1 } } })
          .catch(() => this.persistAnnouncementToDb(item));
      }
    }
    return true;
  }



  private usedPurchaseTokens: Set<string> = new Set();

  activatePro(
    userId: string,
    platform: 'google_play' | 'app_store' | 'web',
    orderId?: string,
    purchaseToken?: string,
    planType: 'MONTHLY' | 'YEARLY' = 'MONTHLY'
  ): { status: SubscriptionStatus; message: string; proExpiresAt: string; proDaysRemaining: number } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');

    // Anti-Fraud: prevent purchase token reuse across multiple accounts
    if (purchaseToken) {
      if (this.usedPurchaseTokens.has(purchaseToken)) {
        throw new Error('Ushbu xarid kodi boshqa hisob tomonidan ishlatilgan.');
      }
      this.usedPurchaseTokens.add(purchaseToken);
    }

    const result = this.upgradeUserPlan(userId, 'PRO', planType, { provider: platform, orderId });
    return {
      status: 'PRO_ACTIVE',
      message: result.message,
      proExpiresAt: result.planExpiresAt,
      proDaysRemaining: result.daysRemaining,
    };
  }

  // --- Daily Tasks & Achievements ---
  getDailyTasks(): DailyTaskModel[] {
    return this.tasks;
  }

  getAchievements(): AchievementModel[] {
    return this.achievements;
  }

  // --- Daily Activity & Heartbeat ---
  recordHeartbeat(userId: string, seconds = 15): { todayMinutes: number; totalMinutes: number } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');

    const todayStr = getTashkentDateString();
    const key = `${userId}:${todayStr}`;

    let activity = this.dailyActivities.get(key);
    if (!activity) {
      activity = {
        userId,
        date: todayStr,
        correctAnswers: 0,
        lessonsCompleted: 0,
        score: 0,
        level: 'NONE',
        answeredQuestionIds: [],
        completedLessonIds: [],
        seconds: 0,
        lessonsDone: 0,
        problemsSolved: 0,
        lastHeartbeat: Date.now(),
        updatedAt: new Date().toISOString(),
      };
      this.dailyActivities.set(key, activity);
    }

    // Max 16 hours (57,600s) cap per day
    const MAX_SECONDS = 16 * 3600;
    activity.seconds = Math.min(MAX_SECONDS, activity.seconds + Math.min(30, Math.max(1, seconds)));
    activity.lastHeartbeat = Date.now();

    const todayMinutes = Math.floor(activity.seconds / 60);

    // Check 10-minute mission
    if (todayMinutes >= 10) {
      this.advanceMissionProgress(userId, 'STUDY_MINUTES', todayMinutes);
    }

    let totalSeconds = 0;
    for (const act of this.dailyActivities.values()) {
      if (act.userId === userId) {
        totalSeconds += act.seconds;
      }
    }
    const totalMinutes = Math.floor(totalSeconds / 60);

    return { todayMinutes, totalMinutes };
  }

  getOnlineUsers(withinSeconds = 30): {
    count: number;
    users: Array<{ id: string; name: string; username: string; grade: number; mode: string; lastSeenSecondsAgo: number }>;
  } {
    const now = Date.now();
    const thresholdMs = withinSeconds * 1000;
    const onlineMap = new Map<string, number>();

    for (const act of this.dailyActivities.values()) {
      if (act.lastHeartbeat && now - act.lastHeartbeat <= thresholdMs) {
        onlineMap.set(act.userId, Math.round((now - act.lastHeartbeat) / 1000));
      }
    }

    const resultUsers: Array<{ id: string; name: string; username: string; grade: number; mode: string; lastSeenSecondsAgo: number }> = [];
    for (const [userId, lastSeenSecondsAgo] of onlineMap.entries()) {
      const u = this.getUserById(userId);
      if (u) {
        resultUsers.push({
          id: u.id,
          name: u.displayName,
          username: u.username || '—',
          grade: u.grade,
          mode: u.mode,
          lastSeenSecondsAgo,
        });
      }
    }

    return {
      count: resultUsers.length,
      users: resultUsers,
    };
  }

  recordDailyActivityHeartbeat(userId: string, seconds = 15): { todayMinutes: number; totalMinutes: number } {
    return this.recordHeartbeat(userId, seconds);
  }

  getStudyHistory7Days(userId: string): {
    history: Array<{
      dateStr: string;
      dayName: string;
      dayKey: string;
      minutes: number;
      lessonsDone: number;
      problemsSolved: number;
    }>;
    totalMinutes: number;
    todayMinutes: number;
  } {
    const todayStr = getTashkentDateString();
    const [y, m, d] = todayStr.split('-').map(Number);
    const todayDate = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));

    const history = [];
    let totalMinutes = 0;
    let todayMinutes = 0;

    for (let i = 0; i < 7; i++) {
      const dayDate = new Date(todayDate.getTime() - i * 24 * 3600 * 1000);
      const dateStr = getTashkentDateString(dayDate);
      const dayIdx = getTashkentDayOfWeek(dayDate);
      const dayKey = ['Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya'][dayIdx];
      const dayName = ['Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba', 'Yakshanba'][dayIdx];

      const act = this.dailyActivities.get(`${userId}:${dateStr}`);
      const mins = act ? Math.floor(act.seconds / 60) : 0;
      if (i === 0) todayMinutes = mins;
      totalMinutes += mins;

      history.push({
        dateStr,
        dayName,
        dayKey,
        minutes: mins,
        lessonsDone: act ? act.lessonsDone : 0,
        problemsSolved: act ? act.problemsSolved : 0,
      });
    }

    return { history, totalMinutes, todayMinutes };
  }

  // --- Daily Activity & Streak Management ---
  recordDailyCorrectAnswer(userId: string, questionId?: string, referenceDate: Date = new Date()): { activity: DailyActivityRecord; isNew: boolean } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');

    const todayStr = getTashkentDateString(referenceDate);
    const key = `${userId}:${todayStr}`;
    let act = this.dailyActivities.get(key);

    if (!act) {
      act = {
        userId,
        date: todayStr,
        correctAnswers: 0,
        lessonsCompleted: 0,
        score: 0,
        level: 'NONE',
        answeredQuestionIds: [],
        completedLessonIds: [],
        seconds: 60,
        lessonsDone: 0,
        problemsSolved: 0,
        lastHeartbeat: Date.now(),
        updatedAt: new Date().toISOString(),
      };
      this.dailyActivities.set(key, act);
    }

    act.answeredQuestionIds = act.answeredQuestionIds || [];
    if (questionId && act.answeredQuestionIds.includes(questionId)) {
      return { activity: act, isNew: false };
    }

    if (questionId) {
      act.answeredQuestionIds.push(questionId);
    }

    act.correctAnswers = (act.correctAnswers || 0) + 1;
    act.problemsSolved = act.correctAnswers;
    act.score = calculateActivityScore(act.correctAnswers, act.lessonsCompleted || 0);
    act.level = calculateActivityLevel(act.score);
    act.updatedAt = new Date().toISOString();

    this.calculateStreak(userId, referenceDate);
    this.persistDailyActivity(act).catch(() => { });

    return { activity: act, isNew: true };
  }

  recordDailyLessonCompleted(userId: string, lessonId?: string, referenceDate: Date = new Date()): { activity: DailyActivityRecord; isNew: boolean } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');

    const todayStr = getTashkentDateString(referenceDate);
    const key = `${userId}:${todayStr}`;
    let act = this.dailyActivities.get(key);

    if (!act) {
      act = {
        userId,
        date: todayStr,
        correctAnswers: 0,
        lessonsCompleted: 0,
        score: 0,
        level: 'NONE',
        answeredQuestionIds: [],
        completedLessonIds: [],
        seconds: 180,
        lessonsDone: 0,
        problemsSolved: 0,
        lastHeartbeat: Date.now(),
        updatedAt: new Date().toISOString(),
      };
      this.dailyActivities.set(key, act);
    }

    act.completedLessonIds = act.completedLessonIds || [];
    if (lessonId && act.completedLessonIds.includes(lessonId)) {
      return { activity: act, isNew: false };
    }

    if (lessonId) {
      act.completedLessonIds.push(lessonId);
    }

    act.lessonsCompleted = (act.lessonsCompleted || 0) + 1;
    act.lessonsDone = act.lessonsCompleted;
    act.score = calculateActivityScore(act.correctAnswers || 0, act.lessonsCompleted);
    act.level = calculateActivityLevel(act.score);
    act.updatedAt = new Date().toISOString();

    this.calculateStreak(userId, referenceDate);
    this.persistDailyActivity(act).catch(() => { });

    return { activity: act, isNew: true };
  }

  setDailyActivityForTesting(
    userId: string,
    dateStr: string,
    correctAnswers: number,
    lessonsCompleted: number
  ): DailyActivityRecord {
    const key = `${userId}:${dateStr}`;
    const score = calculateActivityScore(correctAnswers, lessonsCompleted);
    const level = calculateActivityLevel(score);
    const act: DailyActivityRecord = {
      userId,
      date: dateStr,
      correctAnswers,
      lessonsCompleted,
      score,
      level,
      answeredQuestionIds: [],
      completedLessonIds: [],
      seconds: 120,
      lessonsDone: lessonsCompleted,
      problemsSolved: correctAnswers,
      lastHeartbeat: Date.now(),
      updatedAt: new Date().toISOString(),
    };
    this.dailyActivities.set(key, act);
    return act;
  }

  // --- Streak Calculation ---
  calculateStreak(
    userId: string,
    referenceDate: Date = new Date()
  ): { currentStreak: number; longestStreak: number; todayNeedSave: boolean } {
    const user = this.getUserById(userId);
    if (!user) return { currentStreak: 0, longestStreak: 0, todayNeedSave: false };

    const todayStr = getTashkentDateString(referenceDate);
    const [y, m, d] = todayStr.split('-').map(Number);
    const baseDate = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));

    const checkQualifies = (dateStr: string): boolean => {
      const act = this.dailyActivities.get(`${userId}:${dateStr}`);
      if (!act) return false;
      const score =
        act.score !== undefined
          ? act.score
          : calculateActivityScore(
            act.correctAnswers || act.problemsSolved || 0,
            act.lessonsCompleted || act.lessonsDone || 0
          );
      return score >= 1;
    };

    const todayQualifies = checkQualifies(todayStr);

    let streak = 0;
    let todayNeedSave = false;

    if (todayQualifies) {
      streak = 1;
      for (let i = 1; i < 365; i++) {
        const checkDate = new Date(baseDate.getTime() - i * 24 * 3600 * 1000);
        const dateStr = getTashkentDateString(checkDate);
        if (checkQualifies(dateStr)) {
          streak++;
        } else {
          break;
        }
      }
    } else {
      // Today is not qualified yet. Check yesterday.
      const yesterdayDate = new Date(baseDate.getTime() - 24 * 3600 * 1000);
      const yesterdayStr = getTashkentDateString(yesterdayDate);
      if (checkQualifies(yesterdayStr)) {
        todayNeedSave = true;
        streak = 1;
        for (let i = 2; i < 365; i++) {
          const checkDate = new Date(baseDate.getTime() - i * 24 * 3600 * 1000);
          const dateStr = getTashkentDateString(checkDate);
          if (checkQualifies(dateStr)) {
            streak++;
          } else {
            break;
          }
        }
      } else {
        streak = 0;
      }
    }

    user.currentStreak = streak;
    user.longestStreak = Math.max(user.longestStreak || 0, user.maxStreak || 0, streak);
    user.maxStreak = user.longestStreak;

    if (user.currentStreak >= 7 && !user.unlockedAchievements.includes('ach_streak_hero')) {
      user.unlockedAchievements.push('ach_streak_hero');
    }

    return { currentStreak: user.currentStreak, longestStreak: user.longestStreak, todayNeedSave };
  }

  getWeeklyActivity(
    userId: string,
    referenceDate: Date = new Date()
  ): {
    days: Array<{
      date: string;
      weekday: string;
      weekdayName: string;
      correctAnswers: number;
      lessonsCompleted: number;
      score: number;
      level: ActivityLevel;
      isToday: boolean;
      isFuture: boolean;
    }>;
    week: any[];
    currentStreak: number;
    maxStreak: number;
    todayLevel: ActivityLevel;
    todayScore: number;
    todayNeedSave: boolean;
    serverDate: string;
    secondsUntilMidnight: number;
  } {
    const user = this.getUserById(userId);
    const todayStr = getTashkentDateString(referenceDate);
    const weekDays = getTashkentWeekDays(referenceDate);
    const streakInfo = this.calculateStreak(userId, referenceDate);
    const secondsUntilMidnight = getTashkentSecondsUntilMidnight(referenceDate);

    const todayAct = this.dailyActivities.get(`${userId}:${todayStr}`);
    const todayScore = todayAct ? todayAct.score || 0 : 0;
    const todayLevel: ActivityLevel = todayAct ? todayAct.level || calculateActivityLevel(todayScore) : 'NONE';

    const days = weekDays.map((w) => {
      const isToday = w.dateStr === todayStr;
      const isFuture = w.dateStr > todayStr;
      const act = this.dailyActivities.get(`${userId}:${w.dateStr}`);

      let correctAnswers = 0;
      let lessonsCompleted = 0;
      let score = 0;
      let level: ActivityLevel = 'NONE';

      if (!isFuture && act) {
        correctAnswers = act.correctAnswers || act.problemsSolved || 0;
        lessonsCompleted = act.lessonsCompleted || act.lessonsDone || 0;
        score =
          act.score !== undefined
            ? act.score
            : calculateActivityScore(correctAnswers, lessonsCompleted);
        level = act.level || calculateActivityLevel(score);
      }

      return {
        date: w.dateStr,
        weekday: w.dayKey,
        weekdayName: w.dayName,
        correctAnswers,
        lessonsCompleted,
        score,
        level,
        isToday,
        isFuture,
      };
    });

    return {
      days,
      week: days,
      currentStreak: streakInfo.currentStreak,
      maxStreak: streakInfo.longestStreak,
      todayLevel,
      todayScore,
      todayNeedSave: streakInfo.todayNeedSave,
      serverDate: todayStr,
      secondsUntilMidnight,
    };
  }

  async persistDailyActivity(record: DailyActivityRecord): Promise<void> {
    try {
      if (!isDatabaseHealthy()) return;
      await (prisma as any).dailyActivity.upsert({
        where: {
          userId_date: {
            userId: record.userId,
            date: record.date,
          },
        },
        update: {
          correctAnswers: record.correctAnswers,
          lessonsCompleted: record.lessonsCompleted,
          score: record.score,
          level: record.level,
        },
        create: {
          userId: record.userId,
          date: record.date,
          correctAnswers: record.correctAnswers,
          lessonsCompleted: record.lessonsCompleted,
          score: record.score,
          level: record.level,
        },
      });
    } catch {
      // Non-fatal if database is offline or not migrated yet
    }
  }

  // --- Daily Missions (Strictly 3 per day, Asia/Tashkent 00:00 midnight reset) ---
  getTodayMissions(userId: string): {
    missions: DailyMissionRecord[];
    secondsUntilMidnight: number;
    completedCount: number;
    claimedCount: number;
    todayDateStr: string;
  } {
    const user = this.getUserById(userId);
    const today = getTashkentDateString();
    const secondsUntilMidnight = getTashkentSecondsUntilMidnight();

    if (!user) {
      const templates = [
        {
          templateId: 'misol_5',
          title: '5 ta misolni to‘g‘ri yeching',
          description: 'Dars yoki mashqlardan 5 ta to‘g‘ri javob toping.',
          targetCount: 5,
          rewardCoins: 1,
          rewardXP: 10,
        },
        {
          templateId: 'dars_1',
          title: '1 ta darsni tugating',
          description: 'O‘quv mavzusidan kamida 1 ta darsni muvaffaqiyatli yakunlang.',
          targetCount: 1,
          rewardCoins: 2,
          rewardXP: 20,
        },
        {
          templateId: 'kosmik_1',
          title: 'Kosmik hisob o‘yinini o‘ynang',
          description: 'Fazoviy arifmetika o‘yinida kamida 1 raund o‘ynang.',
          targetCount: 1,
          rewardCoins: 1,
          rewardXP: 10,
        },
      ];

      const guestMissions = templates.map((tmpl) => ({
        id: `mission_guest_${today}_${tmpl.templateId}`,
        userId: 'guest',
        date: today,
        templateId: tmpl.templateId,
        title: tmpl.title,
        description: tmpl.description,
        targetCount: tmpl.targetCount,
        currentCount: 0,
        rewardCoins: tmpl.rewardCoins,
        rewardXP: tmpl.rewardXP,
        status: 'ACTIVE' as MissionStatus,
        isCompleted: false,
        claimed: false,
      }));

      return {
        missions: guestMissions,
        secondsUntilMidnight,
        completedCount: 0,
        claimedCount: 0,
        todayDateStr: today,
      };
    }

    const userMissions = this.dailyMissions.get(userId) || [];

    // Expire older uncompleted missions
    for (const m of userMissions) {
      if (m.date !== today && m.status !== 'CLAIMED') {
        m.status = 'EXPIRED';
      }
    }

    let todayMissions = userMissions.filter((m) => m.date === today);

    // If not created yet today, create exactly 3 missions from templates
    if (todayMissions.length === 0) {
      const templates = [
        {
          templateId: 'misol_5',
          title: '5 ta misolni to‘g‘ri yeching',
          description: 'Dars yoki mashqlardan 5 ta to‘g‘ri javob toping.',
          targetCount: 5,
          rewardCoins: 1,
          rewardXP: 10,
        },
        {
          templateId: 'dars_1',
          title: '1 ta darsni tugating',
          description: 'O‘quv mavzusidan kamida 1 ta darsni muvaffaqiyatli yakunlang.',
          targetCount: 1,
          rewardCoins: 2,
          rewardXP: 20,
        },
        {
          templateId: 'kosmik_1',
          title: 'Kosmik hisob o‘yinini o‘ynang',
          description: 'Fazoviy arifmetika o‘yinida kamida 1 raund o‘ynang.',
          targetCount: 1,
          rewardCoins: 1,
          rewardXP: 10,
        },
      ];

      todayMissions = templates.map((tmpl) => ({
        id: `mission_${userId}_${today}_${tmpl.templateId}`,
        userId,
        date: today,
        templateId: tmpl.templateId,
        title: tmpl.title,
        description: tmpl.description,
        targetCount: tmpl.targetCount,
        currentCount: 0,
        rewardCoins: tmpl.rewardCoins,
        rewardXP: tmpl.rewardXP,
        status: 'ACTIVE' as MissionStatus,
        isCompleted: false,
        claimed: false,
      }));

      this.dailyMissions.set(userId, [...userMissions.filter((m) => m.date !== today), ...todayMissions]);
    }

    const completedCount = todayMissions.filter((m) => m.isCompleted || m.status === 'COMPLETED' || m.status === 'CLAIMED').length;
    const claimedCount = todayMissions.filter((m) => m.claimed || m.status === 'CLAIMED').length;

    return {
      missions: todayMissions,
      secondsUntilMidnight,
      completedCount,
      claimedCount,
      todayDateStr: today,
    };
  }

  advanceMissionProgress(userId: string, type: 'SOLVE_PROBLEM' | 'COMPLETE_LESSON' | 'PLAY_GAME' | 'AI_CONSULT' | 'STUDY_MINUTES', count = 1): void {
    const user = this.getUserById(userId);
    if (!user) return;

    const { missions } = this.getTodayMissions(userId);
    const templateMapping: Record<string, string> = {
      SOLVE_PROBLEM: 'misol_5',
      COMPLETE_LESSON: 'dars_1',
      PLAY_GAME: 'kosmik_1',
      AI_CONSULT: 'ziyo_1',
      STUDY_MINUTES: 'vaqt_10',
    };
    const targetTemplateId = templateMapping[type];

    for (const m of missions) {
      if (m.status === 'CLAIMED' || m.status === 'EXPIRED') continue;
      if (m.templateId === targetTemplateId) {
        m.currentCount = Math.min(m.targetCount, m.currentCount + count);
        if (m.currentCount >= m.targetCount) {
          m.isCompleted = true;
          if (m.status === 'ACTIVE') {
            m.status = 'COMPLETED';
          }
        }
      }
    }
  }

  claimMissionReward(userId: string, missionIdOrKey: string): {
    success: boolean;
    coinsAwarded: number;
    newCoinBalance: number;
    newTotalXP: number;
    error?: string;
  } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');

    const { missions } = this.getTodayMissions(userId);
    const mission = missions.find((m) => m.id === missionIdOrKey || m.templateId === missionIdOrKey);

    if (!mission) {
      return { success: false, coinsAwarded: 0, newCoinBalance: user.coinBalance, newTotalXP: user.totalXP, error: 'Vazifa topilmadi.' };
    }

    if (mission.status === 'CLAIMED') {
      return { success: false, coinsAwarded: 0, newCoinBalance: user.coinBalance, newTotalXP: user.totalXP, error: 'Mukofot allaqachon olingan.' };
    }

    if (mission.currentCount < mission.targetCount) {
      return { success: false, coinsAwarded: 0, newCoinBalance: user.coinBalance, newTotalXP: user.totalXP, error: 'Ushbu vazifa hali yakunlanmagan.' };
    }

    mission.claimed = true;
    mission.status = 'CLAIMED';

    this.creditCoins(userId, mission.rewardCoins, `Kunlik vazifa mukofoti: ${mission.title}`);
    this.addXP(userId, mission.rewardXP);

    return {
      success: true,
      coinsAwarded: mission.rewardCoins,
      newCoinBalance: user.coinBalance,
      newTotalXP: user.totalXP,
    };
  }

  // --- Pro-Only Achievements ---
  getAchievementsForUser(userId: string): {
    isPro: boolean;
    unlockedCount: number;
    achievements: Array<{
      key: string;
      title: string;
      description: string;
      iconName: string;
      rewardCoins: number;
      rewardXP: number;
      isUnlocked: boolean;
      isClaimed: boolean;
      progressText: string;
      progressRatio: number;
    }>;
  } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');

    const isPro = this.isUserPro(user);
    user.unlockedAchievements = user.unlockedAchievements || [];
    user.claimedAchievements = user.claimedAchievements || [];
    user.completedLessons = user.completedLessons || [];

    const all = this.achievements.map((ach) => {
      const isUnlocked = user.unlockedAchievements!.includes(ach.key);
      const isClaimed = user.claimedAchievements!.includes(ach.key);

      let progressText = isUnlocked ? 'Ochilgan' : '0/1';
      let progressRatio = isUnlocked ? 1.0 : 0.0;

      if (ach.key === 'ach_first_step') {
        const count = user.completedLessons!.length;
        progressRatio = Math.min(1.0, count / 1);
        progressText = isUnlocked ? '1/1 dars' : `${count}/1 dars`;
      } else if (ach.key === 'ach_math_whiz') {
        const consec = user.consecutiveCorrectAnswers || (isUnlocked ? 10 : 0);
        progressRatio = Math.min(1.0, consec / 10);
        progressText = `${consec}/10 xatosiz`;
      } else if (ach.key === 'ach_streak_hero') {
        const s = user.currentStreak || 0;
        progressRatio = Math.min(1.0, s / 7);
        progressText = `${s}/7 kun`;
      } else if (ach.key === 'ach_sharp_shooter') {
        const att = user.attemptedQuestionCount || 0;
        const acc = att > 0 ? Math.round((user.correctQuestionCount / att) * 100) : 0;
        progressRatio = att >= 50 && acc >= 90 ? 1.0 : Math.min(1.0, att / 50);
        progressText = `${acc}% (${att}/50)`;
      } else if (ach.key === 'ach_space_cadet') {
        progressText = isUnlocked ? 'Yutildi' : '1-daraja';
      }

      return {
        key: ach.key,
        title: ach.title,
        description: ach.description,
        iconName: ach.iconName,
        rewardCoins: ach.rewardCoins,
        rewardXP: ach.rewardXP,
        isUnlocked,
        isClaimed,
        progressText,
        progressRatio,
      };
    });

    const unlockedCount = all.filter((a) => a.isUnlocked).length;
    return { isPro, unlockedCount, achievements: all };
  }

  claimAchievementReward(userId: string, achievementKey: string): {
    success: boolean;
    coinsAwarded: number;
    xpAwarded: number;
    newCoinBalance: number;
    newTotalXP: number;
    error?: string;
  } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');

    if (!this.isUserPro(user)) {
      return {
        success: false,
        coinsAwarded: 0,
        xpAwarded: 0,
        newCoinBalance: user.coinBalance,
        newTotalXP: user.totalXP,
        error: 'Yutuqlar mukofoti faqat MathCity Pro tarifida ochiladi.',
      };
    }

    user.claimedAchievements = user.claimedAchievements || [];
    if (user.claimedAchievements.includes(achievementKey)) {
      return {
        success: false,
        coinsAwarded: 0,
        xpAwarded: 0,
        newCoinBalance: user.coinBalance,
        newTotalXP: user.totalXP,
        error: 'Mukofot avval olingan.',
      };
    }

    const def = this.achievements.find((a) => a.key === achievementKey);
    if (!def) {
      return {
        success: false,
        coinsAwarded: 0,
        xpAwarded: 0,
        newCoinBalance: user.coinBalance,
        newTotalXP: user.totalXP,
        error: 'Yutuq topilmadi.',
      };
    }

    if (!user.unlockedAchievements.includes(achievementKey)) {
      return {
        success: false,
        coinsAwarded: 0,
        xpAwarded: 0,
        newCoinBalance: user.coinBalance,
        newTotalXP: user.totalXP,
        error: 'Ushbu yutuq hali ochilmagan.',
      };
    }

    user.claimedAchievements.push(achievementKey);
    this.creditCoins(userId, def.rewardCoins, `Yutuq mukofoti: ${def.title}`);
    this.addXP(userId, def.rewardXP);

    return {
      success: true,
      coinsAwarded: def.rewardCoins,
      xpAwarded: def.rewardXP,
      newCoinBalance: user.coinBalance,
      newTotalXP: user.totalXP,
    };
  }

  // --- Learning Statistics ---
  getDailyActivity(userId: string, dateStr: string): DailyActivityRecord | undefined {
    return this.dailyActivities.get(`${userId}:${dateStr}`);
  }

  getTodayStudyMinutes(userId: string): number {
    const todayStr = getTashkentDateString();
    const act = this.dailyActivities.get(`${userId}:${todayStr}`);
    return act ? Math.floor(act.seconds / 60) : 0;
  }

  getLearningStats(userId: string): {
    attemptedQuestions: number;
    correctQuestions: number;
    accuracyPercentage: number;
    studyMinutesTotal: number;
    longestStreak: number;
    currentStreak: number;
    totalCoins: number;
    totalXP: number;
    level: number;
    completedLessons: number;
    weeklyActivity: Array<{ dayKey: string; count: number; isToday: boolean }>;
    topicMastery: Array<{
      chapterTitle: string;
      totalLessons: number;
      completedLessons: number;
      accuracy: number;
      masteryPercentage: number;
      statusLabel: string;
      statusColor: string;
    }>;
  } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');

    const attempted = user.attemptedQuestionCount || 0;
    const correct = user.correctQuestionCount || 0;
    const accuracy = attempted > 0 ? Math.round((correct / attempted) * 100) : 100;

    const weekDays = getTashkentWeekDays();
    const weeklyActivity = weekDays.map((w) => {
      const act = this.dailyActivities.get(`${userId}:${w.dateStr}`);
      return {
        dayKey: w.dayKey,
        count: act ? act.problemsSolved : 0,
        isToday: w.isToday,
      };
    });

    const topicMastery = this.getTopicMastery(userId);

    let totalSeconds = 0;
    for (const act of this.dailyActivities.values()) {
      if (act.userId === userId) {
        totalSeconds += act.seconds;
      }
    }
    const studyMinutesTotal = Math.floor(totalSeconds / 60);
    const streak = this.calculateStreak(userId);

    return {
      attemptedQuestions: attempted,
      correctQuestions: correct,
      accuracyPercentage: accuracy,
      studyMinutesTotal,
      longestStreak: streak.longestStreak,
      currentStreak: streak.currentStreak,
      totalCoins: user.coinBalance,
      totalXP: user.totalXP,
      level: user.level || 1,
      completedLessons: user.completedLessons.length,
      weeklyActivity,
      topicMastery,
    };
  }

  getTopicMastery(userId: string): Array<{
    chapterTitle: string;
    totalLessons: number;
    completedLessons: number;
    accuracy: number;
    masteryPercentage: number;
    statusLabel: string;
    statusColor: string;
  }> {
    const user = this.getUserById(userId);
    if (!user) return [];

    const chaptersMap = new Map<string, { total: number; completed: number }>();
    for (const lesson of this.lessons) {
      const ch = lesson.chapterTitle || 'Boshlang‘ich matematika';
      let entry = chaptersMap.get(ch);
      if (!entry) {
        entry = { total: 0, completed: 0 };
        chaptersMap.set(ch, entry);
      }
      entry.total++;
      if (user.completedLessons.includes(lesson.id)) {
        entry.completed++;
      }
    }

    const overallAccuracy = user.attemptedQuestionCount > 0
      ? (user.correctQuestionCount / user.attemptedQuestionCount) * 100
      : 100;

    return Array.from(chaptersMap.entries()).map(([chapterTitle, stats]) => {
      const lessonRatio = stats.total > 0 ? stats.completed / stats.total : 0;
      const accuracyPortion = stats.completed > 0 ? overallAccuracy : 0;

      // Formula: 0.6 * (completed / total) + 0.4 * last30Accuracy
      let mastery = Math.round(0.6 * lessonRatio * 100 + 0.4 * accuracyPortion);

      let statusLabel = 'Boshlanmagan';
      let statusColor = '#94A3B8';

      if (stats.completed > 0 || mastery > 0) {
        if (mastery >= 90) {
          statusLabel = 'A‘lo';
          statusColor = '#22C55E';
        } else if (mastery >= 75) {
          statusLabel = 'Yaxshi';
          statusColor = '#6C55E0';
        } else {
          statusLabel = 'Qoniqarli';
          statusColor = '#F59E0B';
        }
      }

      return {
        chapterTitle,
        totalLessons: stats.total,
        completedLessons: stats.completed,
        accuracy: Math.round(accuracyPortion),
        masteryPercentage: mastery,
        statusLabel,
        statusColor,
      };
    });
  }

  // --- User Settings ---
  getUserSettings(userId: string) {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');
    return (
      user.settings || {
        soundEnabled: true,
        animationsEnabled: true,
        dailyReminderEnabled: true,
        reminderTime: '18:00',
        mode: user.mode || 'KIDS',
        theme: 'SYSTEM',
      }
    );
  }

  updateUserSettings(
    userId: string,
    patch: Partial<{
      soundEnabled: boolean;
      animationsEnabled: boolean;
      dailyReminderEnabled: boolean;
      reminderTime: string;
      mode: string;
      theme: string;
    }>
  ) {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');

    user.settings = { ...this.getUserSettings(userId), ...patch };
    if (patch.mode && patch.mode === 'KIDS') {
      user.mode = 'KIDS';
    }
    return user.settings;
  }

  exportUserData(userId: string) {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');
    const { history } = this.getStudyHistory7Days(userId);
    const { week } = this.getWeeklyActivity(userId);
    const stats = this.getLearningStats(userId);

    return {
      profile: {
        id: user.id,
        email: user.email,
        username: user.username,
        displayName: user.displayName,
        grade: user.grade,
        mode: user.mode,
        coinBalance: user.coinBalance,
        totalXP: user.totalXP,
        level: user.level,
        currentStreak: user.currentStreak || 1,
        longestStreak: user.longestStreak || 1,
        subscription: user.subscription,
      },
      stats,
      weeklyStudyHistory: history,
      weeklyActivity: week,
      completedLessons: user.completedLessons,
      gameResults: user.gameResults || [],
      exportedAt: new Date().toISOString(),
    };
  }

  // --- Real Game Rewards & Anti-Farming ---
  finishGame(
    userId: string,
    gameKey: string,
    score: number,
    durationSeconds: number
  ): {
    success: boolean;
    coinsEarned: number;
    xpEarned: number;
    newCoinBalance: number;
    newTotalXP: number;
    highScore: number;
    timesPlayed: number;
  } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');

    user.gameResults = user.gameResults || [];

    // Coin award: 1 coin per 10 points up to 15 coins per game
    const baseCoins = Math.min(15, Math.floor(score / 10));
    const coinsEarned = baseCoins > 0 ? baseCoins : score >= 5 ? 1 : 0;
    const xpEarned = Math.min(50, Math.max(10, Math.floor(score * 1.5)));

    if (coinsEarned > 0) {
      this.creditCoins(userId, coinsEarned, `${gameKey === 'kosmik_hisob' ? 'Kosmik hisob' : 'Kasrlar jangi'} yutug‘i`);
    }
    if (xpEarned > 0) {
      this.addXP(userId, xpEarned);
    }

    user.gameResults.unshift({
      id: `game_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      gameKey,
      score,
      coinsEarned,
      xpEarned,
      playedAt: new Date().toISOString(),
    });
    if (user.gameResults.length > 20) {
      user.gameResults = user.gameResults.slice(0, 20);
    }

    // Advance daily mission
    this.advanceMissionProgress(userId, 'PLAY_GAME', 1);

    // Check achievement: ach_space_cadet
    if (score >= 50 && !user.unlockedAchievements.includes('ach_space_cadet')) {
      user.unlockedAchievements.push('ach_space_cadet');
    }

    const userGames = user.gameResults.filter((g) => g.gameKey === gameKey);
    const highScore = userGames.reduce((max, g) => Math.max(max, g.score), score);
    const timesPlayed = userGames.length;

    return {
      success: true,
      coinsEarned,
      xpEarned,
      newCoinBalance: user.coinBalance,
      newTotalXP: user.totalXP,
      highScore,
      timesPlayed,
    };
  }

  getRecentGameResults(userId: string) {
    const user = this.getUserById(userId);
    if (!user) return [];
    return (user.gameResults || []).slice(0, 3).map((g) => ({
      ...g,
      title: this.getGameTitle(g.gameKey),
    }));
  }

  // --- MathCity 5 Games: Status, Limits, Sessions & Rewards ---

  getTashkentDateString(date: Date = new Date()): string {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Tashkent',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return formatter.format(date); // "YYYY-MM-DD"
  }

  getGameTitle(gameId: string): string {
    const titles: Record<string, string> = {
      tug_of_war: 'Arqon tortish',
      tezkor_hisob: 'Tezkor hisob',
      xotira_kartalari: 'Xotira kartalari',
      raqamlar_labirinti: 'Raqamlar labirinti',
      matematik_duel: 'Matematik duel',
      tenglama_tarozisi: 'Tenglama tarozisi',
      kasr_pitsa: 'Kasr pitsa',
      qonuniyat_detektivi: 'Qonuniyat detektivi',
      uy_qurish: 'Uy qurish',
      kasrlar_jangi: 'Kasrlar jangi',
      mathcity_drift: 'MathCity Drift',
    };
    return titles[gameId] || gameId;
  }

  getDailyGameStatus(userId: string) {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');

    const isPro = !!(user && (user.subscription?.status === 'PRO_ACTIVE' || (user as any).isPro));
    const today = this.getTashkentDateString();

    if (!user.dailyGamePlays || user.dailyGamePlays.date !== today) {
      user.dailyGamePlays = {
        date: today,
        plays: {},
        dailyCoinsEarned: 0,
      };
      this.updateUser(user.id, { dailyGamePlays: user.dailyGamePlays });
    }

    const standardGames = [
      'tug_of_war',
      'tezkor_hisob',
      'xotira_kartalari',
      'raqamlar_labirinti',
      'matematik_duel',
      'tenglama_tarozisi',
      'kasr_pitsa',
      'qonuniyat_detektivi',
    ];

    const gamesStatus: Record<string, { used: number; limit: number; remaining: number; unlimited: boolean }> = {};

    for (const key of standardGames) {
      const used = user.dailyGamePlays.plays[key] || 0;
      const limit = isPro ? 999 : 1;
      const remaining = isPro ? 999 : Math.max(0, 1 - used);
      gamesStatus[key] = {
        used,
        limit,
        remaining,
        unlimited: isPro,
      };
    }

    return {
      isPro,
      date: today,
      timezone: 'Asia/Tashkent (UTC+5)',
      dailyCoinsEarned: user.dailyGamePlays.dailyCoinsEarned || 0,
      dailyCoinsCap: 100,
      games: gamesStatus,
    };
  }

  startGameSession(userId: string, gameId: string) {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');

    const status = this.getDailyGameStatus(userId);
    const gameStatus = status.games[gameId] || { used: 0, limit: 1, remaining: 1, unlimited: status.isPro };

    if (!status.isPro && gameStatus.used >= gameStatus.limit) {
      const err: any = new Error('Bugungi bepul urinishingiz tugadi. Pro tarifida cheksiz o‘ynang!');
      err.statusCode = 403;
      err.isLimitReached = true;
      throw err;
    }

    const sessionId = `gs_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
    this.activeGameSessions.set(sessionId, {
      sessionId,
      userId,
      gameId,
      startedAt: Date.now(),
      completed: false,
    });

    return {
      sessionId,
      gameId,
      startedAt: Date.now(),
      remaining: gameStatus.remaining,
      unlimited: status.isPro,
    };
  }

  finishGameSession(
    userId: string,
    gameId: string,
    params: {
      sessionId?: string;
      result?: 'win' | 'draw' | 'loss' | 'participated';
      score: number;
      durationSeconds?: number;
      moves?: number;
      correctAnswers?: number;
      totalQuestions?: number;
    }
  ) {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');

    const status = this.getDailyGameStatus(userId);
    const isPro = status.isPro;
    const gameStatus = status.games[gameId] || { used: 0, limit: 1, remaining: 1, unlimited: isPro };

    // Anti-cheat verification
    if (params.sessionId) {
      const session = this.activeGameSessions.get(params.sessionId);
      if (session) {
        if (session.completed) {
          const err: any = new Error('Ushbu o‘yin sessiyasi allaqachon yakunlangan!');
          err.statusCode = 400;
          throw err;
        }
        if (session.userId !== userId || session.gameId !== gameId) {
          const err: any = new Error('O‘yin sessiyasi ma’lumotlari mos kelmadi!');
          err.statusCode = 403;
          throw err;
        }
        session.completed = true;
      }
    }

    // Free limit check if playing without a pre-validated session
    if (!isPro && gameStatus.used >= gameStatus.limit && !params.sessionId) {
      const err: any = new Error('Bugungi bepul urinishingiz tugadi. Pro tarifida cheksiz o‘ynang!');
      err.statusCode = 403;
      err.isLimitReached = true;
      throw err;
    }

    // Coin award: win: +20, draw: +10, loss/participated: +5
    // Multiplied by user plan: Free = 1x, Pro = 2x, Max = 5x
    const multiplier = this.getCoinMultiplier(user);
    const resType = params.result || (params.score >= 10 ? 'win' : params.score >= 5 ? 'draw' : 'participated');
    let baseCoins = 5;
    let baseXP = 15;
    if (resType === 'win') {
      baseCoins = 20;
      baseXP = 35;
    } else if (resType === 'draw') {
      baseCoins = 10;
      baseXP = 25;
    }

    const calculatedCoins = baseCoins * multiplier;
    // Daily coin cap check scaled with multiplier (Free 100, Pro 250, Max 500)
    const maxDailyCoins = multiplier >= 5 ? 500 : (multiplier >= 2 ? 250 : 100);
    const currentDailyCoins = user.dailyGamePlays!.dailyCoinsEarned || 0;
    const coinsEarned = Math.max(0, Math.min(calculatedCoins, maxDailyCoins - currentDailyCoins));

    if (coinsEarned > 0) {
      this.creditCoins(
        userId,
        coinsEarned,
        `«${this.getGameTitle(gameId)}» o‘yini (${resType === 'win' ? 'G‘alaba' : resType === 'draw' ? 'Durang' : 'Ishtirok'})`
      );
    }
    if (baseXP > 0) {
      this.addXP(userId, baseXP);
    }

    // Increment play count & coins earned
    user.dailyGamePlays!.plays[gameId] = (user.dailyGamePlays!.plays[gameId] || 0) + 1;
    user.dailyGamePlays!.dailyCoinsEarned = currentDailyCoins + coinsEarned;

    // Record game result in user history
    user.gameResults = user.gameResults || [];
    user.gameResults.unshift({
      id: `gr_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      gameKey: gameId,
      score: params.score,
      coinsEarned,
      xpEarned: baseXP,
      playedAt: new Date().toISOString(),
    });
    if (user.gameResults.length > 20) {
      user.gameResults = user.gameResults.slice(0, 20);
    }

    this.advanceMissionProgress(userId, 'PLAY_GAME', 1);
    this.updateUser(user.id, {
      dailyGamePlays: user.dailyGamePlays,
      gameResults: user.gameResults,
    });

    const remaining = isPro ? 999 : Math.max(0, 1 - user.dailyGamePlays!.plays[gameId]);

    return {
      success: true,
      gameId,
      result: resType,
      score: params.score,
      coinsAwarded: coinsEarned,
      xpAwarded: baseXP,
      newCoinBalance: user.coinBalance,
      newTotalXP: user.totalXP,
      remaining,
      unlimited: isPro,
    };
  }

  // --- House Building Game ---
  getHouseBuildingProgress(userId: string) {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');
    if (!user.houseBuildingProgress) {
      user.houseBuildingProgress = {
        currentStage: 0,
        completedStages: [],
        isFinished: false,
      };
    }
    const stages = [
      { stage: 1, title: 'Poydevor', cost: 50, xp: 50, description: 'Mustahkam beton poydevor va yer maydoni' },
      { stage: 2, title: 'Uy devorlari', cost: 150, xp: 150, description: 'Zamonaviy arxitektura va g‘ishtli devorlar' },
      { stage: 3, title: 'Uy tomi', cost: 100, xp: 100, description: 'Zamonaviy terassali tekis tom' },
      { stage: 4, title: 'Derazalar', cost: 50, xp: 80, description: 'Panoramali shaffof oynali derazalar' },
      { stage: 5, title: 'Eshiklar', cost: 90, xp: 100, description: 'Yog‘och kirish eshigi va garaj darvozasi' },
      { stage: 6, title: 'Mashina', cost: 300, xp: 300, description: 'Hovlida zamonaviy sport avtomobili va landshaft' },
    ];
    return {
      currentStage: user.houseBuildingProgress.currentStage,
      completedStages: user.houseBuildingProgress.completedStages,
      isFinished: user.houseBuildingProgress.isFinished,
      stages,
      userCoins: user.coinBalance,
      userXP: user.totalXP,
    };
  }

  buildHouseStage(userId: string, stage: number) {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');
    if (!user.houseBuildingProgress) {
      user.houseBuildingProgress = {
        currentStage: 0,
        completedStages: [],
        isFinished: false,
      };
    }

    const currentStage = user.houseBuildingProgress.currentStage;
    if (user.houseBuildingProgress.completedStages.includes(stage)) {
      return {
        success: false,
        error: `${stage}-bosqich allaqachon qurilgan!`,
      };
    }
    if (stage !== currentStage + 1) {
      return {
        success: false,
        error: `Avval ${currentStage + 1}-bosqichni qurishingiz kerak!`,
      };
    }

    const stages = [
      { stage: 1, title: 'Poydevor', cost: 50, xp: 50 },
      { stage: 2, title: 'Uy devorlari', cost: 150, xp: 150 },
      { stage: 3, title: 'Uy tomi', cost: 100, xp: 100 },
      { stage: 4, title: 'Derazalar', cost: 50, xp: 80 },
      { stage: 5, title: 'Eshiklar', cost: 90, xp: 100 },
      { stage: 6, title: 'Mashina', cost: 300, xp: 300 },
    ];
    const stageConfig = stages.find((s) => s.stage === stage);
    if (!stageConfig) {
      return {
        success: false,
        error: 'Bunday bosqich mavjud emas.',
      };
    }

    if (user.coinBalance < stageConfig.cost) {
      return {
        success: false,
        error: 'Tangalar yetarli emas! Misol yechib tanga ishlab ol',
        neededCoins: stageConfig.cost,
        userCoins: user.coinBalance,
      };
    }

    this.debitCoins(userId, stageConfig.cost, `Uy qurish: ${stageConfig.title}`);
    this.addXP(userId, stageConfig.xp);

    user.houseBuildingProgress.completedStages.push(stage);
    user.houseBuildingProgress.currentStage = stage;
    user.houseBuildingProgress.isFinished = stage >= 6;
    user.houseBuildingProgress.lastBuiltAt = new Date().toISOString();

    if (user.houseBuildingProgress.isFinished && !user.unlockedAchievements.includes('ach_master_builder')) {
      user.unlockedAchievements.push('ach_master_builder');
    }

    this.persistUserToDatabase(user).catch(() => { });

    return {
      success: true,
      stage,
      progress: user.houseBuildingProgress,
      coinBalance: user.coinBalance,
      totalXP: user.totalXP,
      xpEarned: stageConfig.xp,
      coinsSpent: stageConfig.cost,
      isFinished: user.houseBuildingProgress.isFinished,
    };
  }

  // --- Professional 3D House Building Engine & Sandbox State ---
  private mapDbRowToHouseItem(row: any, idx: number, refCatalog: HouseCatalogItem[]): HouseCatalogItem {
    let prereqs: string[] = [];
    if (Array.isArray(row.prerequisitesJson)) {
      prereqs = row.prerequisitesJson.map(String);
    } else if (typeof row.prerequisitesJson === 'string' && row.prerequisitesJson.trim()) {
      try {
        const parsed = JSON.parse(row.prerequisitesJson);
        if (Array.isArray(parsed)) prereqs = parsed.map(String);
      } catch (_) {}
    }
    const raw: HouseCatalogItem = {
      id: row.id,
      name: row.name || row.id,
      category: (row.category || 'extras') as HouseItemCategory,
      stageNumber: typeof row.stageNumber === 'number' ? row.stageNumber : 1,
      price: typeof row.price === 'number' ? row.price : 30,
      sortOrder: typeof row.sortOrder === 'number' ? row.sortOrder : idx + 1,
      xpReward: typeof row.xpReward === 'number' ? row.xpReward : 20,
      description: row.description || '',
      prerequisite: row.prerequisite || prereqs[0] || undefined,
      prerequisites: prereqs,
      dependencyLabel: row.dependencyLabel || undefined,
      tierRestriction: (row.tierRestriction as HouseTierRestriction) || 'ALL',
      zone: (row.zone || 'any') as any,
      width: typeof row.width === 'number' ? row.width : 1,
      depth: typeof row.depth === 'number' ? row.depth : 1,
      height: typeof row.height === 'number' ? row.height : 1.0,
      defaultColor: row.defaultColor || undefined,
      availableColors: Array.isArray(row.availableColors) ? row.availableColors : undefined,
      modelUrl: row.modelUrl || undefined,
      modelLodUrl: row.modelLodUrl || undefined,
      thumbnailUrl: row.thumbnailUrl || undefined,
      scale: typeof row.scale === 'number' ? row.scale : 1.0,
      posX: typeof row.posX === 'number' ? row.posX : 0,
      posY: typeof row.posY === 'number' ? row.posY : 0,
      posZ: typeof row.posZ === 'number' ? row.posZ : 0,
      rotX: typeof row.rotX === 'number' ? row.rotX : 0,
      rotY: typeof row.rotY === 'number' ? row.rotY : 0,
      rotZ: typeof row.rotZ === 'number' ? row.rotZ : 0,
      badge: row.badge || null,
      discountPercent: row.discountPercent ?? null,
      discountEndsAt: row.discountEndsAt ? new Date(row.discountEndsAt).toISOString() : null,
      soldCount: typeof row.soldCount === 'number' ? row.soldCount : 0,
      isSpecial: row.isSpecial === true,
      isActive: row.isActive !== false && row.isDeleted !== true,
      isDeleted: row.isDeleted === true,
      createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : undefined,
      updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : undefined,
    };
    return enrichHouseCatalogItem(raw, idx, refCatalog);
  }

  private async persistHouseItemToDb(item: HouseCatalogItem): Promise<void> {
    if (!isDatabaseHealthy()) return;
    try {
      const e = enrichHouseCatalogItem(item, item.sortOrder ?? 0, this.houseCatalog);
      await (prisma as any).houseStoreItem?.upsert({
        where: { id: e.id },
        create: {
          id: e.id,
          name: e.name,
          category: e.category,
          stageNumber: e.stageNumber ?? 1,
          price: e.price,
          sortOrder: e.sortOrder ?? 1,
          xpReward: e.xpReward ?? 10,
          description: e.description || '',
          prerequisite: e.prerequisite || null,
          prerequisitesJson: e.prerequisites || [],
          dependencyLabel: e.dependencyLabel || '—',
          tierRestriction: e.tierRestriction || 'ALL',
          zone: e.zone || 'any',
          width: e.width || 1,
          depth: e.depth || 1,
          height: e.height || 1.0,
          defaultColor: e.defaultColor || null,
          availableColors: e.availableColors || null,
          modelUrl: e.modelUrl || null,
          modelLodUrl: e.modelLodUrl || null,
          thumbnailUrl: e.thumbnailUrl || null,
          scale: e.scale ?? 1.0,
          posX: e.posX ?? 0,
          posY: e.posY ?? 0,
          posZ: e.posZ ?? 0,
          rotX: e.rotX ?? 0,
          rotY: e.rotY ?? 0,
          rotZ: e.rotZ ?? 0,
          badge: e.badge || null,
          discountPercent: e.discountPercent ?? null,
          discountEndsAt: e.discountEndsAt ? new Date(e.discountEndsAt) : null,
          soldCount: e.soldCount ?? 0,
          isSpecial: e.isSpecial === true,
          isActive: e.isActive !== false && e.isDeleted !== true,
          isDeleted: e.isDeleted === true,
        },
        update: {
          name: e.name,
          category: e.category,
          stageNumber: e.stageNumber ?? 1,
          price: e.price,
          sortOrder: e.sortOrder ?? 1,
          xpReward: e.xpReward ?? 10,
          description: e.description || '',
          prerequisite: e.prerequisite || null,
          prerequisitesJson: e.prerequisites || [],
          dependencyLabel: e.dependencyLabel || '—',
          tierRestriction: e.tierRestriction || 'ALL',
          zone: e.zone || 'any',
          width: e.width || 1,
          depth: e.depth || 1,
          height: e.height || 1.0,
          defaultColor: e.defaultColor || null,
          availableColors: e.availableColors || null,
          modelUrl: e.modelUrl || null,
          modelLodUrl: e.modelLodUrl || null,
          thumbnailUrl: e.thumbnailUrl || null,
          scale: e.scale ?? 1.0,
          posX: e.posX ?? 0,
          posY: e.posY ?? 0,
          posZ: e.posZ ?? 0,
          rotX: e.rotX ?? 0,
          rotY: e.rotY ?? 0,
          rotZ: e.rotZ ?? 0,
          badge: e.badge || null,
          discountPercent: e.discountPercent ?? null,
          discountEndsAt: e.discountEndsAt ? new Date(e.discountEndsAt) : null,
          soldCount: e.soldCount ?? 0,
          isSpecial: e.isSpecial === true,
          isActive: e.isActive !== false && e.isDeleted !== true,
          isDeleted: e.isDeleted === true,
        },
      });
    } catch (_) {}
  }

  async initHouseStoreFromDatabase(): Promise<void> {
    if (!isDatabaseHealthy() || !(prisma as any).houseStoreItem) return;
    const rows = await (prisma as any).houseStoreItem.findMany({
      orderBy: [{ sortOrder: 'asc' }, { stageNumber: 'asc' }],
    });

    // Compute real sold counts across loaded users
    const soldCounts = new Map<string, number>();
    const seenUserIds = new Set<string>();
    for (const u of this.users.values()) {
      if (seenUserIds.has(u.id)) continue;
      seenUserIds.add(u.id);
      for (const ownedId of u.houseState?.ownedItems || []) {
        soldCounts.set(ownedId, (soldCounts.get(ownedId) || 0) + 1);
      }
    }

    if (!rows || rows.length === 0) {
      // Seed & migrate all initial catalog items cleanly to PostgreSQL
      const seeded = INITIAL_HOUSE_CATALOG.map((item, idx) =>
        enrichHouseCatalogItem(
          { ...item, soldCount: Math.max(item.soldCount || 0, soldCounts.get(item.id) || 0) },
          idx,
          INITIAL_HOUSE_CATALOG
        )
      );
      this.houseCatalog = seeded;
      for (const item of seeded) {
        await this.persistHouseItemToDb(item);
      }
      return;
    }

    const mapped: HouseCatalogItem[] = [];
    const existingIds = new Set<string>();
    for (let i = 0; i < rows.length; i++) {
      const item = this.mapDbRowToHouseItem(rows[i], i, INITIAL_HOUSE_CATALOG);
      item.soldCount = Math.max(item.soldCount || 0, soldCounts.get(item.id) || 0);
      existingIds.add(item.id);
      mapped.push(item);
      // Backfill any newly added migration fields if DB row lacked them
      if (
        !rows[i].stageNumber ||
        !rows[i].price ||
        !rows[i].dependencyLabel ||
        !rows[i].tierRestriction
      ) {
        await this.persistHouseItemToDb(item);
      }
    }

    // Add any missing items from INITIAL_HOUSE_CATALOG (ensuring all 83+ exist)
    for (let i = 0; i < INITIAL_HOUSE_CATALOG.length; i++) {
      const seed = INITIAL_HOUSE_CATALOG[i];
      if (!existingIds.has(seed.id)) {
        const enriched = enrichHouseCatalogItem(
          { ...seed, soldCount: soldCounts.get(seed.id) || 0 },
          mapped.length,
          INITIAL_HOUSE_CATALOG
        );
        mapped.push(enriched);
        await this.persistHouseItemToDb(enriched);
      }
    }

    this.houseCatalog = mapped.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  }

  private broadcastHouseCatalogUpdated(reason: string, itemId?: string): void {
    try {
      const payload = {
        type: 'house:catalog_updated',
        data: { reason, itemId, updatedAt: new Date().toISOString() },
      };
      supportSocketManager.sendToAdmins(payload);
      const seen = new Set<string>();
      for (const u of this.users.values()) {
        if (seen.has(u.id)) continue;
        seen.add(u.id);
        supportSocketManager.sendToUser(u.id, payload);
      }
    } catch (_) {}
  }

  getHouseCatalog(includeDeleted: boolean = false): HouseCatalogItem[] {
    return this.houseCatalog
      .filter((i) => includeDeleted || i.isDeleted !== true)
      .map((item, idx) => enrichHouseCatalogItem(item, idx, this.houseCatalog))
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  }

  getHouseCatalogStats() {
    const items = this.getHouseCatalog(false);
    const active = items.filter((i) => i.isActive).length;
    const inactive = items.length - active;
    let totalSold = 0;
    let totalCoinsSpent = 0;
    for (const item of items) {
      const sold = item.soldCount || 0;
      totalSold += sold;
      totalCoinsSpent += sold * item.price;
    }
    return {
      total: items.length,
      active,
      inactive,
      totalSold,
      totalCoinsSpent,
    };
  }

  getHouseCatalogItem(itemId: string): HouseCatalogItem | undefined {
    const found = this.houseCatalog.find((i) => i.id === itemId && i.isDeleted !== true);
    return found ? enrichHouseCatalogItem(found, found.sortOrder ?? 0, this.houseCatalog) : undefined;
  }

  updateHouseCatalogItem(itemId: string, patch: Partial<HouseCatalogItem>): boolean {
    const idx = this.houseCatalog.findIndex((i) => i.id === itemId);
    if (idx === -1) return false;
    const merged: HouseCatalogItem = {
      ...this.houseCatalog[idx],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    if (
      patch.prerequisite !== undefined ||
      patch.prerequisites !== undefined ||
      patch.stageNumber !== undefined ||
      patch.category !== undefined
    ) {
      const cat = (merged.category || 'extras') as HouseItemCategory;
      if (patch.category !== undefined && patch.stageNumber === undefined) {
        merged.stageNumber = HOUSE_CATEGORY_STAGE_MAP[cat] || merged.stageNumber || 1;
      }
      if (patch.dependencyLabel === undefined) {
        merged.dependencyLabel = formatDependencyLabel(
          merged.prerequisite,
          merged.prerequisites || [],
          merged.stageNumber || 1,
          this.houseCatalog
        );
      }
    }
    const enriched = enrichHouseCatalogItem(merged, idx, this.houseCatalog);
    this.houseCatalog[idx] = enriched;
    void this.persistHouseItemToDb(enriched);
    this.broadcastHouseCatalogUpdated('updated', itemId);
    return true;
  }

  addHouseCatalogItem(item: HouseCatalogItem): boolean {
    if (this.houseCatalog.some((i) => i.id === item.id && i.isDeleted !== true)) return false;
    const existingIdx = this.houseCatalog.findIndex((i) => i.id === item.id);
    const enriched = enrichHouseCatalogItem(
      {
        ...item,
        sortOrder: item.sortOrder ?? this.houseCatalog.length + 1,
        createdAt: item.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      this.houseCatalog.length,
      this.houseCatalog
    );
    if (existingIdx !== -1) {
      this.houseCatalog[existingIdx] = { ...enriched, isDeleted: false };
    } else {
      this.houseCatalog.push(enriched);
    }
    void this.persistHouseItemToDb(enriched);
    this.broadcastHouseCatalogUpdated('created', enriched.id);
    return true;
  }

  duplicateHouseCatalogItem(itemId: string): HouseCatalogItem | null {
    const orig = this.getHouseCatalogItem(itemId);
    if (!orig) return null;
    let n = 1;
    let newId = `${orig.id}_nusxa_${n}`;
    while (this.houseCatalog.some((i) => i.id === newId)) {
      n++;
      newId = `${orig.id}_nusxa_${n}`;
    }
    const clone: HouseCatalogItem = enrichHouseCatalogItem(
      {
        ...orig,
        id: newId,
        name: `${orig.name} (nusxa)`,
        soldCount: 0,
        isActive: false,
        isDeleted: false,
        sortOrder: (orig.sortOrder ?? this.houseCatalog.length) + 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      this.houseCatalog.length,
      this.houseCatalog
    );
    this.houseCatalog.push(clone);
    void this.persistHouseItemToDb(clone);
    this.broadcastHouseCatalogUpdated('duplicated', clone.id);
    return clone;
  }

  async deleteHouseCatalogItem(itemId: string): Promise<{ success: boolean; mode?: 'soft' | 'hard'; usedByCount?: number; error?: string }> {
    const idx = this.houseCatalog.findIndex((i) => i.id === itemId);
    if (idx === -1) return { success: false, error: 'Buyum topilmadi.' };
    const item = this.houseCatalog[idx];

    let usedByCount = 0;
    const seenUsers = new Set<string>();
    for (const u of this.users.values()) {
      if (seenUsers.has(u.id)) continue;
      seenUsers.add(u.id);
      if (
        u.houseState?.ownedItems?.includes(itemId) ||
        u.houseState?.placedItems?.some((p) => p.itemId === itemId)
      ) {
        usedByCount++;
      }
    }

    if (usedByCount > 0 || (item.soldCount || 0) > 0) {
      // Soft delete so existing players keep their purchased buildings cleanly
      item.isActive = false;
      item.isDeleted = true;
      item.updatedAt = new Date().toISOString();
      this.houseCatalog[idx] = item;
      await this.persistHouseItemToDb(item);
      this.broadcastHouseCatalogUpdated('soft_deleted', itemId);
      return { success: true, mode: 'soft', usedByCount };
    }

    this.houseCatalog.splice(idx, 1);
    if (isDatabaseHealthy() && (prisma as any).houseStoreItem) {
      try {
        await (prisma as any).houseStoreItem.deleteMany({ where: { id: itemId } });
      } catch (_) {}
    }
    this.broadcastHouseCatalogUpdated('deleted', itemId);
    return { success: true, mode: 'hard', usedByCount: 0 };
  }

  reorderHouseCatalogItems(orderedIds: string[]): HouseCatalogItem[] {
    const orderMap = new Map<string, number>();
    orderedIds.forEach((id, idx) => orderMap.set(id, idx + 1));
    let nextTail = orderedIds.length + 1;
    for (const item of this.houseCatalog) {
      const assigned = orderMap.get(item.id);
      item.sortOrder = assigned !== undefined ? assigned : nextTail++;
      item.updatedAt = new Date().toISOString();
      void this.persistHouseItemToDb(item);
    }
    this.houseCatalog.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    this.broadcastHouseCatalogUpdated('reordered');
    return this.getHouseCatalog();
  }

  async bulkUpdateHouseCatalogItems(
    ids: string[],
    action: 'activate' | 'deactivate' | 'delete' | 'price_adjust',
    percent?: number
  ): Promise<{ updatedCount: number; softDeletedCount: number; hardDeletedCount: number }> {
    const idSet = new Set(ids);
    let updatedCount = 0;
    let softDeletedCount = 0;
    let hardDeletedCount = 0;

    if (action === 'delete') {
      for (const id of ids) {
        const res = await this.deleteHouseCatalogItem(id);
        if (res.success) {
          if (res.mode === 'soft') softDeletedCount++;
          else hardDeletedCount++;
        }
      }
      return { updatedCount: softDeletedCount + hardDeletedCount, softDeletedCount, hardDeletedCount };
    }

    for (const item of this.houseCatalog) {
      if (!idSet.has(item.id) || item.isDeleted) continue;
      if (action === 'activate') {
        item.isActive = true;
      } else if (action === 'deactivate') {
        item.isActive = false;
      } else if (action === 'price_adjust' && typeof percent === 'number' && !Number.isNaN(percent)) {
        const factor = 1 + percent / 100;
        item.price = Math.max(1, Math.min(500, Math.round(item.price * factor)));
      }
      item.updatedAt = new Date().toISOString();
      updatedCount++;
      void this.persistHouseItemToDb(item);
    }
    this.broadcastHouseCatalogUpdated('bulk_updated');
    return { updatedCount, softDeletedCount, hardDeletedCount };
  }

  computeEffectiveHousePrice(item: HouseCatalogItem): number {
    if (
      item.discountPercent &&
      item.discountPercent > 0 &&
      (!item.discountEndsAt || new Date(item.discountEndsAt).getTime() > Date.now())
    ) {
      return Math.max(1, Math.round(item.price * (1 - item.discountPercent / 100)));
    }
    return item.price;
  }

  evaluateHouseItemEligibility(
    userId: string,
    item: HouseCatalogItem
  ): {
    eligible: boolean;
    alreadyOwned: boolean;
    tierLocked: boolean;
    prereqLocked: boolean;
    lockReason?: string;
  } {
    const user = this.getUserById(userId);
    if (!user) return { eligible: false, alreadyOwned: false, tierLocked: false, prereqLocked: false, lockReason: 'Foydalanuvchi topilmadi' };
    const state = this.getUserHouseState(userId);
    const alreadyOwned = state.ownedItems.includes(item.id);
    const plan = this.getUserPlan(user);

    if (item.tierRestriction === 'MAX' && plan !== 'MAX') {
      return {
        eligible: false,
        alreadyOwned,
        tierLocked: true,
        prereqLocked: false,
        lockReason: 'Faqat MAX tarifi uchun ochiq',
      };
    }
    if (item.tierRestriction === 'PRO' && plan !== 'PRO' && plan !== 'MAX') {
      return {
        eligible: false,
        alreadyOwned,
        tierLocked: true,
        prereqLocked: false,
        lockReason: 'Faqat PRO yoki MAX tarifi uchun ochiq',
      };
    }

    const ownedCatSet = new Set<string>();
    for (const ownedId of state.ownedItems) {
      const found = this.houseCatalog.find((c) => c.id === ownedId);
      if (found) ownedCatSet.add(found.category);
    }
    for (const placed of state.placedItems) {
      const found = this.houseCatalog.find((c) => c.id === placed.itemId);
      if (found) ownedCatSet.add(found.category);
    }

    const prereqs =
      item.prerequisites && item.prerequisites.length > 0
        ? item.prerequisites
        : item.prerequisite
          ? [item.prerequisite]
          : [];

    for (const dep of prereqs) {
      let ok = true;
      if (dep === 'requires_foundation') ok = ownedCatSet.has('foundation');
      else if (dep === 'requires_wall') ok = ownedCatSet.has('walls');
      else if (dep === 'requires_roof') ok = ownedCatSet.has('roofs');
      else if (dep === 'requires_door_window') ok = ownedCatSet.has('doors') || ownedCatSet.has('windows');
      else if (dep === 'requires_yard') ok = ownedCatSet.has('yard');
      else ok = state.ownedItems.includes(dep);

      if (!ok) {
        return {
          eligible: false,
          alreadyOwned,
          tierLocked: false,
          prereqLocked: true,
          lockReason: item.dependencyLabel || formatDependencyLabel(item.prerequisite, prereqs, item.stageNumber || 1, this.houseCatalog),
        };
      }
    }

    return {
      eligible: !alreadyOwned,
      alreadyOwned,
      tierLocked: false,
      prereqLocked: false,
    };
  }

  getUserHouseState(userId: string): UserHouseState {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');

    if (!user.houseBuildingProgress) {
      user.houseBuildingProgress = {
        currentStage: 0,
        completedStages: [],
        isFinished: false,
      };
    }

    if (!user.houseState) {
      user.houseState = {
        ownedItems: [],
        placedItems: [],
        currentStage: user.houseBuildingProgress.currentStage || 0,
        completedStages: [...(user.houseBuildingProgress.completedStages || [])],
        isFinished: user.houseBuildingProgress.isFinished || false,
        lastUpdated: new Date().toISOString(),
      };

      // Graceful migration from earlier 6-stage progress if any
      const legacyStage = user.houseBuildingProgress.currentStage;
      if (legacyStage >= 1 && user.houseState.placedItems.length === 0) {
        if (legacyStage >= 1) {
          user.houseState.ownedItems.push('concrete_foundation');
          user.houseState.placedItems.push({
            instanceId: 'migrated_stage_1',
            itemId: 'concrete_foundation',
            cellX: 5,
            cellY: 5,
            rotation: 0,
            placedAt: new Date().toISOString(),
          });
        }
        if (legacyStage >= 2) {
          user.houseState.ownedItems.push('red_brick_wall');
          user.houseState.placedItems.push({
            instanceId: 'migrated_stage_2',
            itemId: 'red_brick_wall',
            cellX: 5,
            cellY: 5,
            rotation: 0,
            placedAt: new Date().toISOString(),
          });
        }
        if (legacyStage >= 3) {
          user.houseState.ownedItems.push('flat_roof');
          user.houseState.placedItems.push({
            instanceId: 'migrated_stage_3',
            itemId: 'flat_roof',
            cellX: 5,
            cellY: 5,
            rotation: 0,
            placedAt: new Date().toISOString(),
          });
        }
        if (legacyStage >= 4) {
          user.houseState.ownedItems.push('standard_door', 'standard_window');
          user.houseState.placedItems.push({
            instanceId: 'migrated_stage_4_door',
            itemId: 'standard_door',
            cellX: 5,
            cellY: 5,
            rotation: 0,
            placedAt: new Date().toISOString(),
          });
          user.houseState.placedItems.push({
            instanceId: 'migrated_stage_4_window',
            itemId: 'standard_window',
            cellX: 6,
            cellY: 5,
            rotation: 0,
            placedAt: new Date().toISOString(),
          });
        }
        if (legacyStage >= 5) {
          user.houseState.ownedItems.push('tree');
          user.houseState.placedItems.push({
            instanceId: 'migrated_stage_5',
            itemId: 'tree',
            cellX: 1,
            cellY: 1,
            rotation: 0,
            placedAt: new Date().toISOString(),
          });
        }
        if (legacyStage >= 6) {
          user.houseState.ownedItems.push('standard_car');
          user.houseState.placedItems.push({
            instanceId: 'migrated_stage_6',
            itemId: 'standard_car',
            cellX: 1,
            cellY: 6,
            rotation: 0,
            placedAt: new Date().toISOString(),
          });
        }
      }
    }

    return user.houseState;
  }

  recalculateHouseStages(userId: string): { currentStage: number; completedStages: number[]; isFinished: boolean } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');
    const state = this.getUserHouseState(userId);

    const placedItemCategories = new Set<string>();
    for (const p of state.placedItems) {
      const item = this.getHouseCatalogItem(p.itemId);
      if (item) {
        placedItemCategories.add(item.category);
      }
    }

    const hasFoundation = placedItemCategories.has('foundation');
    const hasWall = placedItemCategories.has('walls');
    const hasRoof = placedItemCategories.has('roofs');
    const hasDoor = placedItemCategories.has('doors');
    const hasWindow = placedItemCategories.has('windows');
    const hasYard = placedItemCategories.has('yard');
    const hasVehicleOrLantern =
      placedItemCategories.has('vehicles') ||
      state.placedItems.some((p) => p.itemId === 'street_lantern');

    const completed: number[] = [];
    if (hasFoundation) completed.push(1);
    if (hasWall) completed.push(2);
    if (hasRoof) completed.push(3);
    if (hasDoor && hasWindow) completed.push(4);
    if (hasYard) completed.push(5);
    if (hasVehicleOrLantern) completed.push(6);

    const currentStage = completed.length > 0 ? Math.max(...completed) : 0;
    const isFinished = completed.length >= 6;

    state.currentStage = currentStage;
    state.completedStages = completed;
    state.isFinished = isFinished;
    state.lastUpdated = new Date().toISOString();

    if (!user.houseBuildingProgress) {
      user.houseBuildingProgress = { currentStage, completedStages: completed, isFinished };
    } else {
      user.houseBuildingProgress.currentStage = currentStage;
      user.houseBuildingProgress.completedStages = completed;
      user.houseBuildingProgress.isFinished = isFinished;
    }

    if (isFinished && !user.unlockedAchievements.includes('ach_master_builder')) {
      user.unlockedAchievements.push('ach_master_builder');
    }

    return { currentStage, completedStages: completed, isFinished };
  }

  getHouseBuildingData(userId: string) {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');
    const state = this.getUserHouseState(userId);
    const stageInfo = this.recalculateHouseStages(userId);
    const userPlan = this.getUserPlan(user);

    const activeCatalog = this.getHouseCatalog(false)
      .filter((item) => item.isActive)
      .map((item) => {
        const dto = toHouseCatalogDto(item, this.houseCatalog);
        const eligibility = this.evaluateHouseItemEligibility(userId, item);
        const effectivePrice = this.computeEffectiveHousePrice(item);
        const isPlaced = state.placedItems.some((p) => p.itemId === item.id);
        return {
          ...dto,
          effectivePrice,
          isOwned: eligibility.alreadyOwned,
          isPlaced,
          isLocked: eligibility.tierLocked || eligibility.prereqLocked,
          tierLocked: eligibility.tierLocked,
          prereqLocked: eligibility.prereqLocked,
          lockReason: eligibility.lockReason || null,
        };
      });

    return {
      catalog: activeCatalog,
      roofColors: ROOF_COLORS,
      effectivePlan: userPlan,
      myState: {
        coins: user.coinBalance,
        xp: user.totalXP,
        effectivePlan: userPlan,
        owned: state.ownedItems,
        placed: state.placedItems,
        currentStage: stageInfo.currentStage,
        completedStages: stageInfo.completedStages,
        isFinished: stageInfo.isFinished,
        stages: [
          { stage: 1, title: 'Poydevor', completed: stageInfo.completedStages.includes(1) },
          { stage: 2, title: 'Uy devorlari', completed: stageInfo.completedStages.includes(2) },
          { stage: 3, title: 'Uy tomi', completed: stageInfo.completedStages.includes(3) },
          { stage: 4, title: 'Eshik va derazalar', completed: stageInfo.completedStages.includes(4) },
          { stage: 5, title: 'Hovli', completed: stageInfo.completedStages.includes(5) },
          { stage: 6, title: 'Jonlantirish', completed: stageInfo.completedStages.includes(6) },
        ],
      },
      currentStage: stageInfo.currentStage,
      completedStages: stageInfo.completedStages,
      isFinished: stageInfo.isFinished,
      userCoins: user.coinBalance,
      userXP: user.totalXP,
    };
  }

  buyHouseItem(userId: string, itemId: string) {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');
    const item = this.getHouseCatalogItem(itemId);
    if (!item || item.isDeleted) {
      return { success: false, error: 'Bunday buyum katalogda mavjud emas.' };
    }
    if (!item.isActive) {
      return { success: false, error: 'Ushbu buyum hozirda faol emas.' };
    }

    const state = this.getUserHouseState(userId);
    if (state.ownedItems.includes(itemId)) {
      return {
        success: false,
        code: 'ALREADY_OWNED',
        error: 'Siz bu buyumni allaqachon sotib olgansiz.',
      };
    }

    const effectivePrice = this.computeEffectiveHousePrice(item);
    if (user.coinBalance < effectivePrice) {
      return {
        success: false,
        code: 'INSUFFICIENT_COINS',
        error: `Tangalar yetarli emas! Sizda ${user.coinBalance} tanga bor, kerak: ${effectivePrice} tanga.`,
        neededCoins: effectivePrice,
        userCoins: user.coinBalance,
      };
    }

    const eligibility = this.evaluateHouseItemEligibility(userId, item);
    if (eligibility.tierLocked) {
      return {
        success: false,
        code: 'TIER_LOCKED',
        error: eligibility.lockReason || 'Ushbu buyum yuqori tarif (PRO/MAX) uchun mo‘ljallangan.',
      };
    }
    if (eligibility.prereqLocked) {
      return {
        success: false,
        code: 'PREREQUISITE_NOT_MET',
        error: eligibility.lockReason || 'Avvalgi bosqich buyumi hali sotib olinmagan.',
      };
    }

    // Atomic debit & XP award
    this.debitCoins(userId, effectivePrice, `Uy qurish do‘koni: ${item.name}`);
    if (item.xpReward > 0) {
      this.addXP(userId, item.xpReward);
    }

    state.ownedItems.push(itemId);
    state.lastUpdated = new Date().toISOString();

    // Update catalog soldCount atomically and persist
    const catIdx = this.houseCatalog.findIndex((c) => c.id === item.id);
    if (catIdx !== -1) {
      this.houseCatalog[catIdx].soldCount = (this.houseCatalog[catIdx].soldCount || 0) + 1;
      this.houseCatalog[catIdx].updatedAt = new Date().toISOString();
      void this.persistHouseItemToDb(this.houseCatalog[catIdx]);
    }

    this.persistUserToDatabase(user).catch(() => { });

    try {
      supportSocketManager.sendToUser(userId, {
        type: 'user_updated',
        data: { coinBalance: user.coinBalance, totalXP: user.totalXP, purchasedItemId: itemId },
      });
      this.broadcastHouseCatalogUpdated('item_purchased', itemId);
    } catch (_) {}

    return {
      success: true,
      item: toHouseCatalogDto(item, this.houseCatalog),
      ownedCount: state.ownedItems.filter((id) => id === itemId).length,
      coinsSpent: effectivePrice,
      xpEarned: item.xpReward,
      newCoinBalance: user.coinBalance,
      newTotalXP: user.totalXP,
      currentStage: state.currentStage,
      completedStages: state.completedStages,
    };
  }

  placeHouseItem(
    userId: string,
    itemId: string,
    cellX: number,
    cellY: number,
    rotation: number = 0,
    color?: string
  ) {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');
    const item = this.getHouseCatalogItem(itemId);
    if (!item) {
      return { success: false, error: 'Bunday buyum topilmadi.' };
    }

    const state = this.getUserHouseState(userId);
    const totalOwned = state.ownedItems.filter((id) => id === itemId).length;
    const totalPlaced = state.placedItems.filter((p) => p.itemId === itemId).length;

    if (totalPlaced >= totalOwned) {
      return {
        success: false,
        error: 'Sizda bu buyumning joylashtirilmagan nusxasi qolmadi. Avval do‘kondan sotib oling!',
      };
    }

    // Coordinate validation (12x12 grid)
    if (cellX < 0 || cellX >= 12 || cellY < 0 || cellY >= 12) {
      return { success: false, error: 'Katak chegaradan tashqarida (0–11 oraliqda bo‘lishi kerak).' };
    }

    // Dependency rules
    const hasFoundation = state.placedItems.some((p) => {
      const cat = this.getHouseCatalogItem(p.itemId)?.category;
      return cat === 'foundation';
    });
    const hasWall = state.placedItems.some((p) => {
      const cat = this.getHouseCatalogItem(p.itemId)?.category;
      return cat === 'walls';
    });

    if (item.category === 'walls' && !hasFoundation) {
      return {
        success: false,
        error: 'Avval poydevor quring! Devor faqat poydevor ustiga quriladi.',
      };
    }

    if ((item.category === 'roofs' || item.category === 'doors' || item.category === 'windows' || item.id === 'second_floor') && !hasWall) {
      return {
        success: false,
        error: 'Avval devor quring! Tom, eshik va derazalar devorga o‘rnatiladi.',
      };
    }

    const isInsideHouse = cellX >= 3 && cellX <= 8 && cellY >= 3 && cellY <= 8;

    if (item.category === 'vehicles' && isInsideHouse) {
      return {
        success: false,
        error: 'Mashina faqat hovli yo‘lagiga yoki darvoza oldiga joylashtiriladi.',
      };
    }

    if (item.category === 'foundation' && !isInsideHouse) {
      return {
        success: false,
        error: 'Poydevor faqat markaziy uy maydoniga (3–8 kataklar oralig‘iga) qo‘yiladi.',
      };
    }

    const instanceId = `placed_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const newPlacedItem: PlacedHouseItem = {
      instanceId,
      itemId,
      cellX,
      cellY,
      rotation: [0, 90, 180, 270].includes(rotation) ? rotation : 0,
      color: color || item.defaultColor,
      placedAt: new Date().toISOString(),
    };

    state.placedItems.push(newPlacedItem);
    const stageInfo = this.recalculateHouseStages(userId);

    this.persistUserToDatabase(user).catch(() => { });

    return {
      success: true,
      placedItem: newPlacedItem,
      totalPlaced: state.placedItems.length,
      currentStage: stageInfo.currentStage,
      completedStages: stageInfo.completedStages,
      isFinished: stageInfo.isFinished,
    };
  }

  moveHouseItem(userId: string, instanceId: string, newCellX: number, newCellY: number) {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');
    const state = this.getUserHouseState(userId);
    const itemIdx = state.placedItems.findIndex((p) => p.instanceId === instanceId);
    if (itemIdx === -1) {
      return { success: false, error: 'Joylashtirilgan buyum topilmadi.' };
    }

    if (newCellX < 0 || newCellX >= 12 || newCellY < 0 || newCellY >= 12) {
      return { success: false, error: 'Yangi katak chegaradan tashqarida.' };
    }

    state.placedItems[itemIdx].cellX = newCellX;
    state.placedItems[itemIdx].cellY = newCellY;
    state.lastUpdated = new Date().toISOString();

    this.persistUserToDatabase(user).catch(() => { });
    return { success: true, item: state.placedItems[itemIdx] };
  }

  rotateHouseItem(userId: string, instanceId: string, rotation?: number) {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');
    const state = this.getUserHouseState(userId);
    const itemIdx = state.placedItems.findIndex((p) => p.instanceId === instanceId);
    if (itemIdx === -1) {
      return { success: false, error: 'Joylashtirilgan buyum topilmadi.' };
    }

    const currentRot = state.placedItems[itemIdx].rotation || 0;
    const nextRot = rotation !== undefined ? rotation : (currentRot + 90) % 360;
    state.placedItems[itemIdx].rotation = nextRot;
    state.lastUpdated = new Date().toISOString();

    this.persistUserToDatabase(user).catch(() => { });
    return { success: true, item: state.placedItems[itemIdx], rotation: nextRot };
  }

  sellHouseItem(userId: string, instanceIdOrItemId: string) {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');
    const state = this.getUserHouseState(userId);

    const placedIdx = state.placedItems.findIndex((p) => p.instanceId === instanceIdOrItemId);
    let itemIdToSell = '';

    if (placedIdx !== -1) {
      itemIdToSell = state.placedItems[placedIdx].itemId;
      state.placedItems.splice(placedIdx, 1);
    } else {
      itemIdToSell = instanceIdOrItemId;
    }

    const ownedIdx = state.ownedItems.indexOf(itemIdToSell);
    if (ownedIdx === -1) {
      return { success: false, error: 'Sizda bu buyum mavjud emas.' };
    }
    state.ownedItems.splice(ownedIdx, 1);

    const catalogItem = this.getHouseCatalogItem(itemIdToSell);
    const refundCoins = catalogItem ? Math.floor(catalogItem.price * 0.5) : 1;

    this.creditCoins(userId, refundCoins, `Uy qurish: ${catalogItem?.name || 'buyum'} sotildi (50% qaytim)`);
    const stageInfo = this.recalculateHouseStages(userId);

    this.persistUserToDatabase(user).catch(() => { });

    return {
      success: true,
      soldItemId: itemIdToSell,
      refundCoins,
      newCoinBalance: user.coinBalance,
      currentStage: stageInfo.currentStage,
      completedStages: stageInfo.completedStages,
      isFinished: stageInfo.isFinished,
    };
  }

  // --- Subscriptions ---
  cancelSubscription(userId: string): {
    status: SubscriptionStatus;
    previousPlan: 'FREE' | 'PRO' | 'MAX';
    plan: 'FREE';
    cancelledAt: string;
    message: string;
  } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');

    const previousPlan = this.getUserPlan(user);
    const nowIso = new Date().toISOString();

    user.plan = 'FREE';
    user.planExpiresAt = undefined;
    user.subscription = {
      ...(user.subscription || {
        status: 'PRO_EXPIRED',
        trialStartedAt: user.createdAt || nowIso,
        trialExpiresAt: nowIso,
      }),
      status: 'PRO_EXPIRED',
      proStartedAt: undefined,
      proExpiresAt: undefined,
    };

    this.markUserActiveTariffsInactive(user.id, 'CANCELED');
    this.persistUserToDatabase(user).catch(() => { });

    return {
      status: user.subscription.status,
      previousPlan,
      plan: 'FREE',
      cancelledAt: nowIso,
      message: 'Obuna bekor qilindi va foydalanuvchi Free tarifiga o‘tkazildi.',
    };
  }

  // --- AI Conversations & Messages (Persistent History) ---
  private conversations: Map<string, AIConversationItem> = new Map();
  private conversationMessages: Map<string, AIMessageItem[]> = new Map();

  listConversations(userId: string): AIConversationItem[] {
    const list: AIConversationItem[] = [];
    for (const conv of this.conversations.values()) {
      if (conv.userId === userId) {
        list.push(conv);
      }
    }
    // Sort by most recently updated
    return list.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }

  getConversation(userId: string, conversationId: string): { conversation: AIConversationItem; messages: AIMessageItem[] } | null {
    const conv = this.conversations.get(conversationId);
    if (!conv || conv.userId !== userId) return null;
    const msgs = this.conversationMessages.get(conversationId) || [];
    return { conversation: conv, messages: msgs };
  }

  createConversation(userId: string, title?: string): AIConversationItem {
    const id = `conv_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();
    const item: AIConversationItem = {
      id,
      userId,
      title: title || 'Yangi suhbat',
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
      preview: 'Suhbat hali boshlanmagan',
    };
    this.conversations.set(id, item);
    this.conversationMessages.set(id, []);
    if (isDatabaseHealthy()) {
      prisma.aIConversation
        .create({ data: { id: item.id, userId: item.userId, title: item.title } })
        .catch(() => {});
    }
    return item;
  }

  renameConversation(userId: string, conversationId: string, newTitle: string): AIConversationItem | null {
    const conv = this.conversations.get(conversationId);
    if (!conv || conv.userId !== userId) return null;
    conv.title = newTitle.trim();
    conv.updatedAt = new Date().toISOString();
    if (isDatabaseHealthy()) {
      prisma.aIConversation
        .updateMany({ where: { id: conversationId, userId }, data: { title: conv.title } })
        .catch(() => {});
    }
    return conv;
  }

  deleteConversation(userId: string, conversationId: string): boolean {
    const conv = this.conversations.get(conversationId);
    if (!conv || conv.userId !== userId) return false;
    this.conversations.delete(conversationId);
    this.conversationMessages.delete(conversationId);
    if (isDatabaseHealthy()) {
      prisma.aIConversation.deleteMany({ where: { id: conversationId, userId } }).catch(() => {});
    }
    return true;
  }

  deleteConversationsBatch(
    userId: string,
    ids: string[]
  ): {
    deletedCount: number;
    deletedIds: string[];
    snapshot: Array<{ conversation: AIConversationItem; messages: AIMessageItem[] }>;
  } {
    const deletedIds: string[] = [];
    const snapshot: Array<{ conversation: AIConversationItem; messages: AIMessageItem[] }> = [];
    const uniqueIds = Array.from(new Set(ids));

    for (const cid of uniqueIds) {
      const conv = this.conversations.get(cid);
      if (!conv || conv.userId !== userId) continue;
      const msgs = this.conversationMessages.get(cid) || [];
      snapshot.push({ conversation: { ...conv }, messages: [...msgs] });
      this.conversations.delete(cid);
      this.conversationMessages.delete(cid);
      deletedIds.push(cid);
    }

    if (deletedIds.length > 0 && isDatabaseHealthy()) {
      prisma.aIConversation
        .deleteMany({ where: { id: { in: deletedIds }, userId } })
        .catch(() => {});
    }

    return {
      deletedCount: deletedIds.length,
      deletedIds,
      snapshot,
    };
  }

  restoreConversations(
    userId: string,
    snapshot: Array<{ conversation: AIConversationItem; messages: AIMessageItem[] }>
  ): number {
    let restoredCount = 0;
    for (const entry of snapshot) {
      if (!entry?.conversation || entry.conversation.userId !== userId) continue;
      const conv = entry.conversation;
      const msgs = Array.isArray(entry.messages) ? entry.messages : [];
      this.conversations.set(conv.id, conv);
      this.conversationMessages.set(conv.id, msgs);
      restoredCount++;
      if (isDatabaseHealthy()) {
        prisma.aIConversation
          .upsert({
            where: { id: conv.id },
            update: { title: conv.title },
            create: { id: conv.id, userId: conv.userId, title: conv.title },
          })
          .catch(() => {});
        for (const m of msgs) {
          prisma.aIMessage
            .upsert({
              where: { id: m.id },
              update: {},
              create: {
                id: m.id,
                userId: m.userId,
                conversationId: conv.id,
                role: m.role,
                text: m.text,
                formulaLatex: m.formulaLatex ?? null,
                step: m.step ?? null,
              },
            })
            .catch(() => {});
        }
      }
    }
    return restoredCount;
  }

  saveAIMessage(
    userId: string,
    conversationId: string,
    role: 'user' | 'assistant',
    text: string,
    options?: {
      formulaLatex?: string | null;
      step?: number;
      finalAnswer?: string;
      suggestedActions?: string[];
      inputType?: 'TEXT' | 'IMAGE' | 'VOICE';
      fileName?: string;
      mimeType?: string;
      sizeBytes?: number;
      transcribedText?: string;
    }
  ): AIMessageItem {
    let conv = this.conversations.get(conversationId);
    if (!conv || conv.userId !== userId) {
      conv = this.createConversation(userId, text.length > 30 ? `${text.substring(0, 30)}...` : text);
      conversationId = conv.id;
    }

    const id = `msg_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();
    const msg: AIMessageItem = {
      id,
      userId,
      conversationId,
      role,
      text,
      formulaLatex: options?.formulaLatex,
      step: options?.step,
      finalAnswer: options?.finalAnswer,
      suggestedActions: options?.suggestedActions,
      inputType: options?.inputType || 'TEXT',
      fileName: options?.fileName,
      mimeType: options?.mimeType,
      sizeBytes: options?.sizeBytes,
      transcribedText: options?.transcribedText,
      createdAt: now,
    };

    const list = this.conversationMessages.get(conversationId) || [];
    list.push(msg);
    this.conversationMessages.set(conversationId, list);

    conv.updatedAt = now;
    conv.messageCount = list.length;
    conv.preview = text.length > 60 ? `${text.substring(0, 60)}...` : text;

    // Automatically update title if it was default
    if (conv.title === 'Yangi suhbat' && role === 'user') {
      conv.title = text.length > 30 ? `${text.substring(0, 30)}...` : text;
    }

    if (isDatabaseHealthy()) {
      prisma.aIConversation
        .upsert({
          where: { id: conv.id },
          update: { title: conv.title, updatedAt: new Date(now) },
          create: { id: conv.id, userId, title: conv.title },
        })
        .then(() =>
          prisma.aIMessage.create({
            data: {
              id: msg.id,
              userId,
              conversationId,
              role,
              text,
              formulaLatex: msg.formulaLatex ?? null,
              step: msg.step ?? null,
            },
          })
        )
        .catch(() => {});
    }

    return msg;
  }

  // --- Unrecognized AI Questions Store ---
  private unrecognizedQueries: Array<{ id: string; userId?: string; query: string; createdAt: string }> = [];

  logUnrecognizedQuery(query: string, userId?: string): void {
    const clean = query.trim();
    if (!clean) return;
    this.unrecognizedQueries.push({
      id: `unrec_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      userId,
      query: clean,
      createdAt: new Date().toISOString(),
    });
  }

  getUnrecognizedQueries(): Array<{ id: string; userId?: string; query: string; createdAt: string }> {
    return [...this.unrecognizedQueries];
  }

  // --- 3D Car Game & Drift Mode Store ---
  private userCars: Map<string, UserGameCarItem[]> = new Map();
  private driftScores: GameDriftScoreItem[] = [];

  getGameCars(userId: string): Array<GameCarModel & { isUnlocked: boolean; isOwned: boolean; selectedColor: string; selectedWheels: string; condition: number; timesDriven: number }> {
    let cars = this.userCars.get(userId);
    if (!cars) {
      const defaultCar = initialGameCars[0];
      cars = [
        {
          id: `car_${Date.now()}_default`,
          userId,
          carKey: defaultCar.key,
          isUnlocked: true,
          selectedColor: defaultCar.defaultColor,
          selectedWheels: defaultCar.defaultWheels,
          condition: 100,
          timesDriven: 0,
          unlockedAt: new Date().toISOString(),
        },
      ];
      this.userCars.set(userId, cars);
    }

    return initialGameCars.map((car) => {
      const owned = cars?.find((c) => c.carKey === car.key && c.isUnlocked);
      return {
        ...car,
        isUnlocked: Boolean(owned?.isUnlocked),
        isOwned: Boolean(owned?.isUnlocked),
        selectedColor: owned?.selectedColor || car.defaultColor,
        selectedWheels: owned?.selectedWheels || car.defaultWheels,
        condition: owned ? owned.condition : 100,
        timesDriven: owned ? owned.timesDriven : 0,
      };
    });
  }

  buyGameCar(userId: string, carKey: string): { success: boolean; car: GameCarModel; newCoinBalance: number } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');

    const carDef = initialGameCars.find((c) => c.key === carKey);
    if (!carDef) throw new Error('Mashina modeli topilmadi');

    let cars = this.userCars.get(userId) || [];
    const alreadyOwned = cars.find((c) => c.carKey === carKey && c.isUnlocked);
    if (alreadyOwned) {
      throw new Error('Siz bu mashinani allaqachon sotib olgansiz');
    }

    if (user.coinBalance < carDef.priceCoins) {
      throw new Error(`Mashinani sotib olish uchun tangalar yetarli emas (kerak: ${carDef.priceCoins}, sizda: ${user.coinBalance})`);
    }

    if (carDef.priceCoins > 0) {
      this.debitCoins(userId, carDef.priceCoins, `${carDef.name} mashinasini sotib olish`);
    }

    const newCarItem: UserGameCarItem = {
      id: `car_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      userId,
      carKey: carDef.key,
      isUnlocked: true,
      selectedColor: carDef.defaultColor,
      selectedWheels: carDef.defaultWheels,
      condition: 100,
      timesDriven: 0,
      unlockedAt: new Date().toISOString(),
    };

    cars.push(newCarItem);
    this.userCars.set(userId, cars);

    return {
      success: true,
      car: carDef,
      newCoinBalance: user.coinBalance,
    };
  }

  customizeGameCar(userId: string, carKey: string, color?: string, wheels?: string): { success: boolean; carKey: string; selectedColor: string; selectedWheels: string } {
    const cars = this.userCars.get(userId) || [];
    const carItem = cars.find((c) => c.carKey === carKey && c.isUnlocked);
    if (!carItem) {
      throw new Error('Avval ushbu mashinani ochishingiz yoki sotib olishingiz kerak');
    }

    if (color) carItem.selectedColor = color;
    if (wheels) carItem.selectedWheels = wheels;

    return {
      success: true,
      carKey,
      selectedColor: carItem.selectedColor,
      selectedWheels: carItem.selectedWheels,
    };
  }

  repairGameCar(userId: string, carKey: string): { success: boolean; condition: number; coinsDeducted: number; newCoinBalance: number } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');

    const cars = this.userCars.get(userId) || [];
    const carItem = cars.find((c) => c.carKey === carKey && c.isUnlocked);
    if (!carItem) {
      throw new Error('Mashina topilmadi');
    }

    if (carItem.condition >= 100) {
      return {
        success: true,
        condition: 100,
        coinsDeducted: 0,
        newCoinBalance: user.coinBalance,
      };
    }

    const damagePercent = 100 - carItem.condition;
    const repairCost = Math.ceil(damagePercent * 0.3);

    if (repairCost > 0 && user.coinBalance < repairCost) {
      throw new Error(`Mashinani ta’mirlash uchun tangalar yetarli emas (kerak: ${repairCost})`);
    }

    if (repairCost > 0) {
      this.debitCoins(userId, repairCost, 'Mashinani garajda ta’mirlash');
    }

    carItem.condition = 100;

    return {
      success: true,
      condition: 100,
      coinsDeducted: repairCost,
      newCoinBalance: user.coinBalance,
    };
  }

  saveDriftScore(
    userId: string,
    carKey: string,
    score: number,
    maxCombo: number
  ): {
    score: number;
    maxCombo: number;
    coinsAwarded: number;
    xpAwarded: number;
    newCoinBalance: number;
    newTotalXP: number;
  } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('Foydalanuvchi topilmadi');

    const coinsAwarded = Math.min(50, Math.floor(score / 400));
    const xpAwarded = Math.min(150, Math.floor(score / 150));

    if (coinsAwarded > 0) {
      this.creditCoins(userId, coinsAwarded, `MathCity Drift rekordi: ${score} ball (x${maxCombo} combo)`);
    }
    if (xpAwarded > 0) {
      this.addXP(userId, xpAwarded);
    }

    const entry: GameDriftScoreItem = {
      id: `drift_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      userId,
      carKey,
      score,
      maxCombo,
      coinsAwarded,
      xpAwarded,
      createdAt: new Date().toISOString(),
      user: {
        id: user.id,
        fullName: user.displayName || user.username || 'Foydalanuvchi',
        avatarUrl: user.avatarUrl,
      },
    };

    this.driftScores.push(entry);

    const cars = this.userCars.get(userId) || [];
    const carItem = cars.find((c) => c.carKey === carKey);
    if (carItem) {
      carItem.timesDriven = (carItem.timesDriven || 0) + 1;
      carItem.lastDrivenAt = new Date().toISOString();
    }

    return {
      score,
      maxCombo,
      coinsAwarded,
      xpAwarded,
      newCoinBalance: user.coinBalance,
      newTotalXP: user.totalXP,
    };
  }

  getDriftLeaderboard(limit: number = 20): GameDriftScoreItem[] {
    return [...this.driftScores]
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }
}

export interface UserGameCarItem {
  id: string;
  userId: string;
  carKey: string;
  isUnlocked: boolean;
  selectedColor: string;
  selectedWheels: string;
  condition: number;
  timesDriven: number;
  unlockedAt: string;
  lastDrivenAt?: string;
  car?: GameCarModel;
}

export interface GameDriftScoreItem {
  id: string;
  userId: string;
  carKey: string;
  score: number;
  maxCombo: number;
  coinsAwarded: number;
  xpAwarded: number;
  createdAt: string;
  user?: {
    id: string;
    fullName: string;
    avatarUrl?: string;
  };
}

export interface AIConversationItem {
  id: string;
  userId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  preview?: string;
  messageCount: number;
}

export interface AIMessageItem {
  id: string;
  userId: string;
  conversationId: string;
  role: 'user' | 'assistant';
  text: string;
  formulaLatex?: string | null;
  step?: number;
  finalAnswer?: string;
  suggestedActions?: string[];
  inputType?: 'TEXT' | 'IMAGE' | 'VOICE';
  fileName?: string;
  mimeType?: string;
  sizeBytes?: number;
  transcribedText?: string;
  createdAt: string;
}

export const repository = new DataRepository();

export function logUnrecognizedQuery(query: string, userId?: string): void {
  repository.logUnrecognizedQuery(query, userId);
}

export function getUnrecognizedQueries(): Array<{ id: string; userId?: string; query: string; createdAt: string }> {
  return repository.getUnrecognizedQueries();
}

