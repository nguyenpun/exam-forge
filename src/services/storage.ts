import {
  AI_PROVIDER_PRESETS,
  type AIProviderConfig,
  type AIProviderId,
  type AIProviderProfilesMap,
  type PdfIngestionMode,
  type StoredAIProviderSettings,
} from '../types/aiProvider';
import type {
  ActiveExamSession,
  ExamExportEnvelope,
  ExamSchema,
  ExamSection,
  FontSizeOption,
  GeminiModelId,
  GradingReport,
  PassageGroup,
  Question,
  ScoringConfig,
  ThemeMode,
  UiPreferences,
} from '../types/exam';

export const DB_NAME = 'pdf_cbt_exam_db';
export const DB_VERSION = 1;
export const EXAMS_STORE = 'exams';
export const REPORTS_STORE = 'reports';

export const STORAGE_KEYS = {
  geminiApiKey: 'pdf_cbt_gemini_api_key',
  geminiModel: 'pdf_cbt_gemini_model',
  aiProviderSettings: 'pdf_cbt_ai_provider_settings',
  activeSession: 'pdf_cbt_active_exam_session',
  uiPreferences: 'pdf_cbt_ui_preferences',
} as const;

const DEFAULT_UI_PREFERENCES: UiPreferences = {
  theme: 'light',
  fontSize: 'M',
};

const DEFAULT_GEMINI_MODEL: GeminiModelId = 'gemini-2.5-flash';

// ---------------------------------------------------------------------------
// IndexedDB Core
// ---------------------------------------------------------------------------

let dbPromise: Promise<IDBDatabase> | null = null;

function ensureIndexedDb(): IDBFactory {
  if (typeof indexedDB === 'undefined') {
    throw new Error('IndexedDB is not available in the current environment.');
  }
  return indexedDB;
}

export function openExamDatabase(): Promise<IDBDatabase> {
  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    let factory: IDBFactory;
    try {
      factory = ensureIndexedDb();
    } catch (err) {
      dbPromise = null;
      reject(err);
      return;
    }

    const request = factory.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(EXAMS_STORE)) {
        const examStore = db.createObjectStore(EXAMS_STORE, { keyPath: 'id' });
        examStore.createIndex('updatedAt', 'updatedAt', { unique: false });
        examStore.createIndex('subject', 'subject', { unique: false });
      }

      if (!db.objectStoreNames.contains(REPORTS_STORE)) {
        const reportStore = db.createObjectStore(REPORTS_STORE, {
          keyPath: 'id',
        });
        reportStore.createIndex('examId', 'examId', { unique: false });
        reportStore.createIndex('gradedAt', 'gradedAt', { unique: false });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(
        request.error ??
          new Error('Failed to open IndexedDB database pdf_cbt_exam_db.'),
      );
    };

    request.onblocked = () => {
      dbPromise = null;
      reject(
        new Error('IndexedDB upgrade blocked by another open connection.'),
      );
    };
  });

  return dbPromise;
}

function runTransaction<T>(
  storeName: string,
  mode: IDBTransactionMode,
  executor: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openExamDatabase().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const request = executor(store);

        let resultValue: T;

        request.onsuccess = () => {
          resultValue = request.result;
        };

        request.onerror = () => {
          reject(
            request.error ??
              new Error(`IndexedDB request failed in store "${storeName}".`),
          );
        };

        tx.oncomplete = () => {
          resolve(resultValue);
        };

        tx.onerror = () => {
          reject(
            tx.error ??
              new Error(`IndexedDB transaction failed in store "${storeName}".`),
          );
        };

        tx.onabort = () => {
          reject(
            tx.error ??
              new Error(
                `IndexedDB transaction aborted in store "${storeName}".`,
              ),
          );
        };
      }),
  );
}

// ---------------------------------------------------------------------------
// Exam CRUD (IndexedDB)
// ---------------------------------------------------------------------------

export async function saveExam(exam: ExamSchema): Promise<ExamSchema> {
  const now = new Date().toISOString();
  const normalized: ExamSchema = {
    ...exam,
    createdAt: exam.createdAt || now,
    updatedAt: now,
  };
  await runTransaction(EXAMS_STORE, 'readwrite', (store) =>
    store.put(normalized),
  );
  return normalized;
}

