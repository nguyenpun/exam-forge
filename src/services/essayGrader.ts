import type {
  EssayCriterionKey,
  EssayCriterionScore,
  EssayEvaluation,
  EssayQuestion,
  GeminiModelId,
} from '../types/exam';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const DEFAULT_MODEL: GeminiModelId = 'gemini-2.5-flash';

export interface EvaluateEssayOptions {
  question: EssayQuestion;
  studentResponse: string;
  apiKey?: string;
  model?: GeminiModelId;
  passageContent?: string;
}

const CRITERION_META: Record<
  EssayCriterionKey,
  { label: string; weight: number }
> = {
  format_and_word_count: {
    label: 'Hình thức & Dung lượng',
    weight: 0.15,
  },
  thesis_identification: {
    label: 'Xác định vấn đề & Luận điểm',
    weight: 0.25,
  },
  argumentation_and_evidence: {
    label: 'Lập luận & Dẫn chứng',
    weight: 0.35,
  },
  expression_and_creativity: {
    label: 'Diễn đạt & Sáng tạo',
    weight: 0.25,
  },
};

const ESSAY_GRADING_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: [
    'formatAndWordCount',
    'thesisIdentification',
    'argumentationAndEvidence',
    'expressionAndCreativity',
    'feedback',
    'strengths',
    'improvements',
  ],
  properties: {
    formatAndWordCount: {
      type: 'OBJECT',
      required: ['score', 'comment'],
      properties: {
        score: { type: 'NUMBER' },
        comment: { type: 'STRING' },
      },
    },
    thesisIdentification: {
      type: 'OBJECT',
      required: ['score', 'comment'],
      properties: {
        score: { type: 'NUMBER' },
        comment: { type: 'STRING' },
      },
    },
    argumentationAndEvidence: {
      type: 'OBJECT',
      required: ['score', 'comment'],
      properties: {
        score: { type: 'NUMBER' },
        comment: { type: 'STRING' },
      },
    },
    expressionAndCreativity: {
      type: 'OBJECT',
      required: ['score', 'comment'],
      properties: {
        score: { type: 'NUMBER' },
        comment: { type: 'STRING' },
      },
    },
    feedback: { type: 'STRING' },
    strengths: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
    improvements: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
  },
} as const;

const VIETNAMESE_STOPWORDS = new Set([
  'và',
  'của',
  'là',
  'có',
  'trong',
  'cho',
  'với',
  'được',
  'không',
  'một',
  'những',
  'các',
  'này',
  'đó',
  'khi',
  'về',
  'từ',
  'như',
  'để',
  'trên',
  'dưới',
  'theo',
  'bài',
  'viết',
  'đoạn',
  'văn',
  'câu',
  'hãy',
  'anh',
  'chị',
  'em',
  'học',
  'sinh',
  'trình',
  'bày',
  'nêu',
  'phân',
  'tích',
  'cảm',
  'nhận',
  'điểm',
  'tiêu',
  'chí',
  'khoảng',
  'chữ',
]);

const ARGUMENT_CONNECTORS = [
  'vì vậy',
  'do đó',
  'tuy nhiên',
  'bởi vì',
  'thứ nhất',
  'thứ hai',
  'ví dụ',
  'dẫn chứng',
  'chứng minh',
  'qua đó',
  'từ đó',
  'bên cạnh đó',
  'hơn nữa',
  'mặt khác',
  'tóm lại',
  'như vậy',
  'có thể thấy',
  'thực tế',
  'không chỉ',
  'mà còn',
];

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

function computeCriterionMaxScores(totalMaxScore: number): {
  formatAndWordCount: number;
  thesisIdentification: number;
  argumentationAndEvidence: number;
  expressionAndCreativity: number;
} {
  const safeTotal =
    Number.isFinite(totalMaxScore) && totalMaxScore > 0 ? totalMaxScore : 2;

  const formatMax = round2(safeTotal * CRITERION_META.format_and_word_count.weight);
  const thesisMax = round2(safeTotal * CRITERION_META.thesis_identification.weight);
  const exprMax = round2(safeTotal * CRITERION_META.expression_and_creativity.weight);
  const argMax = round2(Math.max(0, safeTotal - formatMax - thesisMax - exprMax));

  return {
    formatAndWordCount: formatMax,
    thesisIdentification: thesisMax,
    argumentationAndEvidence: argMax,
    expressionAndCreativity: exprMax,
  };
}

