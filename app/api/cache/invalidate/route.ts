import { NextRequest, NextResponse } from "next/server";
import { authenticateDoctorRequest } from "@/lib/security/api-auth";
import { invalidateAvailabilitySettingsCache } from "@/lib/services/availability-service";
import { invalidateBlogsCache } from "@/lib/services/blog-service";

export async function POST(req: NextRequest) {
  try {
    await authenticateDoctorRequest(req);
    const body = await req.json().catch(() => ({}));
    const scope = typeof body?.scope === "string" ? body.scope : "all";
    const slug = typeof body?.slug === "string" ? body.slug : undefined;

    let deletedKeys = 0;

    if (scope === "blogs" || scope === "all") {
      deletedKeys += await invalidateBlogsCache(slug);
    }
    if (scope === "availability" || scope === "all") {
      deletedKeys += await invalidateAvailabilitySettingsCache();
    }

    return NextResponse.json({ success: true, scope, deletedKeys });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Internal server error";
    if (message.startsWith("UNAUTHORIZED:")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (message.startsWith("FORBIDDEN:")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    console.error("Cache invalidation error:", err);
    return NextResponse.json({ error: "Failed to invalidate cache." }, { status: 500 });
  }
}
