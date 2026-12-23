# Devsync · Lacune aperte su main

Consultazione facoltativa. Le istruzioni operative sono in [AGENTS.md](AGENTS.md). Le [proposte critiche](ADR-CRITICAL-TASKS.md) richiedono una decisione separata. I riferimenti SEC e DATA rimandano alle schede dell’[audit tecnico del 9 dicembre](AUDIT-2026-12-09.md). Gli scostamenti sono rilevati nei sorgenti. Nessuna conclusione su dati o installazioni reali.

## MUST · Da adeguare

<a id="g01"></a>

### G01 · ADR-001, 005 e 006 · Percorso utente in Playwright

[Il workflow](.github/workflows/ci.yml) prevede test Node con integrazioni su disco, Vitest in ambiente Node, build e test Docker. Manca una suite Playwright dal browser al vault. Un errore dopo il salvataggio o al cambio di identità può sfuggire ai controlli attuali.

**Chiusura** — Versionare suite, configurazione e comandi ripetibili in locale. Solo con autorizzazione esplicita, su vault sintetico provare login, creazione e modifica di un task, commento, riapertura con rilettura dal servizio, conflitto e accesso negato. Coprire anche i percorsi a rischio modificati e dimostrare che la prova fallisce se il dato non persiste. Prima del tag verificare tutti i casi richiesti sul commit esatto da rilasciare, anche in locale.

<a id="g02"></a>

### G02 · ADR-007 · Diagnosi di una singola esecuzione

In [automation-triggers.js](server/src/automation-triggers.js) e [automation-runtime.js](server/src/automation-runtime.js) i passaggi pianificati riportano l’identità della definizione. Manca un identificativo della singola esecuzione condiviso dalla selezione al risultato e alle scritture. Dopo un errore è difficile decidere se ripetere l’azione.

**Chiusura** — Simulare due esecuzioni della stessa definizione, con un errore dopo una scrittura. Da ciascun ID ricostruire ora, fase, esito ed effetti senza esporre contenuti o credenziali. Il recupero deve evitare effetti doppi.

<a id="g03"></a>

### G03 · ADR-008 e 011 · Limiti delle automazioni

**SEC-02** · [Definizione](server/src/automation-definitions.js) ed [esecuzione](server/src/automation-runtime.js) riprendono gli strumenti e i permessi dichiarati nel file. Manca un confronto indipendente con i permessi concedibili all’autore. Si rischiano operazioni oltre il mandato.

**Chiusura** — Con provider e strumenti simulati verificare che esecuzione manuale, eventi e pianificazione consentano solo strumenti, letture e scritture autorizzati. Provare l’assenza di effetti fuori ambito.

<a id="g04"></a>

### G04 · ADR-008 · Separazione degli eventi personali

**SEC-06** · Il [registro applicativo](server/src/system-log.js) sotto la radice dati è condiviso. I filtri REST e MCP non impongono insieme vault e titolare per i dati personali. Lo [stato di lettura](server/src/mentions.js) è per utente. Con più contesti si rischiano visibilità impropria e notifiche perse.

**Chiusura** — Con due utenti e due vault sintetici nella stessa radice verificare da REST e MCP la separazione dei metadati privati e delle notifiche, mantenendo gli eventi condivisi autorizzati. Gestire in modo conservativo i record storici senza contesto certo.

<a id="g05"></a>

### G05 · ADR-009 · Conversioni dei vecchi archivi

**DATA-01** · In [storage.js](server/src/storage.js) la conversione di `plan/` non ha una protezione comune a tutti gli avvii. Il convertitore del diario considera sufficiente trovare un segmento. Un’interruzione può lasciare visibile solo parte del diario. I [test dei task](server/src/tasks.test.js) provano la ripresa dei metadati, un caso diverso dalla conversione concorrente della directory.

**Chiusura** — Su dati sintetici avviare due inizializzazioni, gestire collisioni e interrompere la conversione a ogni fase. Dopo il riavvio verificare tutti i task, proprietari, ordine, commenti e tre segmenti del diario senza perdite o duplicati. Conservare gli originali fino alla verifica.

<a id="g06"></a>

### G06 · ADR-001 e 011 · Salvataggi concorrenti negli editor

