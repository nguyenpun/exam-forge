import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpenText,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Flag,
  LayoutGrid,
  List,
  LogOut,
  Moon,
  Pause,
  Play,
  Send,
  Sun,
  X,
} from 'lucide-react';
import type {
  ActiveExamSession,
  EssayQuestion,
  ExamSchema,
  FontSizeOption,
  MatchingQuestion,
  McqOptionKey,
  McqQuestion,
  PassageGroup,
  Question,
  ScoringConfig,
  ShortAnswerQuestion,
  ThemeMode,
  TrueFalseQuestion,
  TrueFalseStatementId,
  UserAnswer,
  UserAttempt,
} from '../types/exam';
import {
  clearActiveExamSession,
  saveActiveExamSession,
} from '../services/storage';
import { MathText } from './MathText';

export interface ExamRoomViewProps {
  exam: ExamSchema;
  customScoringConfig?: ScoringConfig;
  resumedSession?: ActiveExamSession | null;
  onSubmitExam: (attempt: UserAttempt) => void;
  onExitExam: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  fontSize: FontSizeOption;
  onChangeFontSize: (size: FontSizeOption) => void;
}

const FONT_SIZE_CLASSES: Record<FontSizeOption, string> = {
  S: 'text-sm',
  M: 'text-base',
  L: 'text-lg',
};

