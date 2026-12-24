# Devsync · Test del 24 dicembre 2026

**Decisione.** Integrare su `main` la sola analisi iniziale con questa nota. L'ampliamento della suite e il lavoro sulle mutazioni sono rinviati.

La [misura iniziale](2026-12-24-baseline.md) rileva il 46,95% delle righe, il 41,66% dei rami e il 26,43% delle mutazioni considerate. Nessuno dei 20 flussi ha ancora una prova completa dall'ingresso pubblico alla verifica dell'effetto finale. Per stabilire quali comportamenti siano difettosi servono prove dedicate.

## Alla ripresa

1. Simulare due editor che modificano lo stesso documento usando dati sintetici. Verificare il salvataggio, la rilettura e il recupero della bozza dopo il conflitto.
2. Aggiungere percorsi positivi, negativi e di confine. Ripetere i nuovi casi tre volte e confrontare le misure con lo stesso perimetro iniziale.
3. Registrare risultati e difetti riprodotti in rapporti separati.
