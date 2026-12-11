import fs from 'node:fs';
import path from 'node:path';
import { BaseStore } from './base-store.mjs';
import { SCHEMA_VERSION } from './schema.mjs';

/** Filesystem/JSON adapter — the default for static projects and CLI use. */
export class JsonStore extends BaseStore {
  constructor(options = {}) {
    super(options);
    this.dir = path.resolve(options.dir || '.');
    this.file = options.file ? path.resolve(options.file) : path.join(this.dir, 'youst-seo.json');
  }

  async _load() {
    if (!fs.existsSync(this.file)) return;
    const raw = fs.readFileSync(this.file, 'utf8');
    if (!raw.trim()) return;
    const data = JSON.parse(raw);
    this.state = {
      schemaVersion: data.schemaVersion || SCHEMA_VERSION,
      site: Object.assign({ id: 'site', name: '', baseUrl: '', defaults: {}, templates: {} }, data.site || {}),
      pages: data.pages || {},
      revisions: data.revisions || [],
      urls: {},
    };
  }

  async _persist() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp-' + process.pid;
    const body = JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
      site: this.state.site,
      pages: this.state.pages,
      revisions: this.state.revisions,
    });
    fs.writeFileSync(tmp, body);
    fs.renameSync(tmp, this.file);   // atomic on the same volume
  }
}

export default JsonStore;
