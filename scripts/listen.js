// Answers this computer's own browsers with a simulated site. bin/serve copies this beside demo.js, so it uses nothing else here.
import http from 'node:http';
import { execFile } from 'node:child_process';

/** @param {{ fetch: Function }} site  @param {{ port: number, page?: string, open?: boolean, say: (url: string) => void, busy: string }} o */
export function listen(site, { port, page = '/', open = true, say, busy }) {
  const origin = `http://localhost:${port}`;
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
    const url = origin + page.replace(/^(?!\/)/, '/'); say(url);
    if (open) execFile(process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open', [url], () => {});
  });
  server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? busy : e.message); process.exit(1); });
  return server;
}
