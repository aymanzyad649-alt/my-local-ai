import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  ROOT,
  buildSystemPrompt,
  ensureDirs,
  readConfig,
  writeConfig
} from './config.mjs';
import {
  addMemory,
  addMessage,
  createConversation,
  deleteConversation,
  deleteDocument,
  deleteMemory,
  getMessages,
  listConversations,
  listDocuments,
  listMemories,
  renameConversation,
  countChunks
} from './db.mjs';
import { chatStream, embed, health, listModels } from './ollama.mjs';
import {
  indexBuffer,
  findRelevantMemories,
  invalidateIndex,
  retrieve,
  scanDocsFolder,
  stats
} from './rag.mjs';

ensureDirs();
const cfg = readConfig();
const PUBLIC = path.join(ROOT, 'public');
const MAX_BODY = 80 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('حجم الطلب كبير جدًا');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function currentConfig() {
  return readConfig();
}

/* ---------- شات ---------- */

function buildPrompt(cfgNow, sources, question) {
  let block = '';
  if (sources.length) {
    // نحافظ على ميزانية سياق ثابتة عشان موديلات 4k ما تتلخبطش
    const BUDGET = 4200;
    let used = 0;
    const parts = [];
    for (const s of sources) {
      if (used >= BUDGET) break;
      const room = Math.min(900, BUDGET - used);
      const text = s.text.length > room ? s.text.slice(0, room) + '…' : s.text;
      used += text.length;
      parts.push(`[${s.n}] المصدر: ${s.docName}\n${text}`);
    }
    block =
      '\n\n=== المقاطع المرجعية من ملفات المستخدم ===\n' +
      parts.join('\n\n---\n\n') +
      '\n=== نهاية المقاطع ===\n' +
      '\nاستعمل المقاطع دي كأساس للإجابة، واذكر رقم المصدر بين قوسين زي [1].';
  } else {
    block =
      '\n\n(مفيش مقاطع مرجعية متاحة للسؤال ده. لو الإجابة مش من معرفتك العامة، وضّح إنها مش موجودة في ملفات المستخدم.)';
  }
  return question + block;
}

async function handleChat(req, res) {
  const body = await readBody(req);
  const question = (body.text || '').trim();
  if (!question) return json(res, 400, { error: 'الرسالة فاضية' });

  const cfgNow = currentConfig();
  let convId = body.convId;
  if (!convId) {
    const conv = createConversation(question.slice(0, 48) || 'محادثة جديدة');
    convId = conv.id;
  }

  const controller = new AbortController();
  req.on('close', () => controller.abort());

  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no'
  });
  const send = (obj) => {
    try {
      res.write(`data: ${JSON.stringify(obj)}\n\n`);
    } catch {}
  };

  try {
    send({ type: 'conv', convId });
    addMessage(convId, 'user', question);

    let sources = [];
    let memories = [];

    if (cfgNow.memoryEnabled) {
      try {
        memories = await findRelevantMemories(cfgNow, question);
      } catch {}
    }

    if (countChunks() > 0) {
      try {
        sources = await retrieve(cfgNow, question, {
          topK: cfgNow.topK,
          minScore: cfgNow.minScore
        });
      } catch (err) {
        send({ type: 'warn', message: 'تعذّر البحث في الملفات: ' + err.message });
      }
    }
    send({ type: 'sources', items: sources });

    const history = getMessages(convId, 40).slice(0, -1).slice(-cfgNow.historyTurns * 2);
    const messages = [
      { role: 'system', content: buildSystemPrompt(cfgNow, memories) },
      ...history.map((m) => ({ role: m.role, content: m.content })),
      { role: 'user', content: buildPrompt(cfgNow, sources, question) }
    ];

    let answer = '';
    // بنجرّب الموديل المطلوب الأول، ولو فشل (مش متحمّل / ملف تالف) بنروح لموديل بديل متاح
    const installed = await listModels(cfgNow.ollamaHost).catch(() => []);
    const candidates = [cfgNow.model];
    for (const m of installed) {
      if (/embed|bge|nomic|minilm|e5-/i.test(m.name)) continue;
      if (!candidates.includes(m.name)) candidates.push(m.name);
    }

    const started = Date.now();
    let tokens = 0;
    let lastErr = null;
    let ok = false;

    for (const model of candidates) {
      const stream = chatStream(
        cfgNow.ollamaHost,
        model,
        messages,
        { temperature: cfgNow.temperature, num_ctx: cfgNow.numCtx },
        controller.signal
      );
      try {
        for await (const delta of stream) {
          answer += delta;
          tokens++;
          send({ type: 'token', text: delta });
        }
        ok = true;
        if (model !== cfgNow.model) send({ type: 'model', model });
        break;
      } catch (err) {
        // لو بدأ يكتب فعلاً، منسيبش رده ونحاول تاني
        if (tokens > 0) throw err;
        lastErr = err;
        send({
          type: 'warn',
          message: `الموديل ${model} مش قادر يشتغل (${err.message}) — بجرّب موديل تاني…`
        });
      }
    }

    if (!ok) {
      send({
        type: 'warn',
        message: `مفيش موديل شات جاهز. شغّل: ollama pull ${cfgNow.model}`
      });
      throw lastErr || new Error('مفيش موديل متاح');
    }

    if (!answer.trim()) answer = '(الموديل رجّع رد فاضي — جرّب موديل تاني من الإعدادات)';
    addMessage(convId, 'assistant', answer, sources);
    send({
      type: 'done',
      ms: Date.now() - started,
      chars: answer.length,
      tokens,
      sources
    });
    res.end();

    // استخراج ذاكرة في الخلفية (مش بيوقف الرد)
    if (cfgNow.memoryEnabled) {
      extractMemories(cfgNow, convId).catch(() => {});
    }
  } catch (err) {
    send({ type: 'error', message: err.message, hint: err.hint || '' });
    res.end();
  }
}

