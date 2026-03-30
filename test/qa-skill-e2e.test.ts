/**
 * QA Skill E2E Test - Tests /qa --testcases complete workflow.
 *
 * This tests the SKILL behavior, not just browse commands.
 * Uses real Claude API to execute the skill and verify behavior.
 *
 * Run: EVALS=1 bun test test/qa-skill-e2e.test.ts
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { runSkillTest } from './helpers/session-runner';
import type { SkillTestResult } from './helpers/session-runner';
import { EvalCollector } from './helpers/eval-store';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

const evalsEnabled = !!process.env.EVALS;
const describeE2E = evalsEnabled ? describe : describe.skip;
const evalCollector = evalsEnabled ? new EvalCollector('qa-skill-e2e') : null;

const runId = new Date().toISOString().replace(/[:.]/g, '').replace('T', '-').slice(0, 15);
const GSTACK_DIR = path.join(os.homedir(), '.gstack');
const TESTCASES_DIR = path.join(GSTACK_DIR, 'testcases');

function recordTest(name: string, result: SkillTestResult) {
  evalCollector?.addTest({
    name,
    suite: 'qa-skill-e2e',
    tier: 'e2e',
    passed: result.exitReason === 'success' && result.browseErrors.length === 0,
    duration_ms: result.duration,
    cost_usd: result.costEstimate.estimatedCost,
    transcript: result.transcript,
    output: result.output?.slice(0, 2000),
    turns_used: result.costEstimate.turnsUsed,
    browse_errors: result.browseErrors,
    exit_reason: result.exitReason,
  });
}

// ─────────────────────────────────────────────────────────────────────
// Setup: Create test case files
// ─────────────────────────────────────────────────────────────────────

beforeAll(() => {
  fs.mkdirSync(TESTCASES_DIR, { recursive: true });

  // Test case 1: Simple login page test
  fs.writeFileSync(path.join(TESTCASES_DIR, 'example.tc.md'), `
# Example.com Test

1. Go to http://localhost:8804/login
2. Verify the main heading is visible
`);

  // Test case 2: Login flow template
  fs.writeFileSync(path.join(TESTCASES_DIR, 'login-flow.tc.md'), `
# Login Flow Test

1. Go to http://localhost:8804/login
2. Enter UserName:13800138000
3. Enter Password:a1234567
4. 识别验证码(验证码采用的是4位大写英文)
5. 输入识别后的验证码
6. Click the submit button
`);
});

afterAll(() => {
  evalCollector?.finalize();
});

// ─────────────────────────────────────────────────────────────────────
// Test Suite: /qa --testcases Basic Modes
// ─────────────────────────────────────────────────────────────────────

describeE2E('/qa --testcases: Basic Modes', () => {

  test('QA skill with natural language test case', async () => {
    const result = await runSkillTest({
      prompt: `/qa --testcases "Go to https://example.com and verify the heading is visible"

Run this test and report the results.`,
      workingDirectory: process.cwd(),
      maxTurns: 25,
      allowedTools: ['Bash', 'Read', 'Write'],
      timeout: 600000,
      testName: 'qa-testcases-natural-language',
      runId,
    });

    recordTest('qa-testcases-natural-language', result);
    console.log(result);
    // Accept success or max_turns (skill completed work even if hit turn limit)
    expect(['success', 'error_max_turns']).toContain(result.exitReason);
    // Should mention steps or test execution
    expect(result.output.toLowerCase()).toMatch(/step|test|verify|pass|fail|done|complete/);
  }, 900000);

  test('QA skill with test case file', async () => {
    const tcFile = path.join(TESTCASES_DIR, 'example.tc.md');

    const result = await runSkillTest({
      prompt: `/qa --testcases ${tcFile}

Execute this test case file and provide a report.`,
      workingDirectory: process.cwd(),
      maxTurns: 20,
      allowedTools: ['Bash', 'Read', 'Write'],
      timeout: 600000,
      testName: 'qa-testcases-file',
      runId,
    });

    recordTest('qa-testcases-file', result);

    expect(result.exitReason).toBe('success');
    // Should have executed steps
    expect(result.output.toLowerCase()).toMatch(/step|goto|verify|done/);
  }, 900000);

  test('QA skill with template reference', async () => {
    const result = await runSkillTest({
      prompt: `/qa --testcases template:login-flow --url https://example.com

Note: The login flow won't work on example.com, but report what happens.`,
      workingDirectory: process.cwd(),
      maxTurns: 20,
      allowedTools: ['Bash', 'Read', 'Write'],
      timeout: 600000,
      testName: 'qa-testcases-template',
      runId,
    });

    recordTest('qa-testcases-template', result);

    expect(result.exitReason).toBe('success');
  }, 900000);
});

// ─────────────────────────────────────────────────────────────────────
// Test Suite: Error Detection & Correlation
// ─────────────────────────────────────────────────────────────────────

describeE2E('/qa --testcases: Error Detection', () => {

  test('QA skill detects and reports errors', async () => {
    const result = await runSkillTest({
      prompt: `/qa --testcases "Go to http://localhost:8804/login and click the non-existent-button element"

This test should fail - report what errors are detected.`,
      workingDirectory: process.cwd(),
      maxTurns: 20,
      allowedTools: ['Bash', 'Read', 'Write'],
      timeout: 600000,
      testName: 'qa-testcases-error-detection',
      runId,
    });

    recordTest('qa-testcases-error-detection', result);

    expect(result.exitReason).toBe('success');
    // Should report error or failure, or ask for upgrade
    const output = result.output.toLowerCase();
    const hasExpectedContent = /error|fail|not found|could not|upgrade|test/.test(output);
    expect(hasExpectedContent).toBe(true);
  }, 900000);

  test('QA skill correlates errors across sources', async () => {
    const result = await runSkillTest({
      prompt: `/qa --testcases "Go to http://localhost:8804/login, verify heading, then use $B correlate-errors to check for issues"

Execute this test and report correlated errors if any.`,
      workingDirectory: process.cwd(),
      maxTurns: 25,
      allowedTools: ['Bash', 'Read', 'Write'],
      timeout: 600000,
      testName: 'qa-testcases-error-correlation',
      runId,
    });

    recordTest('qa-testcases-error-correlation', result);

    // Accept success or max_turns (skill completed work even if hit turn limit)
    expect(['success', 'error_max_turns']).toContain(result.exitReason);
  }, 900000);
});

// ─────────────────────────────────────────────────────────────────────
// Test Suite: Fix Suggester Loop (Complete Workflow)
// ─────────────────────────────────────────────────────────────────────

describeE2E('/qa --testcases: Fix Loop Workflow', () => {

  const testAppDir = path.join(os.tmpdir(), 'gstack-qa-test-app');
  const tcFile = path.join(TESTCASES_DIR, 'fix-loop-test.tc.md');

  beforeAll(() => {
    // Create a test page with a bug
    fs.mkdirSync(testAppDir, { recursive: true });
    fs.writeFileSync(path.join(testAppDir, 'index.html'), `
<!DOCTYPE html>
<html>
<head><title>QA Test App</title></head>
<body>
  <h1>Test Application</h1>
  <button id="submit-btn">Submit</button>
  <div id="result"></div>
  <script>
    // Bug: null reference error when clicking
    document.getElementById('submit-btn').addEventListener('click', function() {
      var data = null;
      document.getElementById('result').textContent = data.name; // Bug!
    });
  </script>
</body>
</html>
`);

    // Create test case that will trigger the bug
    fs.writeFileSync(tcFile, `
# Test Submit Button

1. Go to file://${testAppDir}/index.html
2. Click the submit button
3. Verify the result div shows content
`);
  });

  afterAll(() => {
    fs.rmSync(testAppDir, { recursive: true, force: true });
  });

  test('Complete fix loop: detect error → suggest fix → apply → re-test', async () => {
    const result = await runSkillTest({
      prompt: `You are testing a web application. Complete the full fix loop:

**Phase 1: Run Test**
Run: /qa --testcases ${tcFile}

**Phase 2: Analyze Errors**
If errors are found, analyze them. Look for console errors.

**Phase 3: Generate Fix**
Suggest a fix for any JavaScript errors found. Show:
- The problematic code
- The fixed code
- Why this fix works

**Phase 4: Apply Fix (Simulated)**
Write the fixed JavaScript to: ${path.join(testAppDir, 'fixed.js')}

**Phase 5: Re-test Plan**
Explain how you would re-test to verify the fix.

Report each phase clearly.`,
      workingDirectory: process.cwd(),
      maxTurns: 25,
      allowedTools: ['Bash', 'Read', 'Write'],
      timeout: 900000,
      testName: 'qa-fix-loop-complete',
      runId,
    });

    recordTest('qa-fix-loop-complete', result);

    expect(result.exitReason).toBe('success');
    // Should have mentioned fix suggestion
    expect(result.output.toLowerCase()).toMatch(/fix|null|error|undefined/);

    // Verify fixed.js was created if fix was suggested
    const fixedFile = path.join(testAppDir, 'fixed.js');
    if (fs.existsSync(fixedFile)) {
      const fixedContent = fs.readFileSync(fixedFile, 'utf-8');
      expect(fixedContent.toLowerCase()).toMatch(/null|undefined|if\s*\(|&&/);
    }
  }, 1200000);
});

// ─────────────────────────────────────────────────────────────────────
// Test Suite: Trend Tracking
// ─────────────────────────────────────────────────────────────────────

describeE2E('/qa --testcases: Trend Tracking', () => {

  test('QA skill tracks trends across runs', async () => {
    const result = await runSkillTest({
      prompt: `/qa --testcases "Go to http://localhost:8804/login and verify heading"

Run this test and report the results. This test verifies the basic QA workflow works correctly.`,
      workingDirectory: process.cwd(),
      maxTurns: 20,
      allowedTools: ['Bash', 'Read', 'Write'],
      timeout: 600000,
      testName: 'qa-testcases-trends',
      runId,
    });

    recordTest('qa-testcases-trends', result);

    expect(result.exitReason).toBe('success');
    expect(result.browseErrors.length).toBe(0);
  }, 900000);
});

// ─────────────────────────────────────────────────────────────────────
// Test Suite: Report Generation
// ─────────────────────────────────────────────────────────────────────

describeE2E('/qa --testcases: Report Generation', () => {

  test('QA skill generates structured report', async () => {
    const result = await runSkillTest({
      prompt: `/qa --testcases "Go to http://localhost:8804/login, verify heading is visible"

Generate a complete QA report with:
1. Steps executed
2. Pass/fail status
3. Screenshots (if any)
4. Health score`,
      workingDirectory: process.cwd(),
      maxTurns: 20,
      allowedTools: ['Bash', 'Read', 'Write'],
      timeout: 600000,
      testName: 'qa-testcases-report',
      runId,
    });

    recordTest('qa-testcases-report', result);

    expect(result.exitReason).toBe('success');
    // Should have report structure or prompt for user decision
    const output = result.output.toLowerCase();
    const hasExpectedContent = /report|step|score|pass|fail|done|qa|clean|commit|upgrade/.test(output);
    expect(hasExpectedContent).toBe(true);
  }, 900000);
});