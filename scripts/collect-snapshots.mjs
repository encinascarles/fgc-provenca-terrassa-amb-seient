#!/usr/bin/env node
//
// collect-snapshots.mjs
//
// Recull el geojson de FGC cada POLL_MS durant DURATION_MIN. Guarda TOTES les
// dades a un JSONL per fer anàlisi off-line més tard.
//
// També desa la "fotografia" de les prediccions GTFS per a la finestra
// observada, per facilitar comparacions sense recalcular.
//
// Ús:
//   nohup node scripts/collect-snapshots.mjs > /tmp/fgc-collect.log 2>&1 &
//   disown
//

import { readFileSync, writeFileSync, appendFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REBOT_MAP_FILE = join(__dirname, "..", "data/rebot-map.json");

const POLL_MS = parseInt(process.env.POLL_MS || "30000", 10);
const DURATION_MIN = parseInt(process.env.DURATION_MIN || "120", 10);
const TZ = "Europe/Madrid";

function tsTag(d) {
  // YYYYMMDD-HHMM al fus FGC, per identificar la sessió de captura
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const y = parts.find((p) => p.type === "year").value;
  const m = parts.find((p) => p.type === "month").value;
  const day = parts.find((p) => p.type === "day").value;
  const h = parts.find((p) => p.type === "hour").value;
  const mi = parts.find((p) => p.type === "minute").value;
  return `${y}${m}${day}-${h}${mi}`;
}

const START = new Date();
const TAG = tsTag(START);
const SNAPSHOTS_FILE = process.env.SNAPSHOTS_FILE || `/tmp/fgc-${TAG}-snapshots.jsonl`;
const META_FILE = process.env.META_FILE || `/tmp/fgc-${TAG}-meta.json`;
const PREDICTIONS_FILE = process.env.PREDICTIONS_FILE || `/tmp/fgc-${TAG}-predictions.json`;
const DONE_MARKER = `/tmp/fgc-${TAG}-DONE`;

function todayDateKey(now) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  return (
    parts.find((p) => p.type === "year").value +
    parts.find((p) => p.type === "month").value +
    parts.find((p) => p.type === "day").value
  );
}

function madridOffsetMinutes(d) {
  const local = new Date(d.toLocaleString("en-US", { timeZone: TZ })).getTime();
  const utc = new Date(d.toLocaleString("en-US", { timeZone: "UTC" })).getTime();
  return Math.round((local - utc) / 60000);
}

function timeOnDate(hhmmss, now) {
  // GTFS pot tenir hores >= 24:00:00 per a trips passada mitjanit. Les
  // normalitzem afegint 1 dia al moment final.
  const [h, m, s] = hhmmss.split(":").map(Number);
  const extraDays = Math.floor(h / 24);
  const realH = h % 24;
  const baseParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const y = baseParts.find((p) => p.type === "year").value;
  const mo = baseParts.find((p) => p.type === "month").value;
  const d = baseParts.find((p) => p.type === "day").value;
  const offsetMin = madridOffsetMinutes(now);
  const sign = offsetMin >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMin);
  const oh = String(Math.floor(abs / 60)).padStart(2, "0");
  const om = String(abs % 60).padStart(2, "0");
  const hh = String(realH).padStart(2, "0");
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  const baseDate = new Date(`${y}-${mo}-${d}T${hh}:${mm}:${ss}${sign}${oh}:${om}`);
  return new Date(baseDate.getTime() + extraDays * 86_400_000).toISOString();
}

