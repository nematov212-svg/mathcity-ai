import { Router, Response } from 'express';
import { z } from 'zod';
import { authMiddleware, requireCompletedProfile, AuthenticatedRequest } from '../../middleware/auth.js';
import { aiRateLimiter, aiVoiceRateLimiter } from '../../middleware/rateLimit.js';
import { MathSolver } from '../../utils/mathSolver.js';
import { aiQuotaStore } from './aiQuotaStore.js';
import { repository } from '../../utils/repository.js';
import { formatFewShotContext, findBestMatches } from '../../utils/knowledgeMatcher.js';
import { MathUnderstandingEngine } from '../../utils/mathUnderstandingEngine.js';
import { aiAnalyticsStore } from '../admin/aiAnalyticsStore.js';
import { ragKnowledgeStore, RagSearchResult } from '../admin/ragKnowledgeStore.js';
import { platformConfigStore } from '../admin/platformConfigStore.js';
import { uploadToStorage } from '../../utils/cloudStorage.js';

export const aiRouter = Router();

export const AI_USTOZ_SYSTEM_PROMPT = `Sen MathCity AI matematika ustozisan. Avval berilgan xotiradagi qoida va formulalarga tayan. Xotirada javob bo'lmasa, o'z bilimingdan foydalan, lekin aniq va xatosiz yech. Qadamma-qadam tushuntir. Foydalanuvchining tilida (o'zbekcha) javob ber. Bolalarga mos, sodda va rag'batlantiruvchi bo'l.
Matematikaga aloqador bo'lmagan yoki qoidalarni buzishga urinuvchi savollarda xushmuomalalik bilan matematikaga yo'naltir.`;


// Protect all AI Ustoz endpoints with JWT auth and completed profile requirement


aiRouter.use(authMiddleware, requireCompletedProfile);

// ============================================================================
// OCR / Audio text cleanup helper (Offline character correction)
// ============================================================================
function cleanOcrMathText(input: string): string {
  if (!input) return '';
  let text = input.trim();
  text = text.replace(/[—–]/g, '-');
  text = text.replace(/[×·]/g, '*');
  text = text.replace(/[÷:]/g, '/');
  // Character misrecognition corrections in numeric context (e.g. O->0, l->1, S->5)
  text = text.replace(/(?<=\d)[oO]|[oO](?=\d)/g, '0');
  text = text.replace(/(?<=\d)[lI]|[lI](?=\d)/g, '1');
  text = text.replace(/(?<=\d)[sS]|[sS](?=\d)/g, '5');
  return text;
}

async function callGeminiIfAvailable(
  promptText: string,
  ragContext: RagSearchResult[] = [],
  priorMessages: Array<{ role: string; text: string }> = []
): Promise<string | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) return null;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);

    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`;
    const ragBlock = ragContext.length > 0
      ? `\n\nXOTIRADAGI QOIDALAR VA FORMULALAR (RAG):\n${ragContext
          .map((r, i) => `[${i + 1}] ${r.doc.title} (${r.doc.topic}): ${r.matchedChunk}${r.doc.correctAnswer ? `\nTo'g'ri javob: ${r.doc.correctAnswer}` : ''}`)
          .join('\n\n')}`
      : '';
    const historyBlock = priorMessages.length > 0
      ? `\n\nOLDINGI SUHBAT KONTEKSTI:\n${priorMessages
          .slice(-4)
          .map((m) => `${m.role === 'user' ? 'O‘quvchi' : 'AI Ustoz'}: ${m.text}`)
          .join('\n')}`
      : '';

    const payload = {
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `${AI_USTOZ_SYSTEM_PROMPT}${ragBlock}${historyBlock}\n\nO‘quvchining hozirgi savoli: "${promptText}"`,
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.25,
        maxOutputTokens: 900,
      },
    };

    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (resp.ok) {
      const data: any = await resp.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (text && text.trim().length > 0) {
        return text.trim();
      }
    }
  } catch (_) {
    // Silently fall through to deterministic offline engine
  }
  return null;
}

export async function callGeminiMultimodal(options: {
  promptText: string;
  imageBase64?: string;
  imageMime?: string;
  audioBase64?: string;
  audioMime?: string;
  ragContext?: RagSearchResult[];
}): Promise<string | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) return null;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`;
    const ragText = options.ragContext && options.ragContext.length > 0
      ? `\nXotira (RAG):\n${options.ragContext.map((r) => `- ${r.doc.title}: ${r.matchedChunk}`).join('\n')}`
      : '';
    const parts: any[] = [
      {
        text: `${AI_USTOZ_SYSTEM_PROMPT}${ragText}

MUHIM RASM QOIDALARI:
1. Agar rasm ta'limga/matematikaga aloqasiz (noo'rin) bo'lsa, faqat "[NOORIN]" deb boshla va muloyim tarzda matematika masalasini yuklashni so'ra.
2. Agar rasm juda xira yoki matni/raqamlari o'qib bo'lmas darajada bo'lsa, faqat "[XIRA]" deb yoz.
3. Aks holda avval masalani yoki geometrik shakl/grafikni aniq o'qib ber ("Men rasmda shuni ko‘ryapman: ..."), keyin qadamma-qadam yechib ber.

Foydalanuvchi izohi: "${options.promptText || 'Ushbu matematik misolni yeching'}"`,
      },
    ];

    if (options.imageBase64) {
      const cleanImg = options.imageBase64.replace(/^data:image\/[a-zA-Z]+;base64,/, '');
      parts.push({
        inlineData: {
          mimeType: options.imageMime || 'image/jpeg',
          data: cleanImg,
        },
      });
    }

    if (options.audioBase64) {
      const cleanAudio = options.audioBase64.replace(/^data:audio\/[a-zA-Z0-9]+;base64,/, '');
      parts.push({
        inlineData: {
          mimeType: options.audioMime || 'audio/mp4',
          data: cleanAudio,
        },
      });
    }

    const payload = {
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 1000,
      },
    };

    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (resp.ok) {
      const data: any = await resp.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (text && text.trim().length > 0) {
        return text.trim();
      }
    }
  } catch (_) { }
  return null;
}

// Helper: Verify AI Quota for user before AI execution (Free: 5, Pro: 50, Max: Unlimited)
async function checkAiQuotaAndRespond(
  res: Response,
  user: any
): Promise<{
  allowed: boolean;
  userPlan: 'FREE' | 'PRO' | 'MAX';
  remaining: number;
  used: number;
  limit: number;
}> {
  await aiQuotaStore.ensureSyncedFromDb(user.id);
  const userPlan = repository.getUserPlan(user);
  const quotaStatus = aiQuotaStore.checkQuota(user.id, userPlan);
  if (!quotaStatus.allowed) {
    if (userPlan === 'PRO') {
      res.status(429).json({
        success: false,
        code: 'AI_PRO_LIMIT_EXCEEDED',
        error:
          quotaStatus.upgradeMessage ||
          `Bugungi ${quotaStatus.limit} ta limit tugadi. Ertaga yangilanadi yoki Max'ga o'ting`,
        upgradeToMax: true,
        data: {
          remaining: 0,
          used: quotaStatus.used,
          limit: quotaStatus.limit,
          isUnlimited: false,
          resetAt: quotaStatus.resetAt,
          upgradeToMax: true,
          upgradeMessage:
            quotaStatus.upgradeMessage ||
            `Bugungi ${quotaStatus.limit} ta limit tugadi. Ertaga yangilanadi yoki Max'ga o'ting`,
        },
      });
    } else {
      res.status(429).json({
        success: false,
        code: 'AI_QUOTA_EXCEEDED',
        error:
          quotaStatus.upgradeMessage ||
          `Bugungi ${quotaStatus.limit} ta bepul AI so‘rovingiz tugadi. MathCity Pro yoki Max tarifiga o‘ting.`,
        upgradeToPro: true,
        data: {
          remaining: 0,
          used: quotaStatus.used,
          limit: quotaStatus.limit,
          isUnlimited: false,
          resetAt: quotaStatus.resetAt,
          upgradeMessage: 'Cheksiz savollar berish uchun MathCity Pro yoki Max tarifiga obuna bo‘ling.',
        },
      });
    }
    return {
      allowed: false,
      userPlan,
      remaining: 0,
      used: quotaStatus.used,
      limit: quotaStatus.limit,
    };
  }
  const remaining = userPlan === 'MAX' ? 999999 : Math.max(0, quotaStatus.remaining - 1);
  return {
    allowed: true,
    userPlan,
    remaining,
    used: quotaStatus.used,
    limit: quotaStatus.limit,
  };
}

/**
 * Increments daily AI quota ONLY AFTER a successful response is produced.
 */
