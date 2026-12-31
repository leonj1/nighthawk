import { addPlatforms, deleteInstance, deletePlatform, getPlatforms } from "../../lib/server/monitor.ts";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_REQUEST_BYTES = 200_000;

class RequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function readRequestBody(request: Request, maxBytes: number): Promise<string> {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null && Number(contentLength) > maxBytes) {
    throw new RequestError("Request too large.", 413);
  }
  if (!request.body) return "";

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new RequestError("Request too large.", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export async function GET() {
  return Response.json(await getPlatforms(), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin && new URL(origin).host !== request.headers.get("host")) {
    return Response.json({ error: "Invalid origin." }, { status: 403 });
  }
  try {
    const body = await readRequestBody(request, MAX_REQUEST_BYTES);
    const inputs = JSON.parse(body);
    if (!Array.isArray(inputs) || inputs.length > 100) throw new Error("Invalid platforms.");
    return Response.json(await addPlatforms(inputs));
  } catch (error) {
    const status = error instanceof RequestError ? error.status : 400;
    return Response.json({ error: error instanceof Error ? error.message : "Unable to save platforms." }, { status });
  }
}

export async function DELETE(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin && new URL(origin).host !== request.headers.get("host")) {
    return Response.json({ error: "Invalid origin." }, { status: 403 });
  }
  const { searchParams } = new URL(request.url);
  const platformId = searchParams.get("platformId");
  const instanceUrl = searchParams.get("instanceUrl");
  if (!platformId) return Response.json({ error: "Platform ID is required." }, { status: 400 });
  const deleted = instanceUrl === null
    ? await deletePlatform(platformId)
    : await deleteInstance(platformId, instanceUrl);
  if (!deleted) return Response.json({ error: instanceUrl === null ? "Platform not found." : "Instance not found." }, { status: 404 });
  return new Response(null, { status: 204 });
}
