import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.js";

export function createDb(connectionString = process.env.DATABASE_URL): PrismaClient {
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  return new PrismaClient({
    // Give up on an unreachable database instead of waiting for ever.
    adapter: new PrismaPg({ connectionString, connectionTimeoutMillis: 10_000 }),
    // Prisma waits only 2s for a transaction to start. On a busy machine that
    // turns a slow moment into a failed upload.
    transactionOptions: { maxWait: 10_000, timeout: 20_000 },
  });
}

/** True if the database answers a query. */
export async function isDatabaseReady(db: PrismaClient): Promise<boolean> {
  try {
    await db.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

export type Db = PrismaClient;
