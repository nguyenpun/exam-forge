/**
 * Core domain types and interfaces for the PDF CBT Exam Engine.
 * Supports Vietnamese MOET 2025 and V-SAT exam standards.
 */

import type { AIProviderId } from './aiProvider';

export type QuestionType =
  | 'mcq'
  | 'true_false'
  | 'short_answer_or_matching'
  | 'essay';

export type ExamStandard = 'moet_2025' | 'vsat' | 'custom';

export type GeminiModelId =
  | 'gemini-2.5-flash'
  | 'gemini-2.5-pro'
  | 'gemini-2.0-flash'
  | 'gemini-3-flash-preview'
  | 'gemini-3.1-pro-preview'
  | (string & {});

export type ThemeMode = 'light' | 'dark';

export type FontSizeOption = 'S' | 'M' | 'L';

export interface UiPreferences {
  theme: ThemeMode;
  fontSize: FontSizeOption;
}

export type McqOptionKey = 'A' | 'B' | 'C' | 'D';

export interface McqOption {
  key: McqOptionKey;
  text: string;
}

export type TrueFalseStatementId = 'a' | 'b' | 'c' | 'd';

export interface TrueFalseStatement {
  id: TrueFalseStatementId;
  text: string;
  isTrue: boolean;
}

export interface MatchingItem {
  id: string;
  label: string;
}

export type ShortAnswerOrMatchingMode = 'short_answer' | 'matching';

export interface BaseQuestion {
  id: string;
  sectionId: string;
  /** 1-based global question order within the exam */
  order: number;
  /** Display label such as "Câu 1" or "1" */
  questionNumber?: string;
  type: QuestionType;
  /** Question stem; supports Markdown and LaTeX ($...$ / $$...$$) */
  prompt: string;
  /** Raw points before section weight scaling */
  points: number;
  /** Optional link to a shared PassageGroup for split-screen stimulus rendering */
  passageGroupId?: string;
  /** Optional official answer explanation */
  explanation?: string;
  tags?: string[];
  difficulty?: 'easy' | 'medium' | 'hard';
}

export interface McqQuestion extends BaseQuestion {
  type: 'mcq';
  options: McqOption[];
  correctOption: McqOptionKey;
}

export interface TrueFalseQuestion extends BaseQuestion {
  type: 'true_false';
  statements: TrueFalseStatement[];
}

export interface ShortAnswerQuestion extends BaseQuestion {
  type: 'short_answer_or_matching';
  mode: 'short_answer';
  correctAnswer: string;
  acceptedAnswers: string[];
  caseSensitive?: boolean;
  numericTolerance?: number;
  unit?: string;
}

export interface MatchingQuestion extends BaseQuestion {
  type: 'short_answer_or_matching';
  mode: 'matching';
  leftColumn: MatchingItem[];
  rightColumn: MatchingItem[];
  /** Maps leftColumn item id -> rightColumn item id (e.g. { "1": "A", "2": "B" }) */
  correctPairs: Record<string, string>;
}

export type ShortAnswerOrMatchingQuestion =
  | ShortAnswerQuestion
  | MatchingQuestion;

export interface EssayQuestion extends BaseQuestion {
  type: 'essay';
  targetWordCount?: number;
  minWordCount?: number;
  maxWordCount?: number;
  rubric: string;
  rubricCriteria?: string[];
  sampleAnswer?: string;
}

export type Question =
  | McqQuestion
  | TrueFalseQuestion
  | ShortAnswerOrMatchingQuestion
  | EssayQuestion;

export interface ExamSection {
  id: string;
  title: string;
  description?: string;
  order: number;
  questionType?: QuestionType;
  defaultPointsPerQuestion?: number;
}

export interface PassageGroup {
  id: string;
  title?: string;
  content: string;
  source?: string;
  mediaNote?: string;
}

export interface SectionWeight {
  sectionId: string;
  /** Target total points allocated to this section */
  points: number;
  /** Optional explicit multiplier relative to raw points */
  weight?: number;
}

export interface TrueFalseScoringRule {
  /** Fraction of question points awarded for 1 correct statement (default 0.1) */
  oneCorrectRatio: number;
  /** Fraction of question points awarded for 2 correct statements (default 0.25) */
  twoCorrectRatio: number;
  /** Fraction of question points awarded for 3 correct statements (default 0.5) */
  threeCorrectRatio: number;
  /** Fraction of question points awarded for all 4 correct statements (default 1.0) */
  fourCorrectRatio: number;
}

