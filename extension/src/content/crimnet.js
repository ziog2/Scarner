/*
 * Scarner - Polizia di Stato, ricerca veicoli rubati o smarriti.
 * Precompila targa e/o telaio. Il CAPTCHA va inserito dall'utente.
 */
(function () {
  'use strict';
  if (window.__scarnerCrimnet) return;
  window.__scarnerCrimnet = true;

  chrome.runtime.sendMessage({ type: 'getPending', service: 'rubati' }, (r) => {
    const p = r && r.ok ? r.data : null;
    if (!p) return;
    const targa = document.getElementById('targa');
    const telaio = document.getElementById('telaio');
    if (targa && p.plate) targa.value = p.plate;
    if (telaio && p.vin) telaio.value = p.vin;
    const captcha = document.getElementById('codice');
    if (captcha) captcha.focus();
    const b = document.createElement('div');
    b.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483647;padding:10px 16px;font:600 14px system-ui,sans-serif;color:#fff;background:#1f2937;text-align:center';
    b.textContent = 'Scarner: dati inseriti. Scrivi il captcha e premi "Cerca".';
    document.documentElement.appendChild(b);
  });
})();
