/** @type {import('next').NextConfig} */
const nextConfig = {
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination:
          "http://webui-backend.platform-webui.svc:8000/api/:path*",
      },
    ];
  },
};

module.exports = nextConfig;
