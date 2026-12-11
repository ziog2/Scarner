/*
 * Test end-to-end dell'estensione in Chromium (Playwright): pagina AutoScout24 e Portale simulati.
 * Uso: npm run test:e2e  (richiede il pacchetto playwright e Chromium installati)
 */
const { chromium } = require('playwright');
const fs = require('fs'); const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const EXT = path.join(ROOT, 'extension');
const fixture = require(path.join(ROOT, 'tests/fixtures/as24-bmw-sinistrata.json'));
const ID = '2d5d1768-7b89-46c7-b564-d4d942a336cc';
fixture.props.pageProps.listingDetails.id = ID;
// Le foto sono passate come data: URL, così il test non dipende dalla rete.
const IMG = 'data:image/webp;base64,' + fs.readFileSync(path.join(__dirname, 'targa-sintetica.webp')).toString('base64');
fixture.props.pageProps.listingDetails.images = [IMG];
const listingHtml = `<!DOCTYPE html><html><body><h1>Annuncio finto</h1><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(fixture)}</script></body></html>`;
// Copia fedele della struttura del Portale (React): select custom, input targa, poi tabella risultati.
const portaleHtml = `<!DOCTYPE html><html><body><div id="modal-root"></div><div id="root">
<div class="SelectComponent"><div class="SelectComponent__select" id="Select" tabindex="0"><input class="SelectComponent__select-valueInput" value="Tipologia veicolo*"><ul class="SelectComponent__select__optionsUl"><li class="SelectComponent__select__optionsUl-li">Tipologia veicolo*</li><li class="SelectComponent__select__optionsUl-li">AUTOVEICOLO</li></ul></div></div>
<input class="InputTextComponent" placeholder="Targa*"><input class="InputTextComponent" placeholder="-- Inserire il captcha --">
<button id="go">Avvia Ricerca</button><div id="res"></div></div>
<script>
const sel=document.getElementById('Select'), ul=sel.querySelector('ul'); let open=false;
sel.addEventListener('click',()=>{open=!open; ul.className='SelectComponent__select__optionsUl '+(open?'SelectComponent__select-show':'');});
ul.querySelectorAll('li').forEach(li=>li.addEventListener('mousedown',()=>{ if(open){ sel.querySelector('input').value=li.textContent; }}));
const rows=[['10/05/2019','REGOLARE','60.120'],['12/05/2021','REGOLARE','95.300'],['02/11/2023','REGOLARE','118.004'],['05/11/2025','REGOLARE','125.900']];
let page=0;
function draw(){ const r=rows.slice(page*2,page*2+2);
 document.getElementById('res').innerHTML='<div class="RevisioniResults"><p><span class="RevisioniResults__voice">Tipologia veicolo :<span class="RevisioniResults__data">AUTOVEICOLO</span></span><span class="RevisioniResults__voice">Targa ricercata :<span class="RevisioniResults__data">FK123AB</span></span></p><table class="w-100 Table"><thead><tr><th>Data revisione</th><th>Esito revisione</th><th>Km rilevati dall\\u2019operatore</th><th>Targa alla revisione</th><th></th></tr></thead><tbody>'+r.map(x=>'<tr><td>'+x[0]+'</td><td>'+x[1]+'</td><td>'+x[2]+'</td><td>FK123AB</td><td></td></tr>').join('')+'</tbody></table><div class="TablePagination"><button class="TablePagination__PageNav bi bi-chevron-right" '+(page>=1?'disabled':'')+'></button></div></div>';
 const nb=document.querySelector('.bi-chevron-right'); nb.onclick=()=>{page++; draw();};
}
document.getElementById('go').onclick=draw;
</script></body></html>`;

const crimnetHtml = `<!DOCTYPE html><html><body><form name="modulo"><input id="targa"><input id="telaio"><input id="codice"><input type="button" id="bottone" value="Cerca"></form><div id="risultato"></div>
<script>document.getElementById('bottone').onclick=()=>{document.getElementById('risultato').innerHTML='<p>Il veicolo targato '+document.getElementById('targa').value+' non risulta rubato o smarrito.</p>';};</script></body></html>`;
const rcaPage = (step) => step === '3'
  ? '<!DOCTYPE html><html><body><div id="content"><h2>Verifica copertura RCA</h2><p>Il veicolo risulta coperto da assicurazione. Compagnia: ESEMPIO SPA. Data scadenza copertura: 01/03/2027</p></div></body></html>'
  : step === '2'
    ? '<!DOCTYPE html><html><body><div id="content"><form method="get"><input type="hidden" name="step" value="3"><select id="tipoVeicolo" name="tipoVeicolo"><option value="">Selezionare</option><option value="A">Autoveicolo</option></select><input id="targa" name="targa"><input id="captcha" name="captcha"><input type="submit" name="ricercaCoperturaVeicolo" value="Ricerca"></form></div></body></html>'
    : '<!DOCTYPE html><html><body><div id="content"><form method="get"><input type="hidden" name="step" value="2"><input type="submit" name="veicolo" value="Veicolo"></form></div></body></html>';

