import {
  AI_PROVIDER_PRESETS,
  GEMINI_VERTEX_EXPRESS_PRESETS,
  detectGeminiKeyMode,
  type AIProviderConfig,
  type ConnectionTestResult,
} from '../types/aiProvider';
import type {
  BaseQuestion,
  EssayQuestion,
  ExamSchema,
  ExamSection,
  ExamStandard,
  MatchingItem,
  MatchingQuestion,
  McqOption,
  McqOptionKey,
  McqQuestion,
  ParseProgressEvent,
  ParseStage,
  PassageGroup,
  Question,
  QuestionType,
  ScoringConfig,
  SectionWeight,
  ShortAnswerQuestion,
  TrueFalseQuestion,
  TrueFalseStatement,
  TrueFalseStatementId,
} from '../types/exam';
import {
  extractPdfText,
  pdfToBase64,
  pdfToJpegPages,
  validatePdfFile,
} from '../utils/pdfProcessor';
import { getActiveAIProviderConfig, validateExamSchema } from './storage';

const GEMINI_AI_STUDIO_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const GEMINI_VERTEX_EXPRESS_BASE =
  'https://aiplatform.googleapis.com/v1/publishers/google/models';
const MAX_TOTAL_PDF_BYTES = 20 * 1024 * 1024;
const MAX_RATE_LIMIT_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 700;

export interface ParseExamFromPdfsOptions {
  examFile: File;
  answerKeyFile?: File | null;
  config?: AIProviderConfig;
  examStandardHint?: ExamStandard;
  durationMinutesHint?: number;
  onProgress?: (event: ParseProgressEvent) => void;
}

export class AIGatewayError extends Error {
  readonly code:
    | 'INVALID_INPUT'
    | 'INVALID_API_KEY'
    | 'RATE_LIMITED'
    | 'MALFORMED_PDF'
    | 'MALFORMED_RESPONSE'
    | 'NETWORK_ERROR'
    | 'API_ERROR';
  readonly status?: number;

  constructor(
    message: string,
    code: AIGatewayError['code'],
    status?: number,
  ) {
    super(message);
    this.name = 'AIGatewayError';
    this.code = code;
    this.status = status;
  }
}

// ---------------------------------------------------------------------------
// OpenAPI 3.0 Schema for Gemini Structured Output
// ---------------------------------------------------------------------------

export const EXAM_EXTRACTION_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: [
    'title',
    'subject',
    'gradeLevel',
    'examStandard',
    'durationMinutes',
    'sections',
    'passageGroups',
    'questions',
  ],
  properties: {
    title: { type: 'STRING' },
    subject: { type: 'STRING' },
    gradeLevel: { type: 'STRING' },
    examStandard: {
      type: 'STRING',
      enum: ['moet_2025', 'vsat', 'custom'],
    },
    durationMinutes: { type: 'INTEGER' },
    description: { type: 'STRING' },
    instructions: { type: 'STRING' },
    sections: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['id', 'title', 'order'],
        properties: {
          id: { type: 'STRING' },
          title: { type: 'STRING' },
          description: { type: 'STRING' },
          order: { type: 'INTEGER' },
          questionType: {
            type: 'STRING',
            enum: ['mcq', 'true_false', 'short_answer_or_matching', 'essay'],
          },
          defaultPointsPerQuestion: { type: 'NUMBER' },
        },
      },
    },
    passageGroups: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['id', 'content'],
        properties: {
          id: { type: 'STRING' },
          title: { type: 'STRING' },
          content: { type: 'STRING' },
          source: { type: 'STRING' },
          mediaNote: { type: 'STRING' },
        },
      },
    },
    questions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['id', 'sectionId', 'order', 'type', 'prompt', 'points'],
        properties: {
          id: { type: 'STRING' },
          sectionId: { type: 'STRING' },
          order: { type: 'INTEGER' },
          questionNumber: { type: 'STRING' },
          type: {
            type: 'STRING',
            enum: ['mcq', 'true_false', 'short_answer_or_matching', 'essay'],
          },
          prompt: { type: 'STRING' },
          points: { type: 'NUMBER' },
          passageGroupId: { type: 'STRING' },
          explanation: { type: 'STRING' },
          difficulty: {
            type: 'STRING',
            enum: ['easy', 'medium', 'hard'],
          },
          tags: {
            type: 'ARRAY',
            items: { type: 'STRING' },
          },
          options: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              required: ['key', 'text'],
              properties: {
                key: { type: 'STRING', enum: ['A', 'B', 'C', 'D'] },
                text: { type: 'STRING' },
              },
            },
          },
          correctOption: { type: 'STRING', enum: ['A', 'B', 'C', 'D'] },
          statements: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              required: ['id', 'text', 'isTrue'],
              properties: {
                id: { type: 'STRING', enum: ['a', 'b', 'c', 'd'] },
                text: { type: 'STRING' },
                isTrue: { type: 'BOOLEAN' },
              },
            },
          },
          mode: { type: 'STRING', enum: ['short_answer', 'matching'] },
          correctAnswer: { type: 'STRING' },
          acceptedAnswers: {
            type: 'ARRAY',
            items: { type: 'STRING' },
          },
          caseSensitive: { type: 'BOOLEAN' },
          numericTolerance: { type: 'NUMBER' },
          unit: { type: 'STRING' },
          leftColumn: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              required: ['id', 'label'],
              properties: {
                id: { type: 'STRING' },
                label: { type: 'STRING' },
              },
            },
          },
          rightColumn: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              required: ['id', 'label'],
              properties: {
                id: { type: 'STRING' },
                label: { type: 'STRING' },
              },
            },
          },
          correctPairs: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              required: ['leftId', 'rightId'],
              properties: {
                leftId: { type: 'STRING' },
                rightId: { type: 'STRING' },
              },
            },
          },
          targetWordCount: { type: 'INTEGER' },
          minWordCount: { type: 'INTEGER' },
          maxWordCount: { type: 'INTEGER' },
          rubric: { type: 'STRING' },
          rubricCriteria: {
            type: 'ARRAY',
            items: { type: 'STRING' },
          },
          sampleAnswer: { type: 'STRING' },
        },
      },
    },
  },
} as const;

// ---------------------------------------------------------------------------
// JSON Sanitization & Auto-Repair
// ---------------------------------------------------------------------------

/**
 * Strips markdown code fences, fixes trailing commas, and extracts the JSON
 * object payload from potentially noisy LLM output.
 */
export function repairAndParseJson(rawText: string): unknown {
  let cleaned = rawText.trim();
  if (!cleaned) {
    throw new AIGatewayError(
      'Mô hình AI trả về nội dung trống.',
      'MALFORMED_RESPONSE',
    );
  }

  // Strip ```json ... ``` or ``` ... ``` fences
  if (cleaned.startsWith('```')) {
    cleaned = cleaned
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
  }

  const attemptParse = (candidate: string): unknown => {
    try {
      return JSON.parse(candidate);
    } catch {
      const noTrailingCommas = candidate.replace(/,\s*([}\]])/g, '$1');
      return JSON.parse(noTrailingCommas);
    }
  };

  try {
    return attemptParse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      const sliced = cleaned.slice(firstBrace, lastBrace + 1);
      try {
        return attemptParse(sliced);
      } catch {
        // fall through
      }
    }
    throw new AIGatewayError(
      'Dữ liệu JSON do AI trả về bị lỗi cú pháp hoặc bị cắt ngang. Vui lòng thử lại.',
      'MALFORMED_RESPONSE',
    );
  }
}

