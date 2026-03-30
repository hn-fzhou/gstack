/**
 * Test case templates for common flows.
 *
 * Templates are loaded from:
 * 1. Project: .gstack/testcases/*.tc.md
 * 2. Bundled defaults: qa/templates/tc-*.md
 *
 * @module tc-templates
 */

import * as fs from 'fs';
import * as path from 'path';
import type { TestCase, TestStep } from './types-qa';

// ─── Template Registry ───────────────────────────────────────────────────────

interface TemplateEntry {
  id: string;
  name: string;
  description: string;
  tags: string[];
  tc: TestCase;
}

/**
 * Bundled default templates.
 */
const BUNDLED_TEMPLATES: TemplateEntry[] = [
  {
    id: 'login-flow',
    name: 'Login Flow',
    description: 'Test user login with email and password',
    tags: ['auth', 'login', 'common'],
    tc: {
      id: 'tc-login-flow',
      description: 'Test user login flow',
      steps: [
        {
          action: 'goto',
          value: '/login',
          description: 'Navigate to login page',
        },
        {
          action: 'fill',
          selector: 'input[name="email"]',
          fallbackSelectors: ['input[type="email"]', 'input[placeholder*="email" i]'],
          value: '${email}',
          description: 'Enter email address',
        },
        {
          action: 'fill',
          selector: 'input[name="password"]',
          fallbackSelectors: ['input[type="password"]'],
          value: '${password}',
          description: 'Enter password',
        },
        {
          action: 'click',
          selector: 'button[type="submit"]',
          fallbackSelectors: ['button:has-text("Login")', 'button:has-text("Sign in")', 'input[type="submit"]'],
          description: 'Click login button',
        },
        {
          action: 'verify',
          selector: '.dashboard, .home, [data-testid="dashboard"]',
          assertion: 'visible',
          timeout: 5000,
          description: 'Verify login success - dashboard visible',
        },
      ],
    },
  },
  {
    id: 'checkout-flow',
    name: 'Checkout Flow',
    description: 'Test e-commerce checkout process',
    tags: ['ecommerce', 'checkout', 'payment'],
    tc: {
      id: 'tc-checkout-flow',
      description: 'Test checkout flow',
      steps: [
        {
          action: 'goto',
          value: '/cart',
          description: 'Navigate to cart',
        },
        {
          action: 'click',
          selector: 'button:has-text("Checkout")',
          fallbackSelectors: ['a:has-text("Checkout")', '.checkout-btn', '[data-testid="checkout-btn"]'],
          description: 'Click checkout button',
        },
        {
          action: 'fill',
          selector: 'input[name="cardNumber"]',
          fallbackSelectors: ['input[placeholder*="card" i]', '#card-number'],
          value: '${cardNumber}',
          description: 'Enter card number',
        },
        {
          action: 'fill',
          selector: 'input[name="expiry"]',
          fallbackSelectors: ['input[placeholder*="expiry" i]', '#expiry'],
          value: '${expiry}',
          description: 'Enter expiry date',
        },
        {
          action: 'fill',
          selector: 'input[name="cvv"]',
          fallbackSelectors: ['input[placeholder*="cvv" i]', '#cvv'],
          value: '${cvv}',
          description: 'Enter CVV',
        },
        {
          action: 'click',
          selector: 'button[type="submit"]',
          fallbackSelectors: ['button:has-text("Pay")', 'button:has-text("Complete")', '.pay-btn'],
          description: 'Submit payment',
        },
        {
          action: 'verify',
          selector: '.order-confirmation, .success, [data-testid="order-success"]',
          assertion: 'visible',
          timeout: 10000,
          description: 'Verify order confirmation',
        },
      ],
    },
  },
  {
    id: 'search-flow',
    name: 'Search Flow',
    description: 'Test search functionality',
    tags: ['search', 'common'],
    tc: {
      id: 'tc-search-flow',
      description: 'Test search flow',
      steps: [
        {
          action: 'fill',
          selector: 'input[type="search"]',
          fallbackSelectors: ['input[name="q"]', 'input[placeholder*="search" i]', '.search-input'],
          value: '${searchQuery}',
          description: 'Enter search query',
        },
        {
          action: 'press',
          value: 'Enter',
          description: 'Press enter to search',
        },
        {
          action: 'wait',
          selector: '.search-results, [data-testid="search-results"]',
          timeout: 5000,
          description: 'Wait for results',
        },
        {
          action: 'verify',
          selector: '.search-results',
          assertion: 'contains text',
          description: 'Verify search results visible',
        },
      ],
    },
  },
  {
    id: 'crud-create',
    name: 'CRUD Create',
    description: 'Test creating a new item',
    tags: ['crud', 'create', 'form'],
    tc: {
      id: 'tc-crud-create',
      description: 'Test create item flow',
      steps: [
        {
          action: 'goto',
          value: '${listPath}',
          description: 'Navigate to list page',
        },
        {
          action: 'click',
          selector: 'a:has-text("New"), button:has-text("Add"), button:has-text("Create")',
          fallbackSelectors: ['.add-btn', '.create-btn', '[data-testid="add-btn"]'],
          description: 'Click add/create button',
        },
        {
          action: 'verify',
          selector: 'form, [data-testid="form"]',
          assertion: 'visible',
          description: 'Verify form visible',
        },
        {
          action: 'fill',
          selector: 'input[name="name"]',
          fallbackSelectors: ['input[name="title"]', '#name', '#title'],
          value: '${itemName}',
          description: 'Enter item name',
        },
        {
          action: 'click',
          selector: 'button[type="submit"]',
          fallbackSelectors: ['button:has-text("Save")', 'button:has-text("Create")'],
          description: 'Submit form',
        },
        {
          action: 'verify',
          selector: '.success, .alert-success, [data-testid="success"]',
          assertion: 'visible',
          timeout: 5000,
          description: 'Verify success message',
        },
      ],
    },
  },
  {
    id: 'form-validation',
    name: 'Form Validation',
    description: 'Test form validation errors',
    tags: ['form', 'validation', 'common'],
    tc: {
      id: 'tc-form-validation',
      description: 'Test form validation',
      steps: [
        {
          action: 'goto',
          value: '${formPath}',
          description: 'Navigate to form page',
        },
        {
          action: 'click',
          selector: 'button[type="submit"]',
          description: 'Submit empty form',
        },
        {
          action: 'verify',
          selector: '.error, .alert-error, [data-testid="error"], [aria-invalid="true"]',
          assertion: 'visible',
          description: 'Verify validation errors shown',
        },
        {
          action: 'fill',
          selector: 'input[name="${firstField}"]',
          value: '${firstValue}',
          description: 'Fill first required field',
        },
        {
          action: 'click',
          selector: 'button[type="submit"]',
          description: 'Submit form again',
        },
      ],
    },
  },
];

