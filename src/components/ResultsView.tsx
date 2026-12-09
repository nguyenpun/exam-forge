import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Award,
  BookOpenText,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileText,
  Flag,
  HelpCircle,
  KeyRound,
  Library,
  Loader2,
  RotateCcw,
  Sparkles,
  Target,
  TrendingUp,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import type {
  EssayEvaluation,
  EssayQuestion,
  ExamSchema,
  GradingReport,
  MatchingQuestion,
  McqQuestion,
  PassageGroup,
  Question,
  QuestionGradeResult,
  ShortAnswerQuestion,
  TrueFalseQuestion,
  TrueFalseStatementId,
} from '../types/exam';
import {
  countWords,
  gradeExam,
  normalizeShortAnswer,
} from '../utils/gradingEngine';
import { evaluateEssayWithAI } from '../services/essayGrader';
import {
  getActiveAIProviderConfig,
  saveGradingReport,
} from '../services/storage';
import { MathText } from './MathText';

export interface ResultsViewProps {
  exam: ExamSchema;
  report: GradingReport;
  onRetakeExam: (exam: ExamSchema) => void;
  onOpenLibrary: () => void;
  onNewUpload: () => void;
  onReportUpdated?: (updatedReport: GradingReport) => void;
  onOpenApiKeyModal?: () => void;
  hasApiKey?: boolean;
  isGradingEssays?: boolean;
  essayGradingProgress?: { current: number; total: number } | null;
}

type ReviewFilter = 'all' | 'incorrect' | 'partial' | 'flagged' | 'essay';

const TRUE_FALSE_IDS: readonly TrueFalseStatementId[] = ['a', 'b', 'c', 'd'];

function formatPoints(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/\.?0+$/, '');
}

function formatDurationVietnamese(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;

  if (hours > 0) {
    return `${hours} giờ ${String(minutes).padStart(2, '0')} phút ${String(seconds).padStart(2, '0')} giây`;
  }
  if (minutes > 0) {
    return `${minutes} phút ${String(seconds).padStart(2, '0')} giây`;
  }
  return `${seconds} giây`;
}

function getQuestionTypeLabel(question: Question): string {
  switch (question.type) {
    case 'mcq':
      return 'Trắc nghiệm 4 lựa chọn';
    case 'true_false':
      return 'Trắc nghiệm Đúng / Sai';
    case 'short_answer_or_matching':
      return question.mode === 'matching' ? 'Ghép nối cặp' : 'Trả lời ngắn';
    case 'essay':
      return 'Tự luận';
  }
}

function getProgressBarTone(percent: number): string {
  if (percent >= 80) return 'bg-emerald-500 dark:bg-emerald-400';
  if (percent >= 50) return 'bg-indigo-500 dark:bg-indigo-400';
  if (percent >= 25) return 'bg-amber-500 dark:bg-amber-400';
  return 'bg-rose-500 dark:bg-rose-400';
}

