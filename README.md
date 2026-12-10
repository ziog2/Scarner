# Scarner

Estensione per Chrome che, mentre guardi un annuncio su **AutoScout24**, legge in automatico tutti i dati dell'auto e li controlla usando **solo fonti gratuite**: incongruenze nell'annuncio, km alle revisioni, richiami, furto, assicurazione.

Non è un report tipo carVertical: quelle aziende comprano dati da officine, assicurazioni e registri esteri. Scarner fa tutto quello che si può fare gratis e legalmente, e dice chiaramente cosa **non** è stato possibile verificare.

## Cosa fa

**In automatico, appena apri l'annuncio**

- Legge marca, modello, km, immatricolazione, prezzo, venditore, descrizione, dichiarazioni su incidenti e tagliandi (dal JSON della pagina, non dal testo visibile).
- Controlla la media km/anno (troppo bassa = possibile contachilometri scalato).
- Confronta i km dichiarati con quelli scritti nella descrizione.
- Cerca parole sospette nel testo (sinistrata, grandinata, motore rotto, airbag esplosi, "visto e piaciuto", Unfallwagen, ecc.) e segnala la **contraddizione** quando l'annuncio dice "senza incidenti".
- Confronta il prezzo con la mediana AutoScout24 (molto sotto = danni nascosti o truffa).
- Se trova targa o telaio nel testo: valida il VIN, ne ricava il costruttore e lo confronta con la marca, stima l'anno della targa italiana (possibile auto importata o reimmatricolata).
- Con il VIN, decodifica gratis tramite l'API pubblica NHTSA vPIC.
- Mostra un **semaforo per categoria** (Km, Sinistri, Identità, Richiami, Prezzo). Il semaforo dei km diventa verde solo dopo il confronto con lo storico revisioni.

**Targa dalle foto (OCR)**

- Il pulsante "Cerca la targa nelle foto" analizza fino a 10 foto dell'annuncio: individua i rettangoli chiari con le proporzioni di una targa e li legge con Tesseract.js, **tutto nel tuo browser** (nessun servizio esterno, nessun costo).
- Propone le targhe trovate (con quante foto la confermano) e le usi con un clic. Va sempre controllata sulla foto: l'OCR può sbagliare.
- Limite reale: i concessionari coprono quasi sempre la targa con il loro logo e molti privati la sfocano. In quei casi bisogna chiederla al venditore.

**Semi-automatico (serve la targa, il captcha lo inserisci tu)**

- **Km alle revisioni** dal Portale dell'Automobilista (dal 1° giugno 2018): Scarner apre il servizio, precompila targa e tipo veicolo, e quando compaiono i risultati legge date e km (anche su più pagine) e li confronta con l'annuncio (km in calo tra revisioni o annuncio sotto l'ultima revisione = allarme). Funziona anche se apri il Portale a mano: i km vengono salvati per targa.
- **Veicolo rubato**: apre la ricerca della Polizia (Crimnet) con targa e telaio già inseriti; l'esito viene letto e salvato.
- **RCA attiva** e **classe ambientale**: precompila tipo veicolo e targa sul Portale; l'esito viene letto e salvato (la classe Euro ufficiale è confrontata con l'annuncio).
- **Richiami**: apre la pagina ufficiale del costruttore (copiando il VIN), la ricerca UNRAE, la banca dati KBA ed EU Safety Gate. Il risultato lo segni tu con ✓ o ✗.
- Tutti gli esiti restano salvati (per annuncio e per targa) e compaiono nel pannello e nel **popup** dell'icona Scarner.
- Se l'annuncio offre un report partner (es. Carfax) o il Car-Pass belga, mostra il link.

Il captcha **non viene aggirato**: è una scelta voluta, per restare nei termini d'uso dei servizi pubblici.

Dettagli su ogni fonte e sui limiti: [docs/FONTI.md](docs/FONTI.md).

## Installazione (modalità sviluppatore)

1. Scarica il repository (pulsante *Code → Download ZIP*) ed estrailo.
2. Apri `chrome://extensions` e attiva **Modalità sviluppatore** in alto a destra.
3. Clicca **Carica estensione non pacchettizzata** e scegli la cartella `extension`.
4. Apri un annuncio su autoscout24.it: in basso a destra compare il pulsante **Scarner**.

## Sviluppo

Nessuna dipendenza e nessun build: il codice in `extension/` è quello caricato da Chrome.

```
extension/
  manifest.json
  src/lib/core.js            logica pura: estrazione dati, controlli, VIN, targhe, parsing revisioni
  src/lib/sources.js         fonti gratuite e link richiami per marca
  src/content/autoscout.js   pannello sulla pagina dell'annuncio
  src/content/portale-revisioni.js  precompilazione e lettura km dal Portale dell'Automobilista
  src/content/crimnet.js     precompilazione ricerca veicoli rubati
  src/lib/plate-detect.js    ricerca dei riquadri da targa nelle foto
  src/offscreen/             OCR con Tesseract.js (documento offscreen)
  vendor/tesseract/          Tesseract.js 7, core WASM e modello inglese (Apache 2.0)
  src/background.js          decodifica VIN (NHTSA) e apertura servizi
tests/                       test con node:test
```

```
npm test           # test unitari
npm run test:e2e   # estensione vera in Chromium con Playwright, pagine simulate
```

## Idee per le prossime versioni

- Supporto ad altri siti (Subito, Automobile.it, mobile.de).
- Confronto con le offerte simili per individuare annunci duplicati o clonati.
