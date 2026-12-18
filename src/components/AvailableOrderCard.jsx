import { useState } from 'react';
import { ORDER_STATUS } from '../lib/constants';
import { Button, Badge, ErrorMsg } from '../lib/ui';
import { supabase } from '../supabaseClient';
import DirectionBadge from './DirectionBadge';
import { BADGE_TONES, getTimeBadge } from '../lib/orderView';
import { useNow } from '../lib/useNow';

export default function AvailableOrderCard({ order, metrics, onAccepted }) {
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState('');
  const status = ORDER_STATUS[order.status] ?? ORDER_STATUS.recebido;
  const now = useNow();
  const timeBadge = order.status === 'recebido' && !order.created_at
    ? null
    : getTimeBadge(order, now);
  const timeText = timeBadge && order.status === 'recebido'
    ? timeBadge.text.replace('Aceitar', 'Aceite da loja').replace('Atrasado', 'Aceite da loja atrasado')
    : timeBadge?.text;

  async function acceptOrder() {
    setAccepting(true);
    setError('');
    try {
      const { error: acceptError } = await supabase.rpc('accept_delivery_order', {
        p_order_id: order.id
      });
      if (acceptError) throw acceptError;
      onAccepted?.();
    } catch (acceptError) {
      setError(acceptError.message || 'Não foi possível aceitar este pedido. Tente novamente.');
    } finally {
      setAccepting(false);
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-semibold text-sm text-gray-800">{order.customer_name}</p>
          <p className="text-sm text-gray-600">
            {[order.street, order.street_number, order.neighborhood].filter(Boolean).join(', ') || 'Endereço indisponível'}
          </p>
          {order.display_id && <p className="text-xs text-gray-400">Pedido #{order.display_id}</p>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <Badge color={status.color}>{status.label}</Badge>
          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${BADGE_TONES[timeBadge?.tone || 'neutral']}`}>
            {timeText || 'Previsão indisponível'}
          </span>
        </div>
      </div>

      <DirectionBadge order={order} metrics={metrics} horizontal />

      {order.order_items?.length > 0 && (
        <details className="text-xs text-gray-600">
          <summary className="cursor-pointer font-semibold text-slate-700">Ver mais detalhes</summary>
          <ul className="mt-2 space-y-0.5">
            {order.order_items.map((item) => <li key={item.id}>{item.quantity}x {item.name}</li>)}
          </ul>
        </details>
      )}

      <ErrorMsg message={error} />
      <Button
        variant="primary"
        size="lg"
        onClick={acceptOrder}
        disabled={accepting}
        className="w-full"
      >
        {accepting ? 'Aceitando...' : 'Aceitar entrega'}
      </Button>
    </div>
  );
}
