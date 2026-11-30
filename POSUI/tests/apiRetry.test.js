import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { shouldRetry, RETRY_DELAYS_MS } from '../src/_api/retryPolicy.js';

describe('API retry policy while the backend wakes up', () => {
  test('retries reads on gateway errors and network failures', () => {
    for (const status of [502, 503, 504]) {
      assert.equal(shouldRetry({ method: 'GET', endpoint: '/api/products', status, attempt: 0 }), true);
    }
    assert.equal(shouldRetry({ method: 'GET', endpoint: '/api/products', networkError: true, attempt: 0 }), true);
  });

  test('retries sign-in, which has no side effects to repeat', () => {
    assert.equal(shouldRetry({ method: 'POST', endpoint: '/api/auth/login', status: 502, attempt: 0 }), true);
  });

  test('never retries writes such as checkout', () => {
    assert.equal(shouldRetry({ method: 'POST', endpoint: '/api/invoices', status: 502, attempt: 0 }), false);
    assert.equal(shouldRetry({ method: 'DELETE', endpoint: '/api/customers/1', status: 503, attempt: 0 }), false);
  });

  test('does not retry real API errors', () => {
    for (const status of [400, 401, 403, 404, 409, 500]) {
      assert.equal(shouldRetry({ method: 'GET', endpoint: '/api/products', status, attempt: 0 }), false);
    }
  });

  test('stops after the last delay', () => {
    assert.equal(shouldRetry({ method: 'GET', endpoint: '/api/x', status: 502, attempt: RETRY_DELAYS_MS.length }), false);
  });
});
