/** @type {import('next').NextConfig} */
const nextConfig = {
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination:
          "http://aiops-webui-backend.platform-webui.svc:8000/api/:path*",
      },
    ];
  },
};

export default nextConfig;
