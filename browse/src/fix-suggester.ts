/**
 * Fix Suggester - LLM-based fix suggestions for errors.
 *
 * Analyzes correlated errors and suggests specific code fixes:
 * - File and line number identification
 * - Code diff generation
 * - Confidence scoring
 *
 * @module fix-suggester
 */

import * as fs from 'fs';
import * as path from 'path';
import type { CorrelatedError, FixSuggestion, FixSuggestionResult } from './types-qa';
import type { LLMClient } from './types-llm';
import { FIX_SUGGEST_PROMPT_V1, ERROR_EXPLAIN_PROMPT_V1 } from './prompts';
import { QA_LLM_RETRY_CONFIG, QA_TIMEOUT_CONFIG, QA_DEGRADATION_CONFIG } from './config';

// Re-export LLMClient for backward compatibility
export type { LLMClient } from './types-llm';

// ─── Source Code Context ──────────────────────────────────────────────────────

interface SourceContext {
  file: string;
  line: number;
  content: string;
  contextLines: string[];
}

// ─── Fix Suggester Class ──────────────────────────────────────────────────────

export class FixSuggester {
  private llmClient: LLMClient | null;
  private projectDir: string;
  private available: boolean = true;
  private timeoutCount: number = 0;

  constructor(projectDir: string, llmClient?: LLMClient) {
    this.projectDir = projectDir;
    this.llmClient = llmClient || null;
  }

  /**
   * Generate fix suggestions for a list of errors.
   */
  async suggest(errors: CorrelatedError[]): Promise<FixSuggestionResult> {
    const startTime = Date.now();
    const suggestions: FixSuggestion[] = [];
    const suggestionErrors: string[] = [];

    if (!this.isAvailable()) {
      return {
        suggestions: [],
        errors: ['Fix suggester is unavailable'],
        durationMs: Date.now() - startTime,
      };
    }

    if (!this.llmClient || !this.llmClient.isAvailable()) {
      return {
        suggestions: [],
        errors: ['LLM client not available'],
        durationMs: Date.now() - startTime,
      };
    }

    // Process each error
    for (const error of errors) {
      try {
        const suggestion = await this.suggestForError(error);
        if (suggestion) {
          suggestions.push(suggestion);
        }
      } catch (err: any) {
        suggestionErrors.push(`${error.id}: ${err.message}`);
      }
    }

    return {
      suggestions,
      errors: suggestionErrors,
      durationMs: Date.now() - startTime,
    };
  }

