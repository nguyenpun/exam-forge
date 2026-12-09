import { describe, expect, it } from 'vitest';
import type {
  EssayEvaluation,
  ExamSchema,
  TrueFalseQuestion,
  UserAttempt,
} from '../types/exam';
import {
  countWords,
  gradeExam,
  gradeTrueFalseQuestion,
  normalizeShortAnswer,
} from './gradingEngine';

describe('countWords', () => {
  it('returns 0 for empty, whitespace-only, or punctuation-only strings', () => {
    expect(countWords('')).toBe(0);
    expect(countWords('   \n\t  ')).toBe(0);
    expect(countWords('... — - , !')).toBe(0);
  });

  it('counts Vietnamese words accurately with diacritics, newlines, and extra whitespace', () => {
    expect(countWords('  Tôi   yêu  Việt Nam! \n Học tập - rèn luyện.  ')).toBe(8);
    expect(countWords('Đoạn văn nghị luận xã hội năm 2025.')).toBe(8);
  });

  it('handles NFD decomposed Vietnamese Unicode consistently', () => {
    const nfd = 'Hoa\u0300 Bi\u0300nh la\u0300 que\u0302 hu\u031Bo\u031Bng';
    expect(countWords(nfd)).toBe(5);
  });
});

describe('normalizeShortAnswer', () => {
  it('trims, collapses multiple spaces, normalizes Unicode NFC, and lowercases by default', () => {
    const nfd = '  Ha\u0300   No\u0323̂i  ';
    expect(normalizeShortAnswer(nfd)).toBe('ha\u0300 n\u1ED9i'.normalize('NFC'));
    expect(normalizeShortAnswer('  TP.   Hồ   Chí   Minh  ')).toBe(
      'tp. hồ chí minh'
    );
  });

  it('preserves case when caseSensitive is true', () => {
    expect(normalizeShortAnswer('  NaCl  ', true)).toBe('NaCl');
    expect(normalizeShortAnswer('  nacl  ', true)).toBe('nacl');
    expect(normalizeShortAnswer('  NaCl  ', false)).toBe('nacl');
  });

  it('normalizes Vietnamese comma and dot decimal separators equivalently when numeric', () => {
    expect(normalizeShortAnswer('3,5')).toBe('3.5');
    expect(normalizeShortAnswer('3.5')).toBe('3.5');
    expect(normalizeShortAnswer('  3,50  ')).toBe('3.5');
    expect(normalizeShortAnswer('-0,25')).toBe('-0.25');
    expect(normalizeShortAnswer(',5')).toBe('0.5');
    expect(normalizeShortAnswer('+3,5')).toBe('3.5');
    expect(normalizeShortAnswer('-0')).toBe('0');
  });

  it('does not alter commas in non-numeric text or multi-number lists', () => {
    expect(normalizeShortAnswer('1, 2')).toBe('1, 2');
    expect(normalizeShortAnswer('Hà Nội, Việt Nam')).toBe('hà nội, việt nam');
  });
});

