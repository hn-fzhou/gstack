/**
 * Parallel Executor - Run test cases in parallel with isolated contexts.
 *
 * Features:
 * - Semaphore-based concurrency control
 * - Isolated browser contexts per TC
 * - Timeout handling
 * - Crash recovery
 *
 * @module parallel-executor
 */

import type { TestCase, TestCaseResult, TestStepResult, ParallelExecutorConfig } from './types-qa';
import { QA_MEMORY_CONFIG, QA_TIMEOUT_CONFIG } from './config';

// ─── Types ───────────────────────────────────────────────────────────────────

interface ExecutionContext {
  id: string;
  tc: TestCase;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'timeout';
  result?: TestCaseResult;
  startTime?: number;
  endTime?: number;
}

interface ExecutionOptions {
  /** Callback for progress updates */
  onProgress?: (tcId: string, stepIndex: number, status: string) => void;
  /** Callback for completion */
  onComplete?: (tcId: string, result: TestCaseResult) => void;
  /** Callback for errors */
  onError?: (tcId: string, error: Error) => void;
}

// ─── Semaphore for Concurrency Control ───────────────────────────────────────

class Semaphore {
  private permits: number;
  private waitQueue: Array<() => void> = [];

  constructor(permits: number) {
    this.permits = permits;
  }

  async acquire(): Promise<void> {
    if (this.permits > 0) {
      this.permits--;
      return;
    }

    return new Promise<void>((resolve) => {
      this.waitQueue.push(() => {
        this.permits--;
        resolve();
      });
    });
  }

  release(): void {
    this.permits++;
    const next = this.waitQueue.shift();
    if (next) {
      next();
    }
  }

  get available(): number {
    return this.permits;
  }
}

// ─── Parallel Executor Class ─────────────────────────────────────────────────

export class ParallelExecutor {
  private config: ParallelExecutorConfig;
  private contextSemaphore: Semaphore;
  private llmSemaphore: Semaphore;
  private contexts: Map<string, ExecutionContext> = new Map();
  private isRunning: boolean = false;

  constructor(config?: Partial<ParallelExecutorConfig>) {
    this.config = {
      maxContexts: config?.maxContexts ?? QA_MEMORY_CONFIG.maxParallelContexts,
      timeoutMs: config?.timeoutMs ?? QA_TIMEOUT_CONFIG.stepTimeout,
      retryOnCrash: config?.retryOnCrash ?? true,
      maxParallelLLMCalls: config?.maxParallelLLMCalls ?? QA_MEMORY_CONFIG.maxParallelLLMCalls,
    };
    this.contextSemaphore = new Semaphore(this.config.maxContexts);
    this.llmSemaphore = new Semaphore(this.config.maxParallelLLMCalls);
  }

  /**
   * Execute multiple test cases in parallel.
   */
  async executeAll(
    testCases: TestCase[],
    executor: (tc: TestCase) => Promise<TestCaseResult>,
    options?: ExecutionOptions
  ): Promise<Map<string, TestCaseResult>> {
    const results = new Map<string, TestCaseResult>();
    this.isRunning = true;

    // Create execution contexts
    for (const tc of testCases) {
      this.contexts.set(tc.id, {
        id: tc.id,
        tc,
        status: 'pending',
      });
    }

    // Execute in parallel with semaphore
    const promises = testCases.map(tc => this.executeOne(tc, executor, options));

    try {
      const allResults = await Promise.allSettled(promises);

      for (let i = 0; i < testCases.length; i++) {
        const result = allResults[i];
        const tcId = testCases[i].id;

        if (result.status === 'fulfilled') {
          results.set(tcId, result.value);
        } else {
          // Create failed result
          const failedResult: TestCaseResult = {
            tcId,
            passed: false,
            stepResults: [],
            errors: [],
            fixSuggestions: [],
            durationMs: 0,
            screenshots: [],
          };
          results.set(tcId, failedResult);
          options?.onError?.(tcId, result.reason);
        }
      }
    } finally {
      this.isRunning = false;
      this.contexts.clear();
    }

    return results;
  }

