# Testcase-Driven QA Architecture

## Overview

Testcase-driven QA enables systematic testing through natural language test cases with comprehensive error monitoring and intelligent fix suggestions.

## System Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                        QA-VERIFY SYSTEM ARCHITECTURE                         │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  USER INPUT                                                                 │
│  ┌─────────────────────────────────────────────┐                           │
│  │ "Test login flow: 1. Go to /login..."       │                           │
│  └──────────────────────┬──────────────────────┘                           │
│                         ▼                                                   │
│  ┌─────────────────────────────────────────────────────────────────────┐   │
│  │                    TEST CASE PARSER                                 │   │
│  │  • LLM-based natural language understanding                        │   │
│  │  • Step extraction with action types                                │   │
│  │  • Self-healing: fallback selectors when primary fails              │   │
│  └──────────────────────────────────┬──────────────────────────────────┘   │
│                                     │                                       │
│                                     ▼                                       │
│  ┌─────────────────────────────────────────────────────────────────────┐   │
│  │                    TC CACHE (LRU)                                   │   │
│  │  • Skip LLM parsing on repeat runs                                  │   │
│  └──────────────────────────────────┬──────────────────────────────────┘   │
│                                     │                                       │
│                                     ▼                                       │
│  ┌─────────────────────────────────────────────────────────────────────┐   │
│  │                    EXECUTION ENGINE                                  │   │
│  │  • Existing Playwright wrapper                                       │   │
│  │  • Step-by-step execution with screenshot capture                    │   │
│  │  • Parallel execution support                                        │   │
│  └──────────────────────────────────┬──────────────────────────────────┘   │
│                                     │                                       │
│          ┌──────────────────────────┼──────────────────────────┐            │
│          ▼                          ▼                          ▼            │
│  ┌───────────────┐          ┌───────────────┐          ┌───────────────┐    │
│  │ CONSOLE       │          │ NETWORK       │          │ BACKEND LOG   │    │
│  │ MONITOR       │          │ MONITOR       │          │ WATCHER       │    │
│  │               │          │               │          │               │    │
│  │ CircularBuf   │          │ + Response    │          │ fs.watch      │    │
│  │               │          │   body capture│          │ Multi-file    │    │
│  └───────┬───────┘          └───────┬───────┘          └───────┬───────┘    │
│          │                          │                          │            │
│          └──────────────────────────┼──────────────────────────┘            │
│                                     ▼                                       │
│  ┌─────────────────────────────────────────────────────────────────────┐   │
│  │                    ERROR CORRELATOR                                  │   │
│  │  • Timestamp-based correlation (±2s window)                          │   │
│  │  • Request ID matching                                               │   │
│  │  • Step association                                                  │   │
│  └──────────────────────────────────┬──────────────────────────────────┘   │
│                                     │                                       │
│                                     ▼                                       │
│  ┌─────────────────────────────────────────────────────────────────────┐   │
│  │                    REPORT GENERATOR                                  │   │
│  │  • Per-step screenshots with annotations                             │   │
│  │  • Correlated error summary                                          │   │
│  │  • Fix suggestions via LLM                                           │   │
│  │  • Trend comparison                                                  │   │
│  └─────────────────────────────────────────────────────────────────────┘   │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

## Components

### TC Parser (`tc-parser.ts`)

Parses natural language test cases into structured format.

**Input formats:**
- Natural language: `"Test login: go to /login, enter email, click submit"`
- JSON: `{ "id": "tc-1", "steps": [...] }`
- YAML-like: `name: Test\nsteps:\n  - goto: /login`

**Features:**
- LLM-based parsing with fallback to structured parser
- Self-healing selectors with fallback chains
- Input validation and security checks

### Error Correlator (`error-correlator.ts`)

Correlates errors across console, network, and backend logs.

**Correlation methods:**
1. **Request ID matching** - X-Request-ID in network ↔ backend logs
2. **Timestamp proximity** - ±2 second window
3. **Step association** - Which test step caused which errors

### Fix Suggester (`fix-suggester.ts`)

Generates intelligent fix suggestions using LLM.

**Output:**
- File and line number
- Code diff (unified format)
- Confidence score
- Related files

### Trend Store (`trend-store.ts`)

SQLite-based persistence for QA metrics.

**Schema:**
```sql
CREATE TABLE qa_runs (
  id TEXT PRIMARY KEY,
  timestamp TEXT,
  url TEXT,
  health_score INTEGER,
  test_cases_run INTEGER,
  errors_found INTEGER,
  ...
);
```

### Parallel Executor (`parallel-executor.ts`)

Executes multiple test cases concurrently.

**Features:**
- Semaphore-based concurrency control
- Isolated browser contexts
- Timeout handling
- Crash recovery

## Data Flows

### Happy Path
```
TC INPUT → Parse → Cache → Execute Step → Monitor → No Errors → Screenshot → Next Step → Report
```

### Error Path
```
TC INPUT → Parse → Execute Step → Monitor → Errors Found → Correlate → Suggest Fix → Report
```

## Configuration

```typescript
// .gstack/config.yaml
qa:
  tcMode: true              // Enable testcase-driven mode
  responseCapture: true     // Capture response bodies
  backendLogs: true         // Watch backend log files
  fixSuggestions: true      // Generate fix suggestions
  selfHealing: true         // Enable selector fallbacks
  parallel: false           // Run TCs in parallel (opt-in)
```

## Degradation Levels

| Level | Condition | Features Available |
|-------|-----------|-------------------|
| 0 | Normal | All features |
| 1 | LLM down | Structured parser only, no fix suggestions |
| 2 | Backend logs down | Console + network correlation only |
| 3 | SQLite down | In-memory trends (lost on exit) |
| 4 | Multiple failures | Basic execution + raw error report |

## Security

- **Input validation** - Sanitize selectors, reject script injection
- **Path traversal protection** - Restrict backend log paths
- **PII redaction** - Auto-redact email, phone, SSN, credit card
- **No auto-apply** - User must review all fix suggestions