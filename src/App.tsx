import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpenCheck,
  Clock,
  KeyRound,
  Library,
  Moon,
  Play,
  Sun,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import type {
  ActiveExamSession,
  EssayEvaluation,
  EssayQuestion,
  ExamSchema,
  FontSizeOption,
  GradingReport,
  ScoringConfig,
  ThemeMode,
  UserAttempt,
} from './types/exam';
import {
  clearActiveExamSession,
  getActiveAIProviderConfig,
  getActiveExamSession,
  getFontSizePreference,
  getThemePreference,
  loadExam,
  saveExam,
  saveGradingReport,
  setFontSizePreference,
  setThemePreference,
} from './services/storage';
import {
  AI_PROVIDER_PRESETS,
  type AIProviderConfig,
} from './types/aiProvider';
import { gradeExam } from './utils/gradingEngine';
import { evaluateEssayWithAI } from './services/essayGrader';
import { ApiSettingsModal } from './components/ApiSettingsModal';
import { UploadView } from './components/UploadView';
import { ExamRoomView } from './components/ExamRoomView';
import { ResultsView } from './components/ResultsView';
import { ExamLibrary } from './components/ExamLibrary';

type AppView = 'upload' | 'library' | 'exam' | 'results';

const FONT_SIZE_OPTIONS: FontSizeOption[] = ['S', 'M', 'L'];

const ROOT_FONT_CLASSES: Record<FontSizeOption, string> = {
  S: 'text-sm',
  M: 'text-base',
  L: 'text-lg',
};

function formatRemainingTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function App() {
  const [view, setView] = useState<AppView>('upload');
  const [theme, setTheme] = useState<ThemeMode>(() => getThemePreference());
  const [fontSize, setFontSize] = useState<FontSizeOption>(() =>
    getFontSizePreference(),
  );
  const [activeProviderConfig, setActiveProviderConfig] =
    useState<AIProviderConfig>(() => getActiveAIProviderConfig());
  const hasApiKey = activeProviderConfig.apiKey.trim().length > 0;
  const [isApiKeyModalOpen, setIsApiKeyModalOpen] = useState(false);

  // Exam & Session state
  const [editingExam, setEditingExam] = useState<ExamSchema | null>(null);
  const [activeExam, setActiveExam] = useState<ExamSchema | null>(null);
  const [activeScoringConfig, setActiveScoringConfig] = useState<
    ScoringConfig | undefined
  >(undefined);
  const [resumedSession, setResumedSession] =
    useState<ActiveExamSession | null>(null);

  // Results & Essay AI Grading state
  const [resultsExam, setResultsExam] = useState<ExamSchema | null>(null);
  const [currentReport, setCurrentReport] = useState<GradingReport | null>(null);
  const [isGradingEssays, setIsGradingEssays] = useState(false);
  const [essayGradingProgress, setEssayGradingProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const gradingRunRef = useRef(0);

  // Unfinished session recovery state
  const [pendingRecovery, setPendingRecovery] = useState<{
    session: ActiveExamSession;
    exam: ExamSchema;
  } | null>(null);

  // Sync Tailwind dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  const checkPendingRecovery = useCallback(async () => {
    const session = getActiveExamSession();
    if (!session) {
      setPendingRecovery(null);
      return;
    }

    try {
      const matchedExam = await loadExam(session.examId);
      if (matchedExam) {
        setPendingRecovery({ session, exam: matchedExam });
      } else {
        setPendingRecovery(null);
      }
    } catch {
      setPendingRecovery(null);
    }
  }, []);

  // Check unfinished session on startup
  useEffect(() => {
    void checkPendingRecovery();
  }, [checkPendingRecovery]);

  const handleToggleTheme = () => {
    setTheme((prev) => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark';
      setThemePreference(next);
      return next;
    });
  };

  const handleChangeFontSize = (size: FontSizeOption) => {
    setFontSize(size);
    setFontSizePreference(size);
  };

  const handleStartExam = useCallback(
    async (exam: ExamSchema, customScoringConfig?: ScoringConfig) => {
      let persistedExam = exam;
      try {
        persistedExam = await saveExam(exam);
      } catch {
        // Proceed even if IndexedDB write fails
      }

      clearActiveExamSession();
      setPendingRecovery(null);
      setEditingExam(null);
      setActiveExam(persistedExam);
      setActiveScoringConfig(customScoringConfig);
      setResumedSession(null);
      setView('exam');
    },
    [],
  );

  const handleResumePendingSession = () => {
    if (!pendingRecovery) return;
    setActiveExam(pendingRecovery.exam);
    setActiveScoringConfig(pendingRecovery.session.customScoringConfig);
    setResumedSession(pendingRecovery.session);
    setPendingRecovery(null);
    setView('exam');
  };

  const handleDiscardPendingSession = () => {
    clearActiveExamSession();
    setPendingRecovery(null);
  };

  const handleExitExam = useCallback(() => {
    setActiveExam(null);
    setActiveScoringConfig(undefined);
    setResumedSession(null);
    setView('upload');
    void checkPendingRecovery();
  }, [checkPendingRecovery]);

  const handleSubmitExam = useCallback(
    async (attempt: UserAttempt) => {
      if (!activeExam) return;

      const examSnapshot = activeExam;
      clearActiveExamSession();
      setPendingRecovery(null);

      // Compute initial grade immediately (objective items graded synchronously)
      const initialReport = gradeExam(examSnapshot, attempt);
      try {
        await saveGradingReport(initialReport);
      } catch {
        // Ignore IndexedDB persistence errors gracefully
      }

      setResultsExam(examSnapshot);
      setCurrentReport(initialReport);
      setActiveExam(null);
      setActiveScoringConfig(undefined);
      setResumedSession(null);
      setView('results');

      // Evaluate essay questions asynchronously if present
      const essayQuestions = examSnapshot.questions.filter(
        (q): q is EssayQuestion => q.type === 'essay',
      );
      if (essayQuestions.length === 0) {
        return;
      }

      const runId = ++gradingRunRef.current;
      setIsGradingEssays(true);
      setEssayGradingProgress({ current: 0, total: essayQuestions.length });

      try {
        const providerConfig = getActiveAIProviderConfig();
        const apiKey = providerConfig.apiKey;
        const model = providerConfig.model;
        const passageMap = new Map(
          examSnapshot.passageGroups.map((p) => [p.id, p.content]),
        );
        const evaluations: Record<string, EssayEvaluation> = {};

        for (let i = 0; i < essayQuestions.length; i++) {
          if (gradingRunRef.current !== runId) return;

          const eq = essayQuestions[i];
          if (!eq) continue;
          setEssayGradingProgress({
            current: i + 1,
            total: essayQuestions.length,
          });

          const ans = attempt.answers?.[eq.id];
          const studentResponse = ans?.type === 'essay' ? ans.text : '';
          const passageContent = eq.passageGroupId
            ? passageMap.get(eq.passageGroupId)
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

        if (gradingRunRef.current !== runId) return;

        const recomputed = gradeExam(examSnapshot, attempt, evaluations);
        const finalReport: GradingReport = {
          ...recomputed,
          id: initialReport.id,
          gradedAt: new Date().toISOString(),
        };

        try {
          await saveGradingReport(finalReport);
        } catch {
          // Ignore IndexedDB error
        }

        if (gradingRunRef.current === runId) {
          setCurrentReport(finalReport);
        }
      } finally {
        if (gradingRunRef.current === runId) {
          setIsGradingEssays(false);
          setEssayGradingProgress(null);
        }
      }
    },
    [activeExam],
  );

  const handleOpenUploadTab = () => {
    setEditingExam(null);
    setView('upload');
  };

  const handleOpenLibraryTab = () => {
    setView('library');
  };

  const handleEditExamFromLibrary = (exam: ExamSchema) => {
    setEditingExam(exam);
    setView('upload');
  };

  const handleViewReportFromLibrary = (
    report: GradingReport,
    exam: ExamSchema,
  ) => {
    gradingRunRef.current += 1;
    setIsGradingEssays(false);
    setEssayGradingProgress(null);
    setResultsExam(exam);
    setCurrentReport(report);
    setView('results');
  };

  // Active ExamRoomView uses its own dedicated sticky header and full-screen layout
  if (view === 'exam' && activeExam) {
    return (
      <div className={`min-h-screen bg-slate-50 dark:bg-slate-950 ${ROOT_FONT_CLASSES[fontSize]}`}>
        <ExamRoomView
          exam={activeExam}
          customScoringConfig={activeScoringConfig}
          resumedSession={resumedSession}
          onSubmitExam={handleSubmitExam}
          onExitExam={handleExitExam}
          theme={theme}
          onToggleTheme={handleToggleTheme}
          fontSize={fontSize}
          onChangeFontSize={handleChangeFontSize}
        />
      </div>
    );
  }

  return (
    <div
      className={`min-h-screen bg-slate-50 text-slate-900 transition-colors dark:bg-slate-950 dark:text-slate-100 ${ROOT_FONT_CLASSES[fontSize]}`}
    >
      {/* Top-level Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
          {/* Branding */}
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
              <BookOpenCheck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <span className="block truncate text-sm font-bold tracking-tight text-slate-900 dark:text-white sm:text-base">
                PDF-to-CBT • Hệ thống thi thử BGD 2025 &amp; V-SAT
              </span>
              <span className="hidden text-[11px] text-slate-500 dark:text-slate-400 sm:block">
                Chuyển đổi đề PDF thông minh • Thi trực tuyến • Chấm điểm tự động
              </span>
            </div>
          </div>

          {/* Navigation Tabs */}
          <nav
            aria-label="Điều hướng chính"
            className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800"
          >
            <button
              type="button"
              onClick={handleOpenUploadTab}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition sm:text-sm ${
                view === 'upload'
                  ? 'bg-white text-indigo-600 shadow-sm dark:bg-slate-900 dark:text-indigo-400'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              <UploadCloud className="h-4 w-4" />
              <span>Tải đề &amp; Thiết lập</span>
            </button>
            <button
              type="button"
              onClick={handleOpenLibraryTab}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition sm:text-sm ${
                view === 'library'
                  ? 'bg-white text-indigo-600 shadow-sm dark:bg-slate-900 dark:text-indigo-400'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              <Library className="h-4 w-4" />
              <span>Thư viện đề thi</span>
            </button>
          </nav>

          {/* Right Controls: API Key, Font Size, Theme */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsApiKeyModalOpen(true)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                hasApiKey
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300 dark:hover:bg-emerald-950/70'
                  : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300 dark:hover:bg-amber-950/70'
              }`}
              title="Cấu hình Gemini API Key"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">
                {hasApiKey
                  ? `${AI_PROVIDER_PRESETS[activeProviderConfig.provider].label.split(' ')[0]} • ${activeProviderConfig.model}`
                  : 'Chưa có API Key'}
              </span>
              <span className="sm:hidden">AI</span>
            </button>

            {/* Font Size Switcher */}
            <div
              className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800"
              role="group"
              aria-label="Cỡ chữ"
            >
              {FONT_SIZE_OPTIONS.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => handleChangeFontSize(opt)}
                  className={`rounded-lg px-2 py-1 text-xs font-bold transition ${
                    fontSize === opt
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                  title={`Cỡ chữ ${opt}`}
                >
                  {opt}
                </button>
              ))}
            </div>

            {/* Theme Toggle */}
            <button
              type="button"
              onClick={handleToggleTheme}
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              title={
                theme === 'dark'
                  ? 'Chuyển sang giao diện sáng'
                  : 'Chuyển sang giao diện tối'
              }
              aria-label={
                theme === 'dark'
                  ? 'Chuyển sang giao diện sáng'
                  : 'Chuyển sang giao diện tối'
              }
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4 text-amber-400" />
              ) : (
                <Moon className="h-4 w-4 text-slate-700" />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Unfinished Session Recovery Banner */}
      {pendingRecovery && (view === 'upload' || view === 'library') && (
        <div className="border-b border-amber-200 bg-amber-50/90 px-4 py-3 dark:border-amber-900/60 dark:bg-amber-950/40 sm:px-6 lg:px-8">
          <div className="mx-auto flex max-w-7xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="space-y-0.5">
                <p className="text-sm font-bold text-amber-950 dark:text-amber-100">
                  Phát hiện phiên làm bài chưa hoàn thành: {pendingRecovery.exam.title}
                </p>
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-amber-800 dark:text-amber-200/90">
                  <span>
                    Đã lưu {Object.keys(pendingRecovery.session.answers).length}/
                    {pendingRecovery.exam.questions.length} câu trả lời
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" />
                    Còn lại: {formatRemainingTime(pendingRecovery.session.remainingSeconds)}
                  </span>
                  <span>
                    Lưu lúc{' '}
                    {new Date(pendingRecovery.session.lastSavedAt).toLocaleTimeString(
                      'vi-VN',
                    )}
                  </span>
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleResumePendingSession}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-amber-700"
              >
                <Play className="h-3.5 w-3.5" />
                Tiếp tục làm bài
              </button>
              <button
                type="button"
                onClick={handleDiscardPendingSession}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-3 py-2 text-xs font-semibold text-amber-900 transition hover:bg-amber-100 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200 dark:hover:bg-slate-800"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Hủy phiên cũ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main View Area */}
      <main className="pb-12">
        {view === 'upload' && (
          <UploadView
            onStartExam={handleStartExam}
            onOpenLibrary={handleOpenLibraryTab}
            onOpenApiKeyModal={() => setIsApiKeyModalOpen(true)}
            hasApiKey={hasApiKey}
            initialExam={editingExam}
          />
        )}

        {view === 'library' && (
          <ExamLibrary
            onStartExam={(exam) => void handleStartExam(exam)}
            onEditExam={handleEditExamFromLibrary}
            onViewReport={handleViewReportFromLibrary}
            onCreateNewExam={handleOpenUploadTab}
          />
        )}

        {view === 'results' && resultsExam && currentReport && (
          <ResultsView
            exam={resultsExam}
            report={currentReport}
            onRetakeExam={(exam) => void handleStartExam(exam)}
            onOpenLibrary={handleOpenLibraryTab}
            onNewUpload={handleOpenUploadTab}
            onReportUpdated={(updated) => setCurrentReport(updated)}
            onOpenApiKeyModal={() => setIsApiKeyModalOpen(true)}
            hasApiKey={hasApiKey}
            isGradingEssays={isGradingEssays}
            essayGradingProgress={essayGradingProgress}
          />
        )}
      </main>

      {/* AI Provider Settings Modal */}
      <ApiSettingsModal
        isOpen={isApiKeyModalOpen}
        onClose={() => setIsApiKeyModalOpen(false)}
        onSaved={(savedConfig) => {
          setActiveProviderConfig(savedConfig);
        }}
      />
    </div>
  );
}

export default App;
