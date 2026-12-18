// src/components/DeliveryCard.jsx
import { useEffect, useState } from 'react';
import PaymentBadge from './PaymentBadge';
import CountdownTimer from './CountdownTimer';
import { buildWazeDestinationUrl, getGoogleMapsDestination, getOrderCopyAddress } from '../../lib/deliveryAddress';
import { useApi } from '../lib/useApi';
import OrderDiscounts from './OrderDiscounts';
import CallCustomer from './CallCustomer';
import DirectionBadge from './DirectionBadge';

export default function DeliveryCard({ order, navigationApp, onConfirmDelivery, onChanged, currentDistanceKm, metrics }) {
  const [copied, setCopied] = useState(false);
  const [hasStoredCode, setHasStoredCode] = useState(false);
  const [storedCodeCredential, setStoredCodeCredential] = useState(null);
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

  // pendingValue: valor a cobrar na entrega, quando não é pago online
  const pendingValue =
    order.payment_category !== 'online' ? Number(order.payment_raw?.pending ?? order.total_value) : null;
  const cashPayment = order.payment_raw?.methods?.find(
    (method) => method.type === 'OFFLINE' && method.method === 'CASH'
  );
  const cashChangeFor = Number(cashPayment?.cash?.changeFor);
  const cashChange = cashChangeFor - pendingValue;
  const hasCashChangeFor = order.payment_category === 'dinheiro' &&
    Number.isFinite(cashChangeFor) &&
    cashChangeFor > 0;
  const formatCurrency = (value) => Number(value).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          {order.display_id && <p className="mb-2 text-xs text-slate-500">Pedido #{order.display_id}</p>}
          <p className="text-base font-bold text-slate-900">{order.customer_name}</p>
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
          <CallCustomer order={order} />
        </div>
      </div>

      <DirectionBadge order={order} currentDistanceKm={currentDistanceKm} metrics={metrics} horizontal />

      <div className="mb-3 grid grid-cols-2 gap-2">
        {order.delivery_date_time && Number.isFinite(new Date(order.delivery_date_time).getTime())
          ? <CountdownTimer target={order.delivery_date_time} start={order.subtotal?.createdAt} label="Previsão de entrega" size="lg" />
          : <p className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-3 text-sm text-gray-600">Previsão indisponível</p>}
        <PaymentBadge category={order.payment_category} value={pendingValue} />
      </div>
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

      <details className="mb-3 text-sm text-gray-600">
        <summary className="cursor-pointer font-semibold text-slate-700">Ver mais detalhes</summary>
        <div className="mt-2 space-y-1">
          {order.route_label && shortAddress && <p>{shortAddress}</p>}
          {(order.city || order.state || order.postal_code) && <p>{[order.city, order.state, order.postal_code && `CEP ${order.postal_code}`].filter(Boolean).join(' · ')}</p>}
          {order.complement && <p>Complemento: {order.complement}</p>}
          {order.reference && <p>Referência: {order.reference}</p>}
          <OrderDiscounts benefits={order.benefits_raw} total={order.benefits_value} className="mt-2" />
          {order.order_items?.length > 0 && (
            <ul className="space-y-0.5">
              {order.order_items.map((item) => <li key={item.id}>{item.quantity}x {item.name}</li>)}
            </ul>
          )}
        </div>
      </details>

      {order.status === 'em_rota' && (
        <div className="space-y-2">
          {navigationApp === 'waze' && (
            destination
              ? (
                  <a
                    href={buildWazeDestinationUrl(destination)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block w-full rounded-lg bg-blue-600 py-2 text-center text-sm font-semibold text-white hover:bg-blue-700"
                  >
                    Iniciar rota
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
                )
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
    </div>
  );
}
