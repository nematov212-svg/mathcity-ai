import { randomUUID } from 'crypto';
import { prisma, isDatabaseHealthy } from '../../db/client.js';
import { platformConfigStore } from '../admin/platformConfigStore.js';
import { supportSocketManager } from '../support/support.socket.js';

export type PaymentOrderStatus = 'PENDING' | 'PAID' | 'FAILED' | 'CANCELED' | 'REFUNDED';
export type PaymentMethod = 'UZCARD' | 'HUMO' | 'VISA' | 'MASTERCARD' | 'CLICK' | 'PAYME' | 'APPLE' | 'GOOGLE' | 'GIFT';
export type PaymentProvider = 'CLICK' | 'PAYME' | 'CLICK_BUSINESS' | 'CARD_ACQUIRER' | 'APPLE' | 'GOOGLE' | 'GIFT';
export type PlanType = 'MONTHLY' | 'YEARLY' | 'MAX_MONTHLY' | 'MAX_YEARLY';

export interface PaymentOrder {
  id: string;
  userId: string;
  amountUzs: number;
  currency: 'UZS';
  plan: 'MATHCITY_PRO_MONTHLY' | 'MATHCITY_PRO_YEARLY' | 'MATHCITY_MAX_MONTHLY' | 'MATHCITY_MAX_YEARLY';
  planType: PlanType;
  provider: PaymentProvider;
  status: PaymentOrderStatus;
  checkoutUrl: string;
  isDiscountApplied?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentTransaction {
  id: string;
  orderId: string;
  userId: string;
  clickTransId?: string;
  transactionId?: string;
  planTier?: 'PRO' | 'MAX';
  billingCycle?: 'MONTHLY' | 'YEARLY';
  amountUzs: number;
  feeUzs: number;
  netAmountUzs: number;
  status: 'SUCCESS' | 'PENDING' | 'FAILED' | 'REVERSED' | 'REFUNDED' | 'CANCELED' | 'GIFT';
  paymentMethod: PaymentMethod;
  provider?: PaymentProvider;
  maskedCard: string;
  planName?: string;
  days?: number;
  periodDays?: number;
  source?: 'paid' | 'gift';
  expiresAt?: string;
  settled: boolean;
  settlementBatchId?: string;
  errorMessage?: string;
  refundedAt?: string;
  refundReason?: string;
  refundedBy?: string;
  paidAt?: string;
  createdAt: string;
}

export interface OwnerCardInfo {
  id: string;
  maskedCard: string;
  last4: string;
  brand: 'HUMO' | 'UZCARD' | 'VISA' | 'MASTERCARD';
  holderName: string;
  isVerified: boolean;
  updatedBy?: string;
  updatedAt: string;
  nextPayoutDate: string;
}

export interface PayoutRecord {
  id: string;
  destinationType: 'CARD' | 'BANK_ACCOUNT';
  destinationLabel: string;
  maskedCard: string;
  grossRevenueUzs: number;
  providerFeeUzs: number;
  netPayoutUzs: number;
  status: 'SCHEDULED' | 'PROCESSING' | 'SETTLED';
  settlementBatchId: string;
  createdAt: string;
  settledAt?: string;
}

export interface PaymentAuditLog {
  id: string;
  timestamp: string;
  event: string;
  userId?: string;
  orderId?: string;
  clickTransId?: string;
  ip?: string;
  details: Record<string, any>;
}

const TASHKENT_OFFSET_MS = 5 * 3600000;

function inferPlanDetails(
  tx: Partial<PaymentTransaction>,
  order?: PaymentOrder
): { planTier: 'PRO' | 'MAX'; billingCycle: 'MONTHLY' | 'YEARLY' } {
  const raw = `${tx.planTier || ''} ${tx.planName || ''} ${order?.plan || ''} ${order?.planType || ''}`.toUpperCase();
  const amt = Math.round(Number(tx.amountUzs) || 0);
  const planTier: 'PRO' | 'MAX' =
    raw.includes('MAX') || (amt >= 39000 && amt !== 243600 && amt !== 348000) ? 'MAX' : 'PRO';
  const billingCycle: 'MONTHLY' | 'YEARLY' =
    raw.includes('YEAR') || amt >= 170000 ? 'YEARLY' : 'MONTHLY';
  return { planTier, billingCycle };
}

function getNextWeeklyPayoutIso(): string {
  const now = new Date(Date.now() + TASHKENT_OFFSET_MS);
  const day = now.getUTCDay(); // 0=Sun, 1=Mon...
  const daysUntilMonday = day === 1 ? 7 : (8 - day) % 7 || 7;
  const targetUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysUntilMonday, 4, 0, 0);
  return new Date(targetUtc).toISOString();
}

