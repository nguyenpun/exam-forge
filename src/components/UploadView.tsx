import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Code2,
  Eye,
  FileCheck2,
  FileText,
  FileUp,
  KeyRound,
  Layers,
  Library,
  Loader2,
  Play,
  RotateCcw,
  Save,
  Settings2,
  Sparkles,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import type {
  EssayQuestion,
  ExamSchema,
  ExamStandard,
  MatchingQuestion,
  McqOptionKey,
  McqQuestion,
  ParseProgressEvent,
  PassageGroup,
  Question,
  ScoringConfig,
  ShortAnswerQuestion,
  TrueFalseQuestion,
  TrueFalseStatementId,
} from '../types/exam';
import {
  AI_PROVIDER_PRESETS,
  detectGeminiKeyMode,
} from '../types/aiProvider';
import {
  getActiveAIProviderConfig,
  saveExam,
  validateExamSchema,
} from '../services/storage';
import { parseExamFromPdfs } from '../services/aiGateway';
import { MathText } from './MathText';

export interface UploadViewProps {
  onStartExam: (exam: ExamSchema, customScoringConfig?: ScoringConfig) => void;
  onOpenLibrary: () => void;
  onOpenApiKeyModal: () => void;
  hasApiKey: boolean;
  initialExam?: ExamSchema | null;
}

const DURATION_PRESETS = [45, 50, 60, 90, 120] as const;

const PARSE_STEPS: Array<{ stage: ParseProgressEvent['stage']; label: string }> = [
  { stage: 'reading_file', label: 'Đọc tệp PDF' },
  { stage: 'uploading', label: 'Gửi lên Gemini AI' },
  { stage: 'analyzing', label: 'Trích xuất ngữ liệu & câu hỏi' },
  { stage: 'structuring', label: 'Tạo đáp án & lời giải' },
  { stage: 'validating', label: 'Kiểm tra cấu trúc đề' },
];

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isPdfFile(file: File): boolean {
  return (
    file.type === 'application/pdf' ||
    file.name.toLowerCase().endsWith('.pdf')
  );
}

function buildInitialScoringConfig(
  exam: ExamSchema,
  primaryScaleOverride?: 'moet_10' | 'vsat_150',
): ScoringConfig {
  const existingWeights = exam.scoringConfig?.sectionWeights ?? [];
  const sectionWeights = exam.sections.map((section) => {
    const found = existingWeights.find((w) => w.sectionId === section.id);
    if (found) return { ...found };
    const sectionPoints = exam.questions
      .filter((q) => q.sectionId === section.id)
      .reduce((sum, q) => sum + (q.points || 0), 0);
    return {
      sectionId: section.id,
      points: Math.round(sectionPoints * 100) / 100,
    };
  });

  return {
    primaryScale:
      primaryScaleOverride ?? exam.scoringConfig?.primaryScale ?? 'moet_10',
    moetScaleMax: exam.scoringConfig?.moetScaleMax || 10,
    vsatScaleMax: exam.scoringConfig?.vsatScaleMax || 150,
    sectionWeights,
    trueFalseRule: exam.scoringConfig?.trueFalseRule ?? {
      oneCorrectRatio: 0.1,
      twoCorrectRatio: 0.25,
      threeCorrectRatio: 0.5,
      fourCorrectRatio: 1.0,
    },
  };
}

