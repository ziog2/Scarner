'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Core = require('../extension/src/lib/core.js');
const Src = require('../extension/src/lib/sources.js');
const fixture = require('./fixtures/as24-bmw-sinistrata.json');

const NOW = new Date('2026-12-10T12:00:00Z');
const byTitle = (checks, re) => checks.find((c) => re.test(c.title));

test('estrae i dati principali dal JSON di AutoScout24', () => {
  const v = Core.extractFromNextData(fixture);
  assert.equal(v.make, 'BMW');
  assert.equal(v.mileageKm, 127845);
  assert.equal(v.firstRegistration, '2016-12-01');
  assert.equal(v.price, 4990);
  assert.equal(v.priceMedian, 8300);
  assert.equal(v.hadAccident, false);
  assert.equal(v.accidentDeclared, true);
  assert.equal(v.partners[0].name, 'Carfax');
  assert.ok(!v.description.includes('<br'));
});

test('restituisce null se la pagina non è un annuncio', () => {
  assert.equal(Core.extractFromNextData({ props: { pageProps: {} } }), null);
});

test('segnala la contraddizione "senza incidenti" vs testo "sinistrata"', () => {
  const v = Core.extractFromNextData(fixture);
  const checks = Core.analyze(v, { now: NOW });
  const c = byTitle(checks, /Contraddizione/);
  assert.ok(c, 'manca il controllo di contraddizione');
  assert.equal(c.status, 'alert');
  assert.match(c.detail, /sinistrata/);
});

test('segnala prezzo molto sotto la mediana', () => {
  const v = Core.extractFromNextData(fixture);
  const c = byTitle(Core.analyze(v, { now: NOW }), /sotto la media/);
  assert.equal(c.status, 'warn');
});

test('media km/anno plausibile e nessuna discrepanza km testo (127000 vs 127845)', () => {
  const v = Core.extractFromNextData(fixture);
  const checks = Core.analyzeMileage(v, NOW);
  assert.equal(checks[0].status, 'ok');
  assert.ok(!byTitle(checks, /descrizione diversi/));
});

test('km bassi sospetti e km in descrizione diversi', () => {
  const v = { mileageKm: 9000, firstRegistration: '2016-01-01', description: 'Auto perfetta, km 190.000 tagliandati' };
  const checks = Core.analyzeMileage(v, NOW);
  assert.equal(checks[0].status, 'warn');
  assert.ok(byTitle(checks, /descrizione diversi/));
});

