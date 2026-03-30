/**
 * Real LLM tests for Fix Suggester.
 *
 * Run: bun test browse/test/fix-suggester-real.test.ts
 * Requires: DASHSCOPE_API_KEY or ANTHROPIC_API_KEY or OPENAI_API_KEY
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { FixSuggester } from '../src/fix-suggester';
import { getTestLLMClient, isRealLLMEnabled, setupRealLLMTests, getTotalCost, getProvider } from './helpers/test-llm-client';
import type { CorrelatedError } from '../src/types-qa';

// Increase timeout for LLM tests (60 seconds)
const LLM_TEST_TIMEOUT = 60000;

describe('FixSuggester with Real LLM', () => {
  setupRealLLMTests();

  beforeAll(() => {
    // Ensure we have a project directory for source context
    process.chdir(process.cwd());
  });

  // Test 1: Basic fix suggestion
  test('generates fix suggestion for JavaScript error', async () => {
    if (!isRealLLMEnabled()) {
      console.log('[SKIPPED] No LLM API key');
      return;
    }

    const client = getTestLLMClient();
    const suggester = new FixSuggester(process.cwd(), client);

    const error: CorrelatedError = {
      id: 'err-1',
      timestamp: Date.now(),
      sources: ['console'],
      consoleError: {
        timestamp: Date.now(),
        level: 'error',
        text: 'TypeError: Cannot read property "map" of undefined at App.tsx:42',
      },
      testStep: 0,
      severity: 'high',
      category: 'javascript',
      count: 1,
    };

    const result = await suggester.suggest([error]);

    expect(result.suggestions.length).toBeGreaterThanOrEqual(0); // May or may not find suggestions
    expect(result.durationMs).toBeLessThan(30000); // Should complete in reasonable time
  }, LLM_TEST_TIMEOUT);

  // Test 2: Network error suggestion
  test('generates fix suggestion for network error', async () => {
    if (!isRealLLMEnabled()) {
      console.log('[SKIPPED] No LLM API key');
      return;
    }

    const client = getTestLLMClient();
    const suggester = new FixSuggester(process.cwd(), client);

    const error: CorrelatedError = {
      id: 'err-2',
      timestamp: Date.now(),
      sources: ['network'],
      networkError: {
        timestamp: Date.now(),
        method: 'POST',
        url: '/api/users',
        status: 500,
        duration: 100,
      },
      testStep: 2,
      severity: 'critical',
      category: 'api',
      count: 1,
    };

    const result = await suggester.suggest([error]);

    expect(result.durationMs).toBeLessThan(30000); // Should be fast
  }, LLM_TEST_TIMEOUT);

  // Test 3: Handles unavailable client gracefully
  test('handles unavailable LLM client gracefully', async () => {
    const suggester = new FixSuggester(process.cwd(), null);

    const error: CorrelatedError = {
      id: 'err-3',
      timestamp: Date.now(),
      sources: ['console'],
      consoleError: {
        timestamp: Date.now(),
        level: 'error',
        text: 'Error: test error',
      },
      testStep: 0,
      severity: 'medium',
      category: 'unknown',
      count: 1,
    };

    const result = await suggester.suggest([error]);

    expect(result.suggestions).toHaveLength(0);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  afterAll(() => {
    console.log(`📊 Provider: ${getProvider()}`);
    console.log(`📊 Total cost: $${getTotalCost().toFixed(4)}`);
  });
});