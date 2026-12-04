// src/components/StoreStatusToggle.jsx
import { useEffect, useState } from 'react';
import { supabase } from '../supabaseClient';

const STATUS_POLL_INTERVAL_MS = 1500;
const STATUS_POLL_TIMEOUT_MS = 30_000;

async function callApi(path, options = {}) {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  const method = options.method || 'POST';
  const requestPath = method === 'GET'
    ? `${path}${path.includes('?') ? '&' : '?'}_ts=${Date.now()}`
    : path;

  const res = await fetch(requestPath, {
    ...options,
    cache: method === 'GET' ? 'no-store' : options.cache,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...options.headers }
  });

  const json = await res.json();
  if (!res.ok) throw new Error(json.error || 'Erro na requisição');
  return json;
}

async function waitForStoreStatus(expectedOpen) {
  const deadline = Date.now() + STATUS_POLL_TIMEOUT_MS;
  let lastError = null;

  while (Date.now() < deadline) {
    try {
      const result = await callApi('/api/ifood/store-hours-status', { method: 'GET' });
      if (result.allOpen === null) {
        throw new Error('Não foi possível consultar o status de todas as lojas no iFood.');
      }
      if (result.allOpen === expectedOpen) {
        return result.allOpen;
      }
    } catch (err) {
      lastError = err;
    }

    await new Promise((resolve) => setTimeout(resolve, STATUS_POLL_INTERVAL_MS));
  }

  if (lastError) throw lastError;
  throw new Error(
    `O iFood ainda não confirmou a loja como ${expectedOpen ? 'aberta' : 'fechada'}. Tente atualizar novamente.`
  );
}

export default function StoreStatusToggle({ onStatusChange }) {
  const [open, setOpen] = useState(null); // null = ainda não sabemos
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function loadStatus() {
    try {
      const result = await callApi('/api/ifood/store-hours-status', { method: 'GET' });
      setOpen(result.allOpen);
      setError(
        result.allOpen === null
          ? 'Não foi possível consultar o status de todas as lojas no iFood.'
          : ''
      );
    } catch (err) {
      setOpen(null);
      setError(err.message);
    }
  }

  useEffect(() => {
    loadStatus();
  }, []);

  useEffect(() => {
    onStatusChange?.(open);
  }, [open, onStatusChange]);

  async function handleToggle() {
    setLoading(true);
    setError('');
    const action = open ? 'close' : 'open';
    try {
      await callApi('/api/ifood/toggle-store-hours', { method: 'POST', body: JSON.stringify({ action }) });
      const confirmedOpen = await waitForStoreStatus(action === 'open');
      setOpen(confirmedOpen);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-2 rounded-xl bg-white sm:border sm:border-slate-200 sm:p-1">
      <span className={`hidden px-2 text-sm font-semibold sm:inline ${open === null ? 'text-slate-500' : open ? 'text-green-700' : 'text-red-700'}`}>
        {open === null ? 'Status indisponível' : open ? 'Loja aberta' : 'Loja fechada'}
      </span>
      <button
        onClick={handleToggle}
        disabled={loading || open === null}
        className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-800 transition hover:bg-slate-50 disabled:opacity-60"
      >
        {loading ? 'Atualizando...' : open === null ? 'Status indisponível' : open ? 'Pausar' : 'Abrir loja'}
      </button>
      </div>
      {error && <p className="max-w-[220px] text-right text-xs text-red-600">{error}</p>}
    </div>
  );
}
