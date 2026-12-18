import { getDeliveryDirection } from '../../lib/deliveryDirection.js';
import { getStoreToOrderDistance } from '../../lib/deliveryDistance.js';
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
  currentDistanceKm,
  metrics,
  showMissingDistance = false,
  horizontal = false
}) {
  const direction = getDeliveryDirection(order);
  const approximateDistance = getStoreToOrderDistance(order);
  const hasCurrentDistance = Number.isFinite(currentDistanceKm);
  const distanceKm = hasCurrentDistance
    ? currentDistanceKm
    : Number.isFinite(metrics?.distanceKm)
      ? metrics.distanceKm
      : approximateDistance?.distanceKm;
  const durationMinutes = Number.isFinite(metrics?.durationMinutes) ? metrics.durationMinutes : null;
  const distanceColor = distanceKm === undefined
    ? 'gray'
    : distanceKm <= 2
      ? 'green'
      : distanceKm <= 4
        ? 'yellow'
        : 'red';
  const distanceTitle = hasCurrentDistance
    ? 'Distância de rota recalculada a partir da última entrega concluída ou da loja.'
    : Number.isFinite(metrics?.distanceKm)
      ? 'Distância aproximada de rota desde a loja.'
      : 'Estimativa em linha reta desde a loja; a rota ainda não foi calculada.';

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
      {distanceKm === undefined && showMissingDistance && <Badge color="gray">Distância indisponível</Badge>}
      {durationMinutes !== null && <Badge color="gray">{formatDuration(durationMinutes)}</Badge>}
      {durationMinutes === null && showMissingDistance && <Badge color="gray">Tempo indisponível</Badge>}
    </div>
  );
}
