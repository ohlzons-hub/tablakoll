# Tablåkoll

En svensk TV-tablå som webbapp. Fungerar i webbläsaren och kan installeras på mobilen ("Lägg till på hemskärmen").

- **Just nu**: vad som går på alla kanaler, med förloppsstapel och de tre nästa programmen.
- **Tablå**: hela dagens tablå per kanal, sju dagar framåt. Pågående program markeras.
- **I kväll**: allt som går 19.30–23.30.
- **Sök** bland alla kommande sändningar, **filter** för film, sport, serier, nyheter, dokumentär och barn.
- **Favoriter**: stjärnmärk kanaler, sparas i webbläsaren.
- Program-detaljer med bild, beskrivning, säsong och avsnitt.

## Så fungerar det

`scripts/fetch-epg.mjs` hämtar tablån (från Allentes öppna tablå-API) och sparar en fil per dag i `data/` plus `data/index.json`. Regionala SVT1-varianter, tolkade/textade specialkanaler och testkanaler hoppas över.
GitHub Actions (`.github/workflows/deploy.yml`) kör skriptet var fjärde timme och publicerar sidan på GitHub Pages.

## Kom igång

1. Lägg filerna i ett GitHub-repo.
2. Under **Settings → Pages**, välj **Source: GitHub Actions**.
3. Kör arbetsflödet en gång under **Actions** (eller pusha till `main`).

Lokalt: `node scripts/fetch-epg.mjs && python3 -m http.server`, öppna http://localhost:8000.
