"use client";

import { useEffect, useState } from "react";
import {
  computeNextOptions,
  TZ,
  type ComputedOption,
  type DelayMap,
  type RebotMap,
} from "@/lib/gtfs/compute";

const TICK_MS = 10_000;
const DELAYS_REFRESH_MS = 60_000;
const REBOT_MAP_URL = "/rebot-map.json";
const DELAYS_URL = "/api/delays";

export function LiveOptions() {
  const [rebotMap, setRebotMap] = useState<RebotMap | null>(null);
  const [delays, setDelays] = useState<DelayMap>({});
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [visibleCount, setVisibleCount] = useState(2);
  const STEP = 4;

  // Càrrega inicial del mapa de rebots (un cop per sessió)
  useEffect(() => {
    let cancel = false;
    fetch(REBOT_MAP_URL, { cache: "force-cache" })
      .then((r) => r.json())
      .then((d) => {
        if (!cancel) setRebotMap(d);
      })
      .catch((e) => !cancel && setError(`rebot-map: ${e.message}`));
    return () => {
      cancel = true;
    };
  }, []);

  // Refresc dels delays (cada minut)
  useEffect(() => {
    let cancel = false;
    async function refresh() {
      try {
        const r = await fetch(DELAYS_URL, { cache: "no-store" });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = await r.json();
        if (cancel) return;
        setDelays(j.delays ?? {});
        setError(null);
      } catch (e) {
        if (!cancel) setError(`delays: ${(e as Error).message}`);
      }
    }
    refresh();
    const id = setInterval(refresh, DELAYS_REFRESH_MS);
    return () => {
      cancel = true;
      clearInterval(id);
    };
  }, []);

  // Tick de rellotge (cada 10s) per re-filtrar opcions futures
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), TICK_MS);
    const onVis = () => setNowMs(Date.now());
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  if (error && !rebotMap) {
    return (
      <div className="rounded-xl p-6 bg-red-950/40 border border-red-500/30 text-red-200">
        Error: {error}
      </div>
    );
  }
  if (!rebotMap) {
    return (
      <div className="text-zinc-500 text-sm">Carregant horaris...</div>
    );
  }

  // Demanem un extra per saber si encara hi ha més enllà del que mostrem.
  const options = computeNextOptions(
    rebotMap,
    delays,
    new Date(nowMs),
    visibleCount + 1
  );
  const shown = options.slice(0, visibleCount);
  const hasMore = options.length > visibleCount;

  return (
    <>
      {shown.length === 0 ? (
        <NoOptions />
      ) : (
        <section className="space-y-4">
          {shown.map((opt, i) => (
            <OptionCard
              key={opt.rebot.inTripId + opt.prArrAt.toISOString()}
              index={i}
              option={opt}
              nowMs={nowMs}
            />
          ))}
        </section>
      )}
      {shown.length > 0 && hasMore && (
        <div className="mt-6 flex justify-center">
          <button
            type="button"
            onClick={() => setVisibleCount((c) => c + STEP)}
            className="text-sm text-zinc-400 hover:text-zinc-100 transition px-4 py-2 rounded-full border border-zinc-800 hover:border-zinc-600"
          >
            Carregar més
          </button>
        </div>
      )}
      {error && (
        <div className="mt-8 text-[10px] text-amber-500">
          Hi ha hagut un problema actualitzant els retards: {error}
        </div>
      )}
    </>
  );
}