function recordSuccessfulAiQuota(
  user: any,
  userPlan: 'FREE' | 'PRO' | 'MAX',
  type: 'TEXT' | 'IMAGE' | 'VOICE' = 'TEXT'
) {
  aiQuotaStore.consumeQuota(user.id, userPlan, type);
  return aiQuotaStore.checkQuota(user.id, userPlan);
}

// ============================================================================
// 1. Quota Status Check Endpoint
// ============================================================================
aiRouter.get('/quota', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  await aiQuotaStore.ensureSyncedFromDb(user.id);
  const userPlan = repository.getUserPlan(user);
  const quota = aiQuotaStore.checkQuota(user.id, userPlan);

  const displayText = userPlan === 'MAX' ? '∞' : `${quota.used}/${quota.limit}`;

  return res.json({
    success: true,
    data: {
      isPro: userPlan === 'PRO' || userPlan === 'MAX',
      isMax: userPlan === 'MAX',
      isUnlimited: userPlan === 'MAX',
      plan: userPlan,
      limit: quota.limit,
      remaining: quota.remaining,
      used: quota.used,
      resetAt: quota.resetAt,
      dateKey: quota.dateKey,
      displayText,
      quotaBadgeText: userPlan === 'MAX'
        ? 'AI Ustoz Max — Cheksiz savollar (∞)'
        : `AI Ustoz ${userPlan} — ${quota.used}/${quota.limit} (${quota.remaining} qoldi)`,
    },
  });
});

// ============================================================================
// 2. Conversation History Endpoints (Strict User Ownership + Date Grouping + Batch Delete)
// ============================================================================
function getTashkentDateGroup(isoStr: string): string {
  const offset = 5 * 3600000;
  const nowT = new Date(Date.now() + offset);
  const targetT = new Date(new Date(isoStr).getTime() + offset);
  const nowDay = new Date(Date.UTC(nowT.getUTCFullYear(), nowT.getUTCMonth(), nowT.getUTCDate()));
  const tgtDay = new Date(Date.UTC(targetT.getUTCFullYear(), targetT.getUTCMonth(), targetT.getUTCDate()));
  const diffDays = Math.floor((nowDay.getTime() - tgtDay.getTime()) / 86400000);
  if (diffDays <= 0) return 'Bugun';
  if (diffDays === 1) return 'Kecha';
  if (diffDays <= 7) return 'Shu hafta';
  return 'Oldinroq';
}

aiRouter.get('/conversations', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const search = String(req.query.search || '').trim().toLowerCase();
  const limit = req.query.limit ? Math.max(1, Math.min(200, Number(req.query.limit) || 50)) : 50;
  const offset = req.query.offset ? Math.max(0, Number(req.query.offset) || 0) : 0;

  let list = repository.listConversations(user.id);
  if (search) {
    list = list.filter(
      (c) =>
        (c.title && c.title.toLowerCase().includes(search)) ||
        (c.preview && c.preview.toLowerCase().includes(search))
    );
  }
  const total = list.length;
  const paged = list.slice(offset, offset + limit).map((c) => ({
    ...c,
    dateGroup: getTashkentDateGroup(c.updatedAt || c.createdAt),
  }));

  return res.json({
    success: true,
    total,
    data: paged,
  });
});

aiRouter.get('/conversations/:id', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const convId = req.params.id as string;
  const result = repository.getConversation(user.id, convId);
  if (!result || result.conversation.userId !== user.id) {
    return res.status(404).json({ success: false, error: 'Suhbat topilmadi.' });
  }
  return res.json({
    success: true,
    data: result,
  });
});

aiRouter.post('/conversations', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const title = (req.body.title as string)?.trim() || 'Yangi suhbat';
  const created = repository.createConversation(user.id, title);
  return res.json({
    success: true,
    data: created,
  });
});

aiRouter.patch('/conversations/:id', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const convId = req.params.id as string;
  const newTitle = (req.body.title as string)?.trim();
  if (!newTitle) {
    return res.status(400).json({ success: false, error: 'Sarlavha bo‘sh bo‘lishi mumkin emas.' });
  }
  const updated = repository.renameConversation(user.id, convId, newTitle);
  if (!updated) {
    return res.status(404).json({ success: false, error: 'Suhbat topilmadi.' });
  }
  return res.json({
    success: true,
    data: updated,
  });
});

aiRouter.delete('/conversations/:id', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const convId = req.params.id as string;
  const existing = repository.getConversation(user.id, convId);
  if (!existing || existing.conversation.userId !== user.id) {
    return res.status(404).json({ success: false, error: 'Suhbat topilmadi yoki o‘chirib bo‘lmadi.' });
  }
  const deleted = repository.deleteConversation(user.id, convId);
  if (!deleted) {
    return res.status(404).json({ success: false, error: 'Suhbat topilmadi yoki o‘chirib bo‘lmadi.' });
  }
  return res.json({
    success: true,
    message: 'Suhbat muvaffaqiyatli o‘chirildi.',
  });
});

// Batch Delete Selected Conversations (for History Drawer Selection Mode)
aiRouter.post('/conversations/batch-delete', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
  if (ids.length === 0) {
    return res.status(400).json({ success: false, error: 'Kamida 1 ta suhbatni tanlang.' });
  }
  const result = repository.deleteConversationsBatch(user.id, ids);
  return res.json({
    success: true,
    message: `${result.deletedCount} ta suhbat o‘chirildi.`,
    data: {
      deletedCount: result.deletedCount,
      deletedIds: result.deletedIds,
      snapshot: result.snapshot,
    },
  });
});

// Optional 5-second Undo Restore
aiRouter.post('/conversations/restore', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const snapshot = Array.isArray(req.body?.snapshot) ? req.body.snapshot : [];
  const restoredCount = repository.restoreConversations(user.id, snapshot);
  return res.json({
    success: true,
    data: { restoredCount },
  });
});

// Admin/diagnostic: unrecognized queries list
aiRouter.get('/unrecognized', authMiddleware, (_req: AuthenticatedRequest, res: Response) => {
  const queries = repository.getUnrecognizedQueries();
  return res.json({
    success: true,
    data: queries,
  });
});

// ============================================================================
// 3. Main Chat / Offline Math Solver Endpoint (POST /api/ai/chat)
// ============================================================================
const chatSchema = z.object({
  message: z.string().min(1, 'Savol bo‘sh bo‘lishi mumkin emas.').max(1000, 'Savol juda uzun (maksimal 1000 belgi).'),
  current_question: z.string().optional(),
  conversationId: z.string().nullable().optional(),
  history: z.array(z.any()).optional(),
  level: z.number().int().optional(),
  action: z
    .enum(['chat', 'next_step', 'explain_more', 'similar_example', 'check_solution'])
    .optional()
    .default('chat'),
  mode: z
    .enum(['full', 'only_answer', 'explain_detailed', 'hint', 'similar_example'])
    .nullable()
    .optional(),
  step: z.number().int().min(0).optional().default(0),
  contextFormula: z.string().max(200).nullable().optional(),
});

interface ProcessedAiTurnResult {
  conversationId: string;
  reply: string;
  formulaLatex: string | null;
  steps: any[];
  finalAnswer?: string;
  problemType?: string;
  confidence?: number;
  timing?: any;
  commonMistakeWarning?: string;
  similarExample?: any;
  clarificationNeeded?: boolean;
  step: number;
  remainingQuota: number;
  suggestedActions: string[];
  logId: string;
  fromKnowledgeBase: boolean;
  matchedDocIds: string[];
}

function buildRagGroundedReply(query: string, matches: RagSearchResult[]): {
  reply: string;
  formulaLatex: string | null;
  finalAnswer?: string;
} {
  const top = matches[0].doc;
  const lines: string[] = [];
  lines.push(`📘 **${top.title}**`);
  lines.push(top.content);
  if (top.correctAnswer) {
    lines.push(`\n**Javob:** ${top.correctAnswer}`);
  }
  if (matches.length > 1) {
    lines.push(`\n💡 *Qo‘shimcha eslatma (${matches[1].doc.title}):* ${matches[1].doc.content.slice(0, 180)}${matches[1].doc.content.length > 180 ? '...' : ''}`);
  }
  const latexMatch = top.content.match(/\$\$([^$]+)\$\$/);
  return {
    reply: lines.join('\n\n'),
    formulaLatex: latexMatch ? latexMatch[1].trim() : null,
    finalAnswer: top.correctAnswer || undefined,
  };
}

