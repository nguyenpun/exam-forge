import { validateExamSchema } from './storage';
import type {
  BaseQuestion,
  EssayQuestion,
  ExamSchema,
  ExamSection,
  ExamStandard,
  GeminiModelId,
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

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const DEFAULT_MODEL: GeminiModelId = 'gemini-2.5-flash';
const MAX_PDF_BYTES = 20 * 1024 * 1024; // 20 MB per PDF inlineData limit
const MAX_TOTAL_PDF_BYTES = 20 * 1024 * 1024; // Combined inline payload limit
const BASE64_CHUNK_SIZE = 0x4000; // 16 KB chunks prevent call stack overflow
const MAX_RATE_LIMIT_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 700;

export interface ParseExamPdfOptions {
  examFile: File;
  answerKeyFile?: File | null;
  apiKey: string;
  model?: GeminiModelId;
  examStandardHint?: ExamStandard;
  durationMinutesHint?: number;
  onProgress?: (event: ParseProgressEvent) => void;
}

export class GeminiParserError extends Error {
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
    code: GeminiParserError['code'],
    status?: number,
  ) {
    super(message);
    this.name = 'GeminiParserError';
    this.code = code;
    this.status = status;
  }
}

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
      }>;
    };
    finishReason?: string;
  }>;
  promptFeedback?: {
    blockReason?: string;
    blockReasonMessage?: string;
  };
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

// ---------------------------------------------------------------------------
// OpenAPI 3.0 Response Schema (Gemini-compatible: no oneOf / additionalProperties)
// ---------------------------------------------------------------------------

const EXAM_EXTRACTION_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['title', 'subject', 'gradeLevel', 'examStandard', 'durationMinutes', 'sections', 'passageGroups', 'questions'],
  properties: {
    title: { type: 'STRING', description: 'Tên đề thi đầy đủ bằng tiếng Việt' },
    subject: { type: 'STRING', description: 'Môn học (VD: Toán, Ngữ văn, Tiếng Anh, Vật lí...)' },
    gradeLevel: { type: 'STRING', description: 'Khối lớp hoặc kỳ thi (VD: Lớp 12, THPT Quốc gia, V-SAT)' },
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
          content: {
            type: 'STRING',
            description: 'Nội dung ngữ liệu/đoạn đọc dùng chung (hỗ trợ Markdown, bảng Markdown và LaTeX $...$)',
          },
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
          prompt: {
            type: 'STRING',
            description: 'Đề bài câu hỏi (tiếng Việt chuẩn, công thức dùng LaTeX $...$/$$...$$, bảng dùng Markdown)',
          },
          points: { type: 'NUMBER' },
          passageGroupId: { type: 'STRING' },
          explanation: {
            type: 'STRING',
            description: 'Lời giải chi tiết từng bước bằng tiếng Việt',
          },
          difficulty: {
            type: 'STRING',
            enum: ['easy', 'medium', 'hard'],
          },
          tags: {
            type: 'ARRAY',
            items: { type: 'STRING' },
          },
          // MCQ fields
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
          // True/False fields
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
          // Short answer / Matching fields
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
            description: 'Danh sách cặp ghép đúng cho câu hỏi nối cột (matching)',
            items: {
              type: 'OBJECT',
              required: ['leftId', 'rightId'],
              properties: {
                leftId: { type: 'STRING' },
                rightId: { type: 'STRING' },
              },
            },
          },
          // Essay fields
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
// File & Base64 Helpers
// ---------------------------------------------------------------------------

function isPdfFile(file: File): boolean {
  const lowerName = file.name.toLowerCase();
  const mime = file.type.toLowerCase();
  return mime === 'application/pdf' || lowerName.endsWith('.pdf');
}

function validatePdfFile(file: File, label: string): void {
  if (!file || typeof file.size !== 'number') {
    throw new GeminiParserError(
      `${label} không hợp lệ. Vui lòng chọn một tệp PDF.`,
      'INVALID_INPUT',
    );
  }
  if (!isPdfFile(file)) {
    throw new GeminiParserError(
      `${label} ("${file.name}") không phải định dạng PDF (.pdf).`,
      'MALFORMED_PDF',
    );
  }
  if (file.size === 0) {
    throw new GeminiParserError(
      `${label} ("${file.name}") bị rỗng (0 byte). Vui lòng kiểm tra lại tệp.`,
      'MALFORMED_PDF',
    );
  }
  if (file.size > MAX_PDF_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    throw new GeminiParserError(
      `${label} ("${file.name}") có dung lượng ${sizeMb} MB, vượt quá giới hạn 20 MB của trình phân tích trực tiếp.`,
      'MALFORMED_PDF',
    );
  }
}