(async () => {
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(require('os').tmpdir(), 'scarner-')), {
    channel: 'chromium', headless: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  await ctx.route('https://www.autoscout24.it/**', (r) => r.fulfill({ contentType: 'text/html', body: listingHtml }));
  await ctx.route('https://www.ilportaledellautomobilista.it/interrogazionistoricorevisioni/**', (r) => r.fulfill({ contentType: 'text/html', body: portaleHtml }));
  await ctx.route('https://www.ilportaledellautomobilista.it/web/**', (r) => r.fulfill({ contentType: 'text/html', body: rcaPage(new URL(r.request().url()).searchParams.get('step')) }));
  await ctx.route('https://crimnet.dcpc.interno.gov.it/**', (r) => r.fulfill({ contentType: 'text/html', body: crimnetHtml }));
  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' || m.text().includes('Scarner')) console.log('PAGE', m.type(), m.text()); });
  await page.goto('https://www.autoscout24.it/annunci/bmw-test-' + ID);
  await page.waitForSelector('#scarner-root');
  await page.locator('#scarner-root .fab').click();
  const lights = async () => page.locator('#scarner-root .light').evaluateAll((els) => els.map((e) => e.textContent + ':' + e.querySelector('i').className));
  console.log('Semafori iniziali', await lights());

  // OCR
  const t0 = Date.now();
  // la ricerca nelle foto parte da sola all'apertura del pannello (nessuna targa nell'annuncio)
  await page.locator('#scarner-root .cands, #scarner-root .note:has-text("Nessuna targa"), #scarner-root .note:has-text("Errore OCR")').first().waitFor({ timeout: 120000 });
  console.log('OCR in', Date.now() - t0, 'ms:', await page.locator('#scarner-root section').nth(0).evaluate(() => document.querySelector('#scarner-root').shadowRoot.querySelector('.cands')?.innerText || document.querySelector('#scarner-root').shadowRoot.innerHTML.match(/Errore OCR[^<]*|Nessuna targa[^<]*/)?.[0]));
  const use = page.locator('#scarner-root .cands button', { hasText: 'Usa' }).first();
  if (await use.count()) await use.click();
  else { const inp = page.locator('#scarner-root input').first(); await inp.fill('FK123AB'); await page.locator('#scarner-root button', { hasText: 'Salva' }).click(); }

  // Verifica km
  const [portale] = await Promise.all([ctx.waitForEvent('page'), page.locator('#scarner-root button', { hasText: 'Verifica km' }).click()]);
  await portale.waitForSelector('#scarner-banner');
  await portale.waitForTimeout(1500);
  console.log('Portale precompilato:', await portale.evaluate(() => [document.querySelector('.SelectComponent__select-valueInput').value, document.querySelector('input[placeholder^="Targa"]').value]));
  await portale.click('#go');
  await portale.waitForFunction(() => /lette \d+ revisioni/.test(document.getElementById('scarner-banner')?.textContent || ''), null, { timeout: 15000 });
  console.log('Banner portale:', await portale.evaluate(() => document.getElementById('scarner-banner').textContent));
  await page.bringToFront();
  await page.waitForTimeout(800);
  console.log('Semafori finali', await lights());
  console.log('Check km:', await page.evaluate(() => [...document.querySelector('#scarner-root').shadowRoot.querySelectorAll('.check b')].map((b) => b.textContent).filter((t) => /[Kk]m/.test(t))));
    // Verifica furto: precompila, l'utente "cerca", l'esito torna nel pannello
  const [crim] = await Promise.all([ctx.waitForEvent('page'), page.locator('#scarner-root button', { hasText: 'Verifica furto' }).click()]);
  await crim.waitForSelector('#scarner-banner');
  console.log('Crimnet precompilato:', await crim.inputValue('#targa'));
  await crim.click('#bottone');
  await crim.waitForFunction(() => /salvato/.test(document.getElementById('scarner-banner').textContent));
  // Verifica RCA: due passaggi del Portale, poi risultato
  const [rca] = await Promise.all([ctx.waitForEvent('page'), page.locator('#scarner-root .link', { hasText: 'Assicurazione RCA' }).locator('button', { hasText: 'Verifica' }).click()]);
  await rca.waitForSelector('#captcha');
  await rca.waitForSelector('#scarner-banner');
  console.log('RCA precompilato:', await rca.inputValue('#targa'), await rca.inputValue('#tipoVeicolo'));
  await rca.click('input[type=submit]');
  await rca.waitForFunction(() => /salvato/.test(document.getElementById('scarner-banner')?.textContent || ''));
  // Richiami: segnato a mano
  await page.bringToFront();
  await page.locator('#scarner-root .link', { hasText: 'Richiami BMW' }).locator('button[title^="Segna come verificato: tutto"]').click();
  await page.waitForTimeout(500);
  const pills = await page.evaluate(() => [...document.querySelector('#scarner-root').shadowRoot.querySelectorAll('.link')].map((l) => l.querySelector('.pill') && (l.querySelector('div').firstChild.textContent + ' = ' + l.querySelector('.pill').textContent)).filter(Boolean));
  console.log('Esiti nel pannello:', pills);
  const summary = await sw.evaluate(async () => { const all = await chrome.storage.local.get(null); return Object.entries(all).filter(([k]) => k.startsWith('summary:')).map(([, v]) => v)[0]; });
  console.log('Riepilogo per il popup:', JSON.stringify({ lights: summary.lights, esiti: Object.fromEntries(Object.entries(summary.esiti).map(([k, v]) => [k, v.status])) }));
  const assert = require('assert');
  assert.equal(summary.esiti.rubati.status, 'ok');
  assert.equal(summary.esiti.rca.status, 'ok');
  assert.equal(summary.esiti.richiami.status, 'ok');
  assert.ok((await lights()).includes('Km:l-green'), 'il semaforo km deve essere verde');
  console.log('OK: flusso completo superato');
  await ctx.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