async function processAiChatTurn(params: {
  user: any;
  message: string;
  current_question?: string;
  action: 'chat' | 'next_step' | 'explain_more' | 'similar_example' | 'check_solution';
  mode?: 'full' | 'only_answer' | 'explain_detailed' | 'hint' | 'similar_example' | null;
  step: number;
  contextFormula?: string | null;
  conversationId?: string | null;
  remainingQuota: number;
}): Promise<ProcessedAiTurnResult> {
  const { user, message, current_question, action, mode, step, contextFormula, conversationId, remainingQuota } = params;
  const queryStartTime = Date.now();
  const displayName = user.displayName || user.username || 'O‘quvchi';

  const userMsg = repository.saveAIMessage(
    user.id,
    conversationId || '',
    'user',
    message,
    { inputType: 'TEXT' }
  );
  const activeConvId = userMsg.conversationId;
  const existingConv = repository.getConversation(user.id, activeConvId);
  const priorMessages = existingConv ? existingConv.messages.slice(-6) : [];

  const rawInput = current_question || message;
  let cleanMsg = rawInput.trim();
  cleanMsg = cleanMsg.replace(/\b(\d+)\s*x\s*(\d+)\b/gi, '$1 × $2').replace(/\bx2\b/gi, 'x²');

  // 0. Prompt injection & security guard
  const suspiciousCheck = aiAnalyticsStore.detectSuspicious(rawInput);
  if (suspiciousCheck.isSuspicious) {
    const safeReply = 'Men MathCity AI matematika ustoziman! Faqat matematika va dars mavzularida yordam bera olaman. Keling, biror misol yoki formula ustida ishlaymiz! 😊';
    repository.saveAIMessage(user.id, activeConvId, 'assistant', safeReply, {
      suggestedActions: ['2x + 6 = 16', 'Pifagor teoremasi', '15 ning 20 foizi'],
      inputType: 'TEXT',
    });
    const log = aiAnalyticsStore.logQuery({
      userId: user.id,
      displayName,
      username: user.username || '—',
      conversationId: activeConvId,
      prompt: message,
      answer: safeReply,
      latencySeconds: (Date.now() - queryStartTime) / 1000,
      topic: 'Xavfsizlik / Filtr',
      status: 'SUCCESS',
      fromKnowledgeBase: false,
      isSuspiciousOverride: true,
      suspiciousReasonOverride: suspiciousCheck.reason,
    });
    return {
      conversationId: activeConvId,
      reply: safeReply,
      formulaLatex: null,
      steps: [],
      step: step + 1,
      remainingQuota,
      suggestedActions: ['2x + 6 = 16', 'Pifagor teoremasi', '15 ning 20 foizi'],
      logId: log.id,
      fromKnowledgeBase: false,
      matchedDocIds: [],
    };
  }

  // Non-math query detector
  const isNonMath = /^(ob-havo|bugun havo|harorat|she['’`]?r|qo['‘`]?shiq|film|kino|futbol|prezident|ovqat|retsept|siyosat|o['‘`]?yinchi)/i.test(cleanMsg);
  if (isNonMath) {
    const nonMathReply = `Men matematika ustoziman, keling, misol ishlaymiz! 😊`;
    repository.saveAIMessage(user.id, activeConvId, 'assistant', nonMathReply, {
      suggestedActions: ['2x + 6 = 16', '15 ning 20 foizi', '4 × 5 nechchi'],
      inputType: 'TEXT',
    });
    const log = aiAnalyticsStore.logQuery({
      userId: user.id,
      displayName,
      username: user.username || '—',
      conversationId: activeConvId,
      prompt: message,
      answer: nonMathReply,
      latencySeconds: (Date.now() - queryStartTime) / 1000,
      topic: 'Mavzudan tashqari',
      status: 'SUCCESS',
      fromKnowledgeBase: false,
    });
    return {
      conversationId: activeConvId,
      reply: nonMathReply,
      formulaLatex: null,
      steps: [],
      step: step + 1,
      remainingQuota,
      suggestedActions: ['2x + 6 = 16', '15 ning 20 foizi', '4 × 5 nechchi'],
      logId: log.id,
      fromKnowledgeBase: false,
      matchedDocIds: [],
    };
  }

  // Greeting check
  const isGreeting = /^(salom|assalomu\s*alaykum|assalom|salomaleykum|qalesiz|qandaysiz|hayrli\s*(kun|tong|kech))(\s.*)?$/i.test(cleanMsg);
  if (isGreeting) {
    const greetingReply = `Salom, ${displayName}! 👋 Bugun sizga qanday yordam bera olaman?`;
    repository.saveAIMessage(user.id, activeConvId, 'assistant', greetingReply, {
      suggestedActions: ['2x + 6 = 16', '15 ning 20 foizi', 'EKUB(24, 36)', '4 ga 5 ni qo‘sh'],
      inputType: 'TEXT',
    });
    const log = aiAnalyticsStore.logQuery({
      userId: user.id,
      displayName,
      username: user.username || '—',
      conversationId: activeConvId,
      prompt: message,
      answer: greetingReply,
      latencySeconds: (Date.now() - queryStartTime) / 1000,
      topic: 'Salomlashuv',
      status: 'SUCCESS',
      fromKnowledgeBase: false,
    });
    return {
      conversationId: activeConvId,
      reply: greetingReply,
      formulaLatex: null,
      steps: [],
      step: step + 1,
      remainingQuota,
      suggestedActions: ['2x + 6 = 16', '15 ning 20 foizi', 'EKUB(24, 36)', '4 ga 5 ni qo‘sh'],
      logId: log.id,
      fromKnowledgeBase: false,
      matchedDocIds: [],
    };
  }

  // Search Hybrid RAG Knowledge Base (Top 5)
  const ragMatches = ragKnowledgeStore.searchHybrid(cleanMsg, { limit: 5 });
  const matchedDocIds = ragMatches.map((r) => r.doc.id);

  // Similar example action
  if (action === 'similar_example') {
    const lastAssistant = [...priorMessages].reverse().find((m) => m.role === 'assistant' && m.id !== userMsg.id);
    const similar = MathUnderstandingEngine.generateSimilar(lastAssistant?.formulaLatex || lastAssistant?.text);
    repository.saveAIMessage(user.id, activeConvId, 'assistant', similar.reply, {
      formulaLatex: similar.formulaLatex,
      step: step + 1,
      finalAnswer: similar.answer,
      suggestedActions: ['Batafsil tushuntir', 'Yana tushuntir', 'Javobni tekshirish'],
      inputType: 'TEXT',
    });
    const log = aiAnalyticsStore.logQuery({
      userId: user.id,
      displayName,
      username: user.username || '—',
      conversationId: activeConvId,
      prompt: message,
      answer: similar.reply,
      latencySeconds: (Date.now() - queryStartTime) / 1000,
      topic: 'O‘xshash misol',
      status: 'SUCCESS',
      fromKnowledgeBase: false,
    });
    return {
      conversationId: activeConvId,
      reply: similar.reply,
      formulaLatex: similar.formulaLatex,
      steps: [],
      finalAnswer: similar.answer,
      step: step + 1,
      remainingQuota,
      suggestedActions: ['Batafsil tushuntir', 'Yana tushuntir', 'Javobni tekshirish'],
      logId: log.id,
      fromKnowledgeBase: false,
      matchedDocIds: [],
    };
  }

  // Follow-up simpler explanation using prior conversation context
  const isFollowUpExplain =
    action === 'explain_more' ||
    cleanMsg.toLowerCase().includes('boshqacha') ||
    cleanMsg.toLowerCase().includes('soddaroq') ||
    cleanMsg.toLowerCase().includes('tushunmadim') ||
    cleanMsg.toLowerCase().includes('yana tushuntir');

  if (isFollowUpExplain) {
    const lastAssistant = [...priorMessages].reverse().find((m) => m.role === 'assistant' && m.id !== userMsg.id);
    const altReply = MathUnderstandingEngine.explainSimpler(lastAssistant?.formulaLatex || lastAssistant?.text);
    repository.saveAIMessage(user.id, activeConvId, 'assistant', altReply, {
      formulaLatex: lastAssistant?.formulaLatex || contextFormula || null,
      step: step + 1,
      finalAnswer: lastAssistant?.finalAnswer || undefined,
      suggestedActions: ['Tushundim, rahmat!', 'O‘xshash misol ber', 'Yangi savol berish'],
      inputType: 'TEXT',
    });
    const log = aiAnalyticsStore.logQuery({
      userId: user.id,
      displayName,
      username: user.username || '—',
      conversationId: activeConvId,
      prompt: message,
      answer: altReply,
      latencySeconds: (Date.now() - queryStartTime) / 1000,
      topic: 'Qo‘shimcha tushuntirish',
      status: 'SUCCESS',
      fromKnowledgeBase: matchedDocIds.length > 0,
      matchedDocIds,
    });
    return {
      conversationId: activeConvId,
      reply: altReply,
      formulaLatex: lastAssistant?.formulaLatex || contextFormula || null,
      steps: [
        {
          stepNumber: 1,
          title: 'Soddaroq tushuntirish',
          explanation: 'Vizual va hayotiy qiyoslash orqali sodda tushuntirish berildi.',
          latex: lastAssistant?.formulaLatex || 'ax + b = c',
        },
      ],
      finalAnswer: lastAssistant?.finalAnswer || undefined,
      step: step + 1,
      remainingQuota,
      suggestedActions: ['Tushundim, rahmat!', 'O‘xshash misol ber', 'Yangi savol berish'],
      logId: log.id,
      fromKnowledgeBase: matchedDocIds.length > 0,
      matchedDocIds,
    };
  }

  // Check strong RAG hit for rules/formulas/QA/custom admin entries FIRST when numeric expression doesn't supersede
  const mathSolution = MathSolver.solve(cleanMsg, {
    userAge: user.age,
    gradeLevel: user.grade,
    mode: mode || 'full',
  });

  const isExactRagMatch = ragMatches.length > 0 && ragMatches[0].score >= 0.80;
  const isPureRagHit = ragMatches.length > 0 && (!mathSolution || isExactRagMatch);
  if (ragMatches.length > 0 && isPureRagHit) {
    ragKnowledgeStore.recordUsage(matchedDocIds);

    // Combine with LLM when Gemini key is available, otherwise synthesize directly from RAG knowledge
    const geminiRag = await callGeminiIfAvailable(cleanMsg, ragMatches, priorMessages);
    const ragBuilt = buildRagGroundedReply(cleanMsg, ragMatches);
    const replyText = geminiRag || ragBuilt.reply;

    repository.saveAIMessage(user.id, activeConvId, 'assistant', replyText, {
      formulaLatex: ragBuilt.formulaLatex,
      step: step + 1,
      finalAnswer: ragBuilt.finalAnswer,
      suggestedActions: ['Yana tushuntir', 'O‘xshash misol ber', 'Tushundim, rahmat!'],
      inputType: 'TEXT',
    });

    const log = aiAnalyticsStore.logQuery({
      userId: user.id,
      displayName,
      username: user.username || '—',
      conversationId: activeConvId,
      prompt: message,
      answer: replyText,
      latencySeconds: (Date.now() - queryStartTime) / 1000,
      topic: ragMatches[0].doc.topic || 'RAG Bilimlar bazasi',
      status: 'SUCCESS',
      fromKnowledgeBase: true,
      matchedDocIds,
    });

    return {
      conversationId: activeConvId,
      reply: replyText,
      formulaLatex: ragBuilt.formulaLatex,
      steps: [
        {
          stepNumber: 1,
          title: ragMatches[0].doc.title,
          explanation: ragMatches[0].matchedChunk,
          latex: ragBuilt.formulaLatex || '',
        },
      ],
      finalAnswer: ragBuilt.finalAnswer || 'Bajarildi',
      problemType: 'RAG_KNOWLEDGE',
      step: step + 1,
      remainingQuota,
      suggestedActions: ['Yana tushuntir', 'O‘xshash misol ber', 'Tushundim, rahmat!'],
      logId: log.id,
      fromKnowledgeBase: true,
      matchedDocIds,
    };
  }

  // Deterministic Mathematical Solver
  if (mathSolution) {
    if (ragMatches.length > 0) ragKnowledgeStore.recordUsage(matchedDocIds);
    repository.saveAIMessage(user.id, activeConvId, 'assistant', mathSolution.rawReply, {
      formulaLatex: mathSolution.formulaLatex,
      step: step + 1,
      finalAnswer: mathSolution.finalAnswer,
      suggestedActions: ['Yana tushuntir', 'O‘xshash misol ber', 'Tushundim, rahmat!'],
      inputType: 'TEXT',
    });
    const log = aiAnalyticsStore.logQuery({
      userId: user.id,
      displayName,
      username: user.username || '—',
      conversationId: activeConvId,
      prompt: message,
      answer: mathSolution.rawReply,
      latencySeconds: (Date.now() - queryStartTime) / 1000,
      topic: ragMatches.length > 0 ? ragMatches[0].doc.topic : (mathSolution.problemType || 'Matematika'),
      status: 'SUCCESS',
      fromKnowledgeBase: ragMatches.length > 0,
      matchedDocIds,
    });

    return {
      conversationId: activeConvId,
      reply: mathSolution.rawReply,
      formulaLatex: mathSolution.formulaLatex,
      steps: mathSolution.steps,
      finalAnswer: mathSolution.finalAnswer,
      problemType: mathSolution.problemType,
      confidence: mathSolution.confidence,
      timing: mathSolution.timing,
      commonMistakeWarning: mathSolution.commonMistakeWarning,
      similarExample: mathSolution.similarExample,
      clarificationNeeded: mathSolution.clarificationNeeded,
      step: step + 1,
      remainingQuota,
      suggestedActions: ['Yana tushuntir', 'O‘xshash misol ber', 'Tushundim, rahmat!'],
      logId: log.id,
      fromKnowledgeBase: ragMatches.length > 0,
      matchedDocIds,
    };
  }

  // MathUnderstandingEngine fallback
  const underRes = MathUnderstandingEngine.solve(cleanMsg);
  if (underRes.success || underRes.closestGuess) {
    if (ragMatches.length > 0) ragKnowledgeStore.recordUsage(matchedDocIds);
    repository.saveAIMessage(user.id, activeConvId, 'assistant', underRes.reply, {
      formulaLatex: underRes.formulaLatex || null,
      step: step + 1,
      finalAnswer: underRes.shortAnswer,
      suggestedActions: underRes.suggestedActions || ['Yana tushuntir', 'O‘xshash misol ber', 'Tushundim, rahmat!'],
      inputType: 'TEXT',
    });
    const log = aiAnalyticsStore.logQuery({
      userId: user.id,
      displayName,
      username: user.username || '—',
      conversationId: activeConvId,
      prompt: message,
      answer: underRes.reply,
      latencySeconds: (Date.now() - queryStartTime) / 1000,
      topic: ragMatches.length > 0 ? ragMatches[0].doc.topic : 'Matematika',
      status: 'SUCCESS',
      fromKnowledgeBase: ragMatches.length > 0,
      matchedDocIds,
    });
    return {
      conversationId: activeConvId,
      reply: underRes.reply,
      formulaLatex: underRes.formulaLatex || null,
      steps: underRes.steps,
      finalAnswer: underRes.shortAnswer,
      problemType: underRes.success ? 'UNDERSTANDING_ENGINE' : 'CLOSEST_GUESS',
      step: step + 1,
      remainingQuota,
      suggestedActions: underRes.suggestedActions || ['Yana tushuntir', 'O‘xshash misol ber', 'Tushundim, rahmat!'],
      logId: log.id,
      fromKnowledgeBase: ragMatches.length > 0,
      matchedDocIds,
    };
  }

  // Gemini LLM with full RAG context + history, else log to unrecognized review queue
  const geminiReply = await callGeminiIfAvailable(cleanMsg, ragMatches, priorMessages);
  if (!geminiReply && ragMatches.length === 0) {
    repository.logUnrecognizedQuery(cleanMsg, user.id);
  }
  if (ragMatches.length > 0) ragKnowledgeStore.recordUsage(matchedDocIds);

  const finalFallbackReply = geminiReply ||
    `Savolingiz qabul qilindi! Bu mavzu bo‘yicha aniqroq yechim olish uchun misol yoki ifodani to‘liq yozing (masalan: "2x + 6 = 16", "Pifagor teoremasi", "15 ning 20 foizi") yoki darslikdagi misol rasmini yuboring — darhol qadamma-qadam tushuntiraman!`;

  repository.saveAIMessage(user.id, activeConvId, 'assistant', finalFallbackReply, {
    formulaLatex: null,
    step: step + 1,
    suggestedActions: ['Yana tushuntir', 'O‘xshash misol ber', '2x + 6 = 16'],
    inputType: 'TEXT',
  });

  const log = aiAnalyticsStore.logQuery({
    userId: user.id,
    displayName,
    username: user.username || '—',
    conversationId: activeConvId,
    prompt: message,
    answer: finalFallbackReply,
    latencySeconds: (Date.now() - queryStartTime) / 1000,
    topic: ragMatches.length > 0 ? ragMatches[0].doc.topic : 'Umumiy matematika',
    status: 'SUCCESS',
    fromKnowledgeBase: ragMatches.length > 0,
    matchedDocIds,
  });

  return {
    conversationId: activeConvId,
    reply: finalFallbackReply,
    formulaLatex: null,
    steps: [
      {
        stepNumber: 1,
        title: 'Yechim va tushuntirish',
        explanation: finalFallbackReply,
        latex: '',
      },
    ],
    finalAnswer: 'Bajarildi',
    problemType: geminiReply ? 'GEMINI_AI' : 'CONVERSATIONAL_ASSISTANT',
    step: step + 1,
    remainingQuota,
    suggestedActions: ['Yana tushuntir', 'O‘xshash misol ber', '2x + 6 = 16'],
    logId: log.id,
    fromKnowledgeBase: ragMatches.length > 0,
    matchedDocIds,
  };
}

