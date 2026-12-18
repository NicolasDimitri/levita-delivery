// src/components/ConfirmDeliveryModal.jsx
import { useEffect, useRef, useState } from 'react';
import { supabase } from '../supabaseClient';
import { extractDigitsFromSpeech } from '../lib/extractDigitsFromSpeech';

const INVALID_DELIVERY_CODE_MESSAGE = 'Código inválido';

async function callApi(path, options = {}) {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;

  const res = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...options.headers
    }
  });

  const json = await res.json();
  if (!res.ok) {
    const error = new Error(json.error || 'Erro na requisição');
    error.uncertain = Boolean(json.uncertain);
    error.errorCode = json.errorCode;
    error.responseReceived = true;
    throw error;
  }
  return json;
}

export function DeliveryConfirmationProgress({ phase, error, onRetry, onCheck, onClose }) {
  if (phase === 'checking') {
    return <p role="status" className="mb-4 text-sm text-gray-600">Consultando situação da confirmação...</p>;
  }
  if (phase === 'uncertain') {
    return (
      <>
        <p role="alert" className="mb-4 text-sm text-red-700">{error || 'Não foi possível determinar se o iFood confirmou o código. Confira a situação antes de tentar novamente.'}</p>
        <button type="button" onClick={onCheck} className="w-full rounded-lg bg-brand-500 py-2 text-sm font-semibold text-white">Verificar situação</button>
        <p className="mt-3 text-sm text-gray-600">Sair não confirma a entrega. Confira a situação antes de reenviar o código.</p>
        <button type="button" onClick={onClose} className="mt-2 w-full rounded-lg border border-gray-300 py-2 text-sm font-medium text-gray-600">Sair sem confirmar</button>
      </>
    );
  }
  return (
    <>
      <p role="status" className="mb-4 rounded-lg bg-green-50 p-3 text-sm font-semibold text-green-700">
        {phase === 'complete' ? 'Código confirmado. Entrega concluída com sucesso.' : 'Código confirmado pelo iFood.'}
      </p>
      {['confirmed', 'finalizing'].includes(phase) && <p role="status" className="text-sm text-gray-600">Finalizando entrega e repasse...</p>}
      {phase === 'failed' && (
        <>
          <p role="alert" className="mb-3 text-sm text-red-700">{error || 'Não foi possível finalizar a entrega e o repasse.'}</p>
          <button type="button" onClick={onRetry} className="w-full rounded-lg bg-brand-500 py-2 text-sm font-semibold text-white">Tentar novamente</button>
        </>
      )}
      {phase === 'complete' && <button type="button" onClick={onClose} className="w-full rounded-lg bg-green-600 py-2 text-sm font-semibold text-white hover:bg-green-700">Fechar</button>}
    </>
  );
}

