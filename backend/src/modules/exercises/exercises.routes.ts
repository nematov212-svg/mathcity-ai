import { Router, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { mathQuestionBank } from '../../utils/questionBank.js';

export const exercisesRouter = Router();

export interface ExerciseItem {
  id: number;
  level: number;
  topic: string;
  question: string;
  hint: string;
  options: string[];
  correctIndex: number;
  answer: string;
  explanation: string;
}

let cachedExercises: ExerciseItem[] | null = null;

function getExercisesFilePath(): string {
  const candidates = [
    path.resolve(process.cwd(), 'src/data/exercises_1000.json'),
    path.resolve(process.cwd(), 'backend/src/data/exercises_1000.json'),
    path.resolve(process.cwd(), 'dist/data/exercises_1000.json'),
    path.resolve(process.cwd(), 'data/exercises_1000.json'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[0];
}

export function loadAllExercises(): ExerciseItem[] {
  if (cachedExercises) return cachedExercises;
  try {
    const filePath = getExercisesFilePath();
    if (fs.existsSync(filePath)) {
      const content = fs.readFileSync(filePath, 'utf-8');
      const list = JSON.parse(content) as ExerciseItem[];
      cachedExercises = list.filter(
        (ex) =>
          ex.options &&
          ex.options.length === 4 &&
          ex.correctIndex >= 0 &&
          ex.correctIndex < 4 &&
          ex.options[ex.correctIndex] === ex.answer
      );
      return cachedExercises;
    }
  } catch (err) {
    console.error('Failed to load exercises_1000.json:', err);
  }
  return [];
}

/**
 * GET /api/exercises?level=2&count=20
 * Returns randomly shuffled verified exercises for the given level.
 */
exercisesRouter.get('/', (req: Request, res: Response) => {
  const exercises = loadAllExercises();
  const levelParam = parseInt(req.query.level as string, 10) || 2;
  const countParam = Math.min(100, Math.max(1, parseInt(req.query.count as string, 10) || 20));

  // Convert valid admin-added questions from mathQuestionBank to Exercise format
  const bankExercises: ExerciseItem[] = [];
  mathQuestionBank.forEach((q, idx) => {
    if (!q.isPublished || !Array.isArray(q.options) || q.options.length < 2) return;
    const answer = String(q.correctAnswer || '').trim();
    let cIdx = q.options.findIndex((opt) => opt.trim() === answer);
    if (cIdx < 0) return; // Answer must match one of options

    // Ensure 4 options for consistency with exercise test expectations if 4 are present
    const opts = [...q.options];

    const numericId = typeof q.id === 'number'
      ? q.id
      : (parseInt(String(q.id).replace(/\D/g, ''), 10) || (900000 + idx));

    const qLevel = q.grade <= 2 ? 1 : (q.grade <= 5 ? 2 : 3);

    bankExercises.push({
      id: numericId,
      level: qLevel,
      topic: q.topic || q.subject || 'Matematika',
      question: q.prompt,
      hint: q.hint || '',
      options: opts,
      correctIndex: cIdx,
      answer,
      explanation: q.explanation || '',
    });
  });

  let matchingBank = bankExercises.filter((e) => e.level === levelParam);
  let matchingFile = exercises.filter((e) => e.level === levelParam);
  if (matchingBank.length + matchingFile.length < countParam) {
    const others = exercises.filter((e) => e.level !== levelParam);
    matchingFile = [...matchingFile, ...others];
  }

  // Shuffle file exercises randomly
  const shuffledFile = [...matchingFile].sort(() => 0.5 - Math.random());
  // Prepend admin bank exercises so newly created questions always appear in practice sessions
  const combined = [...matchingBank, ...shuffledFile].slice(0, countParam);

  return res.json({
    success: true,
    count: combined.length,
    data: combined,
  });
});