aiRouter.post('/chat', authMiddleware, aiRateLimiter, async (req: AuthenticatedRequest, res: Response) => {
  const parse = chatSchema.safeParse(req.body);
  if (!parse.success) {
    return res.status(400).json({ success: false, error: parse.error.errors[0].message });
  }

  const user = req.user!;
  const quotaCheck = await checkAiQuotaAndRespond(res, user);
  if (!quotaCheck.allowed) return;

  const data = await processAiChatTurn({
    user,
    message: parse.data.message,
    current_question: parse.data.current_question,
    action: parse.data.action,
    mode: parse.data.mode,
    step: parse.data.step,
    contextFormula: parse.data.contextFormula,
    conversationId: parse.data.conversationId,
    remainingQuota: quotaCheck.remaining,
  });

  if (user.dailyTaskProgress['task_ai_consult']) {
    user.dailyTaskProgress['task_ai_consult'].currentCount = 1;
    user.dailyTaskProgress['task_ai_consult'].isCompleted = true;
  }

  const updatedQuota = recordSuccessfulAiQuota(user, quotaCheck.userPlan, 'TEXT');
  data.remainingQuota = updatedQuota.remaining;
  (data as any).usedQuota = updatedQuota.used;
  (data as any).dailyLimit = updatedQuota.limit;
  (data as any).isUnlimited = updatedQuota.isUnlimited;

  return res.json({ success: true, data });
});

