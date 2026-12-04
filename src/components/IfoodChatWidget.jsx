import { useCallback, useEffect, useRef, useState } from 'react';
import { hideIfoodWidget, initializeIfoodWidget } from '../lib/ifoodWidget';
import { useApi } from '../lib/useApi';

const widgetId = (import.meta.env.VITE_IFOOD_WIDGET_ID || '').trim();

export default function IfoodChatWidget() {
  const { call } = useApi();
  const [visible, setVisible] = useState(false);
  const [loading, setLoading] = useState(Boolean(widgetId));
  const [error, setError] = useState('');
  const mounted = useRef(false);

  const openWidget = useCallback(async (isActive) => {
    setLoading(true);
    setError('');
    try {
      const { merchantIds } = await call('/api/ifood/store-hours-status?widget=1', { method: 'GET' });
      if (!isActive()) return;
      const widget = await initializeIfoodWidget(widgetId, merchantIds);
      if (isActive()) {
        widget.show();
        setVisible(true);
      }
    } catch (err) {
      console.error('Não foi possível iniciar o widget do iFood', err);
      if (isActive()) setError(err.message || 'Não foi possível abrir o chat do iFood.');
    } finally {
      if (isActive()) setLoading(false);
    }
  }, [call]);

  useEffect(() => {
    let active = true;
    mounted.current = true;
    if (widgetId) openWidget(() => active);
    return () => {
      active = false;
      mounted.current = false;
      hideIfoodWidget();
    };
  }, [openWidget]);

  if (!widgetId) return null;

  async function toggleWidget() {
    if (visible) {
      hideIfoodWidget();
      setVisible(false);
      return;
    }
    await openWidget(() => mounted.current);
  }

  return (
    <div>
      <button type="button" onClick={toggleWidget} disabled={loading} aria-pressed={visible}
        className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-50">
        {loading ? 'Abrindo chat...' : visible ? 'Ocultar chat iFood' : 'Chat iFood'}
      </button>
      {error && <p role="alert" className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  );
}
