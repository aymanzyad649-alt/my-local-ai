/** عميل بسيط لواجهة Ollama المحلية */

export class OllamaError extends Error {
  constructor(message, hint) {
    super(message);
    this.hint = hint;
  }
}

function friendly(status, body) {
  if (status === 404 || /not found/i.test(body)) {
    return new OllamaError(
      'الموديل مش متحمّل على جهازك لسه.',
      'شغّل:  ollama pull ' + 'bge-m3  (للـ embeddings) أو موديل الشات من الإعدادات.'
    );
  }
  return new OllamaError('فشل الاتصال بـ Ollama: ' + body.slice(0, 300), 'اتأكد إن Ollama شغّال.');
}

async function req(host, path, opts = {}) {
  let res;
  try {
    res = await fetch(host.replace(/\/$/, '') + path, opts);
  } catch (err) {
    throw new OllamaError('مش قادر أوصل لـ Ollama على ' + host, 'شغّل Ollama من قائمة Start أو نفّذ: ollama serve');
  }
  if (!res.ok) throw friendly(res.status, await res.text().catch(() => ''));
  return res;
}

export async function listModels(host) {
  const res = await req(host, '/api/tags', { signal: AbortSignal.timeout(5000) });
  const data = await res.json();
  return (data.models || []).map((m) => ({
    name: m.name,
    size: m.size,
    family: m.details?.family,
    params: m.details?.parameter_size
  }));
}

export async function embed(host, model, inputs) {
  const res = await req(host, '/api/embed', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, input: inputs, truncate: true, keep_alive: '30m' }),
    signal: AbortSignal.timeout(180000)
  });
  const data = await res.json();
  if (!Array.isArray(data.embeddings)) {
    throw new OllamaError('رد غير متوقع من موديل الـ embeddings', 'جرّب: ollama pull ' + model);
  }
  return data.embeddings;
}

export async function* chatStream(host, model, messages, options = {}, signal) {
  const res = await req(host, '/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, messages, stream: true, options, keep_alive: '30m' }),
    signal
  });

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  async function* iterate() {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        let obj;
        try {
          obj = JSON.parse(line);
        } catch {
          continue;
        }
        if (obj.message?.content) yield obj.message.content;
        if (obj.done) return;
      }
    }
  }

  yield* iterate();
}

export async function health(host) {
  try {
    const res = await req(host, '/api/version', { signal: AbortSignal.timeout(4000) });
    const data = await res.json();
    return { ok: true, version: data.version };
  } catch (err) {
    return { ok: false, error: err.message, hint: err.hint };
  }
}