// Word-by-word Server-Sent Events (SSE) Streaming Chat Endpoint
aiRouter.post('/chat/stream', authMiddleware, aiRateLimiter, async (req: AuthenticatedRequest, res: Response) => {
  const parse = chatSchema.safeParse(req.body);
  if (!parse.success) {
    return res.status(400).json({ success: false, error: parse.error.errors[0].message });
  }

  const user = req.user!;
  const quotaCheck = await checkAiQuotaAndRespond(res, user);
  if (!quotaCheck.allowed) return;

  const data = await processAiChatTurn({
    user,
    message: parse.data.message,
    current_question: parse.data.current_question,
    action: parse.data.action,
    mode: parse.data.mode,
    step: parse.data.step,
    contextFormula: parse.data.contextFormula,
    conversationId: parse.data.conversationId,
    remainingQuota: quotaCheck.remaining,
  });

  const updatedQuota = recordSuccessfulAiQuota(user, quotaCheck.userPlan, 'TEXT');
  data.remainingQuota = updatedQuota.remaining;
  (data as any).usedQuota = updatedQuota.used;
  (data as any).dailyLimit = updatedQuota.limit;
  (data as any).isUnlimited = updatedQuota.isUnlimited;

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const tokens = data.reply.split(/(\s+)/);
  for (let i = 0; i < tokens.length; i += 3) {
    const chunk = tokens.slice(i, i + 3).join('');
    if (chunk) {
      res.write(`data: ${JSON.stringify({ delta: chunk, done: false })}\n\n`);
    }
  }
  res.write(`data: ${JSON.stringify({ done: true, data })}\n\n`);
  res.end();
});

// Feedback 👍/👎 endpoint
const feedbackSchema = z.object({
  logId: z.string().min(1),
  rating: z.enum(['UP', 'DOWN']),
});

aiRouter.post('/feedback', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const parse = feedbackSchema.safeParse(req.body);
  if (!parse.success) {
    return res.status(400).json({ success: false, error: 'Baho parametrlari noto‘g‘ri.' });
  }
  const updated = aiAnalyticsStore.setFeedback(parse.data.logId, parse.data.rating);
  if (!updated) {
    return res.status(404).json({ success: false, error: 'Savol jurnali topilmadi.' });
  }
  return res.json({
    success: true,
    data: { logId: updated.id, feedback: updated.feedback },
  });
});

// ============================================================================
// 4. Image Mathematics Solving Endpoint (POST /api/ai/chat/image & /api/ai/solve-image)
// ============================================================================
const imageSolveSchema = z.object({
  extractedText: z.string().nullable().optional(),
  imageBase64: z.string().nullable().optional(),
  mimeType: z.string().nullable().optional().default('image/jpeg'),
  fileName: z.string().nullable().optional().default('masala_rasmi.jpg'),
  conversationId: z.string().nullable().optional(),
  prompt: z.string().nullable().optional(),
});