async function chatOnce(cfgNow, messages, options = {}) {
  let text = '';
  for await (const delta of chatStream(cfgNow.ollamaHost, cfgNow.model, messages, {
    temperature: 0.1,
    num_ctx: cfgNow.numCtx,
    ...options
  })) {
    text += delta;
  }
  return text.trim();
}

const lastMemoryAt = new Map();

async function extractMemories(cfgNow, convId, force = false) {
  const msgs = getMessages(convId, 60);
  const userMsgs = msgs.filter((m) => m.role === 'user');
  if (!force && userMsgs.length < 4) return [];
  const lastAt = lastMemoryAt.get(convId) || 0;
  if (!force && userMsgs.length - lastAt < 4) return [];
  lastMemoryAt.set(convId, userMsgs.length);

  const transcript = msgs
    .slice(-16)
    .map((m) => (m.role === 'user' ? 'المستخدم: ' : 'المساعد: ') + m.content)
    .join('\n')
    .slice(0, 5000);

  const out = await chatOnce(cfgNow, [
    {
      role: 'system',
      content:
        'استخرج من المحادثة دي حقائق دائمة ومفيدة عن المستخدم (شغله، دراسته، تفضيلاته، مشاريعه، مصطلحاته). ' +
        'كل حقيقة في سطر لوحدها تبدأ بـ "- " وتكون قصيرة ومحددة، بصيغة الغائب. ' +
        'لو مفيش حاجة جديدة ومهمة اكتب كلمة "لا شيء" وبس. ممنوع أي شرح أو مقدمات.'
    },
    { role: 'user', content: transcript }
  ]);

  if (!out || /لا شيء/.test(out)) return [];
  const facts = out
    .split('\n')
    .map((l) => l.replace(/^[-*•\d.\s]+/, '').trim())
    .filter((l) => l.length > 8 && l.length < 300)
    .slice(0, 5);
  if (!facts.length) return [];

  const existing = new Set(listMemories().map((m) => m.text));
  const fresh = facts.filter((f) => !existing.has(f));
  if (!fresh.length) return [];
  const vectors = await embed(cfgNow.ollamaHost, cfgNow.embedModel, fresh);
  fresh.forEach((text, i) => addMemory(text, vectors[i], vectors[i].length));
  return fresh;
}

/* ---------- راوتر ---------- */

