#!/usr/bin/env node
//
// build-rebot-map.mjs
//
// Descarrega el GTFS oficial de FGC (https://dadesobertes.fgc.cat) i pre-calcula
// totes les opcions de "rebot" rellevants: trens entrants a PC que en sortir es
// converteixen en S1 cap a Terrassa N. U.
//
// Output: data/rebot-map.json amb estructura:
// {
//   "buildAt": "2026-05-18T...",
//   "stops": { "PR": {name, ...}, "PC1": {name, parent}, ... },
//   "calendar": { "20260518": ["service_id_1", ...], ... },
//   "rebots": {
//      "service_id_1": [ {dep, depStop, depVia, depTripId,
//                         inRoute, inOriginCode, inOriginName, inTripId,
//                         prArr, prStop, prVia, rebotMin}, ... ],
//      ...
//   }
// }
//
// L'app llegeix aquest JSON i, per a la data/hora actual, retorna les properes
// opcions per agafar a Provença.

import { writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = join(__dirname, "..");
const OUT_FILE = join(PROJECT_DIR, "data/rebot-map.json");
const PUBLIC_FILE = join(PROJECT_DIR, "public/rebot-map.json");

const GTFS_BASE = "https://dadesobertes.fgc.cat/api/explore/v2.1/catalog/datasets/gtfs_zip/files";
// Ids de fitxers obtinguts via:
//   GET /api/explore/v2.1/catalog/datasets/gtfs_zip/exports/json
const GTFS_FILES = {
  routes: "92c45d9df99624d7e05e9ade35ba0ce8",
  trips: "7831854a320cbf4ea5b6b327cd4581af",
  stops: "7068c8d492df76c5125fac081b5e09e9",
  stop_times: "3cc9124c230b72e07df09e27c59eba88",
  calendar_dates: "d39dc8f4edb7fa0cb7ed377a4b0f11f6",
};

// Configurable per altres rebots (Sabadell, Sant Cugat...) en el futur.
const TARGET_ROUTE = "S1";
const TARGET_HEADSIGN_KEYWORD = "Terrassa";
const TERMINAL_STATION = "PC"; // Plaça Catalunya
const USER_STATION = "PR"; // Provença
// Rang acceptable de minuts de rebot. Empíricament FGC fa rebots de 2-5 min al
// mateix andana.
const MIN_REBOT_MIN = 1;
const MAX_REBOT_MIN = 10;

async function fetchCSV(file) {
  const url = `${GTFS_BASE}/${file}`;
  console.log(`  ↓ ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`fetch ${file}: ${res.status}`);
  const text = await res.text();
  return parseCSV(text);
}

function parseCSV(text) {
  const lines = text.replace(/\r/g, "").trim().split("\n");
  const headers = parseCSVLine(lines[0]);
  return lines.slice(1).map((line) => {
    const cells = parseCSVLine(line);
    const obj = {};
    headers.forEach((h, i) => (obj[h] = cells[i] ?? ""));
    return obj;
  });
}

function parseCSVLine(line) {
  const result = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (c === "," && !inQuotes) {
      result.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  result.push(cur);
  return result;
}

function timeToSec(t) {
  const [h, m, s] = t.split(":").map(Number);
  return h * 3600 + m * 60 + s;
}

function viaFromStopId(stopId) {
  // PC1 -> 1, PC10 -> 10, PR2 -> 2
  const m = stopId.match(/[A-Z]+(\d+)$/);
  return m ? parseInt(m[1], 10) : null;
}

async function main() {
  console.log("Downloading GTFS files...");
  const [routes, trips, stops, stopTimes, calendarDates] = await Promise.all([
    fetchCSV(GTFS_FILES.routes),
    fetchCSV(GTFS_FILES.trips),
    fetchCSV(GTFS_FILES.stops),
    fetchCSV(GTFS_FILES.stop_times),
    fetchCSV(GTFS_FILES.calendar_dates),
  ]);
  console.log(
    `  routes=${routes.length} trips=${trips.length} stops=${stops.length} stop_times=${stopTimes.length} calendar=${calendarDates.length}`
  );

  const stopsById = Object.fromEntries(stops.map((s) => [s.stop_id, s]));
  const tripsById = Object.fromEntries(trips.map((t) => [t.trip_id, t]));

  // Group stop_times by trip_id, sorted
  console.log("Indexing stop_times by trip...");
  const tripStops = new Map();
  for (const s of stopTimes) {
    if (!tripStops.has(s.trip_id)) tripStops.set(s.trip_id, []);
    tripStops.get(s.trip_id).push(s);
  }
  for (const arr of tripStops.values()) {
    arr.sort((a, b) => parseInt(a.stop_sequence, 10) - parseInt(b.stop_sequence, 10));
  }

  // Para cada service_id, computa rebots: S1 trips que SURTEN de PCx, i el
  // trip que ACABAVA a la mateixa PCx 1-15 min abans.
  console.log("Computing rebots per service_id...");
  const tripsByService = new Map();
  for (const t of trips) {
    if (!tripsByService.has(t.service_id)) tripsByService.set(t.service_id, []);
    tripsByService.get(t.service_id).push(t);
  }

  const rebotMap = {};

  for (const [serviceId, serviceTrips] of tripsByService) {
    // Index trips d'aquest service per "endpoints"
    const startingAtPC = []; // outbound: { tid, depTime, depStop, depVia, route, headsign }
    const endingAtPC = []; // inbound:  { tid, arrTime, arrStop, arrVia, route, originStop }

    for (const t of serviceTrips) {
      const ss = tripStops.get(t.trip_id);
      if (!ss || ss.length === 0) continue;
      const first = ss[0];
      const last = ss[ss.length - 1];

      // SURT de PCx -> potencial S1 Terrassa outbound
      if (first.stop_id.startsWith(TERMINAL_STATION) && first.stop_id !== TERMINAL_STATION) {
        startingAtPC.push({
          tid: t.trip_id,
          depTime: first.departure_time,
          depSec: timeToSec(first.departure_time),
          depStop: first.stop_id,
          depVia: viaFromStopId(first.stop_id),
          route: t.route_id,
          headsign: t.trip_headsign,
        });
      }
      // ACABA a PCx -> potencial inbound candidat al rebot
      if (last.stop_id.startsWith(TERMINAL_STATION) && last.stop_id !== TERMINAL_STATION) {
        endingAtPC.push({
          tid: t.trip_id,
          arrTime: last.arrival_time,
          arrSec: timeToSec(last.arrival_time),
          arrStop: last.stop_id,
          arrVia: viaFromStopId(last.stop_id),
          route: t.route_id,
          originStop: first.stop_id,
        });
      }
    }

    // Per matching: agrupar endingAtPC per stop_id
    const endingByStop = new Map();
    for (const e of endingAtPC) {
      if (!endingByStop.has(e.arrStop)) endingByStop.set(e.arrStop, []);
      endingByStop.get(e.arrStop).push(e);
    }
    for (const arr of endingByStop.values()) arr.sort((a, b) => a.arrSec - b.arrSec);

    const rebots = [];
    for (const out of startingAtPC) {
      if (out.route !== TARGET_ROUTE) continue;
      if (!out.headsign.toLowerCase().includes(TARGET_HEADSIGN_KEYWORD.toLowerCase())) continue;

      const candidates = endingByStop.get(out.depStop) ?? [];
      // Greedy: el rebot real és sempre el trip que ACABA al mateix stop_id
      // (mateixa via PC) més recentment, dins finestra 1-MAX_REBOT_MIN.
      // Empíricament verificat: PC alterna línies a la mateixa via, i cada
      // parella consecutiva (gap 2-5 min) és un rebot del mateix vehicle físic.
      // Exemple service Vallès dia normal a PC1:
      //   S1in 12:19 → L6out 12:24 (gap 5min, mateix vehicle)
      //   L6in 12:25 → S1out 12:30 (gap 5min, mateix vehicle)
      let match = null;
      for (let i = candidates.length - 1; i >= 0; i--) {
        const c = candidates[i];
        const gap = (out.depSec - c.arrSec) / 60;
        if (gap < MIN_REBOT_MIN) continue;
        if (gap > MAX_REBOT_MIN) break;
        match = c;
        break;
      }
      if (!match) continue;

      // Quan passa l'inbound match per Provença (PR)? És la info clau per a l'usuari.
      const inboundStops = tripStops.get(match.tid);
      const prStop = inboundStops?.find(
        (s) => s.stop_id.startsWith(USER_STATION) && s.stop_id !== USER_STATION
      );
      if (!prStop) continue;

      const originName = stopsById[match.originStop]?.stop_name ?? match.originStop;

      rebots.push({
        dep: out.depTime,
        depStop: out.depStop,
        depVia: out.depVia,
        depTripId: out.tid,
        depRoute: out.route,
        depHeadsign: out.headsign,
        inRoute: match.route,
        inOriginStop: match.originStop,
        inOriginName: originName.replace(/^Barcelona - /, ""),
        inTripId: match.tid,
        prArr: prStop.arrival_time,
        prDep: prStop.departure_time,
        prStop: prStop.stop_id,
        prVia: viaFromStopId(prStop.stop_id),
        rebotMin: Math.round((out.depSec - match.arrSec) / 60),
      });
    }
    rebots.sort((a, b) => timeToSec(a.dep) - timeToSec(b.dep));

    if (rebots.length > 0) {
      rebotMap[serviceId] = rebots;
    }
  }

  // calendar: data (YYYYMMDD) -> [service_id]
  const calendar = {};
  for (const c of calendarDates) {
    if (c.exception_type !== "1") continue; // 1 = service running on date
    if (!calendar[c.date]) calendar[c.date] = [];
    calendar[c.date].push(c.service_id);
  }

  // Minimal stops info per a l'app (només PC* i PR*).
  const minimalStops = {};
  for (const s of stops) {
    if (s.stop_id.startsWith("PC") || s.stop_id.startsWith("PR")) {
      minimalStops[s.stop_id] = {
        name: s.stop_name,
        platform: s.platform_code || null,
        parent: s.parent_station || null,
      };
    }
  }

  const out = {
    buildAt: new Date().toISOString(),
    source: GTFS_BASE,
    target: {
      route: TARGET_ROUTE,
      headsignKeyword: TARGET_HEADSIGN_KEYWORD,
      terminal: TERMINAL_STATION,
      userStation: USER_STATION,
    },
    stops: minimalStops,
    calendar,
    rebots: rebotMap,
  };

  if (!existsSync(dirname(OUT_FILE))) mkdirSync(dirname(OUT_FILE), { recursive: true });
  if (!existsSync(dirname(PUBLIC_FILE))) mkdirSync(dirname(PUBLIC_FILE), { recursive: true });
  const json = JSON.stringify(out);
  writeFileSync(OUT_FILE, json);
  writeFileSync(PUBLIC_FILE, json);
  const sizeKB = Math.round(json.length / 1024);
  const totalRebots = Object.values(rebotMap).reduce((s, a) => s + a.length, 0);
  console.log(
    `\nWrote ${OUT_FILE} + ${PUBLIC_FILE} (${sizeKB} KB, ${
      Object.keys(rebotMap).length
    } services, ${totalRebots} rebots, ${Object.keys(calendar).length} dates).`
  );
}

main().catch((e) => {
  console.error("FATAL:", e);
  process.exit(1);
});