// ---------------------------------------------------------------------------
// HTTP & Retry Helpers
// ---------------------------------------------------------------------------

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(seconds * 1000, 4000);
  }
  return null;
}

function normalizeBaseUrl(baseUrl: string | undefined, fallback: string): string {
  const raw = (baseUrl ?? '').trim() || fallback;
  return raw.replace(/\/+$/, '');
}

async function fetchJsonWithRetry(
  url: string,
  init: RequestInit,
): Promise<{ ok: boolean; status: number; data: unknown; rawText: string }> {
  let attempt = 0;

  while (true) {
    let response: Response;
    try {
      response = await fetch(url, init);
    } catch {
      throw new AIGatewayError(
        'Không thể kết nối tới máy chủ AI. Vui lòng kiểm tra kết nối mạng hoặc Base URL.',
        'NETWORK_ERROR',
      );
    }

    const rawText = await response.text();
    let data: unknown = null;
    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch {
        data = null;
      }
    }

    if (
      (response.status === 429 || response.status === 503) &&
      attempt < MAX_RATE_LIMIT_RETRIES
    ) {
      const retryHeaderMs = parseRetryAfterMs(
        response.headers?.get?.('retry-after') ?? null,
      );
      const backoffMs =
        retryHeaderMs ?? RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
      attempt += 1;
      await sleep(backoffMs);
      continue;
    }

    return {
      ok: response.ok,
      status: response.status,
      data,
      rawText,
    };
  }
}

function extractApiErrorMessage(data: unknown, rawText: string): string {
  if (isRecord(data)) {
    if (isRecord(data.error) && typeof data.error.message === 'string') {
      return data.error.message;
    }
    if (typeof data.message === 'string') {
      return data.message;
    }
  }
  return rawText.slice(0, 300);
}

function throwMappedHttpError(status: number, data: unknown, rawText: string): never {
  const apiMsg = extractApiErrorMessage(data, rawText);
  const lower = apiMsg.toLowerCase();

  if (status === 429 || status === 503) {
    throw new AIGatewayError(
      'API đang quá tải hoặc vượt giới hạn tần suất (429). Vui lòng đợi ít giây rồi thử lại.',
      'RATE_LIMITED',
      status,
    );
  }

  if (
    status === 401 ||
    status === 403 ||
    lower.includes('api key') ||
    lower.includes('api_key_invalid') ||
    lower.includes('invalid x-api-key') ||
    lower.includes('incorrect api key') ||
    lower.includes('unauthorized') ||
    lower.includes('permission_denied')
  ) {
    throw new AIGatewayError(
      'API key không hợp lệ, đã hết hạn hoặc không có quyền truy cập model này.',
      'INVALID_API_KEY',
      status,
    );
  }

  if (
    status === 400 &&
    (lower.includes('pdf') ||
      lower.includes('document') ||
      lower.includes('unable to process') ||
      lower.includes('payload'))
  ) {
    throw new AIGatewayError(
      'Tệp PDF bị lỗi, có mật khẩu bảo vệ hoặc vượt quá giới hạn xử lý của nhà cung cấp AI.',
      'MALFORMED_PDF',
      status,
    );
  }

  throw new AIGatewayError(
    apiMsg
      ? `Lỗi từ AI Gateway (${status}): ${apiMsg}`
      : `AI Gateway trả về lỗi HTTP ${status}.`,
    'API_ERROR',
    status,
  );
}

// ---------------------------------------------------------------------------
// Provider Routing: Connection Test & Model Discovery
// ---------------------------------------------------------------------------

