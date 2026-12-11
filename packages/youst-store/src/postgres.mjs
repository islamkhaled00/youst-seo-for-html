/**
 * Postgres adapter — interface only.
 *
 * M1 ships it as a documented contract plus the exact DDL, because a real
 * implementation needs a driver and a running server (M2). `openStore()` refuses
 * it loudly instead of pretending to work.
 */
export const DDL = `
CREATE TABLE IF NOT EXISTS youst_meta (
  key   TEXT PRIMARY KEY,
  value JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS youst_pages (
  id            TEXT PRIMARY KEY,
  website_id    TEXT NOT NULL,
  content_type  TEXT NOT NULL DEFAULT 'page',
  url           TEXT NOT NULL,
  slug          TEXT,
  locale        TEXT,
  version       INTEGER NOT NULL DEFAULT 0,
  analysis_stale BOOLEAN NOT NULL DEFAULT FALSE,
  content_hash  TEXT,
  record        JSONB NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  modified_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS youst_pages_url_idx ON youst_pages (url);
CREATE INDEX IF NOT EXISTS youst_pages_site_idx ON youst_pages (website_id);

CREATE TABLE IF NOT EXISTS youst_revisions (
  id          TEXT PRIMARY KEY,
  page_id     TEXT NOT NULL REFERENCES youst_pages(id) ON DELETE CASCADE,
  website_id  TEXT NOT NULL,
  seq         INTEGER NOT NULL,
  op          TEXT NOT NULL,
  actor       TEXT NOT NULL,
  source      TEXT NOT NULL,
  at          TIMESTAMPTZ NOT NULL,
  record      JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS youst_revisions_page_idx ON youst_revisions (page_id, seq);

CREATE TABLE IF NOT EXISTS youst_urls (
  website_id  TEXT NOT NULL,
  url         TEXT NOT NULL,
  page_id     TEXT NOT NULL REFERENCES youst_pages(id) ON DELETE CASCADE,
  is_current  BOOLEAN NOT NULL DEFAULT TRUE,
  PRIMARY KEY (website_id, url)
);

CREATE TABLE IF NOT EXISTS youst_schema_versions (
  version     INTEGER PRIMARY KEY,
  applied_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  note        TEXT
);
`;

export class PostgresStore {
  constructor(options = {}) { this.options = options; }
  async open() {
    const e = new Error('ENOTIMPL: محول Postgres غير منفّذ في M1 — استخدم JSON أو SQLite. الـDDL جاهز في src/postgres.mjs');
    e.code = 'ENOTIMPL';
    throw e;
  }
}

export default PostgresStore;
