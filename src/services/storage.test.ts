import { describe, expect, it, beforeEach } from 'vitest';
import { detectGeminiKeyMode } from '../types/aiProvider';
import type { ActiveExamSession, ExamSchema } from '../types/exam';
import {
  clearActiveExamSession,
  clearGeminiApiKey,
  exportExamToJson,
  getActiveExamSession,
  getAIProviderSettings,
  getActiveAIProviderConfig,
  getGeminiApiKey,
  getProviderConfig,
  getSelectedGeminiModel,
  getUiPreferences,
  importExamFromJson,
  saveActiveAIProviderConfig,
  saveActiveExamSession,
  saveProviderConfig,
  setFontSizePreference,
  setGeminiApiKey,
  setSelectedGeminiModel,
  setThemePreference,
  STORAGE_KEYS,
  validateExamSchema,
} from './storage';

const sampleExam: ExamSchema = {
  id: 'exam-vsat-01',
  title: 'Đề thi thử Ngữ văn V-SAT 2027',
  subject: 'Ngữ văn',
  gradeLevel: '12',
  examStandard: 'vsat',
  durationMinutes: 90,
  totalPoints: 150,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
  sourceFileName: 'de-ngu-van.pdf',
  sections: [
    {
      id: 'sec-1',
      title: 'Phần I. Đọc hiểu',
      order: 1,
    },
    {
      id: 'sec-2',
      title: 'Phần II. Viết',
      order: 2,
    },
  ],
  passageGroups: [
    {
      id: 'passage-1',
      title: 'Ngữ liệu 1',
      content: 'Đoạn trích văn học mẫu.',
      source: 'Nguồn trích dẫn',
    },
  ],
  questions: [
    {
      id: 'q-1',
      sectionId: 'sec-1',
      order: 1,
      type: 'mcq',
      prompt: 'Phương thức biểu đạt chính là gì?',
      points: 5,
      passageGroupId: 'passage-1',
      options: [
        { key: 'A', text: 'Tự sự' },
        { key: 'B', text: 'Nghị luận' },
        { key: 'C', text: 'Biểu cảm' },
        { key: 'D', text: 'Miêu tả' },
      ],
      correctOption: 'B',
    },
    {
      id: 'q-2',
      sectionId: 'sec-1',
      order: 2,
      type: 'true_false',
      prompt: 'Xác định tính đúng/sai của các nhận định sau:',
      points: 10,
      passageGroupId: 'passage-1',
      statements: [
        { id: 'a', text: 'Nhận định a', isTrue: true },
        { id: 'b', text: 'Nhận định b', isTrue: false },
        { id: 'c', text: 'Nhận định c', isTrue: true },
        { id: 'd', text: 'Nhận định d', isTrue: false },
      ],
    },
    {
      id: 'q-3',
      sectionId: 'sec-1',
      order: 3,
      type: 'short_answer_or_matching',
      mode: 'short_answer',
      prompt: 'Tính giá trị $x = 2 + 3$:',
      points: 5,
      correctAnswer: '5',
      acceptedAnswers: ['5', '5.0'],
      numericTolerance: 0,
    },
    {
      id: 'q-4',
      sectionId: 'sec-1',
      order: 4,
      type: 'short_answer_or_matching',
      mode: 'matching',
      prompt: 'Nối cột A với cột B:',
      points: 10,
      leftColumn: [
        { id: '1', label: 'Ẩn dụ' },
        { id: '2', label: 'Hoán dụ' },
      ],
      rightColumn: [
        { id: 'A', label: 'Chuyển tên gọi theo quan hệ tương đồng' },
        { id: 'B', label: 'Chuyển tên gọi theo quan hệ tương cận' },
      ],
      correctPairs: { '1': 'A', '2': 'B' },
    },
    {
      id: 'q-5',
      sectionId: 'sec-2',
      order: 5,
      type: 'essay',
      prompt: 'Viết bài văn nghị luận xã hội khoảng 600 chữ.',
      points: 120,
      targetWordCount: 600,
      minWordCount: 450,
      maxWordCount: 750,
      rubric: 'Đúng hình thức, lập luận chặt chẽ, dẫn chứng thuyết phục.',
    },
  ],
  scoringConfig: {
    primaryScale: 'vsat_150',
    moetScaleMax: 10,
    vsatScaleMax: 150,
    sectionWeights: [
      { sectionId: 'sec-1', points: 30 },
      { sectionId: 'sec-2', points: 120 },
    ],
  },
};