function buildEmptyEssayEvaluation(
  maxScore: number,
  targetWordCount?: number,
): EssayEvaluation {
  const maxes = computeCriterionMaxScores(maxScore);
  const targetNote = targetWordCount
    ? ` (yêu cầu khoảng ${targetWordCount} chữ)`
    : '';

  return {
    criteria: {
      formatAndWordCount: {
        criterion: 'format_and_word_count',
        label: CRITERION_META.format_and_word_count.label,
        score: 0,
        maxScore: maxes.formatAndWordCount,
        comment: 'Chưa có bài làm để đánh giá hình thức và dung lượng.',
      },
      thesisIdentification: {
        criterion: 'thesis_identification',
        label: CRITERION_META.thesis_identification.label,
        score: 0,
        maxScore: maxes.thesisIdentification,
        comment: 'Chưa xác định được luận điểm do bài làm bị bỏ trống.',
      },
      argumentationAndEvidence: {
        criterion: 'argumentation_and_evidence',
        label: CRITERION_META.argumentation_and_evidence.label,
        score: 0,
        maxScore: maxes.argumentationAndEvidence,
        comment: 'Chưa có nội dung lập luận và dẫn chứng.',
      },
      expressionAndCreativity: {
        criterion: 'expression_and_creativity',
        label: CRITERION_META.expression_and_creativity.label,
        score: 0,
        maxScore: maxes.expressionAndCreativity,
        comment: 'Chưa có dữ liệu diễn đạt để chấm điểm.',
      },
    },
    overallScore: 0,
    maxScore,
    wordCount: 0,
    feedback: 'Thí sinh chưa nhập nội dung bài làm cho câu hỏi tự luận này.',
    strengths: [],
    improvements: [
      `Cần viết bài trả lời đầy đủ trọng tâm đề bài${targetNote}.`,
      'Nêu rõ luận điểm chính, triển khai lập luận mạch lạc và bổ sung dẫn chứng cụ thể.',
    ],
    evaluatedBy: 'heuristic',
  };
}

function extractKeywords(sourceText: string): string[] {
  const normalized = sourceText
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ');
  const tokens = normalized
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !VIETNAMESE_STOPWORDS.has(t));

  return Array.from(new Set(tokens)).slice(0, 30);
}

