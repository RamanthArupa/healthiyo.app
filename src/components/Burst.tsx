// Verdict burst: one 600 ms puff of ~14 particles from behind the verdict
// banner, only for an all-green household result.

import type { CSSProperties } from 'react';
import type { VerdictStatus } from '../../shared/foodVerdict';
import { shouldPlayBurst } from '../lib/motion';

const COUNT = 14;

const PARTICLES = Array.from({ length: COUNT }, (_, i) => {
  const angle = (i / COUNT) * Math.PI * 2;
  const dist = 70 + (i % 4) * 14;
  return {
    x: Math.cos(angle) * dist,
    y: Math.sin(angle) * dist * 0.7,
    size: 4 + (i % 3) * 1.5,
    color: i % 2 === 0 ? 'var(--brand-green)' : 'var(--spark)',
    delay: (i % 5) * 0.02,
  };
});

export default function Burst({ statuses }: { statuses: VerdictStatus[] }) {
  if (!shouldPlayBurst(statuses)) return null;
  return (
    <div className="burst" aria-hidden="true">
      {PARTICLES.map((p, i) => (
        <span
          key={i}
          style={
            {
              '--bx': `${p.x}px`,
              '--by': `${p.y}px`,
              '--bs': `${p.size}px`,
              '--bc': p.color,
              animationDelay: `${p.delay}s`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}
