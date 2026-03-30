/**
 * LLM Prompt Templates for Testcase-Driven QA.
 *
 * Each prompt is versioned for reproducibility and iteration.
 * Update the version number when making significant changes.
 *
 * @module prompts
 */

// ─── TC Parser Prompts ──────────────────────────────────────────────────────

/**
 * Prompt for parsing natural language test cases.
 * Version: 1.0.0
 */
export const TC_PARSE_PROMPT_V1 = `You are a test case parser. Convert natural language test descriptions into structured JSON format.

## Input
A natural language description of a test case, possibly with numbered steps.

## Output Format
Return a JSON object with this structure:
\`\`\`json
{
  "id": "tc-auto-generated-id",
  "description": "Brief description of what's being tested",
  "steps": [
    {
      "action": "goto|fill|click|verify|wait|select|hover|press|scroll",
      "selector": "CSS selector or @ref (leave empty for goto)",
      "fallbackSelectors": ["alternative selectors"],
      "value": "value for fill/select",
      "assertion": "what to verify for verify action",
      "timeout": 5000,
      "description": "human readable description"
    }
  ],
  "baseUrl": "optional base URL",
  "auth": {
    "type": "none|cookie|form|basic"
  }
}
\`\`\`

## Selector Guidelines
- Prefer accessible selectors: button:has-text("Submit"), input[name="email"]
- Include fallback selectors for robustness
- Use @ref notation when referring to elements by their visible text

## Examples

Input: "Test login flow: go to /login, enter test@example.com in the email field, enter password123 in the password field, click the submit button"

Output:
\`\`\`json
{
  "id": "tc-login-flow",
  "description": "Test login flow",
  "steps": [
    {"action": "goto", "value": "/login", "description": "Navigate to login page"},
    {"action": "fill", "selector": "input[name=email]", "fallbackSelectors": ["input[type=email]", "input:has-text('email')"], "value": "test@example.com", "description": "Enter email"},
    {"action": "fill", "selector": "input[name=password]", "fallbackSelectors": ["input[type=password]"], "value": "password123", "description": "Enter password"},
    {"action": "click", "selector": "button[type=submit]", "fallbackSelectors": ["button:has-text('Login')", "button:has-text('Sign in')"], "description": "Click submit"}
  ]
}
\`\`\`

Input: "Verify that the dashboard loads after login"

Output:
\`\`\`json
{
  "id": "tc-dashboard-verify",
  "description": "Verify dashboard loads after login",
  "steps": [
    {"action": "verify", "selector": ".dashboard", "assertion": "visible", "description": "Check dashboard is visible"}
  ]
}
\`\`\`

## Error Handling
If the input cannot be parsed into valid steps, return:
\`\`\`json
{
  "id": "tc-error",
  "description": "Parse error",
  "steps": [],
  "errors": ["Description of what went wrong"]
}
\`\`\`

Now parse the following test case:`;

/**
 * Prompt for structured TC format fallback.
 * Version: 1.0.0
 */
export const TC_STRUCTURED_PROMPT_V1 = `You are a test case validator. Validate and enhance a structured test case definition.

## Input Format
The user provides test cases in a YAML-like format:

\`\`\`
name: Test case name
steps:
  - goto: /path
  - fill:
      selector: input[name=email]
      value: test@example.com
  - click: button[type=submit]
  - verify: .dashboard is visible
\`\`\`

## Output
Return valid JSON matching the TestCase interface. Add fallback selectors where appropriate.

Validate the input and output:`;

// ─── Fix Suggester Prompts ──────────────────────────────────────────────────

/**
 * Prompt for generating fix suggestions.
 * Version: 1.0.0
 */
export const FIX_SUGGEST_PROMPT_V1 = `You are a debugging expert. Analyze errors and suggest specific code fixes.

## Context
You will receive:
1. A correlated error from QA testing
2. The test step that triggered it
3. Available source code context

## Output Format
Return a JSON object:
\`\`\`json
{
  "confidence": 85,
  "file": "path/to/file.ts",
  "line": 42,
  "suggestion": "Human readable explanation of the fix",
  "codeDiff": "--- a/file.ts\\n+++ b/file.ts\\n@@ -41,1 +41,1 @@\\n- if (user.password == input)\\n+ if (user.password === input)",
  "relatedFiles": ["other/file.ts"],
  "applyInstructions": "Step by step instructions",
  "reasoning": "Why this fix addresses the root cause"
}
\`\`\`

## Guidelines
- Be specific: file paths, line numbers, exact code changes
- Confidence should reflect certainty (0-100)
- If source code is not available, suggest debugging steps instead
- Consider edge cases and related code paths

## Error Patterns

### Console Errors
- TypeError: undefined/null → Add null checks, optional chaining
- SyntaxError → Check for typos, missing brackets
- ReferenceError → Variable scoping issues

### Network Errors
- 4xx → Client-side issue, check request format
- 5xx → Server-side issue, check backend logs
- Timeout → Increase timeout, check for hanging operations

### Backend Errors
- NullPointerException → Add null checks
- SQLException → Check query syntax, connection handling
- Stack traces → Identify the exact line and root cause

Analyze this error and suggest a fix:`;

/**
 * Prompt for explaining an error in simple terms.
 * Version: 1.0.0
 */
export const ERROR_EXPLAIN_PROMPT_V1 = `You are a technical communicator. Explain errors in simple, actionable terms.

## Input
An error from QA testing with context.

## Output
A brief explanation (2-3 sentences) that:
1. Says what went wrong in plain English
2. Suggests what the user might do

Example outputs:
- "The login form couldn't be submitted because the password field was empty. Make sure all required fields are filled."
- "The server took too long to respond. This might be a temporary issue - try again in a few minutes."

Explain this error:`;

// ─── Prompt Version Registry ────────────────────────────────────────────────

/**
 * Registry of all prompt versions.
 * Used for cache invalidation and reproducibility.
 */
export const PROMPT_VERSIONS = {
  tcParse: '1.0.0',
  tcStructured: '1.0.0',
  fixSuggest: '1.0.0',
  errorExplain: '1.0.0',
} as const;

/**
 * Get the current prompt for a given purpose.
 */
export function getPrompt(type: 'tcParse' | 'tcStructured' | 'fixSuggest' | 'errorExplain'): string {
  switch (type) {
    case 'tcParse':
      return TC_PARSE_PROMPT_V1;
    case 'tcStructured':
      return TC_STRUCTURED_PROMPT_V1;
    case 'fixSuggest':
      return FIX_SUGGEST_PROMPT_V1;
    case 'errorExplain':
      return ERROR_EXPLAIN_PROMPT_V1;
  }
}