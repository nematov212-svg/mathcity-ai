import fs from 'fs';
import path from 'path';
import { prisma, isDatabaseHealthy } from '../../db/client.js';
import { buildSeedKnowledge200 } from '../../utils/ragSeed200.js';
import { platformConfigStore } from './platformConfigStore.js';

export type RagCategory =
  | 'RULE'
  | 'FORMULA'
  | 'QA'
  | 'SOLUTION'
  | 'EXPLANATION'
  | 'MISTAKE'
  | 'IMAGE_EXAMPLE'
  | 'TEXTBOOK';

export interface RagImageAttachment {
  url: string;
  caption?: string;
}

export interface RagChunkRecord {
  id: string;
  docId: string;
  chunkIndex: number;
  content: string;
  embedding: number[];
}

export interface RAGKnowledgeDoc {
  id: string;
  title: string;
  category: RagCategory;
  grade?: number;
  topic: string;
  content: string;
  questionVariants?: string[];
  correctAnswer?: string;
  images?: RagImageAttachment[];
  tags?: string[];
  language?: 'uz' | 'ru' | 'en';
  isActive?: boolean;
  usageCount?: number;
  lastUsedAt?: string | null;
  addedBy: string;
  createdAt: string;
  updatedAt?: string;
}

export interface RagSearchResult {
  doc: RAGKnowledgeDoc;
  score: number;
  vectorScore: number;
  keywordScore: number;
  matchedChunk: string;
}

const EMBED_DIM = 128;