function evaluateEssayHeuristically(
  options: EvaluateEssayOptions,
  fallbackReason?: string,
): EssayEvaluation {
  const { question, studentResponse } = options;
  const maxScore =
    Number.isFinite(question.points) && question.points > 0
      ? question.points
      : 2;
  const wordCount = countWords(studentResponse);

  if (wordCount === 0) {
    return buildEmptyEssayEvaluation(maxScore, question.targetWordCount);
  }

  const maxes = computeCriterionMaxScores(maxScore);
  const lowerResponse = studentResponse.toLowerCase();
  const sentences = studentResponse
    .split(/[.!?…\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 8);
  const paragraphs = studentResponse
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  // 1. Format & Word Count
  const targetWords =
    question.targetWordCount ??
    question.minWordCount ??
    (maxScore >= 4 ? 400 : 180);
  const minWords = question.minWordCount ?? Math.round(targetWords * 0.65);
  const maxWords = question.maxWordCount ?? Math.round(targetWords * 1.45);

  let formatRatio = 0.5;
  let formatComment = '';
  if (wordCount < Math.max(20, Math.round(minWords * 0.4))) {
    formatRatio = 0.25;
    formatComment = `Bài viết còn quá ngắn (${wordCount} từ), chưa đạt mức dung lượng tối thiểu (${minWords} từ).`;
  } else if (wordCount < minWords) {
    formatRatio = 0.6;
    formatComment = `Dung lượng ${wordCount} từ, hơi ngắn so với định hướng khoảng ${targetWords} từ.`;
  } else if (wordCount > maxWords) {
    formatRatio = 0.8;
    formatComment = `Dung lượng ${wordCount} từ, hơi dài hơn giới hạn khuyến nghị (${maxWords} từ).`;
  } else {
    formatRatio = sentences.length >= 3 ? 0.95 : 0.75;
    formatComment = `Dung lượng hợp lý (${wordCount} từ), bố cục ${paragraphs.length > 1 ? `${paragraphs.length} đoạn` : 'đoạn văn'} rõ ràng.`;
  }
  const formatScore = round2(
    clamp(maxes.formatAndWordCount * formatRatio, 0, maxes.formatAndWordCount),
  );

  // 2. Thesis Identification (keyword coverage from prompt + rubric)
  const referenceSource = [
    question.prompt,
    question.rubric,
    ...(question.rubricCriteria ?? []),
  ].join(' ');
  const keywords = extractKeywords(referenceSource);
  const matchedKeywords = keywords.filter((kw) => lowerResponse.includes(kw));
  const keywordCoverage =
    keywords.length > 0 ? matchedKeywords.length / Math.min(keywords.length, 10) : 0.5;
  const thesisRatio = clamp(0.25 + keywordCoverage * 0.75, 0.2, 0.95);
  const thesisScore = round2(
    clamp(
      maxes.thesisIdentification * thesisRatio,
      0,
      maxes.thesisIdentification,
    ),
  );
  const thesisComment =
    matchedKeywords.length >= 3
      ? `Bài làm bám sát các từ khóa trọng tâm của đề (${matchedKeywords.slice(0, 4).join(', ')}).`
      : 'Cần nêu trực tiếp hơn vấn đề trọng tâm và các ý chính theo yêu cầu đề bài.';

  // 3. Argumentation & Evidence
  const connectorHits = ARGUMENT_CONNECTORS.filter((c) =>
    lowerResponse.includes(c),
  ).length;
  const hasQuotes = /["“”«»]/.test(studentResponse);
  const lengthFactor = clamp(wordCount / Math.max(targetWords, 80), 0.15, 1);
  const argRawRatio =
    0.25 * lengthFactor +
    0.45 * clamp(connectorHits / 4, 0, 1) +
    0.2 * clamp(sentences.length / 6, 0, 1) +
    (hasQuotes ? 0.1 : 0);
  const argRatio = clamp(argRawRatio, 0.15, 0.92);
  const argScore = round2(
    clamp(
      maxes.argumentationAndEvidence * argRatio,
      0,
      maxes.argumentationAndEvidence,
    ),
  );
  const argComment =
    connectorHits >= 2
      ? 'Có sử dụng các từ nối lập luận và triển khai ý có trình tự; có thể bổ sung thêm dẫn chứng tiêu biểu để tăng sức thuyết phục.'
      : 'Lập luận còn sơ lược, cần bổ sung thêm dẫn chứng cụ thể và liên kết chặt chẽ giữa các luận điểm.';

  // 4. Expression & Creativity
  const words = lowerResponse
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const uniqueRatio =
    words.length > 0 ? new Set(words).size / words.length : 0;
  const exprRatio = clamp(
    0.35 + clamp(uniqueRatio, 0.2, 0.85) * 0.55 + (sentences.length >= 4 ? 0.1 : 0),
    0.2,
    0.92,
  );
  const exprScore = round2(
    clamp(
      maxes.expressionAndCreativity * exprRatio,
      0,
      maxes.expressionAndCreativity,
    ),
  );
  const exprComment =
    uniqueRatio >= 0.5 && sentences.length >= 4
      ? 'Diễn đạt tương đối trôi chảy, vốn từ phong phú.'
      : 'Nên đa dạng hóa cách diễn đạt, tránh lặp từ và chú ý tách câu mạch lạc.';

  const overallScore = round2(
    clamp(formatScore + thesisScore + argScore + exprScore, 0, maxScore),
  );

  const strengths: string[] = [];
  const improvements: string[] = [];

  if (formatRatio >= 0.75) {
    strengths.push(`Đảm bảo tốt yêu cầu dung lượng (${wordCount} từ).`);
  } else {
    improvements.push(
      `Điều chỉnh dung lượng bài viết sát hơn với mục tiêu khoảng ${targetWords} từ.`,
    );
  }

  if (matchedKeywords.length >= 3) {
    strengths.push('Bám sát từ khóa và định hướng của đề bài/rubric.');
  } else {
    improvements.push('Làm rõ luận điểm trung tâm ngay ở phần mở đầu.');
  }

  if (connectorHits >= 2 || hasQuotes) {
    strengths.push('Có ý thức sử dụng từ nối lập luận hoặc trích dẫn minh họa.');
  } else {
    improvements.push(
      'Bổ sung dẫn chứng xác thực và sử dụng từ nối lập luận để tăng tính thuyết phục.',
    );
  }

  if (improvements.length === 0) {
    improvements.push(
      'Trau chuốt thêm câu mở rộng nâng cao hoặc liên hệ thực tiễn để đạt điểm tối đa.',
    );
  }

  const modeNote = fallbackReason
    ? ` (Đánh giá tự động theo rubric do ${fallbackReason})`
    : ' (Đánh giá tự động theo rubric cục bộ do chưa cấu hình Gemini API key)';

  return {
    criteria: {
      formatAndWordCount: {
        criterion: 'format_and_word_count',
        label: CRITERION_META.format_and_word_count.label,
        score: formatScore,
        maxScore: maxes.formatAndWordCount,
        comment: formatComment,
      },
      thesisIdentification: {
        criterion: 'thesis_identification',
        label: CRITERION_META.thesis_identification.label,
        score: thesisScore,
        maxScore: maxes.thesisIdentification,
        comment: thesisComment,
      },
      argumentationAndEvidence: {
        criterion: 'argumentation_and_evidence',
        label: CRITERION_META.argumentation_and_evidence.label,
        score: argScore,
        maxScore: maxes.argumentationAndEvidence,
        comment: argComment,
      },
      expressionAndCreativity: {
        criterion: 'expression_and_creativity',
        label: CRITERION_META.expression_and_creativity.label,
        score: exprScore,
        maxScore: maxes.expressionAndCreativity,
        comment: exprComment,
      },
    },
    overallScore,
    maxScore,
    wordCount,
    feedback: `Bài làm đạt ${overallScore}/${maxScore} điểm với ${wordCount} từ.${modeNote}`,
    strengths,
    improvements,
    evaluatedBy: 'heuristic',
  };
}

function buildEssayPrompt(
  options: EvaluateEssayOptions,
  maxScore: number,
  maxes: ReturnType<typeof computeCriterionMaxScores>,
  wordCount: number,
): string {
  const { question, studentResponse, passageContent } = options;

  const lines: string[] = [
    'Bạn là giám khảo chấm thi môn Ngữ văn / Tự luận chuẩn Bộ GD&ĐT Việt Nam. Hãy chấm bài làm của thí sinh công tâm, chi tiết và trả về JSON.',
    '',
    `Đề bài (${maxScore} điểm):`,
    question.prompt,
  ];

  if (passageContent && passageContent.trim().length > 0) {
    lines.push('', 'Ngữ liệu đọc hiểu liên quan:', passageContent.trim());
  }

  lines.push('', 'Hướng dẫn chấm (Rubric):', question.rubric);

  if (question.rubricCriteria && question.rubricCriteria.length > 0) {
    lines.push('Các ý chính trong đáp án:', ...question.rubricCriteria.map((c) => `- ${c}`));
  }
  if (question.sampleAnswer) {
    lines.push('', 'Bài tham khảo:', question.sampleAnswer);
  }

  const wordSpec: string[] = [`Số từ bài làm hiện tại: ${wordCount} từ`];
  if (question.targetWordCount) wordSpec.push(`Mục tiêu: ~${question.targetWordCount} từ`);
  if (question.minWordCount) wordSpec.push(`Tối thiểu: ${question.minWordCount} từ`);
  if (question.maxWordCount) wordSpec.push(`Tối đa: ${question.maxWordCount} từ`);
  lines.push('', wordSpec.join(' | '));

  lines.push(
    '',
    'Thang điểm tối đa bắt buộc cho 4 tiêu chí:',
    `- formatAndWordCount ("Hình thức & Dung lượng"): tối đa ${maxes.formatAndWordCount} điểm`,
    `- thesisIdentification ("Xác định vấn đề & Luận điểm"): tối đa ${maxes.thesisIdentification} điểm`,
    `- argumentationAndEvidence ("Lập luận & Dẫn chứng"): tối đa ${maxes.argumentationAndEvidence} điểm`,
    `- expressionAndCreativity ("Diễn đạt & Sáng tạo"): tối đa ${maxes.expressionAndCreativity} điểm`,
    '',
    'Bài làm của thí sinh:',
    studentResponse,
    '',
    'Hãy chấm điểm từng tiêu chí (0 <= score <= maxScore của tiêu chí đó), viết nhận xét tiếng Việt cụ thể, nêu rõ điểm mạnh (strengths) và hướng cải thiện thực tế (improvements).',
  );

  return lines.join('\n');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseCriterionFromAi(
  raw: unknown,
  criterion: EssayCriterionKey,
  maxScore: number,
): EssayCriterionScore {
  const meta = CRITERION_META[criterion];
  if (!isRecord(raw)) {
    return {
      criterion,
      label: meta.label,
      score: 0,
      maxScore,
      comment: 'Không có nhận xét chi tiết cho tiêu chí này.',
    };
  }

  const rawScore =
    typeof raw.score === 'number' && Number.isFinite(raw.score)
      ? raw.score
      : Number(raw.score ?? 0);
  const score = round2(
    clamp(Number.isFinite(rawScore) ? rawScore : 0, 0, maxScore),
  );
  const comment =
    typeof raw.comment === 'string' && raw.comment.trim().length > 0
      ? raw.comment.trim()
      : `Đạt ${score}/${maxScore} điểm ở tiêu chí ${meta.label}.`;

  return {
    criterion,
    label: meta.label,
    score,
    maxScore,
    comment,
  };
}

function parseStringArray(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return fallback;
  const items = value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean);
  return items.length > 0 ? items : fallback;
}

export async function evaluateEssayWithAI(
  options: EvaluateEssayOptions,
): Promise<EssayEvaluation> {
  const { question, studentResponse } = options;
  const maxScore =
    Number.isFinite(question.points) && question.points > 0
      ? question.points
      : 2;
  const wordCount = countWords(studentResponse);

  if (wordCount === 0) {
    return buildEmptyEssayEvaluation(maxScore, question.targetWordCount);
  }

  const trimmedKey = options.apiKey?.trim() ?? '';
  if (!trimmedKey) {
    return evaluateEssayHeuristically(options);
  }

  const model: GeminiModelId = options.model ?? DEFAULT_MODEL;
  const maxes = computeCriterionMaxScores(maxScore);
  const prompt = buildEssayPrompt(options, maxScore, maxes, wordCount);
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
            parts: [{ text: prompt }],
          },
        ],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json',
          responseSchema: ESSAY_GRADING_RESPONSE_SCHEMA,
        },
      }),
    });

    if (!response.ok) {
      return evaluateEssayHeuristically(
        options,
        `Gemini API trả về mã lỗi ${response.status}`,
      );
    }

    const payload = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };

    const rawText = (payload.candidates?.[0]?.content?.parts ?? [])
      .map((p) => (typeof p.text === 'string' ? p.text : ''))
      .join('')
      .trim();

    if (!rawText) {
      return evaluateEssayHeuristically(
        options,
        'Gemini trả về nội dung trống',
      );
    }

    const cleaned = rawText
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const parsed = JSON.parse(cleaned) as unknown;
    if (!isRecord(parsed)) {
      return evaluateEssayHeuristically(
        options,
        'dữ liệu chấm điểm từ Gemini không hợp lệ',
      );
    }

    const formatAndWordCount = parseCriterionFromAi(
      parsed.formatAndWordCount,
      'format_and_word_count',
      maxes.formatAndWordCount,
    );
    const thesisIdentification = parseCriterionFromAi(
      parsed.thesisIdentification,
      'thesis_identification',
      maxes.thesisIdentification,
    );
    const argumentationAndEvidence = parseCriterionFromAi(
      parsed.argumentationAndEvidence,
      'argumentation_and_evidence',
      maxes.argumentationAndEvidence,
    );
    const expressionAndCreativity = parseCriterionFromAi(
      parsed.expressionAndCreativity,
      'expression_and_creativity',
      maxes.expressionAndCreativity,
    );

    const overallScore = round2(
      clamp(
        formatAndWordCount.score +
          thesisIdentification.score +
          argumentationAndEvidence.score +
          expressionAndCreativity.score,
        0,
        maxScore,
      ),
    );

    const feedback =
      typeof parsed.feedback === 'string' && parsed.feedback.trim().length > 0
        ? parsed.feedback.trim()
        : `Bài làm đạt ${overallScore}/${maxScore} điểm theo đánh giá của Gemini AI.`;

    const strengths = parseStringArray(parsed.strengths, [
      'Thí sinh đã hoàn thành bài viết theo đúng chủ đề.',
    ]);
    const improvements = parseStringArray(parsed.improvements, [
      'Tiếp tục mở rộng dẫn chứng và trau chuốt cách diễn đạt.',
    ]);

    return {
      criteria: {
        formatAndWordCount,
        thesisIdentification,
        argumentationAndEvidence,
        expressionAndCreativity,
      },
      overallScore,
      maxScore,
      wordCount,
      feedback,
      strengths,
      improvements,
      evaluatedBy: 'gemini',
    };
  } catch {
    return evaluateEssayHeuristically(
      options,
      'không thể kết nối hoặc phân tích phản hồi từ Gemini AI',
    );
  }
}
