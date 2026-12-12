/*
 * Scarner - riconoscimento della targa nelle foto, tutto in locale con Tesseract.js (Apache 2.0).
 * Le foto vengono scaricate dal CDN di AutoScout24, elaborate qui e mai inviate altrove.
 */
'use strict';

const Core = globalThis.ScarnerCore;
const MAX_IMAGES = 10;
const POOL_SIZE = Math.min(2, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
let poolPromise = null;

function createOne() {
  return Tesseract.createWorker('eng', 1 /* OEM LSTM */, {
    workerPath: chrome.runtime.getURL('vendor/tesseract/worker.min.js'),
    corePath: chrome.runtime.getURL('vendor/tesseract/tesseract-core-simd-lstm.wasm.js'),
    langPath: chrome.runtime.getURL('vendor/tesseract/lang'),
    workerBlobURL: false,
    cacheMethod: 'none',
    gzip: true,
  }).then(async (w) => {
    await w.setParameters({ tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 ' });
    return w;
  });
}

// Più worker in parallelo: le foto vengono analizzate due alla volta.
function getPool() {
  if (!poolPromise) {
    poolPromise = Promise.all(Array.from({ length: POOL_SIZE }, createOne))
      .catch((e) => { poolPromise = null; throw e; });
  }
  return poolPromise;
}

async function loadBitmap(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('foto non scaricabile (' + res.status + ')');
  return createImageBitmap(await res.blob());
}

/** Ritaglia, ingrandisce, converte in scala di grigi e aumenta il contrasto. Coordinate in pixel. */
async function cropToBlob(bmp, sx, sy, sw, sh, targetH) {
  sx = Math.max(0, Math.round(sx)); sy = Math.max(0, Math.round(sy));
  sw = Math.min(bmp.width - sx, Math.round(sw)); sh = Math.min(bmp.height - sy, Math.round(sh));
  const scale = targetH ? Math.max(1, targetH / sh) : 1;
  const canvas = new OffscreenCanvas(Math.round(sw * scale), Math.round(sh * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    let g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    g = Math.max(0, Math.min(255, (g - 128) * 1.6 + 128));
    d[i] = d[i + 1] = d[i + 2] = g;
  }
  ctx.putImageData(img, 0, 0);
  return canvas.convertToBlob({ type: 'image/png' });
}

const DETECT_W = 640;

/** Cerca nella foto i rettangoli chiari con proporzioni da targa. */
function detectRegions(bmp) {
  const scale = DETECT_W / bmp.width;
  const w = DETECT_W;
  const h = Math.round(bmp.height * scale);
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const gray = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; j < gray.length; i += 4, j++) gray[j] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  return ScarnerPlateDetect.findPlateRegions(gray, w, h, { maxRegions: 4 })
    .map((r) => ({ x: r.x / scale, y: r.y / scale, w: r.w / scale, h: r.h / scale }));
}

async function ocr(worker, blob, psm) {
  await worker.setParameters({ tessedit_pageseg_mode: psm });
  const { data } = await worker.recognize(blob);
  return data.text || '';
}

async function analyzeImage(worker, url, texts) {
  const cands = [];
  const bmp = await loadBitmap(url);
  try {
    const regions = detectRegions(bmp);
    // 1) zone che sembrano targhe, lette come singola riga di testo
    for (const r of regions) {
      const blob = await cropToBlob(bmp, r.x - r.w * 0.06, r.y - r.h * 0.15, r.w * 1.12, r.h * 1.3, 110);
      const t = await ocr(worker, blob, '7');
      texts.push(t);
      cands.push(...Core.plateCandidatesFromOcr(t));
      if (cands.some((c) => c.fixes === 0)) break; // targa pulita trovata: inutile leggere le altre zone
    }
    // 2) ripiego (più lento): fascia centrale-bassa, solo se non c'è nessun riquadro da targa
    if (!regions.length) {
      const blob = await cropToBlob(bmp, bmp.width * 0.15, bmp.height * 0.4, bmp.width * 0.7, bmp.height * 0.55, 0);
      const t = await ocr(worker, blob, '6');
      texts.push(t);
      cands.push(...Core.plateCandidatesFromOcr(t));
    }
  } finally {
    bmp.close();
  }
  return cands;
}

async function ocrPlates(images, tabId) {
  const list = (images || []).slice(0, MAX_IMAGES);
  const pool = await getPool();
  const perImage = new Array(list.length).fill(null).map(() => []);
  const errors = [];
  const texts = [];
  let next = 0;
  let done = 0;
  let stop = false;
  const progress = () => chrome.runtime.sendMessage({ type: 'ocrProgress', tabId, done, total: list.length });
  progress();

  // Ogni worker prende la prossima foto libera. Ci fermiamo appena una targa
  // è stata letta senza correzioni in due foto diverse.
  await Promise.all(pool.map(async (worker) => {
    while (!stop && next < list.length) {
      const i = next++;
      try {
        perImage[i] = await analyzeImage(worker, list[i], texts);
      } catch (e) {
        errors.push({ image: i, error: String(e && e.message || e) });
      }
      done++;
      progress();
      const best = Core.rankPlateCandidates(perImage)[0];
      if (best && best.images.length >= 2 && best.bestFixes === 0) stop = true;
    }
  }));
  return { candidates: Core.rankPlateCandidates(perImage), analyzed: done, errors, texts, stoppedEarly: stop };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen') return false;
  if (msg.type === 'warmup') { getPool().then(() => sendResponse({ ok: true }), (e) => sendResponse({ ok: false, error: String(e) })); return true; }
  if (msg.type !== 'ocrPlates') return false;
  ocrPlates(msg.images, msg.tabId).then(
    (data) => sendResponse({ ok: true, data }),
    (err) => sendResponse({ ok: false, error: String(err && err.message || err) })
  );
  return true;
});
