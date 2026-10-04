// The browser talks only to this origin; /api is proxied to the API server, so the httpOnly refresh cookie stays same-origin.
const API = process.env.API_URL ?? 'http://127.0.0.1:4000';
const isProd = process.env.NODE_ENV === 'production';

// Content-Security-Policy: everything from our own origin, nothing framed, no plugins. Next.js needs inline scripts/styles for
// hydration, so 'unsafe-inline' remains for script/style (a nonce-based policy is the next step). Development also needs eval for hot reload.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isProd ? '' : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const securityHeaders = [
  ...(isProd ? [{ key: 'Content-Security-Policy', value: csp }, { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }] : []),
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
];

export default {
  reactStrictMode: true,
  poweredByHeader: false,
  // lets a production build run beside a running dev server without touching its .next folder
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  // the isolated UI-test build uses its own tsconfig, so Next does not add its generated types folder to the project's tsconfig.json
  typescript: { tsconfigPath: process.env.NEXT_TSCONFIG ?? 'tsconfig.json' },
  async headers() {
    return [{ source: '/((?!api/).*)', headers: securityHeaders }]; // API responses carry their own headers (helmet)
  },
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API}/api/:path*` }];
  },
};
