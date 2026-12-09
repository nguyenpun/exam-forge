/**
 * Multi-Provider AI Gateway types, presets, and connection test contracts.
 * Supports Google Gemini (Vertex AI Express AQ.* & AI Studio AIza*),
 * OpenAI, Anthropic, OpenRouter, and Custom OpenAI-compatible endpoints.
 */

export type AIProviderId =
  | 'google_gemini'
  | 'openai'
  | 'anthropic'
  | 'openrouter'
  | 'custom_openai_compatible';

export type AIProviderType = AIProviderId;

export type GeminiKeyMode = 'vertex_express' | 'ai_studio' | 'unknown';

export type PdfIngestionMode = 'auto' | 'vision' | 'text';

export interface AIProviderConfig {
  provider: AIProviderId;
  apiKey: string;
  model: string;
  baseUrl?: string;
  customHeaders?: Record<string, string>;
  pdfIngestionMode?: PdfIngestionMode;
}

export type AIProviderProfilesMap = Record<AIProviderId, AIProviderConfig>;

export interface StoredAIProviderSettings {
  activeProvider: AIProviderId;
  profiles: AIProviderProfilesMap;
}

export const GEMINI_VERTEX_EXPRESS_PRESETS = [
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-2.0-flash',
  'gemini-3-flash-preview',
  'gemini-3.1-pro-preview',
] as const;

export const OPENAI_MODEL_PRESETS = [
  'gpt-4o',
  'gpt-4o-mini',
  'gpt-4.1',
  'gpt-4.1-mini',
  'o3-mini',
] as const;

export const ANTHROPIC_MODEL_PRESETS = [
  'claude-sonnet-4-20250514',
  'claude-3-7-sonnet-20250219',
  'claude-3-5-haiku-20241022',
] as const;

export const OPENROUTER_MODEL_PRESETS = [
  'google/gemini-2.5-flash',
  'openai/gpt-4o-mini',
  'anthropic/claude-3.5-sonnet',
  'deepseek/deepseek-chat-v3-0324',
] as const;

export const CUSTOM_OPENAI_MODEL_PRESETS = [
  'gpt-4o-mini',
  'qwen2.5-72b-instruct',
  'llama-3.3-70b-instruct',
] as const;

export interface AIProviderPresetMeta {
  id: AIProviderId;
  label: string;
  defaultModel: string;
  defaultBaseUrl?: string;
  models: readonly string[];
}

export type ProviderPreset = AIProviderPresetMeta;

export const AI_PROVIDER_PRESETS: Record<AIProviderId, AIProviderPresetMeta> = {
  google_gemini: {
    id: 'google_gemini',
    label: 'Google Gemini (AI Studio / Vertex Express)',
    defaultModel: 'gemini-2.5-flash',
    models: GEMINI_VERTEX_EXPRESS_PRESETS,
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    defaultModel: 'gpt-4o-mini',
    defaultBaseUrl: 'https://api.openai.com/v1',
    models: OPENAI_MODEL_PRESETS,
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic Claude',
    defaultModel: 'claude-sonnet-4-20250514',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    models: ANTHROPIC_MODEL_PRESETS,
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    defaultModel: 'google/gemini-2.5-flash',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    models: OPENROUTER_MODEL_PRESETS,
  },
  custom_openai_compatible: {
    id: 'custom_openai_compatible',
    label: 'Custom OpenAI-Compatible',
    defaultModel: 'gpt-4o-mini',
    defaultBaseUrl: 'http://localhost:11434/v1',
    models: CUSTOM_OPENAI_MODEL_PRESETS,
  },
};

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
  detectedMode?: GeminiKeyMode;
  availableModels?: string[];
  models?: string[];
}

/**
 * Detects whether a Google Gemini API key is a Vertex AI Express key (AQ.*)
 * or a Google AI Studio key (AIza*).
 */
export function detectGeminiKeyMode(apiKey: string): GeminiKeyMode {
  const trimmed = apiKey.trim();
  if (!trimmed) return 'unknown';
  if (trimmed.startsWith('AQ.')) return 'vertex_express';
  if (trimmed.startsWith('AIza')) return 'ai_studio';
  return 'unknown';
}
