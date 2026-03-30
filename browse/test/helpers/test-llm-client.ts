/**
 * Test helper for LLM client creation.
 *
 * Provides:
 * - Environment variable detection
 * - Test skipping when no API key
 * - Cost tracking
 */

import { describe, test, beforeAll, afterAll } from 'bun:test';
import { RealLLMClient, isLLMConfigured, getDetectedProvider } from '../../src/llm-client';
import type { LLMClient } from '../../src/types-llm';

// Cost tracking
let totalCost = 0;
const COST_PER_1K_TOKENS: Record<string, number> = {
  'qwen-plus': 0.0008,      // Aliyun Qwen-Plus
  'qwen-turbo': 0.0003,     // Aliyun Qwen-Turbo
  'claude-3-5-haiku': 0.001, // Anthropic Haiku
  'gpt-4o-mini': 0.00015,   // OpenAI GPT-4o-mini
};

/**
 * Check if real LLM testing is enabled.
 */
export function isRealLLMEnabled(): boolean {
  return isLLMConfigured();
}

/**
 * Get the detected provider name.
 */
export function getProvider(): string {
  return getDetectedProvider();
}

/**
 * Get test LLM client (or null if not available).
 */
export function getTestLLMClient(): LLMClient | null {
  if (!isRealLLMEnabled()) {
    return null;
  }
  return new RealLLMClient({
    defaultMaxTokens: 2048, // Limit tokens for cost control
  });
}

/**
 * Skip test if no API key, with informative message.
 */
export function skipIfNoLLM(): void {
  if (!isRealLLMEnabled()) {
    console.log('⚠️ Skipping test: No LLM API key found');
    console.log('   Set one of: DASHSCOPE_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY');
    throw new Error('SKIP: No API key');
  }
}

/**
 * Track cost for a completion.
 */
export function trackCost(model: string, inputTokens: number, outputTokens: number): void {
  const rate = COST_PER_1K_TOKENS[model] || 0.001;
  const cost = (inputTokens + outputTokens) * rate / 1000;
  totalCost += cost;
}

/**
 * Get total cost for the test run.
 */
export function getTotalCost(): number {
  return totalCost;
}

/**
 * Reset cost tracking.
 */
export function resetCost(): void {
  totalCost = 0;
}

/**
 * Decorator for real LLM tests - auto-skips if no API key.
 */
export function realLLMTest(name: string, fn: () => Promise<void>): void {
  test(name, async () => {
    if (!isRealLLMEnabled()) {
      console.log(`[SKIPPED] ${name} - No LLM API key`);
      return;
    }
    await fn();
  });
}

/**
 * Setup/teardown for real LLM test suite.
 */
export function setupRealLLMTests(): void {
  beforeAll(() => {
    resetCost();
    const provider = getDetectedProvider();
    console.log(`\n🤖 Using LLM provider: ${provider}`);
  });

  afterAll(() => {
    console.log(`\n📊 Total LLM cost: $${getTotalCost().toFixed(4)}`);
  });
}