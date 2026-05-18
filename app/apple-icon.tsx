import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default async function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          background: "#EF7900",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <svg width="180" height="180" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
          <rect width="100" height="100" rx="22" fill="#EF7900" />
          <rect x="28" y="20" width="44" height="38" rx="8" fill="white" />
          <rect x="22" y="56" width="56" height="10" rx="3" fill="white" />
          <rect x="30" y="66" width="6" height="15" rx="1.5" fill="white" />
          <rect x="64" y="66" width="6" height="15" rx="1.5" fill="white" />
        </svg>
      </div>
    ),
    { ...size }
  );
}
