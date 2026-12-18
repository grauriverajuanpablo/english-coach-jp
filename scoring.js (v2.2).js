// English Coach JP v2.2 - Puntaje de pronunciacion por palabras
// Compara palabra por palabra (en orden) lo que reconoce el navegador con la frase esperada.
// Tolera contracciones (I'm = I am), numeros (2 = two) y homofonos (hear/here, to/two/too).

const CONTR = {"i'm":"i am","let's":"let us","don't":"do not","it's":"it is","you're":"you are","we're":"we are","they're":"they are",
  "i'll":"i will","we'll":"we will","you'll":"you will","can't":"can not","cannot":"can not","won't":"will not","what's":"what is",
  "that's":"that is","there's":"there is","i'd":"i would","isn't":"is not","aren't":"are not","doesn't":"does not","didn't":"did not",
  "where's":"where is","who's":"who is","how's":"how is","he's":"he is","she's":"she is","i've":"i have","we've":"we have","o'clock":"oclock"};

const NUM = {"0":"zero","1":"one","2":"two","3":"three","4":"four","5":"five","6":"six","7":"seven","8":"eight","9":"nine","10":"ten",
  "11":"eleven","12":"twelve","13":"thirteen","14":"fourteen","15":"fifteen","16":"sixteen","17":"seventeen","18":"eighteen","19":"nineteen",
  "20":"twenty","30":"thirty","40":"forty","50":"fifty","60":"sixty","70":"seventy","80":"eighty","90":"ninety","100":"hundred",
  "1st":"first","2nd":"second","3rd":"third"};

// Grupos de palabras que suenan igual: cualquiera de ellas cuenta como correcta
const HOMO = [["to","two","too"],["for","four","fore"],["hear","here"],["there","their"],["right","write"],["know","no"],["see","sea"],
  ["meet","meat"],["week","weak"],["by","buy","bye"],["one","won"],["eight","ate"],["i","eye"],["you","u","ewe"],["are","r"],
  ["would","wood"],["its","it's"],["new","knew"],["hour","our"],["wait","weight"],["mail","male"],["sent","cent","scent"],
  ["site","sight","cite"],["read","red"],["plane","plain"],["through","threw"],["whole","hole"],["way","weigh"],["be","bee"],
  ["oclock","o'clock"],["ok","okay"],["email","e-mail"]];
const HMAP = {}; HOMO.forEach((g, i) => g.forEach(w => { HMAP[w] = 'h' + i; }));

export function norm(s) {
  let t = String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[’‘`]/g, "'").replace(/[^a-z0-9' ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return [];
  return t.split(' ').flatMap(w => (CONTR[w] || NUM[w] || w).split(' '))
    .map(w => w.replace(/'/g, '')).filter(Boolean);
}

// Clave fonetica simple (consonantes principales), para errores tipicos del reconocedor
export function phon(w) {
  let s = w.replace(/^kn/, 'n').replace(/^wr/, 'r').replace(/^wh/, 'w').replace(/ph/g, 'f').replace(/ck/g, 'k')
    .replace(/gh/g, '').replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k').replace(/q/g, 'k').replace(/x/g, 'ks')
    .replace(/z/g, 's').replace(/dg/g, 'j').replace(/th/g, '0');
  const first = s.charAt(0);
  s = first + s.slice(1).replace(/[aeiouyhw]/g, '');
  return s.replace(/(.)\1+/g, '$1');
}

function lev(a, b) {
  const m = a.length, n = b.length; let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  return prev[n];
}

// 1 = correcta (igual, homofono o mismo sonido) · 0.5 = parecida · 0 = distinta
export function wordMatch(t, h) {
  if (t === h) return 1;
  if (HMAP[t] && HMAP[t] === HMAP[h]) return 1;
  if (t.length > 2 && h.length > 2 && phon(t) === phon(h)) return 1;
  const r = 1 - lev(t, h) / Math.max(t.length, h.length);
  return r >= 0.75 ? 0.5 : 0;
}

// Alineacion en orden (LCS ponderada). Devuelve puntaje 0-100 y el detalle por palabra.
// opts.lenient: palabras (por ejemplo, el nombre del usuario) que cuentan completas si se parecen
export function evaluate(target, heard, opts = {}) {
  const T = norm(target), H = norm(heard);
  const LEN = new Set((opts.lenient || []).flatMap(x => norm(x)));
  if (!T.length) return { score: 0, words: [], extra: 0 };
  if (!H.length) return { score: 0, words: T.map(w => ({ w, s: 0 })), extra: 0 };
  const n = T.length, m = H.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    let k = wordMatch(T[i - 1], H[j - 1]); if (k > 0 && LEN.has(T[i - 1])) k = 1;
    dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1], k > 0 ? dp[i - 1][j - 1] + k : -1);
  }
  const res = new Array(n).fill(0); let used = 0, i = n, j = m;
  while (i > 0 && j > 0) {
    let k = wordMatch(T[i - 1], H[j - 1]); if (k > 0 && LEN.has(T[i - 1])) k = 1;
    if (k > 0 && dp[i][j] === dp[i - 1][j - 1] + k) { res[i - 1] = k; used++; i--; j--; }
    else if (dp[i - 1][j] >= dp[i][j - 1]) i--; else j--;
  }
  const got = res.reduce((a, b) => a + b, 0);
  const extra = Math.max(0, m - used);                 // palabras dichas que no estan en la frase
  const recall = got / n;                              // cuanto de la frase dijiste bien
  const precision = got / Math.max(m, 1);              // penaliza palabras de sobra
  let score = Math.round(100 * (0.85 * recall + 0.15 * Math.min(1, precision)));
  if (got === n && extra === 0) score = 100;
  if (got < n && score >= 100) score = 99;
  return { score: Math.max(0, Math.min(100, score)), words: T.map((w, x) => ({ w, s: res[x] })), extra };
}

export function pronScore(target, heard, opts) { return evaluate(target, heard, opts).score; }

export function pronLevel(p) {
  if (p >= 90) return ['🟢 ¡Excelente!', 's-ex'];
  if (p >= 70) return ['🟢 Muy bien', 's-ok'];
  if (p >= 50) return ['🟡 Sigue practicando', 's-mid'];
  return ['🔴 Necesitas mejorar, escucha y repite', 's-low'];
}
