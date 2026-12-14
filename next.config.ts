import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Emit a self-contained server bundle (.next/standalone) for the Docker image.
  output: "standalone",
  env: {
    APP_URL: process.env.APP_URL || 'http://localhost:3000',
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
  },
  // /idag is public but must stay out of search engines (the page also sets robots meta).
  async headers() {
    return [{ source: "/idag", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }] }]
  },
  // Images come from /assets/<id> on the app's own host (Caddy → data-api, which resizes them). The custom loader
  // points next/image straight at /assets/<id>?width=…, never at /_next/image, and no remote host is allowed
  // (C2, konto specs/c2-foodtruck.md, "Bilderna").
  images: {
    loader: "custom",
    loaderFile: "./lib/bild-loader.ts",
  },
};

export default nextConfig;