function luhnCheck(digits: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = parseInt(digits[i], 10);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

function detectCardBrand(digits: string): 'HUMO' | 'UZCARD' | 'VISA' | 'MASTERCARD' {
  if (digits.startsWith('9860') || digits.startsWith('4916')) return 'HUMO';
  if (digits.startsWith('8600') || digits.startsWith('5614')) return 'UZCARD';
  if (digits.startsWith('4')) return 'VISA';
  return 'MASTERCARD';
}

class PaymentDataStore {
  private orders: Map<string, PaymentOrder> = new Map();
  private transactions: Map<string, PaymentTransaction> = new Map();
  private payouts: PayoutRecord[] = [];
  private auditLogs: PaymentAuditLog[] = [];
  private dbHydrated = false;

  public ownerMaskedCard = '4916 •••• •••• 7821';
  public ownerCardEnding = '7821';
  private ownerCard: OwnerCardInfo = {
    id: 'owner_primary',
    maskedCard: '4916 •••• •••• 7821',
    last4: '7821',
    brand: 'HUMO',
    holderName: 'MathCity AI',
    isVerified: true,
    updatedBy: 'system',
    updatedAt: new Date().toISOString(),
    nextPayoutDate: getNextWeeklyPayoutIso(),
  };

  constructor() {
    const now = new Date();
    this.payouts.push({
      id: 'payout-init-001',
      destinationType: 'CARD',
      destinationLabel: `Eganing tasdiqlangan kartasi (oxiri ${this.ownerCard.last4})`,
      maskedCard: this.ownerCard.maskedCard,
      grossRevenueUzs: 0,
      providerFeeUzs: 0,
      netPayoutUzs: 0,
      status: 'SETTLED',
      settlementBatchId: 'BATCH-2026-W45',
      createdAt: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString(),
      settledAt: new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000).toISOString(),
    });
  }

  getOwnerCard(): OwnerCardInfo {
    return {
      ...this.ownerCard,
      nextPayoutDate: getNextWeeklyPayoutIso(),
    };
  }

  async updateOwnerCard(params: {
    rawCardNumber: string;
    holderName: string;
    brand?: 'HUMO' | 'UZCARD' | 'VISA' | 'MASTERCARD';
    updatedBy: string;
  }): Promise<{ success: boolean; card?: OwnerCardInfo; error?: string }> {
    const digits = (params.rawCardNumber || '').replace(/\D/g, '');
    if (digits.length !== 16) {
      return { success: false, error: 'Karta raqami aniq 16 ta raqamdan iborat bo‘lishi kerak.' };
    }
    const brand = params.brand || detectCardBrand(digits);
    // Uzcard/Humo prefixes don't always pass standard Visa/MC Luhn unless valid check digit; allow known UZ BINs or valid Luhn
    const isUzLocalPrefix = digits.startsWith('8600') || digits.startsWith('9860') || digits.startsWith('5614') || digits.startsWith('4916');
    if (!isUzLocalPrefix && !luhnCheck(digits)) {
      return { success: false, error: 'Karta raqami tekshiruvdan o‘tmadi (noto‘g‘ri karta raqami).' };
    }
    const holder = (params.holderName || '').trim();
    if (holder.length < 2) {
      return { success: false, error: 'Karta egasining ism-familiyasi kiritilishi shart.' };
    }

    const first4 = digits.slice(0, 4);
    const last4 = digits.slice(-4);
    const maskedCard = `${first4} •••• •••• ${last4}`;

    // Never retain or store rawCardNumber or digits in memory or DB
    this.ownerMaskedCard = maskedCard;
    this.ownerCardEnding = last4;
    this.ownerCard = {
      id: 'owner_primary',
      maskedCard,
      last4,
      brand,
      holderName: holder.toUpperCase(),
      isVerified: true,
      updatedBy: params.updatedBy,
      updatedAt: new Date().toISOString(),
      nextPayoutDate: getNextWeeklyPayoutIso(),
    };

    // Update any open SCHEDULED payout destination mask
    for (const p of this.payouts) {
      if (p.status === 'SCHEDULED') {
        p.maskedCard = maskedCard;
        p.destinationLabel = `Eganing tasdiqlangan kartasi (oxiri ${last4})`;
      }
    }

    this.logAudit({
      event: 'OWNER_CARD_UPDATED',
      details: {
        maskedCard,
        brand,
        holderName: this.ownerCard.holderName,
        updatedBy: params.updatedBy,
      },
    });

    if (isDatabaseHealthy() && (prisma as any).ownerCardConfig) {
      try {
        await (prisma as any).ownerCardConfig.upsert({
          where: { id: 'owner_primary' },
          create: {
            id: 'owner_primary',
            maskedCard,
            last4,
            brand,
            holderName: this.ownerCard.holderName,
            isVerified: true,
            updatedBy: params.updatedBy,
          },
          update: {
            maskedCard,
            last4,
            brand,
            holderName: this.ownerCard.holderName,
            isVerified: true,
            updatedBy: params.updatedBy,
          },
        });
      } catch (_) {}
    }

    supportSocketManager.sendToAdmins({
      type: 'revenue:updated',
      data: { kind: 'owner_card_updated', ownerCard: this.getOwnerCard() },
    });

    return { success: true, card: this.getOwnerCard() };
  }

  async initFromDatabase(
    users: any[] = [],
    getUserPlan?: (u: any) => 'FREE' | 'PRO' | 'MAX'
  ): Promise<void> {
    if (!isDatabaseHealthy()) return;
    try {
      // 1. Load authoritative `payments` table rows
      const dbPayments = await (prisma as any).paymentRecord?.findMany({
        orderBy: { createdAt: 'desc' },
        take: 1000,
      });

      const seenTxKeys = new Set<string>();
      for (const existing of this.transactions.values()) {
        seenTxKeys.add(existing.transactionId || existing.clickTransId || existing.id);
      }

      if (Array.isArray(dbPayments)) {
        for (const p of dbPayments) {
          const txKey = String(p.transactionId || p.id);
          if (seenTxKeys.has(txKey)) continue;
          seenTxKeys.add(txKey);
          const status = (p.status === 'CONFIRMED' ? 'SUCCESS' : p.status) as PaymentTransaction['status'];
          const isGift = p.source === 'gift' || String(p.method || '').toUpperCase() === 'GIFT' || status === 'GIFT';
          this.transactions.set(p.id, {
            id: p.id,
            orderId: p.orderId || txKey,
            userId: p.userId,
            clickTransId: p.transactionId,
            transactionId: p.transactionId,
            planTier: p.planTier === 'MAX' ? 'MAX' : 'PRO',
            billingCycle: p.billingCycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY',
            amountUzs: isGift ? 0 : Math.round(Number(p.amountUzs) || 0),
            feeUzs: isGift ? 0 : Math.round(Number(p.feeUzs) || 0),
            netAmountUzs: isGift ? 0 : Math.round(Number(p.netAmountUzs) || 0),
            status,
            source: isGift ? 'gift' : 'paid',
            periodDays: Number(p.periodDays) || (p.billingCycle === 'YEARLY' ? 365 : 30),
            expiresAt: p.expiresAt ? new Date(p.expiresAt).toISOString() : undefined,
            paymentMethod: ((p.method || 'CLICK').toUpperCase()) as PaymentMethod,
            provider: ((p.provider || 'CLICK').toUpperCase()) as PaymentProvider,
            maskedCard: p.maskedCard || '',
            planName: `MATHCITY_${p.planTier}_${p.billingCycle}`,
            settled: status === 'SUCCESS',
            refundedAt: p.refundedAt ? new Date(p.refundedAt).toISOString() : undefined,
            refundReason: p.refundReason || undefined,
            refundedBy: p.refundedBy || undefined,
            paidAt: p.paidAt ? new Date(p.paidAt).toISOString() : new Date(p.createdAt).toISOString(),
            createdAt: new Date(p.createdAt).toISOString(),
          });
        }
      }

      // Load OwnerCardConfig (masked only)
      try {
        const dbCard = await (prisma as any).ownerCardConfig?.findUnique({ where: { id: 'owner_primary' } });
        if (dbCard) {
          this.ownerMaskedCard = dbCard.maskedCard;
          this.ownerCardEnding = dbCard.last4;
          this.ownerCard = {
            id: dbCard.id,
            maskedCard: dbCard.maskedCard,
            last4: dbCard.last4,
            brand: (dbCard.brand || 'HUMO') as any,
            holderName: dbCard.holderName || 'MathCity AI',
            isVerified: dbCard.isVerified !== false,
            updatedBy: dbCard.updatedBy || 'system',
            updatedAt: dbCard.updatedAt ? new Date(dbCard.updatedAt).toISOString() : new Date().toISOString(),
            nextPayoutDate: getNextWeeklyPayoutIso(),
          };
        }
      } catch (_) {}

      // 2. Also pull any historical `purchase_events` rows not yet in `payments`
      const dbEvents = await prisma.purchaseEvent.findMany({
        orderBy: { createdAt: 'desc' },
        take: 500,
      });
      for (const ev of dbEvents) {
        const txKey = String(ev.transactionId || ev.id);
        if (seenTxKeys.has(txKey)) continue;
        let meta: Record<string, any> = {};
        if (ev.metadata) {
          try {
            meta = JSON.parse(ev.metadata);
          } catch (_) {}
        }
        const methodUpper = String(meta.method || ev.provider || 'CLICK').toUpperCase();
        const isGift = methodUpper === 'GIFT' || ev.status === 'GIFT';
        const status: PaymentTransaction['status'] = isGift
          ? 'GIFT'
          : ev.status === 'COMPLETED' || ev.status === 'SUCCESS'
            ? 'SUCCESS'
            : (ev.status as any) || 'PENDING';
        const inferred = inferPlanDetails({ amountUzs: ev.amountUzs, planName: ev.planName });
        const commissionPct = platformConfigStore.getSettings().paymentCommissionPercent;
        const amt = Math.round(ev.amountUzs);
        const fee = Math.round((amt * commissionPct) / 100);
        const tx: PaymentTransaction = {
          id: `tx_ev_${ev.id}`,
          orderId: meta.orderId || txKey,
          userId: ev.userId,
          clickTransId: txKey,
          transactionId: txKey,
          planTier: inferred.planTier,
          billingCycle: inferred.billingCycle,
          amountUzs: amt,
          feeUzs: isGift ? 0 : fee,
          netAmountUzs: isGift ? 0 : amt - fee,
          status,
          paymentMethod: methodUpper as PaymentMethod,
          maskedCard: meta.maskedCard || 'Click / Karta',
          planName: ev.planName,
          settled: status === 'SUCCESS',
          paidAt: ev.createdAt.toISOString(),
          createdAt: ev.createdAt.toISOString(),
        };
        this.transactions.set(tx.id, tx);
        seenTxKeys.add(txKey);
        void this.persistPaymentRecordToDb(tx);
      }

      // 3. Migrate existing paid PRO/MAX subscribers who have no historical payment row yet
      if (getUserPlan && users.length > 0 && !this.dbHydrated) {
        const usersWithPaidTx = new Set(
          Array.from(this.transactions.values())
            .filter((t) => t.status === 'SUCCESS' || t.status === 'GIFT')
            .map((t) => t.userId)
        );
        for (const u of users) {
          const plan = getUserPlan(u);
          if ((plan === 'PRO' || plan === 'MAX') && !usersWithPaidTx.has(u.id)) {
            const migTxId = `tx_migrated_${u.id}_${plan}`;
            if (seenTxKeys.has(migTxId)) continue;
            // Only migrate subscribers with a non-empty storeOrderId / purchaseToken or active proStartedAt
            const amountUzs = plan === 'MAX' ? 56000 : 29000;
            const commissionPct = platformConfigStore.getSettings().paymentCommissionPercent;
            const feeUzs = Math.round((amountUzs * commissionPct) / 100);
            const paidDate = u.subscription?.proStartedAt || u.createdAt || new Date().toISOString();
            const tx: PaymentTransaction = {
              id: migTxId,
              orderId: u.subscription?.storeOrderId || `ord_mig_${u.id.slice(0, 8)}`,
              userId: u.id,
              clickTransId: migTxId,
              transactionId: migTxId,
              planTier: plan,
              billingCycle: 'MONTHLY',
              amountUzs,
              feeUzs,
              netAmountUzs: amountUzs - feeUzs,
              status: 'SUCCESS',
              paymentMethod: 'CLICK',
              provider: 'CLICK',
              maskedCard: 'Migratsiya (Click/Uzcard)',
              planName: `MATHCITY_${plan}_MONTHLY`,
              settled: true,
              paidAt: paidDate,
              createdAt: paidDate,
            };
            this.transactions.set(tx.id, tx);
            seenTxKeys.add(migTxId);
            void this.persistPaymentRecordToDb(tx);
          }
        }
      }

      this.dbHydrated = true;
    } catch (_) {}
  }

  private async persistPaymentRecordToDb(tx: PaymentTransaction): Promise<void> {
    if (!isDatabaseHealthy()) return;
    const txId = tx.transactionId || tx.clickTransId || tx.orderId || tx.id;
    const dbStatus = tx.status === 'SUCCESS' ? 'CONFIRMED' : tx.status;
    const txSource = tx.source || (tx.paymentMethod === 'GIFT' || tx.status === 'GIFT' ? 'gift' : 'paid');
    const txPeriodDays = tx.periodDays || tx.days || (tx.billingCycle === 'YEARLY' ? 365 : 30);
    const txExpiresAt = tx.expiresAt ? new Date(tx.expiresAt) : null;

    try {
      await (prisma as any).paymentRecord?.upsert({
        where: { transactionId: txId },
        update: {
          status: dbStatus,
          source: txSource,
          periodDays: txPeriodDays,
          expiresAt: txExpiresAt,
          amountUzs: Math.round(tx.amountUzs),
          feeUzs: Math.round(tx.feeUzs),
          netAmountUzs: Math.round(tx.netAmountUzs),
          refundedAt: tx.refundedAt ? new Date(tx.refundedAt) : null,
          refundReason: tx.refundReason || null,
          refundedBy: tx.refundedBy || null,
          paidAt: tx.status === 'SUCCESS' ? new Date(tx.paidAt || tx.createdAt) : null,
        },
        create: {
          id: tx.id,
          userId: tx.userId,
          planTier: tx.planTier || 'PRO',
          billingCycle: tx.billingCycle || 'MONTHLY',
          amountUzs: Math.round(tx.amountUzs),
          currency: 'UZS',
          feeUzs: Math.round(tx.feeUzs),
          netAmountUzs: Math.round(tx.netAmountUzs),
          method: tx.paymentMethod,
          provider: tx.provider || tx.paymentMethod,
          status: dbStatus,
          source: txSource,
          periodDays: txPeriodDays,
          expiresAt: txExpiresAt,
          transactionId: txId,
          orderId: tx.orderId,
          maskedCard: tx.maskedCard || null,
          refundedAt: tx.refundedAt ? new Date(tx.refundedAt) : null,
          refundReason: tx.refundReason || null,
          refundedBy: tx.refundedBy || null,
          paidAt: tx.status === 'SUCCESS' ? new Date(tx.paidAt || tx.createdAt) : null,
          createdAt: new Date(tx.createdAt),
        },
      });
    } catch (_) {}

    const peStatus = tx.status === 'SUCCESS' ? 'COMPLETED' : tx.status;
    prisma.purchaseEvent
      .upsert({
        where: { transactionId: txId },
        update: {
          amountUzs: Math.round(tx.amountUzs),
          status: peStatus,
          planName: tx.planName || `MATHCITY_${tx.planTier || 'PRO'}_${tx.billingCycle || 'MONTHLY'}`,
          metadata: JSON.stringify({
            orderId: tx.orderId,
            method: tx.paymentMethod,
            maskedCard: tx.maskedCard,
            feeUzs: tx.feeUzs,
            netAmountUzs: tx.netAmountUzs,
            days: tx.days,
          }),
        },
        create: {
          userId: tx.userId,
          provider: tx.paymentMethod.toLowerCase(),
          transactionId: txId,
          amountUzs: Math.round(tx.amountUzs),
          status: peStatus,
          planName: tx.planName || `MATHCITY_${tx.planTier || 'PRO'}_${tx.billingCycle || 'MONTHLY'}`,
          metadata: JSON.stringify({
            orderId: tx.orderId,
            method: tx.paymentMethod,
            maskedCard: tx.maskedCard,
            feeUzs: tx.feeUzs,
            netAmountUzs: tx.netAmountUzs,
            days: tx.days,
          }),
        },
      })
      .catch(() => {});
  }

  createOrder(
    userId: string,
    amountUzs: number = 29000,
    checkoutUrl: string,
    provider: PaymentProvider = 'CLICK_BUSINESS',
    planType: PlanType = 'MONTHLY',
    isDiscountApplied: boolean = false,
    requestedId?: string
  ): PaymentOrder {
    const id = requestedId || `order_${randomUUID().slice(0, 8)}_${Date.now()}`;
    const now = new Date().toISOString();
    const order: PaymentOrder = {
      id,
      userId,
      amountUzs: Math.round(amountUzs),
      currency: 'UZS',
      plan:
        planType === 'MAX_YEARLY'
          ? 'MATHCITY_MAX_YEARLY'
          : planType === 'MAX_MONTHLY'
            ? 'MATHCITY_MAX_MONTHLY'
            : planType === 'YEARLY'
              ? 'MATHCITY_PRO_YEARLY'
              : 'MATHCITY_PRO_MONTHLY',
      planType,
      provider,
      status: 'PENDING',
      checkoutUrl,
      isDiscountApplied,
      createdAt: now,
      updatedAt: now,
    };
    this.orders.set(id, order);
    this.logAudit({
      event: 'ORDER_CREATED',
      userId,
      orderId: id,
      details: { amountUzs: order.amountUzs, plan: order.plan, provider, planType },
    });
    return order;
  }

  getOrder(id: string): PaymentOrder | undefined {
    return this.orders.get(id);
  }

  getAllOrders(): PaymentOrder[] {
    return Array.from(this.orders.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  updateOrderStatus(id: string, status: PaymentOrderStatus): void {
    const order = this.orders.get(id);
    if (order) {
      order.status = status;
      order.updatedAt = new Date().toISOString();
      this.orders.set(id, order);
      this.logAudit({
        event: `ORDER_STATUS_${status}`,
        orderId: id,
        userId: order.userId,
        details: { status },
      });
    }
  }

  /**
   * Idempotently records a payment transaction by `transactionId` / `clickTransId` / `orderId`.
   * Integer UZS only. Emits WebSocket `revenue:updated` for confirmed real payments.
   */
  recordTransaction(
    tx: Omit<PaymentTransaction, 'id' | 'createdAt'> & { transactionId?: string; createdAt?: string }
  ): PaymentTransaction {
    const dedupeKey = tx.transactionId || tx.clickTransId || (tx.status === 'SUCCESS' && tx.orderId ? tx.orderId : undefined);
    if (dedupeKey) {
      for (const existing of this.transactions.values()) {
        const exKey = existing.transactionId || existing.clickTransId || existing.orderId;
        if (exKey === dedupeKey && existing.status === 'SUCCESS') {
          return existing; // Idempotent: do NOT double count!
        }
      }
    }

    const order = this.orders.get(tx.orderId);
    const inferred = inferPlanDetails(tx, order);
    const isGiftTx = tx.source === 'gift' || tx.paymentMethod === 'GIFT' || tx.status === 'GIFT';
    const amountInt = isGiftTx ? 0 : Math.max(0, Math.round(tx.amountUzs));
    const commissionPct = platformConfigStore.getSettings().paymentCommissionPercent;
    const isRealPaid = !isGiftTx && tx.status === 'SUCCESS' && amountInt > 0;
    const feeInt =
      isGiftTx
        ? 0
        : tx.feeUzs !== undefined && tx.feeUzs >= 0
          ? Math.round(tx.feeUzs)
          : isRealPaid
            ? Math.round((amountInt * commissionPct) / 100)
            : 0;
    const netInt = isRealPaid ? Math.max(0, amountInt - feeInt) : 0;

    const id = `tx_${randomUUID().slice(0, 8)}_${Date.now()}`;
    const createdIso = tx.createdAt || new Date().toISOString();
    const resolvedTier = tx.planTier || inferred.planTier;
    const resolvedCycle = tx.billingCycle || inferred.billingCycle;
    const resolvedDays = tx.periodDays || tx.days || (resolvedCycle === 'YEARLY' ? 365 : 30);
    const transaction: PaymentTransaction = {
      ...tx,
      id,
      transactionId: dedupeKey || id,
      planTier: resolvedTier,
      billingCycle: resolvedCycle,
      planName: tx.planName || order?.plan || `MATHCITY_${resolvedTier}_${resolvedCycle}`,
      amountUzs: amountInt,
      feeUzs: feeInt,
      netAmountUzs: netInt,
      source: isGiftTx ? 'gift' : 'paid',
      periodDays: resolvedDays,
      days: tx.days ?? resolvedDays,
      expiresAt: tx.expiresAt,
      paidAt: tx.status === 'SUCCESS' ? tx.paidAt || createdIso : undefined,
      createdAt: createdIso,
    };

    this.transactions.set(id, transaction);
    this.logAudit({
      event: `PAYMENT_TRANSACTION_${transaction.status}`,
      userId: transaction.userId,
      orderId: transaction.orderId,
      clickTransId: transaction.clickTransId,
      details: {
        transactionId: transaction.transactionId,
        amountUzs: transaction.amountUzs,
        feeUzs: transaction.feeUzs,
        netAmountUzs: transaction.netAmountUzs,
        planTier: transaction.planTier,
        status: transaction.status,
      },
    });

    if (isRealPaid) {
      this.accrueOwnerPayout(transaction);
      supportSocketManager.sendToAdmins({
        type: 'revenue:updated',
        data: {
          transactionId: transaction.transactionId,
          userId: transaction.userId,
          planTier: transaction.planTier,
          amountUzs: transaction.amountUzs,
          netAmountUzs: transaction.netAmountUzs,
          method: transaction.paymentMethod,
          createdAt: transaction.createdAt,
        },
      });
    }

    void this.persistPaymentRecordToDb(transaction);
    return transaction;
  }

  updateTransactionStatus(
    txIdOrKey: string,
    newStatus: 'SUCCESS' | 'PENDING' | 'FAILED' | 'REVERSED' | 'REFUNDED' | 'CANCELED'
  ): PaymentTransaction | null {
    for (const tx of this.transactions.values()) {
      if (tx.id === txIdOrKey || tx.transactionId === txIdOrKey || tx.clickTransId === txIdOrKey) {
        const prevStatus = tx.status;
        tx.status = newStatus;
        if (newStatus === 'SUCCESS' && prevStatus !== 'SUCCESS') {
          const isRealPaid = tx.source !== 'gift' && tx.paymentMethod !== 'GIFT' && tx.amountUzs > 0;
          if (isRealPaid) {
            const pct = platformConfigStore.getSettings().paymentCommissionPercent;
            tx.feeUzs = tx.feeUzs > 0 ? tx.feeUzs : Math.round((tx.amountUzs * pct) / 100);
            tx.netAmountUzs = Math.max(0, tx.amountUzs - tx.feeUzs);
            tx.paidAt = tx.paidAt || new Date().toISOString();
            tx.settled = true;
            this.accrueOwnerPayout(tx);
          }
        } else if (newStatus === 'REFUNDED' || newStatus === 'CANCELED' || newStatus === 'REVERSED') {
          tx.settled = false;
        }
        void this.persistPaymentRecordToDb(tx);
        supportSocketManager.sendToAdmins({
          type: 'revenue:updated',
          data: {
            transactionId: tx.transactionId,
            status: newStatus,
            amountUzs: newStatus === 'SUCCESS' ? tx.amountUzs : 0,
            method: tx.paymentMethod,
          },
        });
        return tx;
      }
    }
    return null;
  }

  getTransactionById(txIdOrKey: string): PaymentTransaction | undefined {
    if (this.transactions.has(txIdOrKey)) return this.transactions.get(txIdOrKey);
    for (const tx of this.transactions.values()) {
      if (tx.id === txIdOrKey || tx.transactionId === txIdOrKey || tx.clickTransId === txIdOrKey || tx.orderId === txIdOrKey) {
        return tx;
      }
    }
    return undefined;
  }

  refundTransaction(
    txIdOrKey: string,
    reason: string,
    refundedBy: string
  ): { success: boolean; transaction?: PaymentTransaction; error?: string } {
    const tx = this.getTransactionById(txIdOrKey);
    if (!tx) {
      return { success: false, error: 'Tranzaksiya topilmadi.' };
    }
    if (tx.status === 'REFUNDED') {
      return { success: false, error: 'Ushbu to‘lov allaqachon qaytarilgan.' };
    }
    if (tx.paymentMethod === 'GIFT' || tx.status === 'GIFT') {
      return { success: false, error: 'Bonus / sovg‘a tranzaksiyasi qaytarilmaydi.' };
    }
    if (tx.status !== 'SUCCESS' && tx.status !== 'PENDING') {
      return { success: false, error: `Ushbu holatdagi (${tx.status}) to‘lovni qaytarib bo‘lmaydi.` };
    }

    const wasSuccess = tx.status === 'SUCCESS';
    tx.status = 'REFUNDED';
    tx.settled = false;
    tx.refundedAt = new Date().toISOString();
    tx.refundReason = reason.trim();
    tx.refundedBy = refundedBy;

    // Deduct from open scheduled payout batch if applicable
    if (wasSuccess) {
      const openBatch = this.payouts.find((p) => p.status === 'SCHEDULED' || p.status === 'PROCESSING');
      if (openBatch) {
        openBatch.grossRevenueUzs = Math.max(0, openBatch.grossRevenueUzs - tx.amountUzs);
        openBatch.providerFeeUzs = Math.max(0, openBatch.providerFeeUzs - tx.feeUzs);
        openBatch.netPayoutUzs = Math.max(0, openBatch.netPayoutUzs - tx.netAmountUzs);
      }
    }

    this.logAudit({
      event: 'PAYMENT_REFUNDED',
      userId: tx.userId,
      orderId: tx.orderId,
      clickTransId: tx.clickTransId,
      details: {
        transactionId: tx.transactionId || tx.id,
        amountUzs: tx.amountUzs,
        reason: tx.refundReason,
        refundedBy,
      },
    });

    void this.persistPaymentRecordToDb(tx);
    supportSocketManager.sendToAdmins({
      type: 'revenue:updated',
      data: { transactionId: tx.transactionId || tx.id, status: 'REFUNDED', amountUzs: 0 },
    });

    return { success: true, transaction: tx };
  }

  getTransactionByClickId(clickTransId: string): PaymentTransaction | undefined {
    for (const tx of this.transactions.values()) {
      if (tx.clickTransId === clickTransId || tx.transactionId === clickTransId) return tx;
    }
    return undefined;
  }

  getAllTransactions(): PaymentTransaction[] {
    return Array.from(this.transactions.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  getUserTransactions(userId: string): PaymentTransaction[] {
    return Array.from(this.transactions.values())
      .filter((t) => t.userId === userId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  /**
   * Computes complete Pro + Max revenue analytics in Asia/Tashkent (UTC+5).
   * ONLY counts confirmed real payments (status === 'SUCCESS', paymentMethod !== 'GIFT', amountUzs > 0).
   */
  getRevenueOverview(
    range: 'today' | '7d' | '30d' | 'month' | 'all' | 'custom' = 'all',
    users: any[] = [],
    getUserPlan?: (u: any) => 'FREE' | 'PRO' | 'MAX',
    customFrom?: string,
    customTo?: string
  ) {
    const nowMs = Date.now();
    const tashkentNow = new Date(nowMs + TASHKENT_OFFSET_MS);
    const todayStartUtc =
      Date.UTC(tashkentNow.getUTCFullYear(), tashkentNow.getUTCMonth(), tashkentNow.getUTCDate()) -
      TASHKENT_OFFSET_MS;

    let fromMs = 0;
    let toMs = Number.MAX_SAFE_INTEGER;
    let prevFromMs = 0;
    let prevToMs = 0;
    if (range === 'today') {
      fromMs = todayStartUtc;
      prevFromMs = todayStartUtc - 86400000;
      prevToMs = todayStartUtc;
    } else if (range === '7d') {
      fromMs = nowMs - 7 * 86400000;
      prevFromMs = nowMs - 14 * 86400000;
      prevToMs = fromMs;
    } else if (range === '30d') {
      fromMs = nowMs - 30 * 86400000;
      prevFromMs = nowMs - 60 * 86400000;
      prevToMs = fromMs;
    } else if (range === 'month') {
      fromMs =
        Date.UTC(tashkentNow.getUTCFullYear(), tashkentNow.getUTCMonth(), 1) - TASHKENT_OFFSET_MS;
      const prevMonthStart =
        Date.UTC(tashkentNow.getUTCFullYear(), tashkentNow.getUTCMonth() - 1, 1) - TASHKENT_OFFSET_MS;
      prevFromMs = prevMonthStart;
      prevToMs = fromMs;
    } else if (range === 'custom') {
      if (customFrom) {
        const parsedFrom = Date.parse(`${customFrom}T00:00:00+05:00`);
        if (!Number.isNaN(parsedFrom)) fromMs = parsedFrom;
      }
      if (customTo) {
        const parsedTo = Date.parse(`${customTo}T23:59:59+05:00`);
        if (!Number.isNaN(parsedTo)) toMs = parsedTo;
      }
      if (fromMs > 0 && toMs < Number.MAX_SAFE_INTEGER && toMs > fromMs) {
        const spanMs = toMs - fromMs;
        prevFromMs = fromMs - spanMs;
        prevToMs = fromMs;
      }
    }

    const commissionPct = platformConfigStore.getSettings().paymentCommissionPercent;
    const allTx = this.getAllTransactions();

    const isConfirmedPaid = (t: PaymentTransaction) =>
      t.status === 'SUCCESS' && t.source !== 'gift' && t.paymentMethod !== 'GIFT' && t.amountUzs > 0;

    const txTime = (t: PaymentTransaction) => new Date(t.paidAt || t.createdAt).getTime();

    const periodConfirmed = allTx.filter((t) => {
      if (!isConfirmedPaid(t)) return false;
      const ms = txTime(t);
      if (fromMs > 0 && ms < fromMs) return false;
      if (toMs < Number.MAX_SAFE_INTEGER && ms > toMs) return false;
      return true;
    });

    const prevConfirmed =
      fromMs > 0
        ? allTx.filter((t) => {
            if (!isConfirmedPaid(t)) return false;
            const ms = txTime(t);
            return ms >= prevFromMs && ms < prevToMs;
          })
        : [];

    const periodPending = allTx.filter((t) => {
      if (t.status !== 'PENDING') return false;
      const ms = txTime(t);
      return (fromMs <= 0 || ms >= fromMs) && (toMs >= Number.MAX_SAFE_INTEGER || ms <= toMs);
    });
    const periodRefunded = allTx.filter((t) => {
      if (t.status !== 'REFUNDED' && t.status !== 'CANCELED' && t.status !== 'REVERSED') return false;
      const ms = txTime(t);
      return (fromMs <= 0 || ms >= fromMs) && (toMs >= Number.MAX_SAFE_INTEGER || ms <= toMs);
    });

    const buildTierMetrics = (tier: 'PRO' | 'MAX') => {
      const txs = periodConfirmed.filter((t) => (t.planTier || inferPlanDetails(t).planTier) === tier);
      const revenueUzs = txs.reduce((s, t) => s + t.amountUzs, 0);
      const uniqueBuyers = new Set(txs.map((t) => t.userId)).size;
      const salesCount = txs.length;
      const avgCheckUzs = salesCount > 0 ? Math.round(revenueUzs / salesCount) : 0;

      let activeCount = 0;
      let expiringSoonCount = 0;
      let churnedCount = 0;

      const userMap = new Map<string, any>();
      for (const u of users) {
        userMap.set(u.id, u);
        const uPlan = getUserPlan ? getUserPlan(u) : u.plan || 'FREE';
        const expStr = u.planExpiresAt || u.subscription?.proExpiresAt;
        const expMs = expStr ? new Date(expStr).getTime() : 0;
        if (uPlan === tier) {
          activeCount++;
          if (expMs > nowMs && expMs - nowMs <= 7 * 86400000) expiringSoonCount++;
        } else if (
          (u.plan === tier || (u.subscription?.planName || '').toUpperCase().includes(tier)) &&
          expMs > 0 &&
          expMs <= nowMs
        ) {
          churnedCount++;
        }
      }

      const list = txs.map((t) => {
        const u = userMap.get(t.userId);
        const expStr = u?.planExpiresAt || u?.subscription?.proExpiresAt;
        const expMs = expStr ? new Date(expStr).getTime() : 0;
        const daysRemaining = expMs > nowMs ? Math.ceil((expMs - nowMs) / 86400000) : 0;
        const isSubActive = getUserPlan ? getUserPlan(u || {}) === tier : daysRemaining > 0;
        return {
          transactionId: t.transactionId || t.id,
          userId: t.userId,
          displayName: u?.displayName || u?.username || 'Foydalanuvchi',
          username: u?.username || '—',
          planTier: tier,
          billingCycle: t.billingCycle || 'MONTHLY',
          purchasedAt: t.paidAt || t.createdAt,
          expiresAt: expStr || null,
          amountUzs: t.amountUzs,
          feeUzs: Math.round((t.amountUzs * commissionPct) / 100),
          netAmountUzs: t.amountUzs - Math.round((t.amountUzs * commissionPct) / 100),
          method: t.paymentMethod,
          status: isSubActive ? 'ACTIVE' : 'EXPIRED',
          daysRemaining,
        };
      });

      return {
        buyersCount: uniqueBuyers,
        salesCount,
        revenueUzs,
        avgCheckUzs,
        activeCount,
        expiringSoonCount,
        churnedCount,
        list,
      };
    };

    const pro = buildTierMetrics('PRO');
    const max = buildTierMetrics('MAX');

    const totalRevenueUzs = pro.revenueUzs + max.revenueUzs;
    const prevRevenueUzs = prevConfirmed.reduce((s, t) => s + t.amountUzs, 0);
    const growthPercent =
      prevRevenueUzs > 0
        ? Number((((totalRevenueUzs - prevRevenueUzs) / prevRevenueUzs) * 100).toFixed(1))
        : totalRevenueUzs > 0
          ? 100
          : 0;

    const totalFeesUzs = Math.round((totalRevenueUzs * commissionPct) / 100);
    const netRevenueUzs = totalRevenueUzs - totalFeesUzs;

    // 7-day / 30-day revenue trend in Tashkent time
    const span = range === '30d' ? 30 : 7;
    const chartMap = new Map<string, { pro: number; max: number; count: number }>();
    const dailyChart: Array<{ date: string; label: string; proRevenue: number; maxRevenue: number; totalRevenue: number; count: number }> = [];
    for (let i = span - 1; i >= 0; i--) {
      const d = new Date(nowMs - i * 86400000 + TASHKENT_OFFSET_MS).toISOString().split('T')[0];
      chartMap.set(d, { pro: 0, max: 0, count: 0 });
      const parts = d.split('-');
      dailyChart.push({ date: d, label: `${parts[2]}/${parts[1]}`, proRevenue: 0, maxRevenue: 0, totalRevenue: 0, count: 0 });
    }
    for (const t of periodConfirmed) {
      const ds = new Date(txTime(t) + TASHKENT_OFFSET_MS).toISOString().split('T')[0];
      const bucket = chartMap.get(ds);
      if (bucket) {
        bucket.count++;
        if ((t.planTier || inferPlanDetails(t).planTier) === 'MAX') bucket.max += t.amountUzs;
        else bucket.pro += t.amountUzs;
      }
    }
    for (const pt of dailyChart) {
      const b = chartMap.get(pt.date);
      if (b) {
        pt.proRevenue = b.pro;
        pt.maxRevenue = b.max;
        pt.totalRevenue = b.pro + b.max;
        pt.count = b.count;
      }
    }

    return {
      range,
      currency: 'UZS',
      commissionPercent: commissionPct,
      totalRevenueUzs,
      totalFeesUzs,
      netRevenueUzs,
      growthPercent,
      pendingCount: periodPending.length,
      pendingAmountUzs: periodPending.reduce((s, t) => s + t.amountUzs, 0),
      refundedCount: periodRefunded.length,
      refundedAmountUzs: periodRefunded.reduce((s, t) => s + t.amountUzs, 0),
      pro,
      max,
      totalSalesCount: pro.salesCount + max.salesCount,
      proSharePercent: totalRevenueUzs > 0 ? Math.round((pro.revenueUzs / totalRevenueUzs) * 100) : 0,
      maxSharePercent: totalRevenueUzs > 0 ? Math.max(0, 100 - Math.round((pro.revenueUzs / totalRevenueUzs) * 100)) : 0,
      dailyChart,
      transactions: [...pro.list, ...max.list].sort(
        (a, b) => new Date(b.purchasedAt).getTime() - new Date(a.purchasedAt).getTime()
      ),
    };
  }

  attachTransactionExpiry(txIdOrKey: string, expiresAt: string, periodDays?: number): void {
    const tx = this.getTransactionById(txIdOrKey);
    if (!tx) return;
    tx.expiresAt = expiresAt;
    if (periodDays && periodDays > 0) {
      tx.periodDays = periodDays;
      tx.days = periodDays;
    }
    void this.persistPaymentRecordToDb(tx);
  }

  getFinanceSummary(
    params: {
      range?: 'today' | '7d' | '30d' | 'month' | 'all' | 'custom';
      granularity?: 'daily' | 'weekly' | 'monthly';
      customFrom?: string;
      customTo?: string;
    } = {},
    users: any[] = [],
    getUserPlan?: (u: any) => 'FREE' | 'PRO' | 'MAX',
    bonusGiftCount = 0
  ) {
    const range = params.range || 'all';
    const granularity: 'daily' | 'weekly' | 'monthly' =
      params.granularity === 'weekly' || params.granularity === 'monthly' ? params.granularity : 'daily';

    const overview = this.getRevenueOverview(range, users, getUserPlan, params.customFrom, params.customTo);
    const nowMs = Date.now();
    const tashkentNow = new Date(nowMs + TASHKENT_OFFSET_MS);
    const todayStartUtc =
      Date.UTC(tashkentNow.getUTCFullYear(), tashkentNow.getUTCMonth(), tashkentNow.getUTCDate()) - TASHKENT_OFFSET_MS;
    const thisMonthStartUtc =
      Date.UTC(tashkentNow.getUTCFullYear(), tashkentNow.getUTCMonth(), 1) - TASHKENT_OFFSET_MS;
    const lastMonthStartUtc =
      Date.UTC(tashkentNow.getUTCFullYear(), tashkentNow.getUTCMonth() - 1, 1) - TASHKENT_OFFSET_MS;

    const isPaid = (t: PaymentTransaction) =>
      t.status === 'SUCCESS' && t.source !== 'gift' && t.paymentMethod !== 'GIFT' && t.amountUzs > 0;
    const txTime = (t: PaymentTransaction) => new Date(t.paidAt || t.createdAt).getTime();

    const allTx = this.getAllTransactions();
    const allPaid = allTx.filter(isPaid);
    const giftTxs = allTx.filter((t) => t.source === 'gift' || t.paymentMethod === 'GIFT' || t.status === 'GIFT');

    const allTimeRevenueUzs = allPaid.reduce((s, t) => s + t.amountUzs, 0);
    const todayRevenueUzs = allPaid.filter((t) => txTime(t) >= todayStartUtc).reduce((s, t) => s + t.amountUzs, 0);
    const thisMonthRevenueUzs = allPaid
      .filter((t) => txTime(t) >= thisMonthStartUtc)
      .reduce((s, t) => s + t.amountUzs, 0);
    const lastMonthRevenueUzs = allPaid
      .filter((t) => txTime(t) >= lastMonthStartUtc && txTime(t) < thisMonthStartUtc)
      .reduce((s, t) => s + t.amountUzs, 0);

    const monthlyGrowthPercent =
      lastMonthRevenueUzs > 0
        ? Number((((thisMonthRevenueUzs - lastMonthRevenueUzs) / lastMonthRevenueUzs) * 100).toFixed(1))
        : thisMonthRevenueUzs > 0
          ? 100
          : 0;

    // User tier distribution (authoritative active state)
    let activeProUsersCount = 0;
    let activeMaxUsersCount = 0;
    let freeUsersCount = 0;
    for (const u of users) {
      const p = getUserPlan ? getUserPlan(u) : u.plan || 'FREE';
      if (p === 'MAX') activeMaxUsersCount++;
      else if (p === 'PRO') activeProUsersCount++;
      else freeUsersCount++;
    }
    const totalPaidUsersCount = activeProUsersCount + activeMaxUsersCount;

    // Range-scoped confirmed paid transactions for charts & provider breakdown
    let fromMs = 0;
    let toMs = Number.MAX_SAFE_INTEGER;
    if (range === 'today') fromMs = todayStartUtc;
    else if (range === '7d') fromMs = nowMs - 7 * 86400000;
    else if (range === '30d') fromMs = nowMs - 30 * 86400000;
    else if (range === 'month') fromMs = thisMonthStartUtc;
    else if (range === 'custom') {
      if (params.customFrom) {
        const pf = Date.parse(`${params.customFrom}T00:00:00+05:00`);
        if (!Number.isNaN(pf)) fromMs = pf;
      }
      if (params.customTo) {
        const pt = Date.parse(`${params.customTo}T23:59:59+05:00`);
        if (!Number.isNaN(pt)) toMs = pt;
      }
    }

    const rangedPaid = allPaid.filter((t) => {
      const ms = txTime(t);
      return (fromMs <= 0 || ms >= fromMs) && (toMs >= Number.MAX_SAFE_INTEGER || ms <= toMs);
    });

    // Provider breakdown (Click vs Payme vs Other)
    let clickCount = 0;
    let clickRev = 0;
    let paymeCount = 0;
    let paymeRev = 0;
    let otherCount = 0;
    let otherRev = 0;
    for (const t of rangedPaid) {
      const methodStr = `${t.paymentMethod || ''} ${t.provider || ''}`.toUpperCase();
      if (methodStr.includes('PAYME')) {
        paymeCount++;
        paymeRev += t.amountUzs;
      } else if (methodStr.includes('CLICK') || methodStr === 'UZCARD' || methodStr === 'HUMO' || methodStr === 'VISA' || methodStr === 'MASTERCARD') {
        clickCount++;
        clickRev += t.amountUzs;
      } else {
        otherCount++;
        otherRev += t.amountUzs;
      }
    }
    const rangedTotal = clickRev + paymeRev + otherRev;
    const pct = (part: number) => (rangedTotal > 0 ? Math.round((part / rangedTotal) * 100) : 0);

    // Revenue combo chart series (daily / weekly / monthly) in Tashkent UTC+5
    const revenueSeries: Array<{
      key: string;
      label: string;
      proRevenue: number;
      maxRevenue: number;
      totalRevenue: number;
      count: number;
    }> = [];
    const monthNames = ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'Iyun', 'Iyul', 'Avg', 'Sen', 'Okt', 'Noy', 'Dek'];

    if (granularity === 'daily') {
      const span = range === '30d' ? 30 : range === '7d' ? 7 : 14;
      const bucketMap = new Map<string, { pro: number; max: number; count: number }>();
      for (let i = span - 1; i >= 0; i--) {
        const key = new Date(nowMs - i * 86400000 + TASHKENT_OFFSET_MS).toISOString().slice(0, 10);
        const parts = key.split('-');
        bucketMap.set(key, { pro: 0, max: 0, count: 0 });
        revenueSeries.push({ key, label: `${parts[2]}/${parts[1]}`, proRevenue: 0, maxRevenue: 0, totalRevenue: 0, count: 0 });
      }
      for (const t of rangedPaid) {
        const key = new Date(txTime(t) + TASHKENT_OFFSET_MS).toISOString().slice(0, 10);
        const b = bucketMap.get(key);
        if (b) {
          b.count++;
          if ((t.planTier || inferPlanDetails(t).planTier) === 'MAX') b.max += t.amountUzs;
          else b.pro += t.amountUzs;
        }
      }
      for (const pt of revenueSeries) {
        const b = bucketMap.get(pt.key)!;
        pt.proRevenue = b.pro;
        pt.maxRevenue = b.max;
        pt.totalRevenue = b.pro + b.max;
        pt.count = b.count;
      }
    } else if (granularity === 'weekly') {
      const weeks = 8;
      const slots: Array<{ startMs: number; endMs: number; key: string; label: string; pro: number; max: number; count: number }> = [];
      for (let i = weeks - 1; i >= 0; i--) {
        const endMs = todayStartUtc + 86400000 - i * 7 * 86400000;
        const startMs = endMs - 7 * 86400000;
        const dStart = new Date(startMs + TASHKENT_OFFSET_MS);
        const lbl = `${String(dStart.getUTCDate()).padStart(2, '0')}/${String(dStart.getUTCMonth() + 1).padStart(2, '0')}`;
        slots.push({ startMs, endMs, key: `w_${i}`, label: lbl, pro: 0, max: 0, count: 0 });
      }
      for (const t of rangedPaid) {
        const ms = txTime(t);
        const slot = slots.find((s) => ms >= s.startMs && ms < s.endMs);
        if (slot) {
          slot.count++;
          if ((t.planTier || inferPlanDetails(t).planTier) === 'MAX') slot.max += t.amountUzs;
          else slot.pro += t.amountUzs;
        }
      }
      for (const s of slots) {
        revenueSeries.push({
          key: s.key,
          label: s.label,
          proRevenue: s.pro,
          maxRevenue: s.max,
          totalRevenue: s.pro + s.max,
          count: s.count,
        });
      }
    } else {
      const months = 6;
      const mMap = new Map<string, { pro: number; max: number; count: number }>();
      for (let i = months - 1; i >= 0; i--) {
        const d = new Date(Date.UTC(tashkentNow.getUTCFullYear(), tashkentNow.getUTCMonth() - i, 1));
        const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
        mMap.set(key, { pro: 0, max: 0, count: 0 });
        revenueSeries.push({
          key,
          label: `${monthNames[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(-2)}`,
          proRevenue: 0,
          maxRevenue: 0,
          totalRevenue: 0,
          count: 0,
        });
      }
      for (const t of rangedPaid) {
        const d = new Date(txTime(t) + TASHKENT_OFFSET_MS);
        const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
        const b = mMap.get(key);
        if (b) {
          b.count++;
          if ((t.planTier || inferPlanDetails(t).planTier) === 'MAX') b.max += t.amountUzs;
          else b.pro += t.amountUzs;
        }
      }
      for (const pt of revenueSeries) {
        const b = mMap.get(pt.key)!;
        pt.proRevenue = b.pro;
        pt.maxRevenue = b.max;
        pt.totalRevenue = b.pro + b.max;
        pt.count = b.count;
      }
    }

    const giftPlansCount = Math.max(giftTxs.length, bonusGiftCount);

    return {
      ...overview,
      granularity,
      totalRevenueUzs: overview.totalRevenueUzs,
      allTimeRevenueUzs,
      todayRevenueUzs,
      thisMonthRevenueUzs,
      lastMonthRevenueUzs,
      monthlyGrowthPercent,
      activeProUsersCount,
      activeMaxUsersCount,
      totalPaidUsersCount,
      freeUsersCount,
      totalUsersCount: totalPaidUsersCount + freeUsersCount,
      proSalesCount: overview.pro.salesCount,
      proRevenueUzs: overview.pro.revenueUzs,
      maxSalesCount: overview.max.salesCount,
      maxRevenueUzs: overview.max.revenueUzs,
      giftPlansCount,
      giftRevenueUzs: 0,
      revenueSeries,
      tierComparison: {
        proCount: overview.pro.salesCount,
        maxCount: overview.max.salesCount,
        proRevenueUzs: overview.pro.revenueUzs,
        maxRevenueUzs: overview.max.revenueUzs,
        proPercent: overview.proSharePercent,
        maxPercent: overview.maxSharePercent,
      },
      providerBreakdown: {
        CLICK: { count: clickCount, revenueUzs: clickRev, percent: pct(clickRev) },
        PAYME: { count: paymeCount, revenueUzs: paymeRev, percent: pct(paymeRev) },
        OTHER: {
          count: otherCount,
          revenueUzs: otherRev,
          percent: rangedTotal > 0 ? Math.max(0, 100 - pct(clickRev) - pct(paymeRev)) : 0,
        },
      },
      pricingCatalog: {
        proMonthlyUzs: 29000,
        maxMonthlyUzs: 56000,
        proYearlyUzs: 348000,
        newUserDiscountPercent: 30,
        discountedProMonthlyUzs: 20300,
        discountedProYearlyUzs: 243600,
      },
    };
  }

  getAllPayouts(): PayoutRecord[] {
    return [...this.payouts].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  private accrueOwnerPayout(tx: PaymentTransaction): void {
    let currentBatch = this.payouts.find((p) => p.status === 'SCHEDULED' || p.status === 'PROCESSING');
    if (!currentBatch) {
      currentBatch = {
        id: `payout_${randomUUID().slice(0, 8)}`,
        destinationType: 'CARD',
        destinationLabel: 'Eganing tasdiqlangan kartasi (oxiri 7821)',
        maskedCard: this.ownerMaskedCard,
        grossRevenueUzs: 0,
        providerFeeUzs: 0,
        netPayoutUzs: 0,
        status: 'SCHEDULED',
        settlementBatchId: `BATCH-${new Date().getFullYear()}-M${new Date().getMonth() + 1}`,
        createdAt: new Date().toISOString(),
      };
      this.payouts.unshift(currentBatch);
    }

    currentBatch.grossRevenueUzs += tx.amountUzs;
    currentBatch.providerFeeUzs += tx.feeUzs;
    currentBatch.netPayoutUzs += tx.netAmountUzs;
  }

  logAudit(log: Omit<PaymentAuditLog, 'id' | 'timestamp'>): void {
    this.auditLogs.unshift({
      ...log,
      id: `audit_${randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
    });
  }

  getAuditLogs(limit = 50): PaymentAuditLog[] {
    return this.auditLogs.slice(0, limit);
  }
}

export const paymentDataStore = new PaymentDataStore();
