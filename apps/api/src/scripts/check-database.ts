import { disconnectPrisma, getPrismaClient } from "../db/client.js";

const prisma = getPrismaClient();

try {
  await prisma.$queryRaw`SELECT 1`;
  console.log("Database connectivity check succeeded.");
} catch {
  console.error("Database connectivity check failed.");
  process.exitCode = 1;
} finally {
  await disconnectPrisma();
}
