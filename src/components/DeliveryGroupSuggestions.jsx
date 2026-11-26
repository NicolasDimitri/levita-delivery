import { useState } from 'react';
import { useApi } from '../lib/useApi';

export default function DeliveryGroupSuggestions({ orders }) {
  const { call } = useApi();
  const [selected, setSelected] = useState([]);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const availableIds = new Set(orders.map(order => order.id));
  const currentSelected = selected.filter(id => availableIds.has(id));
  const label = id => {
    const order = orders.find(item => item.id === id);
    return order ? `#${order.display_id || order.id.slice(0, 8)} — ${order.street || order.customer_name || 'Pedido'}` : 'Pedido indisponível';
  };
  const signature = orders.filter(order => currentSelected.includes(order.id))
    .map(order => `${order.id}:${order.latitude}:${order.longitude}:${order.route_latitude}:${order.route_longitude}`).join('|');

  function toggle(id) {
    setResult(null);
    setError('');
    setSelected(currentSelected.includes(id) ? currentSelected.filter(item => item !== id) : [...currentSelected, id]);
  }

  async function calculate() {
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const response = await call('/api/driver/request-withdrawal', {
        body: { action: 'suggest_delivery_groups', orderIds: currentSelected }
      });
      setResult({ signature, groups: response.groups });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }

  if (orders.length < 2) return null;
  return (
    <details className="mb-3 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm">
      <summary className="cursor-pointer font-semibold text-blue-900">Sugerir agrupamento de entregas</summary>
      <p className="mt-2 text-xs text-blue-800">Selecione de 2 a 6 pedidos disponíveis. A sugestão não atribui pedidos e considera até 30% de desvio para cada entrega.</p>
      <div className="mt-2 space-y-1">
        {orders.map(order => (
          <label key={order.id} className="flex items-start gap-2 text-xs text-gray-700">
            <input type="checkbox" checked={currentSelected.includes(order.id)}
              disabled={loading || (!currentSelected.includes(order.id) && currentSelected.length >= 6)}
              onChange={() => toggle(order.id)} />
            {label(order.id)}
          </label>
        ))}
      </div>
      <button type="button" onClick={calculate} disabled={loading || currentSelected.length < 2}
        className="mt-3 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
        {loading ? 'Calculando...' : 'Calcular grupos'}
      </button>
      {error && <p className="mt-2 text-xs text-red-700">{error}</p>}
      {result && result.signature !== signature && <p className="mt-2 text-xs text-amber-700">Os pedidos mudaram. Calcule novamente.</p>}
      {result && result.signature === signature && (
        <div className="mt-3 space-y-2">
          {result.groups.map((group, index) => (
            <div key={group.orderIds.join('-')} className="rounded-lg bg-white p-2 text-xs">
              <p className="font-semibold">Grupo {index + 1} · {(group.distance / 1000).toFixed(1)} km até a última entrega</p>
              <p>{group.orderIds.map(label).join(' → ')}</p>
            </div>
          ))}
          <p className="text-xs text-gray-600">Estimativa a partir da loja, sem retorno e sem considerar trânsito ou prazo. Recalcule se a localização de um pedido mudar.</p>
        </div>
      )}
    </details>
  );
}
