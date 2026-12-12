# Fonti gratuite: cosa si può verificare e cosa no

Ricerca fatta a dicembre 2026. Tutte le fonti sotto sono gratuite e consultabili da chiunque.

## Usate da Scarner

| Controllo | Fonte | Dato necessario | Come la usa Scarner |
|---|---|---|---|
| Dati dell'annuncio | JSON `__NEXT_DATA__` della pagina AutoScout24 | – | Automatico |
| Km alle revisioni (dal 1/6/2018) | [Portale dell'Automobilista – Verifica revisioni](https://www.ilportaledellautomobilista.it/interrogazionistoricorevisioni/spa/) | Targa + tipo veicolo | Precompila, **captcha manuale**, poi legge i km in automatico |
| Veicolo rubato o smarrito | [Polizia – Crimnet](https://crimnet.dcpc.interno.gov.it/crimnet/ricerca-targhe-telai-rubati-smarriti) | Targa e/o telaio | Precompila, **captcha manuale** |
| Copertura RCA | [Portale dell'Automobilista – Verifica RCA](https://www.ilportaledellautomobilista.it/web/portale-automobilista/ext/verifica-copertura-rc) | Targa | Copia la targa e apre il servizio |
| Classe ambientale | [Portale dell'Automobilista](https://www.ilportaledellautomobilista.it/web/portale-automobilista/ext/verifica-classe-ambientale-veicolo) | Targa | Copia la targa e apre il servizio |
| Richiami per telaio | Pagine ufficiali dei costruttori (elenco del [MIT](https://www.mit.gov.it/documentazione/campagne-di-richiamo-airbag-takata-verifica-ora-se-il-tuo-veicolo-e-coinvolto)) e [UNRAE](https://richiami.unraeservizi.com/) | VIN | Copia il VIN e apre la pagina della marca |
| Richiami per modello | [KBA](https://www.kba-online.de/rrdb/buerger/), [EU Safety Gate](https://ec.europa.eu/safety-gate-alerts/screen/webReport) | Marca/modello | Link |
| Decodifica VIN | [NHTSA vPIC](https://vpic.nhtsa.dot.gov/api/) (API pubblica, nessuna chiave) | VIN | Automatico |
| Validità VIN | Calcolo locale (ISO 3779: WMI, anno modello, cifra di controllo) | VIN | Automatico |
| Targa dalle foto | OCR locale (Tesseract.js) sulle foto dell'annuncio | – | Automatico su richiesta, da confermare |
| Anno della targa italiana | Stima locale dalla sequenza alfabetica delle targhe | Targa | Automatico, solo indicativo |

## Non verificabile gratis

- **Sinistri**: la banca dati sinistri ANIA/IVASS non è aperta a terzi. Non esiste una fonte pubblica gratuita in Italia. Scarner segnala solo dichiarazioni del venditore e incongruenze nel testo.
- **Km prima del 2018 e km di auto estere**: nessuna fonte pubblica gratuita (eccetto il Car-Pass in Belgio, mostrato se l'annuncio lo fornisce).
- **Proprietari, fermi amministrativi, ipoteche**: visura PRA ACI, a pagamento.
- **Richiami NHTSA (USA)**: esiste un'API gratuita, ma riguarda i modelli venduti negli Stati Uniti; per un'auto europea darebbe risultati fuorvianti, quindi non è usata.
- **Safety Gate / KBA per telaio**: non offrono una ricerca per VIN né un'API pubblica gratuita.

## Perché il captcha non viene aggirato

I servizi del Ministero e della Polizia usano un captcha proprio per impedire le interrogazioni automatiche. Aggirarlo violerebbe le condizioni d'uso e potrebbe portare al blocco del servizio. Scarner riduce il lavoro a scrivere 5 caratteri.
