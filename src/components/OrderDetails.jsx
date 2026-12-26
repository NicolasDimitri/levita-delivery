// src/components/OrderDetails.jsx
// Janela de detalhes do pedido (modal no desktop, folha inferior no celular).
// O pedido chega sempre atualizado pelo estado da página (Realtime).
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useApi } from '../lib/useApi';
import { Button, ErrorMsg } from '../lib/ui';
import { fmtBRL, fmtDate, ORDER_STATUS } from '../lib/constants';
import { supabase } from '../supabaseClient';
import { getOrderDestinationCoordinates, parseCoordinatePair } from '../../lib/deliveryAddress';
import OrderDiscounts from './OrderDiscounts';
import CallCustomer from './CallCustomer';
import DriverOption from './DriverOption';
import { useNow } from '../lib/useNow';
import { ACTIVE_STATUSES, BADGE_TONES, fulfillmentLabel, getAmountToCollect, getTimeBadge, paymentInfo } from '../lib/orderView';
import { isOwnDelivery } from '../../lib/orderFulfillment.js';
import { getOrderHistory } from '../lib/orderHistory';
import { hasCompleteRouteMetrics, isRouteMetricsBackfillEligible } from '../../lib/routeMetrics.js';
import DeliveryFee from './DeliveryFee';
import OrderAdjustments from './OrderAdjustments';

const DeliveryLocationPicker = lazy(() => import('./DeliveryLocationPicker'));

function getCancellationCode(reason) {
  return reason.cancelCodeId ?? reason.cancellationCode ?? reason.code ?? reason.id ?? '';
}

const clock = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
};