export async function listExams(): Promise<ExamSchema[]> {
  const items = await runTransaction<ExamSchema[]>(
    EXAMS_STORE,
    'readonly',
    (store) => store.getAll(),
  );
  return [...items].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function loadExam(examId: string): Promise<ExamSchema | null> {
  if (!examId) return null;
  const item = await runTransaction<ExamSchema | undefined>(
    EXAMS_STORE,
    'readonly',
    (store) => store.get(examId),
  );
  return item ?? null;
}

export async function deleteExam(examId: string): Promise<void> {
  if (!examId) return;
  await runTransaction(EXAMS_STORE, 'readwrite', (store) =>
    store.delete(examId),
  );
}

// ---------------------------------------------------------------------------
// GradingReport CRUD (IndexedDB)
// ---------------------------------------------------------------------------

export async function saveGradingReport(
  report: GradingReport,
): Promise<GradingReport> {
  await runTransaction(REPORTS_STORE, 'readwrite', (store) =>
    store.put(report),
  );
  return report;
}

export async function listGradingReports(
  examId?: string,
): Promise<GradingReport[]> {
  const items = await runTransaction<GradingReport[]>(
    REPORTS_STORE,
    'readonly',
    (store) => {
      if (examId) {
        const index = store.index('examId');
        return index.getAll(examId);
      }
      return store.getAll();
    },
  );
  return [...items].sort((a, b) => b.gradedAt.localeCompare(a.gradedAt));
}

export async function loadGradingReport(
  reportId: string,
): Promise<GradingReport | null> {
  if (!reportId) return null;
  const item = await runTransaction<GradingReport | undefined>(
    REPORTS_STORE,
    'readonly',
    (store) => store.get(reportId),
  );
  return item ?? null;
}

export async function deleteGradingReport(reportId: string): Promise<void> {
  if (!reportId) return;
  await runTransaction(REPORTS_STORE, 'readwrite', (store) =>
    store.delete(reportId),
  );
}

// ---------------------------------------------------------------------------
// JSON Export / Import & Validation
// ---------------------------------------------------------------------------

export type ExamValidationResult =
  | { valid: true; exam: ExamSchema }
  | { valid: false; errors: string[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function validateSection(section: unknown, index: number, errors: string[]): void {
  if (!isRecord(section)) {
    errors.push(`sections[${index}] must be an object.`);
    return;
  }
  if (!isNonEmptyString(section.id)) {
    errors.push(`sections[${index}].id must be a non-empty string.`);
  }
  if (!isNonEmptyString(section.title)) {
    errors.push(`sections[${index}].title must be a non-empty string.`);
  }
  if (!isFiniteNumber(section.order)) {
    errors.push(`sections[${index}].order must be a finite number.`);
  }
}

function validatePassageGroup(
  passage: unknown,
  index: number,
  errors: string[],
): void {
  if (!isRecord(passage)) {
    errors.push(`passageGroups[${index}] must be an object.`);
    return;
  }
  if (!isNonEmptyString(passage.id)) {
    errors.push(`passageGroups[${index}].id must be a non-empty string.`);
  }
  if (typeof passage.content !== 'string') {
    errors.push(`passageGroups[${index}].content must be a string.`);
  }
}

function validateQuestion(
  question: unknown,
  index: number,
  errors: string[],
): void {
  const prefix = `questions[${index}]`;
  if (!isRecord(question)) {
    errors.push(`${prefix} must be an object.`);
    return;
  }
  if (!isNonEmptyString(question.id)) {
    errors.push(`${prefix}.id must be a non-empty string.`);
  }
  if (!isNonEmptyString(question.sectionId)) {
    errors.push(`${prefix}.sectionId must be a non-empty string.`);
  }
  if (!isFiniteNumber(question.order)) {
    errors.push(`${prefix}.order must be a finite number.`);
  }
  if (!isNonEmptyString(question.prompt)) {
    errors.push(`${prefix}.prompt must be a non-empty string.`);
  }
  if (!isFiniteNumber(question.points) || question.points < 0) {
    errors.push(`${prefix}.points must be a non-negative finite number.`);
  }

  switch (question.type) {
    case 'mcq': {
      if (!Array.isArray(question.options) || question.options.length !== 4) {
        errors.push(`${prefix}.options must contain exactly 4 options (A-D).`);
      } else {
        question.options.forEach((opt, optIdx) => {
          if (
            !isRecord(opt) ||
            !['A', 'B', 'C', 'D'].includes(String(opt.key)) ||
            typeof opt.text !== 'string'
          ) {
            errors.push(
              `${prefix}.options[${optIdx}] must have key (A|B|C|D) and text.`,
            );
          }
        });
      }
      if (
        !['A', 'B', 'C', 'D'].includes(String(question.correctOption))
      ) {
        errors.push(`${prefix}.correctOption must be one of A, B, C, D.`);
      }
      break;
    }

    case 'true_false': {
      if (
        !Array.isArray(question.statements) ||
        question.statements.length !== 4
      ) {
        errors.push(
          `${prefix}.statements must contain exactly 4 sub-statements (a-d).`,
        );
      } else {
        question.statements.forEach((stmt, stmtIdx) => {
          if (
            !isRecord(stmt) ||
            !['a', 'b', 'c', 'd'].includes(String(stmt.id)) ||
            typeof stmt.text !== 'string' ||
            typeof stmt.isTrue !== 'boolean'
          ) {
            errors.push(
              `${prefix}.statements[${stmtIdx}] must have id (a|b|c|d), text, and boolean isTrue.`,
            );
          }
        });
      }
      break;
    }

    case 'short_answer_or_matching': {
      if (question.mode === 'short_answer') {
        if (typeof question.correctAnswer !== 'string') {
          errors.push(`${prefix}.correctAnswer must be a string.`);
        }
        if (!Array.isArray(question.acceptedAnswers)) {
          errors.push(`${prefix}.acceptedAnswers must be an array of strings.`);
        }
      } else if (question.mode === 'matching') {
        if (
          !Array.isArray(question.leftColumn) ||
          !Array.isArray(question.rightColumn)
        ) {
          errors.push(
            `${prefix}.leftColumn and rightColumn must be arrays of { id, label }.`,
          );
        }
        if (!isRecord(question.correctPairs)) {
          errors.push(`${prefix}.correctPairs must be a mapping object.`);
        }
      } else {
        errors.push(
          `${prefix}.mode must be 'short_answer' or 'matching'.`,
        );
      }
      break;
    }

    case 'essay': {
      if (typeof question.rubric !== 'string') {
        errors.push(`${prefix}.rubric must be a string.`);
      }
      break;
    }

    default: {
      errors.push(`${prefix}.type is invalid or unsupported.`);
    }
  }
}

function validateScoringConfig(config: unknown, errors: string[]): void {
  if (!isRecord(config)) {
    errors.push('scoringConfig must be an object.');
    return;
  }
  if (config.primaryScale !== 'moet_10' && config.primaryScale !== 'vsat_150') {
    errors.push("scoringConfig.primaryScale must be 'moet_10' or 'vsat_150'.");
  }
  if (!isFiniteNumber(config.moetScaleMax) || config.moetScaleMax <= 0) {
    errors.push('scoringConfig.moetScaleMax must be a positive number.');
  }
  if (!isFiniteNumber(config.vsatScaleMax) || config.vsatScaleMax <= 0) {
    errors.push('scoringConfig.vsatScaleMax must be a positive number.');
  }
  if (!Array.isArray(config.sectionWeights)) {
    errors.push('scoringConfig.sectionWeights must be an array.');
  }
}

export function validateExamSchema(candidate: unknown): ExamValidationResult {
  const errors: string[] = [];

  if (!isRecord(candidate)) {
    return { valid: false, errors: ['Exam payload must be a JSON object.'] };
  }

  if (!isNonEmptyString(candidate.id)) {
    errors.push('id must be a non-empty string.');
  }
  if (!isNonEmptyString(candidate.title)) {
    errors.push('title must be a non-empty string.');
  }
  if (typeof candidate.subject !== 'string') {
    errors.push('subject must be a string.');
  }
  if (typeof candidate.gradeLevel !== 'string') {
    errors.push('gradeLevel must be a string.');
  }
  if (
    candidate.examStandard !== 'moet_2025' &&
    candidate.examStandard !== 'vsat' &&
    candidate.examStandard !== 'custom'
  ) {
    errors.push("examStandard must be 'moet_2025', 'vsat', or 'custom'.");
  }
  if (!isFiniteNumber(candidate.durationMinutes) || candidate.durationMinutes <= 0) {
    errors.push('durationMinutes must be a positive number.');
  }
  if (!isFiniteNumber(candidate.totalPoints) || candidate.totalPoints <= 0) {
    errors.push('totalPoints must be a positive number.');
  }

  if (!Array.isArray(candidate.sections)) {
    errors.push('sections must be an array.');
  } else {
    candidate.sections.forEach((s, i) => validateSection(s, i, errors));
  }

  if (!Array.isArray(candidate.passageGroups)) {
    errors.push('passageGroups must be an array.');
  } else {
    candidate.passageGroups.forEach((p, i) => validatePassageGroup(p, i, errors));
  }

  if (!Array.isArray(candidate.questions) || candidate.questions.length === 0) {
    errors.push('questions must be a non-empty array.');
  } else {
    candidate.questions.forEach((q, i) => validateQuestion(q, i, errors));
  }

  validateScoringConfig(candidate.scoringConfig, errors);

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const now = new Date().toISOString();
  const exam: ExamSchema = {
    ...(candidate as unknown as ExamSchema),
    createdAt: isNonEmptyString(candidate.createdAt) ? candidate.createdAt : now,
    updatedAt: isNonEmptyString(candidate.updatedAt) ? candidate.updatedAt : now,
    sections: candidate.sections as ExamSection[],
    passageGroups: candidate.passageGroups as PassageGroup[],
    questions: candidate.questions as Question[],
    scoringConfig: candidate.scoringConfig as ScoringConfig,
  };

  return { valid: true, exam };
}

export function exportExamToJson(exam: ExamSchema): string {
  const envelope: ExamExportEnvelope = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    exam,
  };
  return JSON.stringify(envelope, null, 2);
}

export function importExamFromJson(rawJson: string): ExamValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Invalid JSON syntax.';
    return { valid: false, errors: [`JSON parse error: ${message}`] };
  }

  const candidate =
    isRecord(parsed) && 'schemaVersion' in parsed && 'exam' in parsed
      ? parsed.exam
      : parsed;

  return validateExamSchema(candidate);
}