async function route(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  const method = req.method;

  if (p === '/api/health') {
    const cfgNow = currentConfig();
    const [ollama, models] = await Promise.all([
      health(cfgNow.ollamaHost),
      listModels(cfgNow.ollamaHost).catch(() => [])
    ]);
    return json(res, 200, {
      ollama,
      models,
      config: { model: cfgNow.model, embedModel: cfgNow.embedModel, name: cfgNow.name },
      stats: stats(),
      memories: listMemories().length
    });
  }

  if (p === '/api/models') return json(res, 200, await listModels(currentConfig().ollamaHost));

  if (p === '/api/config' && method === 'GET') {
    const c = currentConfig();
    return json(res, 200, { ...c });
  }
  if (p === '/api/config' && (method === 'PUT' || method === 'POST')) {
    const patchBody = await readBody(req);
    const allowed = ['model', 'embedModel', 'temperature', 'numCtx', 'topK', 'minScore', 'name', 'systemPrompt', 'memoryEnabled', 'historyTurns'];
    const patch = {};
    for (const k of allowed) if (k in patchBody) patch[k] = patchBody[k];
    return json(res, 200, writeConfig(patch));
  }

  if (p === '/api/conversations' && method === 'GET') return json(res, 200, listConversations());
  if (p === '/api/conversations' && method === 'POST') {
    const body = await readBody(req);
    return json(res, 200, createConversation(body.title || 'محادثة جديدة'));
  }
  const convMatch = p.match(/^\/api\/conversations\/([\w-]+)(\/messages)?$/);
  if (convMatch) {
    const id = convMatch[1];
    if (convMatch[2] && method === 'GET') return json(res, 200, getMessages(id, 200));
    if (method === 'DELETE') {
      deleteConversation(id);
      return json(res, 200, { ok: true });
    }
    if (method === 'PATCH') {
      const body = await readBody(req);
      renameConversation(id, String(body.title || '').slice(0, 120));
      return json(res, 200, { ok: true });
    }
  }

  if (p === '/api/chat' && method === 'POST') return handleChat(req, res);

  if (p === '/api/documents' && method === 'GET') return json(res, 200, listDocuments());
  if (p === '/api/documents' && method === 'POST') {
    const body = await readBody(req);
    const cfgNow = currentConfig();
    const buffer = body.base64 ? Buffer.from(body.base64, 'base64') : Buffer.from(body.text || '', 'utf8');
    const savedPath = path.join(ROOT, 'data', 'uploads', String(body.name || 'file.txt'));
    await fs.mkdir(path.dirname(savedPath), { recursive: true });
    await fs.writeFile(savedPath, buffer);
    const result = await indexBuffer(cfgNow, {
      name: body.name || path.basename(savedPath),
      buffer,
      sourcePath: savedPath,
      force: true
    });
    return json(res, 200, result);
  }
  const docMatch = p.match(/^\/api\/documents\/([\w-]+)$/);
  if (docMatch && method === 'DELETE') {
    deleteDocument(docMatch[1]);
    invalidateIndex();
    return json(res, 200, { ok: true });
  }
  if (p === '/api/documents/scan' && method === 'POST') {
    const cfgNow = currentConfig();
    const body = await readBody(req).catch(() => ({}));
    const results = await scanDocsFolder(cfgNow, { force: !!body.force });
    return json(res, 200, { results, stats: stats() });
  }

  if (p === '/api/memories' && method === 'GET') return json(res, 200, listMemories());
  if (p === '/api/memories' && method === 'POST') {
    const body = await readBody(req);
    const text = String(body.text || '').trim();
    if (!text) return json(res, 400, { error: 'الذاكرة فاضية' });
    const cfgNow = currentConfig();
    const [vec] = await embed(cfgNow.ollamaHost, cfgNow.embedModel, [text]);
    addMemory(text, vec, vec.length);
    return json(res, 200, { ok: true });
  }
  const memMatch = p.match(/^\/api\/memories\/(\d+)$/);
  if (memMatch && method === 'DELETE') {
    deleteMemory(Number(memMatch[1]));
    return json(res, 200, { ok: true });
  }
  if (p === '/api/memories/extract' && method === 'POST') {
    const body = await readBody(req);
    const facts = await extractMemories(currentConfig(), body.convId, true);
    return json(res, 200, { facts });
  }

  if (p.startsWith('/api/')) return json(res, 404, { error: 'مسار غير معروف' });

  // ملفات ثابتة
  let rel = decodeURIComponent(p);
  if (rel === '/' || !rel) rel = '/index.html';
  const filePath = path.join(PUBLIC, rel);
  if (!filePath.startsWith(PUBLIC)) return json(res, 403, { error: 'forbidden' });
  try {
    const data = await fs.readFile(filePath);
    res.writeHead(200, {
      'content-type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'cache-control': 'no-cache'
    });
    res.end(data);
  } catch {
    try {
      const html = await fs.readFile(path.join(PUBLIC, 'index.html'));
      res.writeHead(200, { 'content-type': MIME['.html'] });
      res.end(html);
    } catch {
      json(res, 404, { error: 'not found' });
    }
  }
}

const server = http.createServer((req, res) => {
  route(req, res).catch((err) => {
    if (!res.headersSent) json(res, 500, { error: err.message });
    else res.end();
  });
});

const PORT = Number(process.env.PORT) || readConfig().port || 5180;

function openBrowser(port) {
  spawn('cmd', ['/c', 'start', '', `http://127.0.0.1:${port}`], {
    detached: true,
    stdio: 'ignore'
  }).unref();
}

server.on('error', async (err) => {
  if (err.code === 'EADDRINUSE') {
    // فيه نسخة شغّالة بالفعل — بدل ما نقع، بنفتح المتصفح عليها وخلاص
    let alive = false;
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/api/health`, {
        signal: AbortSignal.timeout(3000)
      });
      alive = res.ok;
    } catch {}
    if (alive) {
      console.log('');
      console.log('  ℹ️  المساعد شغّال بالفعل على:  http://127.0.0.1:' + PORT);
      console.log('  🌐 بنفتحلك المتصفح…');
      console.log('');
      if (process.env.NO_OPEN !== '1') openBrowser(PORT);
      process.exit(0);
    }
    console.error('');
    console.error('  ✗ البورت ' + PORT + ' مشغول ببرنامج تاني.');
    console.error('  اقفل البرنامج ده أو غيّر البورت في config.json');
    console.error('');
    process.exit(1);
  }
  console.error('  ✗ خطأ في السيرفر: ' + err.message);
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => {
  const c = readConfig();
  console.log('');
  console.log('  ✅ الموديل بتاعك شغّال على:  http://127.0.0.1:' + PORT);
  console.log('  🤖 الموديل: ' + c.model + '   |   🔎 ' + c.embedModel);
  console.log('  📁 ملفاتك: ' + path.join(ROOT, 'docs'));
  console.log('');
  console.log('  (سيب النافذة دي مفتوحة — اقفلها عشان توقف المساعد)');
  console.log('');
  if (process.env.NO_OPEN !== '1') openBrowser(PORT);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close();
    process.exit(0);
  });
}
