// English Coach JP v3.1 - Intérprete GRATIS, sin Azure ni claves (solo PC con Google Chrome)
// Reconocimiento: Web Speech API de Chrome (audio de la pestaña/pantalla o micrófono)
// Traducción: Translator API integrada en Chrome 138+ (el modelo se descarga una vez y traduce en el PC)
// Voz: síntesis de voz del navegador

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const DIRS = {
  'en-es': { rec: 'en-US', s: 'en', t: 'es', label: 'Inglés → Español' },
  'es-en': { rec: 'es-CL', s: 'es', t: 'en', label: 'Español → Inglés' }
};
const $ = id => document.getElementById(id);
const status = (id, txt) => { $(id).textContent = txt; };

let running = false, capStream = null, track = null, rec = null, curDir = 'en-es';
let lines = [], interim = '', chain = Promise.resolve(), fails = [];
let convBusy = false, ttsBusy = false;
const trCache = {};

/* ---------- Capacidades ---------- */
const isDesktop = () => !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
export function capabilities() {
  return {
    desktop: isDesktop(),
    sr: !!SR,
    // En Chrome, el reconocimiento sobre una pista de audio llegó junto con el reconocimiento local
    track: !!SR && (typeof SR.available === 'function' || 'processLocally' in SR.prototype),
    translator: 'Translator' in window,
    display: !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia)
  };
}
export const interpreterSupported = () => isDesktop() && !!SR;

function renderCaps() {
  const c = capabilities(), box = $('ipReq'); box.replaceChildren();
  [[c.desktop && c.display, 'PC con Chrome o Edge de escritorio'],
   [c.translator, 'Traductor integrado de Chrome (versión 138 o superior)'],
   [c.track, 'Reconocer el audio del PC (Chrome actualizado)'],
   [c.sr, 'Reconocer tu voz por micrófono']].forEach(([ok, txt]) => {
    const li = document.createElement('li'); li.textContent = (ok ? '✅ ' : '⛔ ') + txt; box.appendChild(li);
  });
}

/* ---------- Traductor de Chrome ---------- */
function getTranslator(d, msgId) {
  const k = d.s + '-' + d.t;
  if (!trCache[k]) {
    trCache[k] = Translator.create({
      sourceLanguage: d.s, targetLanguage: d.t,
      monitor(m) { m.addEventListener('downloadprogress', e => status(msgId, '⬇️ Descargando paquete de idioma (solo la primera vez)… ' + Math.round((e.loaded || 0) * 100) + '%')); }
    }).catch(e => { delete trCache[k]; throw e; });
  }
  return trCache[k];
}

/* ---------- Voz ---------- */
function pickVoice(lang) {
  const vs = ('speechSynthesis' in window) ? speechSynthesis.getVoices() : [];
  const two = lang.slice(0, 2);
  return vs.find(v => v.lang.replace('_', '-').startsWith(two) && /Google|Microsoft|Natural/i.test(v.name))
      || vs.find(v => v.lang.replace('_', '-').startsWith(two)) || null;
}
function utter(text, lang) {
  const u = new SpeechSynthesisUtterance(text); u.lang = lang === 'es' ? 'es-ES' : 'en-US';
  const v = pickVoice(u.lang); if (v) u.voice = v; return u;
}
function speakText(text, lang) {
  return new Promise(resolve => {
    if (!text || !('speechSynthesis' in window)) return resolve();
    ttsBusy = true; updateConvButtons();
    let fb = null;
    const done = () => { if (!ttsBusy) return; ttsBusy = false; clearTimeout(fb); updateConvButtons(); resolve(); };
    const u = utter(text, lang); u.onend = done; u.onerror = done;
    fb = setTimeout(done, 3000 + text.length * 120);
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  });
}

/* ---------- Transcripción ---------- */
function renderLines() {
  const box = $('ipLines'); box.replaceChildren();
  const d = DIRS[curDir];
  const all = interim ? [...lines, { src: interim, tr: '', live: true, s: d.s, t: d.t }] : lines;
  if (!all.length) { box.textContent = 'Aquí aparecerá la traducción en vivo.'; return; }
  all.slice(-60).reverse().forEach(l => {
    const div = document.createElement('div'); div.className = 'ipLine' + (l.live ? ' live' : '');
    const a = document.createElement('div'); a.className = 'ipTr'; a.textContent = (l.t === 'es' ? '🇨🇱 ' : '🇺🇸 ') + (l.tr || '…');
    const b = document.createElement('div'); b.className = 'muted ipSrc'; b.textContent = l.s.toUpperCase() + ': ' + l.src;
    div.append(a, b); box.appendChild(div);
  });
}
function addFinal(src, d, translator) {
  const line = { src, tr: '', s: d.s, t: d.t };
  lines.push(line); if (lines.length > 500) lines.shift(); renderLines();
  chain = chain.then(() => translator.translate(src)).then(tr => {
    line.tr = tr; renderLines();
    if ($('ipVoice').checked && running && 'speechSynthesis' in window) speechSynthesis.speak(utter(tr, d.t));
  }).catch(() => { line.tr = '(no se pudo traducir esta frase)'; renderLines(); });
}

