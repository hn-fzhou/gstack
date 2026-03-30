/**
 * Real LLM tests for TC Parser.
 *
 * Run: bun test browse/test/tc-parser-real.test.ts
 * Requires: DASHSCOPE_API_KEY or ANTHROPIC_API_KEY or OPENAI_API_KEY
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { TCParser } from '../src/tc-parser';
import { getTestLLMClient, isRealLLMEnabled, setupRealLLMTests, getTotalCost, getProvider } from './helpers/test-llm-client';
import type { LLMClient } from '../src/types-llm';

// Increase timeout for LLM tests (60 seconds)
const LLM_TEST_TIMEOUT = 60000;

describe('TCParser with Real LLM', () => {
  let client: LLMClient | null;
  let parser: TCParser;

  setupRealLLMTests();

  beforeAll(() => {
    client = getTestLLMClient();
    parser = new TCParser(client);
  });

  // Test 1: Natural language parsing
  test('parses natural language login flow', async () => {
    if (!isRealLLMEnabled()) {
      console.log('[SKIPPED] No LLM API key');
      return;
    }

    const input = 'Test login: go to /login, enter test@example.com in email field, click submit button';
    const result = await parser.parse(input);

    expect(result.parserUsed).toBe('llm');
    expect(result.tc).toBeDefined();
    expect(result.tc?.steps.length).toBeGreaterThanOrEqual(3);
    expect(result.errors).toHaveLength(0);

    // Verify step structure
    const steps = result.tc?.steps || [];
    expect(steps[0].action).toBe('goto');
    expect(steps[1].action).toBe('fill');
    expect(steps[2].action).toBe('click');
  }, LLM_TEST_TIMEOUT);

  // Test 2: Complex multi-step flow
  test('parses complex checkout flow', async () => {
    if (!isRealLLMEnabled()) {
      console.log('[SKIPPED] No LLM API key');
      return;
    }

    const input = `
Test checkout process:
1. Go to /products
2. Click on the first product card
3. Click "Add to Cart" button
4. Go to /cart
5. Click "Checkout" button
6. Fill credit card field with 4242424242424242
7. Click "Place Order" button
8. Verify order confirmation is visible
    `;

    const result = await parser.parse(input);

    expect(result.parserUsed).toBe('llm');
    expect(result.tc?.steps.length).toBeGreaterThanOrEqual(6);
    expect(result.errors).toHaveLength(0);
  }, LLM_TEST_TIMEOUT);

  // Test 3: Graceful fallback when LLM unavailable
  test('falls back to structured parser when LLM unavailable', async () => {
    // Create parser with null client
    const noLLMParser = new TCParser(null);

    // Provide structured input that can be parsed without LLM
    const input = JSON.stringify({
      id: 'tc-test',
      description: 'Test',
      steps: [
        { action: 'goto', value: '/test' },
        { action: 'click', selector: 'button' },
      ],
    });

    const result = await noLLMParser.parse(input);

    expect(result.parserUsed).toBe('structured');
    expect(result.tc?.steps.length).toBe(2);
  });

  // Test 4: Numbered steps format
  test('parses numbered steps format', async () => {
    if (!isRealLLMEnabled()) {
      console.log('[SKIPPED] No LLM API key');
      return;
    }

    const input = `
1. Go to /login
2. Enter test@example.com in the email field
3. Enter password123 in the password field
4. Click the submit button
    `;

    const result = await parser.parse(input);

    expect(result.tc).toBeDefined();
    expect(result.tc?.steps.length).toBeGreaterThanOrEqual(3);
  }, LLM_TEST_TIMEOUT);

  afterAll(() => {
    console.log(`📊 Provider: ${getProvider()}`);
    console.log(`📊 Total cost: $${getTotalCost().toFixed(4)}`);
  });
});