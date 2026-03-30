/**
 * Unit tests for Response Capture
 */

import { describe, test, expect, beforeEach } from 'bun:test';
import {
  captureResponse,
  getCapturedResponses,
  getResponse,
  clearResponses,
  getResponseMemoryUsage,
  findResponsesByUrl,
  findResponsesWithErrors,
  analyzeResponse,
} from '../src/response-capture';

describe('Response Capture', () => {
  beforeEach(() => {
    clearResponses();
  });

  test('captures a response', () => {
    const response = captureResponse(
      'https://api.example.com/users',
      'GET',
      200,
      'application/json',
      '{"users": []}'
    );

    expect(response.requestId).toBeDefined();
    expect(response.status).toBe(200);
    expect(response.body).toBe('{"users": []}');
  });

  test('detects JSON errors in response body', () => {
    const response = captureResponse(
      'https://api.example.com/error',
      'POST',
      200,
      'application/json',
      '{"error": "Invalid input"}'
    );

    expect(response.jsonError).toBe('Invalid input');
  });

  test('detects errors array in response', () => {
    const response = captureResponse(
      'https://api.example.com/validation',
      'POST',
      200,
      'application/json',
      '{"errors": ["Name is required", "Email is invalid"]}'
    );

    expect(response.jsonError).toContain('Name is required');
    expect(response.jsonError).toContain('Email is invalid');
  });

  test('truncates large responses', () => {
    const largeBody = 'x'.repeat(15 * 1024 * 1024); // 15MB
    const response = captureResponse(
      'https://api.example.com/large',
      'GET',
      200,
      'application/json',
      largeBody
    );

    expect(response.truncated).toBe(true);
    expect(response.bodySize).toBeLessThan(15 * 1024 * 1024);
  });

  test('retrieves captured responses', () => {
    captureResponse('https://api.example.com/1', 'GET', 200, 'application/json', '{}');
    captureResponse('https://api.example.com/2', 'GET', 200, 'application/json', '{}');

    const all = getCapturedResponses();
    expect(all.length).toBe(2);
  });

  test('finds responses by URL', () => {
    captureResponse('https://api.example.com/users', 'GET', 200, 'application/json', '{}');
    captureResponse('https://api.example.com/posts', 'GET', 200, 'application/json', '{}');

    const found = findResponsesByUrl('users');
    expect(found.length).toBe(1);
    expect(found[0].url).toContain('users');
  });

  test('finds responses with errors', () => {
    captureResponse('https://api.example.com/ok', 'GET', 200, 'application/json', '{"data": []}');
    captureResponse('https://api.example.com/error', 'GET', 500, 'application/json', '{"error": "Internal error"}');

    const errors = findResponsesWithErrors();
    expect(errors.length).toBe(1);
    expect(errors[0].status).toBe(500);
  });

  test('analyzes response for errors', () => {
    const response = captureResponse(
      'https://api.example.com/error',
      'GET',
      500,
      'application/json',
      '{"error": "Server error"}'
    );

    const analysis = analyzeResponse(response);
    expect(analysis.hasErrors).toBe(true);
    expect(analysis.errors.length).toBeGreaterThan(0);
  });

  test('tracks memory usage', () => {
    captureResponse('https://api.example.com/1', 'GET', 200, 'application/json', '{"a": "b"}');
    captureResponse('https://api.example.com/2', 'GET', 200, 'application/json', '{"c": "d"}');

    const usage = getResponseMemoryUsage();
    expect(usage.count).toBe(2);
    expect(usage.totalSize).toBeGreaterThan(0);
  });

  test('clears all responses', () => {
    captureResponse('https://api.example.com/1', 'GET', 200, 'application/json', '{}');
    expect(getCapturedResponses().length).toBe(1);

    clearResponses();
    expect(getCapturedResponses().length).toBe(0);
  });
});

describe('analyzeResponse', () => {
  test('detects 4xx errors', () => {
    const response = captureResponse('https://api.example.com/not-found', 'GET', 404, 'text/html', 'Not Found');
    const analysis = analyzeResponse(response);

    expect(analysis.hasErrors).toBe(true);
    expect(analysis.errors.some(e => e.includes('404'))).toBe(true);
  });

  test('detects 5xx errors', () => {
    const response = captureResponse('https://api.example.com/error', 'GET', 500, 'text/html', 'Internal Error');
    const analysis = analyzeResponse(response);

    expect(analysis.hasErrors).toBe(true);
    expect(analysis.errors.some(e => e.includes('500'))).toBe(true);
  });

  test('warns on truncation', () => {
    const response = captureResponse('https://api.example.com/large', 'GET', 200, 'application/json', 'large', true);
    const analysis = analyzeResponse(response);

    expect(analysis.warnings.some(w => w.includes('truncated'))).toBe(true);
  });
});