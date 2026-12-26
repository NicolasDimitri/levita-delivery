import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../supabaseClient';

export function useDriverBalances() {
  const [balances, setBalances] = useState({});
  const [balanceError, setBalanceError] = useState('');
  const request = useRef(0);
  const loadBalances = useCallback(async () => {
    const id = ++request.current;
    try {
      const { data, error } = await supabase.rpc('get_driver_balances');
      if (error) throw error;
      if (id !== request.current) return;
      setBalances(Object.fromEntries(data.map(row => [row.driver_id, row])));
      setBalanceError('');
    } catch (error) {
      if (id !== request.current) return;
      console.error('Não foi possível atualizar os saldos', error);
      setBalanceError('Não foi possível atualizar o saldo. Verifique a conexão.');
    }
  }, []);

  useEffect(() => {
    loadBalances();
    const interval = window.setInterval(loadBalances, 60000);
    return () => { request.current++; window.clearInterval(interval); };
  }, [loadBalances]);
  return { balances, balanceError, loadBalances };
}
