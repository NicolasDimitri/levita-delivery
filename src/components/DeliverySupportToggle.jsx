import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../supabaseClient';

export default function DeliverySupportToggle({ drivers, driversLoaded, onStatusChange }) {
  const [support, setSupport] = useState(null);
  const [choosing, setChoosing] = useState(false);
  const [driverId, setDriverId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  const changing = useRef(false);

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
        <div className="w-full max-w-xs rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <label htmlFor="support-driver" className="block text-sm font-semibold text-slate-800">
            Entregador para novas entregas
          </label>
          <p className="mt-1 text-xs text-slate-600">Enquanto o apoio estiver fechado, os novos pedidos serão atribuídos a este entregador.</p>
          <select
            id="support-driver"
            value={driverId}
            onChange={(event) => setDriverId(event.target.value)}
            disabled={!driversLoaded || loading}
            className="mt-2 w-full rounded-lg border border-slate-300 px-2 py-2 text-sm"
          >
            <option value="">Selecione um entregador</option>
            {drivers.map((driver) => <option key={driver.id} value={driver.id}>{driver.name}</option>)}
          </select>
          {driversLoaded && drivers.length === 0 && <p className="mt-1 text-xs text-red-600">Cadastre um entregador antes de fechar o apoio.</p>}
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={() => changeSupport(false)} disabled={!driverId || loading} className="rounded-lg bg-brand-500 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60">Confirmar</button>
            <button type="button" onClick={() => setChoosing(false)} disabled={loading} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">Cancelar</button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="max-w-xs text-right text-xs text-red-600">{error}</p>}
    </div>
  );
}
