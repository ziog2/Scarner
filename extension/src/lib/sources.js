/*
 * Scarner - elenco delle fonti gratuite e dei link ai controlli richiami dei costruttori.
 * Fonte dei link costruttori: pagina MIT "Campagne di richiamo airbag Takata"
 * (https://www.mit.gov.it/documentazione/campagne-di-richiamo-airbag-takata-verifica-ora-se-il-tuo-veicolo-e-coinvolto).
 * Molte di queste pagine controllano TUTTI i richiami aperti sul telaio, non solo Takata.
 */
(function (root) {
  'use strict';

  const SOURCES = {
    revisioni: {
      name: 'Portale dell\'Automobilista – Verifica revisioni',
      url: 'https://www.ilportaledellautomobilista.it/interrogazionistoricorevisioni/spa/',
      needs: 'targa',
      covers: 'Date, esito e km di ogni revisione dal 1° giugno 2018 (solo veicoli immatricolati in Italia).',
      captcha: true,
    },
    rubati: {
      name: 'Polizia – Ricerca veicoli rubati o smarriti (Crimnet)',
      url: 'https://crimnet.dcpc.interno.gov.it/crimnet/ricerca-targhe-telai-rubati-smarriti',
      needs: 'targa o telaio',
      covers: 'Segnalazioni di furto/smarrimento nella banca dati interforze.',
      captcha: true,
    },
    rca: {
      name: 'Portale dell\'Automobilista – Verifica copertura RCA',
      url: 'https://www.ilportaledellautomobilista.it/web/portale-automobilista/ext/verifica-copertura-rc',
      needs: 'targa',
      covers: 'Se il veicolo è assicurato oggi (non indica la compagnia).',
      captcha: true,
    },
    classeAmbientale: {
      name: 'Portale dell\'Automobilista – Classe ambientale',
      url: 'https://www.ilportaledellautomobilista.it/web/portale-automobilista/ext/verifica-classe-ambientale-veicolo',
      needs: 'targa',
      covers: 'Classe Euro registrata in Motorizzazione (utile per confrontarla con l\'annuncio).',
      captcha: true,
    },
    unrae: {
      name: 'UNRAE – Ricerca richiami (varie marche)',
      url: 'https://richiami.unraeservizi.com/',
      needs: 'telaio',
      covers: 'Campagne di richiamo comunicate dalle case aderenti.',
    },
    mitTakata: {
      name: 'MIT – Campagne richiamo airbag Takata',
      url: 'https://www.mit.gov.it/documentazione/campagne-di-richiamo-airbag-takata-verifica-ora-se-il-tuo-veicolo-e-coinvolto',
      needs: 'telaio',
      covers: 'Elenco ufficiale dei link di verifica per marca.',
    },
    kba: {
      name: 'KBA (Germania) – Banca dati richiami',
      url: 'https://www.kba.de/DE/Themen/Marktueberwachung/Rueckrufe/rueckrufe_node.html',
      needs: 'marca/modello',
      covers: 'Richiami registrati dall\'autorità tedesca, per modello (non per telaio).',
    },
    safetyGate: {
      name: 'EU Safety Gate – Allerte prodotti pericolosi',
      url: 'https://ec.europa.eu/safety-gate-alerts/screen/webReport',
      needs: 'marca/modello',
      covers: 'Allerte UE (categoria "Motor vehicles"), per modello.',
    },
    nhtsa: {
      name: 'NHTSA vPIC – Decodifica VIN',
      url: 'https://vpic.nhtsa.dot.gov/',
      needs: 'telaio',
      covers: 'Decodifica marca/modello/anno dal VIN (banca dati USA, completa soprattutto per auto vendute in Nord America).',
      api: true,
    },
  };

  // Chiave: marca normalizzata (minuscolo, senza spazi/accents) -> pagina di verifica richiami del costruttore.
  const RECALL_PAGES = {
    audi: 'https://www.audi.it/it/service/recall-takata-airbag/',
    bmw: 'https://www.bmw.it/it/piu-bmw/azioni-di-richiamo-BMW-Group.html',
    mini: 'https://www.bmw.it/it/piu-bmw/azioni-di-richiamo-BMW-Group.html',
    chevrolet: 'https://www.opel.it/post-vendita/check-vin.html',
    opel: 'https://www.opel.it/post-vendita/check-vin.html',
    chrysler: 'https://www.recall.stellantis.it/#/takata/it/it/Chrysler',
    dodge: 'https://www.recall.stellantis.it/#/takata/it/it/Dodge',
    jeep: 'https://www.recall.stellantis.it/#/takata/it/it/Jeep',
    lancia: 'https://www.recall.stellantis.it/#/takata/it/it/Lancia',
    ram: 'https://www.recall.stellantis.it/#/takata/it/it/Ram',
    fiat: 'https://www.recall.stellantis.it/',
    alfaromeo: 'https://www.recall.stellantis.it/',
    abarth: 'https://www.recall.stellantis.it/',
    citroen: 'https://www.citroen.it/post-vendita/campagne-di-richiamo.html',
    ds: 'https://www.dsautomobiles.it/la-tua-auto-ds/my-ds/campagna-di-richiamo.html',
    dsautomobiles: 'https://www.dsautomobiles.it/la-tua-auto-ds/my-ds/campagna-di-richiamo.html',
    peugeot: 'https://www.peugeot.it/tools/campagne-di-richiamo.html',
    daihatsu: 'https://richiami.unraeservizi.com/ricerca.php?casa=HA',
    ferrari: 'https://www.ferrari.com/it-IT/auto/recall-campaigns',
    ford: 'https://www.ford.it/supporto/campagne-di-richiamo',
    honda: 'https://www.honda.it/cars/owners/airbag-recall.html',
    jaguar: 'https://topix.jaguar.jlrext.com/topix/vehicle/lookupForm',
    landrover: 'https://topix.jaguar.jlrext.com/topix/vehicle/lookupForm',
    lexus: 'https://www.lexus.it/clienti/vehicle-recall',
    mazda: 'https://www.mazda.it/servizi-clienti/la-mia-auto/campagne-di-richiamo/',
    mercedesbenz: 'https://www.mercedes-benz.it/passengercars/services/recall.html',
    mitsubishi: 'https://richiami.unraeservizi.com/ricerca.php?casa=HF',
    nissan: 'https://richiami.unraeservizi.com/ricerca.php?casa=HB',
    seat: 'https://www.seat-italia.it/service/servizio-clienti/azioni-di-richiamo/campagna-di-richiamo-airbag',
    cupra: 'https://www.seat-italia.it/service/servizio-clienti/azioni-di-richiamo/campagna-di-richiamo-airbag',
    skoda: 'https://www.skoda-auto.it/service/campagna-di-richiamo-airbag',
    subaru: 'https://www.subaru.it/subaristi/campagne-richiamo/',
    suzuki: 'https://auto.suzuki.it/dealer/modelrecall.aspx',
    tesla: 'https://service.tesla.com/en-US/vin-recall-search',
    toyota: 'https://www.toyota.it/clienti/customer-first/campagne-richiamo',
    volkswagen: 'https://www.volkswagen.it/it/area-clienti/informazioni-utili/altre-informazioni/campagne-di-richiamo/campagna-richiamo-airbag.html',
  };

  function normalizeMake(make) {
    return String(make || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
  }

  function recallPageFor(make) {
    return RECALL_PAGES[normalizeMake(make)] || null;
  }

  /** Cosa NON si può verificare gratuitamente (mostrato all'utente per onestà). */
  const LIMITS = [
    'Storico sinistri: in Italia la banca dati ANIA/IVASS non è accessibile a terzi. Nessuna fonte pubblica gratuita.',
    'Km prima di giugno 2018 e km di auto estere: non esiste una fonte pubblica gratuita (i report a pagamento usano dati di officine e assicurazioni).',
    'Proprietari precedenti, fermi amministrativi e ipoteche: solo con visura PRA ACI, a pagamento.',
    'I servizi pubblici italiani hanno un CAPTCHA: Scarner precompila i campi, ma il captcha lo inserisci tu. Non viene aggirato.',
    'Richiami: non esiste un\'API europea gratuita per telaio; Scarner apre la pagina ufficiale del costruttore, dove inserisci il VIN.',
  ];

  const api = { SOURCES, RECALL_PAGES, LIMITS, recallPageFor };
  root.ScarnerSources = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
