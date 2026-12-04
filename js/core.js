/* MagicBooster — logica pura: Elo, torneo, generazione bustine. Nessun accesso a rete o DOM. */
(function (root) {
  'use strict';
  const rnd = Math.random;

  function shuffle(a, rng = rnd) {
    a = a.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function sample(arr, n, rng = rnd) {
    if (n >= arr.length) return shuffle(arr, rng);
    const idx = new Set();
    while (idx.size < n) idx.add(Math.floor(rng() * arr.length));
    return [...idx].map(i => arr[i]);
  }

  function pickWeighted(entries, total, rng = rnd) {
    if (total == null) total = entries.reduce((s, e) => s + e[1], 0);
    let x = rng() * total;
    for (const [k, w] of entries) { x -= w; if (x < 0) return k; }
    return entries[entries.length - 1][0];
  }

  /* ---------------- Elo ---------------- */
  const Elo = {
    K: 32,
    START: 1000,
    BONUS: { 1: 20, 2: 12, 3: 6 },
    expected(a, b) { return 1 / (1 + Math.pow(10, (b - a) / 400)); },
    duel(ra, rb, aWins) {
      const d = Elo.K * ((aWins ? 1 : 0) - Elo.expected(ra, rb));
      return [ra + d, rb - d];
    }
  };

  /* ---------------- Torneo: 32 a eliminazione diretta (i tornei vecchi a gironi restano giocabili) ---------------- */
  const GROUP_NAMES = 'ABCDEFGH';
  const MATCHDAYS = [[[0, 1], [2, 3]], [[0, 2], [1, 3]], [[0, 3], [1, 2]]];
  const STAGE_LABEL = { G: 'Fase a gironi', R32: 'Sedicesimi di finale', R16: 'Ottavi di finale', QF: 'Quarti di finale', SF: 'Semifinali', '3P': 'Finale 3° posto', F: 'Finale' };

  function newTournament(entrants, rng = rnd) {
    if (entrants.length !== 32) throw new Error('Servono 32 carte');
    const e = shuffle(entrants, rng);
    const matches = [];
    for (let i = 0; i < 32; i += 2) matches.push({ stage: 'R32', a: e[i], b: e[i + 1], winner: null });
    return { id: Date.now().toString(36), created: Date.now(), format: 'ko', entrants: e, groups: [], matches, done: false, result: null };
  }

  function currentMatch(t) { return t.matches.find(m => m.winner == null) || null; }
  function loser(m) { return m.winner === m.a ? m.b : m.a; }

  function groupStandings(t, g, eloOf = () => 0) {
    const ids = t.groups[g];
    const ms = t.matches.filter(m => m.stage === 'G' && m.group === g);
    const rec = {};
    ids.forEach(id => (rec[id] = { id, w: 0, l: 0, played: 0 }));
    ms.forEach(m => {
      if (m.winner == null) return;
      rec[m.winner].w++; rec[loser(m)].l++;
      rec[m.a].played++; rec[m.b].played++;
    });
    const all = Object.values(rec);
    const miniWins = (id, tied) => ms.filter(m => m.winner === id && tied.includes(m.a) && tied.includes(m.b)).length;
    const h2h = (x, y) => {
      const m = ms.find(m => m.winner != null && ((m.a === x && m.b === y) || (m.a === y && m.b === x)));
      return m ? (m.winner === x ? -1 : 1) : 0;
    };
    return all.slice().sort((x, y) => {
      if (y.w !== x.w) return y.w - x.w;
      const tied = all.filter(r => r.w === x.w).map(r => r.id);
      const dm = miniWins(y.id, tied) - miniWins(x.id, tied);
      if (dm) return dm;
      const h = h2h(x.id, y.id);
      if (h) return h;
      return eloOf(y.id) - eloOf(x.id);
    });
  }

  // Tabellone: A1-B2, C1-D2, E1-F2, G1-H2 | B1-A2, D1-C2, F1-E2, H1-G2
  const R16_PAIRS = [[0, 1], [2, 3], [4, 5], [6, 7], [1, 0], [3, 2], [5, 4], [7, 6]];

  function advance(t, eloOf = () => 0) {
    if (t.done || currentMatch(t)) return;
    const st = s => t.matches.filter(m => m.stage === s);
    const ko = (stage, a, b) => ({ stage, a, b, winner: null });
    if (t.format === 'ko' && !st('R16').length) {
      const w = st('R32').map(m => m.winner);
      for (let i = 0; i < w.length; i += 2) t.matches.push(ko('R16', w[i], w[i + 1]));
      return;
    }
    if (!st('R16').length) {
      const top = [];
      for (let g = 0; g < 8; g++) { const s = groupStandings(t, g, eloOf); top.push([s[0].id, s[1].id]); }
      R16_PAIRS.forEach(([x, y]) => t.matches.push(ko('R16', top[x][0], top[y][1])));
      return;
    }
    const pairUp = (prev, stage) => {
      const w = prev.map(m => m.winner);
      for (let i = 0; i < w.length; i += 2) t.matches.push(ko(stage, w[i], w[i + 1]));
    };
    if (!st('QF').length) return pairUp(st('R16'), 'QF');
    if (!st('SF').length) return pairUp(st('QF'), 'SF');
    if (!st('F').length) {
      const sf = st('SF');
      t.matches.push(ko('3P', loser(sf[0]), loser(sf[1])));
      t.matches.push(ko('F', sf[0].winner, sf[1].winner));
      return;
    }
    const f = st('F')[0], p3 = st('3P')[0];
    t.done = true;
    t.result = { first: f.winner, second: loser(f), third: p3.winner, fourth: loser(p3) };
  }

  function progress(t) {
    const total = t.format === 'ko' ? 16 + 8 + 4 + 2 + 2 : 48 + 8 + 4 + 2 + 2;
    return { played: t.matches.filter(m => m.winner != null).length, total };
  }

  /* ---------------- Bustine: ordine fisico degli slot ----------------
     Le carte escono nell'ordine in cui sono impacchettate (fronte → retro), come nella
     numerazione ufficiale degli slot: comuni, non comuni, rara/mitica, terra, wildcard,
     foil, token. Nessun riordino per rarità: la rara arriva dove sta davvero. */
  function slotRank(sheetName) {
    const n = sheetName.toLowerCase();
    if (/token|artcard|^art$/.test(n)) return 90;
    if (/land|basic/.test(n)) return 50; // la terra resta nello slot terra anche se foil
    if (/foil|etched/.test(n) && !/non_?foil/.test(n)) return 70;
    if (/wild|any/.test(n)) return 60;
    if (/rare|mythic/.test(n)) return 40;
    if (/uncommon/.test(n)) return 30;
    if (/list|guest|spg|bonus|showcase|retro|borderless|dfc|transform|legend|stardate|through/.test(n)) return 20; // slot che sostituiscono una comune
    if (/common/.test(n)) return 10;
    return 35;
  }

  // rango calcolato dal contenuto del foglio (api.js); il nome è solo la riserva
  const rankOf = (cfg, sn) => (cfg.rank && cfg.rank[sn] != null ? cfg.rank[sn] : slotRank(sn));

  /* ---------------- Bustine: configurazione MTGJSON (pull rate reali) ---------------- */
  function openFromConfig(cfg, rng = rnd) {
    const pack = pickWeighted(cfg.boosters.map(b => [b, b.weight]), cfg.boostersTotalWeight, rng);
    const out = [];
    const slots = Object.entries(pack.contents).map((e, i) => [e, i])
      .sort((a, b) => rankOf(cfg, a[0][0]) - rankOf(cfg, b[0][0]) || a[1] - b[1]).map(x => x[0]);
    for (const [sheetName, count] of slots) {
      const sheet = cfg.sheets[sheetName];
      if (!sheet) continue;
      const entries = Object.entries(sheet.cards);
      if (sheet.fixed) {
        for (const [uuid, w] of entries) for (let i = 0; i < w; i++) out.push({ uuid, foil: !!sheet.foil, sheet: sheetName });
        continue;
      }
      const total = sheet.totalWeight || entries.reduce((s, e) => s + e[1], 0);
      const used = new Set();
      for (let i = 0; i < count; i++) {
        let pick;
        for (let tries = 0; tries < 25; tries++) {
          pick = pickWeighted(entries, total, rng);
          if (!used.has(pick) || entries.length <= used.size) break;
        }
        used.add(pick);
        out.push({ uuid: pick, foil: !!sheet.foil, sheet: sheetName });
      }
    }
    return out;
  }

  function rerollFromSheet(cfg, sheetName, rng = rnd) {
    const sheet = cfg.sheets[sheetName];
    const entries = Object.entries(sheet.cards);
    return pickWeighted(entries, sheet.totalWeight, rng);
  }

  // Valore atteso (USD) di una bustina: somma su slot di prezzo medio pesato per pull rate.
  function evFromConfig(cfg, priceOf) {
    let ev = 0;
    for (const b of cfg.boosters) {
      const pb = b.weight / cfg.boostersTotalWeight;
      let v = 0;
      for (const [sn, count] of Object.entries(b.contents)) {
        const sh = cfg.sheets[sn];
        if (!sh) continue;
        const entries = Object.entries(sh.cards);
        if (sh.fixed) { for (const [u, w] of entries) v += w * priceOf(u, sh.foil); continue; }
        const tw = sh.totalWeight || entries.reduce((a, e) => a + e[1], 0);
        let s = 0;
        for (const [u, w] of entries) s += w * priceOf(u, sh.foil);
        v += count * s / tw;
      }
      ev += pb * v;
    }
    return ev;
  }

  /* ---------------- Bustine: modello storico di riserva (se MTGJSON non è raggiungibile) ---------------- */
  function fallbackLayout(code, date) {
    const d = date || '2000-01-01';
    if (['arn', 'atq', 'drk', 'fem', 'hml'].includes(code)) return { slots: [['C', 6], ['UR', 2]], foil: 0 };
    if (['all', 'chr'].includes(code)) return { slots: [['C', 8], ['U', 3], ['R', 1]], foil: 0 };
    if (d < '2008-10-03') return { slots: [['C', 11], ['U', 3], ['R', 1]], foil: d >= '1999-02-15' ? 1 / 100 : 0 };
    if (d < '2020-09-25') return { slots: [['C', 10], ['U', 3], ['RM', 1], ['L', 1]], mythic: 1 / 8, foil: 1 / 6 };
    if (d < '2024-02-09') return { slots: [['C', 10], ['U', 3], ['RM', 1], ['L', 1]], mythic: 1 / 7.4, foil: 1 / 3 };
    return { slots: [['C', 7], ['U', 3], ['RM', 1], ['L', 1], ['WILD', 1], ['FOIL', 1]], mythic: 1 / 8, foil: 0 };
  }

  const WILD_W = [['C', 0.45], ['U', 0.35], ['R', 0.17], ['M', 0.03]];

  function fallbackOpen(layout, buckets, rng = rnd) {
    const used = new Set();
    const take = (pool) => {
      if (!pool || !pool.length) return null;
      for (let i = 0; i < 25; i++) {
        const c = pool[Math.floor(rng() * pool.length)];
        if (!used.has(c.id) || pool.length <= used.size) { used.add(c.id); return c; }
      }
      return pool[Math.floor(rng() * pool.length)];
    };
    const wildRarity = () => pickWeighted(WILD_W.filter(([r]) => buckets[r] && buckets[r].length), null, rng);
    const out = [];
    for (const [kind, n] of layout.slots) {
      for (let i = 0; i < n; i++) {
        let c = null, foil = false;
        if (kind === 'RM') c = (buckets.M.length && rng() < layout.mythic) ? take(buckets.M) : take(buckets.R.length ? buckets.R : buckets.M);
        else if (kind === 'UR') c = take(buckets.U.concat(buckets.R));
        else if (kind === 'WILD') c = take(buckets[wildRarity()]);
        else if (kind === 'FOIL') { c = take(buckets[wildRarity()]); foil = true; }
        else if (kind === 'L') { c = take(buckets.L); if (!c) continue; }
        else c = take(buckets[kind]) || take(buckets.C);
        if (c) out.push({ id: c.id, foil });
      }
    }
    if (layout.foil && rng() < layout.foil) {
      // la foil prende il posto di una comune: nelle draft booster stava in fondo alle comuni
      const commons = out.map((x, i) => [x, i]).filter(([x]) => !x.foil && buckets.C.some(c => c.id === x.id));
      const c = take(buckets[wildRarity()]);
      if (commons.length && c) out[commons[commons.length - 1][1]] = { id: c.id, foil: true };
    }
    return out;
  }

  /* ---------------- Slot token ----------------
     Pubblicità, carte d'aiuto e art card sono sostituite da token del set.
     Restituisce le posizioni: 'front' (prima carta) o 'back' (ultima). */
  function tokenSlots(typeName, date, alreadyHasToken) {
    if (alreadyHasToken) return [];
    const d = date || '2000-01-01';
    if (d < '2008-10-03') return []; // prima di Shards of Alara i token non erano nelle bustine
    const t = (typeName || 'default').toLowerCase();
    if (t === 'set') return [{ at: 'front', foil: false }, { at: 'back', foil: false }]; // art card + token/ad
    if (t.startsWith('collector')) return d >= '2019-10-04' ? [{ at: 'back', foil: true }] : [];
    if (/^(play|draft|default|jumpstart)/.test(t)) return [{ at: 'back', foil: false }];
    return [];
  }

  const api = { shuffle, sample, pickWeighted, Elo, GROUP_NAMES, STAGE_LABEL, newTournament, currentMatch, loser, groupStandings, advance, progress, slotRank, tokenSlots, openFromConfig, rerollFromSheet, evFromConfig, fallbackLayout, fallbackOpen };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Core = api;
})(typeof window !== 'undefined' ? window : globalThis);
