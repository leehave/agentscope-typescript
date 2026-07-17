/**
 * TTS (Text-to-Speech) barrel export.
 */

export { TTSModelBase } from './base.js';
export { TTSResponse, TTSUsage, createTTSResponse } from './response.js';
export type { TTSUsageData, TTSResponseData } from './response.js';
export { TTSModelCard } from './model-card.js';
export type { TTSStatus, TTSModelCardConfig } from './model-card.js';
export { OpenAITTSModel } from './_openai/model.js';
export { DashScopeTTSModel } from './_dashscope/model.js';

export { DashScopeCosyVoiceTTSModel } from './_dashscope/cosyvoice-model.js';
export { DashScopeRealtimeTTSModel } from './_dashscope/realtime-model.js';
