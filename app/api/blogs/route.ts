import { NextRequest, NextResponse } from "next/server";
import {
  getCachedPublishedBlogBySlug,
  getCachedPublishedBlogs,
} from "@/lib/services/blog-service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const slug = req.nextUrl.searchParams.get("slug");
    if (slug) {
      const { blog, cacheHit } = await getCachedPublishedBlogBySlug(slug);
      if (!blog) {
        return NextResponse.json({ success: false, error: "Blog not found." }, { status: 404 });
      }
      return NextResponse.json(
        { success: true, blog },
        { headers: { "X-Cache": cacheHit ? "HIT" : "MISS" } }
      );
    }

    const { blogs, cacheHit } = await getCachedPublishedBlogs();
    return NextResponse.json(
      { success: true, blogs },
      { headers: { "X-Cache": cacheHit ? "HIT" : "MISS" } }
    );
  } catch (err) {
    console.error("Error in GET /api/blogs:", err);
    return NextResponse.json({ success: false, error: "Failed to load blogs." }, { status: 500 });
  }
}
