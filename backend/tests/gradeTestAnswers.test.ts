import { gradeTestAnswers } from '../src/modules/lessons/gradeTestAnswers.js';

describe('gradeTestAnswers', () => {
  it('uses zero-based correct option indexes and rounds 12 of 20 to a passing 60%', () => {
    const questions = Array.from({ length: 20 }, (_, index) => ({
      id: `question-${index + 1}`,
      options: ['A', 'B', 'C', 'D'],
      correctIndex: index % 4,
    }));
    const answers = Object.fromEntries(
      questions.map((question, index) => [
        question.id,
        index < 12 ? question.correctIndex : (question.correctIndex + 1) % 4,
      ]),
    );

    expect(gradeTestAnswers('lesson-g1-01', questions, answers)).toMatchObject({
      correctCount: 12,
      totalCount: 20,
      percent: 60,
      isPassed: true,
    });
  });

  it('does not count missing or invalid answer keys as option zero', () => {
    const result = gradeTestAnswers(
      'lesson-g1-01',
      [
        { id: 'missing-key', options: ['A', 'B'] },
        { id: 'answer-key', options: ['A', 'B'], correctAnswer: 'B' },
      ],
      { 'missing-key': 0, 'answer-key': 1 },
    );

    expect(result.correctCount).toBe(1);
    expect(result.reviews[0].isCorrect).toBe(false);
    expect(result.reviews[0].correctOption).toBe(-1);
  });
});
