// Static file server for the standalone page. Browsers refuse ES modules over file://,
// and 30 lines of node:http beats adding a bundler as a dependency.
//
//   node scripts/serve.js [root...]
//
// Several roots are allowed so trees can live outside the repository — which they should,
// since a real corpus is usually confidential. The first root holding a matching file wins.
import { createReadStream, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve } from "node:path";

const roots = (process.argv.length > 2 ? process.argv.slice(2) : ["."]).map((r) => resolve(r));
const port = Number(process.env.PORT ?? 5173);
const types = {
  ".html": "text/html", ".js": "text/javascript", ".json": "application/json",
  ".map": "application/json", ".css": "text/css", ".svg": "image/svg+xml",
  ".png": "image/png", ".pkl": "application/octet-stream",
};

createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url ?? "/", "http://x").pathname);
  const relative = normalize(path === "/" ? "/index.html" : path);

  for (const root of roots) {
    const file = join(root, relative);
    if (!file.startsWith(root)) continue; // path traversal
    try {
      if (statSync(file).isDirectory()) continue;
    } catch {
      continue;
    }
    response.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(response);
    return;
  }

  response.writeHead(404, { "content-type": "text/plain" });
  response.end(`not found in ${roots.length === 1 ? "the root" : `${roots.length} roots`}: ${relative}`);
}).listen(port, () => {
  console.log(`http://localhost:${port}`);
  for (const root of roots) console.log(`  serving ${root}`);
});