function loadPredictionsForWindow(startDate, durationMin) {
  const map = JSON.parse(readFileSync(REBOT_MAP_FILE, "utf8"));
  const dateKey = todayDateKey(startDate);
  const sids = map.calendar[dateKey] ?? [];
  const startMs = startDate.getTime();
  const endMs = startMs + durationMin * 60_000;
  const out = [];
  for (const sid of sids) {
    for (const r of map.rebots[sid] ?? []) {
      const prIso = timeOnDate(r.prArr, startDate);
      const depIso = timeOnDate(r.dep, startDate);
      const prMs = new Date(prIso).getTime();
      // Inclou prediccions amb prArr dins de [start-3min, end+5min]
      if (prMs >= startMs - 3 * 60_000 && prMs <= endMs + 5 * 60_000) {
        out.push({
          ...r,
          inNc: r.inTripId.split("|")[1] ?? null,
          depNc: r.depTripId.split("|")[1] ?? null,
          prAtIso: prIso,
          depAtIso: depIso,
        });
      }
    }
  }
  out.sort((a, b) => a.prAtIso.localeCompare(b.prAtIso));
  return out;
}

async function fetchGeojson() {
  const url = `https://geotren.fgc.cat/tracker/trens.geojson?_=${Date.now()}`;
  const res = await fetch(url, {
    headers: {
      Referer: "https://geotren.fgc.cat/",
      "User-Agent": "Mozilla/5.0 fgc-collector",
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function condense(f) {
  return {
    ut: f.properties.ut,
    lin: f.properties.lin,
    dir: f.properties.dir,
    origen: f.properties.origen,
    desti: f.properties.desti,
    estacionat_a: f.properties.estacionat_a,
    nc: f.properties.nc,
    id: f.properties.id,
    en_hora: f.properties.en_hora,
    material: f.properties.material,
    pp: (f.properties.properes_parades || []).map((p) => p.parada),
    lon: f.geometry?.coordinates?.[0],
    lat: f.geometry?.coordinates?.[1],
  };
}

async function main() {
  const predictions = loadPredictionsForWindow(START, DURATION_MIN);

  const meta = {
    tag: TAG,
    startIso: START.toISOString(),
    endTargetIso: new Date(START.getTime() + DURATION_MIN * 60_000).toISOString(),
    pollMs: POLL_MS,
    durationMin: DURATION_MIN,
    snapshotsFile: SNAPSHOTS_FILE,
    predictionsFile: PREDICTIONS_FILE,
    rebotMapBuildAt: JSON.parse(readFileSync(REBOT_MAP_FILE, "utf8")).buildAt,
    predictionCount: predictions.length,
  };
  writeFileSync(META_FILE, JSON.stringify(meta, null, 2));
  writeFileSync(PREDICTIONS_FILE, JSON.stringify(predictions, null, 2));
  writeFileSync(SNAPSHOTS_FILE, "");

  console.log(`[collect] tag=${TAG}`);
  console.log(`[collect] start=${START.toISOString()} duration=${DURATION_MIN}min poll=${POLL_MS}ms`);
  console.log(`[collect] snapshots → ${SNAPSHOTS_FILE}`);
  console.log(`[collect] predictions → ${PREDICTIONS_FILE}`);
  console.log(`[collect] meta → ${META_FILE}`);
  console.log(`[collect] ${predictions.length} prediccions a la finestra`);

  const end = START.getTime() + DURATION_MIN * 60_000;
  let snap = 0;
  while (Date.now() < end) {
    try {
      const data = await fetchGeojson();
      const trains = data.features.map(condense);
      appendFileSync(
        SNAPSHOTS_FILE,
        JSON.stringify({ t: Date.now(), trains }) + "\n"
      );
      snap++;
      if (snap % 10 === 0) {
        const now = new Date().toISOString();
        const remain = Math.round((end - Date.now()) / 60000);
        console.log(`[${now}] snap#${snap} (${remain}min remaining)`);
      }
    } catch (e) {
      console.error(`[${new Date().toISOString()}] error: ${e.message}`);
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }

  writeFileSync(DONE_MARKER, new Date().toISOString());
  console.log(`[collect] DONE. snapshots=${snap}`);
}

main().catch((e) => {
  console.error("FATAL:", e);
  process.exit(1);
});
