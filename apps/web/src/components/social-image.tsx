import { ImageResponse } from "next/og";
import type { PublicProofCard } from "@dryrun/shared";
import { SITE } from "@/lib/social";

const mint = "#54e6ac";
const muted = "#a8b5bc";

export function socialImage(card?: PublicProofCard) {
  const title = card?.variant.task_title ?? "";
  const passed = card && card.baseline.tests_passed && card.variant.tests_passed;
  const summary = card?.variant.test_summary;
  const accent = card && !passed ? "#fbbf24" : mint;
  const status = card
    ? passed ? "Both tasks passed" : "Test results"
    : "Tests passed";
  return new ImageResponse(
    <div style={{
      display: "flex", flexDirection: "column", justifyContent: "space-between",
      width: "100%", height: "100%", padding: "54px 70px",
      backgroundColor: "#090e13", color: "#f5f8fa",
      backgroundImage: "radial-gradient(ellipse at 86% 36%, #10382f, #090e13 58%)",
    }}>
      <div style={{ display: "flex", alignItems: "center", fontSize: 38, fontWeight: 700 }}>
        <svg width="56" height="56" viewBox="0 0 56 56">
          <rect width="56" height="56" rx="14" fill={mint} />
          <path d="M13 16L25 28L13 40M29 39H43" stroke="#06271e" strokeWidth="5" fill="none" />
        </svg>
        <span style={{ marginLeft: 16, letterSpacing: -1 }}>DryRun</span>
        <span style={{ marginLeft: "auto", fontSize: 20, color: mint, letterSpacing: 3 }}>
          {card ? "PROOF CARD" : "DEBUGGING PRACTICE"}
        </span>
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", flexDirection: "column", width: 650, fontWeight: 700,
          fontSize: card ? (title.length > 45 ? 53 : 65) : 72, lineHeight: 1.12, letterSpacing: -2 }}>
          {card ? (
            <span style={{ wordBreak: "break-word" }}>{title.length > 82 ? title.slice(0, 79) + "…" : title}</span>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", width: "100%" }}>
              <span>Debug real</span>
              <span>backend failures.</span>
              <span style={{ color: mint }}>Prove your fix.</span>
            </div>
          )}
        </div>
        <div style={{ display: "flex", flexDirection: "column", width: 365, borderRadius: 24,
          border: "2px solid #325049", backgroundColor: "#101b20", padding: 26 }}>
          <div style={{ display: "flex", color: muted, fontSize: 22, marginBottom: 24 }}>
            {card ? "Variant patch" : "solution.js"}
          </div>
          {[185, 234, 205, 150].map((width, i) => (
            <div key={i} style={{ display: "flex", alignItems: "center", height: 38,
              backgroundColor: ["transparent", "#36252e", "#12362e", "transparent"][i] }}>
              <span style={{ width: 36, marginLeft: 10, fontSize: 22, color: i === 1 ? "#fb8992" : mint }}>
                {i === 1 ? "-" : i === 2 ? "+" : " "}
              </span>
              <div style={{ width, height: 10, borderRadius: 5,
                backgroundColor: ["#455461", "#ec8390", mint, "#455461"][i] }} />
            </div>
          ))}
          <div style={{ display: "flex", alignItems: "center", marginTop: 26, fontSize: 25, color: accent }}>
            <div style={{ backgroundColor: accent, width: 14, height: 14, borderRadius: 7, marginRight: 14 }} />
            {status}
          </div>
        </div>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", borderTop: "1px solid #354248",
        paddingTop: 24, fontSize: 24, color: muted }}>
        <span>{card
          ? `${summary ? summary.passed_count + " variant tests passed   /   " : ""}${card.variant.hints_used_count} of 3 hints used`
          : "Node.js   /   SQLite   /   Automated tests"}</span>
        <span style={{ color: "#eef4f7" }}>{new URL(SITE).hostname}</span>
      </div>
    </div>,
    {
      width: 1200, height: 630,
      // Visibility is checked on every proof preview request.
      headers: card ? { "Cache-Control": "private, no-store, max-age=0" } : undefined,
    }
  );
}
