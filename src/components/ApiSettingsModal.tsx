import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  AI_PROVIDER_PRESETS,
  GEMINI_VERTEX_EXPRESS_PRESETS,
  detectGeminiKeyMode,
  type AIProviderConfig,
  type AIProviderId,
  type ConnectionTestResult,
  type PdfIngestionMode,
  type StoredAIProviderSettings,
} from '../types/aiProvider';
import {
  getAIProviderSettings,
  saveAIProviderSettings,
} from '../services/storage';
import {
  fetchAvailableModels,
  testProviderConnection,
} from '../services/aiGateway';

export interface ApiSettingsModalProps {
  isOpen?: boolean;
  onClose: () => void;
  onSaved?: (config: AIProviderConfig) => void;
}

const PROVIDER_TABS: Array<{ id: AIProviderId; shortLabel: string }> = [
  { id: 'google_gemini', shortLabel: 'Google Gemini' },
  { id: 'openai', shortLabel: 'OpenAI' },
  { id: 'anthropic', shortLabel: 'Anthropic Claude' },
  { id: 'openrouter', shortLabel: 'OpenRouter' },
  { id: 'custom_openai_compatible', shortLabel: 'Custom / Ollama / DeepSeek' },
];

const INGESTION_MODES: Array<{
  id: PdfIngestionMode;
  label: string;
  hint: string;
}> = [
  {
    id: 'auto',
    label: 'Tự động (Khuyên dùng)',
    hint: 'Tự chọn Vision cho PDF scan/Toán hoặc Text nếu PDF nhẹ.',
  },
  {
    id: 'vision',
    label: 'Hình ảnh (Vision JPEG)',
    hint: 'Chuyển từng trang PDF thành ảnh JPEG nét cao — giữ nguyên công thức Toán/Bảng biểu.',
  },
  {
    id: 'text',
    label: 'Văn bản (Tiết kiệm token)',
    hint: 'Chỉ trích xuất chữ từ PDF — nhanh và tiết kiệm chi phí với đề thuần văn bản.',
  },
];

