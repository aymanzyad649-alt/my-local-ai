/**
 * يصدّر محادثاتك + ذاكرة الموديل كملف تدريب JSONL
 * الاستخدام: npm run export-dataset
 * الناتج: finetune/dataset/train.jsonl
 */
import fs from 'node:fs';
import path from 'node:path';
import { readConfig, ROOT, buildSystemPrompt } from '../src/config.mjs';
import { db, listMemories } from '../src/db.mjs';

const cfg = readConfig();
const outDir = path.join(ROOT, 'finetune', 'dataset');
fs.mkdirSync(outDir, { recursive: true });

const convs = db.prepare('SELECT * FROM conversations ORDER BY updated ASC').all();
const system = buildSystemPrompt(cfg, listMemories().map((m) => m.text));
const samples = [];

for (const conv of convs) {
  const msgs = db.prepare('SELECT role, content FROM messages WHERE conv=? ORDER BY id ASC').all(conv.id);
  if (msgs.length < 2) continue;

  // نصدّر المحادثة كسلسلة، وبنعمل عيّنات متعددة من نفس المحادثة (نافذة متحركة)
  const turns = [];
  for (let i = 0; i < msgs.length - 1; i++) {
    if (msgs[i].role === 'user' && msgs[i + 1].role === 'assistant') {
      turns.push([msgs[i], msgs[i + 1]]);
      i++;
    }
  }
  for (let start = 0; start < turns.length; start++) {
    const window = turns.slice(Math.max(0, start - 2), start + 1);
    const messages = [{ role: 'system', content: system }];
    for (const [u, a] of window) {
      messages.push({ role: 'user', content: u.content });
      messages.push({ role: 'assistant', content: a.content });
    }
    samples.push({ messages });
  }
}

const file = path.join(outDir, 'train.jsonl');
fs.writeFileSync(file, samples.map((s) => JSON.stringify(s)).join('\n') + '\n', 'utf8');

const chars = samples.reduce(
  (n, s) => n + s.messages.reduce((m, x) => m + x.content.length, 0),
  0
);

console.log('✅ اتصدّر: ' + file);
console.log('   عيّنات: ' + samples.length + ' | حروف: ' + chars.toLocaleString('en-US'));
console.log('   تقدير التوكنز: ~' + Math.round(chars / 2.2).toLocaleString('en-US'));
if (samples.length < 100) {
  console.log('\n⚠️ عدد العيّنات قليل. كلّم الموديل أكتر (على الأقل 100–300 محادثة) قبل التدريب.');
}
