// Stand-in for node:sqlite on Cloudflare (wrangler.jsonc aliases it): the DatabaseSync calls server.js makes,
// run on the Durable Object's built-in SQLite, which is synchronous too.
let storage = null;
export const useStorage = (s) => { storage = s; };

// Durable Object SQL binds only `?`, so :name / @name / $name become `?` in order of appearance.
export function compile(sql) {
  const names = [];
  let out = '';
  for (let i = 0; i < sql.length;) {
    const c = sql[i];
    if (c === "'" || c === '"') { // copy string literals untouched; a doubled quote just starts the next literal
      const end = sql.indexOf(c, i + 1);
      const stop = end < 0 ? sql.length : end + 1;
      out += sql.slice(i, stop); i = stop;
    } else if ((c === ':' || c === '@' || c === '$') && /[A-Za-z_]/.test(sql[i + 1] || '')) {
      const name = /^[A-Za-z_]\w*/.exec(sql.slice(i + 1))[0];
      names.push(name); out += '?'; i += name.length + 1;
    } else {
      if (c === '?') names.push(null);
      out += c; i++;
    }
  }
  return { sql: out, names };
}

const toSql = (v) => (v instanceof Uint8Array ? v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)
  : v === undefined ? null : typeof v === 'boolean' ? Number(v) : v);
const fromSql = (row) => {
  for (const k in row) if (row[k] instanceof ArrayBuffer) row[k] = Buffer.from(row[k]); // node:sqlite returns bytes, not ArrayBuffer
  return row;
};

class StatementSync {
  constructor(sql) { this.c = compile(sql); }
  bind(args) {
    const named = args[0] && typeof args[0] === 'object' && !(args[0] instanceof Uint8Array) ? args[0] : null;
    let pos = named ? 1 : 0;
    return this.c.names.map((n) => toSql(n === null ? args[pos++] : named?.[n]));
  }
  all(...args) { return storage.sql.exec(this.c.sql, ...this.bind(args)).toArray().map(fromSql); }
  get(...args) { return this.all(...args)[0]; }
  run(...args) {
    storage.sql.exec(this.c.sql, ...this.bind(args)).toArray();
    const r = storage.sql.exec('SELECT changes() AS changes, last_insert_rowid() AS id').one();
    return { changes: r.changes, lastInsertRowid: r.id };
  }
}

export class DatabaseSync {
  constructor() { if (!storage) throw new Error('Call useStorage(ctx.storage) before opening the database.'); }
  // Durable Objects keep their own journal and always enforce foreign keys, and refuse these pragmas.
  exec(sql) { storage.sql.exec(sql.replace(/PRAGMA\s+(journal_mode|foreign_keys)\s*=\s*\w+\s*;/gi, '')); }
  prepare(sql) { return new StatementSync(sql); }
}
