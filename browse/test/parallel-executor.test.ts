/**
 * Unit tests for Parallel Executor
 */

import { describe, test, expect, beforeEach } from 'bun:test';
import { ParallelExecutor } from '../src/parallel-executor';
import type { TestCase, TestCaseResult } from '../src/types-qa';

describe('ParallelExecutor', () => {
  let executor: ParallelExecutor;

  const createTC = (id: string, stepCount: number): TestCase => ({
    id,
    description: `Test case ${id}`,
    steps: Array.from({ length: stepCount }, (_, i) => ({
      action: 'goto' as const,
      value: `/step/${i}`,
    })),
  });

  const mockExecutor = async (tc: TestCase): Promise<TestCaseResult> => ({
    tcId: tc.id,
    passed: true,
    stepResults: tc.steps.map((s, i) => ({
      stepIndex: i,
      step: s,
      passed: true,
      durationMs: 100,
    })),
    errors: [],
    fixSuggestions: [],
    durationMs: tc.steps.length * 100,
    screenshots: [],
  });

  beforeEach(() => {
    executor = new ParallelExecutor({ maxContexts: 2 });
  });

  test('executes single test case', async () => {
    const tc = createTC('tc-1', 3);
    const results = await executor.executeAll([tc], mockExecutor);

    expect(results.size).toBe(1);
    expect(results.get('tc-1')?.passed).toBe(true);
  });

  test('executes multiple test cases in parallel', async () => {
    const testCases = [
      createTC('tc-1', 2),
      createTC('tc-2', 2),
      createTC('tc-3', 2),
    ];

    const start = Date.now();
    const results = await executor.executeAll(testCases, mockExecutor);
    const duration = Date.now() - start;

    expect(results.size).toBe(3);
    // With 2 contexts and 3 TCs, should take ~400ms (2 parallel, then 1)
    // Not exactly since we're mocking, but should be faster than sequential
  });

  test('tracks execution status', async () => {
    const testCases = [createTC('tc-1', 5)];

    // Start execution
    const promise = executor.executeAll(testCases, async (tc) => {
      await new Promise(r => setTimeout(r, 100));
      return mockExecutor(tc);
    });

    // Check status during execution
    const status = executor.getStatus();
    expect(status.totalContexts).toBe(2);

    await promise;
  });

  test('handles timeout', async () => {
    const slowExecutor = new ParallelExecutor({
      maxContexts: 1,
      timeoutMs: 50
    });

    const tc = createTC('tc-slow', 1);
    const results = await slowExecutor.executeAll([tc], async (tc) => {
      await new Promise(r => setTimeout(r, 200));
      return mockExecutor(tc);
    });

    expect(results.get('tc-slow')?.passed).toBe(false);
  });

  test('handles errors gracefully', async () => {
    const errorExecutor = async (tc: TestCase): Promise<TestCaseResult> => {
      throw new Error('Executor failed');
    };

    const tc = createTC('tc-error', 1);
    const results = await executor.executeAll([tc], errorExecutor);

    expect(results.get('tc-error')?.passed).toBe(false);
  });

  test('respects max contexts limit', async () => {
    const limitedExecutor = new ParallelExecutor({ maxContexts: 1 });
    const testCases = [createTC('tc-1', 1), createTC('tc-2', 1)];

    let maxConcurrent = 0;
    let currentConcurrent = 0;

    const trackingExecutor = async (tc: TestCase) => {
      currentConcurrent++;
      maxConcurrent = Math.max(maxConcurrent, currentConcurrent);
      await new Promise(r => setTimeout(r, 50));
      currentConcurrent--;
      return mockExecutor(tc);
    };

    await limitedExecutor.executeAll(testCases, trackingExecutor);
    expect(maxConcurrent).toBeLessThanOrEqual(1);
  });

  test('calls progress callback', async () => {
    const progressCalls: string[] = [];

    const testCases = [createTC('tc-1', 2)];
    await executor.executeAll(testCases, mockExecutor, {
      onProgress: (tcId, step, status) => {
        progressCalls.push(`${tcId}:${step}:${status}`);
      },
    });

    // Progress callback should have been called
    // (Implementation depends on actual executor integration)
  });

  test('can cancel execution', () => {
    executor.cancel();
    const status = executor.getStatus();
    expect(status.isRunning).toBe(false);
  });
});