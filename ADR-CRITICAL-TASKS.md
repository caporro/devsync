# Devsync · Quattro proposte critiche

Riferimento del 20 dicembre 2026 · `main` a `dc26fcddb1395dfd626ffe6c2239b3ea4349febe`. Le schede dell’[audit tecnico](AUDIT-2026-12-09.md) restano la fonte di dettaglio. Sono proposte da valutare con il maintainer. Nessuna autorizza modifiche, accesso ai dati, pubblicazioni o deploy. Usare dati sintetici e seguire [SECURITY.md](SECURITY.md).

<a id="c01"></a>

## C01 · Limitare le automazioni alle autorizzazioni concesse

[G03 · ADR-008 e 011](ADR-GAPS.md#g03) · SEC-02. Chi prepara un’automazione deve poter delegare solo le operazioni autorizzate. Altrimenti una definizione può produrre effetti fuori dal perimetro concordato.

Applicare una regola comune sul server prima dell’esecuzione. Rispettare i limiti di strumenti, letture e scritture indipendentemente da come parte il lavoro. Concordare come trattare le definizioni storiche che eccedono i limiti.

**Accettazione** — Con provider e invii simulati, verificare sia le operazioni ammesse sia quelle negate nei tre ingressi. Al rifiuto controllare assenza di modifiche, invii e accessi non autorizzati. Conservare il risultato senza informazioni riservate.

<a id="c02"></a>

## C02 · Tenere distinti eventi condivisi e dati personali

[G04 · ADR-008](ADR-GAPS.md#g04) · SEC-06. Preservare il registro condiviso evitando che titoli, nomi di allegati e notifiche personali siano visibili o modificabili nel contesto sbagliato.

Vincolare il registro al contesto autenticato su REST e MCP. Distinguere le posizioni di lettura nei diversi vault. Conservare i dati storici senza assegnare arbitrariamente record ambigui.

**Accettazione** — Su due vault con lo stesso identificativo progetto e due utenti, verificare che ogni utente ritrovi i propri eventi e gli eventi condivisi ammessi. Nessun dato personale dell’altro deve apparire nelle risposte. Leggere in un vault lascia intatto il conteggio nell’altro.

<a id="c03"></a>

## C03 · Rendere recuperabili le migrazioni legacy

[G05 · ADR-009](ADR-GAPS.md#g05) · DATA-01. Dare precedenza a questa voce prima di aprire un archivio legacy. Una conversione parziale può nascondere attività o perdere task.

Coordinare i percorsi di inizializzazione, rilevare collisioni e verificare la completezza prima di considerare conclusa la conversione. Conservare la possibilità di ripresa e la compatibilità con i backup esistenti.

**Accettazione** — Simulare inizializzazioni sovrapposte, collisione di contenuti diversi e arresto fra le fasi. Riaprire dall’applicazione e confrontare identità, contenuto, ordine, assegnazioni, commenti e diario di almeno tre segmenti. Un secondo avvio non modifica il risultato. Non coinvolgere dati reali.

<a id="c04"></a>

## C04 · Conservare entrambe le versioni quando due persone modificano un file

[G06 · ADR-001 e 011](ADR-GAPS.md#g06) · DATA-03. Rendere esplicito il conflitto sugli editor di risorse, file di lavoro e disegni per evitare sovrascritture silenziose.

Concordare il contratto con i client supportati e usare la revisione letta dal frontend. Preservare la bozza se il file è cambiato e richiedere una riconciliazione prima del nuovo salvataggio.

**Accettazione** — Eseguire i test di integrazione sulle route usate dagli editor. Quando autorizzato, completare con Playwright su due sessioni. Alla seconda scrittura obsoleta attendere 409, bozza integra e primo salvataggio ancora leggibile. Riconciliare e verificare il contenuto riaprendo il file dal servizio.
