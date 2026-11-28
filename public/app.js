const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const state = {
  convId: null,
  convs: [],
  cfg: null,
  models: [],
  sending: false,
  messages: []
};

/* ---------------- helpers ---------------- */

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'content-type': 'application/json' },
    ...opts
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { error: text };
  }
  if (!res.ok) throw new Error(data.error || 'خطأ في السيرفر');
  return data;
}

function toast(msg, isError = false) {
  const el = $('#toast');
  el.textContent = msg;
  el.className = 'toast show' + (isError ? ' err' : '');
  clearTimeout(el._t);
  el._t = setTimeout(() => (el.className = 'toast'), 3200);
}

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function fmtSize(bytes) {
  if (!bytes) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return (bytes / Math.pow(1024, i)).toFixed(i ? 1 : 0) + ' ' + u[i];
}

/* ---------------- markdown بسيط وآمن ---------------- */

function md(src) {
  const blocks = [];
  let text = String(src).replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    blocks.push(`<pre><code>${esc(code.replace(/\n$/, ''))}</code></pre>`);
    return `\u0000B${blocks.length - 1}\u0000`;
  });

  text = esc(text);
  text = text.replace(/\u0000B(\d+)\u0000/g, (_, i) => blocks[Number(i)]);

  text = text.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  text = text.replace(/^###\s+(.+)$/gm, '<h4>$1</h4>');
  text = text.replace(/^##\s+(.+)$/gm, '<h3>$1</h3>');
  text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  text = text.replace(/\[(\d+)\]/g, '<span class="cite">$1</span>');
  text = text.replace(
    /(https?:\/\/[^\s<]+)/g,
    '<a href="$1" target="_blank" rel="noreferrer">$1</a>'
  );

  const lines = text.split('\n');
  const out = [];
  let list = null;
  const closeList = () => {
    if (list) {
      out.push(`</${list}>`);
      list = null;
    }
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      closeList();
      continue;
    }
    if (/^<h[34]>/.test(line) || /^<pre>/.test(line)) {
      closeList();
      out.push(line);
      continue;
    }
    const ul = line.match(/^[-*•]\s+(.*)$/);
    const ol = line.match(/^(\d+)[.)]\s+(.*)$/);
    if (ul) {
      if (list !== 'ul') {
        closeList();
        out.push('<ul>');
        list = 'ul';
      }
      out.push(`<li>${ul[1]}</li>`);
    } else if (ol) {
      if (list !== 'ol') {
        closeList();
        out.push('<ol>');
        list = 'ol';
      }
      out.push(`<li>${ol[2]}</li>`);
    } else {
      closeList();
      out.push(`<p>${line}</p>`);
    }
  }
  closeList();
  return out.join('');
}

/* ---------------- الرسم ---------------- */

function emptyState() {
  const facts = [
    ['اسأل عن ملفاتي', 'قولي إيه اللي في ملاحظاتي عن المشروع الفلاني'],
    ['لخّص لي', 'لخّص لي المستندات اللي في docs'],
    ['اشرح', 'اشرحلي مفهوم من اللي في ملفات الدراسة'],
    ['ساعدني أكتب', 'اكتبلي إيميل مبني على المعلومات اللي في ملفاتي']
  ];
  return `<div class="empty">
    <div class="big">🧠</div>
    <h2>أهلاً ${esc(state.cfg?.name || '')} </h2>
    <p>أنا موديلك المحلي. اسألني في أي حاجة، ولو حطيت ملفاتك في فولدر <code>docs</code> هكون خبير فيها — كل ده من غير إنترنت.</p>
    <div class="cards">
      ${facts.map(([t, d]) => `<button class="card" data-prompt="${esc(d)}">${esc(t)}<span>${esc(d)}</span></button>`).join('')}
    </div>
  </div>`;
}

function sourcesHtml(list) {
  if (!list || !list.length) return '';
  return `<details class="sources">
    <summary>📎 ${list.length} مقطع من ملفاتك اتستخدم في الإجابة</summary>
    <div class="chips">
      ${list
        .map(
          (s) => `<button class="chip" data-src="${esc(encodeURIComponent(s.text))}" title="${esc(s.docName)}">
            <b>[${s.n}]</b>${esc(s.docName)}
          </button>`
        )
        .join('')}
    </div>
    <div class="chunk-preview" hidden style="margin-top:8px;color:var(--muted);font-size:12.5px;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:10px 12px;white-space:pre-wrap"></div>
  </details>`;
}

