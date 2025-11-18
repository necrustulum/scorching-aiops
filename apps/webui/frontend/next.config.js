// apps/webui/frontend/next.config.js
/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  reactStrictMode: true,
  // Убрал experimental.optimizeCss, чтобы не требовался critters
};

module.exports = nextConfig;
