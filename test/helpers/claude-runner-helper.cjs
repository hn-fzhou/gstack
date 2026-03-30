/**
 * Helper script to spawn claude and capture output.
 * Run with node (not bun) for stability.
 *
 * Usage: node claude-runner-helper.cjs '<JSON args>'
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

async function main() {
  const args = JSON.parse(process.argv[2]);
  const { prompt, workingDirectory, maxTurns, allowedTools, outputFile } = args;

  const promptFile = path.join(workingDirectory, '.prompt-tmp');
  fs.writeFileSync(promptFile, prompt);

  const fullArgs = [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--dangerously-skip-permissions',
    '--max-turns', String(maxTurns || 15),
  ];

  if (allowedTools && allowedTools.length > 0) {
    fullArgs.push('--allowed-tools', ...allowedTools);
  }

  const proc = spawn('claude', fullArgs, {
    cwd: workingDirectory,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const startTime = Date.now();
  let stdout = '';
  let stderr = '';

  proc.stdin.write(prompt);
  proc.stdin.end();

  proc.stdout.on('data', (d) => { stdout += d.toString(); });
  proc.stderr.on('data', (d) => { stderr += d.toString(); });

  return new Promise((resolve) => {
    proc.on('close', (exitCode) => {
      try { fs.unlinkSync(promptFile); } catch {}

      const result = {
        exitCode: exitCode || 0,
        stdout: stdout.slice(0, 200000),  // Truncate to avoid huge files
        stderr: stderr.slice(0, 20000),
      };

      fs.writeFileSync(outputFile, JSON.stringify(result));
      resolve();
    });

    proc.on('error', (err) => {
      try { fs.unlinkSync(promptFile); } catch {}
      fs.writeFileSync(outputFile, JSON.stringify({ exitCode: 1, error: err.message }));
      resolve();
    });
  });
}

main().then(() => process.exit(0)).catch((e) => {
  console.error('Helper error:', e);
  process.exit(1);
});