function buildGeminiGenerateEndpoint(
  config: AIProviderConfig,
): { url: string; headers: Record<string, string>; mode: 'vertex_express' | 'ai_studio' } {
  const apiKey = config.apiKey.trim();
  const model =
    config.model.trim() || AI_PROVIDER_PRESETS.google_gemini.defaultModel;
  const detected = detectGeminiKeyMode(apiKey);

  if (detected === 'vertex_express') {
    return {
      mode: 'vertex_express',
      url: `${GEMINI_VERTEX_EXPRESS_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      headers: {
        'Content-Type': 'application/json',
      },
    };
  }

  return {
    mode: 'ai_studio',
    url: `${GEMINI_AI_STUDIO_BASE}/models/${encodeURIComponent(model)}:generateContent`,
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
  };
}

export async function fetchAvailableModels(
  config: AIProviderConfig,
): Promise<string[]> {
  const apiKey = config.apiKey.trim();

  if (config.provider === 'google_gemini') {
    const keyMode = detectGeminiKeyMode(apiKey);
    if (keyMode === 'vertex_express' || !apiKey) {
      return [...GEMINI_VERTEX_EXPRESS_PRESETS];
    }

    try {
      const res = await fetch(`${GEMINI_AI_STUDIO_BASE}/models`, {
        method: 'GET',
        headers: {
          'x-goog-api-key': apiKey,
        },
      });
      if (!res.ok) {
        return [...GEMINI_VERTEX_EXPRESS_PRESETS];
      }
      const payload = (await res.json()) as {
        models?: Array<{
          name?: string;
          supportedGenerationMethods?: string[];
        }>;
      };
      const models = (payload.models ?? [])
        .filter(
          (m) =>
            typeof m.name === 'string' &&
            Array.isArray(m.supportedGenerationMethods) &&
            m.supportedGenerationMethods.includes('generateContent'),
        )
        .map((m) => m.name!.replace(/^models\//, ''));

      return models.length > 0 ? models : [...GEMINI_VERTEX_EXPRESS_PRESETS];
    } catch {
      return [...GEMINI_VERTEX_EXPRESS_PRESETS];
    }
  }

  if (config.provider === 'anthropic') {
    return [...AI_PROVIDER_PRESETS.anthropic.models];
  }

  const preset = AI_PROVIDER_PRESETS[config.provider];
  const baseUrl = normalizeBaseUrl(
    config.baseUrl,
    preset.defaultBaseUrl ?? 'https://api.openai.com/v1',
  );

  if (!apiKey) {
    return [...preset.models];
  }

  try {
    const res = await fetch(`${baseUrl}/models`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
    });
    if (!res.ok) {
      return [...preset.models];
    }
    const payload = (await res.json()) as {
      data?: Array<{ id?: string }>;
    };
    const ids = (payload.data ?? [])
      .map((item) => (typeof item.id === 'string' ? item.id.trim() : ''))
      .filter(Boolean);
    return ids.length > 0 ? ids : [...preset.models];
  } catch {
    return [...preset.models];
  }
}

export async function testProviderConnection(
  config: AIProviderConfig,
): Promise<ConnectionTestResult> {
  const apiKey = config.apiKey.trim();
  const model =
    config.model.trim() || AI_PROVIDER_PRESETS[config.provider].defaultModel;

  if (!apiKey && config.provider !== 'custom_openai_compatible') {
    return {
      ok: false,
      message: 'Vui lòng nhập API key trước khi kiểm tra kết nối.',
      ...(config.provider === 'google_gemini'
        ? { detectedMode: 'unknown' }
        : {}),
    };
  }

  if (config.provider === 'google_gemini') {
    const detectedMode = detectGeminiKeyMode(apiKey);
    const { url, headers } = buildGeminiGenerateEndpoint(config);

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: 'Ping' }] }],
          generationConfig: { temperature: 0, maxOutputTokens: 5 },
        }),
      });

      if (res.ok) {
        const availableModels =
          detectedMode === 'vertex_express'
            ? [...GEMINI_VERTEX_EXPRESS_PRESETS]
            : await fetchAvailableModels(config);
        const modeLabel =
          detectedMode === 'vertex_express'
            ? 'Vertex AI Express (AQ.)'
            : 'Google AI Studio (AIza)';
        return {
          ok: true,
          message: `Kết nối ${modeLabel} thành công với model ${model}!`,
          detectedMode,
          availableModels,
        };
      }

      if (res.status === 429) {
        return {
          ok: false,
          message: 'API key hợp lệ nhưng đang bị giới hạn tần suất (429).',
          detectedMode,
        };
      }

      return {
        ok: false,
        message: `Kết nối Gemini thất bại (HTTP ${res.status}). Vui lòng kiểm tra API key và tên model.`,
        detectedMode,
      };
    } catch {
      return {
        ok: false,
        message: 'Không thể kết nối tới máy chủ Google Gemini.',
        detectedMode,
      };
    }
  }

  if (config.provider === 'anthropic') {
    const baseUrl = normalizeBaseUrl(
      config.baseUrl,
      AI_PROVIDER_PRESETS.anthropic.defaultBaseUrl ?? 'https://api.anthropic.com/v1',
    );
    try {
      const res = await fetch(`${baseUrl}/messages`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        },
        body: JSON.stringify({
          model,
          max_tokens: 5,
          messages: [{ role: 'user', content: 'Ping' }],
        }),
      });

      if (res.ok) {
        return {
          ok: true,
          message: `Kết nối Anthropic Claude thành công với model ${model}!`,
          availableModels: [...AI_PROVIDER_PRESETS.anthropic.models],
        };
      }

      return {
        ok: false,
        message: `Kết nối Anthropic thất bại (HTTP ${res.status}). Vui lòng kiểm tra x-api-key và model.`,
      };
    } catch {
      return {
        ok: false,
        message: 'Không thể kết nối tới Anthropic API.',
      };
    }
  }

  // OpenAI / OpenRouter / Custom OpenAI-compatible
  const preset = AI_PROVIDER_PRESETS[config.provider];
  const baseUrl = normalizeBaseUrl(
    config.baseUrl,
    preset.defaultBaseUrl ?? 'https://api.openai.com/v1',
  );

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        max_tokens: 5,
        messages: [{ role: 'user', content: 'Ping' }],
      }),
    });

    if (res.ok) {
      const availableModels = await fetchAvailableModels(config);
      return {
        ok: true,
        message: `Kết nối ${preset.label} thành công với model ${model}!`,
        availableModels,
      };
    }

    return {
      ok: false,
      message: `Kết nối ${preset.label} thất bại (HTTP ${res.status}). Vui lòng kiểm tra API key, Base URL và model.`,
    };
  } catch {
    return {
      ok: false,
      message: `Không thể kết nối tới ${baseUrl}. Vui lòng kiểm tra mạng hoặc Base URL.`,
    };
  }
}

// ---------------------------------------------------------------------------
// Text-only Structured JSON Call (used by essayGrader & text fallbacks)
// ---------------------------------------------------------------------------

export async function generateStructuredJson(options: {
  config: AIProviderConfig;
  prompt: string;
  responseSchema?: unknown;
  temperature?: number;
  maxTokens?: number;
}): Promise<unknown> {
  const { config, prompt, responseSchema, temperature = 0.2, maxTokens } = options;
  const apiKey = config.apiKey.trim();
  const model =
    config.model.trim() || AI_PROVIDER_PRESETS[config.provider].defaultModel;

  if (!apiKey && config.provider !== 'custom_openai_compatible') {
    throw new AIGatewayError(
      'Chưa cấu hình API key cho nhà cung cấp AI đang chọn.',
      'INVALID_API_KEY',
    );
  }

  if (config.provider === 'google_gemini') {
    const { url, headers } = buildGeminiGenerateEndpoint(config);
    const generationConfig: Record<string, unknown> = {
      temperature,
      responseMimeType: 'application/json',
    };
    if (responseSchema) generationConfig.responseSchema = responseSchema;
    if (maxTokens) generationConfig.maxOutputTokens = maxTokens;

    const res = await fetchJsonWithRetry(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig,
      }),
    });

    if (!res.ok) {
      throwMappedHttpError(res.status, res.data, res.rawText);
    }

    const rawText = extractGeminiResponseText(res.data);
    return repairAndParseJson(rawText);
  }

  if (config.provider === 'anthropic') {
    const baseUrl = normalizeBaseUrl(
      config.baseUrl,
      AI_PROVIDER_PRESETS.anthropic.defaultBaseUrl ?? 'https://api.anthropic.com/v1',
    );
    const res = await fetchJsonWithRetry(`${baseUrl}/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens ?? 4096,
        temperature,
        system:
          'You MUST respond with a single valid JSON object only. Do not include markdown fences or commentary.',
        messages: [{ role: 'user', content: prompt }],
      }),
    });

    if (!res.ok) {
      throwMappedHttpError(res.status, res.data, res.rawText);
    }

    const rawText = extractAnthropicResponseText(res.data);
    return repairAndParseJson(rawText);
  }

  // OpenAI / OpenRouter / Custom OpenAI-compatible
  const preset = AI_PROVIDER_PRESETS[config.provider];
  const baseUrl = normalizeBaseUrl(
    config.baseUrl,
    preset.defaultBaseUrl ?? 'https://api.openai.com/v1',
  );
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const res = await fetchJsonWithRetry(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      temperature,
      ...(maxTokens ? { max_tokens: maxTokens } : {}),
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            'You are a precise educational assessment assistant. Respond with a valid JSON object only.',
        },
        { role: 'user', content: prompt },
      ],
    }),
  });

  if (!res.ok) {
    throwMappedHttpError(res.status, res.data, res.rawText);
  }

  const rawText = extractOpenAIResponseText(res.data);
  return repairAndParseJson(rawText);
}

// ---------------------------------------------------------------------------
// Response Text Extractors
// ---------------------------------------------------------------------------