export interface ScoringConfig {
  primaryScale: 'moet_10' | 'vsat_150';
  moetScaleMax: number;
  vsatScaleMax: number;
  sectionWeights: SectionWeight[];
  trueFalseRule?: TrueFalseScoringRule;
}

export interface ExamSchema {
  id: string;
  title: string;
  subject: string;
  gradeLevel: string;
  examStandard: ExamStandard;
  durationMinutes: number;
  totalPoints: number;
  createdAt: string;
  updatedAt: string;
  sourceFileName?: string;
  description?: string;
  instructions?: string;
  sections: ExamSection[];
  passageGroups: PassageGroup[];
  questions: Question[];
  scoringConfig: ScoringConfig;
}

export type UserAnswer =
  | {
      type: 'mcq';
      selectedOption: McqOptionKey | null;
    }
  | {
      type: 'true_false';
      statements: Partial<Record<TrueFalseStatementId, boolean>>;
    }
  | {
      type: 'short_answer_or_matching';
      mode: 'short_answer';
      text: string;
    }
  | {
      type: 'short_answer_or_matching';
      mode: 'matching';
      pairs: Record<string, string>;
    }
  | {
      type: 'essay';
      text: string;
      wordCount?: number;
    };

export interface UserAttempt {
  id: string;
  examId: string;
  answers: Record<string, UserAnswer>;
  flaggedQuestionIds: string[];
  startedAt: string;
  submittedAt?: string;
  elapsedSeconds: number;
  customScoringConfig?: ScoringConfig;
}

/**
 * Snapshot stored in localStorage every 5 seconds during an active exam session.
 */
export interface ActiveExamSession {
  examId: string;
  answers: Record<string, UserAnswer>;
  flaggedIds: string[];
  startedAt: string;
  lastSavedAt: string;
  elapsedSeconds: number;
  remainingSeconds: number;
  isPaused: boolean;
  currentQuestionIndex?: number;
  customScoringConfig?: ScoringConfig;
}

export type EssayCriterionKey =
  | 'format_and_word_count'
  | 'thesis_identification'
  | 'argumentation_and_evidence'
  | 'expression_and_creativity';

export interface EssayCriterionScore {
  criterion: EssayCriterionKey;
  label: string;
  score: number;
  maxScore: number;
  comment: string;
}

export interface EssayEvaluation {
  criteria: {
    formatAndWordCount: EssayCriterionScore;
    thesisIdentification: EssayCriterionScore;
    argumentationAndEvidence: EssayCriterionScore;
    expressionAndCreativity: EssayCriterionScore;
  };
  overallScore: number;
  maxScore: number;
  wordCount: number;
  feedback: string;
  strengths: string[];
  improvements: string[];
  evaluatedBy: 'gemini' | 'heuristic';
}

export interface TrueFalseItemBreakdown {
  userValue?: boolean;
  correctValue: boolean;
  isCorrect: boolean;
}

export interface QuestionGradeResult {
  questionId: string;
  sectionId: string;
  type: QuestionType;
  isCorrect: boolean;
  isPartial?: boolean;
  earnedPoints: number;
  maxPoints: number;
  userAnswer?: UserAnswer;
  correctSummary: string;
  explanation?: string;
  essayEvaluation?: EssayEvaluation;
  trueFalseBreakdown?: Record<TrueFalseStatementId, TrueFalseItemBreakdown>;
}

export interface SectionBreakdown {
  sectionId: string;
  sectionTitle: string;
  earnedPoints: number;
  maxPoints: number;
  correctCount: number;
  totalQuestions: number;
  accuracyPercent: number;
}

export interface GradingReport {
  id: string;
  examId: string;
  examTitle: string;
  subject: string;
  gradedAt: string;
  moetScore10: number;
  vsatScore150: number;
  rawScore: number;
  maxRawScore: number;
  accuracyPercent: number;
  timeSpentSeconds: number;
  sectionBreakdowns: SectionBreakdown[];
  questionResults: QuestionGradeResult[];
  attempt: UserAttempt;
}

export type ParseStage =
  | 'idle'
  | 'reading_file'
  | 'uploading'
  | 'analyzing'
  | 'structuring'
  | 'validating'
  | 'complete'
  | 'error';

export interface ParseProgressEvent {
  stage: ParseStage;
  /** Progress percentage from 0 to 100 */
  percent: number;
  message: string;
  provider?: AIProviderId;
  model?: GeminiModelId;
  detail?: string;
}

export interface ExamExportEnvelope {
  schemaVersion: 1;
  exportedAt: string;
  exam: ExamSchema;
}
