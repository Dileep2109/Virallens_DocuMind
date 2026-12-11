import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const rootEnvPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../.env");

if (existsSync(rootEnvPath)) {
  process.loadEnvFile(rootEnvPath);
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@virallens/shared"],
};

export default nextConfig;
