import { repository, SupportMessageModel, UserAccount } from '../../utils/repository.js';
import { smsService } from '../sms/sms.service.js';
import { supportSocketManager } from './support.socket.js';

export const SUPPORT_SMS_ALERT_TEXT =
  'MathCity AI: sizga yangi xabar keldi. Ilovani oching.';
export const SUPPORT_SMS_COOLDOWN_MS = 30 * 60 * 1000; // 30 minutes
export const SUPPORT_SMS_UNREAD_DELAY_MS = 2 * 60 * 1000; // 2 minutes

const lastSupportSmsSentAt = new Map<string, number>();
const pendingUnreadTimers = new Map<string, NodeJS.Timeout>();

function hasValidPhone(phone?: string): phone is string {
  if (!phone) return false;
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 9;
}

export function resetSupportSmsCooldowns(): void {
  lastSupportSmsSentAt.clear();
  for (const timer of pendingUnreadTimers.values()) {
    clearTimeout(timer);
  }
  pendingUnreadTimers.clear();
}

export function cancelSupportSmsTimersForUser(userId: string): void {
  const timer = pendingUnreadTimers.get(userId);
  if (timer) {
    clearTimeout(timer);
    pendingUnreadTimers.delete(userId);
  }
}

export async function sendSupportAlertSmsIfEligible(
  user: UserAccount,
  nowMs: number = Date.now()
): Promise<{ sent: boolean; reason?: string }> {
  if (!hasValidPhone(user.phone)) {
    return { sent: false, reason: 'no_phone' };
  }

  const lastSent = lastSupportSmsSentAt.get(user.id) || 0;
  if (nowMs - lastSent < SUPPORT_SMS_COOLDOWN_MS) {
    return { sent: false, reason: 'cooldown_30m' };
  }

  try {
    const res = await smsService.sendSms(user.id, user.phone, SUPPORT_SMS_ALERT_TEXT);
    if (res.success) {
      lastSupportSmsSentAt.set(user.id, nowMs);
      return { sent: true };
    }
    return { sent: false, reason: res.error || 'sms_failed' };
  } catch (err: any) {
    console.warn(`[Support SMS] Yuborishda xatolik (userId=${user.id}):`, err?.message);
    return { sent: false, reason: 'exception' };
  }
}

/**
 * Triggers SMS notification when an admin replies to a specific user:
 * - Immediate if user is offline on WebSocket (/ws)
 * - Delayed 2 minutes if online; fires only if message remains unread
 * - Never sends more than 1 SMS per 30 minutes per user
 * - Only notifies `user.id` and never interferes with chat message delivery
 */
export async function notifyUserOnAdminSupportMessage(
  user: UserAccount,
  msg: SupportMessageModel,
  options?: {
    unreadDelayMs?: number;
    nowMs?: number;
  }
): Promise<{ immediateSent: boolean; scheduled: boolean; reason?: string }> {
  if (!hasValidPhone(user.phone)) {
    return { immediateSent: false, scheduled: false, reason: 'no_phone' };
  }

  const nowMs = options?.nowMs ?? Date.now();
  const isOnline = supportSocketManager.isUserOnline(user.id);

  if (!isOnline) {
    const res = await sendSupportAlertSmsIfEligible(user, nowMs);
    return { immediateSent: res.sent, scheduled: false, reason: res.reason };
  }

  // User is currently online -> schedule 2-minute check if message stays unread
  const prevTimer = pendingUnreadTimers.get(user.id);
  if (prevTimer) {
    clearTimeout(prevTimer);
  }

  const delayMs = options?.unreadDelayMs ?? SUPPORT_SMS_UNREAD_DELAY_MS;
  const timer = setTimeout(async () => {
    pendingUnreadTimers.delete(user.id);
    try {
      const latest = await repository.getSupportMessageById(msg.id);
      if (!latest || latest.status === 'READ') {
        return;
      }
      const freshUser = await repository.ensureUserLoaded(user.id);
      if (freshUser) {
        const triggerMs =
          options?.nowMs !== undefined ? options.nowMs + delayMs : Date.now();
        await sendSupportAlertSmsIfEligible(freshUser, triggerMs);
      }
    } catch (err: any) {
      console.warn('[Support SMS] Delayed check error:', err?.message);
    }
  }, delayMs);
  timer.unref?.();
  pendingUnreadTimers.set(user.id, timer);

  return { immediateSent: false, scheduled: true };
}
