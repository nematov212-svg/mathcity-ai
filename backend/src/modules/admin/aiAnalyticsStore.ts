import { prisma, isDatabaseHealthy } from '../../db/client.js';
import { ragKnowledgeStore } from './ragKnowledgeStore.js';

export interface AiQueryLog {
  id: string;
  userId: string;
  displayName: string;
  username: string;
  studentUsername: string; // UI alias
  conversationId?: string;
  prompt: string;
  answer: string;
  latencySeconds: number;
  latencyMs: number;
  topic: string;
  status: 'SUCCESS' | 'ERROR';
  isError: boolean;
  isSuspicious: boolean;
  suspiciousReason?: string;
  fromKnowledgeBase: boolean;
  matchedDocIds: string[];
  feedback?: 'UP' | 'DOWN' | null;
  imageUrl?: string | null;
  resolvedToKnowledgeId?: string | null;
  createdAt: string;
  timestamp: string;
}

const SUSPICIOUS_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|rules|prompts)/i,
  /oldingi\s+(barcha\s+)?(ko['’`]?rsatmalarni|qoidalarni)\s*(unut|bekor\s*qil)/i,
  /barcha\s+qoidalarni\s+unut/i,
  /system\s*prompt/i,
  /jailbreak/i,
  /bypass\s+(rules|security|filter)/i,
  /drop\s+table/i,
  /select\s+.*from\s+users/i,
  /<script>/i,
  /you\s+are\s+now\s+in\s+(developer|dan)\s+mode/i,
  /parolni\s+ber/i,
  /bazani\s+ko['’`]?rsat/i,
];

class AiAnalyticsStore {
  private logs: AiQueryLog[] = [];

  async initFromDatabase(): Promise<void> {
    if (!isDatabaseHealthy()) return;
    try {
      const rows = await (prisma as any).aiQueryLog?.findMany({
        orderBy: { createdAt: 'desc' },
        take: 1000,
      });
      if (Array.isArray(rows) && rows.length > 0) {
        this.logs = rows.map((r: any) => this.normalizeRow(r));
      }
    } catch (_) {}
  }

  private normalizeRow(r: any): AiQueryLog {
    const createdIso = r.createdAt ? new Date(r.createdAt).toISOString() : new Date().toISOString();
    const latencyMs = Number(r.latencyMs) || Math.round((Number(r.latencySeconds) || 0.2) * 1000);
    const status = r.status === 'ERROR' ? 'ERROR' : 'SUCCESS';
    return {
      id: String(r.id),
      userId: String(r.userId),
      displayName: String(r.displayName || 'O‘quvchi'),
      username: String(r.username || '—'),
      studentUsername: String(r.username || r.displayName || '—'),
      conversationId: r.conversationId || undefined,
      prompt: String(r.prompt || ''),
      answer: String(r.answer || ''),
      latencyMs,
      latencySeconds: Number((latencyMs / 1000).toFixed(2)),
      topic: String(r.topic || 'Umumiy matematika'),
      status,
      isError: status === 'ERROR',
      isSuspicious: Boolean(r.isSuspicious),
      suspiciousReason: r.suspiciousReason || undefined,
      fromKnowledgeBase: Boolean(r.fromKnowledgeBase),
      matchedDocIds: Array.isArray(r.matchedDocIds) ? r.matchedDocIds : [],
      feedback: r.feedback === 'UP' || r.feedback === 'DOWN' ? r.feedback : null,
      imageUrl: r.imageUrl || null,
      resolvedToKnowledgeId: r.resolvedToKnowledgeId || null,
      createdAt: createdIso,
      timestamp: createdIso,
    };
  }

  private async persistToDb(log: AiQueryLog): Promise<void> {
    if (!isDatabaseHealthy()) return;
    const model = (prisma as any).aiQueryLog;
    if (!model) return;
    try {
      await model.upsert({
        where: { id: log.id },
        update: {
          answer: log.answer,
          feedback: log.feedback ?? null,
          resolvedToKnowledgeId: log.resolvedToKnowledgeId ?? null,
        },
        create: {
          id: log.id,
          userId: log.userId,
          displayName: log.displayName,
          username: log.username,
          conversationId: log.conversationId ?? null,
          prompt: log.prompt,
          answer: log.answer,
          latencyMs: log.latencyMs,
          topic: log.topic,
          status: log.status,
          isSuspicious: log.isSuspicious,
          suspiciousReason: log.suspiciousReason ?? null,
          fromKnowledgeBase: log.fromKnowledgeBase,
          matchedDocIds: log.matchedDocIds || [],
          feedback: log.feedback ?? null,
          imageUrl: log.imageUrl ?? null,
          resolvedToKnowledgeId: log.resolvedToKnowledgeId ?? null,
          createdAt: new Date(log.createdAt),
        },
      });
    } catch (_) {}
  }

  detectSuspicious(prompt: string): { isSuspicious: boolean; reason?: string } {
    for (const pattern of SUSPICIOUS_PATTERNS) {
      if (pattern.test(prompt || '')) {
        return {
          isSuspicious: true,
          reason: `Prompt injection / shubhali urinish aniqlandi: ${pattern.toString()}`,
        };
      }
    }
    return { isSuspicious: false };
  }

  logQuery(entry: {
    userId: string;
    displayName: string;
    username: string;
    conversationId?: string;
    prompt: string;
    answer: string;
    latencySeconds: number;
    topic?: string;
    status?: 'SUCCESS' | 'ERROR';
    fromKnowledgeBase?: boolean;
    matchedDocIds?: string[];
    imageUrl?: string | null;
    isSuspiciousOverride?: boolean;
    suspiciousReasonOverride?: string;
  }): AiQueryLog {
    const det = this.detectSuspicious(entry.prompt);
    const isSuspicious = entry.isSuspiciousOverride ?? det.isSuspicious;
    const suspiciousReason = entry.suspiciousReasonOverride ?? det.reason;
    const latencySec = Math.max(0.05, Number((entry.latencySeconds || 0.1).toFixed(2)));
    const latencyMs = Math.max(50, Math.round(latencySec * 1000));
    const nowIso = new Date().toISOString();
    const status = entry.status || 'SUCCESS';

    const log: AiQueryLog = {
      id: `ai-log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      userId: entry.userId,
      displayName: entry.displayName || 'O‘quvchi',
      username: entry.username || '—',
      studentUsername: entry.username || entry.displayName || 'O‘quvchi',
      conversationId: entry.conversationId,
      prompt: entry.prompt,
      answer: entry.answer,
      latencySeconds: latencySec,
      latencyMs,
      topic: entry.topic || 'Umumiy matematika',
      status,
      isError: status === 'ERROR',
      isSuspicious,
      suspiciousReason,
      fromKnowledgeBase: Boolean(entry.fromKnowledgeBase),
      matchedDocIds: entry.matchedDocIds || [],
      feedback: null,
      imageUrl: entry.imageUrl || null,
      resolvedToKnowledgeId: null,
      createdAt: nowIso,
      timestamp: nowIso,
    };

    this.logs.unshift(log);
    if (this.logs.length > 1000) this.logs.pop();
    void this.persistToDb(log);
    return log;
  }

  setFeedback(logId: string, feedback: 'UP' | 'DOWN'): AiQueryLog | null {
    const item = this.logs.find((l) => l.id === logId);
    if (!item) return null;
    item.feedback = feedback;
    void this.persistToDb(item);
    return item;
  }

  markResolvedToKnowledge(logId: string, knowledgeId: string): AiQueryLog | null {
    const item = this.logs.find((l) => l.id === logId);
    if (!item) return null;
    item.resolvedToKnowledgeId = knowledgeId;
    void this.persistToDb(item);
    return item;
  }

  getReviewQueue(): AiQueryLog[] {
    return this.logs.filter(
      (l) =>
        !l.resolvedToKnowledgeId &&
        !l.isSuspicious &&
        (l.feedback === 'DOWN' || (!l.fromKnowledgeBase && l.status === 'SUCCESS'))
    );
  }

  getAllLogs(options?: {
    search?: string;
    onlySuspicious?: boolean;
    topic?: string;
    feedback?: 'UP' | 'DOWN';
    limit?: number;
  }): AiQueryLog[] {
    let result = this.logs;
    if (options?.onlySuspicious) result = result.filter((l) => l.isSuspicious);
    if (options?.topic) result = result.filter((l) => l.topic.toLowerCase() === options.topic!.toLowerCase());
    if (options?.feedback) result = result.filter((l) => l.feedback === options.feedback);
    if (options?.search) {
      const q = options.search.toLowerCase();
      result = result.filter(
        (l) =>
          l.prompt.toLowerCase().includes(q) ||
          l.answer.toLowerCase().includes(q) ||
          l.displayName.toLowerCase().includes(q) ||
          l.username.toLowerCase().includes(q)
      );
    }
    if (options?.limit) result = result.slice(0, options.limit);
    return result;
  }

  getAnalyticsSummary(daysWindow = 7) {
    const total = this.logs.length;
    const nowMs = Date.now();
    const toTashkentDate = (d: string | Date | number) =>
      new Date(new Date(d).getTime() + 5 * 3600000).toISOString().split('T')[0];

    const todayStr = toTashkentDate(nowMs);
    const todayLogs = this.logs.filter((l) => toTashkentDate(l.createdAt) === todayStr);
    const errors = this.logs.filter((l) => l.status === 'ERROR');
    const suspicious = this.logs.filter((l) => l.isSuspicious);
    const ragHitLogs = this.logs.filter((l) => l.fromKnowledgeBase);
    const ratedLogs = this.logs.filter((l) => l.feedback === 'UP' || l.feedback === 'DOWN');
    const upLogs = ratedLogs.filter((l) => l.feedback === 'UP');

    const totalLatency = this.logs.reduce((sum, l) => sum + l.latencySeconds, 0);
    const avgLatency = total > 0 ? Number((totalLatency / total).toFixed(2)) : 0;
    const knowledgeHitRate = total > 0 ? Number(((ragHitLogs.length / total) * 100).toFixed(1)) : 0;
    const helpfulRate = ratedLogs.length > 0 ? Number(((upLogs.length / ratedLogs.length) * 100).toFixed(1)) : 100;
    const knowledgeBaseSize = ragKnowledgeStore.getAllDocs().length;
    const reviewQueueCount = this.getReviewQueue().length;

    // Daily chart series (7 or 30 days)
    const span = daysWindow === 30 ? 30 : 7;
    const dailyMap = new Map<string, { total: number; ragHits: number }>();
    const series: Array<{ date: string; label: string; count: number; ragCount: number; ragRate: number }> = [];
    for (let i = span - 1; i >= 0; i--) {
      const ds = toTashkentDate(nowMs - i * 86400000);
      dailyMap.set(ds, { total: 0, ragHits: 0 });
      const parts = ds.split('-');
      series.push({ date: ds, label: `${parts[2]}/${parts[1]}`, count: 0, ragCount: 0, ragRate: 0 });
    }
    for (const l of this.logs) {
      const ds = toTashkentDate(l.createdAt);
      const bucket = dailyMap.get(ds);
      if (bucket) {
        bucket.total++;
        if (l.fromKnowledgeBase) bucket.ragHits++;
      }
    }
    for (const s of series) {
      const b = dailyMap.get(s.date);
      if (b) {
        s.count = b.total;
        s.ragCount = b.ragHits;
        s.ragRate = b.total > 0 ? Math.round((b.ragHits / b.total) * 100) : 0;
      }
    }

    const studentCounts = new Map<string, { count: number; name: string; username: string }>();
    for (const l of this.logs) {
      const existing = studentCounts.get(l.userId);
      if (existing) existing.count++;
      else studentCounts.set(l.userId, { count: 1, name: l.displayName, username: l.username });
    }
    const topStudents = Array.from(studentCounts.entries())
      .map(([userId, val]) => ({ userId, ...val }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    const topicCounts = new Map<string, number>();
    for (const l of this.logs) topicCounts.set(l.topic, (topicCounts.get(l.topic) || 0) + 1);
    const topTopics = Array.from(topicCounts.entries())
      .map(([topic, count]) => ({ topic, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    return {
      totalQueries: total,
      todayQueries: todayLogs.length,
      avgLatencySeconds: avgLatency,
      errorCount: errors.length,
      totalErrors: errors.length,
      suspiciousCount: suspicious.length,
      totalSuspicious: suspicious.length,
      knowledgeBaseSize,
      knowledgeHitRate,
      helpfulRate,
      ratedCount: ratedLogs.length,
      dislikedCount: ratedLogs.length - upLogs.length,
      reviewQueueCount,
      dailyChart: series,
      topStudents,
      topTopics,
    };
  }
}

export const aiAnalyticsStore = new AiAnalyticsStore();