// ─── Template Loading ────────────────────────────────────────────────────────

/**
 * Load templates from project directory and bundled defaults.
 */
export function loadTemplates(projectDir: string): Map<string, TemplateEntry> {
  const templates = new Map<string, TemplateEntry>();

  // Load bundled templates first
  for (const template of BUNDLED_TEMPLATES) {
    templates.set(template.id, template);
  }

  // Load project templates from .gstack/testcases/
  const projectTcDir = path.join(projectDir, '.gstack', 'testcases');
  if (fs.existsSync(projectTcDir)) {
    const files = fs.readdirSync(projectTcDir).filter(f => f.endsWith('.tc.md'));
    for (const file of files) {
      try {
        const content = fs.readFileSync(path.join(projectTcDir, file), 'utf-8');
        const template = parseTemplateFile(content, file);
        if (template) {
          templates.set(template.id, template);
        }
      } catch (err) {
        console.error(`Failed to load template ${file}:`, err);
      }
    }
  }

  return templates;
}

/**
 * Parse a template file in markdown format.
 *
 * Format:
 * ```markdown
 * # Template Name
 * id: template-id
 * tags: tag1, tag2
 *
 * ## Steps
 * 1. Goto /login
 * 2. Fill input[name="email"] with ${email}
 * 3. Click button[type="submit"]
 * ```
 */
