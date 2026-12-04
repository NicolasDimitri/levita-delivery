// src/components/PaymentBadge.jsx
// verde = pago online | azul = dinheiro | amarelo = débito | vermelho = crédito

const STYLES = {
  online: { bg: 'bg-green-100 text-green-800', label: 'PAGO ONLINE' },
  dinheiro: { bg: 'bg-amber-100 text-amber-800', label: 'DINHEIRO' },
  debito: { bg: 'bg-amber-100 text-amber-800', label: 'DÉBITO' },
  credito: { bg: 'bg-amber-100 text-amber-800', label: 'CRÉDITO' }
};

export default function PaymentBadge({ category, value }) {
  const style = STYLES[category] || STYLES.online;

  return (
    <div className={`${style.bg} rounded-lg px-3 py-3`}>
      <p className="text-xs font-medium tracking-wide">{category === 'online' ? 'PAGAMENTO' : 'COBRAR NA ENTREGA'}</p>
      <p className="text-lg font-bold leading-tight">{style.label}</p>
      {category !== 'online' && typeof value === 'number' && (
        <p className="mt-0.5 text-sm font-medium">R$ {value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
      )}
    </div>
  );
}
