import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail, createUserWithEmailAndPassword, updatePassword, reauthenticateWithCredential, EmailAuthProvider } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, updateDoc, collection, getDocs, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";
import { evaluate, pronLevel } from "./scoring.js";
import { initInterpreter, stopInterpreter, interpreterSupported } from "./interpreter.js";

const $ = id => document.getElementById(id);
const SCREENS = ['loading','setup','login','blocked','mustChange','appArea'];
const screen = s => SCREENS.forEach(x => $(x).classList.toggle('hidden', x !== s));
const TOTAL = 90;
const st = { user:null, profile:null, day:0, idx:0, done:new Set(), pron:{}, quiz:{} };

/* Nombre del usuario en las frases */
const firstName = () => {
  const n = String((st.profile && st.profile.name) || '').trim().split(/\s+/)[0];
  return n ? n.charAt(0).toUpperCase() + n.slice(1) : 'Alex';
};
const P = s => String(s).split('{NAME}').join(firstName());
const unit = d => UNITS[d % UNITS.length];
const rows = () => unit(st.day)[1].map(r => [P(r[0]), P(r[1])]);

if (!firebaseConfig || String(firebaseConfig.apiKey).includes('PEGAR')) { screen('setup'); throw new Error('Configura firebase-config.js'); }
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const AUTH_ERR = {
  'auth/invalid-credential':'Correo o contraseña incorrectos.','auth/wrong-password':'Contraseña incorrecta.','auth/user-not-found':'Correo o contraseña incorrectos.',
  'auth/invalid-email':'El correo no es válido.','auth/too-many-requests':'Demasiados intentos. Espera unos minutos.','auth/network-request-failed':'Sin conexión a Internet.',
  'auth/email-already-in-use':'Ese correo ya tiene una cuenta.','auth/weak-password':'La contraseña debe tener al menos 6 caracteres.',
  'auth/requires-recent-login':'Por seguridad, cierra sesión, vuelve a entrar e inténtalo de nuevo.',
  'auth/unauthorized-domain':'Dominio no autorizado en Firebase (Authentication > Configuración > Dominios autorizados).','auth/user-disabled':'Esta cuenta fue deshabilitada.',
  'auth/invalid-api-key':'La apiKey de firebase-config.js no es válida.','auth/api-key-not-valid.-please-pass-a-valid-api-key.':'La apiKey de firebase-config.js no es válida.',
  'permission-denied':'Sin permisos. Revisa las reglas de Firestore y el perfil del usuario.'
};
const errMsg = e => AUTH_ERR[e && e.code] || ('Error: ' + (e && (e.code || e.message) || 'desconocido'));
const checkNew = (a, b, old) => {
  if (a.length < 6) return 'La nueva contraseña debe tener al menos 6 caracteres.';
  if (a !== b) return 'Las contraseñas nuevas no coinciden.';
  if (old !== undefined && a === old) return 'La nueva contraseña debe ser distinta de la actual.';
  return '';
};

/* ---------- Sesion ---------- */
$('loginForm').addEventListener('submit', async e => {
  e.preventDefault(); $('loginMsg').textContent = 'Ingresando…';
  try { await signInWithEmailAndPassword(auth, $('email').value.trim(), $('pass').value); $('loginMsg').textContent = ''; $('pass').value = ''; }
  catch (err) { $('loginMsg').textContent = errMsg(err); }
});
$('forgot').addEventListener('click', async () => {
  const em = $('email').value.trim();
  if (!em) { $('loginMsg').textContent = 'Escribe tu correo arriba y vuelve a presionar.'; return; }
  try { await sendPasswordResetEmail(auth, em); $('loginMsg').textContent = 'Si el correo está registrado, recibirás un enlace para cambiar tu contraseña (revisa spam).'; }
  catch (err) { $('loginMsg').textContent = errMsg(err); }
});
$('logout').addEventListener('click', () => { stopRec(); stopInterpreter(); signOut(auth); });

