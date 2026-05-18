import { fetchTripDelays } from "@/lib/gtfs/realtime";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
// Refresc del cache de fetch cada 30s.
export const revalidate = 30;

// Serveix els delays GTFS-RT trip-updates ja parsejats com JSON.
// Format: { [tripId]: { tripDelay, stopDelays: { [stopId]: { arr, dep } } } }
export async function GET() {
  const delays = await fetchTripDelays();
  const obj: Record<string, unknown> = {};
  for (const [tripId, d] of delays) {
    obj[tripId] = d;
  }
  return NextResponse.json(
    { delays: obj, fetchedAt: new Date().toISOString() },
    {
      headers: {
        // Permet polling cada minut sense pegar cada cop a l'origen
        "Cache-Control": "public, max-age=30, stale-while-revalidate=120",
      },
    }
  );
}