function OptionCard({
  index,
  option,
  nowMs,
}: {
  index: number;
  option: ComputedOption;
  nowMs: number;
}) {
  const isPrimary = index === 0;
  const prMs = option.prArrAt.getTime();
  const minsToPR = Math.max(0, Math.round((prMs - nowMs) / 60_000));

  const inDelayMin = Math.round(option.inDelaySec / 60);
  const outDelayMin = Math.round(option.outDelaySec / 60);

  const bgClass = isPrimary
    ? "bg-emerald-950/50 border border-emerald-500/30"
    : "bg-zinc-900 border border-zinc-800";

  return (
    <div className={"rounded-xl p-5 " + bgClass}>
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <div className="flex items-baseline gap-2 flex-wrap">
          <LineBadge line={option.rebot.inRoute} />
          <span className="text-2xl font-bold">cap a Pl. Catalunya</span>
        </div>
        {option.rebot.prVia && (
          <span className="text-sm text-zinc-400">Via {option.rebot.prVia}</span>
        )}
      </div>

      <div className="mt-3 flex items-baseline gap-3 flex-wrap">
        <span className="text-4xl font-bold">
          {minsToPR === 0 ? "sortint" : formatDuration(minsToPR)}
        </span>
        <span className="text-2xl text-zinc-400" suppressHydrationWarning>
          {formatHHMM(prMs)}
        </span>
        {inDelayMin !== 0 && <DelayBadge min={inDelayMin} />}
      </div>

      <div className="mt-5 pt-4 border-t border-white/5 text-sm text-zinc-300">
        <div className="text-xs uppercase tracking-wide text-zinc-500 mb-1">
          Continuarà cap a
        </div>
        <div className="flex items-baseline gap-2 flex-wrap">
          <LineBadge line={option.rebot.depRoute} size="sm" />
          <span className="text-zinc-100">{option.rebot.depHeadsign}</span>
          <span className="text-zinc-500">·</span>
          <span suppressHydrationWarning>{formatHHMM(option.depAt.getTime())}</span>
          {option.rebot.depVia && (
            <>
              <span className="text-zinc-500">·</span>
              <span>Via {option.rebot.depVia}</span>
            </>
          )}
          {outDelayMin !== 0 && <DelayBadge min={outDelayMin} />}
        </div>
      </div>
    </div>
  );
}

function LineBadge({
  line,
  size = "md",
}: {
  line: string;
  size?: "sm" | "md";
}) {
  const color = lineColor(line);
  const sizeClasses =
    size === "sm"
      ? "px-1.5 py-0.5 text-xs rounded-md"
      : "px-2.5 py-1 text-base rounded-lg";
  return (
    <span
      className={`inline-block font-bold ${sizeClasses}`}
      style={{ backgroundColor: color, color: "#fff" }}
    >
      {line}
    </span>
  );
}

function lineColor(line: string): string {
  const colors: Record<string, string> = {
    S1: "#EF7900",
    S2: "#88BB0B",
    S5: "#6a6a6a",
    S6: "#6a6a6a",
    S7: "#6a6a6a",
    L6: "#797FBC",
    L7: "#B2600B",
    L12: "#b2aed3",
    R5: "#3dbfc3",
    R6: "#b3b3b3",
  };
  return colors[line] ?? "#444";
}

function DelayBadge({ min }: { min: number }) {
  const sign = min > 0 ? "+" : "";
  const color =
    min > 0
      ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
      : "bg-sky-500/20 text-sky-300 border-sky-500/40";
  const label = min > 0 ? `${sign}${min} min retard` : `${min} min avançat`;
  return (
    <span className={`text-xs font-medium px-2 py-0.5 rounded border ${color}`}>
      {label}
    </span>
  );
}

function NoOptions() {
  return (
    <div className="rounded-xl p-6 bg-zinc-900 border border-zinc-800">
      <div className="text-zinc-300">
        Cap rebot S1 Terrassa programat properament.
      </div>
      <div className="text-zinc-500 text-sm mt-2">
        Possiblement fora d&apos;hores de servei.
      </div>
    </div>
  );
}

function formatDuration(mins: number): string {
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const mm = mins % 60;
  if (mm === 0) return `${h}h`;
  return `${h}h${String(mm).padStart(2, "0")}`;
}

function formatHHMM(ms: number): string {
  return new Intl.DateTimeFormat("ca-ES", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(ms));
}
