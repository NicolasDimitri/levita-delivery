import { useEffect, useRef, useState } from 'react';
import { useFloatingDrag } from '../lib/useFloatingDrag';

const apps = [
  { id: 'google-maps', label: 'Google Maps' },
  { id: 'waze', label: 'Waze' }
];

function NavigationIcon({ app }) {
  if (app === 'waze') {
    return (
      <svg viewBox="0 0 48 48" className="h-9 w-9" aria-hidden="true">
        <path d="M37 9c-3-3-7-4-12-4C14 5 8 12 8 22c0 3-2 5-5 5 0 7 6 11 14 11h10c9 0 15-6 15-15 0-5-2-10-5-14Z" fill="#33ccff" stroke="#202832" strokeWidth="2.5" strokeLinejoin="round" />
        <circle cx="18" cy="38" r="3" fill="#202832" /><circle cx="34" cy="36" r="3" fill="#202832" />
        <circle cx="20" cy="20" r="1.5" fill="#202832" /><circle cx="30" cy="20" r="1.5" fill="#202832" />
        <path d="M20 26c2.5 3 6.5 3 9 0" fill="none" stroke="#202832" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 48 48" className="h-9 w-9" aria-hidden="true">
      <path d="M24 3c-9 0-16 7-16 16 0 5 2 8 5 12l5-6a8 8 0 0 1 4-14l5-7a17 17 0 0 0-3-1Z" fill="#4285f4" />
      <path d="M27 4l-5 7a8 8 0 0 1 9 4l6-5a16 16 0 0 0-10-6Z" fill="#ea4335" />
      <path d="M37 10l-6 5a8 8 0 0 1-3 11l-5 7 1 12c3-6 5-8 9-13 4-5 7-9 7-13 0-3-1-6-3-9Z" fill="#fbbc04" />
      <path d="M13 31c4 5 7 8 11 14 0-6 1-10 4-19a8 8 0 0 1-10-1Z" fill="#34a853" />
    </svg>
  );
}

export default function NavigationAppPicker({ value, onChange, returnToStoreUrl }) {
  const [open, setOpen] = useState(false);
  const container = useRef(null);
  const { position, pointerHandlers, consumeClick } = useFloatingDrag({ onDrag: () => setOpen(false) });
  const spaceAbove = position.y - 64;
  const spaceBelow = window.innerHeight - position.y - 64;
  const openBelow = spaceBelow > spaceAbove;

  useEffect(() => {
    const dismiss = event => {
      if (container.current && !container.current.contains(event.target)) setOpen(false);
    };
    const escape = event => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, []);

  return (
    <div ref={container} className="fixed z-40" style={{ left: position.x, top: position.y }}>
      {open && (
        <div
          className="absolute flex flex-col gap-2 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-2 shadow-xl"
          style={{ [openBelow ? 'top' : 'bottom']: 64, [position.x < 160 ? 'left' : 'right']: 0, maxHeight: Math.max(0, openBelow ? spaceBelow : spaceAbove) }}
          role="group"
          aria-label="Aplicativo de navegação"
        >
          {apps.map(app => (
            <button key={app.id} type="button" aria-pressed={value === app.id}
              onClick={() => { onChange(app.id); setOpen(false); }}
              className={`flex min-w-40 items-center gap-2 rounded-xl px-2 py-1 text-left text-sm font-semibold ${value === app.id ? 'bg-blue-50 text-blue-700' : 'text-slate-700 hover:bg-slate-50'}`}>
              <NavigationIcon app={app.id} />{app.label}
            </button>
          ))}
          <a
            href={returnToStoreUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 rounded-xl border-t border-slate-200 px-2 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-6 w-6">
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 10.5 12 3l9 7.5M5 9v11h14V9M9 20v-6h6v6" />
            </svg>
            Retornar à loja
          </a>
        </div>
      )}
      <button type="button" aria-label={`Aplicativo de navegação: ${apps.find(app => app.id === value)?.label}. Escolher aplicativo`}
        aria-expanded={open} {...pointerHandlers}
        onClick={() => { if (!consumeClick()) setOpen(current => !current); }}
        className="flex h-14 w-14 touch-none items-center justify-center rounded-full border border-slate-200 bg-white shadow-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
        <NavigationIcon app={value} />
      </button>
    </div>
  );
}
