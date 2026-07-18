# Skur-beregner

Web-baseret **statisk fordimensionering af skure** efter **Eurocode 5 (EN 1995-1-1)** med dansk nationalt anneks. Indtast skurets mål, tag og placering — få anbefalede tømmerdimensioner for spær, lægter, stolper og rem, samt målsatte tegninger og en roterbar 3D-model.

🔗 **Live:** https://joachimth.github.io/skur-beregner/

---

## Hvad den gør

- **Laster (karakteristiske):**
  - **Sne** efter EN 1991-1-3 + DK NA (sk = 1,0 kN/m², formfaktor μ efter taghældning).
  - **Vind** efter EN 1991-1-4 + DK NA (spidshastighedstryk qp via terrænkategori og referencehøjde, vb,0 24 m/s som standard).
  - **Egenlast** af valgt tagbeklædning + tømmerets egenvægt.
- **Dimensionering** af hvert bærende element med automatisk valg af letteste standardtværsnit der eftervises:
  - **Spær**, **taglægte**, **stolpe**, **rem**.
  - Eftervisning af **bøjning**, **forskydning** (med kcr) og **nedbøjning** (inkl. krybning, kdef) efter EN 1995-1-1.
  - Partialkoefficienter γG = 1,2 / γQ = 1,5, γM = 1,3, kmod efter anvendelsesklasse og lastvarighed.
- **Punktfundamenter:** lodret last pr. stolpe → nødvendig kvadratisk fundamentsstørrelse mod jordens bæreevne (jordtype vælges), med dansk frostfri dybde (min. 0,9 m). Giver størrelse, dybde, jordtryk, betonmængde og antal.
- **Vindafstivning:** vandret vindlast på gavl og langside (netto cp) → dimensionering af enten **trædiagonaler** (tryk med søjlevirkning, EN 1995) eller **vindkryds i stål** (trækstænger). Advarer og vejleder hvis ét felt ikke er nok.
- **Stykliste til indkøb:** antal og længder af hvert element rundet op til standard lagerlængder, tagareal + undertag, spildtillæg (10 % tømmer / 15 % tag) og samlet tømmervolumen.
- **Tegninger** (målsatte SVG): tværsnit, gavl, langside og tagplan med spærplacering.
- **3D-visning:** roterbar trækonstruktion (Three.js) med graceful fallback hvis WebGL mangler.
- **Tagtyper:** sadeltag og pulttag.

## ⚠️ Vigtigt

Resultatet er en **kvalificeret fordimensionering** til overslag og materialeindkøb — **ikke en stemplet statisk beregning**. Få den kontrolleret af en rådgivende ingeniør før udførelse. Beregningerne bruger analytiske pladetilnærmelser og forenklede lastenvelopper egnet til småbygninger.

## Teknisk

| | |
|---|---|
| Stack | Vite + TypeScript, Three.js |
| Tests | Vitest (40 tests — laster, bjælke-eftervisning, geometri, tegninger) |
| Deploy | GitHub Actions → GitHub Pages (workflow-build, kun fra `main`) |

### Udvikling

```bash
bun install
bun run dev        # udviklingsserver
bun run test       # kør tests
bun run typecheck  # TypeScript-check
bun run build      # produktions-build (tsc + vite)
```

### Beregningskernen

Al ingeniørlogik ligger i `src/core/` og er ren, testbar TypeScript uden UI-afhængigheder:

- `loads.ts` — sne, vind, egenlast (EN 1991)
- `timber.ts` — materialeegenskaber (EN 338, C18/C24/C30), kmod, kdef
- `beam.ts` — bjælke-eftervisning (bøjning/forskydning/nedbøjning)
- `dimension.ts` — auto-dimensionering af alle elementer
- `foundation.ts` — punktfundamenter (bæreevne + frostdybde)
- `bracing.ts` — vindafstivning (trædiagonaler / stål-vindkryds)
- `billofmaterials.ts` — stykliste med tømmerlængder og spild
- `geometry.ts` — geometri-udledning
- `drawings.ts` — målsatte SVG-tegninger

Testet med Vitest — 66 tests dækker laster, bjælker, dimensionering, geometri, fundamenter, afstivning og stykliste.

## Licens

MIT
