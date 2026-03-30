/**
 * Response Body Capture for Network Requests.
 *
 * Captures network response bodies for analysis:
 * - JSON parsing and error detection in 200 responses
 * - Size-limited capture to prevent memory exhaustion
 * - Memory budget tracking with LRU eviction
 *
 * @module response-capture
 */

import type { NetworkEntry } from './buffers';
import { QA_MEMORY_CONFIG } from './config';

// ─── Types ───────────────────────────────────────────────────────────────────

export interface CapturedResponse {
  requestId: string;
  url: string;
  method: string;
  status: number;
  contentType: string;
  body: string;
  bodySize: number;
  truncated: boolean;
  jsonError?: string;
  timestamp: number;
}

export interface ResponseAnalysis {
  hasErrors: boolean;
  errors: string[];
  warnings: string[];
  schemaChanges?: string[];
}

// ─── Response Capture Buffer ─────────────────────────────────────────────────

class ResponseBuffer {
  private responses: Map<string, CapturedResponse> = new Map();
  private totalSize: number = 0;
  private accessOrder: string[] = []; // For LRU eviction

  /**
   * Add a captured response.
   */
  add(response: CapturedResponse): void {
    // Check if we need to evict
    while (this.totalSize + response.bodySize > QA_MEMORY_CONFIG.responseMaxTotal && this.responses.size > 0) {
      this.evictOldest();
    }

    this.responses.set(response.requestId, response);
    this.accessOrder.push(response.requestId);
    this.totalSize += response.bodySize;
  }

  /**
   * Get a response by request ID.
   */
  get(requestId: string): CapturedResponse | undefined {
    const response = this.responses.get(requestId);
    if (response) {
      // Update access order for LRU
      const idx = this.accessOrder.indexOf(requestId);
      if (idx >= 0) {
        this.accessOrder.splice(idx, 1);
        this.accessOrder.push(requestId);
      }
    }
    return response;
  }

  /**
   * Remove oldest response (LRU eviction).
   */
  private evictOldest(): void {
    const oldestId = this.accessOrder.shift();
    if (oldestId) {
      const oldest = this.responses.get(oldestId);
      if (oldest) {
        this.totalSize -= oldest.bodySize;
        this.responses.delete(oldestId);
      }
    }
  }

  /**
   * Get all captured responses.
   */
  getAll(): CapturedResponse[] {
    return Array.from(this.responses.values());
  }

  /**
   * Clear all responses.
   */
  clear(): void {
    this.responses.clear();
    this.accessOrder = [];
    this.totalSize = 0;
  }

  /**
   * Get current memory usage.
   */
  getMemoryUsage(): { count: number; totalSize: number; maxSize: number } {
    return {
      count: this.responses.size,
      totalSize: this.totalSize,
      maxSize: QA_MEMORY_CONFIG.responseMaxTotal,
    };
  }
}

// ─── Response Capture Functions ───────────────────────────────────────────────

const responseBuffer = new ResponseBuffer();
let requestCounter = 0;

/**
 * Generate a unique request ID.
 */
export function generateRequestId(): string {
  return `req-${Date.now()}-${++requestCounter}`;
}

/**
 * Capture a response body.
 */
export function captureResponse(
  url: string,
  method: string,
  status: number,
  contentType: string,
  body: string,
  truncated: boolean = false
): CapturedResponse {
  const requestId = generateRequestId();

  // Truncate if too large
  let finalBody = body;
  let finalTruncated = truncated;
  if (body.length > QA_MEMORY_CONFIG.responseMaxPerRequest) {
    finalBody = body.substring(0, QA_MEMORY_CONFIG.responseMaxPerRequest);
    finalTruncated = true;
  }

  const response: CapturedResponse = {
    requestId,
    url,
    method,
    status,
    contentType,
    body: finalBody,
    bodySize: finalBody.length,
    truncated: finalTruncated,
    timestamp: Date.now(),
  };

  // Analyze JSON for errors
  if (contentType.includes('application/json') || contentType.includes('text/json')) {
    response.jsonError = detectJsonErrors(finalBody);
  }

  responseBuffer.add(response);
  return response;
}

