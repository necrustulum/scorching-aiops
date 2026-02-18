/** @type {import('next').NextConfig} */
const nextConfig = {
  // ✅ Standalone для Docker [web:1224][web:1228]
  output: "standalone",

  reactStrictMode: true,

  // ✅ Monorepo support [web:1229]
  // outputFileTracingRoot: "/var/home/alexey/Downloads/refact-agent", // Удалено для корректной сборки в Docker

  // ✅ Исключаем ненужное из Docker образа [web:1225]
  outputFileTracingExcludes: {
    "*": [
      "node_modules/@swc/core-linux-x64-gnu",
      "node_modules/@swc/core-linux-x64-musl",
      "node_modules/esbuild/linux",
      "node_modules/webpack/lib",
      ".git/**",
      "**/*.md",
      "**/README",
      "**/.gitignore",
    ],
  },

  // ✅ НОВОЕ: Включаем только необходимое
  outputFileTracingIncludes: {
    "/api/**": ["./lib/**/*"],
  },

  // Performance optimizations
  poweredByHeader: false,
  compress: true,

  // ✅ vis-network для серверных компонентов
  serverExternalPackages: ["vis-network", "vis-data", "vis-util"],

  // Webpack config
  webpack: (config, { isServer }) => {
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        net: false,
        tls: false,
        canvas: false, // для vis-network
      };
    }
    return config;
  },

  // ✅ НОВОЕ: Image optimization
  images: {
    formats: ["image/avif", "image/webp"],
    deviceSizes: [640, 750, 828, 1080, 1200, 1920],
    imageSizes: [16, 32, 48, 64, 96, 128, 256],
  },

  // Environment variables
  env: {
    NEXT_PUBLIC_API_URL:
      process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000",
  },

  // ✅ Build validation
  typescript: {
    ignoreBuildErrors: false,
  },
  eslint: {
    ignoreDuringBuilds: false,
  },

  // ✅ НОВОЕ: Experimental optimizations (Next.js 15)
  experimental: {
    optimizePackageImports: [
      "lucide-react",
      "recharts",
      "@radix-ui/react-dialog",
      "@radix-ui/react-select",
      "@radix-ui/react-switch",
      "@radix-ui/react-tooltip",
    ],
  },
};

export default nextConfig;
