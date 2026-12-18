import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { createHandler } from "./http.mjs";
import { createWorkspaceService } from "./workspace.mjs";

const publicDir = fileURLToPath(new URL("../public/", import.meta.url));
const dataFile = process.env.TRACKER_LOCAL_FILE
  ? resolve(process.env.TRACKER_LOCAL_FILE)
  : fileURLToPath(new URL("../.local-data/workspace.json", import.meta.url));
const PORT = Number(process.env.PORT ?? 4173);
const assets = {
  "/": ["index.html", "text/html; charset=utf-8"], "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"], "/config.js": ["config.js", "text/javascript; charset=utf-8"],
  "/styles.css": ["styles.css", "text/css; charset=utf-8"],
  "/uiu-mars-rover-team.webp": ["uiu-mars-rover-team.webp", "image/webp"]
};

async function read() {
  try {
    const data = JSON.parse(await readFile(dataFile, "utf8"));
    return { data, tag: data.revision };
  } catch (error) {
    if (error.code === "ENOENT") return { data: null, tag: null };
    throw error;
  }
}

let writer = Promise.resolve();
function write(data, tag) {
  const operation = writer.then(async () => {
    if ((await read()).tag !== tag) return false;
    await mkdir(dirname(dataFile), { recursive: true });
    const temp = dataFile + "." + randomUUID() + ".tmp";
    try {
      await writeFile(temp, JSON.stringify(data), { mode: 0o600 });
      await rename(temp, dataFile);
      return true;
    } finally {
      await rm(temp, { force: true });
    }
  });
  writer = operation.catch(() => {});
  return operation;
}

const handler = createHandler(createWorkspaceService({ read, write }), { local: true });

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://" + req.headers.host);
    if (!["127.0.0.1", "localhost"].includes(url.hostname) || url.host !== req.headers.host) {
      res.writeHead(403).end();
      return;
    }
    if (url.pathname === "/api/tracker") {
      const options = { method: req.method, headers: req.headers };
      if (!["GET", "HEAD"].includes(req.method)) Object.assign(options, { body: Readable.toWeb(req), duplex: "half" });
      const response = await handler(new Request(url, options));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) await pipeline(Readable.fromWeb(response.body), res);
      else res.end();
      return;
    }
    const asset = assets[url.pathname];
    if (asset && ["GET", "HEAD"].includes(req.method)) {
      const [file, type] = asset;
      const bytes = await readFile(resolve(publicDir, file));
      res.writeHead(200, { "Content-Type": type, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-cache" });
      res.end(req.method === "HEAD" ? undefined : bytes);
    } else res.writeHead(404).end();
  } catch {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

server.listen(PORT, "127.0.0.1", () => console.log("Tracker running at http://127.0.0.1:" + server.address().port));
