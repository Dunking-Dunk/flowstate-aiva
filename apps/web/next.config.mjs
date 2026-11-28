/** @type {import('next').NextConfig} */
const nextConfig = {
  // Required for the small Docker image (see Dockerfile).
  output: "standalone",
  reactStrictMode: true,
};

export default nextConfig;