function extractGeminiResponseText(data: unknown): string {
  if (!isRecord(data)) {
    throw new AIGatewayError('Phản hồi từ Gemini không hợp lệ.', 'MALFORMED_RESPONSE');
  }
  if (isRecord(data.promptFeedback) && data.promptFeedback.blockReason) {
    throw new AIGatewayError(
      `Yêu cầu bị chặn bởi bộ lọc an toàn (${String(data.promptFeedback.blockReason)}).`,
      'API_ERROR',
    );
  }
  const candidates = Array.isArray(data.candidates) ? data.candidates : [];
  const first = candidates[0];
  if (!isRecord(first)) {
    throw new AIGatewayError('Gemini không trả về kết quả nào.', 'MALFORMED_RESPONSE');
  }
  if (first.finishReason === 'MAX_TOKENS') {
    throw new AIGatewayError(
      'Đề thi quá dài khiến phản hồi JSON từ Gemini bị cắt ngắn. Hãy thử lại hoặc chọn model Pro.',
      'MALFORMED_RESPONSE',
    );
  }
  const content = isRecord(first.content) ? first.content : null;
  const parts = content && Array.isArray(content.parts) ? content.parts : [];
  return parts
    .map((p) => (isRecord(p) && typeof p.text === 'string' ? p.text : ''))
    .join('')
    .trim();
}

function extractAnthropicResponseText(data: unknown): string {
  if (!isRecord(data)) {
    throw new AIGatewayError('Phản hồi từ Anthropic không hợp lệ.', 'MALFORMED_RESPONSE');
  }
  const content = Array.isArray(data.content) ? data.content : [];
  const text = content
    .map((block) =>
      isRecord(block) && block.type === 'text' && typeof block.text === 'string'
        ? block.text
        : '',
    )
    .join('')
    .trim();
  if (!text) {
    throw new AIGatewayError('Anthropic Claude trả về nội dung trống.', 'MALFORMED_RESPONSE');
  }
  return text;
}

function extractOpenAIResponseText(data: unknown): string {
  if (!isRecord(data)) {
    throw new AIGatewayError('Phản hồi từ OpenAI-compatible API không hợp lệ.', 'MALFORMED_RESPONSE');
  }
  const choices = Array.isArray(data.choices) ? data.choices : [];
  const first = choices[0];
  if (!isRecord(first) || !isRecord(first.message)) {
    throw new AIGatewayError('AI không trả về lựa chọn phản hồi nào.', 'MALFORMED_RESPONSE');
  }
  const content = first.message.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new AIGatewayError('AI trả về nội dung trống.', 'MALFORMED_RESPONSE');
  }
  return content.trim();
}

// ---------------------------------------------------------------------------
// PDF Extraction Prompt & Multimodal Dispatch
// ---------------------------------------------------------------------------

function buildExamExtractionPrompt(options: {
  hasAnswerKey: boolean;
  examStandardHint?: ExamStandard;
  durationMinutesHint?: number;
  sourceFileName: string;
  includeSchemaReminder?: boolean;
}): string {
  const standardText = options.examStandardHint
    ? `Chuẩn đề gợi ý: "${options.examStandardHint}".`
    : 'Tự nhận diện chuẩn đề: "moet_2025", "vsat", hoặc "custom".';

  const durationText =
    options.durationMinutesHint && options.durationMinutesHint > 0
      ? `Thời gian làm bài gợi ý: ${options.durationMinutesHint} phút.`
      : 'Trích xuất đúng thời gian làm bài trên đề (mặc định 60 phút nếu không ghi).';

  const answerKeyText = options.hasAnswerKey
    ? 'Tài liệu thứ hai là ĐÁP ÁN / HƯỚNG DẪN CHẤM. Hãy đối chiếu chính xác để điền đáp án, thang điểm, rubric và lời giải.'
    : 'Không có tệp đáp án đi kèm: hãy tự giải chính xác từng câu hỏi và viết lời giải chi tiết từng bước bằng tiếng Việt.';

  const lines = [
    `Bạn là chuyên gia số hóa đề thi Việt Nam (chuẩn MOET 2025 & V-SAT). Hãy chuyển toàn bộ đề thi ("${options.sourceFileName}") sang JSON có cấu trúc.`,
    standardText,
    durationText,
    answerKeyText,
    '',
    'Quy tắc bắt buộc:',
    '1. Giữ nguyên tiếng Việt chính xác dấu câu.',
    '2. Mọi công thức Toán/Lý/Hóa/Sinh dùng LaTeX ($...$ trong dòng, $$...$$ độc lập).',
    '3. Bảng biểu chuyển sang Markdown table chuẩn.',
    '4. Ngữ liệu đọc hiểu dùng chung tách vào `passageGroups` (id như "pg-1") và gắn `passageGroupId` vào các câu hỏi liên quan.',
    '5. Hỗ trợ đủ 4 dạng câu hỏi:',
    '   - `mcq`: 4 phương án A, B, C, D (`options`, `correctOption`).',
    '   - `true_false`: 4 mệnh đề a, b, c, d (`statements`: `[{ id: "a"|"b"|"c"|"d", text, isTrue }]`).',
    '   - `short_answer_or_matching`: `mode: "short_answer"` (`correctAnswer`, `acceptedAnswers`) hoặc `mode: "matching"` (`leftColumn`, `rightColumn`, `correctPairs`: `[{ leftId, rightId }]`).',
    '   - `essay`: `rubric`, `rubricCriteria`, `targetWordCount`, `sampleAnswer`.',
    '6. Luôn điền `explanation` giải thích từng bước bằng tiếng Việt.',
  ];

  if (options.includeSchemaReminder) {
    lines.push(
      '',
      'Trả về DUY NHẤT một JSON object hợp lệ theo cấu trúc:',
      '{ "title": string, "subject": string, "gradeLevel": string, "examStandard": "moet_2025"|"vsat"|"custom", "durationMinutes": number, "sections": [{ "id": string, "title": string, "order": number }], "passageGroups": [{ "id": string, "title"?: string, "content": string, "source"?: string }], "questions": [{ "id": string, "sectionId": string, "order": number, "type": "mcq"|"true_false"|"short_answer_or_matching"|"essay", "prompt": string, "points": number, "passageGroupId"?: string, "explanation"?: string, ... }] }',
    );
  }

  return lines.join('\n');
}

