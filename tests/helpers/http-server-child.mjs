#!/usr/bin/env node
/** One independent HTTP server process for the WP-D acceptance suite. */
import { startServer } from '../../server/m2.mjs';

const port = Number(process.env.CHILD_PORT || 0);
const srv = await startServer({ env: Object.assign({}, process.env, { RANKMADAR_PORT: String(port) }) });
console.log(JSON.stringify({ url: srv.url, pid: process.pid }));

const stop = async () => {
  try { srv.server.close(); } catch {}
  try { if (srv.identity && srv.identity.close) await srv.identity.close(); } catch {}
  try { if (srv.store && srv.store.close) await srv.store.close(); } catch {}
  try { if (srv.limiter && srv.limiter.close) await srv.limiter.close(); } catch {}
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
