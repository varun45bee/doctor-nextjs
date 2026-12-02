import { getRedisClient } from "./redis.ts";

export const CACHE_PREFIX = "pratima:v1";
export const DEFAULT_CACHE_TTL_SECONDS = 300; // 5 minutes

export function buildCacheKey(...segments: string[]): string {
  const cleaned = segments
    .map((s) => s.trim().replace(/^:+|:+$/g, ""))
    .filter(Boolean);
  return `${CACHE_PREFIX}:${cleaned.join(":")}`;
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  const redis = getRedisClient();
  if (!redis) return null;

  try {
    const value = await redis.get<T>(key);
    return value ?? null;
  } catch (err) {
    console.warn(`[Redis] cacheGet failed for key "${key}":`, err);
    return null;
  }
}

export async function cacheSet<T>(
  key: string,
  value: T,
  ttlSeconds: number = DEFAULT_CACHE_TTL_SECONDS
): Promise<boolean> {
  const redis = getRedisClient();
  if (!redis) return false;

  try {
    if (ttlSeconds > 0) {
      await redis.set(key, value, { ex: ttlSeconds });
    } else {
      await redis.set(key, value);
    }
    return true;
  } catch (err) {
    console.warn(`[Redis] cacheSet failed for key "${key}":`, err);
    return false;
  }
}

export async function cacheDelete(...keys: string[]): Promise<number> {
  const redis = getRedisClient();
  const validKeys = keys.filter((k) => Boolean(k && k.trim()));
  if (!redis || validKeys.length === 0) return 0;

  try {
    return await redis.del(...validKeys);
  } catch (err) {
    console.warn("[Redis] cacheDelete failed:", err);
    return 0;
  }
}

export async function cacheInvalidatePrefix(prefix: string): Promise<number> {
  const redis = getRedisClient();
  if (!redis) return 0;

  const pattern = prefix.startsWith(CACHE_PREFIX)
    ? `${prefix}*`
    : `${CACHE_PREFIX}:${prefix}*`;

  try {
    let cursor = "0";
    let deleted = 0;

    do {
      const [nextCursor, keys] = await redis.scan(cursor, {
        match: pattern,
        count: 100,
      });
      cursor = String(nextCursor);
      if (Array.isArray(keys) && keys.length > 0) {
        deleted += await redis.del(...keys);
      }
    } while (cursor !== "0");

    return deleted;
  } catch (err) {
    console.warn(`[Redis] cacheInvalidatePrefix failed for "${pattern}":`, err);
    return 0;
  }
}

export async function cacheGetOrSet<T>(
  key: string,
  ttlSeconds: number,
  fetcher: () => Promise<T>
): Promise<{ data: T; cacheHit: boolean }> {
  const cached = await cacheGet<T>(key);
  if (cached !== null) {
    return { data: cached, cacheHit: true };
  }

  const fresh = await fetcher();
  await cacheSet(key, fresh, ttlSeconds);
  return { data: fresh, cacheHit: false };
}
