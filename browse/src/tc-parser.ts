/**
 * Test Case Parser - Natural Language to Structured TC.
 *
 * Parses test cases from:
 * 1. Natural language (outputs semantic descriptions)
 * 2. Structured YAML/JSON format (fallback)
 * 3. Templates
 *
 * Semantic descriptions are resolved at runtime by SmartElementMatcher,
 * making test cases more readable and maintainable.
 *
 * @module tc-parser
 */

import * as crypto from 'crypto';
import type { TestCase, TestStep, TCParseResult, TCParseError } from './types-qa';
import type { LLMClient } from './types-llm';
import { TC_PARSE_PROMPT_V1, TC_STRUCTURED_PROMPT_V1, PROMPT_VERSIONS } from './prompts';
import { QA_LLM_RETRY_CONFIG, QA_TIMEOUT_CONFIG } from './config';

// Re-export LLMClient for backward compatibility
export type { LLMClient } from './types-llm';

// ─── TC Parser Class ──────────────────────────────────────────────────────────

export class TCParser {
  private llmClient: LLMClient | null;
  private degradationMode: 'llm' | 'structured' | 'template' = 'llm';

  constructor(llmClient?: LLMClient) {
    this.llmClient = llmClient || null;
  }

  /**
   * Parse a test case from natural language or structured format.
   */
  async parse(input: string): Promise<TCParseResult> {
    // Try LLM first if available
    if (this.llmClient && this.llmClient.isAvailable()) {
      const llmResult = await this.parseWithLLM(input);
      if (llmResult.tc && llmResult.errors.length === 0) {
        return llmResult;
      }
      // LLM failed, log and fall back
      console.warn('LLM parsing failed, falling back to structured parser');
      this.degradationMode = 'structured';
    }

    // Fall back to structured parser
    return this.parseStructured(input);
  }

  /**
   * Parse with LLM.
   */
  private async parseWithLLM(input: string): Promise<TCParseResult> {
    if (!this.llmClient) {
      return this.createErrorResult('LLM client not available', 'structured');
    }

    const prompt = `${TC_PARSE_PROMPT_V1}\n\nInput: ${input}`;
    let lastError: string | null = null;

    for (let attempt = 0; attempt <= QA_LLM_RETRY_CONFIG.maxRetries; attempt++) {
      try {
        const response = await this.llmClient.complete(prompt, {
          timeout: QA_TIMEOUT_CONFIG.llmTimeout,
        });

        const tc = this.extractJSON(response);
        if (tc) {
          // Validate the parsed TC
          const validation = this.validateTC(tc);
          if (validation.valid) {
            return {
              tc,
              errors: [],
              warnings: validation.warnings,
              parserUsed: 'llm',
            };
          } else {
            return {
              tc: undefined,
              errors: validation.errors,
              warnings: validation.warnings,
              parserUsed: 'llm',
            };
          }
        }

        lastError = 'Failed to extract valid JSON from LLM response';
      } catch (err: any) {
        lastError = err.message;

        // Check for timeout
        if (err.name === 'TimeoutError' || err.message?.includes('timeout')) {
          console.warn(`LLM timeout on attempt ${attempt + 1}`);
          if (attempt < QA_LLM_RETRY_CONFIG.maxRetries) {
            const delay = this.getBackoffDelay(attempt);
            await this.sleep(delay);
          }
        } else {
          // Non-timeout error, don't retry
          break;
        }
      }
    }

    return this.createErrorResult(lastError || 'LLM parsing failed', 'llm');
  }

  /**
   * Parse with structured format (fallback).
   */
  private parseStructured(input: string): TCParseResult {
    // Try JSON first
    const jsonTC = this.extractJSON(input);
    if (jsonTC) {
      const validation = this.validateTC(jsonTC);
      return {
        tc: validation.valid ? jsonTC : undefined,
        errors: validation.errors,
        warnings: validation.warnings,
        parserUsed: 'structured',
      };
    }

    // Try YAML-like format
    const yamlTC = this.parseYAMLLike(input);
    if (yamlTC) {
      const validation = this.validateTC(yamlTC);
      return {
        tc: validation.valid ? yamlTC : undefined,
        errors: validation.errors,
        warnings: validation.warnings,
        parserUsed: 'structured',
      };
    }

    // Try step-by-step format
    const stepsTC = this.parseStepsFormat(input);
    if (stepsTC) {
      const validation = this.validateTC(stepsTC);
      return {
        tc: validation.valid ? stepsTC : undefined,
        errors: validation.errors,
        warnings: validation.warnings,
        parserUsed: 'structured',
      };
    }

    return this.createErrorResult('Could not extract test steps from input', 'structured');
  }

