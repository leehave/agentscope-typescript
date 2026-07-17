/**
 * Credential module — provider API key / endpoint configuration.
 *
 * Port of agentscope.credential
 */

export { CredentialBase } from './base.js';
export type { ModelCard, EmbeddingModelBase } from './base.js';

export { AnthropicCredential } from './anthropic.js';
export { DashScopeCredential } from './dashscope.js';
export { DeepSeekCredential } from './deepseek.js';
export { GeminiCredential } from './gemini.js';
export { MoonshotCredential } from './moonshot.js';
export { OllamaCredential } from './ollama.js';
export { OpenAICredential } from './openai.js';
export { XAICredential } from './xai.js';

export { CredentialFactory } from './factory.js';
