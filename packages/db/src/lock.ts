import { randomUUID } from "node:crypto";
import type { Redis } from "ioredis";

const DEFAULT_TTL_MS = 10_000;
const RETRY_DELAY_MS = 50;
const MAX_WAIT_MS = 15_000;

const UNLOCK_SCRIPT = `
  if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
  else
    return 0
  end
`;

export interface Lock {
  release(): Promise<void>;
}

export async function acquireDocumentLock(
  redis: Redis,
  documentId: string,
  ttlMs = DEFAULT_TTL_MS,
): Promise<Lock> {
  const key = `lock:doc:${documentId}`;
  const token = randomUUID();
  const deadline = Date.now() + MAX_WAIT_MS;

  while (Date.now() < deadline) {
    const acquired = await redis.set(key, token, "PX", ttlMs, "NX");
    if (acquired === "OK") {
      return {
        async release() {
          await redis.eval(UNLOCK_SCRIPT, 1, key, token);
        },
      };
    }
    await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
  }
  throw new Error(`Timed out waiting for document lock (${documentId})`);
}

export async function withDocumentLock<T>(
  redis: Redis,
  documentId: string,
  fn: () => Promise<T>,
  ttlMs = DEFAULT_TTL_MS,
): Promise<T> {
  const lock = await acquireDocumentLock(redis, documentId, ttlMs);
  try {
    return await fn();
  } finally {
    await lock.release();
  }
}
