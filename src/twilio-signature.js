// X-Twilio-Signature check (HMAC-SHA1 of the full URL plus sorted POST params, base64).
// Same algorithm as twilio.validateRequest; kept local so the server has no Twilio SDK dependency.
// See https://www.twilio.com/docs/usage/webhooks/webhooks-security
import { createHmac, timingSafeEqual } from 'node:crypto';

export function computeSignature(authToken, url, params = {}) {
  const data = Object.keys(params)
    .sort()
    .reduce((acc, key) => acc + key + (params[key] ?? ''), url);
  return createHmac('sha1', authToken).update(Buffer.from(data, 'utf8')).digest('base64');
}

export function isValidSignature(authToken, signature, url, params = {}) {
  if (!authToken || !signature) return false;
  const candidates = [url, toggleDefaultPort(url)];
  return candidates.some((u) => safeEqual(computeSignature(authToken, u, params), signature));
}

function safeEqual(a, b) {
  const ba = Buffer.from(a);
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

// Twilio may sign with or without the default port (:443) depending on the request.
function toggleDefaultPort(url) {
  try {
    const u = new URL(url);
    const def = u.protocol === 'https:' || u.protocol === 'wss:' ? '443' : '80';
    if (u.port) return url.replace(`:${u.port}`, '');
    return url.replace(u.host, `${u.hostname}:${def}`);
  } catch {
    return url;
  }
}
