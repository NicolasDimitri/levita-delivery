// Ajustes manuais de pedidos finalizados: repasse do entregador e contestação de cancelados.
// A contestação é só um registro local; nada é enviado ao iFood.
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../supabaseClient';
import { useApi } from '../lib/useApi';
import { fmtBRL } from '../lib/constants';
import { Button, ErrorMsg } from '../lib/ui';
import { isOwnDelivery } from '../../lib/orderFulfillment.js';

const DISPUTE_LABELS = { open: 'Contestação em aberto', reimbursed: 'Ressarcido', rejected: 'Contestação recusada' };

export default function OrderAdjustments({ order, drivers = [], fee, onChanged }) {
  const { call } = useApi();
  const [dispute, setDispute] = useState(undefined);
  const [form, setForm] = useState(null);
  const [reason, setReason] = useState('');
  const [verificationReason, setVerificationReason] = useState('');
  const [verificationAcknowledged, setVerificationAcknowledged] = useState(false);
  const [verificationReview, setVerificationReview] = useState(null);
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [driverId, setDriverId] = useState(order.driver_id || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const cancelled = order.status === 'cancelado';
  const canCredit = ['entregue', 'cancelado'].includes(order.status) && isOwnDelivery(order) && fee?.source !== 'history';

  const loadDispute = useCallback(async () => {
    if (!cancelled) return;
    const { data, error: loadError } = await supabase.from('order_disputes')
      .select('status, reason, reimbursed_amount, notes, opened_at, resolved_at')
      .eq('order_id', order.id).maybeSingle();
    if (loadError) {
      setDispute(undefined);
      setError('Não foi possível carregar a contestação deste pedido.');
    } else setDispute(data);
  }, [cancelled, order.id]);

  useEffect(() => { loadDispute(); }, [loadDispute]);

  useEffect(() => {
    let active = true;
    setVerificationReview(null);
    if (!order.delivery_credit_manual_required) return () => { active = false; };
    supabase.from('delivery_verification_resolutions')
      .select('reason, resolved_by, resolved_at')
      .eq('order_id', order.id).order('resolved_at', { ascending: false }).limit(1).maybeSingle()
      .then(({ data, error: reviewError }) => {
        if (!active) return;
        if (reviewError) setError('Não foi possível carregar a revisão da confirmação.');
        else setVerificationReview(data);
      });
    return () => { active = false; };
  }, [order.id, order.delivery_credit_manual_required]);

  async function resolveVerification() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { error: rpcError } = await supabase.rpc('resolve_uncertain_delivery_verification', {
        p_order_id: order.id,
        p_expected_token: order.delivery_verification_token,
        p_reason: verificationReason.trim()
      });
      if (rpcError) throw rpcError;
      setForm(null);
      setVerificationReason('');
      setVerificationAcknowledged(false);
      setMessage('Revisão registrada. O repasse automático permanece bloqueado.');
      onChanged?.();
    } catch (reviewError) {
      setError(reviewError.message || 'Não foi possível registrar a revisão.');
    } finally {
      setBusy(false);
    }
  }

  async function submit(action, body) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await call('/api/ifood/cancel', { body: { action, orderId: order.id, ...body } });
      setForm(null);
      if (action === 'credit_driver') {
        setMessage(result.pending ? 'Repasse registrado; valor pendente até a métrica de rota ficar disponível.' : 'Repasse registrado.');
      }
      await loadDispute();
      onChanged?.();
    } catch (submitError) {
      setError(submitError.message);
    } finally {
      setBusy(false);
    }
  }

  if (!cancelled && !canCredit && !order.delivery_verification_token && !order.delivery_credit_manual_required) return null;
  const inputClass = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm';

  return (
    <div className="mt-3 space-y-2 rounded-xl border border-[#E6E3DC] p-3">
      <ErrorMsg message={error} />
      {message && <p role="status" className="text-xs text-green-700">{message}</p>}

      {order.delivery_credit_manual_required && (
        <div className="text-xs text-amber-800">
          <p>Confirmação revisada: o repasse automático permanece bloqueado. Apure o caso antes de registrar qualquer repasse manual.</p>
          {verificationReview && <p>Revisão em {new Date(verificationReview.resolved_at).toLocaleString('pt-BR')} por {verificationReview.resolved_by}: {verificationReview.reason}</p>}
        </div>
      )}
      {order.delivery_verification_token && form !== 'verification' && (
        <div className="space-y-2">
          <p className="text-sm text-amber-800">Confirmação sem resultado conhecido; o repasse automático está bloqueado.</p>
          <Button variant="secondary" size="sm" onClick={() => setForm('verification')}>Revisar confirmação incerta</Button>
        </div>
      )}
      {form === 'verification' && (
        <div className="space-y-2">
          <p className="text-xs text-amber-800">A revisão não confirma entrega nem envia código ao iFood. Após a reserva, permite nova tentativa, mas o repasse automático deste pedido continuará bloqueado, inclusive se uma resposta antiga chegar depois.</p>
          <p className="text-xs text-gray-600">Entregador da tentativa: {drivers.find(driver => driver.id === order.delivery_verification_driver_id)?.name || 'não disponível'}.</p>
          <label className="block text-xs text-gray-600" htmlFor={`verification-reason-${order.id}`}>Descreva a apuração e suas evidências, sem incluir códigos (mínimo 5 caracteres)</label>
          <textarea id={`verification-reason-${order.id}`} rows={2} maxLength={500} value={verificationReason}
            onChange={event => setVerificationReason(event.target.value)} className={inputClass} />
          <label className="flex items-start gap-2 text-xs text-gray-600">
            <input type="checkbox" checked={verificationAcknowledged} onChange={event => setVerificationAcknowledged(event.target.checked)} />
            Entendo que nenhum repasse será criado e que qualquer repasse deverá ser apurado e registrado manualmente.
          </label>
          <div className="flex gap-2">
            <Button size="sm" disabled={busy || !verificationAcknowledged || verificationReason.trim().length < 5}
              onClick={resolveVerification}>{busy ? 'Salvando...' : 'Registrar revisão'}</Button>
            <Button variant="secondary" size="sm" onClick={() => setForm(null)}>Cancelar</Button>
          </div>
        </div>
      )}

      {cancelled && dispute && (
        <div className="text-sm">
          <p className="font-semibold">{DISPUTE_LABELS[dispute.status]}
            {dispute.status === 'reimbursed' && ` · R$ ${fmtBRL(dispute.reimbursed_amount)}`}</p>
          {dispute.reason && <p className="text-xs text-[#5F6368]">Motivo: {dispute.reason}</p>}
          {dispute.notes && <p className="text-xs text-[#5F6368]">Obs.: {dispute.notes}</p>}
          {dispute.status === 'open' && form !== 'resolve' && (
            <Button variant="secondary" size="sm" className="mt-2" onClick={() => setForm('resolve')}>Registrar resultado</Button>
          )}
        </div>
      )}
      {cancelled && dispute === null && form !== 'open' && (
        <Button variant="secondary" size="sm" onClick={() => setForm('open')}>Contestar</Button>
      )}
      {form === 'open' && (
        <div className="space-y-2">
          <label className="block text-xs text-gray-600" htmlFor={`dispute-${order.id}`}>Motivo da contestação (registro interno)</label>
          <textarea id={`dispute-${order.id}`} rows={2} maxLength={500} value={reason}
            onChange={event => setReason(event.target.value)} className={inputClass} />
          <p className="text-xs text-gray-500">Abra a contestação no portal do iFood; aqui fica só o acompanhamento.</p>
          <div className="flex gap-2">
            <Button size="sm" disabled={busy} onClick={() => submit('open_dispute', { reason })}>{busy ? 'Salvando...' : 'Registrar contestação'}</Button>
            <Button variant="secondary" size="sm" onClick={() => setForm(null)}>Cancelar</Button>
          </div>
        </div>
      )}
      {form === 'resolve' && (
        <div className="space-y-2">
          <label className="block text-xs text-gray-600" htmlFor={`reimbursed-${order.id}`}>Valor ressarcido pelo iFood (R$)</label>
          <input id={`reimbursed-${order.id}`} inputMode="decimal" value={amount}
            onChange={event => setAmount(event.target.value)} className={inputClass} />
          <label className="block text-xs text-gray-600" htmlFor={`dispute-notes-${order.id}`}>Observações</label>
          <textarea id={`dispute-notes-${order.id}`} rows={2} maxLength={500} value={notes}
            onChange={event => setNotes(event.target.value)} className={inputClass} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy || !amount.trim()}
              onClick={() => submit('resolve_dispute', { outcome: 'reimbursed', amount: amount.replace(',', '.'), notes })}>
              Ressarcimento confirmado
            </Button>
            <Button variant="danger" size="sm" disabled={busy} onClick={() => submit('resolve_dispute', { outcome: 'rejected', notes })}>
              Recusada
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setForm(null)}>Cancelar</Button>
          </div>
        </div>
      )}

      {canCredit && form !== 'credit' && (
        <Button variant="secondary" size="sm" onClick={() => setForm('credit')}>Registrar repasse manualmente</Button>
      )}
      {form === 'credit' && (
        <div className="space-y-2">
          <label className="block text-xs text-gray-600" htmlFor={`credit-driver-${order.id}`}>Entregador que saiu com o pedido</label>
          <select id={`credit-driver-${order.id}`} value={driverId} onChange={event => setDriverId(event.target.value)} className={inputClass}>
            <option value="">Selecione</option>
            {drivers.map(driver => <option key={driver.id} value={driver.id}>{driver.name}</option>)}
          </select>
          <p className="text-xs text-gray-500">Use só quando o despacho não foi registrado automaticamente. O valor vem da métrica de rota salva.</p>
          <div className="flex gap-2">
            <Button size="sm" disabled={busy || !driverId} onClick={() => submit('credit_driver', { driverId })}>{busy ? 'Salvando...' : 'Confirmar repasse'}</Button>
            <Button variant="secondary" size="sm" onClick={() => setForm(null)}>Cancelar</Button>
          </div>
        </div>
      )}
    </div>
  );
}
