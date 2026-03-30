/**
 * Trend Store - SQLite-based persistence for QA metrics.
 *
 * Stores QA run history for trend analysis:
 * - Health scores over time
 * - Error frequency
 * - Fix success rate
 *
 * @module trend-store
 */

import * as fs from 'fs';
import * as path from 'path';
import { Database } from 'bun:sqlite';
import type { QARunRecord, TrendMetrics } from './types-qa';
import { QA_TREND_CONFIG, QA_DEGRADATION_CONFIG } from './config';

// ─── Database Schema ────────────────────────────────────────────────────────

const SCHEMA = `
CREATE TABLE IF NOT EXISTS qa_runs (
  id TEXT PRIMARY KEY,
  timestamp TEXT NOT NULL,
  url TEXT NOT NULL,
  health_score INTEGER NOT NULL,
  test_cases_run INTEGER NOT NULL,
  test_cases_passed INTEGER NOT NULL,
  errors_found INTEGER NOT NULL,
  errors_console INTEGER DEFAULT 0,
  errors_network INTEGER DEFAULT 0,
  errors_backend INTEGER DEFAULT 0,
  fixes_applied INTEGER DEFAULT 0,
  duration_seconds INTEGER NOT NULL,
  branch TEXT,
  commit_sha TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_qa_runs_timestamp ON qa_runs(timestamp);
CREATE INDEX IF NOT EXISTS idx_qa_runs_url ON qa_runs(url);
CREATE INDEX IF NOT EXISTS idx_qa_runs_branch ON qa_runs(branch);

CREATE TABLE IF NOT EXISTS error_patterns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL,
  message TEXT NOT NULL,
  source TEXT NOT NULL,
  severity TEXT NOT NULL,
  count INTEGER DEFAULT 1,
  FOREIGN KEY (run_id) REFERENCES qa_runs(id)
);

CREATE INDEX IF NOT EXISTS idx_error_patterns_message ON error_patterns(message);
`;

// ─── TrendStore Class ────────────────────────────────────────────────────────

export class TrendStore {
  private db: Database | null = null;
  private dbPath: string;
  private lockErrors: number = 0;
  private available: boolean = true;

  constructor(stateDir: string) {
    this.dbPath = path.join(stateDir, QA_TREND_CONFIG.dbFilename);
    this.init();
  }

  /**
   * Initialize the database connection.
   */
  private init(): void {
    try {
      // Ensure directory exists
      const dir = path.dirname(this.dbPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }

      this.db = new Database(this.dbPath);
      this.db.exec(SCHEMA);
      this.pruneOldRuns();
    } catch (err: any) {
      console.error(`TrendStore init failed: ${err.message}`);
      this.available = false;
    }
  }

  /**
   * Check if the store is available.
   */
  isAvailable(): boolean {
    return this.available && this.db !== null;
  }

