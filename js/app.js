/* MagicBooster — interfaccia. */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = n => Math.round(n).toLocaleString('it-CH');
  const usd = n => '$' + (n >= 100 ? fmt(n) : n.toFixed(2));

  const TOUR_DAILY = 150, SELL_RATE = 0.5; // torneo: 150 monete (100 fino al 4.12.2026) + 1 carta del torneo solo il primo completato del giorno
  // Elo e classifica sospesi per ora: i tornei danno solo monete. I dati Elo già salvati restano intatti.
  const ELO_ON = false;
  const FREE_EVERY = 6 * 3600e3, FREE_MAX = 2; // una bustina gratis ogni 6 ore, se ne accumulano al massimo 2
  const RARITY_IT = { common: 'Comune', uncommon: 'Non comune', rare: 'Rara', mythic: 'Mitica', special: 'Speciale', bonus: 'Bonus' };
  const rarityLabel = c => /Token/.test(c.type || '') ? 'Token' : /Emblem/.test(c.type || '') ? 'Emblema' : (RARITY_IT[c.rarity] || c.rarity || '');

  const S = {
    tab: 'bustine', pool: null, poolMap: new Map(), poolStatus: null,
    elo: new Map(), coll: new Map(), wallet: { coins: 0, earned: 0, spent: 0, sold: 0, free: FREE_MAX, freeAt: 0, mystery: 0, mysteryC: 0 },
    tour: null, history: [], settings: { showElo: false, view: 'card', sound: true, demo: false },
    sets: null, setInfo: new Map(), opening: null, cardexSet: null, cardexAll: false,
    lbQuery: '', setsQuery: '', setsSort: 'new', busy: false, downloading: null
  };

  /* ---------------- utilità UI ---------------- */
  const view = () => $('#view');
  /* Durante l'apertura di una bustina niente spoiler: avvisi (missioni, traguardi) e monete nella testata
     restano in attesa e compaiono solo nel riepilogo, quando tutte le carte sono state girate. */
  const holding = () => !!(S.uiHold && S.opening && S.opening.phase !== 'done' && S.tab === 'bustine');
  function releaseHeld() {
    if (holding()) return;
    S.uiHold = false;
    setCoins();
    const q = S.toastQ || []; S.toastQ = [];
    q.forEach((msg, i) => setTimeout(() => toast(msg), i * 2600));
  }
  function toast(msg) {
    if (holding()) { (S.toastQ = S.toastQ || []).push(msg); return; }
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2600);
  }
  function modal(html, cls = '') {
    const m = $('#modal'); m.className = 'modal ' + cls; m.innerHTML = `<div class="modal-box">${html}</div>`;
    m.onclick = e => { if (e.target === m || e.target.closest('[data-close]')) closeModal(); };
    return m;
  }
  function closeModal() { const m = $('#modal'); m.className = 'modal hidden'; m.innerHTML = ''; }
  function confirmBox(title, body, okLabel = 'Conferma') {
    return new Promise(res => {
      const m = modal(`<h3>${title}</h3><p>${body}</p><div class="row end"><button class="btn ghost" data-no>Annulla</button><button class="btn gold" data-ok>${okLabel}</button></div>`, 'small');
      m.querySelector('[data-ok]').onclick = () => { closeModal(); res(true); };
      m.querySelector('[data-no]').onclick = () => { closeModal(); res(false); };
    });
  }
  function tickFree() {
    const w = S.wallet;
    if (w.free == null) { w.free = FREE_MAX; w.freeAt = 0; }
    if (w.free >= FREE_MAX) { w.freeAt = 0; return false; }
    if (!w.freeAt) { w.freeAt = Date.now(); return true; }
    let changed = false;
    while (w.free < FREE_MAX && Date.now() - w.freeAt >= FREE_EVERY) { w.free++; w.freeAt += FREE_EVERY; changed = true; }
    if (w.free >= FREE_MAX) w.freeAt = 0;
    return changed;
  }
  function freeLeft() {
    const ms = Math.max(0, FREE_EVERY - (Date.now() - S.wallet.freeAt));
    const h = Math.floor(ms / 3600e3), m = Math.ceil((ms % 3600e3) / 60e3);
    return h ? `${h} h ${m} min` : `${m} min`;
  }
  // tempo che manca a mezzanotte (ora del dispositivo): lì si rinnovano missioni, serie, giochi e premio del torneo
  function untilMidnight() {
    const n = new Date(), m = new Date(n); m.setHours(24, 0, 0, 0);
    const ms = m - n, h = Math.floor(ms / 3600e3), mi = Math.floor((ms % 3600e3) / 60e3);
    return h ? `${h} h ${mi} min` : `${Math.max(1, mi)} min`;
  }
  const tLeft = () => `<span class="tleft">${untilMidnight()}</span>`; // aggiornato ogni 30 s da setCoins
  function freeShort() {
    const ms = Math.max(0, FREE_EVERY - (Date.now() - S.wallet.freeAt));
    return ms >= 3600e3 ? `${Math.floor(ms / 3600e3)} h` : `${Math.max(1, Math.ceil(ms / 60e3))} min`;
  }
  const demo = () => !!S.settings.demo;
  function setCoins() {
    if (holding()) return;
    $('#coins').textContent = fmt(S.wallet.coins);
    const tb = $('#todayBtn');
    if (tb) {
      const ms = (S.today && S.today.missions) || [], main = ms.filter(m => m.tier !== 'evidenza');
      const streak = (S.today && S.today.streak && S.today.streak.count) || 0, nd = main.filter(m => m.done).length;
      tb.classList.toggle('hidden', demo() || !ms.length);
      tb.querySelector('.tb-streak b').textContent = streak;
      tb.querySelector('.pips').innerHTML = ms.map(m => `<i class="${m.done ? 'on' : ''} ${m.tier === 'evidenza' ? 'feat' : ''}"></i>`).join('');
      tb.classList.toggle('all', !!main.length && main.every(m => m.done));
      tb.title = `Serie di accessi: ${streak} ${streak === 1 ? 'giorno' : 'giorni'} · missioni del giorno: ${nd} di ${main.length}`;
    }
    document.querySelectorAll('.tleft').forEach(e => { e.textContent = untilMidnight(); });
    const db = $('#demoBadge'); if (db) db.classList.toggle('hidden', !demo());
    const f = $('#free');
    if (f) {
      f.querySelector('b').textContent = S.wallet.free;
      const fi = f.querySelector('.w-sub');
      if (fi) { fi.textContent = S.wallet.free >= FREE_MAX ? '' : `+1 tra ${freeShort()}`; fi.classList.toggle('hidden', S.wallet.free >= FREE_MAX); }
      f.title = S.wallet.free >= FREE_MAX ? 'Bustine gratis disponibili (massimo raggiunto)' : `Bustine gratis · prossima tra ${freeLeft()}`;
    }
  }
  async function saveWallet() { setCoins(); await Store.put('meta', 'wallet', S.wallet); }
  function cardImg(src, cls = '', alt = '') { return src ? `<img class="${cls}" src="${esc(src)}" alt="${esc(alt)}" loading="lazy">` : `<div class="${cls} noimg">${esc(alt)}</div>`; }
  const coin = n => `<span class="price"><span class="coin"></span>${fmt(n)}</span>`;

  /* ---------------- Elo ---------------- */
  const eloOf = a => (ELO_ON ? (S.elo.get(a) || { r: 1000 }).r : 0);
  function eloRec(art, info) {
    let r = S.elo.get(art);
    if (!r) {
      const p = info || S.poolMap.get(art) || {};
      r = { r: Core.Elo.START, w: 0, l: 0, t: 0, titles: 0, second: 0, third: 0, name: p.name, crop: p.crop, normal: p.normal, artist: p.artist, set: p.set, setName: p.setName, year: p.year };
      S.elo.set(art, r);
    }
    return r;
  }

  /* ---------------- avvio ---------------- */
  async function init() {
    document.documentElement.style.setProperty('--card-back', `url('${Api.CARD_BACK}')`);
    try {
      const [wallet, tour, settings, poolStatus, history] = await Promise.all(['wallet', 'tour', 'settings', 'poolStatus', 'history'].map(k => Store.get('meta', k)));
      if (wallet) S.wallet = Object.assign(S.wallet, wallet);
      if (settings) S.settings = Object.assign(S.settings, settings);
      if (!S.settings.viewV2) { S.settings.view = 'card'; S.settings.viewV2 = true; await Store.put('meta', 'settings', S.settings); } // carta intera è il nuovo predefinito
      S.tour = tour || null; S.poolStatus = poolStatus || null; S.history = history || [];
      S.tourPrizeDay = (await Store.get('meta', 'torneoPremio')) || null;
      (await Store.entries('elo')).forEach(([k, v]) => S.elo.set(k, v));
      (await Store.entries('collection')).forEach(([k, v]) => S.coll.set(k, v));
      // il pool completo non serve più: si liberano i ~50.000 record scaricati dalle versioni precedenti
      if (S.poolStatus) { Store.clear('pool').catch(() => {}); Store.del('meta', 'poolStatus').catch(() => {}); S.poolStatus = null; }
    } catch (e) {
      view().innerHTML = `<div class="panel"><h2>Salvataggio non disponibile</h2><p>Il browser blocca IndexedDB (${esc(e.message)}). Apri la cartella con un server locale o da Vercel.</p></div>`;
      return;
    }
    const qs = new URLSearchParams(location.search);
    if (qs.has('demo')) { S.settings.demo = qs.get('demo') !== '0'; await Store.put('meta', 'settings', S.settings); }
    if (tickFree()) await Store.put('meta', 'wallet', S.wallet);
    setCoins();
    setInterval(async () => { if (tickFree()) { await saveWallet(); toast('Nuova bustina gratis disponibile'); } else setCoins(); }, 30e3);
    document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => go(b.dataset.tab));
    if ($('#todayBtn')) $('#todayBtn').onclick = () => showToday(null);
    window.addEventListener('hashchange', () => go(location.hash.slice(1) || 'bustine', true));
    document.addEventListener('keydown', onKey);
    go(location.hash.slice(1) || 'bustine', true);
    setTimeout(async () => {
      if (demo()) return;
      await dayStart();
      // la finestra della serie va chiusa prima di mostrare quella dei traguardi
      while (!$('#modal').classList.contains('hidden')) await new Promise(r => setTimeout(r, 500));
      achInitialScan();
    }, 1200);
    setInterval(() => { if (!demo() && S.today && S.today.day !== today()) dayStart(); }, 60e3); // mezzanotte con la pagina aperta
    // in sottofondo, a riposo: indice delle bustine, prossimo torneo e prossimo round di Indovina il prezzo già pronti
    setTimeout(() => { Api.boosterIndex(); tourPrefetch(); }, 4000);
    setTimeout(async () => { await pgLoad(); if (demo() || S.pg.played < PG_PER_DAY) pgPrefetch(); }, 9000);
  }


  function go(tab, fromHash) {
    if (!['torneo', 'giochi', 'bustine', 'cardex', 'borsa', 'impostazioni'].concat(ELO_ON ? ['classifica'] : []).includes(tab)) tab = 'bustine';
    S.tab = tab;
    if (!fromHash && location.hash.slice(1) !== tab) { history.replaceState(null, '', '#' + tab); }
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    render();
  }

  function render() {
    if (S.uiHold && !holding()) releaseHeld(); // uscito dall'apertura (altra scheda o bustina finita)
    ({ torneo: renderTorneo, giochi: renderGiochi, borsa: renderBorsa, classifica: renderClassifica, bustine: renderBustine, cardex: renderCardex, impostazioni: renderImpostazioni })[S.tab]();
  }


  /* =====================================================================
     GIOCHI · INDOVINA IL PREZZO
     Ogni round 5 carte vere da Scryfall; stimi il prezzo con uno slider logaritmico.
     3 round al giorno. La scelta delle carte segue uno "scenario" diverso a ogni round
     così la composizione non è mai prevedibile (vedi pgPickRound).
     ===================================================================== */
  const PG_PER_DAY = 3, PG_CARDS = 5, PG_MIN = 0.1, PG_MAX = 500, PG_BONUS = 8;
  // fasce di prezzo logaritmiche (in $) e il loro peso di base nell'estrazione
  const PG_BANDS = [[0.1, 0.25], [0.25, 0.6], [0.6, 1.5], [1.5, 4], [4, 10], [10, 25], [25, 60], [60, 150], [150, 500]];
  const PG_W = [1, 1.15, 1.3, 1.35, 1.3, 1.15, 0.9, 0.65, 0.35];
  const PG_BASE = 'game:paper lang:en -is:digital -is:oversized -is:funny -t:token -t:emblem -layout:art_series -st:memorabilia -border:gold -is:promo -e:plst -e:sld -st:box is:nonfoil -t:basic';
  const PG_SCEN = {
    misto: { w: 40, label: 'Misto', desc: 'Carte di ogni tipo e di ogni epoca.' },
    set: { w: 20, label: 'Tutte dallo stesso set', desc: 'Il set non ti aiuta: conta solo la carta.' },
    rare: { w: 20, label: 'Solo rare e mitiche', desc: 'La rarità non ti aiuta: sono tutte rare o mitiche.' },
    ristampa: { w: 20, label: 'Ristampa', desc: 'Due carte hanno lo stesso nome: attento all\'edizione.' }
  };
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const pgVal = t => PG_MIN * Math.pow(PG_MAX / PG_MIN, t / 1000);           // slider 0..1000 → prezzo
  const pgPos = v => Math.round(1000 * Math.log(v / PG_MIN) / Math.log(PG_MAX / PG_MIN));
  const pgMoney = v => '$' + v.toFixed(2);
  // differenza stima − prezzo vero, con segno e in percentuale
  const pgDelta = (g, r) => { const d = g - r; if (Math.abs(d) < 0.005) return '$0.00'; return `${d >= 0 ? '+' : '−'}$${Math.abs(d).toFixed(2)} (${d >= 0 ? '+' : '−'}${Math.round(Math.abs(d) / r * 100)}%)`; };
  // valore dallo slider arrotondato a cifre "da prezzo": al centesimo sotto i 10 $, ai 10 centesimi sotto i 100 $, al dollaro sopra
  const pgNice = v => v < 10 ? Math.round(v * 100) / 100 : v < 100 ? Math.round(v * 10) / 10 : Math.round(v);
  // accetta "3.50", "3,50", "$3.5", "1'234.50", "1.234,50": l'ultimo separatore è quello dei decimali
  const pgParse = t => {
    let x = String(t).replace(/[^\d.,]/g, '');
    const last = Math.max(x.lastIndexOf('.'), x.lastIndexOf(','));
    if (last >= 0) x = x.slice(0, last).replace(/[.,]/g, '') + '.' + x.slice(last + 1).replace(/[.,]/g, '');
    if (!/^\d*\.?\d*$/.test(x) || !/\d/.test(x)) return null;
    const n = parseFloat(x);
    return isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
  };
  function pgScore(guess, real) {
    const r = Math.max(guess / real, real / guess);
    // premi alzati il 4.12.2026 (prima 10/5/3/1); tier = classe del pallino
    if (Math.abs(guess - real) < 0.005) return { coins: 15, tier: 10, label: 'Prezzo esatto!', r, exact: true };
    if (r <= 1.25) return { coins: 7, tier: 5, label: 'Perfetto', r };
    if (r <= 1.5) return { coins: 4, tier: 3, label: 'Molto vicino', r };
    if (r <= 2) return { coins: 2, tier: 1, label: 'Vicino', r };
    return { coins: 0, tier: 0, label: r <= 4 ? 'Lontano' : 'Molto lontano', r };
  }
  const pickW = pairs => { let t = pairs.reduce((a, [, w]) => a + w, 0), x = Math.random() * t; for (const [v, w] of pairs) { if ((x -= w) <= 0) return v; } return pairs[pairs.length - 1][0]; };

  async function pgLoad() {
    if (!S.pg) S.pg = (await Store.get('meta', 'priceGame')) || {};
    if (S.pg.day !== today()) { S.pg.day = today(); S.pg.played = 0; } // nuovo giorno: di nuovo 3 round
    S.pg.seen = S.pg.seen || [];
    S.pg.stats = S.pg.stats || { rounds: 0, cards: 0, perfect: 0, coins: 0 };
    return S.pg;
  }
  const pgSave = () => Store.put('meta', 'priceGame', S.pg);

  // carta casuale di una fascia, con ricerca nelle fasce vicine se quella è vuota per la query
  // /cards/random di Scryfall sceglie la carta ma non la stampa giusta (il prezzo può non corrispondere),
  // quindi si cerca per stampe e si prende una posizione a caso nei risultati.
  // totali delle ricerche salvati (7 giorni): risparmia una richiesta per ogni fascia
  let pgTotals = null;
  async function pgTotal(base, bg) {
    if (!pgTotals) {
      const c = await Store.get('cache', 'pgTotals'), fresh = c && c.m && Date.now() - c.at < 7 * 864e5;
      pgTotals = fresh ? new Map(c.m) : new Map(); pgTotals.at = fresh ? c.at : Date.now();
    }
    return pgTotals.get(base);
  }
  function pgTotalSet(base, n) { pgTotals.set(base, n); Store.put('cache', 'pgTotals', { at: pgTotals.at, m: [...pgTotals] }).catch(() => {}); }
  async function pgRandom(extra, band, avoid, bg) {
    const order = [band, band - 1, band + 1, band - 2, band + 2].filter(b => b >= 0 && b < PG_BANDS.length);
    for (const b of order) {
      const [lo, hi] = PG_BANDS[b];
      const q = encodeURIComponent(`${PG_BASE} ${extra} usd>=${lo} usd<${hi}`);
      const base = `/cards/search?q=${q}&unique=prints&order=set`;
      let total = await pgTotal(base, bg);
      let first = null;
      if (total == null) { first = await Api.scry(base, bg); total = first ? first.total_cards : 0; pgTotalSet(base, total); }
      if (!total) continue;
      for (let tries = 0; tries < 3; tries++) {
        const i = Math.floor(Math.random() * total), page = Math.floor(i / 175) + 1;
        const j = page === 1 && first ? first : await Api.scry(base + (page > 1 ? `&page=${page}` : ''), bg);
        const c = j && j.data && j.data[i % 175];
        if (!c || !c.prices || !c.prices.usd || avoid.has(c.name)) continue;
        return Api.slim(c);
      }
    }
    return null;
  }

  // bande per il round: almeno 3 fasce diverse e al massimo 2 carte nella stessa fascia
  function pgBands(n) {
    for (let k = 0; k < 50; k++) {
      const out = Array.from({ length: n }, () => pickW(PG_W.map((w, i) => [i, w])));
      const cnt = {}; out.forEach(b => cnt[b] = (cnt[b] || 0) + 1);
      if (Object.keys(cnt).length >= Math.min(3, n) && Math.max(...Object.values(cnt)) <= 2) return out;
    }
    return [1, 3, 4, 6, 7].slice(0, n);
  }

  async function pgPickRound(onStep, bg) {
    const scen = pickW(Object.entries(PG_SCEN).map(([k, v]) => [k, v.w]));
    const avoid = new Set(S.pg.seen);
    const cards = [];
    const take = c => { if (c) { cards.push(c); avoid.add(c.name); } };
    let extra = '', note = '';
    if (scen === 'set') {
      // set con abbastanza carte di valore diverso: espansioni e core set, dal 1995 in poi
      const sets = (await ensureSets()).filter(x => x.openable && x.date >= '1995' && x.count >= 150);
      const st = sets[Math.floor(Math.random() * sets.length)];
      extra = `e:${st.code}`; note = st.name;
    } else if (scen === 'rare') extra = 'r>=rare';
    let bands = pgBands(PG_CARDS);
    if (scen === 'ristampa') {
      // una carta di valore con almeno una ristampa molto più economica (rapporto ≥ 3)
      // una carta con più stampe; la seconda stampa è scelta a caso tra quelle con prezzo diverso almeno ×2,5
      // (più cara o più economica), così non è sempre "la stampa più economica"
      // 3 candidati alla volta in parallelo (prima uno alla volta: fino a 15 s), al massimo 3 giri
      const tryOne = async () => {
        const a = await pgRandom('prints>=3', pickW([[2, 1], [3, 1.3], [4, 1.4], [5, 1.3], [6, 1.1], [7, 0.8], [8, 0.4]]), avoid, bg);
        if (!a) return null;
        const pr = await Api.scry(`/cards/search?q=${encodeURIComponent(`!"${a.name}" ${PG_BASE} usd>0`)}&unique=prints`, bg);
        const others = ((pr && pr.data) || []).map(Api.slim).filter(c => c.usd && c.id !== a.id && Math.max(a.usd / c.usd, c.usd / a.usd) >= 2.5);
        return others.length ? [a, others[Math.floor(Math.random() * others.length)]] : null;
      };
      for (let k = 0; k < 3 && cards.length < 2; k++) {
        onStep && onStep('Cerco una ristampa…');
        const pair = (await Promise.all([tryOne(), tryOne(), tryOne()].map(p => p.catch(() => null)))).find(Boolean);
        if (pair) { cards.push(...pair); avoid.add(pair[0].name); note = pair[0].name; }
      }
      if (cards.length < 2) return pgPickRound(onStep, bg); // nessuna coppia trovata: si rifà il round con un altro scenario
      bands = pgBands(PG_CARDS - 2);
    }
    // trappola nel 35% dei round: comune/non comune costosa o mitica da pochi centesimi
    // Le carte si cercano tutte insieme: le pagine profonde di Scryfall richiedono ~3 s ciascuna,
    // in parallelo il round è pronto in pochi secondi invece di 15–30.
    const trap = scen !== 'rare' && Math.random() < 0.35;
    const jobs = [];
    if (trap) {
      jobs.push(Math.random() < 0.5 ? pgRandom(`${extra} r<=uncommon`, 5 + Math.floor(Math.random() * 2), avoid, bg)
        : pgRandom(`${extra} r:mythic`, 1 + Math.floor(Math.random() * 2), avoid, bg));
      bands = bands.slice(1);
    }
    bands.forEach(b => jobs.push(pgRandom(extra, b, avoid, bg)));
    onStep && onStep('Pesco le carte…');
    for (const c of await Promise.all(jobs.map(j => j.catch(() => null)))) if (c && !avoid.has(c.name)) take(c);
    while (cards.length < PG_CARDS) take(await pgRandom('', pickW(PG_W.map((w, i) => [i, w])), avoid, bg)); // set troppo piccolo: si completa con carte miste
    Core.shuffle(cards);
    return { scen, note, cards: cards.slice(0, PG_CARDS).map(c => ({ card: c, guess: null })), idx: 0, at: Date.now() };
  }

  // scheda Giochi: pagina iniziale con i giochi, oppure il gioco aperto
  async function renderGiochi() {
    await Promise.all([pgLoad(), qzLoad()]);
    if (S.tab !== 'giochi') return;
    if (S.gameView === 'prezzo') return renderPrezzo();
    if (S.gameView === 'quiz') return renderQuiz();
    const pLeft = demo() ? '∞' : Math.max(0, PG_PER_DAY - S.pg.played), qLeft = demo() ? '∞' : Math.max(0, QZ_PER_DAY - S.qz.played);
    const tile = (key, title, text, left, per, busy) => `<button class="gm-tile" data-game="${key}"><h3>${title}</h3><p>${text}</p>
      <span class="gm-left">${busy ? 'Partita in corso: riprendi' : left === 0 ? 'Partite finite per oggi' : demo() ? 'Modalità demo: partite illimitate' : `Partite rimaste oggi: ${left} di ${per}`}</span></button>`;
    view().innerHTML = `
      <div class="page narrow">
        <h2>Giochi</h2>
        <p class="lead">Guadagna monete per le bustine mettendo alla prova quello che sai di Magic.</p>
        ${demo() ? `<div class="freebar">Modalità demo attiva: le partite non danno monete e non vengono contate. Si disattiva in <a href="#impostazioni">Impostazioni</a>.</div>` : ''}
        <div class="gm-grid">
          ${tile('prezzo', 'Indovina il prezzo', 'Cinque carte vere: stima il loro prezzo di mercato. Fino a 83 monete a partita.', pLeft, PG_PER_DAY, S.pg.round && S.pg.round.idx < PG_CARDS)}
          ${tile('quiz', 'Quiz Magic', 'Dieci domande su set, simboli, nomi, costi di mana e anni di uscita. Fino a 55 monete a partita.', qLeft, QZ_PER_DAY, S.qz.round && S.qz.round.idx < QZ_N)}
        </div>
      </div>`;
    view().querySelectorAll('[data-game]').forEach(b => b.onclick = () => { S.gameView = b.dataset.game; render(); });
  }
  const backToGames = () => `<button class="btn ghost small gm-back" id="gmBack">← Giochi</button>`;
  function bindBack() { const b = $('#gmBack'); if (b) b.onclick = () => { S.gameView = null; render(); }; }

  async function renderPrezzo() {
    const pg = S.pg, r = pg.round;
    if (r && r.idx < PG_CARDS) return pgRenderCard();
    if (r && r.idx >= PG_CARDS) return pgRenderSummary();
    const left = demo() ? '∞' : Math.max(0, PG_PER_DAY - pg.played);
    view().innerHTML = `
      <div class="page narrow pg-intro">
        ${backToGames()}
        <h2>Indovina il prezzo</h2>
        ${demo() ? `<div class="freebar">Modalità demo attiva: i round sono illimitati ma non danno monete e non vengono contati. Per giocare sul serio disattivala in <a href="#impostazioni">Impostazioni</a>.</div>` : ''}
        <p class="lead">Cinque carte vere, cinque prezzi di mercato. Sposta il cursore sul valore che pensi abbia ogni carta: più ti avvicini, più monete vinci.</p>
        <div class="pg-rules">
          <div><b>15</b><span>monete se indovini il prezzo esatto, al centesimo</span></div>
          <div><b>7</b><span>entro il 25% del prezzo</span></div>
          <div><b>4</b><span>entro il 50%</span></div>
          <div><b>2</b><span>entro la metà o il doppio</span></div>
          <div><b>+${PG_BONUS}</b><span>se stai entro il 50% su tutte e cinque</span></div>
        </div>
        <p class="muted">Prezzi TCGplayer della versione non foil, aggiornati ogni giorno da Scryfall. Ogni round ha uno scenario diverso: misto, tutte dallo stesso set, solo rare e mitiche, oppure una carta con la sua ristampa. ${demo() ? 'Modalità demo: round illimitati, nessuna moneta.' : `Puoi giocare ${PG_PER_DAY} round al giorno.`}</p>
        <div class="row">
          <button class="btn gold big" id="pgStart" ${left === 0 ? 'disabled' : ''}>${left === 0 ? 'Round finiti per oggi' : 'Inizia il round'}</button>
          <span class="muted">${left === 0 ? `Nuovi round tra ${tLeft()}.` : demo() ? '' : `Round rimasti oggi: ${left} di ${PG_PER_DAY}`}</span>
        </div>
        ${pg.stats.rounds ? `<p class="muted small">Finora: ${pg.stats.rounds} round, ${pg.stats.perfect} stime perfette su ${pg.stats.cards}, ${fmt(pg.stats.coins)} monete vinte.</p>` : ''}
      </div>`;
    const b = $('#pgStart');
    if (b) b.onclick = pgStart;
    bindBack();
    if (demo() || pg.played < PG_PER_DAY) pgPrefetch();
  }

  // round successivo preparato in sottofondo e salvato: "Inizia il round" parte subito.
  // Scade dopo 20 ore (i prezzi Scryfall cambiano ogni giorno).
  let pgPrep = null;
  function pgPrefetch() {
    if (pgPrep || (S.pg && S.pg.next && Date.now() - S.pg.next.at < 20 * 3600e3)) return pgPrep;
    pgPrep = (async () => {
      await pgLoad();
      const round = await pgPickRound(null, true);
      S.pg.next = round; await pgSave();
      round.cards.forEach(x => { const i = new Image(); i.src = x.card.normal; });
    })().catch(() => {}).finally(() => { pgPrep = null; });
    return pgPrep;
  }

  async function pgStart() {
    if (S.busy) return;
    if (!demo() && S.pg.played >= PG_PER_DAY) return;
    S.busy = true;
    view().innerHTML = `<div class="loading" id="pgLoad">Pesco le carte…</div>`;
    try {
      const recent = new Set(S.pg.seen);
      let round = S.pg.next && Date.now() - S.pg.next.at < 20 * 3600e3 && !S.pg.next.cards.some(x => recent.has(x.card.name)) ? S.pg.next : null;
      S.pg.next = null;
      if (!round && pgPrep) { await pgPrep; round = S.pg.next; S.pg.next = null; } // preparazione già a metà: si aspetta quella
      if (!round) round = await pgPickRound(t => { const l = $('#pgLoad'); if (l) l.textContent = t; });
      round.demo = demo();
      if (!round.demo) S.pg.played++; // il round conta appena inizia, così ricaricare non dà un altro tentativo
      round.cards.forEach(x => { const i = new Image(); i.src = x.card.normal; });
      S.pg.round = round;
      await pgSave();
    } catch (e) { toast('Scryfall non risponde: riprova tra poco'); }
    S.busy = false;
    render();
    setTimeout(pgPrefetch, 3000); // si prepara già il round successivo
  }

  function pgRenderCard() {
    const r = S.pg.round, it = r.cards[r.idx], c = it.card, sc = PG_SCEN[r.scen];
    const done = it.guess != null;
    view().innerHTML = `
      <div class="page pg">
        <div class="pg-head">
          <div><h2>Indovina il prezzo${r.demo ? ' <span class="demo-badge">DEMO</span>' : ''}</h2><span class="muted">${esc(sc.label)}${r.scen === 'set' && r.note ? ': ' + esc(r.note) : ''}. ${esc(sc.desc)}</span></div>
          <div class="pg-dots">${r.cards.map((x, i) => `<i class="${i < r.idx ? 'd' + pgScore(x.guess, x.card.usd).tier : i === r.idx ? 'now' : ''}"></i>`).join('')}</div>
        </div>
        <div class="pg-main">
          <div class="spot" id="pgSpot"></div>
          <div class="pg-panel">
            <h3>${esc(c.name)}</h3>
            <p class="muted">${esc(c.setName)}, ${esc(c.year)} · ${esc(rarityLabel(c))}</p>
            <label class="pg-value"><span>$</span><input id="pgInput" type="text" inputmode="decimal" autocomplete="off" value="${done ? it.guess.toFixed(2) : ''}" placeholder="0.00" ${done ? 'disabled' : ''} aria-label="Prezzo stimato in dollari"></label>
            <input type="range" id="pgRange" min="0" max="1000" step="1" value="${pgPos(Math.min(PG_MAX, Math.max(PG_MIN, done ? it.guess : 2)))}" ${done ? 'disabled' : ''} aria-label="Prezzo stimato, cursore">
            <div class="pg-scale"><span>$0.10</span><span>$1</span><span>$10</span><span>$100</span><span>$500</span></div>
            <div id="pgResult">${done ? pgResultHtml(it) : ''}</div>
            <button class="btn gold big" id="pgGo">${done ? (r.idx < PG_CARDS - 1 ? 'Carta successiva' : 'Vedi il risultato') : 'Conferma la stima'}</button>
          </div>
        </div>
      </div>`;
    // carta: entra coperta e si gira, poi si può inclinare col mouse
    const spot = $('#pgSpot');
    const el = document.createElement('div');
    el.className = 'big-card enter' + (done ? ' rev' : '');
    el.innerHTML = `<div class="tilt"><div class="flip"><div class="back"></div><div class="front">${cardImg(c.normal, '', c.name)}<div class="glare"></div></div></div></div>`;
    spot.appendChild(el);
    requestAnimationFrame(() => el.classList.remove('enter'));
    if (!done) setTimeout(() => { el.classList.add('rev'); sfx('flip'); setTimeout(() => attachTilt(el), 600); }, 250);
    else attachTilt(el);
    // cursore e campo di testo restano allineati: il cursore dà un valore indicativo, il campo accetta il prezzo preciso
    const rg = $('#pgRange'), inp = $('#pgInput');
    rg.oninput = () => { inp.value = pgNice(pgVal(+rg.value)).toFixed(2); inp.classList.remove('bad'); };
    inp.oninput = () => {
      const v = pgParse(inp.value);
      inp.classList.toggle('bad', v == null && inp.value.trim() !== '');
      if (v != null) rg.value = pgPos(Math.min(PG_MAX, Math.max(PG_MIN, v)));
    };
    inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('#pgGo').click(); } };
    // seleziona il contenuto dopo il click, altrimenti il click toglie la selezione e il testo si aggiunge in coda
    inp.onfocus = () => setTimeout(() => inp.select(), 0);
    $('#pgGo').onclick = done ? pgNext : pgConfirm;
    if (!done) inp.focus();
  }

  function pgResultHtml(it) {
    const s = pgScore(it.guess, it.card.usd);
    const pos = v => Math.min(100, Math.max(0, pgPos(Math.min(PG_MAX, Math.max(PG_MIN, v))) / 10));
    return `<div class="pg-res s${s.coins}">
      <div class="pg-track"><i class="g" style="left:${pos(it.guess)}%"></i><i class="t" style="left:${pos(it.card.usd)}%"></i></div>
      <p><b>Prezzo vero ${pgMoney(it.card.usd)}</b> · la tua stima ${pgMoney(it.guess)}</p>
      <p class="muted">Differenza ${pgDelta(it.guess, it.card.usd)}</p>
      <p class="pg-verdict">${s.label}${s.coins ? ` · +${s.coins} monete` : ''}</p></div>`;
  }

  async function pgConfirm() {
    const r = S.pg.round, it = r.cards[r.idx];
    if (it.guess != null) return;
    const v = pgParse($('#pgInput').value);
    if (v == null) { $('#pgInput').classList.add('bad'); $('#pgInput').focus(); return toast('Scrivi un prezzo, per esempio 2.50, oppure usa il cursore'); }
    it.guess = v;
    const s = pgScore(it.guess, it.card.usd);
    sfx(s.exact ? 'mythic' : s.coins >= 5 ? 'rare' : 'flip');
    await pgSave();
    $('#pgRange').disabled = true; $('#pgInput').disabled = true; $('#pgInput').value = it.guess.toFixed(2);
    $('#pgResult').innerHTML = pgResultHtml(it);
    const b = $('#pgGo');
    b.textContent = r.idx < PG_CARDS - 1 ? 'Carta successiva' : 'Vedi il risultato';
    b.onclick = pgNext;
    b.focus();
  }

  async function pgNext() {
    const r = S.pg.round;
    r.idx++;
    if (r.idx >= PG_CARDS) await pgFinish();
    await pgSave();
    render();
  }

  async function pgFinish() {
    const r = S.pg.round;
    const sc = r.cards.map(x => pgScore(x.guess, x.card.usd));
    const bonus = sc.every(x => x.r <= 1.5) ? PG_BONUS : 0;
    r.total = sc.reduce((a, x) => a + x.coins, 0) + bonus; r.bonus = bonus;
    if (!r.demo) {
      S.wallet.coins += r.total; S.wallet.earned += r.total;
      const st = S.pg.stats; st.rounds++; st.cards += PG_CARDS; st.perfect += sc.filter(x => x.tier === 5).length; st.coins += r.total;
      await saveWallet();
      mEvent('price', { coins: r.total });
    }
    S.pg.seen = S.pg.seen.concat(r.cards.map(x => x.card.name)).slice(-300); // niente carte già viste di recente
    if (r.total >= 20) sfx('mythic'); else if (r.total >= 10) sfx('rare');
  }

  function pgRenderSummary() {
    const r = S.pg.round;
    const left = r.demo ? '∞' : Math.max(0, PG_PER_DAY - S.pg.played);
    view().innerHTML = `
      <div class="page narrow pg-sum">
        <h2>Risultato del round</h2>
        <p class="lead">${r.demo ? 'Round demo: nessuna moneta.' : `Hai vinto ${coin(r.total)}${r.bonus ? ` (bonus di ${r.bonus} per cinque stime entro il 50%)` : ''}.`}</p>
        <div class="pg-list">
          <div class="pg-row pg-th"><span></span><span></span><span>Stima</span><span>Vero</span><span>Differenza</span><span>Monete</span></div>
          ${r.cards.map(x => { const s = pgScore(x.guess, x.card.usd); return `
          <div class="pg-row s${s.coins}">${cardImg(x.card.normal, '', x.card.name)}
            <div><b>${esc(x.card.name)}</b><span class="muted">${esc(x.card.setName)}, ${esc(x.card.year)}</span></div>
            <div class="pg-n"><b>${pgMoney(x.guess)}</b></div>
            <div class="pg-n"><b>${pgMoney(x.card.usd)}</b></div>
            <div class="pg-n"><b>${pgDelta(x.guess, x.card.usd)}</b></div>
            <div class="pg-n"><b>${s.coins ? '+' + s.coins : '0'}</b><span class="muted">${esc(s.label)}</span></div>
          </div>`; }).join('')}
          ${(() => {
            const g = r.cards.reduce((a, x) => a + x.guess, 0), v = r.cards.reduce((a, x) => a + x.card.usd, 0);
            const off = r.cards.reduce((a, x) => a + Math.abs(x.guess - x.card.usd), 0);
            return `<div class="pg-row pg-tot"><span></span><div><b>Totale</b><span class="muted" title="Somma delle differenze senza segno">Scarto totale ${pgMoney(off)}</span></div>
              <div class="pg-n"><b>${pgMoney(g)}</b></div><div class="pg-n"><b>${pgMoney(v)}</b></div><div class="pg-n"><b>${pgDelta(g, v)}</b></div>
              <div class="pg-n"><b>${r.demo ? '—' : '+' + r.total}</b><span class="muted">${r.bonus ? 'bonus incluso' : ''}</span></div></div>`;
          })()}
        </div>
        <div class="row">
          <button class="btn gold big" id="pgAgain" ${left === 0 ? 'disabled' : ''}>${left === 0 ? 'Round finiti per oggi' : 'Nuovo round'}</button>
          <span class="muted">${left === 0 ? `Nuovi round tra ${tLeft()}.` : r.demo ? '' : `Round rimasti oggi: ${left} di ${PG_PER_DAY}`}</span>
          <button class="btn ghost" id="pgPacks">Vai alle bustine</button>
          <button class="btn ghost" id="pgGames">Altri giochi</button>
        </div>
      </div>`;
    $('#pgAgain').onclick = async () => { S.pg.round = null; await pgSave(); pgStart(); };
    $('#pgPacks').onclick = async () => { S.pg.round = null; await pgSave(); go('bustine'); };
    $('#pgGames').onclick = async () => { S.pg.round = null; await pgSave(); S.gameView = null; render(); };
  }


  /* =====================================================================
     GIOCHI · QUIZ MAGIC
     10 domande a scelta multipla (4 risposte, 20 secondi). Carte varie: molte note, altre meno,
     qualcuna presa da tutto l'archivio. Risposte sbagliate scelte vicine a quella giusta.
     ===================================================================== */
  const QZ_PER_DAY = 3, QZ_N = 10, QZ_TIME = 20, QZ_FAST = 10, QZ_RIGHT = 3, QZ_PERFECT = 15; // dal 4.12.2026 (prima 15 s, veloce entro 5 s, 2 a risposta, +10)
  const QZ_BASE = 'game:paper lang:en -is:digital -is:funny -t:token -t:emblem -layout:art_series -st:memorabilia -border:gold -is:promo -st:box -t:basic -is:oversized';
  // solo carte con cornice "classica": le zone da coprire (nome, costo, simbolo del set, riga in basso) stanno sempre negli stessi punti
  const QZ_FRAME = 'layout:normal -is:fullart -is:borderless -is:showcase -is:extendedart -frame:future -is:etched -is:textless -t:saga -t:class -t:case -t:battle';
  // cosa coprire per ogni tipo di domanda
  const QZ_MASKS = { setArt: ['symbol', 'foot'], artist: ['foot'], name: ['name'], cost: ['cost'], year: ['symbol', 'foot'] };
  const QZ_TYPES = {
    setArt: 'Di che set è questa illustrazione?',
    name: 'Come si chiama questa carta?',
    cost: 'Quanto costa di mana?',
    symbol: 'Di che espansione è questo simbolo?',
    year: 'In che anno è uscita per la prima volta?'
  };
  // popolarità: le carte sono ordinate per uso su EDHREC; "nota" = tra le prime 1500, "media" = fino a 12000, "qualsiasi" = tutto l'archivio
  const QZ_TIERS = [['nota', 45], ['media', 35], ['qualsiasi', 20]];

  async function qzLoad() {
    if (!S.qz) S.qz = (await Store.get('meta', 'quiz')) || {};
    if (S.qz.day !== today()) { S.qz.day = today(); S.qz.played = 0; }
    S.qz.seen = S.qz.seen || [];
    S.qz.stats = S.qz.stats || { quizzes: 0, right: 0, total: 0, coins: 0 };
    return S.qz;
  }
  const qzSave = () => Store.put('meta', 'quiz', S.qz);
  const qzTotals = new Map();
  const pickN = (arr, n) => Core.shuffle(arr.slice()).slice(0, n);

  async function qzCard(extra, tier, unique, avoid) {
    const base = `/cards/search?q=${encodeURIComponent(`${QZ_BASE} ${QZ_FRAME} ${extra}`)}&unique=${unique}&order=edhrec`;
    let first = null, total = qzTotals.get(base);
    if (total == null) { first = await Api.scry(base); total = first ? first.total_cards : 0; qzTotals.set(base, total); }
    if (!total) return null;
    const lo = tier === 'media' ? Math.min(total - 1, 1500) : 0, hi = tier === 'nota' ? Math.min(total, 1500) : tier === 'media' ? Math.min(total, 12000) : total;
    for (let t = 0; t < 4; t++) {
      const i = lo + Math.floor(Math.random() * Math.max(1, hi - lo)), page = Math.floor(i / 175) + 1;
      const j = page === 1 && first ? first : await Api.scry(base + (page > 1 ? `&page=${page}` : ''));
      const c = j && j.data && j.data[i % 175];
      if (c && !avoid.has(c.oracle_id || c.name)) { avoid.add(c.oracle_id || c.name); return c; }
    }
    return null;
  }
  const qzImg = (c, size) => (c.image_uris || (c.card_faces && c.card_faces[0].image_uris) || {})[size] || '';
  const qzArtist = c => c.artist || (c.card_faces && c.card_faces[0].artist) || '';
  const qzCost = c => c.mana_cost != null ? c.mana_cost : (c.card_faces ? c.card_faces[0].mana_cost : '');
  const manaHtml = cost => (cost.match(/\{[^}]+\}/g) || []).map(t => { const k = t.slice(1, -1).replace('/', ''); return `<img class="mana" src="https://svgs.scryfall.io/card-symbols/${encodeURIComponent(k)}.svg" alt="${esc(t)}">`; }).join('') || '<span class="muted">nessun costo</span>';

  // costi di mana sbagliati ma plausibili: un generico in più o in meno, un colore scambiato, un simbolo colorato in più
  function qzCostVariants(cost) {
    const toks = cost.match(/\{[^}]+\}/g) || [];
    const gen = toks.filter(t => /^\{\d+\}$/.test(t)).reduce((a, t) => a + +t.slice(1, -1), 0);
    const cols = toks.filter(t => /^\{[WUBRG]\}$/.test(t)).map(t => t[1]);
    const build = (g, cs) => (g ? `{${g}}` : '') + 'WUBRG'.split('').flatMap(k => cs.filter(x => x === k).map(x => `{${x}}`)).join('') || '{0}';
    const out = new Set();
    const tries = [() => build(gen + 1, cols), () => build(Math.max(0, gen - 1), cols), () => build(gen + 2, cols),
      () => { if (!cols.length) return null; const cs = cols.slice(); const i = Math.floor(Math.random() * cs.length); cs[i] = pickN('WUBRG'.split('').filter(k => k !== cs[i]), 1)[0]; return build(gen, cs); },
      () => build(gen, cols.concat(cols.length ? [cols[0]] : pickN('WUBRG'.split(''), 1))),
      () => cols.length > 1 ? build(gen + 1, cols.slice(1)) : build(gen + 1, cols.concat(pickN('WUBRG'.split(''), 1)))];
    for (const f of Core.shuffle(tries)) { const v = f(); if (v && v !== build(gen, cols)) out.add(v); if (out.size >= 3) break; }
    return [...out];
  }

  async function qzQuestion(type, tier, avoid, sets) {
    const yr = c => +(c.released_at || '0').slice(0, 4);
    const mainSets = sets.filter(x => (x.type === 'expansion' || x.type === 'core') && x.icon && x.date);
    const nearSets = (code, date, n) => {
      const y = +date.slice(0, 4);
      let pool = mainSets.filter(x => x.code !== code && Math.abs(+x.date.slice(0, 4) - y) <= 2);
      if (pool.length < n) pool = mainSets.filter(x => x.code !== code && Math.abs(+x.date.slice(0, 4) - y) <= 5);
      return pickN(pool, n);
    };
    if (type === 'symbol') {
      const st = pickN(mainSets.filter(x => !avoid.has('set:' + x.code)), 1)[0];
      avoid.add('set:' + st.code);
      return { type, prompt: QZ_TYPES[type], icon: st.icon, answer: st.name, options: [st.name, ...nearSets(st.code, st.date, 3).map(x => x.name)], info: `${st.name} (${st.date.slice(0, 4)})` };
    }
    if (type === 'setArt') {
      const c = await qzCard('not:reprint (st:expansion or st:core)', tier, 'art', avoid); if (!c) return null;
      const st = sets.find(x => x.code === c.set) || { code: c.set, date: c.released_at, name: c.set_name };
      return { type, prompt: QZ_TYPES[type], art: qzImg(c, 'art_crop'), card: qzImg(c, 'normal'), answer: c.set_name, options: [c.set_name, ...nearSets(c.set, st.date, 3).map(x => x.name)], info: `${c.name} · ${c.set_name}, ${yr(c)}` };
    }
    if (type === 'artist') {
      const c = await qzCard('not:reprint', tier, 'art', avoid); if (!c) return null;
      const a = qzArtist(c), y = yr(c);
      const j = await Api.scry(`/cards/search?q=${encodeURIComponent(`${QZ_BASE} year>=${y - 3} year<=${y + 3} -a:"${a.replace(/"/g, '')}"`)}&unique=art&order=edhrec&page=${1 + Math.floor(Math.random() * 3)}`);
      const others = [...new Set(((j && j.data) || []).map(qzArtist).filter(x => x && x !== a && !x.includes('&')))];
      if (others.length < 3) return null;
      return { type, prompt: QZ_TYPES[type], art: qzImg(c, 'art_crop'), card: qzImg(c, 'normal'), answer: a, options: [a, ...pickN(others, 3)], info: `${c.name} · ${c.set_name}, ${y}` };
    }
    if (type === 'name') {
      const c = await qzCard('', tier, 'cards', avoid); if (!c) return null;
      const col = (c.colors || (c.card_faces && c.card_faces[0].colors) || []).join('') || 'c';
      let j = await Api.scry(`/cards/search?q=${encodeURIComponent(`${QZ_BASE} e:${c.set} c=${col} -!"${c.name.replace(/"/g, '')}"`)}`);
      let names = [...new Set(((j && j.data) || []).map(x => x.name))];
      if (names.length < 3) { j = await Api.scry(`/cards/search?q=${encodeURIComponent(`${QZ_BASE} e:${c.set} -!"${c.name.replace(/"/g, '')}"`)}`); names = [...new Set(((j && j.data) || []).map(x => x.name))]; }
      if (names.length < 3) return null;
      return { type, prompt: QZ_TYPES[type], art: qzImg(c, 'art_crop'), card: qzImg(c, 'normal'), answer: c.name, options: [c.name, ...pickN(names, 3)], info: `${c.set_name}, ${yr(c)}` };
    }
    if (type === 'cost') {
      const c = await qzCard('-t:land mv>=1', tier, 'cards', avoid); if (!c) return null;
      const cost = qzCost(c);
      if (!/^(\{(\d+|[WUBRG])\})+$/.test(cost)) return null; // niente ibridi, phyrexiani o X: varianti poco chiare
      const vars = qzCostVariants(cost);
      if (vars.length < 3) return null;
      return { type, prompt: QZ_TYPES[type], art: qzImg(c, 'art_crop'), card: qzImg(c, 'normal'), answer: cost, options: [cost, ...vars.slice(0, 3)], mana: true, info: `${c.name} · ${c.type_line}` };
    }
    if (type === 'year') {
      const c = await qzCard('not:reprint', tier, 'cards', avoid); if (!c) return null;
      const y = yr(c), now = new Date().getFullYear();
      const opts = new Set([y]);
      for (const d of Core.shuffle([-3, -2, -1, 1, 2, 3, 4, -4])) { const v = y + d; if (v >= 1993 && v <= now) opts.add(v); if (opts.size >= 4) break; }
      return { type, prompt: QZ_TYPES[type], art: qzImg(c, 'art_crop'), card: qzImg(c, 'normal'), answer: String(y), options: [...opts].map(String), info: `${c.name} · prima stampa in ${c.set_name}` };
    }
    return null;
  }

  // le domande si preparano in sottofondo, due alla volta, mentre si risponde alle prime:
  // così il quiz parte dopo pochi secondi invece di aspettare tutte e dieci
  async function qzMakeOne(round, sets, avoid) {
    const cnt = {}; round.qs.forEach(q => cnt[q.type] = (cnt[q.type] || 0) + 1);
    const types = Object.keys(QZ_TYPES).filter(t => (cnt[t] || 0) < 3);
    const type = pickN(types.length ? types : Object.keys(QZ_TYPES), 1)[0];
    // varietà: carte note, medie e da tutto l'archivio; verso la fine un po' più difficili
    const n = round.qs.length;
    const tier = pickW(QZ_TIERS.map(([k, w], j) => [k, w + j * n * 1.5]));
    let q = null;
    try { q = await qzQuestion(type, tier, avoid, sets); } catch (e) { q = null; }
    if (!q) return null;
    q.options = [...new Set(q.options)];
    if (q.options.length < 4) return null;
    q.options = q.type === 'year' ? q.options.sort() : Core.shuffle(q.options);
    q.tier = tier; q.pick = null; q.start = null; q.ms = null;
    const im = new Image(); im.src = q.icon || q.card;
    return q;
  }
  let qzBuilding = null;
  function qzFill(round) {
    if (qzBuilding) return qzBuilding;
    qzBuilding = (async () => {
      const sets = await ensureSets();
      const avoid = new Set([...S.qz.seen, ...(round.used || [])]);
      for (let guard = 0; round.qs.length < QZ_N && guard < QZ_N * 3 && S.qz.round === round; guard++) {
        const need = Math.min(2, QZ_N - round.qs.length);
        const made = await Promise.all(Array.from({ length: need }, () => qzMakeOne(round, sets, avoid)));
        for (const q of made) if (q && round.qs.length < QZ_N) round.qs.push(q);
        round.used = [...avoid].filter(x => !S.qz.seen.includes(x));
        if (S.qz.round === round) await qzSave();
        if (round.waiting && round.qs[round.idx] && S.tab === 'giochi' && S.gameView === 'quiz') { round.waiting = false; render(); }
      }
    })().catch(() => toast('Scryfall non risponde: riprova tra poco')).finally(() => { qzBuilding = null; });
    return qzBuilding;
  }

  async function renderQuiz() {
    const z = S.qz, r = z.round;
    if (r && r.idx < QZ_N) return qzRenderQ();
    if (r && r.idx >= QZ_N) return qzRenderSummary();
    const left = demo() ? '∞' : Math.max(0, QZ_PER_DAY - z.played);
    view().innerHTML = `
      <div class="page narrow pg-intro">
        ${backToGames()}
        <h2>Quiz Magic</h2>
        <p class="lead">Dieci domande, quattro risposte, venti secondi ciascuna. Set, simboli, nomi, costi di mana e anni di uscita, su carte famose e meno famose.</p>
        <div class="pg-rules">
          <div><b>${QZ_RIGHT}</b><span>monete per ogni risposta giusta</span></div>
          <div><b>+1</b><span>se rispondi entro ${QZ_FAST} secondi</span></div>
          <div><b>+${QZ_PERFECT}</b><span>se rispondi giusto a tutte e dieci</span></div>
          <div><b>${QZ_TIME}"</b><span>per domanda; se scade conta come sbagliata</span></div>
        </div>
        <p class="muted">${demo() ? 'Modalità demo: quiz illimitati, nessuna moneta.' : `Puoi fare ${QZ_PER_DAY} quiz al giorno.`} Tasti: 1–4 per rispondere, Invio per la domanda successiva.</p>
        <div class="row">
          <button class="btn gold big" id="qzStart" ${left === 0 ? 'disabled' : ''}>${left === 0 ? 'Quiz finiti per oggi' : 'Inizia il quiz'}</button>
          <span class="muted">${left === 0 ? `Nuovi quiz tra ${tLeft()}.` : demo() ? '' : `Quiz rimasti oggi: ${left} di ${QZ_PER_DAY}`}</span>
        </div>
        ${z.stats.quizzes ? `<p class="muted small">Finora: ${z.stats.quizzes} quiz, ${z.stats.right} risposte giuste su ${z.stats.total}, ${fmt(z.stats.coins)} monete vinte.</p>` : ''}
      </div>`;
    const b = $('#qzStart'); if (b) b.onclick = qzStart;
    bindBack();
  }

  async function qzStart() {
    if (S.busy) return;
    if (!demo() && S.qz.played >= QZ_PER_DAY) return;
    S.busy = true;
    const round = { qs: [], idx: 0, at: Date.now(), used: [], demo: demo() };
    if (!round.demo) S.qz.played++; // il quiz conta appena inizia
    S.qz.round = round;
    await qzSave();
    S.busy = false;
    qzFill(round);
    render();
  }

  let qzTimer = null;
  function qzRenderQ() {
    clearInterval(qzTimer);
    const r = S.qz.round, q = r.qs[r.idx];
    if (!q) {
      // domanda non ancora pronta: si aspetta (il tempo parte solo quando compare)
      r.waiting = true;
      view().innerHTML = `<div class="page qz"><div class="loading">${r.idx ? 'Preparo la prossima domanda…' : 'Preparo le domande…'}</div></div>`;
      qzFill(r);
      return;
    }
    if (q.start == null) { q.start = Date.now(); qzSave(); }
    const answered = q.pick != null;
    const left = () => Math.max(0, QZ_TIME - (Date.now() - q.start) / 1000);
    view().innerHTML = `
      <div class="page qz">
        <div class="pg-head">
          <div><h2>Quiz Magic${r.demo ? ' <span class="demo-badge">DEMO</span>' : ''}</h2><span class="muted">Domanda ${r.idx + 1} di ${QZ_N}</span></div>
          <div class="pg-dots">${Array.from({ length: QZ_N }, (_, i) => { const x = r.qs[i]; return `<i class="${x && (i < r.idx || (i === r.idx && answered)) ? (x.pick === x.answer ? 'd5' : 'd0') : i === r.idx ? 'now' : ''}"></i>`; }).join('')}</div>
        </div>
        <div class="qz-timer"><i id="qzBar" style="width:${answered ? 0 : left() / QZ_TIME * 100}%"></i></div>
        <div class="qz-main">
          <div class="qz-visual">
            ${q.icon ? `<div class="qz-symbol"><img src="${esc(q.icon)}" alt=""></div>`
              : `<div class="qz-cardwrap${answered ? ' revealed' : ''}"><img class="qz-card" src="${esc(q.card)}" alt="">${(QZ_MASKS[q.type] || []).map(m => `<i class="qz-mask m-${m}"></i>`).join('')}</div>`}
          </div>
          <div class="qz-side">
            <h3>${esc(q.prompt)}</h3>
            ${q.name ? `<p class="qz-name">${esc(q.name)}</p>` : ''}
            <div class="qz-opts">${q.options.map((o, i) => {
              const cls = answered ? (o === q.answer ? 'right' : o === q.pick ? 'wrong' : 'dim') : '';
              return `<button class="qz-opt ${cls}" data-o="${esc(o)}" ${answered ? 'disabled' : ''}><kbd>${i + 1}</kbd><span>${q.mana ? manaHtml(o) : esc(o)}</span></button>`;
            }).join('')}</div>
            <div id="qzRes">${answered ? qzResHtml(q) : ''}</div>
            ${answered ? `<button class="btn gold big" id="qzNext">${r.idx < QZ_N - 1 ? 'Domanda successiva' : 'Vedi il risultato'}</button>` : ''}
          </div>
        </div>
      </div>`;
    if (answered) { $('#qzNext').onclick = qzNext; $('#qzNext').focus(); return; }
    view().querySelectorAll('.qz-opt').forEach(b => b.onclick = () => qzAnswer(b.dataset.o));
    qzTimer = setInterval(() => {
      const bar = $('#qzBar');
      if (!bar || S.qz.round !== r || r.qs[r.idx] !== q) return clearInterval(qzTimer);
      const l = left();
      bar.style.width = (l / QZ_TIME * 100) + '%';
      bar.classList.toggle('low', l < 5);
      if (l <= 0) qzAnswer('');
    }, 100);
  }

  function qzResHtml(q) {
    const ok = q.pick === q.answer;
    const sec = (q.ms / 1000).toFixed(1);
    return `<div class="pg-res ${ok ? 's5' : 's0'}"><p class="pg-verdict">${ok ? (q.ms <= QZ_FAST * 1000 ? `Giusto, e veloce · +${QZ_RIGHT + 1} monete` : `Giusto · +${QZ_RIGHT} monete`) : q.pick === '' ? 'Tempo scaduto' : 'Sbagliato'}</p>
      <p class="muted">${ok ? `Risposto in ${sec} secondi. ` : `La risposta giusta era ${q.mana ? manaHtml(q.answer) : `<b>${esc(q.answer)}</b>`}. `}${esc(q.info || '')}</p></div>`;
  }

  async function qzAnswer(o) {
    clearInterval(qzTimer);
    const r = S.qz.round, q = r.qs[r.idx];
    if (q.pick != null) return;
    q.pick = o; q.ms = Math.min(QZ_TIME * 1000, Date.now() - q.start);
    sfx(o === q.answer ? 'rare' : 'flip');
    await qzSave();
    qzRenderQ();
  }

  async function qzNext() {
    const r = S.qz.round;
    r.idx++;
    if (r.idx >= QZ_N) await qzFinish();
    await qzSave();
    render();
  }

  async function qzFinish() {
    const r = S.qz.round;
    const right = r.qs.filter(q => q.pick === q.answer);
    const fast = right.filter(q => q.ms <= QZ_FAST * 1000).length;
    r.bonus = right.length === QZ_N ? QZ_PERFECT : 0;
    r.total = right.length * QZ_RIGHT + fast + r.bonus; r.right = right.length; r.fast = fast;
    if (!r.demo) {
      S.wallet.coins += r.total; S.wallet.earned += r.total;
      const st = S.qz.stats; st.quizzes++; st.right += right.length; st.total += QZ_N; st.coins += r.total;
      await saveWallet();
      mEvent('quiz', { right: right.length });
    }
    S.qz.seen = S.qz.seen.concat(r.used || []).slice(-400);
    if (r.right >= 9) sfx('mythic'); else if (r.right >= 6) sfx('rare');
  }

  function qzRenderSummary() {
    const r = S.qz.round;
    const left = r.demo ? '∞' : Math.max(0, QZ_PER_DAY - S.qz.played);
    view().innerHTML = `
      <div class="page narrow pg-sum">
        <h2>Risultato del quiz</h2>
        <p class="lead">${r.right} ${r.right === 1 ? 'risposta giusta' : 'risposte giuste'} su ${QZ_N}${r.fast ? `, ${r.fast} entro ${QZ_FAST} secondi` : ''}. ${r.demo ? 'Quiz demo: nessuna moneta.' : `Hai vinto ${coin(r.total)}${r.bonus ? ' (bonus di ${QZ_PERFECT} per il quiz perfetto)' : ''}.`}</p>
        <div class="qz-list">${r.qs.map((q, i) => `
          <div class="qz-row ${q.pick === q.answer ? 'ok' : 'ko'}">
            <i>${i + 1}</i>
            <div><b>${esc(q.prompt)}</b><span class="muted">${esc(q.info || '')}</span></div>
            <div class="qz-a">${q.pick === q.answer ? '' : `<span class="muted">${q.pick === '' ? 'tempo scaduto' : `tua: ${q.mana ? manaHtml(q.pick) : esc(q.pick)}`}</span>`}<b>${q.mana ? manaHtml(q.answer) : esc(q.answer)}</b></div>
          </div>`).join('')}</div>
        <div class="row">
          <button class="btn gold big" id="qzAgain" ${left === 0 ? 'disabled' : ''}>${left === 0 ? 'Quiz finiti per oggi' : 'Nuovo quiz'}</button>
          <span class="muted">${left === 0 ? `Nuovi quiz tra ${tLeft()}.` : r.demo ? '' : `Quiz rimasti oggi: ${left} di ${QZ_PER_DAY}`}</span>
          <button class="btn ghost" id="qzGames">Altri giochi</button>
        </div>
      </div>`;
    $('#qzAgain').onclick = async () => { S.qz.round = null; await qzSave(); qzStart(); };
    $('#qzGames').onclick = async () => { S.qz.round = null; await qzSave(); S.gameView = null; render(); };
  }

  /* =====================================================================
     TORNEO
     ===================================================================== */
  function renderTorneo() {
    const t = S.tour;
    if (!t) return renderTourStart();
    if (t.done) return renderTourResult();
    renderDuel();
  }

  // prossimo torneo pronto in anticipo (32 artwork e prime immagini), così "Inizia il torneo" è immediato
  let tourPrep = null;
  function tourPrefetch() {
    if (tourPrep) return tourPrep;
    tourPrep = (async () => {
      const have = await Store.get('meta', 'nextTour');
      if (have && have.picks && have.picks.length === 32) return have;
      const picks = await Api.randomArts(32, true);
      const nt = { picks, at: Date.now() };
      await Store.put('meta', 'nextTour', nt);
      return nt;
    })().catch(() => null).finally(() => { tourPrep = null; });
    return tourPrep;
  }

  function renderTourStart() {
    const last = S.history.slice(-5).reverse();
    view().innerHTML = `
      <div class="hero">
        <h1>Nuovo torneo</h1>
        <p>32 artwork casuali a eliminazione diretta: sedicesimi, ottavi, quarti, semifinali, finale 3° posto e finale.<br>${demo() ? 'Modalità demo: nessun premio.' : tourPrizeToday() ? `Il premio di oggi l'hai già vinto: ora si gioca per divertimento. Il prossimo premio tra ${tLeft()}.` : `Il primo torneo che completi oggi vale ${coin(TOUR_DAILY)} e una carta a caso tra le 32 del torneo, che entra nel Cardex.`}</p>
        <button class="btn gold big" id="newTour">Inizia il torneo</button>
        <div class="stats">
          <div><b id="artTot">${S.artTotal ? fmt(S.artTotal) : '…'}</b><span>artwork possibili</span></div>
          <div><b>${fmt(S.history.length)}</b><span>tornei giocati</span></div>
        </div>
        ${last.length ? `<h3 class="sub">Ultimi vincitori</h3><div class="winners">${last.map(h => `<div class="winner">${cardImg(h.crop, 'thumb', h.name)}<div><b>${esc(h.name)}</b><span>${new Date(h.at).toLocaleDateString('it-CH')}</span></div></div>`).join('')}</div>` : ''}
      </div>`;
    $('#newTour').onclick = newTour;
    if (!S.artTotal) Api.artTotal(true).then(n => { S.artTotal = n; const e = $('#artTot'); if (e && n) e.textContent = fmt(n); }).catch(() => {});
    tourPrefetch();
  }

  async function newTour() {
    if (S.busy) return;
    S.busy = true;
    let nt = await Store.get('meta', 'nextTour');
    if (!nt || !nt.picks || nt.picks.length !== 32) {
      const b = $('#newTour'); if (b) { b.disabled = true; b.textContent = 'Pesco 32 artwork…'; }
      try { nt = { picks: await Api.randomArts(32) }; } catch (e) { S.busy = false; toast('Scryfall non risponde: riprova tra poco'); render(); return; }
    }
    await Store.del('meta', 'nextTour');
    S.busy = false;
    const picks = nt.picks;
    const t = Core.newTournament(picks.map(p => p.art));
    t.cards = Object.fromEntries(picks.map(p => [p.art, p]));
    S.tour = t;
    picks.forEach(p => { const i = new Image(); i.src = S.settings.view === 'card' ? p.normal : p.crop; });
    await Store.put('meta', 'tour', t);
    render();
    setTimeout(tourPrefetch, 3000); // si prepara già il torneo successivo
  }

  function stageText(t, m) {
    if (m.stage === 'G') return `Girone ${Core.GROUP_NAMES[m.group]} · Giornata ${m.md}`;
    return Core.STAGE_LABEL[m.stage];
  }

  function duelCard(t, art, side) {
    const c = t.cards[art] || {};
    const src = S.settings.view === 'card' ? (c.normal || c.crop) : c.crop;
    const r = S.elo.get(art);
    return `<button class="duel-card ${S.settings.view}" data-side="${side}">
      <div class="art">${cardImg(src, '', c.name)}</div>
      <div class="meta"><b>${esc(c.name)}</b><span>${esc(c.artist)} · ${esc((c.set || '').toUpperCase())} ${esc(c.year)}</span>
      ${ELO_ON && S.settings.showElo ? `<em>Elo ${fmt(r ? r.r : 1000)}</em>` : ''}</div>
      <kbd>${side === 'a' ? '←' : '→'}</kbd></button>`;
  }

  function renderDuel() {
    const t = S.tour;
    const m = Core.currentMatch(t);
    if (!m) { Core.advance(t, eloOf); return render(); }
    const pr = Core.progress(t);
    let side = '';
    if (m.stage === 'G') {
      const s = Core.groupStandings(t, m.group, eloOf);
      side = `<div class="standings"><h4>Girone ${Core.GROUP_NAMES[m.group]}</h4>${s.map((r, i) => {
        const c = t.cards[r.id];
        return `<div class="srow ${i < 2 ? 'q' : ''} ${r.id === m.a || r.id === m.b ? 'now' : ''}"><i>${i + 1}</i>${cardImg(c.crop, 'mini')}<span>${esc(c.name)}</span><b>${r.w}-${r.l}</b></div>`;
      }).join('')}</div>`;
    }
    view().innerHTML = `
      <div class="duel-wrap">
        <div class="duel-head">
          <div><span class="stage-name">${stageText(t, m)}</span><span class="muted"> · sfida ${pr.played + 1} di ${pr.total}</span></div>
          <div class="bar thin"><i style="width:${pr.played / pr.total * 100}%"></i></div>
        </div>
        <div class="duel ${m.stage === 'F' ? 'final' : ''}">
          ${duelCard(t, m.a, 'a')}
          <div class="vs">VS</div>
          ${duelCard(t, m.b, 'b')}
        </div>
        <div class="duel-foot">
          <button class="btn ghost" id="undo" ${t.matches.some(x => x.winner != null) ? '' : 'disabled'}>↶ Annulla <kbd>Z</kbd></button>
          <button class="btn ghost" id="bracket">Tabellone</button>
          <button class="btn ghost" id="viewToggle">${S.settings.view === 'art' ? 'Mostra carta intera' : 'Mostra solo artwork'}</button>
          <button class="btn ghost danger" id="abandon">Abbandona</button>
        </div>
        ${side}
      </div>`;
    view().querySelectorAll('.duel-card').forEach(b => b.onclick = () => choose(b.dataset.side));
    $('#undo').onclick = undo;
    $('#bracket').onclick = showBracket;
    $('#viewToggle').onclick = async () => { S.settings.view = S.settings.view === 'art' ? 'card' : 'art'; await Store.put('meta', 'settings', S.settings); render(); };
    $('#abandon').onclick = async () => {
      if (await confirmBox('Abbandonare il torneo?', (demo() || tourPrizeToday() ? 'Perdi le sfide giocate.' : 'Perdi le sfide giocate e il premio arriva solo completando un torneo.'), 'Abbandona')) { S.tour = null; await Store.del('meta', 'tour'); render(); }
    };
  }

  async function choose(side) {
    if (S.busy) return;
    const t = S.tour; const m = Core.currentMatch(t);
    if (!m) return;
    S.busy = true;
    const el = view().querySelector(`.duel-card[data-side="${side}"]`);
    if (el) { el.classList.add('chosen'); view().querySelector(`.duel-card[data-side="${side === 'a' ? 'b' : 'a'}"]`).classList.add('lost'); }
    m.winner = side === 'a' ? m.a : m.b;
    let ra = null, rb = null;
    if (ELO_ON) {
      ra = eloRec(m.a, t.cards[m.a]); rb = eloRec(m.b, t.cards[m.b]);
      m.pre = [ra.r, rb.r];
      const [na, nb] = Core.Elo.duel(ra.r, rb.r, side === 'a');
      ra.r = na; rb.r = nb;
      (side === 'a' ? ra : rb).w++; (side === 'a' ? rb : ra).l++;
    }
    const before = t.matches.length;
    if (!Core.currentMatch(t)) Core.advance(t, eloOf);
    m.gen = t.matches.length - before;
    if (t.done) await finalize(t);
    await Promise.all([ELO_ON ? Store.putMany('elo', [[m.a, ra], [m.b, rb]]) : null, Store.put('meta', 'tour', t), saveWallet()]);
    setTimeout(() => { S.busy = false; if (S.tab === 'torneo') render(); }, 260);
  }

  async function undo() {
    const t = S.tour; if (!t || t.done || S.busy) return;
    let idx = -1;
    t.matches.forEach((m, i) => { if (m.winner != null) idx = i; });
    if (idx < 0) return;
    const m = t.matches[idx];
    let ra = null, rb = null;
    if (ELO_ON && m.pre) {
      ra = eloRec(m.a); rb = eloRec(m.b);
      (m.winner === m.a ? ra : rb).w--; (m.winner === m.a ? rb : ra).l--;
      [ra.r, rb.r] = m.pre;
    }
    m.winner = null; delete m.pre;
    if (m.gen) t.matches.splice(t.matches.length - m.gen, m.gen);
    delete m.gen;
    await Promise.all([ra ? Store.putMany('elo', [[m.a, ra], [m.b, rb]]) : null, Store.put('meta', 'tour', t), saveWallet()]);
    render();
  }

  async function finalize(t) {
    if (!demo()) mEvent('tour', {});
    const res = t.result;
    const bonus = Core.Elo.BONUS;
    const changed = [];
    if (ELO_ON) {
      for (const art of t.entrants) { const r = eloRec(art, t.cards[art]); r.t++; changed.push([art, r]); }
      const r1 = eloRec(res.first), r2 = eloRec(res.second), r3 = eloRec(res.third);
      r1.r += bonus[1]; r1.titles++; r2.r += bonus[2]; r2.second++; r3.r += bonus[3]; r3.third++;
    }
    if (!demo() && !tourPrizeToday()) await tourPrize(t);
    const w = t.cards[res.first];
    S.history.push({ at: Date.now(), art: res.first, name: w.name, crop: w.crop });
    if (S.history.length > 200) S.history = S.history.slice(-200);
    await Promise.all([changed.length ? Store.putMany('elo', changed) : null, Store.put('meta', 'history', S.history)]);
  }

  // premio del giorno: il primo torneo completato vale TOUR_DAILY monete e una carta a caso tra le 32 del torneo
  const tourPrizeToday = () => S.tourPrizeDay === today();
  async function tourPrize(t) {
    S.tourPrizeDay = today();
    await Store.put('meta', 'torneoPremio', S.tourPrizeDay);
    S.wallet.coins += TOUR_DAILY; S.wallet.earned += TOUR_DAILY;
    const p = t.cards[Core.sample(t.entrants, 1)[0]];
    let card = null;
    try { card = await Api.getCard(p.id); } catch (e) {}
    card = card || { id: p.id, name: p.name, set: p.set, setName: p.setName, rarity: p.rarity, normal: p.normal, crop: p.crop, usd: 0 };
    const prev = S.coll.get(card.id);
    const rec = prev || { n: 0, f: 0, name: card.name, set: card.set, setName: card.setName, rarity: card.rarity, type: card.type, cn: card.cn, normal: card.normal, crop: card.crop, usd: card.usd, usdFoil: card.usdFoil };
    bsInit(rec);
    rec.n++; rec.cost += card.usd || 0;
    if (card.usd != null) { rec.usd = card.usd; rec.usdFoil = card.usdFoil; }
    S.coll.set(card.id, rec);
    t.prize = { coins: TOUR_DAILY, id: card.id, name: card.name, setName: card.setName || '', normal: card.normal || p.normal, isNew: !prev };
    await Promise.all([Store.put('collection', card.id, rec), saveWallet()]);
    setCoins();
    if (S.ach && S.ach.scanned) achRun([card.set]); // traguardi: la carta conta come le altre
  }

  function renderTourResult() {
    const t = S.tour, r = t.result;
    const pod = (art, place, label, b) => {
      const c = t.cards[art];
      return `<div class="pod p${place}">${cardImg(c.crop, '', c.name)}<div class="pl">${label}</div><b>${esc(c.name)}</b><span>${esc(c.artist)}</span>${ELO_ON ? `<em>+${b} Elo bonus · ora ${fmt(eloOf(art))}</em>` : ''}</div>`;
    };
    view().innerHTML = `
      <div class="hero result">
        <h1>Torneo concluso</h1>
        <div class="podium">${pod(r.second, 2, '2° posto', Core.Elo.BONUS[2])}${pod(r.first, 1, 'Campione', Core.Elo.BONUS[1])}${pod(r.third, 3, '3° posto', Core.Elo.BONUS[3])}</div>
        ${t.prize ? `<div class="tour-prize"><img src="${esc(t.prize.normal)}" alt="${esc(t.prize.name)}"><div><h3>Premio del giorno</h3><p>${coin(t.prize.coins)} e una carta del torneo per il tuo Cardex:</p><b>${esc(t.prize.name)}</b><span class="muted">${esc(t.prize.setName)}${t.prize.isNew ? ' · nuova nel Cardex' : ' · ne hai una copia in più'}</span></div></div>` : `<p class="muted">${demo() ? 'Torneo demo: nessun premio.' : 'Torneo giocato per divertimento: il premio di oggi l\'avevi già vinto.'}</p>`}
        <div class="row center"><button class="btn gold big" id="again">Nuovo torneo</button><button class="btn ghost" id="bracket">Tabellone</button><button class="btn ghost" id="toHome">Home</button></div>
      </div>`;
    $('#again').onclick = async () => { S.tour = null; await Store.del('meta', 'tour'); newTour(); };
    $('#bracket').onclick = showBracket;
    $('#toHome').onclick = () => go('bustine');
  }

  function showBracket() {
    const t = S.tour;
    const nm = a => esc((t.cards[a] || {}).name || '?');
    const groups = t.groups.map((g, gi) => {
      const s = Core.groupStandings(t, gi, eloOf);
      return `<div class="gbox"><h4>Girone ${Core.GROUP_NAMES[gi]}</h4>${s.map((r, i) => `<div class="srow ${i < 2 ? 'q' : ''}"><i>${i + 1}</i>${cardImg(t.cards[r.id].crop, 'mini')}<span>${nm(r.id)}</span><b>${r.w}-${r.l}</b></div>`).join('')}</div>`;
    }).join('');
    const ko = ['R32', 'R16', 'QF', 'SF', '3P', 'F'].map(stg => {
      const ms = t.matches.filter(m => m.stage === stg);
      if (!ms.length) return '';
      return `<div class="kcol"><h4>${Core.STAGE_LABEL[stg]}</h4>${ms.map(m => `<div class="kmatch"><div class="${m.winner === m.a ? 'w' : m.winner ? 'l' : ''}">${nm(m.a)}</div><div class="${m.winner === m.b ? 'w' : m.winner ? 'l' : ''}">${nm(m.b)}</div></div>`).join('')}</div>`;
    }).join('');
    modal(`<div class="row between"><h3>Tabellone</h3><button class="btn ghost" data-close>✕</button></div>${t.groups.length ? `<div class="groups">${groups}</div>` : ''}${ko ? `<div class="ko">${ko}</div>` : '<p class="muted">La fase a eliminazione diretta comincia dopo i gironi.</p>'}`, 'wide');
  }

  /* =====================================================================
     CLASSIFICA
     ===================================================================== */
  function renderClassifica() {
    const all = [...S.elo.entries()].filter(([, r]) => r.w + r.l > 0).sort((a, b) => b[1].r - a[1].r);
    const q = S.lbQuery.toLowerCase();
    const rows = all.map((e, i) => [i + 1, ...e]).filter(([, , r]) => !q || [r.name, r.artist, r.setName, r.set].join(' ').toLowerCase().includes(q)).slice(0, 300);
    view().innerHTML = `
      <div class="page">
        <div class="row between wrap"><h2>Classifica Elo</h2><input id="lbq" class="search" placeholder="Cerca carta, artista, set…" value="${esc(S.lbQuery)}"></div>
        <p class="muted">${fmt(all.length)} artwork valutati · tutti partono da 1000 · bonus finale: campione +${Core.Elo.BONUS[1]}, 2° +${Core.Elo.BONUS[2]}, 3° +${Core.Elo.BONUS[3]}</p>
        ${rows.length ? `<div class="lb">${rows.map(([rank, art, r]) => `
          <div class="lbrow ${rank <= 3 ? 'top' + rank : ''}" data-art="${esc(art)}">
            <i>${rank}</i>${cardImg(r.crop, 'lbimg', r.name)}
            <div class="lbname"><b>${esc(r.name)}</b><span>${esc(r.artist)} · ${esc(r.setName || '')} ${esc(r.year || '')}</span></div>
            <div class="lbstats"><span title="vittorie-sconfitte">${r.w}-${r.l}</span>${r.titles ? `<span class="tro" title="tornei vinti">🏆 ${r.titles}</span>` : ''}${r.second ? `<span title="secondi posti">🥈 ${r.second}</span>` : ''}${r.third ? `<span title="terzi posti">🥉 ${r.third}</span>` : ''}</div>
            <b class="elo">${fmt(r.r)}</b>
          </div>`).join('')}</div>` : '<div class="panel muted">Ancora nessun artwork valutato: gioca un torneo.</div>'}
      </div>`;
    const inp = $('#lbq');
    inp.oninput = () => { S.lbQuery = inp.value; const pos = inp.selectionStart; renderClassifica(); const n = $('#lbq'); n.focus(); n.setSelectionRange(pos, pos); };
    view().querySelectorAll('.lbrow').forEach(row => row.onclick = () => {
      const r = S.elo.get(row.dataset.art);
      modal(`<div class="cardzoom">${cardImg(r.normal || r.crop, 'big', r.name)}<div><h3>${esc(r.name)}</h3><p class="muted">${esc(r.artist)} · ${esc(r.setName)} ${esc(r.year)}</p>
        <div class="kv"><span>Elo</span><b>${fmt(r.r)}</b><span>Sfide</span><b>${r.w}-${r.l}</b><span>Tornei</span><b>${r.t}</b><span>Vittorie torneo</span><b>${r.titles}</b><span>2° / 3° posti</span><b>${r.second} / ${r.third}</b></div>
        <button class="btn ghost" data-close>Chiudi</button></div></div>`);
    });
  }

  /* =====================================================================
     BUSTINE
     ===================================================================== */
  async function ensureSets() {
    if (S.sets) return S.sets;
    const [sets, idx] = await Promise.all([Api.getSets(), Api.boosterIndex()]);
    // indice dei dati statici: tipi di bustina e prezzi di tutti i set, senza aspettare Scryfall e MTGJSON
    if (idx && idx.sets) for (const [code, x] of Object.entries(idx.sets)) if (!S.setInfo.has(code)) S.setInfo.set(code, { ...x, light: true });
    S.sets = sets;
    return S.sets;
  }
  // informazioni complete (configurazione dei fogli) per aprire davvero la bustina
  async function fullInfo(set, onStep) {
    let info = S.setInfo.get(set.code);
    if (info && !info.light) return info;
    info = await Api.boosterInfo(set, onStep);
    S.setInfo.set(set.code, info);
    return info;
  }

  async function renderBustine() {
    if (S.opening) return renderOpening();
    if (!S.sets) {
      view().innerHTML = '<div class="page"><div class="loading">Carico le espansioni da Scryfall…</div></div>';
      try { await ensureSets(); } catch (e) { view().innerHTML = `<div class="page panel">Errore nel caricare i set: ${esc(e.message)}</div>`; return; }
      if (S.tab !== 'bustine') return;
    }
    const q = S.setsQuery.toLowerCase();
    const freeOnly = !demo() && S.wallet.free > 0 && S.freeOnly;
    let list = S.sets.filter(s => s.openable && (!freeOnly || freeOk(s)) && (!q || (s.name + ' ' + s.code + ' ' + s.date.slice(0, 4)).toLowerCase().includes(q)));
    list.sort(S.setsSort === 'old' ? (a, b) => a.date.localeCompare(b.date) : S.setsSort === 'name' ? (a, b) => a.name.localeCompare(b.name) : (a, b) => b.date.localeCompare(a.date));
    view().innerHTML = `
      <div class="page">
        <div class="row between wrap"><h2>Bustine</h2>
          <div class="row"><input id="sq" class="search" placeholder="Cerca espansione o anno…" value="${esc(S.setsQuery)}">
          <select id="ss"><option value="new">Più recenti</option><option value="old">Più vecchie</option><option value="name">Nome</option></select></div></div>
        ${demo() ? `<div class="freebar">Modalità demo: bustine illimitate, nessun costo e nessun salvataggio nel Cardex. Si disattiva da <a href="#impostazioni">Impostazioni</a>.</div>` : S.wallet.free ? `<div class="freebar row between wrap"><span>🎁 Hai <b>${S.wallet.free}</b> bustin${S.wallet.free === 1 ? 'a' : 'e'} gratis: valgono per la bustina base delle espansioni uscite nell'ultimo anno (esclusi i Mystery Booster).</span><button class="btn ${freeOnly ? 'gold' : 'ghost'}" id="freeOnly">${freeOnly ? 'Mostra tutte' : 'Solo quelle gratis'}</button></div>` : `<div class="freebar dim">Prossima bustina gratis tra ${freeLeft()}.</div>`}
        ${(() => { const f = featuredSet(); return f ? `<div class="feat-box banner"><img class="seticon" src="${esc(f.icon)}" alt=""><div><b>Nuovo: ${esc(f.name)}</b><span class="muted">Uscito il ${new Date(f.date).toLocaleDateString('it-CH')}. Per una settimana le sue bustine costano il ${FEAT_OFF * 100}% in meno.</span></div><button class="btn gold" id="featOpen">Apri le sue bustine</button></div>` : ''; })()}
        ${!demo() && (S.wallet.mystery > 0 || S.wallet.mysteryC > 0) ? `<div class="freebar mystery"><span>✦ Hai ${mystTxt(S.wallet.mystery || 0, S.wallet.mysteryC || 0).replace(/^(\d+)/, '<b>$1</b>').replace(/\+ (\d+)/, '+ <b>$1</b>')}: ${S.wallet.mystery > 0 ? 'la bustina base' : ''}${S.wallet.mystery > 0 && S.wallet.mysteryC > 0 ? ' o la Collector Booster' : S.wallet.mysteryC > 0 ? 'la Collector Booster' : ''} di un'espansione scelta a caso.</span><div class="row">${S.wallet.mystery > 0 ? `<button class="btn gold" id="openMystery">Apri una bustina misteriosa</button>` : ''}${S.wallet.mysteryC > 0 ? `<button class="btn gold" id="openMysteryC">Apri una Collector misteriosa</button>` : ''}</div></div>` : ''}
        <p class="muted">${list.length} espansioni. Il prezzo di ogni bustina è proporzionale al suo valore reale (valore atteso dai prezzi di mercato Scryfall, ${Api.COIN_PER_USD} monete = 1 $).</p>
        <div class="setgrid">${list.map(s => {
          const info = S.setInfo.get(s.code);
          return `<button class="setcard" data-code="${s.code}"><img class="seticon" src="${esc(s.icon)}" alt=""><b>${esc(s.name)}</b><span><i>${esc(s.code.toUpperCase())}</i><i>${esc(s.date.slice(0, 4))}</i>${info ? `<em>da ${coin(packPrice(s, info.types[0]))}</em>` : ''}</span>${isFeatured(s) ? '<strong class="feat-tag">In evidenza −25%</strong>' : ''}${!demo() && S.wallet.free > 0 && freeOk(s) ? '<strong class="free-tag" title="Si può aprire con una bustina gratis">🎁</strong>' : ''}</button>`;
        }).join('')}</div>
      </div>`;
    $('#ss').value = S.setsSort;
    if ($('#freeOnly')) $('#freeOnly').onclick = () => { S.freeOnly = !S.freeOnly; render(); };
    $('#ss').onchange = e => { S.setsSort = e.target.value; renderBustine(); };
    const inp = $('#sq');
    inp.oninput = () => { S.setsQuery = inp.value; const pos = inp.selectionStart; renderBustine(); const n = $('#sq'); n.focus(); n.setSelectionRange(pos, pos); };
    view().querySelectorAll('.setcard').forEach(b => b.onclick = () => openSetPanel(S.sets.find(s => s.code === b.dataset.code)));
    if ($('#openMystery')) $('#openMystery').onclick = () => openMystery('');
    if ($('#openMysteryC')) $('#openMysteryC').onclick = () => openMystery('C');
    if ($('#featOpen')) $('#featOpen').onclick = () => openSetPanel(featuredSet());
  }

  const isCollectorType = t => /^collector/.test(t.name) && t.name !== 'collector-sample';
  async function openMystery(kind = '') {
    const coll = kind === 'C';
    if (S.busy || !(S.wallet[coll ? 'mysteryC' : 'mystery'] > 0)) return;
    modal(`<h3>${coll ? 'Collector misteriosa' : 'Bustina misteriosa'}</h3><div class="loading" id="myStep">Scelgo un'espansione a caso…</div>`);
    let pool = S.sets.filter(s => s.openable);
    if (coll) { // solo i set che hanno una Collector Booster (dai dati statici; senza dati si prova a caso)
      const idx = await Api.boosterIndex().catch(() => null);
      if (idx && idx.sets) { const p = pool.filter(s => idx.sets[s.code] && idx.sets[s.code].types.some(isCollectorType)); if (p.length) pool = p; }
    }
    for (let tries = 0; tries < (coll ? 12 : 5); tries++) {
      const set = pool[Math.floor(Math.random() * pool.length)];
      const st = $('#myStep'); if (st) st.textContent = `Esce… ${set.name}! Preparo la bustina…`;
      let info;
      try { info = await fullInfo(set); } catch (e) { continue; }
      if (!info || !info.types.length) continue;
      const ty = coll ? info.types.find(isCollectorType) : info.types[0];
      if (!ty) continue;
      return buyPack(set, info, ty.name, coll ? 'mysteryC' : 'mystery');
    }
    closeModal(); toast('Scryfall non risponde: riprova tra poco');
  }

  async function openSetPanel(set) {
    const head = `<div class="row between"><div class="row"><img class="seticon lg" src="${esc(set.icon)}" alt=""><div><h3>${esc(set.name)}</h3><span class="muted">${esc(set.code.toUpperCase())} · ${esc(set.date)}</span></div></div><button class="btn ghost" data-close>✕</button></div>`;
    const m = modal(`${head}<div class="loading" id="biStep">Preparo le bustine…</div>`);
    let info = S.setInfo.get(set.code);
    if (!info) {
      try { info = await fullInfo(set, msg => { const e = $('#biStep'); if (e) e.textContent = msg; }); }
      catch (e) { m.querySelector('.modal-box').innerHTML = `${head}<p>Errore: ${esc(e.message)}</p>`; return; }
    } else if (info.light) fullInfo(set).catch(() => {}); // pannello subito con i prezzi; i fogli arrivano mentre si sceglie
    if ($('#modal').classList.contains('hidden')) return;
    m.querySelector('.modal-box').innerHTML = `${head}
      <p class="muted">${info.source === 'mtgjson' ? 'Pull rate reali: configurazione ufficiale delle bustine da MTGJSON (rarità, mitiche, foil, full art, borderless, slot speciali).' : 'MTGJSON non raggiungibile: uso il modello storico dell\'epoca (struttura della bustina e frequenza di mitiche e foil).'}</p>
      <div class="ptypes">${info.types.map(ty => `
        <div class="ptype">${ty.img ? `<img class="pthumb" src="${esc(ty.img)}" alt="" onerror="this.remove()" onload="if(this.naturalWidth===this.naturalHeight)this.remove()">` : ''}<div class="pinfo"><b>${esc(ty.label)}</b><span class="muted">${ty.size} carte${ty.tokens ? ` (${ty.tokens} token)` : ''} · valore atteso ${usd(ty.ev)}</span></div>
        <div class="row">${demo() ? `<button class="btn gold" data-demo="${esc(ty.name)}">Apri (demo)</button>` : `${ty === info.types[0] && S.wallet.free > 0 && freeOk(set) ? `<button class="btn gold" data-free="${esc(ty.name)}">🎁 Apri gratis</button>` : ''}
        <button class="btn ${ty === info.types[0] && S.wallet.free > 0 && freeOk(set) ? 'ghost' : 'gold'}" data-type="${esc(ty.name)}" ${S.wallet.coins < packPrice(set, ty) ? 'disabled' : ''}>Apri · ${isFeatured(set) ? `<s>${fmt(ty.price)}</s> ` : ''}${coin(packPrice(set, ty))}</button>`}</div></div>`).join('')}</div>
      ${!demo() && S.wallet.free > 0 && !freeOk(set) ? `<p class="muted">🎁 Le bustine gratis valgono solo per le espansioni uscite nell'ultimo anno (esclusi i Mystery Booster): questa si apre con le monete.</p>` : ''}
      ${isFeatured(set) ? `<p class="feat-note">Set in evidenza questa settimana: bustine scontate del ${FEAT_OFF * 100}%.</p>` : ''}
      ${!demo() && S.wallet.coins < packPrice(set, info.types[0]) && !(S.wallet.free && freeOk(set)) ? `<p class="muted">Non hai abbastanza monete: gioca un torneo o aspetta la bustina gratis (tra ${freeLeft()}).</p>` : ''}`;
    m.querySelectorAll('[data-type]').forEach(b => b.onclick = () => buyPack(set, info, b.dataset.type));
    m.querySelectorAll('[data-free]').forEach(b => b.onclick = () => buyPack(set, info, b.dataset.free, true));
    m.querySelectorAll('[data-demo]').forEach(b => b.onclick = () => buyPack(set, info, b.dataset.demo));
    if (S.tab === 'bustine' && !S.opening) {
      const card = view().querySelector(`.setcard[data-code="${set.code}"]`);
      if (card && !card.querySelector('em')) card.querySelector('span').insertAdjacentHTML('beforeend', `<em>da ${coin(packPrice(set, info.types[0]))}</em>`);
    }
  }

  async function buyPack(set, info, typeName, free = false) {
    const ty = info.types.find(t => t.name === typeName);
    if (S.busy) return;
    const isDemo = demo();
    const mystery = free === 'mystery' || free === 'mysteryC';
    if (!isDemo && (mystery ? !(S.wallet[free] > 0) : free ? (S.wallet.free <= 0 || ty !== info.types[0] || !freeOk(set)) : S.wallet.coins < packPrice(set, ty))) return;
    S.busy = true;
    const box = $('#modal .modal-box');
    if (box) box.insertAdjacentHTML('beforeend', '<div class="loading">Apro la bustina…</div>');
    let cards;
    try { if (info.light) info = await fullInfo(set); cards = await Api.openPack(set, info, typeName); }
    catch (e) { S.busy = false; toast('Errore: ' + e.message); return; }
    if (isDemo) { /* demo: nessun costo */ }
    else if (mystery) { S.wallet[free]--; }
    else if (free) { tickFree(); S.wallet.free--; if (!S.wallet.freeAt) S.wallet.freeAt = Date.now(); }
    else { S.wallet.coins -= packPrice(set, ty); S.wallet.spent += packPrice(set, ty); }
    const changed = [];
    const items = cards.map(({ card, foil, sheet }) => {
      const prev = S.coll.get(card.id);
      const isNew = !prev;
      if (isDemo) return { card, foil, sheet, isNew, revealed: false, token: /Token|Emblem/.test(card.type || '') };
      const rec = prev || { n: 0, f: 0, name: card.name, set: card.set, setName: card.setName, rarity: card.rarity, type: card.type, cn: card.cn, normal: card.normal, crop: card.crop, usd: card.usd, usdFoil: card.usdFoil };
      bsInit(rec);
      if (foil) { rec.f++; rec.costF += card.usdFoil || card.usd || 0; } else { rec.n++; rec.cost += card.usd || 0; }
      rec.usd = card.usd; rec.usdFoil = card.usdFoil;
      S.coll.set(card.id, rec); changed.push([card.id, rec]);
      return { card, foil, sheet, isNew, revealed: false, token: /Token|Emblem/.test(card.type || '') };
    });
    if (!isDemo) await Promise.all([Store.putMany('collection', changed), saveWallet()]);
    if (!isDemo) { setCoins(); S.uiHold = true; } // monete già scalate visibili; da qui in poi niente spoiler fino al riepilogo
    S.achPending = isDemo ? null : achRun([set.code]); // traguardi: si controllano mentre si apre la bustina
    if (!isDemo) mEvent('pack', { set, typeName, items: cards });
    S.busy = false;
    closeModal();
    S.opening = { set, info, typeName, label: ty.label, price: packPrice(set, ty), img: ty.img || null, free: !!free, mystery, demo: isDemo, items };
    if (ty.img) { const pi = new Image(); pi.src = ty.img; }
    items.forEach(it => { const i = new Image(); i.src = it.card.normal; });
    renderOpening();
  }

  /* ---------------- apertura bustina: busta → strappo → carte una a una → riepilogo ---------------- */
  function isSpecial(c) {
    const fx = c.fx || [];
    return c.fullArt || c.border === 'borderless' || fx.some(x => /showcase|extendedart|inverted|etched|textured|galaxy|surge|serialized|halo|fracture|confetti|raised/.test(x));
  }
  function tierOf(it) {
    const base = { common: 0, uncommon: 1, rare: 2, special: 2, bonus: 2, mythic: 3 }[it.card.rarity] || 0;
    return base + (isSpecial(it.card) ? 1 : 0) + (it.foil && base >= 2 ? 0.5 : 0);
  }
  function tierName(t) { return t >= 3.5 ? 'legend' : t >= 3 ? 'mythic' : t >= 2 ? 'rare' : t >= 1 ? 'uncommon' : 'common'; }
  function rarityClass(c, foil) { return `r-${c.rarity}${foil ? ' foil' : ''}${isSpecial(c) ? ' special' : ''}`; }

  // Suoni sintetizzati (nessun file esterno)
  let actx = null;
  function sfx(kind) {
    if (S.settings.sound === false) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      const t0 = actx.currentTime, out = actx.createGain(); out.gain.value = 0.18; out.connect(actx.destination);
      const tone = (f, at, dur, type = 'sine', vol = 1) => {
        const o = actx.createOscillator(), g = actx.createGain();
        o.type = type; o.frequency.setValueAtTime(f, t0 + at);
        g.gain.setValueAtTime(0, t0 + at); g.gain.linearRampToValueAtTime(vol, t0 + at + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t0 + at + dur);
        o.connect(g); g.connect(out); o.start(t0 + at); o.stop(t0 + at + dur + 0.05);
      };
      const noise = (at, dur, freq, vol = 1) => {
        const len = Math.floor(actx.sampleRate * dur), buf = actx.createBuffer(1, len, actx.sampleRate), d = buf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
        const s = actx.createBufferSource(), f = actx.createBiquadFilter(), g = actx.createGain();
        s.buffer = buf; f.type = 'bandpass'; f.frequency.value = freq; g.gain.value = vol;
        s.connect(f); f.connect(g); g.connect(out); s.start(t0 + at);
      };
      if (kind === 'tear') { noise(0, 0.45, 2500, 1.4); noise(0.05, 0.3, 5000, 0.8); }
      else if (kind === 'flip') noise(0, 0.08, 3000, 0.9);
      else if (kind === 'charge') { tone(220, 0, 0.7, 'sawtooth', 0.15); tone(330, 0.15, 0.6, 'sawtooth', 0.12); }
      else if (kind === 'rare') [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.07, 0.6, 'triangle', 0.7));
      else if (kind === 'mythic') { [392, 523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, i * 0.06, 0.9, 'triangle', 0.8)); tone(98, 0, 1.2, 'sine', 1); }
      else if (kind === 'legend') { [523, 659, 784, 1047, 1319, 1568, 2093].forEach((f, i) => tone(f, i * 0.05, 1.3, 'triangle', 0.8)); tone(65, 0, 1.6, 'sine', 1.2); noise(0, 0.6, 8000, 0.5); }
    } catch (e) { /* audio non disponibile */ }
  }

  function burst(host, tier) {
    const colors = { rare: ['#f3d98e', '#d8b25a', '#fff'], mythic: ['#ff7a2f', '#ffb36b', '#fff1c1'], legend: ['#c9a2ff', '#7ae7ff', '#ff7ad9', '#fff27a'] }[tier];
    if (!colors) return;
    const n = tier === 'legend' ? 90 : tier === 'mythic' ? 60 : 34;
    const box = document.createElement('div'); box.className = 'burst';
    for (let i = 0; i < n; i++) {
      const p = document.createElement('i');
      const a = Math.random() * Math.PI * 2, d = 140 + Math.random() * (tier === 'rare' ? 180 : 320);
      p.style.setProperty('--dx', Math.cos(a) * d + 'px'); p.style.setProperty('--dy', Math.sin(a) * d + 'px');
      p.style.background = colors[i % colors.length];
      p.style.animationDelay = Math.random() * 0.12 + 's';
      const s = 4 + Math.random() * 7; p.style.width = p.style.height = s + 'px';
      box.appendChild(p);
    }
    host.appendChild(box);
    setTimeout(() => box.remove(), 1600);
  }

  function renderOpening() {
    const o = S.opening;
    if (!o.order) {
      // simulatore: le carte escono nell'ordine fisico della bustina, senza riordino per rarità
      o.order = o.items.map((it, i) => i);
      o.best = Math.max(...o.items.map(tierOf));
      o.phase = 'pack'; o.idx = 0;
    }
    if (o.phase === 'pack') return renderPack();
    if (o.phase === 'reveal') return renderReveal();
    renderSummary();
  }

  function renderPack() {
    const o = S.opening;
    view().innerHTML = `
      <div class="stage">
        <div class="booster${o.img ? ' photo' : ''}" id="booster"${o.img ? ` style="--pack:url('${esc(o.img)}')"` : ''}>
          <div class="crimp top">${o.img ? `<img class="pimg" src="${esc(o.img)}" alt="">` : ''}<div class="tear-line"></div></div>
          <div class="wrap">${o.img ? `<img class="pimg" src="${esc(o.img)}" alt="">` : ''}
            <div class="holo"></div>
            <img class="bicon" src="${esc(o.set.icon || '')}" alt="">
            <div class="bname">${esc(o.set.name)}</div>
            <div class="btype">${esc(o.label)}</div>
            <div class="bcount">${o.items.length} carte</div>
          </div>
          <div class="crimp bottom"></div>
          <div class="leak"></div>
        </div>
        <p class="hint">Clicca la bustina per strapparla</p>
      </div>`;
    const b = $('#booster');
    if (o.img) {
      // foto vera della bustina: proporzioni dall'immagine; se non si carica torna la grafica disegnata
      const im = new Image();
      // le foto prodotto hanno un bordo bianco: si ritaglia il 3% ai lati e l'1,5% sopra e sotto (vedi CSS .pimg)
      // un'immagine quadrata è il segnaposto "foto non disponibile" di TCGplayer
      im.onload = () => {
        if (!im.naturalWidth || im.naturalWidth === im.naturalHeight) return b.classList.remove('photo');
        b.style.aspectRatio = (im.naturalWidth * 0.94) + ' / ' + (im.naturalHeight * 0.97);
      };
      im.onerror = () => { b.classList.remove('photo'); };
      im.src = o.img;
    }
    b.onmousemove = e => {
      const r = b.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
      b.style.setProperty('--rx', (-y * 14) + 'deg'); b.style.setProperty('--ry', (x * 18) + 'deg');
      b.style.setProperty('--hx', (x + 0.5) * 100 + '%');
    };
    b.onmouseleave = () => { b.style.setProperty('--rx', '0deg'); b.style.setProperty('--ry', '0deg'); };
    b.onclick = () => {
      if (b.classList.contains('tearing')) return;
      b.classList.add('tearing'); sfx('tear');
      $('.hint').textContent = '';
      setTimeout(() => b.classList.add('opened'), 650);
      setTimeout(() => { o.phase = 'reveal'; renderReveal(); }, 1350);
    };
  }

  function renderReveal() {
    const o = S.opening;
    const left = o.items.length - o.idx;
    view().innerHTML = `
      <div class="stage reveal">
        <div class="rv-top"><span class="muted">${esc(o.set.name)} · ${esc(o.label)}</span><span class="counter">${o.idx} / ${o.items.length}</span></div>
        <div class="rv-main">
          <div class="deck" id="deck" title="Pesca la prossima carta">${Array.from({ length: Math.min(left, 12) }, (_, i) => `<div class="dback" style="--i:${i}"></div>`).join('')}${left ? `<span class="left">${left}</span>` : ''}</div>
          <div class="spot" id="spot"><div class="spot-empty">Clicca il mazzetto<br>o premi Spazio</div></div>
        </div>
        <div class="tray" id="tray">${o.order.slice(0, o.idx).map(i => trayCard(o.items[i], i)).join('')}</div>
        <div class="row center"><button class="btn ghost" id="skip">Rivela tutte</button></div>
      </div>`;
    $('#deck').onclick = nextCard;
    $('#spot').onclick = nextCard;
    $('#skip').onclick = () => { o.idx = o.items.length; o.items.forEach(i => (i.revealed = true)); o.phase = 'done'; sfx(tierName(o.best) === 'common' || tierName(o.best) === 'uncommon' ? 'flip' : tierName(o.best)); renderSummary(); };
    $('#tray').onclick = e => { const t = e.target.closest('.tcard'); if (t) { const it = o.items[+t.dataset.i]; zoomCard(it.card, it.foil); } };
  }

  function trayCard(it, i) {
    return `<div class="tcard t-${tierName(tierOf(it))} ${it.foil ? 'foil' : ''}" data-i="${i}">${cardImg(it.card.normal, '', it.card.name)}${it.isNew ? '<span class="dot"></span>' : ''}</div>`;
  }

  function nextCard() {
    const o = S.opening;
    if (o.busy) return;
    const spot = $('#spot');
    const cur = spot.querySelector('.big-card');
    if (cur) {
      // la carta mostrata va nel vassoio
      const i = +cur.dataset.i;
      $('#tray').insertAdjacentHTML('beforeend', trayCard(o.items[i], i));
      cur.classList.add('away');
      setTimeout(() => cur.remove(), 300);
    }
    if (o.idx >= o.items.length) {
      o.phase = 'done';
      setTimeout(renderSummary, cur ? 320 : 0);
      return;
    }
    const i = o.order[o.idx++];
    const it = o.items[i];
    it.revealed = true;
    const tier = tierName(tierOf(it));
    const big = tier === 'rare' || tier === 'mythic' || tier === 'legend';
    $('.counter').textContent = `${o.idx} / ${o.items.length}`;
    const deck = $('#deck'); const backs = deck.querySelectorAll('.dback'); const leftN = o.items.length - o.idx;
    if (backs.length > leftN) backs[backs.length - 1].remove();
    const lab = deck.querySelector('.left'); if (lab) { if (leftN) lab.textContent = leftN; else lab.remove(); }
    const empty = spot.querySelector('.spot-empty'); if (empty) empty.remove();
    const el = document.createElement('div');
    el.className = `big-card ${rarityClass(it.card, it.foil)} t-${tier} enter`;
    el.dataset.i = i;
    el.innerHTML = `<div class="rays"></div><div class="tilt"><div class="flip"><div class="back"></div><div class="front">${cardImg(it.card.normal, '', it.card.name)}<div class="glare"></div></div></div></div>
      <div class="caption"><b>${esc(it.card.name)}</b><span>${esc(rarityLabel(it.card))}${it.foil ? ' · Foil' : ''}${isSpecial(it.card) ? ' · Variante speciale' : ''} · ${usd(Api.cardPrice(it.card, it.foil))}</span>${it.isNew ? '<em>NUOVA</em>' : ''}${o.demo ? `<small class="dbg">#${o.idx} · foglio: ${esc(it.sheet || 'modello storico')}</small>` : ''}</div>`;
    spot.appendChild(el);
    o.busy = true;
    requestAnimationFrame(() => el.classList.remove('enter'));
    const flip = () => {
      el.classList.remove('charging'); el.classList.add('rev');
      setTimeout(() => attachTilt(el), 600); // l'inclinazione parte a giro finito
      sfx(big ? tier : 'flip');
      if (big) { burst(spot, tier); spot.classList.add('shake-' + tier); setTimeout(() => spot.classList.remove('shake-' + tier), 600); }
      setTimeout(() => { o.busy = false; }, big ? 650 : 180);
    };
    // nessun preavviso: ogni carta si gira con lo stesso tempo, la reazione arriva solo dopo
    setTimeout(flip, 260);
  }

  /* Carta in mano: segue il mouse (o il dito) con un'inclinazione 3D morbida e un riflesso di luce.
     Senza mouse sopra ondeggia piano, così anche il foil si vede muoversi. */
  function attachTilt(el) {
    const t = el.querySelector('.tilt');
    if (!t || el._tilt) return;
    el._tilt = true;
    const MAX = 18;
    const foil = el.classList.contains('foil'); // il foil ondeggia di più anche da fermo, così il riflesso passa sulla carta
    let cx = 0.5, cy = 0.5, mx = 0.5, my = 0.5, hover = false;
    const t0 = performance.now();
    const area = el.closest('.spot') || el;
    const move = e => {
      const r = t.getBoundingClientRect();
      mx = (e.clientX - r.left) / r.width; my = (e.clientY - r.top) / r.height;
      hover = mx > -0.25 && mx < 1.25 && my > -0.25 && my < 1.25;
    };
    area.addEventListener('pointermove', move);
    area.addEventListener('pointerleave', () => { hover = false; });
    const step = now => {
      if (!el.isConnected || el.classList.contains('away')) { area.removeEventListener('pointermove', move); return; }
      let gx, gy;
      if (hover) { gx = Math.min(1, Math.max(0, mx)); gy = Math.min(1, Math.max(0, my)); }
      else { const s = (now - t0) / 1000, k = foil ? 1.8 : 1; gx = 0.5 + Math.sin(s * 0.8) * 0.16 * k; gy = 0.5 + Math.cos(s * 0.6) * 0.1 * k; }
      cx += (gx - cx) * 0.1; cy += (gy - cy) * 0.1;
      const d = Math.min(1, Math.hypot(cx - 0.5, cy - 0.5) * 2);
      t.style.setProperty('--ry', ((cx - 0.5) * 2 * MAX).toFixed(2) + 'deg');
      t.style.setProperty('--rx', (-(cy - 0.5) * 2 * MAX * 0.8).toFixed(2) + 'deg');
      t.style.setProperty('--gx', (cx * 100).toFixed(1) + '%');
      t.style.setProperty('--gy', (cy * 100).toFixed(1) + '%');
      t.style.setProperty('--gd', d.toFixed(3));
      t.classList.toggle('hold', hover);
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function renderSummary() {
    setTimeout(releaseHeld, 900); // dopo il riepilogo: monete aggiornate e avvisi delle missioni
    const o = S.opening;
    const value = o.items.reduce((s, i) => s + Api.cardPrice(i.card, i.foil), 0);
    const bestI = o.order.reduce((b, i) => Api.cardPrice(o.items[i].card, o.items[i].foil) > Api.cardPrice(o.items[b].card, o.items[b].foil) ? i : b, o.order[0]);
    const best = o.items[bestI];
    view().innerHTML = `
      <div class="page opening">
        <div class="row between wrap"><div><h2>${esc(o.set.name)}</h2><span class="muted">${esc(o.label)} · ${o.items.length} carte</span></div></div>
        <div class="best t-${tierName(tierOf(best))}">
          <div class="best-img">${cardImg(best.card.normal, best.foil ? 'foilimg' : '', best.card.name)}</div>
          <div><span class="muted">Carta di maggior valore</span><h3>${esc(best.card.name)}</h3><p class="muted">${esc(rarityLabel(best.card))}${best.foil ? ' · Foil' : ''}${isSpecial(best.card) ? ' · Variante speciale' : ''} · ${usd(Api.cardPrice(best.card, best.foil))}</p>
          <p>Valore della bustina: <b>${usd(value)}</b> <span class="muted">${o.demo ? '(demo)' : o.free ? '(bustina gratis)' : `(prezzo pagato ≈ ${usd(o.price / Api.COIN_PER_USD)})`}</span> · ${o.items.filter(i => i.isNew).length} carte ${o.demo ? 'che non hai ancora (non salvate)' : 'nuove nel Cardex'}</p>
          <div class="row wrap">${o.demo ? `<button class="btn gold" id="againDemo">Apri un'altra (demo)</button>` : ''}${!o.demo && o.free && !o.mystery && S.wallet.free > 0 && freeOk(o.set) ? `<button class="btn gold" id="againFree">🎁 Apri un'altra gratis</button>` : ''}${o.demo ? '' : `<button class="btn ${o.free && !o.mystery && S.wallet.free > 0 && freeOk(o.set) ? 'ghost' : 'gold'}" id="again" ${S.wallet.coins < o.price ? 'disabled' : ''}>Apri un'altra · ${coin(o.price)}</button>`}<button class="btn ghost" id="done">Torna alle bustine</button><button class="btn ghost" id="toCardex">Vedi nel Cardex</button></div></div>
        </div>
        <div class="pack">${o.order.map(i => { const it = o.items[i]; return `
          <div class="pcard rev ${rarityClass(it.card, it.foil)}${it.token ? ' token' : ''}" data-i="${i}">
            <div class="flip"><div class="back"></div><div class="front">${cardImg(it.card.normal, '', it.card.name)}${it.isNew ? '<span class="new">NUOVA</span>' : ''}${it.foil ? '<span class="foiltag">FOIL</span>' : ''}</div></div>
          </div>`; }).join('')}</div>
      </div>`;
    view().querySelectorAll('.pcard').forEach(el => el.onclick = () => { const it = o.items[+el.dataset.i]; zoomCard(it.card, it.foil); });
    $('#done').onclick = () => { S.opening = null; renderBustine(); };
    $('#toCardex').onclick = () => { S.cardexSet = o.set.code; S.opening = null; go('cardex'); };
    if ($('#again')) $('#again').onclick = () => { S.opening = null; buyPack(o.set, o.info, o.typeName); };
    if ($('#againDemo')) $('#againDemo').onclick = () => { S.opening = null; buyPack(o.set, o.info, o.typeName); };
    if ($('#againFree')) $('#againFree').onclick = () => { S.opening = null; buyPack(o.set, o.info, o.typeName, true); };
    achAttach();
  }

  function zoomCard(card, foil) {
    modal(`<div class="cardzoom">${cardImg(card.large || card.normal, 'big ' + (foil ? 'foilimg' : ''), card.name)}<div><h3>${esc(card.name)}</h3>
      <p class="muted">${esc(card.setName)} · #${esc(card.cn)} · ${esc(rarityLabel(card))}${foil ? ' · Foil' : ''}</p>
      <div class="kv"><span>Artista</span><b>${esc(card.artist)}</b><span>Prezzo</span><b>${usd(Api.cardPrice(card, foil))}</b></div>
      <button class="btn ghost" data-close>Chiudi</button></div></div>`);
  }


  /* =====================================================================
     BORSA DELLA COLLEZIONE
     I prezzi delle carte possedute si aggiornano una volta al giorno da Scryfall.
     Per ogni carta: costo medio d'acquisto (prezzo di mercato al momento della pescata),
     prezzo di oggi, storico giornaliero. Vendere rende il 50% del prezzo di oggi.
     ===================================================================== */
  const BS_HIST = 90; // giorni di storico tenuti per carta
  function bsInit(rec) {
    // collezioni nate prima della Borsa: il costo parte dal prezzo registrato all'ultima pescata
    if (rec.cost == null) rec.cost = (rec.usd || 0) * (rec.n || 0);
    if (rec.costF == null) rec.costF = (rec.usdFoil || rec.usd || 0) * (rec.f || 0);
    if (!rec.h) rec.h = [];
    return rec;
  }
  function bsRemove(rec, foil, k) {
    if (!k) return;
    bsInit(rec);
    if (foil) { const avg = rec.f ? rec.costF / rec.f : 0; rec.f -= k; rec.costF = Math.max(0, rec.costF - avg * k); }
    else { const avg = rec.n ? rec.cost / rec.n : 0; rec.n -= k; rec.cost = Math.max(0, rec.cost - avg * k); }
  }
  const bsNow = rec => (rec.n || 0) * (rec.usd || 0) + (rec.f || 0) * (rec.usdFoil || rec.usd || 0);
  const bsCost = rec => (rec.cost || 0) + (rec.costF || 0);
  // variazione dell'ultimo aggiornamento: penultimo e ultimo punto dello storico
  function bsDay(rec) {
    const h = rec.h || [];
    if (h.length < 2) return null;
    const [, u1, f1] = h[h.length - 2], [, u2, f2] = h[h.length - 1];
    const a = (rec.n || 0) * u1 + (rec.f || 0) * (f1 || u1), b = (rec.n || 0) * u2 + (rec.f || 0) * (f2 || u2);
    return { d: b - a, pct: a ? (b - a) / a : 0, unit: rec.f && !rec.n ? (f2 || u2) - (f1 || u1) : u2 - u1, unitPct: (rec.f && !rec.n ? (f1 || u1) : u1) ? ((rec.f && !rec.n ? (f2 || u2) : u2) - (rec.f && !rec.n ? (f1 || u1) : u1)) / (rec.f && !rec.n ? (f1 || u1) : u1) : 0 };
  }
  const signed = (v, digits = 2) => `${v >= 0 ? '+' : '−'}$${Math.abs(v).toFixed(digits)}`;
  const pctTxt = p => `${p >= 0 ? '+' : '−'}${Math.abs(p * 100).toFixed(Math.abs(p) < 0.1 ? 1 : 0)}%`;
  function spark(h, foilOnly) {
    if (!h || h.length < 2) return '<span class="spark none">—</span>';
    const v = h.slice(-30).map(x => foilOnly ? (x[2] || x[1]) : x[1]);
    const lo = Math.min(...v), hi = Math.max(...v), w = 90, ht = 26;
    const pts = v.map((y, i) => `${(i / (v.length - 1) * w).toFixed(1)},${(hi === lo ? ht / 2 : ht - (y - lo) / (hi - lo) * ht).toFixed(1)}`).join(' ');
    const up = v[v.length - 1] >= v[0];
    return `<svg class="spark ${up ? 'up' : 'down'}" viewBox="-1 -1 ${w + 2} ${ht + 2}" aria-hidden="true"><polyline points="${pts}"/></svg>`;
  }

  // aggiornamento giornaliero dei prezzi di tutta la collezione
  async function bsRefresh(onProgress) {
    const day = today();
    const meta = (await Store.get('meta', 'borsa')) || {};
    const ids = [...S.coll.entries()].filter(([, r]) => (r.n || 0) + (r.f || 0) > 0).map(([id]) => id);
    if (meta.day === day || !ids.length) return false;
    const prices = await Api.freshPrices(ids, onProgress);
    const changed = [];
    for (const id of ids) {
      const r = bsInit(S.coll.get(id)), p = prices.get(id);
      if (!p) continue;
      if (!r.h.length) r.h.push([meta.day || day, r.usd || 0, r.usdFoil || 0]); // primo punto: il prezzo registrato finora
      r.usd = p.usd; r.usdFoil = p.usdFoil;
      if (r.h[r.h.length - 1][0] === day) r.h[r.h.length - 1] = [day, p.usd, p.usdFoil]; else r.h.push([day, p.usd, p.usdFoil]);
      if (r.h.length > BS_HIST) r.h = r.h.slice(-BS_HIST);
      changed.push([id, r]);
    }
    await Store.putMany('collection', changed);
    await Store.put('meta', 'borsa', { day, prev: meta.day || null });
    return true;
  }

  async function renderBorsa() {
    const meta = (await Store.get('meta', 'borsa')) || {};
    if (meta.day !== today() && S.coll.size) {
      view().innerHTML = `<div class="page narrow"><div class="loading" id="bsLoad">Aggiorno i prezzi di oggi da Scryfall…</div></div>`;
      try { await bsRefresh((a, b) => { const l = $('#bsLoad'); if (l) l.textContent = `Aggiorno i prezzi di oggi da Scryfall… ${a} di ${b} carte`; }); }
      catch (e) { toast('Scryfall non risponde: mostro i prezzi dell\'ultimo aggiornamento'); }
      if (S.tab !== 'borsa') return;
    }
    const rows = [...S.coll.entries()].map(([id, r]) => [id, bsInit(r)]).filter(([, r]) => (r.n || 0) + (r.f || 0) > 0 && (r.usd || r.usdFoil));
    if (!rows.length) {
      view().innerHTML = `<div class="page narrow"><h2>Borsa</h2><p class="lead">La tua collezione è vuota. Apri qualche bustina: qui vedrai quanto valgono le tue carte giorno per giorno e potrai venderle quando il prezzo sale.</p><button class="btn gold big" id="bsPacks">Vai alle bustine</button></div>`;
      $('#bsPacks').onclick = () => go('bustine');
      return;
    }
    const now = rows.reduce((a, [, r]) => a + bsNow(r), 0), cost = rows.reduce((a, [, r]) => a + bsCost(r), 0);
    const days = rows.map(([, r]) => bsDay(r)).filter(Boolean);
    const dayD = days.reduce((a, x) => a + x.d, 0), dayBase = now - dayD;
    const dupVal = rows.reduce((a, [, r]) => a + dupes(r).value, 0);
    const movers = rows.map(([id, r]) => ({ id, r, m: bsDay(r) })).filter(x => x.m && Math.abs(x.m.unit) >= 0.01 && (x.r.usd || 0) >= 0.25);
    const up = movers.filter(x => x.m.unitPct > 0).sort((a, b) => b.m.unitPct - a.m.unitPct).slice(0, 5);
    const down = movers.filter(x => x.m.unitPct < 0).sort((a, b) => a.m.unitPct - b.m.unitPct).slice(0, 5);
    const sort = S.bsSort || 'value', onlyDup = !!S.bsDup;
    const list = rows.filter(([, r]) => !onlyDup || dupes(r).value).map(([id, r]) => ({ id, r, now: bsNow(r), gain: bsNow(r) - bsCost(r), gainPct: bsCost(r) ? (bsNow(r) - bsCost(r)) / bsCost(r) : 0, m: bsDay(r) }));
    list.sort((a, b) => sort === 'gain' ? b.gain - a.gain : sort === 'loss' ? a.gain - b.gain : sort === 'day' ? ((b.m ? b.m.unitPct : 0) - (a.m ? a.m.unitPct : 0)) : sort === 'name' ? a.r.name.localeCompare(b.r.name) : b.now - a.now);
    const mover = x => `<button class="bs-mv" data-id="${x.id}">${cardImg(x.r.crop, '', x.r.name)}<span><b>${esc(x.r.name)}</b><i>${usd(x.r.f && !x.r.n ? (x.r.usdFoil || x.r.usd) : x.r.usd)}</i></span><em class="${x.m.unitPct >= 0 ? 'pos' : 'neg'}">${pctTxt(x.m.unitPct)}</em></button>`;
    view().innerHTML = `
      <div class="page bs">
        <div class="row between wrap"><h2>Borsa</h2><span class="muted">Prezzi di mercato TCGplayer aggiornati ${meta.day === today() || (await Store.get('meta', 'borsa') || {}).day === today() ? 'oggi' : 'all\'ultimo controllo'}. Vendere rende il ${SELL_RATE * 100}% del prezzo di oggi.</span></div>
        <div class="bs-stats">
          <div><span>Valore della collezione</span><b>${usd(now)}</b><i class="${dayD >= 0 ? 'pos' : 'neg'}">${days.length ? `${signed(dayD)} (${pctTxt(dayBase ? dayD / dayBase : 0)}) dall'ultimo aggiornamento` : 'I movimenti compaiono dal secondo giorno'}</i></div>
          <div><span>Rispetto a quando le hai trovate</span><b class="${now - cost >= 0 ? 'pos' : 'neg'}">${signed(now - cost)}</b><i>${cost ? pctTxt((now - cost) / cost) : ''} su un valore d'ingresso di ${usd(cost)}</i></div>
          <div><span>Doppioni vendibili oggi</span><b>${coin(dupVal)}</b><i>si tiene sempre una copia di ogni carta</i></div>
        </div>
        ${movers.length ? `<div class="bs-movers">
          <div><h4>In salita</h4>${up.map(mover).join('') || '<p class="muted">Nessuna carta in salita.</p>'}</div>
          <div><h4>In discesa</h4>${down.map(mover).join('') || '<p class="muted">Nessuna carta in discesa.</p>'}</div>
        </div>` : `<p class="freebar dim">I prezzi si aggiornano una volta al giorno. Da domani qui vedrai le carte della tua collezione che salgono e scendono di più.</p>`}
        <div class="row between wrap bs-tools">
          <h3>Le tue carte</h3>
          <div class="row wrap">
            <label class="check"><input type="checkbox" id="bsDup" ${onlyDup ? 'checked' : ''}> Solo con doppioni</label>
            <select id="bsSort">
              <option value="value" ${sort === 'value' ? 'selected' : ''}>Valore più alto</option>
              <option value="gain" ${sort === 'gain' ? 'selected' : ''}>Guadagno maggiore</option>
              <option value="loss" ${sort === 'loss' ? 'selected' : ''}>Perdita maggiore</option>
              <option value="day" ${sort === 'day' ? 'selected' : ''}>Movimento di oggi</option>
              <option value="name" ${sort === 'name' ? 'selected' : ''}>Nome</option>
            </select>
          </div>
        </div>
        <div class="bs-list">
          <div class="bs-row bs-th"><span></span><span>Carta</span><span>Copie</span><span>Prezzo</span><span>Oggi</span><span>Andamento</span><span>Da quando l'hai</span><span></span></div>
          ${list.slice(0, S.bsMore ? 2000 : 60).map(x => {
            const r = x.r, d = dupes(r);
            return `<div class="bs-row">
              ${cardImg(r.crop, '', r.name)}
              <div class="bs-name"><b>${esc(r.name)}</b><span class="muted">${esc(r.setName || '')}</span></div>
              <div>${r.n ? r.n : ''}${r.n && r.f ? ' + ' : ''}${r.f ? `${r.f} foil` : ''}</div>
              <div><b>${usd(r.n ? r.usd : (r.usdFoil || r.usd))}</b>${r.n && r.f && r.usdFoil ? `<span class="muted">foil ${usd(r.usdFoil)}</span>` : ''}</div>
              <div class="${x.m ? (x.m.unitPct >= 0 ? 'pos' : 'neg') : 'muted'}">${x.m && x.m.unit ? pctTxt(x.m.unitPct) : '—'}</div>
              <div>${spark(r.h, r.f && !r.n)}</div>
              <div class="${x.gain >= 0 ? 'pos' : 'neg'}">${bsCost(r) ? `${signed(x.gain)}<span class="muted">${pctTxt(x.gainPct)}</span>` : '—'}</div>
              <div><button class="btn small" data-sell="${x.id}" ${d.value ? '' : 'title="Vendi l\'ultima copia"'}>Vendi</button></div>
            </div>`;
          }).join('')}
        </div>
        ${list.length > 60 && !S.bsMore ? `<div class="row center"><button class="btn ghost" id="bsMore">Mostra tutte le ${fmt(list.length)} carte</button></div>` : ''}
      </div>`;
    $('#bsSort').onchange = e => { S.bsSort = e.target.value; renderBorsa(); };
    $('#bsDup').onchange = e => { S.bsDup = e.target.checked; renderBorsa(); };
    if ($('#bsMore')) $('#bsMore').onclick = () => { S.bsMore = true; renderBorsa(); };
    view().querySelectorAll('[data-sell], .bs-mv').forEach(b => b.onclick = () => bsSell(b.dataset.sell || b.dataset.id));
  }

  function bsSell(id) {
    const r = bsInit(S.coll.get(id)); if (!r) return;
    const d = dupes(r);
    const avgN = r.n ? r.cost / r.n : 0, avgF = r.f ? r.costF / r.f : 0;
    const line = (label, have, price, avg, foil) => have ? `<div class="bs-sellrow"><div><b>${label}</b><span class="muted">${have} ${have === 1 ? 'copia' : 'copie'} · oggi ${usd(price)} · quando l'hai trovata ${usd(avg)}${have > 1 ? ' in media' : ''}</span></div>
      <button class="btn ${foil ? '' : 'gold'}" data-k="${foil ? 'f' : 'n'}">Vendi 1 ${coin(sellValue(r, foil))}</button></div>` : '';
    modal(`<div class="cardzoom">${cardImg(r.normal, 'big', r.name)}<div><h3>${esc(r.name)}</h3>
      <p class="muted">${esc(r.setName || '')} · ${esc(rarityLabel(r))}</p>
      <div class="bs-hist">${spark(r.h, r.f && !r.n)}<span class="muted">${(r.h || []).length > 1 ? `ultimi ${Math.min(30, r.h.length)} aggiornamenti` : 'lo storico parte da oggi'}</span></div>
      ${line('Normale', r.n, r.usd, avgN, false)}${line('Foil', r.f, r.usdFoil || r.usd, avgF, true)}
      ${d.value ? `<button class="btn" id="bsDupAll">Vendi tutti i doppioni ${coin(d.value)}</button>` : '<p class="muted small">Non hai doppioni: vendendo l\'ultima copia la carta esce dal Cardex.</p>'}
      <button class="btn ghost" data-close>Chiudi</button></div></div>`);
    const done = async (gain) => {
      S.wallet.coins += gain; S.wallet.sold += gain; mEvent('sell', { coins: gain });
      await Promise.all([Store.put('collection', id, r), saveWallet()]);
      toast(`+${fmt(gain)} monete`); closeModal(); renderBorsa();
    };
    $('#modal').querySelectorAll('[data-k]').forEach(b => b.onclick = async () => {
      const foil = b.dataset.k === 'f', last = (r.n || 0) + (r.f || 0) === 1;
      if (last && !(await confirmBox('Vendere l\'ultima copia?', `${r.name} uscirà dal tuo Cardex.`, 'Vendi'))) return;
      const gain = sellValue(r, foil); bsRemove(r, foil, 1); done(gain);
    });
    if ($('#bsDupAll')) $('#bsDupAll').onclick = () => { bsRemove(r, false, d.sellN); bsRemove(r, true, d.sellF); done(d.value); };
  }


  /* =====================================================================
     OGGI: missioni del giorno, serie di accessi, set in evidenza
     ===================================================================== */
  const M_REWARD = { facile: 25, media: 50, difficile: 100 };
  const M_VER = 2; // aumentare quando cambiano le missioni
  const STREAK = [10, 15, 20, 30, 40, 60]; // giorni 1–6; dal 7° in poi: 100 monete + 1 bustina misteriosa al giorno
  const FEAT_OFF = 0.25, FEAT_DAYS = 7, FEAT_REWARD = 75;
  const COLOR_NAME = { W: 'bianca', U: 'blu', B: 'nera', R: 'rossa', G: 'verde' };

  // set in evidenza: solo un'espansione uscita davvero negli ultimi 7 giorni (nessuno se non ce ne sono)
  function featuredSet() {
    const sets = S.sets || [];
    const t = new Date(today()).getTime();
    return sets.filter(x => x.openable && ['expansion', 'core', 'masters', 'draft_innovation'].includes(x.type) && x.date && t - new Date(x.date).getTime() >= 0 && t - new Date(x.date).getTime() < FEAT_DAYS * 864e5)
      .sort((a, b) => b.date.localeCompare(a.date))[0] || null;
  }
  // bustine gratis (🎁): solo espansioni uscite negli ultimi 12 mesi, esclusi i Mystery Booster
  const FREE_NO = ['mb1', 'mb2', 'cmb1', 'cmb2', 'fmb1', 'plst'];
  function freeOk(set) {
    if (!set || !set.openable || !set.date || FREE_NO.includes(set.code) || /mystery booster/i.test(set.name)) return false;
    const d = new Date(today() + 'T12:00:00'); d.setFullYear(d.getFullYear() - 1);
    const from = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return set.date > from && set.date <= today();
  }
  const isFeatured = set => { const f = featuredSet(); return !!(f && set && f.code === set.code); };
  const packPrice = (set, ty) => isFeatured(set) ? Math.max(1, Math.round(ty.price * (1 - FEAT_OFF))) : ty.price;

  // generatore pseudo-casuale con seme = data: le missioni del giorno sono sempre le stesse
  function seeded(str) { let h = 2166136261; for (const ch of str) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; }; }

  function makeMissions(day) {
    const rnd = seeded('mb-' + day), pick = a => a[Math.floor(rnd() * a.length)];
    const pool = {
      facile: [
        () => ({ id: 'packs', text: 'Apri 2 bustine', goal: 2 }),
        () => ({ id: 'price', text: 'Gioca un round di Indovina il prezzo', goal: 1 }),
        () => ({ id: 'quizRight', text: 'Rispondi giusto a 5 domande del quiz', goal: 5 })
      ],
      media: [
        () => ({ id: 'mythic', text: 'Trova una mitica', goal: 1 }),
        () => ({ id: 'value', text: 'Trova una carta che valga almeno $10', goal: 1 }),
        () => ({ id: 'quiz8', text: 'Fai almeno 8 risposte giuste in un quiz', goal: 1 }),
        () => ({ id: 'ach', text: 'Sblocca un traguardo del Cardex', goal: 1 }),
        () => ({ id: 'tour', text: 'Completa un torneo', goal: 1 })
      ],
      difficile: [
        () => { const y = pick([2000, 2005, 2010, 2015]); return { id: 'oldPack', text: `Apri una bustina di un set uscito prima del ${y}`, goal: 1, y }; },
        () => { const t = pick(['collector', 'set', 'draft', 'play']); return { id: 'typePack', text: `Apri una ${Api.typeLabel(t)}`, goal: 1, t }; },
        () => { const c = pick('WUBRG'.split('')); return { id: 'colorRare', text: `Trova una carta ${COLOR_NAME[c]} rara o mitica`, goal: 1, c }; },
        () => ({ id: 'foil', text: 'Trova una carta foil', goal: 1 }),
        () => ({ id: 'priceCoins', text: 'Guadagna almeno 25 monete in un round di Indovina il prezzo', goal: 1 }),
        () => ({ id: 'sell', text: 'Vendi carte per almeno 50 monete', goal: 50 })
      ]
    };
    const out = Object.entries(pool).map(([tier, list]) => ({ ...pick(list)(), tier, reward: M_REWARD[tier], prog: 0, done: false }));
    const f = featuredSet();
    if (f) out.push({ id: 'featPacks', text: `Apri 3 bustine di ${f.name}`, goal: 3, set: f.code, tier: 'evidenza', reward: FEAT_REWARD, prog: 0, done: false });
    return out;
  }

  async function dayStart() {
    await ensureSets().catch(() => {});
    const t = today();
    const o = S.today || (await Store.get('meta', 'oggi')) || {};
    S.today = o;
    let streakNews = null;
    if (o.day !== t) {
      // serie di accessi: giorno successivo all'ultimo accesso → +1, altrimenti riparte da 1
      const d = new Date(t + 'T12:00:00'); d.setDate(d.getDate() - 1);
      const y = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const st = o.streak || { last: null, count: 0 };
      st.count = st.last === y ? st.count + 1 : 1; st.last = t;
      const coins = st.count <= 6 ? STREAK[st.count - 1] : 100, myst = st.count >= 7 ? 1 : 0;
      S.wallet.coins += coins; S.wallet.earned += coins; S.wallet.mystery = (S.wallet.mystery || 0) + myst;
      o.streak = st;
      streakNews = { count: st.count, coins, myst };
      o.day = t; o.missions = makeMissions(t); o.allBonus = false; o.mv = M_VER;
      await Promise.all([Store.put('meta', 'oggi', o), saveWallet()]);
    } else if (o.mv !== M_VER) { // missioni cambiate: rigenera quelle di oggi tenendo le già completate
      const old = o.missions || [];
      o.missions = makeMissions(t).map(m => old.find(x => x.id === m.id && x.done) ? { ...m, prog: m.goal, done: true } : m);
      o.mv = M_VER; await Store.put('meta', 'oggi', o);
    }
    setCoins();
    if (streakNews && S.tab === 'bustine') render(); // mostra subito la bustina misteriosa e il set in evidenza
    if (streakNews) showToday(streakNews);
  }

  function streakHtml(count) {
    const cur = Math.min(count, 7);
    return `<div class="streak">${[1, 2, 3, 4, 5, 6, 7].map(d => `<div class="sd ${d < cur ? 'past' : d === cur ? 'now' : ''}"><span>${d === 7 ? 'Dal 7° giorno' : `Giorno ${d}`}</span><b>${d <= 6 ? STREAK[d - 1] : 100}</b>${d === 7 ? '<i>+ 1 bustina misteriosa ogni giorno</i>' : ''}</div>`).join('')}</div>`;
  }

  function showToday(news) {
    const o = S.today || {}, ms = o.missions || [], f = featuredSet();
    const count = (o.streak && o.streak.count) || 0;
    modal(`<div class="row between"><h3>${news ? `Serie di accessi: giorno ${news.count}` : 'Oggi'}</h3><button class="btn ghost" data-close>✕</button></div>
      <p class="today-reset">⏳ Nuove missioni tra ${tLeft()}</p>
      ${news ? `<p class="today-lead">Bentornato! ${coin(news.coins)}${news.myst ? ' e una bustina misteriosa' : ''} per ${news.count === 1 ? 'il primo giorno della serie' : `${news.count} giorni di fila`}.</p>` : `<p class="muted">Serie di accessi: ${count} ${count === 1 ? 'giorno' : 'giorni'} di fila. Se salti un giorno riparte da capo.</p>`}
      ${streakHtml(count)}
      ${(() => { const n = count + 1; return `<p class="today-next">Domani: <b>giorno ${n}</b> · ${coin(n <= 6 ? STREAK[n - 1] : 100)}${n >= 7 ? ' e una bustina misteriosa' : ''}. Basta aprire il gioco; se salti un giorno la serie riparte da 1.</p>`; })()}
      <h4>Missioni del giorno</h4>
      <div class="missions">${ms.map(m => `<div class="mission ${m.done ? 'done' : ''}"><span class="m-tier">${m.tier}</span><div><b>${esc(m.text)}</b><div class="bar thin"><i style="width:${Math.min(100, m.prog / m.goal * 100)}%"></i></div></div><span class="m-prog">${m.done ? '✔' : `${Math.min(m.prog, m.goal)} / ${m.goal}`}</span><em>${coin(m.reward)}</em></div>`).join('')}</div>
      <p class="muted small">${o.allBonus ? 'Missioni completate: bustina gratis già ricevuta.' : 'Completa le tre missioni del giorno per una bustina gratis in più.'} Si rinnovano a mezzanotte.</p>
      ${f ? `<div class="feat-box"><img class="seticon" src="${esc(f.icon)}" alt=""><div><b>${esc(f.name)}</b><span class="muted">Uscito il ${new Date(f.date).toLocaleDateString('it-CH')}: bustine scontate del ${FEAT_OFF * 100}% per una settimana.</span></div><button class="btn gold" id="featGo">Apri le sue bustine</button></div>` : ''}`);
    if ($('#featGo')) $('#featGo').onclick = () => { closeModal(); go('bustine'); openSetPanel(f); };
  }

  // avanzamento delle missioni a ogni evento del gioco
  async function mEvent(type, d) {
    if (demo() || !S.today || !S.today.missions || S.today.day !== today()) return;
    const o = S.today, done = [];
    for (const m of o.missions) {
      if (m.done) continue;
      let add = 0;
      if (type === 'pack') {
        const items = d.items || [];
        if (m.id === 'packs') add = 1;
        if (m.id === 'oldPack' && d.set.date < String(m.y)) add = 1;
        if (m.id === 'typePack' && d.typeName.startsWith(m.t)) add = 1;
        if (m.id === 'featPacks' && d.set.code === m.set) add = 1;
        if (m.id === 'colorRare' && items.some(x => /rare|mythic/.test(x.card.rarity) && (x.card.colors || []).length === 1 && x.card.colors[0] === m.c)) add = 1;
        if (m.id === 'foil' && items.some(x => x.foil && !/Token/.test(x.card.type || ''))) add = 1;
        if (m.id === 'mythic' && items.some(x => x.card.rarity === 'mythic')) add = 1;
        if (m.id === 'value' && items.some(x => Api.cardPrice(x.card, x.foil) >= 10)) add = 1;
      }
      if (type === 'price' && m.id === 'price') add = 1;
      if (type === 'price' && m.id === 'priceCoins' && d.coins >= 25) add = 1;
      if (type === 'quiz' && m.id === 'quizRight') add = d.right;
      if (type === 'quiz' && m.id === 'quiz8' && d.right >= 8) add = 1;
      if (type === 'sell' && m.id === 'sell') add = d.coins;
      if (type === 'ach' && m.id === 'ach') add = 1;
      if (type === 'tour' && m.id === 'tour') add = 1;
      if (!add) continue;
      m.prog = Math.min(m.goal, m.prog + add);
      if (m.prog >= m.goal) { m.done = true; done.push(m); S.wallet.coins += m.reward; S.wallet.earned += m.reward; }
    }
    const main = o.missions.filter(m => m.tier !== 'evidenza');
    let bonus = false;
    if (!o.allBonus && main.length && main.every(m => m.done)) { o.allBonus = true; S.wallet.free = (S.wallet.free || 0) + 1; bonus = true; }
    await Promise.all([Store.put('meta', 'oggi', o), saveWallet()]);
    done.forEach((m, i) => setTimeout(() => toast(`Missione completata: ${m.text} · +${m.reward} monete`), i * 2600));
    if (bonus) setTimeout(() => toast('Tutte le missioni del giorno completate: una bustina gratis in più!'), done.length * 2600);
  }

  /* =====================================================================
     TRAGUARDI DEL COLLEZIONISTA
     Percentuale del set, cicli, leggende di un colore, prime volte.
     Ogni traguardo si ottiene una volta sola (chiave in meta 'traguardi').
     ===================================================================== */
  // [percentuale, monete, bustine misteriose, Collector misteriose]; al 100% le 2 normali diventano Collector con probabilità 1/3 ciascuna (5 in tutto, almeno 3 Collector)
  const ACH_PCT = [[25, 100, 1, 0], [50, 250, 3, 0], [75, 700, 0, 3], [100, 2000, 2, 3]];
  const ACH_PCT_UP = { 25: [1, 0], 50: [3, 0], 75: [0, 3], 100: [0, 3] }; // bustine in più per chi aveva già il traguardo (premi del 4.12.2026)
  const mystTxt = (n, c) => [n ? `${n} ${n === 1 ? 'bustina misteriosa' : 'bustine misteriose'}` : '', c ? `${c} ${c === 1 ? 'Collector misteriosa' : 'Collector misteriose'}` : ''].filter(Boolean).join(' + ');
  const ACH_CYCLE = { common: 20, uncommon: 40, rare: 100, mythic: 200 };
  const ACH_FIRST = { mythic: [10, 'Prima mitica'], foilMythic: [30, 'Prima mitica foil'], foilToken: [15, 'Primo token foil'] };
  const COLOR_IT = { W: 'bianche', U: 'blu', B: 'nere', R: 'rosse', G: 'verdi' };
  const RAR_IT = { common: 'comuni', uncommon: 'non comuni', rare: 'rare', mythic: 'mitiche' };

  async function achLoad() {
    if (!S.ach) S.ach = (await Store.get('meta', 'traguardi')) || { done: {} };
    return S.ach;
  }
  const reEsc = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // testo "neutro": nome della carta, colori, simboli di mana e tipi di terra base sostituiti,
  // così le carte di un ciclo (stesso effetto in cinque colori) hanno lo stesso testo
  function achNorm(c) {
    let t = c.text || '';
    for (const part of c.name.split(' // ')) t = t.replace(new RegExp(reEsc(part), 'g'), '~');
    return t.replace(/\{[WUBRG]\}/g, '{M}').replace(/\b(white|blue|black|red|green)\b/gi, 'COLOR')
      .replace(/\b(Plains|Island|Swamp|Mountain|Forest)\b/g, 'LAND').replace(/\s+/g, ' ').trim();
  }
  const ownedNames = code => new Set([...S.coll.values()].filter(r => r.set === code && (r.n || 0) + (r.f || 0) > 0).map(r => r.name));

  // cicli e collezioni a tema di un set, calcolati dalle carte che escono nelle bustine
  function achGroups(code, cards) {
    const byName = new Map();
    for (const c of cards) if (!byName.has(c.name)) byName.set(c.name, c);
    const uniq = [...byName.values()];
    const groups = [];
    const buckets = new Map();
    for (const c of uniq) {
      const t = achNorm(c);
      if (t.length < 20 || !ACH_CYCLE[c.rarity]) continue; // le creature senza testo non formano cicli
      const k = `${c.rarity}|${(c.type || '').split('—')[0].trim()}|${t}`;
      (buckets.get(k) || buckets.set(k, []).get(k)).push(c);
    }
    for (const [k, list] of buckets) {
      const ids = list.map(c => (c.ci || []).join(''));
      if (list.length < 5 || list.length > 10 || new Set(ids).size !== list.length || ids.some(x => !x) || new Set(ids.map(x => x.length)).size !== 1) continue;
      const rar = list[0].rarity, type = (list[0].type || '').split('—')[0].trim();
      const what = /Land/.test(type) ? `terre ${RAR_IT[rar]}` : /Creature/.test(type) ? `creature ${RAR_IT[rar]}` : `${RAR_IT[rar]} (${type})`;
      groups.push({ key: `cyc:${code}:${list.map(c => c.name).sort().join('|')}`, label: `Ciclo di ${list.length} ${what}`, names: list.map(c => c.name), coins: ACH_CYCLE[rar] });
    }
    for (const col of 'WUBRG') {
      const legends = uniq.filter(c => /Legendary/.test(c.type || '') && /Creature/.test(c.type || '') && (c.colors || []).length === 1 && c.colors[0] === col);
      if (legends.length >= 3) groups.push({ key: `leg:${code}:${col}`, label: `Tutte le leggende ${COLOR_IT[col]}`, names: legends.map(c => c.name), coins: 50 + 10 * legends.length });
    }
    return groups;
  }

  // controlla i traguardi dei set indicati e accredita quelli nuovi; restituisce l'elenco dei nuovi
  async function achRun(codes) {
    await achLoad();
    const sets = await ensureSets();
    const parentOf = code => { const st = sets.find(x => x.code === code); return st && st.parent && st.type === 'token' ? st.parent : code; };
    const done = S.ach.done, fresh = [];
    const give = (key, label, coins, mystery = 0, set = '', mysteryC = 0) => { if (done[key]) return; done[key] = { at: Date.now(), coins, mystery, mysteryC, label, set }; fresh.push({ key, label, coins, mystery, mysteryC, set }); };
    for (const code of [...new Set(codes.map(parentOf))]) {
      const st = sets.find(x => x.code === code);
      if (!st || !st.openable) continue;
      const recs = [...S.coll.values()].filter(r => (r.n || 0) + (r.f || 0) > 0);
      const mine = recs.filter(r => r.set === code);
      const tokenSets = sets.filter(x => x.parent === code && x.type === 'token').map(x => x.code);
      // prime volte
      if (mine.some(r => r.rarity === 'mythic')) give(`first:${code}:mythic`, ACH_FIRST.mythic[1], ACH_FIRST.mythic[0], 0, st.name);
      if (mine.some(r => r.rarity === 'mythic' && r.f > 0)) give(`first:${code}:foilMythic`, ACH_FIRST.foilMythic[1], ACH_FIRST.foilMythic[0], 0, st.name);
      if (recs.some(r => tokenSets.includes(r.set) && r.f > 0)) give(`first:${code}:foilToken`, ACH_FIRST.foilToken[1], ACH_FIRST.foilToken[0], 0, st.name);
      // percentuale del set (stessa base del Cardex: carte che escono nelle bustine)
      let cards;
      try { cards = await Api.getSetCards(code); } catch (e) { continue; }
      const pullable = cards.filter(c => c.booster);
      const base = pullable.length >= 20 ? pullable : cards;
      const ownedIds = new Set([...S.coll.entries()].filter(([, r]) => r.set === code && (r.n || 0) + (r.f || 0) > 0).map(([id]) => id));
      const pct = base.filter(c => ownedIds.has(c.id)).length / base.length * 100;
      for (const [p, coins, my, myC] of ACH_PCT) if (pct >= p && !done[`pct:${code}:${p}`]) {
        let n = my, c = myC;
        if (p === 100) for (let i = 0; i < my; i++) if (Math.random() < 1 / 3) { n--; c++; }
        give(`pct:${code}:${p}`, `${p}% del set`, coins, n, st.name, c);
      }
      // cicli e leggende
      const names = ownedNames(code);
      for (const g of achGroups(code, base)) if (g.names.every(n => names.has(n))) give(g.key, g.label, g.coins, 0, st.name);
    }
    if (fresh.length) {
      const coins = fresh.reduce((a, x) => a + x.coins, 0), my = fresh.reduce((a, x) => a + x.mystery, 0), myC = fresh.reduce((a, x) => a + (x.mysteryC || 0), 0);
      S.wallet.coins += coins; S.wallet.earned += coins; S.wallet.mystery = (S.wallet.mystery || 0) + my; S.wallet.mysteryC = (S.wallet.mysteryC || 0) + myC;
      await Promise.all([Store.put('meta', 'traguardi', S.ach), saveWallet()]);
      if (S.ach.scanned) mEvent('ach', { n: fresh.length }); // la scansione iniziale non conta per le missioni
    }
    return fresh;
  }

  const achListHtml = list => `<div class="ach-list">${list.map(a => `<div class="ach ${a.key.split(':')[0]}"><span class="ach-ico">${a.key.startsWith('pct:100') ? '♛' : a.key.startsWith('pct') ? '◆' : a.key.startsWith('first') ? '✦' : '❖'}</span>
    <div><b>${esc(a.label)}</b><span class="muted">${esc(a.set || '')}</span></div><em>+${coin(a.coins)}${a.mystery || a.mysteryC ? ` · ${mystTxt(a.mystery, a.mysteryC)}` : ''}</em></div>`).join('')}</div>`;

  // nel riepilogo della bustina: riquadro con i traguardi appena sbloccati
  function achAttach() {
    const pend = S.achPending;
    if (!pend) return;
    pend.then(list => {
      if (!list.length || !S.opening || S.opening.phase !== 'done') return;
      const page = $('#view .page');
      if (!page || page.querySelector('.ach-box')) return;
      page.insertAdjacentHTML('afterbegin', `<div class="ach-box"><h3>Traguardi sbloccati</h3>${achListHtml(list)}</div>`);
      sfx(list.some(a => a.key.startsWith('pct:100')) ? 'legend' : 'rare');
    }).catch(() => {});
  }

  // primo avvio: premi per la collezione già esistente, mostrati tutti insieme
  // premi nuovi per i traguardi di percentuale già raggiunti prima del 4.12.2026 (una volta sola)
  async function achUpgrade() {
    if (S.ach.v2) return;
    S.ach.v2 = true;
    let n = 0, c = 0;
    if (S.ach.scanned && !demo()) for (const k of Object.keys(S.ach.done)) {
      const m = /^pct:[^:]+:(\d+)$/.exec(k); if (!m || !ACH_PCT_UP[m[1]]) continue;
      n += ACH_PCT_UP[m[1]][0]; c += ACH_PCT_UP[m[1]][1];
    }
    if (n || c) { S.wallet.mystery = (S.wallet.mystery || 0) + n; S.wallet.mysteryC = (S.wallet.mysteryC || 0) + c; await saveWallet(); setCoins(); if (S.tab === 'bustine') render(); }
    await Store.put('meta', 'traguardi', S.ach);
    if (n || c) modal(`<h3>Premi dei traguardi aggiornati</h3><p>Ora i traguardi di completamento dei set danno anche bustine misteriose. Per quelli che avevi già raggiunto ricevi ${mystTxt(n, c)}.</p><div class="row end"><button class="btn gold" data-close>Bene!</button></div>`);
  }

  async function achInitialScan() {
    await achLoad();
    await achUpgrade();
    if (S.ach.scanned) return;
    const codes = [...new Set([...S.coll.values()].filter(r => (r.n || 0) + (r.f || 0) > 0).map(r => r.set))];
    let list = [];
    try { list = await achRun(codes); } catch (e) { return; }
    S.ach.scanned = Date.now();
    await Store.put('meta', 'traguardi', S.ach);
    if (list.length) {
      const coins = list.reduce((a, x) => a + x.coins, 0);
      modal(`<h3>Traguardi della tua collezione</h3><p>Hai già raggiunto ${list.length} ${list.length === 1 ? 'traguardo' : 'traguardi'} con le carte che possiedi: ${coin(coins)} accreditate.</p>${achListHtml(list)}<div class="row end"><button class="btn gold" data-close>Bene!</button></div>`);
    }
  }

  /* =====================================================================
     CARDEX
     ===================================================================== */
  const sellValue = (rec, foil) => Math.max(1, Math.round((foil ? (rec.usdFoil || rec.usd) : (rec.usd || rec.usdFoil)) * Api.COIN_PER_USD * SELL_RATE));
  function dupes(rec) {
    // si tiene sempre una copia (la foil, se c'è)
    const sellN = rec.f > 0 ? rec.n : Math.max(0, rec.n - 1);
    const sellF = rec.f > 0 ? rec.f - 1 : 0;
    return { sellN, sellF, value: sellN * sellValue(rec, false) + sellF * sellValue(rec, true) };
  }

  async function renderCardex() {
    if (S.cardexSet) return renderCardexSet(S.cardexSet);
    if (!S.sets) {
      view().innerHTML = '<div class="page"><div class="loading">Carico le espansioni…</div></div>';
      try { await ensureSets(); } catch (e) { view().innerHTML = `<div class="page panel">Errore: ${esc(e.message)}</div>`; return; }
      if (S.tab !== 'cardex') return;
    }
    const totals = (await Store.get('meta', 'cardexTotals')) || {};
    await achLoad();
    const ownedBySet = {};
    let totalCopies = 0, uniq = 0, dupeValue = 0;
    for (const [id, r] of S.coll) {
      (ownedBySet[r.set] = ownedBySet[r.set] || new Set()).add(id);
      totalCopies += r.n + r.f; uniq++; dupeValue += dupes(r).value;
    }
    const list = S.sets.filter(s => ownedBySet[s.code] || (S.cardexAll && s.openable))
      .sort((a, b) => (ownedBySet[b.code] ? 1 : 0) - (ownedBySet[a.code] ? 1 : 0) || b.date.localeCompare(a.date));
    view().innerHTML = `
      <div class="page">
        <div class="row between wrap"><h2>Cardex</h2>
          <label class="check"><input type="checkbox" id="cxAll" ${S.cardexAll ? 'checked' : ''}> Mostra anche i set non iniziati</label></div>
        <div class="stats left"><div><b>${fmt(uniq)}</b><span>carte uniche</span></div><div><b>${fmt(totalCopies)}</b><span>copie totali</span></div><div><b>${fmt(dupeValue)}</b><span>monete dai doppioni</span></div></div>
        ${list.length ? `<div class="cxlist">${list.map(s => {
          const own = ownedBySet[s.code] ? ownedBySet[s.code].size : 0;
          const tot = totals[s.code] || s.count;
          const pct = Math.min(100, own / tot * 100);
          return `<button class="cxrow" data-code="${s.code}"><img class="seticon" src="${esc(s.icon)}" alt=""><div class="cxname"><b>${esc(s.name)}${S.ach && S.ach.done[`pct:${s.code}:100`] ? ' <span class="medal" title="Set completato">♛</span>' : ''}</b><span><i>${esc(s.code.toUpperCase())}</i><i>${esc(s.date.slice(0, 4))}</i></span></div><div class="cxprog"><div class="bar thin"><i style="width:${pct}%"></i></div><span>${own} / ${tot}${totals[s.code] ? '' : '*'}</span></div></button>`;
        }).join('')}</div><p class="muted small">* totale provvisorio: si aggiorna quando apri il set.</p>` : '<div class="panel muted">La collezione è vuota: apri la tua prima bustina.</div>'}
      </div>`;
    $('#cxAll').onchange = e => { S.cardexAll = e.target.checked; renderCardex(); };
    view().querySelectorAll('.cxrow').forEach(b => b.onclick = () => { S.cardexSet = b.dataset.code; renderCardex(); });
  }

  async function renderCardexSet(code) {
    const set = (S.sets || []).find(s => s.code === code) || { code, name: code.toUpperCase(), date: '' };
    view().innerHTML = `<div class="page"><div class="loading">Carico le carte di ${esc(set.name)}…</div></div>`;
    let cards;
    try { cards = await Api.getSetCards(code); } catch (e) { view().innerHTML = `<div class="page panel">Errore: ${esc(e.message)}</div>`; return; }
    if (S.tab !== 'cardex' || S.cardexSet !== code) return;
    const pullable = cards.filter(c => c.booster);
    const base = pullable.length >= 20 ? pullable : cards;
    const totals = (await Store.get('meta', 'cardexTotals')) || {};
    if (totals[code] !== base.length) { totals[code] = base.length; await Store.put('meta', 'cardexTotals', totals); }
    const baseIds = new Set(base.map(c => c.id));
    const ownedIds = [...S.coll.keys()].filter(id => S.coll.get(id).set === code);
    const own = ownedIds.filter(id => baseIds.has(id)).length;
    const extraOwned = ownedIds.filter(id => !cards.some(c => c.id === id)).map(id => ({ id, ...S.coll.get(id) }));
    const setDupes = ownedIds.reduce((s, id) => s + dupes(S.coll.get(id)).value, 0);
    const tile = c => {
      const r = S.coll.get(c.id);
      const off = !baseIds.has(c.id);
      return `<div class="cx ${r ? 'own' : 'miss'} ${off ? 'off' : ''}" data-id="${c.id}" title="${esc(c.name)}">${cardImg(c.normal, '', c.name)}
        ${r ? `<span class="cnt">×${r.n + r.f}${r.f ? ` <i>✦${r.f}</i>` : ''}</span>` : ''}${off ? '<span class="offtag">fuori bustina</span>' : ''}</div>`;
    };
    view().innerHTML = `
      <div class="page">
        <button class="btn ghost" id="back">← Tutti i set</button>
        <div class="row between wrap"><div class="row"><img class="seticon lg" src="${esc(set.icon || '')}" alt=""><div><h2>${esc(set.name)}</h2><span class="muted">${esc(code.toUpperCase())} · ${esc(set.date)}</span></div></div>
          <div class="cxprog wide"><div class="bar ach-bar"><i style="width:${own / base.length * 100}%"></i>${ACH_PCT.map(([p]) => `<b class="tick ${own / base.length * 100 >= p ? 'on' : ''}" style="left:${p}%"></b>`).join('')}</div><span>${own} / ${base.length} (${(own / base.length * 100).toFixed(1)}%)</span></div></div>
        <div id="achSet"></div>
        <div class="row wrap">
          ${setDupes ? `<button class="btn gold" id="sellAll">Converti tutti i doppioni del set · +${coin(setDupes)}</button>` : ''}
          ${set.openable ? '<button class="btn ghost" id="buy">Compra bustine di questo set</button>' : ''}
        </div>
        <div class="cxgrid">${cards.map(tile).join('')}${extraOwned.map(r => tile({ id: r.id, name: r.name, normal: r.normal })).join('')}</div>
      </div>`;
    $('#back').onclick = () => { S.cardexSet = null; renderCardex(); };
    if ($('#buy')) $('#buy').onclick = () => { go('bustine'); openSetPanel(set); };
    if ($('#sellAll')) $('#sellAll').onclick = async () => {
      if (!(await confirmBox('Convertire i doppioni?', `Tieni una copia di ogni carta (la foil, se ce l'hai) e ricevi ${fmt(setDupes)} monete.`, 'Converti'))) return;
      const changed = [];
      for (const id of ownedIds) { const r = S.coll.get(id); const d = dupes(r); if (!d.value) continue; bsRemove(r, false, d.sellN); bsRemove(r, true, d.sellF); changed.push([id, r]); }
      S.wallet.coins += setDupes; S.wallet.sold += setDupes; mEvent('sell', { coins: setDupes });
      await Promise.all([Store.putMany('collection', changed), saveWallet()]);
      toast(`+${fmt(setDupes)} monete`);
      renderCardexSet(code);
    };
    view().querySelectorAll('.cx').forEach(el => el.onclick = () => cxCard(el.dataset.id, cards.find(c => c.id === el.dataset.id), code));
    achSetPanel(code, base);
  }

  async function achSetPanel(code, base) {
    await achLoad();
    const box = $('#achSet'); if (!box) return;
    const done = S.ach.done, names = ownedNames(code);
    const row = (key, label, have, tot, coins, extra = '') => `<div class="ach-row ${done[key] ? 'done' : ''}"><span class="ach-ico">${done[key] ? '✔' : '○'}</span><div><b>${esc(label)}</b>${extra}</div><span class="muted">${tot != null ? `${have} / ${tot}` : ''}</span><em>${coin(coins)}</em></div>`;
    const pctRows = ACH_PCT.map(([p, c, my, myC]) => row(`pct:${code}:${p}`, `${p}% del set + ${p === 100 ? '5 bustine misteriose (almeno 3 Collector)' : mystTxt(my, myC)}`, null, null, c)).join('');
    const groups = achGroups(code, base);
    const grRows = groups.map(g => { const have = g.names.filter(n => names.has(n)); const miss = g.names.filter(n => !names.has(n));
      return row(g.key, g.label, have.length, g.names.length, g.coins, miss.length && !done[g.key] ? `<span class="muted small">Mancano: ${miss.map(esc).join(', ')}</span>` : ''); }).join('');
    const firstRows = Object.entries(ACH_FIRST).map(([k, [c, l]]) => row(`first:${code}:${k}`, l, null, null, c)).join('');
    box.innerHTML = `<details class="ach-panel" ${S.achOpen ? 'open' : ''}><summary><h3>Traguardi del set</h3><span class="muted">${Object.keys(done).filter(k => k.split(':')[1] === code).length} sbloccati</span></summary>
      <div class="ach-cols"><div><h4>Completamento</h4>${pctRows}<h4>Prime volte</h4>${firstRows}</div><div><h4>Cicli e collezioni</h4>${grRows || '<p class="muted">Nessun ciclo trovato in questo set.</p>'}</div></div></details>`;
    box.querySelector('details').ontoggle = e => { S.achOpen = e.target.open; };
  }

  function cxCard(id, card, code) {
    const r = S.coll.get(id);
    const c = card || { id, ...r };
    const d = r ? dupes(r) : null;
    modal(`<div class="cardzoom">${cardImg(c.large || c.normal, 'big' + (r ? '' : ' grey'), c.name)}<div><h3>${esc(c.name)}</h3>
      <p class="muted">${esc(c.setName || '')} · #${esc(c.cn || '')} · ${esc(rarityLabel(c))}</p>
      <div class="kv"><span>Possedute</span><b>${r ? `${r.n} normali · ${r.f} foil` : 'nessuna'}</b><span>Prezzo</span><b>${usd(Api.cardPrice(c, false))}${c.usdFoil ? ` · foil ${usd(c.usdFoil)}` : ''}</b></div>
      ${d && d.value ? `<div class="row wrap">
        ${d.sellN ? `<button class="btn" id="s1">Converti 1 copia · +${coin(sellValue(r, false))}</button>` : d.sellF ? `<button class="btn" id="s1">Converti 1 foil · +${coin(sellValue(r, true))}</button>` : ''}
        <button class="btn gold" id="sAll">Converti tutti i doppioni · +${coin(d.value)}</button></div>` : '<p class="muted small">Nessun doppione da convertire.</p>'}
      <button class="btn ghost" data-close>Chiudi</button></div></div>`);
    const after = async (gain) => {
      S.wallet.coins += gain; S.wallet.sold += gain; mEvent('sell', { coins: gain });
      await Promise.all([Store.put('collection', id, r), saveWallet()]);
      toast(`+${fmt(gain)} monete`); closeModal(); renderCardexSet(code);
    };
    if ($('#s1')) $('#s1').onclick = () => { if (d.sellN) { bsRemove(r, false, 1); after(sellValue(r, false)); } else { bsRemove(r, true, 1); after(sellValue(r, true)); } };
    if ($('#sAll')) $('#sAll').onclick = () => { bsRemove(r, false, d.sellN); bsRemove(r, true, d.sellF); after(d.value); };
  }

  /* =====================================================================
     IMPOSTAZIONI
     ===================================================================== */
  function renderImpostazioni() {
    const st = S.poolStatus || {};
    view().innerHTML = `
      <div class="page narrow">
        <h2>Impostazioni</h2>
        <div class="panel">
          <h4>Torneo</h4>
          <label class="check"><input type="checkbox" id="cardView" ${S.settings.view === 'card' ? 'checked' : ''}> Mostra la carta intera invece del solo artwork</label>
          <h4 style="margin-top:14px">Bustine</h4>
          <label class="check"><input type="checkbox" id="sound" ${S.settings.sound !== false ? 'checked' : ''}> Suoni durante l'apertura</label>
          <label class="check"><input type="checkbox" id="demoMode" ${demo() ? 'checked' : ''}> Modalità demo: bustine illimitate e gratis, senza salvare nel Cardex</label>
        </div>
        <div class="panel">
          <h4>Economia</h4>
          <p class="muted">Una bustina gratis ogni ${FREE_EVERY / 3600e3} ore (massimo ${FREE_MAX} accumulate), valida per la bustina base delle espansioni uscite nell'ultimo anno, esclusi i Mystery Booster. Primo torneo completato del giorno: +${TOUR_DAILY} e una carta del torneo. Bustine: ${Api.COIN_PER_USD} monete per ogni $ di valore atteso. Doppioni: ${SELL_RATE * 100}% del prezzo di mercato.</p>
          <div class="kv"><span>Guadagnate</span><b>${fmt(S.wallet.earned)}</b><span>Spese in bustine</span><b>${fmt(S.wallet.spent)}</b><span>Da doppioni</span><b>${fmt(S.wallet.sold)}</b></div>
        </div>
        <div class="panel">
          <h4>Dati</h4>
          <p class="muted">Tutto è salvato in questo browser: esporta un backup ogni tanto.</p>
          <div class="row wrap">
            <button class="btn" id="exp">Esporta salvataggio</button>
            <label class="btn">Importa salvataggio<input type="file" id="imp" accept=".json" hidden></label>
            <button class="btn" id="clearCache">Svuota cache set</button>
            <button class="btn" id="audit">Verifica bustine di tutti i set</button>
            <button class="btn" id="genData">Genera dati bustine per il sito</button>
            <button class="btn danger" id="reset">Azzera tutto</button>
          </div>
        </div>
        <p class="muted small">Dati delle carte e immagini: Scryfall. Configurazione delle bustine: MTGJSON. Magic: The Gathering è un marchio di Wizards of the Coast; progetto non ufficiale, senza fini commerciali.</p>
      </div>`;
    const saveSet = () => Store.put('meta', 'settings', S.settings);
    $('#cardView').onchange = e => { S.settings.view = e.target.checked ? 'card' : 'art'; saveSet(); };
    $('#sound').onchange = e => { S.settings.sound = e.target.checked; saveSet(); };
    $('#demoMode').onchange = e => { S.settings.demo = e.target.checked; saveSet(); setCoins(); toast(e.target.checked ? 'Modalità demo attiva' : 'Modalità demo disattivata'); };
    $('#exp').onclick = exportSave;
    $('#audit').onclick = runAudit;
    $('#imp').onchange = e => e.target.files[0] && importSave(e.target.files[0]);
    $('#genData').onclick = genBoosterData;
    $('#clearCache').onclick = async () => {
      await Store.clear('cache'); S.sets = null; S.setInfo.clear();
      toast('Cache dei set svuotata');
    };
    $('#reset').onclick = async () => {
      if (!(await confirmBox('Azzerare tutto?', 'Elimina collezione, monete e torneo in corso. Non si può annullare.', 'Azzera'))) return;
      await Promise.all([Store.clear('elo'), Store.clear('collection'), ...['wallet', 'tour', 'history', 'cardexTotals'].map(k => Store.del('meta', k))]);
      location.reload();
    };
  }

  /* ---------------- dati statici delle bustine (per il sito online) ----------------
     Calcola dal vivo la configurazione di tutti i set apribili e scarica un unico JSON.
     tools/dati-bustine.py lo divide in data/boosters/<set>.json + index.json da pubblicare col sito. */
  async function genBoosterData() {
    const m = modal(`<h3>Genera dati bustine</h3><p class="muted">Calcola prezzi e fogli di tutte le espansioni (Scryfall + MTGJSON). Può richiedere parecchi minuti: lascia aperta la finestra.</p><p class="muted" id="gdStep">Carico le espansioni…</p><div class="bar"><i id="gdBar" style="width:0%"></i></div>`);
    const sets = (await Api.getSets()).filter(s => s.openable).sort((a, b) => b.date.localeCompare(a.date));
    const out = { generated: new Date().toISOString(), sets: {} }, errors = [];
    for (let i = 0; i < sets.length; i++) {
      if ($('#modal').classList.contains('hidden')) return;
      $('#gdStep').textContent = `${i + 1} / ${sets.length} · ${sets[i].name}`;
      $('#gdBar').style.width = ((i + 1) / sets.length * 100) + '%';
      try { out.sets[sets[i].code] = await Api.boosterInfo(sets[i], null, { live: true, complete: true }); }
      catch (e) { errors.push(`${sets[i].code}: ${e.message}`); }
    }
    const blob = new Blob([JSON.stringify(out)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `magicbooster-bustine-${today()}.json`; a.click();
    m.querySelector('.modal-box').innerHTML = `<h3>Dati pronti</h3><p>${Object.keys(out.sets).length} espansioni salvate nel file <b>${a.download}</b>.${errors.length ? ` Errori: ${errors.map(esc).join(', ')}` : ''}</p><button class="btn gold" data-close>Chiudi</button>`;
  }

  /* ---------------- verifica di tutti i set ---------------- */
  async function runAudit() {
    const m = modal(`<h3>Verifica bustine</h3><p class="muted" id="auStep">Carico le espansioni…</p><div class="bar"><i id="auBar" style="width:0%"></i></div><div id="auOut"></div>`);
    const sets = (await ensureSets()).filter(s => s.openable).sort((a, b) => b.date.localeCompare(a.date));
    const report = [];
    window.__audit = report;
    for (let i = 0; i < sets.length; i++) {
      if ($('#modal').classList.contains('hidden')) return;
      $('#auStep').textContent = `${i + 1} / ${sets.length} · ${sets[i].name}`;
      $('#auBar').style.width = ((i + 1) / sets.length * 100) + '%';
      try { report.push(await Api.auditSet(sets[i])); }
      catch (e) { report.push({ code: sets[i].code, name: sets[i].name, error: e.message, warnings: ['Errore: ' + e.message], types: [] }); }
    }
    window.__auditDone = true;
    const bad = report.filter(r => r.warnings.length);
    $('#auStep').textContent = `${report.length} set verificati · ${report.filter(r => r.source === 'mtgjson').length} con configurazione MTGJSON · ${bad.length} con avvisi`;
    $('#auOut').innerHTML = `<div class="row"><button class="btn gold" id="auDl">Scarica il report (JSON)</button></div>
      <div class="audit">${bad.map(r => `<details><summary><b>${esc(r.name)}</b> <span class="muted">${esc(r.code.toUpperCase())} · ${r.warnings.length} avvisi</span></summary><ul>${r.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul>
        ${(r.types || []).map(t => `<p class="muted small">${esc(Api.typeLabel(t.name))}: ${t.sheets.map(x => `${esc(x.sheet)} (${esc(x.cls)})`).join(' → ')} · ${esc(t.tokens)}</p>`).join('')}</details>`).join('')}</div>`;
    $('#auDl').onclick = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 1)], { type: 'application/json' }));
      a.download = `magicbooster-verifica-bustine-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a); a.click(); a.remove();
    };
  }

  async function exportSave() {
    const data = { app: 'magicbooster', v: 1, at: new Date().toISOString(), wallet: S.wallet, settings: S.settings, tour: S.tour, history: S.history, elo: [...S.elo.entries()], collection: [...S.coll.entries()] };
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `magicbooster-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  async function importSave(file) {
    let data;
    try { data = JSON.parse(await file.text()); } catch (e) { return toast('File non valido'); }
    if (data.app !== 'magicbooster' && data.app !== 'magicrandk') return toast('Non è un salvataggio di MagicBooster');
    if (!(await confirmBox('Importare il salvataggio?', `Sostituisce i dati attuali con quelli del ${esc((data.at || '').slice(0, 10))}.`, 'Importa'))) return;
    await Promise.all([Store.clear('elo'), Store.clear('collection')]);
    await Promise.all([Store.putMany('elo', data.elo || []), Store.putMany('collection', data.collection || []),
      Store.put('meta', 'wallet', data.wallet), Store.put('meta', 'settings', data.settings || S.settings), Store.put('meta', 'history', data.history || [])]);
    if (data.tour) await Store.put('meta', 'tour', data.tour); else await Store.del('meta', 'tour');
    location.reload();
  }

  /* ---------------- tastiera ---------------- */
  function onKey(e) {
    if (e.target.matches('input, select, textarea')) return;
    if (e.key === 'Escape') { closeModal(); return; }
    if (S.tab === 'bustine' && S.opening && $('#modal').classList.contains('hidden') && (e.key === ' ' || e.key === 'Enter')) {
      e.preventDefault();
      if (S.opening.phase === 'pack') { const b = $('#booster'); if (b) b.click(); }
      else if (S.opening.phase === 'reveal') nextCard();
      return;
    }
    if (S.tab === 'giochi' && S.gameView === 'quiz' && S.qz && S.qz.round && $('#modal').classList.contains('hidden')) {
      const k = { 1: 0, 2: 1, 3: 2, 4: 3, a: 0, b: 1, c: 2, d: 3 }[e.key.toLowerCase()];
      if (k != null) { const b = view().querySelectorAll('.qz-opt')[k]; if (b && !b.disabled) b.click(); return; }
      if (e.key === 'Enter') { e.preventDefault(); const b = $('#qzNext'); if (b) b.click(); }
      return;
    }
    if (S.tab === 'giochi' && S.gameView === 'prezzo' && S.pg && S.pg.round && $('#modal').classList.contains('hidden')) {
      if (e.key === 'Enter') { e.preventDefault(); const b = $('#pgGo'); if (b && !b.disabled) b.click(); }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { const r = $('#pgRange'); if (r) { r.value = +r.value + (e.key === 'ArrowLeft' ? -10 : 10); r.oninput(); } }
      return;
    }
    if (S.tab !== 'torneo' || !S.tour || S.tour.done || !$('#modal').classList.contains('hidden')) return;
    if (e.key === 'ArrowLeft' || e.key === '1') choose('a');
    else if (e.key === 'ArrowRight' || e.key === '2') choose('b');
    else if (e.key === 'z' || e.key === 'Z' || e.key === 'Backspace') undo();
  }

  init();
})();