onAuthStateChanged(auth, async user => {
  st.user = user; st.profile = null; $('logout').classList.toggle('hidden', !user);
  ['summary','progress'].forEach(x => $(x).classList.add('hidden'));
  if (!user) { $('hello').textContent = '15 minutos diarios · 90 días'; screen('login'); return; }
  screen('loading');
  try {
    const p = await getDoc(doc(db, 'users', user.uid));
    if (!p.exists() || p.data().active !== true) { screen('blocked'); return; }
    st.profile = p.data();
    $('hello').textContent = '¡Hola, ' + firstName() + '! 👋';
    if (st.profile.mustChangePassword === true) {
      $('mcHello').textContent = firstName() + ', estás usando una contraseña temporal. Antes de comenzar, crea una contraseña que solo tú conozcas.';
      $('mcMsg').textContent = ''; screen('mustChange'); return;
    }
    await enterApp();
  } catch (err) { $('loginMsg').textContent = errMsg(err); await signOut(auth); }
});

async function enterApp() {
  const isAdmin = st.profile.role === 'admin';
  $('adminTab').classList.toggle('hidden', !isAdmin);
  const showInterp = isAdmin && interpreterSupported();   // por ahora: solo administrador y solo en PC
  $('interpTab').classList.toggle('hidden', !showInterp);
  if (showInterp) initInterpreter();
  $('accInfo').textContent = 'Cuenta: ' + (st.user.email || '');
  await loadProgress();
  ['summary','progress'].forEach(x => $(x).classList.remove('hidden'));
  screen('appArea'); show('lesson'); render();
}

/* ---------- Cambio obligatorio (primer ingreso) ---------- */
$('mcForm').addEventListener('submit', async e => {
  e.preventDefault();
  const a = $('mcNew').value, b = $('mcRep').value, v = checkNew(a, b);
  if (v) { $('mcMsg').textContent = v; return; }
  $('mcMsg').textContent = 'Guardando…';
  try {
    await updatePassword(st.user, a);
    await updateDoc(doc(db, 'users', st.user.uid), { mustChangePassword:false });
    st.profile.mustChangePassword = false;
    e.target.reset(); $('mcMsg').textContent = '';
    await enterApp();
  } catch (err) { $('mcMsg').textContent = errMsg(err); }
});

/* ---------- Cambiar contraseña (Mi cuenta) ---------- */
$('cpForm').addEventListener('submit', async e => {
  e.preventDefault();
  const cur = $('cpCur').value, a = $('cpNew').value, b = $('cpRep').value, v = checkNew(a, b, cur);
  if (v) { $('cpMsg').textContent = v; return; }
  $('cpMsg').textContent = 'Cambiando…';
  try {
    await reauthenticateWithCredential(st.user, EmailAuthProvider.credential(st.user.email, cur));
    await updatePassword(st.user, a);
    e.target.reset(); $('cpMsg').textContent = '✅ Contraseña cambiada. Úsala la próxima vez que ingreses.';
  } catch (err) {
    $('cpMsg').textContent = (err && (err.code === 'auth/invalid-credential' || err.code === 'auth/wrong-password')) ? 'La contraseña actual no es correcta.' : errMsg(err);
  }
});

/* ---------- Progreso ---------- */
async function loadProgress() {
  st.done = new Set(); st.pron = {}; st.quiz = {}; st.day = 0; st.idx = 0;
  const ref = doc(db, 'progress', st.user.uid), snap = await getDoc(ref);
  if (snap.exists()) {
    const d = snap.data();
    st.done = new Set((d.done || []).filter(n => Number.isInteger(n) && n >= 0 && n < TOTAL));
    st.day = Number.isInteger(d.day) && d.day >= 0 && d.day < TOTAL ? d.day : 0;
    st.pron = d.pron || {}; st.quiz = d.quiz || {};
  } else {
    try {
      const old = JSON.parse(localStorage.getItem('englishjp-v1') || '{}');
      if (Array.isArray(old.done) && old.done.length && confirm('Encontré ' + old.done.length + ' día(s) aprobados de la versión anterior en este dispositivo. ¿Quieres pasarlos a tu cuenta?')) {
        st.done = new Set(old.done.filter(n => Number.isInteger(n) && n >= 0 && n < TOTAL));
        localStorage.removeItem('englishjp-v1');
      }
    } catch {}
    await saveNow();
  }
}
let saveTimer = null;
const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 800); };
async function saveNow() {
  if (!st.user) return;
  try { await setDoc(doc(db, 'progress', st.user.uid), { done:[...st.done], day:st.day, pron:st.pron, quiz:st.quiz, updatedAt:serverTimestamp() }); }
  catch (err) { console.warn('No se pudo guardar', err); }
}