function createDemoExam(): ExamSchema {
  const now = new Date().toISOString();
  return {
    id: `demo-exam-${Date.now()}`,
    title: 'Đề minh họa Tổng hợp Liên môn (Chuẩn BGD 2025 & V-SAT)',
    subject: 'Toán học & Ngữ văn',
    gradeLevel: 'Lớp 12',
    examStandard: 'moet_2025',
    durationMinutes: 60,
    totalPoints: 10,
    createdAt: now,
    updatedAt: now,
    sourceFileName: 'de-minh-hoa-demo-2025.pdf',
    description:
      'Đề mẫu tích hợp đầy đủ 4 định dạng câu hỏi CBT, công thức LaTeX, bảng biểu và ngữ liệu chia đôi màn hình.',
    instructions:
      'Thí sinh đọc kỹ ngữ liệu ở khung bên trái (khi xuất hiện) và hoàn thành cả 4 phần thi.',
    sections: [
      {
        id: 'sec-1',
        title: 'Phần I. Trắc nghiệm nhiều lựa chọn',
        description: 'Chọn một phương án đúng nhất A, B, C hoặc D.',
        order: 1,
        questionType: 'mcq',
        defaultPointsPerQuestion: 1,
      },
      {
        id: 'sec-2',
        title: 'Phần II. Trắc nghiệm Đúng / Sai theo ngữ liệu',
        description:
          'Mỗi câu có 4 ý a, b, c, d. Thí sinh chọn Đúng hoặc Sai cho từng ý.',
        order: 2,
        questionType: 'true_false',
        defaultPointsPerQuestion: 2,
      },
      {
        id: 'sec-3',
        title: 'Phần III. Trả lời ngắn & Ghép nối',
        description:
          'Điền kết quả chính xác hoặc ghép cặp tương ứng giữa hai cột.',
        order: 3,
        questionType: 'short_answer_or_matching',
        defaultPointsPerQuestion: 1.5,
      },
      {
        id: 'sec-4',
        title: 'Phần IV. Tự luận (Nghị luận xã hội)',
        description: 'Viết đoạn văn/bài văn ngắn theo ngữ liệu gợi ý.',
        order: 4,
        questionType: 'essay',
        defaultPointsPerQuestion: 3,
      },
    ],
    passageGroups: [
      {
        id: 'passage-1',
        title: 'Ngữ liệu 1: Mô hình tăng trưởng công suất điện mặt trời',
        source: 'Báo cáo Chuyển dịch Năng lượng (Số liệu minh họa)',
        content: [
          'Một địa phương theo dõi sản lượng điện mặt trời mái nhà (đơn vị: MWh) từ năm $t = 0$ (năm 2020) đến năm $t = 4$ (năm 2024) và ghi nhận bảng số liệu sau:',
          '',
          '| Năm | Chỉ số $t$ | Sản lượng thực tế (MWh) | Tỉ lệ tăng so với năm đầu |',
          '| :--- | :---: | :---: | :---: |',
          '| 2020 | $0$ | $100$ | $100\\%$ |',
          '| 2021 | $1$ | $120$ | $120\\%$ |',
          '| 2022 | $2$ | $144$ | $144\\%$ |',
          '| 2023 | $3$ | $172{,}8$ | $172{,}8\\%$ |',
          '',
          'Các nhà nghiên cứu đề xuất mô hình hàm mũ gần đúng: $$P(t) = 100 \\cdot (1{,}2)^t$$ với $t \\ge 0$ tính theo năm kể từ 2020.',
        ].join('\n'),
      },
      {
        id: 'passage-2',
        title: 'Ngữ liệu 2: Đọc hiểu văn bản nghị luận',
        source: 'Tạp chí Giáo dục & Thời đại (Trích đoạn minh họa)',
        content: [
          '> "Trí tuệ nhân tạo có thể tổng hợp tri thức trong chớp mắt, nhưng chỉ tư duy phản biện và trải nghiệm nhân văn của con người mới biến thông tin thành sự thấu hiểu."',
          '',
          'Trong kỷ nguyên số, học sinh THPT không chỉ cần kỹ năng tìm kiếm thông tin nhanh mà còn phải biết đặt câu hỏi ngược lại trước mọi kết quả máy móc đưa ra: nguồn gốc dữ liệu ở đâu, lập luận có phiến diện không và giá trị đạo đức phía sau là gì?',
          '',
          'Sự chủ động tự học giúp người trẻ làm chủ công cụ thay vì lệ thuộc vào câu trả lời có sẵn.',
        ].join('\n'),
      },
    ],
    questions: [
      {
        id: 'q-1',
        sectionId: 'sec-1',
        order: 1,
        questionNumber: 'Câu 1',
        type: 'mcq',
        prompt:
          'Cho hàm số $f(x) = x^3 - 3x^2 + 2$. Giá trị cực tiểu của hàm số đã cho bằng bao nhiêu?',
        points: 1,
        options: [
          { key: 'A', text: '$y_{CT} = 2$' },
          { key: 'B', text: '$y_{CT} = -2$' },
          { key: 'C', text: '$y_{CT} = 0$' },
          { key: 'D', text: '$y_{CT} = 4$' },
        ],
        correctOption: 'B',
        explanation:
          "Ta có $f'(x) = 3x^2 - 6x = 0 \\Leftrightarrow x = 0$ hoặc $x = 2$. Lập bảng biến thiên suy ra hàm số đạt cực tiểu tại $x = 2$ với $f(2) = 8 - 12 + 2 = -2$.",
      },
      {
        id: 'q-2',
        sectionId: 'sec-1',
        order: 2,
        questionNumber: 'Câu 2',
        type: 'mcq',
        prompt:
          'Tính tích phân xác định $I = \\int_0^1 (3x^2 + 2x)\\,dx$.',
        points: 1,
        options: [
          { key: 'A', text: '$I = 1$' },
          { key: 'B', text: '$I = 2$' },
          { key: 'C', text: '$I = 3$' },
          { key: 'D', text: '$I = 5$' },
        ],
        correctOption: 'B',
        explanation:
          'Nguyên hàm của $3x^2 + 2x$ là $x^3 + x^2$. Suy ra $I = (1^3 + 1^2) - 0 = 2$.',
      },
      {
        id: 'q-3',
        sectionId: 'sec-2',
        order: 3,
        questionNumber: 'Câu 3',
        type: 'true_false',
        passageGroupId: 'passage-1',
        prompt:
          'Dựa vào **Ngữ liệu 1** và mô hình $P(t) = 100 \\cdot (1{,}2)^t$, xét tính đúng/sai của các mệnh đề sau:',
        points: 2,
        statements: [
          {
            id: 'a',
            text: 'Sản lượng tăng đều $20\\%$ mỗi năm so với năm liền trước.',
            isTrue: true,
          },
          {
            id: 'b',
            text: 'Theo mô hình, sản lượng dự kiến năm 2024 ($t = 4$) là $207{,}36$ MWh.',
            isTrue: true,
          },
          {
            id: 'c',
            text: 'Hàm số $P(t)$ là hàm số nghịch biến trên tập $[0; +\\infty)$.',
            isTrue: false,
          },
          {
            id: 'd',
            text: 'Tốc độ tăng trưởng tức thời tại $t = 0$ là $P\'(0) = 100 \\cdot \\ln(1{,}2)$.',
            isTrue: true,
          },
        ],
        explanation:
          'a) Đúng vì tỉ số năm sau / năm trước là $1{,}2$. b) Đúng vì $100 \\cdot 1{,}2^4 = 207{,}36$. c) Sai vì cơ số $1{,}2 > 1$ nên hàm đồng biến. d) Đúng theo công thức đạo hàm $(a^t)\' = a^t \\ln a$.',
      },
      {
        id: 'q-4',
        sectionId: 'sec-3',
        order: 4,
        questionNumber: 'Câu 4',
        type: 'short_answer_or_matching',
        mode: 'short_answer',
        passageGroupId: 'passage-1',
        prompt:
          'Từ bảng số liệu trong **Ngữ liệu 1**, tính hiệu số giữa sản lượng năm 2023 và năm 2021 (đơn vị: MWh).',
        points: 1.5,
        correctAnswer: '52.8',
        acceptedAnswers: ['52.8', '52,8'],
        numericTolerance: 0.01,
        unit: 'MWh',
        explanation:
          'Sản lượng năm 2023 là $172{,}8$ MWh, năm 2021 là $120$ MWh. Hiệu số: $172{,}8 - 120 = 52{,}8$ MWh.',
      },
      {
        id: 'q-5',
        sectionId: 'sec-3',
        order: 5,
        questionNumber: 'Câu 5',
        type: 'short_answer_or_matching',
        mode: 'matching',
        prompt:
          'Ghép mỗi hàm số ở **Cột A** với đạo hàm tương ứng của nó ở **Cột B**:',
        points: 1.5,
        leftColumn: [
          { id: '1', label: '$y = \\sin(2x)$' },
          { id: '2', label: '$y = e^{3x}$' },
          { id: '3', label: '$y = \\ln(x)$ ($x > 0$)' },
          { id: '4', label: '$y = x^4$' },
        ],
        rightColumn: [
          { id: 'A', label: '$4x^3$' },
          { id: 'B', label: '$2\\cos(2x)$' },
          { id: 'C', label: '$\\frac{1}{x}$' },
          { id: 'D', label: '$3e^{3x}$' },
        ],
        correctPairs: {
          '1': 'B',
          '2': 'D',
          '3': 'C',
          '4': 'A',
        },
        explanation:
          '1-B ($(\\sin 2x)\' = 2\\cos 2x$), 2-D ($(e^{3x})\' = 3e^{3x}$), 3-C ($(\\ln x)\' = 1/x$), 4-A ($(x^4)\' = 4x^3$).',
      },
      {
        id: 'q-6',
        sectionId: 'sec-4',
        order: 6,
        questionNumber: 'Câu 6',
        type: 'essay',
        passageGroupId: 'passage-2',
        prompt:
          'Từ **Ngữ liệu 2**, hãy viết một đoạn văn nghị luận (khoảng 200 chữ) trình bày suy nghĩ của em về vai trò của **tư duy phản biện** đối với học sinh trong thời đại trí tuệ nhân tạo.',
        points: 3,
        targetWordCount: 200,
        minWordCount: 140,
        maxWordCount: 280,
        rubric:
          'Đảm bảo cấu trúc đoạn văn nghị luận (~200 chữ); nêu đúng luận điểm về vai trò tư duy phản biện trước AI; có dẫn chứng thực tế thuyết phục; diễn đạt mạch lạc, sáng tạo.',
        rubricCriteria: [
          'Hình thức & Dung lượng (~200 chữ, mạch lạc)',
          'Xác định đúng vấn đề & Luận điểm rõ ràng',
          'Lập luận chặt chẽ & Dẫn chứng phù hợp',
          'Diễn đạt giàu sức thuyết phục, không lỗi chính tả',
        ],
        sampleAnswer:
          'Trong kỷ nguyên trí tuệ nhân tạo phát triển mạnh mẽ, tư duy phản biện trở thành năng lực cốt lõi giúp học sinh không bị hòa tan trước biển thông tin. Nếu AI có thể tạo ra văn bản hay lời giải chỉ trong vài giây, thì chính tư duy phản biện giúp người học kiểm chứng độ chính xác, nhận diện thiên lệch dữ liệu và hiểu sâu bản chất vấn đề thay vì sao chép thụ động. Chẳng hạn, khi sử dụng công cụ AI để tra cứu kiến thức lịch sử hay giải toán, học sinh biết đối chiếu sách giáo khoa và tự chứng minh lại từng bước sẽ rèn luyện được bản lĩnh trí tuệ độc lập. Tóm lại, nuôi dưỡng tư duy phản biện chính là chìa khóa để thế hệ trẻ làm chủ công nghệ và phát triển bền vững.',
      },
    ],
    scoringConfig: {
      primaryScale: 'moet_10',
      moetScaleMax: 10,
      vsatScaleMax: 150,
      sectionWeights: [
        { sectionId: 'sec-1', points: 2 },
        { sectionId: 'sec-2', points: 2 },
        { sectionId: 'sec-3', points: 3 },
        { sectionId: 'sec-4', points: 3 },
      ],
      trueFalseRule: {
        oneCorrectRatio: 0.1,
        twoCorrectRatio: 0.25,
        threeCorrectRatio: 0.5,
        fourCorrectRatio: 1.0,
      },
    },
  };
}