export default function ConfirmDeliveryModal({ order, hasStoredCode, storedCodeCredential, onClose, onConfirmed }) {
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [listening, setListening] = useState(false);
  const [phase, setPhase] = useState('checking');
  const [savedCredential, setSavedCredential] = useState(storedCodeCredential || null);
  const [needsCredentialRefresh, setNeedsCredentialRefresh] = useState(false);
  const [refreshingCredential, setRefreshingCredential] = useState(false);
  const [credentialMessage, setCredentialMessage] = useState('');
  const receiptRef = useRef(null);
  const notifiedRef = useRef(false);
  const credentialRef = useRef(storedCodeCredential || null);
  const refreshRequestRef = useRef(0);

  function finish() {
    setPhase('complete');
    if (!notifiedRef.current) {
      notifiedRef.current = true;
      onConfirmed();
    }
  }

  async function checkStatus({ initial = false } = {}) {
    try {
      const result = await callApi('/api/ifood/verify-delivery', {
        method: 'POST',
        body: JSON.stringify({ orderId: order.id, action: 'status' })
      });
      if (result.state === 'complete') finish();
      else if (result.state === 'running') setPhase('finalizing');
      else if (result.state === 'pending' || result.state === 'failed') {
        setError('');
        setPhase('failed');
      } else if (initial) setPhase('entry');
      else {
        setError('Ainda não há confirmação salva. Não reenvie o código; confira com o suporte.');
        setPhase('uncertain');
      }
    } catch {
      setError('Não foi possível consultar a situação. Tente verificar novamente.');
      setPhase('uncertain');
    }
  }

  useEffect(() => {
    checkStatus({ initial: true });
  }, [order.id]);

  async function refreshSavedCode({ explicit = false } = {}) {
    const requestId = ++refreshRequestRef.current;
    if (explicit) setRefreshingCredential(true);
    try {
      const result = await callApi(`/api/ifood/order-meta?orderId=${encodeURIComponent(order.id)}`, { method: 'GET' });
      if (requestId !== refreshRequestRef.current) return;
      const credential = result.hasStoredCode ? result.storedCodeCredential || null : null;
      credentialRef.current = credential;
      setSavedCredential(credential);
      setNeedsCredentialRefresh(false);
      setCredentialMessage(credential ? '' : 'Não há código salvo disponível. Digite o código do cliente.');
    } catch {
      if (requestId === refreshRequestRef.current) {
        setCredentialMessage(explicit
          ? 'Não foi possível atualizar o código salvo. Tente novamente ou digite o código.'
          : 'Não foi possível renovar o acesso ao código salvo. Se expirar, atualize-o ou digite o código.');
      }
    } finally {
      if (requestId === refreshRequestRef.current) setRefreshingCredential(false);
    }
  }

  useEffect(() => {
    if (!hasStoredCode || phase !== 'entry') return undefined;
    refreshSavedCode();
    const intervalId = window.setInterval(() => refreshSavedCode(), 5 * 60 * 1000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') refreshSavedCode();
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
    return () => {
      refreshRequestRef.current++;
      window.clearInterval(intervalId);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
    };
  }, [hasStoredCode, phase, order.id]);

  useEffect(() => {
    if (phase !== 'confirmed') return undefined;
    let secondFrame;
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => finalize());
    });
    return () => {
      window.cancelAnimationFrame(firstFrame);
      if (secondFrame) window.cancelAnimationFrame(secondFrame);
    };
  }, [phase]);

  useEffect(() => {
    if (phase !== 'finalizing') return undefined;
    let active = true;
    let timer;
    const poll = async () => {
      try {
        const result = await callApi('/api/ifood/verify-delivery', {
          method: 'POST', body: JSON.stringify({ orderId: order.id, action: 'status' })
        });
        if (!active) return;
        if (result.state === 'complete') finish();
        else if (result.state === 'running') timer = window.setTimeout(poll, 1500);
        else {
          setError(result.state === 'not_found'
            ? 'A confirmação ainda não foi salva. Tente finalizar novamente.'
            : '');
          setPhase('failed');
        }
      } catch {
        if (active) {
          setError('Não foi possível acompanhar a finalização. Tente novamente.');
          setPhase('failed');
        }
      }
    };
    timer = window.setTimeout(poll, 1500);
    return () => { active = false; window.clearTimeout(timer); };
  }, [phase, order.id]);

  async function finalize() {
    setError('');
    setPhase('finalizing');
    try {
      const result = await callApi('/api/ifood/verify-delivery', {
        method: 'POST',
        body: JSON.stringify({ orderId: order.id, action: 'finalize', receipt: receiptRef.current })
      });
      if (result.state === 'complete') finish();
      else if (result.state !== 'running') setPhase('failed');
    } catch (err) {
      setError(err.message || 'Não foi possível finalizar a entrega.');
      setPhase('failed');
    }
  }

  const SpeechRecognitionApi =
    typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;

  function handleMicClick() {
    if (!SpeechRecognitionApi) {
      setError('Reconhecimento de voz não é suportado neste navegador.');
      return;
    }

    const recognition = new SpeechRecognitionApi();
    recognition.lang = 'pt-BR';
    // continuous + interimResults: deixa escutando por mais tempo e vai
    // capturando palavra por palavra, em vez de cortar no primeiro silêncio
    // curto (que é o comportamento padrão com continuous=false e pode
    // encerrar antes do entregador terminar de falar os 4 números).
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    setError('');
    setCode('');
    setListening(true);
    let capturedDigits = '';

    // timeout de segurança: se em 10s não capturou nada, para sozinho
    // (sem isso, "continuous: true" ficaria escutando pra sempre)
    const safetyTimeout = setTimeout(() => {
      console.log('[mic] timeout de 10s atingido, parando');
      recognition.stop();
    }, 10000);

    recognition.onstart = () => {
      console.log('[mic] reconhecimento iniciado, fale os números');
    };

    recognition.onresult = (event) => {
      // junta tudo que já foi reconhecido até agora (parcial + final)
      let fullTranscript = '';
      for (let i = 0; i < event.results.length; i++) {
        fullTranscript += event.results[i][0].transcript + ' ';
      }
      const digits = extractDigitsFromSpeech(fullTranscript);

      if (digits) {
        capturedDigits = digits;
        setCode(digits);
      }

      // assim que tiver 4 dígitos, não precisa mais escutar
      if (digits.length === 4) {
        clearTimeout(safetyTimeout);
        recognition.stop();
      }
    };

    recognition.onerror = (event) => {
      console.error('[mic] erro do reconhecimento de voz:', event.error);
      const messages = {
        'not-allowed': 'Permissão de microfone negada. Habilite o microfone para este site nas configurações do navegador.',
        'no-speech': 'Nenhuma fala detectada. Tente falar mais perto do microfone.',
        'audio-capture': 'Nenhum microfone encontrado neste dispositivo.',
        network: 'Erro de conexão durante o reconhecimento de voz. Tente novamente.'
      };
      setError(messages[event.error] || `Erro ao ouvir o áudio (${event.error}). Tente de novo ou digite o código.`);
    };

    recognition.onend = () => {
      clearTimeout(safetyTimeout);
      setListening(false);
      if (!capturedDigits) {
        setError((prev) => prev || 'Não entendi nenhum número. Tente de novo ou digite o código.');
      }
    };

    try {
      recognition.start();
    } catch (err) {
      console.error('[mic] falha ao iniciar recognition.start()', err);
      setError('Não foi possível iniciar o microfone. Tente novamente.');
      setListening(false);
    }
  }

  async function handleConfirm({ useStoredCode }) {
    setLoading(true);
    setError('');
    const credentialUsed = useStoredCode ? credentialRef.current : undefined;
    try {
      const result = await callApi('/api/ifood/verify-delivery', {
        method: 'POST',
        body: JSON.stringify({
          orderId: order.id,
          code: useStoredCode ? undefined : code,
          useStoredCode,
          storedCodeCredential: credentialUsed
        })
      });

      if (!result.valid) {
        setError(INVALID_DELIVERY_CODE_MESSAGE);
        setLoading(false);
        return;
      }

      setLoading(false);
      receiptRef.current = result.receipt || null;
      if (result.state === 'complete') finish();
      else {
        setPhase('confirmed');
      }
    } catch (err) {
      if (useStoredCode && err.errorCode === 'STORED_CODE_CREDENTIAL_INVALID') {
        const refreshed = credentialRef.current && credentialRef.current !== credentialUsed;
        setNeedsCredentialRefresh(!refreshed);
        setCredentialMessage(refreshed
          ? 'O código salvo foi atualizado. Confirme novamente.'
          : 'O acesso ao código salvo expirou ou é inválido. Atualize para continuar.');
      } else {
        setError(
          err.message?.includes('Confirmation code is invalid')
            ? INVALID_DELIVERY_CODE_MESSAGE
            : err.message || 'Não foi possível confirmar a entrega. Tente novamente.'
        );
      }
      setLoading(false);
      if (err.uncertain || !err.responseReceived) setPhase('uncertain');
    }
  }

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="confirm-delivery-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-sm rounded-xl bg-white p-5 shadow-lg">
        <h2 id="confirm-delivery-title" className="mb-1 text-lg font-semibold">{['confirmed', 'finalizing', 'failed', 'complete'].includes(phase) ? 'Código confirmado' : 'Confirmar entrega'}</h2>
        <p className="mb-4 text-sm text-gray-500">Pedido de {order.customer_name}</p>

        {phase !== 'entry' ? (
          <DeliveryConfirmationProgress phase={phase} error={error} onRetry={finalize} onCheck={() => checkStatus()} onClose={onClose} />
        ) : (
          <>
        <div className="mb-3">
          <label className="mb-1 block text-sm font-medium">Código de confirmação do cliente</label>
          <div className="flex items-center gap-2">
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={4}
              placeholder="0000"
              className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-center text-lg tracking-widest focus:border-brand-500 focus:outline-none"
            />
            {SpeechRecognitionApi && (
              <button
                type="button"
                onClick={handleMicClick}
                disabled={listening}
                title="Falar o código"
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition ${
                  listening
                    ? 'animate-pulse border-red-300 bg-red-50 text-red-600'
                    : 'border-gray-300 text-gray-600 hover:bg-gray-50'
                }`}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"
                  />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v4M8 23h8" />
                </svg>
              </button>
            )}
          </div>
          {listening && <p className="mt-1 text-center text-xs text-red-500">Ouvindo... diga os 4 números</p>}
        </div>

        {error && <p className="mb-3 text-sm text-red-600">{error}</p>}

        <div className="flex gap-2">
          <button
            onClick={onClose}
            disabled={loading}
            className="flex-1 rounded-lg border border-gray-300 py-2 text-sm font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-60"
          >
            Cancelar
          </button>
          <button
            onClick={() => handleConfirm({ useStoredCode: false })}
            disabled={loading || !code}
            className="flex-1 rounded-lg bg-brand-500 py-2 text-sm font-medium text-white hover:bg-brand-600 disabled:opacity-60"
          >
            {loading ? 'Confirmando...' : 'Confirmar'}
          </button>
        </div>
        {credentialMessage && <p role="status" className="mt-3 text-sm text-amber-700">{credentialMessage}</p>}
        {needsCredentialRefresh && (
          <button
            type="button"
            onClick={() => refreshSavedCode({ explicit: true })}
            disabled={loading || refreshingCredential}
            className="mt-2 w-full rounded-lg border border-amber-500 py-2 text-sm font-medium text-amber-800 disabled:opacity-60"
          >
            {refreshingCredential ? 'Atualizando...' : 'Atualizar código salvo'}
          </button>
        )}
        {hasStoredCode && savedCredential && (
          <button
            onClick={() => handleConfirm({ useStoredCode: true })}
            disabled={loading || needsCredentialRefresh}
            className="mt-2 w-full rounded-lg bg-green-600 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60"
          >
            {loading ? 'Confirmando...' : 'Confirmar entrega sem código'}
          </button>
        )}
          </>
        )}
      </div>
    </div>
  );
}
