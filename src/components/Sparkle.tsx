// Sparkle loader: the brand mark with 10 dots bursting outward and re-gathering
// on a 1.2 s loop. Pure SVG + CSS. With reduced motion it is a static mark and
// the step text.

import type { CSSProperties } from 'react';

interface Props {
  /** Overall size in px (default 96). */
  size?: number;
  /** Step text shown under the mark, announced politely. */
  label: string;
}

const DOT_COLORS = ['var(--blue)', 'var(--brand-green)', 'var(--spark)'];

// Ten dots around the mark: angle, distance and dot radius (in the 100-unit viewBox).
const DOTS = Array.from({ length: 10 }, (_, i) => {
  const angle = (i / 10) * Math.PI * 2 - Math.PI / 2;
  const dist = 38 + (i % 3) * 3;
  return {
    x: Math.cos(angle) * dist,
    y: Math.sin(angle) * dist,
    r: 1.6 + (i % 3) * 0.45,
    color: DOT_COLORS[i % DOT_COLORS.length],
    delay: i * 0.06,
  };
});

export default function Sparkle({ size = 96, label }: Props) {
  const markSize = Math.round(size * 0.42);
  return (
    <div className="sparkle" role="status" aria-live="polite" style={{ width: size }}>
      <div className="sparkle-stage" style={{ width: size, height: size }}>
        <svg className="sparkle-dots" viewBox="-50 -50 100 100" aria-hidden="true">
          {DOTS.map((d, i) => (
            <circle
              key={i}
              cx={0}
              cy={0}
              r={d.r}
              fill={d.color}
              style={{ '--dx': `${d.x}px`, '--dy': `${d.y}px`, animationDelay: `${d.delay}s` } as CSSProperties}
            />
          ))}
        </svg>
        <img src="/brand/mark-128.png" alt="" width={markSize} aria-hidden="true" />
      </div>
      {label ? <p className="sparkle-label">{label}</p> : null}
    </div>
  );
}
