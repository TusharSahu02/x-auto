import type { SVGProps } from 'react';

type IconName = 'queue' | 'plus' | 'sources' | 'settings' | 'style' | 'controls' | 'logout' | 'external' | 'check' | 'alert' | 'spark';

const PATHS: Record<IconName, string> = {
  queue: 'M4 6h16M4 12h16M4 18h10',
  plus: 'M12 5v14M5 12h14',
  sources: 'M4 5h16v5H4zM4 14h7v5H4zM15 14h5v5h-5z',
  settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 4v6M8 14v6',
  style: 'M4 20h4l10-10a2.8 2.8 0 0 0-4-4L4 16v4zM13 6l4 4',
  controls: 'M8 5v14l11-7z',
  logout: 'M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H4',
  external: 'M14 4h6v6M20 4l-9 9M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5',
  check: 'M5 12l5 5L20 7',
  alert: 'M12 8v5M12 17h.01M10.3 3.9 2.5 17.5A2 2 0 0 0 4.2 20.5h15.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  spark: 'M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4L12 3z',
};

export function Icon({ name, className = 'h-4 w-4', ...rest }: { name: IconName } & SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true" {...rest}>
      <path d={PATHS[name]} />
    </svg>
  );
}
