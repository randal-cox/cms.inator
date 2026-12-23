#!/usr/bin/env node
// The demo site, with sign-in, gates, and groups, all on this computer:
//   npm run demo            → http://localhost:4330/ (and opens it in your browser)
//   npm run demo -- 8080    → on another port
// No account, key, or network. Only this computer can reach it. People and groups start afresh each time.
import http from 'node:http';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

// CMS_ROOT: bin/serve runs a copy of this from outside the repository, on whichever branch is checked out.
const root = path.resolve(process.env.CMS_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const port = Number(process.argv[2]) || 4330, origin = `http://localhost:${port}`;
const { startDemo } = await import(pathToFileURL(path.join(root, 'demo/start.js')).href);
const site = await startDemo({ origin, drafts: true });

const server = http.createServer(async (req, res) => {
  try {
    const chunks = []; for await (const c of req) chunks.push(c);
    // The address is built from ours, not the Host header, so another name pointed at this computer gets nowhere.
    if (req.headers.host !== `localhost:${port}`) { res.writeHead(421).end(`Use ${origin}/`); return; }
    if (!req.url.startsWith('/')) { res.writeHead(400).end(); return; }
    const response = await site.fetch(new Request(origin + req.url, { method: req.method, headers: Object.entries(req.headers).filter(([, v]) => typeof v === 'string'), body: chunks.length ? Buffer.concat(chunks) : undefined }));
    const headers = Object.fromEntries(response.headers); const set = response.headers.getSetCookie(); if (set.length) headers['set-cookie'] = set;
    res.writeHead(response.status, headers).end(Buffer.from(await response.arrayBuffer()));
  } catch (error) { console.error(error); if (!res.headersSent) res.writeHead(500); res.end(); }
});
server.listen(port, '127.0.0.1', () => {
  const url = origin + (process.env.CMS_PAGE || '/').replace(/^(?!\/)/, '/');
  console.log(`cms.inator demo: ${url}\nServing ${root}. Press Ctrl+C to stop.`);
  if (!process.env.NO_OPEN) execFile(process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open', [url], () => {});
});
server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. Try: npm run demo -- ${port + 1}` : e.message); process.exit(1); });
