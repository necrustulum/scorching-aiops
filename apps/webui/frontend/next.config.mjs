/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  reactStrictMode: true,

  // ✅ Правильный ключ для Next.js 15 [web:573]
  outputFileTracingRoot: "/var/home/alexey/Downloads/refact-agent",

  experimental: {
    // ✅ Используем outputFileTracingExcludes вместо outputFileTracingIgnores [web:577]
    outputFileTracingExcludes: {
      "*": [
        "node_modules/@swc/core-linux-x64-gnu",
        "node_modules/@swc/core-linux-x64-musl",
        "node_modules/esbuild/linux",
        "node_modules/webpack/lib",
        ".git/**",
      ],
    },
  },

  // Webpack config для vis-network
  webpack: (config, { isServer }) => {
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        net: false,
        tls: false,
      };
    }
    return config;
  },
};

export default nextConfig;