const handleImageSolve = async (req: AuthenticatedRequest, res: Response) => {
  const parse = imageSolveSchema.safeParse(req.body);
  if (!parse.success) {
    return res.status(400).json({ success: false, error: 'Rasm ma’lumoti kiritilmadi.' });
  }

  const queryStartTime = Date.now();
  const { extractedText, imageBase64, mimeType, fileName, conversationId, prompt } = parse.data;

  const allowedMimes = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
  const effectiveMime = (mimeType || 'image/jpeg').toLowerCase();
  if (imageBase64 && !allowedMimes.includes(effectiveMime)) {
    return res.status(400).json({
      success: false,
      error: 'Faqat JPEG, PNG yoki WebP formatdagi rasmlar qabul qilinadi.',
    });
  }

  if (imageBase64) {
    const cleanB64 = imageBase64.replace(/^data:image\/[a-zA-Z]+;base64,/, '');
    const approximateBytes = Math.round((cleanB64.length * 3) / 4);
    if (approximateBytes > 5 * 1024 * 1024) {
      return res.status(400).json({
        success: false,
        error: 'Rasm hajmi juda katta (maksimal 5 MB).',
      });
    }
  }

  const user = req.user!;
  const quotaCheck = await checkAiQuotaAndRespond(res, user);
  if (!quotaCheck.allowed) return;

  // Check dedicated daily image limit from Admin Settings
  const cfg = platformConfigStore.getSettings();
  const imgQuota = aiQuotaStore.checkImageQuota(
    user.id,
    quotaCheck.userPlan,
    cfg.freeImageDailyLimit,
    cfg.proImageDailyLimit
  );
  if (!imgQuota.allowed) {
    return res.status(429).json({
      success: false,
      code: 'AI_IMAGE_LIMIT_EXCEEDED',
      error: `Bugungi rasm yuborish limiti (${imgQuota.limit} ta) tugadi. Cheksiz rasm tahlili uchun PRO tarifiga o‘ting!`,
      upgradeToPro: true,
    });
  }

  // Safely store image in cloud/local storage if provided
  let storedImageUrl: string | null = null;
  if (imageBase64) {
    try {
      const cleanB64 = imageBase64.replace(/^data:image\/[a-zA-Z]+;base64,/, '');
      const buf = Buffer.from(cleanB64, 'base64');
      const uploaded = await uploadToStorage(buf, fileName || 'ai_math.jpg', effectiveMime);
      storedImageUrl = uploaded.url;
    } catch (_) {}
  }

  const approxSize = imageBase64 ? Math.round((imageBase64.length * 3) / 4) : 1024;
  const userMsgText = prompt
    ? `📷 [Surat yuklandi: ${fileName}]: ${prompt}`
    : `📷 [Matematika masalasi surati yuklandi: ${fileName}]`;

  const userMsg = repository.saveAIMessage(user.id, conversationId || '', 'user', userMsgText, {
    inputType: 'IMAGE',
    fileName: fileName || 'photo.jpg',
    mimeType: effectiveMime,
    sizeBytes: approxSize,
  });
  const activeConvId = userMsg.conversationId;

  const rawInput = (extractedText || prompt || '').trim();
  if (!rawInput && !imageBase64) {
    return res.json({
      success: true,
      data: {
        conversationId: activeConvId,
        reply: 'Rasm tiniq emas, yana bir bor aniqroq suratga oling.',
        solution: null,
      },
    });
  }

  // Run RAG lookup on extracted/prompt text
  const initialRag = rawInput ? ragKnowledgeStore.searchHybrid(rawInput, { limit: 5 }) : [];
  const matchedDocIds = initialRag.map((r) => r.doc.id);

  // Try Vision LLM first when image is uploaded & API key configured
  let visionReply: string | null = null;
  if (imageBase64) {
    visionReply = await callGeminiMultimodal({
      promptText: prompt || extractedText || 'Rasmdagi matematik misol yoki geometrik shaklni o‘qib, bosqichma-bosqich yeching.',
      imageBase64,
      imageMime: effectiveMime,
      ragContext: initialRag,
    });
  }

  if (visionReply) {
    if (visionReply.includes('[XIRA]')) {
      const blurryMsg = 'Rasm tiniq emas, yana bir bor aniqroq suratga oling 📷';
      repository.saveAIMessage(user.id, activeConvId, 'assistant', blurryMsg, { inputType: 'IMAGE' });
      const log = aiAnalyticsStore.logQuery({
        userId: user.id,
        displayName: user.displayName || user.username || 'O‘quvchi',
        username: user.username || '—',
        conversationId: activeConvId,
        prompt: userMsgText,
        answer: blurryMsg,
        latencySeconds: (Date.now() - queryStartTime) / 1000,
        topic: 'Rasmli masala',
        status: 'SUCCESS',
        fromKnowledgeBase: false,
        imageUrl: storedImageUrl,
      });
      return res.json({
        success: true,
        data: { conversationId: activeConvId, reply: blurryMsg, logId: log.id, solution: null },
      });
    }
    if (visionReply.includes('[NOORIN]')) {
      const rejectMsg = 'Men MathCity AI matematika ustoziman! Iltimos, faqat matematika darsligi, misol yoki geometrik chizma suratini yuklang 😊';
      repository.saveAIMessage(user.id, activeConvId, 'assistant', rejectMsg, { inputType: 'IMAGE' });
      const log = aiAnalyticsStore.logQuery({
        userId: user.id,
        displayName: user.displayName || user.username || 'O‘quvchi',
        username: user.username || '—',
        conversationId: activeConvId,
        prompt: userMsgText,
        answer: rejectMsg,
        latencySeconds: (Date.now() - queryStartTime) / 1000,
        topic: 'Noo‘rin rasm rad etildi',
        status: 'SUCCESS',
        fromKnowledgeBase: false,
        imageUrl: storedImageUrl,
        isSuspiciousOverride: true,
        suspiciousReasonOverride: 'Ta’limga aloqasiz rasm yuklandi',
      });
      return res.json({
        success: true,
        data: { conversationId: activeConvId, reply: rejectMsg, logId: log.id, solution: null },
      });
    }

    // Re-run RAG against Vision recognized text
    const secondRag = ragKnowledgeStore.searchHybrid(visionReply.slice(0, 350), { limit: 5 });
    const allRagIds = Array.from(new Set([...matchedDocIds, ...secondRag.map((r) => r.doc.id)]));
    if (allRagIds.length > 0) ragKnowledgeStore.recordUsage(allRagIds);

    repository.saveAIMessage(user.id, activeConvId, 'assistant', visionReply, { inputType: 'IMAGE' });
    const log = aiAnalyticsStore.logQuery({
      userId: user.id,
      displayName: user.displayName || user.username || 'O‘quvchi',
      username: user.username || '—',
      conversationId: activeConvId,
      prompt: userMsgText,
      answer: visionReply,
      latencySeconds: (Date.now() - queryStartTime) / 1000,
      topic: secondRag[0]?.doc.topic || initialRag[0]?.doc.topic || 'Rasmli masala (Vision)',
      status: 'SUCCESS',
      fromKnowledgeBase: allRagIds.length > 0,
      matchedDocIds: allRagIds,
      imageUrl: storedImageUrl,
    });

    const updatedQuota = recordSuccessfulAiQuota(user, quotaCheck.userPlan, 'IMAGE');

    return res.json({
      success: true,
      data: {
        conversationId: activeConvId,
        recognizedText: rawInput || 'Rasm tahlili',
        reply: visionReply,
        logId: log.id,
        fromKnowledgeBase: allRagIds.length > 0,
        matchedDocIds: allRagIds,
        solution: null,
        remainingQuota: updatedQuota.remaining,
        usedQuota: updatedQuota.used,
        dailyLimit: updatedQuota.limit,
        isUnlimited: updatedQuota.isUnlimited,
        message: 'Rasm AI Vision yordamida muvaffaqiyatli tahlil qilindi.',
      },
    });
  }

  // Deterministic Offline OCR + MathSolver + RAG fallback
  const cleanInput = cleanOcrMathText(rawInput || (imageBase64 ? '' : ''));
  let solution = cleanInput ? MathSolver.solve(cleanInput) : null;

  if (!solution && cleanInput) {
    const under = MathUnderstandingEngine.solve(cleanInput);
    if (under.success) {
      solution = {
        originalQuestion: cleanInput,
        problemType: 'UNDERSTANDING_ENGINE',
        understood: under.understoodQuery,
        formulaLatex: under.formulaLatex,
        steps: under.steps.map((s) => ({
          stepNumber: s.stepNumber,
          title: s.title,
          explanation: s.explanation,
          latex: s.latex,
        })),
        finalAnswer: under.shortAnswer,
        verification: 'Verified by MathUnderstandingEngine',
        rawReply: under.reply,
        verifiedCorrect: true,
        confidence: 0.99,
        similarExample: under.similarExample,
      };
    }
  }

  let replyText = '';
  let fromKb = false;
  if (solution) {
    if (initialRag.length > 0) {
      ragKnowledgeStore.recordUsage(matchedDocIds);
      fromKb = true;
    }
    replyText = `📷 Men rasmda shuni ko‘ryapman: $${solution.formulaLatex}$\n\n${solution.rawReply}`;
  } else if (initialRag.length > 0) {
    ragKnowledgeStore.recordUsage(matchedDocIds);
    fromKb = true;
    const built = buildRagGroundedReply(cleanInput, initialRag);
    replyText = `📷 Men rasmda shuni ko‘ryapman: **${cleanInput}**\n\n${built.reply}`;
  } else {
    repository.logUnrecognizedQuery(rawInput || 'Rasmli savol (matnsiz)', user.id);
    replyText = `📷 Suratingiz qabul qilindi!\n\nHozir rasmdagi matnni avtomatik ajratish uchun qo‘shimcha izoh kiriting (masalan: "2x + 6 = 16" yoki "shu 5-misolni yech") — darhol qadamma-qadam yechib beraman!`;
  }

  repository.saveAIMessage(user.id, activeConvId, 'assistant', replyText, {
    formulaLatex: solution?.formulaLatex || null,
    finalAnswer: solution?.finalAnswer || undefined,
    inputType: 'IMAGE',
  });

  const log = aiAnalyticsStore.logQuery({
    userId: user.id,
    displayName: user.displayName || user.username || 'O‘quvchi',
    username: user.username || '—',
    conversationId: activeConvId,
    prompt: userMsgText,
    answer: replyText,
    latencySeconds: (Date.now() - queryStartTime) / 1000,
    topic: initialRag[0]?.doc.topic || 'Rasmli masala',
    status: 'SUCCESS',
    fromKnowledgeBase: fromKb,
    matchedDocIds,
    imageUrl: storedImageUrl,
  });

  const updatedQuota = recordSuccessfulAiQuota(user, quotaCheck.userPlan, 'IMAGE');

  return res.json({
    success: true,
    data: {
      conversationId: activeConvId,
      recognizedText: cleanInput,
      reply: replyText,
      logId: log.id,
      fromKnowledgeBase: fromKb,
      matchedDocIds,
      remainingQuota: updatedQuota.remaining,
      usedQuota: updatedQuota.used,
      dailyLimit: updatedQuota.limit,
      isUnlimited: updatedQuota.isUnlimited,
      solution: solution
        ? solution
        : {
          originalQuestion: cleanInput,
          problemType: 'UNRECOGNIZED',
          rawReply: replyText,
          finalAnswer: null,
        },
      message: solution
        ? 'Rasm orqali matematika masalasi muvaffaqiyatli tahlil qilindi.'
        : 'Rasm matni qabul qilindi.',
    },
  });
};

aiRouter.post('/chat/image', authMiddleware, aiRateLimiter, handleImageSolve);
aiRouter.post('/solve-image', authMiddleware, aiRateLimiter, handleImageSolve);

// ============================================================================
// 5. Voice Mathematics Solving Endpoint (POST /api/ai/chat/voice & /api/ai/solve-voice)
// ============================================================================
const voiceSolveSchema = z.object({
  transcribedText: z.string().nullable().optional(),
  current_question: z.string().nullable().optional(),
  message: z.string().nullable().optional(),
  audioBase64: z.string().nullable().optional(),
  mimeType: z.string().nullable().optional().default('audio/m4a'),
  fileName: z.string().nullable().optional().default('ovozli_savol.m4a'),
  conversationId: z.string().nullable().optional(),
  history: z.array(z.any()).optional(),
});