  /**
   * Execute a single test case with resource management.
   */
  private async executeOne(
    tc: TestCase,
    executor: (tc: TestCase) => Promise<TestCaseResult>,
    options?: ExecutionOptions
  ): Promise<TestCaseResult> {
    const context = this.contexts.get(tc.id)!;
    context.status = 'running';
    context.startTime = Date.now();

    let lastError: Error | null = null;
    let attempts = 0;
    const maxAttempts = this.config.retryOnCrash ? 2 : 1;

    while (attempts < maxAttempts) {
      attempts++;

      // Acquire semaphore (wait for available slot)
      await this.contextSemaphore.acquire();

      try {
        // Execute with timeout
        const result = await this.executeWithTimeout(
          tc,
          executor,
          this.config.timeoutMs * tc.steps.length, // Scale timeout by step count
          options
        );

        context.status = 'completed';
        context.result = result;
        context.endTime = Date.now();

        options?.onComplete?.(tc.id, result);
        return result;

      } catch (err: any) {
        lastError = err;

        if (err.name === 'TimeoutError' || err.message?.includes('timeout')) {
          context.status = 'timeout';
          break; // Don't retry on timeout
        }

        if (err.message?.includes('crash') || err.message?.includes('browser')) {
          console.warn(`Browser crash on TC ${tc.id}, attempt ${attempts}`);
          if (attempts < maxAttempts) {
            // Wait before retry
            await this.sleep(1000);
            continue;
          }
        }

        context.status = 'failed';

      } finally {
        this.contextSemaphore.release();
      }
    }

    // All attempts failed
    const failedResult: TestCaseResult = {
      tcId: tc.id,
      passed: false,
      stepResults: [],
      errors: [{
        id: `error-${tc.id}`,
        timestamp: Date.now(),
        sources: ['console'],
        severity: 'high',
        category: 'execution',
        testStep: -1,
        count: 1,
      }],
      fixSuggestions: [],
      durationMs: Date.now() - (context.startTime || 0),
      screenshots: [],
    };

    if (lastError) {
      options?.onError?.(tc.id, lastError);
    }

    return failedResult;
  }

  /**
   * Execute with timeout wrapper.
   */
  private async executeWithTimeout(
    tc: TestCase,
    executor: (tc: TestCase) => Promise<TestCaseResult>,
    timeoutMs: number,
    options?: ExecutionOptions
  ): Promise<TestCaseResult> {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        const error = new Error(`Test case ${tc.id} timed out after ${timeoutMs}ms`);
        error.name = 'TimeoutError';
        reject(error);
      }, timeoutMs);

      executor(tc)
        .then(result => {
          clearTimeout(timeout);
          resolve(result);
        })
        .catch(err => {
          clearTimeout(timeout);
          reject(err);
        });
    });
  }

  /**
   * Get LLM semaphore for rate limiting LLM calls.
   */
  async acquireLLMSlot(): Promise<() => void> {
    await this.llmSemaphore.acquire();
    return () => this.llmSemaphore.release();
  }

  /**
   * Get current execution status.
   */
  getStatus(): {
    isRunning: boolean;
    totalContexts: number;
    availableSlots: number;
    pending: number;
    running: number;
    completed: number;
    failed: number;
  } {
    let pending = 0;
    let running = 0;
    let completed = 0;
    let failed = 0;

    for (const ctx of this.contexts.values()) {
      switch (ctx.status) {
        case 'pending': pending++; break;
        case 'running': running++; break;
        case 'completed': completed++; break;
        case 'failed':
        case 'timeout':
          failed++; break;
      }
    }

    return {
      isRunning: this.isRunning,
      totalContexts: this.config.maxContexts,
      availableSlots: this.contextSemaphore.available,
      pending,
      running,
      completed,
      failed,
    };
  }

  /**
   * Cancel all pending executions.
   */
  cancel(): void {
    this.isRunning = false;
    for (const ctx of this.contexts.values()) {
      if (ctx.status === 'pending') {
        ctx.status = 'failed';
      }
    }
  }

  /**
   * Sleep utility.
   */
  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

// ─── Convenience Functions ────────────────────────────────────────────────────

/**
 * Execute test cases in parallel with default configuration.
 */
export async function executeParallel(
  testCases: TestCase[],
  executor: (tc: TestCase) => Promise<TestCaseResult>,
  options?: ExecutionOptions
): Promise<Map<string, TestCaseResult>> {
  const parallelExecutor = new ParallelExecutor();
  return parallelExecutor.executeAll(testCases, executor, options);
}