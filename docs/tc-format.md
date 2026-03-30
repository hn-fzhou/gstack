# Test Case Format Guide

## Overview

Test cases can be written in multiple formats. The parser automatically detects the format and converts to structured JSON.

## Formats

### 1. Natural Language (Recommended)

Write test cases in plain English:

```
Test login flow:
1. Go to /login
2. Enter user@example.com in the email field
3. Enter password123 in the password field
4. Click the submit button
5. Verify the dashboard is visible
```

**Advantages:**
- Most intuitive
- Easy to read and maintain
- Supports rich descriptions

**Keywords:**
- `Go to` / `Navigate to` / `Open` - Navigation
- `Enter` / `Fill` / `Type` - Fill inputs
- `Click` / `Press` / `Tap` - Click elements
- `Verify` / `Check` / `Assert` - Verify state
- `Wait for` / `Wait` - Wait for element

### 2. JSON Format

Structured JSON for programmatic generation:

```json
{
  "id": "tc-login",
  "description": "Test login flow",
  "steps": [
    { "action": "goto", "value": "/login", "description": "Navigate to login" },
    { "action": "fill", "selector": "input[name=email]", "value": "user@example.com" },
    { "action": "fill", "selector": "input[name=password]", "value": "password123" },
    { "action": "click", "selector": "button[type=submit]" },
    { "action": "verify", "selector": ".dashboard", "assertion": "visible" }
  ],
  "baseUrl": "https://example.com",
  "auth": { "type": "none" }
}
```

### 3. YAML-like Format

Human-readable structured format:

```yaml
name: Login Test
id: tc-login
tags: auth, login

steps:
  - goto: /login
  - fill:
      selector: input[name=email]
      value: user@example.com
  - click: button[type=submit]
  - verify: .dashboard is visible
```

## Step Actions

| Action | Required Params | Optional Params |
|--------|----------------|-----------------|
| `goto` | `value` (URL) | `description` |
| `fill` | `selector`, `value` | `fallbackSelectors`, `timeout` |
| `click` | `selector` | `fallbackSelectors`, `timeout` |
| `verify` | `selector` | `assertion`, `timeout` |
| `wait` | `selector` | `timeout` |
| `select` | `selector`, `value` | `timeout` |
| `hover` | `selector` | `timeout` |
| `press` | `value` (key) | - |
| `scroll` | `selector` (optional) | - |

## Selectors

### CSS Selectors
```json
{ "selector": "button[type=submit]" }
{ "selector": ".login-form input[name=email]" }
```

### Text-based Selectors
```json
{ "selector": "button:has-text('Submit')" }
{ "selector": "a:has-text('Learn More')" }
```

### Role-based Selectors (Preferred for accessibility)
```json
{ "selector": "button[name='Submit']" }
{ "selector": "textbox[name='Email']" }
```

### Self-Healing Selectors

Provide fallback selectors for resilience:

```json
{
  "action": "click",
  "selector": "button[type=submit]",
  "fallbackSelectors": [
    "button:has-text('Submit')",
    ".submit-btn",
    "#submit-button"
  ]
}
```

## Variables

Use `${variable}` syntax for parameterized tests:

```
Test checkout:
1. Go to /cart
2. Fill ${card_number} in the card field
3. Click checkout
```

Pass variables when running:
```bash
$B tc-run checkout.tc.md --vars card_number=4111111111111111
```

## File Location

Store test cases in `.gstack/testcases/`:

```
.gstack/testcases/
├── login-flow.tc.md
├── checkout-flow.tc.md
└── search-flow.tc.md
```

## Templates

Use pre-built templates for common flows:

```bash
$B tc-templates
# Lists: login-flow, checkout-flow, search-flow, crud-create, form-validation

$B tc-run template:login-flow --vars email=test@example.com password=secret
```

## Best Practices

1. **One test case per file** - Keep focused and maintainable
2. **Use self-healing selectors** - Provide 2-3 fallbacks
3. **Add descriptions** - Document what each step does
4. **Use variables** - Parameterize credentials and test data
5. **Verify outcomes** - End with verification steps
6. **Keep atomic** - Each TC should test one flow