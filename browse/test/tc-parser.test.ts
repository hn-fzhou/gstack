/**
 * Unit tests for TC Parser
 */

import { describe, test, expect, beforeEach } from 'bun:test';
import { TCParser } from '../src/tc-parser';
import type { LLMClient } from '../src/types-llm';

// Mock LLM client that only responds to natural language
const mockLLMClient: LLMClient = {
  complete: async (prompt: string) => {
    // Only respond to natural language prompts, not JSON
    if (prompt.includes('Test login')) {
      return JSON.stringify({
        id: 'tc-login',
        description: 'Test login flow',
        steps: [
          { action: 'goto', value: '/login' },
          { action: 'fill', selector: 'input[name="email"]', value: 'test@example.com' },
          { action: 'click', selector: 'button[type="submit"]' },
        ],
      });
    }
    // Return invalid JSON to trigger fallback to structured parser
    return 'INVALID_RESPONSE';
  },
  isAvailable: () => true,
  getModelName: () => 'mock-model',
};

describe('TCParser', () => {
  let parser: TCParser;
  let structuredParser: TCParser; // Parser without LLM for structured tests

  beforeEach(() => {
    parser = new TCParser(mockLLMClient);
    structuredParser = new TCParser(null); // No LLM for structured tests
  });

  describe('parse', () => {
    test('parses natural language with LLM', async () => {
      const result = await parser.parse('Test login flow: go to /login, enter email, click submit');
      expect(result.parserUsed).toBe('llm');
      expect(result.tc).toBeDefined();
      expect(result.tc?.steps.length).toBe(3);
    });

    test('parses JSON directly', async () => {
      const input = JSON.stringify({
        id: 'tc-test',
        steps: [{ action: 'goto', value: '/test' }],
      });
      const result = await structuredParser.parse(input);
      expect(result.tc).toBeDefined();
      expect(result.tc?.id).toBe('tc-test');
    });

    test('parses YAML-like format', async () => {
      const input = `
name: Login Test
steps:
  - goto: /login
  - fill:
      selector: input[name=email]
      value: test@example.com
  - click: button[type=submit]
`;
      const result = await structuredParser.parse(input);
      expect(result.tc).toBeDefined();
      expect(result.tc?.steps.length).toBe(3);
    });

    test('parses numbered steps format', async () => {
      const input = `
1. Go to /login
2. Enter test@example.com in the email field
3. Click the submit button
`;
      const result = await structuredParser.parse(input);
      expect(result.tc).toBeDefined();
      expect(result.tc?.steps.length).toBe(3);
    });

    test('validates required fields', async () => {
      const result = await structuredParser.parse(JSON.stringify({ id: 'test' }));
      expect(result.errors.length).toBeGreaterThan(0);
      expect(result.errors[0].message).toContain('steps');
    });

    test('validates action types', async () => {
      const result = await structuredParser.parse(JSON.stringify({
        id: 'test',
        steps: [{ action: 'invalid-action' }],
      }));
      expect(result.errors.some(e => e.message.includes('invalid action'))).toBe(true);
    });

    test('detects script injection', async () => {
      const result = await structuredParser.parse(JSON.stringify({
        id: 'test',
        steps: [{ action: 'click', selector: 'javascript:alert(1)' }],
      }));
      expect(result.errors.some(e => e.message.includes('injection'))).toBe(true);
    });

    test('auto-generates ID if missing', async () => {
      const result = await structuredParser.parse(JSON.stringify({
        steps: [{ action: 'goto', value: '/test' }],
      }));
      expect(result.tc?.id).toBeDefined();
      expect(result.warnings.some(w => w.includes('Auto-generated'))).toBe(true);
    });
  });
});