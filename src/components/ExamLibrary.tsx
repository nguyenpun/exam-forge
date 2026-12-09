import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Award,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  Eye,
  FileJson,
  FileText,
  History,
  Library,
  Loader2,
  Play,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ExamSchema, ExamStandard, GradingReport } from '../types/exam';
import {
  deleteExam,
  deleteGradingReport,
  exportExamToJson,
  importExamFromJson,
  listExams,
  listGradingReports,
  saveExam,
} from '../services/storage';

export interface ExamLibraryProps {
  onStartExam: (exam: ExamSchema) => void;
  onEditExam: (exam: ExamSchema) => void;
  onViewReport: (report: GradingReport, exam: ExamSchema) => void;
  onCreateNewExam: () => void;
}

type LibraryTab = 'exams' | 'history';
type StandardFilter = 'all' | ExamStandard;

const STANDARD_LABELS: Record<ExamStandard, string> = {
  moet_2025: 'Chuẩn BGD 2025',
  vsat: 'Chuẩn V-SAT',
  custom: 'Tùy chỉnh',
};

const STANDARD_BADGE_CLASSES: Record<ExamStandard, string> = {
  moet_2025:
    'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800/70',
  vsat:
    'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800/70',
  custom:
    'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
};

function formatDurationShort(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  if (hours > 0) {
    return `${hours}g ${String(minutes).padStart(2, '0')}p`;
  }
  if (minutes > 0) {
    return `${minutes}p ${String(seconds).padStart(2, '0')}s`;
  }
  return `${seconds}s`;
}

function slugifyFileName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function summarizeQuestionTypes(exam: ExamSchema): string[] {
  let mcq = 0;
  let tf = 0;
  let sa = 0;
  let essay = 0;
  for (const q of exam.questions) {
    if (q.type === 'mcq') mcq += 1;
    else if (q.type === 'true_false') tf += 1;
    else if (q.type === 'short_answer_or_matching') sa += 1;
    else if (q.type === 'essay') essay += 1;
  }
  const parts: string[] = [];
  if (mcq > 0) parts.push(`${mcq} TN`);
  if (tf > 0) parts.push(`${tf} Đ/S`);
  if (sa > 0) parts.push(`${sa} TLN/Ghép`);
  if (essay > 0) parts.push(`${essay} Tự luận`);
  return parts;
}