/* ---------- Pestañas ---------- */
const tabs = [...document.querySelectorAll('[data-tab]')];
function show(t) {
  if (t !== 'lesson') { stopRec(); stopAudio(); }
  if (t !== 'interp') stopInterpreter();          // nunca traducir y practicar al mismo tiempo
  tabs.forEach(b => b.classList.toggle('active', b.dataset.tab === t));
  ['lesson','quiz','interp','plan','admin'].forEach(s => $(s).classList.toggle('hidden', s !== t));
  if (t === 'plan') stats();
  if (t === 'admin') loadUsers();
}
tabs.forEach(b => b.addEventListener('click', () => b.dataset.tab === 'quiz' ? startQuiz() : show(b.dataset.tab)));

/* ---------- Aprender ---------- */
for (let i = 0; i < TOTAL; i++) { const o = document.createElement('option'); o.value = i; $('day').appendChild(o); }
function refreshOptions() { for (let i = 0; i < TOTAL; i++) $('day').options[i].textContent = 'Día ' + (i+1) + ' · ' + unit(i)[0] + (st.done.has(i) ? ' ✓' : ''); }
const key = () => st.day + '-' + st.idx;

function render() {
  refreshOptions(); stopRec(); stopAudio();
  $('day').value = st.day;
  $('topic').textContent = 'Día ' + (st.day+1) + ' · ' + unit(st.day)[0] + ' · Ciclo ' + (Math.floor(st.day/15)+1);
  $('count').textContent = 'Frase ' + (st.idx+1) + ' de ' + rows().length;
  $('en').textContent = rows()[st.idx][0]; $('es').textContent = rows()[st.idx][1];
  $('pronBox').classList.add('hidden');
  const best = st.pron[key()];
  $('pronBest').textContent = Number.isFinite(best) ? 'Tu mejor puntaje en esta frase: ' + best + '%' : 'Aún no has pronunciado esta frase.';
  $('summary').textContent = st.done.size + ' de ' + TOTAL + ' días aprobados'; $('progress').value = st.done.size;
  updateButtons();
}
$('day').addEventListener('change', e => { st.day = Number(e.target.value); st.idx = 0; save(); render(); });
$('next').addEventListener('click', () => { st.idx = (st.idx + 1) % rows().length; render(); });

/* ---------- Audio y micrófono: nunca al mismo tiempo ---------- */
const HAS_TTS = 'speechSynthesis' in window;
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const COOLDOWN = 1500;
let ttsBusy = false, ttsEndAt = 0, ttsFallback = null, cooldownTimer = null;
let rec = null, listening = false, tainted = false, watchdog = null;

const audioPlaying = () => ttsBusy || (HAS_TTS && (speechSynthesis.speaking || speechSynthesis.pending));
const inCooldown = () => Date.now() - ttsEndAt < COOLDOWN;

function updateButtons() {
  const playing = audioPlaying(), cool = !playing && inCooldown();
  $('listen').disabled = listening;
  $('speakBtn').disabled = !listening && (playing || cool);
  $('micHint').textContent = listening ? '🎙️ Micrófono activo: el audio de ejemplo está bloqueado.'
    : playing ? '🔊 Escucha el ejemplo. Podrás pronunciar cuando termine.'
    : cool ? 'Prepárate…' : '';
}
function ttsDone() {
  if (!ttsBusy) return;
  ttsBusy = false; ttsEndAt = Date.now(); clearTimeout(ttsFallback);
  updateButtons();
  clearTimeout(cooldownTimer); cooldownTimer = setTimeout(updateButtons, COOLDOWN + 50);
}
function stopAudio() { if (HAS_TTS) { try { speechSynthesis.cancel(); } catch {} } ttsDone(); }

