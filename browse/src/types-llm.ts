/**
 * Shared LLM types - single source of truth for all LLM interactions.
 *
 * @module types-llm
 */

/**
 * LLM Provider type.
 */
export type LLMProvider = 'anthropic' | 'openai' | 'aliyun';

/**
 * LLM Client interface - used by TCParser, FixSuggester, and tests.
 */
export interface LLMClient {
  /** Complete a prompt and return the response */
  complete(prompt: string, options?: LLMClientOptions): Promise<string>;
  /** Check if the client is available */
  isAvailable(): boolean;
  /** Get the model name being used */
  getModelName(): string;
}

/**
 * Options for LLM completion.
 */
export interface LLMClientOptions {
  /** Timeout in milliseconds */
  timeout?: number;
  /** Maximum tokens to generate */
  maxTokens?: number;
  /** Temperature (0-1) */
  temperature?: number;
  /** System prompt override */
  systemPrompt?: string;
}

/**
 * LLM Client configuration.
 */
export interface LLMClientConfig {
  /** Provider type */
  provider?: LLMProvider;
  /** API key (from environment or config) */
  apiKey?: string;
  /** Model to use */
  model?: string;
  /** Base URL override (for OpenAI-compatible APIs like Aliyun) */
  baseUrl?: string;
  /** Default timeout */
  defaultTimeout?: number;
  /** Default max tokens */
  defaultMaxTokens?: number;
  /** Default temperature */
  defaultTemperature?: number;
}