  /**
   * Extract JSON from a string (handles markdown code blocks).
   */
  private extractJSON(text: string): TestCase | null {
    // Try direct parse
    try {
      return JSON.parse(text);
    } catch {}

    // Try extracting from markdown code block
    const codeBlockMatch = text.match(/```(?:json)?\s*\n([\s\S]*?)\n```/);
    if (codeBlockMatch) {
      try {
        return JSON.parse(codeBlockMatch[1]);
      } catch {}
    }

    // Try finding JSON object in text
    const jsonMatch = text.match(/\{[\s\S]*"steps"[\s\S]*\}/);
    if (jsonMatch) {
      try {
        return JSON.parse(jsonMatch[0]);
      } catch {}
    }

    return null;
  }

  /**
   * Parse YAML-like format.
   *
   * Example:
   * name: Login Test
   * steps:
   *   - goto: /login
   *   - fill:
   *       selector: input[name=email]
   *       value: test@example.com
   */
  private parseYAMLLike(input: string): TestCase | null {
    const lines = input.split('\n');
    const steps: TestStep[] = [];
    let name = 'Unnamed Test';
    let currentStep: Partial<TestStep> | null = null;
    let inSteps = false;

    for (const line of lines) {
      const trimmed = line.trim();

      if (trimmed.startsWith('name:') || trimmed.startsWith('title:')) {
        name = trimmed.split(':')[1].trim();
        continue;
      }

      if (trimmed === 'steps:') {
        inSteps = true;
        continue;
      }

      if (!inSteps) continue;

      // Parse step entries
      if (trimmed.startsWith('- goto:')) {
        if (currentStep) steps.push(this.finalizeStep(currentStep));
        currentStep = { action: 'goto', value: trimmed.slice(8).trim() };
      } else if (trimmed.startsWith('- click:')) {
        if (currentStep) steps.push(this.finalizeStep(currentStep));
        currentStep = { action: 'click', selector: trimmed.slice(8).trim() };
      } else if (trimmed.startsWith('- fill:')) {
        if (currentStep) steps.push(this.finalizeStep(currentStep));
        currentStep = { action: 'fill' };
      } else if (trimmed.startsWith('- verify:')) {
        if (currentStep) steps.push(this.finalizeStep(currentStep));
        currentStep = { action: 'verify', assertion: 'visible' };
        const selector = trimmed.slice(9).trim();
        if (selector) currentStep.selector = selector;
      } else if (trimmed.startsWith('- wait:')) {
        if (currentStep) steps.push(this.finalizeStep(currentStep));
        currentStep = { action: 'wait', selector: trimmed.slice(7).trim() };
      } else if (currentStep && trimmed.includes(':')) {
        // Parse step properties
        const [key, value] = trimmed.split(':').map(s => s.trim());
        if (key === 'selector') currentStep.selector = value;
        else if (key === 'value') currentStep.value = value;
        else if (key === 'timeout') currentStep.timeout = parseInt(value);
      }
    }

    if (currentStep) steps.push(this.finalizeStep(currentStep));

    if (steps.length === 0) return null;

    return {
      id: `tc-${crypto.randomUUID().slice(0, 8)}`,
      description: name,
      steps,
    };
  }

  /**
   * Parse numbered steps format.
   *
   * Example:
   * 1. Go to /login
   * 2. Enter test@example.com in email field
   * 3. Click submit button
   */
  private parseStepsFormat(input: string): TestCase | null {
    const steps: TestStep[] = [];
    const lines = input.split('\n');

    for (const line of lines) {
      const match = line.match(/^\s*\d+\.\s+(.+)$/);
      if (!match) continue;

      const stepText = match[1];
      const step = this.parseStepText(stepText);
      if (step) steps.push(step);
    }

    if (steps.length === 0) return null;

    return {
      id: `tc-${crypto.randomUUID().slice(0, 8)}`,
      description: 'Parsed test case',
      steps,
    };
  }

