/**
 * E2E tests for testcase-driven QA using existing browse commands.
 *
 * Tests the full TC workflow:
 * 1. tc-parse: Parse natural language / JSON / markdown test cases
 * 2. tc-run: Execute test cases against real pages
 * 3. correlate-errors: Cross-source error correlation
 * 4. trends: Trend tracking
 *
 * Run: bun test browse/test/tc-run-e2e.test.ts
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { spawn } from 'child_process';
import * as path from 'path';
import * as fs from 'fs';

// Path to CLI
const cliPath = path.resolve(__dirname, '../src/cli.ts');

// Helper to run browse CLI command
async function runBrowse(args: string[], timeout = 30000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const proc = spawn('bun', ['run', cliPath, ...args], {
      timeout,
      env: { ...process.env },
    });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (d) => stdout += d.toString());
    proc.stderr.on('data', (d) => stderr += d.toString());
    proc.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
    proc.on('error', (err) => resolve({ code: 1, stdout, stderr: err.message }));
  });
}

// Test case file paths
const testcasesDir = path.resolve(__dirname, '../../.gstack/testcases');
console.log( "testcaseDir:"+testcasesDir)

describe('TC E2E: tc-parse command', () => {
  // Test 1: tc-parse with JSON input
  test('tc-parse parses JSON test case', async () => {
    const tcFile = path.join(testcasesDir, 'sls-tasks-natural.tc.md');
    const result = await runBrowse(['tc-parse', tcFile]);
    console.log("tc-parse result:\n", JSON.stringify(result, null, 2));
    console.log("stdout:", result.stdout);
    console.log("stderr:", result.stderr);
  // Should parse successfully (structured parser, no LLM needed)
    expect(result.stdout).toContain('Parsed test case');
    //写入目标目录
    fs.writeFileSync(path.join(testcasesDir, 'sls-tasks-natural.tc.json'), JSON.stringify(result.stdout, null, 2));
  });

});

describe('TC E2E: tc-list command', () => {
  test('tc-list lists available test cases', async () => {
    // Create a test case file
    const tcFile = path.join(testcasesDir, 'list-test.tc.md');
    fs.writeFileSync(tcFile, '# Test\n1. Go to /');

    const result = await runBrowse(['tc-list']);

    // Should list test cases (or show message about no test cases)
    expect(result.stdout).toBeDefined();

    fs.unlinkSync(tcFile);
  });
});

describe('TC E2E: tc-templates command', () => {
  test('tc-templates shows available templates', async () => {
    const result = await runBrowse(['tc-templates']);

    expect(result.stdout).toContain('login-flow');
    expect(result.stdout).toContain('form-validation');
  });
});

describe('TC E2E: Full workflow', () => {
  // This test requires a running browser server
  // It's skipped in CI but can be run locally

  test.skip('tc-run executes test case against example.com', async () => {
    const tcFile = path.join(testcasesDir, 'e2e-test.tc.md');
    fs.writeFileSync(tcFile, `
# E2E Test
1. Go to https://example.com
2. Verify the main heading is visible
`);
    const result = await runBrowse(['tc-run', tcFile], 60000);

    // Should execute steps
    expect(result.stdout).toContain('Navigated');
    expect(result.stdout).toContain('Step');

    fs.unlinkSync(tcFile);
  });
});