export function ExamLibrary({
  onStartExam,
  onEditExam,
  onViewReport,
  onCreateNewExam,
}: ExamLibraryProps) {
  const [activeTab, setActiveTab] = useState<LibraryTab>('exams');
  const [exams, setExams] = useState<ExamSchema[]>([]);
  const [reports, setReports] = useState<GradingReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const [standardFilter, setStandardFilter] = useState<StandardFilter>('all');

  // Import & Action Feedback
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
    details?: string[];
  } | null>(null);
  const [confirmDeleteExamId, setConfirmDeleteExamId] = useState<string | null>(null);
  const [confirmDeleteReportId, setConfirmDeleteReportId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const refreshLibrary = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [loadedExams, loadedReports] = await Promise.all([
        listExams(),
        listGradingReports(),
      ]);
      setExams(loadedExams);
      setReports(loadedReports);
    } catch (err) {
      setLoadError(
        err instanceof Error
          ? err.message
          : 'Không thể tải dữ liệu từ IndexedDB trên trình duyệt.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshLibrary();
  }, [refreshLibrary]);

  const examById = useMemo(
    () => new Map<string, ExamSchema>(exams.map((exam) => [exam.id, exam])),
    [exams],
  );

  const availableSubjects = useMemo(() => {
    const set = new Set<string>();
    for (const exam of exams) {
      const s = exam.subject.trim();
      if (s) set.add(s);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [exams]);

  const filteredExams = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return exams.filter((exam) => {
      if (standardFilter !== 'all' && exam.examStandard !== standardFilter) {
        return false;
      }
      if (subjectFilter !== 'all' && exam.subject.trim() !== subjectFilter) {
        return false;
      }
      if (!q) return true;
      return (
        exam.title.toLowerCase().includes(q) ||
        exam.subject.toLowerCase().includes(q) ||
        exam.gradeLevel.toLowerCase().includes(q) ||
        (exam.sourceFileName?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [exams, searchQuery, standardFilter, subjectFilter]);

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return reports.filter((rep) => {
      if (subjectFilter !== 'all' && rep.subject.trim() !== subjectFilter) {
        return false;
      }
      if (!q) return true;
      return (
        rep.examTitle.toLowerCase().includes(q) ||
        rep.subject.toLowerCase().includes(q)
      );
    });
  }, [reports, searchQuery, subjectFilter]);

  const handleImportClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setFeedback(null);
    try {
      const rawJson = await file.text();
      const validation = importExamFromJson(rawJson);

      if (!validation.valid) {
        setFeedback({
          type: 'error',
          message: `Tệp "${file.name}" không đúng định dạng đề thi hợp lệ.`,
          details: validation.errors.slice(0, 5),
        });
        return;
      }

      const saved = await saveExam(validation.exam);
      await refreshLibrary();
      setActiveTab('exams');
      setFeedback({
        type: 'success',
        message: `Đã nhập thành công đề thi "${saved.title}" (${saved.questions.length} câu hỏi) vào thư viện.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? `Không thể đọc tệp JSON: ${err.message}`
            : 'Đã xảy ra lỗi khi nhập tệp đề thi JSON.',
      });
    }
  };

  const handleExportExam = (exam: ExamSchema) => {
    try {
      const jsonContent = exportExamToJson(exam);
      const blob = new Blob([jsonContent], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      const slug = slugifyFileName(exam.title) || exam.id;
      anchor.href = url;
      anchor.download = `${slug}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);

      setFeedback({
        type: 'success',
        message: `Đã xuất đề thi "${exam.title}" ra tệp ${slug}.json.`,
      });
    } catch {
      setFeedback({
        type: 'error',
        message: 'Không thể xuất tệp JSON cho đề thi này.',
      });
    }
  };

  const handleConfirmDeleteExam = async (examId: string) => {
    try {
      await deleteExam(examId);
      setConfirmDeleteExamId(null);
      setFeedback({
        type: 'success',
        message: 'Đã xóa đề thi khỏi thư viện.',
      });
      await refreshLibrary();
    } catch {
      setFeedback({
        type: 'error',
        message: 'Không thể xóa đề thi. Vui lòng thử lại.',
      });
    }
  };

  const handleConfirmDeleteReport = async (reportId: string) => {
    try {
      await deleteGradingReport(reportId);
      setConfirmDeleteReportId(null);
      setFeedback({
        type: 'success',
        message: 'Đã xóa bản ghi lịch sử làm bài.',
      });
      await refreshLibrary();
    } catch {
      setFeedback({
        type: 'error',
        message: 'Không thể xóa lịch sử làm bài. Vui lòng thử lại.',
      });
    }
  };

  const handleOpenReport = (report: GradingReport) => {
    const matchedExam = examById.get(report.examId);
    if (!matchedExam) {
      setFeedback({
        type: 'error',
        message:
          'Không thể mở xem chi tiết vì đề thi gốc của bài làm này đã bị xóa khỏi thư viện.',
      });
      return;
    }
    onViewReport(report, matchedExam);
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      {/* Header */}
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
            <Library className="h-3.5 w-3.5" />
            Lưu trữ ngoại tuyến (IndexedDB)
          </div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white sm:text-2xl">
            Thư viện đề thi &amp; Lịch sử làm bài
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Quản lý các đề thi đã chuyển đổi, chia sẻ qua tệp .json và xem lại toàn bộ kết quả chấm điểm.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={handleImportClick}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Upload className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            Nhập đề thi (.json)
          </button>
          <button
            type="button"
            onClick={onCreateNewExam}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
          >
            <Plus className="h-4 w-4" />
            Tạo đề mới
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`flex items-start justify-between gap-3 rounded-2xl border px-4 py-3 text-sm ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-200'
              : 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-200'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            )}
            <div className="space-y-1">
              <p className="font-medium">{feedback.message}</p>
              {feedback.details && feedback.details.length > 0 && (
                <ul className="list-disc space-y-0.5 pl-4 text-xs opacity-90">
                  {feedback.details.map((err, idx) => (
                    <li key={idx}>{err}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="shrink-0 rounded-lg px-2 py-1 text-xs font-semibold hover:bg-black/5 dark:hover:bg-white/10"
          >
            Đóng
          </button>
        </div>
      )}

      {/* Tabs + Search / Filters */}
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          {/* Tabs */}
          <div className="inline-flex rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setActiveTab('exams')}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition sm:text-sm ${
                activeTab === 'exams'
                  ? 'bg-white text-indigo-600 shadow-sm dark:bg-slate-900 dark:text-indigo-400'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              <BookOpen className="h-4 w-4" />
              Kho đề thi đã lưu
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                {exams.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition sm:text-sm ${
                activeTab === 'history'
                  ? 'bg-white text-indigo-600 shadow-sm dark:bg-slate-900 dark:text-indigo-400'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              <History className="h-4 w-4" />
              Lịch sử làm bài
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                {reports.length}
              </span>
            </button>
          </div>

          {/* Search & Filters */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1 sm:w-60 sm:flex-initial">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm theo tên đề, môn học..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs text-slate-900 outline-none transition focus:border-indigo-500 focus:bg-white dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-indigo-400"
              />
            </div>

            {availableSubjects.length > 0 && (
              <select
                value={subjectFilter}
                onChange={(e) => setSubjectFilter(e.target.value)}
                aria-label="Lọc theo môn học"
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <option value="all">Tất cả môn học</option>
                {availableSubjects.map((subj) => (
                  <option key={subj} value={subj}>
                    {subj}
                  </option>
                ))}
              </select>
            )}

            {activeTab === 'exams' && (
              <select
                value={standardFilter}
                onChange={(e) => setStandardFilter(e.target.value as StandardFilter)}
                aria-label="Lọc theo chuẩn đề"
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <option value="all">Tất cả chuẩn đề</option>
                <option value="moet_2025">Chuẩn BGD 2025</option>
                <option value="vsat">Chuẩn V-SAT</option>
                <option value="custom">Tùy chỉnh</option>
              </select>
            )}
          </div>
        </div>
      </div>

      {/* Content */}
      {loading ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white py-16 dark:border-slate-800 dark:bg-slate-900">
          <Loader2 className="h-8 w-8 animate-spin text-indigo-600 dark:text-indigo-400" />
          <p className="mt-3 text-sm font-medium text-slate-600 dark:text-slate-300">
            Đang tải dữ liệu thư viện...
          </p>
        </div>
      ) : loadError ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center dark:border-rose-800/60 dark:bg-rose-950/30">
          <AlertCircle className="mx-auto h-8 w-8 text-rose-600 dark:text-rose-400" />
          <p className="mt-2 text-sm font-semibold text-rose-900 dark:text-rose-200">
            {loadError}
          </p>
          <button
            type="button"
            onClick={() => void refreshLibrary()}
            className="mt-4 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700"
          >
            Thử lại
          </button>
        </div>
      ) : activeTab === 'exams' ? (
        filteredExams.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center dark:border-slate-700 dark:bg-slate-900">
            <FileJson className="h-12 w-12 text-slate-300 dark:text-slate-600" />
            <h2 className="mt-3 text-base font-bold text-slate-800 dark:text-slate-100">
              {exams.length === 0
                ? 'Thư viện đề thi đang trống'
                : 'Không tìm thấy đề thi phù hợp'}
            </h2>
            <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {exams.length === 0
                ? 'Hãy tải lên tệp PDF đề thi để AI chuyển đổi thành đề trắc nghiệm tương tác hoặc nhập tệp .json có sẵn.'
                : 'Thử thay đổi từ khóa tìm kiếm hoặc bộ lọc môn học / chuẩn đề thi.'}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2.5">
              {exams.length === 0 ? (
                <button
                  type="button"
                  onClick={onCreateNewExam}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
                >
                  <Plus className="h-4 w-4" />
                  Tạo đề thi đầu tiên
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSubjectFilter('all');
                    setStandardFilter('all');
                  }}
                  className="rounded-xl bg-slate-100 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200"
                >
                  Xóa bộ lọc
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {filteredExams.map((exam) => {
              const typeSummary = summarizeQuestionTypes(exam);
              const isConfirmingDelete = confirmDeleteExamId === exam.id;

              return (
                <article
                  key={exam.id}
                  className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-indigo-200 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-indigo-800/70"
                >
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                          STANDARD_BADGE_CLASSES[exam.examStandard]
                        }`}
                      >
                        {STANDARD_LABELS[exam.examStandard]}
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs text-slate-400 dark:text-slate-500">
                        <Calendar className="h-3.5 w-3.5" />
                        {new Date(exam.updatedAt).toLocaleDateString('vi-VN')}
                      </span>
                    </div>

                    <div>
                      <h3 className="line-clamp-2 text-base font-bold text-slate-900 dark:text-white">
                        {exam.title}
                      </h3>
                      <p className="mt-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                        {exam.subject || 'Tổng hợp'}
                        {exam.gradeLevel ? ` • ${exam.gradeLevel}` : ''}
                        {exam.sourceFileName ? ` • ${exam.sourceFileName}` : ''}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                        <FileText className="h-3.5 w-3.5 text-indigo-500" />
                        {exam.questions.length} câu hỏi
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                        <Clock className="h-3.5 w-3.5 text-sky-500" />
                        {exam.durationMinutes} phút
                      </span>
                      {typeSummary.map((item) => (
                        <span
                          key={item}
                          className="rounded-lg bg-indigo-50/70 px-2 py-1 text-[11px] font-medium text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300"
                        >
                          {item}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Card Actions */}
                  <div className="mt-5 border-t border-slate-100 pt-4 dark:border-slate-800">
                    {isConfirmingDelete ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-rose-50 px-3 py-2 dark:bg-rose-950/40">
                        <span className="text-xs font-semibold text-rose-800 dark:text-rose-200">
                          Xác nhận xóa đề thi này?
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteExamId(null)}
                            className="rounded-lg px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-800"
                          >
                            Hủy
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleConfirmDeleteExam(exam.id)}
                            className="rounded-lg bg-rose-600 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-700"
                          >
                            Xóa vĩnh viễn
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onStartExam(exam)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700"
                        >
                          <Play className="h-3.5 w-3.5" />
                          Làm bài
                        </button>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onEditExam(exam)}
                            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                            title="Chỉnh sửa đề thi"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            Chỉnh sửa
                          </button>
                          <button
                            type="button"
                            onClick={() => handleExportExam(exam)}
                            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                            title="Xuất tệp JSON"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Xuất JSON
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteExamId(exam.id)}
                            className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50/60 px-2.5 py-2 text-xs font-medium text-rose-700 transition hover:bg-rose-100 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300 dark:hover:bg-rose-950/60"
                            title="Xóa đề thi"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Xóa
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : filteredReports.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center dark:border-slate-700 dark:bg-slate-900">
          <History className="h-12 w-12 text-slate-300 dark:text-slate-600" />
          <h2 className="mt-3 text-base font-bold text-slate-800 dark:text-slate-100">
            {reports.length === 0
              ? 'Chưa có lịch sử làm bài'
              : 'Không có kết quả nào khớp bộ lọc'}
          </h2>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            {reports.length === 0
              ? 'Hoàn thành một bài thi trong phòng thi để hệ thống lưu lại bảng điểm BGD & V-SAT tại đây.'
              : 'Thử xóa từ khóa tìm kiếm hoặc chọn môn học khác.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredReports.map((report) => {
            const hasOriginalExam = examById.has(report.examId);
            const isConfirmingDelete = confirmDeleteReportId === report.id;

            return (
              <article
                key={report.id}
                className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:flex-row lg:items-center lg:justify-between"
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 font-semibold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                      <Award className="h-3.5 w-3.5" />
                      {report.subject || 'Tổng hợp'}
                    </span>
                    <span>•</span>
                    <span>
                      {new Date(report.gradedAt).toLocaleString('vi-VN', {
                        hour: '2-digit',
                        minute: '2-digit',
                        day: '2-digit',
                        month: '2-digit',
                        year: 'numeric',
                      })}
                    </span>
                    <span>•</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" />
                      {formatDurationShort(report.timeSpentSeconds)}
                    </span>
                    {!hasOriginalExam && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                        Đề gốc đã bị xóa
                      </span>
                    )}
                  </div>
                  <h3 className="truncate text-base font-bold text-slate-900 dark:text-white">
                    {report.examTitle}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Điểm thô: {report.rawScore}/{report.maxRawScore} • Chính xác:{' '}
                    <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                      {report.accuracyPercent.toFixed(1)}%
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 lg:justify-end">
                  {/* Dual Scale Scores */}
                  <div className="flex items-center gap-3">
                    <div className="rounded-xl border border-indigo-100 bg-indigo-50/70 px-3.5 py-2 text-center dark:border-indigo-900/50 dark:bg-indigo-950/30">
                      <div className="text-[10px] font-semibold uppercase text-indigo-600 dark:text-indigo-300">
                        BGD / 10
                      </div>
                      <div className="text-lg font-extrabold text-indigo-700 dark:text-indigo-300">
                        {report.moetScore10.toFixed(2)}
                      </div>
                    </div>

                    <div className="rounded-xl border border-violet-100 bg-violet-50/70 px-3.5 py-2 text-center dark:border-violet-900/50 dark:bg-violet-950/30">
                      <div className="text-[10px] font-semibold uppercase text-violet-600 dark:text-violet-300">
                        V-SAT / 150
                      </div>
                      <div className="text-lg font-extrabold text-violet-700 dark:text-violet-300">
                        {Math.round(report.vsatScore150 * 10) / 10}
                      </div>
                    </div>
                  </div>

                  {/* Actions */}
                  {isConfirmingDelete ? (
                    <div className="flex items-center gap-2 rounded-xl bg-rose-50 px-3 py-2 dark:bg-rose-950/40">
                      <span className="text-xs font-semibold text-rose-800 dark:text-rose-200">
                        Xóa lịch sử?
                      </span>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteReportId(null)}
                        className="rounded-lg px-2 py-1 text-xs font-medium text-slate-600 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        Hủy
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleConfirmDeleteReport(report.id)}
                        className="rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-700"
                      >
                        Xóa
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleOpenReport(report)}
                        disabled={!hasOriginalExam}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Xem chi tiết
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteReportId(report.id)}
                        className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50/60 px-2.5 py-2 text-xs font-medium text-rose-700 transition hover:bg-rose-100 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300 dark:hover:bg-rose-950/60"
                        title="Xóa bản ghi này"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default ExamLibrary;
