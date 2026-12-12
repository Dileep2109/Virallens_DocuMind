import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "prisma/config";

// Neon stores the direct connection as DATABASE_URL_UNPOOLED in .env.local.
const envFileCandidates = [
  resolve(process.cwd(), ".env.local"),
  resolve(process.cwd(), "../../.env.local"),
  resolve(process.cwd(), ".env"),
  resolve(process.cwd(), "../../.env"),
];

for (const envFile of envFileCandidates) {
  if (existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }
}

const directUrl = process.env.DIRECT_URL || process.env.DATABASE_URL_UNPOOLED;

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: directUrl ? { url: directUrl } : undefined,
});