// ---------------------------------------------------------------------------
// localStorage Helpers
// ---------------------------------------------------------------------------

function getStorage(): Storage | null {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return null;
  }
  return window.localStorage;
}

export function getGeminiApiKey(): string {
  const storage = getStorage();
  if (!storage) return '';
  const direct = storage.getItem(STORAGE_KEYS.geminiApiKey);
  if (direct !== null && direct.trim().length > 0) {
    return direct;
  }
  // Fallback: if user configured Google Gemini via multi-provider settings
  const rawSettings = storage.getItem(STORAGE_KEYS.aiProviderSettings);
  if (rawSettings) {
    try {
      const parsed = JSON.parse(rawSettings) as unknown;
      if (isRecord(parsed) && isRecord(parsed.profiles) && isRecord(parsed.profiles.google_gemini)) {
        const key = parsed.profiles.google_gemini.apiKey;
        if (typeof key === 'string') return key.trim();
      }
    } catch {
      // ignore malformed JSON
    }
  }
  return direct ?? '';
}

export function setGeminiApiKey(apiKey: string): void {
  const storage = getStorage();
  if (!storage) return;
  const trimmed = apiKey.trim();
  if (!trimmed) {
    storage.removeItem(STORAGE_KEYS.geminiApiKey);
  } else {
    storage.setItem(STORAGE_KEYS.geminiApiKey, trimmed);
  }
  // Keep multi-provider Google Gemini profile in sync
  if (storage.getItem(STORAGE_KEYS.aiProviderSettings)) {
    const settings = getAIProviderSettings();
    settings.profiles.google_gemini = {
      ...settings.profiles.google_gemini,
      apiKey: trimmed,
    };
    storage.setItem(STORAGE_KEYS.aiProviderSettings, JSON.stringify(settings));
  }
}

