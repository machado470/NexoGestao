import { useId } from "react";

/**
 * Símbolo orbital aprovado em 18/12/2026. Uma única geometria para a página, o menu e o card.
 * O movimento é opcional e puramente visual: não dispara consultas nem temporizadores JS.
 */
export function LumaLogo({ className, animated = false }: { className?: string; animated?: boolean }) {
  const glowId = useId();
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 120 120" className={`luma-logo ${animated ? "luma-logo-animated" : ""} ${className ?? ""}`}>
      <defs>
        <radialGradient id={glowId}>
          <stop offset="0%" stopColor="#FF921F" stopOpacity=".22" />
          <stop offset="100%" stopColor="#FF921F" stopOpacity="0" />
        </radialGradient>
      </defs>
      {animated ? <circle className="luma-logo-glow" cx="60" cy="60" r="60" fill={`url(#${glowId})`} /> : null}
      <circle cx="60" cy="60" r="52" fill="currentColor" opacity=".035" />
      <circle cx="60" cy="60" r="41" fill="none" stroke="currentColor" strokeOpacity=".3" strokeWidth="1" />
      <g className="luma-logo-orbit">
        <ellipse cx="60" cy="60" rx="53" ry="25" transform="rotate(-40 60 60)" fill="none" stroke="currentColor" strokeOpacity=".7" strokeWidth={animated ? 1.4 : 3} />
        <circle cx="94" cy="26" r={animated ? 4 : 6} fill="currentColor" />
      </g>
      <g className="luma-logo-star">
        <path d="M60 29 Q60 60 88 60 Q60 60 60 91 Q60 60 32 60 Q60 60 60 29Z" fill="currentColor" />
        <path d="M87 43 Q87 53 97 53 Q87 53 87 63 Q87 53 77 53 Q87 53 87 43Z" fill={animated ? "#FFD29D" : "currentColor"} />
      </g>
    </svg>
  );
}