async function callProviderWithPdfs(options: {
  config: AIProviderConfig;
  examFile: File;
  answerKeyFile?: File | null;
  prompt: string;
  includeSchemaReminderPrompt: string;
  onUploading: () => void;
}): Promise<unknown> {
  const { config, examFile, answerKeyFile, prompt, includeSchemaReminderPrompt, onUploading } =
    options;
  const apiKey = config.apiKey.trim();
  const model =
    config.model.trim() || AI_PROVIDER_PRESETS[config.provider].defaultModel;

  if (config.provider === 'google_gemini') {
    const examBase64 = await pdfToBase64(examFile);
    const answerBase64 = answerKeyFile ? await pdfToBase64(answerKeyFile) : null;

    const parts: Array<
      | { text: string }
      | { inlineData: { mimeType: 'application/pdf'; data: string } }
    > = [{ inlineData: { mimeType: 'application/pdf', data: examBase64 } }];

    if (answerBase64) {
      parts.push({
        inlineData: { mimeType: 'application/pdf', data: answerBase64 },
      });
    }
    parts.push({ text: prompt });

    onUploading();
    const { url, headers } = buildGeminiGenerateEndpoint(config);
    const res = await fetchJsonWithRetry(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          responseSchema: EXAM_EXTRACTION_RESPONSE_SCHEMA,
        },
      }),
    });

    if (!res.ok) {
      throwMappedHttpError(res.status, res.data, res.rawText);
    }

    return repairAndParseJson(extractGeminiResponseText(res.data));
  }

  if (config.provider === 'anthropic') {
    const examBase64 = await pdfToBase64(examFile);
    const answerBase64 = answerKeyFile ? await pdfToBase64(answerKeyFile) : null;

    const content: Array<Record<string, unknown>> = [
      {
        type: 'document',
        source: {
          type: 'base64',
          media_type: 'application/pdf',
          data: examBase64,
        },
      },
    ];

    if (answerBase64) {
      content.push({
        type: 'document',
        source: {
          type: 'base64',
          media_type: 'application/pdf',
          data: answerBase64,
        },
      });
    }

    content.push({ type: 'text', text: includeSchemaReminderPrompt });

    onUploading();
    const baseUrl = normalizeBaseUrl(
      config.baseUrl,
      AI_PROVIDER_PRESETS.anthropic.defaultBaseUrl ?? 'https://api.anthropic.com/v1',
    );
    const res = await fetchJsonWithRetry(`${baseUrl}/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model,
        max_tokens: 8192,
        temperature: 0.1,
        system:
          'You are a Vietnamese exam digitization expert. Output a single valid JSON object only, without markdown fences.',
        messages: [{ role: 'user', content }],
      }),
    });

    if (!res.ok) {
      throwMappedHttpError(res.status, res.data, res.rawText);
    }

    return repairAndParseJson(extractAnthropicResponseText(res.data));
  }

  // OpenAI / OpenRouter / Custom OpenAI-compatible
  const ingestionMode = config.pdfIngestionMode ?? 'auto';
  const userContent: Array<Record<string, unknown>> = [];

  let useTextMode = ingestionMode === 'text';
  if (!useTextMode) {
    try {
      const examImages = await pdfToJpegPages(examFile, {
        scale: 2.0,
        quality: 0.85,
      });
      examImages.forEach((b64) => {
        userContent.push({
          type: 'image_url',
          image_url: { url: `data:image/jpeg;base64,${b64}` },
        });
      });

      if (answerKeyFile) {
        const answerImages = await pdfToJpegPages(answerKeyFile, {
          scale: 2.0,
          quality: 0.85,
        });
        answerImages.forEach((b64) => {
          userContent.push({
            type: 'image_url',
            image_url: { url: `data:image/jpeg;base64,${b64}` },
          });
        });
      }
    } catch (err) {
      if (ingestionMode === 'vision') {
        throw err;
      }
      useTextMode = true;
    }
  }

  if (useTextMode) {
    const examText = await extractPdfText(examFile);
    const answerText = answerKeyFile ? await extractPdfText(answerKeyFile) : '';
    const combinedText = [
      '=== NỘI DUNG ĐỀ THI ===',
      examText,
      ...(answerText ? ['', '=== NỘI DUNG ĐÁP ÁN ===', answerText] : []),
      '',
      includeSchemaReminderPrompt,
    ].join('\n');
    userContent.push({ type: 'text', text: combinedText });
  } else {
    userContent.push({ type: 'text', text: includeSchemaReminderPrompt });
  }

  onUploading();
  const preset = AI_PROVIDER_PRESETS[config.provider];
  const baseUrl = normalizeBaseUrl(
    config.baseUrl,
    preset.defaultBaseUrl ?? 'https://api.openai.com/v1',
  );
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const res = await fetchJsonWithRetry(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            'You are a Vietnamese exam digitization expert. Respond with a valid JSON object only.',
        },
        { role: 'user', content: userContent },
      ],
    }),
  });

  if (!res.ok) {
    throwMappedHttpError(res.status, res.data, res.rawText);
  }

  return repairAndParseJson(extractOpenAIResponseText(res.data));
}

// ---------------------------------------------------------------------------
// ExamSchema Normalization
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : fallback;
}

function asOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : undefined;
}

function asPositiveNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Number(value.trim().replace(',', '.'));
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return fallback;
}

function asNonNegativeNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Number(value.trim().replace(',', '.'));
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return fallback;
}

function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now()}`;
}

function normalizeExamStandard(
  raw: unknown,
  hint?: ExamStandard,
): ExamStandard {
  if (hint === 'moet_2025' || hint === 'vsat' || hint === 'custom') return hint;
  if (raw === 'moet_2025' || raw === 'vsat' || raw === 'custom') return raw;
  return 'moet_2025';
}

function normalizeQuestionType(raw: unknown): QuestionType {
  if (
    raw === 'mcq' ||
    raw === 'true_false' ||
    raw === 'short_answer_or_matching' ||
    raw === 'essay'
  ) {
    return raw;
  }
  return 'mcq';
}

function normalizeSections(rawSections: unknown): ExamSection[] {
  const result: ExamSection[] = [];
  const usedIds = new Set<string>();

  if (Array.isArray(rawSections)) {
    rawSections.forEach((item, index) => {
      if (!isRecord(item)) return;
      let id = asNonEmptyString(item.id, `sec-${index + 1}`);
      if (usedIds.has(id)) id = `${id}-${index + 1}`;
      usedIds.add(id);

      const order =
        typeof item.order === 'number' && Number.isFinite(item.order)
          ? Math.max(1, Math.round(item.order))
          : index + 1;

      const section: ExamSection = {
        id,
        title: asNonEmptyString(item.title, `Phần ${index + 1}`),
        order,
      };

      const desc = asOptionalString(item.description);
      if (desc) section.description = desc;

      if (
        item.questionType === 'mcq' ||
        item.questionType === 'true_false' ||
        item.questionType === 'short_answer_or_matching' ||
        item.questionType === 'essay'
      ) {
        section.questionType = item.questionType;
      }

      if (
        typeof item.defaultPointsPerQuestion === 'number' &&
        Number.isFinite(item.defaultPointsPerQuestion) &&
        item.defaultPointsPerQuestion > 0
      ) {
        section.defaultPointsPerQuestion = item.defaultPointsPerQuestion;
      }

      result.push(section);
    });
  }

  if (result.length === 0) {
    result.push({ id: 'sec-1', title: 'Phần I. Nội dung đề thi', order: 1 });
  }

  return result.sort((a, b) => a.order - b.order);
}

function normalizePassageGroups(rawPassages: unknown): PassageGroup[] {
  if (!Array.isArray(rawPassages)) return [];
  const result: PassageGroup[] = [];
  const usedIds = new Set<string>();

  rawPassages.forEach((item, index) => {
    if (!isRecord(item)) return;
    const content = typeof item.content === 'string' ? item.content.trim() : '';
    if (!content) return;

    let id = asNonEmptyString(item.id, `pg-${index + 1}`);
    if (usedIds.has(id)) id = `${id}-${index + 1}`;
    usedIds.add(id);

    const group: PassageGroup = { id, content };
    const title = asOptionalString(item.title);
    if (title) group.title = title;
    const source = asOptionalString(item.source);
    if (source) group.source = source;
    const mediaNote = asOptionalString(item.mediaNote);
    if (mediaNote) group.mediaNote = mediaNote;

    result.push(group);
  });

  return result;
}

function normalizeMcqQuestion(
  raw: Record<string, unknown>,
  base: Omit<BaseQuestion, 'type'>,
): McqQuestion {
  const keys: McqOptionKey[] = ['A', 'B', 'C', 'D'];
  const optionMap = new Map<McqOptionKey, string>();

  if (Array.isArray(raw.options)) {
    raw.options.forEach((opt, idx) => {
      if (isRecord(opt)) {
        const rawKey = String(opt.key ?? '').trim().toUpperCase();
        const key = keys.includes(rawKey as McqOptionKey)
          ? (rawKey as McqOptionKey)
          : keys[idx];
        if (key && !optionMap.has(key)) {
          optionMap.set(key, typeof opt.text === 'string' ? opt.text.trim() : '');
        }
      } else if (typeof opt === 'string' && keys[idx]) {
        const key = keys[idx];
        if (key && !optionMap.has(key)) {
          optionMap.set(key, opt.trim());
        }
      }
    });
  }

  const options: McqOption[] = keys.map((key) => ({
    key,
    text: optionMap.get(key) || `Phương án ${key}`,
  }));

  const rawCorrect = String(raw.correctOption ?? '').trim().toUpperCase();
  const correctOption: McqOptionKey = keys.includes(rawCorrect as McqOptionKey)
    ? (rawCorrect as McqOptionKey)
    : 'A';

  return {
    ...base,
    type: 'mcq',
    options,
    correctOption,
  };
}

function mapStatementId(rawId: unknown, fallbackIndex: number): TrueFalseStatementId {
  const ids: TrueFalseStatementId[] = ['a', 'b', 'c', 'd'];
  const normalized = String(rawId ?? '').trim().toLowerCase();
  if (normalized === 'a' || normalized === '1') return 'a';
  if (normalized === 'b' || normalized === '2') return 'b';
  if (normalized === 'c' || normalized === '3') return 'c';
  if (normalized === 'd' || normalized === '4') return 'd';
  return ids[fallbackIndex] ?? 'a';
}

function normalizeTrueFalseQuestion(
  raw: Record<string, unknown>,
  base: Omit<BaseQuestion, 'type'>,
): TrueFalseQuestion {
  const ids: TrueFalseStatementId[] = ['a', 'b', 'c', 'd'];
  const stmtMap = new Map<TrueFalseStatementId, { text: string; isTrue: boolean }>();

  if (Array.isArray(raw.statements)) {
    raw.statements.forEach((stmt, idx) => {
      if (!isRecord(stmt)) return;
      const id = mapStatementId(stmt.id, idx);
      if (!stmtMap.has(id)) {
        stmtMap.set(id, {
          text:
            typeof stmt.text === 'string' && stmt.text.trim().length > 0
              ? stmt.text.trim()
              : `Mệnh đề ${id}`,
          isTrue: Boolean(stmt.isTrue),
        });
      }
    });
  }

  const statements: TrueFalseStatement[] = ids.map((id) => {
    const entry = stmtMap.get(id);
    return {
      id,
      text: entry?.text ?? `Mệnh đề ${id}`,
      isTrue: entry?.isTrue ?? false,
    };
  });

  return {
    ...base,
    type: 'true_false',
    statements,
  };
}

function normalizeMatchingItems(rawItems: unknown, defaultPrefix: string): MatchingItem[] {
  if (!Array.isArray(rawItems)) return [];
  const items: MatchingItem[] = [];
  rawItems.forEach((item, idx) => {
    if (!isRecord(item)) return;
    items.push({
      id: asNonEmptyString(item.id, `${defaultPrefix}${idx + 1}`),
      label: asNonEmptyString(item.label, `${defaultPrefix} ${idx + 1}`),
    });
  });
  return items;
}

function normalizeCorrectPairs(
  rawPairs: unknown,
  leftColumn: MatchingItem[],
  rightColumn: MatchingItem[],
): Record<string, string> {
  const pairs: Record<string, string> = {};

  if (Array.isArray(rawPairs)) {
    rawPairs.forEach((entry) => {
      if (!isRecord(entry)) return;
      const leftId = asOptionalString(entry.leftId);
      const rightId = asOptionalString(entry.rightId);
      if (leftId && rightId) pairs[leftId] = rightId;
    });
  } else if (isRecord(rawPairs)) {
    Object.entries(rawPairs).forEach(([leftId, rightVal]) => {
      if (typeof rightVal === 'string' && rightVal.trim().length > 0) {
        pairs[leftId] = rightVal.trim();
      }
    });
  }

  if (Object.keys(pairs).length === 0 && leftColumn.length > 0 && rightColumn.length > 0) {
    leftColumn.forEach((left, idx) => {
      const right = rightColumn[idx];
      if (right) pairs[left.id] = right.id;
    });
  }

  return pairs;
}

function normalizeShortAnswerOrMatchingQuestion(
  raw: Record<string, unknown>,
  base: Omit<BaseQuestion, 'type'>,
): ShortAnswerQuestion | MatchingQuestion {
  const looksLikeMatching =
    raw.mode === 'matching' ||
    (Array.isArray(raw.leftColumn) && raw.leftColumn.length > 0);

  if (looksLikeMatching) {
    const leftColumn =
      normalizeMatchingItems(raw.leftColumn, '').length > 0
        ? normalizeMatchingItems(raw.leftColumn, '')
        : [
            { id: '1', label: 'Mục 1' },
            { id: '2', label: 'Mục 2' },
          ];
    const rightColumn =
      normalizeMatchingItems(raw.rightColumn, 'R').length > 0
        ? normalizeMatchingItems(raw.rightColumn, 'R')
        : [
            { id: 'A', label: 'Lựa chọn A' },
            { id: 'B', label: 'Lựa chọn B' },
          ];

    return {
      ...base,
      type: 'short_answer_or_matching',
      mode: 'matching',
      leftColumn,
      rightColumn,
      correctPairs: normalizeCorrectPairs(raw.correctPairs, leftColumn, rightColumn),
    };
  }

  const rawAccepted: string[] = Array.isArray(raw.acceptedAnswers)
    ? raw.acceptedAnswers
        .filter((v): v is string => typeof v === 'string')
        .map((v) => v.trim())
        .filter(Boolean)
    : [];

  const correctAnswer =
    typeof raw.correctAnswer === 'string' && raw.correctAnswer.trim().length > 0
      ? raw.correctAnswer.trim()
      : rawAccepted[0] ?? '';

  const acceptedSet = new Set<string>();
  if (correctAnswer) acceptedSet.add(correctAnswer);
  rawAccepted.forEach((ans) => acceptedSet.add(ans));

  const question: ShortAnswerQuestion = {
    ...base,
    type: 'short_answer_or_matching',
    mode: 'short_answer',
    correctAnswer,
    acceptedAnswers: Array.from(acceptedSet),
  };

  if (typeof raw.caseSensitive === 'boolean') {
    question.caseSensitive = raw.caseSensitive;
  }
  if (
    typeof raw.numericTolerance === 'number' &&
    Number.isFinite(raw.numericTolerance) &&
    raw.numericTolerance >= 0
  ) {
    question.numericTolerance = raw.numericTolerance;
  }
  const unit = asOptionalString(raw.unit);
  if (unit) question.unit = unit;

  return question;
}

function normalizeEssayQuestion(
  raw: Record<string, unknown>,
  base: Omit<BaseQuestion, 'type'>,
): EssayQuestion {
  const rubric = asNonEmptyString(
    raw.rubric,
    'Đánh giá theo 4 tiêu chí: Hình thức & Dung lượng, Xác định vấn đề & Luận điểm, Lập luận & Dẫn chứng, Diễn đạt & Sáng tạo.',
  );

  const question: EssayQuestion = {
    ...base,
    type: 'essay',
    rubric,
  };

  if (typeof raw.targetWordCount === 'number' && Number.isFinite(raw.targetWordCount) && raw.targetWordCount > 0) {
    question.targetWordCount = Math.round(raw.targetWordCount);
  }
  if (typeof raw.minWordCount === 'number' && Number.isFinite(raw.minWordCount) && raw.minWordCount > 0) {
    question.minWordCount = Math.round(raw.minWordCount);
  }
  if (typeof raw.maxWordCount === 'number' && Number.isFinite(raw.maxWordCount) && raw.maxWordCount > 0) {
    question.maxWordCount = Math.round(raw.maxWordCount);
  }
  if (Array.isArray(raw.rubricCriteria)) {
    const criteria = raw.rubricCriteria
      .filter((c): c is string => typeof c === 'string')
      .map((c) => c.trim())
      .filter(Boolean);
    if (criteria.length > 0) question.rubricCriteria = criteria;
  }
  const sampleAnswer = asOptionalString(raw.sampleAnswer);
  if (sampleAnswer) question.sampleAnswer = sampleAnswer;

  return question;
}

function normalizeQuestions(
  rawQuestions: unknown,
  sections: ExamSection[],
  passageGroups: PassageGroup[],
): Question[] {
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
    throw new AIGatewayError(
      'Không trích xuất được câu hỏi nào từ tệp PDF. Vui lòng kiểm tra lại tệp hoặc thử chế độ Vision.',
      'MALFORMED_RESPONSE',
    );
  }

  const sectionIds = new Set(sections.map((s) => s.id));
  const fallbackSectionId = sections[0]?.id ?? 'sec-1';
  const passageIds = new Set(passageGroups.map((p) => p.id));
  const usedQuestionIds = new Set<string>();
  const normalized: Question[] = [];

  rawQuestions.forEach((raw, idx) => {
    if (!isRecord(raw)) return;
    const prompt = asOptionalString(raw.prompt);
    if (!prompt) return;

    let id = asNonEmptyString(raw.id, `q-${idx + 1}`);
    if (usedQuestionIds.has(id)) id = `${id}-${idx + 1}`;
    usedQuestionIds.add(id);

    const rawSectionId = asOptionalString(raw.sectionId);
    const sectionId =
      rawSectionId && sectionIds.has(rawSectionId)
        ? rawSectionId
        : fallbackSectionId;

    const order =
      typeof raw.order === 'number' && Number.isFinite(raw.order) && raw.order > 0
        ? Math.round(raw.order)
        : normalized.length + 1;

    const sectionObj = sections.find((s) => s.id === sectionId);
    const defaultPts = sectionObj?.defaultPointsPerQuestion ?? 1;
    const points = asNonNegativeNumber(raw.points, defaultPts);
    const type = normalizeQuestionType(raw.type ?? sectionObj?.questionType);

    const difficulty: BaseQuestion['difficulty'] =
      raw.difficulty === 'easy' ||
      raw.difficulty === 'medium' ||
      raw.difficulty === 'hard'
        ? raw.difficulty
        : undefined;

    const rawPassageId = asOptionalString(raw.passageGroupId);

    const base: Omit<BaseQuestion, 'type'> = {
      id,
      sectionId,
      order,
      prompt,
      points: points > 0 ? points : defaultPts,
      questionNumber:
        asOptionalString(raw.questionNumber) ?? `Câu ${normalized.length + 1}`,
      ...(rawPassageId && passageIds.has(rawPassageId)
        ? { passageGroupId: rawPassageId }
        : {}),
      ...(asOptionalString(raw.explanation)
        ? { explanation: asOptionalString(raw.explanation) }
        : {}),
      ...(difficulty ? { difficulty } : {}),
      ...(Array.isArray(raw.tags)
        ? {
            tags: raw.tags
              .filter((t): t is string => typeof t === 'string')
              .map((t) => t.trim())
              .filter(Boolean),
          }
        : {}),
    };

    switch (type) {
      case 'mcq':
        normalized.push(normalizeMcqQuestion(raw, base));
        break;
      case 'true_false':
        normalized.push(normalizeTrueFalseQuestion(raw, base));
        break;
      case 'short_answer_or_matching':
        normalized.push(normalizeShortAnswerOrMatchingQuestion(raw, base));
        break;
      case 'essay':
        normalized.push(normalizeEssayQuestion(raw, base));
        break;
    }
  });

  if (normalized.length === 0) {
    throw new AIGatewayError(
      'Không có câu hỏi hợp lệ nào được trích xuất từ tệp PDF.',
      'MALFORMED_RESPONSE',
    );
  }

  return normalized
    .sort((a, b) => a.order - b.order)
    .map((q, index) => ({ ...q, order: index + 1 }));
}

