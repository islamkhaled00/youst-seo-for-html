/**
 * Provisions the disposable acceptance environment before any spec runs:
 * organization + websites + scoped users through the product's API, page records imported from
 * the disposable HTML copies, scores from the dashboard's own bulk-analysis endpoint, and the
 * two servers (dashboard/API on 4491, single-site plugin on 4492).
 *
 * Nothing here is mocked: the specs talk to these servers over HTTP.
 */
import { provision } from './lib/provision.mjs'

export default async function globalSetup() {
  const state = await provision({ verbose: true })
  // A loud failure here is the point: a suite running against half-seeded data would report
  // product failures that are really provisioning failures.
  if (!state.sites.a.id || !state.pages.h1 || !state.pages.noH1) {
    throw new Error('provisioning did not produce the websites/pages the suite needs')
  }
  process.stdout.write('[uif3] acceptance environment ready on ' + state.baseURL + '\n')
}