function msgHtml(m) {
  const isUser = m.role === 'user';
  const sources = typeof m.sources === 'string' ? JSON.parse(m.sources) : m.sources;
  return `<div class="msg ${isUser ? 'user' : 'assistant'}">
    <div class="avatar">${isUser ? '🧑' : '🧠'}</div>
    <div class="body">
      <div class="role">${isUser ? 'إنت' : esc(state.cfg?.name || 'المساعد')}</div>
      <div class="bubble">${md(m.content)}</div>
      ${isUser ? '' : sourcesHtml(sources)}
    </div>
  </div>`;
}

function renderMessages() {
  const box = $('#messages');
  if (!state.messages.length) {
    box.innerHTML = emptyState();
    return;
  }
  box.innerHTML = state.messages.map(msgHtml).join('');
  box.scrollTop = box.scrollHeight;
}

function appendMessage(m) {
  state.messages.push(m);
  const box = $('#messages');
  if (state.messages.length === 1) box.innerHTML = '';
  box.insertAdjacentHTML('beforeend', msgHtml(m));
  box.scrollTop = box.scrollHeight;
}

function renderConvs() {
  const box = $('#convList');
  box.innerHTML = state.convs
    .map(
      (c) => `<div class="conv-item ${c.id === state.convId ? 'active' : ''}" data-id="${c.id}">
        <span>${esc(c.title)}</span>
        <button class="del" data-del="${c.id}" title="حذف">🗑</button>
      </div>`
    )
    .join('');
}

/* ---------------- تحميل البيانات ---------------- */

async function loadHealth() {
  try {
    const h = await api('/api/health');
    state.models = h.models.map((m) => m.name);
    const st = $('#status');
    const hasChat = state.models.some((m) => m === h.config.model || m.startsWith(h.config.model.split(':')[0]));
    if (!h.ollama.ok) {
      st.className = 'status bad';
      $('#statusText').textContent = 'Ollama مش شغّال';
    } else if (!hasChat) {
      st.className = 'status bad';
      $('#statusText').textContent = 'الموديل ' + h.config.model + ' مش متحمّل';
    } else {
      st.className = 'status ok';
      $('#statusText').textContent = h.config.model + ' · Ollama ' + h.ollama.version;
    }
    $('#hintDocs').textContent = `${h.stats.docs} ملف مفهرس · ${h.stats.chunks} مقطع`;
    return h;
  } catch {
    $('#status').className = 'status bad';
    $('#statusText').textContent = 'السيرفر مش متاح';
    return null;
  }
}

async function loadConversations() {
  state.convs = await api('/api/conversations');
  renderConvs();
}

async function openConversation(id) {
  state.convId = id;
  const msgs = await api('/api/conversations/' + id + '/messages');
  state.messages = msgs;
  const conv = state.convs.find((c) => c.id === id);
  $('#chatTitle').textContent = conv?.title || 'محادثة';
  renderMessages();
  renderConvs();
  $('#sidebar').classList.remove('open');
}

function newChat() {
  state.convId = null;
  state.messages = [];
  $('#chatTitle').textContent = 'محادثة جديدة';
  renderMessages();
  renderConvs();
  $('#input').focus();
}

/* ---------------- الإرسال ---------------- */

let currentController = null;

