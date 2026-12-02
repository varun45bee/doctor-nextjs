import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";

// Load .env if UPSTASH_* not already present in process.env
function loadEnvFileIfPresent() {
  const envPath = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

loadEnvFileIfPresent();

import {
  CACHE_PREFIX,
  buildCacheKey,
  cacheDelete,
  cacheGet,
  cacheGetOrSet,
  cacheInvalidatePrefix,
  cacheSet,
} from "../lib/cache.ts";

test("Redis Cache: buildCacheKey uses project-specific versioned prefix", () => {
  assert.strictEqual(
    buildCacheKey("settings", "availability", "default_doctor"),
    `${CACHE_PREFIX}:settings:availability:default_doctor`
  );
  assert.strictEqual(
    buildCacheKey(":blogs:", ":published:"),
    `${CACHE_PREFIX}:blogs:published`
  );
});

test("Redis Cache: Live hit, miss, expiry, and invalidation (or graceful fallback if unconfigured)", async () => {
  const hasCreds = Boolean(
    process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN
  );
  const testKey = buildCacheKey("test", `suite_${Date.now()}`);

  if (!hasCreds) {
    // Verify graceful fallback without throwing
    const miss = await cacheGet<{ ok: boolean }>(testKey);
    assert.strictEqual(miss, null);
    let fetched = 0;
    const res = await cacheGetOrSet(testKey, 10, async () => {
      fetched += 1;
      return { ok: true };
    });
    assert.deepStrictEqual(res.data, { ok: true });
    assert.strictEqual(res.cacheHit, false);
    assert.strictEqual(fetched, 1);
    return;
  }

  // 1. Miss
  const initialMiss = await cacheGet<{ hello: string }>(testKey);
  assert.strictEqual(initialMiss, null);

  // 2. Set & Hit
  const stored = await cacheSet(testKey, { hello: "world" }, 30);
  assert.strictEqual(stored, true);
  const hit = await cacheGet<{ hello: string }>(testKey);
  assert.deepStrictEqual(hit, { hello: "world" });

  // 3. cacheGetOrSet uses cached value without invoking fetcher
  let fetcherCalls = 0;
  const cachedResult = await cacheGetOrSet(testKey, 30, async () => {
    fetcherCalls += 1;
    return { hello: "fresh" };
  });
  assert.strictEqual(cachedResult.cacheHit, true);
  assert.deepStrictEqual(cachedResult.data, { hello: "world" });
  assert.strictEqual(fetcherCalls, 0);

  // 4. Invalidation via cacheDelete
  const deletedCount = await cacheDelete(testKey);
  assert.strictEqual(deletedCount, 1);
  const afterDelete = await cacheGet<{ hello: string }>(testKey);
  assert.strictEqual(afterDelete, null);

  // 5. Prefix invalidation
  const prefixKey1 = buildCacheKey("test_prefix", "a");
  const prefixKey2 = buildCacheKey("test_prefix", "b");
  await cacheSet(prefixKey1, { n: 1 }, 30);
  await cacheSet(prefixKey2, { n: 2 }, 30);
  const purged = await cacheInvalidatePrefix("test_prefix:");
  assert.ok(purged >= 2);
  assert.strictEqual(await cacheGet(prefixKey1), null);
  assert.strictEqual(await cacheGet(prefixKey2), null);

  // 6. Expiry (TTL = 2s)
  const ttlKey = buildCacheKey("test", `ttl_${Date.now()}`);
  await cacheSet(ttlKey, { ephemeral: true }, 2);
  assert.deepStrictEqual(await cacheGet(ttlKey), { ephemeral: true });
  await new Promise((resolve) => setTimeout(resolve, 2500));
  assert.strictEqual(await cacheGet(ttlKey), null);
});
