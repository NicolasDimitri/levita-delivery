import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../supabaseClient';
import DriverOption from './DriverOption';

export default function DeliverySupportToggle({ drivers, driversLoaded, driversError, onStatusChange }) {
  const [support, setSupport] = useState(null);
  const [choosing, setChoosing] = useState(false);
  const [driverId, setDriverId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  const changing = useRef(false);
  const dialog = useRef(null);
  const loadingRef = useRef(loading);
  loadingRef.current = loading;

  const loadStatus = useCallback(async () => {
    if (changing.current) return;
    const requestId = ++request.current;
    const { data, error: loadError } = await supabase.rpc('get_delivery_support');
    if (requestId !== request.current) return;
    if (loadError) {
      setSupport(null);
      setError(loadError.message || 'Não foi possível consultar o apoio.');
      return;
    }
    setSupport(data);
    setError('');
  }, []);

  useEffect(() => {
    loadStatus();
    const interval = window.setInterval(loadStatus, 15000);
    return () => { ++request.current; window.clearInterval(interval); };
  }, [loadStatus]);
  useEffect(() => { onStatusChange?.(support?.is_open ?? null); }, [support, onStatusChange]);

  useEffect(() => {
    if (!choosing) return undefined;
    const previousFocus = document.activeElement;
    dialog.current?.focus();
    function handleKeyDown(event) {
      if (event.key === 'Escape' && !loadingRef.current) {
        event.preventDefault();
        setChoosing(false);
        setDriverId('');
        setError('');
      } else if (event.key === 'Tab') {
        const focusable = dialog.current.querySelectorAll('button:not(:disabled)');
        if (!focusable.length) {
          event.preventDefault();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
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
      previousFocus?.focus();
    };
  }, [choosing]);

  function closeSelector() {
    if (loading) return;
    setChoosing(false);
    setDriverId('');
    setError('');
  }

  async function changeSupport(isOpen) {
    changing.current = true;
    ++request.current;
    setLoading(true);
    setError('');
    try {
      const { data, error: changeError } = await supabase.rpc('set_delivery_support', {
        p_is_open: isOpen,
        p_driver_id: isOpen ? null : driverId
      });
      if (changeError) throw changeError;
      setSupport(data);
      setChoosing(false);
      setDriverId('');
    } catch (changeError) {
      changing.current = false;
      await loadStatus();
      setError(changeError.message || 'Não foi possível alterar o apoio.');
    } finally {
      changing.current = false;
      setLoading(false);
    }
  }

  const selectedDriver = drivers.find((driver) => driver.id === support?.driver_id);

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex items-center gap-2 rounded-xl bg-white sm:border sm:border-slate-200 sm:p-1">
        <span className={`hidden px-2 text-sm font-semibold sm:inline ${support === null ? 'text-slate-500' : support.is_open ? 'text-green-700' : 'text-red-700'}`}>
          {support === null ? 'Apoio indisponível' : support.is_open ? 'Apoio aberto' : 'Apoio fechado'}
        </span>
        <button
          type="button"
          onClick={() => support.is_open ? setChoosing(true) : changeSupport(true)}
          disabled={loading || support === null || choosing}
          className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-800 transition hover:bg-slate-50 disabled:opacity-60"
        >
          {loading ? 'Atualizando...' : support === null ? 'Apoio indisponível' : support.is_open ? 'Fechar apoio' : 'Abrir apoio'}
        </button>
      </div>
      {support && !support.is_open && selectedDriver && (
        <p className="text-right text-xs text-slate-600">Novas entregas: {selectedDriver.name}</p>
      )}
      {choosing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={closeSelector}>
          <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby="support-driver-title"
            aria-describedby="support-driver-description" tabIndex={-1}
            className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={event => event.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-gray-100 p-4">
              <div>
                <h2 id="support-driver-title" className="font-semibold text-gray-800">Entregador para novas entregas</h2>
                <p id="support-driver-description" className="mt-1 text-xs text-gray-500">Enquanto o apoio estiver fechado, os novos pedidos serão atribuídos a este entregador.</p>
              </div>
              <button type="button" onClick={closeSelector} disabled={loading} aria-label="Fechar seleção de entregador"
                className="rounded-full px-3 py-1 text-xl text-gray-400 hover:bg-gray-100 disabled:opacity-50">×</button>
            </div>
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
              {driversError ? <p role="alert" className="py-6 text-center text-sm text-red-600">{driversError}</p>
                : !driversLoaded ? <p className="py-6 text-center text-sm text-gray-500">Carregando entregadores...</p>
                : drivers.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">Cadastre um entregador antes de fechar o apoio.</p>
                : drivers.map(driver => (
                  <DriverOption key={driver.id} driver={driver} onSelect={setDriverId} disabled={loading}
                    selected={driver.id === driverId} />
                ))}
            </div>
            <div className="border-t border-gray-100 p-4">
              {error && <p role="alert" className="mb-2 text-sm text-red-600">{error}</p>}
              <div className="flex gap-2">
                <button type="button" onClick={() => changeSupport(false)}
                  disabled={!driversLoaded || !drivers.some(driver => driver.id === driverId) || loading}
                  className="rounded-lg bg-brand-500 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60">
                  {loading ? 'Atualizando...' : 'Confirmar'}
                </button>
                <button type="button" onClick={closeSelector} disabled={loading} className="rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:opacity-60">Cancelar</button>
              </div>
            </div>
          </section>
        </div>
      )}
      {!choosing && error && <p role="alert" className="max-w-xs text-right text-xs text-red-600">{error}</p>}
    </div>
  );
}
