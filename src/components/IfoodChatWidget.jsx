import { useCallback, useEffect, useRef, useState } from 'react';
import { hideIfoodWidget, initializeIfoodWidget } from '../lib/ifoodWidget';
import { useApi } from '../lib/useApi';
import { useFloatingDrag } from '../lib/useFloatingDrag';
import NavigationIcon from './NavigationIcon';

const widgetId = (import.meta.env.VITE_IFOOD_WIDGET_ID || '').trim();

function FloatingChatButton({ visible, loading, error, onClick }) {
  const { position, pointerHandlers, consumeClick } = useFloatingDrag({ initialSide: 'left' });
  const errorWidth = Math.min(224, window.innerWidth - 24);
  const errorOffset = Math.max(12 - position.x, Math.min(0, window.innerWidth - 12 - position.x - errorWidth));
  return (
    <div className="fixed z-40" style={{ left: position.x, top: position.y }}>
      {error && (
        <p role="alert" className="absolute rounded-xl border border-red-200 bg-white p-3 text-xs text-red-700 shadow-lg"
          style={{ [position.y < 120 ? 'top' : 'bottom']: 64, left: errorOffset, width: errorWidth }}>
          {error}
        </p>
      )}
      <button type="button" aria-disabled={loading} aria-pressed={visible}
        aria-label={loading ? 'Abrindo chat iFood' : visible ? 'Ocultar chat iFood' : 'Abrir chat iFood'}
        title={loading ? 'Abrindo chat iFood' : visible ? 'Ocultar chat iFood' : 'Abrir chat iFood'}
        {...pointerHandlers} onClick={() => { if (!consumeClick() && !loading) onClick(); }}
        className={`relative flex h-14 w-14 touch-none items-center justify-center rounded-full border border-slate-200 bg-white text-sm font-extrabold tracking-tight text-brand-600 shadow-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600 ${loading ? 'opacity-70' : ''}`}>
        iFood
        <span aria-hidden="true" className={`absolute bottom-1 right-1 h-3 w-3 rounded-full border-2 border-white ${visible ? 'bg-green-500' : 'bg-gray-400'}`} />
      </button>
    </div>
  );
}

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

  if (!widgetId) return null;

  async function toggleWidget() {
    if (visible) {
      hideIfoodWidget();
      setVisible(false);
      return;
    }
    await openWidget(() => mounted.current);
  }

  if (variant === 'floating') {
    return <FloatingChatButton visible={visible} loading={loading} error={error} onClick={toggleWidget} />;
  }

  return (
    <div>
      <button type="button" onClick={toggleWidget} disabled={loading} aria-pressed={visible}
        aria-label={loading ? 'Abrindo chat iFood' : visible ? 'Ocultar chat iFood' : 'Abrir chat iFood'}
        className={variant === 'navigation'
          ? 'flex w-full flex-col items-center justify-center gap-1 py-2 text-xs font-semibold text-[#68696e] disabled:opacity-50 lg:flex-row lg:justify-start lg:rounded-xl lg:px-4 lg:py-3 lg:text-sm lg:text-gray-300 lg:hover:bg-white/10'
          : 'rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-50'}>
        {variant === 'navigation' && <span className="lg:hidden"><NavigationIcon name="chat" /></span>}
        {variant === 'navigation' ? (loading ? 'Abrindo...' : 'Chat iFood') : loading ? 'Abrindo chat...' : visible ? 'Ocultar chat iFood' : 'Chat iFood'}
      </button>
      {error && <p role="alert" className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  );
}
