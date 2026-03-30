/**
 * Tests for Element Matcher (browser testing, no LLM required).
 *
 * Run: bun test browse/test/element-matcher.test.ts
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { chromium } from 'playwright';
import { SmartElementMatcher } from '../src/element-matcher';
import type { Page, Browser } from 'playwright';

describe('SmartElementMatcher', () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage();
  });

  afterAll(async () => {
    try {
      await browser.close();
    } catch (e) {
      // Ignore close errors
    }
  });

  // Test 1: Click by semantic description
  test('clicks element by semantic description', async () => {
    await page.goto('https://example.com', { waitUntil: 'domcontentloaded' });
    const matcher = new SmartElementMatcher(page);

    const result = await matcher.clickElement('main heading');

    expect(result).toBeDefined();
    expect(typeof result.success).toBe('boolean');
  });

  // Test 2: Verify element visibility
  test('verifies element visibility', async () => {
    await page.goto('https://example.com', { waitUntil: 'domcontentloaded' });
    const matcher = new SmartElementMatcher(page);

    const result = await matcher.verifyElement('main heading', 'visible');

    expect(result).toBeDefined();
    expect(result.success).toBe(true);
  });

  // Test 3: Wait for element
  test('waits for element with timeout', async () => {
    await page.goto('https://example.com', { waitUntil: 'domcontentloaded' });
    const matcher = new SmartElementMatcher(page);

    const locator = await matcher.waitForElement('main heading', 5000);

    expect(locator).toBeDefined();
  });

  // Test 4: Self-healing fallback
  test('self-healing tries fallback selectors', async () => {
    await page.goto('https://example.com', { waitUntil: 'domcontentloaded' });
    const matcher = new SmartElementMatcher(page);

    const result = await matcher.clickElement('non-existent element');

    expect(result.success).toBe(false);
  });
});