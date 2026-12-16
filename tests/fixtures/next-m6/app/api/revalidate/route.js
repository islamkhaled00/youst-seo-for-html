import { revalidatePath } from 'next/cache';
import { metadataSource, reloadSource } from '../../../rankmadar.mjs';

/**
 * On-demand revalidation, authorized by a shared secret and restricted to paths that belong
 * to the configured website. It reloads the metadata source first, then regenerates the page.
 */
export async function POST(request) {
  const secret = process.env.RANKMADAR_REVALIDATE_SECRET;
  const given = request.headers.get('x-rankmadar-secret') || '';
  if (!secret || given !== secret) {
    return Response.json({ error: 'unauthorized' }, { status: 401 });
  }
  let body = {};
  try { body = await request.json(); } catch {}
  const path = String(body.path || '');
  if (!path.startsWith('/')) return Response.json({ error: 'path required' }, { status: 400 });

  const before = await metadataSource();
  const known = await before.resolve({ url: path });
  if (!known && body.allowUnknown !== true) {
    // Never regenerate a page this website does not own.
    return Response.json({ error: 'not a website route' }, { status: 403 });
  }
  await reloadSource();
  revalidatePath(path.replace(/\/+$/, '') || '/');
  return Response.json({ revalidated: true, path });
}
