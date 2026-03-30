/**
 * RealLLMClient - Multi-provider LLM client for production and testing.
 *
 * Supports:
 * - Anthropic (Claude)
 * - OpenAI
 * - Aliyun Bailian (Qwen) - OpenAI-compatible
 *
 * @module llm-client
 */

import OpenAI from 'openai';
import type { LLMClient, LLMClientOptions, LLMClientConfig, LLMProvider } from './types-llm';
import { QA_TIMEOUT_CONFIG } from './config';

// Default configuration per provider
const DEFAULT_CONFIGS: Record<LLMProvider, LLMClientConfig> = {
  anthropic: {
    provider: 'anthropic',
    model: 'claude-3-5-haiku-20241022',
    defaultTimeout: QA_TIMEOUT_CONFIG.llmTimeout,
    defaultMaxTokens: 4096,
    defaultTemperature: 0.3,
  },
  openai: {
    provider: 'openai',
    model: 'gpt-4o-mini',
    defaultTimeout: QA_TIMEOUT_CONFIG.llmTimeout,
    defaultMaxTokens: 4096,
    defaultTemperature: 0.3,
  },
  aliyun: {
    provider: 'aliyun',
    model: 'qwen-plus',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultTimeout: QA_TIMEOUT_CONFIG.llmTimeout,
    defaultMaxTokens: 4096,
    defaultTemperature: 0.3,
  },
};

// Environment variable names per provider
const API_KEY_ENV_VARS: Record<LLMProvider, string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  aliyun: 'DASHSCOPE_API_KEY',
};

/**
 * Auto-detect provider from environment variables.
 */
function detectProvider(): LLMProvider {
  if (process.env.DASHSCOPE_API_KEY) return 'aliyun';
  if (process.env.ANTHROPIC_API_KEY) return 'anthropic';
  if (process.env.OPENAI_API_KEY) return 'openai';
  return 'aliyun'; // Default to aliyun
}

/**
 * Real LLM client using OpenAI SDK (supports Anthropic via OpenAI-compatible mode too).
 */
export class RealLLMClient implements LLMClient {
  private client: OpenAI | null;
  private config: LLMClientConfig;
  private available: boolean;
  private provider: LLMProvider;

  constructor(config?: Partial<LLMClientConfig>) {
    // Determine provider
    this.provider = config?.provider || detectProvider();

    // Merge with defaults
    this.config = { ...DEFAULT_CONFIGS[this.provider], ...config };

    // Get API key from config or environment
    const apiKey = this.config.apiKey || process.env[API_KEY_ENV_VARS[this.provider]];

    if (apiKey) {
      this.client = new OpenAI({
        apiKey,
        baseURL: this.config.baseUrl,
      });
      this.available = true;
    } else {
      this.client = null;
      this.available = false;
      console.warn(`RealLLMClient: No API key provided for ${this.provider}. Set ${API_KEY_ENV_VARS[this.provider]}`);
    }
  }

  async complete(prompt: string, options?: LLMClientOptions): Promise<string> {
    if (!this.client || !this.available) {
      throw new Error(`LLM client not available. Set ${API_KEY_ENV_VARS[this.provider]}`);
    }

    const timeout = options?.timeout || this.config.defaultTimeout!;
    const maxTokens = options?.maxTokens || this.config.defaultMaxTokens!;
    const temperature = options?.temperature || this.config.defaultTemperature!;
    const systemPrompt = options?.systemPrompt || 'You are a helpful QA testing assistant.';

    try {
      const response = await this.client.chat.completions.create({
        model: this.config.model!,
        max_tokens: maxTokens,
        temperature: temperature,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: prompt },
        ],
      }, {
        timeout,
      });

      return response.choices[0]?.message?.content || '';
    } catch (err: any) {
      if (err.name === 'TimeoutError' || err.message?.includes('timeout')) {
        throw new Error(`LLM request timed out after ${timeout}ms`);
      }
      throw err;
    }
  }

  isAvailable(): boolean {
    return this.available && this.client !== null;
  }

  getModelName(): string {
    return this.config.model || 'unknown';
  }

  getProvider(): LLMProvider {
    return this.provider;
  }

  /**
   * Mark client as unavailable (for degradation testing).
   */
  setUnavailable(): void {
    this.available = false;
  }

  /**
   * Re-enable client (for recovery testing).
   */
  setAvailable(): void {
    if (this.client) {
      this.available = true;
    }
  }
}

// ─── Singleton Factory ─────────────────────────────────────────────────────

let defaultClient: LLMClient | null = null;

/**
 * Get default LLM client (singleton).
 */
export function getLLMClient(config?: Partial<LLMClientConfig>): LLMClient {
  if (!defaultClient) {
    defaultClient = new RealLLMClient(config);
  }
  return defaultClient;
}

/**
 * Reset default client (for testing).
 */
export function resetLLMClient(): void {
  defaultClient = null;
}

/**
 * Check if any LLM provider is configured.
 */
export function isLLMConfigured(): boolean {
  return !!(
    process.env.DASHSCOPE_API_KEY ||
    process.env.ANTHROPIC_API_KEY ||
    process.env.OPENAI_API_KEY
  );
}

/**
 * Get the detected provider name.
 */
export function getDetectedProvider(): LLMProvider {
  return detectProvider();
}