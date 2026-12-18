import { useEffect, useRef } from 'react';
import IfoodChatWidget from './IfoodChatWidget';
import NavigationAppPicker from './NavigationAppPicker';
import NavigationIcon from './NavigationIcon';

export default function DriverMenu({
  open, onClose, navigationApp, onSelectNavigationApp, returnToStoreUrl,
  onRecalculate, recalculating, canRecalculate, distanceError, distanceUpdated, onSignOut
}) {
  const panel = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panel.current?.focus();
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'Tab') {
        const focusable = panel.current.querySelectorAll('button:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])');
        if (!focusable.length) {
          event.preventDefault();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [open, onClose]);

  return (
    <div className={open ? 'fixed inset-0 z-50 flex items-end justify-center' : 'hidden'}>
      <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden="true" />
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby="driver-menu-title" tabIndex={-1}
        className="relative max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white px-5 pt-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-xl">
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-slate-300" />
        <div className="mb-4 flex items-center justify-between">
          <h2 id="driver-menu-title" className="text-lg font-bold text-slate-900">Menu</h2>
          <button type="button" onClick={onClose} aria-label="Fechar menu"
            className="rounded-full px-3 py-1 text-xl text-slate-500 hover:bg-slate-100">×</button>
        </div>
        <NavigationAppPicker value={navigationApp} onChange={onSelectNavigationApp} />
        <div className="mt-4 divide-y divide-slate-100 border-t border-slate-100">
          <IfoodChatWidget variant="menu" autoShow />
          <a href={returnToStoreUrl} target="_blank" rel="noopener noreferrer" onClick={onClose}
            className="flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            <NavigationIcon name="store" />
            Retornar à loja
          </a>
          <div>
            <button type="button" onClick={onRecalculate} disabled={!canRecalculate || recalculating}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
              <NavigationIcon name="recalculate" />
              {recalculating ? 'Recalculando distâncias...' : 'Recalcular distâncias'}
            </button>
            {!canRecalculate && <p className="px-3 pb-3 text-xs text-slate-500">Disponível para entregas em rota com coordenadas originais do iFood.</p>}
            {distanceError && <p role="alert" className="px-3 pb-3 text-xs text-red-700">{distanceError}</p>}
            {distanceUpdated && !distanceError && <p role="status" className="px-3 pb-3 text-xs text-green-700">Distâncias atualizadas.</p>}
          </div>
          <button type="button" onClick={onSignOut}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-semibold text-red-600 hover:bg-red-50">
            <NavigationIcon name="logout" />
            Sair
          </button>
        </div>
      </div>
    </div>
  );
}
