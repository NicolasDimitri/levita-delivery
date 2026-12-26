import { fmtBRL } from '../lib/constants';
import { describeDeliveryFee } from '../lib/orderView';

// Repasse ao entregador (não é o frete cobrado pelo iFood).
export default function DeliveryFee({ order, fee, className = '' }) {
  const view = describeDeliveryFee(order, fee);
  if (!view) return null;
  return (
    <p className={`text-sm ${view.pending ? 'text-amber-700' : 'text-slate-700'} ${className}`}>
      {view.pending
        ? 'Repasse da entrega: pendente'
        : <>Repasse da entrega: <strong>{fmtBRL(view.amount)}</strong> <span className="text-xs text-slate-500">({view.label})</span></>}
    </p>
  );
}