/**
 * Detect errors in JSON response body.
 *
 * Looks for common error patterns:
 * - { "error": "..." }
 * - { "errors": [...] }
 * - { "success": false, "message": "..." }
 */
function detectJsonErrors(body: string): string | undefined {
  try {
    const json = JSON.parse(body);

    // Common error patterns
    if (json.error) {
      return typeof json.error === 'string' ? json.error : JSON.stringify(json.error);
    }
    if (json.errors && Array.isArray(json.errors) && json.errors.length > 0) {
      return json.errors.map((e: any) => typeof e === 'string' ? e : e.message || JSON.stringify(e)).join('; ');
    }
    if (json.success === false && json.message) {
      return json.message;
    }
    if (json.status === 'error' && json.message) {
      return json.message;
    }
    if (json.code && json.code !== 200 && json.code !== 'OK') {
      return json.message || `Error code: ${json.code}`;
    }

    return undefined;
  } catch {
    // Not valid JSON
    return undefined;
  }
}

/**
 * Analyze a captured response for errors.
 */
export function analyzeResponse(response: CapturedResponse): ResponseAnalysis {
  const analysis: ResponseAnalysis = {
    hasErrors: false,
    errors: [],
    warnings: [],
  };

  // Check HTTP status
  if (response.status >= 500) {
    analysis.errors.push(`HTTP ${response.status}: Server error`);
    analysis.hasErrors = true;
  } else if (response.status >= 400) {
    analysis.errors.push(`HTTP ${response.status}: Client error`);
    analysis.hasErrors = true;
  }

  // Check for JSON errors in body
  if (response.jsonError) {
    analysis.errors.push(response.jsonError);
    analysis.hasErrors = true;
  }

  // Check for truncation
  if (response.truncated) {
    analysis.warnings.push('Response was truncated due to size limit');
  }

  // Check content type mismatches
  if (!response.contentType.includes('json') && response.body.startsWith('{')) {
    analysis.warnings.push('Response looks like JSON but Content-Type is not application/json');
  }

  return analysis;
}

/**
 * Get all captured responses.
 */
export function getCapturedResponses(): CapturedResponse[] {
  return responseBuffer.getAll();
}

/**
 * Get a specific response by request ID.
 */
export function getResponse(requestId: string): CapturedResponse | undefined {
  return responseBuffer.get(requestId);
}

/**
 * Clear all captured responses.
 */
export function clearResponses(): void {
  responseBuffer.clear();
}

/**
 * Get current memory usage.
 */
export function getResponseMemoryUsage(): { count: number; totalSize: number; maxSize: number } {
  return responseBuffer.getMemoryUsage();
}

/**
 * Find responses that match a URL pattern.
 */
export function findResponsesByUrl(pattern: string | RegExp): CapturedResponse[] {
  const all = responseBuffer.getAll();
  if (typeof pattern === 'string') {
    return all.filter(r => r.url.includes(pattern));
  }
  return all.filter(r => pattern.test(r.url));
}

/**
 * Find responses with errors.
 */
export function findResponsesWithErrors(): CapturedResponse[] {
  return responseBuffer.getAll().filter(r => {
    const analysis = analyzeResponse(r);
    return analysis.hasErrors;
  });
}

/**
 * Correlate response with network entry.
 *
 * Matches by URL and approximate timestamp.
 */
export function correlateWithNetworkEntry(
  entry: NetworkEntry,
  windowMs: number = 1000
): CapturedResponse | undefined {
  const all = responseBuffer.getAll();
  return all.find(r => {
    const timeMatch = Math.abs(r.timestamp - entry.timestamp) < windowMs;
    const urlMatch = r.url === entry.url || r.url.endsWith(entry.url);
    return timeMatch && urlMatch;
  });
}