import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

const envFileCandidates = [resolve(process.cwd(), ".env"), resolve(process.cwd(), "../../.env")];

for (const envFile of envFileCandidates) {
  if (existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }
}

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]),
  API_PORT: z
    .string()
    .regex(/^\d+$/, "API_PORT must be an integer")
    .transform((value) => Number(value))
    .refine((value) => value >= 1 && value <= 65535, "API_PORT must be between 1 and 65535"),
});

const parsed = envSchema.safeParse({
  NODE_ENV: process.env.NODE_ENV ?? "development",
  API_PORT: process.env.API_PORT ?? "4000",
});

if (!parsed.success) {
  console.error("Invalid environment configuration.");
  console.error(parsed.error.issues);
  process.exit(1);
}

export const env = parsed.data;
