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
      b.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483647;padding:10px 16px;font:600 14px system-ui,sans-serif;color:#fff;text-align:center;box-shadow:0 2px 8px rgba(0,0,0,.2)';
      document.documentElement.appendChild(b);
    }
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

  function readTables() {
    const records = [];
    for (const t of document.querySelectorAll('table')) {
      const rows = [...t.querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('th,td')].map((c) => c.innerText.trim()));
      records.push(...Core.parseRevisioniRows(rows));
    }
    return records;
  }

  async function scanResults() {
    if (!pending) return;
    let records = readTables();
    if (!records.length) {
      const main = document.getElementById('root') || document.body;
      records = Core.parseRevisioniText(main.innerText);
    }
    const noResults = /nessuna revisione|nessun risultato|non sono presenti revisioni/i.test(document.body.innerText);
    if (!records.length && !noResults) return;
    const key = JSON.stringify(records);
    if (key === lastSent) return;
    lastSent = key;
    const r = await send({ type: 'saveRevisioni', plate: pending.plate, records, listingId: pending.listingId });
    if (r.ok && r.data && r.data.saved) {
      banner(records.length
        ? 'Scarner: lette ' + records.length + ' revisioni, ultima a ' + Core.fmtKm(records.map((x) => x.km).sort((a, b) => b - a)[0]) + '. Torna all\'annuncio per il confronto.'
        : 'Scarner: nessuna revisione registrata per questa targa.', '#166534');
    }
  }

  async function start() {
    const r = await send({ type: 'getPending', service: 'revisioni' });
    pending = r.ok ? r.data : null;
    if (!pending || !pending.plate) return;
    for (let tries = 0; tries < 40; tries++) {
      if (await fill()) break;
      await sleep(250);
    }
    new MutationObserver(() => { clearTimeout(start._t); start._t = setTimeout(scanResults, 400); })
      .observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  }

  start();
})();