test('storico revisioni: rileva km in calo e annuncio sotto l\'ultima revisione', () => {
  const v = { mileageKm: 90000 };
  const checks = Core.analyzeRevisioni(v, {
    plate: 'AB123CD',
    records: [
      { date: '2019-05-10', km: 80000 },
      { date: '2021-05-12', km: 120000 },
      { date: '2023-05-02', km: 95000 },
    ],
  });
  assert.ok(byTitle(checks, /in calo/));
  assert.ok(byTitle(checks, /inferiori all'ultima revisione/));
  assert.ok(checks.every((c) => c.status === 'alert'));
});

test('storico revisioni coerente', () => {
  const checks = Core.analyzeRevisioni({ mileageKm: 130000 }, { plate: 'X', records: [{ date: '2020-01-01', km: 60000 }, { date: '2022-01-01', km: 100000 }] });
  assert.equal(checks.length, 1);
  assert.equal(checks[0].status, 'ok');
});

test('parse tabella revisioni con intestazione', () => {
  const rows = [
    ['Data revisione', 'Esito', 'Km rilevati'],
    ['12/05/2021', 'REGOLARE', '120.345'],
    ['10/05/2019', 'REGOLARE', '80.001'],
  ];
  assert.deepEqual(Core.parseRevisioniRows(rows), [
    { date: '2021-05-12', km: 120345, esito: 'REGOLARE' },
    { date: '2019-05-10', km: 80001, esito: 'REGOLARE' },
  ]);
});

test('parse testo revisioni (fallback)', () => {
  const text = 'Revisione del 12/05/2021\nEsito: Regolare\nChilometri: 120.345\n\nRevisione del 10/05/2019\nEsito: Regolare\nKm 80001';
  const recs = Core.parseRevisioniText(text);
  assert.deepEqual(recs.map((r) => r.km), [120345, 80001]);
});

test('VIN: validazione, costruttore, cifra di controllo', () => {
  const a = Core.analyzeVin('1M8GDM9AXKP042788'); // VIN di esempio con check digit corretto
  assert.equal(a.valid, true);
  assert.equal(a.checkDigit, true);
  const b = Core.analyzeVin('WBA1S510X05F1234');
  assert.equal(b.valid, false);
  const c = Core.analyzeVin('WBA1S51000VZ12345');
  assert.equal(c.manufacturer, 'BMW');
  assert.equal(Core.analyzeVin('WBAIS510005F12345').valid, false);
});

test('VIN di altra marca genera allarme', () => {
  const v = Core.extractFromNextData(fixture);
  v.vin = 'ZFA31200000123456';
  const c = byTitle(Core.analyzeIdentity(v, NOW), /altra marca/);
  assert.equal(c.status, 'alert');
});

test('targhe italiane: riconoscimento e stima anno', () => {
  assert.deepEqual(Core.findItalianPlates('targa FK 123 AB in ottimo stato'), ['FK123AB']);
  assert.equal(Core.isItalianPlate('AI123BC'), false); // I non ammessa
  const y = Core.estimatePlateYear('FK123AB');
  assert.ok(y >= 2016 && y <= 2018, 'stima ' + y);
  assert.equal(Core.estimatePlateYear('ABC'), null);
});

test('targa molto più recente dell\'auto -> possibile import', () => {
  const v = Core.extractFromNextData(fixture);
  v.plate = 'GZ123AB';
  const c = byTitle(Core.analyzeIdentity(v, NOW), /più recente/);
  assert.ok(c);
});

test('parole chiave danni multilingua', () => {
  assert.equal(Core.findDamageKeywords('Unfallwagen, Motorschaden').length, 2);
  assert.equal(Core.findDamageKeywords('Auto perfetta, tagliandata').length, 0);
});

test('link richiami per marca', () => {
  assert.match(Src.recallPageFor('Mercedes-Benz'), /mercedes-benz\.it/);
  assert.match(Src.recallPageFor('Citroën'), /citroen\.it/);
  assert.equal(Src.recallPageFor('MarcaInesistente'), null);
});

test('decodifica NHTSA confrontata con la marca', () => {
  const v = { make: 'BMW' };
  assert.equal(Core.compareVinDecode(v, { Make: 'BMW', Model: 'X1', ModelYear: '2016', ErrorCode: '0' })[0].status, 'ok');
  assert.equal(Core.compareVinDecode(v, { Make: 'FIAT', ErrorCode: '0' })[0].status, 'warn');
});

test('parse tabella reale del Portale (react-table, km formattati en-US)', () => {
  const rows = [
    ['Data revisione', 'Esito revisione', 'Km rilevati dall’operatore', 'Targa alla revisione', ''],
    ['12/05/2021', 'REGOLARE', '120.345', 'FK123AB', ''],
    ['10/05/2019', 'REGOLARE', '80.001', 'FK123AB', ''],
    ['02/02/2023', 'RIPETERE', '1,034.500', 'FK123AB', ''],
  ];
  assert.deepEqual(Core.parseRevisioniRows(rows).map((r) => r.km), [120345, 80001, 1034500]);
});

test('semaforo km: giallo finché non ci sono le revisioni, verde se coerenti, rosso se no', () => {
  const v = Core.extractFromNextData(fixture);
  assert.equal(Core.categoryLights(Core.analyze(v, { now: NOW })).km, 'yellow');
  const ok = Core.analyze(v, { now: NOW, revisioni: { plate: 'FK123AB', records: [{ date: '2020-11-01', km: 60000 }, { date: '2022-11-03', km: 95000 }] } });
  assert.equal(Core.categoryLights(ok).km, 'green');
  const bad = Core.analyze(v, { now: NOW, revisioni: { plate: 'FK123AB', records: [{ date: '2024-11-01', km: 150000 }] } });
  assert.equal(Core.categoryLights(bad).km, 'red');
});

test('OCR: targhe con confusioni tipiche e scarto del rumore', () => {
  assert.equal(Core.plateCandidatesFromOcr('I FK 123AB')[0].plate, 'FK123AB');
  assert.equal(Core.plateCandidatesFromOcr('EB8O4ZK')[0].plate, 'EB804ZK');
  assert.equal(Core.plateCandidatesFromOcr('GA 1Z3 8C')[0].plate, 'GA123BC');
  assert.deepEqual(Core.plateCandidatesFromOcr('CONCESSIONARIA ROSSI 0347 123456'), []);
  const ranked = Core.rankPlateCandidates([[{ plate: 'FK123AB', fixes: 1 }], [{ plate: 'FK123AB', fixes: 0 }, { plate: 'EB804ZK', fixes: 0 }]]);
  assert.equal(ranked[0].plate, 'FK123AB');
});

test('estrae le foto dell\'annuncio', () => {
  const f = JSON.parse(JSON.stringify(fixture));
  f.props.pageProps.listingDetails.images = ['https://prod.pictures.autoscout24.net/a.jpg/1280x960.webp'];
  assert.equal(Core.extractFromNextData(f).images.length, 1);
});

test('rilevamento riquadro targa su immagine sintetica', () => {
  const D = require('../extension/src/lib/plate-detect.js');
  const W = 320, H = 240;
  const g = new Uint8ClampedArray(W * H).fill(90);
  // targa chiara 100x22 con "caratteri" scuri
  for (let y = 150; y < 172; y++) for (let x = 110; x < 210; x++) g[y * W + x] = 240;
  for (let k = 0; k < 7; k++) for (let y = 155; y < 167; y++) for (let x = 118 + k * 13; x < 124 + k * 13; x++) g[y * W + x] = 20;
  const r = D.findPlateRegions(g, W, H);
  assert.ok(r.length >= 1);
  assert.ok(Math.abs(r[0].x - 110) <= 2 && Math.abs(r[0].y - 150) <= 2, JSON.stringify(r[0]));
});

test('esiti: furto, RCA, classe ambientale', () => {
  assert.equal(Core.classifyRubati('Il veicolo targato FK123AB non risulta rubato o smarrito').status, 'ok');
  assert.equal(Core.classifyRubati('Nessun risultato trovato').status, 'ok');
  assert.equal(Core.classifyRubati('Veicolo RUBATO - denuncia del 12/01/2024').status, 'alert');
  assert.equal(Core.classifyRubati('Errore captcha'), null);
  assert.equal(Core.classifyRca('Il veicolo risulta coperto da assicurazione. Compagnia: X. Data scadenza: 01/03/2027').status, 'ok');
  assert.equal(Core.classifyRca('Il veicolo non risulta coperto da assicurazione').status, 'warn');
  assert.equal(Core.extractEuroClass('Classe ambientale: EURO 6 D-TEMP'), 'Euro 6 D-TEMP');
  const v = { euroClass: 'Euro 6' };
  const checks = Core.esitiToChecks(v, { rubati: { status: 'ok', ts: 1 }, classe: { euro: 'Euro 4', ts: 1 } });
  assert.equal(checks.find((c) => /rubata/.test(c.title)).status, 'ok');
  assert.equal(checks.find((c) => /Classe/.test(c.title)).status, 'warn');
  assert.equal(Core.categoryLights(checks).documenti, 'yellow');
});

test('targa dal testo: niente falsi positivi tipo "da 100 mm"', () => {
  assert.deepEqual(Core.findItalianPlates('Possibilità di scarico Z1 aperto da 100 mm acciaio'), []);
  assert.deepEqual(Core.findItalianPlates('SCARICO DA 100 MM, CERCHI 19'), []);
  assert.deepEqual(Core.findItalianPlates('MOTORE AB 150 CV'), []);
  const d = Core.findItalianPlatesDetailed('Auto targata FE830KF, tagliandi. Altro: GA123BC');
  assert.deepEqual(d, [{ plate: 'FE830KF', nearTarga: true }, { plate: 'GA123BC', nearTarga: false }]);
  const v = Core.extractFromNextData(fixture);
  v.plateFromText = ['GA123BC']; v.plateFromTextSure = [];
  assert.equal(Core.plateFromListingText(v), null);
  assert.ok(Core.analyzeIdentity(v, NOW).some((c) => /Targa non presente/.test(c.title)));
});

test('OCR reale (Nissan 370Z): la banda blu letta come I/J viene scartata', () => {
  const ranked = Core.rankPlateCandidates([Core.plateCandidatesFromOcr('IFE830KF'), [], Core.plateCandidatesFromOcr('JFE830KF')]);
  assert.equal(ranked[0].plate, 'FE830KF');
  assert.equal(ranked[0].images.length, 2);
  assert.equal(ranked[0].bestFixes, 0);
});
