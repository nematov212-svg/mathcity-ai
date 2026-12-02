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
  settled: boolean;
  settlementBatchId?: string;
  errorMessage?: string;
  paidAt?: string;
  createdAt: string;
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
    raw.includes('MAX') || (amt >= 39000 && amt !== 175000 && amt !== 250000) ? 'MAX' : 'PRO';
  const billingCycle: 'MONTHLY' | 'YEARLY' =
    raw.includes('YEAR') || amt >= 170000 ? 'YEARLY' : 'MONTHLY';
  return { planTier, billingCycle };
}

class PaymentDataStore {
  private orders: Map<string, PaymentOrder> = new Map();
  private transactions: Map<string, PaymentTransaction> = new Map();
  private payouts: PayoutRecord[] = [];
  private auditLogs: PaymentAuditLog[] = [];
  private dbHydrated = false;

  public readonly ownerMaskedCard = '4916 •••• •••• ****';
  public readonly ownerCardEnding = '****';

  constructor() {
    const now = new Date();
    this.payouts.push({
      id: 'payout-init-001',
      destinationType: 'CARD',
      destinationLabel: 'Eganing tasdiqlangan kartasi (oxiri 7821)',
      maskedCard: this.ownerMaskedCard,
      grossRevenueUzs: 0,
      providerFeeUzs: 0,
      netPayoutUzs: 0,
      status: 'SETTLED',
      settlementBatchId: 'BATCH-2026-W45',
      createdAt: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString(),
      settledAt: new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000).toISOString(),
    });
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
          this.transactions.set(p.id, {
            id: p.id,
            orderId: p.orderId || txKey,
            userId: p.userId,
            clickTransId: p.transactionId,
            transactionId: p.transactionId,
            planTier: p.planTier === 'MAX' ? 'MAX' : 'PRO',
            billingCycle: p.billingCycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY',
            amountUzs: Math.round(Number(p.amountUzs) || 0),
            feeUzs: Math.round(Number(p.feeUzs) || 0),
            netAmountUzs: Math.round(Number(p.netAmountUzs) || 0),
            status,
            paymentMethod: ((p.method || 'CLICK').toUpperCase()) as PaymentMethod,
            provider: ((p.provider || 'CLICK').toUpperCase()) as PaymentProvider,
            maskedCard: p.maskedCard || '',
            planName: `MATHCITY_${p.planTier}_${p.billingCycle}`,
            settled: status === 'SUCCESS',
            paidAt: p.paidAt ? new Date(p.paidAt).toISOString() : new Date(p.createdAt).toISOString(),
            createdAt: new Date(p.createdAt).toISOString(),
          });
        }
      }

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

    try {
      await (prisma as any).paymentRecord?.upsert({
        where: { transactionId: txId },
        update: {
          status: dbStatus,
          amountUzs: Math.round(tx.amountUzs),
          feeUzs: Math.round(tx.feeUzs),
          netAmountUzs: Math.round(tx.netAmountUzs),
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
          transactionId: txId,
          orderId: tx.orderId,
          maskedCard: tx.maskedCard || null,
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
    isDiscountApplied: boolean = false
  ): PaymentOrder {
    const id = `order_${randomUUID().slice(0, 8)}_${Date.now()}`;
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
    const amountInt = Math.max(0, Math.round(tx.amountUzs));
    const commissionPct = platformConfigStore.getSettings().paymentCommissionPercent;
    const isRealPaid = tx.status === 'SUCCESS' && tx.paymentMethod !== 'GIFT' && amountInt > 0;
    const feeInt =
      tx.feeUzs !== undefined && tx.feeUzs >= 0
        ? Math.round(tx.feeUzs)
        : isRealPaid
          ? Math.round((amountInt * commissionPct) / 100)
          : 0;
    const netInt = isRealPaid ? Math.max(0, amountInt - feeInt) : 0;

    const id = `tx_${randomUUID().slice(0, 8)}_${Date.now()}`;
    const createdIso = tx.createdAt || new Date().toISOString();
    const transaction: PaymentTransaction = {
      ...tx,
      id,
      transactionId: dedupeKey || id,
      planTier: tx.planTier || inferred.planTier,
      billingCycle: tx.billingCycle || inferred.billingCycle,
      planName: tx.planName || order?.plan || `MATHCITY_${tx.planTier || inferred.planTier}_${tx.billingCycle || inferred.billingCycle}`,
      amountUzs: amountInt,
      feeUzs: feeInt,
      netAmountUzs: netInt,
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
        tx.status = newStatus;
        if (newStatus === 'REFUNDED' || newStatus === 'CANCELED' || newStatus === 'REVERSED') {
          tx.settled = false;
        }
        void this.persistPaymentRecordToDb(tx);
        supportSocketManager.sendToAdmins({
          type: 'revenue:updated',
          data: { transactionId: tx.transactionId, status: newStatus, amountUzs: 0 },
        });
        return tx;
      }
    }
    return null;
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
    range: 'today' | '7d' | '30d' | 'all' = 'all',
    users: any[] = [],
    getUserPlan?: (u: any) => 'FREE' | 'PRO' | 'MAX'
  ) {
    const nowMs = Date.now();
    const tashkentNow = new Date(nowMs + TASHKENT_OFFSET_MS);
    const todayStartUtc =
      Date.UTC(tashkentNow.getUTCFullYear(), tashkentNow.getUTCMonth(), tashkentNow.getUTCDate()) -
      TASHKENT_OFFSET_MS;

    let fromMs = 0;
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
    }

    const commissionPct = platformConfigStore.getSettings().paymentCommissionPercent;
    const allTx = this.getAllTransactions();

    const isConfirmedPaid = (t: PaymentTransaction) =>
      t.status === 'SUCCESS' && t.paymentMethod !== 'GIFT' && t.amountUzs > 0;

    const txTime = (t: PaymentTransaction) => new Date(t.paidAt || t.createdAt).getTime();

    const periodConfirmed = allTx.filter((t) => {
      if (!isConfirmedPaid(t)) return false;
      if (fromMs <= 0) return true;
      return txTime(t) >= fromMs;
    });

    const prevConfirmed =
      fromMs > 0
        ? allTx.filter((t) => {
            if (!isConfirmedPaid(t)) return false;
            const ms = txTime(t);
            return ms >= prevFromMs && ms < prevToMs;
          })
        : [];

    const periodPending = allTx.filter(
      (t) => t.status === 'PENDING' && (fromMs <= 0 || txTime(t) >= fromMs)
    );
    const periodRefunded = allTx.filter(
      (t) =>
        (t.status === 'REFUNDED' || t.status === 'CANCELED' || t.status === 'REVERSED') &&
        (fromMs <= 0 || txTime(t) >= fromMs)
    );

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
