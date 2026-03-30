/**
 * Backend Log Watcher - Multi-file log monitoring.
 *
 * Watches backend log files for errors:
 * - Auto-discovery of log files
 * - Multi-file tailing with fs.watch
 * - Log rotation handling (inode change detection)
 * - Pattern matching for Java, PHP, Node.js errors
 *
 * @module backend-log-watcher
 */

import * as fs from 'fs';
import * as path from 'path';
import { CircularBuffer } from './buffers';
import type { BackendLogEntry, ErrorEntry } from './types-qa';
import { QA_DEGRADATION_CONFIG } from './config';

// ─── Error Patterns by Language ───────────────────────────────────────────────

const ERROR_PATTERNS = {
  java: [
    /^(\d{4}-\d{2}-\d{2}[\sT]\d{2}:\d{2}:\d{2})?\s*(ERROR|WARN|SEVERE)\s+/,
    /^[\w.]*Exception:\s/,
    /^\s+at\s+[\w.$]+\([^)]*\)$/, // Stack trace line
    /^Caused by:\s/,
  ],
  php: [
    /^\[(\d{2}-\w{3}-\d{4}\s+\d{2}:\d{2}:\d{2})\]/,
    /PHP (Fatal error|Warning|Notice|Parse error):/,
    /Uncaught\s+\w+Exception:/,
  ],
  node: [
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}.\d{3}Z)?\s*(error|warn|ERROR|WARN)\s+/,
    /Error:\s+/,
    /^\s+at\s+.+\([^)]*\)$/, // Stack trace line
    /node:internal\/process\/task_queues:\d+/,
  ],
  python: [
    /^(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2})?\s*(ERROR|CRITICAL|WARNING)\s+/,
    /Traceback \(most recent call last\):/,
    /^\s+File\s+"[^"]+",\s+line\s+\d+/,
    /\w+Error:/,
  ],
  ruby: [
    /^(\d{4}-\d{2}-\d{2}T?\d{2}:\d{2}:\d{2})?\s*(ERROR|WARN|FATAL)\s+/,
    /\w+Error\s*\(/,
    /^\s+from\s+.+:\d+:in\s+`/,
  ],
  generic: [
    /\[?ERROR\]?/i,
    /\[?FAIL(URE|ED)?\]?/i,
    /\[?CRITICAL\]?/i,
    /\[?FATAL\]?/i,
    /exception/i,
  ],
};

// ─── Log Watcher Configuration ────────────────────────────────────────────────

interface WatcherConfig {
  /** Paths to watch */
  paths: string[];
  /** Maximum buffer size */
  maxBufferSize: number;
  /** File encoding */
  encoding: BufferEncoding;
  /** Whether to auto-discover logs */
  autoDiscover: boolean;
}

const DEFAULT_CONFIG: WatcherConfig = {
  paths: [],
  maxBufferSize: 10_000,
  encoding: 'utf-8',
  autoDiscover: true,
};

// ─── Backend Log Watcher Class ────────────────────────────────────────────────

export class BackendLogWatcher {
  private config: WatcherConfig;
  private buffer: CircularBuffer<BackendLogEntry>;
  private watchers: Map<string, fs.FSWatcher> = new Map();
  private fileInodes: Map<string, number> = new Map();
  private filePositions: Map<string, number> = new Map();
  private retryCount: number = 0;
  private available: boolean = true;
  private warnings: string[] = [];

  constructor(config: Partial<WatcherConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.buffer = new CircularBuffer(this.config.maxBufferSize);
  }

  /**
   * Start watching log files.
   */
  start(basePaths?: string[]): void {
    const paths = basePaths || this.config.paths;

    if (paths.length === 0 && this.config.autoDiscover) {
      const discovered = this.discoverLogFiles();
      paths.push(...discovered);
    }

    for (const logPath of paths) {
      this.watchFile(logPath);
    }
  }

  /**
   * Auto-discover common log file locations.
   */
  private discoverLogFiles(): string[] {
    const discovered: string[] = [];
    const searchPaths = [
      '/var/log',
      '/var/log/app',
      '/var/log/nginx',
      '/var/log/apache2',
      './logs',
      './log',
      './var/log',
      './storage/logs', // Laravel
    ];

    for (const searchPath of searchPaths) {
      try {
        if (!fs.existsSync(searchPath)) continue;

        const files = fs.readdirSync(searchPath);
        for (const file of files) {
          const fullPath = path.join(searchPath, file);
          try {
            const stat = fs.statSync(fullPath);
            if (stat.isFile() && this.isLogFile(file)) {
              discovered.push(fullPath);
            }
          } catch {
            // Skip files we can't stat
          }
        }
      } catch {
        // Skip directories we can't read
      }
    }

    return discovered;
  }

  /**
   * Check if a filename looks like a log file.
   */
  private isLogFile(filename: string): boolean {
    const logPatterns = [
      /\.log$/i,
      /\.log\.\d+$/i,
      /^app\.log/i,
      /^application\.log/i,
      /^error\.log/i,
      /^access\.log/i,
      /^debug\.log/i,
      /\.out$/i,
      /^server\.log/i,
    ];
    return logPatterns.some(p => p.test(filename));
  }

  /**
   * Watch a single log file.
   */
  private watchFile(logPath: string): void {
    try {
      // Check if file exists
      if (!fs.existsSync(logPath)) {
        this.warnings.push(`Backend log file not found: ${logPath}`);
        return;
      }

      // Check permissions
      try {
        fs.accessSync(logPath, fs.constants.R_OK);
      } catch {
        this.warnings.push(`Permission denied reading: ${logPath}`);
        return;
      }

      // Get initial file stats
      const stat = fs.statSync(logPath);
      this.fileInodes.set(logPath, stat.ino);
      this.filePositions.set(logPath, stat.size); // Start from end

      // Create watcher
      const watcher = fs.watch(logPath, (eventType) => {
        if (eventType === 'change') {
          this.onFileChange(logPath);
        } else if (eventType === 'rename') {
          // File was rotated or deleted
          this.handleRotation(logPath);
        }
      });

      watcher.on('error', (err) => {
        console.error(`Log watcher error for ${logPath}:`, err.message);
        this.warnings.push(`Log file deleted mid-run: ${path.basename(logPath)}`);
        this.watchers.delete(logPath);
      });

      this.watchers.set(logPath, watcher);
      this.retryCount = 0;

    } catch (err: any) {
      this.retryCount++;
      if (this.retryCount >= QA_DEGRADATION_CONFIG.backendLogRetryThreshold) {
        console.warn('BackendLogWatcher: Too many failures, disabling');
        this.available = false;
      }
    }
  }

  /**
   * Handle file change event.
   */
  private onFileChange(logPath: string): void {
    try {
      const currentPosition = this.filePositions.get(logPath) || 0;
      const stat = fs.statSync(logPath);

      // Check if file was truncated (rotation)
      if (stat.size < currentPosition) {
        this.filePositions.set(logPath, 0);
        this.readFileFrom(logPath, 0);
        return;
      }

      this.readFileFrom(logPath, currentPosition);
    } catch (err: any) {
      // File might have been deleted
      if (err.code === 'ENOENT') {
        this.handleRotation(logPath);
      }
    }
  }

  /**
   * Read file from a specific position.
   */
  private readFileFrom(logPath: string, position: number): void {
    try {
      const fd = fs.openSync(logPath, 'r');
      const stat = fs.fstatSync(fd);
      const size = stat.size - position;

      if (size > 0) {
        const buffer = Buffer.alloc(size);
        fs.readSync(fd, buffer, 0, size, position);
        const content = buffer.toString(this.config.encoding);
        this.processLogContent(logPath, content);
      }

      fs.closeSync(fd);
      this.filePositions.set(logPath, stat.size);
    } catch (err: any) {
      console.error(`Failed to read ${logPath}:`, err.message);
    }
  }

  /**
   * Process log content and extract entries.
   */
  private processLogContent(source: string, content: string): void {
    const lines = content.split('\n');

    for (const line of lines) {
      if (!line.trim()) continue;

      const entry = this.parseLogLine(source, line);
      if (entry && this.isErrorEntry(entry)) {
        this.buffer.push(entry);
      }
    }
  }

  /**
   * Parse a log line into a BackendLogEntry.
   */
  private parseLogLine(source: string, line: string): BackendLogEntry {
    const entry: BackendLogEntry = {
      timestamp: Date.now(),
      level: 'INFO',
      message: line,
      source,
      raw: line,
    };

    // Try to detect language and parse accordingly
    for (const [lang, patterns] of Object.entries(ERROR_PATTERNS)) {
      if (lang === 'generic') continue;

      for (const pattern of patterns) {
        const match = line.match(pattern);
        if (match) {
          entry.level = this.extractLevel(line, lang);
          entry.timestamp = this.extractTimestamp(line, lang) || Date.now();
          entry.message = this.extractMessage(line, lang);
          return entry;
        }
      }
    }

    // Generic error detection
    for (const pattern of ERROR_PATTERNS.generic) {
      if (pattern.test(line)) {
        entry.level = 'ERROR';
        return entry;
      }
    }

    return entry;
  }

  /**
   * Extract log level from a line.
   */
  private extractLevel(line: string, lang: string): string {
    const levelMatch = line.match(/\b(ERROR|WARN|WARNING|SEVERE|CRITICAL|FATAL|INFO|DEBUG)\b/i);
    return levelMatch ? levelMatch[1].toUpperCase() : 'ERROR';
  }

  /**
   * Extract timestamp from a log line.
   */
  private extractTimestamp(line: string, lang: string): number | null {
    // ISO format: 2024-03-27T10:30:00
    const isoMatch = line.match(/(\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2})/);
    if (isoMatch) {
      return new Date(isoMatch[1].replace(' ', 'T')).getTime();
    }

    // Common log format: 27/Mar/2024:10:30:00
    const clfMatch = line.match(/(\d{2}\/\w{3}\/\d{4}:\d{2}:\d{2}:\d{2})/);
    if (clfMatch) {
      return new Date(clfMatch[1]).getTime();
    }

    return null;
  }

  /**
   * Extract message from a log line.
   */
  private extractMessage(line: string, lang: string): string {
    // Remove timestamp and level prefix
    return line
      .replace(/^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(\.\d+)?(Z)?\s*/, '')
      .replace(/^\[\d{2}-\w{3}-\d{4}\s+\d{2}:\d{2}:\d{2}\]\s*/, '')
      .replace(/\b(ERROR|WARN|WARNING|SEVERE|CRITICAL|FATAL|INFO|DEBUG)\b\s*/i, '')
      .trim();
  }

  /**
   * Check if an entry represents an error.
   */
  private isErrorEntry(entry: BackendLogEntry): boolean {
    return ['ERROR', 'WARN', 'WARNING', 'SEVERE', 'CRITICAL', 'FATAL'].includes(entry.level);
  }

  /**
   * Handle log rotation.
   */
  private handleRotation(logPath: string): void {
    // Stop old watcher
    const watcher = this.watchers.get(logPath);
    if (watcher) {
      watcher.close();
      this.watchers.delete(logPath);
    }

    // Check if new file exists with same path
    try {
      const stat = fs.statSync(logPath);
      const oldInode = this.fileInodes.get(logPath);

      if (stat.ino !== oldInode) {
        // File was rotated, start watching new file
        this.fileInodes.set(logPath, stat.ino);
        this.filePositions.set(logPath, 0);
        this.watchFile(logPath);
      }
    } catch {
      // File doesn't exist anymore
      this.warnings.push(`Log file deleted: ${path.basename(logPath)}`);
    }
  }

  /**
   * Get all captured errors.
   */
  getErrors(since?: number): BackendLogEntry[] {
    const all = this.buffer.toArray();
    if (since !== undefined) {
      return all.filter(e => e.timestamp >= since);
    }
    return all;
  }

  /**
   * Get errors as ErrorEntry format (for correlation).
   */
  getErrorsAsErrorEntries(since: number): ErrorEntry[] {
    return this.getErrors(since).map(e => ({
      timestamp: e.timestamp,
      message: e.message,
      level: e.level,
      source: 'backend' as const,
      rawData: e,
    }));
  }

  /**
   * Check if watcher is available.
   */
  isAvailable(): boolean {
    return this.available;
  }

  /**
   * Get warnings.
   */
  getWarnings(): string[] {
    return [...this.warnings];
  }

  /**
   * Stop watching all files.
   */
  stop(): void {
    for (const watcher of this.watchers.values()) {
      watcher.close();
    }
    this.watchers.clear();
    this.fileInodes.clear();
    this.filePositions.clear();
  }

  /**
   * Clear the error buffer.
   */
  clear(): void {
    this.buffer.clear();
    this.warnings = [];
  }
}

// ─── Singleton Instance ──────────────────────────────────────────────────────

let watcherInstance: BackendLogWatcher | null = null;

/**
 * Get the singleton backend log watcher.
 */
export function getBackendLogWatcher(config?: Partial<WatcherConfig>): BackendLogWatcher {
  if (!watcherInstance) {
    watcherInstance = new BackendLogWatcher(config);
  }
  return watcherInstance;
}

/**
 * Stop and cleanup the singleton.
 */
export function stopBackendLogWatcher(): void {
  if (watcherInstance) {
    watcherInstance.stop();
    watcherInstance = null;
  }
}