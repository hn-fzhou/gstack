/**
 * Shared config for browse CLI + server.
 *
 * Resolution:
 *   1. BROWSE_STATE_FILE env → derive stateDir from parent
 *   2. git rev-parse --show-toplevel → projectDir/.gstack/
 *   3. process.cwd() fallback (non-git environments)
 *
 * The CLI computes the config and passes BROWSE_STATE_FILE to the
 * spawned server. The server derives all paths from that env var.
 */

import * as fs from 'fs';
import * as path from 'path';

export interface BrowseConfig {
  projectDir: string;
  stateDir: string;
  stateFile: string;
  consoleLog: string;
  networkLog: string;
  dialogLog: string;
}

/**
 * Detect the git repository root, or null if not in a repo / git unavailable.
 */
export function getGitRoot(): string | null {
  try {
    const proc = Bun.spawnSync(['git', 'rev-parse', '--show-toplevel'], {
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 2_000, // Don't hang if .git is broken
    });
    if (proc.exitCode !== 0) return null;
    return proc.stdout.toString().trim() || null;
  } catch {
    return null;
  }
}

/**
 * Resolve all browse config paths.
 *
 * If BROWSE_STATE_FILE is set (e.g. by CLI when spawning server, or by
 * tests for isolation), all paths are derived from it. Otherwise, the
 * project root is detected via git or cwd.
 */
export function resolveConfig(
  env: Record<string, string | undefined> = process.env,
): BrowseConfig {
  let stateFile: string;
  let stateDir: string;
  let projectDir: string;

  if (env.BROWSE_STATE_FILE) {
    stateFile = env.BROWSE_STATE_FILE;
    stateDir = path.dirname(stateFile);
    projectDir = path.dirname(stateDir); // parent of .gstack/
  } else {
    projectDir = getGitRoot() || process.cwd();
    stateDir = path.join(projectDir, '.gstack');
    stateFile = path.join(stateDir, 'browse.json');
  }

  return {
    projectDir,
    stateDir,
    stateFile,
    consoleLog: path.join(stateDir, 'browse-console.log'),
    networkLog: path.join(stateDir, 'browse-network.log'),
    dialogLog: path.join(stateDir, 'browse-dialog.log'),
  };
}

/**
 * Create the .gstack/ state directory if it doesn't exist.
 * Throws with a clear message on permission errors.
 */
export function ensureStateDir(config: BrowseConfig): void {
  try {
    fs.mkdirSync(config.stateDir, { recursive: true });
  } catch (err: any) {
    if (err.code === 'EACCES') {
      throw new Error(`Cannot create state directory ${config.stateDir}: permission denied`);
    }
    if (err.code === 'ENOTDIR') {
      throw new Error(`Cannot create state directory ${config.stateDir}: a file exists at that path`);
    }
    throw err;
  }

  // Ensure .gstack/ is in the project's .gitignore
  const gitignorePath = path.join(config.projectDir, '.gitignore');
  try {
    const content = fs.readFileSync(gitignorePath, 'utf-8');
    if (!content.match(/^\.gstack\/?$/m)) {
      const separator = content.endsWith('\n') ? '' : '\n';
      fs.appendFileSync(gitignorePath, `${separator}.gstack/\n`);
    }
  } catch (err: any) {
    if (err.code !== 'ENOENT') {
      // Write warning to server log (visible even in daemon mode)
      const logPath = path.join(config.stateDir, 'browse-server.log');
      try {
        fs.appendFileSync(logPath, `[${new Date().toISOString()}] Warning: could not update .gitignore at ${gitignorePath}: ${err.message}\n`);
      } catch {
        // stateDir write failed too — nothing more we can do
      }
    }
    // ENOENT (no .gitignore) — skip silently
  }
}

/**
 * Derive a slug from the git remote origin URL (owner-repo format).
 * Falls back to the directory basename if no remote is configured.
 */
