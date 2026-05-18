import { transit_realtime } from "gtfs-realtime-bindings";

// GTFS-RT trip-updates oficial FGC. Refresca ~cada minut al servidor d'origen.
const META_URL =
  "https://fgc.opendatasoft.com/api/explore/v2.1/catalog/datasets/trip-updates-gtfs_realtime/exports/json";

export type TripDelay = {
  // Delay global (segons). Pot ser 0 o no proveït.
  tripDelay: number | null;
  // Delays per parada concreta (stop_id PR1, PC2, ...). Segons.
  stopDelays: Record<string, { arr: number | null; dep: number | null }>;
};

export type DelayMap = Map<string, TripDelay>;

let memoryCache: { at: number; data: DelayMap } | null = null;
const MEM_TTL_MS = 30_000;

export async function fetchTripDelays(): Promise<DelayMap> {
  if (memoryCache && Date.now() - memoryCache.at < MEM_TTL_MS) {
    return memoryCache.data;
  }
  try {
    const metaRes = await fetch(META_URL, { next: { revalidate: 30 } });
    if (!metaRes.ok) throw new Error(`meta ${metaRes.status}`);
    const meta = (await metaRes.json()) as Array<{ file: { url: string } }>;
    const fileUrl = meta?.[0]?.file?.url;
    if (!fileUrl) throw new Error("no file URL in metadata");

    const fileRes = await fetch(fileUrl, { next: { revalidate: 30 } });
    if (!fileRes.ok) throw new Error(`file ${fileRes.status}`);
    const buf = new Uint8Array(await fileRes.arrayBuffer());
    const feed = transit_realtime.FeedMessage.decode(buf);

    const out: DelayMap = new Map();
    for (const entity of feed.entity ?? []) {
      const tu = entity.tripUpdate;
      if (!tu) continue;
      const tripId = tu.trip?.tripId;
      if (!tripId) continue;

      const stopDelays: TripDelay["stopDelays"] = {};
      for (const stu of tu.stopTimeUpdate ?? []) {
        const stopId = stu.stopId;
        if (!stopId) continue;
        stopDelays[stopId] = {
          arr: stu.arrival?.delay ?? null,
          dep: stu.departure?.delay ?? null,
        };
      }
      out.set(tripId, {
        tripDelay: tu.delay ?? null,
        stopDelays,
      });
    }
    memoryCache = { at: Date.now(), data: out };
    return out;
  } catch (e) {
    console.error("fetchTripDelays failed:", e);
    return memoryCache?.data ?? new Map();
  }
}

// Retorna el delay (segons) més apropiat per a un trip+stop concret. Prioritza
// el delay específic d'aquella parada, fa fallback al delay global del trip.
export function pickDelaySec(
  delays: DelayMap,
  tripId: string,
  stopId: string,
  kind: "arr" | "dep" = "arr"
): number {
  const d = delays.get(tripId);
  if (!d) return 0;
  const stop = d.stopDelays[stopId];
  if (stop) {
    const v = kind === "arr" ? stop.arr : stop.dep;
    if (v != null) return v;
    const fallback = kind === "arr" ? stop.dep : stop.arr;
    if (fallback != null) return fallback;
  }
  return d.tripDelay ?? 0;
}
