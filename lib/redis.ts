import { Redis } from "@upstash/redis";

let redisClient: Redis | null = null;

/**
 * Returns a singleton Upstash Redis client for server-side caching.
 * Returns null if UPSTASH_REDIS_REST_URL or UPSTASH_REDIS_REST_TOKEN is missing,
 * allowing callers to fall back gracefully to Firebase.
 */
export function getRedisClient(): Redis | null {
  if (typeof window !== "undefined") {
    throw new Error("getRedisClient() must only be called on the server.");
  }

  if (redisClient) {
    return redisClient;
  }

  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();

  if (!url || !token) {
    return null;
  }

  redisClient = new Redis({ url, token });
  return redisClient;
}
