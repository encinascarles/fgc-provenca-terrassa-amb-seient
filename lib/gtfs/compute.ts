// Funcions pures de càlcul. No fan I/O ni depenen del DOM, així corren tant al
// servidor com al client.

export type Rebot = {
  dep: string;
  depStop: string;
  depVia: number | null;
  depTripId: string;
  depRoute: string;
  depHeadsign: string;
  inRoute: string;
  inOriginStop: string;
  inOriginName: string;
  inTripId: string;
  prArr: string;
  prDep: string;
  prStop: string;
  prVia: number | null;
  rebotMin: number;
};

export type RebotMap = {
  buildAt: string;
  source: string;
  target: {
    route: string;
    headsignKeyword: string;
    terminal: string;
    userStation: string;
  };
  stops: Record<string, { name: string; platform: string | null; parent: string | null }>;
  calendar: Record<string, string[]>;
  rebots: Record<string, Rebot[]>;
};

export type DelayMap = Record<
  string,
  {
    tripDelay: number | null;
    stopDelays: Record<string, { arr: number | null; dep: number | null }>;
  }
>;

export type ComputedOption = {
  rebot: Rebot;
  prArrAt: Date;
  depAt: Date;
  minutsFinsAPR: number;
  inDelaySec: number;
  outDelaySec: number;
};

export const TZ = "Europe/Madrid";

export function todayDateKey(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const y = parts.find((p) => p.type === "year")!.value;
  const m = parts.find((p) => p.type === "month")!.value;
  const d = parts.find((p) => p.type === "day")!.value;
  return `${y}${m}${d}`;
}

function madridOffsetMinutes(d: Date): number {
  const local = new Date(d.toLocaleString("en-US", { timeZone: TZ })).getTime();
  const utc = new Date(d.toLocaleString("en-US", { timeZone: "UTC" })).getTime();
  return Math.round((local - utc) / 60000);
}

// Construeix un Date a partir de "HH:MM:SS" interpretat com a hora local FGC.
// Suporta hores >= 24 (trips passada mitjanit), avançant la data tants dies.
export function timeOnDate(hhmmss: string, now: Date): Date {
  const [hRaw, m, s] = hhmmss.split(":").map(Number);
  const extraDays = Math.floor(hRaw / 24);
  const h = hRaw % 24;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const y = parts.find((p) => p.type === "year")!.value;
  const mo = parts.find((p) => p.type === "month")!.value;
  const d = parts.find((p) => p.type === "day")!.value;
  const off = madridOffsetMinutes(now);
  const sign = off >= 0 ? "+" : "-";
  const abs = Math.abs(off);
  const oh = String(Math.floor(abs / 60)).padStart(2, "0");
  const om = String(abs % 60).padStart(2, "0");
  const base = new Date(
    `${y}-${mo}-${d}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}${sign}${oh}:${om}`
  );
  return new Date(base.getTime() + extraDays * 86_400_000);
}

function pickDelaySec(
  delays: DelayMap,
  tripId: string,
  stopId: string,
  kind: "arr" | "dep"
): number {
  const d = delays[tripId];
  if (!d) return 0;
  const stop = d.stopDelays[stopId];
  if (stop) {
    const v = kind === "arr" ? stop.arr : stop.dep;
    if (v != null) return v;
    const fb = kind === "arr" ? stop.dep : stop.arr;
    if (fb != null) return fb;
  }
  return d.tripDelay ?? 0;
}

// Donat el mapa estàtic, els delays en temps real, l'hora actual i el màxim de
// resultats, retorna les properes opcions "futures" (que encara no han passat
// per Provença). Si cal continua als dies següents fins esgotar el calendari
// (~30 dies endavant), perquè l'usuari pugui demanar tantes opcions com vulgui.
export function computeNextOptions(
  data: RebotMap,
  delays: DelayMap,
  now: Date,
  max: number
): ComputedOption[] {
  const out: ComputedOption[] = [];
  let cursor = new Date(now);
  const MAX_DAYS = 30;

  for (let day = 0; day < MAX_DAYS && out.length < max; day++) {
    const dateKey = todayDateKey(cursor);
    const sids = data.calendar[dateKey] ?? [];
    const rebots: Rebot[] = [];
    for (const sid of sids) {
      const list = data.rebots[sid];
      if (list) rebots.push(...list);
    }
    rebots.sort((a, b) => a.prArr.localeCompare(b.prArr));

    for (const r of rebots) {
      const inSec = pickDelaySec(delays, r.inTripId, r.prStop, "arr");
      const outSec = pickDelaySec(delays, r.depTripId, r.depStop, "dep");
      const prArrAt = new Date(
        timeOnDate(r.prArr, cursor).getTime() + inSec * 1000
      );
      const depAt = new Date(
        timeOnDate(r.dep, cursor).getTime() + outSec * 1000
      );
      const diffMs = prArrAt.getTime() - now.getTime();
      if (diffMs < 0) continue;
      out.push({
        rebot: r,
        prArrAt,
        depAt,
        minutsFinsAPR: Math.round(diffMs / 60_000),
        inDelaySec: inSec,
        outDelaySec: outSec,
      });
      if (out.length >= max) break;
    }
    // Avança ~24h. Pot ser una hora descalibrat al canvi d'horari però el
    // que necessitem és canviar de dateKey, i 24h ho fa de manera fiable.
    cursor = new Date(cursor.getTime() + 86_400_000);
  }
  return out;
}
