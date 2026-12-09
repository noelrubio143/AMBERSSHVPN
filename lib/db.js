// lib/db.js  -  SQLite na kapalit ng Firestore (pareho ang API na ginagamit ng lahat ng routes).
//
// Isang file lang ang database:  $DB_PATH  (default: /opt/ambersshvpn/data/amber.db)
// Hugis: isang table "docs" (collection, id, data JSON). Kapareho ng Firestore: collection/doc/field.
// Sinusuportahan lang nito ang mga tawag na ginagamit ng backend na ito (get/set/create/update/delete,
// where/orderBy/limit/startAfter, batch, getAll, runTransaction, FieldValue.delete).
import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const DB_PATH = process.env.DB_PATH || path.join(process.cwd(), 'data', 'amber.db');

function open() {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const sql = new Database(DB_PATH);
  sql.pragma('journal_mode = WAL');
  sql.pragma('synchronous = NORMAL');
  sql.pragma('busy_timeout = 5000');
  sql.exec(`
    CREATE TABLE IF NOT EXISTS docs (
      collection TEXT NOT NULL,
      id         TEXT NOT NULL,
      data       TEXT NOT NULL,
      PRIMARY KEY (collection, id)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS ix_pay_user   ON docs(json_extract(data,'$.userId'))  WHERE collection='payments';
    CREATE INDEX IF NOT EXISTS ix_pay_status ON docs(json_extract(data,'$.status'))  WHERE collection='payments';
    CREATE INDEX IF NOT EXISTS ix_ord_user   ON docs(json_extract(data,'$.userId'))  WHERE collection='orders';
    CREATE INDEX IF NOT EXISTS ix_usr_exp    ON docs(json_extract(data,'$.subscriptionExpiry')) WHERE collection='users';
    CREATE INDEX IF NOT EXISTS ix_grant_exp  ON docs(json_extract(data,'$.newExpiry')) WHERE collection='manual_grants';
    CREATE INDEX IF NOT EXISTS ix_rl_exp     ON docs(json_extract(data,'$.exp')) WHERE collection='rateLimits';
  `);
  return sql;
}

// Isang connection lang kahit maraming route bundle ang Next.js.
const g = globalThis;
export const sql = g.__amberSql || (g.__amberSql = open());

// ---------- Firestore-like helpers ----------
const DELETE = Symbol('fieldValue.delete');
export const FieldValue = { delete: () => DELETE };
export const FieldPath = { documentId: () => '__name__' };

