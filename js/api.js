/* MagicBooster — dati da Scryfall (carte, set, prezzi) e MTGJSON (configurazione reale delle bustine). */
(function (root) {
  'use strict';
  const SCRY = 'https://api.scryfall.com';
  const MTGJSON = 'https://mtgjson.com/api/v5';
  const GAP = 110; // Scryfall chiede 50-100 ms tra le richieste
  const DAY = 864e5;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let nextSlot = 0;

  async function scry(url) {
    const wait = Math.max(0, nextSlot - Date.now());
    nextSlot = Date.now() + wait + GAP;
    if (wait) await sleep(wait);
    for (let attempt = 0; attempt < 5; attempt++) {
      let r;
      try { r = await fetch(url.startsWith('http') ? url : SCRY + url, { headers: { Accept: 'application/json' } }); }
      catch (e) { await sleep(800 * (attempt + 1)); continue; }
      if (r.status === 429) { await sleep(1500 * (attempt + 1)); continue; }
      if (r.status === 404) return null;
      if (!r.ok) throw new Error('Scryfall ' + r.status);
      return r.json();
    }
    throw new Error('Scryfall non raggiungibile');
  }

  async function searchAll(q, extra = '', onPage) {
    let url = `/cards/search?q=${encodeURIComponent(q)}${extra}`;
    const out = [];
    while (url) {
      const j = await scry(url);
      if (!j) break;
      out.push(...j.data);
      if (onPage) await onPage(j, out.length);
      url = j.has_more ? j.next_page : null;
    }
    return out;
  }

  function img(c, v) {
    if (c.image_uris) return c.image_uris[v];
    if (c.card_faces && c.card_faces[0].image_uris) return c.card_faces[0].image_uris[v];
    return null;
  }
  const num = x => (x == null ? 0 : +x || 0);

  function slim(c) {
    const f = c.card_faces ? c.card_faces[0] : {};
    return {
      id: c.id,
      art: c.illustration_id || f.illustration_id || c.id,
      name: c.name,
      set: c.set,
      setName: c.set_name,
      cn: c.collector_number,
      rarity: c.rarity,
      artist: c.artist || f.artist || '',
      crop: img(c, 'art_crop'),
      normal: img(c, 'normal'),
      large: img(c, 'large'),
      year: (c.released_at || '').slice(0, 4),
      type: c.type_line || f.type_line || '',
      layout: c.layout,
      booster: !!c.booster,
      fullArt: !!c.full_art,
      border: c.border_color,
      fx: (c.frame_effects || []).concat(c.promo_types || []),
      usd: num(c.prices && c.prices.usd),
      usdFoil: num(c.prices && (c.prices.usd_foil || c.prices.usd_etched)),
      eur: num(c.prices && c.prices.eur)
    };
  }

  /* ---- Pool ranked: tutti gli artwork unici, carte cartacee, niente set promo ---- */
  const POOL_QUERY = 'game:paper -st:promo -st:memorabilia include:extras';

  async function downloadPool(onProgress) {
    const status = (await Store.get('meta', 'poolStatus')) || {};
    let url = status.next && !status.complete ? status.next
      : `/cards/search?q=${encodeURIComponent(POOL_QUERY)}&unique=art&order=released`;
    if (!status.next || status.complete) await Store.clear('pool');
    let done = status.complete ? 0 : (status.done || 0);
    while (url) {
      const j = await scry(url);
      if (!j) break;
      const recs = j.data.map(slim).filter(c => c.crop).map(c => [c.art, { art: c.art, id: c.id, name: c.name, set: c.set, setName: c.setName, artist: c.artist, crop: c.crop, normal: c.normal, year: c.year, rarity: c.rarity }]);
      await Store.putMany('pool', recs);
      done += j.data.length;
      url = j.has_more ? j.next_page : null;
      await Store.put('meta', 'poolStatus', { next: url, done, total: j.total_cards, complete: !url, at: Date.now() });
      if (onProgress) onProgress(done, j.total_cards);
    }
  }

  /* ---- Set ---- */
  const OPENABLE = ['core', 'expansion', 'masters', 'draft_innovation', 'funny', 'starter'];

  async function getSets(force) {
    const c = await Store.get('cache', 'sets');
    if (c && !force && Date.now() - c.at < DAY) return c.sets;
    const j = await scry('/sets');
    const today = new Date().toISOString().slice(0, 10);
    const sets = j.data.filter(s => !s.digital).map(s => ({
      code: s.code, name: s.name, type: s.set_type, date: s.released_at || '', count: s.card_count,
      icon: s.icon_svg_uri, parent: s.parent_set_code || null,
      openable: OPENABLE.includes(s.set_type) && !s.parent_set_code && s.card_count >= 40 && (s.released_at || '9') <= today
    }));
    await Store.put('cache', 'sets', { at: Date.now(), sets });
    return sets;
  }

  async function getSetCards(code) {
    const key = 'set:' + code;
    const c = await Store.get('cache', key);
    if (c && Date.now() - c.at < 7 * DAY) return c.cards;
    const cards = (await searchAll(`e:${code} include:extras`, '&unique=prints&order=set')).map(slim);
    await Store.put('cache', key, { at: Date.now(), cards });
    return cards;
  }

  /* ---- Token del set (set Scryfall di tipo "token" collegato all'espansione) ---- */
  async function getTokenCards(set) {
    const sets = await getSets();
    // un set può avere più "set token" (es. LCI: tlci = token, slci = carte sostitutive): si prende il primo che ha token veri
    const cands = sets.filter(s => s.parent === set.code && s.type === 'token')
      .sort((a, b) => (b.code === 't' + set.code) - (a.code === 't' + set.code));
    for (const ts of cands) {
      const cards = (await getSetCards(ts.code)).filter(c => /Token|Emblem/.test(c.type) && c.layout !== 'art_series' && c.normal);
      if (cards.length) return cards;
    }
    return [];
  }

  const cardMemo = new Map();
  async function getCard(id) {
    if (cardMemo.has(id)) return cardMemo.get(id);
    const j = await scry('/cards/' + id);
    const s = j ? slim(j) : null;
    cardMemo.set(id, s);
    return s;
  }

  /* ---- Configurazione bustine (MTGJSON) ---- */
  // esclusi: prodotti digitali, promo, bundle, mazzi e confezioni speciali che non sono bustine da aprire
  const SKIP_TYPES = /arena|mtgo|sample|topper|tournament|prerelease|theme|six|ceo|box|promo|bundle|codex|beginner|showdown|treasure|fat-pack|preview|compleat|starter|convention|vip|gift|value|nightmare|special|premium|(^|-)jp$/i;
  const TYPE_LABEL = { play: 'Play Booster', draft: 'Draft Booster', set: 'Set Booster', collector: 'Collector Booster', default: 'Booster', jumpstart: 'Jumpstart', 'collector-sample': 'Collector Sample' };
  const typeLabel = t => TYPE_LABEL[t] || t.replace(/-/g, ' ').replace(/\b\w/g, m => m.toUpperCase());

  async function fetchMtgjsonSet(code) {
    try {
      const r = await fetch(`${MTGJSON}/${code.toUpperCase()}.json`);
      if (!r.ok) return null;
      return (await r.json()).data;
    } catch (e) { return null; }
  }

  function uuidMap(data, wanted, meta) {
    const map = {};
    const tokenSet = new Set((data.tokens || []).map(t => t.uuid));
    for (const c of (data.cards || []).concat(data.tokens || [])) {
      if (!wanted.has(c.uuid)) continue;
      if (c.identifiers && c.identifiers.scryfallId) map[c.uuid] = c.identifiers.scryfallId;
      if (meta) {
        const types = c.types || [];
        meta[c.uuid] = {
          r: tokenSet.has(c.uuid) ? 'token' : (c.rarity || 'common'),
          land: types.includes('Land'), basic: (c.supertypes || []).includes('Basic'),
          name: c.name
        };
      }
    }
    return map;
  }

  /* ---- Ordine degli slot dal CONTENUTO di ogni foglio (rarità, terre, foil, token) ----
     I nomi dei fogli MTGJSON non sono uniformi tra i set, quindi si guarda cosa contiene davvero
     ogni foglio. Solo gli slot che nelle bustine reali prendono il posto di una comune
     (The List, Special Guests, Stardates, Through the Ages…) si riconoscono dal nome. */
  const REPLACES_COMMON = /list|guest|spg|stardate|throughtheages|bonussheet|^bonus$/i;
  function classifySheet(name, sh, meta) {
    const tot = { w: 0, C: 0, U: 0, R: 0, land: 0, basic: 0, token: 0, unknown: 0 };
    for (const [u, w] of Object.entries(sh.cards)) {
      const m = meta[u];
      tot.w += w;
      if (!m) { tot.unknown += w; continue; }
      if (m.r === 'token') tot.token += w;
      else if (m.r === 'common') tot.C += w;
      else if (m.r === 'uncommon') tot.U += w;
      else tot.R += w; // rare, mythic, special, bonus
      if (m.land) tot.land += w;
      if (m.basic) tot.basic += w;
    }
    const k = tot.w - tot.unknown || 1;
    const sh_ = { C: tot.C / k, U: tot.U / k, R: tot.R / k, land: tot.land / k, basic: tot.basic / k, token: tot.token / k, unknown: tot.unknown / (tot.w || 1) };
    let cls, rank;
    if (sh_.token > 0.9) { cls = 'token'; rank = 90; }
    else if (sh_.land > 0.9) { cls = 'terra'; rank = 50; }
    else if (sh.foil) { cls = 'foil'; rank = 70; }
    else if (REPLACES_COMMON.test(name.replace(/[^a-z]/gi, ''))) { cls = 'al posto di una comune'; rank = 20; }
    else if (/^wild/i.test(name)) { cls = 'wildcard'; rank = 60; }
    else if (sh_.C >= 0.15 && sh_.R >= 0.04) { cls = 'wildcard'; rank = 60; }
    else {
      const mean = sh_.U + 2 * sh_.R;
      if (mean < 0.5) { cls = 'comune'; rank = 10; }
      else if (mean < 1.5) { cls = 'non comune'; rank = 30; }
      else { cls = 'rara/mitica'; rank = 40; }
    }
    return { cls, rank, share: sh_ };
  }

  async function loadMtgjsonBoosters(code) {
    const data = await fetchMtgjsonSet(code);
    if (!data || !data.booster) return null;
    const types = {};
    for (const [name, cfg] of Object.entries(data.booster)) {
      if (SKIP_TYPES.test(name) || !cfg.boosters || !cfg.sheets) continue;
      types[name] = { boosters: cfg.boosters, boostersTotalWeight: cfg.boostersTotalWeight, sheets: cfg.sheets, sourceSetCodes: cfg.sourceSetCodes || [], hasToken: false };
    }
    if (!Object.keys(types).length) return null;
    const wanted = new Set();
    const sources = new Set();
    for (const cfg of Object.values(types)) {
      for (const sh of Object.values(cfg.sheets)) for (const u of Object.keys(sh.cards)) wanted.add(u);
      cfg.sourceSetCodes.forEach(s => sources.add(s.toUpperCase()));
    }
    const meta = {};
    const map = uuidMap(data, wanted, meta);
    const tokenUuids = new Set((data.tokens || []).map(t => t.uuid));
    for (const cfg of Object.values(types)) {
      cfg.hasToken = Object.values(cfg.sheets).some(sh => { const u = Object.keys(sh.cards); return u.length && u.every(x => tokenUuids.has(x)); });
    }
    sources.delete(code.toUpperCase());
    for (const s of [...sources].slice(0, 8)) {
      if ([...wanted].every(u => map[u] && meta[u])) break;
      const d = await fetchMtgjsonSet(s);
      if (d) Object.assign(map, uuidMap(d, wanted, meta));
    }
    for (const cfg of Object.values(types)) {
      cfg.rank = {}; cfg.classes = {};
      for (const [sn, sh] of Object.entries(cfg.sheets)) {
        const c = classifySheet(sn, sh, meta);
        cfg.rank[sn] = c.rank; cfg.classes[sn] = c;
      }
    }
    return { types, map, meta, sources: [...sources].slice(0, 8).map(s => s.toLowerCase()) };
  }

  /* ---- Info bustine di un set: tipi, prezzo in valuta (∝ valore reale), modello usato ---- */
  const COIN_PER_USD = 10;
  const priceToCoins = usd => Math.max(10, Math.round(usd * COIN_PER_USD));

  function cardPrice(c, foil) {
    if (!c) return 0.05;
    const p = foil ? (c.usdFoil || c.usd) : (c.usd || c.usdFoil);
    return p || (c.eur ? c.eur * 1.05 : 0.05);
  }

  function buckets(cards) {
    let pool = cards.filter(c => c.booster && !/token|emblem|art_series/.test(c.layout));
    if (pool.length < 20) pool = cards.filter(c => !/token|emblem|art_series/.test(c.layout));
    const b = { C: [], U: [], R: [], M: [], L: [] };
    for (const c of pool) {
      if (/Basic Land/.test(c.type)) b.L.push(c);
      else if (c.rarity === 'common') b.C.push(c);
      else if (c.rarity === 'uncommon') b.U.push(c);
      else if (c.rarity === 'mythic') b.M.push(c);
      else b.R.push(c);
    }
    if (!b.C.length) b.C = pool.slice();
    return b;
  }

  /* ---- Foto delle bustine vere: prodotti sigillati di MTGJSON → immagine TCGplayer ---- */
  const CARD_BACK = 'https://backs.scryfall.io/large/0/a/0aeebaf5-8c7d-4636-9e82-8c27447861f7.jpg';
  async function packImages(code) {
    const data = await fetchMtgjsonSet(code);
    const out = {};
    const packs = ((data && data.sealedProduct) || []).filter(p => p.category === 'booster_pack' && p.identifiers && p.identifiers.tcgplayerProductId
      && !/japanese|sample|topper|arena|prerelease|showdown|promo|tournament|display|box|hanger|blister|bundle|fat pack|sleeve/i.test(p.name));
    for (const p of packs) {
      const sub = (p.subtype || 'default').toLowerCase();
      if (!out[sub]) out[sub] = `https://tcgplayer-cdn.tcgplayer.com/product/${p.identifiers.tcgplayerProductId}_in_1000x1000.jpg`;
    }
    return out;
  }
  const packImgFor = (imgs, type) => imgs[type] || (/^(draft|default)$/.test(type) ? (imgs.draft || imgs.default || imgs.booster) : null) || null;

  async function boosterInfo(set, onStep) {
    const key = 'bi8:' + set.code;
    const c = await Store.get('cache', key);
    if (c && Date.now() - c.at < 7 * DAY) return c.info;
    onStep && onStep('Carico le carte del set da Scryfall…');
    const cards = await getSetCards(set.code);
    const byId = new Map(cards.map(x => [x.id, x]));
    onStep && onStep('Carico i token del set…');
    let tokens = [];
    try { tokens = await getTokenCards(set); } catch (e) { /* nessun token */ }
    const tokenEv = tokens.length ? tokens.reduce((s, t) => s + cardPrice(t, false), 0) / tokens.length : 0;
    const tokenEvFoil = tokens.length ? tokens.reduce((s, t) => s + cardPrice(t, true), 0) / tokens.length : 0;
    const withTokens = (name, hasToken, ev, size) => {
      const slots = tokens.length ? Core.tokenSlots(name, set.date, hasToken) : [];
      return { ev: ev + slots.reduce((s, x) => s + (x.foil ? tokenEvFoil : tokenEv), 0), size: size + slots.length, tokens: slots.length };
    };
    onStep && onStep('Carico la configurazione reale delle bustine (MTGJSON)…');
    const mj = await loadMtgjsonBoosters(set.code);
    let info;
    if (mj) {
      for (const s of mj.sources) {
        try { (await getSetCards(s)).forEach(x => byId.set(x.id, x)); } catch (e) { /* set sorgente non disponibile */ }
      }
      const priceOf = (u, foil) => cardPrice(byId.get(mj.map[u]), foil);
      const types = Object.entries(mj.types).map(([name, cfg]) => {
        const ev = Core.evFromConfig(cfg, priceOf);
        const size = Math.round(cfg.boosters.reduce((s, b) => s + b.weight * Object.values(b.contents).reduce((a, n) => a + n, 0), 0) / cfg.boostersTotalWeight);
        const w = withTokens(name, cfg.hasToken, ev, size);
        return { name, label: typeLabel(name), ev: w.ev, price: priceToCoins(w.ev), size: w.size, tokens: w.tokens };
      }).sort((a, b) => a.price - b.price);
      for (const cfg of Object.values(mj.types)) delete cfg.classes; // non serve in cache
      info = { source: 'mtgjson', types, cfg: mj.types, map: mj.map, sources: mj.sources };
    } else {
      const layout = Core.fallbackLayout(set.code, set.date);
      const b = buckets(cards);
      let tot = 0; const N = 400;
      for (let i = 0; i < N; i++) for (const x of Core.fallbackOpen(layout, b)) tot += cardPrice(byId.get(x.id), x.foil);
      const ev = tot / N;
      const size = layout.slots.reduce((s, x) => s + x[1], 0);
      const w = withTokens(set.date >= '2024-02-09' ? 'play' : 'default', false, ev, size);
      info = { source: 'model', types: [{ name: set.date >= '2024-02-09' ? 'play' : 'default', label: set.date >= '2024-02-09' ? 'Play Booster' : 'Booster', ev: w.ev, price: priceToCoins(w.ev), size: w.size, tokens: w.tokens }], layout };
    }
    let imgs = {};
    try { imgs = await packImages(set.code); } catch (e) { /* nessuna foto */ }
    info.types.forEach(t => { t.img = packImgFor(imgs, t.name); });
    await Store.put('cache', key, { at: Date.now(), info });
    return info;
  }

  async function openPack(set, info, typeName) {
    const cards = await getSetCards(set.code);
    const byId = new Map(cards.map(x => [x.id, x]));
    for (const s of info.sources || []) {
      try { (await getSetCards(s)).forEach(x => byId.set(x.id, x)); } catch (e) { /* ignora */ }
    }
    let pulls;
    if (info.source === 'mtgjson') {
      const cfg = info.cfg[typeName];
      pulls = Core.openFromConfig(cfg).map(p => {
        let sid = info.map[p.uuid];
        for (let i = 0; !sid && i < 15 && !cfg.sheets[p.sheet].fixed; i++) sid = info.map[Core.rerollFromSheet(cfg, p.sheet)];
        if (!sid) {
          // foglio senza corrispondenze Scryfall (es. The List): la carta viene sostituita da una comune
          const common = Object.keys(cfg.sheets).find(sn => cfg.rank && cfg.rank[sn] === 10 && !cfg.sheets[sn].foil);
          for (let i = 0; !sid && common && i < 15; i++) sid = info.map[Core.rerollFromSheet(cfg, common)];
          if (sid) return { id: sid, foil: p.foil, sheet: p.sheet + ' → sostituita da ' + common };
        }
        return sid ? { id: sid, foil: p.foil, sheet: p.sheet } : null;
      }).filter(Boolean);
    } else {
      pulls = Core.fallbackOpen(info.layout, buckets(cards));
    }
    const out = [];
    for (const p of pulls) {
      let card = byId.get(p.id);
      if (!card) card = await getCard(p.id); // carte da set sorgente o token
      if (card) out.push({ card, foil: p.foil, sheet: p.sheet || null });
    }
    // slot token: pubblicità / carte d'aiuto / art card sostituite da un token del set
    const hasToken = info.source === 'mtgjson' && info.cfg[typeName] && info.cfg[typeName].hasToken;
    const slots = Core.tokenSlots(typeName, set.date, hasToken);
    if (slots.length) {
      let tokens = [];
      try { tokens = await getTokenCards(set); } catch (e) { /* nessun token */ }
      const picks = Core.sample(tokens, slots.length);
      slots.forEach((s, i) => {
        if (!picks[i]) return;
        const it = { card: picks[i], foil: s.foil, token: true, sheet: 'token (sostituisce pubblicità/art card)' };
        if (s.at === 'front') out.unshift(it); else out.push(it);
      });
    }
    return out;
  }

  /* ---- Verifica di un set: ordine degli slot, contenuto dei fogli, avvisi ---- */
  async function auditSet(set) {
    const out = { code: set.code, name: set.name, date: set.date, source: null, types: [], warnings: [] };
    const mj = await loadMtgjsonBoosters(set.code);
    let tokenSetOk = false;
    try { const sets = await getSets(); tokenSetOk = sets.some(s => s.parent === set.code && s.type === 'token'); } catch (e) { /* */ }
    if (!mj) {
      out.source = 'modello storico';
      out.warnings.push('Nessuna configurazione MTGJSON: si usa il modello storico per epoca.');
      return out;
    }
    out.source = 'mtgjson';
    for (const [name, cfg] of Object.entries(mj.types)) {
      const t = { name, sheets: [], variants: cfg.boosters.length, sizes: {}, warnings: [] };
      for (const b of cfg.boosters) {
        const n = Object.values(b.contents).reduce((a, x) => a + x, 0);
        t.sizes[n] = (t.sizes[n] || 0) + b.weight / cfg.boostersTotalWeight;
      }
      const used = new Set(cfg.boosters.flatMap(b => Object.keys(b.contents)));
      const order = [...used].map((sn, i) => [sn, i]).sort((a, b) => cfg.rank[a[0]] - cfg.rank[b[0]] || a[1] - b[1]).map(x => x[0]);
      for (const sn of order) {
        const sh = cfg.sheets[sn]; const c = cfg.classes[sn];
        const uu = Object.keys(sh.cards);
        const unmapped = uu.filter(u => !mj.map[u]).length;
        const pct = x => Math.round(x * 100);
        const row = { sheet: sn, cls: c.cls, rank: c.rank, foil: !!sh.foil, cards: uu.length, C: pct(c.share.C), U: pct(c.share.U), R: pct(c.share.R), land: pct(c.share.land), unmapped };
        t.sheets.push(row);
        if (unmapped) t.warnings.push(`${sn}: ${unmapped}/${uu.length} carte senza corrispondenza Scryfall (vengono ripescate dal foglio)`);
        if (c.share.unknown > 0.2) t.warnings.push(`${sn}: rarità sconosciuta per il ${pct(c.share.unknown)}% delle carte, ordine incerto`);
        if (c.cls === 'terra' && c.share.R > 0.3 && !/collector/i.test(name)) t.warnings.push(`${sn}: slot terra con ${pct(c.share.R)}% di terre rare/mitiche`);
        if (c.cls === 'comune' && c.share.R > 0.02) t.warnings.push(`${sn}: foglio di comuni con ${pct(c.share.R)}% di rare/mitiche`);
      }
      const slots = Core.tokenSlots(name, set.date, cfg.hasToken);
      t.tokens = cfg.hasToken ? 'slot token già in MTGJSON' : slots.length ? (tokenSetOk ? `${slots.length} token aggiunti` : 'manca il set di token su Scryfall: nessun token') : 'nessun token';
      if (slots.length && !tokenSetOk && !cfg.hasToken) t.warnings.push('Set di token non trovato su Scryfall: lo slot token resta vuoto');
      out.types.push(t);
      out.warnings.push(...t.warnings.map(w => `${typeLabel(name)} · ${w}`));
    }
    return out;
  }

  root.Api = { CARD_BACK, auditSet, scry, slim, downloadPool, getSets, getSetCards, getTokenCards, getCard, boosterInfo, openPack, cardPrice, COIN_PER_USD, typeLabel };
})(window);