$('listen').addEventListener('click', () => {
  if (listening) return;
  if (!HAS_TTS) { $('micHint').textContent = 'Audio no disponible en este navegador.'; return; }
  const t = rows()[st.idx][0];
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(t); u.lang = 'en-US'; u.rate = .8;
    u.onend = ttsDone; u.onerror = ttsDone;
    ttsBusy = true; updateButtons();
    clearTimeout(ttsFallback); ttsFallback = setTimeout(ttsDone, 2500 + t.length * 150);
    speechSynthesis.speak(u);
  } catch { ttsDone(); }
});

function stopRec() {
  clearInterval(watchdog); watchdog = null;
  if (rec && listening) { try { rec.abort(); } catch {} }
}
function setMic(on) { listening = on; $('speakBtn').classList.toggle('on', on); $('speakBtn').textContent = on ? '⏹️ Detener' : '🎤 Pronunciar'; updateButtons(); }
function showPron(score, label, cls, heard, words) {
  $('pronBox').classList.remove('hidden');
  $('pronScore').textContent = score === null ? '' : score + '%';
  $('pronScore').className = 'score ' + (cls || '');
  $('pronLabel').textContent = label; $('pronHeard').textContent = heard || '';
  const box = $('pronWords'); box.replaceChildren();
  (words || []).forEach(x => { const s = document.createElement('span'); s.className = 'w ' + (x.s === 1 ? 'w1' : x.s > 0 ? 'w5' : 'w0'); s.textContent = x.w; box.appendChild(s); });
}

$('speakBtn').addEventListener('click', () => {
  if (!SR) { showPron(null, 'Tu navegador no permite reconocimiento de voz. Usa Google Chrome en Android o PC.', '', ''); return; }
  if (listening) { try { rec.stop(); } catch {} return; }
  if (audioPlaying() || inCooldown()) { updateButtons(); return; }
  stopAudio(); ttsEndAt = Date.now() - COOLDOWN;
  const target = rows()[st.idx][0], k = key();
  let got = false; tainted = false;
  rec = new SR(); rec.lang = 'en-US'; rec.interimResults = false; rec.maxAlternatives = 5; rec.continuous = false;
  rec.onstart = () => {
    setMic(true); showPron(null, '🎙️ Te escucho… di la frase en inglés', '', '');
    clearInterval(watchdog);
    watchdog = setInterval(() => { if (listening && audioPlaying()) { tainted = true; try { rec.abort(); } catch {} } }, 120);
  };
  rec.onresult = e => {
    got = true;
    if (tainted) return;
    const r = e.results[0]; let best = null;
    for (let i = 0; i < r.length; i++) {
      const ev = evaluate(target, r[i].transcript, { lenient:[firstName()] });
      if (!best || ev.score > best.ev.score) best = { ev, t:r[i].transcript };
    }
    const [label, cls] = pronLevel(best.ev.score);
    showPron(best.ev.score, label, cls, 'Escuché: "' + best.t + '"', best.ev.words);
    if (!Number.isFinite(st.pron[k]) || best.ev.score > st.pron[k]) { st.pron[k] = best.ev.score; save(); }
    $('pronBest').textContent = 'Tu mejor puntaje en esta frase: ' + st.pron[k] + '%';
  };
  rec.onerror = e => {
    got = true;
    if (tainted) return;
    const m = { 'not-allowed':'Debes permitir el uso del micrófono para esta app.', 'service-not-allowed':'Debes permitir el uso del micrófono para esta app.', 'no-speech':'No escuché nada. Intenta de nuevo, más cerca del micrófono.', 'network':'El reconocimiento de voz necesita conexión a Internet.', 'audio-capture':'No se encontró micrófono.', 'aborted':'' }[e.error];
    if (m !== '') showPron(null, m || ('No se pudo reconocer la voz (' + e.error + ').'), '', '');
  };
  rec.onend = () => {
    clearInterval(watchdog); watchdog = null; setMic(false);
    if (tainted) { stopAudio(); showPron(null, '⛔ Intento anulado: sonó el audio de ejemplo mientras grababas. Pronuncia tú solo.', 's-low', ''); return; }
    if (!got) showPron(null, 'No escuché nada. Intenta de nuevo.', '', '');
  };
  try { rec.start(); } catch { setMic(false); }
});