export function clearGeminiApiKey(): void {
  const storage = getStorage();
  if (!storage) return;
  storage.removeItem(STORAGE_KEYS.geminiApiKey);
  if (storage.getItem(STORAGE_KEYS.aiProviderSettings)) {
    const settings = getAIProviderSettings();
    settings.profiles.google_gemini = {
      ...settings.profiles.google_gemini,
      apiKey: '',
    };
    storage.setItem(STORAGE_KEYS.aiProviderSettings, JSON.stringify(settings));
  }
}

export function getSelectedGeminiModel(): GeminiModelId {
  const storage = getStorage();
  if (!storage) return DEFAULT_GEMINI_MODEL;
  const raw = storage.getItem(STORAGE_KEYS.geminiModel);
  if (raw && raw.trim().length > 0) {
    return raw.trim();
  }
  return DEFAULT_GEMINI_MODEL;
}

export function setSelectedGeminiModel(model: GeminiModelId): void {
  const storage = getStorage();
  if (!storage) return;
  const trimmed = model.trim() || DEFAULT_GEMINI_MODEL;
  storage.setItem(STORAGE_KEYS.geminiModel, trimmed);
  if (storage.getItem(STORAGE_KEYS.aiProviderSettings)) {
    const settings = getAIProviderSettings();
    settings.profiles.google_gemini = {
      ...settings.profiles.google_gemini,
      model: trimmed,
    };
    storage.setItem(STORAGE_KEYS.aiProviderSettings, JSON.stringify(settings));
  }
}

