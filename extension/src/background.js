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
  const listingId = (pending && pending.listingId) || msg.listingId;
  if (!listingId) return { saved: false };
  await chrome.storage.local.set({
    ['revisioni:' + listingId]: { plate: msg.plate, records: msg.records, ts: Date.now(), source: 'portale' },
  });
  if (pending && pending.sourceTabId != null) {
    try { await chrome.tabs.update(pending.sourceTabId, { active: true }); } catch (e) { /* tab chiusa */ }
  }
  return { saved: true, listingId };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const handlers = {
    decodeVin: () => decodeVin(msg.vin),
    openPrefill: () => openPrefill(msg, sender),
    getPending: () => takePending(msg.service),
    saveRevisioni: () => saveRevisioni(msg),
  };
  const h = handlers[msg && msg.type];
  if (!h) return false;
  h().then((data) => sendResponse({ ok: true, data }), (err) => sendResponse({ ok: false, error: String(err && err.message || err) }));
  return true; // risposta asincrona
});
