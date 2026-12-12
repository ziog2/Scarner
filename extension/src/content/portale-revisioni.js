/*
 * Scarner - Portale dell'Automobilista, "Verifica revisioni effettuate".
 * Precompila tipo veicolo e targa. Il CAPTCHA va inserito dall'utente: non viene aggirato.
 * Quando compaiono i risultati, legge data e km delle revisioni e li passa all'annuncio.
 */
(function () {
  'use strict';
  const Core = globalThis.ScarnerCore;
  if (!Core || window.__scarnerPortale) return;
  window.__scarnerPortale = true;

  let pending = null;
  let lastSent = '';

  function send(msg) {
    return new Promise((resolve) => chrome.runtime.sendMessage(msg, (r) => resolve(r || { ok: false })));
  }

  function setReactValue(input, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function banner(text, color) {
    let b = document.getElementById('scarner-banner');
    if (!b) {
      b = document.createElement('div');
      b.id = 'scarner-banner';
      b.style.cssText = 'position:fixed;bottom:0;left:0;right:0;pointer-events:none;z-index:2147483647;padding:10px 16px;font:600 14px system-ui,sans-serif;color:#fff;text-align:center;box-shadow:0 2px 8px rgba(0,0,0,.2)';
      document.documentElement.appendChild(b);
    }
    if (b.textContent === text) return; // evita cicli con il MutationObserver
    b.style.background = color || '#1f2937';
    b.textContent = text;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function vehicleTypeValue() {
    const v = document.querySelector('.SelectComponent__select-valueInput');
    return v ? v.value.trim().toUpperCase() : '';
  }

  // Il menu è un componente React: bisogna prima aprirlo e poi premere sull'opzione.
  async function selectVehicleType(type) {
    for (let i = 0; i < 3 && vehicleTypeValue() !== type; i++) {
      const sel = document.getElementById('Select') || document.querySelector('.SelectComponent__select');
      if (!sel) return false;
      sel.click();
      await sleep(200);
      const li = [...document.querySelectorAll('.SelectComponent__select__optionsUl-li')]
        .find((o) => o.textContent.trim().toUpperCase() === type);
      // L'opzione reagisce a mousedown (non a click).
      if (li) li.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      await sleep(200);
    }
    return vehicleTypeValue() === type;
  }

  async function fill() {
    const plateInput = document.querySelector('input[placeholder^="Targa"]');
    if (!plateInput) return false;
    const typeOk = await selectVehicleType(pending.vehicleType || 'AUTOVEICOLO');
    setReactValue(plateInput, pending.plate);
    const captcha = document.querySelector('input[placeholder*="captcha" i]');
    if (captcha) captcha.focus();
    banner('Scarner: targa ' + pending.plate + ' inserita' + (typeOk ? '' : ' (scegli tu "' + (pending.vehicleType || 'AUTOVEICOLO') + '" come tipologia)') +
      '. Scrivi il captcha, premi "Valida" e poi "Avvia Ricerca": i km verranno letti in automatico.');
    return true;
  }

  // Risultati: tabella react-table con colonne "Data revisione", "Esito revisione",
  // "Km rilevati dall'operatore", "Targa alla revisione", divisa in pagine.
  const collected = new Map();
  let collectedPlate = null;

  function readTables() {
    const records = [];
    let tables = 0;
    for (const t of document.querySelectorAll('table')) {
      tables++;
      const rows = [...t.querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('th,td')].map((c) => c.innerText.trim()));
      records.push(...Core.parseRevisioniRows(rows));
    }
    return { records, tables };
  }

  function searchedPlate() {
    // "Tipologia veicolo : X"  "Targa ricercata : AB123CD"
    const data = [...document.querySelectorAll('.RevisioniResults__data')].map((e) => e.textContent.trim());
    const p = data.map(Core.normalizePlate).find((x) => Core.isItalianPlate(x) || /^[A-Z0-9]{5,8}$/.test(x));
    if (p) return p;
    const input = document.querySelector('input[placeholder^="Targa"]');
    return input && input.value ? Core.normalizePlate(input.value) : (pending && pending.plate) || null;
  }

  function nextPageButton() {
    const btn = document.querySelector('.TablePagination__PageNav.bi-chevron-right');
    return btn && !btn.disabled ? btn : null;
  }

  let paging = false;

  async function scanResults() {
    const hasResults = !!document.querySelector('.RevisioniResults');
    const plateNow = hasResults ? searchedPlate() : null;
    if (plateNow && plateNow !== collectedPlate) { collected.clear(); collectedPlate = plateNow; }
    const { records, tables } = readTables();
    let recs = records;
    if (!recs.length && hasResults) recs = Core.parseRevisioniText((document.querySelector('.RevisioniResults') || document.body).innerText);
    for (const r of recs) collected.set(r.date + '|' + r.km, r);

    // Le revisioni sono divise in pagine: le scorriamo tutte.
    const next = nextPageButton();
    if (hasResults && next && !paging) {
      paging = true;
      next.click();
      setTimeout(() => { paging = false; scanResults(); }, 500);
      return;
    }
    if (paging) return;

    const noResults = /nessuna revisione|nessun risultato|non sono presenti revisioni|informazione non disponibile/i.test(document.body.innerText);
    if (!hasResults && !noResults) return;
    if (hasResults && !collected.size) {
      banner('Scarner: ho trovato i risultati ma non sono riuscito a leggere i km (' + tables + ' tabelle). Inseriscili a mano nel pannello dell\'annuncio e segnalaci il problema.', '#b45309');
      return;
    }
    const all = [...collected.values()].sort((a, b) => a.date.localeCompare(b.date));
    const plate = searchedPlate();
    const key = plate + JSON.stringify(all);
    if (key === lastSent) return;
    lastSent = key;
    const r = await send({ type: 'saveRevisioni', plate, records: all, listingId: pending && pending.listingId });
    if (r.ok) {
      banner(all.length
        ? 'Scarner: lette ' + all.length + ' revisioni di ' + plate + ', ultima ' + Core.fmtKm(all[all.length - 1].km) + '. Torna sull\'annuncio: il confronto è già fatto.'
        : 'Scarner: nessuna revisione registrata per ' + plate + '.', '#166534');
    } else {
      banner('Scarner: errore nel salvataggio dei km (' + (r.error || 'sconosciuto') + ').', '#b91c1c');
    }
  }

  async function start() {
    const r = await send({ type: 'getPending', service: 'revisioni' });
    pending = r.ok ? r.data : null;
    // La lettura dei risultati funziona anche se la pagina è stata aperta a mano.
    new MutationObserver(() => { clearTimeout(start._t); start._t = setTimeout(scanResults, 400); })
      .observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    if (!pending || !pending.plate) {
      banner('Scarner attivo: dopo la ricerca leggerò i km delle revisioni e li confronterò con l\'annuncio.');
      return;
    }
    for (let tries = 0; tries < 40; tries++) {
      if (await fill()) break;
      await sleep(250);
    }
  }

  start();
})();
