/**
 * Unit tests for Error Correlator
 */

import { describe, test, expect, beforeEach } from 'bun:test';
import { ErrorCorrelator, ConsoleErrorSource, NetworkErrorSource } from '../src/error-correlator';
import type { LogEntry, NetworkEntry } from '../src/buffers';
import type { ErrorEntry, BackendLogEntry } from '../src/types-qa';

describe('ErrorCorrelator', () => {
  let correlator: ErrorCorrelator;

  const consoleErrors: LogEntry[] = [
    { timestamp: 1000, level: 'error', text: 'TypeError: Cannot read property' },
    { timestamp: 2000, level: 'error', text: 'ReferenceError: x is not defined' },
  ];

  const networkErrors: NetworkEntry[] = [
    { timestamp: 1000, method: 'POST', url: '/api/login', status: 500, duration: 100 },
    { timestamp: 3000, method: 'GET', url: '/api/users', status: 404, duration: 50 },
  ];

  const backendErrors: BackendLogEntry[] = [
    { timestamp: 1000, level: 'ERROR', message: 'NullPointerException', source: 'app.log' },
    { timestamp: 2500, level: 'ERROR', message: 'Database connection failed', source: 'db.log' },
  ];

  beforeEach(() => {
    const consoleSource = new ConsoleErrorSource(consoleErrors);
    const networkSource = new NetworkErrorSource(networkErrors);

    correlator = new ErrorCorrelator(
      consoleSource,
      networkSource,
      {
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
    );
  });

  test('correlates errors by timestamp', () => {
    const errors = correlator.correlate(0);

    // Should find the correlated error at timestamp 1000
    const correlated = errors.find(e => e.sources.includes('console') && e.sources.includes('network'));
    expect(correlated).toBeDefined();
    expect(correlated?.sources).toContain('console');
    expect(correlated?.sources).toContain('network');
  });

  test('associates errors with test step', () => {
    correlator.setCurrentStep(3);
    const errors = correlator.correlate(0);

    for (const err of errors) {
      expect(err.testStep).toBe(3);
    }
  });

  test('determines correct severity', () => {
    const errors = correlator.correlate(0);

    // Network 500 error should be critical
    const critical = errors.find(e => e.severity === 'critical');
    expect(critical).toBeDefined();
  });

  test('categorizes errors', () => {
    const errors = correlator.correlate(0);

    expect(errors.every(e => e.category.length > 0)).toBe(true);
  });

  test('filters by time range', () => {
    const errors = correlator.correlate(1500, 2500);

    // Should only include errors in the range
    expect(errors.every(e => e.timestamp >= 1500 && e.timestamp <= 2500)).toBe(true);
  });

  test('deduplicates similar errors', () => {
    // Add duplicate console errors
    const duplicateConsole: LogEntry[] = [
      { timestamp: 1000, level: 'error', text: 'TypeError: Cannot read property' },
      { timestamp: 1050, level: 'error', text: 'TypeError: Cannot read property' },
    ];

    const consoleSource = new ConsoleErrorSource(duplicateConsole);
    const corr = new ErrorCorrelator(consoleSource);
    const errors = corr.correlate(0);

    // Should be deduplicated
    const typeErrors = errors.filter(e => e.consoleError?.text.includes('TypeError'));
    expect(typeErrors.length).toBe(1);
    expect(typeErrors[0].count).toBe(2);
  });
});

describe('ConsoleErrorSource', () => {
  test('filters to errors and warnings', () => {
    const entries: LogEntry[] = [
      { timestamp: 1000, level: 'error', text: 'Error' },
      { timestamp: 2000, level: 'warning', text: 'Warning' },
      { timestamp: 3000, level: 'info', text: 'Info' },
    ];

    const source = new ConsoleErrorSource(entries);
    const errors = source.getErrors(0);

    expect(errors.length).toBe(2);
    expect(errors.every(e => ['error', 'warning'].includes(e.level.toLowerCase()))).toBe(true);
  });
});

describe('NetworkErrorSource', () => {
  test('filters to 4xx and 5xx status codes', () => {
    const entries: NetworkEntry[] = [
      { timestamp: 1000, method: 'GET', url: '/ok', status: 200, duration: 50 },
      { timestamp: 2000, method: 'GET', url: '/not-found', status: 404, duration: 50 },
      { timestamp: 3000, method: 'GET', url: '/error', status: 500, duration: 50 },
    ];

    const source = new NetworkErrorSource(entries);
    const errors = source.getErrors(0);

    expect(errors.length).toBe(2);
    expect(errors.every(e => (e.rawData as NetworkEntry).status! >= 400)).toBe(true);
  });
});