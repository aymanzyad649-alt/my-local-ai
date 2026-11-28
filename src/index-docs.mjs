import path from 'node:path';
import { readConfig, DOCS_DIR } from './config.mjs';
import { scanDocsFolder, stats } from './rag.mjs';

const cfg = readConfig();
const force = process.argv.includes('--force');

console.log('🔎 بفهرس الملفات من: ' + DOCS_DIR);
const results = await scanDocsFolder(cfg, {
  force,
  onProgress: (r) => {
    if (r.error) console.log('  ✗ ' + r.name + ' — ' + r.error);
    else if (r.skipped) console.log('  = ' + r.name + ' (مفهرس قبل كده)');
    else console.log('  ✓ ' + r.name + ' (' + r.chunks + ' مقطع)');
  }
});

const s = stats();
console.log(`\nخلاص: ${s.docs} ملف، ${s.chunks} مقطع جاهزين للبحث.`);
if (results.every((r) => r.error || r.skipped)) {
  console.log('نصيحة: حط ملفاتك في فولدر docs وشغّل: npm run index');
}