  /**
   * Parse a single step from natural language text.
   * Outputs semantic descriptions for SmartElementMatcher to resolve at runtime.
   */
  private parseStepText(text: string): TestStep | null {
    const lowerText = text.toLowerCase();

    // Navigation patterns
    if (lowerText.match(/^(go to|navigate to|open)\s+/)) {
      const urlMatch = text.match(/(?:go to|navigate to|open)\s+(.+)/i);
      if (urlMatch) {
        return { action: 'goto', value: urlMatch[1].trim(), description: text };
      }
    }

    // Fill patterns - output semantic description, not selector
    if (lowerText.match(/^(enter|fill|type|input)\s+/)) {
      // "Enter test@example.com in the email field"
      const fillMatch = text.match(/(?:enter|fill|type|input)\s+["']?([^"']+?)["']?\s+(?:in|into)\s+(?:the\s+)?(.+)/i);
      if (fillMatch) {
        return {
          action: 'fill',
          value: fillMatch[1],
          target: fillMatch[2].trim(), // Semantic description
          description: text,
        };
      }
      // "Fill the email field with test@example.com"
      const altMatch = text.match(/(?:fill)\s+(?:the\s+)?(.+?)\s+(?:with|using)\s+["']?([^"']+)["']?/i);
      if (altMatch) {
        return {
          action: 'fill',
          target: altMatch[1].trim(),
          value: altMatch[2],
          description: text,
        };
      }
      // Simple: "Enter email" (value will be inferred or use variable)
      const simpleMatch = text.match(/(?:enter|fill|type|input)\s+(?:the\s+)?(.+)/i);
      if (simpleMatch) {
        return {
          action: 'fill',
          target: simpleMatch[1].trim(),
          value: '${input}',
          description: text,
        };
      }
    }

    // Click patterns - output semantic description
    if (lowerText.match(/^(click|press|tap)\s+/)) {
      const clickMatch = text.match(/(?:click|press|tap)\s+(?:the\s+)?(.+)/i);
      if (clickMatch) {
        return {
          action: 'click',
          target: clickMatch[1].trim(), // Semantic description like "login button"
          description: text,
        };
      }
    }

    // Verify patterns - output semantic description
    if (lowerText.match(/^(verify|check|assert|ensure)\s+/)) {
      // "Verify the dashboard is visible"
      const visibleMatch = text.match(/(?:verify|check|assert|ensure)\s+(?:that\s+)?(?:the\s+)?(.+?)\s+(?:is|appears|becomes)?\s*(visible|hidden|enabled|disabled|checked|present)/i);
      if (visibleMatch) {
        return {
          action: 'verify',
          target: visibleMatch[1].trim(),
          assertion: visibleMatch[2].toLowerCase(),
          description: text,
        };
      }
      // "Verify the dashboard"
      const simpleVerify = text.match(/(?:verify|check|assert|ensure)\s+(?:that\s+)?(?:the\s+)?(.+)/i);
      if (simpleVerify) {
        return {
          action: 'verify',
          target: simpleVerify[1].trim(),
          assertion: 'visible',
          description: text,
        };
      }
    }

    // Wait patterns - output semantic description
    if (lowerText.match(/^(wait\s+(for)?|pause)\s*/)) {
      // "Wait for the modal to appear"
      const waitMatch = text.match(/(?:wait\s+(?:for\s+)?|pause\s*)(?:the\s+)?(.+)/i);
      if (waitMatch) {
        const target = waitMatch[1].trim();
        // Check if it's a time duration
        const timeMatch = target.match(/(\d+)\s*(second|sec|ms|millisecond)?s?/i);
        if (timeMatch) {
          const amount = parseInt(timeMatch[1]);
          const unit = timeMatch[2]?.toLowerCase();
          const ms = unit === 'second' || unit === 'sec' ? amount * 1000 : amount;
          return {
            action: 'wait',
            timeout: ms,
            description: text,
          };
        }
        return {
          action: 'wait',
          target: target,
          description: text,
        };
      }
    }

    // Select patterns
    if (lowerText.match(/^select\s+/)) {
      const selectMatch = text.match(/select\s+["']?([^"']+)["']?\s+(?:from|in)\s+(?:the\s+)?(.+)/i);
      if (selectMatch) {
        return {
          action: 'select',
          value: selectMatch[1],
          target: selectMatch[2].trim(),
          description: text,
        };
      }
    }

    return null;
  }

  /**
   * Infer a CSS selector from element description.
   * @deprecated Use SmartElementMatcher at runtime instead.
   */
  private inferSelector(description: string): string {
    // This is kept for backward compatibility but should not be used for new code
    // SmartElementMatcher handles this at runtime
    return description;
  }