/** Normalize Uzbek/Latin text while keeping math operators and numbers intact. */
function normalizeForSearch(text: string): string {
  return (text || '')
    .toLowerCase()
    .replace(/[‘’`ʻʼ']/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeWords(text: string): string[] {
  const norm = normalizeForSearch(text);
  const parts = norm.split(/[^a-z0-9а-яё+\-*/=^√π%().]+/i).filter((w) => w.length >= 2);
  return Array.from(new Set(parts));
}

function hashFnv1a(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Deterministic 128-dim L2-normalized semantic vector from words, stems, and character 3-grams. */
export function computeTextEmbedding(text: string): number[] {
  const vec = new Array<number>(EMBED_DIM).fill(0);
  const norm = normalizeForSearch(text);
  if (!norm) return vec;

  const words = tokenizeWords(norm);
  for (const w of words) {
    const idx = hashFnv1a(`w:${w}`) % EMBED_DIM;
    vec[idx] += 2.0;
    if (w.length > 4) {
      const stem = w.slice(0, 4);
      vec[hashFnv1a(`s:${stem}`) % EMBED_DIM] += 1.25;
    }
    for (let i = 0; i <= w.length - 3; i++) {
      const tri = w.slice(i, i + 3);
      vec[hashFnv1a(`g:${tri}`) % EMBED_DIM] += 0.6;
    }
  }

  let mag = 0;
  for (let i = 0; i < EMBED_DIM; i++) mag += vec[i] * vec[i];
  const denom = Math.sqrt(mag) || 1;
  for (let i = 0; i < EMBED_DIM; i++) vec[i] = Number((vec[i] / denom).toFixed(5));
  return vec;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

/** Splits content into overlapping ~300-500 token (~1200-1600 char) chunks. */
export function chunkKnowledgeText(text: string, maxChars = 1400, overlapChars = 180): string[] {
  const clean = (text || '').trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const chunks: string[] = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(clean.length, start + maxChars);
    if (end < clean.length) {
      const breakIdx = clean.lastIndexOf('\n', end);
      const spaceIdx = clean.lastIndexOf(' ', end);
      if (breakIdx > start + maxChars * 0.5) end = breakIdx;
      else if (spaceIdx > start + maxChars * 0.5) end = spaceIdx;
    }
    const piece = clean.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= clean.length) break;
    start = Math.max(start + 200, end - overlapChars);
  }
  return chunks;
}

class RAGKnowledgeStore {
  private docs: RAGKnowledgeDoc[] = [];
  private chunksByDocId = new Map<string, RagChunkRecord[]>();
  private filePath: string;

  constructor() {
    this.filePath = path.resolve(process.cwd(), 'data/rag_knowledge.json');
    this.loadFromDisk();
    this.rebuildAllChunks();
  }

  private loadFromDisk() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.docs = parsed.map((d: any) => this.normalizeDoc(d));
          return;
        }
      }
    } catch (_) {}

    // Initial curated seed so AI works out-of-the-box even offline
    this.docs = buildSeedKnowledge200()
      .slice(0, 12)
      .map((s) =>
        this.normalizeDoc({
          ...s,
          addedBy: 'Tizim (Boshlang‘ich)',
          isActive: true,
          usageCount: 0,
          createdAt: new Date().toISOString(),
        })
      );
    this.saveToDisk();
  }

  private normalizeDoc(raw: any): RAGKnowledgeDoc {
    return {
      id: String(raw.id || `rag-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
      title: String(raw.title || '').trim(),
      category: (raw.category || 'RULE') as RagCategory,
      grade: raw.grade !== undefined && raw.grade !== null && raw.grade !== '' ? Number(raw.grade) : undefined,
      topic: String(raw.topic || 'Umumiy').trim(),
      content: String(raw.content || '').trim(),
      questionVariants: Array.isArray(raw.questionVariants)
        ? raw.questionVariants.map((q: any) => String(q).trim()).filter(Boolean)
        : [],
      correctAnswer: raw.correctAnswer ? String(raw.correctAnswer).trim() : undefined,
      images: Array.isArray(raw.images)
        ? raw.images
            .filter((img: any) => img && img.url)
            .map((img: any) => ({ url: String(img.url), caption: img.caption ? String(img.caption) : undefined }))
        : [],
      tags: Array.isArray(raw.tags)
        ? raw.tags.map((t: any) => String(t).trim()).filter(Boolean)
        : [],
      language: (raw.language === 'ru' || raw.language === 'en' ? raw.language : 'uz'),
      isActive: raw.isActive !== false,
      usageCount: Number(raw.usageCount) || 0,
      lastUsedAt: raw.lastUsedAt || null,
      addedBy: String(raw.addedBy || 'Administrator'),
      createdAt: raw.createdAt || new Date().toISOString(),
      updatedAt: raw.updatedAt || raw.createdAt || new Date().toISOString(),
    };
  }

  private buildChunksForDoc(doc: RAGKnowledgeDoc): RagChunkRecord[] {
    const fullText = [
      doc.title,
      doc.topic,
      ...(doc.tags || []),
      ...(doc.questionVariants || []),
      doc.content,
      doc.correctAnswer ? `Javob: ${doc.correctAnswer}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const parts = chunkKnowledgeText(fullText);
    return parts.map((piece, idx) => ({
      id: `${doc.id}-chunk-${idx}`,
      docId: doc.id,
      chunkIndex: idx,
      content: piece,
      embedding: computeTextEmbedding(piece),
    }));
  }

  private rebuildAllChunks() {
    this.chunksByDocId.clear();
    for (const d of this.docs) {
      this.chunksByDocId.set(d.id, this.buildChunksForDoc(d));
    }
  }

  private saveToDisk() {
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.docs, null, 2), 'utf-8');
    } catch (_) {}
  }

  async initFromDatabase(): Promise<void> {
    if (!isDatabaseHealthy()) return;
    try {
      const dbDocs = await (prisma as any).ragKnowledgeDoc?.findMany({
        orderBy: { createdAt: 'desc' },
      });
      if (Array.isArray(dbDocs) && dbDocs.length > 0) {
        this.docs = dbDocs.map((row: any) =>
          this.normalizeDoc({
            id: row.id,
            title: row.title,
            category: row.category,
            topic: row.topic,
            content: row.content,
            questionVariants: row.questionVariants,
            correctAnswer: row.correctAnswer,
            images: row.images,
            tags: row.tags,
            grade: row.grade,
            language: row.language,
            isActive: row.isActive,
            usageCount: row.usageCount,
            lastUsedAt: row.lastUsedAt ? new Date(row.lastUsedAt).toISOString() : null,
            addedBy: row.addedBy,
            createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : new Date().toISOString(),
            updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : new Date().toISOString(),
          })
        );
        this.rebuildAllChunks();
        this.saveToDisk();
      } else {
        for (const doc of this.docs) {
          await this.persistDocToDb(doc);
        }
      }
    } catch (_) {}
  }

  private async persistDocToDb(doc: RAGKnowledgeDoc): Promise<void> {
    if (!isDatabaseHealthy()) return;
    const model = (prisma as any).ragKnowledgeDoc;
    const chunkModel = (prisma as any).ragKnowledgeChunk;
    if (!model) return;
    try {
      await model.upsert({
        where: { id: doc.id },
        update: {
          title: doc.title,
          category: doc.category,
          topic: doc.topic,
          content: doc.content,
          questionVariants: doc.questionVariants || [],
          correctAnswer: doc.correctAnswer ?? null,
          images: doc.images || [],
          tags: doc.tags || [],
          grade: doc.grade ?? null,
          language: doc.language || 'uz',
          isActive: doc.isActive !== false,
          usageCount: doc.usageCount || 0,
          lastUsedAt: doc.lastUsedAt ? new Date(doc.lastUsedAt) : null,
          addedBy: doc.addedBy,
        },
        create: {
          id: doc.id,
          title: doc.title,
          category: doc.category,
          topic: doc.topic,
          content: doc.content,
          questionVariants: doc.questionVariants || [],
          correctAnswer: doc.correctAnswer ?? null,
          images: doc.images || [],
          tags: doc.tags || [],
          grade: doc.grade ?? null,
          language: doc.language || 'uz',
          isActive: doc.isActive !== false,
          usageCount: doc.usageCount || 0,
          lastUsedAt: doc.lastUsedAt ? new Date(doc.lastUsedAt) : null,
          addedBy: doc.addedBy,
        },
      });

      if (chunkModel) {
        await chunkModel.deleteMany({ where: { docId: doc.id } });
        const chunks = this.chunksByDocId.get(doc.id) || [];
        for (const ch of chunks) {
          await chunkModel.create({
            data: {
              id: ch.id,
              docId: ch.docId,
              chunkIndex: ch.chunkIndex,
              content: ch.content,
              embedding: ch.embedding,
            },
          });
        }
      }
    } catch (_) {}
  }

  getAllDocs(): RAGKnowledgeDoc[] {
    return [...this.docs];
  }

  queryDocs(params?: {
    search?: string;
    category?: string;
    topic?: string;
    language?: string;
    onlyActive?: boolean;
    page?: number;
    limit?: number;
  }) {
    let list = [...this.docs];
    if (params?.onlyActive) list = list.filter((d) => d.isActive !== false);
    if (params?.category && params.category !== 'ALL') {
      list = list.filter((d) => d.category === params.category);
    }
    if (params?.topic && params.topic !== 'ALL') {
      const tLow = params.topic.toLowerCase();
      list = list.filter((d) => d.topic.toLowerCase().includes(tLow));
    }
    if (params?.language && params.language !== 'ALL') {
      list = list.filter((d) => (d.language || 'uz') === params.language);
    }
    if (params?.search && params.search.trim()) {
      const q = params.search.toLowerCase().trim();
      list = list.filter((d) => {
        const hay = [
          d.title,
          d.topic,
          d.content,
          d.correctAnswer || '',
          ...(d.tags || []),
          ...(d.questionVariants || []),
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      });
    }

    const total = list.length;
    const page = Math.max(1, Number(params?.page) || 1);
    const limit = Math.max(1, Math.min(200, Number(params?.limit) || 20));
    const offset = (page - 1) * limit;
    const paged = list.slice(offset, offset + limit);

    return {
      items: paged,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      chunkCount: Array.from(this.chunksByDocId.values()).reduce((s, c) => s + c.length, 0),
    };
  }

  getDocById(id: string): RAGKnowledgeDoc | undefined {
    return this.docs.find((d) => d.id === id);
  }

  validateDocInput(input: { title?: string; content?: string; idToExclude?: string; force?: boolean }): {
    valid: boolean;
    error?: string;
    isDuplicate?: boolean;
    duplicateTitle?: string;
  } {
    const title = (input.title || '').trim();
    const content = (input.content || '').trim();
    if (!title || !content) {
      return { valid: false, error: 'Sarlavha va matn bo‘sh bo‘lmasligi kerak.' };
    }
    if (title.length < 3 || content.length < 10) {
      return {
        valid: false,
        error: 'Matn juda qisqa (sarlavha kamida 3, matn kamida 10 ta belgi bo‘lsin).',
      };
    }

    if (!input.force) {
      const titleNorm = normalizeForSearch(title);
      const qVec = computeTextEmbedding(`${title} ${content}`);
      for (const existing of this.docs) {
        if (input.idToExclude && existing.id === input.idToExclude) continue;
        if (normalizeForSearch(existing.title) === titleNorm) {
          return {
            valid: false,
            isDuplicate: true,
            duplicateTitle: existing.title,
            error: `Takroriy yozuv aniqlandi: "${existing.title}". Baribir saqlash uchun tasdiqlang.`,
          };
        }
        const exChunks = this.chunksByDocId.get(existing.id) || [];
        if (exChunks.length > 0) {
          const sim = cosineSimilarity(qVec, exChunks[0].embedding);
          if (sim >= 0.9) {
            return {
              valid: false,
              isDuplicate: true,
              duplicateTitle: existing.title,
              error: `Juda o‘xshash yozuv mavjud ("${existing.title}", o‘xshashlik ${(sim * 100).toFixed(0)}%).`,
            };
          }
        }
      }
    }

    return { valid: true };
  }

  addDoc(doc: Partial<RAGKnowledgeDoc> & { title: string; topic: string; content: string; addedBy: string }): RAGKnowledgeDoc {
    const newDoc = this.normalizeDoc({
      ...doc,
      id: doc.id || `rag-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    this.docs.unshift(newDoc);
    this.chunksByDocId.set(newDoc.id, this.buildChunksForDoc(newDoc));
    this.saveToDisk();
    void this.persistDocToDb(newDoc);
    return newDoc;
  }

  updateDoc(id: string, patch: Partial<RAGKnowledgeDoc>): RAGKnowledgeDoc {
    const idx = this.docs.findIndex((d) => d.id === id);
    if (idx < 0) throw new Error('Bilim yozuvi topilmadi.');
    const merged = this.normalizeDoc({
      ...this.docs[idx],
      ...patch,
      id: this.docs[idx].id,
      createdAt: this.docs[idx].createdAt,
      updatedAt: new Date().toISOString(),
    });
    this.docs[idx] = merged;
    this.chunksByDocId.set(merged.id, this.buildChunksForDoc(merged));
    this.saveToDisk();
    void this.persistDocToDb(merged);
    return merged;
  }

  deleteDoc(id: string): boolean {
    const idx = this.docs.findIndex((d) => d.id === id);
    if (idx < 0) return false;
    this.docs.splice(idx, 1);
    this.chunksByDocId.delete(id);
    this.saveToDisk();
    const model = isDatabaseHealthy() ? (prisma as any).ragKnowledgeDoc : null;
    if (model && typeof model.delete === 'function') {
      void model.delete({ where: { id } }).catch(() => {});
    }
    return true;
  }

  recordUsage(docIds: string[]): void {
    if (!docIds || docIds.length === 0) return;
    const nowIso = new Date().toISOString();
    const uniqueIds = Array.from(new Set(docIds));
    for (const id of uniqueIds) {
      const doc = this.docs.find((d) => d.id === id);
      if (doc) {
        doc.usageCount = (doc.usageCount || 0) + 1;
        doc.lastUsedAt = nowIso;
        const model = isDatabaseHealthy() ? (prisma as any).ragKnowledgeDoc : null;
        if (model && typeof model.update === 'function') {
          void model
            .update({
              where: { id },
              data: { usageCount: { increment: 1 }, lastUsedAt: new Date(nowIso) },
            })
            .catch(() => {});
        }
      }
    }
    this.saveToDisk();
  }

  /** Hybrid Vector + Keyword + Tag + Variant search, returning top K above threshold. */
  searchHybrid(
    query: string,
    options?: { limit?: number; threshold?: number; language?: string }
  ): RagSearchResult[] {
    if (!query || !query.trim()) return [];
    const limit = options?.limit ?? 5;
    const threshold =
      options?.threshold ?? platformConfigStore.getSettings().ragSimilarityThreshold;

    const queryNorm = normalizeForSearch(query);
    const queryWords = tokenizeWords(query);
    const queryVec = computeTextEmbedding(query);

    const results: RagSearchResult[] = [];

    for (const doc of this.docs) {
      if (doc.isActive === false) continue;
      if (options?.language && doc.language && doc.language !== options.language) continue;

      const chunks = this.chunksByDocId.get(doc.id) || this.buildChunksForDoc(doc);
      let bestVec = 0;
      let bestChunkText = doc.content;

      for (const ch of chunks) {
        const vScore = cosineSimilarity(queryVec, ch.embedding);
        if (vScore > bestVec) {
          bestVec = vScore;
          bestChunkText = ch.content;
        }
      }

      const combinedMeta = normalizeForSearch(
        `${doc.title} ${doc.topic} ${(doc.tags || []).join(' ')} ${(doc.questionVariants || []).join(' ')} ${doc.content} ${doc.correctAnswer || ''}`
      );
      let kwHits = 0;
      for (const w of queryWords) {
        if (combinedMeta.includes(w)) kwHits++;
      }
      const kwScore = queryWords.length > 0 ? kwHits / queryWords.length : 0;

      // Exact question variant or title phrase bonus
      let exactBonus = 0;
      if (normalizeForSearch(doc.title).includes(queryNorm) || queryNorm.includes(normalizeForSearch(doc.title))) {
        exactBonus += 0.3;
      }
      for (const variant of doc.questionVariants || []) {
        const vn = normalizeForSearch(variant);
        if (vn && (vn === queryNorm || vn.includes(queryNorm) || queryNorm.includes(vn))) {
          exactBonus += 0.35;
          break;
        }
      }

      const totalScore = Math.min(1.0, bestVec * 0.55 + kwScore * 0.45 + exactBonus);

      if (totalScore >= threshold) {
        results.push({
          doc,
          score: Number(totalScore.toFixed(3)),
          vectorScore: Number(bestVec.toFixed(3)),
          keywordScore: Number(kwScore.toFixed(3)),
          matchedChunk: bestChunkText,
        });
      }
    }

    return results.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  /** Backwards-compatible wrapper used by existing routes/tests. */
  search(query: string, limit = 5): RAGKnowledgeDoc[] {
    return this.searchHybrid(query, { limit }).map((r) => r.doc);
  }

  bulkImport(
    items: Array<Partial<RAGKnowledgeDoc>>,
    addedBy: string
  ): { added: RAGKnowledgeDoc[]; skipped: number; errors: Array<{ index: number; error: string }> } {
    const added: RAGKnowledgeDoc[] = [];
    const errors: Array<{ index: number; error: string }> = [];
    let skipped = 0;

    items.forEach((raw, idx) => {
      const check = this.validateDocInput({
        title: raw.title,
        content: raw.content,
        force: false,
      });
      if (!check.valid) {
        if (check.isDuplicate) {
          skipped++;
        } else {
          errors.push({ index: idx + 1, error: check.error || 'Noto‘g‘ri yozuv' });
        }
        return;
      }
      const created = this.addDoc({
        ...raw,
        title: raw.title!,
        topic: raw.topic || 'Umumiy matematika',
        content: raw.content!,
        category: (raw.category as RagCategory) || 'QA',
        addedBy,
      });
      added.push(created);
    });

    return { added, skipped, errors };
  }

  seed200(addedBy = 'Tizim (200+ Seed)'): { addedCount: number; totalCount: number } {
    const seedItems = buildSeedKnowledge200();
    let addedCount = 0;
    const existingIds = new Set(this.docs.map((d) => d.id));

    for (const s of seedItems) {
      if (existingIds.has(s.id)) continue;
      this.addDoc({
        ...s,
        addedBy,
        isActive: true,
        usageCount: 0,
      });
      existingIds.add(s.id);
      addedCount++;
    }
    return { addedCount, totalCount: this.docs.length };
  }

  async generateCandidatesByTopic(topic: string, count = 20): Promise<Array<Omit<RAGKnowledgeDoc, 'id' | 'createdAt' | 'addedBy'>>> {
    const safeCount = Math.max(5, Math.min(50, count));
    const cleanTopic = topic.trim() || 'Matematika';
    const apiKey = process.env.GEMINI_API_KEY;

    if (apiKey && apiKey.trim()) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);
        const prompt = `O'zbek tilida "${cleanTopic}" mavzusi bo'yicha ${safeCount} ta matematika bilim yozuvi yarat. Faqat JSON array qaytar: [{"title":"...","category":"QA|RULE|FORMULA|SOLUTION","topic":"${cleanTopic}","grade":6,"tags":["..."],"questionVariants":["..."],"correctAnswer":"...","content":"..."}].`;
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              generationConfig: { temperature: 0.4, maxOutputTokens: 2500 },
            }),
            signal: controller.signal,
          }
        );
        clearTimeout(timeout);
        if (resp.ok) {
          const data: any = await resp.json();
          const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
          const match = rawText.match(/\[[\s\S]*\]/);
          if (match) {
            const parsed = JSON.parse(match[0]);
            if (Array.isArray(parsed) && parsed.length > 0) {
              return parsed.slice(0, safeCount).map((p: any) => ({
                title: String(p.title || cleanTopic),
                category: (p.category || 'QA') as RagCategory,
                topic: String(p.topic || cleanTopic),
                grade: p.grade ? Number(p.grade) : undefined,
                tags: Array.isArray(p.tags) ? p.tags.map(String) : [cleanTopic.toLowerCase()],
                questionVariants: Array.isArray(p.questionVariants) ? p.questionVariants.map(String) : [],
                correctAnswer: p.correctAnswer ? String(p.correctAnswer) : undefined,
                content: String(p.content || ''),
                language: 'uz',
                isActive: true,
              }));
            }
          }
        }
      } catch (_) {}
    }

    // Deterministic Uzbek generator fallback
    const generated: Array<Omit<RAGKnowledgeDoc, 'id' | 'createdAt' | 'addedBy'>> = [];
    const cats: RagCategory[] = ['RULE', 'FORMULA', 'SOLUTION', 'QA', 'EXPLANATION'];
    for (let i = 1; i <= safeCount; i++) {
      const cat = cats[(i - 1) % cats.length];
      const n1 = i * 3 + 2;
      const n2 = (i % 7) + 3;
      generated.push({
        title: `${cleanTopic} — ${i}-amaliy qoida va misol`,
        category: cat,
        topic: cleanTopic,
        grade: 5 + (i % 6),
        language: 'uz',
        isActive: true,
        tags: [cleanTopic.toLowerCase(), cat.toLowerCase()],
        questionVariants: [
          `${cleanTopic} bo‘yicha ${i}-savol qanday yechiladi?`,
          `${cleanTopic}: ${n1} va ${n2} ishtirokidagi misol`,
        ],
        correctAnswer: `${n1 + n2} (namunaviy yechim)`,
        content: `${cleanTopic} mavzusi doirasida ${i}-namunaviy qadamma-qadam tahlil:\n1-qadam: Berilgan qiymatlarni (${n1}, ${n2}) aniqlang.\n2-qadam: Asosiy formula yoki qoidani qo‘llang.\n3-qadam: Tekshiruv orqali yakuniy natijani tasdiqlang.`,
      });
    }
    return generated;
  }
}

export const ragKnowledgeStore = new RAGKnowledgeStore();
