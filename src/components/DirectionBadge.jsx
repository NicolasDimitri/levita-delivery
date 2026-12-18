import { getDeliveryDirection } from '../../lib/deliveryDirection.js';
import { Badge } from '../lib/ui';

function formatDistance(distanceKm) {
  return `${distanceKm.toFixed(1).replace('.', ',')} km`;
}

function formatDuration(durationMinutes) {
  const totalMinutes = Math.round(durationMinutes);
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes ? `${hours}h ${minutes} min` : `${hours}h`;
}

export default function DirectionBadge({
  order,
  metrics,
  metricsStatus,
  showMissingDistance = false,
  horizontal = false
}) {
  const direction = getDeliveryDirection(order);
  const hasRouteMetrics = Number.isFinite(metrics?.distanceKm) && metrics.distanceKm >= 0 &&
    Number.isFinite(metrics?.durationMinutes) && metrics.durationMinutes >= 0;
  const distanceKm = hasRouteMetrics ? metrics.distanceKm : null;
  const durationMinutes = hasRouteMetrics ? metrics.durationMinutes : null;
  const distanceColor = distanceKm === null
    ? 'gray'
    : distanceKm <= 2
      ? 'green'
      : distanceKm <= 4
        ? 'yellow'
        : 'red';
  const missingDistanceLabel = metricsStatus === 'loading' ? 'Calculando distância' : 'Distância indisponível';
  const missingDurationLabel = metricsStatus === 'loading' ? 'Calculando tempo' : 'Tempo indisponível';

  return (
    <div className={`flex gap-2 ${horizontal ? 'flex-row flex-wrap items-center' : 'flex-col items-start'}`}>
      <Badge color={direction?.color || 'gray'}>
        {direction
          ? <>{direction.name} {direction.arrow && <span aria-hidden="true">{direction.arrow}</span>}</>
          : 'Direção indisponível'}
      </Badge>
      {distanceKm !== null && (
        <Badge color={distanceColor} title="Distância e tempo estimados para a mesma rota.">
          {formatDistance(distanceKm)}
        </Badge>
      )}
      {!hasRouteMetrics && showMissingDistance && <Badge color="gray">{missingDistanceLabel}</Badge>}
      {durationMinutes !== null && <Badge color="gray">{formatDuration(durationMinutes)}</Badge>}
      {!hasRouteMetrics && showMissingDistance && <Badge color="gray">{missingDurationLabel}</Badge>}
    </div>
  );
}
