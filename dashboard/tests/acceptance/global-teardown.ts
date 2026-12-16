import { teardown } from './lib/provision.mjs'

/** Stops the dashboard/API server and the single-site plugin server this run started. */
export default async function globalTeardown() {
  await teardown()
  process.stdout.write('[uif3] servers stopped\n')
}