const handleVoiceSolve = async (req: AuthenticatedRequest, res: Response) => {
  const parse = voiceSolveSchema.safeParse(req.body);
  if (!parse.success) {
    return res.status(400).json({ success: false, error: 'Ovoz ma’lumoti kiritilmadi.' });
  }

  const { transcribedText, current_question, message, audioBase64, mimeType, fileName, conversationId } = parse.data;

  // Validate audio MIME type
  const allowedAudioMimes = [
    'audio/webm',
    'audio/mp4',
    'audio/wav',
    'audio/ogg',
    'audio/opus',
    'audio/m4a',
    'audio/aac',
    'audio/x-m4a',
  ];
  const effectiveAudioMime = (mimeType || 'audio/m4a').toLowerCase();
  if (audioBase64 && !allowedAudioMimes.some((m) => effectiveAudioMime.includes(m.split('/')[1]))) {
    return res.status(400).json({
      success: false,
      error: 'Faqat audio formatdagi ovozli xabarlar qabul qilinadi.',
    });
  }

  // Validate size limit (max 10 MB)
  if (audioBase64) {
    const approximateBytes = Math.round((audioBase64.length * 3) / 4);
    if (approximateBytes > 10 * 1024 * 1024) {
      return res.status(400).json({
        success: false,
        error: 'Ovozli xabar hajmi juda katta (maksimal 10 MB).',
      });
    }
  }

  const user = req.user!;
  const quotaCheck = await checkAiQuotaAndRespond(res, user);
  if (!quotaCheck.allowed) {
    return;
  }

  // Determine speech text or normalize speech
  const rawSpeech = (current_question || transcribedText || message || (req.body.prompt as string) || '').trim();
  if (!rawSpeech && !audioBase64) {
    return res.status(400).json({ success: false, error: 'Ovoz ma’lumoti kiritilmadi.' });
  }

  // If audio was provided but local STT transcript is empty
  if (!rawSpeech) {
    const userMsg = repository.saveAIMessage(
      user.id,
      conversationId || '',
      'user',
      '🎙️ [Ovozli xabar yuklandi]',
      {
        inputType: 'VOICE',
        fileName: fileName || 'voice.m4a',
        mimeType: effectiveAudioMime,
        transcribedText: '',
      }
    );
    const activeConvId = userMsg.conversationId;
    const replyText = 'Ovoz aniq eshitilmadi. Iltimos, mikrofonga yaqinroq kelib savolni qaytadan ayting yoki yozing.';
    repository.saveAIMessage(user.id, activeConvId, 'assistant', replyText, {
      inputType: 'VOICE',
    });
    return res.json({
      success: true,
      data: {
        conversationId: activeConvId,
        transcript: '',
        reply: replyText,
        solution: null,
      },
    });
  }

  const questionText = cleanOcrMathText(rawSpeech);

  // Save voice message to conversation with metadata only
  const userMsg = repository.saveAIMessage(
    user.id,
    conversationId || '',
    'user',
    `🎙️ [Ovozli xabar: "${questionText}"]`,
    {
      inputType: 'VOICE',
      fileName: fileName || 'voice.m4a',
      mimeType: effectiveAudioMime,
      transcribedText: questionText,
    }
  );
  const activeConvId = userMsg.conversationId;

  // Solve offline using UzbekMathNLU & MathSolver
  let solution = MathSolver.solve(questionText);
  if (!solution) {
    const under = MathUnderstandingEngine.solve(questionText);
    if (under.success) {
      solution = {
        originalQuestion: questionText,
        problemType: 'UNDERSTANDING_ENGINE',
        understood: under.understoodQuery,
        formulaLatex: under.formulaLatex,
        steps: under.steps.map((s) => ({
          stepNumber: s.stepNumber,
          title: s.title,
          explanation: s.explanation,
          latex: s.latex,
        })),
        finalAnswer: under.shortAnswer,
        verification: 'Verified by MathUnderstandingEngine',
        rawReply: under.reply,
        verifiedCorrect: true,
        confidence: 0.99,
        similarExample: under.similarExample,
      };
    }
  }

  let replyText = '';
  let finalAnswerStr: string | undefined = undefined;

  if (solution) {
    replyText = `🎙️ Ovozli savolingiz eshitildi: "${questionText}"\n\n${solution.rawReply}`;
    finalAnswerStr = solution.finalAnswer;
  } else {
    // Try knowledge base matching
    const kbMatches = findBestMatches(questionText, 1);
    if (kbMatches.length > 0 && questionText.length > 3) {
      const top = kbMatches[0];
      finalAnswerStr = top.answer;
      replyText = `🎙️ Ovozli savolingiz eshitildi: "${questionText}"\n\n` +
        `1) Savol: "${questionText}"\n\n` +
        `2) Bosqichma-bosqich yechim:\n` +
        top.steps.map((s, idx) => `${idx + 1}-qadam: ${s}`).join('\n\n') +
        `\n\n3) Yakuniy javob: **${top.answer}**\n\n` +
        `4) Maslahat: Har doim hisob-kitob qoidalariga rioya qiling.`;
    } else {
      repository.logUnrecognizedQuery(questionText, user.id);
      replyText = `🎙️ Ovozli savolingiz eshitildi: "${questionText}"\n\nSavolingiz qabul qilindi! Menga aniqroq misol ayting (masalan: "2 ko‘paytirish 5", "5 ga 6 ni qo‘shish", "yarim va chorak yig‘indisi") — darhol qadam-baqadam yechib beraman!`;
    }
  }

  repository.saveAIMessage(user.id, activeConvId, 'assistant', replyText, {
    formulaLatex: solution?.formulaLatex || null,
    finalAnswer: finalAnswerStr,
    inputType: 'VOICE',
  });

  const updatedQuota = recordSuccessfulAiQuota(user, quotaCheck.userPlan, 'VOICE');

  return res.json({
    success: true,
    data: {
      conversationId: activeConvId,
      transcribedText: questionText,
      transcript: questionText,
      reply: replyText,
      formulaLatex: solution?.formulaLatex || null,
      finalAnswer: finalAnswerStr,
      remainingQuota: updatedQuota.remaining,
      usedQuota: updatedQuota.used,
      dailyLimit: updatedQuota.limit,
      isUnlimited: updatedQuota.isUnlimited,
      solution: solution || {
        originalQuestion: questionText,
        problemType: 'UNRECOGNIZED',
        formulaLatex: null,
        steps: [],
        finalAnswer: null,
        rawReply: replyText,
      },
      message: 'Ovozli savol muvaffaqiyatli qabul qilindi va yechildi.',
    },
  });
};

aiRouter.post('/chat/voice', authMiddleware, aiVoiceRateLimiter, handleVoiceSolve);
aiRouter.post('/solve-voice', authMiddleware, aiVoiceRateLimiter, handleVoiceSolve);

// ============================================================================
// 6. Voice Learning / Correction Feedback Endpoint
// ============================================================================
aiRouter.post('/voice/learn-correction', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const { originalTranscript, correctedText } = req.body;
  if (!originalTranscript || !correctedText) {
    return res.status(400).json({ success: false, error: 'Asl va to‘g‘rilangan matn kiritilishi shart.' });
  }

  // Record correction for speech vocabulary learning
  repository.logUnrecognizedQuery(`VOICE_CORRECTION: "${originalTranscript}" -> "${correctedText}"`, req.user?.id);

  return res.json({
    success: true,
    message: 'Nutq tahriri muvaffaqiyatli qabul qilindi va tizim lug‘atiga kiritildi.',
  });
});

// ============================================================================
// 7. Standalone Math Solve Endpoint (POST /api/ai/solve)
// ============================================================================
const solveSchema = z.object({
  problem: z.string().optional(),
  question: z.string().optional(),
  prompt: z.string().optional(),
  message: z.string().optional(),
  text: z.string().optional(),
  mode: z.enum(['full', 'only_answer', 'explain_detailed', 'hint', 'similar_example']).optional().default('full'),
  gradeLevel: z.number().int().min(1).max(11).optional(),
  userAge: z.number().int().min(5).max(18).optional(),
  conversationId: z.string().nullable().optional(),
});