async function send(text) {
  if (!text.trim() || state.sending) return;
  if (!state.convId && !state.messages.length) state.messages = [];

  state.sending = true;
  $('#send').disabled = false;
  $('#send').textContent = '⏹';
  $('#input').value = '';
  autoGrow();
  appendMessage({ role: 'user', content: text });

  const box = $('#messages');
  const holder = document.createElement('div');
  holder.className = 'msg assistant';
  holder.innerHTML = `<div class="avatar">🧠</div>
    <div class="body">
      <div class="role">${esc(state.cfg?.name || 'المساعد')}</div>
      <div class="bubble"><div class="typing"><i></i><i></i><i></i></div></div>
      <div class="src-slot"></div>
    </div>`;
  box.appendChild(holder);
  box.scrollTop = box.scrollHeight;
  const bubble = $('.bubble', holder);
  const srcSlot = $('.src-slot', holder);

  let answer = '';
  let sources = [];
  currentController = new AbortController();
  const controller = currentController;

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ convId: state.convId, text }),
      signal: controller.signal
    });

    if (!res.ok || !res.body) {
      const msg = await res.text();
      throw new Error(msg.slice(0, 200));
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let first = true;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let sep;
      while ((sep = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        for (const line of block.split('\n')) {
          if (!line.startsWith('data: ')) continue;
          let evt;
          try {
            evt = JSON.parse(line.slice(6));
          } catch {
            continue;
          }
          if (evt.type === 'conv') {
            if (!state.convId) state.convId = evt.convId;
          } else if (evt.type === 'sources') {
            sources = evt.items || [];
            if (sources.length) srcSlot.innerHTML = sourcesHtml(sources);
          } else if (evt.type === 'token') {
            if (first) {
              bubble.innerHTML = '';
              first = false;
            }
            answer += evt.text;
            bubble.innerHTML = md(answer);
            box.scrollTop = box.scrollHeight;
          } else if (evt.type === 'warn') {
            toast(evt.message, true);
          } else if (evt.type === 'error') {
            throw new Error(evt.message + (evt.hint ? ' — ' + evt.hint : ''));
          } else if (evt.type === 'done') {
            if (evt.sources) {
              sources = evt.sources;
              srcSlot.innerHTML = sourcesHtml(sources);
            }
            const meta = document.createElement('div');
            meta.className = 'muted';
            meta.style.marginTop = '6px';
            meta.style.fontSize = '11px';
            meta.textContent = `${evt.tokens || 0} chunk · ${(evt.ms / 1000).toFixed(1)}s`;
            holder.querySelector('.body').appendChild(meta);
          }
        }
      }
    }

    state.messages.push({ role: 'assistant', content: answer, sources });
    await loadConversations();
    const c = state.convs.find((x) => x.id === state.convId);
    if (c) $('#chatTitle').textContent = c.title;
  } catch (err) {
    if (err.name === 'AbortError') {
      if (answer) {
        bubble.innerHTML = md(answer) + '<p class="muted">⏹ اتوقف</p>';
        state.messages.push({ role: 'assistant', content: answer, sources });
      } else {
        holder.remove();
      }
    } else {
      bubble.innerHTML = `<p style="color:var(--danger)">⚠️ ${esc(err.message)}</p>
      <p class="muted">اتأكد إن Ollama شغّال وإن الموديل متحمّل، أو جرّب موديل تاني من الإعدادات.</p>`;
      toast(err.message, true);
    }
  } finally {
    state.sending = false;
    currentController = null;
    $('#send').textContent = '➤';
    $('#send').disabled = false;
    $('#input').focus();
  }
}

/* ---------------- الدرج (ملفات/ذاكرة/إعدادات) ---------------- */

function openDrawer(title, html) {
  $('#drawerTitle').textContent = title;
  $('#drawerBody').innerHTML = html;
  $('#drawer').classList.add('open');
  $('#backdrop').classList.add('open');
}
function closeDrawer() {
  $('#drawer').classList.remove('open');
  $('#backdrop').classList.remove('open');
}

async function panelFiles() {
  openDrawer('📁 ملفاتي', '<p class="muted">بجيب الملفات…</p>');
  const docs = await api('/api/documents');
  const h = await api('/api/health');

  openDrawer(
    '📁 ملفاتي',
    `<div class="row">
      <button class="btn small primary" id="scanDocs">🔄 فهرسة فولدر docs</button>
      <button class="btn small" id="pickFiles">⬆️ ارفع ملف</button>
      <input type="file" id="fileInput" multiple hidden accept=".txt,.md,.pdf,.docx,.json,.csv,.html,.log" />
    </div>
    <div class="drop" id="drop">اسحب الملفات هنا (PDF / DOCX / TXT / MD / CSV)</div>
    <p class="muted">${h.stats.docs} ملف · ${h.stats.chunks} مقطع · ${fmtSize(h.stats.bytes)}<br>
    حط الملفات كمان في الفولدر <code>docs</code> جوه المشروع وبعدين اضغط فهرسة.</p>
    <div class="hr"></div>
    <div class="doc-list">
      ${
        docs.length
          ? docs
              .map(
                (d) => `<div class="doc-row">
          <div style="min-width:0">
            <div class="name" title="${esc(d.name)}">${esc(d.name)}</div>
            <div class="meta">${d.chunks} مقطع · ${fmtSize(d.size)}</div>
          </div>
          <button class="btn small danger" data-deldoc="${d.id}">حذف</button>
        </div>`
              )
              .join('')
          : '<p class="muted">مفيش ملفات مفهرسة لسه.</p>'
      }
    </div>`
  );

  $('#scanDocs').onclick = async (e) => {
    e.target.disabled = true;
    e.target.textContent = 'بفهرس…';
    try {
      const r = await api('/api/documents/scan', { method: 'POST', body: '{}' });
      const ok = r.results.filter((x) => !x.error).length;
      toast(`تم فهرسة ${ok} ملف`);
      await panelFiles();
      loadHealth();
    } catch (err) {
      toast(err.message, true);
      e.target.disabled = false;
      e.target.textContent = '🔄 فهرسة فولدر docs';
    }
  };

  const input = $('#fileInput');
  $('#pickFiles').onclick = () => input.click();
  input.onchange = () => uploadFiles([...input.files]);

  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach((ev) =>
    drop.addEventListener(ev, (e) => {
      e.preventDefault();
      drop.classList.add('over');
    })
  );
  ['dragleave', 'drop'].forEach((ev) =>
    drop.addEventListener(ev, (e) => {
      e.preventDefault();
      drop.classList.remove('over');
    })
  );
  drop.addEventListener('drop', (e) => uploadFiles([...e.dataTransfer.files]));

  $$('[data-deldoc]').forEach((b) => {
    b.onclick = async () => {
      await api('/api/documents/' + b.dataset.deldoc, { method: 'DELETE' });
      panelFiles();
      loadHealth();
    };
  });
}

