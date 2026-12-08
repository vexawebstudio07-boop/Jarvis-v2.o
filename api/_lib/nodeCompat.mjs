// Makes every API file work whichever way Vercel calls it:
//  - Web style:  handler(Request)            -> passed straight through
//  - Node style: handler(IncomingMessage, ServerResponse) -> converted to a Request, the Response is written back (streams too)
export function adapt(handler) {
  return async function adapted(req, res) {
    if (res === undefined || typeof req?.headers?.get === "function") return handler(req);
    try {
      const proto = req.headers["x-forwarded-proto"] || "https";
      const host = req.headers["x-forwarded-host"] || req.headers.host || "localhost";
      const url = new URL(req.url || "/", `${proto}://${host}`);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (v === undefined || ["content-length", "connection", "transfer-encoding"].includes(k)) continue;
        headers.set(k, Array.isArray(v) ? v.join(", ") : String(v));
      }
      let body;
      if (!["GET", "HEAD"].includes(req.method)) {
        const chunks = []; let size = 0;
        for await (const c of req) { size += c.length; if (size > 400000) throw Object.assign(new Error("too large"), { code: 413 }); chunks.push(c); }
        body = Buffer.concat(chunks);
      }
      const ac = new AbortController();
      res.on("close", () => { if (!res.writableEnded) ac.abort(); });
      const response = await handler(new Request(url, { method: req.method, headers, body: body && body.length ? body : undefined, signal: ac.signal }));
      res.statusCode = response.status;
      response.headers.forEach((v, k) => res.setHeader(k, v));
      if (!response.body) return res.end();
      const reader = response.body.getReader();
      for (;;) { const { done, value } = await reader.read(); if (done) break; if (!res.write(value)) await new Promise((r) => res.once("drain", r)); }
      res.end();
    } catch (e) {
      if (!res.headersSent) { res.statusCode = e && e.code === 413 ? 413 : 500; res.setHeader("Content-Type", "application/json"); }
      res.end(JSON.stringify({ error: e && e.code === 413 ? "Request body too large." : "Server error." }));
    }
  };
}
