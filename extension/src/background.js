/*
 * Scarner - service worker.
 * - Decodifica VIN tramite NHTSA vPIC (API pubblica e gratuita, nessuna chiave).
 * - Apre i servizi pubblici con i dati da precompilare (il captcha resta all'utente).
 */
'use strict';

const PENDING_TTL_MS = 15 * 60 * 1000;

const SERVICE_URLS = {
  revisioni: 'https://www.ilportaledellautomobilista.it/interrogazionistoricorevisioni/spa/',
  rubati: 'https://crimnet.dcpc.interno.gov.it/crimnet/ricerca-targhe-telai-rubati-smarriti',
  rca: 'https://www.ilportaledellautomobilista.it/web/portale-automobilista/ext/verifica-copertura-rc',
  classe: 'https://www.ilportaledellautomobilista.it/web/portale-automobilista/ext/verifica-classe-ambientale-veicolo',
};

async function decodeVin(vin) {
  const url = 'https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/' + encodeURIComponent(vin) + '?format=json';
  const res = await fetch(url);
  if (!res.ok) throw new Error('NHTSA ha risposto ' + res.status);
  const json = await res.json();
  return (json.Results && json.Results[0]) || null;
}

async function openPrefill(msg, sender) {
  const url = SERVICE_URLS[msg.service];
  if (!url) throw new Error('Servizio sconosciuto: ' + msg.service);
  await chrome.storage.local.set({
    ['pending:' + msg.service]: {
      plate: msg.plate || null,
      vin: msg.vin || null,
      vehicleType: msg.vehicleType || 'AUTOVEICOLO',
      listingId: msg.listingId || null,
      sourceTabId: sender.tab ? sender.tab.id : null,
      ts: Date.now(),
    },
  });
  const tab = await chrome.tabs.create({ url, index: sender.tab ? sender.tab.index + 1 : undefined });
  return { tabId: tab.id };
}

async function takePending(service) {
  const key = 'pending:' + service;
  const data = (await chrome.storage.local.get(key))[key];
  if (!data || Date.now() - data.ts > PENDING_TTL_MS) return null;
  return data;
}

async function saveRevisioni(msg) {
  const pending = await takePending('revisioni');
  const record = { plate: msg.plate, records: msg.records, ts: Date.now(), source: 'portale' };
  const toSave = {};
  // Salvato per targa: così il confronto funziona anche se il portale è stato aperto a mano.
  if (msg.plate) toSave['revisioni-plate:' + msg.plate] = record;
  const listingId = (pending && pending.plate === msg.plate && pending.listingId) || msg.listingId;
  if (listingId) toSave['revisioni:' + listingId] = record;
  await chrome.storage.local.set(toSave);
  if (pending && pending.sourceTabId != null) {
    try { await chrome.tabs.update(pending.sourceTabId, { active: true }); } catch (e) { /* tab chiusa */ }
  }
  return { saved: true, listingId: listingId || null };
}

/**
 * Salva l'esito di una verifica (furto, RCA, classe ambientale, richiami).
 * Arriva dalle pagine dei servizi (lettura automatica) o dal pannello (segnato a mano).
 */
async function saveEsito(msg) {
  const pending = msg.listingId ? null : await takePending(msg.service);
  const listingId = msg.listingId || (pending && pending.listingId) || null;
  const plate = msg.plate || (pending && pending.plate) || null;
  const esito = Object.assign({ ts: Date.now(), source: msg.source || 'servizio' }, msg.esito);
  const keys = [];
  if (listingId) keys.push('esiti:' + listingId);
  if (plate) keys.push('esiti-plate:' + plate);
  const cur = await chrome.storage.local.get(keys);
  const toSave = {};
  for (const k of keys) toSave[k] = Object.assign({}, cur[k], { [msg.service]: esito });
  await chrome.storage.local.set(toSave);
  return { saved: keys.length > 0, listingId };
}

// ---------------------------------------------------------------------------
// OCR targa: Tesseract.js gira in un documento offscreen (serve per i Web Worker).
// ---------------------------------------------------------------------------

let creatingOffscreen = null;

async function ensureOffscreen() {
  const url = chrome.runtime.getURL('src/offscreen/ocr.html');
  const existing = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] });
  if (existing.length) return true;
  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen.createDocument({
      url: 'src/offscreen/ocr.html',
      reasons: ['WORKERS'],
      justification: 'Riconoscimento della targa nelle foto dell\'annuncio con Tesseract.js (OCR locale).',
    }).finally(() => { creatingOffscreen = null; });
  }
  await creatingOffscreen;
  return true;
}

async function ocrPlates(msg, sender) {
  await ensureOffscreen();
  const tabId = sender.tab ? sender.tab.id : null;
  const r = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'ocrPlates', images: msg.images, tabId });
  if (!r || !r.ok) throw new Error((r && r.error) || 'OCR non disponibile');
  return r.data;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.target === 'offscreen') return false; // gestito dal documento offscreen
  if (msg && msg.type === 'ocrProgress') {
    if (msg.tabId != null) chrome.tabs.sendMessage(msg.tabId, msg).catch(() => {});
    return false;
  }
  const handlers = {
    decodeVin: () => decodeVin(msg.vin),
    openPrefill: () => openPrefill(msg, sender),
    getPending: () => takePending(msg.service),
    saveRevisioni: () => saveRevisioni(msg),
    ocrPlates: () => ocrPlates(msg, sender),
    ocrWarmup: () => ensureOffscreen().then(() => chrome.runtime.sendMessage({ target: 'offscreen', type: 'warmup' })),
    saveEsito: () => saveEsito(msg),
  };
  const h = handlers[msg && msg.type];
  if (!h) return false;
  h().then((data) => sendResponse({ ok: true, data }), (err) => sendResponse({ ok: false, error: String(err && err.message || err) }));
  return true; // risposta asincrona
});