async function readFileAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer();
  }
  if (typeof FileReader !== 'undefined') {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) {
          resolve(reader.result);
        } else {
          reject(new Error('Không thể đọc dữ liệu nhị phân của tệp PDF.'));
        }
      };
      reader.onerror = () => {
        reject(reader.error ?? new Error('Lỗi đọc tệp PDF.'));
      };
      reader.readAsArrayBuffer(file);
    });
  }
  return new Response(file).arrayBuffer();
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunks: string[] = [];

  for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK_SIZE) {
    const slice = bytes.subarray(
      offset,
      Math.min(offset + BASE64_CHUNK_SIZE, bytes.length),
    );
    let chunkStr = '';
    for (let i = 0; i < slice.length; i += 1) {
      chunkStr += String.fromCharCode(slice[i] ?? 0);
    }
    chunks.push(chunkStr);
  }

  return btoa(chunks.join(''));
}

async function fileToPdfInlinePart(
  file: File,
  label: string,
): Promise<{ inlineData: { mimeType: 'application/pdf'; data: string } }> {
  validatePdfFile(file, label);
  let buffer: ArrayBuffer;
  try {
    buffer = await readFileAsArrayBuffer(file);
  } catch {
    throw new GeminiParserError(
      `Không thể đọc ${label} ("${file.name}"). Tệp có thể bị hỏng hoặc bị khóa quyền truy cập.`,
      'MALFORMED_PDF',
    );
  }

  if (buffer.byteLength === 0) {
    throw new GeminiParserError(
      `${label} ("${file.name}") không có dữ liệu.`,
      'MALFORMED_PDF',
    );
  }

  return {
    inlineData: {
      mimeType: 'application/pdf',
      data: arrayBufferToBase64(buffer),
    },
  };
}

// ---------------------------------------------------------------------------
// Prompt & API Request Helpers
// ---------------------------------------------------------------------------

function buildExtractionPrompt(options: {
  hasAnswerKey: boolean;
  examStandardHint?: ExamStandard;
  durationMinutesHint?: number;
  sourceFileName: string;
}): string {
  const standardText = options.examStandardHint
    ? `Chuẩn đề gợi ý: "${options.examStandardHint}" (ưu tiên dùng chuẩn này nếu phù hợp).`
    : 'Hãy tự nhận diện chuẩn đề: "moet_2025" (THPT/BGD 2025), "vsat" (V-SAT 150 điểm), hoặc "custom".';

  const durationText =
    options.durationMinutesHint && options.durationMinutesHint > 0
      ? `Thời gian làm bài gợi ý: ${options.durationMinutesHint} phút.`
      : 'Trích xuất đúng thời gian làm bài ghi trên đề (mặc định 60 phút nếu đề không ghi).';

  const answerKeyInstruction = options.hasAnswerKey
    ? 'Tài liệu PDF thứ hai là ĐÁP ÁN / HƯỚNG DẪN CHẤM chính thức. Hãy đối chiếu chính xác từng câu hỏi với tài liệu đáp án này để điền đáp án đúng, thang điểm, rubric và lời giải.'
    : 'Không có tệp đáp án đi kèm: hãy tự giải cẩn thận và chính xác từng câu hỏi để điền đáp án đúng và viết lời giải chi tiết từng bước bằng tiếng Việt.';

  return [
    `Bạn là chuyên gia số hóa đề thi Việt Nam (chuẩn Bộ GD&ĐT 2025 & V-SAT). Hãy phân tích toàn bộ tệp PDF đề thi ("${options.sourceFileName}") thành JSON có cấu trúc.`,
    standardText,
    durationText,
    answerKeyInstruction,
    '',
    'Quy tắc bắt buộc:',
    '1. Giữ nguyên tiếng Việt chính xác dấu câu, từ ngữ, ký hiệu.',
    '2. Mọi công thức Toán, Lý, Hóa, Sinh phải chuyển sang LaTeX: công thức trong dòng dùng $...$, công thức độc lập dùng $$...$$.',
    '3. Bảng biểu trong ngữ liệu hoặc đề bài phải chuyển sang bảng Markdown chuẩn (`| col1 | col2 |`).',
    '4. Nếu nhiều câu hỏi cùng dùng chung một đoạn văn bản, ngữ liệu đọc hiểu hoặc bối cảnh thí nghiệm, hãy tách ngữ liệu đó vào `passageGroups` (với `id` duy nhất như "pg-1", "pg-2") và gắn `passageGroupId` tương ứng cho các câu hỏi liên quan.',
    '5. Phân loại chính xác 4 dạng câu hỏi:',
    '   - `mcq`: Trắc nghiệm 4 lựa chọn A, B, C, D (`options` đủ 4 phần tử key A, B, C, D; `correctOption` là A/B/C/D).',
    '   - `true_false`: Trắc nghiệm Đúng/Sai 4 ý a, b, c, d (`statements` đủ 4 phần tử id a, b, c, d với `isTrue` boolean).',
    '   - `short_answer_or_matching`:',
    '       * `mode: "short_answer"` cho câu trả lời ngắn / điền số / điền từ (`correctAnswer` + `acceptedAnswers` gồm cả biến thể dấu chấm/dấu phẩy thập phân nếu là số, kèm `unit` nếu có).',
    '       * `mode: "matching"` cho câu nối cột (`leftColumn`, `rightColumn`, `correctPairs` dạng mảng `{ leftId, rightId }`).',
    '   - `essay`: Tự luận / Nghị luận (`rubric` chi tiết, `rubricCriteria`, `targetWordCount` nếu đề có yêu cầu số chữ, `sampleAnswer` gợi ý).',
    '6. Điền `explanation` giải thích chi tiết từng bước bằng tiếng Việt cho mỗi câu hỏi.',
    '7. Không bỏ sót câu hỏi nào trong đề thi.',
  ].join('\n');
}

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

