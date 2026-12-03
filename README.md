# MagicRandk

Valutazione degli artwork di Magic con tornei Elo e apertura di bustine reali.

## Come avviarlo
Il browser deve poter parlare con Scryfall, quindi serve un piccolo server locale (aprire `index.html` con doppio clic può bloccare il salvataggio):

    cd magicrandk
    python3 -m http.server 8000
    # poi apri http://localhost:8000

Oppure carica la cartella su Vercel come sito statico (nessuna build).

## Come funziona
- **Pool ranked**: tutti gli artwork unici delle carte cartacee su Scryfall (`unique=art`), terre/token/set speciali inclusi, set promo e memorabilia esclusi. Si scarica una volta (1–3 minuti) e resta nel browser.
- **Torneo**: 32 artwork casuali, 8 gironi da 4 (6 sfide ciascuno), passano le prime 2 → ottavi (A1-B2, C1-D2…), quarti, semifinali, finale 3° posto, finale. 64 sfide.
- **Elo**: globale per artwork, partenza 1000, K=32. Bonus finale: campione +20, 2° +12, 3° +6.
- **Valuta**: +1 per sfida, +25 a torneo completato.
- **Bustine**: per ogni espansione la configurazione reale delle bustine (pull rate, fogli, foil, slot speciali) da MTGJSON; se MTGJSON non risponde, modello storico per epoca. Prezzo = valore atteso della bustina dai prezzi di mercato Scryfall, 10 monete per 1 $.
- **Cardex**: collezione per set, progresso sulle carte ottenibili da bustina, doppioni convertibili al 50% del prezzo di mercato (si tiene sempre una copia, la foil se c'è).
- **Backup**: Impostazioni → Esporta salvataggio (JSON).

Tasti: ← / → (o 1 / 2) per scegliere, Z per annullare l'ultima sfida.
