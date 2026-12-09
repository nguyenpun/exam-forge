import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  AlertCircle,
} from 'lucide-react';
import type { GeminiModelId } from '../types/exam';
import {
  clearGeminiApiKey,
  getGeminiApiKey,
  getSelectedGeminiModel,
  setGeminiApiKey,
  setSelectedGeminiModel,
} from '../services/storage';
import { validateGeminiApiKey } from '../services/geminiParser';

export interface ApiKeyModalProps {
  isOpen?: boolean;
  onClose: () => void;
  onSaved?: (apiKey: string, model: GeminiModelId) => void;
}

const MODEL_OPTIONS: Array<{
  id: GeminiModelId;
  title: string;
  badge?: string;
  description: string;
}> = [
  {
    id: 'gemini-2.5-flash',
    title: 'Gemini 2.5 Flash',
    badge: 'Khuyên dùng',
    description:
      'Tốc độ nhanh, tối ưu chi phí, phù hợp chuyển đổi hầu hết đề PDF và chấm tự luận.',
  },
  {
    id: 'gemini-2.5-pro',
    title: 'Gemini 2.5 Pro',
    description:
      'Suy luận sâu cho đề Toán/Vật Lý/Hóa học phức tạp, công thức dày đặc hoặc ngữ liệu dài.',
  },
];

export function ApiKeyModal({
  isOpen = true,
  onClose,
  onSaved,
}: ApiKeyModalProps) {
  const [apiKey, setApiKey] = useState('');
  const [selectedModel, setSelectedModel] =
    useState<GeminiModelId>('gemini-2.5-flash');
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    valid: boolean;
    message: string;
  } | null>(null);
  const [hasSavedKey, setHasSavedKey] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const savedKey = getGeminiApiKey();
    setApiKey(savedKey);
    setHasSavedKey(savedKey.trim().length > 0);
    setSelectedModel(getSelectedGeminiModel());
    setTestResult(null);
    setShowKey(false);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleTestConnection = async () => {
    const trimmed = apiKey.trim();
    if (!trimmed) {
      setTestResult({
        valid: false,
        message: 'Vui lòng nhập Gemini API key trước khi kiểm tra.',
      });
      return;
    }

    setTesting(true);
    setTestResult(null);
    try {
      const result = await validateGeminiApiKey(trimmed, selectedModel);
      setTestResult(result);
    } catch (err) {
      setTestResult({
        valid: false,
        message:
          err instanceof Error
            ? err.message
            : 'Không thể kiểm tra kết nối Gemini API.',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = () => {
    const trimmed = apiKey.trim();
    if (trimmed) {
      setGeminiApiKey(trimmed);
    } else {
      clearGeminiApiKey();
    }
    setSelectedGeminiModel(selectedModel);
    onSaved?.(trimmed, selectedModel);
    onClose();
  };

  const handleClear = () => {
    clearGeminiApiKey();
    setApiKey('');
    setHasSavedKey(false);
    setTestResult({
      valid: true,
      message: 'Đã xóa API key khỏi trình duyệt.',
    });
    onSaved?.('', selectedModel);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="api-key-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="api-key-modal-title"
                className="text-base font-bold text-slate-900 dark:text-white"
              >
                Cấu hình Gemini API Key
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Dùng để phân tích đề thi PDF và chấm điểm bài tự luận
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            aria-label="Đóng hộp thoại"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-5 px-6 py-5">
          {/* API Key Input */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label
                htmlFor="gemini-api-key-input"
                className="text-sm font-semibold text-slate-700 dark:text-slate-200"
              >
                Gemini API Key
              </label>
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
              >
                Lấy API key tại Google AI Studio
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <div className="relative flex items-center">
              <input
                id="gemini-api-key-input"
                type={showKey ? 'text' : 'password'}
                value={apiKey}
                onChange={(e) => {
                  setApiKey(e.target.value);
                  setTestResult(null);
                }}
                placeholder="Nhập khóa dạng AIza..."
                autoComplete="off"
                spellCheck={false}
                className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-3.5 pr-11 font-mono text-sm text-slate-900 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-indigo-400"
              />
              <button
                type="button"
                onClick={() => setShowKey((prev) => !prev)}
                className="absolute right-2.5 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                title={showKey ? 'Ẩn API key' : 'Hiện API key'}
                aria-label={showKey ? 'Ẩn API key' : 'Hiện API key'}
              >
                {showKey ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          {/* Model Selection */}
          <div>
            <span className="mb-2 block text-sm font-semibold text-slate-700 dark:text-slate-200">
              Chọn mô hình AI
            </span>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {MODEL_OPTIONS.map((option) => {
                const active = selectedModel === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => {
                      setSelectedModel(option.id);
                      setTestResult(null);
                    }}
                    className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition ${
                      active
                        ? 'border-indigo-500 bg-indigo-50/70 ring-2 ring-indigo-500/20 dark:border-indigo-400 dark:bg-indigo-950/40'
                        : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/60 dark:hover:border-slate-600'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white">
                        <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
                        {option.title}
                      </span>
                      {option.badge && (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                          {option.badge}
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                      {option.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Test Connection */}
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={testing || !apiKey.trim()}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              {testing ? (
                <Loader2 className="h-4 w-4 animate-spin text-indigo-500" />
              ) : (
                <Sparkles className="h-4 w-4 text-indigo-500" />
              )}
              {testing ? 'Đang kiểm tra kết nối...' : 'Kiểm tra kết nối'}
            </button>

            {testResult && (
              <div
                className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs ${
                  testResult.valid
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                    : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300'
                }`}
              >
                {testResult.valid ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                ) : (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                )}
                <span className="leading-relaxed">{testResult.message}</span>
              </div>
            )}
          </div>

          {/* Privacy Notice */}
          <div className="flex items-start gap-2.5 rounded-xl border border-indigo-100 bg-indigo-50/60 px-3.5 py-3 text-xs text-indigo-900 dark:border-indigo-900/50 dark:bg-indigo-950/30 dark:text-indigo-200">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
            <p className="leading-relaxed">
              API key được lưu cục bộ trên trình duyệt của bạn, không gửi qua
              máy chủ trung gian. Yêu cầu AI được gửi trực tiếp từ trình duyệt
              tới Google Gemini API.
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-900/80">
          <div>
            {(hasSavedKey || apiKey.trim().length > 0) && (
              <button
                type="button"
                onClick={handleClear}
                className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Xóa API key
              </button>
            )}
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Hủy
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
            >
              Lưu cấu hình
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default ApiKeyModal;
