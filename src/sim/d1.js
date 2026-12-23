/* cms.inator's local simulator: Cloudflare D1, on the SQLite that comes with Node. D1 is SQLite too, so the same SQL
   really runs. Copies the parts of D1's interface we use, and its refusals: undefined can't be bound, and a batch is
   all or nothing. */
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';

const MIGRATIONS = new URL('../../migrations/', import.meta.url);

/** @param {string} [file] Where to keep it; in memory by default. */
export function simulateD1(file = ':memory:') {
  const sqlite = new DatabaseSync(file);
  sqlite.exec('PRAGMA foreign_keys = ON; CREATE TABLE IF NOT EXISTS sim_migrations (name TEXT PRIMARY KEY)');
  for (const name of fs.readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort()) {
    if (sqlite.prepare('SELECT 1 FROM sim_migrations WHERE name = ?').get(name)) continue;
    sqlite.exec('BEGIN;' + fs.readFileSync(new URL(name, MIGRATIONS), 'utf8') + ';COMMIT');
    sqlite.prepare('INSERT INTO sim_migrations VALUES (?)').run(name);
  }
  const fail = error => { throw new Error('D1_ERROR: ' + error.message); };
  const total = () => sqlite.prepare('SELECT total_changes() AS n').get().n;

  function statement(sql, args = []) {
    const execute = () => {
      try { const before = total(), results = sqlite.prepare(sql).all(...args).map(r => ({ ...r })); return { success: true, results, meta: { changes: total() - before } }; }
      catch (error) { return fail(error); }
    };
    return {
      execute,
      bind(...values) {
        for (const v of values) if (!(v === null || ['string', 'number', 'boolean'].includes(typeof v) || v instanceof ArrayBuffer)) throw new Error(`D1_TYPE_ERROR: Type '${typeof v}' not supported for value '${v}'`);
        return statement(sql, values.map(v => typeof v === 'boolean' ? Number(v) : v instanceof ArrayBuffer ? new Uint8Array(v) : v));
      },
      all: async () => execute(),
      run: async () => execute(),
      first: async column => { const row = execute().results[0] ?? null; return row && column !== undefined ? row[column] : row; }
    };
  }
  return {
    prepare: sql => statement(sql),
    async batch(statements) {
      sqlite.exec('BEGIN');
      try { const out = statements.map(s => s.execute()); sqlite.exec('COMMIT'); return out; }
      catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
    close: () => sqlite.close()
  };
}
