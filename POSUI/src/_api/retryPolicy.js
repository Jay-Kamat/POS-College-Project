// The free Render backend sleeps when idle. While it starts up, the Vercel/Render edge answers with
// 502/503/504 (or the connection fails) before the request reaches the API, so these are safe to retry.
export const WAKING_STATUSES = [502, 503, 504];
export const RETRY_DELAYS_MS = [2000, 4000, 8000, 15000, 20000];
export const WAKING_MESSAGE = 'The server is waking up after being idle. Please try again in a minute.';

// Only reads and sign-in are retried: repeating a checkout or other write could apply it twice
export function isRetryableRequest(method, endpoint) {
  const m = (method || 'GET').toUpperCase();
  return m === 'GET' || m === 'HEAD' || endpoint.includes('/api/auth/login');
}

export function shouldRetry({ method, endpoint, status, networkError = false, attempt }) {
  if (attempt >= RETRY_DELAYS_MS.length) return false;
  if (!isRetryableRequest(method, endpoint)) return false;
  return networkError || WAKING_STATUSES.includes(status);
}
