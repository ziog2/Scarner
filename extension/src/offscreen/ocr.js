/*
 * Scarner - riconoscimento della targa nelle foto, tutto in locale con Tesseract.js (Apache 2.0).
 * Le foto vengono scaricate dal CDN di AutoScout24, elaborate qui e mai inviate altrove.
 */
'use strict';

const Core = globalThis.ScarnerCore;
const MAX_IMAGES = 10;
let workerPromise = null;

function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const w = await Tesseract.createWorker('eng', 1 /* OEM LSTM */, {
        workerPath: chrome.runtime.getURL('vendor/tesseract/worker.min.js'),
        corePath: chrome.runtime.getURL('vendor/tesseract/tesseract-core-simd-lstm.wasm.js'),
        langPath: chrome.runtime.getURL('vendor/tesseract/lang'),
        workerBlobURL: false,
        cacheMethod: 'none',
        gzip: true,
      });
      await w.setParameters({
        tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 ',
      });
      return w;
    })().catch((e) => { workerPromise = null; throw e; });
  }
  return workerPromise;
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

async function ocrPlates(images, tabId) {
  const list = (images || []).slice(0, MAX_IMAGES);
  const worker = await getWorker();
  const perImage = [];
  const errors = [];
  const texts = [];
  for (let i = 0; i < list.length; i++) {
    chrome.runtime.sendMessage({ type: 'ocrProgress', tabId, done: i, total: list.length });
    const cands = [];
    try {
      const bmp = await loadBitmap(list[i]);
      // 1) zone che sembrano targhe, lette come singola riga di testo
      for (const r of detectRegions(bmp)) {
        const blob = await cropToBlob(bmp, r.x - r.w * 0.06, r.y - r.h * 0.15, r.w * 1.12, r.h * 1.3, 110);
        const t = await ocr(worker, blob, '7');
        texts.push(t);
        cands.push(...Core.plateCandidatesFromOcr(t));
      }
      // 2) ripiego: fascia centrale-bassa della foto, dove di solito sta la targa
      if (!cands.length) {
        const blob = await cropToBlob(bmp, bmp.width * 0.15, bmp.height * 0.4, bmp.width * 0.7, bmp.height * 0.55, 0);
        const t = await ocr(worker, blob, '6');
        texts.push(t);
        cands.push(...Core.plateCandidatesFromOcr(t));
      }
      bmp.close();
    } catch (e) {
      errors.push({ image: i, error: String(e && e.message || e) });
    }
    perImage.push(cands);
  }
  chrome.runtime.sendMessage({ type: 'ocrProgress', tabId, done: list.length, total: list.length });
  return { candidates: Core.rankPlateCandidates(perImage), analyzed: list.length, errors, texts };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen' || msg.type !== 'ocrPlates') return false;
  ocrPlates(msg.images, msg.tabId).then(
    (data) => sendResponse({ ok: true, data }),
    (err) => sendResponse({ ok: false, error: String(err && err.message || err) })
  );
  return true;
});
