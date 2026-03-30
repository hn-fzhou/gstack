# QA Testcase-Driven Mode Runbook

## Overview

This runbook covers operational procedures for testcase-driven QA mode.

## Starting a QA Run

### Basic Usage
```bash
# Natural language test case
$B tc-run "Test login: go to /login, enter user@test.com, click submit"

# From file
$B tc-run .gstack/testcases/login-flow.tc.md

# Using template
$B tc-run template:login-flow --vars email=user@test.com
```

### With Options
```bash
# Parallel execution
$B tc-run testcases/*.tc.md --parallel

# With custom URL
$B tc-run login.tc.md --url https://staging.example.com

# With auth
$B tc-run login.tc.md --auth cookies.json
```

## Monitoring

### Check Execution Status
```bash
$B status
# Shows: browser status, current step, errors found
```

### View Captured Errors
```bash
$B correlate-errors --since 5m
```

### Response Body Analysis
```bash
$B response-body "/api/"
# Shows captured response bodies for matching URLs
```

## Troubleshooting

### Browser Crash

**Symptom:** "Browser crashed" error

**Resolution:**
1. System auto-restarts browser
2. Execution resumes from last successful step
3. If repeated crashes: check memory, reduce parallel contexts

### LLM Timeout

**Symptom:** "LLM parsing timed out"

**Resolution:**
1. System falls back to structured parser
2. Check `ANTHROPIC_API_KEY` is set
3. Check API quota at console.anthropic.com

### Backend Logs Not Found

**Symptom:** "Backend log file not found"

**Resolution:**
1. System continues without backend correlation
2. Manually specify log paths: `--backend-logs /var/log/app.log`
3. Check permissions: `ls -la /var/log/app.log`

### SQLite Lock Error

**Symptom:** "Trend write skipped: database locked"

**Resolution:**
1. System retries with backoff
2. If persistent, trends are disabled temporarily
3. Check for other processes using `.gstack/trends.db`

## Graceful Degradation

The system degrades gracefully when components fail:

| Component | Failure Behavior |
|-----------|------------------|
| LLM | Falls back to structured parser |
| Backend logs | Console + network correlation only |
| SQLite | In-memory trends (lost on exit) |
| Memory | Evicts oldest response bodies |

## Reports

### Location
```
.gstack/qa-reports/
├── qa-report-example-com-2024-03-27.md
├── screenshots/
│   ├── step-1.png
│   └── error-001.png
└── baseline.json
```

### Trend Comparison
```bash
$B trends --days 7
```

## Maintenance

### Clear Cache
```bash
$B tc-parse --clear-cache
```

### Prune Old Runs
```bash
# Automatic after 90 days
# Manual:
rm .gstack/trends.db
```

### Update Templates
```bash
# Templates are bundled with gstack
# To customize, copy to .gstack/testcases/ and edit
```

## Alerts

### Health Score Drop
If health score drops below threshold:
1. Check correlated errors report
2. Review fix suggestions
3. Check trend comparison for regression

### Error Spike
If errors spike unexpectedly:
1. Check `correlate-errors` output
2. Review backend logs directly
3. Check network responses for error patterns