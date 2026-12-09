import type {
  EssayEvaluation,
  EssayQuestion,
  ExamSchema,
  GradingReport,
  MatchingQuestion,
  McqQuestion,
  Question,
  QuestionGradeResult,
  SectionBreakdown,
  ShortAnswerQuestion,
  TrueFalseItemBreakdown,
  TrueFalseQuestion,
  TrueFalseScoringRule,
  TrueFalseStatementId,
  UserAnswer,
  UserAttempt,
} from '../types/exam';

const TRUE_FALSE_IDS: readonly TrueFalseStatementId[] = ['a', 'b', 'c', 'd'];

function normalizeTrueFalseId(rawId: string): TrueFalseStatementId | null {
  const key = rawId.trim().toLowerCase();
  if (key === 'a' || key === '1') return 'a';
  if (key === 'b' || key === '2') return 'b';
  if (key === 'c' || key === '3') return 'c';
  if (key === 'd' || key === '4') return 'd';
  return null;
}

const DEFAULT_TRUE_FALSE_RULE: TrueFalseScoringRule = {
  oneCorrectRatio: 0.1,
  twoCorrectRatio: 0.25,
  threeCorrectRatio: 0.5,
  fourCorrectRatio: 1.0,
};

function roundTo(value: number, decimals: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function generateReportId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `report-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Counts words in Vietnamese/Unicode text after trimming and normalizing whitespace.
 * Filters out standalone punctuation tokens that contain no letters or numbers.
 */
export function countWords(text: string): number {
  if (typeof text !== 'string') {
    return 0;
  }
  const trimmed = text.normalize('NFC').trim();
  if (!trimmed) {
    return 0;
  }
  const tokens = trimmed.split(/\s+/);
  let count = 0;
  for (const token of tokens) {
    if (/[\p{L}\p{N}]/u.test(token)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Normalizes short-answer text for comparison:
 * - Normalizes Unicode to NFC
 * - Trims and collapses whitespace
 * - Normalizes Vietnamese decimal `,` vs `.` when the value is numeric
 * - Lowercases when `!caseSensitive`
 */
export function normalizeShortAnswer(
  value: string,
  caseSensitive = false
): string {
  if (typeof value !== 'string') {
    return '';
  }

  const normalized = value.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!normalized) {
    return '';
  }

  const numericPattern = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:[eE][+-]?\d+)?$/;
  if (numericPattern.test(normalized)) {
    const dotNormalized = normalized.replace(',', '.');
    const hasDecimalSignOrExp =
      dotNormalized.includes('.') ||
      dotNormalized.startsWith('+') ||
      dotNormalized === '-0' ||
      /[eE]/.test(dotNormalized);
    if (hasDecimalSignOrExp) {
      const parsed = Number(dotNormalized);
      if (Number.isFinite(parsed)) {
        return String(parsed === 0 ? 0 : parsed);
      }
    }
    return caseSensitive ? dotNormalized : dotNormalized.toLowerCase();
  }

  return caseSensitive ? normalized : normalized.toLowerCase();
}

function parseNumericValue(value: string): number | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.normalize('NFC').trim();
  if (!trimmed) {
    return null;
  }
  const numericPattern = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:[eE][+-]?\d+)?$/;
  if (!numericPattern.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Grades a 4-statement True/False question using the MOET progressive scoring rule:
 * 0 correct = 0, 1 = 0.10*P, 2 = 0.25*P, 3 = 0.50*P, 4 = 1.00*P (or custom ratios).
 */
export function gradeTrueFalseQuestion(
  question: TrueFalseQuestion,
  userAnswer: UserAnswer | undefined,
  maxPoints: number,
  rule?: TrueFalseScoringRule
): QuestionGradeResult {
  const safeMaxPoints = Number.isFinite(maxPoints) && maxPoints > 0 ? maxPoints : 0;
  const effectiveRule: TrueFalseScoringRule = {
    oneCorrectRatio: rule?.oneCorrectRatio ?? DEFAULT_TRUE_FALSE_RULE.oneCorrectRatio,
    twoCorrectRatio: rule?.twoCorrectRatio ?? DEFAULT_TRUE_FALSE_RULE.twoCorrectRatio,
    threeCorrectRatio: rule?.threeCorrectRatio ?? DEFAULT_TRUE_FALSE_RULE.threeCorrectRatio,
    fourCorrectRatio: rule?.fourCorrectRatio ?? DEFAULT_TRUE_FALSE_RULE.fourCorrectRatio,
  };

  const userStatementsRaw =
    userAnswer?.type === 'true_false' ? userAnswer.statements : undefined;
  const userStatements = new Map<TrueFalseStatementId, boolean>();
  if (userStatementsRaw) {
    for (const [rawKey, val] of Object.entries(userStatementsRaw)) {
      if (typeof val !== 'boolean') {
        continue;
      }
      const normId = normalizeTrueFalseId(rawKey);
      if (normId) {
        userStatements.set(normId, val);
      }
    }
  }

  const statementMap = new Map<
    TrueFalseStatementId,
    TrueFalseQuestion['statements'][number]
  >();
  for (const stmt of question.statements) {
    const normId = normalizeTrueFalseId(String(stmt.id));
    if (normId) {
      statementMap.set(normId, stmt);
    }
  }

  const breakdownEntries: Partial<
    Record<TrueFalseStatementId, TrueFalseItemBreakdown>
  > = {};
  const summaryParts: string[] = [];
  let correctCount = 0;

  for (const id of TRUE_FALSE_IDS) {
    const stmt = statementMap.get(id);
    const correctValue = stmt ? stmt.isTrue : false;
    const userValue = userStatements.get(id);
    const isItemCorrect =
      stmt !== undefined && userValue !== undefined && userValue === correctValue;

    if (isItemCorrect) {
      correctCount += 1;
    }

    breakdownEntries[id] = {
      userValue,
      correctValue,
      isCorrect: isItemCorrect,
    };

    summaryParts.push(`${id}) ${correctValue ? 'Đúng' : 'Sai'}`);
  }

  let ratio = 0;
  if (correctCount === 1) {
    ratio = effectiveRule.oneCorrectRatio;
  } else if (correctCount === 2) {
    ratio = effectiveRule.twoCorrectRatio;
  } else if (correctCount === 3) {
    ratio = effectiveRule.threeCorrectRatio;
  } else if (correctCount === 4) {
    ratio = effectiveRule.fourCorrectRatio;
  }

  const earnedPoints = roundTo(safeMaxPoints * ratio, 6);
  const trueFalseBreakdown = breakdownEntries as Record<
    TrueFalseStatementId,
    TrueFalseItemBreakdown
  >;

  return {
    questionId: question.id,
    sectionId: question.sectionId,
    type: 'true_false',
    isCorrect: correctCount === 4,
    isPartial: correctCount >= 1 && correctCount <= 3,
    earnedPoints,
    maxPoints: roundTo(safeMaxPoints, 6),
    userAnswer,
    correctSummary: summaryParts.join(', '),
    explanation: question.explanation,
    trueFalseBreakdown,
  };
}

function gradeMcqQuestion(
  question: McqQuestion,
  userAnswer: UserAnswer | undefined,
  maxPoints: number
): QuestionGradeResult {
  const safeMaxPoints = Number.isFinite(maxPoints) && maxPoints > 0 ? maxPoints : 0;
  const selectedOption =
    userAnswer?.type === 'mcq' ? userAnswer.selectedOption : null;
  const isCorrect =
    selectedOption !== null && selectedOption === question.correctOption;

  const correctOptionObj = question.options.find(
    (opt) => opt.key === question.correctOption
  );
  const correctSummary = correctOptionObj
    ? `${question.correctOption}. ${correctOptionObj.text}`
    : `Đáp án đúng: ${question.correctOption}`;

  return {
    questionId: question.id,
    sectionId: question.sectionId,
    type: 'mcq',
    isCorrect,
    isPartial: false,
    earnedPoints: isCorrect ? roundTo(safeMaxPoints, 6) : 0,
    maxPoints: roundTo(safeMaxPoints, 6),
    userAnswer,
    correctSummary,
    explanation: question.explanation,
  };
}

function gradeShortAnswerQuestion(
  question: ShortAnswerQuestion,
  userAnswer: UserAnswer | undefined,
  maxPoints: number
): QuestionGradeResult {
  const safeMaxPoints = Number.isFinite(maxPoints) && maxPoints > 0 ? maxPoints : 0;
  const userText =
    userAnswer?.type === 'short_answer_or_matching' &&
    userAnswer.mode === 'short_answer'
      ? userAnswer.text
      : '';

  const caseSensitive = Boolean(question.caseSensitive);
  const normalizedUser = normalizeShortAnswer(userText, caseSensitive);

  const candidates = [
    question.correctAnswer,
    ...(question.acceptedAnswers ?? []),
  ].filter((item) => typeof item === 'string' && item.trim().length > 0);

  let isCorrect = false;

  if (normalizedUser.length > 0) {
    for (const candidate of candidates) {
      if (normalizedUser === normalizeShortAnswer(candidate, caseSensitive)) {
        isCorrect = true;
        break;
      }
    }

    if (!isCorrect && question.numericTolerance !== undefined) {
      const userNumeric = parseNumericValue(userText);
      if (userNumeric !== null) {
        const tolerance = Math.max(0, question.numericTolerance);
        for (const candidate of candidates) {
          const candNumeric = parseNumericValue(candidate);
          if (
            candNumeric !== null &&
            Math.abs(userNumeric - candNumeric) <= tolerance
          ) {
            isCorrect = true;
            break;
          }
        }
      }
    }
  }

  const correctSummary = question.unit
    ? `${question.correctAnswer} ${question.unit}`
    : question.correctAnswer;

  return {
    questionId: question.id,
    sectionId: question.sectionId,
    type: 'short_answer_or_matching',
    isCorrect,
    isPartial: false,
    earnedPoints: isCorrect ? roundTo(safeMaxPoints, 6) : 0,
    maxPoints: roundTo(safeMaxPoints, 6),
    userAnswer,
    correctSummary,
    explanation: question.explanation,
  };
}

function gradeMatchingQuestion(
  question: MatchingQuestion,
  userAnswer: UserAnswer | undefined,
  maxPoints: number
): QuestionGradeResult {
  const safeMaxPoints = Number.isFinite(maxPoints) && maxPoints > 0 ? maxPoints : 0;
  const correctEntries = Object.entries(question.correctPairs ?? {});
  const totalPairs = correctEntries.length;

  const userPairs =
    userAnswer?.type === 'short_answer_or_matching' &&
    userAnswer.mode === 'matching'
      ? userAnswer.pairs
      : {};

  let matchedPairs = 0;
  for (const [leftId, expectedRightId] of correctEntries) {
    if (userPairs[leftId] === expectedRightId) {
      matchedPairs += 1;
    }
  }

  const isCorrect = totalPairs > 0 && matchedPairs === totalPairs;
  const isPartial =
    totalPairs > 0 && matchedPairs > 0 && matchedPairs < totalPairs;
  const earnedPoints =
    totalPairs > 0
      ? roundTo((matchedPairs / totalPairs) * safeMaxPoints, 6)
      : 0;

  const correctSummary =
    correctEntries.length > 0
      ? correctEntries.map(([left, right]) => `${left} → ${right}`).join(', ')
      : 'Không có cặp ghép mẫu';

  return {
    questionId: question.id,
    sectionId: question.sectionId,
    type: 'short_answer_or_matching',
    isCorrect,
    isPartial,
    earnedPoints,
    maxPoints: roundTo(safeMaxPoints, 6),
    userAnswer,
    correctSummary,
    explanation: question.explanation,
  };
}

function gradeEssayQuestion(
  question: EssayQuestion,
  userAnswer: UserAnswer | undefined,
  maxPoints: number,
  evaluation?: EssayEvaluation
): QuestionGradeResult {
  const safeMaxPoints = Number.isFinite(maxPoints) && maxPoints > 0 ? maxPoints : 0;
  const userText = userAnswer?.type === 'essay' ? userAnswer.text : '';

  if (!evaluation) {
    const note =
      userText.trim().length > 0 ? 'Chờ chấm tự luận bằng AI' : 'Chưa trả lời';
    return {
      questionId: question.id,
      sectionId: question.sectionId,
      type: 'essay',
      isCorrect: false,
      isPartial: false,
      earnedPoints: 0,
      maxPoints: roundTo(safeMaxPoints, 6),
      userAnswer,
      correctSummary: note,
      explanation: question.explanation,
    };
  }

  const rawEvalScore = Number.isFinite(evaluation.overallScore)
    ? evaluation.overallScore
    : 0;
  const evalMaxScore =
    Number.isFinite(evaluation.maxScore) && evaluation.maxScore > 0
      ? evaluation.maxScore
      : safeMaxPoints;

  const scaledScore =
    evalMaxScore > 0
      ? (rawEvalScore / evalMaxScore) * safeMaxPoints
      : rawEvalScore;
  const clampedScore = Math.max(0, Math.min(safeMaxPoints, scaledScore));
  const earnedPoints = roundTo(clampedScore, 6);

  const isCorrect = safeMaxPoints > 0 && earnedPoints >= safeMaxPoints;
  const isPartial =
    safeMaxPoints > 0 && earnedPoints > 0 && earnedPoints < safeMaxPoints;

  return {
    questionId: question.id,
    sectionId: question.sectionId,
    type: 'essay',
    isCorrect,
    isPartial,
    earnedPoints,
    maxPoints: roundTo(safeMaxPoints, 6),
    userAnswer,
    correctSummary: `Điểm tự luận: ${roundTo(earnedPoints, 2)}/${roundTo(safeMaxPoints, 2)}`,
    explanation: question.explanation,
    essayEvaluation: evaluation,
  };
}

function computeQuestionMaxPoints(
  exam: ExamSchema,
  sectionTargetPointsMap: Map<string, number>
): Map<string, number> {
  const questionsBySection = new Map<string, Question[]>();
  for (const question of exam.questions) {
    const list = questionsBySection.get(question.sectionId) ?? [];
    list.push(question);
    questionsBySection.set(question.sectionId, list);
  }

  const maxPointsMap = new Map<string, number>();

  for (const [sectionId, sectionQuestions] of questionsBySection.entries()) {
    const targetPoints = sectionTargetPointsMap.get(sectionId);
    const rawSectionSum = sectionQuestions.reduce(
      (sum, q) => sum + (Number.isFinite(q.points) && q.points > 0 ? q.points : 0),
      0
    );

    if (targetPoints !== undefined && Number.isFinite(targetPoints)) {
      const safeTarget = Math.max(0, targetPoints);
      for (const question of sectionQuestions) {
        const rawPoints =
          Number.isFinite(question.points) && question.points > 0
            ? question.points
            : 0;
        const scaled =
          rawSectionSum > 0
            ? (rawPoints / rawSectionSum) * safeTarget
            : sectionQuestions.length > 0
              ? safeTarget / sectionQuestions.length
              : 0;
        maxPointsMap.set(question.id, scaled);
      }
    } else {
      for (const question of sectionQuestions) {
        const rawPoints =
          Number.isFinite(question.points) && question.points > 0
            ? question.points
            : 0;
        maxPointsMap.set(question.id, rawPoints);
      }
    }
  }

  return maxPointsMap;
}

/**
 * Grades an entire exam attempt across all 4 question types, supporting
 * customizable section weights and dual MOET 10-point / V-SAT 150-point conversion.
 */
export function gradeExam(
  exam: ExamSchema,
  attempt: UserAttempt,
  essayEvaluations?: Record<string, EssayEvaluation>
): GradingReport {
  const scoringConfig = attempt.customScoringConfig ?? exam.scoringConfig;
  const sectionTargetPointsMap = new Map<string, number>();
  for (const weight of scoringConfig?.sectionWeights ?? []) {
    sectionTargetPointsMap.set(weight.sectionId, weight.points);
  }

  const questionMaxPoints = computeQuestionMaxPoints(exam, sectionTargetPointsMap);
  const orderedQuestions = [...exam.questions].sort((a, b) => a.order - b.order);

  const questionResults: QuestionGradeResult[] = [];
  for (const question of orderedQuestions) {
    const userAnswer = attempt.answers?.[question.id];
    const maxPoints = questionMaxPoints.get(question.id) ?? 0;

    switch (question.type) {
      case 'mcq':
        questionResults.push(gradeMcqQuestion(question, userAnswer, maxPoints));
        break;
      case 'true_false':
        questionResults.push(
          gradeTrueFalseQuestion(
            question,
            userAnswer,
            maxPoints,
            scoringConfig?.trueFalseRule
          )
        );
        break;
      case 'short_answer_or_matching':
        if (question.mode === 'short_answer') {
          questionResults.push(
            gradeShortAnswerQuestion(question, userAnswer, maxPoints)
          );
        } else {
          questionResults.push(
            gradeMatchingQuestion(question, userAnswer, maxPoints)
          );
        }
        break;
      case 'essay':
        questionResults.push(
          gradeEssayQuestion(
            question,
            userAnswer,
            maxPoints,
            essayEvaluations?.[question.id]
          )
        );
        break;
    }
  }

  const resultsBySection = new Map<string, QuestionGradeResult[]>();
  for (const result of questionResults) {
    const list = resultsBySection.get(result.sectionId) ?? [];
    list.push(result);
    resultsBySection.set(result.sectionId, list);
  }

  const orderedSections = [...exam.sections].sort((a, b) => a.order - b.order);
  const seenSectionIds = new Set<string>();
  const sectionBreakdowns: SectionBreakdown[] = [];

  const buildBreakdown = (
    sectionId: string,
    sectionTitle: string
  ): SectionBreakdown => {
    const items = resultsBySection.get(sectionId) ?? [];
    const earnedPoints = roundTo(
      items.reduce((sum, item) => sum + item.earnedPoints, 0),
      4
    );
    const maxPoints = roundTo(
      items.reduce((sum, item) => sum + item.maxPoints, 0),
      4
    );
    const correctCount = items.filter((item) => item.isCorrect).length;
    const totalQuestions = items.length;
    const accuracyPercent =
      maxPoints > 0 ? roundTo((earnedPoints / maxPoints) * 100, 2) : 0;

    return {
      sectionId,
      sectionTitle,
      earnedPoints,
      maxPoints,
      correctCount,
      totalQuestions,
      accuracyPercent,
    };
  };

  for (const section of orderedSections) {
    seenSectionIds.add(section.id);
    sectionBreakdowns.push(buildBreakdown(section.id, section.title));
  }

  for (const sectionId of resultsBySection.keys()) {
    if (!seenSectionIds.has(sectionId)) {
      sectionBreakdowns.push(buildBreakdown(sectionId, sectionId));
    }
  }

  const rawScore = roundTo(
    questionResults.reduce((sum, r) => sum + r.earnedPoints, 0),
    4
  );
  const maxRawScore = roundTo(
    questionResults.reduce((sum, r) => sum + r.maxPoints, 0),
    4
  );

  const moetMax = scoringConfig?.moetScaleMax || 10;
  const vsatMax = scoringConfig?.vsatScaleMax || 150;

  const moetScore10 =
    maxRawScore > 0
      ? roundTo((rawScore / maxRawScore) * moetMax, 2)
      : 0;
  const vsatScore150 =
    maxRawScore > 0
      ? roundTo((rawScore / maxRawScore) * vsatMax, 2)
      : 0;
  const accuracyPercent =
    maxRawScore > 0
      ? roundTo((rawScore / maxRawScore) * 100, 2)
      : 0;

  const timeSpentSeconds =
    Number.isFinite(attempt.elapsedSeconds) && attempt.elapsedSeconds > 0
      ? Math.round(attempt.elapsedSeconds)
      : 0;

  return {
    id: generateReportId(),
    examId: exam.id,
    examTitle: exam.title,
    subject: exam.subject,
    gradedAt: new Date().toISOString(),
    moetScore10,
    vsatScore150,
    rawScore,
    maxRawScore,
    accuracyPercent,
    timeSpentSeconds,
    sectionBreakdowns,
    questionResults,
    attempt,
  };
}
