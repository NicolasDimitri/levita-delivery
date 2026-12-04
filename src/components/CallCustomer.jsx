import { useState } from 'react';
import { getCustomerPhone } from '../lib/customerPhone';

export default function CallCustomer({ order, showLocalizer = true, variant = 'button' }) {
  const [checkedAt, setCheckedAt] = useState(() => Date.now());
  const [showUnavailable, setShowUnavailable] = useState(false);
  const contact = getCustomerPhone(order, checkedAt);

  if (variant === 'icon') {
    const label = contact
      ? `Ligar para o cliente do pedido ${order.display_id || order.id}`
      : 'Telefone indisponível ou expirado. Use o chat do iFood.';
    const icon = (
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.4 19.4 0 0 1-6-6 19.8 19.8 0 0 1-3.1-8.6A2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7l.5 2.8a2 2 0 0 1-.6 1.8L7.7 9.6a16 16 0 0 0 6.7 6.7l1.3-1.3a2 2 0 0 1 1.8-.6l2.8.5a2 2 0 0 1 1.7 2z" />
      </svg>
    );
    const className = 'flex h-11 w-11 items-center justify-center rounded-full border border-gray-300 text-gray-700 hover:bg-gray-50';
    if (!contact) return (
      <div className="relative">
        <button type="button" aria-label={label} title={label} onClick={() => setShowUnavailable((shown) => !shown)} className={`${className} opacity-60`}>{icon}</button>
        {showUnavailable && <p role="status" className="absolute right-0 top-full z-10 mt-1 w-48 rounded-lg border border-gray-200 bg-white p-2 text-xs text-gray-600 shadow">{label}</p>}
      </div>
    );
    return (
      <a href={contact.href} aria-label={label} title={label} className={className}
        onClick={(event) => {
          if (!getCustomerPhone(order)) {
            event.preventDefault();
            setCheckedAt(Date.now());
          }
        }}>
        {icon}
      </a>
    );
  }

  if (!contact) {
    return <p className="text-xs text-gray-500">Telefone do cliente indisponível ou expirado. Use o chat do iFood.</p>;
  }

  return (
    <div className="space-y-1">
      {showLocalizer && contact.localizer && (
        <p className="text-xs text-gray-600">
          Quando o iFood solicitar, confirme o envio do localizador no celular. Se necessário, digite: <strong>{contact.localizer}</strong>
        </p>
      )}
      <a
        href={contact.href}
        onClick={(event) => {
          if (!getCustomerPhone(order)) {
            event.preventDefault();
            setCheckedAt(Date.now());
          }
        }}
        aria-label={`Ligar para o cliente do pedido ${order.display_id || order.id}`}
        className="block rounded-lg border border-gray-300 px-3 py-2 text-center text-sm font-medium text-gray-700 hover:bg-gray-50"
      >
        Ligar para o cliente
      </a>
    </div>
  );
}
