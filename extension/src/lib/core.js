/*
 * Scarner - logica pura (nessun accesso a DOM o rete).
 * Usabile sia come content script (espone globalThis.ScarnerCore)
 * sia da Node per i test (module.exports).
 */
(function (root) {
  'use strict';

  // ---------------------------------------------------------------------------
  // Utilità
  // ---------------------------------------------------------------------------

  function get(obj, path, fallback) {
    let cur = obj;
    for (const key of path.split('.')) {
      if (cur == null) return fallback;
      cur = cur[key];
    }
    return cur == null ? fallback : cur;
  }

  function toInt(value) {
    if (value == null) return null;
    if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value) : null;
    const digits = String(value).replace(/[^\d]/g, '');
    return digits ? parseInt(digits, 10) : null;
  }

  function parseDate(value) {
    if (!value) return null;
    if (value instanceof Date) return isNaN(value) ? null : value;
    const s = String(value).trim();
    let m = s.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
    if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, m[3] ? +m[3] : 1));
    m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})/);
    if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
    m = s.match(/^(\d{1,2})[\/.\-](\d{4})$/);
    if (m) return new Date(Date.UTC(+m[2], +m[1] - 1, 1));
    return null;
  }

  function yearsBetween(a, b) {
    return (b.getTime() - a.getTime()) / (365.25 * 24 * 3600 * 1000);
  }

  function fmtKm(n) {
    return n == null ? '?' : n.toLocaleString('it-IT') + ' km';
  }

  function fmtDate(d) {
    if (!d) return '?';
    return String(d.getUTCDate()).padStart(2, '0') + '/' +
      String(d.getUTCMonth() + 1).padStart(2, '0') + '/' + d.getUTCFullYear();
  }

  function normalizeText(s) {
    return String(s || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&');
  }

  // ---------------------------------------------------------------------------
  // VIN
  // ---------------------------------------------------------------------------

  const VIN_RE = /\b[A-HJ-NPR-Z0-9]{17}\b/g;

  const VIN_TRANSLIT = {
    A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8,
    J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9,
    S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9,
  };
  const VIN_WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];
  const VIN_YEAR_CODES = 'ABCDEFGHJKLMNPRSTVWXY123456789';

  // WMI (prime 3 lettere del VIN) -> marca. Elenco ridotto alle marche più diffuse in Europa.
  const WMI = {
    WBA: 'BMW', WBS: 'BMW', WBY: 'BMW', WBX: 'BMW', WMW: 'MINI', WMZ: 'MINI',
    WVW: 'Volkswagen', WVG: 'Volkswagen', WV1: 'Volkswagen', WV2: 'Volkswagen', '3VW': 'Volkswagen',
    WAU: 'Audi', WUA: 'Audi', TRU: 'Audi',
    WDB: 'Mercedes-Benz', WDD: 'Mercedes-Benz', WDC: 'Mercedes-Benz', WDF: 'Mercedes-Benz',
    W1K: 'Mercedes-Benz', W1N: 'Mercedes-Benz', W1V: 'Mercedes-Benz', WME: 'smart',
    WP0: 'Porsche', WP1: 'Porsche',
    W0L: 'Opel', W0V: 'Opel', VXK: 'Opel', VSX: 'Opel',
    WF0: 'Ford', NM0: 'Ford', '1FA': 'Ford', '1FT': 'Ford',
    VF1: 'Renault', VF6: 'Renault', VF3: 'Peugeot', VR3: 'Peugeot', VF7: 'Citroen', VR7: 'Citroen',
    VR1: 'DS', UU1: 'Dacia', VSS: 'SEAT', VSE: 'SEAT', TMB: 'Skoda',
    ZFA: 'Fiat', ZFC: 'Fiat', ZAR: 'Alfa Romeo', ZLA: 'Lancia', ZFF: 'Ferrari',
    ZHW: 'Lamborghini', ZAM: 'Maserati', ZAP: 'Piaggio', ZCF: 'Iveco', ZAC: 'Jeep',
    '1C4': 'Jeep', '1J4': 'Jeep',
    SAJ: 'Jaguar', SAL: 'Land Rover', SCC: 'Lotus', SCF: 'Aston Martin', SCB: 'Bentley',
    YV1: 'Volvo', YV4: 'Volvo', LYV: 'Volvo', YS3: 'Saab',
    KNA: 'Kia', KNE: 'Kia', U5Y: 'Kia', U6Y: 'Kia', KMH: 'Hyundai', TMA: 'Hyundai', NLH: 'Hyundai',
    JHM: 'Honda', SHH: 'Honda', JMZ: 'Mazda', JM1: 'Mazda', JN1: 'Nissan', SJN: 'Nissan', VSK: 'Nissan',
    JTD: 'Toyota', JTE: 'Toyota', JTN: 'Toyota', SB1: 'Toyota', VNK: 'Toyota', NMT: 'Toyota', JTH: 'Lexus',
    JSA: 'Suzuki', TSM: 'Suzuki', JMB: 'Mitsubishi', JMY: 'Mitsubishi', JF1: 'Subaru',
    '5YJ': 'Tesla', LRW: 'Tesla', XP7: 'Tesla', '7SA': 'Tesla',
    LSJ: 'MG', SDP: 'MG', LJS: 'BYD', LGX: 'BYD', LVR: 'Changan', LB3: 'Geely',
    VNE: 'Renault', VF9: 'Bugatti', ZDM: 'Ducati', ZD4: 'Aprilia',
  };

  function normalizeMake(make) {
    return String(make || '')
      .toLowerCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]/g, '');
  }

  function vinCheckDigitOk(vin) {
    let sum = 0;
    for (let i = 0; i < 17; i++) {
      const c = vin[i];
      const v = /\d/.test(c) ? +c : VIN_TRANSLIT[c];
      if (v == null) return false;
      sum += v * VIN_WEIGHTS[i];
    }
    const r = sum % 11;
    return vin[8] === (r === 10 ? 'X' : String(r));
  }

  /** Analisi offline del VIN. */
  function analyzeVin(rawVin) {
    const vin = String(rawVin || '').toUpperCase().replace(/[\s-]/g, '');
    const res = { vin, valid: false, errors: [], wmi: null, manufacturer: null, modelYearCandidates: [], checkDigit: null };
    if (vin.length !== 17) { res.errors.push('Il VIN deve avere 17 caratteri (ne ha ' + vin.length + ').'); return res; }
    if (/[IOQ]/.test(vin)) { res.errors.push('Il VIN non può contenere le lettere I, O, Q.'); return res; }
    if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) { res.errors.push('Il VIN contiene caratteri non validi.'); return res; }
    res.valid = true;
    res.wmi = vin.slice(0, 3);
    res.manufacturer = WMI[res.wmi] || null;
    // Cifra di controllo: obbligatoria solo per veicoli del mercato nordamericano.
    res.checkDigit = vinCheckDigitOk(vin);
    // Anno modello (pos. 10): standard in Nord America, spesso valorizzato anche in Europa.
    const idx = VIN_YEAR_CODES.indexOf(vin[9]);
    if (idx >= 0) res.modelYearCandidates = [1980 + idx, 2010 + idx].filter((y) => y <= new Date().getFullYear() + 1);
    return res;
  }

  function findVins(text) {
    const out = [];
    for (const m of String(text || '').toUpperCase().matchAll(VIN_RE)) {
      const v = m[0];
      if (/\d/.test(v) && /[A-Z]/.test(v) && !out.includes(v)) out.push(v);
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Targa italiana
  // ---------------------------------------------------------------------------

  const IT_PLATE_RE = /\b([A-HJ-NPR-Z]{2})\s?(\d{3})\s?([A-HJ-NPR-Z]{2})\b/g;

  // Anno (approssimativo) di inizio di ciascuna lettera iniziale delle targhe "AA000AA" (dal 1994).
  const IT_PLATE_LETTER_START = { A: 1994, B: 1998, C: 2002, D: 2006, E: 2010, F: 2015, G: 2020, H: 2025 };
  const PLATE_LETTERS = 'ABCDEFGHJKLMNPRSTVWXYZ';

  function normalizePlate(p) {
    return String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  function isItalianPlate(p) {
    return /^[A-HJ-NPR-Z]{2}\d{3}[A-HJ-NPR-Z]{2}$/.test(normalizePlate(p));
  }

  const UNIT_SUFFIX = /^(MM|CM|KM|KG|KW|CV|HP|NM|MT|LT|GR)$/;
  const IT_PLATE_CASE_RE = /(^|[^A-Za-z0-9])([A-HJ-NPR-Z]{2})( ?)(\d{3})( ?)([A-HJ-NPR-Z]{2})(?![A-Za-z0-9])/g;

  /**
   * Targhe italiane scritte nel testo. Solo in MAIUSCOLO (evita "da 100 mm") e senza
   * unità di misura staccate in fondo ("DA 100 MM", "AB 150 CV").
   * Ogni risultato dice se la targa è vicina alla parola "targa" (affidabile) o no.
   */
  function findItalianPlatesDetailed(text) {
    const s = String(text || '');
    const out = [];
    for (const m of s.matchAll(IT_PLATE_CASE_RE)) {
      if (m[5] && UNIT_SUFFIX.test(m[6])) continue;
      if (m[3] && m[5] && /^(DA|AL|DI|IN|SU|CON|PER|ED)$/.test(m[2])) continue;
      const plate = m[2] + m[4] + m[6];
      const before = s.slice(Math.max(0, m.index - 25), m.index + m[1].length);
      const nearTarga = /targ(a|ata)\b[^.\n]{0,15}$/i.test(before);
      const prev = out.find((o) => o.plate === plate);
      if (prev) { prev.nearTarga = prev.nearTarga || nearTarga; continue; }
      out.push({ plate, nearTarga });
    }
    return out;
  }

  function findItalianPlates(text) {
    return findItalianPlatesDetailed(text).map((p) => p.plate);
  }

  /** Stima grossolana dell'anno di immatricolazione in Italia dalla targa. */
  function estimatePlateYear(plate) {
    const p = normalizePlate(plate);
    if (!isItalianPlate(p)) return null;
    const first = p[0];
    const start = IT_PLATE_LETTER_START[first];
    if (start == null) return null;
    const next = IT_PLATE_LETTER_START[String.fromCharCode(first.charCodeAt(0) + 1)] || start + 5;
    const pos = PLATE_LETTERS.indexOf(p[1]);
    const frac = pos < 0 ? 0 : pos / PLATE_LETTERS.length;
    return Math.round(start + frac * (next - start));
  }

  // Correzioni tipiche dell'OCR: nelle posizioni delle lettere un numero è quasi sempre una lettera
  // confusa e viceversa. Le targhe italiane non usano I, O, Q, U.
  const OCR_TO_LETTER = { '0': 'D', O: 'D', Q: 'D', '1': 'L', '2': 'Z', '4': 'A', '5': 'S', '6': 'G', '7': 'T', '8': 'B', U: 'V' };
  const OCR_TO_DIGIT = { O: '0', Q: '0', D: '0', U: '0', I: '1', L: '1', J: '1', T: '7', Z: '2', S: '5', B: '8', G: '6', A: '4' };
  const PLATE_LETTER_OK = /[A-HJ-NPR-Z]/;

  function fixPlateWindow(win) {
    let fixes = 0;
    let out = '';
    for (let i = 0; i < 7; i++) {
      const c = win[i];
      const wantLetter = i < 2 || i > 4;
      if (wantLetter) {
        if (PLATE_LETTER_OK.test(c)) out += c;
        else if (OCR_TO_LETTER[c]) { out += OCR_TO_LETTER[c]; fixes++; } else return null;
      } else if (/\d/.test(c)) out += c;
      else if (OCR_TO_DIGIT[c]) { out += OCR_TO_DIGIT[c]; fixes++; } else return null;
    }
    return { plate: out, fixes };
  }

  /**
   * Cerca targhe italiane nel testo prodotto dall'OCR di una foto, correggendo le confusioni
   * più comuni (0/D, 8/B, 5/S...). Restituisce i candidati con il numero di correzioni fatte.
   */
  function plateCandidatesFromOcr(text) {
    const found = new Map();
    for (const line of String(text || '').toUpperCase().split(/\n+/)) {
      const tokens = line.split(/[^A-Z0-9]+/).filter(Boolean);
      // La banda blu europea a sinistra viene spesso letta come "I" isolata: la togliamo.
      for (let t = 0; t < tokens.length; t++) {
        const joined = tokens.slice(t, t + 3).join('');
        for (const start of [0, 1]) {
          const win = joined.slice(start, start + 7);
          if (win.length < 7) continue;
          const r = fixPlateWindow(win);
          if (!r || r.fixes > 2) continue;
          const prev = found.get(r.plate);
          if (!prev || prev.fixes > r.fixes) found.set(r.plate, { plate: r.plate, fixes: r.fixes, raw: win });
        }
      }
    }
    return [...found.values()].filter((c) => isItalianPlate(c.plate)).sort((a, b) => a.fixes - b.fixes);
  }

  /** Unisce i candidati trovati in più foto: una targa letta in più immagini è più affidabile. */
  function rankPlateCandidates(perImage) {
    const agg = new Map();
    perImage.forEach((cands, idx) => {
      for (const c of cands) {
        const a = agg.get(c.plate) || { plate: c.plate, images: [], bestFixes: 9 };
        if (!a.images.includes(idx)) a.images.push(idx);
        a.bestFixes = Math.min(a.bestFixes, c.fixes);
        agg.set(c.plate, a);
      }
    });
    return [...agg.values()]
      .map((a) => Object.assign(a, { score: a.images.length * 2 - a.bestFixes }))
      .sort((a, b) => b.score - a.score);
  }

  // ---------------------------------------------------------------------------
  // Estrazione dati da AutoScout24 (__NEXT_DATA__)
  // ---------------------------------------------------------------------------

  /**
   * Normalizza i dati di un annuncio AutoScout24.
   * @param {object} nextData oggetto JSON di <script id="__NEXT_DATA__">
   */
  function extractFromNextData(nextData) {
    const ld = get(nextData, 'props.pageProps.listingDetails');
    if (!ld || !ld.vehicle) return null;
    const v = ld.vehicle;
    const raw = v.rawData || {};
    const damage = get(raw, 'condition.damage', {}) || {};
    const description = normalizeText(ld.description);
    const text = [ld.title, v.modelVersionInput, description].join('\n');

    let hadAccident = null;
    if (typeof v.hadAccident === 'boolean') hadAccident = v.hadAccident;
    if (typeof damage.accidentFree === 'boolean') hadAccident = !damage.accidentFree;
    // AS24 restituisce spesso false come default: lo consideriamo "dichiarato" solo se accidentFree è esplicito.
    const accidentDeclared = typeof damage.accidentFree === 'boolean';

    const partner = (ld.partnerIntegrations || []).map((p) => ({
      name: p.partnerName, type: p.partnerType, url: p.partnerUrl,
    })).filter((p) => p.url);

    const plateField = v.licensePlate ? normalizePlate(v.licensePlate) : null;
    const vinField = v.vin || v.vehicleIdentificationNumber || null;

    return {
      id: ld.id || null,
      title: ld.title || [v.make, v.model, v.modelVersionInput].filter(Boolean).join(' '),
      make: v.make || null,
      model: v.model || null,
      modelGroup: v.modelGroup || null,
      version: v.modelVersionInput || null,
      generation: get(raw, 'classification.modelGeneration.formatted'),
      mileageKm: toInt(v.mileageInKmRaw != null ? v.mileageInKmRaw : v.mileageInKm),
      firstRegistration: v.firstRegistrationDateRaw || null,
      productionYear: v.productionYear || null,
      fuel: get(v, 'fuelCategory.formatted') || null,
      powerKw: v.rawPowerInKw || null,
      powerHp: v.rawPowerInHp || null,
      transmission: v.transmissionType || null,
      bodyType: v.bodyType || null,
      color: v.bodyColor || null,
      euroClass: get(v, 'environmentEuDirective.formatted') || null,
      offerType: v.offerType || null,
      legalCategories: v.legalCategories || [],
      originalMarket: get(raw, 'originalMarket.formatted') || v.originalMarket || null,
      previousOwners: v.noOfPreviousOwners != null ? v.noOfPreviousOwners : get(raw, 'condition.numberOfPreviousOwnersExtended.raw'),
      fullServiceHistory: get(raw, 'maintenance.hasFullServiceHistory.raw', v.hasFullServiceHistory),
      lastServiceDate: v.lastTechnicalServiceDate || null,
      nextInspection: v.nextVehicleSafetyInspection || null,
      newInspection: !!v.newInspection,
      nonSmoking: !!v.nonSmoking,
      isRental: !!v.isRental,
      hadAccident,
      accidentDeclared,
      repairedDamages: damage.hasRepairedDamages != null ? damage.hasRepairedDamages : null,
      currentlyDamaged: damage.isCurrentlyDamaged != null ? damage.isCurrentlyDamaged : null,
      roadworthy: damage.isRoadworthy != null ? damage.isRoadworthy : null,
      damageConditions: v.damageConditions || damage.damageConditions || [],
      plate: plateField,
      plateFromText: findItalianPlates(text),
      plateFromTextSure: findItalianPlatesDetailed(text).filter((p) => p.nearTarga).map((p) => p.plate),
      vin: vinField,
      vinFromText: findVins(text),
      price: toInt(get(ld, 'prices.public.priceRaw')),
      priceMedian: toInt(get(ld, 'prices.public.median')),
      priceEvaluation: get(ld, 'price.priceEvaluation'),
      sellerType: get(ld, 'seller.type') || null,
      sellerName: get(ld, 'seller.companyName') || get(ld, 'seller.contactName') || null,
      country: get(ld, 'location.countryCode') || null,
      city: get(ld, 'location.city') || null,
      warranty: !!ld.warrantyExists,
      createdAt: ld.createdTimestampWithOffset || null,
      carpassMileageUrl: v.carpassMileageUrl || null,
      partners: partner,
      images: (ld.images || []).map((im) => (typeof im === 'string' ? im : im && (im.url || im.src))).filter(Boolean),
      description,
      text,
    };
  }

  // ---------------------------------------------------------------------------
  // Analisi del testo
  // ---------------------------------------------------------------------------

  const DAMAGE_KEYWORDS = [
    { re: /sinistrat[aoie]/i, label: 'sinistrata' },
    { re: /incidentat[aoie]/i, label: 'incidentata' },
    { re: /grandinat[aoie]|grandine/i, label: 'grandinata' },
    { re: /alluvionat[aoie]|allagat[aoie]/i, label: 'alluvionata/allagata' },
    { re: /danneggiat[aoie]|\bdann[oi]\b/i, label: 'danni' },
    { re: /da (?:riparare|ripristinare|sistemare|sistemarsi)/i, label: 'da riparare' },
    { re: /non (?:marciante|funzionante|avvia)/i, label: 'non marciante' },
    { re: /motore\s+(?:rott|fus|grippat|da rifare|bloccat|in avaria)/i, label: 'problema motore' },
    { re: /cambio\s+(?:rott|da rifare|in avaria)|frizione da (?:fare|sostituire)/i, label: 'problema cambio/frizione' },
    { re: /air\s?bag\s+(?:esplos|aperti|scoppiat|da sostituire)/i, label: 'airbag esplosi' },
    { re: /per (?:ricambi|pezzi)|solo export|uso ricambi/i, label: 'per ricambi/export' },
    { re: /km\s+non\s+(?:garantit|certificat)|contachilometri\s+(?:sostituit|rott)|km\s+scalat/i, label: 'km non garantiti' },
    { re: /vista e piaciuta|visto e piaciuto|così com['’]è|senza garanzia/i, label: 'vendita "visto e piaciuto"' },
    { re: /unfallwagen|unfallschaden|unfallfahrzeug/i, label: 'Unfall (incidente)' },
    { re: /hagelschaden/i, label: 'Hagelschaden (grandine)' },
    { re: /motorschaden|getriebeschaden/i, label: 'Motor-/Getriebeschaden' },
    { re: /accident[ée]e?\b|sinistrad[oa]/i, label: 'accidentée/siniestrado' },
  ];

  function findDamageKeywords(text) {
    const found = [];
    for (const k of DAMAGE_KEYWORDS) {
      const m = String(text || '').match(k.re);
      if (m && !found.some((f) => f.label === k.label)) found.push({ label: k.label, match: m[0] });
    }
    return found;
  }

  /** Cerca chilometraggi citati nel testo (es. "km 127000", "127.000 km"). */
  function findKmInText(text) {
    const out = [];
    const s = String(text || '');
    const res = [
      // "127.000 km" – ma non "anno 2016 km 127000" (lì "km" si riferisce al numero successivo)
      /(\d{1,3}(?:[.\s']\d{3})+|\d{4,7})\s*(?:km|chilometri)\b(?!\s*[:.]?\s*\d)/gi,
      /\b(?:km|chilometri|percorrenza)\s*[:.]?\s*(\d{1,3}(?:[.\s']\d{3})+|\d{4,7})\b/gi,
    ];
    for (const re of res) {
      for (const m of s.matchAll(re)) {
        const n = toInt(m[1]);
        if (n != null && n >= 100 && n < 2000000 && !out.includes(n)) out.push(n);
      }
    }
    return out;
  }

  function findYearsInText(text) {
    const out = [];
    for (const m of String(text || '').matchAll(/\b(?:anno|immatricolat[ao](?:\s+nel)?|del|baujahr|ez)\s*[:.]?\s*((?:19|20)\d{2})\b/gi)) {
      const y = +m[1];
      if (!out.includes(y)) out.push(y);
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Storico revisioni (Portale dell'Automobilista)
  // ---------------------------------------------------------------------------

  /**
   * Estrae le revisioni da righe di tabella già lette dal DOM.
   * @param {string[][]} rows righe (celle testuali); la prima riga può essere l'intestazione
   */
  function parseRevisioniRows(rows) {
    if (!rows || !rows.length) return [];
    let header = null;
    let start = 0;
    if (rows[0].some((c) => /data|km|chilometr|esito/i.test(c)) && !rows[0].some((c) => parseDate(c))) {
      header = rows[0].map((c) => c.toLowerCase());
      start = 1;
    }
    const kmCol = header ? header.findIndex((c) => /km|chilometr|percorren/.test(c)) : -1;
    const dateCol = header ? header.findIndex((c) => /data/.test(c)) : -1;
    const esitoCol = header ? header.findIndex((c) => /esito/.test(c)) : -1;
    const out = [];
    for (let i = start; i < rows.length; i++) {
      const r = rows[i];
      const date = dateCol >= 0 ? parseDate(r[dateCol]) : r.map(parseDate).find(Boolean);
      let km = kmCol >= 0 ? toInt(r[kmCol]) : null;
      if (km == null) {
        const cand = r.filter((c) => !parseDate(c) && /^\s*[\d.\s']+\s*(km)?\s*$/i.test(c)).map(toInt).filter((n) => n != null);
        km = cand.length ? Math.max(...cand) : null;
      }
      if (date && km != null) out.push({ date: date.toISOString().slice(0, 10), km, esito: esitoCol >= 0 ? (r[esitoCol] || '').trim() : null });
    }
    return out;
  }

  /** Fallback: estrae coppie data/km dal testo libero della pagina dei risultati. */
  function parseRevisioniText(text) {
    const out = [];
    const lines = String(text || '').split(/\n+/).map((l) => l.trim()).filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      const dm = lines[i].match(/\b(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{4})\b/);
      if (!dm) continue;
      const windowText = lines.slice(i, i + 6).join(' ');
      const km = windowText.match(/(?:km|chilometr\w*|percorrenza)\s*[:.]?\s*(\d{1,3}(?:[.\s']\d{3})+|\d{1,7})/i) ||
        windowText.match(/(\d{1,3}(?:[.\s']\d{3})+|\d{3,7})\s*km\b/i);
      if (km) {
        const d = parseDate(dm[1]).toISOString().slice(0, 10);
        const n = toInt(km[1]);
        if (!out.some((o) => o.date === d && o.km === n)) out.push({ date: d, km: n, esito: null });
      }
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Analisi complessiva
  // ---------------------------------------------------------------------------

  /**
   * Stati: ok | info | warn | alert | todo (verifica manuale/esterna necessaria)
   * Categorie: km | sinistri | richiami | identita | prezzo | annuncio
   */
  function check(category, status, title, detail, extra) {
    return Object.assign({ category, status, title, detail }, extra || {});
  }

  function analyzeMileage(v, now) {
    const out = [];
    const reg = parseDate(v.firstRegistration);
    if (v.mileageKm == null) {
      out.push(check('km', 'warn', 'Chilometraggio non indicato', 'L\'annuncio non riporta i km.'));
      return out;
    }
    if (!reg) {
      out.push(check('km', 'info', 'Data di immatricolazione assente', 'Impossibile calcolare la media annua dei km.'));
      return out;
    }
    const age = Math.max(yearsBetween(reg, now), 0);
    if (age < 0.5) {
      out.push(check('km', 'info', 'Auto molto recente', fmtKm(v.mileageKm) + ' in meno di 6 mesi.'));
      return out;
    }
    const perYear = Math.round(v.mileageKm / age);
    const detail = fmtKm(v.mileageKm) + ' in ' + age.toFixed(1).replace('.', ',') + ' anni = circa ' + fmtKm(perYear) + '/anno (media italiana ~11-12.000 km/anno).';
    if (age >= 3 && perYear < 3000) {
      out.push(check('km', 'warn', 'Chilometraggio insolitamente basso', detail + ' Può essere vero, ma è il profilo tipico dei contachilometri scalati: verifica lo storico revisioni e il libretto tagliandi.'));
    } else if (perYear > 35000) {
      out.push(check('km', 'info', 'Uso molto intenso', detail + ' Probabile ex flotta/noleggio o uso autostradale: controlla usura e tagliandi.'));
    } else {
      out.push(check('km', 'ok', 'Media km/anno plausibile', detail));
    }
    const kmInText = findKmInText(v.description).filter((n) => n > 1000);
    const mismatch = kmInText.filter((n) => Math.abs(n - v.mileageKm) > Math.max(5000, v.mileageKm * 0.1));
    if (mismatch.length) {
      out.push(check('km', 'warn', 'Km nella descrizione diversi dal dato dell\'annuncio',
        'Annuncio: ' + fmtKm(v.mileageKm) + ', descrizione: ' + mismatch.map(fmtKm).join(', ') + '. Chiedi chiarimenti al venditore.'));
    }
    return out;
  }

  function analyzeRevisioni(v, revisioni) {
    const out = [];
    if (!revisioni || !revisioni.records) return out;
    const recs = revisioni.records.slice().sort((a, b) => a.date.localeCompare(b.date));
    if (!recs.length) {
      out.push(check('km', 'info', 'Nessuna revisione trovata', 'Il Portale dell\'Automobilista non riporta revisioni dal 1/6/2018 per la targa ' + revisioni.plate + ' (normale per auto con meno di 4 anni o immatricolate all\'estero).'));
      return out;
    }
    const list = recs.map((r) => fmtDate(parseDate(r.date)) + ': ' + fmtKm(r.km)).join(' · ');
    let rollback = null;
    for (let i = 1; i < recs.length; i++) {
      if (recs[i].km < recs[i - 1].km) { rollback = [recs[i - 1], recs[i]]; break; }
    }
    if (rollback) {
      out.push(check('km', 'alert', 'Km in calo tra due revisioni',
        'Da ' + fmtKm(rollback[0].km) + ' (' + fmtDate(parseDate(rollback[0].date)) + ') a ' + fmtKm(rollback[1].km) + ' (' + fmtDate(parseDate(rollback[1].date)) + '). Forte indizio di contachilometri manomesso o sostituito. Storico: ' + list));
    }
    const last = recs[recs.length - 1];
    if (v.mileageKm != null) {
      if (v.mileageKm < last.km) {
        out.push(check('km', 'alert', 'Km dell\'annuncio inferiori all\'ultima revisione',
          'Annuncio: ' + fmtKm(v.mileageKm) + ', ultima revisione (' + fmtDate(parseDate(last.date)) + '): ' + fmtKm(last.km) + '. Storico: ' + list));
      } else if (!rollback) {
        out.push(check('km', 'ok', 'Km coerenti con lo storico revisioni',
          'Ultima revisione ' + fmtDate(parseDate(last.date)) + ': ' + fmtKm(last.km) + ' ≤ annuncio ' + fmtKm(v.mileageKm) + '. Storico: ' + list));
      }
    }
    return out;
  }

  function analyzeDamage(v) {
    const out = [];
    const kw = findDamageKeywords(v.text);
    if (v.currentlyDamaged === true || v.roadworthy === false) {
      out.push(check('sinistri', 'alert', 'Veicolo dichiarato danneggiato / non marciante', 'Il venditore lo indica nei dati strutturati dell\'annuncio.'));
    }
    if (v.accidentDeclared && v.hadAccident === true) {
      out.push(check('sinistri', 'alert', 'Incidentata (dichiarato dal venditore)', 'L\'annuncio indica che l\'auto ha avuto un incidente.'));
    }
    if (v.repairedDamages === true) {
      out.push(check('sinistri', 'warn', 'Danni riparati dichiarati', 'Chiedi fatture/foto della riparazione.'));
    }
    if (kw.length) {
      const contradiction = v.accidentDeclared && v.hadAccident === false;
      out.push(check('sinistri', contradiction ? 'alert' : 'warn',
        contradiction ? 'Contraddizione: "senza incidenti" ma il testo parla di danni' : 'Parole sospette nel testo dell\'annuncio',
        'Trovato: ' + kw.map((k) => '"' + k.match + '"').join(', ') + '.'));
    }
    if (!out.length) {
      if (v.accidentDeclared && v.hadAccident === false) {
        out.push(check('sinistri', 'info', 'Dichiarata senza incidenti', 'È solo la dichiarazione del venditore: nessuna banca dati pubblica gratuita permette di verificarla.'));
      } else {
        out.push(check('sinistri', 'info', 'Nessun dato sui sinistri', 'L\'annuncio non dichiara nulla.'));
      }
    }
    out.push(check('sinistri', 'todo', 'Storico sinistri non verificabile gratis',
      'In Italia la banca dati sinistri (ANIA/IVASS) non è consultabile da terzi. Alternative: chiedere al venditore fatture e perizie, far controllare lo spessore della vernice, verificare se l\'annuncio offre un report gratuito (es. Carfax qui sotto).'));
    return out;
  }

  /** Targa dal testo solo se è una sola e scritta accanto a "targa". */
  function plateFromListingText(v) {
    const sure = v.plateFromTextSure || [];
    return sure.length === 1 ? sure[0] : null;
  }

  function analyzeIdentity(v, now) {
    const out = [];
    const reg = parseDate(v.firstRegistration);
    const plate = v.plate || plateFromListingText(v);
    const vin = v.vin || (v.vinFromText.length === 1 ? v.vinFromText[0] : null);

    if (plate) {
      out.push(check('identita', 'ok', 'Targa trovata: ' + plate, v.plateSource === 'foto' ? 'Letta automaticamente dalle foto: confrontala con le immagini prima di usarla.' : v.plateSource === 'utente' ? 'Inserita da te.' : v.plate ? 'Indicata nell\'annuncio.' : 'Trovata nel testo dell\'annuncio: verificala sulle foto.'));
      const est = estimatePlateYear(plate);
      if (est && reg) {
        const diff = est - reg.getUTCFullYear();
        if (diff > 2) {
          out.push(check('identita', 'info', 'Targa più recente della prima immatricolazione',
            'La targa ' + plate + ' è tipica di circa ' + est + ', l\'auto è del ' + reg.getUTCFullYear() + '. Possibile auto importata o reimmatricolata: chiedi i documenti di provenienza.'));
        } else if (diff < -2) {
          out.push(check('identita', 'warn', 'Targa più vecchia della prima immatricolazione',
            'La targa ' + plate + ' è tipica di circa ' + est + ' ma l\'auto risulta del ' + reg.getUTCFullYear() + '. Verifica i dati sul libretto.'));
        }
      }
    } else {
      out.push(check('identita', 'todo', 'Targa non presente nell\'annuncio',
        'Quasi tutti gli annunci la nascondono. Chiedila al venditore (o leggila dalle foto) e inseriscila qui sotto per sbloccare i controlli su revisioni, furto e assicurazione.'));
    }

    if (vin) {
      const a = analyzeVin(vin);
      if (!a.valid) {
        out.push(check('identita', 'warn', 'VIN non valido', a.errors.join(' ')));
      } else {
        const mk = a.manufacturer;
        if (mk && v.make && normalizeMake(mk) !== normalizeMake(v.make) &&
          !(normalizeMake(mk) === 'mini' && normalizeMake(v.make) === 'bmw')) {
          out.push(check('identita', 'alert', 'Il VIN appartiene a un\'altra marca',
            'Il codice ' + a.wmi + ' corrisponde a ' + mk + ', l\'annuncio dice ' + v.make + '.'));
        } else {
          out.push(check('identita', 'ok', 'VIN formalmente valido: ' + a.vin,
            (mk ? 'Costruttore: ' + mk + '. ' : 'Costruttore non in elenco (' + a.wmi + '). ') +
            (a.checkDigit ? 'Cifra di controllo corretta.' : 'Cifra di controllo non conforme (normale per molte auto europee).')));
        }
        if (reg && a.modelYearCandidates.length && a.checkDigit) {
          const ry = reg.getUTCFullYear();
          if (!a.modelYearCandidates.some((y) => Math.abs(y - ry) <= 1)) {
            out.push(check('identita', 'info', 'Anno modello nel VIN diverso',
              'Il VIN indica anno modello ' + a.modelYearCandidates.join(' o ') + ', immatricolazione ' + ry + '.'));
          }
        }
      }
    } else {
      out.push(check('identita', 'todo', 'Numero di telaio (VIN) non presente',
        'Serve per i richiami ufficiali del costruttore. Chiedilo al venditore: è nel campo E del libretto.'));
    }

    const unsure = (v.plateFromText || []).filter((p) => p !== plate);
    if (unsure.length) {
      out.push(check('identita', 'info', 'Possibile targa nel testo: ' + unsure.join(', '),
        'Non è scritta accanto alla parola "targa", quindi non la uso da sola: se è giusta premi "Usa" qui sotto.'));
    }
    if (v.originalMarket && !/italia|italy/i.test(v.originalMarket) && v.country === 'IT') {
      out.push(check('identita', 'info', 'Auto di importazione', 'Mercato di origine: ' + v.originalMarket + '. Lo storico revisioni italiano coprirà solo il periodo in Italia.'));
    }
    return out;
  }

  function analyzeListing(v, now) {
    const out = [];
    if (v.price && v.priceMedian) {
      const ratio = v.price / v.priceMedian;
      const pct = Math.round((1 - ratio) * 100);
      if (ratio < 0.7) {
        out.push(check('prezzo', 'warn', 'Prezzo molto sotto la media (-' + pct + '%)',
          v.price.toLocaleString('it-IT') + ' € contro una mediana AutoScout24 di ' + v.priceMedian.toLocaleString('it-IT') + ' €. Possibili danni nascosti o truffa: non versare anticipi senza aver visto l\'auto.'));
      } else if (ratio > 1.3) {
        out.push(check('prezzo', 'info', 'Prezzo sopra la media (+' + Math.round((ratio - 1) * 100) + '%)',
          'Mediana AutoScout24: ' + v.priceMedian.toLocaleString('it-IT') + ' €.'));
      } else {
        out.push(check('prezzo', 'ok', 'Prezzo in linea con il mercato', 'Mediana AutoScout24: ' + v.priceMedian.toLocaleString('it-IT') + ' €.'));
      }
    }
    if (v.previousOwners != null) {
      out.push(check('annuncio', v.previousOwners >= 4 ? 'warn' : 'info', 'Proprietari precedenti: ' + v.previousOwners, 'Dato dichiarato dal venditore.'));
    }
    if (v.fullServiceHistory === true) {
      out.push(check('annuncio', 'ok', 'Tagliandi documentati (dichiarato)', 'Chiedi di vedere libretto/fatture: i km dei tagliandi sono un ottimo riscontro.'));
    } else {
      out.push(check('annuncio', 'info', 'Storico tagliandi non dichiarato', 'Chiedi libretto service o fatture con i km.'));
    }
    if (v.isRental) out.push(check('annuncio', 'info', 'Ex noleggio', 'Dichiarato dal venditore.'));
    if (v.sellerType && /private/i.test(v.sellerType) && v.price && v.priceMedian && v.price / v.priceMedian < 0.7) {
      out.push(check('annuncio', 'warn', 'Privato con prezzo molto basso', 'Combinazione frequente nelle truffe online.'));
    }
    if (!v.warranty && v.sellerType && /dealer/i.test(v.sellerType)) {
      out.push(check('annuncio', 'info', 'Garanzia non indicata', 'Da un rivenditore professionale hai comunque diritto alla garanzia legale di conformità (in Italia, art. 128 e segg. Codice del Consumo).'));
    }
    return out;
  }

  function analyze(v, opts) {
    opts = opts || {};
    const now = opts.now || new Date();
    return [].concat(
      analyzeIdentity(v, now),
      analyzeMileage(v, now),
      opts.revisioni ? analyzeRevisioni(v, opts.revisioni) : [check('km', 'todo', 'Km non ancora verificati',
        'Il semaforo dei km diventa verde solo dopo il confronto con lo storico revisioni: inserisci la targa e premi "Verifica km".')],
      analyzeDamage(v),
      analyzeListing(v, now)
    );
  }

  // ---------------------------------------------------------------------------
  // Esiti delle verifiche esterne (lette dalle pagine dei servizi o segnate a mano)
  // ---------------------------------------------------------------------------

  /** Ricerca veicoli rubati (Crimnet): classifica il testo del risultato. */
  function classifyRubati(text) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    if (!t) return null;
    if (/errore captcha|codice di controllo errato|chiamata fallita/i.test(t)) return null;
    if (/non (risulta|risultano|è|e'|sono)[^.]{0,40}(rubat|smarrit|segnalat|denunciat|presente|presenti)|nessun[ao]?\s+(risultat|segnalazion|veicol)|esito negativo|non trovat/i.test(t)) {
      return { status: 'ok', detail: t.slice(0, 200) };
    }
    if (/rubat|smarrit|furto|denuncia|segnalat/i.test(t)) return { status: 'alert', detail: t.slice(0, 200) };
    return { status: 'unknown', detail: t.slice(0, 200) };
  }

  /** Verifica copertura RCA. */
  function classifyRca(text) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    if (!t) return null;
    if (/captcha (errato|non valido)|codice (errato|non valido)/i.test(t)) return null;
    if (/non (risulta|e'|è)[^.]{0,30}(copert|assicurat)|nessuna copertura|privo di copertura|scopert/i.test(t)) return { status: 'warn', detail: t.slice(0, 200) };
    if (/risulta (copert|assicurat)|copertura[^.]{0,30}(attiva|valida|in corso)|compagnia|data scadenza|scadenza (della )?copertura/i.test(t)) return { status: 'ok', detail: t.slice(0, 200) };
    return null;
  }

  /** Verifica classe ambientale: estrae "Euro N". */
  function extractEuroClass(text) {
    const m = String(text || '').match(/\beuro\s*([0-6])\s*([a-d](?:-?temp|-?final)?)?\b/i);
    return m ? ('Euro ' + m[1] + (m[2] ? ' ' + m[2].toUpperCase() : '')).trim() : null;
  }

  const ESITO_TITLES = {
    rubati: { ok: 'Non risulta rubata (Polizia)', alert: 'Segnalata come rubata o smarrita!', unknown: 'Ricerca furto: esito da leggere', category: 'documenti' },
    rca: { ok: 'Assicurazione RCA attiva', warn: 'RCA non attiva', unknown: 'RCA: esito da leggere', category: 'documenti' },
    classe: { category: 'documenti' },
    richiami: { ok: 'Nessun richiamo aperto (verificato)', alert: 'Ci sono richiami aperti', unknown: 'Richiami: esito da leggere', category: 'richiami' },
  };

  /** Trasforma gli esiti salvati in controlli per il pannello. */
  function esitiToChecks(v, esiti) {
    const out = [];
    esiti = esiti || {};
    const when = (e) => (e.ts ? ' (' + fmtDate(new Date(e.ts)) + (e.source === 'manuale' ? ', segnato da te' : '') + ')' : '');
    for (const key of ['rubati', 'rca', 'richiami']) {
      const e = esiti[key];
      const T = ESITO_TITLES[key];
      if (!e) {
        if (key === 'rubati') out.push(check('documenti', 'todo', 'Furto non ancora verificato', 'Usa "Verifica furto": dopo la ricerca l\'esito viene salvato qui.'));
        if (key === 'rca') out.push(check('documenti', 'info', 'Assicurazione non verificata', 'Facoltativo: "Assicurazione RCA attiva".'));
        continue;
      }
      const status = e.status === 'unknown' ? 'todo' : e.status;
      out.push(check(T.category, status, (T[e.status] || T.unknown) + when(e), e.detail || ''));
    }
    const c = esiti.classe;
    if (c && c.euro) {
      const same = v.euroClass && normalizeMake(v.euroClass).slice(0, 5) === normalizeMake(c.euro).slice(0, 5);
      out.push(check('documenti', v.euroClass && !same ? 'warn' : 'ok',
        'Classe ambientale ufficiale: ' + c.euro + when(c),
        v.euroClass ? (same ? 'Coincide con l\'annuncio.' : 'L\'annuncio dice ' + v.euroClass + ': chiedi spiegazioni (bollo e limiti di circolazione dipendono da questo).') : ''));
    }
    return out;
  }

  /**
   * Semaforo per categoria: rosso se c'è un allarme, giallo se c'è un'attenzione o qualcosa
   * ancora da verificare, verde solo se ci sono controlli superati e nulla di aperto.
   */
  function categoryLights(checks) {
    const out = {};
    for (const c of checks) {
      const cur = out[c.category] || { alert: 0, warn: 0, todo: 0, ok: 0, info: 0 };
      cur[c.status] = (cur[c.status] || 0) + 1;
      out[c.category] = cur;
    }
    const lights = {};
    for (const [cat, n] of Object.entries(out)) {
      lights[cat] = n.alert ? 'red' : (n.warn || n.todo) ? 'yellow' : n.ok ? 'green' : 'grey';
    }
    return lights;
  }

  /** Confronta la decodifica NHTSA vPIC con l'annuncio. */
  function compareVinDecode(v, decoded) {
    const out = [];
    if (!decoded) return out;
    const make = decoded.Make || '';
    const year = toInt(decoded.ModelYear);
    if (decoded.ErrorCode && !/^0\b/.test(String(decoded.ErrorCode)) && !make) {
      out.push(check('identita', 'info', 'Decodifica NHTSA incompleta', decoded.ErrorText || 'VIN non riconosciuto dal database USA (normale per molte auto europee).'));
      return out;
    }
    if (make && v.make && normalizeMake(make) !== normalizeMake(v.make)) {
      out.push(check('identita', 'warn', 'Marca dal VIN (NHTSA): ' + make, 'L\'annuncio dice ' + v.make + '.'));
    } else if (make) {
      out.push(check('identita', 'ok', 'Decodifica NHTSA: ' + [make, decoded.Model, year].filter(Boolean).join(' '),
        [decoded.PlantCountry && ('Prodotta in ' + decoded.PlantCountry), decoded.FuelTypePrimary, decoded.DisplacementL && (decoded.DisplacementL + ' L')].filter(Boolean).join(' · ')));
    }
    return out;
  }

  const api = {
    get, toInt, parseDate, fmtKm, fmtDate, normalizeMake,
    analyzeVin, findVins, vinCheckDigitOk,
    normalizePlate, isItalianPlate, findItalianPlates, findItalianPlatesDetailed, plateFromListingText, estimatePlateYear,
    extractFromNextData, findDamageKeywords, findKmInText, findYearsInText,
    parseRevisioniRows, parseRevisioniText,
    analyze, analyzeMileage, analyzeRevisioni, analyzeDamage, analyzeIdentity, analyzeListing,
    compareVinDecode, categoryLights, plateCandidatesFromOcr, rankPlateCandidates,
    classifyRubati, classifyRca, extractEuroClass, esitiToChecks,
  };

  root.ScarnerCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