  /**
   * Finalize a step with defaults.
   */
  private finalizeStep(partial: Partial<TestStep>): TestStep {
    return {
      action: partial.action || 'click',
      selector: partial.selector,
      fallbackSelectors: partial.fallbackSelectors,
      value: partial.value,
      assertion: partial.assertion,
      timeout: partial.timeout,
      description: partial.description,
    };
  }

  /**
   * Validate a parsed test case.
   */
  private validateTC(tc: any): { valid: boolean; errors: TCParseError[]; warnings: string[] } {
    const errors: TCParseError[] = [];
    const warnings: string[] = [];

    if (!tc.id) {
      tc.id = `tc-${crypto.randomUUID().slice(0, 8)}`;
      warnings.push('Auto-generated test case ID');
    }

    if (!tc.steps || !Array.isArray(tc.steps)) {
      errors.push({ message: 'Test case must have a "steps" array', severity: 'error' });
      return { valid: false, errors, warnings };
    }

    if (tc.steps.length === 0) {
      errors.push({ message: 'Test case has no steps', severity: 'error' });
      return { valid: false, errors, warnings };
    }

    // Validate each step
    for (let i = 0; i < tc.steps.length; i++) {
      const step = tc.steps[i];
      const stepErrors = this.validateStep(step, i);
      errors.push(...stepErrors);
    }

    // Validate input (security)
    for (const step of tc.steps) {
      if (step.selector && this.hasScriptInjection(step.selector)) {
        errors.push({
          message: `Potential script injection in selector: ${step.selector}`,
          severity: 'error',
          stepIndex: tc.steps.indexOf(step),
        });
      }
    }

    return {
      valid: errors.filter(e => e.severity === 'error').length === 0,
      errors,
      warnings,
    };
  }

  /**
   * Validate a single step.
   */
  private validateStep(step: any, index: number): TCParseError[] {
    const errors: TCParseError[] = [];
    const validActions = ['goto', 'fill', 'click', 'verify', 'wait', 'select', 'hover', 'press', 'scroll'];

    if (!step.action) {
      errors.push({ message: `Step ${index + 1} missing "action"`, severity: 'error', stepIndex: index });
      return errors;
    }

    if (!validActions.includes(step.action)) {
      errors.push({ message: `Step ${index + 1} has invalid action "${step.action}"`, severity: 'error', stepIndex: index });
    }

    // Action-specific validation
    if (step.action === 'goto' && !step.value) {
      errors.push({ message: `Step ${index + 1} (goto) missing URL`, severity: 'error', stepIndex: index });
    }

    if (['fill', 'click', 'verify', 'wait', 'select', 'hover'].includes(step.action) && !step.selector) {
      warnings: `Step ${index + 1} (${step.action}) missing selector`;
    }

    return errors;
  }

  /**
   * Check for potential script injection.
   */
  private hasScriptInjection(value: string): boolean {
    const dangerousPatterns = [
      /javascript:/i,
      /on\w+\s*=/i,
      /<script/i,
      /eval\(/i,
      /document\./i,
      /window\./i,
    ];
    return dangerousPatterns.some(p => p.test(value));
  }

  /**
   * Create an error result.
   */
  private createErrorResult(message: string, parserUsed: 'llm' | 'structured'): TCParseResult {
    return {
      tc: undefined,
      errors: [{ message, severity: 'error' }],
      warnings: [],
      parserUsed,
    };
  }

  /**
   * Get backoff delay for retry.
   */
  private getBackoffDelay(attempt: number): number {
    const base = QA_LLM_RETRY_CONFIG.baseDelayMs;
    const max = QA_LLM_RETRY_CONFIG.maxDelayMs;
    const jitter = QA_LLM_RETRY_CONFIG.jitter;

    const delay = Math.min(base * Math.pow(2, attempt), max);
    const jitterAmount = delay * jitter * Math.random();
    return Math.floor(delay + jitterAmount);
  }

  /**
   * Sleep utility.
   */
  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

// ─── Convenience Functions ────────────────────────────────────────────────────

let defaultParser: TCParser | null = null;

/**
 * Get the default parser instance.
 */
export function getTCParser(llmClient?: LLMClient): TCParser {
  if (!defaultParser) {
    defaultParser = new TCParser(llmClient);
  }
  return defaultParser;
}

/**
 * Parse a test case string.
 */
export async function parseTestCase(input: string, llmClient?: LLMClient): Promise<TCParseResult> {
  const parser = getTCParser(llmClient);
  return parser.parse(input);
}