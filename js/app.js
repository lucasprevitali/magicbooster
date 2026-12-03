/* MagicBooster — interfaccia. */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = n => Math.round(n).toLocaleString('it-CH');
  const usd = n => '$' + (n >= 100 ? fmt(n) : n.toFixed(2));

  const DUEL_COINS = 1, FINISH_COINS = 25, SELL_RATE = 0.5;
  // Elo e classifica sospesi per ora: i tornei danno solo monete. I dati Elo già salvati restano intatti.
  const ELO_ON = false;
  const FREE_EVERY = 6 * 3600e3, FREE_MAX = 2; // una bustina gratis ogni 6 ore, se ne accumulano al massimo 2
  const RARITY_IT = { common: 'Comune', uncommon: 'Non comune', rare: 'Rara', mythic: 'Mitica', special: 'Speciale', bonus: 'Bonus' };
  const rarityLabel = c => /Token/.test(c.type || '') ? 'Token' : /Emblem/.test(c.type || '') ? 'Emblema' : (RARITY_IT[c.rarity] || c.rarity || '');

  const S = {
    tab: 'bustine', pool: null, poolMap: new Map(), poolStatus: null,
    elo: new Map(), coll: new Map(), wallet: { coins: 0, earned: 0, spent: 0, sold: 0, free: FREE_MAX, freeAt: 0 },
    tour: null, history: [], settings: { showElo: false, view: 'art', sound: true, demo: false },
    sets: null, setInfo: new Map(), opening: null, cardexSet: null, cardexAll: false,
    lbQuery: '', setsQuery: '', setsSort: 'new', busy: false, downloading: null
  };

  /* ---------------- utilità UI ---------------- */
  const view = () => $('#view');
  function toast(msg) {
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
  const demo = () => !!S.settings.demo;
  function setCoins() {
    $('#coins').textContent = fmt(S.wallet.coins);
    const db = $('#demoBadge'); if (db) db.classList.toggle('hidden', !demo());
    const f = $('#free');
    if (f) {
      f.querySelector('b').textContent = S.wallet.free;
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
      S.tour = tour || null; S.poolStatus = poolStatus || null; S.history = history || [];
      (await Store.entries('elo')).forEach(([k, v]) => S.elo.set(k, v));
      (await Store.entries('collection')).forEach(([k, v]) => S.coll.set(k, v));
      if (S.poolStatus && S.poolStatus.complete) await loadPool();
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
    window.addEventListener('hashchange', () => go(location.hash.slice(1) || 'bustine', true));
    document.addEventListener('keydown', onKey);
    go(location.hash.slice(1) || 'bustine', true);
  }

  async function loadPool() {
    const rows = await Store.entries('pool');
    S.pool = rows.map(r => r[1]);
    S.poolMap = new Map(rows);
  }

  function go(tab, fromHash) {
    if (!['torneo', 'bustine', 'cardex', 'impostazioni'].concat(ELO_ON ? ['classifica'] : []).includes(tab)) tab = 'bustine';
    S.tab = tab;
    if (!fromHash && location.hash.slice(1) !== tab) { history.replaceState(null, '', '#' + tab); }
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    render();
  }

  function render() {
    ({ torneo: renderTorneo, classifica: renderClassifica, bustine: renderBustine, cardex: renderCardex, impostazioni: renderImpostazioni })[S.tab]();
  }

  /* =====================================================================
     TORNEO
     ===================================================================== */
  function renderTorneo() {
    const st = S.poolStatus;
    if (!st || !st.complete) return renderOnboarding();
    const t = S.tour;
    if (!t) return renderTourStart();
    if (t.done) return renderTourResult();
    renderDuel();
  }

  function renderOnboarding() {
    const st = S.poolStatus || {};
    const pct = st.total ? Math.min(100, st.done / st.total * 100) : 0;
    view().innerHTML = `
      <div class="hero">
        <h1>Ogni artwork mai stampato,<br>in un torneo.</h1>
        <p>Il pool del torneo comprende tutti gli artwork unici delle carte cartacee archiviate su Scryfall (terre, token e set speciali inclusi, set promo esclusi). Va scaricato una volta sola, poi resta salvato nel browser.</p>
        <div class="dl">
          <div class="bar"><i style="width:${pct}%"></i></div>
          <div class="muted" id="dlLabel">${st.done ? `${fmt(st.done)} / ${fmt(st.total)} artwork` : 'Circa 300 pagine da Scryfall · 1–3 minuti'}</div>
        </div>
        <button class="btn gold big" id="dlBtn">${st.done ? 'Riprendi il download' : 'Scarica il pool da Scryfall'}</button>
      </div>`;
    $('#dlBtn').onclick = startDownload;
    if (S.downloading) { $('#dlBtn').disabled = true; $('#dlBtn').textContent = 'Download in corso…'; }
  }

  async function startDownload() {
    if (S.downloading) return;
    S.downloading = true; render();
    try {
      await Api.downloadPool((done, total) => {
        S.poolStatus = { done, total };
        const lab = $('#dlLabel'), bar = document.querySelector('.dl .bar i');
        if (lab) lab.textContent = `${fmt(done)} / ${fmt(total)} artwork`;
        if (bar) bar.style.width = Math.min(100, done / total * 100) + '%';
      });
      S.poolStatus = await Store.get('meta', 'poolStatus');
      await loadPool();
      toast(`Pool pronto: ${fmt(S.pool.length)} artwork`);
    } catch (e) {
      toast('Download interrotto: ' + e.message + ' — puoi riprendere');
    }
    S.downloading = null; render();
  }

  function renderTourStart() {
    const last = S.history.slice(-5).reverse();
    view().innerHTML = `
      <div class="hero">
        <h1>Nuovo torneo</h1>
        <p>32 artwork casuali · 8 gironi da 4 · ottavi, quarti, semifinali, finale 3° posto e finale.<br>Ogni sfida vale ${DUEL_COINS} moneta, il torneo completato altre ${FINISH_COINS}.</p>
        <button class="btn gold big" id="newTour">Inizia il torneo</button>
        <div class="stats">
          <div><b>${fmt(S.pool.length)}</b><span>artwork nel pool</span></div>
          <div><b>${fmt(S.history.length)}</b><span>tornei giocati</span></div>
        </div>
        ${last.length ? `<h3 class="sub">Ultimi vincitori</h3><div class="winners">${last.map(h => `<div class="winner">${cardImg(h.crop, 'thumb', h.name)}<div><b>${esc(h.name)}</b><span>${new Date(h.at).toLocaleDateString('it-CH')}</span></div></div>`).join('')}</div>` : ''}
      </div>`;
    $('#newTour').onclick = newTour;
  }

  async function newTour() {
    const picks = Core.sample(S.pool, 32);
    const t = Core.newTournament(picks.map(p => p.art));
    t.cards = Object.fromEntries(picks.map(p => [p.art, p]));
    S.tour = t;
    picks.forEach(p => { const i = new Image(); i.src = S.settings.view === 'card' ? p.normal : p.crop; });
    await Store.put('meta', 'tour', t);
    render();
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
          <div><span class="stage">${stageText(t, m)}</span><span class="muted"> · sfida ${pr.played + 1} di ${pr.total}</span></div>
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
      if (await confirmBox('Abbandonare il torneo?', 'Le monete delle sfide giocate restano, ma non ricevi il bonus finale.', 'Abbandona')) { S.tour = null; await Store.del('meta', 'tour'); render(); }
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
    S.wallet.coins += DUEL_COINS; S.wallet.earned += DUEL_COINS;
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
    S.wallet.coins -= DUEL_COINS; S.wallet.earned -= DUEL_COINS;
    await Promise.all([ra ? Store.putMany('elo', [[m.a, ra], [m.b, rb]]) : null, Store.put('meta', 'tour', t), saveWallet()]);
    render();
  }

  async function finalize(t) {
    const res = t.result;
    const bonus = Core.Elo.BONUS;
    const changed = [];
    if (ELO_ON) {
      for (const art of t.entrants) { const r = eloRec(art, t.cards[art]); r.t++; changed.push([art, r]); }
      const r1 = eloRec(res.first), r2 = eloRec(res.second), r3 = eloRec(res.third);
      r1.r += bonus[1]; r1.titles++; r2.r += bonus[2]; r2.second++; r3.r += bonus[3]; r3.third++;
    }
    S.wallet.coins += FINISH_COINS; S.wallet.earned += FINISH_COINS;
    const w = t.cards[res.first];
    S.history.push({ at: Date.now(), art: res.first, name: w.name, crop: w.crop });
    if (S.history.length > 200) S.history = S.history.slice(-200);
    await Promise.all([changed.length ? Store.putMany('elo', changed) : null, Store.put('meta', 'history', S.history)]);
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
        <p>Hai guadagnato ${coin(Core.progress(t).total * DUEL_COINS + FINISH_COINS)} in questo torneo.</p>
        <div class="row center"><button class="btn gold big" id="again">Nuovo torneo</button><button class="btn ghost" id="bracket">Tabellone</button><button class="btn ghost" id="toPacks">Vai alle bustine</button></div>
      </div>`;
    $('#again').onclick = async () => { S.tour = null; await Store.del('meta', 'tour'); newTour(); };
    $('#bracket').onclick = showBracket;
    $('#toPacks').onclick = () => go('bustine');
  }

  function showBracket() {
    const t = S.tour;
    const nm = a => esc((t.cards[a] || {}).name || '?');
    const groups = t.groups.map((g, gi) => {
      const s = Core.groupStandings(t, gi, eloOf);
      return `<div class="gbox"><h4>Girone ${Core.GROUP_NAMES[gi]}</h4>${s.map((r, i) => `<div class="srow ${i < 2 ? 'q' : ''}"><i>${i + 1}</i>${cardImg(t.cards[r.id].crop, 'mini')}<span>${nm(r.id)}</span><b>${r.w}-${r.l}</b></div>`).join('')}</div>`;
    }).join('');
    const ko = ['R16', 'QF', 'SF', '3P', 'F'].map(stg => {
      const ms = t.matches.filter(m => m.stage === stg);
      if (!ms.length) return '';
      return `<div class="kcol"><h4>${Core.STAGE_LABEL[stg]}</h4>${ms.map(m => `<div class="kmatch"><div class="${m.winner === m.a ? 'w' : m.winner ? 'l' : ''}">${nm(m.a)}</div><div class="${m.winner === m.b ? 'w' : m.winner ? 'l' : ''}">${nm(m.b)}</div></div>`).join('')}</div>`;
    }).join('');
    modal(`<div class="row between"><h3>Tabellone</h3><button class="btn ghost" data-close>✕</button></div><div class="groups">${groups}</div>${ko ? `<div class="ko">${ko}</div>` : '<p class="muted">La fase a eliminazione diretta comincia dopo i gironi.</p>'}`, 'wide');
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
    S.sets = await Api.getSets();
    return S.sets;
  }

  async function renderBustine() {
    if (S.opening) return renderOpening();
    if (!S.sets) {
      view().innerHTML = '<div class="page"><div class="loading">Carico le espansioni da Scryfall…</div></div>';
      try { await ensureSets(); } catch (e) { view().innerHTML = `<div class="page panel">Errore nel caricare i set: ${esc(e.message)}</div>`; return; }
      if (S.tab !== 'bustine') return;
    }
    const q = S.setsQuery.toLowerCase();
    let list = S.sets.filter(s => s.openable && (!q || (s.name + ' ' + s.code + ' ' + s.date.slice(0, 4)).toLowerCase().includes(q)));
    list.sort(S.setsSort === 'old' ? (a, b) => a.date.localeCompare(b.date) : S.setsSort === 'name' ? (a, b) => a.name.localeCompare(b.name) : (a, b) => b.date.localeCompare(a.date));
    view().innerHTML = `
      <div class="page">
        <div class="row between wrap"><h2>Bustine</h2>
          <div class="row"><input id="sq" class="search" placeholder="Cerca espansione o anno…" value="${esc(S.setsQuery)}">
          <select id="ss"><option value="new">Più recenti</option><option value="old">Più vecchie</option><option value="name">Nome</option></select></div></div>
        ${demo() ? `<div class="freebar">Modalità demo: bustine illimitate, nessun costo e nessun salvataggio nel Cardex. Si disattiva da <a href="#impostazioni">Impostazioni</a>.</div>` : S.wallet.free ? `<div class="freebar">🎁 Hai <b>${S.wallet.free}</b> bustin${S.wallet.free === 1 ? 'a' : 'e'} gratis: scegli un'espansione e apri la bustina base.</div>` : `<div class="freebar dim">Prossima bustina gratis tra ${freeLeft()} · oppure guadagna monete con i <a href="#torneo">tornei</a>.</div>`}
        <p class="muted">${list.length} espansioni. Il prezzo di ogni bustina è proporzionale al suo valore reale (valore atteso dai prezzi di mercato Scryfall, ${Api.COIN_PER_USD} monete = 1 $).</p>
        <div class="setgrid">${list.map(s => {
          const info = S.setInfo.get(s.code);
          return `<button class="setcard" data-code="${s.code}"><img class="seticon" src="${esc(s.icon)}" alt=""><b>${esc(s.name)}</b><span><i>${esc(s.code.toUpperCase())}</i><i>${esc(s.date.slice(0, 4))}</i>${info ? `<em>da ${coin(info.types[0].price)}</em>` : ''}</span></button>`;
        }).join('')}</div>
      </div>`;
    $('#ss').value = S.setsSort;
    $('#ss').onchange = e => { S.setsSort = e.target.value; renderBustine(); };
    const inp = $('#sq');
    inp.oninput = () => { S.setsQuery = inp.value; const pos = inp.selectionStart; renderBustine(); const n = $('#sq'); n.focus(); n.setSelectionRange(pos, pos); };
    view().querySelectorAll('.setcard').forEach(b => b.onclick = () => openSetPanel(S.sets.find(s => s.code === b.dataset.code)));
  }

  async function openSetPanel(set) {
    const head = `<div class="row between"><div class="row"><img class="seticon lg" src="${esc(set.icon)}" alt=""><div><h3>${esc(set.name)}</h3><span class="muted">${esc(set.code.toUpperCase())} · ${esc(set.date)}</span></div></div><button class="btn ghost" data-close>✕</button></div>`;
    const m = modal(`${head}<div class="loading" id="biStep">Preparo le bustine…</div>`);
    let info = S.setInfo.get(set.code);
    if (!info) {
      try { info = await Api.boosterInfo(set, msg => { const e = $('#biStep'); if (e) e.textContent = msg; }); }
      catch (e) { m.querySelector('.modal-box').innerHTML = `${head}<p>Errore: ${esc(e.message)}</p>`; return; }
      S.setInfo.set(set.code, info);
    }
    if ($('#modal').classList.contains('hidden')) return;
    m.querySelector('.modal-box').innerHTML = `${head}
      <p class="muted">${info.source === 'mtgjson' ? 'Pull rate reali: configurazione ufficiale delle bustine da MTGJSON (rarità, mitiche, foil, full art, borderless, slot speciali).' : 'MTGJSON non raggiungibile: uso il modello storico dell\'epoca (struttura della bustina e frequenza di mitiche e foil).'}</p>
      <div class="ptypes">${info.types.map(ty => `
        <div class="ptype">${ty.img ? `<img class="pthumb" src="${esc(ty.img)}" alt="" onerror="this.remove()" onload="if(this.naturalWidth===this.naturalHeight)this.remove()">` : ''}<div class="pinfo"><b>${esc(ty.label)}</b><span class="muted">${ty.size} carte${ty.tokens ? ` (${ty.tokens} token)` : ''} · valore atteso ${usd(ty.ev)}</span></div>
        <div class="row">${demo() ? `<button class="btn gold" data-demo="${esc(ty.name)}">Apri (demo)</button>` : `${ty === info.types[0] && S.wallet.free > 0 ? `<button class="btn gold" data-free="${esc(ty.name)}">🎁 Apri gratis</button>` : ''}
        <button class="btn ${ty === info.types[0] && S.wallet.free > 0 ? 'ghost' : 'gold'}" data-type="${esc(ty.name)}" ${S.wallet.coins < ty.price ? 'disabled' : ''}>Apri · ${coin(ty.price)}</button>`}</div></div>`).join('')}</div>
      ${!demo() && S.wallet.coins < info.types[0].price && !S.wallet.free ? `<p class="muted">Non hai abbastanza monete: gioca un torneo o aspetta la bustina gratis (tra ${freeLeft()}).</p>` : ''}`;
    m.querySelectorAll('[data-type]').forEach(b => b.onclick = () => buyPack(set, info, b.dataset.type));
    m.querySelectorAll('[data-free]').forEach(b => b.onclick = () => buyPack(set, info, b.dataset.free, true));
    m.querySelectorAll('[data-demo]').forEach(b => b.onclick = () => buyPack(set, info, b.dataset.demo));
    if (S.tab === 'bustine' && !S.opening) {
      const card = view().querySelector(`.setcard[data-code="${set.code}"]`);
      if (card && !card.querySelector('em')) card.querySelector('span').insertAdjacentHTML('beforeend', `<em>da ${coin(info.types[0].price)}</em>`);
    }
  }

  async function buyPack(set, info, typeName, free = false) {
    const ty = info.types.find(t => t.name === typeName);
    if (S.busy) return;
    const isDemo = demo();
    if (!isDemo && (free ? (S.wallet.free <= 0 || ty !== info.types[0]) : S.wallet.coins < ty.price)) return;
    S.busy = true;
    const box = $('#modal .modal-box');
    if (box) box.insertAdjacentHTML('beforeend', '<div class="loading">Apro la bustina…</div>');
    let cards;
    try { cards = await Api.openPack(set, info, typeName); }
    catch (e) { S.busy = false; toast('Errore: ' + e.message); return; }
    if (isDemo) { /* demo: nessun costo */ }
    else if (free) { tickFree(); S.wallet.free--; if (!S.wallet.freeAt) S.wallet.freeAt = Date.now(); }
    else { S.wallet.coins -= ty.price; S.wallet.spent += ty.price; }
    const changed = [];
    const items = cards.map(({ card, foil, sheet }) => {
      const prev = S.coll.get(card.id);
      const isNew = !prev;
      if (isDemo) return { card, foil, sheet, isNew, revealed: false, token: /Token|Emblem/.test(card.type || '') };
      const rec = prev || { n: 0, f: 0, name: card.name, set: card.set, setName: card.setName, rarity: card.rarity, type: card.type, cn: card.cn, normal: card.normal, crop: card.crop, usd: card.usd, usdFoil: card.usdFoil };
      if (foil) rec.f++; else rec.n++;
      rec.usd = card.usd; rec.usdFoil = card.usdFoil;
      S.coll.set(card.id, rec); changed.push([card.id, rec]);
      return { card, foil, sheet, isNew, revealed: false, token: /Token|Emblem/.test(card.type || '') };
    });
    if (!isDemo) await Promise.all([Store.putMany('collection', changed), saveWallet()]);
    S.busy = false;
    closeModal();
    S.opening = { set, info, typeName, label: ty.label, price: ty.price, img: ty.img || null, free, demo: isDemo, items };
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
          <div class="row wrap">${o.demo ? `<button class="btn gold" id="againDemo">Apri un'altra (demo)</button>` : ''}${!o.demo && o.free && S.wallet.free > 0 ? `<button class="btn gold" id="againFree">🎁 Apri un'altra gratis</button>` : ''}${o.demo ? '' : `<button class="btn ${o.free && S.wallet.free > 0 ? 'ghost' : 'gold'}" id="again" ${S.wallet.coins < o.price ? 'disabled' : ''}>Apri un'altra · ${coin(o.price)}</button>`}<button class="btn ghost" id="done">Torna alle bustine</button><button class="btn ghost" id="toCardex">Vedi nel Cardex</button></div></div>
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
  }

  function zoomCard(card, foil) {
    modal(`<div class="cardzoom">${cardImg(card.large || card.normal, 'big ' + (foil ? 'foilimg' : ''), card.name)}<div><h3>${esc(card.name)}</h3>
      <p class="muted">${esc(card.setName)} · #${esc(card.cn)} · ${esc(rarityLabel(card))}${foil ? ' · Foil' : ''}</p>
      <div class="kv"><span>Artista</span><b>${esc(card.artist)}</b><span>Prezzo</span><b>${usd(Api.cardPrice(card, foil))}</b></div>
      <button class="btn ghost" data-close>Chiudi</button></div></div>`);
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
          return `<button class="cxrow" data-code="${s.code}"><img class="seticon" src="${esc(s.icon)}" alt=""><div class="cxname"><b>${esc(s.name)}</b><span><i>${esc(s.code.toUpperCase())}</i><i>${esc(s.date.slice(0, 4))}</i></span></div><div class="cxprog"><div class="bar thin"><i style="width:${pct}%"></i></div><span>${own} / ${tot}${totals[s.code] ? '' : '*'}</span></div></button>`;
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
          <div class="cxprog wide"><div class="bar"><i style="width:${own / base.length * 100}%"></i></div><span>${own} / ${base.length} (${(own / base.length * 100).toFixed(1)}%)</span></div></div>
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
      for (const id of ownedIds) { const r = S.coll.get(id); const d = dupes(r); if (!d.value) continue; r.n -= d.sellN; r.f -= d.sellF; changed.push([id, r]); }
      S.wallet.coins += setDupes; S.wallet.sold += setDupes;
      await Promise.all([Store.putMany('collection', changed), saveWallet()]);
      toast(`+${fmt(setDupes)} monete`);
      renderCardexSet(code);
    };
    view().querySelectorAll('.cx').forEach(el => el.onclick = () => cxCard(el.dataset.id, cards.find(c => c.id === el.dataset.id), code));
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
      S.wallet.coins += gain; S.wallet.sold += gain;
      await Promise.all([Store.put('collection', id, r), saveWallet()]);
      toast(`+${fmt(gain)} monete`); closeModal(); renderCardexSet(code);
    };
    if ($('#s1')) $('#s1').onclick = () => { if (d.sellN) { r.n--; after(sellValue(r, false)); } else { r.f--; after(sellValue(r, true)); } };
    if ($('#sAll')) $('#sAll').onclick = () => { r.n -= d.sellN; r.f -= d.sellF; after(d.value); };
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
          <p class="muted">Una bustina gratis ogni ${FREE_EVERY / 3600e3} ore (massimo ${FREE_MAX} accumulate). +${DUEL_COINS} per sfida, +${FINISH_COINS} a torneo completato. Bustine: ${Api.COIN_PER_USD} monete per ogni $ di valore atteso. Doppioni: ${SELL_RATE * 100}% del prezzo di mercato.</p>
          <div class="kv"><span>Guadagnate</span><b>${fmt(S.wallet.earned)}</b><span>Spese in bustine</span><b>${fmt(S.wallet.spent)}</b><span>Da doppioni</span><b>${fmt(S.wallet.sold)}</b></div>
        </div>
        <div class="panel">
          <h4>Dati</h4>
          <p class="muted">Pool: ${fmt(S.pool ? S.pool.length : 0)} artwork${st.at ? ` · scaricato il ${new Date(st.at).toLocaleDateString('it-CH')}` : ''}. Tutto è salvato in questo browser: esporta un backup ogni tanto.</p>
          <div class="row wrap">
            <button class="btn" id="exp">Esporta salvataggio</button>
            <label class="btn">Importa salvataggio<input type="file" id="imp" accept=".json" hidden></label>
            <button class="btn" id="repool">Aggiorna pool da Scryfall</button>
            <button class="btn" id="clearCache">Svuota cache set</button>
            <button class="btn" id="audit">Verifica bustine di tutti i set</button>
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
    $('#repool').onclick = async () => {
      if (!(await confirmBox('Aggiornare il pool?', 'Riscarica tutti gli artwork da Scryfall (nuovi set inclusi). La collezione resta.', 'Aggiorna'))) return;
      await Store.put('meta', 'poolStatus', {}); S.poolStatus = {}; go('torneo'); startDownload();
    };
    $('#clearCache').onclick = async () => {
      const ps = await Store.get('meta', 'poolStatus');
      await Store.clear('cache'); S.sets = null; S.setInfo.clear();
      if (ps) await Store.put('meta', 'poolStatus', ps);
      toast('Cache dei set svuotata');
    };
    $('#reset').onclick = async () => {
      if (!(await confirmBox('Azzerare tutto?', 'Elimina collezione, monete e torneo in corso. Il pool resta. Non si può annullare.', 'Azzera'))) return;
      await Promise.all([Store.clear('elo'), Store.clear('collection'), ...['wallet', 'tour', 'history', 'cardexTotals'].map(k => Store.del('meta', k))]);
      location.reload();
    };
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
    if (S.tab !== 'torneo' || !S.tour || S.tour.done || !$('#modal').classList.contains('hidden')) return;
    if (e.key === 'ArrowLeft' || e.key === '1') choose('a');
    else if (e.key === 'ArrowRight' || e.key === '2') choose('b');
    else if (e.key === 'z' || e.key === 'Z' || e.key === 'Backspace') undo();
  }

  init();
})();