async function fetchGeminiWithRetry(
  url: string,
  body: unknown,
): Promise<GeminiGenerateContentResponse> {
  let attempt = 0;

  while (true) {
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
    } catch {
      throw new GeminiParserError(
        'Không thể kết nối tới Gemini AI. Vui lòng kiểm tra kết nối mạng và thử lại.',
        'NETWORK_ERROR',
      );
    }

    let payload: GeminiGenerateContentResponse | null = null;
    const rawText = await response.text();
    if (rawText) {
      try {
        payload = JSON.parse(rawText) as GeminiGenerateContentResponse;
      } catch {
        payload = null;
      }
    }

    if (response.ok) {
      if (!payload) {
        throw new GeminiParserError(
          'Gemini trả về phản hồi không đúng định dạng JSON.',
          'MALFORMED_RESPONSE',
          response.status,
        );
      }
      return payload;
    }

    const apiMsg = payload?.error?.message ?? rawText ?? '';
    const lowerMsg = apiMsg.toLowerCase();

    if (response.status === 429 || response.status === 503) {
      if (attempt < MAX_RATE_LIMIT_RETRIES) {
        const retryHeaderMs = parseRetryAfterMs(
          response.headers?.get?.('retry-after') ?? null,
        );
        const backoffMs =
          retryHeaderMs ?? RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
        attempt += 1;
        await sleep(backoffMs);
        continue;
      }
      throw new GeminiParserError(
        'Gemini API đang quá tải hoặc vượt giới hạn tần suất (429). Vui lòng đợi vài giây rồi thử lại.',
        'RATE_LIMITED',
        response.status,
      );
    }

    if (
      response.status === 401 ||
      response.status === 403 ||
      lowerMsg.includes('api key') ||
      lowerMsg.includes('api_key_invalid') ||
      lowerMsg.includes('permission_denied')
    ) {
      throw new GeminiParserError(
        'API key Gemini không hợp lệ, đã hết hạn hoặc chưa được cấp quyền. Vui lòng kiểm tra lại.',
        'INVALID_API_KEY',
        response.status,
      );
    }

    if (
      response.status === 400 &&
      (lowerMsg.includes('pdf') ||
        lowerMsg.includes('document') ||
        lowerMsg.includes('unable to process') ||
        lowerMsg.includes('mime') ||
        lowerMsg.includes('payload'))
    ) {
      throw new GeminiParserError(
        'Tệp PDF bị lỗi, có mật khẩu bảo vệ hoặc không thể giải mã bởi Gemini. Vui lòng kiểm tra lại tệp PDF.',
        'MALFORMED_PDF',
        response.status,
      );
    }

    throw new GeminiParserError(
      apiMsg
        ? `Lỗi từ Gemini API (${response.status}): ${apiMsg}`
        : `Gemini API trả về lỗi HTTP ${response.status}.`,
      'API_ERROR',
      response.status,
    );
  }
}

