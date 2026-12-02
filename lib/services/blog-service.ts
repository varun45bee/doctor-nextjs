import { getAdminDb } from "@/lib/firebase-admin";
import {
  buildCacheKey,
  cacheDelete,
  cacheGetOrSet,
  cacheInvalidatePrefix,
} from "@/lib/cache";
import type { Blog } from "@/lib/types/blog";

const BLOGS_TTL_SECONDS = 300;

function serializeBlogDoc(id: string, data: FirebaseFirestore.DocumentData): Blog {
  return {
    id,
    ...data,
    createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : data.createdAt,
    updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate().toISOString() : data.updatedAt,
  } as Blog;
}

export async function getCachedPublishedBlogs(): Promise<{
  blogs: Blog[];
  cacheHit: boolean;
}> {
  const key = buildCacheKey("blogs", "published");
  const { data, cacheHit } = await cacheGetOrSet<Blog[]>(
    key,
    BLOGS_TTL_SECONDS,
    async () => {
      const db = getAdminDb();
      const snapshot = await db
        .collection("blogs")
        .where("published", "==", true)
        .orderBy("createdAt", "desc")
        .get();

      return snapshot.docs.map((d) => serializeBlogDoc(d.id, d.data()));
    }
  );

  return { blogs: data, cacheHit };
}

export async function getCachedPublishedBlogBySlug(slug: string): Promise<{
  blog: Blog | null;
  cacheHit: boolean;
}> {
  const cleanSlug = slug.trim();
  if (!cleanSlug) return { blog: null, cacheHit: false };

  const key = buildCacheKey("blogs", "slug", cleanSlug);
  const { data, cacheHit } = await cacheGetOrSet<Blog | null>(
    key,
    BLOGS_TTL_SECONDS,
    async () => {
      const db = getAdminDb();
      const snapshot = await db
        .collection("blogs")
        .where("slug", "==", cleanSlug)
        .where("published", "==", true)
        .limit(1)
        .get();

      if (snapshot.empty) return null;
      const docSnap = snapshot.docs[0];
      return serializeBlogDoc(docSnap.id, docSnap.data());
    }
  );

  return { blog: data, cacheHit };
}

export async function invalidateBlogsCache(slug?: string): Promise<number> {
  if (slug && slug.trim()) {
    return cacheDelete(
      buildCacheKey("blogs", "published"),
      buildCacheKey("blogs", "slug", slug.trim())
    );
  }
  return cacheInvalidatePrefix("blogs:");
}