export function ResultsView({
  exam,
  report,
  onRetakeExam,
  onOpenLibrary,
  onNewUpload,
  onReportUpdated,
  onOpenApiKeyModal,
  hasApiKey = false,
  isGradingEssays = false,
  essayGradingProgress = null,
}: ResultsViewProps) {
  const [activeFilter, setActiveFilter] = useState<ReviewFilter>('all');
  const [expandedPassages, setExpandedPassages] = useState<Record<string, boolean>>({});
  const [expandedExplanations, setExpandedExplanations] = useState<Record<string, boolean>>({});
  const [expandedRubrics, setExpandedRubrics] = useState<Record<string, boolean>>({});
  const [localRegrading, setLocalRegrading] = useState(false);
  const [localProgress, setLocalProgress] = useState<{ current: number; total: number } | null>(null);
  const [regradeError, setRegradeError] = useState<string | null>(null);
  const [regradeSuccess, setRegradeSuccess] = useState<string | null>(null);

  const questionMap = useMemo(
    () => new Map<string, Question>(exam.questions.map((q) => [q.id, q])),
    [exam.questions],
  );

  const sectionMap = useMemo(
    () => new Map(exam.sections.map((s) => [s.id, s.title])),
    [exam.sections],
  );

  const passageMap = useMemo(
    () => new Map<string, PassageGroup>(exam.passageGroups.map((p) => [p.id, p])),
    [exam.passageGroups],
  );

  const flaggedSet = useMemo(
    () => new Set(report.attempt?.flaggedQuestionIds ?? []),
    [report.attempt?.flaggedQuestionIds],
  );

  const essayQuestions = useMemo(
    () => exam.questions.filter((q): q is EssayQuestion => q.type === 'essay'),
    [exam.questions],
  );

  const essayResults = useMemo(
    () => report.questionResults.filter((r) => r.type === 'essay'),
    [report.questionResults],
  );

  const hasHeuristicEssays = useMemo(
    () =>
      essayResults.some(
        (r) => !r.essayEvaluation || r.essayEvaluation.evaluatedBy === 'heuristic',
      ),
    [essayResults],
  );

  const summaryStats = useMemo(() => {
    let correct = 0;
    let partial = 0;
    let incorrect = 0;
    for (const r of report.questionResults) {
      if (r.isCorrect) {
        correct += 1;
      } else if (r.isPartial) {
        partial += 1;
      } else {
        incorrect += 1;
      }
    }
    return {
      total: report.questionResults.length,
      correct,
      partial,
      incorrect,
      flagged: flaggedSet.size,
      essay: essayResults.length,
    };
  }, [essayResults.length, flaggedSet.size, report.questionResults]);

  // Auto-expand explanations for incorrect/partial questions on first load of a report
  useEffect(() => {
    const initial: Record<string, boolean> = {};
    for (const r of report.questionResults) {
      if (!r.isCorrect && (r.explanation || questionMap.get(r.questionId)?.explanation)) {
        initial[r.questionId] = true;
      }
    }
    setExpandedExplanations(initial);
  }, [questionMap, report.id, report.questionResults]);

  const filteredResults = useMemo(() => {
    return report.questionResults.filter((result) => {
      switch (activeFilter) {
        case 'incorrect':
          return !result.isCorrect && !result.isPartial;
        case 'partial':
          return Boolean(result.isPartial);
        case 'flagged':
          return flaggedSet.has(result.questionId);
        case 'essay':
          return result.type === 'essay';
        case 'all':
        default:
          return true;
      }
    });
  }, [activeFilter, flaggedSet, report.questionResults]);

  const togglePassage = (questionId: string) => {
    setExpandedPassages((prev) => ({ ...prev, [questionId]: !prev[questionId] }));
  };

  const toggleExplanation = (questionId: string) => {
    setExpandedExplanations((prev) => ({ ...prev, [questionId]: !prev[questionId] }));
  };

  const toggleRubric = (questionId: string) => {
    setExpandedRubrics((prev) => ({ ...prev, [questionId]: !prev[questionId] }));
  };

  const setAllExplanations = (expanded: boolean) => {
    const next: Record<string, boolean> = {};
    for (const r of report.questionResults) {
      next[r.questionId] = expanded;
    }
    setExpandedExplanations(next);
  };

  const handleRegradeEssays = useCallback(async () => {
    if (essayQuestions.length === 0 || localRegrading || isGradingEssays) return;

    setLocalRegrading(true);
    setRegradeError(null);
    setRegradeSuccess(null);
    setLocalProgress({ current: 0, total: essayQuestions.length });

    try {
      const providerConfig = getActiveAIProviderConfig();
      const apiKey = providerConfig.apiKey;
      const model = providerConfig.model;
      const evaluations: Record<string, EssayEvaluation> = {};

      for (let i = 0; i < essayQuestions.length; i++) {
        const eq = essayQuestions[i];
        if (!eq) continue;
        setLocalProgress({ current: i + 1, total: essayQuestions.length });

        const ans = report.attempt.answers?.[eq.id];
        const studentResponse = ans?.type === 'essay' ? ans.text : '';
        const passageContent = eq.passageGroupId
          ? passageMap.get(eq.passageGroupId)?.content
          : undefined;

        const evaluation = await evaluateEssayWithAI({
          question: eq,
          studentResponse,
          apiKey,
          model,
          passageContent,
        });
        evaluations[eq.id] = evaluation;
      }

      const recomputed = gradeExam(exam, report.attempt, evaluations);
      const updatedReport: GradingReport = {
        ...recomputed,
        id: report.id,
        gradedAt: new Date().toISOString(),
      };

      await saveGradingReport(updatedReport);
      onReportUpdated?.(updatedReport);

      const usedGemini = Object.values(evaluations).some(
        (ev) => ev.evaluatedBy === 'gemini',
      );
      if (usedGemini) {
        setRegradeSuccess('Đã chấm lại các câu tự luận bằng Gemini AI và cập nhật bảng điểm.');
      } else if (!apiKey.trim()) {
        setRegradeSuccess(
          'Đã chấm tự luận theo rubric cục bộ (chưa cấu hình Gemini API Key).',
        );
      } else {
        setRegradeSuccess(
          'Không kết nối được Gemini AI, hệ thống đã chấm theo rubric cục bộ.',
        );
      }
    } catch (err) {
      setRegradeError(
        err instanceof Error
          ? err.message
          : 'Không thể chấm lại phần tự luận. Vui lòng thử lại.',
      );
    } finally {
      setLocalRegrading(false);
      setLocalProgress(null);
    }
  }, [
    essayQuestions,
    exam,
    isGradingEssays,
    localRegrading,
    onReportUpdated,
    passageMap,
    report.attempt,
    report.id,
  ]);

  const effectiveGrading = isGradingEssays || localRegrading;
  const effectiveProgress = localProgress ?? essayGradingProgress;
  const primaryScale = exam.scoringConfig?.primaryScale ?? 'moet_10';
  const currentApiKeyPresent =
    hasApiKey || getActiveAIProviderConfig().apiKey.trim().length > 0;

  const filterTabs: Array<{ id: ReviewFilter; label: string; count: number }> = [
    { id: 'all', label: 'Tất cả', count: summaryStats.total },
    { id: 'incorrect', label: 'Câu sai', count: summaryStats.incorrect },
    { id: 'partial', label: 'Đúng một phần', count: summaryStats.partial },
    { id: 'flagged', label: 'Đánh dấu xem lại', count: summaryStats.flagged },
    { id: 'essay', label: 'Tự luận', count: summaryStats.essay },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      {/* Header & Top Action Bar */}
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 font-semibold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
              <Award className="h-3.5 w-3.5" />
              Kết quả bài thi
            </span>
            <span>•</span>
            <span>{report.subject || exam.subject || 'Tổng hợp'}</span>
            {exam.gradeLevel && (
              <>
                <span>•</span>
                <span>{exam.gradeLevel}</span>
              </>
            )}
            <span>•</span>
            <span>
              Chấm lúc{' '}
              {new Date(report.gradedAt).toLocaleString('vi-VN', {
                hour: '2-digit',
                minute: '2-digit',
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
              })}
            </span>
          </div>
          <h1 className="truncate text-xl font-bold text-slate-900 dark:text-white sm:text-2xl">
            {report.examTitle}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onRetakeExam(exam)}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
          >
            <RotateCcw className="h-4 w-4" />
            Làm lại đề này
          </button>
          <button
            type="button"
            onClick={onOpenLibrary}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Library className="h-4 w-4" />
            Về thư viện
          </button>
          <button
            type="button"
            onClick={onNewUpload}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <UploadCloud className="h-4 w-4" />
            Tạo đề mới
          </button>
        </div>
      </div>

      {/* Scorecard Grid */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        {/* MOET 10-point Scale */}
        <div
          className={`relative overflow-hidden rounded-2xl border p-5 shadow-sm ${
            primaryScale === 'moet_10'
              ? 'border-indigo-300 bg-gradient-to-br from-indigo-50 via-white to-white dark:border-indigo-700 dark:from-indigo-950/50 dark:via-slate-900 dark:to-slate-900'
              : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Thang điểm 10 (BGD)
            </span>
            {primaryScale === 'moet_10' && (
              <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-300">
                Thang chính
              </span>
            )}
          </div>
          <div className="mt-3 flex items-baseline gap-1.5">
            <span className="text-4xl font-extrabold tracking-tight text-indigo-600 dark:text-indigo-400">
              {report.moetScore10.toFixed(2)}
            </span>
            <span className="text-sm font-semibold text-slate-400 dark:text-slate-500">
              / {exam.scoringConfig?.moetScaleMax || 10}
            </span>
          </div>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Quy đổi chuẩn thi tốt nghiệp THPT 2025
          </p>
        </div>

        {/* V-SAT 150-point Scale */}
        <div
          className={`relative overflow-hidden rounded-2xl border p-5 shadow-sm ${
            primaryScale === 'vsat_150'
              ? 'border-violet-300 bg-gradient-to-br from-violet-50 via-white to-white dark:border-violet-700 dark:from-violet-950/50 dark:via-slate-900 dark:to-slate-900'
              : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Thang điểm 150 (V-SAT)
            </span>
            {primaryScale === 'vsat_150' && (
              <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-semibold text-violet-700 dark:bg-violet-900/60 dark:text-violet-300">
                Thang chính
              </span>
            )}
          </div>
          <div className="mt-3 flex items-baseline gap-1.5">
            <span className="text-4xl font-extrabold tracking-tight text-violet-600 dark:text-violet-400">
              {formatPoints(report.vsatScore150)}
            </span>
            <span className="text-sm font-semibold text-slate-400 dark:text-slate-500">
              / {exam.scoringConfig?.vsatScaleMax || 150}
            </span>
          </div>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Quy đổi theo thang đánh giá năng lực V-SAT
          </p>
        </div>

        {/* Raw Score & Accuracy */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Điểm thô &amp; Độ chính xác
            </span>
            <Target className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-1">
              <span className="text-3xl font-extrabold text-slate-900 dark:text-white">
                {formatPoints(report.rawScore)}
              </span>
              <span className="text-sm font-medium text-slate-400">
                / {formatPoints(report.maxRawScore)}
              </span>
            </div>
            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-sm font-bold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
              {report.accuracyPercent.toFixed(1)}%
            </span>
          </div>
          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              className={`h-full rounded-full transition-all ${getProgressBarTone(report.accuracyPercent)}`}
              style={{ width: `${Math.min(100, Math.max(0, report.accuracyPercent))}%` }}
            />
          </div>
        </div>

        {/* Time Spent & Question Counts */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Thời gian làm bài
            </span>
            <Clock className="h-4 w-4 text-sky-500" />
          </div>
          <div className="mt-3 text-xl font-bold text-slate-900 dark:text-white">
            {formatDurationVietnamese(report.timeSpentSeconds)}
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
            <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
              {summaryStats.correct} đúng
            </span>
            {summaryStats.partial > 0 && (
              <span className="rounded-md bg-amber-50 px-2 py-0.5 font-medium text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                {summaryStats.partial} một phần
              </span>
            )}
            <span className="rounded-md bg-rose-50 px-2 py-0.5 font-medium text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
              {summaryStats.incorrect} chưa đúng
            </span>
          </div>
        </div>
      </div>

      {/* Essay AI Grading Status / Regrade Banner */}
      {essayQuestions.length > 0 && (
        <div className="rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 dark:border-indigo-900/60 dark:bg-indigo-950/30">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-600 dark:bg-indigo-900/70 dark:text-indigo-300">
                {effectiveGrading ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <Sparkles className="h-5 w-5" />
                )}
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Chấm điểm tự luận ({essayQuestions.length} câu)
                  </h2>
                  {!effectiveGrading && (
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        hasHeuristicEssays
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                          : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                      }`}
                    >
                      {hasHeuristicEssays
                        ? 'Đang dùng đánh giá sơ bộ cục bộ'
                        : 'Đã chấm bởi Gemini AI'}
                    </span>
                  )}
                </div>
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {effectiveGrading
                    ? effectiveProgress
                      ? `Đang chấm câu tự luận ${effectiveProgress.current}/${effectiveProgress.total} theo 4 tiêu chí chuẩn BGD...`
                      : 'Đang gửi bài làm tự luận tới hệ thống chấm điểm...'
                    : hasHeuristicEssays
                      ? currentApiKeyPresent
                        ? 'Bạn đã có Gemini API Key. Nhấn "Chấm lại tự luận bằng AI" để nhận phân tích chi tiết theo 4 tiêu chí.'
                        : 'Chưa có Gemini API Key nên hệ thống tạm chấm tự luận bằng thuật toán rubric cục bộ. Bạn có thể thêm API Key để chấm sâu hơn bằng Gemini AI.'
                      : 'Bài tự luận đã được chấm theo 4 tiêu chí (Hình thức & Dung lượng, Luận điểm, Lập luận & Dẫn chứng, Diễn đạt & Sáng tạo).'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!currentApiKeyPresent && onOpenApiKeyModal && (
                <button
                  type="button"
                  onClick={onOpenApiKeyModal}
                  disabled={effectiveGrading}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-300 bg-white px-3.5 py-2 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-50 disabled:opacity-50 dark:border-indigo-700 dark:bg-slate-900 dark:text-indigo-300 dark:hover:bg-slate-800"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  Cấu hình API Key
                </button>
              )}
              <button
                type="button"
                onClick={handleRegradeEssays}
                disabled={effectiveGrading}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {effectiveGrading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                {effectiveGrading ? 'Đang chấm tự luận...' : 'Chấm lại tự luận bằng AI'}
              </button>
            </div>
          </div>

          {regradeSuccess && (
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{regradeSuccess}</span>
            </div>
          )}

          {regradeError && (
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{regradeError}</span>
            </div>
          )}
        </div>
      )}

      {/* Section-by-Section Analytics */}
      {report.sectionBreakdowns.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex items-center gap-2">
            <TrendingUp className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Phân tích chi tiết theo từng phần
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {report.sectionBreakdowns.map((sec) => (
              <div
                key={sec.sectionId}
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/40"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                      {sec.sectionTitle}
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      Đúng hoàn toàn {sec.correctCount}/{sec.totalQuestions} câu
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      {formatPoints(sec.earnedPoints)} / {formatPoints(sec.maxPoints)} đ
                    </span>
                    <div className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                      {sec.accuracyPercent.toFixed(1)}%
                    </div>
                  </div>
                </div>
                <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                  <div
                    className={`h-full rounded-full transition-all ${getProgressBarTone(sec.accuracyPercent)}`}
                    style={{ width: `${Math.min(100, Math.max(0, sec.accuracyPercent))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Detailed Review Mode */}
      <section className="space-y-4">
        <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:flex-row lg:items-center lg:justify-between">
          {/* Filter Tabs */}
          <div className="flex flex-wrap items-center gap-1.5">
            {filterTabs.map((tab) => {
              const active = activeFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveFilter(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[11px] ${
                      active
                        ? 'bg-white/20 text-white'
                        : 'bg-white text-slate-600 dark:bg-slate-900 dark:text-slate-400'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setAllExplanations(true)}
              className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Mở tất cả lời giải
            </button>
            <button
              type="button"
              onClick={() => setAllExplanations(false)}
              className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Thu gọn lời giải
            </button>
          </div>
        </div>

        {filteredResults.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center dark:border-slate-700 dark:bg-slate-900">
            <FileText className="h-10 w-10 text-slate-300 dark:text-slate-600" />
            <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-200">
              Không có câu hỏi nào thuộc bộ lọc này.
            </p>
            <button
              type="button"
              onClick={() => setActiveFilter('all')}
              className="mt-3 rounded-xl bg-slate-100 px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Xem tất cả câu hỏi
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {filteredResults.map((result) => {
              const question = questionMap.get(result.questionId);
              if (!question) return null;

              const sectionTitle =
                sectionMap.get(question.sectionId) ?? question.sectionId;
              const passage = question.passageGroupId
                ? passageMap.get(question.passageGroupId)
                : undefined;
              const isFlagged = flaggedSet.has(question.id);
              const isPassageOpen = Boolean(expandedPassages[question.id]);
              const explanationText =
                result.explanation || question.explanation || '';
              const isExplanationOpen = Boolean(expandedExplanations[question.id]);
              const isRubricOpen = Boolean(expandedRubrics[question.id]);

              const statusBadge = result.isCorrect ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Đúng hoàn toàn
                </span>
              ) : result.isPartial ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-950/70 dark:text-amber-300">
                  <AlertCircle className="h-3.5 w-3.5" />
                  Đúng một phần
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-semibold text-rose-800 dark:bg-rose-950/70 dark:text-rose-300">
                  <XCircle className="h-3.5 w-3.5" />
                  Chưa đúng
                </span>
              );

              return (
                <article
                  key={question.id}
                  className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900"
                >
                  {/* Question Card Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-5 py-3 dark:border-slate-800 dark:bg-slate-800/40">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-lg bg-slate-900 px-2.5 py-1 text-xs font-bold text-white dark:bg-indigo-600">
                        {question.questionNumber
                          ? question.questionNumber.toLowerCase().startsWith('câu')
                            ? question.questionNumber
                            : `Câu ${question.questionNumber}`
                          : `Câu ${question.order}`}
                      </span>
                      <span className="rounded-lg bg-slate-200/80 px-2.5 py-1 text-xs font-medium text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                        {getQuestionTypeLabel(question)}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {sectionTitle}
                      </span>
                      {isFlagged && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                          <Flag className="h-3 w-3" />
                          Đã đánh dấu
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2.5">
                      {statusBadge}
                      <span className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
                        {formatPoints(result.earnedPoints)} /{' '}
                        {formatPoints(result.maxPoints)} điểm
                      </span>
                    </div>
                  </div>

                  {/* Card Body */}
                  <div className="space-y-4 p-5">
                    {/* Shared Passage Stimulus Toggle */}
                    {passage && (
                      <div className="rounded-xl border border-indigo-100 bg-indigo-50/40 dark:border-indigo-900/50 dark:bg-indigo-950/20">
                        <button
                          type="button"
                          onClick={() => togglePassage(question.id)}
                          className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-xs font-semibold text-indigo-700 dark:text-indigo-300"
                        >
                          <span className="inline-flex items-center gap-2">
                            <BookOpenText className="h-4 w-4" />
                            {passage.title
                              ? `Ngữ liệu: ${passage.title}`
                              : 'Ngữ liệu đọc hiểu liên quan'}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            {isPassageOpen ? 'Ẩn ngữ liệu' : 'Xem ngữ liệu'}
                            {isPassageOpen ? (
                              <ChevronUp className="h-4 w-4" />
                            ) : (
                              <ChevronDown className="h-4 w-4" />
                            )}
                          </span>
                        </button>
                        {isPassageOpen && (
                          <div className="border-t border-indigo-100 px-4 py-3 text-sm text-slate-700 dark:border-indigo-900/50 dark:text-slate-200">
                            <MathText text={passage.content} />
                            {passage.source && (
                              <p className="mt-2 text-right text-xs italic text-slate-500 dark:text-slate-400">
                                Nguồn: {passage.source}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Question Stem */}
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 sm:text-base">
                      <MathText text={question.prompt} />
                    </div>

                    {/* Type-specific Comparison */}
                    {question.type === 'mcq' && (
                      <McqReviewBlock question={question} result={result} />
                    )}

                    {question.type === 'true_false' && (
                      <TrueFalseReviewBlock question={question} result={result} />
                    )}

                    {question.type === 'short_answer_or_matching' &&
                      question.mode === 'short_answer' && (
                        <ShortAnswerReviewBlock question={question} result={result} />
                      )}

                    {question.type === 'short_answer_or_matching' &&
                      question.mode === 'matching' && (
                        <MatchingReviewBlock question={question} result={result} />
                      )}

                    {question.type === 'essay' && (
                      <EssayReviewBlock
                        question={question}
                        result={result}
                        isRubricOpen={isRubricOpen}
                        onToggleRubric={() => toggleRubric(question.id)}
                      />
                    )}

                    {/* Step-by-step Explanation */}
                    {explanationText.trim().length > 0 && (
                      <div className="rounded-xl border border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-800/40">
                        <button
                          type="button"
                          onClick={() => toggleExplanation(question.id)}
                          className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-xs font-semibold text-slate-700 hover:text-indigo-600 dark:text-slate-200 dark:hover:text-indigo-400"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <HelpCircle className="h-4 w-4 text-indigo-500" />
                            Lời giải &amp; Hướng dẫn chi tiết
                          </span>
                          {isExplanationOpen ? (
                            <ChevronUp className="h-4 w-4" />
                          ) : (
                            <ChevronDown className="h-4 w-4" />
                          )}
                        </button>
                        {isExplanationOpen && (
                          <div className="border-t border-slate-200 px-4 py-3 text-sm text-slate-700 dark:border-slate-700 dark:text-slate-200">
                            <MathText text={explanationText} />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Bottom Action Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Toàn bộ dữ liệu bài thi và kết quả được lưu cục bộ trên trình duyệt của bạn.
        </p>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onRetakeExam(exam)}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-700"
          >
            <RotateCcw className="h-4 w-4" />
            Làm lại đề này
          </button>
          <button
            type="button"
            onClick={onOpenLibrary}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Library className="h-4 w-4" />
            Về thư viện
          </button>
          <button
            type="button"
            onClick={onNewUpload}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <UploadCloud className="h-4 w-4" />
            Tạo đề mới
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-components for Question Types
// ---------------------------------------------------------------------------

function McqReviewBlock({
  question,
  result,
}: {
  question: McqQuestion;
  result: QuestionGradeResult;
}) {
  const userSelected =
    result.userAnswer?.type === 'mcq' ? result.userAnswer.selectedOption : null;

  return (
    <div className="space-y-2.5">
      {userSelected === null && (
        <p className="text-xs font-medium italic text-rose-600 dark:text-rose-400">
          Bạn chưa chọn phương án nào cho câu hỏi này.
        </p>
      )}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {question.options.map((opt) => {
          const isCorrectOption = opt.key === question.correctOption;
          const isUserChoice = opt.key === userSelected;

          let containerClass =
            'border-slate-200 bg-white text-slate-700 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300';
          let keyBadgeClass =
            'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';

          if (isCorrectOption) {
            containerClass =
              'border-emerald-300 bg-emerald-50/70 text-emerald-950 dark:border-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-100';
            keyBadgeClass =
              'bg-emerald-600 text-white dark:bg-emerald-500';
          } else if (isUserChoice && !isCorrectOption) {
            containerClass =
              'border-rose-300 bg-rose-50/70 text-rose-950 dark:border-rose-700 dark:bg-rose-950/30 dark:text-rose-100';
            keyBadgeClass = 'bg-rose-600 text-white dark:bg-rose-500';
          }

          return (
            <div
              key={opt.key}
              className={`flex items-start justify-between gap-2.5 rounded-xl border p-3 text-sm ${containerClass}`}
            >
              <div className="flex min-w-0 items-start gap-2.5">
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${keyBadgeClass}`}
                >
                  {opt.key}
                </span>
                <div className="min-w-0 pt-0.5">
                  <MathText text={opt.text} inline />
                </div>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                {isCorrectOption && (
                  <span className="rounded-md bg-emerald-600/15 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300">
                    {isUserChoice ? 'Bạn chọn • Đúng' : 'Đáp án đúng'}
                  </span>
                )}
                {isUserChoice && !isCorrectOption && (
                  <span className="rounded-md bg-rose-600/15 px-1.5 py-0.5 text-[11px] font-semibold text-rose-800 dark:bg-rose-500/20 dark:text-rose-300">
                    Bạn chọn
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TrueFalseReviewBlock({
  question,
  result,
}: {
  question: TrueFalseQuestion;
  result: QuestionGradeResult;
}) {
  const breakdown = result.trueFalseBreakdown;
  const statementMap = new Map(question.statements.map((s) => [s.id, s]));

  let correctCount = 0;
  if (breakdown) {
    for (const id of TRUE_FALSE_IDS) {
      if (breakdown[id]?.isCorrect) correctCount += 1;
    }
  }

  const percentEarned =
    result.maxPoints > 0
      ? Math.round((result.earnedPoints / result.maxPoints) * 100)
      : 0;

  return (
    <div className="space-y-3">
      {/* Progressive Partial Credit Banner */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-100 bg-indigo-50/60 px-3.5 py-2 text-xs dark:border-indigo-900/50 dark:bg-indigo-950/30">
        <span className="font-semibold text-indigo-900 dark:text-indigo-200">
          Quy tắc tính điểm lũy tiến BGD: Đúng {correctCount}/4 ý → đạt{' '}
          <span className="font-bold">{percentEarned}%</span> số điểm câu (
          {formatPoints(result.earnedPoints)} / {formatPoints(result.maxPoints)} điểm)
        </span>
        <div className="flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-400">
          <span className={correctCount === 1 ? 'font-bold text-indigo-600 dark:text-indigo-300' : ''}>
            1 ý: 10%
          </span>
          <span>•</span>
          <span className={correctCount === 2 ? 'font-bold text-indigo-600 dark:text-indigo-300' : ''}>
            2 ý: 25%
          </span>
          <span>•</span>
          <span className={correctCount === 3 ? 'font-bold text-indigo-600 dark:text-indigo-300' : ''}>
            3 ý: 50%
          </span>
          <span>•</span>
          <span className={correctCount === 4 ? 'font-bold text-emerald-600 dark:text-emerald-300' : ''}>
            4 ý: 100%
          </span>
        </div>
      </div>

      {/* 4-row Comparison Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
        <table className="min-w-full divide-y divide-slate-200 text-left text-sm dark:divide-slate-700">
          <thead className="bg-slate-100 text-xs font-semibold uppercase text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            <tr>
              <th className="w-12 px-3 py-2.5 text-center">Ý</th>
              <th className="px-3 py-2.5">Nội dung mệnh đề</th>
              <th className="w-28 px-3 py-2.5 text-center">Bạn chọn</th>
              <th className="w-28 px-3 py-2.5 text-center">Đáp án</th>
              <th className="w-24 px-3 py-2.5 text-center">Kết quả</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 bg-white dark:divide-slate-800 dark:bg-slate-900">
            {TRUE_FALSE_IDS.map((id) => {
              const stmt = statementMap.get(id);
              const item = breakdown?.[id];
              const userVal = item?.userValue;
              const correctVal = item?.correctValue ?? stmt?.isTrue ?? false;
              const isItemCorrect = Boolean(item?.isCorrect);

              return (
                <tr
                  key={id}
                  className={
                    isItemCorrect
                      ? 'bg-emerald-50/40 dark:bg-emerald-950/15'
                      : 'bg-rose-50/40 dark:bg-rose-950/15'
                  }
                >
                  <td className="px-3 py-2.5 text-center font-bold uppercase text-slate-700 dark:text-slate-200">
                    {id})
                  </td>
                  <td className="px-3 py-2.5 text-slate-800 dark:text-slate-200">
                    <MathText text={stmt?.text ?? ''} inline />
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    {userVal === undefined ? (
                      <span className="text-xs italic text-slate-400">Chưa chọn</span>
                    ) : (
                      <span
                        className={`inline-block rounded-md px-2 py-0.5 text-xs font-semibold ${
                          isItemCorrect
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300'
                            : 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-300'
                        }`}
                      >
                        {userVal ? 'Đúng' : 'Sai'}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    <span className="inline-block rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-800 dark:bg-slate-800 dark:text-slate-200">
                      {correctVal ? 'Đúng' : 'Sai'}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    {isItemCorrect ? (
                      <CheckCircle2 className="mx-auto h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <XCircle className="mx-auto h-4 w-4 text-rose-600 dark:text-rose-400" />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ShortAnswerReviewBlock({
  question,
  result,
}: {
  question: ShortAnswerQuestion;
  result: QuestionGradeResult;
}) {
  const userText =
    result.userAnswer?.type === 'short_answer_or_matching' &&
    result.userAnswer.mode === 'short_answer'
      ? result.userAnswer.text
      : '';

  const normalizedUser = normalizeShortAnswer(userText, Boolean(question.caseSensitive));
  const normalizedCorrect = normalizeShortAnswer(
    question.correctAnswer,
    Boolean(question.caseSensitive),
  );

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div
        className={`rounded-xl border p-3.5 ${
          result.isCorrect
            ? 'border-emerald-300 bg-emerald-50/70 dark:border-emerald-700 dark:bg-emerald-950/30'
            : 'border-rose-300 bg-rose-50/70 dark:border-rose-700 dark:bg-rose-950/30'
        }`}
      >
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          Câu trả lời của bạn
        </span>
        <div className="mt-1.5 text-sm font-bold text-slate-900 dark:text-white">
          {userText.trim() ? (
            <>
              <span>{userText}</span>
              {question.unit ? <span className="ml-1 font-normal">{question.unit}</span> : null}
            </>
          ) : (
            <span className="font-normal italic text-slate-500">Chưa trả lời</span>
          )}
        </div>
        {userText.trim() && normalizedUser !== userText.trim() && (
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Chuẩn hóa so khớp: <code className="font-mono">{normalizedUser}</code>
          </p>
        )}
      </div>

      <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 dark:border-emerald-800/70 dark:bg-emerald-950/20">
        <span className="text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
          Đáp án chuẩn
        </span>
        <div className="mt-1.5 text-sm font-bold text-emerald-900 dark:text-emerald-100">
          <MathText
            text={
              question.unit
                ? `${question.correctAnswer} ${question.unit}`
                : question.correctAnswer
            }
            inline
          />
        </div>
        <div className="mt-1 space-y-0.5 text-xs text-slate-600 dark:text-slate-400">
          {normalizedCorrect && normalizedCorrect !== question.correctAnswer.trim() && (
            <p>
              Giá trị chuẩn hóa: <code className="font-mono">{normalizedCorrect}</code>
            </p>
          )}
          {question.acceptedAnswers && question.acceptedAnswers.length > 0 && (
            <p>Các đáp án chấp nhận: {question.acceptedAnswers.join(', ')}</p>
          )}
          {question.numericTolerance !== undefined && (
            <p>Sai số cho phép: ±{question.numericTolerance}</p>
          )}
        </div>
      </div>
    </div>
  );
}

function MatchingReviewBlock({
  question,
  result,
}: {
  question: MatchingQuestion;
  result: QuestionGradeResult;
}) {
  const userPairs =
    result.userAnswer?.type === 'short_answer_or_matching' &&
    result.userAnswer.mode === 'matching'
      ? result.userAnswer.pairs
      : {};

  const rightMap = new Map(question.rightColumn.map((item) => [item.id, item]));

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
      <table className="min-w-full divide-y divide-slate-200 text-left text-sm dark:divide-slate-700">
        <thead className="bg-slate-100 text-xs font-semibold uppercase text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          <tr>
            <th className="px-3 py-2.5">Cột A</th>
            <th className="px-3 py-2.5">Bạn ghép với</th>
            <th className="px-3 py-2.5">Đáp án đúng</th>
            <th className="w-20 px-3 py-2.5 text-center">Kết quả</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200 bg-white dark:divide-slate-800 dark:bg-slate-900">
          {question.leftColumn.map((left) => {
            const userRightId = userPairs[left.id];
            const expectedRightId = question.correctPairs[left.id];
            const isPairCorrect =
              Boolean(expectedRightId) && userRightId === expectedRightId;

            const userRight = userRightId ? rightMap.get(userRightId) : undefined;
            const expectedRight = expectedRightId
              ? rightMap.get(expectedRightId)
              : undefined;

            return (
              <tr
                key={left.id}
                className={
                  isPairCorrect
                    ? 'bg-emerald-50/40 dark:bg-emerald-950/15'
                    : 'bg-rose-50/40 dark:bg-rose-950/15'
                }
              >
                <td className="px-3 py-2.5 font-medium text-slate-800 dark:text-slate-200">
                  <span className="mr-1.5 font-bold text-indigo-600 dark:text-indigo-400">
                    {left.id}.
                  </span>
                  <MathText text={left.label} inline />
                </td>
                <td className="px-3 py-2.5">
                  {userRightId ? (
                    <span
                      className={
                        isPairCorrect
                          ? 'font-semibold text-emerald-700 dark:text-emerald-300'
                          : 'font-semibold text-rose-700 dark:text-rose-300'
                      }
                    >
                      {userRightId}
                      {userRight ? `. ${userRight.label}` : ''}
                    </span>
                  ) : (
                    <span className="text-xs italic text-slate-400">Chưa ghép</span>
                  )}
                </td>
                <td className="px-3 py-2.5 font-semibold text-emerald-800 dark:text-emerald-200">
                  {expectedRightId
                    ? `${expectedRightId}${expectedRight ? `. ${expectedRight.label}` : ''}`
                    : '—'}
                </td>
                <td className="px-3 py-2.5 text-center">
                  {isPairCorrect ? (
                    <CheckCircle2 className="mx-auto h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <XCircle className="mx-auto h-4 w-4 text-rose-600 dark:text-rose-400" />
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function EssayReviewBlock({
  question,
  result,
  isRubricOpen,
  onToggleRubric,
}: {
  question: EssayQuestion;
  result: QuestionGradeResult;
  isRubricOpen: boolean;
  onToggleRubric: () => void;
}) {
  const studentText = result.userAnswer?.type === 'essay' ? result.userAnswer.text : '';
  const evaluation = result.essayEvaluation;
  const wordCount = evaluation?.wordCount ?? countWords(studentText);

  const criteriaList = evaluation
    ? [
        evaluation.criteria.formatAndWordCount,
        evaluation.criteria.thesisIdentification,
        evaluation.criteria.argumentationAndEvidence,
        evaluation.criteria.expressionAndCreativity,
      ]
    : [];

  return (
    <div className="space-y-4">
      {/* Student Essay Response */}
      <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 dark:border-slate-700 dark:bg-slate-800/40">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Bài làm của thí sinh
          </span>
          <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-semibold text-slate-700 dark:bg-slate-700 dark:text-slate-200">
            {wordCount} từ
            {question.targetWordCount ? ` / mục tiêu ~${question.targetWordCount} từ` : ''}
          </span>
        </div>
        {studentText.trim().length > 0 ? (
          <div className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800 dark:text-slate-100">
            {studentText}
          </div>
        ) : (
          <p className="text-sm italic text-slate-500 dark:text-slate-400">
            Thí sinh không nhập bài làm cho câu tự luận này.
          </p>
        )}
      </div>

      {/* 4-Criteria Evaluation */}
      {evaluation && (
        <div className="space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/30 p-4 dark:border-indigo-900/50 dark:bg-indigo-950/20">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Nhận xét &amp; Chấm điểm theo 4 tiêu chí
              </h4>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                evaluation.evaluatedBy === 'gemini'
                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                  : 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
              }`}
            >
              {evaluation.evaluatedBy === 'gemini'
                ? 'Chấm bởi Gemini AI'
                : 'Đánh giá sơ bộ cục bộ'}
            </span>
          </div>

          <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-200">
            {evaluation.feedback}
          </p>

          {/* Criteria Grid */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {criteriaList.map((crit) => {
              const ratio =
                crit.maxScore > 0 ? Math.min(100, (crit.score / crit.maxScore) * 100) : 0;
              return (
                <div
                  key={crit.criterion}
                  className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      {crit.label}
                    </span>
                    <span className="text-xs font-bold text-indigo-600 dark:text-indigo-400">
                      {formatPoints(crit.score)} / {formatPoints(crit.maxScore)} đ
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div
                      className={`h-full rounded-full ${getProgressBarTone(ratio)}`}
                      style={{ width: `${ratio}%` }}
                    />
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    {crit.comment}
                  </p>
                </div>
              );
            })}
          </div>

          {/* Strengths & Improvements */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {evaluation.strengths.length > 0 && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 dark:border-emerald-900/60 dark:bg-emerald-950/30">
                <h5 className="text-xs font-bold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">
                  Điểm mạnh
                </h5>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs leading-relaxed text-emerald-900 dark:text-emerald-100">
                  {evaluation.strengths.map((s, idx) => (
                    <li key={idx}>{s}</li>
                  ))}
                </ul>
              </div>
            )}

            {evaluation.improvements.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 dark:border-amber-900/60 dark:bg-amber-950/30">
                <h5 className="text-xs font-bold uppercase tracking-wide text-amber-800 dark:text-amber-300">
                  Cần cải thiện
                </h5>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs leading-relaxed text-amber-900 dark:text-amber-100">
                  {evaluation.improvements.map((imp, idx) => (
                    <li key={idx}>{imp}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Rubric & Sample Answer */}
      {(question.rubric || question.sampleAnswer) && (
        <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/60">
          <button
            type="button"
            onClick={onToggleRubric}
            className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-xs font-semibold text-slate-700 hover:text-indigo-600 dark:text-slate-300 dark:hover:text-indigo-400"
          >
            <span>Hướng dẫn chấm (Rubric) &amp; Bài tham khảo</span>
            {isRubricOpen ? (
              <ChevronUp className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </button>
          {isRubricOpen && (
            <div className="space-y-3 border-t border-slate-200 px-4 py-3 text-sm text-slate-700 dark:border-slate-800 dark:text-slate-200">
              {question.rubric && (
                <div>
                  <p className="mb-1 text-xs font-bold uppercase text-slate-500 dark:text-slate-400">
                    Biểu điểm &amp; Định hướng chấm
                  </p>
                  <MathText text={question.rubric} />
                </div>
              )}
              {question.rubricCriteria && question.rubricCriteria.length > 0 && (
                <ul className="list-disc space-y-1 pl-5 text-xs text-slate-600 dark:text-slate-300">
                  {question.rubricCriteria.map((c, idx) => (
                    <li key={idx}>{c}</li>
                  ))}
                </ul>
              )}
              {question.sampleAnswer && (
                <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/50">
                  <p className="mb-1 text-xs font-bold uppercase text-slate-500 dark:text-slate-400">
                    Bài tham khảo
                  </p>
                  <MathText text={question.sampleAnswer} />
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default ResultsView;