function extractTextAndCheckFinish(
  response: GeminiGenerateContentResponse,
): string {
  if (response.promptFeedback?.blockReason) {
    throw new GeminiParserError(
      `Yêu cầu bị chặn bởi bộ lọc an toàn của Gemini (${response.promptFeedback.blockReason}).`,
      'API_ERROR',
    );
  }

  const candidate = response.candidates?.[0];
  if (!candidate) {
    throw new GeminiParserError(
      'Gemini không trả về kết quả nào cho đề thi này.',
      'MALFORMED_RESPONSE',
    );
  }

  if (candidate.finishReason === 'MAX_TOKENS') {
    throw new GeminiParserError(
      'Đề thi quá dài khiến phản hồi JSON từ Gemini bị cắt ngắn. Hãy thử lại với model gemini-2.5-pro hoặc tách đề nhỏ hơn.',
      'MALFORMED_RESPONSE',
    );
  }

  if (
    candidate.finishReason === 'SAFETY' ||
    candidate.finishReason === 'RECITATION'
  ) {
    throw new GeminiParserError(
      `Gemini dừng xử lý do chính sách nội dung (${candidate.finishReason}).`,
      'API_ERROR',
    );
  }

  const parts = candidate.content?.parts ?? [];
  const text = parts
    .map((part) => (typeof part.text === 'string' ? part.text : ''))
    .join('')
    .trim();

  if (!text) {
    throw new GeminiParserError(
      'Gemini trả về nội dung trống. Vui lòng thử lại.',
      'MALFORMED_RESPONSE',
    );
  }

  return text;
}

function parseJsonResponseText(rawText: string): unknown {
  let cleaned = rawText.trim();

  // Strip accidental markdown fences if Gemini ignores responseMimeType
  if (cleaned.startsWith('```')) {
    cleaned = cleaned
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
  }

  try {
    return JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      const sliced = cleaned.slice(firstBrace, lastBrace + 1);
      try {
        return JSON.parse(sliced);
      } catch {
        // Fall through to localized error
      }
    }
    throw new GeminiParserError(
      'Dữ liệu JSON do Gemini trả về bị lỗi cú pháp hoặc bị cắt ngang. Vui lòng thử phân tích lại.',
      'MALFORMED_RESPONSE',
    );
  }
}

// ---------------------------------------------------------------------------
// Sanitization & Schema Normalization
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown, fallback: string): string {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }
  return fallback;
}

function asOptionalString(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }
  return undefined;
}

function asPositiveNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Number(value.trim().replace(',', '.'));
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return fallback;
}

function asNonNegativeNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Number(value.trim().replace(',', '.'));
    if (Number.isFinite(parsed) && parsed >= 0) {
      return parsed;
    }
  }
  return fallback;
}

function createId(prefix: string, index?: number): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  const suffix = index !== undefined ? `${index}-${Date.now()}` : `${Date.now()}`;
  return `${prefix}-${suffix}`;
}