describe('gradeTrueFalseQuestion', () => {
  const tfQuestion: TrueFalseQuestion = {
    id: 'tf-1',
    sectionId: 'sec-tf',
    order: 1,
    type: 'true_false',
    prompt: 'Xét tính đúng sai của các mệnh đề sau:',
    points: 1,
    explanation: 'Giải thích chuẩn BGD 2025.',
    statements: [
      { id: 'a', text: 'Mệnh đề a', isTrue: true },
      { id: 'b', text: 'Mệnh đề b', isTrue: false },
      { id: 'c', text: 'Mệnh đề c', isTrue: true },
      { id: 'd', text: 'Mệnh đề d', isTrue: false },
    ],
  };

  it('awards 0 points when userAnswer is undefined or 0 statements match', () => {
    const missing = gradeTrueFalseQuestion(tfQuestion, undefined, 1);
    expect(missing.earnedPoints).toBe(0);
    expect(missing.isCorrect).toBe(false);
    expect(missing.isPartial).toBe(false);
    expect(missing.trueFalseBreakdown?.a.isCorrect).toBe(false);
    expect(missing.trueFalseBreakdown?.b.isCorrect).toBe(false);

    const zeroMatch = gradeTrueFalseQuestion(
      tfQuestion,
      {
        type: 'true_false',
        statements: { a: false, b: true, c: false, d: true },
      },
      1
    );
    expect(zeroMatch.earnedPoints).toBe(0);
    expect(zeroMatch.isCorrect).toBe(false);
    expect(zeroMatch.isPartial).toBe(false);
  });

  it('applies MOET progressive scoring for 1, 2, 3, and 4 correct sub-items', () => {
    const oneCorrect = gradeTrueFalseQuestion(
      tfQuestion,
      {
        type: 'true_false',
        statements: { a: true, b: true, c: false, d: true },
      },
      1
    );
    expect(oneCorrect.earnedPoints).toBe(0.1);
    expect(oneCorrect.isCorrect).toBe(false);
    expect(oneCorrect.isPartial).toBe(true);

    const twoCorrect = gradeTrueFalseQuestion(
      tfQuestion,
      {
        type: 'true_false',
        statements: { a: true, b: false },
      },
      1
    );
    expect(twoCorrect.earnedPoints).toBe(0.25);
    expect(twoCorrect.isCorrect).toBe(false);
    expect(twoCorrect.isPartial).toBe(true);
    expect(twoCorrect.trueFalseBreakdown?.d.userValue).toBeUndefined();
    expect(twoCorrect.trueFalseBreakdown?.d.isCorrect).toBe(false);

    const threeCorrect = gradeTrueFalseQuestion(
      tfQuestion,
      {
        type: 'true_false',
        statements: { a: true, b: false, c: true, d: true },
      },
      2
    );
    expect(threeCorrect.earnedPoints).toBe(1);
    expect(threeCorrect.isCorrect).toBe(false);
    expect(threeCorrect.isPartial).toBe(true);

    const fourCorrect = gradeTrueFalseQuestion(
      tfQuestion,
      {
        type: 'true_false',
        statements: { a: true, b: false, c: true, d: false },
      },
      3
    );
    expect(fourCorrect.earnedPoints).toBe(3);
    expect(fourCorrect.isCorrect).toBe(true);
    expect(fourCorrect.isPartial).toBe(false);
  });

  it('avoids floating-point noise and supports custom TrueFalseScoringRule', () => {
    const defaultScaled = gradeTrueFalseQuestion(
      tfQuestion,
      { type: 'true_false', statements: { a: true } },
      3
    );
    expect(defaultScaled.earnedPoints).toBe(0.3);

    const customRuleResult = gradeTrueFalseQuestion(
      tfQuestion,
      { type: 'true_false', statements: { a: true, b: false } },
      10,
      {
        oneCorrectRatio: 0.2,
        twoCorrectRatio: 0.4,
        threeCorrectRatio: 0.7,
        fourCorrectRatio: 1.0,
      }
    );
    expect(customRuleResult.earnedPoints).toBe(4);
  });

  it('normalizes numeric 1/2/3/4 sub-statement IDs to a/b/c/d', () => {
    const numericIdQuestion = {
      ...tfQuestion,
      statements: [
        { id: '1' as unknown as 'a', text: 'Mệnh đề 1', isTrue: true },
        { id: '2' as unknown as 'b', text: 'Mệnh đề 2', isTrue: false },
        { id: '3' as unknown as 'c', text: 'Mệnh đề 3', isTrue: true },
        { id: '4' as unknown as 'd', text: 'Mệnh đề 4', isTrue: false },
      ],
    };

    const result = gradeTrueFalseQuestion(
      numericIdQuestion,
      {
        type: 'true_false',
        statements: {
          '1': true,
          '2': false,
          '3': true,
          '4': false,
        } as unknown as Record<'a' | 'b' | 'c' | 'd', boolean>,
      },
      1
    );

    expect(result.earnedPoints).toBe(1);
    expect(result.isCorrect).toBe(true);
    expect(result.trueFalseBreakdown?.a.isCorrect).toBe(true);
    expect(result.trueFalseBreakdown?.d.isCorrect).toBe(true);
  });
});

