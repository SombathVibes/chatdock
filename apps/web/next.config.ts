import type { NextConfig } from 'next';

const api = process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:3001';

const nextConfig: NextConfig = {
  // The dev badge overlaps the sidebar's live indicator.
  devIndicators: false,
  // Socket.IO requests end in a slash; don't redirect them.
  skipTrailingSlashRedirect: true,
  experimental: {
    // Photos, videos and files are forwarded to the API (Telegram bot limit is 50 MB),
    // and big uploads to Telegram can take longer than the default 30 s.
    proxyClientMaxBodySize: '55mb',
    proxyTimeout: 120_000,
  },
  // The browser talks only to the web app. API calls and live updates are forwarded,
  // so the login cookie stays on one origin and CORS isn't needed.
  async rewrites() {
    return [
      { source: '/api/:path*', destination: `${api}/api/:path*` },
      // Socket.IO listens on '/socket.io/' (with the slash); keep it exact.
      { source: '/socket.io/', destination: `${api}/socket.io/` },
      { source: '/socket.io/:path*', destination: `${api}/socket.io/:path*` },
    ];
  },
};

export default nextConfig;
