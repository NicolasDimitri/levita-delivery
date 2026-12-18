import { useCallback, useEffect, useRef, useState } from 'react';
import { hideIfoodWidget, initializeIfoodWidget } from '../lib/ifoodWidget';
import { useApi } from '../lib/useApi';
import NavigationIcon from './NavigationIcon';

const widgetId = (import.meta.env.VITE_IFOOD_WIDGET_ID || '').trim();

export default function IfoodChatWidget({ variant = 'default', autoShow = false }) {
  const { call } = useApi();
  const [visible, setVisible] = useState(false);
  const [loading, setLoading] = useState(Boolean(widgetId && autoShow));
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
    if (widgetId && autoShow) openWidget(() => active);
    return () => {
      active = false;
      mounted.current = false;
      hideIfoodWidget();
    };
  }, [autoShow, openWidget]);

  if (!widgetId) return variant === 'menu'
    ? <p className="py-3 text-sm text-slate-500">Chat iFood não configurado.</p>
    : null;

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
        aria-label={loading ? 'Abrindo chat iFood' : visible ? 'Ocultar chat iFood' : 'Abrir chat iFood'}
        className={variant === 'menu'
          ? 'flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50'
          : variant === 'navigation'
          ? 'flex w-full flex-col items-center justify-center gap-1 py-2 text-xs font-semibold text-[#68696e] disabled:opacity-50 lg:flex-row lg:justify-start lg:rounded-xl lg:px-4 lg:py-3 lg:text-sm lg:text-gray-300 lg:hover:bg-white/10'
          : 'rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-50'}>
        {variant === 'navigation' && <span className="lg:hidden"><NavigationIcon name="chat" /></span>}
        {variant === 'menu' && <NavigationIcon name="chat" />}
        {variant === 'navigation' ? (loading ? 'Abrindo...' : 'Chat iFood') : loading ? 'Abrindo chat...' : visible ? 'Ocultar chat iFood' : variant === 'menu' ? 'Mostrar chat iFood' : 'Chat iFood'}
      </button>
      {error && <p role="alert" className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  );
}
