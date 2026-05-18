import { ImageResponse } from "next/og";

export const alt = "Terrassa amb seient";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function OG() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          background: "linear-gradient(135deg, #0a0a0a 0%, #1c1917 100%)",
          color: "white",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: 80,
          fontFamily: "system-ui, sans-serif",
        }}
      >
        {/* Top: chair badge + caption */}
        <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
          <ChairBadge size={140} />
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ fontSize: 32, color: "#a1a1aa" }}>FGC</div>
            <div style={{ fontSize: 38, color: "white", fontWeight: 700 }}>
              S1 Provença → Terrassa
            </div>
          </div>
        </div>

        {/* Bottom: title block */}
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div
            style={{
              fontSize: 128,
              fontWeight: 900,
              lineHeight: 1,
              letterSpacing: -4,
              color: "white",
            }}
          >
            Terrassa
          </div>
          <div
            style={{
              fontSize: 128,
              fontWeight: 900,
              lineHeight: 1,
              letterSpacing: -4,
              color: "#EF7900",
            }}
          >
            amb seient
          </div>
          <div
            style={{
              fontSize: 40,
              color: "#a1a1aa",
              marginTop: 36,
              lineHeight: 1.3,
            }}
          >
            Pròxim tren a Provença que et porta sense aixecar-te
          </div>
        </div>
      </div>
    ),
    { ...size }
  );
}

function ChairBadge({ size: s }: { size: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
      <rect width="100" height="100" rx="22" fill="#EF7900" />
      <rect x="28" y="20" width="44" height="38" rx="8" fill="white" />
      <rect x="22" y="56" width="56" height="10" rx="3" fill="white" />
      <rect x="30" y="66" width="6" height="15" rx="1.5" fill="white" />
      <rect x="64" y="66" width="6" height="15" rx="1.5" fill="white" />
    </svg>
  );
}