export function ApiSettingsModal({
  isOpen = true,
  onClose,
  onSaved,
}: ApiSettingsModalProps) {
  const [settings, setSettings] = useState<StoredAIProviderSettings>(() =>
    getAIProviderSettings(),
  );
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(
    null,
  );
  const [dynamicModels, setDynamicModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setSettings(getAIProviderSettings());
    setShowKey(false);
    setTestResult(null);
    setDynamicModels([]);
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

  const activeProvider = settings.activeProvider;
  const activeConfig = settings.profiles[activeProvider];
  const presetMeta = AI_PROVIDER_PRESETS[activeProvider];

  const geminiMode = useMemo(() => {
    if (activeProvider !== 'google_gemini') return 'unknown';
    return detectGeminiKeyMode(activeConfig.apiKey);
  }, [activeProvider, activeConfig.apiKey]);

  const modelChoices = useMemo(() => {
    const base =
      activeProvider === 'google_gemini' && geminiMode === 'vertex_express'
        ? [...GEMINI_VERTEX_EXPRESS_PRESETS]
        : [...presetMeta.models];

    const merged = Array.from(
      new Set([...dynamicModels, ...base, activeConfig.model].filter(Boolean)),
    );
    return merged;
  }, [activeConfig.model, activeProvider, dynamicModels, geminiMode, presetMeta.models]);

  if (!isOpen) return null;

  const updateActiveConfig = (patch: Partial<AIProviderConfig>) => {
    setSettings((prev) => ({
      ...prev,
      profiles: {
        ...prev.profiles,
        [prev.activeProvider]: {
          ...prev.profiles[prev.activeProvider],
          ...patch,
        },
      },
    }));
    setTestResult(null);
  };

  const handleSelectProvider = (provider: AIProviderId) => {
    setSettings((prev) => ({
      ...prev,
      activeProvider: provider,
    }));
    setTestResult(null);
    setDynamicModels([]);
    setShowKey(false);
  };

  const handleFetchModels = async () => {
    if (!activeConfig.apiKey.trim()) {
      setTestResult({
        ok: false,
        message: 'Vui lòng nhập API key trước khi tải danh sách model.',
      });
      return;
    }
    setLoadingModels(true);
    setTestResult(null);
    try {
      const models = await fetchAvailableModels(activeConfig);
      if (models.length > 0) {
        setDynamicModels(models);
        setTestResult({
          ok: true,
          message: `Đã tải ${models.length} model khả dụng từ nhà cung cấp.`,
          availableModels: models,
        });
      } else {
        setTestResult({
          ok: true,
          message:
            'Không lấy được danh sách model động; bạn có thể chọn từ gợi ý hoặc tự nhập tên model.',
        });
      }
    } catch (err) {
      setTestResult({
        ok: false,
        message:
          err instanceof Error
            ? err.message
            : 'Không thể tải danh sách model.',
      });
    } finally {
      setLoadingModels(false);
    }
  };

  const handleTestConnection = async () => {
    if (!activeConfig.apiKey.trim()) {
      setTestResult({
        ok: false,
        message: 'Vui lòng nhập API key trước khi kiểm tra kết nối.',
      });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const result = await testProviderConnection(activeConfig);
      setTestResult(result);
      if (result.availableModels && result.availableModels.length > 0) {
        setDynamicModels(result.availableModels);
      }
    } catch (err) {
      setTestResult({
        ok: false,
        message:
          err instanceof Error
            ? err.message
            : 'Không thể kiểm tra kết nối tới nhà cung cấp AI.',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleClearCurrentKey = () => {
    const nextSettings: StoredAIProviderSettings = {
      ...settings,
      profiles: {
        ...settings.profiles,
        [activeProvider]: {
          ...activeConfig,
          apiKey: '',
        },
      },
    };
    const saved = saveAIProviderSettings(nextSettings);
    setSettings(saved);
    setTestResult({
      ok: true,
      message: `Đã xóa API key của ${presetMeta.label}.`,
    });
    onSaved?.(saved.profiles[saved.activeProvider]);
  };

  const handleSave = () => {
    const saved = saveAIProviderSettings(settings);
    onSaved?.(saved.profiles[saved.activeProvider]);
    onClose();
  };

  const isOpenAICompatible =
    activeProvider === 'openai' ||
    activeProvider === 'openrouter' ||
    activeProvider === 'custom_openai_compatible';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-settings-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="ai-settings-modal-title"
                className="text-base font-bold text-slate-900 dark:text-white"
              >
                Cấu hình Cổng AI Đa Nhà Cung Cấp
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Hỗ trợ Google Gemini (Vertex Express AQ. & AI Studio AIza),
                OpenAI, Claude, OpenRouter & Endpoint tùy chỉnh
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

        {/* Provider Selector Tabs */}
        <div className="border-b border-slate-200 bg-slate-50/70 px-6 py-3 dark:border-slate-800 dark:bg-slate-900/60">
          <div className="flex flex-wrap gap-1.5">
            {PROVIDER_TABS.map((tab) => {
              const selected = activeProvider === tab.id;
              const hasKeyForTab =
                settings.profiles[tab.id].apiKey.trim().length > 0;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleSelectProvider(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                    selected
                      ? 'border-indigo-500 bg-indigo-600 text-white shadow-sm'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <span>{tab.shortLabel}</span>
                  {hasKeyForTab && (
                    <span
                      className={`h-2 w-2 rounded-full ${
                        selected ? 'bg-emerald-300' : 'bg-emerald-500'
                      }`}
                      title="Đã lưu API key"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* API Key Input */}
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="provider-api-key-input"
                className="text-sm font-semibold text-slate-700 dark:text-slate-200"
              >
                API Key ({presetMeta.label})
              </label>
              {activeProvider === 'google_gemini' && (
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Nhận diện tự động khóa <code className="font-mono">AQ.</code>{' '}
                  & <code className="font-mono">AIza</code>
                </span>
              )}
            </div>

            <div className="relative flex items-center">
              <input
                id="provider-api-key-input"
                type={showKey ? 'text' : 'password'}
                value={activeConfig.apiKey}
                onChange={(e) => updateActiveConfig({ apiKey: e.target.value })}
                placeholder={
                  activeProvider === 'google_gemini'
                    ? 'Nhập khóa AIza... (AI Studio) hoặc AQ.... (Vertex Express)'
                    : activeProvider === 'openai'
                      ? 'Nhập khóa sk-...'
                      : activeProvider === 'anthropic'
                        ? 'Nhập khóa sk-ant-...'
                        : 'Nhập API key của nhà cung cấp...'
                }
                autoComplete="off"
                spellCheck={false}
                className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-3.5 pr-11 font-mono text-sm text-slate-900 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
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

            {/* Smart Gemini Mode Detection Badge */}
            {activeProvider === 'google_gemini' &&
              activeConfig.apiKey.trim().length > 0 && (
                <div className="mt-2.5">
                  {geminiMode === 'vertex_express' ? (
                    <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                      <Sparkles className="h-4 w-4 shrink-0" />
                      <span>
                        Đã nhận diện: Google Vertex AI Express Key (
                        <code className="font-mono">AQ.</code>) — Định tuyến
                        qua <code className="font-mono">aiplatform.googleapis.com</code>
                      </span>
                    </div>
                  ) : geminiMode === 'ai_studio' ? (
                    <div className="flex items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-800 dark:border-indigo-800/60 dark:bg-indigo-950/40 dark:text-indigo-300">
                      <Sparkles className="h-4 w-4 shrink-0" />
                      <span>
                        Đã nhận diện: Google AI Studio Key (
                        <code className="font-mono">AIza</code>) — Hỗ trợ tải
                        danh sách model động
                      </span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      <span>
                        Định dạng khóa chưa xác định rõ (<code className="font-mono">AQ.</code> hoặc{' '}
                        <code className="font-mono">AIza</code>). Hệ thống sẽ
                        dùng chế độ mặc định AI Studio.
                      </span>
                    </div>
                  )}
                </div>
              )}
          </div>

          {/* Model Selection (Preset Dropdown + Custom Input) */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="provider-model-select"
                className="flex items-center gap-1.5 text-sm font-semibold text-slate-700 dark:text-slate-200"
              >
                <Cpu className="h-4 w-4 text-indigo-500" />
                Chọn Model AI
              </label>

              {(activeProvider !== 'google_gemini' ||
                geminiMode === 'ai_studio') && (
                <button
                  type="button"
                  onClick={handleFetchModels}
                  disabled={loadingModels || !activeConfig.apiKey.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${loadingModels ? 'animate-spin' : ''}`}
                  />
                  {loadingModels ? 'Đang tải...' : 'Tải danh sách model'}
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Gợi ý / Model khả dụng
                </label>
                <select
                  id="provider-model-select"
                  value={
                    modelChoices.includes(activeConfig.model)
                      ? activeConfig.model
                      : ''
                  }
                  onChange={(e) => {
                    if (e.target.value) {
                      updateActiveConfig({ model: e.target.value });
                    }
                  }}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  {modelChoices.map((modelId) => (
                    <option key={modelId} value={modelId}>
                      {modelId}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="provider-custom-model-input"
                  className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                >
                  Hoặc tự nhập mã Model tùy chỉnh
                </label>
                <input
                  id="provider-custom-model-input"
                  type="text"
                  value={activeConfig.model}
                  onChange={(e) => updateActiveConfig({ model: e.target.value })}
                  placeholder={presetMeta.defaultModel}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
            </div>
          </div>

          {/* Optional Base URL Override (Non-Gemini Providers) */}
          {activeProvider !== 'google_gemini' && (
            <div>
              <label
                htmlFor="provider-base-url-input"
                className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold text-slate-700 dark:text-slate-200"
              >
                <Globe className="h-4 w-4 text-indigo-500" />
                Base URL (Tùy chọn / Endpoint tương thích)
              </label>
              <input
                id="provider-base-url-input"
                type="url"
                value={activeConfig.baseUrl ?? presetMeta.defaultBaseUrl ?? ''}
                onChange={(e) =>
                  updateActiveConfig({ baseUrl: e.target.value })
                }
                placeholder={presetMeta.defaultBaseUrl}
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-mono text-xs text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>
          )}

          {/* PDF Ingestion Mode (OpenAI-compatible providers) */}
          {isOpenAICompatible && (
            <div>
              <span className="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-200">
                Chế độ đọc PDF (PDF Ingestion Mode)
              </span>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {INGESTION_MODES.map((mode) => {
                  const selected =
                    (activeConfig.pdfIngestionMode ?? 'auto') === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() =>
                        updateActiveConfig({ pdfIngestionMode: mode.id })
                      }
                      className={`rounded-xl border p-3 text-left transition ${
                        selected
                          ? 'border-indigo-500 bg-indigo-50/70 ring-1 ring-indigo-500/30 dark:border-indigo-400 dark:bg-indigo-950/40'
                          : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/50'
                      }`}
                    >
                      <p className="text-xs font-bold text-slate-900 dark:text-white">
                        {mode.label}
                      </p>
                      <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                        {mode.hint}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Test Connection */}
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={testing || !activeConfig.apiKey.trim()}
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
                  testResult.ok
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                    : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300'
                }`}
              >
                {testResult.ok ? (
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
              máy chủ trung gian. Mọi yêu cầu AI được gửi trực tiếp từ trình
              duyệt tới nhà cung cấp bạn đã chọn.
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-900/80">
          <div>
            {activeConfig.apiKey.trim().length > 0 && (
              <button
                type="button"
                onClick={handleClearCurrentKey}
                className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Xóa key hiện tại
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
              Lưu & Sử dụng {presetMeta.label.split(' ')[0]}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default ApiSettingsModal;
