import type { Expression } from "@/core/providers";

/**
 * Drawn SVG face, the keyless avatar (Tier 0) and the fallback when the live AI face
 * stream is missing. The mouth moves while `speaking` is true.
 */
export function DrawnAvatar({
  expression,
  speaking,
  size = 160,
  label = "Assistant",
}: {
  expression: Expression;
  speaking: boolean;
  size?: number;
  label?: string;
}) {
  const sorry = expression === "sorry";
  const happy = expression === "happy";
  return (
    <svg width={size} height={size} viewBox="0 0 160 160" role="img" aria-label={`${label}, ${expression}`}>
      <circle cx="80" cy="80" r="76" fill="#EFF6FF" stroke="#2563EB" strokeWidth="3" />
      {sorry && (
        <>
          {/* Inner ends raised: worried, not angry. */}
          <path d="M46 62 L68 55" stroke="#171717" strokeWidth="5" strokeLinecap="round" />
          <path d="M114 62 L92 55" stroke="#171717" strokeWidth="5" strokeLinecap="round" />
        </>
      )}
      {happy ? (
        <>
          <path d="M50 72 Q58 62 66 72" fill="none" stroke="#171717" strokeWidth="5" strokeLinecap="round" />
          <path d="M94 72 Q102 62 110 72" fill="none" stroke="#171717" strokeWidth="5" strokeLinecap="round" />
        </>
      ) : (
        <>
          <circle cx="58" cy={sorry ? 74 : 70} r="7" fill="#171717" />
          <circle cx="102" cy={sorry ? 74 : 70} r="7" fill="#171717" />
        </>
      )}
      {speaking ? (
        <ellipse cx="80" cy="106" rx="15" ry="10" fill="#171717">
          <animate attributeName="ry" values="3;10;5;9;3" dur="0.6s" repeatCount="indefinite" />
        </ellipse>
      ) : sorry ? (
        <path d="M62 112 Q80 100 98 112" fill="none" stroke="#171717" strokeWidth="5" strokeLinecap="round" />
      ) : expression === "listening" ? (
        <path d="M68 106 H92" stroke="#171717" strokeWidth="5" strokeLinecap="round" />
      ) : (
        <path d="M60 100 Q80 120 100 100" fill="none" stroke="#171717" strokeWidth="5" strokeLinecap="round" />
      )}
    </svg>
  );
}
