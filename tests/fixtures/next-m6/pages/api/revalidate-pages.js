import { reloadSource, metadataSource } from '../../rankmadar.mjs';

/**
 * On-demand revalidation for Pages Router (SSG/ISR) pages: `res.revalidate` regenerates the
 * prerendered page. Authorized by the shared secret and limited to routes this site owns.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'method' }); return; }
  const secret = process.env.RANKMADAR_REVALIDATE_SECRET;
  if (!secret || req.headers['x-rankmadar-secret'] !== secret) { res.status(401).json({ error: 'unauthorized' }); return; }
  const path = String((req.body && req.body.path) || '');
  if (!path.startsWith('/')) { res.status(400).json({ error: 'path required' }); return; }
  const known = await (await metadataSource()).resolve({ url: path });
  if (!known) { res.status(403).json({ error: 'not a website route' }); return; }
  await reloadSource();
  // Manifest keys are stored without the trailing slash: '/about/' would regenerate nothing.
  const target = path.replace(/\/+$/, '') || '/';
  await res.revalidate(target);
  res.json({ revalidated: true, path, target, via: 'pages-router' });
}
