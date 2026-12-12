import { z } from "zod";

const configured = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000").trim();

function resolveApiBaseUrl(value: string): string {
  if (value === "same-origin") {
    return "";
  }
  const parsed = z.url().safeParse(value);
  if (!parsed.success) {
    throw new Error(
      "Invalid NEXT_PUBLIC_API_BASE_URL. Set an absolute URL such as http://localhost:4000, or same-origin.",
    );
  }
  return parsed.data.replace(/\/+$/, "");
}

export const clientEnv = {
  apiBaseUrl: resolveApiBaseUrl(configured),
};
