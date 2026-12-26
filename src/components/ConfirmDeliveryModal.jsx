// src/components/ConfirmDeliveryModal.jsx
import { useEffect, useRef, useState } from 'react';
import { supabase } from '../supabaseClient';
import { extractDigitsFromSpeech } from '../lib/extractDigitsFromSpeech';

const INVALID_DELIVERY_CODE_MESSAGE = 'Código inválido';
const UNCERTAIN_MESSAGE = 'Não foi possível determinar se o iFood confirmou o código. O código não será reenviado automaticamente.';
const FINALIZATION_POLL_MS = 1500;
const FINALIZATION_POLL_LIMIT = 6;

// Códigos reprovados de forma inequívoca pelo iFood (valid:false), por pedido.
// Falhas, timeouts e limites de requisição nunca entram aqui.
const rejectedCodesByOrder = new Map();

export function isRejectedDeliveryCode(orderId, code) {
  return Boolean(code) && Boolean(rejectedCodesByOrder.get(orderId)?.has(code));
}

export function rememberRejectedDeliveryCode(orderId, code) {
  if (!orderId || !code) return;
  if (!rejectedCodesByOrder.has(orderId)) rejectedCodesByOrder.set(orderId, new Set());
  rejectedCodesByOrder.get(orderId).add(code);
}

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
    error.state = json.state;
    error.responseReceived = true;
    throw error;
  }
  return json;
}

export function DeliveryConfirmationProgress({
  phase, error, onClose, onCheckStatus, checking = false, uncertainState = null, onRetryEntry,
  finalization = null, onRetryFinalize
}) {
  if (phase === 'uncertain') {
    const statusMessage = uncertainState === 'verifying'
      ? 'O iFood ainda está processando esta verificação. Aguarde alguns segundos e verifique de novo.'
      : uncertainState === 'not_found'
        ? 'Nenhuma confirmação foi registrada para este pedido. Se o cliente confirmar o código, você pode digitá-lo novamente.'
        : uncertainState === 'uncertain'
          ? 'O resultado não pôde ser confirmado. Não reenvie o código; solicite revisão ao administrador.'
        : null;
    return (
      <>
        <p role="alert" className="mb-3 text-sm text-red-700">{error || UNCERTAIN_MESSAGE}</p>
        {statusMessage && <p role="status" className="mb-3 text-sm text-amber-700">{statusMessage}</p>}
        {onCheckStatus && (
          <button type="button" onClick={onCheckStatus} disabled={checking}
            className="w-full rounded-lg border border-blue-600 py-2 text-sm font-medium text-blue-700 disabled:opacity-60">
            {checking ? 'Verificando...' : 'Verificar situação'}
          </button>
        )}
        {uncertainState === 'not_found' && onRetryEntry && (
          <button type="button" onClick={onRetryEntry}
            className="mt-2 w-full rounded-lg border border-gray-300 py-2 text-sm font-medium text-gray-700">
            Digitar código novamente
          </button>
        )}
        <button type="button" onClick={onClose} className="mt-2 w-full rounded-lg border border-gray-300 py-2 text-sm font-medium text-gray-600">Sair sem confirmar</button>
      </>
    );
  }
  return (
    <>
      <p role="status" className="mb-4 rounded-lg bg-green-50 p-3 text-sm font-semibold text-green-700">
        Código confirmado. Entrega concluída com sucesso.
      </p>
      {finalization === 'running' && <p role="status" className="mb-3 text-xs text-gray-500">Registrando a entrega no sistema...</p>}
      {finalization === 'complete' && <p role="status" className="mb-3 text-xs text-green-700">Entrega registrada.</p>}
      {finalization === 'failed' && (
        <>
          <p role="alert" className="mb-2 text-xs text-amber-700">O iFood confirmou, mas o registro interno não terminou. O código não será reenviado.</p>
          {onRetryFinalize && (
            <button type="button" onClick={onRetryFinalize}
              className="mb-2 w-full rounded-lg border border-amber-500 py-2 text-sm font-medium text-amber-800">
              Concluir registro
            </button>
          )}
        </>
      )}
      <button type="button" onClick={onClose} className="w-full rounded-lg bg-green-600 py-2 text-sm font-semibold text-white hover:bg-green-700">Fechar</button>
    </>
  );
}

