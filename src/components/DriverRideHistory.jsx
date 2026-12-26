import { useEffect, useState } from 'react';
import { supabase } from '../supabaseClient';
import { fmtBRL } from '../lib/constants';
import { Button, ErrorMsg } from '../lib/ui';

export default function DriverRideHistory({ driverId, revision }) {
  const [pages, setPages] = useState([]);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const cursor = pages.at(-1);

  useEffect(() => {
    let active = true;
    setLoading(true);
    async function load() {
      try {
        const { data, error } = await supabase.rpc('get_driver_deliveries', {
          p_driver_id: driverId, p_before: cursor?.concluded_at, p_before_id: cursor?.order_id
        });
        if (error) throw error;
        if (!active) return;
        setRows(data);
        setError('');
      } catch (error) {
        if (!active) return;
        console.error('Falha ao carregar as corridas', error);
        setError('Não foi possível atualizar as corridas.');
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => { active = false; };
  }, [driverId, revision, cursor]);

  return (
    <div className="mt-3 space-y-2 text-sm">
      <ErrorMsg message={error} />
      {loading && <p>Carregando corridas...</p>}
      {!loading && !error && !rows.length && <p>Nenhuma corrida registrada.</p>}
      {!loading && !error && rows.slice(0, 30).map(row => (
        <div key={row.order_id} className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white p-3">
          <div>
            <p className="font-medium">Pedido #{row.display_id || row.order_id.slice(0, 8)}</p>
            <p className="text-xs text-gray-500">{new Date(row.concluded_at).toLocaleString('pt-BR')}</p>
          </div>
          <span>{row.valor_entrega === null ? 'Repasse pendente' : `R$ ${fmtBRL(row.valor_entrega)}`}</span>
        </div>
      ))}
      <div className="flex justify-between gap-2">
        {pages.length > 0 && <Button variant="secondary" disabled={loading} onClick={() => setPages(pages.slice(0, -1))}>Voltar</Button>}
        {!error && rows.length > 30 && <Button variant="secondary" disabled={loading} onClick={() => setPages([...pages, rows[29]])}>Mais antigas</Button>}
      </div>
    </div>
  );
}
