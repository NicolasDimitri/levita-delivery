// src/components/CountdownTimer.jsx
// Temporizador genérico — recebe um instante alvo e mostra quanto tempo falta,
// atualizando a cada segundo.
//
// size="sm" (padrão) -> usado nos cards compactos do admin.
// size="lg" -> usado na tela do entregador, onde o tempo é a informação
// mais importante e precisa de destaque visual maior.
import { useEffect, useState } from 'react';
import { formatClock, getPredictionTone } from '../lib/orderView';

export default function CountdownTimer({ target, start, label, size = 'sm' }) {
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  if (!target) return null;

  const targetMs = new Date(target).getTime();
  if (Number.isNaN(targetMs)) return null;

  const remainingMs = targetMs - now;
  const isLate = remainingMs <= 0;
  const tone = getPredictionTone(target, start, now);
  const text = isLate ? `Atrasado ${formatClock(-remainingMs)}` : formatClock(remainingMs);

  if (size === 'lg') {
    const colorClasses = tone === 'late'
      ? 'bg-red-50 border-red-200 text-red-700'
      : tone === 'warn'
        ? 'bg-amber-50 border-amber-200 text-amber-700'
        : 'bg-blue-50 border-blue-200 text-blue-700';

    return (
      <div className={`rounded-lg border px-3 py-3 ${colorClasses}`}>
        <p className="text-xs font-medium uppercase tracking-wide opacity-80">{label}</p>
        <p className="text-3xl font-bold tabular-nums leading-tight">
          {text}
        </p>
      </div>
    );
  }

  return (
    <p className={`text-sm font-semibold ${tone === 'late' ? 'text-red-600' : tone === 'warn' || label === 'Aceitar em' ? 'text-amber-700' : 'text-gray-500'}`}>
      {label}: {text}
    </p>
  );
}
