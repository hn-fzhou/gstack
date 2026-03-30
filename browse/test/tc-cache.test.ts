/**
 * Unit tests for TC Cache
 */

import { describe, test, expect, beforeEach } from 'bun:test';
import { TCCache, getTCCache, clearTCCache } from '../src/tc-cache';
import type { TestCase } from '../src/types-qa';

describe('TCCache', () => {
  let cache: TCCache;
  const testTC: TestCase = {
    id: 'tc-test',
    description: 'Test case',
    steps: [{ action: 'goto', value: '/test' }],
  };

  beforeEach(() => {
    cache = new TCCache(10);
  });

  test('creates cache key from file and content', () => {
    const key = cache.createKey('/path/to/file.tc.md', 'content here');
    expect(key).toContain('/path/to/file.tc.md');
    expect(key.split(':').length).toBe(3);
  });

  test('stores and retrieves TC', () => {
    const key = cache.createKey('/test/file.md', 'content');
    cache.set(key, testTC, 'structured');

    const retrieved = cache.get(key);
    expect(retrieved).toBeDefined();
    expect(retrieved?.id).toBe('tc-test');
  });

  test('returns undefined for missing key', () => {
    const result = cache.get('nonexistent:key:1.0.0');
    expect(result).toBeUndefined();
  });

  test('invalidates entries by path', () => {
    const key1 = cache.createKey('/test/file.md', 'content1');
    const key2 = cache.createKey('/test/file.md', 'content2');

    cache.set(key1, testTC, 'structured');
    cache.set(key2, { ...testTC, id: 'tc-test2' }, 'structured');

    const count = cache.invalidatePath('/test/file.md');
    expect(count).toBe(2);
    expect(cache.has(key1)).toBe(false);
    expect(cache.has(key2)).toBe(false);
  });

  test('respects max size with LRU eviction', () => {
    const smallCache = new TCCache(3);

    for (let i = 0; i < 5; i++) {
      const key = smallCache.createKey(`/file${i}.md`, `content${i}`);
      smallCache.set(key, { ...testTC, id: `tc-${i}` }, 'structured');
    }

    const stats = smallCache.getStats();
    expect(stats.size).toBe(3);
  });

  test('can be disabled', () => {
    cache.setEnabled(false);
    const key = cache.createKey('/test.md', 'content');
    cache.set(key, testTC, 'structured');

    expect(cache.get(key)).toBeUndefined();
    expect(cache.isEnabled()).toBe(false);
  });

  test('singleton pattern works', () => {
    const instance1 = getTCCache();
    const instance2 = getTCCache();
    expect(instance1).toBe(instance2);

    clearTCCache();
    const instance3 = getTCCache();
    expect(instance3).not.toBe(instance1);
  });
});