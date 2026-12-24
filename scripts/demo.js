#!/usr/bin/env node
// The demo site, with sign-in, gates, and groups, all on this computer:
//   npm run demo            → http://localhost:4330/ (and opens it in your browser)
//   npm run demo -- 8080    → on another port
// No account, key, or network. Only this computer can reach it. People and groups start afresh each time.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { listen } from './listen.js';

// CMS_ROOT: bin/serve runs a copy of this from outside the repository, on whichever branch is checked out.
const root = path.resolve(process.env.CMS_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const port = Number(process.argv[2]) || 4330, origin = `http://localhost:${port}`;
const { startDemo } = await import(pathToFileURL(path.join(root, 'demo/start.js')).href);
const site = await startDemo({ origin, drafts: true });

listen(site, { port, page: process.env.CMS_PAGE || '/', open: !process.env.NO_OPEN, busy: `Port ${port} is in use. Try: ${process.env.CMS_SERVE_COPY ? `PORT=${port + 1} ./bin/serve` : `npm run demo -- ${port + 1}`}`,
  say: url => console.log(`cms.inator demo: ${url}\nIts CMS: ${url}cms/  Sign in as ada@example.org. The code is at ${url}sim/mail\nServing ${root}. Press Ctrl+C to stop.`) });
