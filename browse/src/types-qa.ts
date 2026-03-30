/**
 * Shared type definitions for Testcase-Driven QA.
 *
 * These types are the single source of truth for:
 * - Test case parsing and execution
 * - Error correlation across sources
 * - Fix suggestion generation
 * - Trend persistence
 *
 * @module types-qa
 */

import type { LogEntry, NetworkEntry } from './buffers';

// ─── Test Case Types ────────────────────────────────────────────────────────

/**
 * Metadata for a test case file.
 */
export interface TCMetadata {
  /** Unique identifier for the test case */
  id: string;
  /** Human-readable name */
  name: string;
  /** Test case version */
  version: string;
  /** Tags for categorization */
  tags?: string[];
  /** Expected duration in seconds */
  expectedDuration?: number;
  /** Author of the test case */
  author?: string;
  /** Creation timestamp (ISO 8601) */
  createdAt?: string;
  /** Last modified timestamp (ISO 8601) */
  modifiedAt?: string;
}

/**
 * A single step in a test case.
 */
export interface TestStep {
  /** Action to perform */
  action: 'goto' | 'fill' | 'click' | 'verify' | 'wait' | 'select' | 'hover' | 'press' | 'scroll';
  /** Primary CSS selector or @ref */
  selector?: string;
  /** Fallback selectors if primary fails (self-healing) */
  fallbackSelectors?: string[];
  /** Semantic target description (e.g., "email field", "login button") - resolved at runtime */
  target?: string;
  /** Value for fill/select actions */
  value?: string;
  /** Assertion for verify actions */
  assertion?: string;
  /** Timeout in milliseconds */
  timeout?: number;
  /** Human-readable description */
  description?: string;
  /** Expected outcome for this step */
  expectedOutcome?: string;
}

/**
 * A parsed test case ready for execution.
 */
export interface TestCase {
  /** Test case metadata */
  id: string;
  /** Human-readable description */
  description: string;
  /** Ordered list of steps to execute */
  steps: TestStep[];
  /** Optional metadata */
  metadata?: TCMetadata;
  /** Target URL (can be overridden at runtime) */
  baseUrl?: string;
  /** Authentication requirements */
  auth?: TCAuthConfig;
}

/**
 * Authentication configuration for a test case.
 */
export interface TCAuthConfig {
  /** Auth type */
  type: 'cookie' | 'form' | 'basic' | 'none';
  /** Cookie file path for cookie auth */
  cookieFile?: string;
  /** Login URL for form auth */
  loginUrl?: string;
  /** Credentials (redacted in reports) */
  credentials?: {
    username?: string;
    password?: string;
  };
}

/**
 * Result of parsing a test case.
 */
export interface TCParseResult {
  /** Successfully parsed test case */
  tc?: TestCase;
  /** Parse errors if parsing failed */
  errors: TCParseError[];
  /** Warnings that don't block execution */
  warnings: string[];
  /** Which parser was used */
  parserUsed: 'llm' | 'structured' | 'template';
}

/**
 * Error during test case parsing.
 */
export interface TCParseError {
  /** Error message */
  message: string;
  /** Line number in source (if applicable) */
  line?: number;
  /** Step index that failed */
  stepIndex?: number;
  /** Severity */
  severity: 'error' | 'warning';
}

// ─── Error Correlation Types ────────────────────────────────────────────────

/**
 * A backend log entry (Java, PHP, Node, etc.).
 */
export interface BackendLogEntry {
  /** Timestamp in milliseconds since epoch */
  timestamp: number;
  /** Log level (ERROR, WARN, INFO, etc.) */
  level: string;
  /** Log message */
  message: string;
  /** Source file or log name */
  source: string;
  /** Request ID for correlation */
  requestId?: string;
  /** Stack trace if available */
  stackTrace?: string;
  /** Additional context as key-value pairs */
  context?: Record<string, string>;
  /** Raw log line */
  raw?: string;
}

/**
 * An error correlated across multiple sources.
 */
export interface CorrelatedError {
  /** Unique identifier for this error group */
  id: string;
  /** Timestamp of the error (earliest from all sources) */
  timestamp: number;
  /** Which sources reported this error */
  sources: ('console' | 'network' | 'backend')[];
  /** Console error if present */
  consoleError?: LogEntry;
  /** Network error if present */
  networkError?: NetworkEntry & { responseBody?: string };
  /** Backend error if present */
  backendError?: BackendLogEntry;
  /** Test step that triggered this error (0-indexed) */
  testStep: number;
  /** Request ID for backend correlation */
  requestId?: string;
  /** Computed severity */
  severity: 'critical' | 'high' | 'medium' | 'low';
  /** Error category */
  category: string;
  /** Deduplicated count (how many times this error appeared) */
  count: number;
}

/**
 * Interface for error sources (dependency injection).
 */
export interface ErrorSource {
  /** Get errors since a timestamp */
  getErrors(since: number): ErrorEntry[];
  /** Get the name of this source */
  readonly name: string;
}

/**
 * Generic error entry from any source.
 */
export interface ErrorEntry {
  timestamp: number;
  message: string;
  level: string;
  source: 'console' | 'network' | 'backend';
  rawData?: unknown;
}

// ─── Fix Suggestion Types ───────────────────────────────────────────────────

