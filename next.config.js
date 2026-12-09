/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    // native module (SQLite) at firebase-admin: huwag i-bundle ng Next
    serverComponentsExternalPackages: ['better-sqlite3', 'firebase-admin'],
  },
  async rewrites() {
    return [
      { source: '/', destination: '/landing.html' },
    ];
  },
};

module.exports = nextConfig;