async function uploadFiles(files) {
  if (!files.length) return;
  let ok = 0;
  for (const file of files) {
    try {
      toast('برفع: ' + file.name);
      const base64 = await toBase64(file);
      await api('/api/documents', {
        method: 'POST',
        body: JSON.stringify({ name: file.name, base64 })
      });
      ok++;
    } catch (err) {
      toast(file.name + ': ' + err.message, true);
    }
  }
  if (ok) toast(`تمت إضافة ${ok} ملف`);
  await panelFiles();
  loadHealth();
}

function toBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

async function panelMemory() {
  const mems = await api('/api/memories');
  openDrawer(
    '🧠 ذاكرة الموديل',
    `<p class="muted">الحاجات دي الموديل بيفتكرها عنك في كل محادثة، وبيتعلّمها لوحده من كلامك.</p>
    <div class="field">
      <label>أضف حاجة جديدة يفتكرها</label>
      <div class="row">
        <input id="memText" placeholder="مثال: أنا بدرس هندسة وبحب الإجابات المختصرة" style="flex:1" />
        <button class="btn small primary" id="addMem">إضافة</button>
      </div>
    </div>
    <div class="hr"></div>
    <div class="mem-list">
      ${
        mems.length
          ? mems
              .map(
                (m) => `<div class="doc-row"><div class="name" style="white-space:normal">${esc(m.text)}</div>
        <button class="btn small danger" data-delmem="${m.id}">✕</button></div>`
              )
              .join('')
          : '<p class="muted">الذاكرة فاضية — كلّم الموديل شوية وهو هيتعلم.</p>'
      }
    </div>`
  );

  $('#addMem').onclick = async () => {
    const text = $('#memText').value.trim();
    if (!text) return;
    try {
      await api('/api/memories', { method: 'POST', body: JSON.stringify({ text }) });
      toast('اتحفظت');
      panelMemory();
    } catch (err) {
      toast(err.message, true);
    }
  };
  $$('[data-delmem]').forEach((b) => {
    b.onclick = async () => {
      await api('/api/memories/' + b.dataset.delmem, { method: 'DELETE' });
      panelMemory();
    };
  });
}