**DATA-03** · Il [client](web/src/lib/api.ts) salva risorse, disegni e file di lavoro senza inviare la revisione letta. Le [route dedicate](server/src/index.js) non richiedono la revisione come fa l’API documenti. Un secondo editor può sovrascrivere una modifica più recente.

**Chiusura** — Verificare sulle route effettive e con due editor in Playwright che il primo salvataggio persista e il secondo, obsoleto, riceva 409 mantenendo la bozza. Dopo riconciliazione verificare la rilettura e la compatibilità dei client supportati.

<a id="g07"></a>

### G07 · ADR-002, 008 e 014 · Configurazione Compose

**SEC-13** · Il [Compose ordinario](docker-compose.yml) compila dalla copia locale e riprende opzioni di accesso dall’ambiente. Il comando nella sezione produzione del [README](README.md#production-deploy) da solo non seleziona l’immagine verificata né assicura le impostazioni per un servizio condiviso. Si rischia di riusare la configurazione di sviluppo.

**Chiusura** — Separare chiaramente le due destinazioni. Con valori fittizi controllare la configurazione risultante senza stampare segreti. Il percorso di produzione deve usare l’immagine verificata, autenticazione, cookie sicuri e configurazione coerente col proxy HTTPS. Una configurazione locale inadatta deve fermarsi prima dell’avvio.

<a id="g08"></a>

### G08 · ADR-001 e 002 · Verifiche dopo gli aggiornamenti di sicurezza

L’[audit backend](https://github.com/caporro/devsync/actions/runs/50678691172) si era fermato su `semver@7.8.0` e i controlli successivi erano stati saltati. La preparazione della 0.1.32 aggiorna [backend](package-lock.json) e [frontend](web/package-lock.json). Il 23 dicembre 2026 entrambi gli audit locali con `npm audit --audit-level=moderate` hanno riportato zero vulnerabilità sui lockfile aggiornati.

**Chiusura** — Prima del tag, ripetere sul commit candidato entrambi gli audit con la stessa soglia, completare la regressione richiesta, inclusi [i percorsi Playwright](#g01), e verificare i controlli saltati. Vedi la [policy di sicurezza](SECURITY.md#security-expectations).

## MUST · Non verificato

| Quando | Riscontro da ottenere |
|---|---|
| V01 · ADR-001, 005 e 012 · Prossimo push o merge | Ricontrollare base, protezioni ed effetti automatici. Dopo il merge verificare commit e diff effettivi e ripetere le prove interessate da conflitti o cambiamenti. Dopo ogni push confrontare lo SHA remoto con quello approvato. Esaminare eventuali fallimenti anche se la CI è facoltativa. |
| V02 · ADR-002, 010 e 014 · Consegna Docker | Il test AMD64 precede la build finale. Collegare tag, SHA, versioni applicativa e MCP, manifest e digest per AMD64 e ARM64. Verificare la disponibilità sul canale. Prima di ogni installazione gestita avviare in isolamento e collaudare l’immagine esatta per la piattaforma di destinazione, anche se riutilizzata. Dopo l’installazione verificare ricevuta, digest attivo, salute, login e apertura di un progetto autorizzato. |
| V03 · ADR-009 · Prima di intervenire sui dati | Il [ripristino sintetico](scripts/restore.test.mjs) è separato dalla suite ordinaria. Verificare l’ultimo ripristino pertinente in isolamento, compresi allegati, revoche e scritture successive. Misurare il tempo di ricostruzione dell’indice. |
| V04 · ADR-006, 008 e 011 · Dipendenze o client modificati | Ripetere installazione, audit, build e prove su clone pulito con entrambi i lockfile. Controllare provenienza, permessi, versioni e combinazioni compatibili di client web e MCP, inclusi errore e campo assente. |
| V05 · ADR-007 e 008 · Esercizio | La salute HTTP riporta processo e modalità di autenticazione. Simulare separatamente problemi di indice, storage e provider, distinguere le funzioni ancora disponibili e cercare marcatori sintetici nei log diagnostici. |

## SHOULD · Raccomandazioni

- **ADR-001** · Non risulta un hook di pre-commit versionato. Valutare un richiamo ai controlli rapidi senza rete, conservando la verifica anche senza hook.
- **ADR-009** · Concordare con chi gestisce i dati la perdita tollerabile e il tempo di recupero. Confrontarli con frequenza delle copie e tempi misurati.
