/**
 * Smart Element Matcher - Intelligent element location at runtime.
 *
 * Converts semantic descriptions to actual elements:
 * - "email field" → input with type=email, name=email, or placeholder containing "email"
 * - "login button" → button with text "login" or role=button
 * - "submit form" → form with submit button or button[type=submit]
 *
 * @module element-matcher
 */

import type { Page, Locator } from 'playwright';

// ─── Types ───────────────────────────────────────────────────────────────────

export interface ElementMatch {
  locator: Locator;
  selector: string;
  confidence: number;
  method: string;
}

export interface MatchResult {
  found: boolean;
  matches: ElementMatch[];
  bestMatch: ElementMatch | null;
  debug: string[];
}

// ─── Element Matcher Class ────────────────────────────────────────────────────

export class SmartElementMatcher {
  private page: Page;
  private snapshotCache: Map<string, any[]> = new Map();

  constructor(page: Page) {
    this.page = page;
  }

  /**
   * Find element by semantic description.
   *
   * @param description - Natural language description like "email field", "login button"
   * @param options - Matching options
   */
  async findElement(description: string, options: {
    timeout?: number;
    preferredType?: string;
  } = {}): Promise<MatchResult> {
    const debug: string[] = [];
    const matches: ElementMatch[] = [];
    const timeout = options.timeout || 5000;

    debug.push(`Finding: "${description}"`);

    // Extract role and text separately for better matching
    const parsed = this.parseDescription(description);
    debug.push(`  Parsed: role="${parsed.role}", text="${parsed.text}"`);

    // 1. Try role-based matching with specific text (most accurate)
    if (parsed.role && parsed.text) {
      const roleMatches = await this.tryRoleWithText(parsed.role, parsed.text, timeout, debug);
      matches.push(...roleMatches);
    }

    // 2. Try role-based matching (just role, no text)
    if (parsed.role && matches.length === 0) {
      const roleMatches = await this.matchByRole(description);
      matches.push(...roleMatches);
      if (roleMatches.length > 0) {
        debug.push(`  Role match (no text): ${roleMatches.length} found`);
      }
    }

    // 3. Try text-based matching (direct text search)
    if (matches.length === 0) {
      const textMatches = await this.matchByText(description);
      matches.push(...textMatches);
      if (textMatches.length > 0) {
        debug.push(`  Text match: ${textMatches.length} found`);
      }
    }

    // 4. Try label/placeholder matching
    if (matches.length === 0) {
      const labelMatches = await this.matchByLabel(description);
      matches.push(...labelMatches);
      if (labelMatches.length > 0) {
        debug.push(`  Label match: ${labelMatches.length} found`);
      }
    }

    // 5. Try type/attribute matching
    if (matches.length === 0) {
      const attrMatches = await this.matchByAttributes(description);
      matches.push(...attrMatches);
      if (attrMatches.length > 0) {
        debug.push(`  Attribute match: ${attrMatches.length} found`);
      }
    }

    // 6. Try position-based matching (first, last, etc.)
    const positionMatches = await this.matchByPosition(description, matches);
    matches.push(...positionMatches);

    // Sort by confidence
    matches.sort((a, b) => b.confidence - a.confidence);

    // Deduplicate
    const seen = new Set<string>();
    const unique = matches.filter(m => {
      const key = m.selector;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    debug.push(`  Final: ${unique.length} unique matches`);
    if (unique.length > 0) {
      debug.push(`  Best: ${unique[0].selector} (confidence: ${unique[0].confidence})`);
    }

    return {
      found: unique.length > 0,
      matches: unique,
      bestMatch: unique[0] || null,
      debug,
    };
  }

  /**
   * Parse description into role and text components.
   * E.g., "详情 button" → { role: "button", text: "详情" }
   */
  private parseDescription(description: string): { role: string | null; text: string | null } {
    const lower = description.toLowerCase();

    // Role keywords to detect
    const roleKeywords = ['button', 'link', 'field', 'input', 'textbox', 'checkbox', 'radio', 'combobox', 'select', 'dropdown', 'heading', 'dialog', 'modal', 'menu', 'list'];

    let detectedRole: string | null = null;
    let text = description;

    // Find role keyword and extract text before/around it
    for (const keyword of roleKeywords) {
      const pattern = new RegExp(`\\s+${keyword}\\s*$`, 'i');
      const match = description.match(pattern);
      if (match) {
        detectedRole = keyword;
        // Remove the role keyword to get the text part
        text = description.replace(pattern, '').trim();
        break;
      }
      // Also check if role is at start: "button 详情"
      const startPattern = new RegExp(`^${keyword}\\s+`, 'i');
      const startMatch = description.match(startPattern);
      if (startMatch) {
        detectedRole = keyword;
        text = description.replace(startPattern, '').trim();
        break;
      }
    }

    return { role: detectedRole, text: text || null };
  }

  /**
   * Try role-based matching with specific text, with timeout retry.
   */
  private async tryRoleWithText(role: string, text: string, timeout: number, debug: string[]): Promise<ElementMatch[]> {
    const matches: ElementMatch[] = [];

    // Map common terms to ARIA roles
    const roleMap: Record<string, string> = {
      'button': 'button',
      'link': 'link',
      'field': 'textbox',
      'input': 'textbox',
      'textbox': 'textbox',
      'checkbox': 'checkbox',
      'radio': 'radio',
      'combobox': 'combobox',
      'select': 'combobox',
      'dropdown': 'combobox',
      'heading': 'heading',
      'dialog': 'dialog',
      'modal': 'dialog',
      'menu': 'menu',
      'list': 'list',
    };

    const ariaRole = roleMap[role.toLowerCase()] || role;

    try {
      // Try exact name match first
      const locator = this.page.getByRole(ariaRole as any, { name: text });
      const startTime = Date.now();

      // Poll until timeout
      while (Date.now() - startTime < timeout) {
        const count = await locator.count();
        if (count > 0) {
          matches.push({
            locator: locator.first(),
            selector: `getByRole('${ariaRole}', { name: '${text}' })`,
            confidence: 0.95,
            method: 'role+text',
          });
          debug.push(`  role+text match found: ${count} elements`);
          return matches;
        }
        // Wait a bit before retrying
        await new Promise(r => setTimeout(r, 100));
      }

      debug.push(`  role+text: no match after ${timeout}ms`);

      // Try fuzzy name match (contains text)
      const fuzzyLocator = this.page.getByRole(ariaRole as any, { name: new RegExp(text) });
      const fuzzyCount = await fuzzyLocator.count();
      if (fuzzyCount > 0) {
        matches.push({
          locator: fuzzyLocator.first(),
          selector: `getByRole('${ariaRole}', { name: /${text}/ })`,
          confidence: 0.85,
          method: 'role+fuzzy-text',
        });
        debug.push(`  role+fuzzy-text match: ${fuzzyCount} elements`);
      }
    } catch (err: any) {
      debug.push(`  role+text error: ${err.message}`);
    }

    return matches;
  }

  /**
   * Match elements by ARIA role.
   */
  private async matchByRole(description: string): Promise<ElementMatch[]> {
    const matches: ElementMatch[] = [];
    const lower = description.toLowerCase();

    // Role mappings
    const roleMap: Record<string, { role: string; confidence: number }> = {
      'button': { role: 'button', confidence: 0.9 },
      'link': { role: 'link', confidence: 0.9 },
      'textbox': { role: 'textbox', confidence: 0.85 },
      'input': { role: 'textbox', confidence: 0.8 },
      'field': { role: 'textbox', confidence: 0.75 },
      'checkbox': { role: 'checkbox', confidence: 0.9 },
      'radio': { role: 'radio', confidence: 0.9 },
      'combobox': { role: 'combobox', confidence: 0.9 },
      'select': { role: 'combobox', confidence: 0.85 },
      'dropdown': { role: 'combobox', confidence: 0.8 },
      'heading': { role: 'heading', confidence: 0.85 },
      'list': { role: 'list', confidence: 0.8 },
      'menu': { role: 'menu', confidence: 0.8 },
      'dialog': { role: 'dialog', confidence: 0.85 },
      'modal': { role: 'dialog', confidence: 0.8 },
    };

    for (const [keyword, config] of Object.entries(roleMap)) {
      if (lower.includes(keyword)) {
        const locator = this.page.getByRole(config.role as any);
        const count = await locator.count();
        if (count > 0) {
          // If description has specific text, narrow down
          const textMatch = this.extractText(description);
          if (textMatch) {
            const textLocator = this.page.getByRole(config.role as any, { name: textMatch });
            const textCount = await textLocator.count();
            if (textCount > 0) {
              matches.push({
                locator: textLocator.first(),
                selector: `getByRole('${config.role}', { name: '${textMatch}' })`,
                confidence: config.confidence + 0.1,
                method: 'role+text',
              });
            }
          } else {
            matches.push({
              locator: locator.first(),
              selector: `getByRole('${config.role}')`,
              confidence: config.confidence,
              method: 'role',
            });
          }
        }
      }
    }

    return matches;
  }

  /**
   * Match elements by visible text.
   */
  private async matchByText(description: string): Promise<ElementMatch[]> {
    const matches: ElementMatch[] = [];
    const text = this.extractText(description);

    if (!text) return matches;

    // Try exact text match
    const locator = this.page.getByText(text, { exact: false });
    const count = await locator.count();

    if (count > 0) {
      matches.push({
        locator: locator.first(),
        selector: `getByText('${text}')`,
        confidence: 0.75,
        method: 'text',
      });
    }

    // Try text in specific elements based on context
    if (description.toLowerCase().includes('button')) {
      const btnLocator = this.page.getByRole('button', { name: text });
      const btnCount = await btnLocator.count();
      if (btnCount > 0) {
        matches.push({
          locator: btnLocator.first(),
          selector: `getByRole('button', { name: '${text}' })`,
          confidence: 0.9,
          method: 'button+text',
        });
      }
    }

    if (description.toLowerCase().includes('link')) {
      const linkLocator = this.page.getByRole('link', { name: text });
      const linkCount = await linkLocator.count();
      if (linkCount > 0) {
        matches.push({
          locator: linkLocator.first(),
          selector: `getByRole('link', { name: '${text}' })`,
          confidence: 0.9,
          method: 'link+text',
        });
      }
    }

    return matches;
  }

  /**
   * Match form elements by label, placeholder, or name.
   */
  private async matchByLabel(description: string): Promise<ElementMatch[]> {
    const matches: ElementMatch[] = [];
    const lower = description.toLowerCase();

    // Extract field name
    const fieldPatterns = [
      /(?:the\s+)?(\w+)\s+(?:field|input|textbox|box)/i,
      /(?:enter|fill|type)\s+.*\s+(?:in|into)\s+(?:the\s+)?(\w+)/i,
    ];

    let fieldName: string | null = null;
    for (const pattern of fieldPatterns) {
      const match = description.match(pattern);
      if (match) {
        fieldName = match[1];
        break;
      }
    }

    if (!fieldName) {
      // Try to extract from description directly
      fieldName = this.extractText(description);
    }

    if (fieldName) {
      const name = fieldName.toLowerCase();

      // Try getByLabel
      const labelLocator = this.page.getByLabel(fieldName, { exact: false });
      const labelCount = await labelLocator.count();
      if (labelCount > 0) {
        matches.push({
          locator: labelLocator.first(),
          selector: `getByLabel('${fieldName}')`,
          confidence: 0.85,
          method: 'label',
        });
      }

      // Try getByPlaceholder
      const placeholderLocator = this.page.getByPlaceholder(fieldName, { exact: false });
      const placeholderCount = await placeholderLocator.count();
      if (placeholderCount > 0) {
        matches.push({
          locator: placeholderLocator.first(),
          selector: `getByPlaceholder('${fieldName}')`,
          confidence: 0.8,
          method: 'placeholder',
        });
      }

      // Common field name mappings
      const fieldMap: Record<string, string[]> = {
        'email': ['email', 'e-mail', 'mail'],
        'password': ['password', 'pass', 'pwd'],
        'username': ['username', 'user', 'login', 'account'],
        'name': ['name', 'fullname', 'full_name'],
        'phone': ['phone', 'tel', 'mobile', 'cell'],
        'address': ['address', 'addr', 'street'],
        'search': ['search', 'query', 'q'],
      };

      for (const [key, aliases] of Object.entries(fieldMap)) {
        if (aliases.some(a => name.includes(a))) {
          // Try multiple selectors
          const selectors = [
            `input[name*="${key}"]`,
            `input[placeholder*="${key}" i]`,
            `input[type="${key}"]`,
            `#${key}`,
            `.${key}-input`,
          ];

          for (const sel of selectors) {
            try {
              const loc = this.page.locator(sel);
              const cnt = await loc.count();
              if (cnt > 0) {
                matches.push({
                  locator: loc.first(),
                  selector: sel,
                  confidence: 0.7,
                  method: 'field-mapping',
                });
              }
            } catch {}
          }
        }
      }
    }

    return matches;
  }

  /**
   * Match elements by HTML attributes.
   */
  private async matchByAttributes(description: string): Promise<ElementMatch[]> {
    const matches: ElementMatch[] = [];
    const lower = description.toLowerCase();

    // Type mappings
    const typeMap: Record<string, { selector: string; confidence: number }> = {
      'email': { selector: 'input[type="email"], input[name*="email" i]', confidence: 0.85 },
      'password': { selector: 'input[type="password"]', confidence: 0.9 },
      'submit': { selector: 'button[type="submit"], input[type="submit"]', confidence: 0.85 },
      'search': { selector: 'input[type="search"], input[name*="search" i]', confidence: 0.8 },
      'checkbox': { selector: 'input[type="checkbox"]', confidence: 0.9 },
      'radio': { selector: 'input[type="radio"]', confidence: 0.9 },
    };

    for (const [keyword, config] of Object.entries(typeMap)) {
      if (lower.includes(keyword)) {
        try {
          const locator = this.page.locator(config.selector);
          const count = await locator.count();
          if (count > 0) {
            matches.push({
              locator: locator.first(),
              selector: config.selector,
              confidence: config.confidence,
              method: 'type',
            });
          }
        } catch {}
      }
    }

    return matches;
  }

  /**
   * Match elements by position keywords.
   */
  private async matchByPosition(description: string, existingMatches: ElementMatch[]): Promise<ElementMatch[]> {
    const matches: ElementMatch[] = [];
    const lower = description.toLowerCase();

    if (lower.includes('first') && existingMatches.length > 0) {
      // Return first match with higher confidence
      return existingMatches.map(m => ({
        ...m,
        confidence: m.confidence + 0.05,
      }));
    }

    if (lower.includes('last') && existingMatches.length > 0) {
      const lastLocator = existingMatches[0].locator.last();
      return [{
        ...existingMatches[0],
        locator: lastLocator,
        confidence: existingMatches[0].confidence + 0.05,
      }];
    }

    // Match by index (e.g., "2nd button", "third link")
    const indexMatch = lower.match(/(\d+)(?:st|nd|rd|th)/);
    if (indexMatch && existingMatches.length > 0) {
      const index = parseInt(indexMatch[1]) - 1;
      if (index >= 0) {
        const baseLocator = existingMatches[0].locator;
        const count = await baseLocator.count();
        if (count > index) {
          return [{
            ...existingMatches[0],
            locator: baseLocator.nth(index),
            confidence: existingMatches[0].confidence + 0.05,
          }];
        }
      }
    }

    return matches;
  }

  /**
   * Extract text content from a description.
   */
  private extractText(description: string): string | null {
    // Remove common action words
    const cleaned = description
      .replace(/^(click|press|tap|enter|fill|type|verify|check|wait for)\s+(?:the\s+)?/i, '')
      .replace(/\s+(button|link|field|input|element|checkbox|dropdown)$/i, '')
      .trim();

    // Skip if it's just a generic word
    const generic = ['element', 'item', 'thing', 'component'];
    if (generic.includes(cleaned.toLowerCase())) {
      return null;
    }

    return cleaned.length > 0 ? cleaned : null;
  }

  /**
   * Wait for an element to be visible.
   */
  async waitForElement(description: string, timeout: number = 10000): Promise<Locator | null> {
    const result = await this.findElement(description, { timeout });

    if (result.bestMatch) {
      try {
        await result.bestMatch.locator.waitFor({ state: 'visible', timeout: Math.min(timeout, 5000) });
        return result.bestMatch.locator;
      } catch {
        // Element not visible in time
      }
    }

    return null;
  }

  /**
   * Click an element by description.
   */
  async clickElement(description: string, timeout: number = 10000): Promise<{ success: boolean; selector: string; debug: string[] }> {
    const result = await this.findElement(description);

    if (result.bestMatch) {
      try {
        await result.bestMatch.locator.click({ timeout });
        return {
          success: true,
          selector: result.bestMatch.selector,
          debug: result.debug,
        };
      } catch (err: any) {
        return {
          success: false,
          selector: result.bestMatch.selector,
          debug: [...result.debug, `Click failed: ${err.message}`],
        };
      }
    }

    return {
      success: false,
      selector: '',
      debug: [...result.debug, 'No matching element found'],
    };
  }

  /**
   * Fill an input by description.
   */
  async fillElement(description: string, value: string, timeout: number = 10000): Promise<{ success: boolean; selector: string; debug: string[] }> {
    const result = await this.findElement(description);

    if (result.bestMatch) {
      try {
        await result.bestMatch.locator.fill(value, { timeout });
        return {
          success: true,
          selector: result.bestMatch.selector,
          debug: result.debug,
        };
      } catch (err: any) {
        return {
          success: false,
          selector: result.bestMatch.selector,
          debug: [...result.debug, `Fill failed: ${err.message}`],
        };
      }
    }

    return {
      success: false,
      selector: '',
      debug: [...result.debug, 'No matching element found'],
    };
  }

  /**
   * Verify element state.
   */
  async verifyElement(description: string, assertion: string, timeout: number = 10000): Promise<{ success: boolean; debug: string[] }> {
    const result = await this.findElement(description);
    const debug = result.debug;

    if (!result.bestMatch) {
      return {
        success: false,
        debug: [...debug, 'No matching element found'],
      };
    }

    try {
      const locator = result.bestMatch.locator;
      const state = assertion.toLowerCase();

      if (state === 'visible') {
        await locator.waitFor({ state: 'visible', timeout });
        return { success: true, debug: [...debug, 'Element is visible'] };
      }
      if (state === 'hidden') {
        await locator.waitFor({ state: 'hidden', timeout });
        return { success: true, debug: [...debug, 'Element is hidden'] };
      }
      if (state === 'enabled') {
        await locator.waitFor({ state: 'visible', timeout });
        const enabled = await locator.isEnabled();
        return { success: enabled, debug: [...debug, `Element is ${enabled ? 'enabled' : 'disabled'}`] };
      }
      if (state === 'disabled') {
        await locator.waitFor({ state: 'visible', timeout });
        const disabled = await locator.isDisabled();
        return { success: disabled, debug: [...debug, `Element is ${disabled ? 'disabled' : 'enabled'}`] };
      }
      if (state === 'checked') {
        await locator.waitFor({ state: 'visible', timeout });
        const checked = await locator.isChecked();
        return { success: checked, debug: [...debug, `Element is ${checked ? 'checked' : 'unchecked'}`] };
      }

      return { success: false, debug: [...debug, `Unknown assertion: ${assertion}`] };
    } catch (err: any) {
      return {
        success: false,
        debug: [...debug, `Verification failed: ${err.message}`],
      };
    }
  }
}