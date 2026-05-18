#!/usr/bin/env node
//
// validate-predictions.mjs
//
// Compara prediccions GTFS amb realitat (geojson en temps real) durant N min.
//
// 1. Carrega data/rebot-map.json
// 2. Calcula prediccions per a la finestra [now, now+DURATION+5min]
// 3. Polleja geojson cada POLL_MS i registra trens a PR/PC
// 4. Al final, contrasta cada predicció:
//      - Hi va haver un tren de la línia esperada a la via esperada de PR? Quan?
//      - Hi va haver un tren de la línia esperada a la via esperada de PC sortint? Quan?
//      - El mateix `ut` apareix a entrada i sortida? (Confirma el rebot.)
//
// Output: /tmp/fgc-validation.report (text human-readable)
//

import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REBOT_MAP_FILE = join(__dirname, "..", "data/rebot-map.json");
const SNAPSHOTS_FILE = process.env.SNAPSHOTS_FILE || "/tmp/fgc-snapshots.jsonl";
const REPORT_FILE = process.env.REPORT_FILE || "/tmp/fgc-validation.report";
const PREDICTIONS_FILE = process.env.PREDICTIONS_FILE || "/tmp/fgc-predictions.json";
const TZ = "Europe/Madrid";
const POLL_MS = parseInt(process.env.POLL_MS || "30000", 10);
const DURATION_MIN = parseInt(process.env.DURATION_MIN || "20", 10);
const WINDOW_PADDING_MIN = 5;

const rebotMap = JSON.parse(readFileSync(REBOT_MAP_FILE, "utf8"));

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
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const y = parts.find((p) => p.type === "year").value;
  const m = parts.find((p) => p.type === "month").value;
  const d = parts.find((p) => p.type === "day").value;
  const offsetMin = madridOffsetMinutes(now);
  const sign = offsetMin >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMin);
  const oh = String(Math.floor(abs / 60)).padStart(2, "0");
  const om = String(abs % 60).padStart(2, "0");
  return new Date(`${y}-${m}-${d}T${hhmmss}${sign}${oh}:${om}`);
}