function countWordsLocal(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

function isQuestionAnswered(
  question: Question,
  answer: UserAnswer | undefined,
): boolean {
  if (!answer) return false;
  switch (question.type) {
    case 'mcq':
      return answer.type === 'mcq' && answer.selectedOption !== null;
    case 'true_false':
      return (
        answer.type === 'true_false' &&
        Object.values(answer.statements).some((v) => typeof v === 'boolean')
      );
    case 'short_answer_or_matching':
      if (question.mode === 'short_answer') {
        return (
          answer.type === 'short_answer_or_matching' &&
          answer.mode === 'short_answer' &&
          answer.text.trim().length > 0
        );
      }
      return (
        answer.type === 'short_answer_or_matching' &&
        answer.mode === 'matching' &&
        Object.values(answer.pairs).some((v) => Boolean(v))
      );
    case 'essay':
      return answer.type === 'essay' && answer.text.trim().length > 0;
    default:
      return false;
  }
}

export function ExamRoomView({
  exam,
  customScoringConfig,
  resumedSession = null,
  onSubmitExam,
  onExitExam,
  theme,
  onToggleTheme,
  fontSize,
  onChangeFontSize,
}: ExamRoomViewProps) {
  const sortedQuestions = useMemo(
    () => [...exam.questions].sort((a, b) => a.order - b.order),
    [exam.questions],
  );

  const passageMap = useMemo(() => {
    const map = new Map<string, PassageGroup>();
    exam.passageGroups.forEach((p) => map.set(p.id, p));
    return map;
  }, [exam.passageGroups]);

  const sectionMap = useMemo(() => {
    const map = new Map<string, string>();
    exam.sections.forEach((s) => map.set(s.id, s.title));
    return map;
  }, [exam.sections]);

  const canResume =
    Boolean(resumedSession) && resumedSession?.examId === exam.id;

  const [answers, setAnswers] = useState<Record<string, UserAnswer>>(() =>
    canResume && resumedSession ? { ...resumedSession.answers } : {},
  );
  const [flaggedIds, setFlaggedIds] = useState<string[]>(() =>
    canResume && resumedSession ? [...resumedSession.flaggedIds] : [],
  );
  const [startedAt] = useState<string>(() =>
    canResume && resumedSession
      ? resumedSession.startedAt
      : new Date().toISOString(),
  );
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(() =>
    canResume && resumedSession ? resumedSession.elapsedSeconds : 0,
  );
  const [remainingSeconds, setRemainingSeconds] = useState<number>(() =>
    canResume && resumedSession
      ? resumedSession.remainingSeconds
      : Math.max(1, exam.durationMinutes) * 60,
  );
  const [isPaused, setIsPaused] = useState<boolean>(() =>
    canResume && resumedSession ? Boolean(resumedSession.isPaused) : false,
  );
  const [activeQuestionIndex, setActiveQuestionIndex] = useState<number>(() => {
    if (
      canResume &&
      resumedSession &&
      typeof resumedSession.currentQuestionIndex === 'number'
    ) {
      return Math.min(
        Math.max(0, resumedSession.currentQuestionIndex),
        Math.max(0, sortedQuestions.length - 1),
      );
    }
    return 0;
  });

  const [viewMode, setViewMode] = useState<'all' | 'focus'>('all');
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const [isSubmitModalOpen, setIsSubmitModalOpen] = useState(false);
  const [isExitModalOpen, setIsExitModalOpen] = useState(false);
  const [isMobilePassageExpanded, setIsMobilePassageExpanded] = useState(true);
  const [lastSavedLabel, setLastSavedLabel] = useState<string>('');

  const submittedRef = useRef(false);
  const questionRefs = useRef<Record<string, HTMLElement | null>>({});

  // Keep latest state in a ref for 5s auto-save, unmount save, and 00:00 auto-submit
  const stateRef = useRef({
    answers,
    flaggedIds,
    startedAt,
    elapsedSeconds,
    remainingSeconds,
    isPaused,
    activeQuestionIndex,
    customScoringConfig,
  });

  useEffect(() => {
    stateRef.current = {
      answers,
      flaggedIds,
      startedAt,
      elapsedSeconds,
      remainingSeconds,
      isPaused,
      activeQuestionIndex,
      customScoringConfig,
    };
  }, [
    answers,
    flaggedIds,
    startedAt,
    elapsedSeconds,
    remainingSeconds,
    isPaused,
    activeQuestionIndex,
    customScoringConfig,
  ]);

  const persistSession = useCallback(() => {
    if (submittedRef.current) return;
    const s = stateRef.current;
    saveActiveExamSession({
      examId: exam.id,
      answers: s.answers,
      flaggedIds: s.flaggedIds,
      startedAt: s.startedAt,
      lastSavedAt: new Date().toISOString(),
      elapsedSeconds: s.elapsedSeconds,
      remainingSeconds: s.remainingSeconds,
      isPaused: s.isPaused,
      currentQuestionIndex: s.activeQuestionIndex,
      customScoringConfig: s.customScoringConfig ?? exam.scoringConfig,
    });
    const now = new Date();
    setLastSavedLabel(
      `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`,
    );
  }, [exam.id, exam.scoringConfig]);

  const submitExamNow = useCallback(() => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    const s = stateRef.current;
    clearActiveExamSession();

    const attempt: UserAttempt = {
      id: `attempt-${exam.id}-${Date.now()}`,
      examId: exam.id,
      answers: s.answers,
      flaggedQuestionIds: s.flaggedIds,
      startedAt: s.startedAt,
      submittedAt: new Date().toISOString(),
      elapsedSeconds: s.elapsedSeconds,
      customScoringConfig: s.customScoringConfig ?? exam.scoringConfig,
    };
    onSubmitExam(attempt);
  }, [exam.id, exam.scoringConfig, onSubmitExam]);

  // Countdown timer (1s tick)
  useEffect(() => {
    if (isPaused) return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isPaused]);

  // Auto-submit when timer hits 00:00
  useEffect(() => {
    if (remainingSeconds === 0 && !submittedRef.current) {
      submitExamNow();
    }
  }, [remainingSeconds, submitExamNow]);

  // Auto-save every 5 seconds & on unmount
  useEffect(() => {
    const interval = window.setInterval(() => {
      persistSession();
    }, 5000);
    return () => {
      window.clearInterval(interval);
      if (!submittedRef.current) {
        persistSession();
      }
    };
  }, [persistSession]);

  // Save promptly on answer/flag/pause changes
  useEffect(() => {
    persistSession();
  }, [answers, flaggedIds, isPaused, persistSession]);

  // Track visible question while scrolling in 'all' mode
  useEffect(() => {
    if (viewMode !== 'all' || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        let bestIdx = -1;
        let bestRatio = 0;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio > bestRatio) {
            const idxStr = entry.target.getAttribute('data-q-index');
            const idx = idxStr ? Number(idxStr) : -1;
            if (idx >= 0) {
              bestRatio = entry.intersectionRatio;
              bestIdx = idx;
            }
          }
        }
        if (bestIdx !== -1) {
          setActiveQuestionIndex(bestIdx);
        }
      },
      {
        rootMargin: '-18% 0px -55% 0px',
        threshold: [0.15, 0.4, 0.7],
      },
    );

    sortedQuestions.forEach((q) => {
      const el = questionRefs.current[q.id];
      if (el) observer.observe(el);
    });

    return () => observer.disconnect();
  }, [sortedQuestions, viewMode]);

  const activeQuestion = sortedQuestions[activeQuestionIndex] ?? null;
  const activePassage = activeQuestion?.passageGroupId
    ? passageMap.get(activeQuestion.passageGroupId) ?? null
    : null;

  const answeredCount = useMemo(
    () =>
      sortedQuestions.filter((q) => isQuestionAnswered(q, answers[q.id]))
        .length,
    [sortedQuestions, answers],
  );
  const unansweredCount = sortedQuestions.length - answeredCount;
  const flaggedCount = flaggedIds.length;
  const progressPercent =
    sortedQuestions.length > 0
      ? Math.round((answeredCount / sortedQuestions.length) * 100)
      : 0;

  const handleAnswerChange = useCallback(
    (questionId: string, answer: UserAnswer) => {
      setAnswers((prev) => ({
        ...prev,
        [questionId]: answer,
      }));
    },
    [],
  );

  const handleToggleFlag = useCallback((questionId: string) => {
    setFlaggedIds((prev) =>
      prev.includes(questionId)
        ? prev.filter((id) => id !== questionId)
        : [...prev, questionId],
    );
  }, []);

  const navigateToQuestion = useCallback(
    (index: number) => {
      const clamped = Math.min(
        Math.max(0, index),
        Math.max(0, sortedQuestions.length - 1),
      );
      setActiveQuestionIndex(clamped);
      setIsPaletteOpen(false);
      const targetQuestion = sortedQuestions[clamped];
      if (viewMode === 'all' && targetQuestion) {
        window.requestAnimationFrame(() => {
          const el = questionRefs.current[targetQuestion.id];
          el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      }
    },
    [sortedQuestions, viewMode],
  );

  const handleSaveAndExit = () => {
    persistSession();
    onExitExam();
  };

  const handleClearAndExit = () => {
    submittedRef.current = true;
    clearActiveExamSession();
    onExitExam();
  };

  const timerToneClass =
    remainingSeconds < 60
      ? 'animate-pulse border-rose-400 bg-rose-50 text-rose-700 dark:border-rose-700 dark:bg-rose-950/70 dark:text-rose-300'
      : remainingSeconds < 300
        ? 'border-amber-400 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
        : 'border-slate-200 bg-slate-100 text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100';

  const displayedQuestions =
    viewMode === 'focus' && activeQuestion
      ? [activeQuestion]
      : sortedQuestions;

  const fontSizeClass = FONT_SIZE_CLASSES[fontSize];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/95">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {/* Left: Exit + Title + Progress */}
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button
              type="button"
              onClick={() => setIsExitModalOpen(true)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              title="Thoát phòng thi"
            >
              <ArrowLeft className="h-4 w-4" />
              <span className="hidden sm:inline">Thoát</span>
            </button>

            <div className="min-w-0">
              <h1 className="truncate text-sm font-bold text-slate-900 dark:text-white sm:text-base">
                {exam.title}
              </h1>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  Đã làm{' '}
                  <strong className="text-indigo-600 dark:text-indigo-400">
                    {answeredCount}/{sortedQuestions.length}
                  </strong>{' '}
                  câu ({progressPercent}%)
                </span>
                {lastSavedLabel && (
                  <span className="hidden text-[11px] text-emerald-600 dark:text-emerald-400 md:inline">
                    • Tự động lưu lúc {lastSavedLabel}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Right Controls */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Countdown Timer */}
            <div
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 font-mono text-sm font-bold transition ${timerToneClass}`}
              title="Thời gian còn lại"
            >
              <Clock className="h-4 w-4 shrink-0" />
              <span>{formatCountdown(remainingSeconds)}</span>
            </div>

            {/* Pause / Resume */}
            <button
              type="button"
              onClick={() => setIsPaused((p) => !p)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                isPaused
                  ? 'border-emerald-400 bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {isPaused ? (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span>Tiếp tục</span>
                </>
              ) : (
                <>
                  <Pause className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Tạm dừng</span>
                </>
              )}
            </button>

            {/* Font Size Switcher */}
            <div
              className="hidden items-center rounded-xl border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800 sm:inline-flex"
              role="group"
              aria-label="Cỡ chữ"
            >
              {(['S', 'M', 'L'] as const).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => onChangeFontSize(sz)}
                  className={`rounded-lg px-2 py-1 text-xs font-bold transition ${
                    fontSize === sz
                      ? 'bg-white text-indigo-600 shadow-sm dark:bg-slate-900 dark:text-indigo-400'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white'
                  }`}
                  title={`Cỡ chữ ${sz}`}
                >
                  {sz}
                </button>
              ))}
            </div>

            {/* Theme Toggle */}
            <button
              type="button"
              onClick={onToggleTheme}
              className="rounded-xl border border-slate-200 bg-white p-2 text-slate-600 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
              title={
                theme === 'dark'
                  ? 'Chuyển sang giao diện sáng'
                  : 'Chuyển sang giao diện tối'
              }
              aria-label="Đổi giao diện sáng/tối"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4 text-amber-400" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>

            {/* Mobile Palette Button */}
            <button
              type="button"
              onClick={() => setIsPaletteOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 lg:hidden"
            >
              <LayoutGrid className="h-4 w-4 text-indigo-500" />
              <span>Bảng câu</span>
            </button>

            {/* Submit Button */}
            <button
              type="button"
              onClick={() => setIsSubmitModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-indigo-700 sm:text-sm"
            >
              <Send className="h-3.5 w-3.5" />
              <span>Nộp bài</span>
            </button>
          </div>
        </div>

        {/* Thin Progress Bar */}
        <div className="h-1 w-full bg-slate-100 dark:bg-slate-800">
          <div
            className="h-full bg-indigo-600 transition-all duration-300 dark:bg-indigo-500"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </header>

      {/* Main Content Area */}
      <div className="mx-auto max-w-[1600px] px-4 py-5 sm:px-6">
        {isPaused ? (
          /* Paused Overlay */
          <div className="mx-auto my-12 max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-lg dark:border-slate-800 dark:bg-slate-900">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-indigo-100 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-400">
              <Pause className="h-7 w-7" />
            </div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">
              Bài thi đang tạm dừng
            </h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              Đồng hồ đã dừng và nội dung câu hỏi được ẩn để đảm bảo tính trung
              thực khi làm bài. Tiến độ của bạn đã được tự động lưu.
            </p>
            <button
              type="button"
              onClick={() => setIsPaused(false)}
              className="mt-6 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-6 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
            >
              <Play className="h-4 w-4 fill-current" />
              Tiếp tục làm bài
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
            {/* Left + Center Workspace */}
            <div className="min-w-0 flex-1 space-y-4">
              {/* View Mode & Mobile Font Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-semibold">
                    {activeQuestion
                      ? sectionMap.get(activeQuestion.sectionId) ||
                        'Nội dung đề thi'
                      : 'Nội dung đề thi'}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {/* Mobile font size */}
                  <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800 sm:hidden">
                    {(['S', 'M', 'L'] as const).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => onChangeFontSize(sz)}
                        className={`rounded px-2 py-0.5 text-[11px] font-bold ${
                          fontSize === sz
                            ? 'bg-white text-indigo-600 dark:bg-slate-900 dark:text-indigo-400'
                            : 'text-slate-500'
                        }`}
                      >
                        {sz}
                      </button>
                    ))}
                  </div>

                  {/* All vs Focus toggle */}
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => setViewMode('all')}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                        viewMode === 'all'
                          ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                          : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                      }`}
                    >
                      <List className="h-3.5 w-3.5" />
                      Toàn bộ đề
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('focus')}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                        viewMode === 'focus'
                          ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                          : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                      }`}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Từng câu
                    </button>
                  </div>
                </div>
              </div>

              {/* Split-Screen Container when activePassage exists */}
              <div
                className={
                  activePassage
                    ? 'grid grid-cols-1 gap-5 xl:grid-cols-12 xl:items-start'
                    : 'space-y-5'
                }
              >
                {/* Left Split-Screen Pane: Reading Passage / Stimulus */}
                {activePassage && (
                  <aside className="rounded-2xl border border-indigo-200/80 bg-white shadow-sm dark:border-indigo-900/60 dark:bg-slate-900 xl:sticky xl:top-20 xl:col-span-5 xl:max-h-[calc(100vh-6.5rem)] xl:overflow-y-auto">
                    <div className="flex items-center justify-between border-b border-slate-200 bg-indigo-50/70 px-4 py-3 dark:border-slate-800 dark:bg-indigo-950/40">
                      <div className="flex items-center gap-2">
                        <BookOpenText className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                        <div>
                          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                            {activePassage.title || 'Ngữ liệu đọc hiểu'}
                          </h2>
                          {activePassage.source && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {activePassage.source}
                            </p>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsMobilePassageExpanded((v) => !v)}
                        className="rounded-lg px-2 py-1 text-xs font-semibold text-indigo-600 hover:bg-indigo-100 dark:text-indigo-400 dark:hover:bg-indigo-900/40 xl:hidden"
                      >
                        {isMobilePassageExpanded ? 'Thu gọn' : 'Mở ngữ liệu'}
                      </button>
                    </div>

                    <div
                      className={`p-4 sm:p-5 ${isMobilePassageExpanded ? 'block' : 'hidden xl:block'}`}
                    >
                      <div
                        className={`font-serif leading-relaxed text-slate-800 dark:text-slate-200 ${fontSizeClass}`}
                      >
                        <MathText text={activePassage.content} />
                      </div>
                      {activePassage.mediaNote && (
                        <p className="mt-3 rounded-lg bg-slate-100 px-3 py-2 text-xs italic text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                          Ghi chú: {activePassage.mediaNote}
                        </p>
                      )}
                    </div>
                  </aside>
                )}

                {/* Right Pane (or Full Width): Questions */}
                <div
                  className={
                    activePassage
                      ? 'space-y-4 xl:col-span-7'
                      : 'mx-auto w-full max-w-4xl space-y-4'
                  }
                >
                  {displayedQuestions.map((question) => {
                    const globalIdx = sortedQuestions.findIndex(
                      (q) => q.id === question.id,
                    );
                    const isActive = globalIdx === activeQuestionIndex;
                    const isFlagged = flaggedIds.includes(question.id);
                    const answer = answers[question.id];
                    const answered = isQuestionAnswered(question, answer);
                    const linkedPassage = question.passageGroupId
                      ? passageMap.get(question.passageGroupId)
                      : undefined;

                    return (
                      <article
                        key={question.id}
                        id={`question-${question.id}`}
                        data-q-index={globalIdx}
                        ref={(el) => {
                          questionRefs.current[question.id] = el;
                        }}
                        onClick={() => setActiveQuestionIndex(globalIdx)}
                        className={`scroll-mt-24 rounded-2xl border bg-white p-5 shadow-sm transition dark:bg-slate-900 ${
                          isActive
                            ? 'border-indigo-400 ring-2 ring-indigo-500/15 dark:border-indigo-500'
                            : 'border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        {/* Question Card Header */}
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300">
                              {question.questionNumber ||
                                `Câu ${globalIdx + 1}`}
                            </span>
                            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                              ({question.points} điểm)
                            </span>
                            {linkedPassage && (
                              <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                <BookOpenText className="h-3 w-3 text-indigo-500" />
                                {linkedPassage.title || 'Có ngữ liệu'}
                              </span>
                            )}
                            {answered && (
                              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                                <CheckCircle2 className="h-3 w-3" />
                                Đã làm
                              </span>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleFlag(question.id);
                            }}
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                              isFlagged
                                ? 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                                : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                            }`}
                          >
                            <Flag
                              className={`h-3.5 w-3.5 ${isFlagged ? 'fill-current' : ''}`}
                            />
                            {isFlagged ? 'Đã đánh dấu' : 'Đánh dấu xem lại'}
                          </button>
                        </div>

                        {/* Question Prompt */}
                        <div
                          className={`mb-4 text-slate-900 dark:text-slate-100 ${fontSizeClass}`}
                        >
                          <MathText text={question.prompt} />
                        </div>

                        {/* Interactive Question Widget */}
                        {question.type === 'mcq' && (
                          <McqWidget
                            question={question}
                            answer={answer}
                            fontSizeClass={fontSizeClass}
                            onChange={(next) =>
                              handleAnswerChange(question.id, next)
                            }
                          />
                        )}

                        {question.type === 'true_false' && (
                          <TrueFalseWidget
                            question={question}
                            answer={answer}
                            fontSizeClass={fontSizeClass}
                            onChange={(next) =>
                              handleAnswerChange(question.id, next)
                            }
                          />
                        )}

                        {question.type === 'short_answer_or_matching' &&
                          question.mode === 'short_answer' && (
                            <ShortAnswerWidget
                              question={question}
                              answer={answer}
                              onChange={(next) =>
                                handleAnswerChange(question.id, next)
                              }
                            />
                          )}

                        {question.type === 'short_answer_or_matching' &&
                          question.mode === 'matching' && (
                            <MatchingWidget
                              question={question}
                              answer={answer}
                              fontSizeClass={fontSizeClass}
                              onChange={(next) =>
                                handleAnswerChange(question.id, next)
                              }
                            />
                          )}

                        {question.type === 'essay' && (
                          <EssayWidget
                            question={question}
                            answer={answer}
                            fontSizeClass={fontSizeClass}
                            onChange={(next) =>
                              handleAnswerChange(question.id, next)
                            }
                          />
                        )}
                      </article>
                    );
                  })}

                  {/* Focus Mode Prev/Next Navigation */}
                  {viewMode === 'focus' && sortedQuestions.length > 1 && (
                    <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
                      <button
                        type="button"
                        disabled={activeQuestionIndex <= 0}
                        onClick={() =>
                          navigateToQuestion(activeQuestionIndex - 1)
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <ChevronLeft className="h-4 w-4" />
                        Câu trước
                      </button>

                      <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Câu {activeQuestionIndex + 1} / {sortedQuestions.length}
                      </span>

                      <button
                        type="button"
                        disabled={
                          activeQuestionIndex >= sortedQuestions.length - 1
                        }
                        onClick={() =>
                          navigateToQuestion(activeQuestionIndex + 1)
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        Câu tiếp theo
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Desktop Right Sidebar: Question Navigator Palette */}
            <aside className="hidden w-72 shrink-0 lg:sticky lg:top-20 lg:block">
              <QuestionPalette
                questions={sortedQuestions}
                answers={answers}
                flaggedIds={flaggedIds}
                activeQuestionIndex={activeQuestionIndex}
                answeredCount={answeredCount}
                unansweredCount={unansweredCount}
                flaggedCount={flaggedCount}
                onSelect={navigateToQuestion}
                onOpenSubmit={() => setIsSubmitModalOpen(true)}
              />
            </aside>
          </div>
        )}
      </div>

      {/* Mobile/Tablet Slide-Over Palette Drawer */}
      {isPaletteOpen && (
        <div
          className="fixed inset-0 z-40 flex justify-end bg-slate-900/50 backdrop-blur-sm lg:hidden"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsPaletteOpen(false);
          }}
        >
          <div className="h-full w-80 max-w-[85vw] overflow-y-auto bg-white p-4 shadow-2xl dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-bold text-slate-900 dark:text-white">
                Danh sách câu hỏi
              </span>
              <button
                type="button"
                onClick={() => setIsPaletteOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Đóng bảng câu hỏi"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <QuestionPalette
              questions={sortedQuestions}
              answers={answers}
              flaggedIds={flaggedIds}
              activeQuestionIndex={activeQuestionIndex}
              answeredCount={answeredCount}
              unansweredCount={unansweredCount}
              flaggedCount={flaggedCount}
              onSelect={navigateToQuestion}
              onOpenSubmit={() => {
                setIsPaletteOpen(false);
                setIsSubmitModalOpen(true);
              }}
            />
          </div>
        </div>
      )}

      {/* Submit Confirmation Modal */}
      {isSubmitModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsSubmitModalOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Xác nhận nộp bài thi
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Vui lòng kiểm tra lại thống kê trước khi hệ thống chấm điểm:
            </p>

            <div className="mt-4 grid grid-cols-3 gap-2.5 text-center">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-800/60 dark:bg-emerald-950/40">
                <p className="text-xl font-bold text-emerald-700 dark:text-emerald-300">
                  {answeredCount}
                </p>
                <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                  Đã trả lời
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800">
                <p className="text-xl font-bold text-slate-800 dark:text-slate-100">
                  {unansweredCount}
                </p>
                <p className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Chưa làm
                </p>
              </div>
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 dark:border-amber-800/60 dark:bg-amber-950/40">
                <p className="text-xl font-bold text-amber-700 dark:text-amber-300">
                  {flaggedCount}
                </p>
                <p className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                  Đang đánh dấu
                </p>
              </div>
            </div>

            {unansweredCount > 0 && (
              <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2.5 text-xs text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Bạn vẫn còn <strong>{unansweredCount} câu chưa trả lời</strong>
                  . Bạn có chắc chắn muốn nộp bài ngay bây giờ không?
                </span>
              </div>
            )}

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setIsSubmitModalOpen(false)}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Quay lại làm tiếp
              </button>
              <button
                type="button"
                onClick={submitExamNow}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700"
              >
                <Send className="h-4 w-4" />
                Xác nhận nộp bài
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Exit Confirmation Modal */}
      {isExitModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsExitModalOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900 dark:text-white">
              <LogOut className="h-5 w-5 text-slate-500" />
              Rời khỏi phòng thi?
            </h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              Bạn có thể lưu phiên làm bài hiện tại để quay lại làm tiếp sau,
              hoặc hủy phiên thi để bắt đầu lại từ đầu.
            </p>
            <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setIsExitModalOpen(false)}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Ở lại phòng thi
              </button>
              <button
                type="button"
                onClick={handleClearAndExit}
                className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300"
              >
                Hủy phiên & Thoát
              </button>
              <button
                type="button"
                onClick={handleSaveAndExit}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
              >
                Lưu & Thoát
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------- */
/* Question Widgets                                                          */
/* ------------------------------------------------------------------------- */

function McqWidget({
  question,
  answer,
  fontSizeClass,
  onChange,
}: {
  question: McqQuestion;
  answer: UserAnswer | undefined;
  fontSizeClass: string;
  onChange: (next: UserAnswer) => void;
}) {
  const selected = answer?.type === 'mcq' ? answer.selectedOption : null;

  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
      {question.options.map((opt) => {
        const isSelected = selected === opt.key;
        return (
          <button
            key={opt.key}
            type="button"
            role="radio"
            aria-checked={isSelected}
            onClick={() =>
              onChange({
                type: 'mcq',
                selectedOption: opt.key as McqOptionKey,
              })
            }
            className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition ${
              isSelected
                ? 'border-indigo-500 bg-indigo-50/80 ring-2 ring-indigo-500/20 dark:border-indigo-400 dark:bg-indigo-950/50'
                : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/40 dark:hover:border-slate-600'
            }`}
          >
            <span
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold transition ${
                isSelected
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {opt.key}
            </span>
            <div
              className={`min-w-0 flex-1 pt-0.5 text-slate-800 dark:text-slate-100 ${fontSizeClass}`}
            >
              <MathText text={opt.text} inline />
            </div>
          </button>
        );
      })}
    </div>
  );
}

