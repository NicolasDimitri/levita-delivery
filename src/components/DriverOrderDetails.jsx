import { useEffect, useRef } from 'react';
import { ORDER_STATUS } from '../lib/constants';
import OrderDiscounts from './OrderDiscounts';

export default function DriverOrderDetails({ order, onClose, openerRef }) {
  const panelRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panelRef.current?.querySelector('[data-close]')?.focus();
    const onKey = event => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab' || !panelRef.current) return;
      const focusables = [...panelRef.current.querySelectorAll(
        'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])'
      )].filter(element => element.offsetParent !== null);
      if (!focusables.length) {
        event.preventDefault();
        panelRef.current.focus();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!panelRef.current.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      const opener = openerRef.current;
      if (opener?.isConnected) opener.focus();
      else if (previous?.isConnected) previous.focus();
    };
  }, [openerRef]);

  const street = [order.street, order.street_number].filter(Boolean).join(', ');
  const address = [street, order.neighborhood].filter(Boolean).join(' · ');
  const navigationAddress = order.manual_navigation_address || order.route_label;
  const city = [order.city, order.state, order.postal_code && `CEP ${order.postal_code}`].filter(Boolean).join(' · ');
  const status = ORDER_STATUS[order.status];

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 lg:items-center lg:p-6"
      onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={panelRef} role="dialog" aria-modal="true" tabIndex={-1}
        aria-labelledby={`driver-order-details-${order.id}`}
        className="flex max-h-[calc(100dvh-44px)] w-full flex-col overflow-hidden rounded-t-[20px] bg-white shadow-2xl lg:max-h-[90vh] lg:max-w-[720px] lg:rounded-[18px]">
        <div className="flex justify-center pt-2 lg:hidden" aria-hidden="true">
          <span className="h-1.5 w-10 rounded-full bg-[#d4d1c9]" />
        </div>
        <header className="flex items-start justify-between gap-3 border-b border-[#E6E3DC] px-5 pb-3 pt-3 lg:pt-5">
          <div>
            <h2 id={`driver-order-details-${order.id}`} className="text-lg font-bold">
              Pedido {order.display_id ? `#${order.display_id}` : ''}
            </h2>
            {status && <p className="text-sm text-gray-500">{status.label}</p>}
          </div>
          <button type="button" data-close onClick={onClose} aria-label="Fechar detalhes do pedido"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[#EEF0F2] text-lg text-[#4A4D54]">×</button>
        </header>
        <div className="space-y-5 overflow-y-auto px-5 py-4 text-sm">
          <section>
            <h3 className="mb-2 text-xs font-bold uppercase text-gray-500">Cliente e endereço</h3>
            <p className="font-semibold">{order.customer_name || 'Cliente não informado'}</p>
            {navigationAddress && <p className="whitespace-pre-line">{navigationAddress}</p>}
            {(address || !navigationAddress) && <p>{address || 'Endereço não informado'}</p>}
            {city && <p>{city}</p>}
            {order.complement && <p>Complemento: {order.complement}</p>}
            {order.reference && <p>Referência: {order.reference}</p>}
          </section>
          <section>
            <h3 className="mb-2 text-xs font-bold uppercase text-gray-500">Itens</h3>
            {order.order_items?.length ? (
              <ul className="space-y-1">
                {order.order_items.map(item => <li key={item.id}>{item.quantity}x {item.name}</li>)}
              </ul>
            ) : <p className="text-gray-500">Itens indisponíveis.</p>}
          </section>
          <OrderDiscounts benefits={order.benefits_raw} total={order.benefits_value} />
        </div>
      </div>
    </div>
  );
}