export default function ConfirmDeliveryModal({ order, hasStoredCode, storedCodeCredential, onClose, onConfirmed }) {
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [listening, setListening] = useState(false);
  const [phase, setPhase] = useState('entry');
  const [savedCredential, setSavedCredential] = useState(storedCodeCredential || null);
  const [needsCredentialRefresh, setNeedsCredentialRefresh] = useState(false);
  const [refreshingCredential, setRefreshingCredential] = useState(false);
  const [credentialMessage, setCredentialMessage] = useState('');
  const [checking, setChecking] = useState(false);
  const [uncertainState, setUncertainState] = useState(null);
  const [finalization, setFinalization] = useState(null);
  const notifiedRef = useRef(false);
  const completionRef = useRef(null);
  const credentialRef = useRef(storedCodeCredential || null);
  const refreshRequestRef = useRef(0);
  const mountedRef = useRef(true);
  const pollTimerRef = useRef(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (pollTimerRef.current && typeof window !== 'undefined' && typeof window.clearTimeout === 'function') {
        window.clearTimeout(pollTimerRef.current);
      }
    };
  }, []);

  function statusRequest() {
    return callApi('/api/ifood/verify-delivery', {
      method: 'POST',
      body: JSON.stringify({ orderId: order.id, action: 'status' })
    });
  }

  // Acompanha a finalização em segundo plano enquanto o modal está aberto, sem reenviar o código.
  function followFinalization(attempt = 0) {
    if (!mountedRef.current || typeof window === 'undefined' || typeof window.setTimeout !== 'function') return;
    pollTimerRef.current = window.setTimeout(async () => {
      try {
        const progress = await statusRequest();
        if (!mountedRef.current) return;
        if (progress.state === 'complete') return setFinalization('complete');
        if (progress.state === 'failed') return setFinalization('failed');
      } catch {
        if (!mountedRef.current) return;
      }
      if (attempt + 1 < FINALIZATION_POLL_LIMIT) followFinalization(attempt + 1);
    }, FINALIZATION_POLL_MS);
  }

  function requestFinalization(receipt) {
    if (mountedRef.current) setFinalization('running');
    return callApi('/api/ifood/verify-delivery', {
      method: 'POST',
      body: JSON.stringify({ orderId: order.id, action: 'finalize', receipt })
    }).then(result => {
      if (!mountedRef.current) return;
      if (result.state === 'complete') setFinalization('complete');
      else followFinalization();
    }).catch(finalizeError => {
      console.error('Não foi possível concluir o processamento após a confirmação do iFood', finalizeError);
      if (mountedRef.current) setFinalization('failed');
    });
  }

  function finish({ finalize = false, receipt = null } = {}) {
    completionRef.current = { finalize, receipt };
    setPhase('complete');
  }

  useEffect(() => {
    if (phase !== 'complete' || notifiedRef.current) return;
    notifiedRef.current = true;
    const { finalize, receipt } = completionRef.current;
    // Aguarda uma pintura do sucesso; fechar o modal não cancela os quadros.
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        try {
          onConfirmed();
        } catch (callbackError) {
          console.error('Não foi possível atualizar a tela após confirmar a entrega', callbackError);
        }
        if (!finalize) return;
        requestFinalization(receipt);
      });
    });
    // requestFinalization usa refs e o pedido atual; a notificação roda uma única vez.
  }, [phase, onConfirmed, order.id]);

  async function checkStatus() {
    setChecking(true);
    try {
      const progress = await statusRequest();
      if (!mountedRef.current) return;
      if (progress.state === 'complete') {
        setError('');
        finish({ finalize: false });
      } else if (['running', 'pending', 'failed'].includes(progress.state)) {
        setError('');
        finish({ finalize: true, receipt: null });
      } else {
        setUncertainState(progress.state);
      }
    } catch {
      if (mountedRef.current) setUncertainState('unavailable');
    } finally {
      if (mountedRef.current) setChecking(false);
    }
  }

  function retryEntry() {
    setPhase('entry');
    setUncertainState(null);
    setError('');
  }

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
    credentialRef.current = storedCodeCredential || null;
    setSavedCredential(storedCodeCredential || null);
    setNeedsCredentialRefresh(false);
  }, [storedCodeCredential]);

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
    if (!useStoredCode && isRejectedDeliveryCode(order.id, code)) {
      setError(INVALID_DELIVERY_CODE_MESSAGE);
      return;
    }
    setLoading(true);
    setError('');
    const credentialUsed = useStoredCode ? credentialRef.current : undefined;
    const codeUsed = useStoredCode ? null : code;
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

      if (result.valid === false) {
        rememberRejectedDeliveryCode(order.id, codeUsed);
        setError(INVALID_DELIVERY_CODE_MESSAGE);
        setLoading(false);
        return;
      }
      if (result.valid !== true) {
        setLoading(false);
        setError(UNCERTAIN_MESSAGE);
        setPhase('uncertain');
        await checkStatus();
        return;
      }

      setLoading(false);
      finish({ finalize: result.state !== 'complete', receipt: result.receipt || null });
    } catch (err) {
      setLoading(false);
      if (err.state === 'verifying') {
        setError(err.message);
        setUncertainState('verifying');
        setPhase('uncertain');
        return;
      }
      if (err.uncertain || !err.responseReceived) {
        setError(UNCERTAIN_MESSAGE);
        setPhase('uncertain');
        // Consulta a situação uma vez; o código nunca é reenviado automaticamente.
        await checkStatus();
        return;
      }
      if (useStoredCode && err.errorCode === 'STORED_CODE_CREDENTIAL_INVALID') {
        const refreshed = credentialRef.current && credentialRef.current !== credentialUsed;
        setNeedsCredentialRefresh(!refreshed);
        setCredentialMessage(refreshed
          ? 'O código salvo foi atualizado. Confirme novamente.'
          : 'O acesso ao código salvo expirou ou é inválido. Atualize para continuar.');
      } else {
        setError(err.message || 'Não foi possível confirmar a entrega. Tente novamente.');
      }
    }
  }

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="confirm-delivery-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-sm rounded-xl bg-white p-5 shadow-lg">
        <h2 id="confirm-delivery-title" className="mb-1 text-lg font-semibold">
          {phase === 'complete' ? 'Código confirmado' : 'Confirmar entrega'}
        </h2>
        <p className="mb-4 text-sm text-gray-500">Pedido de {order.customer_name}</p>

        {phase !== 'entry' ? (
          <DeliveryConfirmationProgress
            phase={phase}
            error={error}
            onClose={onClose}
            onCheckStatus={checkStatus}
            checking={checking}
            uncertainState={uncertainState}
            onRetryEntry={retryEntry}
            finalization={finalization}
            onRetryFinalize={() => requestFinalization(completionRef.current?.receipt || null)}
          />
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
