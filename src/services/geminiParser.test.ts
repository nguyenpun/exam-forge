import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GeminiParserError,
  parseExamPdf,
  validateGeminiApiKey,
} from './geminiParser';
import { evaluateEssayWithAI } from './essayGrader';
import { validateExamSchema } from './storage';
import type { EssayQuestion, ParseProgressEvent } from '../types/exam';

function createPdfFile(name = 'de-thi.pdf', sizeBytes = 256): File {
  const bytes = new Uint8Array(sizeBytes);
  bytes.set([0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
  return new File([bytes], name, { type: 'application/pdf' });
}

function makeSampleGeminiExamPayload() {
  return {
    title: 'Đề thi thử THPT Quốc gia 2025 - Tổng hợp',
    subject: 'Toán & Ngữ văn',
    gradeLevel: 'Lớp 12',
    examStandard: 'moet_2025',
    durationMinutes: 90,
    sections: [
      { id: 'sec-1', title: 'Phần I. Trắc nghiệm nhiều lựa chọn', order: 1 },
      { id: 'sec-2', title: 'Phần II. Đúng / Sai', order: 2 },
      { id: 'sec-3', title: 'Phần III. Trả lời ngắn & Nối cột', order: 3 },
      { id: 'sec-4', title: 'Phần IV. Tự luận', order: 4 },
    ],
    passageGroups: [
      {
        id: 'pg-1',
        title: 'Ngữ liệu đọc hiểu',
        content: 'Bảng số liệu:\n\n| Năm | Giá trị |\n| --- | --- |\n| 2024 | $10^2$ |',
        source: 'Tư liệu minh họa',
      },
    ],
    questions: [
      {
        id: 'q-1',
        sectionId: 'sec-1',
        order: 1,
        type: 'mcq',
        prompt: 'Tính đạo hàm của hàm số $y = x^2 + 3x$.',
        points: 0.25,
        options: [
          { key: 'A', text: '$2x + 3$' },
          { key: 'B', text: '$x^2 + 3$' },
          { key: 'C', text: '$2x$' },
          { key: 'D', text: '$3x + 2$' },
        ],
        correctOption: 'A',
        explanation: 'Áp dụng công thức $(x^n)\' = nx^{n-1}$.',
      },
      {
        id: 'q-2',
        sectionId: 'sec-2',
        order: 2,
        type: 'true_false',
        passageGroupId: 'pg-1',
        prompt: 'Xét các mệnh đề sau dựa vào ngữ liệu:',
        points: 1,
        statements: [
          { id: 'a', text: 'Giá trị năm 2024 là $100$.', isTrue: true },
          { id: 'b', text: 'Giá trị năm 2024 là $10$.', isTrue: false },
          { id: 'c', text: '$10^2 = 10 \\times 10$.', isTrue: true },
          { id: 'd', text: 'Bảng có 3 cột.', isTrue: false },
        ],
        explanation: '$10^2 = 100$ và bảng có 2 cột.',
      },
      {
        id: 'q-3',
        sectionId: 'sec-3',
        order: 3,
        type: 'short_answer_or_matching',
        mode: 'short_answer',
        prompt: 'Tính $\\int_0^1 2x\\,dx$.',
        points: 0.5,
        correctAnswer: '1',
        acceptedAnswers: ['1', '1.0', '1,0'],
        numericTolerance: 0.01,
      },
      {
        id: 'q-4',
        sectionId: 'sec-3',
        order: 4,
        type: 'short_answer_or_matching',
        mode: 'matching',
        prompt: 'Ghép khái niệm ở cột trái với định nghĩa ở cột phải.',
        points: 0.5,
        leftColumn: [
          { id: '1', label: 'Đạo hàm bậc 1' },
          { id: '2', label: 'Tích phân' },
        ],
        rightColumn: [
          { id: 'A', label: 'Tốc độ biến thiên tức thời' },
          { id: 'B', label: 'Diện tích hình thang cong' },
        ],
        correctPairs: [
          { leftId: '1', rightId: 'A' },
          { leftId: '2', rightId: 'B' },
        ],
      },
      {
        id: 'q-5',
        sectionId: 'sec-4',
        order: 5,
        type: 'essay',
        passageGroupId: 'pg-1',
        prompt: 'Viết đoạn văn khoảng 200 chữ bàn về tinh thần tự học.',
        points: 2,
        targetWordCount: 200,
        rubric: 'Đảm bảo đúng dung lượng, luận điểm rõ ràng, dẫn chứng thuyết phục.',
      },
    ],
  };
}

describe('geminiParser & essayGrader', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('validateGeminiApiKey', () => {
    it('rejects empty API keys without calling fetch', async () => {
      const fetchSpy = vi.fn();
      globalThis.fetch = fetchSpy as unknown as typeof fetch;

      const res = await validateGeminiApiKey('   ');
      expect(res.valid).toBe(false);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('returns valid: true when Gemini responds 200', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }), {
          status: 200,
        }),
      ) as unknown as typeof fetch;

      const res = await validateGeminiApiKey('AIza-test-key', 'gemini-2.5-flash');
      expect(res.valid).toBe(true);
      expect(res.message).toContain('gemini-2.5-flash');
    });

    it('returns valid: false on 403 invalid key', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message: 'API key not valid' } }), {
          status: 403,
        }),
      ) as unknown as typeof fetch;

      const res = await validateGeminiApiKey('bad-key');
      expect(res.valid).toBe(false);
      expect(res.message).toContain('không hợp lệ');
    });
  });

  describe('parseExamPdf', () => {
    it('parses exam + answer key PDFs, emits all progress stages, and passes validateExamSchema', async () => {
      const payload = makeSampleGeminiExamPayload();
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            candidates: [
              {
                finishReason: 'STOP',
                content: {
                  parts: [{ text: JSON.stringify(payload) }],
                },
              },
            ],
          }),
          { status: 200 },
        ),
      );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const events: ParseProgressEvent[] = [];
      const exam = await parseExamPdf({
        examFile: createPdfFile('de-toan.pdf', 70_000),
        answerKeyFile: createPdfFile('dap-an.pdf', 1024),
        apiKey: 'AIza-valid-key',
        model: 'gemini-2.5-flash',
        examStandardHint: 'moet_2025',
        durationMinutesHint: 90,
        onProgress: (e) => events.push(e),
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [, reqInit] = fetchMock.mock.calls[0] as [string, RequestInit];
      const parsedBody = JSON.parse(String(reqInit.body)) as {
        contents: Array<{ parts: Array<{ inlineData?: { mimeType: string; data: string }; text?: string }> }>;
      };
      const parts = parsedBody.contents[0]?.parts ?? [];
      expect(parts).toHaveLength(3);
      expect(parts[0]?.inlineData?.mimeType).toBe('application/pdf');
      expect(parts[1]?.inlineData?.mimeType).toBe('application/pdf');
      expect(parts[2]?.text).toContain('ĐÁP ÁN');

      expect(events.map((e) => e.stage)).toEqual([
        'reading_file',
        'uploading',
        'analyzing',
        'structuring',
        'validating',
        'complete',
      ]);
      expect(events.map((e) => e.percent)).toEqual([10, 30, 55, 80, 95, 100]);

      const validation = validateExamSchema(exam);
      expect(validation.valid).toBe(true);
      expect(exam.questions).toHaveLength(5);

      const matchingQ = exam.questions[3];
      expect(matchingQ?.type).toBe('short_answer_or_matching');
      if (matchingQ?.type === 'short_answer_or_matching' && matchingQ.mode === 'matching') {
        expect(matchingQ.correctPairs).toEqual({ '1': 'A', '2': 'B' });
      } else {
        throw new Error('Expected matching question');
      }
    });

    it('rejects empty PDFs and non-PDF files with Vietnamese errors', async () => {
      const emptyPdf = new File([], 'empty.pdf', { type: 'application/pdf' });
      await expect(
        parseExamPdf({ examFile: emptyPdf, apiKey: 'AIza-test' }),
      ).rejects.toThrow(/rỗng/);

      const txtFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
      await expect(
        parseExamPdf({ examFile: txtFile, apiKey: 'AIza-test' }),
      ).rejects.toThrow(/PDF/);
    });

    it('retries up to 2 times on 429 rate limit and succeeds when 3rd attempt returns 200', async () => {
      const payload = makeSampleGeminiExamPayload();
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { message: 'Quota exceeded' } }), {
            status: 429,
            headers: { 'retry-after': '0.05' },
          }),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { message: 'Quota exceeded' } }), {
            status: 429,
            headers: { 'retry-after': '0.05' },
          }),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              candidates: [
                {
                  finishReason: 'STOP',
                  content: { parts: [{ text: JSON.stringify(payload) }] },
                },
              ],
            }),
            { status: 200 },
          ),
        );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const exam = await parseExamPdf({
        examFile: createPdfFile('exam.pdf'),
        apiKey: 'AIza-test',
      });

      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(exam.questions).toHaveLength(5);
    });

    it('throws localized error on invalid API key (401) and malformed JSON', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message: 'API_KEY_INVALID' } }), {
          status: 401,
        }),
      ) as unknown as typeof fetch;

      await expect(
        parseExamPdf({ examFile: createPdfFile(), apiKey: 'bad' }),
      ).rejects.toMatchObject({
        name: 'GeminiParserError',
        code: 'INVALID_API_KEY',
      } satisfies Partial<GeminiParserError>);

      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            candidates: [
              {
                finishReason: 'STOP',
                content: { parts: [{ text: '{"title": "Truncated...' }] },
              },
            ],
          }),
          { status: 200 },
        ),
      ) as unknown as typeof fetch;

      await expect(
        parseExamPdf({ examFile: createPdfFile(), apiKey: 'AIza-test' }),
      ).rejects.toMatchObject({
        name: 'GeminiParserError',
        code: 'MALFORMED_RESPONSE',
      } satisfies Partial<GeminiParserError>);
    });
  });

  describe('evaluateEssayWithAI', () => {
    const sampleEssayQuestion: EssayQuestion = {
      id: 'q-essay-1',
      sectionId: 'sec-4',
      order: 1,
      type: 'essay',
      prompt: 'Viết đoạn văn nghị luận khoảng 200 chữ về giá trị của tinh thần tự học.',
      points: 2,
      targetWordCount: 200,
      rubric: 'Đúng hình thức đoạn văn, xác định đúng vấn đề tự học, lập luận chặt chẽ, dẫn chứng tiêu biểu.',
      rubricCriteria: ['tự học', 'kiên trì', 'thành công'],
    };

    it('returns 0 points cleanly for empty student responses', async () => {
      const result = await evaluateEssayWithAI({
        question: sampleEssayQuestion,
        studentResponse: '   ',
        apiKey: 'AIza-test',
      });

      expect(result.overallScore).toBe(0);
      expect(result.wordCount).toBe(0);
      expect(result.maxScore).toBe(2);
      expect(result.criteria.formatAndWordCount.criterion).toBe('format_and_word_count');
    });

    it('falls back to heuristic evaluation when apiKey is missing', async () => {
      const result = await evaluateEssayWithAI({
        question: sampleEssayQuestion,
        studentResponse:
          'Tinh thần tự học là chìa khóa quan trọng dẫn tới thành công bền vững. Vì vậy, mỗi học sinh cần chủ động tìm tòi tri thức và kiên trì rèn luyện hằng ngày. Ví dụ, nhiều tấm gương vượt khó đã tự học để đạt kết quả xuất sắc. Tóm lại, tự học giúp chúng ta làm chủ tương lai.',
      });

      expect(result.evaluatedBy).toBe('heuristic');
      expect(result.overallScore).toBeGreaterThan(0);
      expect(result.overallScore).toBeLessThanOrEqual(sampleEssayQuestion.points);
      expect(result.criteria.formatAndWordCount.label).toBe('Hình thức & Dung lượng');
      expect(result.criteria.thesisIdentification.label).toBe('Xác định vấn đề & Luận điểm');
      expect(result.criteria.argumentationAndEvidence.label).toBe('Lập luận & Dẫn chứng');
      expect(result.criteria.expressionAndCreativity.label).toBe('Diễn đạt & Sáng tạo');
    });

    it('uses Gemini response when available and caps scores at question.points', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        formatAndWordCount: { score: 0.3, comment: 'Đủ dung lượng.' },
                        thesisIdentification: { score: 0.5, comment: 'Đúng trọng tâm.' },
                        argumentationAndEvidence: { score: 0.7, comment: 'Lập luận tốt.' },
                        expressionAndCreativity: { score: 99, comment: 'Sáng tạo.' },
                        feedback: 'Bài viết mạch lạc và thuyết phục.',
                        strengths: ['Luận điểm rõ ràng'],
                        improvements: ['Thêm dẫn chứng thực tế'],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        ),
      ) as unknown as typeof fetch;

      const result = await evaluateEssayWithAI({
        question: sampleEssayQuestion,
        studentResponse: 'Tự học là yếu tố quyết định giúp con người phát triển bản thân không ngừng.',
        apiKey: 'AIza-valid',
      });

      expect(result.evaluatedBy).toBe('gemini');
      expect(result.overallScore).toBeLessThanOrEqual(sampleEssayQuestion.points);
      expect(result.criteria.expressionAndCreativity.score).toBeLessThanOrEqual(
        result.criteria.expressionAndCreativity.maxScore,
      );
      expect(result.feedback).toContain('mạch lạc');
    });

    it('falls back to heuristic evaluation when Gemini API errors', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message: 'Server error' } }), {
          status: 500,
        }),
      ) as unknown as typeof fetch;

      const result = await evaluateEssayWithAI({
        question: sampleEssayQuestion,
        studentResponse: 'Tinh thần tự học giúp mỗi người tiến bộ mỗi ngày.',
        apiKey: 'AIza-valid',
      });

      expect(result.evaluatedBy).toBe('heuristic');
      expect(result.feedback).toContain('rubric');
    });
  });
});