  /**
   * Generate a fix suggestion for a single error.
   */
  private async suggestForError(error: CorrelatedError): Promise<FixSuggestion | null> {
    // Build context for the error
    const context = this.buildErrorContext(error);

    // Try to find relevant source code
    const sourceContext = await this.findRelevantSource(error, context);

    // Build the prompt
    const prompt = this.buildPrompt(error, context, sourceContext);

    // Call LLM
    let lastError: string | null = null;

    for (let attempt = 0; attempt <= QA_LLM_RETRY_CONFIG.maxRetries; attempt++) {
      try {
        const response = await this.llmClient!.complete(prompt, {
          timeout: QA_TIMEOUT_CONFIG.fixSuggestionTimeout,
        });

        const suggestion = this.parseResponse(response, error);
        this.timeoutCount = 0;
        return suggestion;

      } catch (err: any) {
        lastError = err.message;

        if (err.name === 'TimeoutError' || err.message?.includes('timeout')) {
          this.timeoutCount++;

          if (this.timeoutCount >= QA_DEGRADATION_CONFIG.llmTimeoutThreshold) {
            console.warn('FixSuggester: LLM timeout threshold reached, disabling');
            this.available = false;
            return null;
          }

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

    return null;
  }

  /**
   * Build error context string.
   */
  private buildErrorContext(error: CorrelatedError): string {
    const parts: string[] = [];

    parts.push(`Error ID: ${error.id}`);
    parts.push(`Severity: ${error.severity}`);
    parts.push(`Category: ${error.category}`);

    if (error.consoleError) {
      parts.push(`Console Error: ${error.consoleError.text}`);
    }

    if (error.networkError) {
      parts.push(`Network Error: ${error.networkError.method} ${error.networkError.url} (${error.networkError.status})`);
      if ((error.networkError as any).responseBody) {
        parts.push(`Response Body: ${(error.networkError as any).responseBody.slice(0, 500)}`);
      }
    }

    if (error.backendError) {
      parts.push(`Backend Error: ${error.backendError.message}`);
      if (error.backendError.stackTrace) {
        parts.push(`Stack Trace:\n${error.backendError.stackTrace}`);
      }
    }

    return parts.join('\n');
  }

  /**
   * Find relevant source code for an error.
   */
  private async findRelevantSource(
    error: CorrelatedError,
    context: string
  ): Promise<SourceContext | null> {
    // Extract file hints from error
    const fileHints = this.extractFileHints(error, context);

    for (const hint of fileHints) {
      const resolved = this.resolveFilePath(hint);
      if (resolved && fs.existsSync(resolved)) {
        try {
          const content = fs.readFileSync(resolved, 'utf-8');
          const line = this.findRelevantLine(content, context);
          const contextLines = this.getContextLines(content, line);

          return {
            file: resolved,
            line,
            content,
            contextLines,
          };
        } catch {
          continue;
        }
      }
    }

    return null;
  }

  /**
   * Extract file path hints from error.
   */
  private extractFileHints(error: CorrelatedError, context: string): string[] {
    const hints: string[] = [];

    // Check backend stack trace
    if (error.backendError?.stackTrace) {
      const stackMatches = error.backendError.stackTrace.matchAll(
        /(?:at\s+)?(?:.*?\()?(.+?\.(?:ts|js|py|java|php|rb)):(\d+)/g
      );
      for (const match of stackMatches) {
        hints.push(match[1]);
      }
    }

    // Check console error for file references
    if (error.consoleError?.text) {
      const urlMatches = error.consoleError.text.matchAll(
        /(?:https?:\/\/[^/]+)?(\/[^\s:]+?\.(?:ts|js|jsx|tsx)):(\d+)/g
      );
      for (const match of urlMatches) {
        hints.push(match[1]);
      }
    }

    // Check network URL for API route hints
    if (error.networkError?.url) {
      const urlPath = error.networkError.url.split('?')[0];
      // Convert /api/users -> routes/users.ts or api/users.ts
      const apiPath = urlPath.replace(/^\/api/, 'api').replace(/^\//, '');
      hints.push(`routes/${apiPath}.ts`);
      hints.push(`routes/${apiPath}.js`);
      hints.push(`src/routes/${apiPath}.ts`);
      hints.push(`${apiPath}.ts`);
    }

    return [...new Set(hints)];
  }

  /**
   * Resolve a file hint to an actual file path.
   */
  private resolveFilePath(hint: string): string | null {
    // Already absolute
    if (path.isAbsolute(hint)) {
      return hint;
    }

    // Try common locations
    const searchPaths = [
      this.projectDir,
      path.join(this.projectDir, 'src'),
      path.join(this.projectDir, 'app'),
      path.join(this.projectDir, 'lib'),
      path.join(this.projectDir, 'routes'),
      path.join(this.projectDir, 'api'),
    ];

    for (const searchPath of searchPaths) {
      const resolved = path.join(searchPath, hint);
      if (fs.existsSync(resolved)) {
        return resolved;
      }
    }

    return null;
  }

  /**
   * Find the most relevant line in source code.
   */
  private findRelevantLine(content: string, context: string): number {
    // Try to find exact match
    const lines = content.split('\n');
    const keywords = context.toLowerCase().split(/\s+/).filter(w => w.length > 3);

    for (let i = 0; i < lines.length; i++) {
      const lineLower = lines[i].toLowerCase();
      let matchCount = 0;
      for (const keyword of keywords) {
        if (lineLower.includes(keyword)) {
          matchCount++;
        }
      }
      if (matchCount >= 2) {
        return i + 1; // 1-indexed
      }
    }

    return 1; // Default to first line
  }

  /**
   * Get context lines around a specific line.
   */
  private getContextLines(content: string, line: number, range: number = 5): string[] {
    const lines = content.split('\n');
    const start = Math.max(0, line - range - 1);
    const end = Math.min(lines.length, line + range);
    return lines.slice(start, end);
  }

  /**
   * Build the LLM prompt.
   */
  private buildPrompt(
    error: CorrelatedError,
    context: string,
    sourceContext: SourceContext | null
  ): string {
    let prompt = FIX_SUGGEST_PROMPT_V1;

    prompt += '\n\n## Error Details\n';
    prompt += context;

    if (sourceContext) {
      prompt += '\n\n## Relevant Source Code\n';
      prompt += `File: ${sourceContext.file}:${sourceContext.line}\n`;
      prompt += '```\n';
      prompt += sourceContext.contextLines.join('\n');
      prompt += '\n```\n';
    } else {
      prompt += '\n\n## Source Code\n';
      prompt += 'Source code not found. Please suggest debugging steps.\n';
    }

    return prompt;
  }

  /**
   * Parse LLM response into a FixSuggestion.
   */
  private parseResponse(response: string, error: CorrelatedError): FixSuggestion | null {
    // Try to extract JSON
    const jsonMatch = response.match(/```json\s*([\s\S]*?)\s*```/);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[1]);
        return {
          error,
          confidence: parsed.confidence || 50,
          file: parsed.file,
          line: parsed.line,
          suggestion: parsed.suggestion,
          codeDiff: parsed.codeDiff,
          relatedFiles: parsed.relatedFiles,
          applyInstructions: parsed.applyInstructions,
          reasoning: parsed.reasoning,
        };
      } catch {
        // Fall through to text parsing
      }
    }

    // Fallback: extract from text
    const lines = response.split('\n');
    let suggestion = '';
    let confidence = 50;

    for (const line of lines) {
      if (line.toLowerCase().includes('confidence')) {
        const match = line.match(/(\d+)/);
        if (match) {
          confidence = parseInt(match[1]);
        }
      } else if (line.length > 20) {
        suggestion += line + '\n';
      }
    }

    if (!suggestion) {
      return null;
    }

    return {
      error,
      confidence,
      suggestion: suggestion.trim(),
    };
  }

  /**
   * Check if the suggester is available.
   */
  isAvailable(): boolean {
    return this.available && (this.llmClient?.isAvailable() ?? false);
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

/**
 * Create a fix suggester with default settings.
 */
export function createFixSuggester(
  projectDir: string,
  llmClient?: LLMClient
): FixSuggester {
  return new FixSuggester(projectDir, llmClient);
}