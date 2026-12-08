
/** DB access module **/

import sqlite from 'sqlite3';
import { fileURLToPath } from 'url';

// open the database. The path is relative to this file, not to the folder the server is started from:
// otherwise "node server/index.mjs" from the project root would create a new, empty sport.db there.
const dbPath = fileURLToPath(new URL('sport.db', import.meta.url));
const db = new sqlite.Database(dbPath, sqlite.OPEN_READWRITE, (err) => {   // OPEN_READWRITE: fail instead of creating an empty DB if the file is missing
  if (err) throw err;
});

// SQLite ignores the FOREIGN KEY clauses of the schema unless this is enabled on the
// connection: with it, the DB itself rejects rows that point to non-existing users,
// reservations or equipment. It is queued before any request, so it always runs first.
db.run('PRAGMA foreign_keys = ON', (err) => {
  if (err) throw err;
});

export default db;