describe('storage helpers & schema validation', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('validates and round-trips ExamSchema via JSON export/import', () => {
    const json = exportExamToJson(sampleExam);
    const result = importExamFromJson(json);
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.exam.id).toBe(sampleExam.id);
      expect(result.exam.questions).toHaveLength(5);
    }
  });

  it('rejects malformed exam payloads cleanly', () => {
    const res = validateExamSchema({ id: '', questions: [] });
    expect(res.valid).toBe(false);
    if (!res.valid) {
      expect(res.errors.length).toBeGreaterThan(0);
    }
  });

  it('persists Gemini key, model, UI preferences, and ActiveExamSession in localStorage', () => {
    setGeminiApiKey('  test-key-123  ');
    expect(getGeminiApiKey()).toBe('test-key-123');
    clearGeminiApiKey();
    expect(getGeminiApiKey()).toBe('');

    expect(getSelectedGeminiModel()).toBe('gemini-2.5-flash');
    setSelectedGeminiModel('gemini-2.5-pro');
    expect(getSelectedGeminiModel()).toBe('gemini-2.5-pro');

    setThemePreference('dark');
    setFontSizePreference('L');
    expect(getUiPreferences()).toEqual({ theme: 'dark', fontSize: 'L' });

    const session: ActiveExamSession = {
      examId: 'exam-vsat-01',
      answers: {
        'q-1': { type: 'mcq', selectedOption: 'B' },
      },
      flaggedIds: ['q-2'],
      startedAt: '2026-12-09T10:00:00.000Z',
      lastSavedAt: '2026-12-09T10:00:05.000Z',
      elapsedSeconds: 5,
      remainingSeconds: 5395,
      isPaused: false,
      currentQuestionIndex: 1,
    };

    saveActiveExamSession(session);
    const loaded = getActiveExamSession();
    expect(loaded?.examId).toBe('exam-vsat-01');
    expect(loaded?.flaggedIds).toEqual(['q-2']);

    clearActiveExamSession();
    expect(getActiveExamSession()).toBeNull();
  });

  it('persists multi-provider AI settings and preserves backward compatibility with legacy Gemini key', () => {
    window.localStorage.setItem(STORAGE_KEYS.geminiApiKey, 'AIzaLegacyKey123');
    window.localStorage.setItem(STORAGE_KEYS.geminiModel, 'gemini-2.5-pro');

    const migrated = getAIProviderSettings();
    expect(migrated.activeProvider).toBe('google_gemini');
    expect(migrated.profiles.google_gemini.apiKey).toBe('AIzaLegacyKey123');
    expect(migrated.profiles.google_gemini.model).toBe('gemini-2.5-pro');

    saveProviderConfig({
      provider: 'google_gemini',
      apiKey: 'AQ.VertexExpressKey',
      model: 'gemini-3-flash-preview',
      pdfIngestionMode: 'vision',
    });

    saveActiveAIProviderConfig({
      provider: 'openai',
      apiKey: 'sk-openai-test',
      model: 'gpt-4o',
      baseUrl: 'https://api.openai.com/v1',
      pdfIngestionMode: 'text',
    });

    const active = getActiveAIProviderConfig();
    expect(active.provider).toBe('openai');
    expect(active.model).toBe('gpt-4o');

    const geminiProfile = getProviderConfig('google_gemini');
    expect(geminiProfile.apiKey).toBe('AQ.VertexExpressKey');
    expect(geminiProfile.model).toBe('gemini-3-flash-preview');
    expect(getGeminiApiKey()).toBe('AQ.VertexExpressKey');
    expect(getSelectedGeminiModel()).toBe('gemini-3-flash-preview');
  });

  it('detects Gemini key modes accurately', () => {
    expect(detectGeminiKeyMode('AQ.Ab8RN6L...')).toBe('vertex_express');
    expect(detectGeminiKeyMode('AIzaSyD...')).toBe('ai_studio');
    expect(detectGeminiKeyMode('sk-other')).toBe('unknown');
    expect(detectGeminiKeyMode('')).toBe('unknown');
  });
});
