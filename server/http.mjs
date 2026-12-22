// Serves the built web app and the API over plain Node HTTP.

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { Readable } from "node:stream";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};

export function serve({ handle, root }) {
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host ?? "localhost"}`);
      if (url.pathname.startsWith("/api/")) {
        const hasBody = req.method !== "GET" && req.method !== "HEAD";
        const response = await handle(
          new Request(url, {
            method: req.method,
            headers: { "content-type": req.headers["content-type"] ?? "" },
            ...(hasBody && { body: Readable.toWeb(req), duplex: "half" }),
          }),
          { visitor: visitorOf(req) },
        );
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(await response.text());
        return;
      }
      await sendFile(res, root, url.pathname);
    } catch (error) {
      console.error(error);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
}

/**
 * Who to count requests against. Behind a hosting proxy every socket looks the
 * same, so TRUST_PROXY=1 uses the address the proxy reports instead.
 */
function visitorOf(req) {
  const forwarded = process.env.TRUST_PROXY && req.headers["x-forwarded-for"];
  return forwarded ? String(forwarded).split(",")[0].trim() : req.socket.remoteAddress;
}

async function sendFile(res, root, pathname) {
  const path = normalize(join(root, pathname === "/" ? "index.html" : decodeURIComponent(pathname)));
  const body = path.startsWith(root + sep) ? await readFile(path).catch(() => null) : null;
  if (!body) {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("Not found");
    return;
  }
  res.writeHead(200, {
    "content-type": TYPES[extname(path)] ?? "application/octet-stream",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  });
  res.end(body);
}
