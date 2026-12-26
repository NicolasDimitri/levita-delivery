import { useRef, useState } from 'react';
import { ORDER_STATUS } from '../lib/constants';
import { Button, Badge, ErrorMsg } from '../lib/ui';
import { supabase } from '../supabaseClient';
import DirectionBadge from './DirectionBadge';
import { BADGE_TONES, getTimeBadge } from '../lib/orderView';
import { useNow } from '../lib/useNow';
import DriverOrderDetails from './DriverOrderDetails';
import DeliveryFee from './DeliveryFee';

export default function AvailableOrderCard({ order, metrics, fee, onAccepted }) {
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const openerRef = useRef(null);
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
    <article className="relative space-y-3 rounded-xl border border-gray-200 bg-white p-4 shadow-sm focus-within:ring-2 focus-within:ring-blue-700">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <button type="button" ref={openerRef} onClick={() => setDetailsOpen(true)}
            aria-label={`Abrir detalhes do pedido ${order.display_id ? `#${order.display_id}` : order.id}`}
            className="truncate text-left font-semibold text-sm text-gray-800 after:absolute after:inset-0 after:rounded-xl focus:outline-none">
            {order.customer_name}
          </button>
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
      <DeliveryFee order={order} fee={fee} />

      <ErrorMsg message={error} />
      <Button
        variant="primary"
        size="lg"
        onClick={acceptOrder}
        disabled={accepting}
        className="relative z-10 w-full"
      >
        {accepting ? 'Aceitando...' : 'Aceitar entrega'}
      </Button>
      {detailsOpen && <DriverOrderDetails order={order} openerRef={openerRef} onClose={() => setDetailsOpen(false)} />}
    </article>
  );
}
