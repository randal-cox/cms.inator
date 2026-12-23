// Low Water on Cloudflare Workers. docs/going-live.md says how to set it up; ./bin/serve needs none of this.
import { createWorker } from '../src/server/worker.js';
import site from './.cms-inator/site.js';   // from: cms-inator build .cms-inator/public --server .cms-inator/site.js …
import { options, works } from './site/cms/host.js';

export default createWorker({ site, render: options.render, works });