// ---------------------------------------------------------------------------
// Multi-Provider AI Settings (localStorage)
// ---------------------------------------------------------------------------

const VALID_PROVIDER_IDS: readonly AIProviderId[] = [
  'google_gemini',
  'openai',
  'anthropic',
  'openrouter',
  'custom_openai_compatible',
];

function isAIProviderId(value: unknown): value is AIProviderId {
  return (
    typeof value === 'string' &&
    (VALID_PROVIDER_IDS as readonly string[]).includes(value)
  );
}

function isPdfIngestionMode(value: unknown): value is PdfIngestionMode {
  return value === 'auto' || value === 'vision' || value === 'text';
}

export function getDefaultAIProviderConfig(
  provider: AIProviderId,
): AIProviderConfig {
  const preset = AI_PROVIDER_PRESETS[provider];
  return {
    provider,
    apiKey: '',
    model: preset.defaultModel,
    ...(preset.defaultBaseUrl ? { baseUrl: preset.defaultBaseUrl } : {}),
    pdfIngestionMode: 'auto',
  };
}

export function getDefaultAIProviderSettings(): StoredAIProviderSettings {
  const profiles: AIProviderProfilesMap = {
    google_gemini: getDefaultAIProviderConfig('google_gemini'),
    openai: getDefaultAIProviderConfig('openai'),
    anthropic: getDefaultAIProviderConfig('anthropic'),
    openrouter: getDefaultAIProviderConfig('openrouter'),
    custom_openai_compatible: getDefaultAIProviderConfig(
      'custom_openai_compatible',
    ),
  };
  return {
    activeProvider: 'google_gemini',
    profiles,
  };
}

function normalizeProviderConfig(
  provider: AIProviderId,
  raw: unknown,
): AIProviderConfig {
  const fallback = getDefaultAIProviderConfig(provider);
  if (!isRecord(raw)) return fallback;

  const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : fallback.apiKey;
  const model =
    typeof raw.model === 'string' && raw.model.trim().length > 0
      ? raw.model.trim()
      : fallback.model;
  const baseUrl =
    typeof raw.baseUrl === 'string' && raw.baseUrl.trim().length > 0
      ? raw.baseUrl.trim()
      : fallback.baseUrl;
  const pdfIngestionMode = isPdfIngestionMode(raw.pdfIngestionMode)
    ? raw.pdfIngestionMode
    : fallback.pdfIngestionMode;

  let customHeaders: Record<string, string> | undefined;
  if (isRecord(raw.customHeaders)) {
    const entries = Object.entries(raw.customHeaders).filter(
      ([k, v]) => k.trim().length > 0 && typeof v === 'string',
    ) as [string, string][];
    if (entries.length > 0) {
      customHeaders = Object.fromEntries(entries);
    }
  }

  return {
    provider,
    apiKey,
    model,
    ...(baseUrl ? { baseUrl } : {}),
    ...(customHeaders ? { customHeaders } : {}),
    pdfIngestionMode,
  };
}

