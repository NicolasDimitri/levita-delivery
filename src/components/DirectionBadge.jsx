import { getDeliveryDirection } from '../../lib/deliveryDirection.js';
import { Badge } from '../lib/ui';

function formatDistance(distanceKm) {
  return `${distanceKm.toFixed(1).replace('.', ',')} km`;
}

function formatDuration(durationMinutes) {
  const minutes = Math.max(1, Math.round(durationMinutes));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  return remaining ? `${hours} h ${remaining} min` : `${hours} h`;
}

export default function DirectionBadge({ order, currentDistanceKm, metrics, showMissingDistance = false, horizontal = false }) {
  const direction = getDeliveryDirection(order);
  const hasCurrentDistance = Number.isFinite(currentDistanceKm);
  const distanceKm = hasCurrentDistance
    ? currentDistanceKm
    : Number.isFinite(metrics?.distanceKm)
      ? metrics.distanceKm
      : undefined;
  const durationMinutes = Number.isFinite(metrics?.durationMinutes)
    ? metrics.durationMinutes
    : undefined;
  const distanceColor = distanceKm === undefined
    ? 'gray'
    : distanceKm <= 2
      ? 'green'
      : distanceKm <= 4
        ? 'yellow'
        : 'red';
  const distanceTitle = hasCurrentDistance
    ? 'Distância de rota recalculada a partir da última entrega concluída ou da loja.'
    : 'Distância aproximada da rota padrão desde a loja.';

  return (
    <div className={`flex items-start gap-2 ${horizontal ? 'flex-row flex-wrap' : 'flex-col'}`}>
      <Badge color={direction?.color || 'gray'}>
        {direction
          ? <>{direction.name} {direction.arrow && <span aria-hidden="true">{direction.arrow}</span>}</>
          : 'Direção indisponível'}
      </Badge>
      {distanceKm !== undefined && (
        <span title={distanceTitle}>
          <Badge color={distanceColor}>
            {formatDistance(distanceKm)}
          </Badge>
        </span>
      )}
      {durationMinutes !== undefined && (
        <span title="Tempo estimado da rota mais curta desde a loja ou da última entrega concluída.">
          <Badge color="blue">{formatDuration(durationMinutes)}</Badge>
        </span>
      )}
      {distanceKm === undefined && showMissingDistance && <Badge color="gray">Distância indisponível</Badge>}
    </div>
  );
}
