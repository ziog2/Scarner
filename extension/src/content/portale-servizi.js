/*
 * Scarner - Portale dell'Automobilista: verifica copertura RCA e classe ambientale.
 * Precompila tipo veicolo e targa (il CAPTCHA resta all'utente) e, dopo la ricerca, salva l'esito.
 */
(function () {
  'use strict';
  const Core = globalThis.ScarnerCore;
  if (!Core || window.__scarnerServizi) return;
  window.__scarnerServizi = true;

  const service = /verifica-copertura-rc/.test(location.pathname) ? 'rca'
    : /verifica-classe-ambientale/.test(location.pathname) ? 'classe' : null;
  if (!service) return;
  const FLAG = 'scarner-submitted-' + service;

  function banner(text, color) {
    let b = document.getElementById('scarner-banner');
    if (!b) {
      b = document.createElement('div');
      b.id = 'scarner-banner';
      b.style.cssText = 'position:fixed;bottom:0;left:0;right:0;pointer-events:none;z-index:2147483647;padding:10px 16px;font:600 14px system-ui,sans-serif;color:#fff;text-align:center';
      document.documentElement.appendChild(b);
    }
    b.style.background = color || '#1f2937';
    b.textContent = text;
  }

  function send(msg) {
    return new Promise((resolve) => chrome.runtime.sendMessage(msg, (r) => resolve(r || { ok: false })));
  }

  function mainText() {
    const c = document.querySelector('#content, #main-content, .portlet-body') || document.body;
    return c.innerText;
  }

  async function readResult(plate) {
    const text = mainText();
    let esito = null;
    if (service === 'rca') {
      esito = Core.classifyRca(text);
    } else {
      const euro = Core.extractEuroClass(text);
      if (euro) esito = { status: 'ok', euro, detail: 'Classe registrata in Motorizzazione: ' + euro };
    }
    if (!esito) return false;
    const r = await send({ type: 'saveEsito', service, plate, esito });
    if (r.ok) banner('Scarner: esito salvato nell\'annuncio (' + (esito.euro || (esito.status === 'ok' ? 'assicurata' : 'NON assicurata')) + ').', esito.status === 'ok' ? '#166534' : '#b45309');
    return true;
  }

  async function start() {
    // Dopo l'invio del modulo la pagina si ricarica: leggiamo il risultato.
    const submitted = sessionStorage.getItem(FLAG);
    if (submitted) {
      sessionStorage.removeItem(FLAG);
      if (await readResult(submitted)) return;
    }
    const r = await send({ type: 'getPending', service });
    const pending = r.ok ? r.data : null;
    const targa = document.getElementById('targa');
    const tipo = document.getElementById('tipoVeicolo');
    // RCA: primo passaggio con la scelta "Veicolo / Ciclomotore".
    if (!targa && pending) {
      const veicolo = document.querySelector('input[type="submit"][name="veicolo"]');
      if (veicolo && !sessionStorage.getItem('scarner-step-' + service)) {
        sessionStorage.setItem('scarner-step-' + service, '1');
        veicolo.click();
      }
      return;
    }
    sessionStorage.removeItem('scarner-step-' + service);
    if (!targa) return;
    const form = targa.form;
    if (form) form.addEventListener('submit', () => sessionStorage.setItem(FLAG, Core.normalizePlate(targa.value)));
    if (!pending || !pending.plate) return;
    if (tipo && !tipo.value) { tipo.value = 'A'; tipo.dispatchEvent(new Event('change', { bubbles: true })); }
    if (!targa.value) targa.value = pending.plate;
    const captcha = document.getElementById('captcha');
    if (captcha) captcha.focus();
    banner('Scarner: targa ' + pending.plate + ' inserita. Scrivi il captcha e premi "Ricerca": l\'esito verrà salvato in automatico.');
  }

  start();
})();