describe('gradeExam', () => {
  const baseExam: ExamSchema = {
    id: 'exam-1',
    title: 'Đề kiểm tra Tổng hợp',
    subject: 'Toán - Văn',
    gradeLevel: '12',
    examStandard: 'moet_2025',
    durationMinutes: 90,
    totalPoints: 10,
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
    sections: [
      { id: 'sec-1', title: 'Phần I. Trắc nghiệm & Đúng/Sai', order: 1 },
      { id: 'sec-2', title: 'Phần II. Trả lời ngắn & Ghép nối', order: 2 },
      { id: 'sec-3', title: 'Phần III. Tự luận', order: 3 },
    ],
    passageGroups: [],
    questions: [
      {
        id: 'q-mcq',
        sectionId: 'sec-1',
        order: 1,
        type: 'mcq',
        prompt: '2 + 2 = ?',
        points: 1,
        options: [
          { key: 'A', text: '3' },
          { key: 'B', text: '4' },
          { key: 'C', text: '5' },
          { key: 'D', text: '6' },
        ],
        correctOption: 'B',
      },
      {
        id: 'q-tf',
        sectionId: 'sec-1',
        order: 2,
        type: 'true_false',
        prompt: 'Đánh giá các phát biểu:',
        points: 1,
        statements: [
          { id: 'a', text: 'a', isTrue: true },
          { id: 'b', text: 'b', isTrue: false },
          { id: 'c', text: 'c', isTrue: true },
          { id: 'd', text: 'd', isTrue: false },
        ],
      },
      {
        id: 'q-sa-text',
        sectionId: 'sec-2',
        order: 3,
        type: 'short_answer_or_matching',
        mode: 'short_answer',
        prompt: 'Thủ đô của Việt Nam?',
        points: 1,
        correctAnswer: 'Hà Nội',
        acceptedAnswers: ['Thủ đô Hà Nội'],
        caseSensitive: false,
      },
      {
        id: 'q-sa-num',
        sectionId: 'sec-2',
        order: 4,
        type: 'short_answer_or_matching',
        mode: 'short_answer',
        prompt: 'Giá trị xấp xỉ của pi?',
        points: 1,
        correctAnswer: '3,14',
        acceptedAnswers: ['3.14'],
        numericTolerance: 0.02,
      },
      {
        id: 'q-match',
        sectionId: 'sec-2',
        order: 5,
        type: 'short_answer_or_matching',
        mode: 'matching',
        prompt: 'Ghép cặp tác giả - tác phẩm:',
        points: 2,
        leftColumn: [
          { id: '1', label: 'Nguyễn Du' },
          { id: '2', label: 'Nam Cao' },
          { id: '3', label: 'Tố Hữu' },
          { id: '4', label: 'Xuân Quỳnh' },
        ],
        rightColumn: [
          { id: 'A', label: 'Truyện Kiều' },
          { id: 'B', label: 'Chí Phèo' },
          { id: 'C', label: 'Việt Bắc' },
          { id: 'D', label: 'Sóng' },
        ],
        correctPairs: { '1': 'A', '2': 'B', '3': 'C', '4': 'D' },
      },
      {
        id: 'q-essay',
        sectionId: 'sec-3',
        order: 6,
        type: 'essay',
        prompt: 'Viết đoạn văn nghị luận.',
        points: 4,
        rubric: 'Đủ ý, lập luận chặt chẽ.',
      },
    ],
    scoringConfig: {
      primaryScale: 'moet_10',
      moetScaleMax: 10,
      vsatScaleMax: 150,
      sectionWeights: [],
    },
  };

  it('grades all 4 question types including short_answer, partial matching, and pending essay', () => {
    const attempt: UserAttempt = {
      id: 'att-1',
      examId: 'exam-1',
      startedAt: '2026-12-09T08:00:00.000Z',
      elapsedSeconds: 1845,
      flaggedQuestionIds: [],
      answers: {
        'q-mcq': { type: 'mcq', selectedOption: 'B' }, // 1/1
        'q-tf': {
          type: 'true_false',
          statements: { a: true, b: false, c: true, d: true }, // 3/4 -> 0.5/1
        },
        'q-sa-text': {
          type: 'short_answer_or_matching',
          mode: 'short_answer',
          text: '  hà   nội  ', // matches 'Hà Nội' -> 1/1
        },
        'q-sa-num': {
          type: 'short_answer_or_matching',
          mode: 'short_answer',
          text: '3,15', // within numericTolerance 0.02 of 3.14 -> 1/1
        },
        'q-match': {
          type: 'short_answer_or_matching',
          mode: 'matching',
          pairs: { '1': 'A', '2': 'B', '3': 'D', '4': 'C' }, // 2/4 -> 1/2
        },
        'q-essay': {
          type: 'essay',
          text: 'Bài làm tự luận của học sinh.',
          wordCount: 7,
        },
      },
    };

    const report = gradeExam(baseExam, attempt);

    expect(report.rawScore).toBe(4.5);
    expect(report.maxRawScore).toBe(10);
    expect(report.moetScore10).toBe(4.5);
    expect(report.vsatScore150).toBe(67.5);
    expect(report.accuracyPercent).toBe(45);
    expect(report.timeSpentSeconds).toBe(1845);

    const matchResult = report.questionResults.find((r) => r.questionId === 'q-match');
    expect(matchResult?.isCorrect).toBe(false);
    expect(matchResult?.isPartial).toBe(true);
    expect(matchResult?.earnedPoints).toBe(1);

    const essayResult = report.questionResults.find((r) => r.questionId === 'q-essay');
    expect(essayResult?.earnedPoints).toBe(0);
    expect(essayResult?.correctSummary).toBe('Chờ chấm tự luận bằng AI');

    expect(report.sectionBreakdowns).toHaveLength(3);
    expect(report.sectionBreakdowns[0]).toMatchObject({
      sectionId: 'sec-1',
      earnedPoints: 1.5,
      maxPoints: 2,
      correctCount: 1,
      totalQuestions: 2,
      accuracyPercent: 75,
    });
  });

  it('handles caseSensitive short_answer, numeric tolerance rejection, and blank essay note', () => {
    const strictExam: ExamSchema = {
      ...baseExam,
      questions: [
        {
          id: 'q-case',
          sectionId: 'sec-2',
          order: 1,
          type: 'short_answer_or_matching',
          mode: 'short_answer',
          prompt: 'Ký hiệu hóa học của Natri?',
          points: 2,
          correctAnswer: 'Na',
          acceptedAnswers: [],
          caseSensitive: true,
        },
        {
          id: 'q-tol',
          sectionId: 'sec-2',
          order: 2,
          type: 'short_answer_or_matching',
          mode: 'short_answer',
          prompt: 'Giá trị x?',
          points: 2,
          correctAnswer: '3,5',
          acceptedAnswers: [],
          numericTolerance: 0.05,
        },
        {
          id: 'q-essay-blank',
          sectionId: 'sec-3',
          order: 3,
          type: 'essay',
          prompt: 'Viết bài.',
          points: 6,
          rubric: 'Chuẩn',
        },
      ],
    };

    const attempt: UserAttempt = {
      id: 'att-2',
      examId: strictExam.id,
      startedAt: '2026-12-09T08:00:00.000Z',
      elapsedSeconds: 300,
      flaggedQuestionIds: [],
      answers: {
        'q-case': {
          type: 'short_answer_or_matching',
          mode: 'short_answer',
          text: 'na', // wrong case
        },
        'q-tol': {
          type: 'short_answer_or_matching',
          mode: 'short_answer',
          text: '3,6', // diff 0.1 > 0.05
        },
        'q-essay-blank': {
          type: 'essay',
          text: '   ',
        },
      },
    };

    const report = gradeExam(strictExam, attempt);
    expect(report.rawScore).toBe(0);
    expect(report.questionResults[0]?.isCorrect).toBe(false);
    expect(report.questionResults[1]?.isCorrect).toBe(false);
    expect(report.questionResults[2]?.correctSummary).toBe('Chưa trả lời');
  });

  it('applies custom sectionWeights, scales/clamps essay evaluations, and converts 10-pt and 150-pt scales', () => {
    const attempt: UserAttempt = {
      id: 'att-3',
      examId: baseExam.id,
      startedAt: '2026-12-09T08:00:00.000Z',
      elapsedSeconds: 3600,
      flaggedQuestionIds: [],
      customScoringConfig: {
        primaryScale: 'vsat_150',
        moetScaleMax: 10,
        vsatScaleMax: 150,
        sectionWeights: [
          { sectionId: 'sec-1', points: 4 }, // sec-1 raw 2 -> 4 (x2)
          { sectionId: 'sec-2', points: 4 }, // sec-2 raw 4 -> 4 (x1)
          { sectionId: 'sec-3', points: 12 }, // sec-3 raw 4 -> 12 (x3)
        ],
      },
      answers: {
        'q-mcq': { type: 'mcq', selectedOption: 'B' }, // 2/2
        'q-tf': {
          type: 'true_false',
          statements: { a: true, b: false, c: true, d: false }, // 4/4 -> 2/2
        },
        'q-sa-text': {
          type: 'short_answer_or_matching',
          mode: 'short_answer',
          text: 'Thủ đô Hà Nội', // 1/1
        },
        'q-sa-num': {
          type: 'short_answer_or_matching',
          mode: 'short_answer',
          text: '3.14', // 1/1
        },
        'q-match': {
          type: 'short_answer_or_matching',
          mode: 'matching',
          pairs: { '1': 'A', '2': 'B', '3': 'C', '4': 'D' }, // 2/2
        },
        'q-essay': {
          type: 'essay',
          text: 'Bài văn hoàn chỉnh...',
        },
      },
    };

    const essayEval: EssayEvaluation = {
      criteria: {
        formatAndWordCount: {
          criterion: 'format_and_word_count',
          label: 'Hình thức',
          score: 1,
          maxScore: 1,
          comment: 'Tốt',
        },
        thesisIdentification: {
          criterion: 'thesis_identification',
          label: 'Luận điểm',
          score: 1,
          maxScore: 1,
          comment: 'Rõ',
        },
        argumentationAndEvidence: {
          criterion: 'argumentation_and_evidence',
          label: 'Lập luận',
          score: 1,
          maxScore: 1,
          comment: 'Chặt chẽ',
        },
        expressionAndCreativity: {
          criterion: 'expression_and_creativity',
          label: 'Diễn đạt',
          score: 0,
          maxScore: 1,
          comment: 'Khá',
        },
      },
      overallScore: 3, // out of 4 -> scaled to sec-3 weight (12) = 9
      maxScore: 4,
      wordCount: 250,
      feedback: 'Bài viết tốt.',
      strengths: ['Lập luận rõ ràng'],
      improvements: ['Cần sáng tạo hơn'],
      evaluatedBy: 'gemini',
    };

    const report = gradeExam(baseExam, attempt, { 'q-essay': essayEval });

    expect(report.maxRawScore).toBe(20);
    expect(report.rawScore).toBe(17); // 4 + 4 + 9
    expect(report.moetScore10).toBe(8.5);
    expect(report.vsatScore150).toBe(127.5);
    expect(report.accuracyPercent).toBe(85);

    const essayResult = report.questionResults.find((r) => r.questionId === 'q-essay');
    expect(essayResult?.maxPoints).toBe(12);
    expect(essayResult?.earnedPoints).toBe(9);
    expect(essayResult?.isPartial).toBe(true);
    expect(essayResult?.essayEvaluation).toEqual(essayEval);
  });

  it('clamps out-of-range essay scores safely to [0, maxQuestionPoints]', () => {
    const singleEssayExam: ExamSchema = {
      ...baseExam,
      sections: [{ id: 'sec-3', title: 'Tự luận', order: 1 }],
      questions: [
        {
          id: 'q-essay',
          sectionId: 'sec-3',
          order: 1,
          type: 'essay',
          prompt: 'Viết.',
          points: 5,
          rubric: 'Chuẩn',
        },
      ],
    };

    const attempt: UserAttempt = {
      id: 'att-clamp',
      examId: singleEssayExam.id,
      startedAt: '2026-12-09T08:00:00.000Z',
      elapsedSeconds: 100,
      flaggedQuestionIds: [],
      answers: { 'q-essay': { type: 'essay', text: 'Test' } },
    };

    const overMaxEval: EssayEvaluation = {
      criteria: {
        formatAndWordCount: {
          criterion: 'format_and_word_count',
          label: 'Hình thức',
          score: 2,
          maxScore: 2,
          comment: '',
        },
        thesisIdentification: {
          criterion: 'thesis_identification',
          label: 'Luận điểm',
          score: 2,
          maxScore: 2,
          comment: '',
        },
        argumentationAndEvidence: {
          criterion: 'argumentation_and_evidence',
          label: 'Lập luận',
          score: 2,
          maxScore: 2,
          comment: '',
        },
        expressionAndCreativity: {
          criterion: 'expression_and_creativity',
          label: 'Diễn đạt',
          score: 2,
          maxScore: 2,
          comment: '',
        },
      },
      overallScore: 99,
      maxScore: 5,
      wordCount: 1,
      feedback: '',
      strengths: [],
      improvements: [],
      evaluatedBy: 'heuristic',
    };

    const clampedReport = gradeExam(singleEssayExam, attempt, {
      'q-essay': overMaxEval,
    });
    expect(clampedReport.rawScore).toBe(5);
    expect(clampedReport.questionResults[0]?.isCorrect).toBe(true);
  });

  it('handles zero-question exams safely without NaN', () => {
    const emptyExam: ExamSchema = {
      ...baseExam,
      sections: [{ id: 'sec-empty', title: 'Trống', order: 1 }],
      questions: [],
    };
    const emptyAttempt: UserAttempt = {
      id: 'att-empty',
      examId: emptyExam.id,
      startedAt: '2026-12-09T08:00:00.000Z',
      elapsedSeconds: 0,
      flaggedQuestionIds: [],
      answers: {},
    };

    const report = gradeExam(emptyExam, emptyAttempt);

    expect(report.rawScore).toBe(0);
    expect(report.maxRawScore).toBe(0);
    expect(report.moetScore10).toBe(0);
    expect(report.vsatScore150).toBe(0);
    expect(report.accuracyPercent).toBe(0);
    expect(report.questionResults).toEqual([]);
    expect(report.sectionBreakdowns).toEqual([
      {
        sectionId: 'sec-empty',
        sectionTitle: 'Trống',
        earnedPoints: 0,
        maxPoints: 0,
        correctCount: 0,
        totalQuestions: 0,
        accuracyPercent: 0,
      },
    ]);
  });
});
