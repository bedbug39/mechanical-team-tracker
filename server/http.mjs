import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { WorkspaceError } from "./workspace.mjs";

const PRODUCTION_COOKIE = "__Host-rover_tracker";
const LOCAL_COOKIE = "rover_tracker_local";
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const MAX_BODY = 4 * 1024 * 1024;
const ACTIONS = new Set(["create", "update", "delete", "import"]);

function equal(left, right) {
  const digest = (value) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(left), digest(right));
}

function signature(key, role, expiry) {
  return createHmac("sha256", key).update("rover-tracker-role-session:" + role + ":" + expiry).digest("base64url");
}

function sessionCookie(name, value, maxAge) {
  const secure = name === PRODUCTION_COOKIE ? "; Secure" : "";
  return name + "=" + value + "; Path=/" + secure + "; HttpOnly; SameSite=Strict; Max-Age=" + maxAge;
}

function sessionRole(request, cookieName, keys) {
  const value = request.headers.get("cookie")?.split(/;\s*/).find((item) => item.startsWith(cookieName + "="));
  if (!value) return null;
  const [role, expiry, signed, extra] = value.slice(cookieName.length + 1).split(".");
  if ((role !== "admin" && role !== "member") || !/^\d{10}$/.test(expiry) || !signed || extra !== undefined) return null;
  return Number(expiry) > Math.floor(Date.now() / 1000) && equal(signed, signature(keys[role], role, expiry))
    ? role : null;
}

function requireAdmin(role) {
  if (role !== "admin") throw new WorkspaceError("Admin access is required for this action.", 403);
}

function workspaceResponse(payload, role, local, signInRequired) {
  const access = { role, shared: !local, signInRequired };
  if (role === "admin") return { ...payload, ...access };
  const memberRecord = ({ task, ...record }) => {
    const { notes, ...visibleTask } = task;
    return { ...record, task: visibleTask };
  };
  return {
    ...payload,
    ...access,
    records: payload.records.map(memberRecord),
    record: payload.record ? memberRecord(payload.record) : undefined
  };
}

function json(content, status = 200, headers = {}) {
  const body = JSON.stringify(content);
  const responseHeaders = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store", ...headers };
  const bytes = new TextEncoder().encode(body);
  if (bytes.length < 3_000_000) return new Response(bytes, { status, headers: responseHeaders });
  let offset = 0;
  const stream = new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) controller.close();
      else {
        controller.enqueue(bytes.subarray(offset, offset + 65_536));
        offset += 65_536;
      }
    }
  });
  return new Response(stream, { status, headers: responseHeaders });
}

async function readBody(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get("content-type") || "")) {
    throw new WorkspaceError("Send a JSON request.", 415);
  }
  const origin = request.headers.get("origin");
  if ((origin && origin !== new URL(request.url).origin) || request.headers.get("sec-fetch-site") === "cross-site") {
    throw new WorkspaceError("Open the tracker to make changes.", 403);
  }
  if (Number(request.headers.get("content-length")) > MAX_BODY) throw new WorkspaceError("This import is too large. Upload smaller backups in batches.", 413);
  const text = await request.text();
  if (Buffer.byteLength(text) > MAX_BODY) throw new WorkspaceError("This import is too large. Upload smaller backups in batches.", 413);
  let parsed;
  try { parsed = JSON.parse(text); }
  catch { throw new WorkspaceError("The request contains invalid JSON."); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new WorkspaceError("Send a valid request.");
  return parsed;
}

export function createHandler(service, {
  getKeys = () => ({ admin: process.env.TRACKER_ADMIN_KEY, member: process.env.TRACKER_ACCESS_KEY }),
  local = false
} = {}) {
  const cookieName = local ? LOCAL_COOKIE : PRODUCTION_COOKIE;
  return async function handle(request) {
    try {
      const keys = getKeys();
      const signInRequired = !local || Boolean(keys.admin || keys.member);
      if (signInRequired) {
        const validKey = (key) => typeof key === "string" && key.trim().length >= 16 && key.length <= 512;
        if (!validKey(keys.admin) || !validKey(keys.member) || equal(keys.admin, keys.member)) {
          throw new WorkspaceError("Set different access keys of at least 16 characters in TRACKER_ADMIN_KEY and TRACKER_ACCESS_KEY.", 503);
        }
      }
      const role = signInRequired ? sessionRole(request, cookieName, keys) : "admin";
      if (request.method === "GET") {
        if (!role) throw new WorkspaceError("Enter your access key to continue.", 401);
        if (new URL(request.url).searchParams.has("backup")) {
          requireAdmin(role);
          return json(await service.backup());
        }
        return json(workspaceResponse(await service.query(), role, local, signInRequired));
      }
      if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, { Allow: "GET, POST" });

      const input = await readBody(request);
      if (input.action === "login") {
        if (!signInRequired) return json({ ok: true, role: "admin" });
        if (typeof input.key !== "string" || input.key.length > 512) throw new WorkspaceError("That access key did not match.", 401);
        const isAdmin = equal(input.key, keys.admin);
        const isMember = equal(input.key, keys.member);
        if (!isAdmin && !isMember) throw new WorkspaceError("That access key did not match.", 401);
        const signedRole = isAdmin ? "admin" : "member";
        const expiry = String(Math.floor(Date.now() / 1000) + SESSION_SECONDS);
        const value = signedRole + "." + expiry + "." + signature(keys[signedRole], signedRole, expiry);
        return json({ ok: true, role: signedRole }, 200, { "Set-Cookie": sessionCookie(cookieName, value, SESSION_SECONDS) });
      }
      if (input.action === "logout") return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(cookieName, "", 0) });
      if (!role) throw new WorkspaceError("Sign in to make changes.", 401);
      if (!ACTIONS.has(input.action)) throw new WorkspaceError("Choose a valid action.");
      if (role === "member") {
        if (input.action === "create" && input.values && typeof input.values === "object") {
          delete input.values.status;
          delete input.values.notes;
        } else if (input.action === "update") {
          const patch = input.patch && typeof input.patch === "object" && !Array.isArray(input.patch)
            ? input.patch
            : {};
          input.patch = Object.hasOwn(patch, "assignedTo")
            ? { assignedTo: patch.assignedTo }
            : {};
          if (input.base && typeof input.base === "object" && !Array.isArray(input.base)) {
            input.base = Object.hasOwn(input.base, "assignedTo")
              ? { assignedTo: input.base.assignedTo }
              : {};
          }
        } else {
          requireAdmin(role);
        }
      }
      return json(workspaceResponse(await service.query(input), role, local, signInRequired));
    } catch (error) {
      if (error instanceof WorkspaceError) return json({ error: error.message }, error.status);
      console.error("Tracker workspace request failed", error?.name);
      return json({ error: "Workspace storage is unavailable. Retry when it reconnects." }, 503);
    }
  };
}