function buildScoringConfig(
  examStandard: ExamStandard,
  sections: ExamSection[],
  questions: Question[],
): ScoringConfig {
  const sectionWeights: SectionWeight[] = sections.map((section) => {
    const rawSum = questions
      .filter((q) => q.sectionId === section.id)
      .reduce((sum, q) => sum + q.points, 0);
    const rounded = Math.round(rawSum * 100) / 100;
    return {
      sectionId: section.id,
      points: rounded > 0 ? rounded : 1,
      weight: 1,
    };
  });

  return {
    primaryScale: examStandard === 'vsat' ? 'vsat_150' : 'moet_10',
    moetScaleMax: 10,
    vsatScaleMax: 150,
    sectionWeights,
    trueFalseRule: {
      oneCorrectRatio: 0.1,
      twoCorrectRatio: 0.25,
      threeCorrectRatio: 0.5,
      fourCorrectRatio: 1.0,
    },
  };
}

export function normalizeParsedExamPayload(
  rawPayload: unknown,
  options: {
    sourceFileName: string;
    examStandardHint?: ExamStandard;
    durationMinutesHint?: number;
  },
): ExamSchema {
  if (!isRecord(rawPayload)) {
    throw new AIGatewayError(
      'Cấu trúc dữ liệu đề thi trả về từ AI không hợp lệ.',
      'MALFORMED_RESPONSE',
    );
  }

  const now = new Date().toISOString();
  const examStandard = normalizeExamStandard(
    rawPayload.examStandard,
    options.examStandardHint,
  );
  const durationMinutes =
    options.durationMinutesHint && options.durationMinutesHint > 0
      ? Math.round(options.durationMinutesHint)
      : Math.round(asPositiveNumber(rawPayload.durationMinutes, 60));

  const sections = normalizeSections(rawPayload.sections);
  const passageGroups = normalizePassageGroups(rawPayload.passageGroups);
  const questions = normalizeQuestions(rawPayload.questions, sections, passageGroups);
  const scoringConfig = buildScoringConfig(examStandard, sections, questions);

  const rawTotal = questions.reduce((sum, q) => sum + q.points, 0);
  const totalPoints = Math.round((rawTotal > 0 ? rawTotal : 10) * 100) / 100;
  const fallbackTitle =
    options.sourceFileName.replace(/\.pdf$/i, '') || 'Đề thi PDF';

  const exam: ExamSchema = {
    id: createId('exam'),
    title: asNonEmptyString(rawPayload.title, fallbackTitle),
    subject: asNonEmptyString(rawPayload.subject, 'Tổng hợp'),
    gradeLevel: asNonEmptyString(rawPayload.gradeLevel, 'THPT'),
    examStandard,
    durationMinutes,
    totalPoints,
    createdAt: now,
    updatedAt: now,
    sourceFileName: options.sourceFileName,
    sections,
    passageGroups,
    questions,
    scoringConfig,
  };

  const description = asOptionalString(rawPayload.description);
  if (description) exam.description = description;
  const instructions = asOptionalString(rawPayload.instructions);
  if (instructions) exam.instructions = instructions;

  const validation = validateExamSchema(exam);
  if (!validation.valid) {
    throw new AIGatewayError(
      `Cấu trúc đề thi chưa hợp lệ: ${validation.errors.slice(0, 3).join('; ')}`,
      'MALFORMED_RESPONSE',
    );
  }

  return validation.exam;
}

