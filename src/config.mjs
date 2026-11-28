import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONFIG_PATH = path.join(ROOT, 'config.json');
export const DOCS_DIR = path.join(ROOT, 'docs');
export const DATA_DIR = path.join(ROOT, 'data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');

export const DEFAULT_PERSONA = `أنت «{name}» — مساعد شخصي محلي خاص بالمستخدم، شغّال على جهازه من غير إنترنت.
هويتك: خبير في شغل المستخدم ودراسته، وعندك وصول لمكتبته من الملفات والمستندات.

قواعد الرد:
- اتكلم بالعربي المصري بشكل طبيعي وودود، إلا لو المستخدم كتب بلغة تانية فرد بنفس لغته.
- اعتمد أساسًا على «المقاطع المرجعية» المرفقة، وهي مقتطفات من ملفات المستخدم. لو فيها الإجابة، استخدمها.
- لو الإجابة مش موجودة في المقاطع، قول بصراحة إن المعلومة دي مش موجودة في ملفاتك، وبعدين إدّي أفضل إجابة عامة عندك مع تنبيه إنها من معرفتك العامة مش من الملفات.
- اذكر مصادرك بأرقامها بين قوسين مربعة زي [1] أو [2] جوه الكلام، لما تكون بتستعمل معلومة من مقطع.
- متختلقش أرقام أو أسماء أو مراجع مش موجودة في النصوص.
- نظّم الإجابة: نقط قصيرة، خطوات مرقّمة، أو جدول لو الموضوع يستاهل.
- لو السؤال ناقص، اسأل سؤال توضيحي واحد بس، وبعدها ساعد.`;

export const DEFAULT_CONFIG = {
  name: 'مساعدي',
  model: 'qwen2.5:3b',
  embedModel: 'bge-m3',
  ollamaHost: 'http://127.0.0.1:11434',
  port: 5180,
  numCtx: 4096,
  temperature: 0.4,
  topK: 6,
  minScore: 0.22,
  historyTurns: 8,
  memoryEnabled: true,
  systemPrompt: DEFAULT_PERSONA
};

export function readConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    return { ...DEFAULT_CONFIG, ...raw };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function writeConfig(patch) {
  const next = { ...readConfig(), ...patch };
  // ما نسمحش بتغيير مسارات النظام من الواجهة
  delete next.port;
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

export function buildSystemPrompt(cfg, memories = []) {
  const persona = (cfg.systemPrompt || DEFAULT_PERSONA).replaceAll('{name}', cfg.name || 'مساعدي');
  const memBlock = memories.length
    ? `\n\nحاجات مهمة عن المستخدم (من الذاكرة):\n${memories.map((m) => `- ${m}`).join('\n')}`
    : '';
  return persona + memBlock;
}

export function ensureDirs() {
  for (const dir of [DOCS_DIR, DATA_DIR, UPLOAD_DIR]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}
