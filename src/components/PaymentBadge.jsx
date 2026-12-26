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
  const collect = typeof value === 'number' && value > 0;

  return (
    <div className={`${collect || category !== 'online' && typeof value !== 'number' ? style.bg : STYLES.online.bg} rounded-lg px-3 py-3`}>
      <p className="text-xs font-medium tracking-wide">{collect ? 'COBRAR NA ENTREGA' : 'PAGAMENTO'}</p>
      <p className="text-base font-bold leading-tight">
      {collect
        ? <>R$ {value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} · {style.label}</>
        : category === 'online' ? style.label : 'NADA A COBRAR'}
      </p>
    </div>
  );
}
