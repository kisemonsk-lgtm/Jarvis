/* Jarvis — interface e cérebro (compartilhado entre PC e Android) */
{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/* ---------- Ponte com o aparelho ---------- */
const N = (() => {
  if (window.jarvisNative) return window.jarvisNative;               // PC (Electron)
  if (window.AndroidJarvis) {                                           // Android
    const A = window.AndroidJarvis, wait = {};
    let seq = 0;
    window.__nb = (id, res) => { const w = wait[id]; if (w) { delete wait[id]; w(res); } };
    const call = (fn, ...a) => new Promise(r => { const id = 'c' + (++seq); wait[id] = r; A[fn](id, ...a); });
    return {
      platform: 'android',
      http: async req => JSON.parse(await call('http', JSON.stringify(req))),
      listen: () => call('listen'),
      speak: (t, rate) => A.speak(t, rate || 1),
      stopSpeak: () => A.stopSpeak(),
      openUrl: u => A.openUrl(u),
      notify: (t, b) => A.toast(t + (b ? ': ' + b : '')),
      tool: async (name, args) => call('tool', name, JSON.stringify(args || {})),
      version: () => A.version()
    };
  }
  return {                                                              // navegador comum (teste)
    platform: 'web',
    http: async req => { const r = await fetch(req.url, {method: req.method || 'GET', headers: req.headers, body: req.body}); return {status: r.status, text: await r.text()}; },
    openUrl: u => window.open(u, '_blank'),
    notify: (t, b) => console.log(t, b),
    tool: async n => 'Ferramenta indisponível aqui.',
    version: () => 'web'
  };
})();
const PLAT = N.platform;
if (PLAT === 'pc') document.body.classList.add('pc');

/* ---------- Armazenamento ---------- */
const LS = {
  get(k, d) { try { const v = localStorage.getItem('jv.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('jv.' + k, JSON.stringify(v)); } catch {} }
};
const S = Object.assign({
  name: '', mode: 'auto', prov: 'groq', model: '', keys: {}, custombase: '',
  speak: true, voice: '', rate: 1.1, hotkey: 'F9', notch: true, startup: false, autosend: false
}, LS.get('settings', {}));
const saveS = () => { LS.set('settings', S); if (N.applySettings) N.applySettings({hotkey: S.hotkey, notch: S.notch, startup: S.startup, autosend: S.autosend}); };
let history = LS.get('history', []);   // [{r:'u'|'a', t}]
let mems = LS.get('mems', []);

/* ---------- Provedores de IA (todos no formato OpenAI) ---------- */
const PROV = {
  groq:       {n: 'Groq (grátis)',      base: 'https://api.groq.com/openai/v1',                          pref: ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'moonshotai/kimi-k2-instruct-0905', 'openai/gpt-oss-20b']},
  gemini:     {n: 'Gemini (grátis)',    base: 'https://generativelanguage.googleapis.com/v1beta/openai'},
  openrouter: {n: 'OpenRouter',         base: 'https://openrouter.ai/api/v1'},
  openai:     {n: 'ChatGPT (OpenAI)',   base: 'https://api.openai.com/v1',  pref: ['gpt-5-mini', 'gpt-4.1-mini', 'gpt-4o-mini']},
  anthropic:  {n: 'Claude (Anthropic)', base: 'https://api.anthropic.com/v1'},
  xai:        {n: 'Grok (xAI)',         base: 'https://api.x.ai/v1'},
  deepseek:   {n: 'DeepSeek',           base: 'https://api.deepseek.com/v1', pref: ['deepseek-chat']},
  mistral:    {n: 'Mistral',            base: 'https://api.mistral.ai/v1',   pref: ['mistral-large-latest', 'mistral-small-latest']},
  custom:     {n: 'Outra (compatível)', base: ''}
};
const AUTO_ORDER = ['groq', 'gemini', 'openrouter', 'openai', 'anthropic', 'xai', 'deepseek', 'mistral', 'custom'];
const baseOf = p => p === 'custom' ? (S.custombase || '').replace(/\/+$/, '') : PROV[p].base;

async function listModels(p) {
  const cache = LS.get('models.' + p, null);
  if (cache && Date.now() - cache.at < 864e5 && cache.key === S.keys[p]) return cache.ids;
  const r = await N.http({url: baseOf(p) + '/models', headers: authHeaders(p)});
  if (r.status !== 200) throw new Error('modelos ' + r.status);
  const ids = (JSON.parse(r.text).data || []).map(m => String(m.id).replace(/^models\//, ''));
  LS.set('models.' + p, {at: Date.now(), key: S.keys[p], ids});
  return ids;
}
const verNum = id => (id.match(/(\d+(?:\.\d+)?)/) || [0, 0])[1] * 1;
function pickModel(p, ids) {
  const bad = /whisper|guard|tts|orpheus|embed|image|vision-only|audio|live|moderation|prompt|transcri|realtime|dall|search|computer/i;
  const ok = ids.filter(i => !bad.test(i));
  for (const pr of PROV[p].pref || []) if (ok.includes(pr)) return pr;
  if (p === 'gemini') {
    const fl = ok.filter(i => /^gemini-\d/.test(i) && /flash/.test(i) && !/lite|8b|exp|thinking/.test(i));
    fl.sort((a, b) => (verNum(b) - verNum(a)) || (/preview/.test(a) - /preview/.test(b)));
    if (fl[0]) return fl[0];
  }
  if (p === 'openrouter') {
    const fr = ok.filter(i => /:free$/.test(i));
    return fr.find(i => /gpt-oss-120b/.test(i)) || fr.find(i => /llama-3\.3-70b/.test(i)) || fr.find(i => /deepseek|qwen|gemini/.test(i)) || fr[0] || 'openrouter/auto';
  }
  if (p === 'anthropic') { const s = ok.filter(i => /sonnet/.test(i)).sort(); return s[s.length - 1] || ok[0]; }
  if (p === 'xai') return ok.find(i => /fast/.test(i)) || ok.find(i => /grok/.test(i)) || ok[0];
  return ok[0];
}
async function modelFor(p) {
  if (S.mode === 'fixed' && p === S.prov && S.model) return S.model;
  return pickModel(p, await listModels(p));
}
function authHeaders(p) {
  const h = {'Content-Type': 'application/json', 'Authorization': 'Bearer ' + (S.keys[p] || '')};
  if (p === 'openrouter') { h['HTTP-Referer'] = 'https://jarvis.local'; h['X-Title'] = 'Jarvis'; }
  if (p === 'anthropic') { h['x-api-key'] = S.keys[p] || ''; h['anthropic-version'] = '2023-06-01'; }
  return h;
}
function provOrder() {
  const has = p => S.keys[p] && (p !== 'custom' || S.custombase);
  if (S.mode === 'fixed') return [S.prov, ...AUTO_ORDER.filter(p => p !== S.prov)].filter(has);
  return AUTO_ORDER.filter(has);
}
async function chatOnce(p, model, messages, tools) {
  const body = {model, messages, temperature: 0.4};
  if (tools && tools.length) { body.tools = tools; body.tool_choice = 'auto'; }
  if (p === 'groq' && /gpt-oss/.test(model)) body.reasoning_effort = 'low';
  const r = await N.http({url: baseOf(p) + '/chat/completions', method: 'POST', headers: authHeaders(p), body: JSON.stringify(body)});
  if (r.status !== 200) { const e = new Error(p + ' ' + r.status + ': ' + (r.text || '').slice(0, 200)); e.status = r.status; throw e; }
  const j = JSON.parse(r.text);
  const msg = j.choices && j.choices[0] && j.choices[0].message;
  if (!msg) throw new Error(p + ': resposta vazia');
  return msg;
}

/* ---------- Ferramentas do agente ---------- */
const fn = (name, description, props = {}, req = []) => ({type: 'function', function: {name, description, parameters: {type: 'object', properties: props, required: req}}});
const str = d => ({type: 'string', description: d});
const num = d => ({type: 'number', description: d});
const TOOLS_COMMON = [
  fn('abrir_site', 'Abre um site no navegador.', {url: str('endereço completo, ex.: https://youtube.com')}, ['url']),
  fn('pesquisar', 'Pesquisa algo na internet e abre os resultados.', {texto: str('o que pesquisar'), onde: {type: 'string', enum: ['google', 'youtube', 'maps'], description: 'onde pesquisar'}}, ['texto']),
  fn('mandar_whatsapp', 'Abre o WhatsApp com uma mensagem pronta para um contato salvo ou número.', {contato: str('nome do contato salvo ou número com DDD'), mensagem: str('texto da mensagem')}, ['contato', 'mensagem']),
  fn('lembrete', 'Avisa o usuário depois de alguns minutos (com o Jarvis aberto).', {minutos: num('daqui a quantos minutos'), texto: str('o que lembrar')}, ['minutos', 'texto']),
  fn('guardar_memoria', 'Guarda um fato duradouro sobre o usuário que ele pediu para lembrar.', {fato: str('o fato, curto')}, ['fato'])
];
const TOOLS_PC = [
  fn('abrir_programa', 'Abre um programa ou app instalado no PC (ex.: bloco de notas, calculadora, Chrome, Spotify, Blender, Roblox Studio, WhatsApp, configurações, gerenciador de tarefas).', {nome: str('nome do programa')}, ['nome']),
  fn('abrir_pasta', 'Abre uma pasta do usuário.', {pasta: {type: 'string', enum: ['downloads', 'documentos', 'area de trabalho', 'imagens', 'musicas', 'videos']}}, ['pasta']),
  fn('volume', 'Muda o volume do PC.', {acao: {type: 'string', enum: ['aumentar', 'diminuir', 'mudo']}, vezes: num('quantos passos de 2%, padrão 5')}, ['acao']),
  fn('midia', 'Controla música ou vídeo tocando.', {acao: {type: 'string', enum: ['tocar_pausar', 'proxima', 'anterior']}}, ['acao']),
  fn('info_pc', 'Mostra uso de memória, disco, processador e há quanto tempo o PC está ligado.'),
  fn('otimizar_pc', 'Limpa arquivos temporários, cache DNS e opcionalmente a lixeira.', {lixeira: {type: 'boolean', description: 'esvaziar a lixeira também'}}),
  fn('energia', 'Bloqueia, suspende, desliga ou reinicia o PC, ou cancela um desligamento.', {acao: {type: 'string', enum: ['bloquear', 'suspender', 'desligar', 'reiniciar', 'cancelar']}}, ['acao'])
];
const TOOLS_ANDROID = [
  fn('abrir_app', 'Abre um app instalado no celular (ex.: WhatsApp, YouTube, Instagram, câmera, Spotify).', {nome: str('nome do app')}, ['nome']),
  fn('ligar', 'Abre o discador com um número para ligar.', {numero: str('número com DDD')}, ['numero']),
  fn('alarme', 'Cria um alarme no relógio do celular.', {hora: num('0 a 23'), minuto: num('0 a 59'), texto: str('nome do alarme')}, ['hora', 'minuto']),
  fn('timer', 'Cria um timer no relógio do celular.', {segundos: num('duração em segundos'), texto: str('nome')}, ['segundos']),
  fn('lanterna', 'Liga ou desliga a lanterna.', {ligar: {type: 'boolean'}}, ['ligar'])
];
const TOOLS = TOOLS_COMMON.concat(PLAT === 'pc' ? TOOLS_PC : PLAT === 'android' ? TOOLS_ANDROID : []);
const CONFIRM = {
  otimizar_pc: a => 'Limpar arquivos temporários e cache' + (a.lixeira ? ' e ESVAZIAR A LIXEIRA' : '') + '?',
  energia: a => ['desligar', 'reiniciar', 'suspender'].includes(a.acao) ? `${a.acao[0].toUpperCase() + a.acao.slice(1)} o PC agora?` : null
};

function parseContacts() {
  const out = {};
  for (const ln of (LS.get('contacts', '') || '').split('\n')) {
    const m = ln.split('=');
    if (m.length >= 2) out[m[0].trim().toLowerCase()] = m.slice(1).join('=').replace(/\D/g, '');
  }
  return out;
}
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
function phoneOf(c) {
  const cs = parseContacts(), k = norm(c);
  let n = null;
  for (const [name, ph] of Object.entries(cs)) if (norm(name) === k) n = ph;
  if (!n) for (const [name, ph] of Object.entries(cs)) if (norm(name).includes(k) || k.includes(norm(name))) n = ph;
  if (!n && /\d{8,}/.test(String(c).replace(/\D/g, ''))) n = String(c).replace(/\D/g, '');
  if (!n) return null;
  if (n.length <= 11) n = '55' + n;           // número brasileiro sem código do país
  return n;
}

async function runTool(name, a) {
  a = a || {};
  if (CONFIRM[name]) { const q = CONFIRM[name](a); if (q && !(await ask(q))) return 'O usuário cancelou.'; }
  switch (name) {
    case 'abrir_site': { let u = String(a.url || ''); if (!/^https?:\/\//.test(u)) u = 'https://' + u; N.openUrl(u); return 'Site aberto: ' + u; }
    case 'pesquisar': {
      const q = encodeURIComponent(a.texto || '');
      const u = a.onde === 'youtube' ? 'https://www.youtube.com/results?search_query=' + q : a.onde === 'maps' ? 'https://www.google.com/maps/search/' + q : 'https://www.google.com/search?q=' + q;
      N.openUrl(u); return 'Pesquisa aberta.';
    }
    case 'mandar_whatsapp': {
      const ph = phoneOf(a.contato);
      if (!ph) return `Contato "${a.contato}" não está salvo. Peça o número ou diga para salvar em Memória > Contatos.`;
      const t = encodeURIComponent(a.mensagem || '');
      if (PLAT === 'pc') return await N.tool('whatsapp', {phone: ph, text: a.mensagem || ''});
      N.openUrl(`https://wa.me/${ph}?text=${t}`);
      return 'WhatsApp aberto com a mensagem pronta; o usuário só precisa tocar em enviar.';
    }
    case 'lembrete': {
      const min = Math.max(0.1, +a.minutos || 1);
      setTimeout(() => { N.notify('Lembrete do Jarvis', a.texto); say('Lembrete: ' + a.texto); addMsg('a', '⏰ Lembrete: ' + a.texto); }, min * 60000);
      return `Lembrete marcado para daqui a ${min} minuto(s).`;
    }
    case 'guardar_memoria': { const f = String(a.fato || '').trim(); if (f) { mems.push(f); LS.set('mems', mems); renderMems(); } return 'Guardado.'; }
    default: return await N.tool(name, a);
  }
}

/* ---------- Agente ---------- */
function systemPrompt() {
  const d = new Date();
  const when = d.toLocaleString('pt-BR', {weekday: 'long', day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit'});
  const where = PLAT === 'pc' ? 'no computador Windows do usuário' : PLAT === 'android' ? 'no celular Android do usuário' : 'num navegador';
  return [
    'Você é o Jarvis, assistente pessoal de IA' + (S.name ? ` de ${S.name}` : '') + `, rodando ${where}.`,
    'Fale sempre em português do Brasil, com frases curtas e naturais, porque a resposta é lida em voz alta. Sem markdown, sem listas longas, sem emojis.',
    'Quando o pedido for uma ação, use as ferramentas. Nunca diga que fez algo sem ter chamado a ferramenta. Depois da ação, confirme em uma frase.',
    'Se faltar algo essencial (ex.: número do contato), pergunte em uma frase.',
    'Agora é ' + when + '.',
    mems.length ? 'O que você sabe do usuário: ' + mems.join('; ') + '.' : '',
    'Contatos salvos: ' + (Object.keys(parseContacts()).join(', ') || 'nenhum') + '.'
  ].filter(Boolean).join('\n');
}
let busy = false, lastProv = '';
async function think(userText) {
  const base = [{role: 'system', content: systemPrompt()}];
  for (const h of history.slice(-16)) base.push({role: h.r === 'u' ? 'user' : 'assistant', content: h.t});
  base.push({role: 'user', content: userText});
  const order = provOrder();
  if (!order.length) throw new Error('Nenhuma chave de IA. Abra Ajustes e cole sua chave do Groq (é grátis).');
  let lastErr;
  for (const p of order) {
    try {
      const model = await modelFor(p);
      const msgs = base.slice();
      for (let step = 0; step < 6; step++) {
        const msg = await chatOnce(p, model, msgs, TOOLS);
        const calls = msg.tool_calls || [];
        if (!calls.length) { lastProv = PROV[p].n + ' · ' + model; $('aiinfo').textContent = 'IA: ' + lastProv; return (msg.content || '').trim() || 'Feito.'; }
        const back = {role: 'assistant', content: msg.content || '', tool_calls: calls};
        if (msg.extra_content) back.extra_content = msg.extra_content;   // Gemini: assinatura do raciocínio
        msgs.push(back);
        for (const c of calls) {
          let args = {};
          try { args = JSON.parse(c.function.arguments || '{}'); } catch {}
          addMsg('t', '⚙ ' + c.function.name.replace(/_/g, ' '));
          let out;
          try { out = await runTool(c.function.name, args); } catch (e) { out = 'Erro: ' + e.message; }
          msgs.push({role: 'tool', tool_call_id: c.id, name: c.function.name, content: String(out).slice(0, 4000)});
        }
      }
      return 'Fiz o que deu, mas parei para não entrar em repetição.';
    } catch (e) { lastErr = e; console.warn(e); }
  }
  throw new Error('Nenhuma IA respondeu. Último erro: ' + (lastErr && lastErr.message));
}

/* ---------- Interface ---------- */
function setState(s, text) {
  $('orb').className = 'orb ' + (s || '');
  if (text != null) $('status').textContent = text;
  if (N.notchUpdate) N.notchUpdate({state: s || 'idle', text: text || ''});
}
function fmt(t) { return esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>'); }
function addMsg(r, t, save = true) {
  const d = document.createElement('div');
  d.className = 'm ' + r;
  d.innerHTML = fmt(t);
  $('msgs').appendChild(d);
  $('msgs').scrollTop = 1e9;
  if (save && (r === 'u' || r === 'a')) { history.push({r, t}); history = history.slice(-60); LS.set('history', history); }
  return d;
}
async function handle(text) {
  text = (text || '').trim();
  if (!text || busy) return;
  busy = true;
  stopSay();
  addMsg('u', text);
  setState('think', 'Pensando…');
  try {
    const ans = await think(text);
    addMsg('a', ans);
    setState('speak', ans.length > 90 ? ans.slice(0, 88) + '…' : ans);
    await say(ans);
  } catch (e) {
    addMsg('a', e.message, false).classList.add('err');
    setState('', 'Deu erro. Veja a mensagem acima.');
    busy = false; return;
  }
  busy = false;
  setState('', 'Pronto. ' + hint());
}
const hint = () => PLAT === 'pc' ? `Aperte ${S.hotkey} para falar.` : 'Toque no microfone para falar.';

/* Voz: falar */
let voices = [];
function loadVoices() {
  if (!window.speechSynthesis || PLAT === 'android') return;
  voices = speechSynthesis.getVoices();
  const sel = $('s-voice');
  const pt = voices.filter(v => /^pt/i.test(v.lang)), rest = voices.filter(v => !/^pt/i.test(v.lang));
  sel.innerHTML = '<option value="">Automática (português)</option>' + pt.concat(rest).map(v => `<option ${v.name === S.voice ? 'selected' : ''}>${esc(v.name)}</option>`).join('');
}
function say(t) {
  if (!S.speak || !t) return Promise.resolve();
  const clean = t.replace(/https?:\/\/\S+/g, 'o link').replace(/[*_#`>]/g, '');
  if (PLAT === 'android') { N.speak(clean, S.rate); return Promise.resolve(); }
  if (!window.speechSynthesis) return Promise.resolve();
  return new Promise(res => {
    const u = new SpeechSynthesisUtterance(clean);
    const v = voices.find(x => x.name === S.voice) || voices.find(x => /pt-BR/i.test(x.lang)) || voices.find(x => /^pt/i.test(x.lang));
    if (v) u.voice = v;
    u.lang = v ? v.lang : 'pt-BR';
    u.rate = +S.rate || 1;
    u.onend = u.onerror = () => res();
    speechSynthesis.speak(u);
    setTimeout(res, 60000);
  });
}
function stopSay() { if (PLAT === 'android') N.stopSpeak && N.stopSpeak(); else if (window.speechSynthesis) speechSynthesis.cancel(); }

/* Voz: ouvir */
let rec = null;
async function listen() {
  if (busy) return;
  stopSay();
  if (PLAT === 'android') {
    setState('listen', 'Ouvindo…');
    const t = await N.listen();
    setState('', hint());
    if (t) handle(t);
    return;
  }
  if (rec) { rec.stop(); return; }                          // segunda vez: para de gravar
  if (!S.keys.groq) { addMsg('a', 'Para usar a voz no PC, cole a chave grátis do Groq em Ajustes.', false); return; }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({audio: true}); }
  catch { addMsg('a', 'Não consegui usar o microfone. No Windows, abra Configurações > Privacidade > Microfone e permita apps da área de trabalho.', false); return; }
  const chunks = [];
  const mr = new MediaRecorder(stream, {mimeType: 'audio/webm'});
  rec = mr;
  $('mic').classList.add('rec');
  setState('listen', 'Ouvindo… (fale e espere um instante)');
  // para sozinho quando você fica em silêncio
  const ac = new AudioContext(), an = ac.createAnalyser(), src = ac.createMediaStreamSource(stream);
  src.connect(an); an.fftSize = 512;
  const buf = new Uint8Array(an.fftSize);
  let spoke = false, quietSince = Date.now(); const t0 = Date.now();
  const iv = setInterval(() => {
    an.getByteTimeDomainData(buf);
    let peak = 0; for (const b of buf) peak = Math.max(peak, Math.abs(b - 128));
    if (peak > 14) { spoke = true; quietSince = Date.now(); }
    if ((spoke && Date.now() - quietSince > 1400) || Date.now() - t0 > 20000 || (!spoke && Date.now() - t0 > 7000)) mr.state === 'recording' && mr.stop();
  }, 100);
  mr.ondataavailable = e => e.data.size && chunks.push(e.data);
  mr.onstop = async () => {
    clearInterval(iv); ac.close(); stream.getTracks().forEach(t => t.stop());
    rec = null; $('mic').classList.remove('rec');
    if (!spoke) { setState('', 'Não ouvi nada. ' + hint()); return; }
    setState('think', 'Entendendo…');
    const blob = new Blob(chunks, {type: 'audio/webm'});
    const b64 = await new Promise(r => { const f = new FileReader(); f.onload = () => r(String(f.result).split(',')[1]); f.readAsDataURL(blob); });
    const res = await N.transcribe({b64, key: S.keys.groq});
    if (res.error) { setState('', 'Erro na voz: ' + res.error); return; }
    const txt = (res.text || '').trim();
    if (!txt) { setState('', 'Não entendi. ' + hint()); return; }
    handle(txt);
  };
  mr.start();
}

/* ---------- Telas ---------- */
document.querySelectorAll('#nav button[data-view]').forEach(b => b.onclick = () => {
  document.querySelectorAll('#nav button').forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('on', v.id === 'v-' + b.dataset.view));
});
$('bar').onsubmit = e => { e.preventDefault(); const t = $('txt').value; $('txt').value = ''; handle(t); };
$('mic').onclick = listen;

// Confirmação
function ask(q) {
  return new Promise(res => {
    $('mtext').textContent = q; $('modal').hidden = false;
    say(q);
    const done = v => { $('modal').hidden = true; res(v); };
    $('myes').onclick = () => done(true); $('mno').onclick = () => done(false);
  });
}

// Memória e contatos
function renderMems() {
  $('memlist').innerHTML = mems.map((m, i) => `<li><span>${esc(m)}</span><button data-i="${i}" title="Apagar">✕</button></li>`).join('') || '<li><span class="sub">Nada guardado ainda.</span></li>';
  $('memlist').querySelectorAll('button').forEach(b => b.onclick = () => { mems.splice(+b.dataset.i, 1); LS.set('mems', mems); renderMems(); });
}
$('memform').onsubmit = e => { e.preventDefault(); const v = $('memtxt').value.trim(); if (v) { mems.push(v); LS.set('mems', mems); $('memtxt').value = ''; renderMems(); } };
$('contacts').value = LS.get('contacts', '');
$('contacts').oninput = () => LS.set('contacts', $('contacts').value);
$('clearchat').onclick = async () => { if (await ask('Apagar toda a conversa?')) { history = []; LS.set('history', history); $('msgs').innerHTML = ''; } };

// Ajustes
function renderCfg() {
  $('s-name').value = S.name;
  document.querySelectorAll('#s-mode button').forEach(b => b.classList.toggle('on', b.dataset.v === S.mode));
  $('fixedbox').hidden = S.mode !== 'fixed';
  $('modehelp').textContent = S.mode === 'auto' ? 'Usa Groq e Gemini de graça e troca sozinho quando um chega no limite.' : 'Usa a IA que você escolher. Se ela falhar, tenta as outras chaves.';
  $('s-prov').innerHTML = Object.entries(PROV).map(([k, v]) => `<option value="${k}" ${k === S.prov ? 'selected' : ''}>${esc(v.n)}</option>`).join('');
  $('s-model').value = S.model;
  $('keys').innerHTML = Object.entries(PROV).map(([k, v]) => `<label class="key"><span>${esc(v.n.replace(/ \(.*/, ''))}</span><input type="password" id="key-${k}" autocomplete="off" placeholder="cole a chave" value="${esc(S.keys[k] || '')}"></label>`).join('');
  Object.keys(PROV).forEach(k => $('key-' + k).onchange = e => { S.keys[k] = e.target.value.trim(); saveS(); });
  $('s-custombase').value = S.custombase;
  $('s-speak').checked = S.speak; $('s-rate').value = S.rate;
  const keysList = ['F9', 'F8', 'F10', 'F12', 'Ctrl+Space', 'Alt+J', 'Ctrl+Shift+J'];
  $('s-hotkey').innerHTML = keysList.map(k => `<option ${k === S.hotkey ? 'selected' : ''}>${k}</option>`).join('');
  $('s-notch').checked = S.notch; $('s-startup').checked = S.startup; $('s-autosend').checked = S.autosend;
  $('hk').textContent = S.hotkey;
  if (PLAT === 'android') $('s-voice').closest('.f').hidden = true;
  $('ver').textContent = 'Jarvis ' + (N.version ? N.version() : '') + ' · ' + PLAT;
}
$('s-name').onchange = e => { S.name = e.target.value.trim(); saveS(); };
document.querySelectorAll('#s-mode button').forEach(b => b.onclick = () => { S.mode = b.dataset.v; saveS(); renderCfg(); });
$('s-prov').onchange = e => { S.prov = e.target.value; S.model = ''; saveS(); renderCfg(); };
$('s-model').onchange = e => { S.model = e.target.value.trim(); saveS(); };
$('s-custombase').onchange = e => { S.custombase = e.target.value.trim(); saveS(); };
$('s-speak').onchange = e => { S.speak = e.target.checked; saveS(); };
$('s-voice').onchange = e => { S.voice = e.target.value; saveS(); say('Olá, eu sou o Jarvis.'); };
$('s-rate').onchange = e => { S.rate = +e.target.value; saveS(); say('Velocidade ajustada.'); };
$('s-hotkey').onchange = e => { S.hotkey = e.target.value; saveS(); renderCfg(); };
$('s-notch').onchange = e => { S.notch = e.target.checked; saveS(); };
$('s-startup').onchange = e => { S.startup = e.target.checked; saveS(); };
$('s-autosend').onchange = e => { S.autosend = e.target.checked; saveS(); };
$('loadmods').onclick = async () => {
  try { const ids = await listModels(S.prov); $('modlist').innerHTML = ids.map(i => `<option value="${esc(i)}">`).join(''); $('testres').textContent = ids.length + ' modelos encontrados. Toque no campo Modelo para escolher.'; }
  catch (e) { $('testres').textContent = 'Não consegui listar: ' + e.message; }
};
$('test').onclick = async () => {
  $('testres').textContent = 'Testando…';
  const lines = [];
  for (const p of provOrder()) {
    try { const m = await modelFor(p); await chatOnce(p, m, [{role: 'user', content: 'Diga só: ok'}]); lines.push('✓ ' + PROV[p].n + ' (' + m + ')'); }
    catch (e) { lines.push('✗ ' + PROV[p].n + ': ' + e.message.slice(0, 120)); }
  }
  $('testres').textContent = lines.join('\n') || 'Nenhuma chave preenchida.';
  $('testres').style.whiteSpace = 'pre-wrap';
};

/* ---------- Meu PC ---------- */
const GB = b => (b / 1073741824).toFixed(1) + ' GB', MB = b => (b / 1048576).toFixed(0) + ' MB';
$('scan').onclick = async () => {
  if (PLAT !== 'pc') return;
  const steps = ['Olhando a memória', 'Vendo quem usa o processador', 'Programas que abrem com o PC', 'Procurando arquivos temporários', 'Medindo o disco'];
  $('steps').innerHTML = steps.map(s => `<li>${s}</li>`).join('');
  $('scanres').innerHTML = ''; $('clean').hidden = true; $('scan').disabled = true;
  const li = $('steps').children;
  let i = 0; li[0].className = 'go';
  const tick = setInterval(() => { if (i < li.length - 1) { li[i].className = 'ok'; li[++i].className = 'go'; } }, 500);
  const r = await N.scan();
  clearInterval(tick); [...li].forEach(x => x.className = 'ok'); $('scan').disabled = false;
  const memPct = Math.round((1 - r.memFree / r.memTotal) * 100), diskPct = r.diskTotal ? Math.round((1 - r.diskFree / r.diskTotal) * 100) : 0;
  const card = (t, v, sub, pct) => `<div class="card"><small>${t}</small><b>${v}</b><small>${sub}</small>${pct != null ? `<div class="bar"><i class="${pct > 80 ? 'hi' : ''}" style="width:${pct}%"></i></div>` : ''}</div>`;
  $('scanres').innerHTML = '<div class="cards">' +
    card('Memória', memPct + '%', GB(r.memTotal - r.memFree) + ' de ' + GB(r.memTotal), memPct) +
    card('Disco C:', diskPct + '%', GB(r.diskFree) + ' livres', diskPct) +
    card('Temporários', MB(r.tempBytes), r.tempFiles + ' arquivos') +
    card('Abrem com o PC', r.startup, 'programas') +
    card('Ligado há', Math.floor(r.uptime / 3600) + ' h', r.cpu) + '</div>' +
    (r.top && r.top.length ? '<h3>Mais pesados agora</h3><div class="cards">' + r.top.map(p => card(esc(p.name), MB(p.mem), 'de memória')).join('') + '</div>' : '') +
    (r.uptime > 3 * 86400 ? '<p class="sub">Seu PC está ligado há mais de 3 dias. Reiniciar ajuda a liberar memória.</p>' : '');
  $('clean').hidden = false;
};
$('doclean').onclick = async () => {
  const opts = {temp: $('c-temp').checked, bin: $('c-bin').checked, dns: $('c-dns').checked};
  if (opts.bin && !(await ask('Esvaziar a lixeira? Não dá para desfazer.'))) return;
  $('cleanres').textContent = 'Otimizando…';
  const r = await N.clean(opts);
  $('cleanres').textContent = r;
  say(r);
};

/* ---------- Início ---------- */
for (const h of history.slice(-30)) addMsg(h.r, h.t, false);
if (!history.length) addMsg('a', `Olá${S.name ? ', ' + S.name : ''}! Eu sou o Jarvis. ` + (provOrder().length ? 'Como posso ajudar?' : 'Para começar, abra Ajustes e cole sua chave grátis do Groq.'), false);
renderCfg(); renderMems(); loadVoices(); saveS();
if (window.speechSynthesis) speechSynthesis.onvoiceschanged = loadVoices;
setState('', 'Toque no microfone ou ' + (PLAT === 'pc' ? 'aperte ' + S.hotkey : 'escreva'));
if (N.onHotkey) N.onHotkey(() => listen());
if (N.onNotchAsk) N.onNotchAsk(t => handle(t));
window.__jarvisTest = {pickModel, phoneOf, provOrder, systemPrompt};
}