export function getAIProviderSettings(): StoredAIProviderSettings {
  const defaults = getDefaultAIProviderSettings();
  const storage = getStorage();
  if (!storage) return defaults;

  const legacyKey = (storage.getItem(STORAGE_KEYS.geminiApiKey) ?? '').trim();
  const legacyModel = (storage.getItem(STORAGE_KEYS.geminiModel) ?? '').trim();

  const raw = storage.getItem(STORAGE_KEYS.aiProviderSettings);
  if (!raw) {
    if (legacyKey) {
      defaults.profiles.google_gemini.apiKey = legacyKey;
    }
    if (legacyModel) {
      defaults.profiles.google_gemini.model = legacyModel;
    }
    return defaults;
  }

  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) return defaults;

    const activeProvider = isAIProviderId(parsed.activeProvider)
      ? parsed.activeProvider
      : defaults.activeProvider;

    const rawProfiles = isRecord(parsed.profiles) ? parsed.profiles : {};
    const profiles: AIProviderProfilesMap = {
      google_gemini: normalizeProviderConfig(
        'google_gemini',
        rawProfiles.google_gemini,
      ),
      openai: normalizeProviderConfig('openai', rawProfiles.openai),
      anthropic: normalizeProviderConfig('anthropic', rawProfiles.anthropic),
      openrouter: normalizeProviderConfig('openrouter', rawProfiles.openrouter),
      custom_openai_compatible: normalizeProviderConfig(
        'custom_openai_compatible',
        rawProfiles.custom_openai_compatible,
      ),
    };

    // Backward-compatible migration if legacy Gemini key/model exists and profile key is empty
    if (!profiles.google_gemini.apiKey && legacyKey) {
      profiles.google_gemini.apiKey = legacyKey;
    }
    if (
      profiles.google_gemini.model ===
        AI_PROVIDER_PRESETS.google_gemini.defaultModel &&
      legacyModel
    ) {
      profiles.google_gemini.model = legacyModel;
    }

    return { activeProvider, profiles };
  } catch {
    return defaults;
  }
}

export function saveAIProviderSettings(
  settings: StoredAIProviderSettings,
): StoredAIProviderSettings {
  const defaults = getDefaultAIProviderSettings();
  const normalized: StoredAIProviderSettings = {
    activeProvider: isAIProviderId(settings.activeProvider)
      ? settings.activeProvider
      : defaults.activeProvider,
    profiles: {
      google_gemini: normalizeProviderConfig(
        'google_gemini',
        settings.profiles?.google_gemini,
      ),
      openai: normalizeProviderConfig('openai', settings.profiles?.openai),
      anthropic: normalizeProviderConfig(
        'anthropic',
        settings.profiles?.anthropic,
      ),
      openrouter: normalizeProviderConfig(
        'openrouter',
        settings.profiles?.openrouter,
      ),
      custom_openai_compatible: normalizeProviderConfig(
        'custom_openai_compatible',
        settings.profiles?.custom_openai_compatible,
      ),
    },
  };

  const storage = getStorage();
  if (!storage) return normalized;

  storage.setItem(STORAGE_KEYS.aiProviderSettings, JSON.stringify(normalized));

  // Keep legacy Gemini keys synchronized for backward compatibility
  const geminiKey = normalized.profiles.google_gemini.apiKey.trim();
  if (geminiKey) {
    storage.setItem(STORAGE_KEYS.geminiApiKey, geminiKey);
  } else {
    storage.removeItem(STORAGE_KEYS.geminiApiKey);
  }
  storage.setItem(
    STORAGE_KEYS.geminiModel,
    normalized.profiles.google_gemini.model,
  );

  return normalized;
}