/* ---------- Evaluacion ---------- */
let q = 0, score = 0, locked = false, finished = false;
function startQuiz() { stopRec(); stopAudio(); q = 0; score = 0; finished = false; $('qHelp').classList.remove('hidden'); question(); show('quiz'); }
$('goQuiz').addEventListener('click', startQuiz);
function question() {
  locked = false; const r = rows();
  $('qTitle').textContent = 'Evaluación · Día ' + (st.day+1);
  $('qCount').textContent = 'Pregunta ' + (q+1) + ' de 5 · Aciertos: ' + score;
  $('qText').textContent = r[q][0]; $('status').textContent = ''; $('qNext').classList.add('hidden');
  const correct = r[q][1], others = UNITS.flatMap(x => x[1].map(y => P(y[1]))).filter(x => x !== correct);
  let opts = [correct]; const off = (st.day*17 + q*11) % others.length;
  for (let i = 0; opts.length < 4 && i < others.length; i++) { const x = others[(off + i*7) % others.length]; if (!opts.includes(x)) opts.push(x); }
  const rot = (st.day + q) % 4; opts = opts.slice(rot).concat(opts.slice(0, rot));
  $('answers').replaceChildren();
  opts.forEach(v => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'answer'; b.textContent = v;
    b.addEventListener('click', () => {
      if (locked) return; locked = true; const ok = v === correct; if (ok) score++;
      [...$('answers').children].forEach(el => { el.disabled = true; if (el.textContent === correct) el.classList.add('good'); else if (el === b) el.classList.add('bad'); });
      $('status').textContent = ok ? '✅ ¡Correcto!' : '💡 Correcta: ' + correct;
      $('qNext').textContent = q === 4 ? 'Ver resultado →' : 'Siguiente →'; $('qNext').classList.remove('hidden');
    });
    $('answers').appendChild(b);
  });
}
$('qNext').addEventListener('click', () => {
  if (finished) { startQuiz(); return; }
  if (q < 4) { q++; question(); return; }
  finished = true;
  st.quiz[String(st.day)] = Math.max(st.quiz[String(st.day)] || 0, score);
  if (score >= 4) st.done.add(st.day);
  save(); render();
  $('qTitle').textContent = 'Resultado: ' + score + '/5';
  $('qCount').textContent = score >= 4 ? '🎉 ¡Día aprobado!' : 'Necesitas 4 aciertos para aprobar';
  $('qText').textContent = score >= 4 ? '¡Buen trabajo, ' + firstName() + '!' : 'Repasa las frases e inténtalo otra vez, ' + firstName() + '.';
  $('qHelp').classList.add('hidden'); $('answers').replaceChildren();
  $('status').textContent = score >= 4 ? 'Tu progreso quedó guardado en tu cuenta.' : '';
  $('qNext').textContent = 'Repetir evaluación ↻';
});

/* ---------- Mi cuenta ---------- */
const avg = obj => { const v = Object.values(obj || {}).filter(Number.isFinite); return v.length ? Math.round(v.reduce((a,b) => a+b, 0) / v.length) : null; };
function stats() {
  $('stDays').textContent = st.done.size + '/' + TOTAL;
  const a = avg(st.pron); $('stPron').textContent = a === null ? '–' : a + '%';
  $('stPhr').textContent = Object.keys(st.pron).length;
}
$('continue').addEventListener('click', () => {
  const n = Array.from({ length:TOTAL }, (_, i) => i).find(i => !st.done.has(i));
  st.day = n === undefined ? TOTAL-1 : n; st.idx = 0; save(); render(); show('lesson');
});

