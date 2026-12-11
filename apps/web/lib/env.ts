import { z } from "zod";

const clientEnvSchema = z.object({
  NEXT_PUBLIC_API_BASE_URL: z.url(),
});

const parsed = clientEnvSchema.safeParse({
  NEXT_PUBLIC_API_BASE_URL: process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000",
});

if (!parsed.success) {
  throw new Error(
    "Invalid NEXT_PUBLIC_API_BASE_URL. Set an absolute URL such as http://localhost:4000.",
  );
}

export const clientEnv = {
  apiBaseUrl: parsed.data.NEXT_PUBLIC_API_BASE_URL.replace(/\/+$/, ""),
};
