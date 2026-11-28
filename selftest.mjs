/**
 * فحص سريع: الموديلات + فهرسة الملفات + سؤال حقيقي من ملفاتك.
 * الاستخدام: npm test   (المساعد لازم يكون شغّال)
 */
const BASE = process.env.BASE || 'http://127.0.0.1:5180';

const j = async (p, opts) => {
  const r = await fetch(BASE + p, { headers: { 'content-type': 'application/json' }, ...opts });
  const t = await r.text();
  if (!r.ok) throw new Error(p + ' → ' + r.status + ': ' + t.slice(0, 300));
  try {
    return JSON.parse(t);
  } catch {
    return t;
  }
};

const line = (s) => console.log(s);

line('1) بتحقق من Ollama…');
const health = await j('/api/health');
if (!health.ollama.ok) {
  line('   ✗ Ollama مش شغّال: ' + health.ollama.error);
  process.exit(1);
}
line('   ✓ Ollama ' + health.ollama.version);
const names = health.models.map((m) => m.name);
line('   الموديلات: ' + (names.join(', ') || 'مفيش'));
let chatModel = health.config.model;
if (!names.some((n) => n.includes(chatModel.split(':')[0]))) {
  const fallback = names.find((n) => !/embed|bge|nomic|minilm|e5-/i.test(n));
  if (!fallback) {
    line('   ✗ مفيش أي موديل شات متحمّل. شغّل: ollama pull qwen2.5:3b');
    process.exit(1);
  }
  line('   ! الموديل ' + chatModel + ' مش متحمّل — الفحص هيشتغل بـ ' + fallback);
  chatModel = fallback;
}
if (!names.some((n) => n.includes(health.config.embedModel.split(':')[0]))) {
  line('   ✗ موديل الـ embeddings ' + health.config.embedModel + ' مش متحمّل');
  process.exit(1);
}

line('\n2) بفهرس فولدر docs…');
const scan = await j('/api/documents/scan', { method: 'POST', body: '{}' });
const ok = scan.results.filter((r) => !r.error);
line(`   ✓ ${ok.length} ملف — ${scan.stats.chunks} مقطع`);
for (const r of scan.results.filter((x) => x.error)) line('   ✗ ' + r.name + ': ' + r.error);

line('\n3) بسأل سؤال من ملفاتي…');
const res = await fetch(BASE + '/api/chat', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ text: 'إيه أهم الأهداف أو الملاحظات اللي في ملفاتي؟ اختصر في 3 نقط.' })
});

let answer = '';
let srcCount = 0;
const reader = res.body.getReader();
const decoder = new TextDecoder();
let buf = '';
while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  buf += decoder.decode(value, { stream: true });
  const cut = buf.lastIndexOf('\n\n');
  if (cut < 0) continue;
  const chunk = buf.slice(0, cut);
  buf = buf.slice(cut + 2);
  for (const l of chunk.split('\n')) {
    if (!l.startsWith('data: ')) continue;
    const evt = JSON.parse(l.slice(6));
    if (evt.type === 'token') answer += evt.text;
    if (evt.type === 'sources') srcCount = evt.items.length;
    if (evt.type === 'warn') line('   ! ' + evt.message);
    if (evt.type === 'model') line('   (اترد من الموديل: ' + evt.model + ')');
    if (evt.type === 'error') {
      line('   ✗ ' + evt.message + (evt.hint ? ' — ' + evt.hint : ''));
      process.exit(1);
    }
  }
}

line('\n— الإجابة —\n' + answer.trim().slice(0, 900));
line('\n4) المصادر المستخدمة: ' + srcCount + ' مقطع');
line(srcCount > 0 ? '\n✅ كله تمام — الموديل بيقرا من ملفاتك.' : '\n⚠️ مفيش مصادر: زوّد ملفات في docs.');
