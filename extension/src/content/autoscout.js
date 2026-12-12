/*
 * Scarner - content script per le pagine di dettaglio AutoScout24.
 * Legge i dati dell'annuncio dal JSON di Next.js (__NEXT_DATA__), esegue i controlli
 * locali e mostra un pannello con i risultati e i collegamenti alle verifiche gratuite.
 */
(function () {
  'use strict';
  const Core = globalThis.ScarnerCore;
  const Src = globalThis.ScarnerSources;
  if (!Core || !Src || window.__scarnerLoaded) return;
  window.__scarnerLoaded = true;

  const UUID_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

  const state = {
    url: null,
    vehicle: null,
    user: { plate: '', vin: '' },
    revisioni: null,
    nhtsa: null,
    open: false,
    ocr: { running: false, done: 0, total: 0, candidates: null, error: null },
    esiti: {},
  };

  // -------------------------------------------------------------------------
  // Lettura dati
  // -------------------------------------------------------------------------

  function listingIdFromUrl(url) {
    const m = String(url).match(UUID_RE);
    return m ? m[1].toLowerCase() : null;
  }

  function parseNextDataFromDocument(doc) {
    const el = doc.getElementById('__NEXT_DATA__');
    if (!el) return null;
    try { return JSON.parse(el.textContent); } catch (e) { return null; }
  }

  async function loadVehicle() {
    const wantedId = listingIdFromUrl(location.href);
    let nd = parseNextDataFromDocument(document);
    let v = nd ? Core.extractFromNextData(nd) : null;
    // Navigazione interna (SPA): __NEXT_DATA__ può riferirsi alla prima pagina caricata.
    if ((!v || (wantedId && v.id && v.id.toLowerCase() !== wantedId)) && wantedId) {
      try {
        const html = await (await fetch(location.href, { credentials: 'include' })).text();
        const doc = new DOMParser().parseFromString(html, 'text/html');
        nd = parseNextDataFromDocument(doc);
        v = nd ? Core.extractFromNextData(nd) : null;
      } catch (e) { v = null; }
    }
    if (v && !v.id) v.id = wantedId;
    return v;
  }

  function storageKeys(id) {
    return { user: 'user:' + id, revisioni: 'revisioni:' + id, nhtsa: 'nhtsa:' + id, esiti: 'esiti:' + id, summary: 'summary:' + id, ocr: 'ocr:' + id };
  }

  async function loadStored(id) {
    const k = storageKeys(id);
    const data = await chrome.storage.local.get([k.user, k.revisioni, k.nhtsa, k.esiti, k.ocr]);
    state.ocr = { running: false, done: 0, total: 0, candidates: data[k.ocr] ? data[k.ocr].candidates : null, error: null, started: !!data[k.ocr] };
    state.user = data[k.user] || { plate: '', vin: '' };
    state.revisioni = data[k.revisioni] || null;
    state.nhtsa = data[k.nhtsa] || null;
    state.esiti = data[k.esiti] || {};
    await loadRevisioniByPlate();
    await loadEsitiByPlate();
  }

  // Esiti salvati per targa (verifiche fatte aprendo i servizi a mano): uniti a quelli dell'annuncio.
  async function loadEsitiByPlate() {
    const plate = currentPlate(effectiveVehicle());
    if (!plate) return;
    const key = 'esiti-plate:' + plate;
    const byPlate = (await chrome.storage.local.get(key))[key] || {};
    for (const [svc, e] of Object.entries(byPlate)) {
      if (!state.esiti[svc] || (e.ts || 0) > (state.esiti[svc].ts || 0)) state.esiti[svc] = e;
    }
  }

  async function setEsitoManuale(service, status) {
    const v = state.vehicle;
    const plate = currentPlate(effectiveVehicle());
    const esito = { status, detail: 'Segnato a mano dopo la verifica sul sito ufficiale.' };
    await send({ type: 'saveEsito', service, plate, listingId: v.id, esito, source: 'manuale' });
    state.esiti[service] = Object.assign({ ts: Date.now(), source: 'manuale' }, esito);
    render();
  }

  async function clearEsito(service) {
    delete state.esiti[service];
    await chrome.storage.local.set({ [storageKeys(state.vehicle.id).esiti]: state.esiti });
    const plate = currentPlate(effectiveVehicle());
    if (plate) {
      const key = 'esiti-plate:' + plate;
      const cur = (await chrome.storage.local.get(key))[key] || {};
      delete cur[service];
      await chrome.storage.local.set({ [key]: cur });
    }
    render();
  }

  // Le revisioni lette sul portale sono salvate anche per targa: le recuperiamo da lì
  // quando la pagina del portale è stata aperta a mano o in un altro momento.
  async function loadRevisioniByPlate() {
    const plate = currentPlate(effectiveVehicle());
    if (!plate) return;
    if (state.revisioni && state.revisioni.plate === plate) return;
    const key = 'revisioni-plate:' + plate;
    const rec = (await chrome.storage.local.get(key))[key];
    if (rec) state.revisioni = rec;
  }

  function effectiveVehicle() {
    const v = Object.assign({}, state.vehicle);
    if (state.user.plate) { v.plate = Core.normalizePlate(state.user.plate); v.plateSource = state.user.plateSource || 'utente'; }
    if (state.user.vin) v.vin = state.user.vin.toUpperCase().replace(/\s/g, '');
    return v;
  }

  function currentPlate(v) {
    return v.plate || Core.plateFromListingText(v) || '';
  }

  function currentVin(v) {
    return v.vin || (v.vinFromText.length === 1 ? v.vinFromText[0] : '');
  }

  function send(msg) {
    return new Promise((resolve) => chrome.runtime.sendMessage(msg, (r) => resolve(r || { ok: false, error: chrome.runtime.lastError && chrome.runtime.lastError.message })));
  }

  // -------------------------------------------------------------------------
  // UI (Shadow DOM, nessun innerHTML con dati dell'annuncio)
  // -------------------------------------------------------------------------

  const host = document.createElement('div');
  host.id = 'scarner-root';
  host.style.cssText = 'all:initial;position:fixed;z-index:2147483646;right:16px;bottom:16px;';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
    .fab { display:flex; align-items:center; gap:8px; border:0; border-radius:999px; padding:10px 16px; background:#1f2937; color:#fff; font-size:14px; font-weight:600; cursor:pointer; box-shadow:0 4px 14px rgba(0,0,0,.25); }
    .fab .dot { width:10px; height:10px; border-radius:50%; background:#9ca3af; }
    .panel { position:fixed; right:16px; bottom:70px; width:420px; max-width:calc(100vw - 32px); max-height:calc(100vh - 100px); overflow:auto; background:#fff; color:#111827; border-radius:12px; box-shadow:0 10px 40px rgba(0,0,0,.3); font-size:13px; line-height:1.4; }
    header { position:sticky; top:0; background:#1f2937; color:#fff; padding:12px 14px; display:flex; justify-content:space-between; align-items:center; }
    header h1 { font-size:15px; margin:0; }
    header small { opacity:.75; display:block; font-weight:400; }
    header button { background:transparent; border:0; color:#fff; font-size:20px; cursor:pointer; }
    section { padding:10px 14px; border-bottom:1px solid #e5e7eb; }
    h2 { font-size:12px; text-transform:uppercase; letter-spacing:.04em; color:#6b7280; margin:0 0 8px; }
    .summary { display:flex; gap:6px; flex-wrap:wrap; }
    .pill { border-radius:999px; padding:2px 8px; font-size:12px; font-weight:600; }
    .s-alert { background:#fee2e2; color:#991b1b; } .s-warn { background:#fef3c7; color:#92400e; }
    .s-ok { background:#dcfce7; color:#166534; } .s-info { background:#e0e7ff; color:#3730a3; } .s-todo { background:#f3f4f6; color:#374151; }
    .check { display:flex; gap:8px; padding:6px 0; border-top:1px dashed #f3f4f6; }
    .check:first-of-type { border-top:0; }
    .check .badge { flex:0 0 auto; width:22px; height:22px; border-radius:50%; display:flex; align-items:center; justify-content:center; font-size:12px; font-weight:700; }
    .check b { display:block; }
    .check span { color:#4b5563; }
    table { width:100%; border-collapse:collapse; }
    td { padding:2px 0; vertical-align:top; } td:first-child { color:#6b7280; width:42%; }
    .row { display:flex; gap:6px; margin-bottom:6px; }
    input { flex:1; min-width:0; padding:6px 8px; border:1px solid #d1d5db; border-radius:6px; font-size:13px; text-transform:uppercase; }
    input.lc { text-transform:none; }
    button.act { padding:6px 10px; border-radius:6px; border:1px solid #1f2937; background:#1f2937; color:#fff; font-size:12px; cursor:pointer; }
    button.act.sec { background:#fff; color:#1f2937; }
    button.act:disabled { opacity:.4; cursor:not-allowed; }
    .links { display:flex; flex-direction:column; gap:6px; }
    .link { display:flex; justify-content:space-between; gap:8px; align-items:center; }
    .link div { flex:1; } .link small { color:#6b7280; display:block; }
    ul.limits { margin:0; padding-left:18px; color:#4b5563; } ul.limits li { margin-bottom:4px; }
    .note { color:#6b7280; font-size:12px; }
    .lights { display:flex; gap:10px; flex-wrap:wrap; margin-top:8px; }
    .light { display:flex; align-items:center; gap:5px; font-size:12px; color:#374151; }
    .light i { width:12px; height:12px; border-radius:50%; display:inline-block; }
    .l-green { background:#16a34a; } .l-yellow { background:#f59e0b; } .l-red { background:#dc2626; } .l-grey { background:#9ca3af; }
    .cands { display:flex; flex-direction:column; gap:4px; margin-top:6px; }
    .toast { position:fixed; right:16px; bottom:120px; background:#111827; color:#fff; padding:8px 12px; border-radius:8px; font-size:12px; }
  `;
  shadow.appendChild(style);

  function el(tag, attrs, children) {
    const e = document.createElement(tag);
    for (const [k, val] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = val;
      else if (k === 'text') e.textContent = val;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), val);
      else if (val !== false && val != null) e.setAttribute(k, val === true ? '' : val);
    }
    for (const c of [].concat(children || [])) if (c != null) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    return e;
  }

  const ICON = { alert: '!', warn: '?', ok: '✓', info: 'i', todo: '…' };
  const LABEL = { alert: 'allarmi', warn: 'attenzione', ok: 'ok', info: 'info', todo: 'da verificare' };
  const CAT = { identita: 'Identità (targa / telaio)', km: 'Chilometri', documenti: 'Furto, assicurazione, classe ambientale', sinistri: 'Sinistri e danni', richiami: 'Richiami', prezzo: 'Prezzo', annuncio: 'Annuncio e venditore' };

  function toast(msg) {
    const t = el('div', { class: 'toast', text: msg });
    shadow.appendChild(t);
    setTimeout(() => t.remove(), 3500);
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) { return false; }
  }

  function openUrl(url) { window.open(url, '_blank', 'noopener'); }

  async function copyAndOpen(value, url, what) {
    if (value) {
      const ok = await copy(value);
      toast(ok ? what + ' copiato negli appunti: incollalo nel modulo.' : 'Apri il modulo e inserisci ' + what + ': ' + value);
    }
    openUrl(url);
  }

  function computeChecks() {
    const v = effectiveVehicle();
    const checks = Core.analyze(v, { revisioni: state.revisioni });
    if (state.nhtsa && state.nhtsa.vin === currentVin(v)) checks.push(...Core.compareVinDecode(v, state.nhtsa.result));
    checks.push(...Core.esitiToChecks(v, state.esiti));
    // Richiami: "da verificare" finché l'utente non segna l'esito della verifica ufficiale.
    const page = Src.recallPageFor(v.make);
    if (!state.esiti.richiami) checks.push({
      category: 'richiami', status: 'todo',
      title: currentVin(v) ? 'Verifica i richiami con il telaio' : 'Serve il numero di telaio',
      detail: (page ? 'Usa il pulsante "Richiami ' + v.make + '" qui sotto: è la pagina ufficiale del costruttore. ' : 'Per ' + (v.make || 'questa marca') + ' prova la ricerca UNRAE o il concessionario ufficiale. ') +
        'Per i richiami per modello vedi anche KBA ed EU Safety Gate.',
    });
    return { v, checks };
  }

  const LIGHT_LABEL = { km: 'Km', sinistri: 'Sinistri', documenti: 'Furto/RCA', identita: 'Identità', richiami: 'Richiami', prezzo: 'Prezzo' };
  const LIGHT_TITLE = { green: 'verificato', yellow: 'da verificare / attenzione', red: 'problema', grey: 'nessun dato' };

  function renderSummary(checks) {
    const counts = {};
    for (const c of checks) counts[c.status] = (counts[c.status] || 0) + 1;
    const lights = Core.categoryLights(checks);
    return el('div', {}, [
      el('div', { class: 'lights' }, Object.keys(LIGHT_LABEL).filter((k) => lights[k]).map((k) =>
        el('span', { class: 'light', title: LIGHT_TITLE[lights[k]] }, [el('i', { class: 'l-' + lights[k] }), LIGHT_LABEL[k]]))),
      el('div', { class: 'summary', style: 'margin-top:8px' }, ['alert', 'warn', 'ok', 'info', 'todo'].filter((s) => counts[s]).map((s) =>
        el('span', { class: 'pill s-' + s, text: counts[s] + ' ' + LABEL[s] }))),
    ]);
  }

  function renderChecks(checks) {
    const frag = document.createDocumentFragment();
    for (const cat of Object.keys(CAT)) {
      const items = checks.filter((c) => c.category === cat);
      if (!items.length) continue;
      const order = { alert: 0, warn: 1, todo: 2, info: 3, ok: 4 };
      items.sort((a, b) => order[a.status] - order[b.status]);
      frag.appendChild(el('section', {}, [
        el('h2', { text: CAT[cat] }),
        ...items.map((c) => el('div', { class: 'check' }, [
          el('div', { class: 'badge s-' + c.status, text: ICON[c.status] }),
          el('div', {}, [el('b', { text: c.title }), el('span', { text: c.detail })]),
        ])),
      ]));
    }
    return frag;
  }

  function renderData(v) {
    const rows = [
      ['Veicolo', [v.make, v.model, v.version].filter(Boolean).join(' ')],
      ['Prima immatricolazione', v.firstRegistration ? Core.fmtDate(Core.parseDate(v.firstRegistration)).slice(3) : '—'],
      ['Chilometri', v.mileageKm != null ? Core.fmtKm(v.mileageKm) : '—'],
      ['Alimentazione / potenza', [v.fuel, v.powerKw && (v.powerKw + ' kW / ' + v.powerHp + ' CV')].filter(Boolean).join(' · ') || '—'],
      ['Classe Euro', v.euroClass || '—'],
      ['Mercato di origine', v.originalMarket || '—'],
      ['Prezzo', v.price ? v.price.toLocaleString('it-IT') + ' €' : '—'],
      ['Venditore', [v.sellerType === 'Dealer' ? 'Rivenditore' : v.sellerType === 'Private' ? 'Privato' : v.sellerType, v.sellerName, v.city].filter(Boolean).join(' · ') || '—'],
    ];
    return el('section', {}, [
      el('h2', { text: 'Dati letti dall\'annuncio' }),
      el('table', {}, rows.map(([k, val]) => el('tr', {}, [el('td', { text: k }), el('td', { text: val })]))),
    ]);
  }

  function renderIdInputs(v) {
    const plateIn = el('input', { placeholder: 'Targa (es. AB123CD)', value: currentPlate(v), maxlength: 10 });
    const vinIn = el('input', { placeholder: 'Telaio / VIN (17 caratteri)', value: currentVin(v), maxlength: 17 });
    const save = el('button', {
      class: 'act', text: 'Salva',
      onclick: async () => {
        const newPlate = Core.normalizePlate(plateIn.value);
        state.user = { plate: newPlate, plateSource: newPlate && newPlate === state.user.plate ? state.user.plateSource : 'utente', vin: vinIn.value.toUpperCase().replace(/[^A-Z0-9]/g, '') };
        await chrome.storage.local.set({ [storageKeys(state.vehicle.id).user]: state.user });
        if (state.user.vin && state.user.vin.length === 17) await decodeVin(state.user.vin, true);
        await loadRevisioniByPlate();
        await loadEsitiByPlate();
        render();
      },
    });
    return el('section', {}, [
      el('h2', { text: 'Targa e telaio' }),
      el('div', { class: 'row' }, [plateIn]),
      el('div', { class: 'row' }, [vinIn, save]),
      el('div', { class: 'note', text: 'Se non sono nell\'annuncio chiedile al venditore. Restano salvate solo nel tuo browser.' }),
      renderTextPlates(v),
      renderOcr(v),
    ]);
  }

  async function usePlate(plate, source) {
    state.user = Object.assign({}, state.user, { plate, plateSource: source || 'utente' });
    await chrome.storage.local.set({ [storageKeys(state.vehicle.id).user]: state.user });
    await loadRevisioniByPlate();
    await loadEsitiByPlate();
    render();
  }

  // Targhe trovate nel testo ma non accanto alla parola "targa": solo suggerite.
  function renderTextPlates(v) {
    const used = currentPlate(v);
    const list = (v.plateFromText || []).filter((p) => p !== used);
    if (!list.length) return null;
    return el('div', { class: 'cands' }, list.slice(0, 3).map((p) => el('div', { class: 'link' }, [
      el('div', {}, [p, el('small', { text: 'trovata nel testo dell\'annuncio, da confermare' })]),
      el('button', { class: 'act', text: 'Usa', onclick: () => usePlate(p) }),
    ])));
  }

  function renderOcr(v) {
    const o = state.ocr;
    const box = el('div', { style: 'margin-top:10px' });
    if (!v.images || !v.images.length) return box;
    const n = Math.min(v.images.length, 10);
    box.appendChild(el('div', { class: 'row' }, [
      el('button', {
        class: 'act sec', disabled: o.running,
        text: o.running ? 'Analisi foto ' + o.done + '/' + o.total + '…' : 'Cerca la targa nelle foto (' + n + ')',
        onclick: () => runOcr(false),
      }),
    ]));
    if (o.error) box.appendChild(el('div', { class: 'note', text: 'Errore OCR: ' + o.error }));
    if (o.candidates) {
      if (!o.candidates.length) {
        box.appendChild(el('div', { class: 'note', text: 'Nessuna targa leggibile nelle foto (spesso è coperta o sfocata dal venditore).' }));
      } else {
        box.appendChild(el('div', { class: 'cands' }, o.candidates.slice(0, 4).map((c) => el('div', { class: 'link' }, [
          el('div', {}, [c.plate, el('small', {
            text: 'letta in ' + c.images.length + (c.images.length === 1 ? ' foto' : ' foto diverse') +
              (c.bestFixes ? ', ' + c.bestFixes + ' caratteri corretti: controlla sulla foto' : ''),
          })]),
          el('button', {
            class: 'act', text: 'Usa',
            onclick: () => usePlate(c.plate),
          }),
        ]))));
        box.appendChild(el('div', { class: 'note', text: 'Lettura automatica (OCR) eseguita nel tuo browser: può sbagliare, confrontala sempre con la foto.' }));
      }
    }
    return box;
  }

  async function runOcr(auto) {
    const v = state.vehicle;
    state.ocr = { running: true, done: 0, total: Math.min(v.images.length, 10), candidates: null, error: null, started: true };
    render();
    const r = await send({ type: 'ocrPlates', images: v.images });
    state.ocr = Object.assign(state.ocr, { running: false });
    if (r.ok && r.data.analyzed && r.data.errors.length === r.data.analyzed) state.ocr.error = 'impossibile scaricare le foto (' + r.data.errors[0].error + ')';
    else if (r.ok) {
      state.ocr.candidates = r.data.candidates;
      console.debug('[Scarner] testo OCR', r.data.texts);
      await chrome.storage.local.set({ [storageKeys(v.id).ocr]: { candidates: r.data.candidates, ts: Date.now() } });
      // Lettura sicura (stessa targa, senza correzioni, in almeno 2 foto): la usiamo subito.
      const best = r.data.candidates[0];
      if (auto && best && !currentPlate(effectiveVehicle()) && best.images.length >= 2 && best.bestFixes === 0) {
        await usePlate(best.plate, 'foto');
        toast('Targa ' + best.plate + ' letta dalle foto: controllala sulle immagini.');
        return;
      }
    }
    else state.ocr.error = r.error || 'sconosciuto';
    render();
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'ocrProgress' && state.ocr.running) {
      state.ocr.done = msg.done;
      state.ocr.total = msg.total;
      render();
    }
  });

  const ESITO_LABEL = { ok: '✓ OK', alert: '✗ problema', warn: '! attenzione', unknown: '? da leggere' };

  function linkRow(title, sub, btnText, onclick, disabled, service) {
    const e = service && state.esiti[service];
    const children = [el('div', {}, [title, el('small', { text: sub })])];
    const right = el('div', { style: 'display:flex;gap:4px;align-items:center;flex:0 0 auto' });
    if (e) {
      right.appendChild(el('span', {
        class: 'pill s-' + (e.status === 'unknown' ? 'todo' : e.status),
        text: (e.euro || ESITO_LABEL[e.status] || e.status),
        title: 'Salvato il ' + Core.fmtDate(new Date(e.ts)) + ' – clic per cancellare',
        style: 'cursor:pointer', onclick: () => clearEsito(service),
      }));
    } else if (service) {
      // Esito da segnare a mano (per i siti da cui non si può leggere in automatico).
      right.appendChild(el('button', { class: 'act sec', text: '✓', title: 'Segna come verificato: tutto ok', onclick: () => setEsitoManuale(service, 'ok') }));
      right.appendChild(el('button', { class: 'act sec', text: '✗', title: 'Segna come verificato: c\'è un problema', onclick: () => setEsitoManuale(service, 'alert') }));
    }
    right.appendChild(el('button', { class: 'act sec', text: btnText, onclick, disabled: !!disabled }));
    children.push(right);
    return el('div', { class: 'link' }, children);
  }

  function renderExternal(v) {
    const plate = currentPlate(v);
    const vin = currentVin(v);
    const S = Src.SOURCES;
    const recallPage = Src.recallPageFor(v.make);
    const items = [];

    items.push(linkRow('Km alle revisioni (Motorizzazione)', plate ? 'Precompila targa e tipo veicolo, tu inserisci il captcha. I km vengono letti e confrontati in automatico.' : 'Serve la targa.',
      'Verifica km', async () => {
        const r = await send({ type: 'openPrefill', service: 'revisioni', plate, listingId: v.id, vehicleType: 'AUTOVEICOLO' });
        if (!r.ok) toast('Errore: ' + r.error);
      }, !plate));
    items.push(linkRow('Veicolo rubato? (Polizia)', plate || vin ? 'Precompila targa/telaio, tu inserisci il captcha.' : 'Serve targa o telaio.',
      'Verifica furto', async () => {
        const r = await send({ type: 'openPrefill', service: 'rubati', plate, vin, listingId: v.id });
        if (!r.ok) toast('Errore: ' + r.error);
      }, !plate && !vin, 'rubati'));
    const openSvc = (service) => async () => {
      const r = await send({ type: 'openPrefill', service, plate, listingId: v.id });
      if (!r.ok) toast('Errore: ' + r.error);
    };
    items.push(linkRow('Assicurazione RCA attiva', plate ? 'Precompila la targa, tu inserisci il captcha. Esito salvato in automatico.' : 'Serve la targa.', 'Verifica', openSvc('rca'), !plate, 'rca'));
    items.push(linkRow('Classe ambientale ufficiale', 'Confrontala con "' + (v.euroClass || '?') + '" dell\'annuncio. Esito salvato in automatico.', 'Verifica', openSvc('classe'), !plate, 'classe'));
    if (recallPage) {
      items.push(linkRow('Richiami ' + v.make + ' (sito ufficiale)', vin ? 'Copia il VIN e apre la verifica del costruttore. Poi segna l\'esito con ✓ o ✗.' : 'Serve il VIN.', 'Apri', () => copyAndOpen(vin, recallPage, 'Il VIN'), false, 'richiami'));
    }
    items.push(linkRow('Richiami UNRAE', 'Ricerca per telaio, varie marche.', 'Apri', () => copyAndOpen(vin, S.unrae.url, 'Il VIN'), false, recallPage ? null : 'richiami'));
    items.push(linkRow('Richiami per modello (KBA, Germania)', 'Cerca "' + [v.make, v.modelGroup || v.model].filter(Boolean).join(' ') + '".', 'Apri', () => copyAndOpen([v.make, v.modelGroup || v.model].filter(Boolean).join(' '), S.kba.url, 'Il modello')));
    items.push(linkRow('Allerte UE (Safety Gate)', 'Categoria "Motor vehicles", marca ' + (v.make || '?') + '.', 'Apri', () => copyAndOpen([v.make, v.modelGroup || v.model].filter(Boolean).join(' '), S.safetyGate.url, 'Il modello')));
    items.push(linkRow('Decodifica VIN (NHTSA, USA)', vin ? 'Automatica: confronta marca/modello del telaio con l\'annuncio.' : 'Serve il VIN.', state.nhtsa && state.nhtsa.vin === vin ? 'Rifai' : 'Decodifica', () => decodeVin(vin, true), !vin));
    for (const p of v.partners) {
      items.push(linkRow('Report ' + p.name + ' offerto dall\'annuncio', 'Link fornito da AutoScout24: verifica tu cosa è gratuito.', 'Apri', () => openUrl(p.url)));
    }
    if (v.carpassMileageUrl) items.push(linkRow('Car-Pass (Belgio)', 'Storico km ufficiale belga.', 'Apri', () => openUrl(v.carpassMileageUrl)));

    // Inserimento manuale ultima revisione
    const dIn = el('input', { class: 'lc', type: 'date' });
    const kIn = el('input', { class: 'lc', type: 'number', placeholder: 'km ultima revisione', min: 0 });
    const addBtn = el('button', {
      class: 'act', text: 'Confronta',
      onclick: async () => {
        const km = Core.toInt(kIn.value);
        if (!dIn.value || km == null) { toast('Inserisci data e km.'); return; }
        const prev = (state.revisioni && state.revisioni.records) || [];
        state.revisioni = { plate: plate || '', records: prev.concat([{ date: dIn.value, km, esito: null }]), ts: Date.now(), source: 'manuale' };
        await chrome.storage.local.set({ [storageKeys(v.id).revisioni]: state.revisioni });
        render();
      },
    });
    const clearBtn = state.revisioni ? el('button', {
      class: 'act sec', text: 'Azzera revisioni',
      onclick: async () => { state.revisioni = null; await chrome.storage.local.remove(storageKeys(v.id).revisioni); render(); },
    }) : null;

    return el('section', {}, [
      el('h2', { text: 'Verifiche gratuite' }),
      el('div', { class: 'links' }, items),
      el('h2', { text: 'Hai già i km di una revisione o di un tagliando?', style: 'margin-top:12px' }),
      el('div', { class: 'row' }, [dIn, kIn, addBtn]),
      clearBtn,
    ]);
  }

  function renderLimits() {
    return el('section', {}, [
      el('h2', { text: 'Cosa non si può verificare gratis' }),
      el('ul', { class: 'limits' }, Src.LIMITS.map((t) => el('li', { text: t }))),
      el('div', { class: 'note', text: 'Scarner dà indizi, non certezze: prima di comprare fai vedere l\'auto da un meccanico di fiducia.' }),
    ]);
  }

  let fab, panel;
  let warmedUp = false;
  let lastSummary = '';

  // Riepilogo per il popup dell'estensione (icona nella barra di Chrome).
  function saveSummary(v, checks) {
    const summary = {
      id: v.id, title: v.title, url: location.href, plate: currentPlate(v) || null,
      lights: Core.categoryLights(checks),
      checks: checks.filter((c) => c.status !== 'info').map((c) => ({ category: c.category, status: c.status, title: c.title })),
      esiti: state.esiti,
    };
    const json = JSON.stringify(summary);
    if (json === lastSummary) return;
    lastSummary = json;
    summary.ts = Date.now();
    chrome.storage.local.set({ [storageKeys(v.id).summary]: summary });
  }

  function render() {
    shadow.querySelectorAll('.fab, .panel').forEach((n) => n.remove());
    if (!state.vehicle) return;
    const { v, checks } = computeChecks();
    const worst = checks.some((c) => c.status === 'alert') ? '#dc2626' : checks.some((c) => c.status === 'warn') ? '#f59e0b' : '#16a34a';
    fab = el('button', { class: 'fab', title: 'Scarner: verifica auto', onclick: () => { state.open = !state.open; render(); } }, [
      el('span', { class: 'dot', style: 'background:' + worst }), 'Scarner',
    ]);
    shadow.appendChild(fab);
    saveSummary(v, checks);
    if (!state.open) return;
    if (v.images && v.images.length && !currentPlate(v) && !state.ocr.started && !state.ocr.running) {
      // Nessuna targa: la cerchiamo subito nelle foto, senza aspettare il clic.
      state.ocr.started = true;
      setTimeout(() => runOcr(true), 0);
    } else if (!warmedUp && v.images && v.images.length) { warmedUp = true; send({ type: 'ocrWarmup' }); }
    panel = el('div', { class: 'panel' }, [
      el('header', {}, [
        el('h1', {}, ['Scarner ', el('span', { text: 'v' + chrome.runtime.getManifest().version, style: 'font-weight:400;opacity:.7;font-size:12px' }), el('small', { text: v.title || '' })]),
        el('button', { text: '×', title: 'Chiudi', onclick: () => { state.open = false; render(); } }),
      ]),
      el('section', {}, [renderSummary(checks)]),
      renderChecks(checks),
      renderIdInputs(v),
      renderExternal(v),
      renderData(v),
      renderLimits(),
    ]);
    shadow.appendChild(panel);
  }

  async function decodeVin(vin, force) {
    if (!vin || vin.length !== 17) return;
    if (!force && state.nhtsa && state.nhtsa.vin === vin) return;
    const r = await send({ type: 'decodeVin', vin });
    if (!r.ok) { toast('NHTSA non raggiungibile: ' + r.error); return; }
    state.nhtsa = { vin, result: r.data, ts: Date.now() };
    await chrome.storage.local.set({ [storageKeys(state.vehicle.id).nhtsa]: state.nhtsa });
    render();
  }

  // -------------------------------------------------------------------------
  // Avvio e gestione navigazione SPA
  // -------------------------------------------------------------------------

  async function init() {
    if (state.url === location.href) return;
    state.url = location.href;
    if (!listingIdFromUrl(location.href)) { state.vehicle = null; render(); return; }
    const v = await loadVehicle();
    state.vehicle = v;
    if (!v) { render(); return; }
    await loadStored(v.id);
    if (!document.getElementById('scarner-root')) document.documentElement.appendChild(host);
    render();
    const vin = currentVin(effectiveVehicle());
    if (vin && vin.length === 17 && Core.analyzeVin(vin).valid) decodeVin(vin, false);
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !state.vehicle) return;
    const k = storageKeys(state.vehicle.id);
    const plate = currentPlate(effectiveVehicle());
    const byPlate = plate && changes['revisioni-plate:' + plate];
    const change = changes[k.revisioni] || byPlate;
    if (change && change.newValue) {
      state.revisioni = change.newValue;
      state.open = true;
      render();
    }
    const esitiChange = changes[k.esiti] || (plate && changes['esiti-plate:' + plate]);
    if (esitiChange && esitiChange.newValue) {
      for (const [svc, e] of Object.entries(esitiChange.newValue)) {
        if (!state.esiti[svc] || (e.ts || 0) >= (state.esiti[svc].ts || 0)) state.esiti[svc] = e;
      }
      state.open = true;
      render();
    }
  });

  // Quando si torna sulla scheda dell'annuncio, ricarica i dati salvati (revisioni lette nel frattempo).
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || !state.vehicle) return;
    await loadStored(state.vehicle.id);
    render();
  });

  init();
  setInterval(init, 1000);
})();
