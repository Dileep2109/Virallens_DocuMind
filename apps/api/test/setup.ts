import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

function readEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) {
    return {};
  }

  const values: Record<string, string> = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match) {
      continue;
    }
    const key = match[1];
    if (!key) {
      continue;
    }
    let value = match[2]?.trim() ?? "";
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
}

function hostOf(value: string | undefined): string | null {
  if (!value) {
    return null;
  }
  try {
    return new URL(value).host;
  } catch {
    return null;
  }
}

function sanitize(text: string): string {
  return text.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted-connection-string]");
}

const development = readEnvFile(resolve(root, ".env.local"));
const testEnv = readEnvFile(resolve(root, ".env.test.local"));
const testDatabaseUrl = testEnv.DATABASE_URL;
const testDirectUrl = testEnv.DIRECT_URL || testEnv.DATABASE_URL_UNPOOLED;

if (!testDatabaseUrl || !testDirectUrl) {
  throw new Error(
    "Test database configuration is missing. Add DATABASE_URL and DIRECT_URL to .env.test.local for an isolated database. Refusing to use the development database.",
  );
}

const developmentHost = hostOf(development.DATABASE_URL);
const testHost = hostOf(testDatabaseUrl);
if (!testHost || (developmentHost !== null && testHost === developmentHost)) {
  throw new Error("Refusing to run tests against the development database.");
}

process.env.NODE_ENV = "test";
process.env.API_PORT = "4000";
process.env.WEB_ORIGIN = "http://localhost:3000";
process.env.MAX_UPLOAD_BYTES = "1024";
process.env.EMBEDDING_PROVIDER = "deterministic";
process.env.CHAT_PROVIDER = "deterministic";
process.env.DATABASE_URL = testDatabaseUrl;
process.env.DIRECT_URL = testDirectUrl;
process.env.DATABASE_URL_UNPOOLED = testDirectUrl;

try {
  execSync("pnpm exec prisma migrate deploy", {
    cwd: resolve(root, "apps/api"),
    env: process.env,
    stdio: "pipe",
    encoding: "utf8",
  });
} catch (error) {
  const message = error instanceof Error ? sanitize(error.message) : "Migration failed.";
  throw new Error(message);
}
