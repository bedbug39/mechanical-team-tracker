import { BlobPreconditionFailedError, get, put } from "@vercel/blob";
import { createWorkspaceService } from "./workspace.mjs";

const environment = process.env.VERCEL_ENV;
const pathname = environment && environment !== "production"
  ? "rover-tracker/test-workspace.json" : "rover-tracker/workspace.json";

async function read() {
  const result = await get(pathname, { access: "private", useCache: false });
  if (!result) return { data: null, tag: null };
  if (!result.blob.etag) throw new Error("Missing workspace ETag");
  return { data: await new Response(result.stream).json(), tag: result.blob.etag };
}

async function write(snapshot, tag) {
  try {
    await put(pathname, JSON.stringify(snapshot), {
      access: "private", addRandomSuffix: false, allowOverwrite: tag !== null,
      ifMatch: tag || undefined, cacheControlMaxAge: 60, contentType: "application/json"
    });
    return true;
  } catch (error) {
    if (error instanceof BlobPreconditionFailedError) return false;
    // A concurrent first request may have initialized the workspace.
    if (tag === null && (await read()).data) return false;
    throw error;
  }
}

export const workspaceService = createWorkspaceService({ read, write });
