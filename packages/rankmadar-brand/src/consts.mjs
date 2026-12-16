/**
 * The two names, in one place. No other module spells a legacy identifier by hand.
 */
export const BRAND = 'rankmadar';
export const LEGACY = 'youst';

/** Environment-variable prefix: canonical, and the deprecated one we still read. */
export const ENV_PREFIX = 'RANKMADAR_';
export const ENV_PREFIX_LEGACY = 'YOUST_';

/** Session cookie: canonical, and the one an existing browser still holds. */
export const SESSION_COOKIE = 'rm_sid';
export const SESSION_COOKIE_LEGACY = 'yse_sid';

/** Write-auth headers used by the single-site plugin server. */
export const HEADER_TOKEN = 'x-rankmadar-token';
export const HEADER_TOKEN_LEGACY = 'x-youst-token';
export const HEADER_SECRET = 'x-rankmadar-secret';
export const HEADER_SECRET_LEGACY = 'x-youst-secret';

/** Storage file names and the data directory. */
export const STORE_JSON = 'rankmadar-seo.json';
export const STORE_JSON_LEGACY = 'youst-seo.json';
export const STORE_SQLITE = 'rankmadar-seo.db';
export const STORE_SQLITE_LEGACY = 'youst-seo.db';
export const IDENTITY_JSON = 'rankmadar-identity.json';
export const IDENTITY_JSON_LEGACY = 'youst-identity.json';
export const DATA_DIR = 'rankmadar-data';
export const DATA_DIR_LEGACY = 'youst-data';
export const INSTALL_DIR = '.rankmadar';
export const INSTALL_DIR_LEGACY = '.youst';

/** The HTTP route namespace the plugin server answers under. Both are mounted. */
export const ROUTE_PREFIX = '__rankmadar';
export const ROUTE_PREFIX_LEGACY = '__youst';

/** The wasm artifact the keyphrase engine ships. */
export const WASM_ARTIFACT = 'rankmadar_keyphrase_distribution.wasm';
export const WASM_ARTIFACT_LEGACY = 'youst_keyphrase_distribution.wasm';