function parseTemplateFile(content: string, filename: string): TemplateEntry | null {
  const lines = content.split('\n');
  let name = '';
  let id = path.basename(filename, '.tc.md');
  let description = '';
  const tags: string[] = [];
  const steps: TestStep[] = [];

  let inSteps = false;
  let stepIndex = 0;

  for (const line of lines) {
    const trimmed = line.trim();

    // Parse header
    if (trimmed.startsWith('# ')) {
      name = trimmed.slice(2);
      continue;
    }

    // Parse metadata
    if (trimmed.startsWith('id:')) {
      id = trimmed.slice(3).trim();
      continue;
    }
    if (trimmed.startsWith('tags:')) {
      tags.push(...trimmed.slice(5).split(',').map(t => t.trim()));
      continue;
    }
    if (trimmed.startsWith('description:')) {
      description = trimmed.slice(12).trim();
      continue;
    }

    // Parse steps section
    if (trimmed === '## Steps') {
      inSteps = true;
      continue;
    }

    if (inSteps && trimmed.match(/^\d+\.\s/)) {
      const stepText = trimmed.replace(/^\d+\.\s*/, '');
      const step = parseStepLine(stepText, stepIndex);
      if (step) {
        steps.push(step);
        stepIndex++;
      }
    }
  }

  if (steps.length === 0) return null;

  return {
    id,
    name: name || id,
    description: description || name || id,
    tags,
    tc: {
      id: `tc-${id}`,
      description: name || id,
      steps,
    },
  };
}

/**
 * Parse a single step line.
 *
 * Formats:
 * - "Goto /path"
 * - "Fill selector with value"
 * - "Click selector"
 * - "Verify selector is visible"
 * - "Wait for selector"
 */
function parseStepLine(line: string, index: number): TestStep | null {
  const gotoMatch = line.match(/^Goto\s+(.+)$/i);
  if (gotoMatch) {
    return { action: 'goto', value: gotoMatch[1], description: line };
  }

  const fillMatch = line.match(/^Fill\s+(.+?)\s+with\s+(.+)$/i);
  if (fillMatch) {
    return {
      action: 'fill',
      selector: fillMatch[1],
      value: fillMatch[2],
      description: line,
    };
  }

  const clickMatch = line.match(/^Click\s+(.+)$/i);
  if (clickMatch) {
    return { action: 'click', selector: clickMatch[1], description: line };
  }

  const verifyMatch = line.match(/^Verify\s+(.+?)\s+(is\s+)?(visible|hidden|enabled|disabled)$/i);
  if (verifyMatch) {
    return {
      action: 'verify',
      selector: verifyMatch[1],
      assertion: verifyMatch[3].toLowerCase(),
      description: line,
    };
  }

  const waitMatch = line.match(/^Wait\s+(?:for\s+)?(.+)$/i);
  if (waitMatch) {
    return { action: 'wait', selector: waitMatch[1], description: line };
  }

  const selectMatch = line.match(/^Select\s+(.+?)\s+(?:in|from)\s+(.+)$/i);
  if (selectMatch) {
    return {
      action: 'select',
      selector: selectMatch[2],
      value: selectMatch[1],
      description: line,
    };
  }

  const pressMatch = line.match(/^Press\s+(.+)$/i);
  if (pressMatch) {
    return { action: 'press', value: pressMatch[1], description: line };
  }

  // Unknown step format - skip
  return null;
}

/**
 * Get a template by ID.
 */
export function getTemplate(id: string, projectDir: string): TestCase | null {
  const templates = loadTemplates(projectDir);
  const entry = templates.get(id);
  return entry?.tc || null;
}

/**
 * List all available templates.
 */
export function listTemplates(projectDir: string): Array<{ id: string; name: string; description: string; tags: string[] }> {
  const templates = loadTemplates(projectDir);
  return Array.from(templates.values()).map(t => ({
    id: t.id,
    name: t.name,
    description: t.description,
    tags: t.tags,
  }));
}

/**
 * Instantiate a template with variable substitution.
 */
export function instantiateTemplate(
  template: TestCase,
  variables: Record<string, string>
): TestCase {
  const substitute = (value: string): string => {
    return value.replace(/\$\{(\w+)\}/g, (_, key) => variables[key] || `\${${key}}`);
  };

  return {
    ...template,
    steps: template.steps.map(step => ({
      ...step,
      value: step.value ? substitute(step.value) : step.value,
      selector: step.selector ? substitute(step.selector) : step.selector,
      description: step.description ? substitute(step.description) : step.description,
    })),
  };
}