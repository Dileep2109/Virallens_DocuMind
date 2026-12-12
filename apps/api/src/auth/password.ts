import { randomBytes } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";

// Defaults are Argon2id, 19 MiB, 2 passes, and parallelism 1.
const argonOptions = {
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

let dummyHash: Promise<string> | undefined;

function placeholderHash(): Promise<string> {
  dummyHash ??= hash(randomBytes(32).toString("base64url"), argonOptions);
  return dummyHash;
}

export async function hashPassword(password: string): Promise<string> {
  return hash(password, argonOptions);
}

export async function verifyPassword(passwordHash: string | undefined, password: string): Promise<boolean> {
  const hashed = passwordHash ?? (await placeholderHash());
  return verify(hashed, password);
}
