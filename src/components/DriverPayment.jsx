import { useRef, useState } from 'react';
import { supabase } from '../supabaseClient';
import { fmtBRL } from '../lib/constants';
import { Button, ErrorMsg } from '../lib/ui';

export default function DriverPayment({ adminId, driverId, balance, disabled, onChanged }) {
  const storageKey = `driver-payment:${import.meta.env.VITE_SUPABASE_URL}:${adminId}:${driverId}`;
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [pending, setPending] = useState(() => {
    try {
      return JSON.parse(window.localStorage.getItem(storageKey));
    } catch (error) {
      console.error('Não foi possível recuperar o pagamento pendente', error);
      return null;
    }
  });

  async function pay() {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      const existing = JSON.parse(window.localStorage.getItem(storageKey));
      if (existing?.key !== pending?.key) {
        setPending(existing);
        setError('O registro mudou em outra aba. Confira antes de continuar.');
        return;
      }
      const operation = pending || { key: crypto.randomUUID(), amount: balance };
      window.localStorage.setItem(storageKey, JSON.stringify(operation));
      setPending(operation);
      const { error } = await supabase.rpc('pay_driver', {
        p_driver_id: driverId, p_expected_amount: operation.amount, p_idempotency_key: operation.key
      });
      // Only a definite rejection or confirmed success ends this operation.
      if (error && error.code !== 'P0001') throw error;
      window.localStorage.removeItem(storageKey);
      setPending(null);
      if (error) setError(error.message);
    } catch (error) {
      console.error('Não foi possível confirmar o registro do pagamento', error);
      setError('Registro não confirmado. Confira o saldo e tente novamente neste navegador, sem repetir a transferência.');
    } finally {
      await onChanged();
      setSaving(false);
      busy.current = false;
    }
  }

  if (!pending && !(balance > 0) && !error) return null;
  return (
    <div className="min-w-[130px] flex-1">
      {(pending || balance > 0) && <Button variant="success" className="w-full" disabled={disabled || saving} onClick={pay}>
        {saving ? 'Registrando...' : pending ? `Reenviar registro de R$ ${fmtBRL(pending.amount)}` : `Marcar R$ ${fmtBRL(balance)} como pago`}
      </Button>}
      <ErrorMsg message={error} />
    </div>
  );
}