function TrueFalseWidget({
  question,
  answer,
  fontSizeClass,
  onChange,
}: {
  question: TrueFalseQuestion;
  answer: UserAnswer | undefined;
  fontSizeClass: string;
  onChange: (next: UserAnswer) => void;
}) {
  const statementsMap =
    answer?.type === 'true_false' ? answer.statements : {};

  const setStatementValue = (id: TrueFalseStatementId, value: boolean) => {
    onChange({
      type: 'true_false',
      statements: {
        ...statementsMap,
        [id]: value,
      },
    });
  };

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
      <table className="min-w-full border-collapse text-left">
        <thead className="bg-slate-100 text-xs font-semibold uppercase text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          <tr>
            <th className="w-12 px-3 py-2.5 text-center">Ý</th>
            <th className="px-3 py-2.5">Nội dung mệnh đề</th>
            <th className="w-24 px-2 py-2.5 text-center">Đúng</th>
            <th className="w-24 px-2 py-2.5 text-center">Sai</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
          {question.statements.map((stmt) => {
            const val = statementsMap[stmt.id];
            return (
              <tr
                key={stmt.id}
                className="bg-white hover:bg-slate-50/70 dark:bg-slate-900 dark:hover:bg-slate-800/40"
              >
                <td className="px-3 py-3 text-center font-bold uppercase text-slate-700 dark:text-slate-200">
                  {stmt.id})
                </td>
                <td
                  className={`px-3 py-3 text-slate-800 dark:text-slate-100 ${fontSizeClass}`}
                >
                  <MathText text={stmt.text} inline />
                </td>
                <td className="px-2 py-3 text-center">
                  <button
                    type="button"
                    aria-pressed={val === true}
                    onClick={() => setStatementValue(stmt.id, true)}
                    className={`w-16 rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                      val === true
                        ? 'border-emerald-600 bg-emerald-600 text-white shadow-sm'
                        : 'border-slate-300 bg-white text-slate-600 hover:bg-emerald-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    Đúng
                  </button>
                </td>
                <td className="px-2 py-3 text-center">
                  <button
                    type="button"
                    aria-pressed={val === false}
                    onClick={() => setStatementValue(stmt.id, false)}
                    className={`w-16 rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                      val === false
                        ? 'border-rose-600 bg-rose-600 text-white shadow-sm'
                        : 'border-slate-300 bg-white text-slate-600 hover:bg-rose-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    Sai
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ShortAnswerWidget({
  question,
  answer,
  onChange,
}: {
  question: ShortAnswerQuestion;
  answer: UserAnswer | undefined;
  onChange: (next: UserAnswer) => void;
}) {
  const value =
    answer?.type === 'short_answer_or_matching' &&
    answer.mode === 'short_answer'
      ? answer.text
      : '';

  return (
    <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-4 dark:border-slate-700 dark:bg-slate-800/40">
      <label
        htmlFor={`short-${question.id}`}
        className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
      >
        Nhập đáp án của bạn:
      </label>
      <div className="flex flex-wrap items-center gap-2.5">
        <input
          id={`short-${question.id}`}
          type="text"
          value={value}
          onChange={(e) =>
            onChange({
              type: 'short_answer_or_matching',
              mode: 'short_answer',
              text: e.target.value,
            })
          }
          placeholder="Nhập kết quả (ví dụ: 52,8 hoặc 52.8)..."
          className="min-w-[220px] flex-1 rounded-xl border border-slate-300 bg-white px-4 py-2.5 font-mono text-sm font-semibold text-slate-900 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
        />
        {question.unit && (
          <span className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
            Đơn vị: {question.unit}
          </span>
        )}
      </div>
      <p className="text-[11px] text-slate-500 dark:text-slate-400">
        Hỗ trợ dấu thập phân phẩy (,) hoặc chấm (.). Hệ thống tự động chuẩn hóa khoảng trắng.
      </p>
    </div>
  );
}

function MatchingWidget({
  question,
  answer,
  fontSizeClass,
  onChange,
}: {
  question: MatchingQuestion;
  answer: UserAnswer | undefined;
  fontSizeClass: string;
  onChange: (next: UserAnswer) => void;
}) {
  const pairs =
    answer?.type === 'short_answer_or_matching' && answer.mode === 'matching'
      ? answer.pairs
      : {};

  const setPair = (leftId: string, rightId: string) => {
    const nextPairs = { ...pairs };
    if (!rightId) {
      delete nextPairs[leftId];
    } else {
      nextPairs[leftId] = rightId;
    }
    onChange({
      type: 'short_answer_or_matching',
      mode: 'matching',
      pairs: nextPairs,
    });
  };

  return (
    <div className="space-y-4">
      {/* Reference Columns */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-700 dark:bg-slate-800/40">
          <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Cột A
          </p>
          <ul className="space-y-2">
            {question.leftColumn.map((item) => (
              <li
                key={item.id}
                className={`flex items-start gap-2 text-slate-800 dark:text-slate-100 ${fontSizeClass}`}
              >
                <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded bg-indigo-100 text-xs font-bold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                  {item.id}
                </span>
                <MathText text={item.label} inline />
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-700 dark:bg-slate-800/40">
          <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Cột B
          </p>
          <ul className="space-y-2">
            {question.rightColumn.map((item) => (
              <li
                key={item.id}
                className={`flex items-start gap-2 text-slate-800 dark:text-slate-100 ${fontSizeClass}`}
              >
                <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded bg-emerald-100 text-xs font-bold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                  {item.id}
                </span>
                <MathText text={item.label} inline />
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* Drag-free Pairing Matrix */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-700 dark:bg-slate-900">
        <p className="mb-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300">
          Chọn cặp ghép tương ứng (Cột A → Cột B):
        </p>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {question.leftColumn.map((left) => {
            const selectedRight = pairs[left.id] ?? '';
            return (
              <div
                key={left.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2 dark:border-slate-700 dark:bg-slate-800/40"
              >
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                  Mục {left.id} →
                </span>
                <div className="flex flex-wrap items-center gap-1">
                  {question.rightColumn.map((right) => {
                    const active = selectedRight === right.id;
                    return (
                      <button
                        key={right.id}
                        type="button"
                        onClick={() =>
                          setPair(left.id, active ? '' : right.id)
                        }
                        className={`h-7 min-w-[28px] rounded-md border px-2 text-xs font-bold transition ${
                          active
                            ? 'border-indigo-600 bg-indigo-600 text-white'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        {right.id}
                      </button>
                    );
                  })}
                  <select
                    value={selectedRight}
                    onChange={(e) => setPair(left.id, e.target.value)}
                    aria-label={`Ghép mục ${left.id}`}
                    className="ml-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <option value="">--</option>
                    {question.rightColumn.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.id}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function EssayWidget({
  question,
  answer,
  fontSizeClass,
  onChange,
}: {
  question: EssayQuestion;
  answer: UserAnswer | undefined;
  fontSizeClass: string;
  onChange: (next: UserAnswer) => void;
}) {
  const text = answer?.type === 'essay' ? answer.text : '';
  const wordCount = countWordsLocal(text);

  const minWords = question.minWordCount;
  const maxWords = question.maxWordCount;
  const targetWords = question.targetWordCount;

  const wordStatusClass =
    wordCount === 0
      ? 'text-slate-500 dark:text-slate-400'
      : minWords && wordCount < minWords
        ? 'text-amber-600 dark:text-amber-400'
        : maxWords && wordCount > maxWords
          ? 'text-amber-600 dark:text-amber-400'
          : 'text-emerald-600 dark:text-emerald-400';

  return (
    <div className="space-y-2.5">
      <textarea
        rows={9}
        value={text}
        onChange={(e) => {
          const val = e.target.value;
          onChange({
            type: 'essay',
            text: val,
            wordCount: countWordsLocal(val),
          });
        }}
        placeholder="Nhập bài làm tự luận của bạn tại đây..."
        className={`min-h-[220px] w-full rounded-xl border border-slate-300 bg-white p-4 leading-relaxed text-slate-900 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 ${fontSizeClass}`}
      />

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs dark:border-slate-800 dark:bg-slate-800/50">
        <span className={`font-semibold ${wordStatusClass}`}>
          Số từ hiện tại: {wordCount}
        </span>

        <div className="flex flex-wrap items-center gap-3 text-slate-500 dark:text-slate-400">
          {targetWords !== undefined && (
            <span>
              Mục tiêu: <strong>~{targetWords} từ</strong>
            </span>
          )}
          {(minWords !== undefined || maxWords !== undefined) && (
            <span>
              Khoảng khuyến nghị: {minWords ?? 0} – {maxWords ?? '∞'} từ
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------- */
/* Question Navigator Palette                                                */
/* ------------------------------------------------------------------------- */

function QuestionPalette({
  questions,
  answers,
  flaggedIds,
  activeQuestionIndex,
  answeredCount,
  unansweredCount,
  flaggedCount,
  onSelect,
  onOpenSubmit,
}: {
  questions: Question[];
  answers: Record<string, UserAnswer>;
  flaggedIds: string[];
  activeQuestionIndex: number;
  answeredCount: number;
  unansweredCount: number;
  flaggedCount: number;
  onSelect: (index: number) => void;
  onOpenSubmit: () => void;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <h2 className="text-sm font-bold text-slate-900 dark:text-white">
        Bảng điều hướng câu hỏi
      </h2>

      {/* Legend */}
      <div className="mt-3 grid grid-cols-3 gap-1.5 text-[11px]">
        <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
          <span className="h-3 w-3 rounded bg-emerald-500" />
          <span>Đã làm ({answeredCount})</span>
        </div>
        <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
          <span className="h-3 w-3 rounded border border-slate-300 bg-slate-100 dark:border-slate-600 dark:bg-slate-800" />
          <span>Chưa ({unansweredCount})</span>
        </div>
        <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
          <span className="h-3 w-3 rounded bg-amber-400" />
          <span>Xem lại ({flaggedCount})</span>
        </div>
      </div>

      {/* Grid */}
      <div className="mt-4 grid grid-cols-5 gap-2">
        {questions.map((q, idx) => {
          const answered = isQuestionAnswered(q, answers[q.id]);
          const flagged = flaggedIds.includes(q.id);
          const isActive = idx === activeQuestionIndex;

          let toneClass =
            'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200';
          if (flagged && answered) {
            toneClass =
              'border-amber-400 bg-emerald-500 text-white hover:bg-emerald-600';
          } else if (flagged) {
            toneClass =
              'border-amber-400 bg-amber-100 text-amber-900 hover:bg-amber-200 dark:border-amber-600 dark:bg-amber-950/70 dark:text-amber-200';
          } else if (answered) {
            toneClass =
              'border-emerald-600 bg-emerald-500 text-white hover:bg-emerald-600';
          }

          return (
            <button
              key={q.id}
              type="button"
              onClick={() => onSelect(idx)}
              className={`relative flex h-9 items-center justify-center rounded-lg border text-xs font-bold transition ${toneClass} ${
                isActive
                  ? 'ring-2 ring-indigo-500 ring-offset-1 dark:ring-offset-slate-900'
                  : ''
              }`}
              title={`Câu ${idx + 1}${answered ? ' (Đã làm)' : ' (Chưa làm)'}${flagged ? ' - Đánh dấu xem lại' : ''}`}
            >
              {idx + 1}
              {flagged && (
                <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border border-white bg-amber-400 dark:border-slate-900" />
              )}
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={onOpenSubmit}
        className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
      >
        <Send className="h-4 w-4" />
        Nộp bài thi
      </button>
    </div>
  );
}

export default ExamRoomView;