export function getActiveAIProviderConfig(): AIProviderConfig {
  const settings = getAIProviderSettings();
  return settings.profiles[settings.activeProvider];
}

export function saveActiveAIProviderConfig(
  config: AIProviderConfig,
): StoredAIProviderSettings {
  const settings = getAIProviderSettings();
  const normalized = normalizeProviderConfig(config.provider, config);
  return saveAIProviderSettings({
    activeProvider: config.provider,
    profiles: {
      ...settings.profiles,
      [config.provider]: normalized,
    },
  });
}

export function getProviderConfig(provider: AIProviderId): AIProviderConfig {
  const settings = getAIProviderSettings();
  return settings.profiles[provider];
}

export function saveProviderConfig(
  config: AIProviderConfig,
): StoredAIProviderSettings {
  const settings = getAIProviderSettings();
  const normalized = normalizeProviderConfig(config.provider, config);
  return saveAIProviderSettings({
    ...settings,
    profiles: {
      ...settings.profiles,
      [config.provider]: normalized,
    },
  });
}

export function getActiveExamSession(): ActiveExamSession | null {
  const storage = getStorage();
  if (!storage) return null;
  const raw = storage.getItem(STORAGE_KEYS.activeSession);
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as unknown;
    if (
      !isRecord(parsed) ||
      !isNonEmptyString(parsed.examId) ||
      !isRecord(parsed.answers) ||
      !Array.isArray(parsed.flaggedIds) ||
      !isFiniteNumber(parsed.elapsedSeconds) ||
      !isFiniteNumber(parsed.remainingSeconds)
    ) {
      return null;
    }
    return parsed as unknown as ActiveExamSession;
  } catch {
    return null;
  }
}

export function saveActiveExamSession(session: ActiveExamSession): void {
  const storage = getStorage();
  if (!storage) return;
  const snapshot: ActiveExamSession = {
    ...session,
    lastSavedAt: new Date().toISOString(),
  };
  storage.setItem(STORAGE_KEYS.activeSession, JSON.stringify(snapshot));
}

export function clearActiveExamSession(): void {
  const storage = getStorage();
  if (!storage) return;
  storage.removeItem(STORAGE_KEYS.activeSession);
}

export function getUiPreferences(): UiPreferences {
  const storage = getStorage();
  if (!storage) return { ...DEFAULT_UI_PREFERENCES };
  const raw = storage.getItem(STORAGE_KEYS.uiPreferences);
  if (!raw) return { ...DEFAULT_UI_PREFERENCES };

  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) return { ...DEFAULT_UI_PREFERENCES };
    const theme: ThemeMode =
      parsed.theme === 'dark' || parsed.theme === 'light'
        ? parsed.theme
        : DEFAULT_UI_PREFERENCES.theme;
    const fontSize: FontSizeOption =
      parsed.fontSize === 'S' ||
      parsed.fontSize === 'M' ||
      parsed.fontSize === 'L'
        ? parsed.fontSize
        : DEFAULT_UI_PREFERENCES.fontSize;
    return { theme, fontSize };
  } catch {
    return { ...DEFAULT_UI_PREFERENCES };
  }
}

export function saveUiPreferences(prefs: UiPreferences): void {
  const storage = getStorage();
  if (!storage) return;
  storage.setItem(STORAGE_KEYS.uiPreferences, JSON.stringify(prefs));
}

export function getThemePreference(): ThemeMode {
  return getUiPreferences().theme;
}

export function setThemePreference(theme: ThemeMode): UiPreferences {
  const next: UiPreferences = { ...getUiPreferences(), theme };
  saveUiPreferences(next);
  return next;
}

export function getFontSizePreference(): FontSizeOption {
  return getUiPreferences().fontSize;
}

export function setFontSizePreference(fontSize: FontSizeOption): UiPreferences {
  const next: UiPreferences = { ...getUiPreferences(), fontSize };
  saveUiPreferences(next);
  return next;
}