function fmtTime(d) {
  return new Intl.DateTimeFormat("ca-ES", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(d);
}

function getPredictions(now, durationMin) {
  const sids = rebotMap.calendar[todayDateKey(now)] ?? [];
  const out = [];
  for (const sid of sids) {
    for (const r of rebotMap.rebots[sid] ?? []) {
      const prAt = timeOnDate(r.prArr, now);
      const depAt = timeOnDate(r.dep, now);
      const minsToPr = (prAt.getTime() - now.getTime()) / 60_000;
      // Inclou prediccions amb prArr dins de [-2, +durationMin+padding]
      if (minsToPr > -2 && minsToPr < durationMin + WINDOW_PADDING_MIN) {
        out.push({
          prArr: r.prArr,
          prStop: r.prStop,
          inRoute: r.inRoute,
          inOriginName: r.inOriginName,
          inTripId: r.inTripId,
          inNc: r.inTripId.split("|")[1] ?? null,
          dep: r.dep,
          depStop: r.depStop,
          depRoute: r.depRoute,
          depHeadsign: r.depHeadsign,
          depTripId: r.depTripId,
          depNc: r.depTripId.split("|")[1] ?? null,
          rebotMin: r.rebotMin,
          prAt: prAt.toISOString(),
          depAt: depAt.toISOString(),
        });
      }
    }
  }
  out.sort((a, b) => a.prAt.localeCompare(b.prAt));
  return out;
}

async function fetchGeojson() {
  const url = `https://geotren.fgc.cat/tracker/trens.geojson?_=${Date.now()}`;
  const res = await fetch(url, {
    headers: {
      Referer: "https://geotren.fgc.cat/",
      "User-Agent": "Mozilla/5.0 fgc-validator",
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function observe() {
  writeFileSync(SNAPSHOTS_FILE, "");
  const start = Date.now();
  const end = start + DURATION_MIN * 60_000;
  console.log(
    `[observe] duration=${DURATION_MIN}min poll=${POLL_MS / 1000}s start=${fmtTime(new Date(start))} end=${fmtTime(new Date(end))}`
  );
  while (Date.now() < end) {
    try {
      const data = await fetchGeojson();
      const trains = data.features
        .filter((f) => {
          const p = f.properties;
          // Interessen: aturats a PR/PC, o anant cap a PC (qualsevol línia)
          return (
            (p.estacionat_a && (p.estacionat_a.startsWith("PR") || p.estacionat_a.startsWith("PC"))) ||
            p.desti === "PC" ||
            (p.properes_parades || []).some((pp) => pp.parada === "PC" || pp.parada === "PR")
          );
        })
        .map((f) => ({
          ut: f.properties.ut,
          lin: f.properties.lin,
          dir: f.properties.dir,
          origen: f.properties.origen,
          desti: f.properties.desti,
          estacionat_a: f.properties.estacionat_a,
          nc: f.properties.nc,
          id: f.properties.id,
          pp: (f.properties.properes_parades || []).map((p) => p.parada),
        }));
      appendFileSync(
        SNAPSHOTS_FILE,
        JSON.stringify({ t: Date.now(), trains }) + "\n"
      );
      const atPR = trains.filter((t) => t.estacionat_a === "PR").length;
      const atPC = trains.filter((t) => t.estacionat_a === "PC").length;
      console.log(
        `[${fmtTime(new Date())}] interest=${trains.length} atPR=${atPR} atPC=${atPC}`
      );
    } catch (e) {
      console.error(`[${fmtTime(new Date())}] error: ${e.message}`);
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  console.log("Observation finished.");
}

function analyze(predictions) {
  const snapshots = readFileSync(SNAPSHOTS_FILE, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));

  const lines = [];
  lines.push(`# Validation Report`);
  lines.push(`Generated: ${fmtTime(new Date())}`);
  lines.push(`Predictions: ${predictions.length} · Snapshots: ${snapshots.length}`);
  lines.push("");

  let inboundOK = 0;
  let outboundOK = 0;
  let ncMatchInbound = 0;
  let ncMatchOutbound = 0;
  let utMatchedRebot = 0;

  for (const p of predictions) {
    const prTime = new Date(p.prAt).getTime();
    const depTime = new Date(p.depAt).getTime();

    // Observacions INBOUND: trens amb lin=inRoute aturats a prStop (o passant a prop) en ±4 min
    const inboundObs = [];
    for (const snap of snapshots) {
      const dtMin = (snap.t - prTime) / 60_000;
      if (Math.abs(dtMin) > 4) continue;
      for (const tr of snap.trains) {
        // El geojson en temps real només retorna estacionat_a = "PR" (sense
        // via) o "PC". No podem distingir via empíricament.
        if (tr.lin === p.inRoute && tr.estacionat_a === "PR" && tr.desti === "PC") {
          inboundObs.push({ ...tr, t: snap.t, dtMin });
        }
      }
    }

    // Observacions OUTBOUND: trens amb lin=depRoute aturats a depStop (rebot) o sortint en ±4 min
    const outboundObs = [];
    for (const snap of snapshots) {
      const dtMin = (snap.t - depTime) / 60_000;
      if (Math.abs(dtMin) > 4) continue;
      for (const tr of snap.trains) {
        // Outbound: línia objectiu, destí cap a Terrassa (no PC), sortint de PC
        // (estacionat_a == PC just abans de marxar, o ja al carril fora)
        if (
          tr.lin === p.depRoute &&
          tr.desti !== "PC" &&
          (tr.estacionat_a === "PC" || tr.estacionat_a === null)
        ) {
          outboundObs.push({ ...tr, t: snap.t, dtMin });
        }
      }
    }

    // Match per nc
    const inboundByNc = inboundObs.find((o) => o.nc === p.inNc);
    const outboundByNc = outboundObs.find((o) => o.nc === p.depNc);
    if (inboundByNc) ncMatchInbound++;
    if (outboundByNc) ncMatchOutbound++;

    const inboundUTs = [...new Set(inboundObs.map((o) => o.ut))];
    const outboundUTs = [...new Set(outboundObs.map((o) => o.ut))];
    const utOverlap = inboundUTs.filter((u) => outboundUTs.includes(u));

    if (inboundObs.length > 0) inboundOK++;
    if (outboundObs.length > 0) outboundOK++;
    if (utOverlap.length > 0) utMatchedRebot++;

    // Calcula desfasaments
    let inboundDelay = "";
    if (inboundObs.length > 0) {
      const closest = inboundObs.reduce((a, b) =>
        Math.abs(a.dtMin) < Math.abs(b.dtMin) ? a : b
      );
      const sign = closest.dtMin >= 0 ? "+" : "";
      inboundDelay = ` (delay ${sign}${closest.dtMin.toFixed(1)}min)`;
    }
    let outboundDelay = "";
    if (outboundObs.length > 0) {
      const closest = outboundObs.reduce((a, b) =>
        Math.abs(a.dtMin) < Math.abs(b.dtMin) ? a : b
      );
      const sign = closest.dtMin >= 0 ? "+" : "";
      outboundDelay = ` (delay ${sign}${closest.dtMin.toFixed(1)}min)`;
    }

    lines.push(
      `## ${p.prArr} ${p.prStop} | ${p.inRoute} ← ${p.inOriginName.padEnd(20)} → rebot ${p.dep} ${p.depStop} as ${p.depRoute}`
    );
    lines.push(
      `   INBOUND  ${inboundObs.length > 0 ? "✓" : "✗"}${inboundDelay} ${inboundObs.length > 0 ? `[${inboundUTs.join(",")}]` : ""}`
    );
    lines.push(
      `     nc match (${p.inNc}): ${inboundByNc ? "✓" : "✗"}`
    );
    lines.push(
      `   OUTBOUND ${outboundObs.length > 0 ? "✓" : "✗"}${outboundDelay} ${outboundObs.length > 0 ? `[${outboundUTs.join(",")}]` : ""}`
    );
    lines.push(
      `     nc match (${p.depNc}): ${outboundByNc ? "✓" : "✗"}`
    );
    lines.push(
      `   REBOT ut overlap: ${utOverlap.length > 0 ? "✓ " + utOverlap.join(",") : "✗"}`
    );
    lines.push("");
  }

  lines.push("# Summary");
  lines.push(`  Inbound observed at expected PR stop: ${inboundOK}/${predictions.length}`);
  lines.push(`  Outbound observed at expected PC stop: ${outboundOK}/${predictions.length}`);
  lines.push(`  nc match (inbound):  ${ncMatchInbound}/${predictions.length}`);
  lines.push(`  nc match (outbound): ${ncMatchOutbound}/${predictions.length}`);
  lines.push(`  UT consistent inbound→outbound (rebot confirmed): ${utMatchedRebot}/${predictions.length}`);

  return lines.join("\n");
}

async function main() {
  const now = new Date();
  const predictions = getPredictions(now, DURATION_MIN);
  console.log(`Predictions in window (next ${DURATION_MIN} min):`);
  for (const p of predictions) {
    console.log(
      `  ${p.prArr} ${p.prStop} | ${p.inRoute} ← ${p.inOriginName} | rebot ${p.dep} ${p.depStop} as ${p.depRoute} (nc inbound=${p.inNc}, outbound=${p.depNc})`
    );
  }
  writeFileSync(PREDICTIONS_FILE, JSON.stringify(predictions, null, 2));

  await observe();

  const report = analyze(predictions);
  writeFileSync(REPORT_FILE, report);
  console.log("\n=== REPORT ===\n" + report);
}

main().catch((e) => {
  console.error("FATAL:", e);
  process.exit(1);
});
