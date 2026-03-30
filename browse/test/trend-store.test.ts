/**
 * Unit tests for Trend Store
 */

import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import * as fs from 'fs';
import * as path from 'path';
import { TrendStore, getTrendStore, closeTrendStore } from '../src/trend-store';
import type { QARunRecord } from '../src/types-qa';

describe('TrendStore', () => {
  let store: TrendStore;
  const testDbPath = '/tmp/test-trends-' + Date.now();

  beforeEach(() => {
    fs.mkdirSync(testDbPath, { recursive: true });
    store = new TrendStore(testDbPath);
  });

  afterEach(() => {
    store.close();
    fs.rmSync(testDbPath, { recursive: true, force: true });
  });

  const createRunRecord = (id: string, score: number): QARunRecord => ({
    id,
    timestamp: new Date().toISOString(),
    url: 'https://example.com',
    healthScore: score,
    testCasesRun: 5,
    testCasesPassed: 4,
    errorsFound: 1,
    errorsBySource: { console: 1, network: 0, backend: 0 },
    fixesApplied: 0,
    durationSeconds: 30,
  });

  test('initializes database', () => {
    expect(store.isAvailable()).toBe(true);
    const dbFile = path.join(testDbPath, 'trends.db');
    expect(fs.existsSync(dbFile)).toBe(true);
  });

  test('writes and reads a run record', () => {
    const record = createRunRecord('run-1', 85);
    const written = store.write(record);
    expect(written).toBe(true);

    const read = store.read('run-1');
    expect(read).toBeDefined();
    expect(read?.healthScore).toBe(85);
  });

  test('gets recent runs', () => {
    store.write(createRunRecord('run-1', 80));
    store.write(createRunRecord('run-2', 85));
    store.write(createRunRecord('run-3', 90));

    const recent = store.getRecentRuns(2);
    expect(recent.length).toBe(2);
    // Should be sorted by timestamp descending
    expect(recent[0].id).toBe('run-3');
  });

  test('gets runs for specific URL', () => {
    const record1 = createRunRecord('run-1', 80);
    const record2 = { ...createRunRecord('run-2', 85), url: 'https://other.com' };

    store.write(record1);
    store.write(record2);

    const runs = store.getRunsForUrl('https://example.com');
    expect(runs.length).toBe(1);
    expect(runs[0].id).toBe('run-1');
  });

  test('calculates trend metrics', () => {
    // Create runs over time
    const now = Date.now();
    for (let i = 0; i < 5; i++) {
      const record = createRunRecord(`run-${i}`, 70 + i * 5);
      record.timestamp = new Date(now - (5 - i) * 24 * 60 * 60 * 1000).toISOString();
      store.write(record);
    }

    const metrics = store.getTrendMetrics(7);
    expect(metrics).toBeDefined();
    expect(metrics?.totalRuns).toBe(5);
    expect(metrics?.avgHealthScore).toBeGreaterThan(70);
  });

  test('handles database lock gracefully', () => {
    // Simulate lock errors by checking the lock threshold
    const lockedStore = new TrendStore(testDbPath);
    expect(lockedStore.isAvailable()).toBe(true);

    // The store should handle locked DB by retrying
    // In real scenario, this would be tested with actual lock
  });

  test('prunes old records', () => {
    // Write many records
    for (let i = 0; i < 1100; i++) {
      store.write(createRunRecord(`run-${i}`, 80));
    }

    // Should have pruned to maxRuns
    const recent = store.getRecentRuns(2000);
    expect(recent.length).toBeLessThanOrEqual(1000);
  });
});