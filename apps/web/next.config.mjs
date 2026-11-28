import process from "node:process";
import { fileURLToPath, URL } from "node:url";

// Standalone output is for the Docker image only: it needs symlinks, which fail on Windows.
const standalone = process.env.NEXT_OUTPUT === "standalone";
// Read at build time. The Dockerfile points it at the api service.
const apiUrl = process.env.API_URL ?? "http://localhost:3001";

/** @type {import("next").NextConfig} */
const nextConfig = {
  output: standalone ? "standalone" : undefined,
  outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
  experimental: {
    // The proxy truncates request bodies at 10 MB by default, which breaks uploads near
    // our 10 MB file limit. Allow more here, so the API can enforce the limit itself.
    proxyClientMaxBodySize: "25mb",
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiUrl}/:path*` }];
  },
};

export default nextConfig;
