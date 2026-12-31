import { addInstance, getPlatforms } from "../../../lib/server/monitor.ts";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin && new URL(origin).host !== request.headers.get("host")) {
    return Response.json({ error: "Invalid origin." }, { status: 403 });
  }
  try {
    const body = await request.text();
    if (body.length > 20_000) throw new Error("Request too large.");
    const input = JSON.parse(body) as unknown;
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid instance.");
    const { platformId, instance, healthPath = "" } = input as Record<string, unknown>;
    if (typeof platformId !== "string" || typeof instance !== "string" || typeof healthPath !== "string") {
      throw new Error("Provide a platform ID and instance URL.");
    }
    const added = await addInstance(platformId, instance, healthPath);
    if (!added) return Response.json({ error: "Platform not found." }, { status: 404 });
    return Response.json(await getPlatforms());
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Unable to add instance." }, { status: 400 });
  }
}