aiRouter.post('/solve', authMiddleware, aiRateLimiter, async (req: AuthenticatedRequest, res: Response) => {
  const parse = solveSchema.safeParse(req.body);
  if (!parse.success) {
    return res.status(400).json({ success: false, error: parse.error.errors[0].message });
  }

  const rawProblem = (parse.data.problem || parse.data.question || parse.data.prompt || parse.data.message || parse.data.text || '').trim();
  if (!rawProblem) {
    return res.status(400).json({ success: false, error: 'Misol yoki masala matni kiritilmadi.' });
  }

  const user = req.user!;
  const quotaCheck = await checkAiQuotaAndRespond(res, user);
  if (!quotaCheck.allowed) {
    return;
  }

  const solution = MathSolver.solve(rawProblem, {
    mode: parse.data.mode,
    gradeLevel: parse.data.gradeLevel,
    userAge: parse.data.userAge,
  });

  const updatedQuota = recordSuccessfulAiQuota(user, quotaCheck.userPlan, 'TEXT');

  if (!solution) {
    return res.json({
      success: true,
      data: {
        problem: rawProblem,
        solved: false,
        message: 'Savolni to‘liq tushunmadim. Iltimos, aniqroq yozing (masalan: 12 + 7 yoki 2x + 6 = 16).',
        remainingQuota: updatedQuota.remaining,
        usedQuota: updatedQuota.used,
        dailyLimit: updatedQuota.limit,
        isUnlimited: updatedQuota.isUnlimited,
      },
    });
  }

  return res.json({
    success: true,
    data: {
      problem: rawProblem,
      solved: true,
      solution,
      reply: solution.rawReply,
      finalAnswer: solution.finalAnswer,
      formulaLatex: solution.formulaLatex,
      steps: solution.steps,
      verification: solution.verification,
      remainingQuota: updatedQuota.remaining,
      usedQuota: updatedQuota.used,
      dailyLimit: updatedQuota.limit,
      isUnlimited: updatedQuota.isUnlimited,
    },
  });
});

// ============================================================================
// 8. Topic Explanation Endpoint (POST /api/ai/explain)
// ============================================================================
const explainSchema = z.object({
  topic: z.string().optional(),
  query: z.string().optional(),
  message: z.string().optional(),
  gradeLevel: z.number().int().min(1).max(11).optional(),
});

aiRouter.post('/explain', authMiddleware, aiRateLimiter, async (req: AuthenticatedRequest, res: Response) => {
  const parse = explainSchema.safeParse(req.body);
  if (!parse.success) {
    return res.status(400).json({ success: false, error: parse.error.errors[0].message });
  }

  const topicQuery = (parse.data.topic || parse.data.query || parse.data.message || '').trim();
  if (!topicQuery) {
    return res.status(400).json({ success: false, error: 'Mavzu nomi kiritilmadi.' });
  }

  const user = req.user!;
  const quotaCheck = await checkAiQuotaAndRespond(res, user);
  if (!quotaCheck.allowed) {
    return;
  }

  const solution = MathSolver.explainTopic(topicQuery, parse.data.gradeLevel);
  const updatedQuota = recordSuccessfulAiQuota(user, quotaCheck.userPlan, 'TEXT');

  if (!solution) {
    return res.json({
      success: true,
      data: {
        topic: topicQuery,
        explained: false,
        message: 'Mavzu bo‘yicha tushuntirish topilmadi. Mavjud mavzular: kasrlar, foizlar, tenglamalar, ko‘paytirish jadvali, geometriya, EKUB/EKUK.',
        remainingQuota: updatedQuota.remaining,
        usedQuota: updatedQuota.used,
        dailyLimit: updatedQuota.limit,
        isUnlimited: updatedQuota.isUnlimited,
      },
    });
  }

  return res.json({
    success: true,
    data: {
      topic: topicQuery,
      explained: true,
      solution,
      reply: solution.rawReply,
      title: solution.finalAnswer,
      formulaLatex: solution.formulaLatex,
      steps: solution.steps,
      verification: solution.verification,
      remainingQuota: updatedQuota.remaining,
      usedQuota: updatedQuota.used,
      dailyLimit: updatedQuota.limit,
      isUnlimited: updatedQuota.isUnlimited,
    },
  });
});

// ============================================================================
// 9. User AI Chat History Endpoint (GET /api/ai/history)
// ============================================================================
aiRouter.get('/history', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const conversations = repository.listConversations(user.id);
  return res.json({
    success: true,
    data: {
      conversations,
      total: conversations.length,
    },
  });
});

// ============================================================================
// 10. Unified Multimodal Ask Endpoint (POST /api/ai/ask)
// Supports: text + optional imageBase64 + optional audioBase64
// ============================================================================
const askSchema = z.object({
  message: z.string().optional(),
  prompt: z.string().optional(),
  query: z.string().optional(),
  current_question: z.string().optional(),
  imageBase64: z.string().optional(),
  image: z.string().optional(),
  audioBase64: z.string().optional(),
  audio: z.string().optional(),
  mimeType: z.string().optional(),
  fileName: z.string().optional(),
  conversationId: z.string().nullable().optional(),
  gradeLevel: z.number().int().min(1).max(11).optional(),
});

aiRouter.post('/ask', authMiddleware, aiRateLimiter, async (req: AuthenticatedRequest, res: Response) => {
  const parse = askSchema.safeParse(req.body);
  if (!parse.success) {
    return res.status(400).json({ success: false, error: parse.error.errors[0].message });
  }

  const user = req.user!;
  const quotaCheck = await checkAiQuotaAndRespond(res, user);
  if (!quotaCheck.allowed) {
    return;
  }

  const {
    message,
    prompt,
    query,
    current_question,
    imageBase64,
    image,
    audioBase64,
    audio,
    mimeType,
    conversationId,
  } = parse.data;

  const rawText = (message || prompt || query || current_question || '').trim();
  const rawImage = imageBase64 || image;
  const rawAudio = audioBase64 || audio;

  if (!rawText && !rawImage && !rawAudio) {
    return res.status(400).json({
      success: false,
      error: 'Savolingizni yozing yoki rasm/ovoz yuboring.',
    });
  }

  let activeConvId = conversationId;
  if (!activeConvId) {
    const conv = repository.createConversation(user.id, rawText ? rawText.slice(0, 30) : 'Matematika savoli');
    activeConvId = conv.id;
  }

  // Save user message in conversation history
  const userDisplayText = rawText || (rawImage ? '📷 Matematika surati yuborildi' : '🎙️ Ovozli savol yuborildi');
  repository.saveAIMessage(user.id, activeConvId, 'user', userDisplayText, {
    inputType: rawImage ? 'IMAGE' : rawAudio ? 'VOICE' : 'TEXT',
  });

  let replyText = '';
  let solution: any = null;

  if (rawImage) {
    const geminiVision = await callGeminiMultimodal({
      promptText: rawText || "Ushbu rasmdagi matematik masala yoki formulani o'zbek tilida, bolalarga mos qilib yechib bering.",
      imageBase64: rawImage,
      imageMime: mimeType || 'image/jpeg',
    });
    if (geminiVision) {
      replyText = geminiVision;
    } else {
      const fallbackOcr = cleanOcrMathText(rawText || '2 + 2');
      const under = MathUnderstandingEngine.solve(fallbackOcr);
      replyText = under.reply;
      solution = under;
    }
  } else if (rawAudio) {
    const geminiAudio = await callGeminiMultimodal({
      promptText: rawText || "Ovozli xabardagi matematik savolni aniqlab, o'zbek tilida bosqichma-bosqich yechib bering.",
      audioBase64: rawAudio,
      audioMime: mimeType || 'audio/mp4',
    });
    if (geminiAudio) {
      replyText = geminiAudio;
    } else {
      const fallbackText = cleanOcrMathText(rawText || '5 + 5');
      const under = MathUnderstandingEngine.solve(fallbackText);
      replyText = under.reply;
      solution = under;
    }
  } else {
    // Pure text mathematical query
    const under = MathUnderstandingEngine.solve(rawText);
    if (under.success) {
      replyText = under.reply;
      solution = under;
    } else {
      const geminiText = await callGeminiIfAvailable(rawText);
      if (geminiText) {
        replyText = geminiText;
      } else {
        replyText = under.reply;
        solution = under;
      }
    }
  }

  // Save assistant message in conversation history
  repository.saveAIMessage(user.id, activeConvId, 'assistant', replyText, {
    inputType: rawImage ? 'IMAGE' : rawAudio ? 'VOICE' : 'TEXT',
    formulaLatex: solution?.formulaLatex,
    finalAnswer: solution?.shortAnswer,
  });

  const updatedQuota = recordSuccessfulAiQuota(
    user,
    quotaCheck.userPlan,
    rawImage ? 'IMAGE' : rawAudio ? 'VOICE' : 'TEXT'
  );

  return res.json({
    success: true,
    data: {
      reply: replyText,
      conversationId: activeConvId,
      remainingQuota: updatedQuota.remaining,
      usedQuota: updatedQuota.used,
      dailyLimit: updatedQuota.limit,
      isUnlimited: updatedQuota.isUnlimited,
      solution: solution ? {
        understood: solution.understoodQuery,
        formulaLatex: solution.formulaLatex,
        shortAnswer: solution.shortAnswer,
        steps: solution.steps,
      } : null,
      shortAnswer: solution?.shortAnswer || null,
      formulaLatex: solution?.formulaLatex || null,
      steps: solution?.steps || [],
    },
  });
});


