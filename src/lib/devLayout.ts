// Dev-only helper: logs any element wider than the viewport (horizontal overflow).

export function reportOverflow(): void {
  if (typeof document === 'undefined') return;
  const limit = document.documentElement.clientWidth;
  const wide: string[] = [];
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.right > limit + 1) {
      const id = el.id ? `#${el.id}` : '';
      const cls = typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/).join('.')}` : '';
      wide.push(`${el.tagName.toLowerCase()}${id}${cls} (right ${Math.round(rect.right)} > ${limit})`);
    }
  }
  if (wide.length > 0) console.warn('[layout] elements wider than the viewport:', wide.slice(0, 10));
  if (document.documentElement.scrollWidth > limit) {
    console.warn(`[layout] horizontal scroll: scrollWidth ${document.documentElement.scrollWidth} > clientWidth ${limit}`);
  }
}

/** Starts the dev-only overflow reporter (no-op in production builds). */
export function startLayoutWatch(): void {
  if (!import.meta.env.DEV) return;
  let timer: number | null = null;
  const schedule = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(reportOverflow, 300);
  };
  window.addEventListener('load', schedule);
  window.addEventListener('resize', schedule);
  schedule();
}
