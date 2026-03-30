/**
 * Error Correlator - Cross-source error correlation.
 *
 * Correlates errors from:
 * - Browser console logs
 * - Network requests/responses
 * - Backend server logs
 *
 * Correlation methods:
 * - Timestamp proximity (±2s window)
 * - Request ID matching (X-Request-ID)
 * - Step association
 *
 * @module error-correlator
 */

import * as crypto from 'crypto';
import type { LogEntry, NetworkEntry } from './buffers';
import type {
  CorrelatedError,
  BackendLogEntry,
  ErrorSource,
  ErrorEntry,
} from './types-qa';
import { QA_CORRELATION_CONFIG } from './config';

// ─── Error Correlator Class ──────────────────────────────────────────────────

export class ErrorCorrelator {
  private consoleSource: ErrorSource | null;
  private networkSource: ErrorSource | null;
  private backendSource: ErrorSource | null;
  private timeWindowMs: number;
  private currentStep: number = 0;

  constructor(
    consoleSource?: ErrorSource,
    networkSource?: ErrorSource,
    backendSource?: ErrorSource,
  ) {
    this.consoleSource = consoleSource || null;
    this.networkSource = networkSource || null;
    this.backendSource = backendSource || null;
    this.timeWindowMs = QA_CORRELATION_CONFIG.timeWindowMs;
  }

  /**
   * Set the current test step for error association.
   */
  setCurrentStep(step: number): void {
    this.currentStep = step;
  }

  /**
   * Correlate errors from all sources within a time window.
   */
  correlate(
    since: number,
    until?: number
  ): CorrelatedError[] {
    const end = until || Date.now();
    const errors: CorrelatedError[] = [];

    // Collect errors from each source
    const consoleErrors = this.consoleSource?.getErrors(since) || [];
    const networkErrors = this.networkSource?.getErrors(since) || [];
    const backendErrors = this.backendSource?.getErrors(since) || [];

    // Track which errors have been correlated
    const correlated = new Set<string>();

    // First pass: correlate by request ID
    for (const networkErr of networkErrors) {
      if (networkErr.timestamp > end) continue;

      const requestId = this.extractRequestId(networkErr);
      if (requestId) {
        const group = this.findByRequestId(
          requestId,
          networkErr,
          consoleErrors,
          backendErrors,
          end
        );

        if (group) {
          const correlatedErr = this.createCorrelatedError(group, requestId);
          errors.push(correlatedErr);
          correlated.add(this.errorKey(networkErr));
          for (const e of group.console || []) {
            correlated.add(this.errorKey(e));
          }
          for (const e of group.backend || []) {
            correlated.add(this.errorKey(e));
          }
        }
      }
    }

    // Second pass: correlate by timestamp proximity
    for (const networkErr of networkErrors) {
      if (correlated.has(this.errorKey(networkErr))) continue;
      if (networkErr.timestamp > end) continue;

      const group = this.findByTimestamp(
        networkErr.timestamp,
        consoleErrors,
        backendErrors,
        end
      );

      if (group.console.length > 0 || group.backend.length > 0) {
        const correlatedErr = this.createCorrelatedError({
          network: networkErr,
          ...group,
        });
        errors.push(correlatedErr);
        correlated.add(this.errorKey(networkErr));
        for (const e of group.console) {
          correlated.add(this.errorKey(e));
        }
        for (const e of group.backend) {
          correlated.add(this.errorKey(e));
        }
      }
    }

    // Third pass: add uncorrelated errors
    for (const consoleErr of consoleErrors) {
      if (correlated.has(this.errorKey(consoleErr))) continue;
      if (consoleErr.timestamp > end) continue;

      errors.push(this.createCorrelatedError({ console: consoleErr }));
    }

    for (const networkErr of networkErrors) {
      if (correlated.has(this.errorKey(networkErr))) continue;
      if (networkErr.timestamp > end) continue;

      errors.push(this.createCorrelatedError({ network: networkErr }));
    }

    for (const backendErr of backendErrors) {
      if (correlated.has(this.errorKey(backendErr))) continue;
      if (backendErr.timestamp > end) continue;

      errors.push(this.createCorrelatedError({ backend: backendErr }));
    }

    // Deduplicate if enabled
    if (QA_CORRELATION_CONFIG.deduplicateErrors) {
      return this.deduplicate(errors);
    }

    return errors;
  }

  /**
   * Find errors by request ID.
   */
  private findByRequestId(
    requestId: string,
    networkErr: ErrorEntry,
    consoleErrors: ErrorEntry[],
    backendErrors: ErrorEntry[],
    end: number
  ): { network?: ErrorEntry; console: ErrorEntry[]; backend: ErrorEntry[] } | null {
    const console = consoleErrors.filter(e =>
      e.timestamp <= end &&
      this.extractRequestId(e) === requestId
    );

    const backend = backendErrors.filter(e =>
      e.timestamp <= end &&
      this.extractRequestId(e) === requestId
    );

    if (console.length === 0 && backend.length === 0) {
      return null;
    }

    return { network: networkErr, console, backend };
  }

