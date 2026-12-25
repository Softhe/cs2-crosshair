// Response headers for every page and API route. vercel.json repeats this list for the
// deployed site (tests/vercel.test.ts keeps the two identical); the local Node server and
// `vite preview` (which the browser tests run against) apply it from here.
export const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  // The editor's checkbox and select styling embed small SVGs as data: URLs.
  "img-src 'self' data:",
  "font-src 'self'",
  "media-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export const securityHeaders: Readonly<Record<string, string>> = {
  'Content-Security-Policy': contentSecurityPolicy,
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Strict-Transport-Security': 'max-age=63072000',
};

/**
 * Built files carry a hash of their contents in their name, so a copy never goes out of date.
 * Only for files known to exist. Not in vercel.json: Vercel would send it with 404s too, and new
 * files answer 404 for a few seconds during a deployment, which browsers would then remember.
 */
export const hashedAssetCache = 'public, max-age=31536000, immutable';