async function panelSettings() {
  const cfg = await api('/api/config');
  const models = state.models.length ? state.models : await api('/api/models');
  openDrawer(
    '⚙️ الإعدادات',
    `<div class="field">
      <label>اسم المساعد</label>
      <input id="cfgName" value="${esc(cfg.name)}" />
    </div>
    <div class="field">
      <label>موديل الشات</label>
      <select id="cfgModel">
        ${models.map((m) => `<option value="${esc(m)}" ${m === cfg.model ? 'selected' : ''}>${esc(m)}</option>`).join('')}
        ${models.includes(cfg.model) ? '' : `<option value="${esc(cfg.model)}" selected>${esc(cfg.model)} (مش متحمّل)</option>`}
      </select>
    </div>
    <div class="field">
      <label>موديل الـ embeddings (للبحث في الملفات)</label>
      <select id="cfgEmbed">
        ${models.map((m) => `<option value="${esc(m)}" ${m === cfg.embedModel ? 'selected' : ''}>${esc(m)}</option>`).join('')}
        ${models.includes(cfg.embedModel) ? '' : `<option value="${esc(cfg.embedModel)}" selected>${esc(cfg.embedModel)} (مش متحمّل)</option>`}
      </select>
    </div>
    <div class="row">
      <div class="field" style="flex:1">
        <label>الإبداع (temperature): ${cfg.temperature}</label>
        <input id="cfgTemp" type="range" min="0" max="1" step="0.05" value="${cfg.temperature}" />
      </div>
      <div class="field" style="flex:1">
        <label>عدد مقاطع المصادر: ${cfg.topK}</label>
        <input id="cfgTopK" type="range" min="2" max="12" step="1" value="${cfg.topK}" />
      </div>
    </div>
    <div class="field">
      <label>سياق الموديل (num_ctx) — قلّله لو الذاكرة تعبانة</label>
      <select id="cfgCtx">
        ${[2048, 4096, 8192].map((n) => `<option value="${n}" ${n === cfg.numCtx ? 'selected' : ''}>${n}</option>`).join('')}
      </select>
    </div>
    <div class="field">
      <label>شخصية المساعد (System Prompt) — {name} بتتحول لاسم المساعد</label>
      <textarea id="cfgPrompt">${esc(cfg.systemPrompt)}</textarea>
    </div>
    <div class="row">
      <button class="btn primary" id="saveCfg">حفظ</button>
      <button class="btn" id="resetPrompt">استرجاع الشخصية الافتراضية</button>
    </div>
    <div class="hr"></div>
    <p class="muted">عايز موديل تاني؟ من الترمينال: <code>ollama pull qwen2.5:7b</code> أو <code>gemma3:4b</code> أو <code>llama3.1:8b</code>.</p>`
  );

  $('#saveCfg').onclick = async () => {
    try {
      await api('/api/config', {
        method: 'PUT',
        body: JSON.stringify({
          name: $('#cfgName').value.trim() || 'مساعدي',
          model: $('#cfgModel').value,
          embedModel: $('#cfgEmbed').value,
          temperature: Number($('#cfgTemp').value),
          topK: Number($('#cfgTopK').value),
          numCtx: Number($('#cfgCtx').value),
          systemPrompt: $('#cfgPrompt').value
        })
      });
      state.cfg = await api('/api/config');
      $('#brandName').textContent = state.cfg.name;
      toast('اتحفظ ✅');
      loadHealth();
    } catch (err) {
      toast(err.message, true);
    }
  };
  $('#resetPrompt').onclick = () => {
    $('#cfgPrompt').value = '';
    toast('سيب الحقل فاضي واضغط حفظ = الشخصية الافتراضية');
  };
}

/* ---------------- الأحداث ---------------- */

function autoGrow() {
  const el = $('#input');
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 180) + 'px';
}

$('#composer').addEventListener('submit', (e) => {
  e.preventDefault();
  if (state.sending) {
    currentController?.abort();
    return;
  }
  send($('#input').value);
});
$('#input').addEventListener('input', autoGrow);
$('#input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    if (state.sending) {
      currentController?.abort();
      return;
    }
    send($('#input').value);
  }
});
$('#newChat').onclick = newChat;
$('#openFiles').onclick = panelFiles;
$('#openSettings').onclick = panelSettings;
$('#closeDrawer').onclick = closeDrawer;
$('#backdrop').onclick = closeDrawer;
$('#toggleSidebar').onclick = () => $('#sidebar').classList.toggle('open');

document.addEventListener('click', async (e) => {
  const nav = e.target.closest('[data-panel]');
  if (nav) {
    const p = nav.dataset.panel;
    if (p === 'files') panelFiles();
    if (p === 'memory') panelMemory();
    if (p === 'settings') panelSettings();
    $('#sidebar').classList.remove('open');
    return;
  }
  const card = e.target.closest('[data-prompt]');
  if (card) {
    send(decodeURIComponent(card.dataset.prompt));
    return;
  }
  const conv = e.target.closest('.conv-item');
  if (conv && !e.target.closest('[data-del]')) {
    openConversation(conv.dataset.id);
    return;
  }
  const del = e.target.closest('[data-del]');
  if (del) {
    await api('/api/conversations/' + del.dataset.del, { method: 'DELETE' });
    if (state.convId === del.dataset.del) newChat();
    await loadConversations();
    return;
  }
  const chip = e.target.closest('[data-src]');
  if (chip) {
    const preview = chip.closest('.sources').querySelector('.chunk-preview');
    preview.textContent = decodeURIComponent(chip.dataset.src);
    preview.hidden = !preview.hidden ? true : false;
  }
});

/* ---------------- بدء التشغيل ---------------- */

(async function init() {
  try {
    state.cfg = await api('/api/config');
    $('#brandName').textContent = state.cfg.name;
    document.title = state.cfg.name + ' — موديل محلي';
  } catch {}
  await loadHealth();
  await loadConversations();
  newChat();
  setInterval(loadHealth, 30000);
})();