/* ---------- Modo 1: audio del PC ---------- */
async function startListen() {
  if (running || convBusy || ttsBusy) return;
  const c = capabilities();
  if (!c.translator) { status('ipMsg', '⛔ Este navegador no trae el traductor integrado. Usa Google Chrome 138 o superior en el PC (chrome://settings/help).'); return; }
  if (!c.track) { status('ipMsg', '⛔ Tu Chrome todavía no permite reconocer el audio del PC. Actualízalo en chrome://settings/help y reinícialo.'); return; }
  const dirKey = $('ipDir').value, d = DIRS[dirKey];
  // Ambas llamadas se hacen dentro del mismo clic (Chrome lo exige)
  const trP = getTranslator(d, 'ipMsg');
  let capP;
  try { capP = navigator.mediaDevices.getDisplayMedia({ video: true, audio: true, systemAudio: 'include' }); } catch (e) { capP = Promise.reject(e); }
  status('ipMsg', 'Elige la pestaña del video (o Pantalla completa) y marca "Compartir audio".');
  try { capStream = await capP; } catch { trP.catch(() => {}); status('ipMsg', 'Se canceló la captura. No se compartió nada.'); return; }
  const at = capStream.getAudioTracks();
  if (!at.length) { stopTracks(); trP.catch(() => {}); status('ipMsg', '⚠️ No se compartió audio. Vuelve a iniciar y marca la casilla "Compartir audio".'); return; }
  let translator;
  try { translator = await trP; }
  catch (e) { stopTracks(); status('ipMsg', '⛔ No se pudo preparar el traductor: ' + (e && e.message || e) + '. Si estás en la red de la empresa, prueba en tu red personal.'); return; }
  track = at[0];
  track.addEventListener('ended', () => stopListen());
  capStream.getVideoTracks().forEach(t => t.addEventListener('ended', () => stopListen()));
  running = true; curDir = dirKey; fails = []; interim = '';
  setListenUI(); updateConvButtons();
  status('ipMsg', '🎧 Traduciendo en vivo: ' + d.label + '. Puedes usar audífonos.');
  startRec(d, translator);
}
function startRec(d, translator) {
  if (!running || !track || track.readyState !== 'live') return;
  rec = new SR(); rec.lang = d.rec; rec.continuous = true; rec.interimResults = true;
  rec.onresult = e => {
    interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i], txt = (r[0] && r[0].transcript || '').trim();
      if (!txt) continue;
      if (r.isFinal) addFinal(txt, d, translator); else interim += (interim ? ' ' : '') + txt;
    }
    renderLines();
  };
  rec.onerror = e => {
    if (e.error === 'no-speech' || e.error === 'aborted') return;
    fails.push(Date.now());
    const m = { 'not-allowed': 'Chrome bloqueó el reconocimiento de voz. Revisa los permisos del sitio.', 'service-not-allowed': 'Chrome bloqueó el reconocimiento de voz. Revisa los permisos del sitio.', 'network': 'El reconocimiento de voz necesita Internet. Revisa tu conexión.', 'language-not-supported': 'Chrome no reconoce este idioma en este equipo.' }[e.error];
    status('ipMsg', '⚠️ ' + (m || 'Error de reconocimiento (' + e.error + ').'));
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || e.error === 'language-not-supported') stopListen(true);
  };
  rec.onend = () => {
    if (!running) return;
    fails = fails.filter(t => Date.now() - t < 15000);
    if (fails.length >= 4) { status('ipMsg', '⛔ El reconocimiento falló varias veces seguidas. Se detuvo la traducción.'); stopListen(true); return; }
    setTimeout(() => startRec(d, translator), 250);   // Chrome corta tras silencios: se reanuda solo
  };
  try { rec.start(track); }
  catch (e) { status('ipMsg', '⛔ No se pudo iniciar el reconocimiento: ' + (e && e.message || e)); stopListen(true); }
}
function stopTracks() { if (capStream) { capStream.getTracks().forEach(t => { try { t.stop(); } catch {} }); capStream = null; } track = null; }
function stopListen(keepMsg) {
  const was = running;
  running = false; interim = '';
  const r = rec; rec = null;
  if (r) { try { r.abort(); } catch {} }
  if ('speechSynthesis' in window) { try { speechSynthesis.cancel(); } catch {} }
  stopTracks(); setListenUI(); updateConvButtons(); renderLines();
  if (was && keepMsg !== true) status('ipMsg', 'Traducción detenida.');
}
function setListenUI() {
  $('ipStart').disabled = running; $('ipStop').disabled = !running; $('ipDir').disabled = running;
  $('ipStart').textContent = running ? '🔴 Traduciendo…' : '▶️ Iniciar traducción';
}

