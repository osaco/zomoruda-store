const supabaseHost = process.env.NEXT_PUBLIC_SUPABASE_URL
  ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname
  : "invalid.supabase.co";

const mediaOrigin = process.env.NEXT_PUBLIC_CATALOG_MEDIA_ORIGIN;
if (mediaOrigin && (new URL(mediaOrigin).protocol !== "https:" || new URL(mediaOrigin).origin !== mediaOrigin)) {
  throw new Error("NEXT_PUBLIC_CATALOG_MEDIA_ORIGIN must be an HTTPS origin with no trailing slash");
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    agentUpgrade: "security",
  },
  reactStrictMode: true,
  images: {
    // Catalog uploads are already compressed. Workers serve them directly.
    unoptimized: process.env.NEXT_PRIVATE_STANDALONE === "true",
    formats: ["image/avif", "image/webp"],
    remotePatterns: [
      ...(mediaOrigin ? [{ protocol: "https", hostname: new URL(mediaOrigin).hostname, pathname: "/catalog/**" }, { protocol: "https", hostname: new URL(mediaOrigin).hostname, pathname: "/legacy/**" }] : []),
      { protocol: "https", hostname: supabaseHost, pathname: "/storage/v1/object/public/**" },
      // Demo data intentionally uses this image host until the merchant uploads
      // store photography. Keeping it explicit avoids accepting arbitrary URLs.
      { protocol: "https", hostname: "placehold.co", pathname: "/**" },
    ],
  },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
      ],
    }];
  },
};

export default nextConfig;
