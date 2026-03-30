/**
 * Test Case Cache - LRU cache for parsed test cases.
 *
 * Avoids repeated LLM parsing on the same TC files.
 * Cache key includes file hash + template version for invalidation.
 *
 * @module tc-cache
 */

import * as crypto from 'crypto';
import * as fs from 'fs';
import type { TestCase, TCCacheKey, TCCacheEntry } from './types-qa';
import { PROMPT_VERSIONS } from './prompts';

// ─── Cache Configuration ─────────────────────────────────────────────────────

const CACHE_CONFIG = {
  /** Maximum entries in cache */
  maxSize: 100,
  /** Entry TTL in milliseconds (24 hours) */
  ttlMs: 24 * 60 * 60 * 1000,
};

// ─── LRU Cache Implementation ────────────────────────────────────────────────

class LRUCache<K, V> {
  private cache: Map<K, V> = new Map();
  private maxSize: number;

  constructor(maxSize: number) {
    this.maxSize = maxSize;
  }

  get(key: K): V | undefined {
    const value = this.cache.get(key);
    if (value !== undefined) {
      // Move to end (most recently used)
      this.cache.delete(key);
      this.cache.set(key, value);
    }
    return value;
  }

  set(key: K, value: V): void {
    // Delete if exists (to move to end)
    this.cache.delete(key);

    // Evict oldest if at capacity
    if (this.cache.size >= this.maxSize) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }

    this.cache.set(key, value);
  }

  has(key: K): boolean {
    return this.cache.has(key);
  }

  delete(key: K): boolean {
    return this.cache.delete(key);
  }

  clear(): void {
    this.cache.clear();
  }

  get size(): number {
    return this.cache.size;
  }

  keys(): K[] {
    return Array.from(this.cache.keys());
  }
}

// ─── TC Cache Class ──────────────────────────────────────────────────────────

export class TCCache {
  private cache: LRUCache<string, TCCacheEntry>;
  private enabled: boolean = true;

  constructor(maxSize: number = CACHE_CONFIG.maxSize) {
    this.cache = new LRUCache(maxSize);
  }

  /**
   * Generate a cache key from file path and content.
   */
  createKey(filePath: string, content: string): string {
    const contentHash = this.hashContent(content);
    const templateVersion = PROMPT_VERSIONS.tcParse;
    return `${filePath}:${contentHash}:${templateVersion}`;
  }

  /**
   * Get a cached test case.
   */
  get(key: string): TestCase | undefined {
    if (!this.enabled) return undefined;

    const entry = this.cache.get(key);
    if (!entry) return undefined;

    // Check TTL
    const cachedAt = new Date(entry.cachedAt).getTime();
    if (Date.now() - cachedAt > CACHE_CONFIG.ttlMs) {
      this.cache.delete(key);
      return undefined;
    }

    return entry.tc;
  }

  /**
   * Store a parsed test case.
   */
  set(key: string, tc: TestCase, parserUsed: 'llm' | 'structured'): void {
    if (!this.enabled) return;

    const entry: TCCacheEntry = {
      key: {
        path: key.split(':')[0],
        contentHash: key.split(':')[1],
        templateVersion: key.split(':')[2] || PROMPT_VERSIONS.tcParse,
      },
      tc,
      cachedAt: new Date().toISOString(),
      parserUsed,
    };

    this.cache.set(key, entry);
  }

  /**
   * Check if a key exists in cache.
   */
  has(key: string): boolean {
    if (!this.enabled) return false;

    const entry = this.cache.get(key);
    if (!entry) return false;

    // Check TTL
    const cachedAt = new Date(entry.cachedAt).getTime();
    if (Date.now() - cachedAt > CACHE_CONFIG.ttlMs) {
      this.cache.delete(key);
      return false;
    }

    return true;
  }

  /**
   * Invalidate a specific entry.
   */
  invalidate(key: string): boolean {
    return this.cache.delete(key);
  }

  /**
   * Invalidate all entries for a file path.
   */
  invalidatePath(filePath: string): number {
    const keys = this.cache.keys();
    let count = 0;
    for (const key of keys) {
      if (key.startsWith(`${filePath}:`)) {
        this.cache.delete(key);
        count++;
      }
    }
    return count;
  }

  /**
   * Clear all entries.
   */
  clear(): void {
    this.cache.clear();
  }

  /**
   * Enable or disable caching.
   */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.clear();
    }
  }

  /**
   * Check if cache is enabled.
   */
  isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Get cache statistics.
   */
  getStats(): { size: number; maxSize: number; enabled: boolean } {
    return {
      size: this.cache.size,
      maxSize: CACHE_CONFIG.maxSize,
      enabled: this.enabled,
    };
  }

  /**
   * Hash content for cache key.
   */
  private hashContent(content: string): string {
    return crypto.createHash('md5').update(content).digest('hex').slice(0, 8);
  }
}

// ─── Singleton Instance ──────────────────────────────────────────────────────

let cacheInstance: TCCache | null = null;

/**
 * Get the singleton TC cache instance.
 */
export function getTCCache(): TCCache {
  if (!cacheInstance) {
    cacheInstance = new TCCache();
  }
  return cacheInstance;
}

/**
 * Clear the singleton cache and reset the instance.
 */
export function clearTCCache(): void {
  if (cacheInstance) {
    cacheInstance.clear();
    cacheInstance = null;
  }
}

/**
 * Create a cache key and check cache.
 */
export function getCachedTC(filePath: string, content: string): TestCase | undefined {
  const cache = getTCCache();
  const key = cache.createKey(filePath, content);
  return cache.get(key);
}

/**
 * Store a TC in cache.
 */
export function cacheTC(filePath: string, content: string, tc: TestCase, parserUsed: 'llm' | 'structured'): void {
  const cache = getTCCache();
  const key = cache.createKey(filePath, content);
  cache.set(key, tc, parserUsed);
}