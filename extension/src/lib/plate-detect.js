/*
 * Scarner - ricerca delle zone che sembrano una targa in una foto (senza librerie).
 * Le targhe europee sono rettangoli chiari con proporzioni circa 4,7:1 e caratteri scuri
 * all'interno: cerchiamo regioni chiare connesse con quella forma, poi le passiamo all'OCR.
 */
(function (root) {
  'use strict';

  /**
   * @param {Uint8ClampedArray|number[]} gray luminanza 0-255, riga per riga
   * @param {number} width
   * @param {number} height
   * @returns {{x:number,y:number,w:number,h:number,score:number}[]} riquadri candidati, migliori prima
   */
  function findPlateRegions(gray, width, height, opts) {
    opts = opts || {};
    const maxRegions = opts.maxRegions || 6;
    const n = width * height;

    // Soglia adattiva: i pixel più chiari dell'immagine (la targa è quasi bianca).
    const hist = new Uint32Array(256);
    for (let i = 0; i < n; i++) hist[gray[i]]++;
    let acc = 0;
    let p80 = 255;
    for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= n * 0.2) { p80 = v; break; } }
    const thresholds = [...new Set([Math.max(120, Math.min(200, p80)), 170, 140])];

    const regions = [];
    for (const thr of thresholds) {
      const label = new Int32Array(n);
      const stack = new Int32Array(n);
      let next = 1;
      for (let start = 0; start < n; start++) {
        if (label[start] || gray[start] < thr) continue;
        let sp = 0;
        stack[sp++] = start;
        label[start] = next;
        let minX = width, minY = height, maxX = 0, maxY = 0, count = 0;
        while (sp) {
          const p = stack[--sp];
          const x = p % width;
          const y = (p - x) / width;
          count++;
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
          if (x > 0 && !label[p - 1] && gray[p - 1] >= thr) { label[p - 1] = next; stack[sp++] = p - 1; }
          if (x < width - 1 && !label[p + 1] && gray[p + 1] >= thr) { label[p + 1] = next; stack[sp++] = p + 1; }
          if (y > 0 && !label[p - width] && gray[p - width] >= thr) { label[p - width] = next; stack[sp++] = p - width; }
          if (y < height - 1 && !label[p + width] && gray[p + width] >= thr) { label[p + width] = next; stack[sp++] = p + width; }
        }
        next++;
        const w = maxX - minX + 1;
        const h = maxY - minY + 1;
        if (w < width * 0.04 || w > width * 0.6 || h < 6) continue;
        const aspect = w / h;
        if (aspect < 2.2 || aspect > 7.5) continue;
        const fill = count / (w * h);
        if (fill < 0.35 || fill > 0.97) continue;
        // Dentro il riquadro devono esserci pixel scuri (i caratteri).
        let dark = 0;
        for (let y = minY; y <= maxY; y++) {
          for (let x = minX; x <= maxX; x++) if (gray[y * width + x] < thr - 60) dark++;
        }
        const darkRatio = dark / (w * h);
        if (darkRatio < 0.04 || darkRatio > 0.55) continue;
        const score = 1 - Math.abs(aspect - 4.7) / 4.7 + (darkRatio > 0.1 && darkRatio < 0.4 ? 0.3 : 0) + (fill > 0.5 ? 0.2 : 0);
        regions.push({ x: minX, y: minY, w, h, score });
      }
    }
    // Elimina i doppioni (stessa zona trovata con soglie diverse).
    regions.sort((a, b) => b.score - a.score);
    const out = [];
    for (const r of regions) {
      if (out.some((o) => overlap(o, r) > 0.5)) continue;
      out.push(r);
      if (out.length >= maxRegions) break;
    }
    return out;
  }

  function overlap(a, b) {
    const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
    const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
    if (x2 <= x1 || y2 <= y1) return 0;
    const inter = (x2 - x1) * (y2 - y1);
    return inter / Math.min(a.w * a.h, b.w * b.h);
  }

  const api = { findPlateRegions };
  root.ScarnerPlateDetect = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
