export interface GradeableTestQuestion {
  id?: string;
  order?: number;
  text?: string;
  prompt?: string;
  options: string[];
  correctIndex?: number;
  correctAnswer?: string;
  explanation?: string;
}

export interface TestAnswerReview {
  id: string;
  order: number;
  text: string | undefined;
  options: string[];
  selectedOption: number;
  correctOption: number;
  isCorrect: boolean;
  explanation: string;
}

export interface TestGrade {
  correctCount: number;
  totalCount: number;
  percent: number;
  isPassed: boolean;
  reviews: TestAnswerReview[];
}

export function gradeTestAnswers(
  lessonId: string,
  questions: GradeableTestQuestion[],
  answers: Record<string, number> | number[],
): TestGrade {
  let correctCount = 0;
  const reviews = questions.map((question, index): TestAnswerReview => {
    const id = question.id || `q-${lessonId}-${index + 1}`;
    const selectedOption = Array.isArray(answers)
      ? answers[index] ?? -1
      : answers[id] ?? answers[String(index)] ?? answers[String(index + 1)] ?? -1;
    const indexedAnswer = question.correctIndex;
    const correctOption =
      Number.isInteger(indexedAnswer) &&
      indexedAnswer! >= 0 &&
      indexedAnswer! < question.options.length
        ? indexedAnswer!
        : question.correctAnswer
          ? question.options.findIndex(
              (option) => option.trim() === question.correctAnswer!.trim(),
            )
          : -1;
    const isCorrect =
      selectedOption >= 0 &&
      selectedOption < question.options.length &&
      correctOption >= 0 &&
      selectedOption === correctOption;

    if (isCorrect) correctCount++;

    return {
      id,
      order: question.order || index + 1,
      text: question.text || question.prompt,
      options: question.options,
      selectedOption,
      correctOption,
      isCorrect,
      explanation: question.explanation || '',
    };
  });

  const totalCount = questions.length;
  const percent =
    totalCount === 0 ? 0 : Math.round((correctCount / totalCount) * 100);

  return {
    correctCount,
    totalCount,
    percent,
    isPassed: percent >= 60,
    reviews,
  };
}