/**
 * A suggested fix for an error.
 */
export interface FixSuggestion {
  /** The error this fix addresses */
  error: CorrelatedError;
  /** Confidence score (0-100) */
  confidence: number;
  /** Source file path */
  file?: string;
  /** Line number */
  line?: number;
  /** Human-readable suggestion */
  suggestion: string;
  /** Code diff (unified format) */
  codeDiff?: string;
  /** Related files that might need changes */
  relatedFiles?: string[];
  /** How to apply this fix */
  applyInstructions?: string;
  /** Why this fix is suggested */
  reasoning?: string;
}

/**
 * Result of fix suggestion generation.
 */
export interface FixSuggestionResult {
  /** Generated suggestions */
  suggestions: FixSuggestion[];
  /** Errors during suggestion generation */
  errors: string[];
  /** LLM model used */
  model?: string;
  /** Time taken in ms */
  durationMs: number;
}

// ─── Trend Store Types ──────────────────────────────────────────────────────

/**
 * A QA run record for trend tracking.
 */
export interface QARunRecord {
  /** Unique run ID */
  id: string;
  /** Run timestamp (ISO 8601) */
  timestamp: string;
  /** Target URL */
  url: string;
  /** Health score (0-100) */
  healthScore: number;
  /** Number of test cases run */
  testCasesRun: number;
  /** Number of test cases passed */
  testCasesPassed: number;
  /** Number of errors found */
  errorsFound: number;
  /** Errors by source */
  errorsBySource: {
    console: number;
    network: number;
    backend: number;
  };
  /** Fixes applied */
  fixesApplied: number;
  /** Duration in seconds */
  durationSeconds: number;
  /** Branch name */
  branch?: string;
  /** Commit SHA */
  commit?: string;
}

/**
 * Trend metrics over time.
 */
export interface TrendMetrics {
  /** Average health score over period */
  avgHealthScore: number;
  /** Trend direction */
  healthTrend: 'improving' | 'declining' | 'stable';
  /** Most common errors */
  topErrors: Array<{ message: string; count: number }>;
  /** Fix success rate */
  fixSuccessRate: number;
  /** Total runs in period */
  totalRuns: number;
  /** Period start (ISO 8601) */
  periodStart: string;
  /** Period end (ISO 8601) */
  periodEnd: string;
}

// ─── Execution Types ────────────────────────────────────────────────────────

/**
 * Result of executing a single test step.
 */
export interface TestStepResult {
  /** Step index */
  stepIndex: number;
  /** Step that was executed */
  step: TestStep;
  /** Whether the step passed */
  passed: boolean;
  /** Error message if failed */
  error?: string;
  /** Screenshot path */
  screenshotPath?: string;
  /** Time taken in ms */
  durationMs: number;
  /** Selector that was used (may differ from input due to self-healing) */
  usedSelector?: string;
}

/**
 * Result of executing a test case.
 */
export interface TestCaseResult {
  /** Test case ID */
  tcId: string;
  /** Whether all steps passed */
  passed: boolean;
  /** Individual step results */
  stepResults: TestStepResult[];
  /** Errors found during execution */
  errors: CorrelatedError[];
  /** Fix suggestions generated */
  fixSuggestions: FixSuggestion[];
  /** Total duration in ms */
  durationMs: number;
  /** Screenshot paths */
  screenshots: string[];
}

/**
 * Configuration for parallel execution.
 */
export interface ParallelExecutorConfig {
  /** Maximum parallel contexts */
  maxContexts: number;
  /** Timeout per test case in ms */
  timeoutMs: number;
  /** Whether to retry on crash */
  retryOnCrash: boolean;
  /** Maximum LLM calls in parallel */
  maxParallelLLMCalls: number;
}

// ─── Cache Types ────────────────────────────────────────────────────────────

/**
 * Cache key for parsed test cases.
 */
export interface TCCacheKey {
  /** File path */
  path: string;
  /** Content hash */
  contentHash: string;
  /** Template version */
  templateVersion: string;
}

/**
 * Cache entry for a parsed test case.
 */
export interface TCCacheEntry {
  /** Cache key */
  key: TCCacheKey;
  /** Parsed test case */
  tc: TestCase;
  /** When cached (ISO 8601) */
  cachedAt: string;
  /** Parser used */
  parserUsed: 'llm' | 'structured';
}

// ─── Degradation Types ──────────────────────────────────────────────────────

/**
 * Degradation level when components fail.
 */
export type DegradationLevel =
  | 0  // Full features available
  | 1  // LLM down: structured parser only, no fix suggestions
  | 2  // Backend logs down: console + network only
  | 3  // SQLite down: in-memory trends
  | 4; // Multiple failures: basic execution + raw report

/**
 * Status of QA system components.
 */
export interface QASystemStatus {
  /** Current degradation level */
  degradationLevel: DegradationLevel;
  /** LLM status */
  llm: 'available' | 'unavailable' | 'degraded';
  /** Backend log watcher status */
  backendLogs: 'available' | 'unavailable' | 'no-files';
  /** Trend store status */
  trendStore: 'available' | 'unavailable';
  /** Browser status */
  browser: 'available' | 'unavailable';
  /** Warning messages */
  warnings: string[];
}