/* ---------- Modo 2: Conversación ---------- */
function updateConvButtons() {
  const block = convBusy || ttsBusy || running;
  $('cvEs').disabled = block; $('cvEn').disabled = block;
  status('cvHint', running ? 'Detén primero la traducción del audio del PC.' : convBusy ? '🎙️ Te escucho… habla ahora.' : ttsBusy ? '🔊 Reproduciendo la traducción…' : '');
}
async function converse(dirKey) {
  if (convBusy || ttsBusy || running) return;
  const c = capabilities();
  if (!c.sr) { status('cvMsg', '⛔ Este navegador no reconoce voz. Usa Google Chrome.'); return; }
  if (!c.translator) { status('cvMsg', '⛔ Falta el traductor integrado. Usa Google Chrome 138 o superior.'); return; }
  const d = DIRS[dirKey], trP = getTranslator(d, 'cvMsg');
  convBusy = true; updateConvButtons(); status('cvMsg', '');
  let translator;
  try { translator = await trP; }
  catch (e) { convBusy = false; updateConvButtons(); status('cvMsg', '⛔ No se pudo preparar el traductor: ' + (e && e.message || e)); return; }
  status('cvMsg', '');
  const r = new SR(); r.lang = d.rec; r.continuous = false; r.interimResults = false; r.maxAlternatives = 1;
  let text = '', err = '';
  r.onresult = e => { text = (e.results[0] && e.results[0][0] && e.results[0][0].transcript || '').trim(); };
  r.onerror = e => { err = { 'not-allowed': 'Debes permitir el micrófono para esta app.', 'no-speech': 'No te escuché. Intenta de nuevo.', 'network': 'Se necesita Internet para reconocer tu voz.', 'audio-capture': 'No se encontró micrófono.', 'aborted': '' }[e.error] ?? ('Error de reconocimiento (' + e.error + ').'); };
  r.onend = async () => {
    convBusy = false; updateConvButtons();
    if (!text) { status('cvMsg', err || 'No te escuché. Intenta de nuevo.'); return; }
    $('cvSrc').textContent = text; $('cvTr').textContent = '…';
    try { const t = await translator.translate(text); $('cvTr').textContent = t; await speakText(t, d.t); }
    catch { status('cvMsg', '⛔ No se pudo traducir la frase.'); }
  };
  try { r.start(); } catch { convBusy = false; updateConvButtons(); status('cvMsg', '⛔ No se pudo activar el micrófono.'); }
}

/* ---------- Exportar ---------- */
const transcriptText = () => lines.map(l => l.s.toUpperCase() + ': ' + l.src + '\n' + l.t.toUpperCase() + ': ' + l.tr).join('\n\n');

/* ---------- Inicio ---------- */
let ready = false;
export function initInterpreter() {
  if (ready) return; ready = true;
  try { localStorage.removeItem('ecjp-azure-speech'); localStorage.removeItem('ecjp-azure-usage'); } catch {}
  Object.entries(DIRS).forEach(([k, d]) => { const o = document.createElement('option'); o.value = k; o.textContent = d.label; $('ipDir').appendChild(o); });
  $('ipDir').value = 'en-es';
  $('ipStart').addEventListener('click', startListen);
  $('ipStop').addEventListener('click', () => stopListen());
  $('ipClear').addEventListener('click', () => { lines = []; renderLines(); });
  $('ipCopy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(transcriptText()); status('ipMsg', '📋 Transcripción copiada.'); } catch { status('ipMsg', 'No se pudo copiar.'); }
  });
  $('ipSave').addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([transcriptText()], { type: 'text/plain;charset=utf-8' }));
    a.download = 'traduccion_' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.txt'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  $('ipVoice').addEventListener('change', e => {
    if (e.target.checked) status('ipMsg', '⚠️ Con voz activada usa audífonos y comparte solo la pestaña del video, para que la app no se escuche a sí misma.');
  });
  $('cvEs').addEventListener('click', () => converse('es-en'));
  $('cvEn').addEventListener('click', () => converse('en-es'));
  if ('speechSynthesis' in window) { try { speechSynthesis.getVoices(); } catch {} }
  renderCaps(); setListenUI(); renderLines(); updateConvButtons();
}
export function stopInterpreter() { if (running) stopListen(); }
