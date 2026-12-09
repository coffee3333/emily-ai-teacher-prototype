// Lippensync-Engine: Text/Audio/Zeitstempel -> Visem-Mischung und Mundparameter pro Frame.
// Unabhängig vom Renderer (Foto-Morphing, Foto-Warp oder SVG).
(function () {
'use strict';
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const nowSec = () => performance.now() / 1000;

/* ---------------------------------------------------------------
   Viseme: 15 Standard (Oculus/Meta) + ö, ü, Schwa, als Mundparameter
---------------------------------------------------------------- */
const PARAMS = ['jaw', 'wide', 'round', 'upper', 'tuck', 'press', 'tongue'];
const V = {
  sil: { jaw: 0, wide: 0, round: 0, upper: 0, tuck: 0, press: .15, tongue: 0 },
  PP: { jaw: 0, wide: -.05, round: .1, upper: 0, tuck: 0, press: 1, tongue: 0 },
  FF: { jaw: .12, wide: .1, round: 0, upper: .6, tuck: 1, press: 0, tongue: 0 },
  TH: { jaw: .26, wide: .15, round: 0, upper: .35, tuck: 0, press: 0, tongue: 1 },
  DD: { jaw: .24, wide: .2, round: 0, upper: .3, tuck: 0, press: 0, tongue: .55 },
  kk: { jaw: .34, wide: .15, round: 0, upper: .2, tuck: 0, press: 0, tongue: .2 },
  CH: { jaw: .2, wide: -.35, round: .75, upper: .5, tuck: 0, press: 0, tongue: 0 },
  SS: { jaw: .12, wide: .45, round: 0, upper: .55, tuck: 0, press: 0, tongue: 0 },
  nn: { jaw: .2, wide: .15, round: 0, upper: .2, tuck: 0, press: 0, tongue: .6 },
  RR: { jaw: .24, wide: -.15, round: .4, upper: .15, tuck: 0, press: 0, tongue: .15 },
  aa: { jaw: .9, wide: .15, round: 0, upper: .2, tuck: 0, press: 0, tongue: 0 },
  E: { jaw: .5, wide: .5, round: 0, upper: .35, tuck: 0, press: 0, tongue: .1 },
  ih: { jaw: .28, wide: .78, round: 0, upper: .45, tuck: 0, press: 0, tongue: .1 },
  oh: { jaw: .6, wide: -.35, round: .75, upper: .05, tuck: 0, press: 0, tongue: 0 },
  ou: { jaw: .3, wide: -.55, round: 1, upper: 0, tuck: 0, press: 0, tongue: 0 },
  oe: { jaw: .4, wide: -.2, round: .65, upper: .1, tuck: 0, press: 0, tongue: 0 },
  ue: { jaw: .2, wide: -.3, round: .9, upper: .2, tuck: 0, press: 0, tongue: .1 },
  schwa: { jaw: .22, wide: .05, round: 0, upper: .1, tuck: 0, press: 0, tongue: 0 }
};
const VLABEL = { sil: 'Ruhe', PP: 'p b m', FF: 'f v', TH: 'th', DD: 't d', kk: 'k g', CH: 'sch ch j', SS: 's z', nn: 'n l', RR: 'r', aa: 'a', E: 'e ä', ih: 'i', oh: 'o', ou: 'u w', oe: 'ö', ue: 'ü', schwa: 'e (bitte)' };
const VOWELS = new Set(['aa', 'E', 'ih', 'oh', 'ou', 'oe', 'ue', 'schwa']);
const WEIGHT = { aa: 1.25, E: 1.15, ih: 1.05, oh: 1.2, ou: 1.15, PP: .8, FF: .85, TH: .8, DD: .6, kk: .65, CH: .9, SS: .9, nn: .7, RR: .6, oe: 1.2, ue: 1.15, schwa: .8, sil: 1 };
// Koartikulation: wie stark ein Laut sich gegen seine Nachbarn durchsetzt
const DOMINANCE = { PP: 1.6, FF: 1.2, TH: 1, CH: 1.1, SS: 1, aa: 1.45, oh: 1.35, ou: 1.35, oe: 1.25, ue: 1.3, E: 1.25, ih: 1.2, schwa: .8, DD: .65, nn: .6, kk: .6, RR: .75, sil: .9 };

/* ---------------------------------------------------------------
   Englisch: Aussprache-Wörterbuch für häufige Wörter (ARPAbet -> Visem)
---------------------------------------------------------------- */
const ARPA = {
  AA: 'aa', AE: 'E', AH: 'schwa', AO: 'oh', AW: 'aa ou', AY: 'aa ih', EH: 'E', ER: 'RR', EY: 'E ih', IH: 'ih', IY: 'ih',
  OW: 'oh ou', OY: 'oh ih', UH: 'ou', UW: 'ou', B: 'PP', P: 'PP', M: 'PP', F: 'FF', V: 'FF', TH: 'TH', DH: 'TH',
  T: 'DD', D: 'DD', N: 'nn', L: 'nn', S: 'SS', Z: 'SS', SH: 'CH', ZH: 'CH', CH: 'CH', JH: 'CH', K: 'kk', G: 'kk',
  NG: 'kk', HH: '', R: 'RR', W: 'ou', Y: 'ih'
};
const EN_DICT_SRC = `the:DH AH|a:AH|an:AE N|and:AE N D|to:T UW|of:AH V|in:IH N|is:IH Z|it:IH T|you:Y UW|that:DH AE T|he:HH IY|was:W AA Z|for:F AO R|on:AA N|are:AA R|as:AE Z|with:W IH TH|his:HH IH Z|they:DH EY|i:AY|at:AE T|be:B IY|this:DH IH S|have:HH AE V|from:F R AH M|or:AO R|one:W AH N|had:HH AE D|by:B AY|but:B AH T|not:N AA T|what:W AH T|all:AO L|were:W ER|we:W IY|when:W EH N|your:Y AO R|can:K AE N|said:S EH D|there:DH EH R|use:Y UW Z|each:IY CH|which:W IH CH|she:SH IY|do:D UW|how:HH AW|their:DH EH R|if:IH F|will:W IH L|up:AH P|other:AH DH ER|about:AH B AW T|out:AW T|many:M EH N IY|then:DH EH N|them:DH EH M|these:DH IY Z|so:S OW|some:S AH M|her:HH ER|would:W UH D|make:M EY K|like:L AY K|him:HH IH M|into:IH N T UW|time:T AY M|has:HH AE Z|look:L UH K|two:T UW|more:M AO R|write:R AY T|go:G OW|see:S IY|number:N AH M B ER|no:N OW|way:W EY|could:K UH D|people:P IY P AH L|my:M AY|than:DH AE N|first:F ER S T|water:W AO T ER|been:B IH N|call:K AO L|who:HH UW|its:IH T S|now:N AW|find:F AY N D|long:L AO NG|down:D AW N|day:D EY|did:D IH D|get:G EH T|come:K AH M|made:M EY D|may:M EY|part:P AA R T|over:OW V ER|new:N UW|know:N OW|world:W ER L D|work:W ER K|our:AW ER|us:AH S|why:W AY|where:W EH R|here:HH IY R|very:V EH R IY|every:EH V R IY|welcome:W EH L K AH M|today:T AH D EY|learn:L ER N|learning:L ER N IH NG|learned:L ER N D|education:EH JH AH K EY SH AH N|liberating:L IH B ER EY T IH NG|syllable:S IH L AH B AH L|shapes:SH EY P S|shape:SH EY P|explore:IH K S P L AO R|together:T AH G EH DH ER|knowledge:N AA L IH JH|teacher:T IY CH ER|teachers:T IY CH ER Z|student:S T UW D AH N T|students:S T UW D AH N T S|school:S K UW L|science:S AY AH N S|technology:T EH K N AA L AH JH IY|kenya:K EH N Y AH|africa:AE F R IH K AH|african:AE F R IH K AH N|hello:HH AH L OW|thank:TH AE NG K|thanks:TH AE NG K S|good:G UH D|great:G R EY T|question:K W EH S CH AH N|questions:K W EH S CH AH N Z|answer:AE N S ER|think:TH IH NG K|future:F Y UW CH ER|energy:EH N ER JH IY|hydrogen:HH AY D R AH JH AH N|fuel:F Y UW L|cell:S EH L|cells:S EH L Z|professor:P R AH F EH S ER|lesson:L EH S AH N|course:K AO R S|let's:L EH T S|let:L EH T|because:B IH K AO Z|important:IH M P AO R T AH N T|understand:AH N D ER S T AE N D|together:T AH G EH DH ER|community:K AH M Y UW N AH T IY|life:L AY F|mind:M AY N D|change:CH EY N JH|power:P AW ER|should:SH UH D|also:AO L S OW|only:OW N L IY|just:JH AH S T|even:IY V AH N|because:B IH K AH Z|through:TH R UW|should:SH UH D|does:D AH Z|done:D AH N|love:L AH V|live:L IH V|give:G IH V|move:M UW V|any:EH N IY|again:AH G EH N|once:W AH N S|women:W IH M AH N|woman:W UH M AH N|children:CH IH L D R AH N|idea:AY D IY AH|ideas:AY D IY AH Z|area:EH R IY AH|really:R IH L IY|want:W AA N T|talk:T AO K|walk:W AO K|half:HH AE F|laugh:L AE F|enough:IH N AH F|though:DH OW|thought:TH AO T|eye:AY|eyes:AY Z|friend:F R EH N D|friends:F R EH N D Z|heart:HH AA R T|build:B IH L D|busy:B IH Z IY|sure:SH UH R|word:W ER D|words:W ER D Z|young:Y AH NG|country:K AH N T R IY|money:M AH N IY|mother:M AH DH ER|father:F AA DH ER|brother:B R AH DH ER|year:Y IH R|years:Y IH R Z|sustainable:S AH S T EY N AH B AH L|climate:K L AY M AH T|lab:L AE B|mission:M IH SH AH N|mentor:M EH N T AO R|platform:P L AE T F AO R M|karibu:K AA R IY B UW|asante:AA S AA N T EY|jambo:JH AA M B OW|habari:HH AA B AA R IY`;
const EN_DICT = {};
for (const e of EN_DICT_SRC.split('|')) {
  const [w, ph] = e.split(':');
  EN_DICT[w] = ph.split(' ').map(p => ARPA[p]).filter(Boolean).join(' ');
}

/* ---------------------------------------------------------------
   Graphem -> Visem (Deutsch, Englisch, Kiswahili), mit Buchstaben-Spannen
   ($ = nur am Wortende)
---------------------------------------------------------------- */
const CONS = [['b', 'PP'], ['p', 'PP'], ['m', 'PP'], ['f', 'FF'], ['v', 'FF'], ['t', 'DD'], ['d', 'DD'], ['l', 'nn'], ['n', 'nn'],
  ['k', 'kk'], ['g', 'kk'], ['c', 'kk'], ['q', 'kk'], ['x', 'kk SS'], ['h', '-'], ['r', 'RR'], ['s', 'SS'], ['z', 'SS']];
const RULES = {
  de: [['tsch', 'CH'], ['sch', 'CH'], ['chs', 'kk SS'], ['ch', 'kk'], ['ck', 'kk'], ['ng', 'nn kk'], ['pf', 'PP FF'], ['ph', 'FF'], ['qu', 'kk FF'],
    ['tz', 'DD SS'], ['th', 'DD'], ['sp', 'CH PP'], ['st', 'CH DD'],
    ['ei', 'aa ih'], ['ai', 'aa ih'], ['ey', 'aa ih'], ['ie', 'ih:'], ['eu', 'oh ih'], ['äu', 'oh ih'], ['au', 'aa ou'],
    ['aa', 'aa:'], ['ee', 'E:'], ['oo', 'oh:'], ['ah', 'aa:'], ['eh', 'E:'], ['oh', 'oh:'], ['uh', 'ou:'], ['ih', 'ih:'], ['äh', 'E:'], ['öh', 'oe:'], ['üh', 'ue:'],
    ['en$', 'schwa nn'], ['el$', 'schwa nn'], ['em$', 'schwa PP'], ['es$', 'schwa SS'], ['er$', 'schwa'], ['e$', 'schwa'],
    ['a', 'aa'], ['e', 'E'], ['i', 'ih'], ['o', 'oh'], ['u', 'ou'], ['ä', 'E'], ['ö', 'oe'], ['ü', 'ue'], ['y', 'ue'],
    ['w', 'FF'], ['j', 'ih'], ['ß', 'SS'], ['z', 'DD SS'], ...CONS],
  en: [['tion', 'CH schwa nn'], ['sion', 'CH schwa nn'], ['ture', 'CH RR'], ['ough', 'oh'], ['ould', 'ou DD'], ['igh', 'aa ih'], ['tch', 'CH'], ['dge', 'CH'],
    ['ing$', 'ih kk'], ['ed$', 'DD'], ['le$', 'schwa nn'], ['er$', 'RR'], ['y$', 'ih'], ['mb$', 'PP'],
    ['th', 'TH'], ['sh', 'CH'], ['ch', 'CH'], ['ph', 'FF'], ['wh', 'ou'], ['wr', 'RR'], ['kn', 'nn'], ['gh', '-'],
    ['ng', 'kk'], ['ck', 'kk'], ['qu', 'kk ou'], ['ce', 'SS'], ['ci', 'SS ih'], ['cy', 'SS ih'], ['ge', 'CH'], ['gi', 'CH ih'],
    ['all', 'oh nn'], ['oo', 'ou:'], ['ee', 'ih:'], ['ea', 'ih:'], ['ai', 'E ih'], ['ay', 'E ih'], ['oa', 'oh ou'], ['ou', 'aa ou'], ['ow', 'aa ou'],
    ['oi', 'oh ih'], ['oy', 'oh ih'], ['au', 'oh:'], ['aw', 'oh:'], ['ew', 'ih ou'], ['ue', 'ou'], ['ie', 'ih'],
    ['er', 'RR'], ['ir', 'RR'], ['ur', 'RR'], ['ar', 'aa: RR'], ['or', 'oh: RR'],
    ['a', 'E'], ['e', 'E'], ['i', 'ih'], ['o', 'aa'], ['u', 'schwa'], ['y', 'ih'], ['w', 'ou'], ['j', 'CH'], ...CONS],
  sw: [["ng'", 'kk'], ['ngʼ', 'kk'], ['ng’', 'kk'], ['ng', 'nn kk'], ['ny', 'nn ih'], ['ch', 'CH'], ['sh', 'CH'], ['th', 'TH'], ['dh', 'TH'], ['gh', 'kk'],
    ['mb', 'PP'], ['nd', 'nn DD'], ['nj', 'nn CH'], ['nz', 'nn SS'],
    ['a', 'aa'], ['e', 'E'], ['i', 'ih'], ['o', 'oh'], ['u', 'ou'], ['j', 'CH'], ['w', 'ou'], ['y', 'ih'], ...CONS]
};
for (const k in RULES) RULES[k].sort((a, b) => b[0].replace('$', '').length - a[0].replace('$', '').length);
const EN_LONG = { a: 'E ih', i: 'aa ih', o: 'oh ou', u: 'ih ou', e: 'ih' };
const isCons = c => /[bcdfghjklmnpqrstvwxz]/.test(c);

// Liefert [{v, wgt, amp, i0, i1}] mit Buchstaben-Spannen im (kleingeschriebenen) Wort
function wordToVisemes(word, lang) {
  const w = word.toLowerCase();
  const letters = w.replace(/[^\p{L}]/gu, '');
  if (!letters) return [];
  const mk = (str, i0, i1) => {
    const parts = str.split(' ').filter(Boolean);
    return parts.map((p, k) => {
      const long = p.endsWith(':'), v = long ? p.slice(0, -1) : p;
      const a = i0 + (i1 - i0) * k / parts.length, b = i0 + (i1 - i0) * (k + 1) / parts.length;
      return { v, wgt: WEIGHT[v] * (long ? 1.5 : 1) * (parts.length > 1 && VOWELS.has(v) ? .75 : 1), i0: a, i1: b };
    });
  };
  let out = [];
  if (lang === 'en' && EN_DICT[letters.replace(/’/g, "'")] !== undefined) out = mk(EN_DICT[letters], 0, w.length);
  else if (lang === 'en' && EN_DICT[w.replace(/[^a-z']/g, '')] !== undefined) out = mk(EN_DICT[w.replace(/[^a-z']/g, '')], 0, w.length);
  else {
    const rules = RULES[lang] || RULES.en;
    // Englisch: stummes End-e macht den Vokal davor lang (make, time, home)
    let longAt = -1, silentAt = -1;
    if (lang === 'en') {
      const m = w.match(/([aeiou])([bcdfgklmnprstvz])e(s|d)?$/);
      if (m && w.length > 3) { longAt = m.index; silentAt = m.index + 2; }
    }
    let i = 0;
    while (i < w.length) {
      const c = w[i];
      if (i === silentAt) { i++; continue; }
      if (i === longAt) { out.push(...mk(EN_LONG[c], i, i + 1)); i++; continue; }
      if (!/\p{L}/u.test(c)) { i++; continue; }
      // doppelte Konsonanten verlängern den vorigen Laut
      if (lang !== 'sw' && i > 0 && c === w[i - 1] && isCons(c) && out.length) { out[out.length - 1].i1 = i + 1; i++; continue; }
      let hit = null;
      for (const r of rules) {
        const end = r[0].endsWith('$'), g = end ? r[0].slice(0, -1) : r[0];
        if (w.startsWith(g, i) && (!end || i + g.length === w.length)) { hit = [g, r[1]]; break; }
      }
      if (!hit) { i++; continue; }
      if (hit[1] !== '-') out.push(...mk(hit[1], i, i + hit[0].length));
      else if (out.length) out[out.length - 1].i1 = i + hit[0].length;
      i += hit[0].length;
    }
    // englisches Einzel-a ("a") und a am Wortende = Schwa
    if (lang === 'en' && out.length && letters.length > 2 && /a$/.test(letters) && out[out.length - 1].v === 'E') out[out.length - 1].v = 'schwa';
  }
  let first = true;
  for (const s of out) if (VOWELS.has(s.v)) { s.amp = first ? 1 : .86 + Math.random() * .1; first = false; }
  return out;
}
const UNIT = .085;
function textToSegs(text, lang, rate = 1) {
  const segs = [];
  const tokens = text.match(/[\p{L}'’ʼ]+|[.,;:!?…]/gu) || [];
  for (const tk of tokens) {
    if (/^[.!?…]$/.test(tk)) { segs.push({ v: 'sil', d: .42 / rate }); continue; }
    if (/^[,;:]$/.test(tk)) { segs.push({ v: 'sil', d: .22 / rate }); continue; }
    for (const s of wordToVisemes(tk, lang)) segs.push({ v: s.v, d: s.wgt * UNIT / rate, amp: s.amp });
  }
  segs.push({ v: 'sil', d: .3 });
  return segs;
}

/* ---------------------------------------------------------------
   Zeitleiste + Koartikulation (Dominanzmodell nach Cohen/Massaro)
---------------------------------------------------------------- */
const player = { segs: null, start: 0, clock: nowSec, i: 0, total: 0, lead: .045, onDone: null };
function finalize(segs) {
  for (const s of segs) {
    const d = s.t1 - s.t0;
    s.c = (s.t0 + s.t1) / 2;
    s.half = d * (VOWELS.has(s.v) ? .3 : (s.v === 'PP' || s.v === 'FF') ? .2 : .12);   // Plateau
    s.tau = clamp(d * .55, .03, s.v === 'sil' ? .2 : .11);
    s.dom = DOMINANCE[s.v] || 1;
  }
  return segs;
}
// relative Dauern -> absolute Zeiten
function playSegs(segs, clock = nowSec, startAt) {
  let t = 0;
  for (const s of segs) { s.t0 = t; t += s.d; s.t1 = t; }
  playAbsolute(segs, clock, startAt);
}
function playAbsolute(segs, clock = nowSec, startAt) {
  player.segs = finalize(segs); player.total = segs.length ? segs[segs.length - 1].t1 : 0;
  player.clock = clock; player.i = 0;
  player.start = startAt !== undefined ? startAt : clock();
}
// Mischung der Viseme zum Zeitpunkt t: jede Silbe wirkt mit einer glockenförmigen Kurve,
// Nachbarn überlappen weich; Lippenschlüsse (p/b/m, f/v) setzen sich durch.
function sampleMix() {
  if (!player.segs) return null;
  const tt = player.clock() - player.start + player.lead;
  if (tt > player.total + .15) { player.segs = null; if (player.onDone) { const f = player.onDone; player.onDone = null; f(); } return null; }
  const S = player.segs;
  let i = player.i;
  while (i > 0 && S[i].t0 > tt) i--;
  while (i < S.length - 1 && S[i].t1 <= tt) i++;
  player.i = i;
  const mix = {}; let sum = 0;
  for (let k = Math.max(0, i - 4); k <= Math.min(S.length - 1, i + 4); k++) {
    const s = S[k];
    const dist = Math.max(0, Math.abs(tt - s.c) - s.half);
    const d = s.dom * Math.exp(-((dist / s.tau) ** 2));
    if (d < 1e-4) continue;
    const amp = VOWELS.has(s.v) ? (s.amp || 1) : 1;
    mix[s.v] = (mix[s.v] || 0) + d * amp;
    if (amp < 1) mix.sil = (mix.sil || 0) + d * (1 - amp);
    sum += d;
  }
  if (sum < 1e-6) return { sil: 1 };
  for (const k in mix) mix[k] /= sum;
  mix.__seg = S[i];
  return mix;
}

/* ---------------------------------------------------------------
   Audio-Analyse (Datei/Mikrofon ohne Zeitstempel)
---------------------------------------------------------------- */
let analyser = null, audioCtx = null, fbuf = null, tbuf = null, anState = { peak: .05, floor: .003 };
function audioTarget() {
  analyser.getFloatTimeDomainData(tbuf); analyser.getByteFrequencyData(fbuf);
  let rms = 0; for (let i = 0; i < tbuf.length; i++) rms += tbuf[i] * tbuf[i];
  rms = Math.sqrt(rms / tbuf.length);
  anState.peak = Math.max(anState.peak * .997, rms);
  anState.floor = rms < anState.floor ? lerp(anState.floor, rms, .2) : anState.floor * 1.0008;
  const lvl = clamp((rms - anState.floor * 1.6) / Math.max(.01, anState.peak * .75 - anState.floor));
  const hz = audioCtx.sampleRate / analyser.fftSize;
  let tot = 0, cen = 0, hi = 0;
  for (let i = 1; i < fbuf.length; i++) {
    const fq = i * hz; if (fq < 150 || fq > 8000) continue;
    const e = fbuf[i] * fbuf[i]; tot += e; cen += e * fq; if (fq > 3500) hi += e;
  }
  const c = tot ? cen / tot : 0, hr = tot ? hi / tot : 0;
  if (lvl < .07) return { ...V.sil, press: .35 };
  if (hr > .32 && lvl < .65) return { ...V.SS };
  const round = clamp((1150 - c) / 650), wide = clamp((c - 1350) / 1100) * .75 - round * .45;
  return { jaw: .12 + lvl * .82, wide, round, upper: clamp(wide) * .45, tuck: 0, press: 0, tongue: 0 };
}
function ensureCtx() { if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)(); if (audioCtx.state === 'suspended') audioCtx.resume(); return audioCtx; }
function attachAnalyser(node) {
  analyser = audioCtx.createAnalyser(); analyser.fftSize = 1024; analyser.smoothingTimeConstant = .45;
  node.connect(analyser); fbuf = new Uint8Array(analyser.frequencyBinCount); tbuf = new Float32Array(analyser.fftSize);
  anState = { peak: .05, floor: .003 };
}

/* ---------------------------------------------------------------
   Zustand pro Frame
---------------------------------------------------------------- */
const st = { ...V.sil };
let mixOut = { sil: 1 };
const SPEED = { jaw: 20, wide: 17, round: 15, upper: 20, tuck: 30, press: 42, tongue: 24 };
let manual = null, manualUntil = 0, speaking = false, lastVowelAt = 0, curAudio = null, curSource = null, micStream = null;
const events = { onViseme: null, onVowel: null, onSpeakStart: null, onSpeakEnd: null };

function update(dt) {
  const t = nowSec();
  let target = V.sil, active = 'sil', mix = null;
  if (manual && t < manualUntil) { mix = { [manual]: 1 }; active = manual; }
  else {
    manual = null;
    mix = sampleMix();
    if (mix) {
      const seg = mix.__seg; delete mix.__seg;
      let best = 'sil', bw = 0; for (const k in mix) if (mix[k] > bw) { bw = mix[k]; best = k; }
      active = best;
      if (seg && VOWELS.has(seg.v) && seg !== player.lastSeg && t - lastVowelAt > .3) { lastVowelAt = t; events.onVowel && events.onVowel(seg.v); }
      if (seg) player.lastSeg = seg;
    } else if (analyser) { target = audioTarget(); active = target.jaw > .1 ? 'audio' : 'sil'; }
    else mix = { sil: 1 };
  }
  if (mix) { // Mundparameter als gewichtete Mischung (für Renderer ohne Foto-Keyframes)
    target = {}; for (const k of PARAMS) { let s = 0; for (const v in mix) s += (V[v] ? V[v][k] : 0) * mix[v]; target[k] = s; }
  }
  for (const k of PARAMS) st[k] += (target[k] - st[k]) * (1 - Math.exp(-dt * SPEED[k]));
  mixOut = active === 'audio' ? null : mix;
  if (active !== update.last) { update.last = active; events.onViseme && events.onViseme(active); }
  update.active = active;
  return st;
}

/* ---------------------------------------------------------------
   Web Speech (Browser-Stimme)
---------------------------------------------------------------- */
const LANGS = { de: ['de-DE', 'de'], en: ['en-KE', 'en-ZA', 'en-NG', 'en-GB', 'en-IE', 'en-AU', 'en-US', 'en'], sw: ['sw-KE', 'sw-TZ', 'sw', 'en-KE'] };
function voicesFor(lang) {
  const all = 'speechSynthesis' in window ? speechSynthesis.getVoices() : [];
  const pref = LANGS[lang] || LANGS.en;
  const idx = v => pref.findIndex(p => v.lang.replace('_', '-').toLowerCase().startsWith(p.toLowerCase()));
  const male = v => /male|daniel|thomas|chilemba|rafiki|george|arthur|james|reed|eddy|rocko|markus|yannick|hans|aaron|fred|ralph/i.test(v.name) && !/female/i.test(v.name) ? -1 : 0;
  return all.filter(v => idx(v) >= 0).sort((a, b) => idx(a) - idx(b) || male(a) - male(b));
}
let cal = 1, token = 0;
function stop() {
  token++;
  try { speechSynthesis.cancel(); } catch (e) {}
  player.segs = null; player.onDone = null; speaking = false;
  if (curAudio) { curAudio.pause(); curAudio = null; }
  if (curSource) { try { curSource.stop(); } catch (e) {} curSource = null; }
  if (micStream) { micStream.getTracks().forEach(t => t.stop()); micStream = null; }
  analyser = null;
}
function speak(text, opts = {}) {
  stop();
  const my = token, lang = opts.lang || 'en', rate = opts.rate || 1;
  if (!('speechSynthesis' in window)) { playSegs(textToSegs(text, lang, rate)); return; }
  const voice = speechSynthesis.getVoices().find(v => v.name === opts.voice) || voicesFor(lang)[0];
  events.onSpeakStart && events.onSpeakStart();
  const parts = (text.match(/[^.!?…]+[.!?…]*/g) || [text]).map(s => s.trim()).filter(Boolean);
  parts.forEach((sentence, idx) => {
    const u = new SpeechSynthesisUtterance(sentence);
    if (voice) { u.voice = voice; u.lang = voice.lang; } else u.lang = (LANGS[lang] || LANGS.en)[0];
    u.rate = rate;
    let got = false, lastB = null, lastPred = 0;
    u.onstart = () => {
      if (my !== token) return; speaking = true; const t0 = nowSec();
      setTimeout(() => { if (!got && my === token && speaking) playSegs(textToSegs(sentence, lang, rate / cal), nowSec, t0); }, 400);
    };
    u.onboundary = e => {
      if (my !== token || (e.name && e.name !== 'word')) return;
      const rest = sentence.slice(e.charIndex), m = rest.match(/^[^\s]+/); if (!m) return;
      const word = e.charLength ? rest.slice(0, e.charLength) : m[0], t = nowSec();
      if (lastB !== null && lastPred > 0) { const r = (t - lastB) / lastPred; if (r > .4 && r < 2.5) cal = clamp(cal * .75 + r * .25, .6, 1.8); }
      got = true; lastB = t;
      const segs = wordToVisemes(word, lang).map(s => ({ v: s.v, d: s.wgt * UNIT / rate * cal, amp: s.amp }));
      lastPred = segs.reduce((a, s) => a + s.d, 0);
      segs.push({ v: 'sil', d: .12 });
      playSegs(segs);
    };
    u.onend = u.onerror = () => { if (my === token && idx === parts.length - 1) { speaking = false; player.segs = null; events.onSpeakEnd && events.onSpeakEnd(); } };
    speechSynthesis.speak(u);
  });
}

/* ---------------------------------------------------------------
   Zeichen-Zeitstempel (ElevenLabs) -> absolute Visem-Segmente
---------------------------------------------------------------- */
function alignmentToSegs(al, lang = 'en') {
  const ch = al.characters, s0 = al.character_start_times_seconds, s1 = al.character_end_times_seconds, segs = [];
  const isW = c => /[\p{L}'’ʼ]/u.test(c);
  let i = 0;
  while (i < ch.length) {
    if (!isW(ch[i])) {
      // Satzzeichen/Pausen: Mund schließt nur bei echter Pause
      const pauseEnd = (() => { let j = i; while (j < ch.length && !isW(ch[j])) j++; return j; })();
      const a = s0[i], b = pauseEnd < ch.length ? s0[pauseEnd] : s1[ch.length - 1] + .3;
      if (b - a > .14 || /[.,;:!?…]/.test(ch.slice(i, pauseEnd).join(''))) segs.push({ v: 'sil', t0: a, t1: Math.max(b, a + .05) });
      i = pauseEnd; continue;
    }
    let j = i; while (j < ch.length && isW(ch[j])) j++;
    const word = ch.slice(i, j).join(''), ws = s0[i], we = s1[j - 1];
    const vs = wordToVisemes(word, lang);
    if (vs.length) {
      const charT = k => k <= 0 ? ws : k >= word.length ? we : (s0[i + Math.floor(k)] + (s1[i + Math.floor(k)] - s0[i + Math.floor(k)]) * (k % 1));
      const raw = vs.map(v => ({ v: v.v, amp: v.amp, t0: charT(v.i0), t1: charT(v.i1) }));
      // lückenlos machen (stumme Buchstaben verschmelzen mit Nachbarn)
      raw[0].t0 = ws; raw[raw.length - 1].t1 = we;
      for (let k = 0; k < raw.length - 1; k++) { const m = (raw[k].t1 + raw[k + 1].t0) / 2; raw[k].t1 = m; raw[k + 1].t0 = m; }
      // Grenzen zur Hälfte nach typischer Lautdauer verteilen (Buchstaben sind keine Laute: "five", "make")
      const tot = vs.reduce((a, v) => a + v.wgt, 0) || 1; let acc = 0;
      for (let k = 0; k < raw.length - 1; k++) {
        acc += vs[k].wgt; const byW = ws + (we - ws) * acc / tot, m = (raw[k].t1 + byW) / 2;
        raw[k].t1 = m; raw[k + 1].t0 = m;
      }
      for (const r of raw) if (r.t1 - r.t0 < .025) r.t1 = r.t0 + .025;
      segs.push(...raw);
    }
    i = j;
  }
  segs.sort((a, b) => a.t0 - b.t0);
  segs.push({ v: 'sil', t0: segs.length ? segs[segs.length - 1].t1 : 0, t1: (segs.length ? segs[segs.length - 1].t1 : 0) + .4 });
  return segs;
}
// Spielt ein AudioBuffer sampelgenau und synchronisiert die Zeitleiste auf die Audio-Uhr
async function playBufferWithSegs(buf, segs) {
  const ctx = ensureCtx();
  const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination);
  curSource = src;
  const t0 = ctx.currentTime + .08;
  const lat = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
  playAbsolute(segs, () => ctx.currentTime - lat, t0);
  speaking = true; events.onSpeakStart && events.onSpeakStart();
  const my = token;
  src.onended = () => { if (my === token) { speaking = false; events.onSpeakEnd && events.onSpeakEnd(); } };
  src.start(t0);
}
function b64ToBuf(b64) { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; }
// ElevenLabs über den lokalen Server (server.py hält den API-Schlüssel)
async function speakElevenLabs(text, opts = {}) {
  stop();
  const my = token;
  ensureCtx();
  const r = await fetch(opts.endpoint || '/api/tts', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, voice_id: opts.voice || undefined, model_id: opts.model || undefined })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
  if (my !== token) return;
  const buf = await audioCtx.decodeAudioData(b64ToBuf(j.audio_base64));
  if (my !== token) return;
  const al = j.normalized_alignment || j.alignment;
  await playBufferWithSegs(buf, alignmentToSegs(al, opts.lang || 'en'));
  return { cached: !!j.cached };
}

/* ---------------------------------------------------------------
   Audio-Datei, Mikrofon, externe Zeitstempel
---------------------------------------------------------------- */
function playFile(file) {
  stop(); ensureCtx();
  const a = new Audio(URL.createObjectURL(file)); curAudio = a;
  const src = audioCtx.createMediaElementSource(a); src.connect(audioCtx.destination); attachAnalyser(src);
  a.onended = () => { analyser = null; };
  return a.play();
}
async function mic(on = true) {
  stop(); if (!on) return false;
  ensureCtx();
  micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  attachAnalyser(audioCtx.createMediaStreamSource(micStream));
  return true;
}
function playTimeline(evts, audioEl) {
  const ev = [...evts].sort((a, b) => a.t - b.t);
  const segs = ev.map((e, i) => ({ v: V[e.v] ? e.v : 'sil', t0: e.t, t1: Math.max(e.t + .01, ev[i + 1] ? ev[i + 1].t : e.t + .15) }));
  segs.push({ v: 'sil', t0: segs.length ? segs[segs.length - 1].t1 : 0, t1: (segs.length ? segs[segs.length - 1].t1 : 0) + .3 });
  if (audioEl) { playAbsolute(segs, () => audioEl.currentTime, 0); audioEl.play && audioEl.play(); }
  else playAbsolute(segs);
}
const AZURE = ['sil', 'aa', 'aa', 'oh', 'E', 'RR', 'ih', 'ou', 'oh', 'aa', 'oh', 'aa', 'kk', 'RR', 'nn', 'SS', 'CH', 'TH', 'FF', 'DD', 'kk', 'PP'];
function playAzureVisemes(audioEl, evts) {
  playTimeline(evts.map(e => ({ t: e.t !== undefined ? e.t : e.audioOffset / 1e7, v: AZURE[e.visemeId] || 'sil' })), audioEl);
}
function playCharAlignment(audioEl, al, lang = 'en') {
  const segs = alignmentToSegs(al, lang);
  if (audioEl) { playAbsolute(segs, () => audioEl.currentTime, 0); audioEl.play && audioEl.play(); }
  else playAbsolute(segs);
}

window.LipSync = {
  V, PARAMS, VLABEL, VOWELS, LANGS, events, update, speak, stop, voicesFor,
  speakElevenLabs, alignmentToSegs, playBufferWithSegs,
  playSilent: (text, lang, rate) => { stop(); playSegs(textToSegs(text, lang, rate)); },
  playFile, mic, playTimeline, playAzureVisemes, playCharAlignment, textToSegs, wordToVisemes,
  // LE-Tutor: fertige absolute Segmente {v,t0,t1,amp} auf einer fremden Uhr abspielen
  playSegsOn: (segs, clockObj) => playAbsolute(segs, () => clockObj.currentTime, 0),
  setViseme: (v, ms = 600) => { manual = v; manualUntil = nowSec() + ms / 1000; },
  set lead(s) { player.lead = s; }, get lead() { return player.lead; },
  get isSpeaking() { return speaking || !!player.segs; },
  get target() { return update.active || 'sil'; },
  get mix() { return mixOut; }   // {visem: gewicht} oder null (Audio-Analyse)
};
})();