function Section({ title, children, className = '' }) {
  return (
    <section className={className}>
      <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[#5F6368]">{title}</h3>
      {children}
    </section>
  );
}

const linkClass = 'text-sm font-medium text-[#1D4ED8] hover:underline';

export default function OrderDetails({ order, drivers = [], metrics, fee, onChanged, onClose }) {
  const { call } = useApi();
  const panelRef = useRef(null);
  const dragStart = useRef(null);
  const [dragY, setDragY] = useState(0);
  const [loadingKey, setLoadingKey] = useState(null);
  const [showDriverSelector, setShowDriverSelector] = useState(false);
  const [cancellationReasons, setCancellationReasons] = useState([]);
  const [selectedCancellation, setSelectedCancellation] = useState('');
  const [showAddress, setShowAddress] = useState(false);
  const [addressInput, setAddressInput] = useState(order.manual_navigation_address || '');
  const [showCoordinates, setShowCoordinates] = useState(false);
  const [coordinateInput, setCoordinateInput] = useState('');
  const [mapAddress, setMapAddress] = useState(order.route_label || order.manual_navigation_address || '');
  const [mapLocation, setMapLocation] = useState(null);
  const [showMap, setShowMap] = useState(false);
  const [error, setError] = useState('');
  const [cancellationPending, setCancellationPending] = useState(false);
  const [showProblemEditor, setShowProblemEditor] = useState(false);
  const [problemReason, setProblemReason] = useState('');
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const selectorOpen = useRef(false);
  selectorOpen.current = showDriverSelector;

  useEffect(() => {
    setAddressInput(order.manual_navigation_address || '');
  }, [order.id, order.manual_navigation_address]);

  useEffect(() => {
    const coordinates = getOrderDestinationCoordinates(order);
    setCoordinateInput(coordinates ? `${coordinates.latitude}, ${coordinates.longitude}` : '');
    setMapAddress(order.route_label || order.manual_navigation_address || '');
    setMapLocation(null);
  }, [order.id, order.latitude, order.longitude, order.route_latitude, order.route_longitude, order.route_label, order.manual_navigation_address]);

  // Foco preso na janela, Esc, trava de rolagem e retorno do foco ao card.
  useEffect(() => {
    const orderId = order.id;
    const previous = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusables = () => [...(panelRef.current?.querySelectorAll(
      'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])') || [])]
      .filter(element => element.offsetParent !== null);
    panelRef.current?.querySelector('[data-close]')?.focus();
    const onKey = (event) => {
      if (selectorOpen.current) return;
      if (event.key === 'Escape') { event.stopPropagation(); closeRef.current(); return; }
      if (event.key !== 'Tab') return;
      const list = focusables();
      if (!list.length) return;
      const first = list[0];
      const last = list[list.length - 1];
      if (!panelRef.current.contains(document.activeElement)) { event.preventDefault(); first.focus(); }
      else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
      const card = document.querySelector(`[data-order-open="${orderId}"]`);
      (card || previous)?.focus?.();
    };
  }, [order.id]);

  const status = ORDER_STATUS[order.status] ?? ORDER_STATUS.recebido;
  const active = ACTIVE_STATUSES.includes(order.status);
  const canEditAddress = !['entregue', 'cancelado'].includes(order.status);
  const coordinates = getOrderDestinationCoordinates(order);
  const now = useNow(active);
  const badge = getTimeBadge(order, now);
  const payment = paymentInfo(order);
  const amountToCollect = getAmountToCollect(order);
  const ownDelivery = isOwnDelivery(order);
  const fulfillment = fulfillmentLabel(order);
  const driverName = drivers.find(d => d.id === order.driver_id)?.name;
  const loading = (k) => loadingKey === k;

  async function run(key, fn) {
    setLoadingKey(key);
    setError('');
    try { await fn(); onChanged?.(); }
    catch (e) { setError(e.message); }
    finally { setLoadingKey(null); }
  }

  const accept = () => run('accept', () => call('/api/ifood/confirm', { body: { orderId: order.id } }));
  const reconcileDispatch = () => {
    if (window.confirm(
      'Confirme que este pedido já aparece como despachado ou em rota no Gestor de Pedidos do iFood. Esta ação só atualizará o status nesta aplicação.'
    )) {
      run('reconcile', () => call('/api/ifood/dispatch', {
        body: { orderId: order.id, action: 'reconcile-dispatch' }
      }));
    }
  };
  const releaseDispatch = () => {
    if (window.confirm(
      'Aguarde pelo menos 30 segundos após o início do despacho e confirme no Gestor de Pedidos do iFood que este pedido NÃO foi despachado. Só então libere uma nova tentativa.'
    )) {
      run('release-dispatch', () => call('/api/ifood/dispatch', {
        body: { orderId: order.id, action: 'release-dispatch' }
      }));
    }
  };
  const loadCancellationReasons = () => run('reasons', async () => {
    const result = await call(`/api/ifood/cancel-reasons?orderId=${encodeURIComponent(order.id)}`, { method: 'GET' });
    setCancellationReasons(result.reasons || []);
  });
  const cancelOrder = () => {
    const selected = cancellationReasons.find((reason) => {
      return String(getCancellationCode(reason)) === selectedCancellation;
    });
    if (!selected) return setError('Selecione um motivo de cancelamento.');
    const code = getCancellationCode(selected);
    const text = selected.description || selected.reason || selected.name || String(code);
    return run('cancel', async () => {
      await call('/api/ifood/cancel', {
        body: { orderId: order.id, reason: text, cancellationCode: String(code) }
      });
      setCancellationPending(true);
    });
  };

  const markReady = () => run('ready', () => call('/api/ifood/dispatch', {
    body: { orderId: order.id, action: 'ready' }
  }));

  const saveAddress = (restore = false) => run('address', async () => {
    const value = restore ? null : addressInput.trim();
    if (!restore && (!value || value.length > 250)) throw new Error('Informe um endereço de até 250 caracteres.');
    const { data: updated, error: updateError } = await supabase
      .from('orders')
      .update({ manual_navigation_address: value })
      .eq('id', order.id)
      .in('status', ['recebido', 'em_preparo', 'pronto', 'em_rota'])
      .select('id')
      .maybeSingle();
    if (updateError) throw updateError;
    if (!updated) throw new Error('O pedido foi finalizado ou não está mais disponível para alteração.');
    setShowAddress(false);
  });

  const saveCoordinates = (restore = false) => run('coordinates', async () => {
    const value = restore ? null : parseCoordinatePair(coordinateInput);
    if (!restore && !value) throw new Error('Informe latitude e longitude válidas, separadas por vírgula.');
    const { data: updated, error: updateError } = await supabase.from('orders')
      .update({ route_latitude: value?.latitude ?? null, route_longitude: value?.longitude ?? null, route_label: null, manual_navigation_address: null })
      .eq('id', order.id)
      .in('status', ['recebido', 'em_preparo', 'pronto', 'em_rota'])
      .select('id').maybeSingle();
    if (updateError) throw updateError;
    if (!updated) throw new Error('O pedido foi finalizado ou não está mais disponível para alteração.');
    await onChanged?.();
    await call('/api/driver/request-withdrawal', {
      body: { action: 'calculate_store_metrics', orderIds: [order.id] }
    });
    setShowCoordinates(false);
  });

  const backfillRouteMetrics = () => run('metrics', async () => {
    const result = await call('/api/driver/request-withdrawal', {
      body: { action: 'calculate_store_metrics', orderIds: [order.id] }
    });
    if (!result.metrics?.some(metric => metric.orderId === order.id)) {
      throw new Error('O cálculo inicial ainda pode estar em andamento. Tente novamente em instantes.');
    }
  });

  const saveMapLocation = () => run('coordinates', async () => {
    if (!mapAddress.trim() || !mapLocation) throw new Error('Informe o endereço e selecione o ponto no mapa.');
    const { data: updated, error: updateError } = await supabase.from('orders')
      .update({ route_latitude: mapLocation.latitude, route_longitude: mapLocation.longitude, route_label: mapAddress.trim(), manual_navigation_address: null })
      .eq('id', order.id)
      .in('status', ['recebido', 'em_preparo', 'pronto', 'em_rota'])
      .select('id').maybeSingle();
    if (updateError) throw updateError;
    if (!updated) throw new Error('O pedido foi finalizado ou não está mais disponível para alteração.');
    await onChanged?.();
    await call('/api/driver/request-withdrawal', {
      body: { action: 'calculate_store_metrics', orderIds: [order.id] }
    });
    setShowMap(false);
    setShowCoordinates(false);
  });

  const saveCustomerProblem = () => run('customer-problem', async () => {
    if (!order.ifood_customer_id) throw new Error('Este pedido não tem um cliente identificado pelo iFood.');
    const { error: updateError } = await supabase
      .from('clientes')
      .update({
        problematic: true,
        motivo_problematico: problemReason.trim() || null
      })
      .eq('ifood_customer_id', order.ifood_customer_id)
      .select('ifood_customer_id')
      .single();
    if (updateError) throw updateError;
    setProblemReason('');
    setShowProblemEditor(false);
  });

  const clearCustomerProblem = () => run('customer-problem', async () => {
    if (!order.ifood_customer_id) throw new Error('Este pedido não tem um cliente identificado pelo iFood.');
    const { error: updateError } = await supabase
      .from('clientes')
      .update({ problematic: false, motivo_problematico: null })
      .eq('ifood_customer_id', order.ifood_customer_id)
      .select('ifood_customer_id')
      .single();
    if (updateError) throw updateError;
  });

  const assignDriver = (driverId) => {
    run('assign', async () => {
      await call('/api/ifood/assign-driver', {
        body: { orderId: order.id, driverId }
      });
      setShowDriverSelector(false);
    });
  };
  const unassignDriver = () => {
    run('unassign', () => call('/api/ifood/assign-driver', {
      body: { orderId: order.id, driverId: null }
    }));
  };

  const canCancel = ['recebido', 'em_preparo', 'pronto'].includes(order.status);
  const primary = order.status === 'recebido'
    ? { label: loading('accept') ? 'Aceitando...' : 'Aceitar pedido', onClick: accept, disabled: loading('accept'), className: 'bg-[#D93A2B] hover:bg-[#b92f22]' }
    : order.status === 'em_preparo'
      ? { label: loading('ready') ? 'Atualizando...' : 'Marcar como pronto', onClick: markReady, disabled: loading('ready'), className: 'bg-[#6B2FB3] hover:bg-[#58259a]' }
      : null;

  const problemTrigger = (className) => order.ifood_customer_id && canEditAddress && (
    order.cliente?.problematic
      ? <button type="button" onClick={clearCustomerProblem} disabled={loading('customer-problem')} className={className}>
        {loading('customer-problem') ? 'Removendo alerta...' : 'Remover marcação de cliente problemático'}
      </button>
      : <button type="button" onClick={() => setShowProblemEditor(true)} className={className}>
        Marcar cliente como problemático
      </button>
  );

  const addressLine = [order.street, order.street_number].filter(Boolean).join(', ');
  const addressLine2 = [order.neighborhood, order.complement].filter(Boolean).join(' · ');
  const receivedAt = order.created_at && clock(order.created_at);
  const ifoodLocalizer = order.subtotal?.customer?.phone?.localizer;
  const history = getOrderHistory(order, order.order_driver_acceptances || []);

  const touchStart = (event) => { dragStart.current = event.touches[0].clientY; };
  const touchMove = (event) => {
    if (dragStart.current == null) return;
    setDragY(Math.max(0, event.touches[0].clientY - dragStart.current));
  };
  const touchEnd = () => {
    if (dragY > 100) onClose();
    dragStart.current = null;
    setDragY(0);
  };

  const sheetStyle = dragY ? { transform: `translateY(${dragY}px)`, transition: 'none' } : undefined;
  const cancelButtonClass = 'h-11 flex-1 rounded-lg border border-[#D93A2B] px-4 text-sm font-semibold text-[#D93A2B] hover:bg-[#FDE7E4] disabled:opacity-60 lg:h-10 lg:flex-none';

  return (
    <>
      <div className="fixed inset-0 z-40 flex items-end justify-center bg-[rgba(23,24,28,.5)] lg:items-center lg:p-6"
        onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
        <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={`order-details-title-${order.id}`}
          style={sheetStyle}
          className="flex max-h-[calc(100dvh-44px)] w-full flex-col overflow-hidden rounded-t-[20px] bg-white font-sans text-[#1a1b20] shadow-2xl lg:max-h-[90vh] lg:max-w-[720px] lg:rounded-[18px]">
          <div onTouchStart={touchStart} onTouchMove={touchMove} onTouchEnd={touchEnd} className="lg:contents">
            <div className="flex justify-center pt-2 lg:hidden" aria-hidden="true">
              <span className="h-1.5 w-10 rounded-full bg-[#d4d1c9]" />
            </div>
            <header className="flex items-start justify-between gap-3 border-b border-[#E6E3DC] px-5 pb-3 pt-3 lg:pt-5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 id={`order-details-title-${order.id}`} className="text-lg font-bold">
                    Pedido {order.display_id ? `#${order.display_id}` : ''}
                  </h2>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${order.status === 'recebido' ? 'bg-[#E0E9FF] text-[#1D4ED8]' : order.status === 'cancelado' ? BADGE_TONES.late : order.status === 'entregue' ? BADGE_TONES.online : BADGE_TONES.neutral}`}>
                    {order.status === 'recebido' ? 'Novo' : status.label}
                  </span>
                </div>
                <p className="mt-0.5 text-sm text-[#5F6368]">iFood{receivedAt ? ` · recebido às ${receivedAt}` : ''}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {badge && <span className={`hidden whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums lg:inline ${BADGE_TONES[badge.tone]}`}>{badge.text}</span>}
                <button type="button" data-close onClick={onClose} aria-label="Fechar detalhes do pedido"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-[#EEF0F2] text-lg text-[#4A4D54] hover:bg-[#e2e5e8]">×</button>
              </div>
            </header>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-4">
            <div className="mb-4 flex flex-wrap gap-2 lg:hidden">
              {badge && <span className={`rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums ${BADGE_TONES[badge.tone]}`}>{badge.text}</span>}
              <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${payment.online ? BADGE_TONES.online : BADGE_TONES.warn}`}>
                {payment.online ? 'Pago online' : payment.label}
              </span>
            </div>
            {order.cliente?.problematic && (
              <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3">
                <p className="text-sm font-semibold text-red-800">Cliente marcado como problemático</p>
                {order.cliente.motivo_problematico && (
                  <p className="mt-1 whitespace-pre-wrap text-xs text-red-700">{order.cliente.motivo_problematico}</p>
                )}
              </div>
            )}
            {cancellationPending && order.status !== 'cancelado' && (
              <p className="mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-700">Cancelamento solicitado; aguardando confirmação do iFood.</p>
            )}

            <div className="grid gap-5 lg:grid-cols-[1.15fr_1fr] lg:gap-x-6">
              <Section title="Itens" className="lg:col-start-1 lg:row-span-2 lg:row-start-1">
                <ul className="space-y-2 text-sm">
                  {order.order_items?.map(item => (
                    <li key={item.id}>
                      <div className="flex justify-between gap-3">
                        <span className="font-medium">{item.quantity}x {item.name}</span>
                        {item.unit_price != null && <span className="shrink-0 tabular-nums">R$ {fmtBRL(Number(item.unit_price) * Number(item.quantity || 1))}</span>}
                      </div>
                      {item.order_item_additions?.length > 0 && (
                        <p className="text-xs text-[#5F6368]">{item.order_item_additions.map(a => `${a.quantity}x ${a.name}`).join(', ')}</p>
                      )}
                    </li>
                  ))}
                </ul>
                <div className="mt-3 flex justify-between border-t border-[#E6E3DC] pt-3 text-sm font-bold">
                  <span>Total</span><span className="tabular-nums">R$ {fmtBRL(order.total_value)}</span>
                </div>
                <OrderDiscounts benefits={order.benefits_raw} total={order.benefits_value} />
                <p className={`mt-3 rounded-xl px-3 py-2 text-xs font-bold uppercase tracking-wide ${amountToCollect > 0 ? BADGE_TONES.warn : BADGE_TONES.online}`}>
                  {amountToCollect > 0
                    ? `${ownDelivery ? 'Cobrar na entrega' : 'Cobrar do cliente'} · R$ ${fmtBRL(amountToCollect)} · ${payment.label}`
                    : payment.online ? 'Pago online · nada a cobrar' : 'Nada a cobrar'}
                </p>
              </Section>

              <Section title="Cliente" className="lg:col-start-2 lg:row-start-1">
                <div className="flex items-center justify-between gap-3">
                  <p className="min-w-0 break-words text-sm font-semibold">{order.customer_name}</p>
                  {active && <CallCustomer order={order} />}
                </div>
                {showProblemEditor && !order.cliente?.problematic && (
                  <div className="mt-3 space-y-2 rounded-xl border border-gray-200 p-3">
                    <label className="block text-xs font-medium text-gray-600" htmlFor={`problem-reason-${order.id}`}>
                      Motivo (opcional)
                    </label>
                    <textarea
                      id={`problem-reason-${order.id}`}
                      value={problemReason}
                      onChange={event => setProblemReason(event.target.value)}
                      maxLength={500}
                      rows={2}
                      className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none"
                      placeholder="Descreva o ocorrido para orientar a equipe"
                    />
                    <div className="flex gap-2">
                      <Button variant="danger" size="sm" onClick={saveCustomerProblem} disabled={loading('customer-problem')} className="flex-1">
                        {loading('customer-problem') ? 'Salvando...' : 'Marcar como problemático'}
                      </Button>
                      <Button variant="secondary" size="sm" onClick={() => setShowProblemEditor(false)}>Cancelar</Button>
                    </div>
                  </div>
                )}
              </Section>

              {!ownDelivery && (
                <Section title="Atendimento" className="lg:col-start-2 lg:row-start-2">
                  <p className="rounded-xl bg-[#E0E9FF] px-3 py-2 text-sm font-semibold text-[#1D4ED8]">{fulfillment}</p>
                  <p className="mt-2 text-xs text-[#5F6368]">
                    {order.fulfillment_type === 'pickup'
                      ? 'O cliente retira o pedido na loja. Não há endereço, entregador nem repasse.'
                      : 'A entrega é feita pela logística do iFood. Não entra na fila dos entregadores nem gera repasse.'}
                  </p>
                </Section>
              )}

              {ownDelivery && <Section title="Entrega" className="lg:col-start-2 lg:row-start-2">
                <div className="space-y-0.5 text-sm">
                  <p className="font-medium">{order.manual_navigation_address || order.route_label || addressLine || 'Endereço não informado'}</p>
                  {addressLine2 && <p className="text-[#5F6368]">{addressLine2}</p>}
                  {order.reference && <p className="text-[#5F6368]">Ref.: {order.reference}</p>}
                  {order.manual_navigation_address && <p className="text-xs text-amber-700">Endereço de navegação alterado: {order.manual_navigation_address}</p>}
                  {order.route_latitude != null && <p className="text-xs text-amber-700">Localização corrigida pelo administrador.</p>}
                  {canEditAddress && !coordinates && (
                    <p className="text-xs font-medium text-red-700">
                      Coordenadas indisponíveis; informe a localização correta em detalhes.
                    </p>
                  )}
                </div>
                {canEditAddress && (
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                    <button type="button" className={linkClass} onClick={() => setShowAddress(value => !value)}>
                      {showAddress ? 'Fechar endereço' : 'Alterar endereço'}
                    </button>
                    <button type="button" className={linkClass} onClick={() => setShowCoordinates(value => !value)}>
                      {showCoordinates ? 'Fechar localização' : 'Alterar localização'}
                    </button>
                  </div>
                )}
                {active && coordinates && isRouteMetricsBackfillEligible(order, now) &&
                  !hasCompleteRouteMetrics(metrics) && (
                  <Button variant="secondary" size="sm" onClick={backfillRouteMetrics}
                    disabled={loading('metrics')} className="mt-2">
                    {loading('metrics') ? 'Calculando métricas...' : 'Calcular métricas ausentes'}
                  </Button>
                )}
                {canEditAddress && showAddress && (
                  <div className="mt-3 space-y-2 rounded-xl border border-gray-200 p-3">
                    <label className="block text-xs text-gray-600" htmlFor={`address-${order.id}`}>
                      Rua, número ou nome do local
                    </label>
                    <input id={`address-${order.id}`} type="text" maxLength={250}
                      value={addressInput} onChange={event => setAddressInput(event.target.value)}
                      placeholder="Rua, número, bairro ou nome do local"
                      className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
                    <p className="text-xs text-gray-500">O endereço será enviado ao GPS. O repasse usa as coordenadas corrigidas, se existirem, ou as do iFood.</p>
                    <div className="flex flex-wrap gap-2">
                      <Button onClick={() => saveAddress()} disabled={loading('address')}>
                        {loading('address') ? 'Salvando...' : 'Salvar endereço'}
                      </Button>
                      {order.manual_navigation_address && (
                        <Button variant="secondary" onClick={() => saveAddress(true)} disabled={loading('address')}>
                          Remover endereço alterado
                        </Button>
                      )}
                    </div>
                  </div>
                )}
                {canEditAddress && showCoordinates && (
                  <div className="mt-3 space-y-2 rounded-xl border border-gray-200 p-3">
                    <label className="block text-xs text-gray-600" htmlFor={`coordinates-${order.id}`}>Latitude, longitude em graus decimais</label>
                    <input id={`coordinates-${order.id}`} type="text" value={coordinateInput}
                      onChange={event => setCoordinateInput(event.target.value)} placeholder="-7.223361, -35.936778"
                      className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
                    <p className="text-xs text-gray-500">A correção será usada na rota e no cálculo do repasse e substituirá o endereço manual.</p>
                    <Button variant="secondary" onClick={() => setShowMap(value => !value)}>
                      {showMap ? 'Fechar mapa' : 'Selecionar no mapa'}
                    </Button>
                    {showMap && (
                      <div className="space-y-2">
                        <label className="block text-xs text-gray-600" htmlFor={`map-address-${order.id}`}>Endereço correto</label>
                        <input id={`map-address-${order.id}`} type="text" maxLength={250}
                          value={mapAddress} onChange={event => { setMapAddress(event.target.value); setMapLocation(null); }}
                          placeholder="Rua, número ou nome do local" className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
                        <Suspense fallback={<p className="text-xs">Carregando mapa...</p>}>
                          <DeliveryLocationPicker address={mapAddress} city={order.city} state={order.state} onSelect={setMapLocation} />
                        </Suspense>
                        {mapLocation && <p className="text-xs text-green-700">Ponto selecionado: {mapLocation.latitude.toFixed(6)}, {mapLocation.longitude.toFixed(6)}</p>}
                        <p className="text-xs text-gray-500">Será reaproveitado no próximo pedido apenas se o endereço e as coordenadas do iFood forem iguais.</p>
                        <Button onClick={saveMapLocation} disabled={!mapAddress.trim() || !mapLocation || loading('coordinates')}>Confirmar e salvar ponto</Button>
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <Button onClick={() => saveCoordinates()} disabled={loading('coordinates')}>
                        {loading('coordinates') ? 'Salvando...' : 'Salvar localização'}
                      </Button>
                      {(order.route_latitude != null || order.manual_navigation_address) && (
                        <Button variant="secondary" onClick={() => saveCoordinates(true)} disabled={loading('coordinates')}>Usar localização do iFood</Button>
                      )}
                    </div>
                  </div>
                )}
              </Section>}

              {ownDelivery && <Section title="Entregador" className="lg:col-start-2 lg:row-start-3">
                {order.driver_id && active ? (
                  <div className="space-y-2">
                    <p className="text-sm">Entregador: <span className="font-semibold">{driverName || 'Indisponível'}</span></p>
                    <div className="flex gap-2">
                      <Button variant="secondary" onClick={() => setShowDriverSelector(value => !value)}
                        disabled={Boolean(order.ifood_dispatching_at && order.status === 'pronto')} className="flex-1">
                        Trocar
                      </Button>
                      <Button variant="danger" onClick={unassignDriver}
                        disabled={loading('unassign') || Boolean(order.ifood_dispatching_at)} className="flex-1">
                        {loading('unassign') ? 'Desvinculando...' : 'Desvincular'}
                      </Button>
                    </div>
                  </div>
                ) : active ? (
                  <div className="space-y-2">
                    <p className="rounded-xl bg-[#FFF1CC] px-3 py-2 text-sm font-medium text-[#7A4E00]">
                      Aguardando um entregador aceitar este pedido
                    </p>
                    <Button variant="secondary" onClick={() => setShowDriverSelector(true)}
                      disabled={Boolean(order.ifood_dispatching_at)}>
                      Atribuir entregador
                    </Button>
                  </div>
                ) : (
                  <p className="text-sm text-[#5F6368]">{driverName ? `Entregador: ${driverName}` : 'Sem entregador'}</p>
                )}
                {ifoodLocalizer && <p className="mt-2 text-xs text-[#5F6368]">Localizador iFood: <span className="font-semibold text-[#1a1b20]">{ifoodLocalizer}</span></p>}
                {order.status === 'pronto' && (order.ifood_dispatched_at || order.ifood_dispatching_at) && (
                  <div className="mt-3 space-y-2">
                    <p className="text-xs text-amber-700">
                      {order.ifood_dispatched_at
                        ? 'Despacho solicitado ao iFood; aguardando confirmação.'
                        : 'Não foi possível confirmar a resposta do iFood. Confira o pedido no Gestor de Pedidos antes de escolher uma ação.'}
                    </p>
                    <Button variant="blue" size="lg" onClick={reconcileDispatch}
                      disabled={loading('reconcile') || loading('release-dispatch')}>
                      {loading('reconcile') ? 'Sincronizando...' : 'Confirmar despacho no iFood'}
                    </Button>
                    {order.ifood_dispatching_at && !order.ifood_dispatched_at && (
                      <Button variant="danger" onClick={releaseDispatch} disabled={loading('reconcile') || loading('release-dispatch')}>
                        {loading('release-dispatch') ? 'Liberando...' : 'Liberar nova tentativa'}
                      </Button>
                    )}
                  </div>
                )}
                <DeliveryFee order={order} fee={fee} className="mt-2" />
              </Section>}

              <Section title="Histórico" className="lg:col-start-1 lg:row-start-3">
                <ol className="space-y-2 text-sm">
                  {history.map((entry, index) => (
                    <li key={index} className="flex items-start gap-2">
                      <span aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${entry.done !== false ? 'bg-[#1D4ED8]' : 'bg-[#c9c6be]'}`} />
                      <span className={entry.done !== false ? '' : 'text-[#5F6368]'}>{entry.timestamp && clock(entry.timestamp) ? `${clock(entry.timestamp)} · ` : ''}{entry.text}</span>
                    </li>
                  ))}
                </ol>
                {order.status === 'entregue' && order.delivered_at && (
                  <p className="mt-2 text-xs text-gray-400">Entregue em {fmtDate(order.delivered_at)}{driverName ? ` por ${driverName}` : ''}</p>
                )}
                {order.status === 'cancelado' && <p className="mt-2 text-xs text-red-500">Pedido cancelado.</p>}
                <OrderAdjustments order={order} drivers={drivers} fee={fee} onChanged={onChanged} />
              </Section>
            </div>
          </div>

          <footer className="space-y-2 border-t border-[#E6E3DC] bg-[#F6F5F2] px-5 py-3">
            <ErrorMsg message={error} />
            {canCancel && cancellationReasons.length > 0 && (
              <div className="space-y-2">
                <select value={selectedCancellation} onChange={e => { setSelectedCancellation(e.target.value); setError(''); }}
                  aria-label="Motivo de cancelamento" className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm">
                  <option value="">Selecione o motivo no iFood</option>
                  {cancellationReasons.map((reason, index) => {
                    const code = getCancellationCode(reason);
                    return <option key={`${code}-${index}`} value={String(code)}>{code} - {reason.description || reason.reason || reason.name || code}</option>;
                  })}
                </select>
                <Button variant="danger" size="lg" onClick={cancelOrder} disabled={loading('cancel') || cancellationPending} className="!py-3">
                  {loading('cancel') ? 'Cancelando...' : 'Confirmar cancelamento'}
                </Button>
              </div>
            )}
            <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
              <div className="hidden lg:block">{problemTrigger(linkClass)}</div>
              <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
                {primary && (
                  <button type="button" onClick={primary.onClick} disabled={primary.disabled}
                    className={`h-[52px] rounded-xl px-5 text-sm font-semibold text-white disabled:opacity-60 lg:order-last lg:h-10 lg:rounded-lg ${primary.className}`}>
                    {primary.label}
                  </button>
                )}
                <div className="flex gap-2 lg:contents">
                  {canCancel && cancellationReasons.length === 0 && (
                    <button type="button" onClick={loadCancellationReasons} disabled={loading('reasons')} className={cancelButtonClass}>
                      {loading('reasons') ? 'Consultando motivos...' : 'Cancelar pedido'}
                    </button>
                  )}
                  <div className="flex-1 lg:hidden">
                    {problemTrigger('h-11 w-full rounded-lg border border-gray-300 px-3 text-sm font-semibold text-[#4A4D54]')}
                  </div>
                </div>
              </div>
            </div>
          </footer>
        </div>
      </div>

      {showDriverSelector && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => !loading('assign') && setShowDriverSelector(false)}
          onKeyDown={event => { if (event.key === 'Escape' && !loading('assign')) setShowDriverSelector(false); }}>
          <section role="dialog" aria-modal="true" aria-labelledby={`driver-selector-title-${order.id}`}
            className="max-h-[85vh] w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={event => event.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-gray-100 p-4">
              <div>
                <h2 id={`driver-selector-title-${order.id}`} className="font-semibold text-gray-800">{order.driver_id ? 'Trocar entregador' : 'Atribuir entregador'}</h2>
                <p className="mt-1 text-xs text-gray-500">Pedido {order.display_id ? `#${order.display_id}` : ''}</p>
              </div>
              <button type="button" autoFocus onClick={() => setShowDriverSelector(false)} disabled={loading('assign')}
                aria-label="Fechar seleção de entregador"
                className="rounded-full px-3 py-1 text-xl text-gray-400 hover:bg-gray-100 disabled:opacity-50">×</button>
            </div>
            <div className="max-h-[65vh] space-y-2 overflow-y-auto p-4">
              <ErrorMsg message={error} />
              {drivers.filter(driver => driver.id !== order.driver_id).length === 0 ? (
                <p className="py-6 text-center text-sm text-gray-500">Não há entregadores disponíveis para selecionar.</p>
              ) : drivers.filter(driver => driver.id !== order.driver_id).map(driver => (
                <DriverOption key={driver.id} driver={driver} onSelect={assignDriver}
                  disabled={loading('assign') || Boolean(order.ifood_dispatching_at && order.status === 'pronto')}
                  busyLabel={loading('assign') ? 'Atribuindo...' : undefined} />
              ))}
            </div>
          </section>
        </div>
      )}
    </>
  );
}