// ---------------------------------------------------------------------------
// Main Public PDF Parsing Entrypoint
// ---------------------------------------------------------------------------

export async function parseExamFromPdfs(
  options: ParseExamFromPdfsOptions,
): Promise<ExamSchema> {
  const config = options.config ?? getActiveAIProviderConfig();
  const model =
    config.model.trim() || AI_PROVIDER_PRESETS[config.provider].defaultModel;

  const emit = (stage: ParseStage, percent: number, message: string) => {
    options.onProgress?.({
      stage,
      percent,
      message,
      provider: config.provider,
      model,
    });
  };

  const apiKey = config.apiKey.trim();
  if (!apiKey && config.provider !== 'custom_openai_compatible') {
    const err = new AIGatewayError(
      'Vui lòng cấu hình API key trong Cài đặt AI trước khi phân tích đề thi PDF.',
      'INVALID_API_KEY',
    );
    emit('error', 0, err.message);
    throw err;
  }

  let analyzingEmitted = false;
  let structuringEmitted = false;
  let analyzingTimer: ReturnType<typeof setTimeout> | undefined;
  let structuringTimer: ReturnType<typeof setTimeout> | undefined;

  try {
    emit('reading_file', 10, 'Đang đọc file PDF...');

    validatePdfFile(options.examFile, 'Tệp đề thi PDF');
    if (options.answerKeyFile) {
      validatePdfFile(options.answerKeyFile, 'Tệp đáp án PDF');
    }

    const totalBytes =
      (options.examFile?.size ?? 0) + (options.answerKeyFile?.size ?? 0);
    if (totalBytes > MAX_TOTAL_PDF_BYTES) {
      throw new AIGatewayError(
        'Tổng dung lượng các tệp PDF vượt quá giới hạn 20 MB cho một lần phân tích.',
        'MALFORMED_PDF',
      );
    }

    const prompt = buildExamExtractionPrompt({
      hasAnswerKey: Boolean(options.answerKeyFile),
      examStandardHint: options.examStandardHint,
      durationMinutesHint: options.durationMinutesHint,
      sourceFileName: options.examFile.name,
      includeSchemaReminder: false,
    });
    const includeSchemaReminderPrompt = buildExamExtractionPrompt({
      hasAnswerKey: Boolean(options.answerKeyFile),
      examStandardHint: options.examStandardHint,
      durationMinutesHint: options.durationMinutesHint,
      sourceFileName: options.examFile.name,
      includeSchemaReminder: true,
    });

    analyzingTimer = setTimeout(() => {
      if (!analyzingEmitted) {
        analyzingEmitted = true;
        emit('analyzing', 55, 'Đang phân tích ma trận câu hỏi...');
      }
    }, 1800);

    structuringTimer = setTimeout(() => {
      if (!analyzingEmitted) {
        analyzingEmitted = true;
        emit('analyzing', 55, 'Đang phân tích ma trận câu hỏi...');
      }
      if (!structuringEmitted) {
        structuringEmitted = true;
        emit('structuring', 80, 'Đang tạo đáp án & lời giải...');
      }
    }, 5500);

    const parsedJson = await callProviderWithPdfs({
      config,
      examFile: options.examFile,
      answerKeyFile: options.answerKeyFile,
      prompt,
      includeSchemaReminderPrompt,
      onUploading: () => emit('uploading', 30, 'Đang gửi tài liệu lên AI...'),
    });

    if (analyzingTimer) clearTimeout(analyzingTimer);
    if (structuringTimer) clearTimeout(structuringTimer);

    if (!analyzingEmitted) {
      analyzingEmitted = true;
      emit('analyzing', 55, 'Đang phân tích ma trận câu hỏi...');
    }
    if (!structuringEmitted) {
      structuringEmitted = true;
      emit('structuring', 80, 'Đang tạo đáp án & lời giải...');
    }

    emit('validating', 95, 'Đang kiểm tra cấu trúc đề thi...');
    const exam = normalizeParsedExamPayload(parsedJson, {
      sourceFileName: options.examFile.name,
      examStandardHint: options.examStandardHint,
      durationMinutesHint: options.durationMinutesHint,
    });

    emit('complete', 100, 'Hoàn tất chuyển đổi đề thi!');
    return exam;
  } catch (error) {
    if (analyzingTimer) clearTimeout(analyzingTimer);
    if (structuringTimer) clearTimeout(structuringTimer);

    const message =
      error instanceof Error
        ? error.message
        : 'Đã xảy ra lỗi không xác định khi phân tích đề thi PDF.';
    emit('error', 0, message);
    throw error;
  }
}
