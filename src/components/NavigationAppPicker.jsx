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

export default function NavigationAppPicker({ value, onChange }) {
  return (
    <div role="group" aria-label="Escolher GPS">
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold text-slate-900">Escolher GPS</p>
        <span className="text-xs text-slate-500">{apps.find(app => app.id === value)?.label} selecionado</span>
      </div>
      <div className="mt-3 flex gap-2">
        {apps.map(app => (
          <button key={app.id} type="button" aria-pressed={value === app.id}
            onClick={() => onChange(app.id)}
            className={`flex flex-1 items-center justify-center gap-2 rounded-xl border px-2 py-2 text-sm font-semibold ${value === app.id ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
            <NavigationIcon app={app.id} />{app.label}
          </button>
        ))}
      </div>
    </div>
  );
}
