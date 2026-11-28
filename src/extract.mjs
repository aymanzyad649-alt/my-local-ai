import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const TEXT_EXT = new Set([
  '.txt', '.md', '.markdown', '.json', '.csv', '.tsv', '.log', '.srt', '.vtt',
  '.html', '.htm', '.xml', '.yaml', '.yml', '.ini', '.rtf',
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.java', '.cs', '.cpp', '.c',
  '.h', '.sql', '.sh', '.ps1', '.css', '.php', '.rb', '.go', '.rs'
]);

export function fileHash(buffer) {
  return crypto.createHash('sha1').update(buffer).digest('hex');
}

function stripHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[ \t]+/g, ' ');
}

function cleanText(text) {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();
}

/** يستخرج النص من ملف على الديسك */
export async function extractFromPath(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const buffer = await fs.readFile(filePath);
  return extractFromBuffer(buffer, path.basename(filePath), ext);
}

export async function extractFromBuffer(buffer, name, ext = path.extname(name).toLowerCase()) {
  // الصيغ الثنائية الأول (فيها ملفات من غير بايتات صفرية زي PDF، فلازم نتأكد من الامتداد)
  if (ext === '.pdf') {
    try {
      const { extractText, getDocumentProxy } = await import('unpdf');
      const pdf = await getDocumentProxy(new Uint8Array(buffer));
      const { text, totalPages } = await extractText(pdf, { mergePages: true });
      return { text: cleanText(String(text || '')), kind: 'pdf', pages: totalPages };
    } catch (err) {
      throw new Error(
        'مش قادر أقرا PDF (' + name + '). لو الملف صورة ممسوحة (سكانر) محتاج OCR. — ' + err.message
      );
    }
  }

  if (ext === '.docx') {
    try {
      const mammoth = await import('mammoth');
      const result = await (mammoth.default || mammoth).extractRawText({ buffer });
      return { text: cleanText(result.value || ''), kind: 'docx' };
    } catch (err) {
      throw new Error('مش قادر أقرا DOCX (' + name + '). شغّل: npm install  — ' + err.message);
    }
  }

  if (ext === '.doc') {
    throw new Error('صيغة .doc القديمة مش مدعومة، حوّل الملف لـ .docx أو .pdf');
  }

  if (TEXT_EXT.has(ext) || buffer.subarray(0, 4096).indexOf(0) === -1) {
    let text = buffer.toString('utf8');
    if (ext === '.html' || ext === '.htm' || ext === '.xml') text = stripHtml(text);
    return { text: cleanText(text), kind: 'text' };
  }

  throw new Error('نوع الملف غير مدعوم: ' + ext);
}