  /**
   * Find errors by timestamp proximity.
   */
  private findByTimestamp(
    timestamp: number,
    consoleErrors: ErrorEntry[],
    backendErrors: ErrorEntry[],
    end: number
  ): { console: ErrorEntry[]; backend: ErrorEntry[] } {
    const console = consoleErrors.filter(e =>
      e.timestamp <= end &&
      Math.abs(e.timestamp - timestamp) <= this.timeWindowMs
    );

    const backend = backendErrors.filter(e =>
      e.timestamp <= end &&
      Math.abs(e.timestamp - timestamp) <= this.timeWindowMs
    );

    return { console, backend };
  }

  /**
   * Extract request ID from an error entry.
   */
  private extractRequestId(entry: ErrorEntry): string | undefined {
    const rawData = entry.rawData as any;

    // Check network request headers
    if (rawData?.headers) {
      return rawData.headers['x-request-id'] ||
             rawData.headers['X-Request-ID'];
    }

    // Check backend log for request ID
    if (rawData?.requestId) {
      return rawData.requestId;
    }

    // Check message for request ID pattern
    const match = entry.message.match(/request[-_]?id[:\s]*([a-f0-9-]+)/i);
    if (match) {
      return match[1];
    }

    return undefined;
  }

  /**
   * Create a correlated error from grouped errors.
   */
  private createCorrelatedError(
    group: {
      network?: ErrorEntry;
      console?: ErrorEntry | ErrorEntry[];
      backend?: ErrorEntry | ErrorEntry[];
    },
    requestId?: string
  ): CorrelatedError {
    const sources: ('console' | 'network' | 'backend')[] = [];

    const consoleArr = Array.isArray(group.console)
      ? group.console
      : group.console ? [group.console] : [];
    const backendArr = Array.isArray(group.backend)
      ? group.backend
      : group.backend ? [group.backend] : [];

    if (consoleArr.length > 0) sources.push('console');
    if (group.network) sources.push('network');
    if (backendArr.length > 0) sources.push('backend');

    // Get earliest timestamp
    const timestamps = [
      ...consoleArr.map(e => e.timestamp),
      group.network?.timestamp || 0,
      ...backendArr.map(e => e.timestamp),
    ].filter(Boolean);

    const timestamp = Math.min(...timestamps);

    // Determine severity
    const severity = this.determineSeverity(group.network, consoleArr, backendArr);

    // Determine category
    const category = this.determineCategory(group.network, consoleArr, backendArr);

    return {
      id: `err-${crypto.randomUUID().slice(0, 8)}`,
      timestamp,
      sources,
      consoleError: consoleArr[0]?.rawData as LogEntry | undefined,
      networkError: group.network?.rawData as NetworkEntry | undefined,
      backendError: backendArr[0]?.rawData as BackendLogEntry | undefined,
      testStep: this.currentStep,
      requestId,
      severity,
      category,
      count: 1,
    };
  }

  /**
   * Determine error severity - takes the highest severity across all sources.
   */
  private determineSeverity(
    network?: ErrorEntry,
    console?: ErrorEntry[],
    backend?: ErrorEntry[]
  ): 'critical' | 'high' | 'medium' | 'low' {
    let maxSeverity: 'critical' | 'high' | 'medium' | 'low' = 'low';

    // Check backend errors
    if (backend && backend.length > 0) {
      const levels = backend.map(e => e.level.toLowerCase());
      if (levels.some(l => l === 'fatal' || l === 'critical')) {
        maxSeverity = 'critical';
      } else if (levels.some(l => l === 'error') && maxSeverity !== 'critical') {
        maxSeverity = 'high';
      }
    }

    // Check network errors - 5xx is critical, 4xx is high
    if (network) {
      const status = (network.rawData as any)?.status;
      if (status >= 500 && maxSeverity !== 'critical') {
        maxSeverity = 'critical';
      } else if (status >= 400 && maxSeverity !== 'critical' && maxSeverity !== 'high') {
        maxSeverity = 'high';
      }
    }

    // Check console errors
    if (console && console.length > 0) {
      const levels = console.map(e => e.level.toLowerCase());
      if (levels.some(l => l === 'error') && maxSeverity !== 'critical' && maxSeverity !== 'high') {
        maxSeverity = 'medium';
      }
    }

    return maxSeverity;
  }

