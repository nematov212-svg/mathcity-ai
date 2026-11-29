import cron from 'node-cron';
import { repository } from '../../utils/repository.js';
import { smsService } from '../sms/sms.service.js';

// Tracks the timestamp of the last sent SMS per user to ensure >= 5 hour spacing
const userLastSmsSentTime = new Map<string, number>();

/**
 * Check whether Tashkent current time is within quiet hours (23:00 - 08:00 UTC+5)
 */
export function isTashkentQuietHours(nowMs: number = Date.now()): boolean {
  const tashkentOffsetMs = 5 * 60 * 60 * 1000;
  const tashkentDate = new Date(nowMs + tashkentOffsetMs);
  const hour = tashkentDate.getUTCHours();
  // 23, 0, 1, 2, 3, 4, 5, 6, 7
  return hour >= 23 || hour < 8;
}

/**
 * Executes a single scan of all users and sends due reminder SMS messages.
 * Returns the count of SMS messages dispatched.
 */
export async function runSmsReminderCheck(nowMs: number = Date.now()): Promise<number> {
  // Rule: Do NOT send SMS during quiet hours (23:00 - 08:00 Tashkent time)
  if (isTashkentQuietHours(nowMs)) {
    return 0;
  }

  const allUsers = repository.getAllUsers();
  let dispatchedCount = 0;

  const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;

  for (const user of allUsers) {
    // 1. User must have reminder toggle enabled
    if (!user.reminderSmsEnabled) {
      continue;
    }

    // 2. User must have a valid phone number
    if (!user.phone || user.phone.trim().length < 9) {
      continue;
    }

    // 3. User inactivity check: if user was active within last 5 hours, reset and suppress SMS
    const lastActiveMs = user.lastActiveAt
      ? new Date(user.lastActiveAt).getTime()
      : (user.createdAt ? new Date(user.createdAt).getTime() : nowMs);

    const inactiveDurationMs = nowMs - lastActiveMs;
    if (inactiveDurationMs < FIVE_HOURS_MS) {
      // User was active in the app within 5 hours, no SMS needed!
      continue;
    }

    // 4. Rate-limit check: do not send more than once every 5 hours
    const lastSentMs = userLastSmsSentTime.get(user.id) || 0;
    if (nowMs - lastSentMs < FIVE_HOURS_MS) {
      continue;
    }

    // 5. Send reminder SMS
    const firstName = user.displayName?.split(' ')[0] || 'O‘quvchi';
    const message = `MathCity AI: Salom, ${firstName}! Bugungi mashg‘ulotlaringiz sizni kutmoqda. Bilimingizni oshiring va yangi coinlarni qo‘lga kiriting! 🌟`;

    try {
      const result = await smsService.sendSms(user.id, user.phone, message);
      if (result.success) {
        userLastSmsSentTime.set(user.id, nowMs);
        dispatchedCount++;
      }
    } catch (err: any) {
      console.warn(`[SMS Scheduler] Error sending reminder to user ${user.id}: ${err.message}`);
    }
  }

  return dispatchedCount;
}

/**
 * Initializes the background reminder cron scheduler (runs every 15 minutes)
 */
export function initSmsReminderScheduler(): any {
  // Every 15 minutes
  const task = cron.schedule('*/15 * * * *', async () => {
    try {
      const sent = await runSmsReminderCheck();
      if (sent > 0) {
        console.log(`⏰ [SMS Scheduler] ${sent} ta foydalanuvchiga eslatma SMS yuborildi.`);
      }
    } catch (err: any) {
      console.error('[SMS Scheduler] Execution error:', err?.message);
    }
  });

  console.log('⏰ [SMS Scheduler] Kunlik eslatma scheduler faollashtirildi (har 15 daqiqada tekshiruv, 5 soatlik oraliq, 23:00–08:00 jimjitlik).');
  return task;
}