export function getRemoteSlug(): string {
  try {
    const proc = Bun.spawnSync(['git', 'remote', 'get-url', 'origin'], {
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 2_000,
    });
    if (proc.exitCode !== 0) throw new Error('no remote');
    const url = proc.stdout.toString().trim();
    // SSH:   git@github.com:owner/repo.git → owner-repo
    // HTTPS: https://github.com/owner/repo.git → owner-repo
    const match = url.match(/[:/]([^/]+)\/([^/]+?)(?:\.git)?$/);
    if (match) return `${match[1]}-${match[2]}`;
    throw new Error('unparseable');
  } catch {
    const root = getGitRoot();
    return path.basename(root || process.cwd());
  }
}

/**
 * Read the binary version (git SHA) from browse/dist/.version.
 * Returns null if the file doesn't exist or can't be read.
 */
export function readVersionHash(execPath: string = process.execPath): string | null {
  try {
    const versionFile = path.resolve(path.dirname(execPath), '.version');
    return fs.readFileSync(versionFile, 'utf-8').trim() || null;
  } catch {
    return null;
  }
}

// ─── QA Testcase-Driven Configuration ────────────────────────────────────────

/**
 * Memory limits for QA test execution.
 * All sizes in bytes.
 */
export const QA_MEMORY_CONFIG = {
  /** Maximum response body size per request (10MB) */
  responseMaxPerRequest: 10 * 1024 * 1024,
  /** Maximum total response body storage (100MB) */
  responseMaxTotal: 100 * 1024 * 1024,
  /** Eviction policy when over budget */
  responseEvictionPolicy: 'lru' as const,

  /** Maximum parallel browser contexts (~200MB each) */
  maxParallelContexts: 4,
  /** Maximum parallel LLM API calls */
  maxParallelLLMCalls: 2,

  /** Memory warning threshold (300MB) */
  memoryWarnThreshold: 300 * 1024 * 1024,
  /** Hard memory limit (500MB) */
  memoryHardLimit: 500 * 1024 * 1024,
  /** Whether to trigger GC when approaching threshold */
  gcOnThreshold: true,
};

/**
 * Timeout configuration for QA operations.
 * All times in milliseconds.
 */
export const QA_TIMEOUT_CONFIG = {
  /** Default timeout for test steps */
  stepTimeout: 15_000,
  /** Timeout for element waiting */
  elementWaitTimeout: 10_000,
  /** Timeout for page navigation */
  navigationTimeout: 30_000,
  /** Timeout for LLM API calls */
  llmTimeout: 30_000,
  /** Timeout for fix suggestion generation */
  fixSuggestionTimeout: 45_000,
};

/**
 * LLM retry configuration.
 */
export const QA_LLM_RETRY_CONFIG = {
  /** Maximum retries for LLM calls */
  maxRetries: 2,
  /** Base delay for exponential backoff (ms) */
  baseDelayMs: 1_000,
  /** Maximum delay for exponential backoff (ms) */
  maxDelayMs: 10_000,
  /** Jitter factor (0-1) */
  jitter: 0.3,
};

/**
 * Error correlation configuration.
 */
export const QA_CORRELATION_CONFIG = {
  /** Time window for correlating errors (±2 seconds) */
  timeWindowMs: 2_000,
  /** Minimum confidence for error grouping */
  minGroupingConfidence: 0.7,
  /** Whether to deduplicate identical errors */
  deduplicateErrors: true,
  /** Maximum errors to correlate per step */
  maxErrorsPerStep: 50,
};

/**
 * Trend store configuration.
 */
export const QA_TREND_CONFIG = {
  /** SQLite database filename */
  dbFilename: 'trends.db',
  /** Maximum runs to keep in database */
  maxRuns: 1000,
  /** Days to keep data before pruning */
  retentionDays: 90,
};

/**
 * Degradation level thresholds.
 * System degrades when multiple components fail.
 */
export const QA_DEGRADATION_CONFIG = {
  /** Timeout before marking LLM as unavailable */
  llmTimeoutThreshold: 3,
  /** Number of retries before marking backend logs as unavailable */
  backendLogRetryThreshold: 3,
  /** Number of SQLite lock errors before disabling persistence */
  sqliteLockThreshold: 3,
};
