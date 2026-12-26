// src/components/OrderCard.jsx
// Card compacto do painel do administrador. O card inteiro abre a janela de
// detalhes (OrderDetails); apenas as ações rápidas ficam acima do botão esticado.
import { useState } from 'react';
import { useApi } from '../lib/useApi';
import { useNow } from '../lib/useNow';
import { ORDER_STATUS, fmtBRL } from '../lib/constants';
import { ACTIVE_STATUSES, BADGE_TONES, countItems, fulfillmentLabel, getAmountToCollect, getTimeBadge, paymentInfo, shortName } from '../lib/orderView';
import DirectionBadge from './DirectionBadge';
import DeliveryFee from './DeliveryFee';

export { ORDER_STATUS };

export default function OrderCard({ order, drivers = [], onChanged, onOpen, metrics, fee }) {
  const { call } = useApi();
  const [loadingKey, setLoadingKey] = useState(null);
  const [error, setError] = useState('');
  const active = ACTIVE_STATUSES.includes(order.status);
  const now = useNow(active);
  const badge = getTimeBadge(order, now);
  const payment = paymentInfo(order);
  const amountToCollect = getAmountToCollect(order);
  const fulfillment = fulfillmentLabel(order);
  const items = countItems(order);
  const driverName = drivers.find(d => d.id === order.driver_id)?.name;
  const label = order.display_id ? `#${order.display_id}` : 'sem número';

  async function run(key, path, body) {
    setLoadingKey(key);
    setError('');
    try { await call(path, { body }); onChanged?.(); }
    catch (e) { setError(e.message); }
    finally { setLoadingKey(null); }
  }

  const status = ORDER_STATUS[order.status] ?? ORDER_STATUS.recebido;
  const actionClass = 'relative z-10 h-9 min-h-9 shrink-0 rounded-lg px-4 text-sm font-semibold text-white disabled:opacity-60 max-lg:min-h-11';

  return (
    <article className="relative rounded-xl border border-[#E6E3DC] bg-white p-3 text-[#1a1b20] shadow-sm transition hover:border-[#9a968c] focus-within:ring-2 focus-within:ring-[#1D4ED8]">
      <div className="flex items-start justify-between gap-2">
        <button type="button" data-order-open={order.id}
          onClick={(event) => onOpen?.(order.id, event.currentTarget)}
          aria-label={`Abrir detalhes do pedido ${label}`}
          className="min-w-0 truncate text-left text-sm font-bold after:absolute after:inset-0 after:rounded-xl focus:outline-none">
          {order.display_id ? `#${order.display_id} ` : ''}
          <span className="font-semibold">{shortName(order.customer_name)}</span>
        </button>
        {badge
          ? <span className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${BADGE_TONES[badge.tone]}`}>{badge.text}</span>
          : !active && <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${order.status === 'cancelado' ? BADGE_TONES.late : order.status === 'entregue' ? BADGE_TONES.online : BADGE_TONES.neutral}`}>{status.label}</span>}
      </div>
      <div className="mt-2">
        {fulfillment
          ? <span className="rounded-full bg-[#E0E9FF] px-2 py-0.5 text-xs font-semibold text-[#1D4ED8]">{fulfillment}</span>
          : <DirectionBadge order={order} metrics={metrics} horizontal />}
      </div>
      <p className="mt-1 truncate text-sm text-[#5F6368]">
        {fulfillment ? '' : `${order.neighborhood || 'Bairro não informado'} · `}{items} {items === 1 ? 'item' : 'itens'}
      </p>
      {order.delivery_verification_token
        ? <p className="mt-1 text-xs font-semibold text-amber-700">Verificação em andamento ou pendente de revisão</p>
        : order.delivery_credit_manual_required && <p className="mt-1 text-xs font-semibold text-amber-700">Repasse exige revisão manual</p>}
      <div className="mt-2 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-base font-bold">R$ {fmtBRL(order.total_value)}</span>
          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${amountToCollect > 0 ? BADGE_TONES.warn : BADGE_TONES.online}`}
            title={amountToCollect > 0 ? `Cobrar R$ ${fmtBRL(amountToCollect)}` : 'Nada a cobrar'}>{payment.label}</span>
        </div>
        {order.status === 'recebido' && (
          <button type="button" disabled={loadingKey === 'accept'} className={`${actionClass} bg-[#D93A2B] hover:bg-[#b92f22]`}
            onClick={() => run('accept', '/api/ifood/confirm', { orderId: order.id })}>
            {loadingKey === 'accept' ? 'Aceitando...' : 'Aceitar'}
          </button>
        )}
        {order.status === 'em_preparo' && (
          <button type="button" disabled={loadingKey === 'ready'} className={`${actionClass} bg-[#6B2FB3] hover:bg-[#58259a]`}
            onClick={() => run('ready', '/api/ifood/dispatch', { orderId: order.id, action: 'ready' })}>
            {loadingKey === 'ready' ? 'Atualizando...' : 'Pronto'}
          </button>
        )}
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-red-700">{error}</p>}
      {active && !fulfillment && (
        <div className="mt-2 border-t border-[#E6E3DC] pt-2 text-xs text-[#5F6368]">
          <p>
            {order.driver_id
              ? <>Entregador: <span className="font-semibold text-[#1a1b20]">{driverName || 'Indisponível'}</span></>
              : order.status === 'em_rota'
                ? 'Entregador: —'
                : <span className="font-bold text-[#7A4E00]">Aguardando entregador</span>}
          </p>
          <DeliveryFee order={order} fee={fee} className="!text-xs" />
        </div>
      )}
      {!active && !fulfillment && <DeliveryFee order={order} fee={fee} className="mt-2 !text-xs" />}
    </article>
  );
}
