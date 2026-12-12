import { neonConfig } from "@neondatabase/serverless";
import { PrismaNeon } from "@prisma/adapter-neon";
import { WebSocket } from "ws";
import { env } from "../config/env.js";
import { PrismaClient } from "../generated/prisma/client.js";

neonConfig.webSocketConstructor = WebSocket;

const globalForPrisma = globalThis as typeof globalThis & {
  prisma?: PrismaClient;
};

function pooledConnectionString(): string {
  const url = new URL(env.DATABASE_URL);
  if (!url.searchParams.has("sslmode")) {
    url.searchParams.set("sslmode", "require");
  }
  return url.toString();
}

export function getPrismaClient(): PrismaClient {
  const existing = globalForPrisma.prisma;
  if (existing) {
    return existing;
  }

  const adapter = new PrismaNeon({ connectionString: pooledConnectionString() });
  const client = new PrismaClient({ adapter });
  globalForPrisma.prisma = client;
  return client;
}

export async function disconnectPrisma(): Promise<void> {
  const client = globalForPrisma.prisma;
  if (!client) {
    return;
  }

  await client.$disconnect();
  globalForPrisma.prisma = undefined;
}