  /**
   * Write a QA run record.
   */
  write(record: QARunRecord): boolean {
    if (!this.isAvailable() || !this.db) {
      return false;
    }

    try {
      const stmt = this.db.prepare(`
        INSERT INTO qa_runs (
          id, timestamp, url, health_score, test_cases_run, test_cases_passed,
          errors_found, errors_console, errors_network, errors_backend,
          fixes_applied, duration_seconds, branch, commit_sha
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      stmt.run(
        record.id,
        record.timestamp,
        record.url,
        record.healthScore,
        record.testCasesRun,
        record.testCasesPassed,
        record.errorsFound,
        record.errorsBySource.console,
        record.errorsBySource.network,
        record.errorsBySource.backend,
        record.fixesApplied,
        record.durationSeconds,
        record.branch || null,
        record.commit || null
      );

      this.lockErrors = 0;

      // Prune if over limit
      this.pruneIfOverLimit();

      return true;
    } catch (err: any) {
      if (err.code === 'SQLITE_BUSY' || err.message?.includes('locked')) {
        this.lockErrors++;
        if (this.lockErrors >= QA_DEGRADATION_CONFIG.sqliteLockThreshold) {
          console.warn('TrendStore: SQLite locked, disabling persistence');
          this.available = false;
        }
      } else {
        console.error(`TrendStore write failed: ${err.message}`);
      }
      return false;
    }
  }

  /**
   * Prune if over the max runs limit.
   */
  private pruneIfOverLimit(): void {
    if (!this.db) return;

    try {
      const countStmt = this.db.prepare('SELECT COUNT(*) as count FROM qa_runs');
      const { count } = countStmt.get() as any;

      if (count > QA_TREND_CONFIG.maxRuns) {
        const deleteStmt = this.db.prepare(`
          DELETE FROM qa_runs
          WHERE id IN (
            SELECT id FROM qa_runs
            ORDER BY timestamp ASC
            LIMIT ?
          )
        `);
        deleteStmt.run(count - QA_TREND_CONFIG.maxRuns);
      }
    } catch (err: any) {
      console.error(`TrendStore pruneIfOverLimit failed: ${err.message}`);
    }
  }

  /**
   * Read a QA run by ID.
   */
  read(id: string): QARunRecord | null {
    if (!this.isAvailable() || !this.db) {
      return null;
    }

    try {
      const stmt = this.db.prepare('SELECT * FROM qa_runs WHERE id = ?');
      const row = stmt.get(id) as any;
      return row ? this.rowToRecord(row) : null;
    } catch (err: any) {
      console.error(`TrendStore read failed: ${err.message}`);
      return null;
    }
  }

  /**
   * Get recent runs.
   */
  getRecentRuns(limit: number = 10): QARunRecord[] {
    if (!this.isAvailable() || !this.db) {
      return [];
    }

    try {
      const stmt = this.db.prepare(`
        SELECT * FROM qa_runs
        ORDER BY timestamp DESC
        LIMIT ?
      `);
      const rows = stmt.all(limit) as any[];
      return rows.map(this.rowToRecord);
    } catch (err: any) {
      console.error(`TrendStore getRecentRuns failed: ${err.message}`);
      return [];
    }
  }

  /**
   * Get runs for a specific URL.
   */
  getRunsForUrl(url: string, limit: number = 10): QARunRecord[] {
    if (!this.isAvailable() || !this.db) {
      return [];
    }

    try {
      const stmt = this.db.prepare(`
        SELECT * FROM qa_runs
        WHERE url = ?
        ORDER BY timestamp DESC
        LIMIT ?
      `);
      const rows = stmt.all(url, limit) as any[];
      return rows.map(this.rowToRecord);
    } catch (err: any) {
      console.error(`TrendStore getRunsForUrl failed: ${err.message}`);
      return [];
    }
  }

  /**
   * Calculate trend metrics for a time period.
   */
  getTrendMetrics(days: number = 30): TrendMetrics | null {
    if (!this.isAvailable() || !this.db) {
      return null;
    }

    try {
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - days);
      const startIso = startDate.toISOString();

      const stmt = this.db.prepare(`
        SELECT
          AVG(health_score) as avg_health,
          COUNT(*) as total_runs
        FROM qa_runs
        WHERE timestamp >= ?
      `);
      const stats = stmt.get(startIso) as any;

      if (!stats || stats.total_runs === 0) {
        return null;
      }

      // Calculate trend direction
      const trendStmt = this.db.prepare(`
        SELECT health_score, timestamp
        FROM qa_runs
        WHERE timestamp >= ?
        ORDER BY timestamp ASC
      `);
      const runs = trendStmt.all(startIso) as any[];

      let healthTrend: 'improving' | 'declining' | 'stable' = 'stable';
      if (runs.length >= 3) {
        const firstHalf = runs.slice(0, Math.floor(runs.length / 2));
        const secondHalf = runs.slice(Math.floor(runs.length / 2));
        const firstAvg = firstHalf.reduce((s: number, r: any) => s + r.health_score, 0) / firstHalf.length;
        const secondAvg = secondHalf.reduce((s: number, r: any) => s + r.health_score, 0) / secondHalf.length;
        const diff = secondAvg - firstAvg;
        if (diff > 5) healthTrend = 'improving';
        else if (diff < -5) healthTrend = 'declining';
      }

      // Get top errors
      const errorStmt = this.db.prepare(`
        SELECT message, SUM(count) as total
        FROM error_patterns
        WHERE run_id IN (SELECT id FROM qa_runs WHERE timestamp >= ?)
        GROUP BY message
        ORDER BY total DESC
        LIMIT 10
      `);
      const topErrors = (errorStmt.all(startIso) as any[]).map(r => ({
        message: r.message,
        count: r.total,
      }));

      // Calculate fix success rate
      const fixStmt = this.db.prepare(`
        SELECT
          SUM(fixes_applied) as total_fixes,
          SUM(CASE WHEN health_score > 80 THEN 1 ELSE 0 END) as good_runs
        FROM qa_runs
        WHERE timestamp >= ?
      `);
      const fixStats = fixStmt.get(startIso) as any;
      const fixSuccessRate = fixStats.total_fixes > 0
        ? (fixStats.good_runs / stats.total_runs) * 100
        : 0;

      return {
        avgHealthScore: Math.round(stats.avg_health),
        healthTrend,
        topErrors,
        fixSuccessRate: Math.round(fixSuccessRate),
        totalRuns: stats.total_runs,
        periodStart: startIso,
        periodEnd: new Date().toISOString(),
      };
    } catch (err: any) {
      console.error(`TrendStore getTrendMetrics failed: ${err.message}`);
      return null;
    }
  }

  /**
   * Prune old runs to stay within limits.
   */
  private pruneOldRuns(): void {
    if (!this.db) return;

    try {
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - QA_TREND_CONFIG.retentionDays);

      const stmt = this.db.prepare('DELETE FROM qa_runs WHERE timestamp < ?');
      stmt.run(cutoffDate.toISOString());

      // Also limit by count
      const countStmt = this.db.prepare('SELECT COUNT(*) as count FROM qa_runs');
      const { count } = countStmt.get() as any;

      if (count > QA_TREND_CONFIG.maxRuns) {
        const deleteStmt = this.db.prepare(`
          DELETE FROM qa_runs
          WHERE id IN (
            SELECT id FROM qa_runs
            ORDER BY timestamp ASC
            LIMIT ?
          )
        `);
        deleteStmt.run(count - QA_TREND_CONFIG.maxRuns);
      }
    } catch (err: any) {
      console.error(`TrendStore pruneOldRuns failed: ${err.message}`);
    }
  }

  /**
   * Convert a database row to a QARunRecord.
   */
  private rowToRecord(row: any): QARunRecord {
    return {
      id: row.id,
      timestamp: row.timestamp,
      url: row.url,
      healthScore: row.health_score,
      testCasesRun: row.test_cases_run,
      testCasesPassed: row.test_cases_passed,
      errorsFound: row.errors_found,
      errorsBySource: {
        console: row.errors_console || 0,
        network: row.errors_network || 0,
        backend: row.errors_backend || 0,
      },
      fixesApplied: row.fixes_applied || 0,
      durationSeconds: row.duration_seconds,
      branch: row.branch || undefined,
      commit: row.commit_sha || undefined,
    };
  }

  /**
   * Close the database connection.
   */
  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }
}

// ─── Singleton Instance ──────────────────────────────────────────────────────

let storeInstance: TrendStore | null = null;

/**
 * Get the singleton trend store instance.
 */
export function getTrendStore(stateDir: string): TrendStore {
  if (!storeInstance) {
    storeInstance = new TrendStore(stateDir);
  }
  return storeInstance;
}

/**
 * Close the singleton instance.
 */
export function closeTrendStore(): void {
  if (storeInstance) {
    storeInstance.close();
    storeInstance = null;
  }
}