const isPlain = (v) => v && typeof v === 'object' && !Array.isArray(v);
const clean = (obj) => {
  const o = {};
  for (const [k, v] of Object.entries(obj || {})) if (v !== undefined && v !== DELETE) o[k] = v;
  return o;
};
function applyMerge(base, patch) {
  const out = { ...base };
  for (const [k, v] of Object.entries(patch || {})) {
    if (v === DELETE) delete out[k];
    else if (v !== undefined) out[k] = v;
  }
  return out;
}
function dbError(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

const S = {
  get: sql.prepare('SELECT data FROM docs WHERE collection=? AND id=?'),
  put: sql.prepare('INSERT INTO docs(collection,id,data) VALUES(?,?,?) ON CONFLICT(collection,id) DO UPDATE SET data=excluded.data'),
  ins: sql.prepare('INSERT INTO docs(collection,id,data) VALUES(?,?,?)'),
  del: sql.prepare('DELETE FROM docs WHERE collection=? AND id=?'),
};

class DocSnap {
  constructor(ref, data) {
    this.ref = ref;
    this.id = ref.id;
    this._d = data;
    this.exists = data !== null;
  }
  data() { return this._d === null ? undefined : { ...this._d }; }
}

class DocRef {
  constructor(col, id) { this.collection = col; this.id = id; }
  _read() {
    const row = S.get.get(this.collection, this.id);
    return row ? JSON.parse(row.data) : null;
  }
  async get() { return new DocSnap(this, this._read()); }
  _set(data, opts) {
    const base = opts && opts.merge ? this._read() || {} : {};
    S.put.run(this.collection, this.id, JSON.stringify(opts && opts.merge ? applyMerge(base, data) : clean(data)));
  }
  _create(data) {
    try {
      S.ins.run(this.collection, this.id, JSON.stringify(clean(data)));
    } catch (err) {
      if (/UNIQUE|PRIMARY KEY/i.test(err.message)) throw dbError(6, 'ALREADY_EXISTS: document already exists');
      throw err;
    }
  }
  _update(data) {
    const cur = this._read();
    if (cur === null) throw dbError(5, 'NOT_FOUND: no document to update');
    S.put.run(this.collection, this.id, JSON.stringify(applyMerge(cur, data)));
  }
  async set(data, opts) { this._set(data, opts); }
  async create(data) { this._create(data); }
  async update(data) { this._update(data); }
  async delete() { S.del.run(this.collection, this.id); }
}

const OPS = { '==': '=', '!=': '!=', '<': '<', '<=': '<=', '>': '>', '>=': '>=' };
const FIELD_RE = /^[A-Za-z0-9_]+$/;

class Query {
  constructor(col, spec = {}) {
    this.col = col;
    this.spec = { where: [], order: null, limit: null, after: null, ...spec };
  }
  where(field, op, value) {
    if (!FIELD_RE.test(field) || !OPS[op]) throw new Error(`unsupported where: ${field} ${op}`);
    return new Query(this.col, { ...this.spec, where: [...this.spec.where, { field, op, value }] });
  }
  orderBy(field, dir = 'asc') {
    if (field !== '__name__' && !FIELD_RE.test(field)) throw new Error('bad orderBy');
    return new Query(this.col, { ...this.spec, order: { field, dir: dir === 'desc' ? 'DESC' : 'ASC' } });
  }
  limit(n) { return new Query(this.col, { ...this.spec, limit: n }); }
  startAfter(snap) { return new Query(this.col, { ...this.spec, after: snap }); }

  async get() {
    const { where, order, limit, after } = this.spec;
    const params = [this.col];
    let q = 'SELECT id, data FROM docs WHERE collection=?';
    for (const w of where) {
      q += ` AND json_extract(data,'$.${w.field}') ${OPS[w.op]} ?`;
      params.push(typeof w.value === 'boolean' ? (w.value ? 1 : 0) : w.value);
    }
    if (order && order.field !== '__name__') {
      const ex = `json_extract(data,'$.${order.field}')`;
      q += ` AND ${ex} IS NOT NULL`;
      if (after) {
        const av = after.data()[order.field];
        const cmp = order.dir === 'DESC' ? '<' : '>';
        q += ` AND (${ex} ${cmp} ? OR (${ex} = ? AND id > ?))`;
        params.push(av, av, after.id);
      }
      q += ` ORDER BY ${ex} ${order.dir}, id ASC`;
    } else {
      if (after) { q += ' AND id > ?'; params.push(after.id); }
      q += ` ORDER BY id ${order ? order.dir : 'ASC'}`;
    }
    if (limit) { q += ' LIMIT ?'; params.push(limit); }
    const docs = sql.prepare(q).all(...params).map((r) => new DocSnap(new DocRef(this.col, r.id), JSON.parse(r.data)));
    return { docs, size: docs.length, empty: docs.length === 0 };
  }
}

class Collection extends Query {
  constructor(name) { super(name); this.name = name; }
  doc(id) { return new DocRef(this.name, id || crypto.randomBytes(10).toString('hex')); }
}

class Batch {
  constructor() { this.ops = []; }
  delete(ref) { this.ops.push(() => S.del.run(ref.collection, ref.id)); return this; }
  async commit() { sql.transaction(() => this.ops.forEach((f) => f()))(); }
}

// Transactions: sunud-sunod (mutex). Sync ang SQLite, kaya walang ibang request na makakasingit
// habang tumatakbo ang fn (puro naka-resolve na promise ang await sa loob).
let chain = Promise.resolve();
function runTransaction(fn) {
  const run = async () => {
    sql.exec('BEGIN IMMEDIATE');
    try {
      const tx = {
        get: (ref) => ref.get(),
        set: (ref, data, opts) => { ref._set(data, opts); return tx; },
        update: (ref, data) => { ref._update(data); return tx; },
        create: (ref, data) => { ref._create(data); return tx; },
        delete: (ref) => { S.del.run(ref.collection, ref.id); return tx; },
      };
      const out = await fn(tx);
      sql.exec('COMMIT');
      return out;
    } catch (err) {
      try { sql.exec('ROLLBACK'); } catch {}
      throw err;
    }
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}

export const adminDb = {
  collection: (name) => new Collection(name),
  batch: () => new Batch(),
  getAll: async (...refs) => refs.map((r) => new DocSnap(r, r._read())),
  runTransaction,
};

export function closeDb() { try { sql.close(); } catch {} }