export function UploadView({
  onStartExam,
  onOpenLibrary,
  onOpenApiKeyModal,
  hasApiKey,
  initialExam = null,
}: UploadViewProps) {
  // File upload state
  const [examFile, setExamFile] = useState<File | null>(null);
  const [answerKeyFile, setAnswerKeyFile] = useState<File | null>(null);
  const [isDraggingPrimary, setIsDraggingPrimary] = useState(false);
  const [isDraggingKey, setIsDraggingKey] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  const primaryInputRef = useRef<HTMLInputElement | null>(null);
  const answerKeyInputRef = useRef<HTMLInputElement | null>(null);

  // Pre-flight settings
  const [examStandard, setExamStandard] = useState<ExamStandard>('moet_2025');
  const [durationMinutes, setDurationMinutes] = useState<number>(60);
  const [primaryScale, setPrimaryScale] = useState<'moet_10' | 'vsat_150'>(
    'moet_10',
  );

  // Parse progress state
  const [isParsing, setIsParsing] = useState(false);
  const [parseProgress, setParseProgress] = useState<ParseProgressEvent | null>(
    null,
  );
  const [parseError, setParseError] = useState<string | null>(null);

  // Loaded / Edited Exam State
  const [loadedExam, setLoadedExam] = useState<ExamSchema | null>(
    initialExam ?? null,
  );
  const [scoringConfig, setScoringConfig] = useState<ScoringConfig | null>(
    initialExam ? buildInitialScoringConfig(initialExam) : null,
  );

  // Editor State
  const [editorTab, setEditorTab] = useState<'visual' | 'json'>('visual');
  const [showMathPreview, setShowMathPreview] = useState(true);
  const [selectedQuestionId, setSelectedQuestionId] = useState<string | null>(
    initialExam?.questions[0]?.id ?? null,
  );
  const [jsonDraft, setJsonDraft] = useState<string>(
    initialExam ? JSON.stringify(initialExam, null, 2) : '',
  );
  const [jsonValidationErrors, setJsonValidationErrors] = useState<string[]>(
    [],
  );
  const [jsonApplyMessage, setJsonApplyMessage] = useState<string | null>(null);

  // Save library feedback
  const [isSaving, setIsSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const hydrateExam = useCallback(
    (exam: ExamSchema, scaleOverride?: 'moet_10' | 'vsat_150') => {
      const nextConfig = buildInitialScoringConfig(exam, scaleOverride);
      const nextExam: ExamSchema = {
        ...exam,
        scoringConfig: nextConfig,
      };
      setLoadedExam(nextExam);
      setScoringConfig(nextConfig);
      setPrimaryScale(nextConfig.primaryScale);
      setDurationMinutes(nextExam.durationMinutes);
      setExamStandard(nextExam.examStandard);
      setSelectedQuestionId(nextExam.questions[0]?.id ?? null);
      setJsonDraft(JSON.stringify(nextExam, null, 2));
      setJsonValidationErrors([]);
      setJsonApplyMessage(null);
      setSaveFeedback(null);
    },
    [],
  );

  useEffect(() => {
    if (initialExam) {
      hydrateExam(initialExam);
    }
  }, [initialExam, hydrateExam]);

  const handleSelectStandard = (standard: ExamStandard) => {
    setExamStandard(standard);
    if (standard === 'vsat') {
      setPrimaryScale('vsat_150');
    } else if (standard === 'moet_2025') {
      setPrimaryScale('moet_10');
    }
  };

  const handlePrimaryFile = (file: File | null) => {
    setFileError(null);
    setParseError(null);
    if (!file) {
      setExamFile(null);
      return;
    }
    if (!isPdfFile(file)) {
      setFileError('Vui lòng chọn tệp định dạng PDF (.pdf) cho đề thi.');
      return;
    }
    setExamFile(file);
  };

  const handleAnswerKeyFile = (file: File | null) => {
    setFileError(null);
    if (!file) {
      setAnswerKeyFile(null);
      return;
    }
    if (!isPdfFile(file)) {
      setFileError('Tệp đáp án / hướng dẫn chấm cũng phải là định dạng PDF.');
      return;
    }
    setAnswerKeyFile(file);
  };

  const handleParseExam = async () => {
    if (!examFile) {
      setFileError('Vui lòng tải lên tệp PDF đề thi trước khi phân tích.');
      return;
    }

    const activeConfig = getActiveAIProviderConfig();
    if (!activeConfig.apiKey.trim()) {
      onOpenApiKeyModal();
      return;
    }

    setIsParsing(true);
    setParseError(null);
    setParseProgress({
      stage: 'reading_file',
      percent: 5,
      message: 'Đang chuẩn bị đọc tệp PDF...',
    });

    try {
      const parsed = await parseExamFromPdfs({
        examFile,
        answerKeyFile,
        config: activeConfig,
        examStandardHint: examStandard,
        durationMinutesHint: durationMinutes,
        onProgress: (event) => {
          setParseProgress(event);
        },
      });

      const mergedExam: ExamSchema = {
        ...parsed,
        durationMinutes: durationMinutes || parsed.durationMinutes,
        examStandard,
      };
      hydrateExam(mergedExam, primaryScale);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Đã xảy ra lỗi khi phân tích đề thi PDF.';
      setParseError(msg);
      setParseProgress({
        stage: 'error',
        percent: 0,
        message: msg,
      });
    } finally {
      setIsParsing(false);
    }
  };

  const handleLoadDemo = () => {
    setParseError(null);
    setFileError(null);
    const demo = createDemoExam();
    if (examStandard === 'vsat') {
      demo.examStandard = 'vsat';
      demo.scoringConfig.primaryScale = 'vsat_150';
    }
    hydrateExam(demo);
  };

  const updateLoadedExam = useCallback(
    (updater: (prev: ExamSchema) => ExamSchema) => {
      setLoadedExam((prev) => {
        if (!prev) return prev;
        const next = updater(prev);
        setJsonDraft(JSON.stringify(next, null, 2));
        return next;
      });
      setSaveFeedback(null);
    },
    [],
  );

  const handleUpdateSectionWeight = (sectionId: string, points: number) => {
    const safePoints = Number.isFinite(points) && points >= 0 ? points : 0;
    setScoringConfig((prev) => {
      if (!prev) return prev;
      const nextWeights = prev.sectionWeights.some(
        (w) => w.sectionId === sectionId,
      )
        ? prev.sectionWeights.map((w) =>
            w.sectionId === sectionId ? { ...w, points: safePoints } : w,
          )
        : [...prev.sectionWeights, { sectionId, points: safePoints }];
      const nextConfig: ScoringConfig = {
        ...prev,
        sectionWeights: nextWeights,
      };
      const total = nextWeights.reduce((acc, w) => acc + w.points, 0);
      updateLoadedExam((exam) => ({
        ...exam,
        totalPoints: total > 0 ? Math.round(total * 100) / 100 : exam.totalPoints,
        scoringConfig: nextConfig,
      }));
      return nextConfig;
    });
  };

  const handleChangeExamPrimaryScale = (scale: 'moet_10' | 'vsat_150') => {
    setPrimaryScale(scale);
    setScoringConfig((prev) => {
      if (!prev) return prev;
      const nextConfig: ScoringConfig = { ...prev, primaryScale: scale };
      updateLoadedExam((exam) => ({ ...exam, scoringConfig: nextConfig }));
      return nextConfig;
    });
  };

  const handleUpdatePassage = (
    passageId: string,
    patch: Partial<PassageGroup>,
  ) => {
    updateLoadedExam((exam) => ({
      ...exam,
      passageGroups: exam.passageGroups.map((p) =>
        p.id === passageId ? { ...p, ...patch } : p,
      ),
    }));
  };

  const handleUpdateQuestion = (
    questionId: string,
    updater: (q: Question) => Question,
  ) => {
    updateLoadedExam((exam) => ({
      ...exam,
      questions: exam.questions.map((q) =>
        q.id === questionId ? updater(q) : q,
      ),
    }));
  };

  const handleJsonDraftChange = (raw: string) => {
    setJsonDraft(raw);
    setJsonApplyMessage(null);
    try {
      const parsed = JSON.parse(raw) as unknown;
      const validation = validateExamSchema(parsed);
      if (validation.valid) {
        setJsonValidationErrors([]);
      } else {
        setJsonValidationErrors(validation.errors);
      }
    } catch (err) {
      setJsonValidationErrors([
        err instanceof Error ? `Lỗi cú pháp JSON: ${err.message}` : 'JSON không hợp lệ.',
      ]);
    }
  };

  const handleApplyJson = () => {
    try {
      const parsed = JSON.parse(jsonDraft) as unknown;
      const validation = validateExamSchema(parsed);
      if (!validation.valid) {
        setJsonValidationErrors(validation.errors);
        return;
      }
      hydrateExam(validation.exam);
      setJsonApplyMessage('Đã áp dụng thay đổi JSON thành công!');
    } catch (err) {
      setJsonValidationErrors([
        err instanceof Error ? `Lỗi cú pháp JSON: ${err.message}` : 'JSON không hợp lệ.',
      ]);
    }
  };

  const handleSaveToLibrary = async () => {
    if (!loadedExam) return;
    setIsSaving(true);
    setSaveFeedback(null);
    try {
      const examToSave: ExamSchema = {
        ...loadedExam,
        scoringConfig: scoringConfig ?? loadedExam.scoringConfig,
      };
      const saved = await saveExam(examToSave);
      hydrateExam(saved);
      setSaveFeedback({
        type: 'success',
        text: 'Đã lưu đề thi vào thư viện trình duyệt!',
      });
    } catch (err) {
      setSaveFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? `Lỗi lưu thư viện: ${err.message}`
            : 'Không thể lưu đề thi vào IndexedDB.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleStart = () => {
    if (!loadedExam) return;
    const finalConfig = scoringConfig ?? loadedExam.scoringConfig;
    const examToStart: ExamSchema = {
      ...loadedExam,
      scoringConfig: finalConfig,
    };
    onStartExam(examToStart, finalConfig);
  };

  const selectedQuestion = useMemo(() => {
    if (!loadedExam) return null;
    return (
      loadedExam.questions.find((q) => q.id === selectedQuestionId) ??
      loadedExam.questions[0] ??
      null
    );
  }, [loadedExam, selectedQuestionId]);

  const totalConfiguredWeight = useMemo(() => {
    if (!scoringConfig) return 0;
    return (
      Math.round(
        scoringConfig.sectionWeights.reduce((sum, w) => sum + w.points, 0) * 100,
      ) / 100
    );
  }, [scoringConfig]);

  const activeProviderConfig = getActiveAIProviderConfig();
  const activeProviderLabel =
    AI_PROVIDER_PRESETS[activeProviderConfig.provider]?.label ??
    activeProviderConfig.provider;
  const activeGeminiMode =
    activeProviderConfig.provider === 'google_gemini'
      ? detectGeminiKeyMode(activeProviderConfig.apiKey)
      : 'unknown';
  const effectiveHasApiKey =
    hasApiKey || activeProviderConfig.apiKey.trim().length > 0;

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      {/* Top Action Bar */}
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-2xl">
            Chuyển đổi Đề thi PDF sang Phòng thi CBT
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Tải lên đề thi PDF chuẩn BGD 2025 hoặc V-SAT — AI tự động trích xuất
            công thức Toán, bảng biểu và ngữ liệu đọc hiểu.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleLoadDemo}
            className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-sm font-semibold text-emerald-700 transition hover:bg-emerald-100 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-900/50"
          >
            <Sparkles className="h-4 w-4" />
            Dùng đề mẫu (Demo)
          </button>
          <button
            type="button"
            onClick={onOpenLibrary}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Library className="h-4 w-4 text-indigo-500" />
            Thư viện đề thi
          </button>
          <button
            type="button"
            onClick={onOpenApiKeyModal}
            className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-medium transition ${
              effectiveHasApiKey
                ? 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                : 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-700/70 dark:bg-amber-950/50 dark:text-amber-300'
            }`}
          >
            <KeyRound className="h-4 w-4" />
            {effectiveHasApiKey ? (
              <span>
                {activeProviderLabel.split(' ')[0]} •{' '}
                <code className="font-mono text-xs">
                  {activeProviderConfig.model}
                </code>
                {activeGeminiMode === 'vertex_express' && ' (Vertex AQ.)'}
              </span>
            ) : (
              'Cấu hình AI & API Key'
            )}
          </button>
        </div>
      </div>

      {/* Upload + Pre-flight Settings Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Dropzones */}
        <div className="space-y-4 lg:col-span-7">
          {/* Primary PDF Dropzone */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200">
                <FileUp className="h-4 w-4 text-indigo-500" />
                1. Tải lên Đề thi PDF (Bắt buộc)
              </h2>
              {examFile && (
                <button
                  type="button"
                  onClick={() => handlePrimaryFile(null)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 hover:underline dark:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Bỏ chọn
                </button>
              )}
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingPrimary(true);
              }}
              onDragLeave={() => setIsDraggingPrimary(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingPrimary(false);
                const dropped = e.dataTransfer.files[0] ?? null;
                handlePrimaryFile(dropped);
              }}
              onClick={() => primaryInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  primaryInputRef.current?.click();
                }
              }}
              className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition ${
                isDraggingPrimary
                  ? 'border-indigo-500 bg-indigo-50/70 dark:border-indigo-400 dark:bg-indigo-950/30'
                  : examFile
                    ? 'border-emerald-400 bg-emerald-50/40 dark:border-emerald-700 dark:bg-emerald-950/20'
                    : 'border-slate-300 bg-slate-50/60 hover:border-indigo-400 hover:bg-indigo-50/30 dark:border-slate-700 dark:bg-slate-800/40 dark:hover:border-indigo-500'
              }`}
            >
              <input
                ref={primaryInputRef}
                type="file"
                accept="application/pdf,.pdf"
                className="hidden"
                onChange={(e) =>
                  handlePrimaryFile(e.target.files?.[0] ?? null)
                }
              />
              {examFile ? (
                <div className="flex flex-col items-center gap-2">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-600 dark:bg-emerald-900/60 dark:text-emerald-300">
                    <FileCheck2 className="h-6 w-6" />
                  </div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    {examFile.name}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Dung lượng: {formatFileSize(examFile.size)} • Nhấp để đổi
                    tệp khác
                  </p>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-indigo-100 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-400">
                    <UploadCloud className="h-6 w-6" />
                  </div>
                  <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                    Kéo thả tệp PDF đề thi vào đây, hoặc nhấp để chọn tệp
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Hỗ trợ đề thi scan hoặc PDF văn bản (.pdf), tự động nhận
                    diện Toán LaTeX & ngữ liệu.
                  </p>
                </div>
              )}
            </div>

            {/* Optional Answer Key PDF */}
            <div className="mt-4">
              <div className="mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                  <FileText className="h-3.5 w-3.5 text-slate-400" />
                  2. Tệp Đáp án / Hướng dẫn chấm PDF (Không bắt buộc)
                </span>
                {answerKeyFile && (
                  <button
                    type="button"
                    onClick={() => handleAnswerKeyFile(null)}
                    className="text-xs font-medium text-rose-600 hover:underline dark:text-rose-400"
                  >
                    Xóa
                  </button>
                )}
              </div>

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingKey(true);
                }}
                onDragLeave={() => setIsDraggingKey(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDraggingKey(false);
                  handleAnswerKeyFile(e.dataTransfer.files[0] ?? null);
                }}
                onClick={() => answerKeyInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    answerKeyInputRef.current?.click();
                  }
                }}
                className={`flex cursor-pointer items-center justify-between rounded-xl border border-dashed px-4 py-3 text-sm transition ${
                  isDraggingKey
                    ? 'border-indigo-500 bg-indigo-50/60 dark:border-indigo-400 dark:bg-indigo-950/30'
                    : answerKeyFile
                      ? 'border-emerald-400 bg-emerald-50/40 dark:border-emerald-700 dark:bg-emerald-950/20'
                      : 'border-slate-300 bg-slate-50/40 hover:border-indigo-400 dark:border-slate-700 dark:bg-slate-800/30'
                }`}
              >
                <input
                  ref={answerKeyInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(e) =>
                    handleAnswerKeyFile(e.target.files?.[0] ?? null)
                  }
                />
                {answerKeyFile ? (
                  <span className="truncate font-medium text-emerald-700 dark:text-emerald-300">
                    {answerKeyFile.name} ({formatFileSize(answerKeyFile.size)})
                  </span>
                ) : (
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Nếu không có tệp đáp án riêng, Gemini AI sẽ tự động giải và
                    tạo lời giải chi tiết.
                  </span>
                )}
                <span className="ml-3 shrink-0 rounded-lg bg-white px-2.5 py-1 text-xs font-medium text-slate-700 shadow-sm ring-1 ring-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700">
                  Chọn PDF
                </span>
              </div>
            </div>

            {fileError && (
              <div className="mt-3 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{fileError}</span>
              </div>
            )}
          </div>
        </div>

        {/* Right: Pre-flight Settings & Parse Action */}
        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <h2 className="mb-4 flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200">
              <Settings2 className="h-4 w-4 text-indigo-500" />
              Cấu hình trước khi thi
            </h2>

            <div className="space-y-4">
              {/* Exam Standard */}
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Chuẩn cấu trúc đề thi
                </label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
                  {[
                    { id: 'moet_2025' as const, label: 'Chuẩn BGD 2025' },
                    { id: 'vsat' as const, label: 'Chuẩn V-SAT 150' },
                    { id: 'custom' as const, label: 'Tùy chỉnh' },
                  ].map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectStandard(item.id)}
                      className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                        examStandard === item.id
                          ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:border-indigo-400 dark:bg-indigo-950/60 dark:text-indigo-300'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Duration Selector */}
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Thời gian làm bài (phút)
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  {DURATION_PRESETS.map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => {
                        setDurationMinutes(mins);
                        if (loadedExam) {
                          updateLoadedExam((ex) => ({
                            ...ex,
                            durationMinutes: mins,
                          }));
                        }
                      }}
                      className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                        durationMinutes === mins
                          ? 'border-indigo-500 bg-indigo-600 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {mins} phút
                    </button>
                  ))}
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      max={300}
                      value={durationMinutes}
                      onChange={(e) => {
                        const val = Math.max(1, Number(e.target.value) || 45);
                        setDurationMinutes(val);
                        if (loadedExam) {
                          updateLoadedExam((ex) => ({
                            ...ex,
                            durationMinutes: val,
                          }));
                        }
                      }}
                      className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      aria-label="Thời gian tùy chỉnh (phút)"
                    />
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      phút
                    </span>
                  </div>
                </div>
              </div>

              {/* Primary Scale */}
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Thang điểm hiển thị chính
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleChangeExamPrimaryScale('moet_10')}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                      primaryScale === 'moet_10'
                        ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:border-indigo-400 dark:bg-indigo-950/60 dark:text-indigo-300'
                        : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    Thang 10 (BGD)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleChangeExamPrimaryScale('vsat_150')}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                      primaryScale === 'vsat_150'
                        ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:border-indigo-400 dark:bg-indigo-950/60 dark:text-indigo-300'
                        : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    Thang 150 (V-SAT)
                  </button>
                </div>
              </div>

              {/* Parse Button */}
              <div className="pt-2">
                {!effectiveHasApiKey && (
                  <div className="mb-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300">
                    <KeyRound className="mt-0.5 h-4 w-4 shrink-0" />
                    <div>
                      Bạn chưa cấu hình API key cho nhà cung cấp AI.{' '}
                      <button
                        type="button"
                        onClick={onOpenApiKeyModal}
                        className="font-semibold underline hover:no-underline"
                      >
                        Mở Cổng AI ngay
                      </button>{' '}
                      hoặc bấm <strong>Dùng đề mẫu (Demo)</strong> ở trên để
                      trải nghiệm ngay.
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleParseExam}
                  disabled={!examFile || isParsing}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isParsing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4" />
                  )}
                  {isParsing
                    ? 'Đang phân tích đề thi...'
                    : 'Phân tích PDF bằng AI'}
                </button>
              </div>
            </div>
          </div>

          {/* Progress UI */}
          {(isParsing || parseProgress) && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-2 flex items-center justify-between text-xs font-semibold">
                <span className="text-slate-700 dark:text-slate-200">
                  {parseProgress?.message ?? 'Đang xử lý...'}
                </span>
                <span className="font-mono text-indigo-600 dark:text-indigo-400">
                  {parseProgress?.percent ?? 0}%
                </span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    parseProgress?.stage === 'error'
                      ? 'bg-rose-500'
                      : parseProgress?.stage === 'complete'
                        ? 'bg-emerald-500'
                        : 'bg-indigo-600'
                  }`}
                  style={{ width: `${parseProgress?.percent ?? 0}%` }}
                />
              </div>

              <div className="mt-3 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {PARSE_STEPS.map((step, idx) => {
                  const currentIdx = PARSE_STEPS.findIndex(
                    (s) => s.stage === parseProgress?.stage,
                  );
                  const isDone =
                    parseProgress?.stage === 'complete' ||
                    (currentIdx !== -1 && idx < currentIdx);
                  const isCurrent = step.stage === parseProgress?.stage;
                  return (
                    <div
                      key={step.stage}
                      className={`flex items-center gap-1.5 text-[11px] ${
                        isDone
                          ? 'font-medium text-emerald-600 dark:text-emerald-400'
                          : isCurrent
                            ? 'font-semibold text-indigo-600 dark:text-indigo-400'
                            : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {isDone ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      ) : isCurrent ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                      ) : (
                        <span className="h-2 w-2 shrink-0 rounded-full bg-current opacity-40" />
                      )}
                      <span className="truncate">{step.label}</span>
                    </div>
                  );
                })}
              </div>

              {parseError && (
                <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div className="flex-1">
                    <p>{parseError}</p>
                    <button
                      type="button"
                      onClick={handleParseExam}
                      className="mt-1.5 inline-flex items-center gap-1 font-semibold underline"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Thử phân tích lại
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Loaded Exam: Section Weights + Visual/JSON Quick Editor */}
      {loadedExam && (
        <div className="space-y-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6">
          {/* Exam Ready Banner & Primary Actions */}
          <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 dark:border-slate-800 md:flex-row md:items-center">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Đề thi sẵn sàng
                </span>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  {loadedExam.questions.length} câu hỏi •{' '}
                  {loadedExam.passageGroups.length} ngữ liệu
                </span>
              </div>
              <h2 className="mt-2 text-lg font-bold text-slate-900 dark:text-white">
                {loadedExam.title}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleSaveToLibrary}
                disabled={isSaving}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {isSaving ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4 text-indigo-500" />
                )}
                Lưu vào thư viện
              </button>
              <button
                type="button"
                onClick={handleStart}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700"
              >
                <Play className="h-4 w-4 fill-current" />
                Bắt đầu làm bài
              </button>
            </div>
          </div>

          {saveFeedback && (
            <div
              className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium ${
                saveFeedback.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300'
              }`}
            >
              {saveFeedback.type === 'success' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" />
              )}
              <span>{saveFeedback.text}</span>
            </div>
          )}

          {/* Customizable Section Point Weights */}
          {scoringConfig && loadedExam.sections.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/40">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-100">
                  <Layers className="h-4 w-4 text-indigo-500" />
                  Tùy chỉnh trọng số điểm theo từng phần
                </h3>
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Tổng điểm phân bổ:{' '}
                  <span className="text-indigo-600 dark:text-indigo-400">
                    {totalConfiguredWeight} điểm
                  </span>
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {loadedExam.sections.map((section) => {
                  const weight = scoringConfig.sectionWeights.find(
                    (w) => w.sectionId === section.id,
                  );
                  const qCount = loadedExam.questions.filter(
                    (q) => q.sectionId === section.id,
                  ).length;
                  return (
                    <div
                      key={section.id}
                      className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900"
                    >
                      <p className="line-clamp-1 text-xs font-semibold text-slate-800 dark:text-slate-100">
                        {section.title}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {qCount} câu hỏi
                      </p>
                      <div className="mt-2 flex items-center gap-2">
                        <label
                          htmlFor={`weight-${section.id}`}
                          className="text-xs text-slate-600 dark:text-slate-300"
                        >
                          Điểm phần:
                        </label>
                        <input
                          id={`weight-${section.id}`}
                          type="number"
                          min={0}
                          step={0.25}
                          value={weight?.points ?? 0}
                          onChange={(e) =>
                            handleUpdateSectionWeight(
                              section.id,
                              parseFloat(e.target.value),
                            )
                          }
                          className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Quick-Editor Header Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Kiểm tra & Chỉnh sửa nhanh đề thi
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Rà soát và sửa lỗi nhận diện OCR/LaTeX trước khi vào phòng thi.
              </p>
            </div>

            <div className="flex items-center gap-2">
              {editorTab === 'visual' && (
                <button
                  type="button"
                  onClick={() => setShowMathPreview((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                    showMathPreview
                      ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                      : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  <Eye className="h-3.5 w-3.5" />
                  {showMathPreview ? 'Đang bật xem trước KaTeX' : 'Bật xem trước KaTeX'}
                </button>
              )}

              <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-700 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setEditorTab('visual')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    editorTab === 'visual'
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  Trực quan (Visual)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setJsonDraft(JSON.stringify(loadedExam, null, 2));
                    setJsonValidationErrors([]);
                    setEditorTab('json');
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    editorTab === 'json'
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  <Code2 className="h-3.5 w-3.5" />
                  Mã JSON
                </button>
              </div>
            </div>
          </div>

          {/* Visual Tab */}
          {editorTab === 'visual' ? (
            <div className="space-y-6">
              {/* Exam Metadata */}
              <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 p-4 dark:border-slate-800 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Tên đề thi
                  </label>
                  <input
                    type="text"
                    value={loadedExam.title}
                    onChange={(e) =>
                      updateLoadedExam((ex) => ({
                        ...ex,
                        title: e.target.value,
                      }))
                    }
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Môn học
                  </label>
                  <input
                    type="text"
                    value={loadedExam.subject}
                    onChange={(e) =>
                      updateLoadedExam((ex) => ({
                        ...ex,
                        subject: e.target.value,
                      }))
                    }
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
              </div>

              {/* Passage Groups Editor */}
              {loadedExam.passageGroups.length > 0 && (
                <div className="space-y-3">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Ngữ liệu đọc hiểu / Kích thích ({loadedExam.passageGroups.length})
                  </h4>
                  <div className="space-y-3">
                    {loadedExam.passageGroups.map((pg, idx) => (
                      <details
                        key={pg.id}
                        open={idx === 0}
                        className="rounded-xl border border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-800/30"
                      >
                        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-slate-800 dark:text-slate-100">
                          {pg.title || `Ngữ liệu ${idx + 1}`} ({pg.id})
                        </summary>
                        <div className="space-y-3 border-t border-slate-200 p-4 dark:border-slate-800">
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div>
                              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                                Tiêu đề ngữ liệu
                              </label>
                              <input
                                type="text"
                                value={pg.title ?? ''}
                                onChange={(e) =>
                                  handleUpdatePassage(pg.id, {
                                    title: e.target.value,
                                  })
                                }
                                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                                Nguồn trích dẫn
                              </label>
                              <input
                                type="text"
                                value={pg.source ?? ''}
                                onChange={(e) =>
                                  handleUpdatePassage(pg.id, {
                                    source: e.target.value,
                                  })
                                }
                                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                              />
                            </div>
                          </div>
                          <div
                            className={`grid gap-4 ${showMathPreview ? 'lg:grid-cols-2' : 'grid-cols-1'}`}
                          >
                            <div>
                              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                                Nội dung (hỗ trợ Markdown & LaTeX)
                              </label>
                              <textarea
                                rows={6}
                                value={pg.content}
                                onChange={(e) =>
                                  handleUpdatePassage(pg.id, {
                                    content: e.target.value,
                                  })
                                }
                                className="w-full rounded-lg border border-slate-300 bg-white p-2.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                              />
                            </div>
                            {showMathPreview && (
                              <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                                <span className="mb-1.5 block text-[11px] font-semibold uppercase text-slate-400">
                                  Xem trước KaTeX
                                </span>
                                <MathText
                                  text={pg.content}
                                  className="text-sm text-slate-800 dark:text-slate-200"
                                />
                              </div>
                            )}
                          </div>
                        </div>
                      </details>
                    ))}
                  </div>
                </div>
              )}

              {/* Questions Selector + Editor */}
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                {/* Question List Sidebar */}
                <div className="space-y-2 lg:col-span-4">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Danh sách câu hỏi ({loadedExam.questions.length})
                  </h4>
                  <div className="max-h-[540px] space-y-1.5 overflow-y-auto pr-1">
                    {loadedExam.questions.map((q, index) => {
                      const active = selectedQuestion?.id === q.id;
                      const typeLabel =
                        q.type === 'mcq'
                          ? 'Trắc nghiệm'
                          : q.type === 'true_false'
                            ? 'Đúng / Sai'
                            : q.type === 'short_answer_or_matching'
                              ? q.mode === 'matching'
                                ? 'Ghép nối'
                                : 'Trả lời ngắn'
                              : 'Tự luận';
                      return (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => setSelectedQuestionId(q.id)}
                          className={`flex w-full items-start justify-between gap-2 rounded-xl border p-3 text-left transition ${
                            active
                              ? 'border-indigo-500 bg-indigo-50/70 dark:border-indigo-400 dark:bg-indigo-950/40'
                              : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800/60'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-bold text-slate-900 dark:text-white">
                                {q.questionNumber || `Câu ${index + 1}`}
                              </span>
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                {typeLabel}
                              </span>
                            </div>
                            <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">
                              {q.prompt}
                            </p>
                          </div>
                          <span className="shrink-0 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                            {q.points}đ
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Selected Question Detail Editor */}
                <div className="lg:col-span-8">
                  {selectedQuestion ? (
                    <QuestionQuickEditor
                      question={selectedQuestion}
                      showMathPreview={showMathPreview}
                      onChange={(updater) =>
                        handleUpdateQuestion(selectedQuestion.id, updater)
                      }
                    />
                  ) : (
                    <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-slate-700">
                      Chọn một câu hỏi bên trái để kiểm tra hoặc chỉnh sửa.
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : (
            /* JSON Tab */
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Chỉnh sửa trực tiếp cấu trúc <code className="font-mono">ExamSchema</code> JSON. Hệ thống kiểm tra hợp lệ theo thời gian thực.
                </p>
                <button
                  type="button"
                  onClick={handleApplyJson}
                  disabled={jsonValidationErrors.length > 0}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Áp dụng JSON
                </button>
              </div>

              <textarea
                rows={18}
                value={jsonDraft}
                onChange={(e) => handleJsonDraftChange(e.target.value)}
                spellCheck={false}
                className="w-full rounded-xl border border-slate-300 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-emerald-300 outline-none focus:border-indigo-500 dark:border-slate-700"
              />

              {jsonValidationErrors.length > 0 ? (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300">
                  <p className="mb-1.5 font-semibold">
                    Phát hiện {jsonValidationErrors.length} lỗi cấu trúc JSON:
                  </p>
                  <ul className="list-disc space-y-0.5 pl-4">
                    {jsonValidationErrors.slice(0, 8).map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>
                    {jsonApplyMessage ?? 'Cấu trúc JSON hợp lệ theo chuẩn ExamSchema.'}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface QuestionQuickEditorProps {
  question: Question;
  showMathPreview: boolean;
  onChange: (updater: (q: Question) => Question) => void;
}

function QuestionQuickEditor({
  question,
  showMathPreview,
  onChange,
}: QuestionQuickEditorProps) {
  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/40 p-4 dark:border-slate-800 dark:bg-slate-800/30">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm font-bold text-slate-900 dark:text-white">
          {question.questionNumber || `Câu ${question.order}`}
        </span>
        <div className="flex items-center gap-2">
          <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
            Điểm gốc:
          </label>
          <input
            type="number"
            min={0}
            step={0.25}
            value={question.points}
            onChange={(e) => {
              const pts = Math.max(0, parseFloat(e.target.value) || 0);
              onChange((q) => ({ ...q, points: pts }));
            }}
            className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-semibold dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
        </div>
      </div>

      {/* Prompt + Preview */}
      <div
        className={`grid gap-3 ${showMathPreview ? 'md:grid-cols-2' : 'grid-cols-1'}`}
      >
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
            Nội dung câu hỏi
          </label>
          <textarea
            rows={4}
            value={question.prompt}
            onChange={(e) =>
              onChange((q) => ({ ...q, prompt: e.target.value }))
            }
            className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
        </div>
        {showMathPreview && (
          <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
            <span className="mb-1 block text-[11px] font-semibold uppercase text-slate-400">
              Xem trước
            </span>
            <MathText
              text={question.prompt}
              className="text-sm text-slate-800 dark:text-slate-100"
            />
          </div>
        )}
      </div>

      {/* Type-specific fields */}
      {question.type === 'mcq' && (
        <McqFieldsEditor
          question={question}
          showMathPreview={showMathPreview}
          onChange={(next) => onChange(() => next)}
        />
      )}

      {question.type === 'true_false' && (
        <TrueFalseFieldsEditor
          question={question}
          showMathPreview={showMathPreview}
          onChange={(next) => onChange(() => next)}
        />
      )}

      {question.type === 'short_answer_or_matching' &&
        question.mode === 'short_answer' && (
          <ShortAnswerFieldsEditor
            question={question}
            onChange={(next) => onChange(() => next)}
          />
        )}

      {question.type === 'short_answer_or_matching' &&
        question.mode === 'matching' && (
          <MatchingFieldsEditor
            question={question}
            onChange={(next) => onChange(() => next)}
          />
        )}

      {question.type === 'essay' && (
        <EssayFieldsEditor
          question={question}
          onChange={(next) => onChange(() => next)}
        />
      )}

      {/* Explanation */}
      <div
        className={`grid gap-3 ${showMathPreview ? 'md:grid-cols-2' : 'grid-cols-1'}`}
      >
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
            Lời giải / Giải thích đáp án
          </label>
          <textarea
            rows={3}
            value={question.explanation ?? ''}
            onChange={(e) =>
              onChange((q) => ({ ...q, explanation: e.target.value }))
            }
            placeholder="Nhập giải thích chi tiết (hỗ trợ LaTeX $...$)..."
            className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
        </div>
        {showMathPreview && (
          <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
            <span className="mb-1 block text-[11px] font-semibold uppercase text-slate-400">
              Xem trước lời giải
            </span>
            <MathText
              text={question.explanation || '_Chưa có lời giải_'}
              className="text-xs text-slate-700 dark:text-slate-200"
            />
          </div>
        )}
      </div>
    </div>
  );
}

function McqFieldsEditor({
  question,
  showMathPreview,
  onChange,
}: {
  question: McqQuestion;
  showMathPreview: boolean;
  onChange: (next: McqQuestion) => void;
}) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
          Các phương án & Đáp án đúng
        </span>
        <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
          Đáp án đúng: {question.correctOption}
        </span>
      </div>
      <div className="space-y-2">
        {question.options.map((opt) => {
          const isCorrect = question.correctOption === opt.key;
          return (
            <div
              key={opt.key}
              className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-900 sm:flex-row sm:items-center"
            >
              <button
                type="button"
                onClick={() =>
                  onChange({ ...question, correctOption: opt.key as McqOptionKey })
                }
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold transition ${
                  isCorrect
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                }`}
                title="Nhấp để chọn làm đáp án đúng"
              >
                {opt.key}
              </button>
              <input
                type="text"
                value={opt.text}
                onChange={(e) =>
                  onChange({
                    ...question,
                    options: question.options.map((o) =>
                      o.key === opt.key ? { ...o, text: e.target.value } : o,
                    ),
                  })
                }
                className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              {showMathPreview && (
                <div className="min-w-[120px] text-xs text-slate-700 dark:text-slate-200">
                  <MathText text={opt.text} inline />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TrueFalseFieldsEditor({
  question,
  showMathPreview,
  onChange,
}: {
  question: TrueFalseQuestion;
  showMathPreview: boolean;
  onChange: (next: TrueFalseQuestion) => void;
}) {
  return (
    <div className="space-y-2">
      <span className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
        Các mệnh đề Đúng / Sai (a - d)
      </span>
      <div className="space-y-2">
        {question.statements.map((stmt) => (
          <div
            key={stmt.id}
            className="space-y-1.5 rounded-lg border border-slate-200 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-900"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-slate-100 text-xs font-bold uppercase dark:bg-slate-800">
                {stmt.id}
              </span>
              <input
                type="text"
                value={stmt.text}
                onChange={(e) =>
                  onChange({
                    ...question,
                    statements: question.statements.map((s) =>
                      s.id === stmt.id ? { ...s, text: e.target.value } : s,
                    ),
                  })
                }
                className="min-w-[200px] flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    onChange({
                      ...question,
                      statements: question.statements.map((s) =>
                        s.id === (stmt.id as TrueFalseStatementId)
                          ? { ...s, isTrue: true }
                          : s,
                      ),
                    })
                  }
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                    stmt.isTrue
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  Đúng
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChange({
                      ...question,
                      statements: question.statements.map((s) =>
                        s.id === (stmt.id as TrueFalseStatementId)
                          ? { ...s, isTrue: false }
                          : s,
                      ),
                    })
                  }
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                    !stmt.isTrue
                      ? 'bg-rose-600 text-white'
                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  Sai
                </button>
              </div>
            </div>
            {showMathPreview && (
              <div className="pl-8 text-xs text-slate-600 dark:text-slate-300">
                <MathText text={stmt.text} inline />
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function ShortAnswerFieldsEditor({
  question,
  onChange,
}: {
  question: ShortAnswerQuestion;
  onChange: (next: ShortAnswerQuestion) => void;
}) {
  return (
    <div className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900 sm:grid-cols-3">
      <div>
        <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
          Đáp án chuẩn
        </label>
        <input
          type="text"
          value={question.correctAnswer}
          onChange={(e) => {
            const val = e.target.value;
            const accepted = Array.from(
              new Set([val, ...question.acceptedAnswers].filter(Boolean)),
            );
            onChange({
              ...question,
              correctAnswer: val,
              acceptedAnswers: accepted,
            });
          }}
          className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        />
      </div>
      <div>
        <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
          Các biến thể chấp nhận (cách nhau dấu ;)
        </label>
        <input
          type="text"
          value={question.acceptedAnswers.join('; ')}
          onChange={(e) =>
            onChange({
              ...question,
              acceptedAnswers: e.target.value
                .split(';')
                .map((s) => s.trim())
                .filter(Boolean),
            })
          }
          className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        />
      </div>
      <div>
        <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
          Đơn vị (nếu có)
        </label>
        <input
          type="text"
          value={question.unit ?? ''}
          onChange={(e) => onChange({ ...question, unit: e.target.value })}
          className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        />
      </div>
    </div>
  );
}

function MatchingFieldsEditor({
  question,
  onChange,
}: {
  question: MatchingQuestion;
  onChange: (next: MatchingQuestion) => void;
}) {
  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
      <span className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
        Cặp ghép nối đúng (Cột A → Cột B)
      </span>
      <div className="space-y-2">
        {question.leftColumn.map((left) => (
          <div
            key={left.id}
            className="flex flex-wrap items-center gap-2 text-xs"
          >
            <span className="w-6 font-bold text-slate-700 dark:text-slate-200">
              {left.id}.
            </span>
            <input
              type="text"
              value={left.label}
              onChange={(e) =>
                onChange({
                  ...question,
                  leftColumn: question.leftColumn.map((item) =>
                    item.id === left.id
                      ? { ...item, label: e.target.value }
                      : item,
                  ),
                })
              }
              className="min-w-[160px] flex-1 rounded-lg border border-slate-300 bg-slate-50 px-2 py-1 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <span className="text-slate-400">→</span>
            <select
              value={question.correctPairs[left.id] ?? ''}
              onChange={(e) =>
                onChange({
                  ...question,
                  correctPairs: {
                    ...question.correctPairs,
                    [left.id]: e.target.value,
                  },
                })
              }
              className="rounded-lg border border-slate-300 bg-slate-50 px-2 py-1 font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="">-- Chọn --</option>
              {question.rightColumn.map((right) => (
                <option key={right.id} value={right.id}>
                  {right.id} ({right.label})
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>
    </div>
  );
}

function EssayFieldsEditor({
  question,
  onChange,
}: {
  question: EssayQuestion;
  onChange: (next: EssayQuestion) => void;
}) {
  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
          Số từ mục tiêu:
        </label>
        <input
          type="number"
          min={0}
          value={question.targetWordCount ?? ''}
          onChange={(e) =>
            onChange({
              ...question,
              targetWordCount: e.target.value
                ? parseInt(e.target.value, 10)
                : undefined,
            })
          }
          placeholder="VD: 200"
          className="w-24 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        />
      </div>
      <div>
        <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
          Hướng dẫn chấm (Rubric)
        </label>
        <textarea
          rows={3}
          value={question.rubric}
          onChange={(e) => onChange({ ...question, rubric: e.target.value })}
          className="w-full rounded-lg border border-slate-300 bg-slate-50 p-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        />
      </div>
    </div>
  );
}

export default UploadView;