/* ---------- Administracion ---------- */
$('newUser').addEventListener('submit', async e => {
  e.preventDefault();
  const name = $('nuName').value.trim(), email = $('nuEmail').value.trim(), pass = $('nuPass').value, role = $('nuRole').value, must = $('nuMust').checked, reset = $('nuReset').checked;
  if (!name || !email || pass.length < 6) { $('nuMsg').textContent = 'Completa nombre, correo y una contraseña de al menos 6 caracteres.'; return; }
  $('nuMsg').textContent = 'Creando usuario…';
  const sec = initializeApp(firebaseConfig, 'sec-' + Date.now()), secAuth = getAuth(sec);
  try {
    const cred = await createUserWithEmailAndPassword(secAuth, email, pass);
    await setDoc(doc(db, 'users', cred.user.uid), { name, email, role, active:true, mustChangePassword:must, createdAt:serverTimestamp() });
    let extra = must ? ' Al primer ingreso se le pedirá crear su propia contraseña.' : '';
    if (reset) { try { await sendPasswordResetEmail(auth, email); extra += ' Se envió el correo de cambio de contraseña.'; } catch { extra += ' (No se pudo enviar el correo.)'; } }
    $('nuMsg').textContent = '✅ Usuario ' + name + ' creado.' + extra;
    e.target.reset(); $('nuMust').checked = true; $('nuReset').checked = false; loadUsers();
  } catch (err) { $('nuMsg').textContent = errMsg(err); }
  finally { try { await signOut(secAuth); } catch {} try { await deleteApp(sec); } catch {} }
});
$('reloadUsers').addEventListener('click', loadUsers);

async function loadUsers() {
  const box = $('userList'); box.textContent = 'Cargando…';
  try {
    const snap = await getDocs(collection(db, 'users'));
    const list = await Promise.all(snap.docs.map(async d => {
      let p = {}; try { const ps = await getDoc(doc(db, 'progress', d.id)); if (ps.exists()) p = ps.data(); } catch {}
      return { id:d.id, ...d.data(), prog:p };
    }));
    list.sort((a,b) => String(a.name).localeCompare(String(b.name)));
    box.replaceChildren();
    if (!list.length) { box.textContent = 'No hay usuarios.'; return; }
    list.forEach(u => {
      const card = document.createElement('div'); card.className = 'user';
      const title = document.createElement('div'); const nm = document.createElement('b'); nm.textContent = u.name || '(sin nombre)'; title.appendChild(nm);
      const tag = (txt, cls) => { const t = document.createElement('span'); t.className = 'tag' + (cls ? ' ' + cls : ''); t.textContent = txt; title.appendChild(t); };
      tag(u.role === 'admin' ? 'Admin' : 'Estudiante');
      tag(u.active ? 'Activo' : 'Inactivo', u.active ? '' : 'off');
      if (u.mustChangePassword === true) tag('Contraseña temporal', 'warn');
      const info = document.createElement('div'); info.className = 'muted';
      const a = avg(u.prog.pron);
      info.textContent = (u.email || '') + ' · Días aprobados: ' + ((u.prog.done || []).length) + '/' + TOTAL + ' · Pronunciación: ' + (a === null ? '–' : a + '%');
      const row = document.createElement('div'); row.className = 'row'; row.style.marginTop = '8px';
      const tog = document.createElement('button'); tog.type = 'button'; tog.textContent = u.active ? 'Desactivar' : 'Activar';
      if (u.id === st.user.uid) { tog.disabled = true; tog.title = 'No puedes desactivar tu propia cuenta'; }
      tog.addEventListener('click', async () => {
        if (u.active && !confirm('¿Desactivar a ' + (u.name || u.email) + '? No podrá ingresar.')) return;
        try { await updateDoc(doc(db, 'users', u.id), { active: !u.active }); loadUsers(); } catch (err) { alert(errMsg(err)); }
      });
      const rs = document.createElement('button'); rs.type = 'button'; rs.textContent = 'Enviar correo de contraseña';
      rs.addEventListener('click', async () => { try { await sendPasswordResetEmail(auth, u.email); alert('Correo enviado a ' + u.email); } catch (err) { alert(errMsg(err)); } });
      row.append(tog, rs); card.append(title, info, row); box.appendChild(card);
    });
  } catch (err) { box.textContent = errMsg(err); }
}

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('./sw.js').catch(() => {});
