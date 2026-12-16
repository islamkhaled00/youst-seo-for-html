import fs from 'node:fs';
import path from 'node:path';
import { BaseStore } from './base-store.mjs';
import { SCHEMA_VERSION } from './schema.mjs';
import { STORE_JSON, STORE_JSON_LEGACY } from '@rankmadar/brand';

/** Filesystem/JSON adapter — the default for static projects and CLI use. */
export class JsonStore extends BaseStore {
  constructor(options = {}) {
    super(options);
    this.dir = path.resolve(options.dir || '.');
    // Write the canonical name. Read the legacy name when the canonical file is not there yet, so
    // an install created before the rename opens unchanged and is re-saved under the new name.
    this.file = options.file ? path.resolve(options.file) : path.join(this.dir, STORE_JSON);
    this.legacyFile = options.file ? null : path.join(this.dir, STORE_JSON_LEGACY);
  }

  /** The file this store reads: canonical first, then the pre-rename name. */
  readFile() {
    if (fs.existsSync(this.file)) return this.file;
    if (this.legacyFile && fs.existsSync(this.legacyFile)) return this.legacyFile;
    return this.file;
  }

  async _load() {
    const source = this.readFile();
    if (!fs.existsSync(source)) return;
    const raw = fs.readFileSync(source, 'utf8');
    if (!raw.trim()) return;
    const data = JSON.parse(raw);
    this.state = {
      schemaVersion: data.schemaVersion || SCHEMA_VERSION,
      site: Object.assign({ id: 'site', name: '', baseUrl: '', defaults: {}, templates: {} }, data.site || {}),
      sites: data.sites || {},          // per-website settings; `site` stays the single-site default
      websites: data.websites || {},    // the website registry (ids a scan may write pages under)
      pages: data.pages || {},
      revisions: data.revisions || [],
      urls: {},
    };
  }

  /** Liveness of the store: the file must exist and be readable/writable. */
  async health() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.accessSync(path.dirname(this.file), fs.constants.W_OK);
      const pages = Object.keys(this.state.pages || {}).length;
      return { ok: true, kind: 'json', pages };
    } catch (e) {
      return { ok: false, kind: 'json', error: e.code || e.message };
    }
  }

  async _persist() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp-' + process.pid;
    const body = JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
      site: this.state.site,
      sites: this.state.sites || {},
      websites: this.state.websites || {},
      pages: this.state.pages,
      revisions: this.state.revisions,
    });
    fs.writeFileSync(tmp, body);
    fs.renameSync(tmp, this.file);   // atomic on the same volume
  }
}

export default JsonStore;
