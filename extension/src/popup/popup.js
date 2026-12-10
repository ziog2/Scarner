/* Scarner - popup: riepilogo dell'annuncio aperto nella scheda attiva, con gli esiti salvati. */
'use strict';

const UUID_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
const LIGHTS = { km: 'Km', sinistri: 'Sinistri', documenti: 'Furto/RCA', identita: 'Identità', richiami: 'Richiami', prezzo: 'Prezzo' };
const ICON = { alert: '!', warn: '?', ok: '✓', todo: '…' };
const ESITI = { rubati: 'Furto (Polizia)', rca: 'Assicurazione RCA', classe: 'Classe ambientale', richiami: 'Richiami' };

function el(tag, attrs, children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else e.setAttribute(k, v);
  }
  for (const c of [].concat(children || [])) if (c != null) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  return e;
}

function help() {
  return [
    el('p', {}, ['Apri un annuncio su AutoScout24: in basso a destra compare il pulsante ', el('b', { text: 'Scarner' }), '.']),
    el('ol', {}, [
      el('li', { text: 'I controlli sui dati dell\'annuncio partono da soli.' }),
      el('li', { text: 'Inserisci targa e telaio, o cercali nelle foto.' }),
      el('li', { text: 'Usa le verifiche gratuite: tu scrivi solo il captcha, gli esiti vengono salvati.' }),
    ]),
    el('small', { text: 'Gratis, nessun account. I dati restano nel tuo browser.' }),
  ];
}

(async () => {
  const main = document.getElementById('main');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const m = tab && tab.url && /autoscout24\./.test(tab.url) && tab.url.match(UUID_RE);
  const key = m && 'summary:' + m[1].toLowerCase();
  const sum = key && (await chrome.storage.local.get(key))[key];
  if (!sum) { help().forEach((n) => main.appendChild(n)); return; }

  document.getElementById('sub').textContent = sum.title + (sum.plate ? ' · ' + sum.plate : '');
  main.appendChild(el('div', { class: 'lights' }, Object.keys(LIGHTS).filter((k) => sum.lights[k]).map((k) =>
    el('span', { class: 'light' }, [el('i', { class: 'l-' + sum.lights[k] }), LIGHTS[k]]))));

  const esiti = Object.entries(sum.esiti || {});
  main.appendChild(el('h2', { text: 'Verifiche salvate' }));
  if (!esiti.length) main.appendChild(el('div', { class: 'note', text: 'Nessuna ancora.' }));
  else {
    main.appendChild(el('ul', {}, esiti.map(([svc, e]) => {
      const st = e.status === 'unknown' ? 'todo' : e.status;
      const label = e.euro || ({ ok: 'ok', alert: 'problema', warn: 'attenzione', todo: 'da leggere' })[st] || st;
      return el('li', { class: 's-' + st }, [el('b', { text: ICON[st] || '·' }),
        (ESITI[svc] || svc) + ': ' + label + ' (' + new Date(e.ts).toLocaleDateString('it-IT') + ')']);
    })));
  }

  const open = (sum.checks || []).filter((c) => c.status === 'alert' || c.status === 'warn' || c.status === 'todo');
  main.appendChild(el('h2', { text: 'Da guardare' }));
  const order = { alert: 0, warn: 1, todo: 2 };
  open.sort((a, b) => order[a.status] - order[b.status]);
  main.appendChild(el('ul', {}, open.slice(0, 10).map((c) => el('li', { class: 's-' + c.status }, [el('b', { text: ICON[c.status] }), c.title]))));
  main.appendChild(el('p', { class: 'note', text: 'Dettagli completi nel pannello Scarner sulla pagina.' }));
})();