  /**
   * Determine error category.
   */
  private determineCategory(
    network?: ErrorEntry,
    console?: ErrorEntry[],
    backend?: ErrorEntry[]
  ): string {
    // Check for common error types
    const allMessages = [
      network?.message || '',
      ...console.map(e => e.message),
      ...backend.map(e => e.message),
    ].join(' ').toLowerCase();

    if (allMessages.includes('auth') || allMessages.includes('unauthorized')) {
      return 'authentication';
    }
    if (allMessages.includes('timeout') || allMessages.includes('etimedout')) {
      return 'timeout';
    }
    if (allMessages.includes('network') || allMessages.includes('enotfound')) {
      return 'network';
    }
    if (allMessages.includes('syntax') || allMessages.includes('parse')) {
      return 'syntax';
    }
    if (allMessages.includes('null') || allMessages.includes('undefined')) {
      return 'null-reference';
    }
    if (allMessages.includes('database') || allMessages.includes('sql')) {
      return 'database';
    }

    return 'unknown';
  }

  /**
   * Create a unique key for an error (for deduplication).
   */
  private errorKey(entry: ErrorEntry): string {
    return `${entry.source}:${entry.timestamp}:${entry.message.slice(0, 50)}`;
  }

  /**
   * Deduplicate similar errors.
   */
  private deduplicate(errors: CorrelatedError[]): CorrelatedError[] {
    const grouped = new Map<string, CorrelatedError>();

    for (const err of errors) {
      // Create a fingerprint based on message similarity
      const fingerprint = this.fingerprint(err);

      const existing = grouped.get(fingerprint);
      if (existing) {
        existing.count++;
        // Keep the earlier timestamp
        if (err.timestamp < existing.timestamp) {
          existing.timestamp = err.timestamp;
        }
        // Merge sources
        for (const src of err.sources) {
          if (!existing.sources.includes(src)) {
            existing.sources.push(src);
          }
        }
      } else {
        grouped.set(fingerprint, { ...err });
      }
    }

    return Array.from(grouped.values()).sort((a, b) => a.timestamp - b.timestamp);
  }

  /**
   * Create a fingerprint for deduplication.
   */
  private fingerprint(err: CorrelatedError): string {
    const parts = [
      err.category,
      err.severity,
      err.consoleError?.text?.slice(0, 30) || '',
      err.networkError?.url?.slice(-30) || '',
      err.backendError?.message?.slice(0, 30) || '',
    ];
    return parts.join(':');
  }
}

// ─── Console Error Source Adapter ─────────────────────────────────────────────

/**
 * Adapter for console buffer as an error source.
 */
export class ConsoleErrorSource implements ErrorSource {
  readonly name = 'console';
  private buffer: LogEntry[];

  constructor(buffer: LogEntry[]) {
    this.buffer = buffer;
  }

  getErrors(since: number): ErrorEntry[] {
    return this.buffer
      .filter(e => e.timestamp >= since && ['error', 'warning'].includes(e.level.toLowerCase()))
      .map(e => ({
        timestamp: e.timestamp,
        message: e.text,
        level: e.level,
        source: 'console' as const,
        rawData: e,
      }));
  }
}

// ─── Network Error Source Adapter ─────────────────────────────────────────────

/**
 * Adapter for network buffer as an error source.
 */
export class NetworkErrorSource implements ErrorSource {
  readonly name = 'network';
  private buffer: NetworkEntry[];

  constructor(buffer: NetworkEntry[]) {
    this.buffer = buffer;
  }

  getErrors(since: number): ErrorEntry[] {
    return this.buffer
      .filter(e => e.timestamp >= since && (e.status && e.status >= 400))
      .map(e => ({
        timestamp: e.timestamp,
        message: `${e.method} ${e.url} ${e.status}`,
        level: e.status && e.status >= 500 ? 'error' : 'warning',
        source: 'network' as const,
        rawData: e,
      }));
  }
}

// ─── Convenience Functions ────────────────────────────────────────────────────

/**
 * Create an error correlator with default sources.
 */
export function createErrorCorrelator(
  consoleBuffer?: LogEntry[],
  networkBuffer?: NetworkEntry[],
  backendErrors?: BackendLogEntry[]
): ErrorCorrelator {
  const consoleSource = consoleBuffer
    ? new ConsoleErrorSource(consoleBuffer)
    : undefined;

  const networkSource = networkBuffer
    ? new NetworkErrorSource(networkBuffer)
    : undefined;

  const backendSource = backendErrors
    ? {
        name: 'backend',
        getErrors: (since: number) => backendErrors
          .filter(e => e.timestamp >= since)
          .map(e => ({
            timestamp: e.timestamp,
            message: e.message,
            level: e.level,
            source: 'backend' as const,
            rawData: e,
          })),
      }
    : undefined;

  return new ErrorCorrelator(consoleSource, networkSource, backendSource);
}