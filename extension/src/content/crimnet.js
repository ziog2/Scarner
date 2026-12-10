/*
 * Scarner - Polizia di Stato, ricerca veicoli rubati o smarriti.
 * Precompila targa e/o telaio (il CAPTCHA va inserito dall'utente) e salva l'esito della ricerca.
 */
(function () {
  'use strict';
  const Core = globalThis.ScarnerCore;
  if (!Core || window.__scarnerCrimnet) return;
  window.__scarnerCrimnet = true;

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

  let pending = null;
  let lastSaved = '';

  function watchResult() {
    const box = document.getElementById('risultato');
    if (!box) return;
    new MutationObserver(() => {
      const text = box.innerText.trim();
      if (!text || text === lastSaved) return;
      const r = Core.classifyRubati(text);
      if (!r) return;
      lastSaved = text;
      const plate = Core.normalizePlate(document.getElementById('targa').value) || (pending && pending.plate) || null;
      chrome.runtime.sendMessage({ type: 'saveEsito', service: 'rubati', plate, esito: r }, (res) => {
        if (!res || !res.ok) return;
        const msg = r.status === 'ok' ? 'non risulta rubata' : r.status === 'alert' ? 'ATTENZIONE: risulta segnalata' : 'esito salvato, controllalo nel pannello';
        banner('Scarner: ' + msg + '. Esito salvato nell\'annuncio.', r.status === 'alert' ? '#b91c1c' : '#166534');
      });
    }).observe(box, { childList: true, subtree: true, characterData: true });
  }

  chrome.runtime.sendMessage({ type: 'getPending', service: 'rubati' }, (r) => {
    pending = r && r.ok ? r.data : null;
    watchResult();
    if (!pending) return;
    const targa = document.getElementById('targa');
    const telaio = document.getElementById('telaio');
    if (targa && pending.plate) targa.value = pending.plate;
    if (telaio && pending.vin) telaio.value = pending.vin;
    const captcha = document.getElementById('codice');
    if (captcha) captcha.focus();
    banner('Scarner: dati inseriti. Scrivi il captcha e premi "Cerca": l\'esito verrà salvato in automatico.');
  });
})();
