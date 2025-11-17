/** @type {import('next').NextConfig} */
const nextConfig = {
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        // имя и порт сервиса backend'а в Kubernetes:
        destination:
          "http://aiops-webui-backend.platform-webui.svc:8000/api/:path*",
      },
    ];
  },
};

export default nextConfig;
