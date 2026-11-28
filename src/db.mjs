import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR, ensureDirs } from './config.mjs';

ensureDirs();

export const db = new DatabaseSync(path.join(DATA_DIR, 'brain.db'));

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conv TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  sources TEXT,
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conv, id);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sourcePath TEXT,
  kind TEXT,
  size INTEGER,
  hash TEXT,
  chunks INTEGER DEFAULT 0,
  created INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS chunks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  text TEXT NOT NULL,
  vec BLOB NOT NULL,
  dim INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chunks_doc ON chunks(doc);

CREATE TABLE IF NOT EXISTS memories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  vec BLOB NOT NULL,
  dim INTEGER NOT NULL,
  created INTEGER NOT NULL
);
`);

const now = () => Date.now();

/* ---------- conversations ---------- */

export function listConversations() {
  return db
    .prepare(
      `SELECT c.*, (SELECT COUNT(*) FROM messages m WHERE m.conv = c.id) AS msgs
       FROM conversations c ORDER BY c.updated DESC`
    )
    .all();
}

export function createConversation(title = 'محادثة جديدة') {
  const id = 'c_' + now().toString(36) + Math.random().toString(36).slice(2, 7);
  db.prepare('INSERT INTO conversations (id,title,created,updated) VALUES (?,?,?,?)').run(
    id,
    title,
    now(),
    now()
  );
  return { id, title };
}

export function renameConversation(id, title) {
  db.prepare('UPDATE conversations SET title=?, updated=? WHERE id=?').run(title, now(), id);
}

export function deleteConversation(id) {
  db.prepare('DELETE FROM conversations WHERE id=?').run(id);
}

export function touchConversation(id) {
  db.prepare('UPDATE conversations SET updated=? WHERE id=?').run(now(), id);
}

export function getMessages(convId, limit = 100) {
  return db
    .prepare(
      `SELECT * FROM (
         SELECT * FROM messages WHERE conv=? ORDER BY id DESC LIMIT ?
       ) ORDER BY id ASC`
    )
    .all(convId, limit);
}

export function addMessage(convId, role, content, sources = null) {
  const info = db
    .prepare('INSERT INTO messages (conv,role,content,sources,created) VALUES (?,?,?,?,?)')
    .run(convId, role, content, sources ? JSON.stringify(sources) : null, now());
  touchConversation(convId);
  return Number(info.lastInsertRowid);
}

/* ---------- documents ---------- */

export function listDocuments() {
  return db.prepare('SELECT * FROM documents ORDER BY created DESC').all();
}

export function findDocumentByPath(sourcePath) {
  return db.prepare('SELECT * FROM documents WHERE sourcePath=?').get(sourcePath);
}

export function upsertDocument(doc) {
  db.prepare(
    `INSERT INTO documents (id,name,sourcePath,kind,size,hash,chunks,created)
     VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET
       name=excluded.name, kind=excluded.kind, size=excluded.size,
       hash=excluded.hash, chunks=excluded.chunks`
  ).run(doc.id, doc.name, doc.sourcePath ?? null, doc.kind ?? null, doc.size ?? 0, doc.hash ?? null, doc.chunks ?? 0, now());
}

export function deleteDocument(id) {
  db.prepare('DELETE FROM documents WHERE id=?').run(id);
}

export function insertChunks(docId, chunks, vectors, dim) {
  const stmt = db.prepare('INSERT INTO chunks (doc,idx,text,vec,dim) VALUES (?,?,?,?,?)');
  db.exec('BEGIN');
  try {
    chunks.forEach((text, i) => {
      stmt.run(docId, i, text, Buffer.from(new Float32Array(vectors[i]).buffer), dim);
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  db.prepare('UPDATE documents SET chunks=? WHERE id=?').run(chunks.length, docId);
}

export function countChunks() {
  return db.prepare('SELECT COUNT(*) AS n FROM chunks').get().n;
}

export function allChunks() {
  return db
    .prepare(
      `SELECT c.id, c.text, c.vec, c.dim, d.name AS docName
       FROM chunks c JOIN documents d ON d.id = c.doc`
    )
    .all();
}

export function documentStats() {
  const docs = db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(size),0) AS bytes FROM documents').get();
  return { docs: docs.n, bytes: docs.bytes, chunks: countChunks() };
}

/* ---------- memory ---------- */

export function listMemories() {
  return db.prepare('SELECT id,text,created FROM memories ORDER BY id DESC').all();
}

export function addMemory(text, vec, dim) {
  db.prepare('INSERT INTO memories (text,vec,dim,created) VALUES (?,?,?,?)').run(
    text,
    Buffer.from(new Float32Array(vec).buffer),
    dim,
    now()
  );
}

export function deleteMemory(id) {
  db.prepare('DELETE FROM memories WHERE id=?').run(id);
}

export function allMemories() {
  return db.prepare('SELECT id,text,vec,dim FROM memories ORDER BY id DESC').all();
}
