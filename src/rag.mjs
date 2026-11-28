import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { embed } from './ollama.mjs';
import {
  allChunks,
  allMemories,
  deleteDocument,
  documentStats,
  findDocumentByPath,
  insertChunks,
  upsertDocument
} from './db.mjs';
import { DOCS_DIR } from './config.mjs';
import { extractFromBuffer, extractFromPath, fileHash } from './extract.mjs';

/* ---------- تقسيم النص ---------- */

const TARGET = 900; // حروف للمقطع
const OVERLAP = 150;

function normalizeAr(s) {
  return s
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '') // تشكيل وتطويل
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function chunkText(text, target = TARGET, overlap = OVERLAP) {
  const clean = text.replace(/\r/g, '').trim();
  if (!clean) return [];
  const paragraphs = clean.split(/\n{2,}/g).flatMap((p) => {
    if (p.length <= target) return [p];
    // نقسم الفقرة الطويلة على الجمل
    const sentences = p.split(/(?<=[.!?؟।\n])\s+/g);
    const out = [];
    let buf = '';
    for (const s of sentences) {
      if ((buf + ' ' + s).length > target && buf) {
        out.push(buf.trim());
        buf = s;
      } else {
        buf = buf ? buf + ' ' + s : s;
      }
    }
    if (buf.trim()) out.push(buf.trim());
    return out;
  });

  const chunks = [];
  let current = '';
  for (const p of paragraphs) {
    if (!p.trim()) continue;
    if (current && current.length + p.length + 2 > target) {
      chunks.push(current.trim());
      current = current.slice(-overlap) + '\n\n' + p;
    } else {
      current = current ? current + '\n\n' + p : p;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks.filter((c) => c.length > 40 || chunks.length === 1);
}

/* ---------- فهرس المتجهات في الرام ---------- */

let cache = null;

function toVec(blob) {
  return new Float32Array(blob.buffer, blob.byteOffset, blob.byteLength / 4);
}

function norm(v) {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  return Math.sqrt(s) || 1;
}

export function invalidateIndex() {
  cache = null;
}

function getIndex() {
  if (cache) return cache;
  const rows = allChunks();
  cache = rows.map((r) => {
    const vec = toVec(r.vec);
    return {
      id: r.id,
      text: r.text,
      docName: r.docName,
      vec,
      len: norm(vec),
      tokens: new Set(normalizeAr(r.text).split(' ').filter((t) => t.length > 2))
    };
  });
  return cache;
}

/* ---------- إضافة ملفات للفهرس ---------- */

const BATCH = 16;

async function embedInBatches(cfg, texts) {
  const out = [];
  for (let i = 0; i < texts.length; i += BATCH) {
    const part = texts.slice(i, i + BATCH);
    const vectors = await embed(cfg.ollamaHost, cfg.embedModel, part);
    out.push(...vectors);
  }
  return out;
}

export async function indexBuffer(cfg, { name, buffer, sourcePath = null, force = false }) {
  const hash = fileHash(buffer);
  if (sourcePath && !force) {
    const existing = findDocumentByPath(sourcePath);
    if (existing && existing.hash === hash) {
      return { skipped: true, name, chunks: existing.chunks };
    }
  }

  const { text, kind } = await extractFromBuffer(buffer, name);
  if (!text || text.length < 20) throw new Error('الملف فاضي أو النص مش قابل للقراءة: ' + name);

  const chunks = chunkText(text);
  const vectors = await embedInBatches(cfg, chunks);
  const dim = vectors[0]?.length || 0;
  if (!dim) throw new Error('موديل الـ embeddings رجّع متجهات فاضية');

  const id = sourcePath ? 'd_' + fileHash(Buffer.from(sourcePath)) : 'd_' + hash;
  deleteDocument(id);
  upsertDocument({
    id,
    name,
    sourcePath,
    kind,
    size: buffer.length,
    hash,
    chunks: chunks.length
  });
  insertChunks(id, chunks, vectors, dim);
  invalidateIndex();
  return { skipped: false, id, name, chunks: chunks.length, chars: text.length, kind };
}

export async function indexFilePath(cfg, filePath, { force = false } = {}) {
  const ext = path.extname(filePath).toLowerCase();
  if (['.doc'].includes(ext)) throw new Error('صيغة .doc غير مدعومة: ' + path.basename(filePath));
  const buffer = await fs.readFile(filePath);
  return indexBuffer(cfg, { name: path.basename(filePath), buffer, sourcePath: filePath, force });
}

export async function scanDocsFolder(cfg, { force = false, onProgress } = {}) {
  const results = [];
  async function walk(dir) {
    let entries = [];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (/^(\.|node_modules|__pycache__)/.test(entry.name)) continue;
        await walk(full);
      } else {
        try {
          const r = await indexFilePath(cfg, full, { force });
          results.push(r);
          onProgress?.(r);
        } catch (err) {
          results.push({ name: entry.name, error: err.message });
          onProgress?.({ name: entry.name, error: err.message });
        }
      }
    }
  }
  await walk(DOCS_DIR);
  invalidateIndex();
  return results;
}

export { documentStats };

/* ---------- البحث ---------- */

export async function retrieve(cfg, query, { topK = 6, minScore = 0.22 } = {}) {
  const idx = getIndex();
  if (!idx.length) return [];

  const [qvec] = await embed(cfg.ollamaHost, cfg.embedModel, [query]);
  const qlen = norm(qvec);
  const qTokens = normalizeAr(query).split(' ').filter((t) => t.length > 2);

  const scored = idx.map((item) => {
    let dot = 0;
    const n = Math.min(item.vec.length, qvec.length);
    for (let i = 0; i < n; i++) dot += item.vec[i] * qvec[i];
    const cos = dot / (item.len * qlen);
    let overlap = 0;
    if (qTokens.length) {
      for (const t of qTokens) if (item.tokens.has(t)) overlap++;
      overlap /= qTokens.length;
    }
    return { ...item, score: cos * 0.82 + overlap * 0.18, cos, overlap };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored
    .filter((s) => s.cos >= minScore || s.overlap >= 0.5)
    .slice(0, topK)
    .map((s, i) => ({
      n: i + 1,
      text: s.text,
      docName: s.docName,
      score: Number(s.score.toFixed(3))
    }));
}

export async function findRelevantMemories(cfg, query, limit = 6) {
  const rows = allMemories();
  if (!rows.length) return [];
  const [qvec] = await embed(cfg.ollamaHost, cfg.embedModel, [query]);
  const qlen = norm(qvec);
  return rows
    .map((r) => {
      const v = toVec(r.vec);
      let dot = 0;
      const n = Math.min(v.length, qvec.length);
      for (let i = 0; i < n; i++) dot += v[i] * qvec[i];
      return { text: r.text, score: dot / (norm(v) * qlen) };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .filter((m) => m.score > 0.35)
    .map((m) => m.text);
}

export function stats() {
  return documentStats();
}
