import { PrismaClient, Mode, QuestionType } from '@prisma/client';
import { pathToFileURL } from 'url';
import { allCurriculumModules } from '../src/utils/grade1Curriculum.js';
import { grade2Part2Lessons } from '../src/utils/grade2Curriculum.js';

export async function seedGrade2Part2(externalPrisma?: PrismaClient) {
  const client = externalPrisma ?? new PrismaClient();
  const shouldDisconnect = !externalPrisma;

  try {
    console.log('🌱 [Seed] 2-sinf · Matematika 2-qism modul va 35 ta mavzu urug‘lanmoqda...');

    // 1. Ensure Grade 2 Modules (1-qism..4-qism) exist & match current lock state
    const grade2Modules = allCurriculumModules.filter((m) => m.grade === 2);
    for (const m of grade2Modules) {
      await client.module.upsert({
        where: { id: m.id },
        update: {
          grade: m.grade,
          subject: m.subject,
          part: m.part,
          title: m.title,
          orderIndex: m.orderIndex,
          comingSoon: m.comingSoon,
        },
        create: {
          id: m.id,
          grade: m.grade,
          subject: m.subject,
          part: m.part,
          title: m.title,
          orderIndex: m.orderIndex,
          comingSoon: m.comingSoon,
        },
      });
    }

    // 2. Ensure course-g2-p2 exists
    await client.course.upsert({
      where: { id: 'course-g2-p2' },
      update: {
        title: '2-sinf · Matematika · 2-qism',
        description: '2-sinf Matematika 2-qism: 42–76-darslar (35 ta mavzu, 700 ta savol)',
        gradeMin: 2,
        gradeMax: 2,
        mode: Mode.KIDS,
        orderIndex: 22,
      },
      create: {
        id: 'course-g2-p2',
        title: '2-sinf · Matematika · 2-qism',
        description: '2-sinf Matematika 2-qism: 42–76-darslar (35 ta mavzu, 700 ta savol)',
        gradeMin: 2,
        gradeMax: 2,
        mode: Mode.KIDS,
        orderIndex: 22,
      },
    });

    // 3. Upsert all 35 lessons + their Section + 20 test Questions (700 questions total)
    let upsertedLessons = 0;
    let upsertedQuestions = 0;

    for (const cl of grade2Part2Lessons) {
      await client.lesson.upsert({
        where: { id: cl.id },
        update: {
          courseId: 'course-g2-p2',
          moduleId: cl.moduleId,
          title: cl.title,
          topicKey: `topic-${cl.id}`,
          description: cl.shortDesc,
          shortDesc: cl.shortDesc,
          emoji: cl.emoji,
          intro: cl.intro,
          keyPoints: JSON.stringify(cl.keyPoints || []),
          miniExample: cl.miniExample,
          contentMd: cl.textExplanation || cl.intro,
          rewardXP: cl.xpReward,
          rewardCoins: cl.coinReward,
          xpReward: cl.xpReward,
          coinReward: cl.coinReward,
          estMinutes: cl.estMinutes,
          questionCount: cl.questionCount,
          grade: 2,
          bookNumber: null,
          chapterTitle: cl.chapterTitle,
          isReview: Boolean(cl.isReview),
          orderIndex: cl.order,
        },
        create: {
          id: cl.id,
          courseId: 'course-g2-p2',
          moduleId: cl.moduleId,
          title: cl.title,
          topicKey: `topic-${cl.id}`,
          description: cl.shortDesc,
          shortDesc: cl.shortDesc,
          emoji: cl.emoji,
          intro: cl.intro,
          keyPoints: JSON.stringify(cl.keyPoints || []),
          miniExample: cl.miniExample,
          contentMd: cl.textExplanation || cl.intro,
          rewardXP: cl.xpReward,
          rewardCoins: cl.coinReward,
          xpReward: cl.xpReward,
          coinReward: cl.coinReward,
          estMinutes: cl.estMinutes,
          questionCount: cl.questionCount,
          grade: 2,
          bookNumber: null,
          chapterTitle: cl.chapterTitle,
          isReview: Boolean(cl.isReview),
          orderIndex: cl.order,
        },
      });
      upsertedLessons++;

      const sectionId = `${cl.id}-s1`;
      await client.section.upsert({
        where: { id: sectionId },
        update: {
          lessonId: cl.id,
          title: cl.title,
          orderIndex: 1,
        },
        create: {
          id: sectionId,
          lessonId: cl.id,
          title: cl.title,
          orderIndex: 1,
        },
      });

      const questions = cl.test || cl.questions || [];
      for (let qIdx = 0; qIdx < questions.length; qIdx++) {
        const q = questions[qIdx];
        const correctAnswer = q.options[q.correctIndex] ?? q.options[0] ?? '';
        await client.question.upsert({
          where: { id: q.id },
          update: {
            lessonId: cl.id,
            sectionId,
            kind: 'test',
            order: q.order || qIdx + 1,
            step: 5,
            text: q.text,
            prompt: q.text,
            type: QuestionType.MULTIPLE_CHOICE,
            optionsJson: JSON.stringify(q.options),
            options: JSON.stringify(q.options),
            correctIndex: q.correctIndex,
            correctAnswer,
            explanation: q.explanation || '',
            orderIndex: qIdx + 1,
          },
          create: {
            id: q.id,
            lessonId: cl.id,
            sectionId,
            kind: 'test',
            order: q.order || qIdx + 1,
            step: 5,
            text: q.text,
            prompt: q.text,
            type: QuestionType.MULTIPLE_CHOICE,
            optionsJson: JSON.stringify(q.options),
            options: JSON.stringify(q.options),
            correctIndex: q.correctIndex,
            correctAnswer,
            explanation: q.explanation || '',
            orderIndex: qIdx + 1,
          },
        });
        upsertedQuestions++;
      }
    }

    console.log(
      `✅ [Seed] 2-sinf 2-qism tayyor: ${upsertedLessons} ta mavzu, ${upsertedQuestions} ta test savoli (idempotent upsert).`
    );
    return { lessons: upsertedLessons, questions: upsertedQuestions };
  } finally {
    if (shouldDisconnect) {
      await client.$disconnect();
    }
  }
}

const isDirectRun =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  seedGrade2Part2()
    .catch((e) => {
      console.error('❌ [Seed G2P2] Xatolik:', e);
      process.exit(1);
    });
}
