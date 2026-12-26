// src/components/DeliveryCard.jsx
import { useEffect, useRef, useState } from 'react';
import PaymentBadge from './PaymentBadge';
import CountdownTimer from './CountdownTimer';
import { buildGoogleMapsDestinationUrl, buildWazeDestinationUrl, getGoogleMapsDestination, getOrderCopyAddress } from '../../lib/deliveryAddress';
import { useApi } from '../lib/useApi';
import { getAmountToCollect } from '../lib/orderView';
import CallCustomer from './CallCustomer';
import DeliveryFee from './DeliveryFee';
import DirectionBadge from './DirectionBadge';
import DriverOrderDetails from './DriverOrderDetails';

export default function DeliveryCard({ order, navigationApp, onConfirmDelivery, onChanged, metrics, fee }) {
  const [copied, setCopied] = useState(false);
  const [hasStoredCode, setHasStoredCode] = useState(false);
  const [storedCodeCredential, setStoredCodeCredential] = useState(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const openerRef = useRef(null);
  const { call } = useApi();

  useEffect(() => {
    let active = true;
    setHasStoredCode(false);
    setStoredCodeCredential(null);
    if (order.status !== 'em_rota') return () => { active = false; };

    const refreshCredential = () => {
      call(`/api/ifood/order-meta?orderId=${order.id}`, { method: 'GET' })
        .then(({ hasStoredCode: storedCode, storedCodeCredential: credential }) => {
          if (active) {
            setHasStoredCode(Boolean(storedCode && credential));
            setStoredCodeCredential(credential || null);
          }
        })
        .catch((error) => {
          if (active) {
            setHasStoredCode(false);
            setStoredCodeCredential(null);
          }
          console.error('Não foi possível verificar se o pedido tem código salvo', {
            orderId: order.id,
            error
          });
        });
    };
    refreshCredential();
    const intervalId = window.setInterval(refreshCredential, 10 * 60 * 1000);

    return () => { active = false; window.clearInterval(intervalId); };
  }, [call, order.id, order.status]);

  const destination = getGoogleMapsDestination(order).destination;
  const copyAddress = getOrderCopyAddress(order);
  const streetAddress = [order.street, order.street_number].filter(Boolean).join(', ');
  const shortAddress = [streetAddress, order.neighborhood].filter(Boolean).join(' · ');
  const navigationAddress = order.manual_navigation_address || order.route_label || shortAddress;
  const statusLabel = order.status === 'em_rota'
    ? 'Em rota'
    : order.status === 'recebido'
      ? 'Aguardando aceite/preparo'
      : order.status === 'em_preparo'
        ? 'Aguardando ficar pronto'
        : order.ifood_dispatching_at
          ? 'Despacho em processamento'
          : order.ifood_dispatched_at
            ? 'Aguardando confirmação do iFood'
            : 'Pronto para despachar';

  async function handleCopyAddress() {
    if (!copyAddress) return;
    try {
      await navigator.clipboard.writeText(copyAddress);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // navigator.clipboard pode falhar em http (não-https) ou navegadores antigos
      alert('Não foi possível copiar automaticamente. Endereço: ' + copyAddress);
    }
  }

  // Valor a cobrar na entrega: mesma regra do painel do administrador.
  const amountToCollect = getAmountToCollect(order);
  const cashPayment = order.payment_raw?.methods?.find(
    (method) => method.type === 'OFFLINE' && method.method === 'CASH'
  );
  const cashChangeFor = Number(cashPayment?.cash?.changeFor);
  const cashChange = cashChangeFor - amountToCollect;
  const hasCashChangeFor = order.payment_category === 'dinheiro' &&
    Number.isFinite(cashChangeFor) &&
    cashChangeFor > 0;
  const formatCurrency = (value) => Number(value).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

  return (
    <article className="relative rounded-2xl border border-slate-200 bg-white p-5 shadow-sm focus-within:ring-2 focus-within:ring-blue-700">
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          {order.display_id && <p className="mb-2 text-xs text-slate-500">Pedido #{order.display_id}</p>}
          <button type="button" ref={openerRef} onClick={() => setDetailsOpen(true)}
            aria-label={`Abrir detalhes do pedido ${order.display_id ? `#${order.display_id}` : order.id}`}
            className="text-left text-base font-bold text-slate-900 after:absolute after:inset-0 after:rounded-2xl focus:outline-none">
            {order.customer_name}
          </button>
          <p className="whitespace-pre-line text-sm text-gray-600">
            {navigationAddress || 'Endereço não informado'}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${
            order.status === 'em_rota'
              ? 'bg-teal-100 text-teal-700'
              : order.status === 'pronto'
                ? 'bg-purple-100 text-purple-700'
                : 'bg-amber-100 text-amber-700'
          }`}>
            {statusLabel}
          </span>
          {order.status === 'em_rota' && hasStoredCode && (
            <span
              title="Pode confirmar a entrega sem digitar o código"
              className="rounded-full bg-green-100 px-2.5 py-1 text-xs font-medium text-green-700"
            >
              Código salvo
            </span>
          )}
          <div className="relative z-10"><CallCustomer order={order} /></div>
        </div>
      </div>

      <DirectionBadge order={order} metrics={metrics} horizontal />

      <div className="mb-3 grid grid-cols-2 gap-2">
        {order.delivery_date_time && Number.isFinite(new Date(order.delivery_date_time).getTime())
          ? <CountdownTimer target={order.delivery_date_time} start={order.order_created_at} label="Previsão de entrega" size="lg" />
          : <p className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-3 text-sm text-gray-600">Previsão indisponível</p>}
        <PaymentBadge category={order.payment_category} value={amountToCollect} />
      </div>
      <DeliveryFee order={order} fee={fee} className="mb-3" />
      <div className="mb-3">
        {hasCashChangeFor && (
          <div className="mt-2 rounded-lg border border-blue-100 bg-blue-50 px-3 py-2 text-center text-sm text-blue-900">
            <p>Cliente vai entregar: <strong>R$ {formatCurrency(cashChangeFor)}</strong></p>
            {Number.isFinite(cashChange) && cashChange > 0 && (
              <p>Troco: <strong>R$ {formatCurrency(cashChange)}</strong></p>
            )}
          </div>
        )}
      </div>

      {order.status === 'em_rota' && (
        <div className="relative z-10 space-y-2">
          {destination
            ? (
                <a
                  href={navigationApp === 'waze'
                    ? buildWazeDestinationUrl(destination)
                    : buildGoogleMapsDestinationUrl(destination)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block w-full rounded-lg bg-blue-600 py-2 text-center text-sm font-semibold text-white hover:bg-blue-700"
                >
                  Iniciar rota · {navigationApp === 'waze' ? 'Waze' : 'Google Maps'}
                </a>
              )
            : (
                <button
                  type="button"
                  disabled
                  className="w-full rounded-lg bg-gray-300 py-2 text-sm font-semibold text-gray-600"
                >
                  Iniciar rota
                </button>
              )}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={handleCopyAddress} disabled={!copyAddress}
              className="rounded-lg border border-gray-300 px-2 py-3 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60">
              {copied ? 'Endereço copiado!' : copyAddress ? 'Copiar endereço' : 'Endereço indisponível'}
            </button>
            <button type="button"             onClick={() => onConfirmDelivery(order, hasStoredCode, storedCodeCredential)}
              className="rounded-lg bg-brand-500 px-2 py-3 text-sm font-semibold text-white hover:bg-brand-600">
              Confirmar entrega
            </button>
          </div>
        </div>
      )}
      {detailsOpen && <DriverOrderDetails order={order} openerRef={openerRef} onClose={() => setDetailsOpen(false)} />}
    </article>
  );
}
