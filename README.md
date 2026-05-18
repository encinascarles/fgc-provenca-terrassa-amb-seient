# Terrassa amb seient

Web que t'indica quin tren agafar a **Provença** en sentit Plaça Catalunya per
asseure't durant la parada terminal i tornar cap a **Terrassa N. U.** sense
haver d'aixecar-te. Es recalcula sol indefinidament.

## Com funciona

Tot es deriva del **GTFS oficial de FGC** ([Dades Obertes FGC](https://dadesobertes.fgc.cat)):

1. Al build, descarrega `routes.txt`, `trips.txt`, `stop_times.txt`, `stops.txt`,
   `calendar_dates.txt` i pre-calcula un mapa de "rebots": per a cada trip que
   **surt** d'una via concreta de PC (PC1, PC2, ...) com a S1 cap a Terrassa,
   busca el trip que **acaba** a la mateixa via 1-10 minuts abans. Aquest és el
   rebot — mateix vehicle físic.
2. Indexa el resultat per `service_id` (variant operativa) i el guarda a
   `public/rebot-map.json` per ser servit estàticament.

Al runtime:

- El navegador descarrega `public/rebot-map.json` (cache HTTP).
- Cada 60s consulta `/api/delays`, que retorna els retards reals processats des
  del feed [`trip-updates-gtfs_realtime`](https://dadesobertes.fgc.cat/explore/dataset/trip-updates-gtfs_realtime/).
- Cada 10s recalcula les properes opcions al client amb el rellotge actual.

Cap re-càlcul al servidor després del primer hit. La pàgina pot quedar oberta
indefinidament i va promocionant les properes opcions sola.

## Setup local

```bash
npm install
npm run build-data   # descarrega GTFS i pre-calcula rebot-map.json
npm run dev
```

Obre [http://localhost:3000](http://localhost:3000).

## Configuració

A `scripts/build-rebot-map.mjs`:

- `TARGET_ROUTE` — `"S1"` per defecte. Canvia per `"S2"` (Sabadell), etc.
- `TARGET_HEADSIGN_KEYWORD` — `"Terrassa"`. Filtra el destí final.
- `TERMINAL_STATION` — `"PC"` (Plaça Catalunya). Estació on es fa el rebot.
- `USER_STATION` — `"PR"` (Provença). Estació on espera l'usuari.
- `MIN_REBOT_MIN`/`MAX_REBOT_MIN` — finestra de temps de rebot vàlid (1-10 min).

Després de canviar, torna a executar `npm run build-data`.

## Deploy a Vercel

1. Connecta el repo a [vercel.com/new](https://vercel.com/new).
2. Framework: Next.js (detectat automàticament).
3. Build command: `npm run build` (ja inclou el `build-data`).
4. Cap variable d'entorn necessària.

Cada deploy descarrega el GTFS més recent. Per refrescar entre deploys, configura
un cron job a Vercel que faci un re-deploy diari.

## Endpoints utilitzats (oficials, sense autenticació)

- `https://dadesobertes.fgc.cat/api/explore/v2.1/catalog/datasets/gtfs_zip/files/<id>`
- `https://fgc.opendatasoft.com/api/explore/v2.1/catalog/datasets/trip-updates-gtfs_realtime/exports/json`

## Limitacions conegudes

- En cas d'incidència operativa (avaria, freqüència alterada) FGC pot reassignar
  vehicles a serveis diferents. El GTFS-RT trip-updates compensa retards puntuals
  però no aquestes re-assignacions de fons.
- Validació empírica en una franja midday: 9/12 confirmacions de rebot del mateix
  vehicle físic (els 3 fallits eren pèrdues de polling de 30s, no errors del
  matching).