function normalizeExamStandard(
  raw: unknown,
  hint?: ExamStandard,
): ExamStandard {
  if (hint === 'moet_2025' || hint === 'vsat' || hint === 'custom') {
    return hint;
  }
  if (raw === 'moet_2025' || raw === 'vsat' || raw === 'custom') {
    return raw;
  }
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
      if (usedIds.has(id)) {
        id = `${id}-${index + 1}`;
      }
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
    result.push({
      id: 'sec-1',
      title: 'Phần I. Nội dung đề thi',
      order: 1,
    });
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
    if (usedIds.has(id)) {
      id = `${id}-${index + 1}`;
    }
    usedIds.add(id);

    const group: PassageGroup = {
      id,
      content,
    };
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
  base: Omit<McqQuestion, 'type' | 'options' | 'correctOption'>,
): McqQuestion {
  const keys: McqOptionKey[] = ['A', 'B', 'C', 'D'];
  const optionMap = new Map<McqOptionKey, string>();

  if (Array.isArray(raw.options)) {
    raw.options.forEach((opt, idx) => {
      if (isRecord(opt)) {
        const rawKey = String(opt.key ?? '')
          .trim()
          .toUpperCase();
        const key = keys.includes(rawKey as McqOptionKey)
          ? (rawKey as McqOptionKey)
          : keys[idx];
        if (key && !optionMap.has(key)) {
          optionMap.set(
            key,
            typeof opt.text === 'string' ? opt.text.trim() : '',
          );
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

  const rawCorrect = String(raw.correctOption ?? '')
    .trim()
    .toUpperCase();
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

function normalizeTrueFalseQuestion(
  raw: Record<string, unknown>,
  base: Omit<TrueFalseQuestion, 'type' | 'statements'>,
): TrueFalseQuestion {
  const ids: TrueFalseStatementId[] = ['a', 'b', 'c', 'd'];
  const stmtMap = new Map<TrueFalseStatementId, { text: string; isTrue: boolean }>();

  if (Array.isArray(raw.statements)) {
    raw.statements.forEach((stmt, idx) => {
      if (!isRecord(stmt)) return;
      const rawId = String(stmt.id ?? '')
        .trim()
        .toLowerCase();
      const id = ids.includes(rawId as TrueFalseStatementId)
        ? (rawId as TrueFalseStatementId)
        : ids[idx];
      if (id && !stmtMap.has(id)) {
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

function normalizeMatchingItems(
  rawItems: unknown,
  defaultPrefix: string,
): MatchingItem[] {
  if (!Array.isArray(rawItems)) return [];
  const items: MatchingItem[] = [];
  rawItems.forEach((item, idx) => {
    if (!isRecord(item)) return;
    const id = asNonEmptyString(item.id, `${defaultPrefix}${idx + 1}`);
    const label = asNonEmptyString(item.label, `${defaultPrefix} ${idx + 1}`);
    items.push({ id, label });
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
      if (leftId && rightId) {
        pairs[leftId] = rightId;
      }
    });
  } else if (isRecord(rawPairs)) {
    Object.entries(rawPairs).forEach(([leftId, rightVal]) => {
      if (typeof rightVal === 'string' && rightVal.trim().length > 0) {
        pairs[leftId] = rightVal.trim();
      }
    });
  }

  if (
    Object.keys(pairs).length === 0 &&
    leftColumn.length > 0 &&
    rightColumn.length > 0
  ) {
    leftColumn.forEach((left, idx) => {
      const right = rightColumn[idx];
      if (right) {
        pairs[left.id] = right.id;
      }
    });
  }

  return pairs;
}

function normalizeShortAnswerOrMatchingQuestion(
  raw: Record<string, unknown>,
  base: Omit<ShortAnswerQuestion, 'type' | 'mode' | 'correctAnswer' | 'acceptedAnswers'>,
): ShortAnswerQuestion | MatchingQuestion {
  const looksLikeMatching =
    raw.mode === 'matching' ||
    (Array.isArray(raw.leftColumn) && raw.leftColumn.length > 0);

  if (looksLikeMatching) {
    let leftColumn = normalizeMatchingItems(raw.leftColumn, '');
    let rightColumn = normalizeMatchingItems(raw.rightColumn, 'R');

    if (leftColumn.length === 0) {
      leftColumn = [
        { id: '1', label: 'Mục 1' },
        { id: '2', label: 'Mục 2' },
      ];
    }
    if (rightColumn.length === 0) {
      rightColumn = [
        { id: 'A', label: 'Lựa chọn A' },
        { id: 'B', label: 'Lựa chọn B' },
      ];
    }

    const correctPairs = normalizeCorrectPairs(
      raw.correctPairs,
      leftColumn,
      rightColumn,
    );

    return {
      ...base,
      type: 'short_answer_or_matching',
      mode: 'matching',
      leftColumn,
      rightColumn,
      correctPairs,
    };
  }

  const rawAccepted: string[] = Array.isArray(raw.acceptedAnswers)
    ? raw.acceptedAnswers
        .filter((v): v is string => typeof v === 'string')
        .map((v) => v.trim())
        .filter((v) => v.length > 0)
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
  base: Omit<EssayQuestion, 'type' | 'rubric'>,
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

  if (
    typeof raw.targetWordCount === 'number' &&
    Number.isFinite(raw.targetWordCount) &&
    raw.targetWordCount > 0
  ) {
    question.targetWordCount = Math.round(raw.targetWordCount);
  }
  if (
    typeof raw.minWordCount === 'number' &&
    Number.isFinite(raw.minWordCount) &&
    raw.minWordCount > 0
  ) {
    question.minWordCount = Math.round(raw.minWordCount);
  }
  if (
    typeof raw.maxWordCount === 'number' &&
    Number.isFinite(raw.maxWordCount) &&
    raw.maxWordCount > 0
  ) {
    question.maxWordCount = Math.round(raw.maxWordCount);
  }
  if (Array.isArray(raw.rubricCriteria)) {
    const criteria = raw.rubricCriteria
      .filter((c): c is string => typeof c === 'string')
      .map((c) => c.trim())
      .filter((c) => c.length > 0);
    if (criteria.length > 0) {
      question.rubricCriteria = criteria;
    }
  }
  const sampleAnswer = asOptionalString(raw.sampleAnswer);
  if (sampleAnswer) {
    question.sampleAnswer = sampleAnswer;
  }

  return question;
}

function normalizeQuestions(
  rawQuestions: unknown,
  sections: ExamSection[],
  passageGroups: PassageGroup[],
): Question[] {
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
    throw new GeminiParserError(
      'Không trích xuất được câu hỏi nào từ tệp PDF. Tệp có thể là ảnh quét quá mờ hoặc không chứa đề thi.',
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
    if (usedQuestionIds.has(id)) {
      id = `${id}-${idx + 1}`;
    }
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

    const base: Omit<BaseQuestion, 'type'> = {
      id,
      sectionId,
      order,
      prompt,
      points: points > 0 ? points : defaultPts,
      ...(asOptionalString(raw.questionNumber)
        ? { questionNumber: asOptionalString(raw.questionNumber) }
        : { questionNumber: `Câu ${normalized.length + 1}` }),
      ...(asOptionalString(raw.passageGroupId) &&
      passageIds.has(asOptionalString(raw.passageGroupId)!)
        ? { passageGroupId: asOptionalString(raw.passageGroupId) }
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
    throw new GeminiParserError(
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
    const sectionQuestions = questions.filter(
      (q) => q.sectionId === section.id,
    );
    const rawSum = sectionQuestions.reduce((sum, q) => sum + q.points, 0);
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

function sanitizeParsedExam(
  rawPayload: unknown,
  options: ParseExamPdfOptions,
): ExamSchema {
  if (!isRecord(rawPayload)) {
    throw new GeminiParserError(
      'Cấu trúc dữ liệu đề thi trả về từ Gemini không hợp lệ.',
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
  const questions = normalizeQuestions(
    rawPayload.questions,
    sections,
    passageGroups,
  );
  const scoringConfig = buildScoringConfig(examStandard, sections, questions);

  const rawTotalPoints = questions.reduce((sum, q) => sum + q.points, 0);
  const totalPoints =
    Math.round((rawTotalPoints > 0 ? rawTotalPoints : 10) * 100) / 100;

  const fallbackTitle = options.examFile.name.replace(/\.pdf$/i, '') || 'Đề thi PDF';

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
    sourceFileName: options.examFile.name,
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
    throw new GeminiParserError(
      `Cấu trúc đề thi chưa hợp lệ sau khi chuẩn hóa: ${validation.errors.slice(0, 3).join('; ')}`,
      'MALFORMED_RESPONSE',
    );
  }

  return validation.exam;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function validateGeminiApiKey(
  apiKey: string,
  model: GeminiModelId = DEFAULT_MODEL,
): Promise<{ valid: boolean; message: string }> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    return {
      valid: false,
      message: 'Vui lòng nhập Gemini API key trước khi kiểm tra.',
    };
  }

  const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(trimmedKey)}`;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text: 'Reply with OK' }],
          },
        ],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 8,
        },
      }),
    });

    if (response.ok) {
      return {
        valid: true,
        message: `Kết nối Gemini (${model}) thành công!`,
      };
    }

    if (response.status === 429) {
      return {
        valid: false,
        message:
          'API key hợp lệ nhưng đang bị giới hạn tần suất (429). Vui lòng thử lại sau ít phút.',
      };
    }

    if (
      response.status === 400 ||
      response.status === 401 ||
      response.status === 403
    ) {
      return {
        valid: false,
        message:
          'API key không hợp lệ hoặc không có quyền truy cập model này.',
      };
    }

    return {
      valid: false,
      message: `Không thể xác thực API key (HTTP ${response.status}).`,
    };
  } catch {
    return {
      valid: false,
      message:
        'Không thể kết nối tới máy chủ Gemini. Vui lòng kiểm tra kết nối mạng.',
    };
  }
}

export async function parseExamPdf(
  options: ParseExamPdfOptions,
): Promise<ExamSchema> {
  const model: GeminiModelId = options.model ?? DEFAULT_MODEL;
  const trimmedKey = options.apiKey.trim();

  const emit = (
    stage: ParseStage,
    percent: number,
    message: string,
    detail?: string,
  ) => {
    options.onProgress?.({
      stage,
      percent,
      message,
      model,
      ...(detail ? { detail } : {}),
    });
  };

  if (!trimmedKey) {
    const err = new GeminiParserError(
      'Vui lòng nhập Gemini API key để phân tích đề thi PDF.',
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
    emit('reading_file', 10, 'Đang đọc các trang PDF...');

    const totalBytes =
      (options.examFile?.size ?? 0) + (options.answerKeyFile?.size ?? 0);
    if (totalBytes > MAX_TOTAL_PDF_BYTES) {
      throw new GeminiParserError(
        'Tổng dung lượng các tệp PDF vượt quá giới hạn 20 MB cho một lần phân tích.',
        'MALFORMED_PDF',
      );
    }

    const parts: Array<
      | { text: string }
      | { inlineData: { mimeType: 'application/pdf'; data: string } }
    > = [];

    const examPdfPart = await fileToPdfInlinePart(
      options.examFile,
      'Tệp đề thi PDF',
    );
    parts.push(examPdfPart);

    if (options.answerKeyFile) {
      const answerKeyPart = await fileToPdfInlinePart(
        options.answerKeyFile,
        'Tệp đáp án PDF',
      );
      parts.push(answerKeyPart);
    }

    const prompt = buildExtractionPrompt({
      hasAnswerKey: Boolean(options.answerKeyFile),
      examStandardHint: options.examStandardHint,
      durationMinutesHint: options.durationMinutesHint,
      sourceFileName: options.examFile.name,
    });
    parts.push({ text: prompt });

    emit('uploading', 30, 'Đang gửi tài liệu lên Gemini AI...');

    analyzingTimer = setTimeout(() => {
      if (!analyzingEmitted) {
        analyzingEmitted = true;
        emit('analyzing', 55, 'Đang trích xuất ma trận câu hỏi và ngữ liệu...');
      }
    }, 1800);

    structuringTimer = setTimeout(() => {
      if (!analyzingEmitted) {
        analyzingEmitted = true;
        emit('analyzing', 55, 'Đang trích xuất ma trận câu hỏi và ngữ liệu...');
      }
      if (!structuringEmitted) {
        structuringEmitted = true;
        emit('structuring', 80, 'Đang tạo đáp án & lời giải chi tiết...');
      }
    }, 5500);

    const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(trimmedKey)}`;
    const requestBody = {
      contents: [
        {
          role: 'user',
          parts,
        },
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
        responseSchema: EXAM_EXTRACTION_RESPONSE_SCHEMA,
      },
    };

    const apiResponse = await fetchGeminiWithRetry(endpoint, requestBody);

    if (analyzingTimer) clearTimeout(analyzingTimer);
    if (structuringTimer) clearTimeout(structuringTimer);

    if (!analyzingEmitted) {
      analyzingEmitted = true;
      emit('analyzing', 55, 'Đang trích xuất ma trận câu hỏi và ngữ liệu...');
    }
    if (!structuringEmitted) {
      structuringEmitted = true;
      emit('structuring', 80, 'Đang tạo đáp án & lời giải chi tiết...');
    }

    const rawJsonText = extractTextAndCheckFinish(apiResponse);
    const parsedJson = parseJsonResponseText(rawJsonText);

    emit('validating', 95, 'Đang kiểm tra cấu trúc đề thi...');
    const exam = sanitizeParsedExam(parsedJson, options);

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
