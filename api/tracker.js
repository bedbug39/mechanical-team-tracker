import { createHandler } from "../server/http.mjs";
import { workspaceService } from "../server/blob.mjs";

const handler = createHandler(workspaceService);
export const GET = handler;
export const POST = handler;
