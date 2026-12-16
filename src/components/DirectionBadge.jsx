import { getDeliveryDirection } from '../../lib/deliveryDirection.js';
import { getStoreToOrderDistance } from '../../lib/deliveryDistance.js';
import { Badge } from '../lib/ui';

function formatDistance(distanceKm) {
  return `${distanceKm.toFixed(1).replace('.', ',')} km`;
}

export default function DirectionBadge({ order, currentDistanceKm, showMissingDistance = false, horizontal = false }) {
  const direction = getDeliveryDirection(order);
  const approximateDistance = getStoreToOrderDistance(order);
  const hasCurrentDistance = Number.isFinite(currentDistanceKm);
  const distanceKm = hasCurrentDistance ? currentDistanceKm : approximateDistance?.distanceKm;
  const distanceColor = distanceKm === undefined
    ? 'gray'
    : distanceKm <= 2
      ? 'green'
      : distanceKm <= 4
        ? 'yellow'
        : 'red';
  const distanceTitle = hasCurrentDistance
    ? 'Distância de rota recalculada a partir da última entrega concluída ou da loja.'
    : 'Estimativa em linha reta desde a loja, usando coordenadas originais do iFood. Use Recalcular para atualizar pela rota.';

  return (
    <div className={`flex items-start gap-2 ${horizontal ? 'flex-row flex-wrap' : 'flex-col'}`}>
      <Badge color={direction?.color || 'gray'}>
        {direction
          ? <>Direção: {direction.name} {direction.arrow && <span aria-hidden="true">{direction.arrow}</span>}</>
          : 'Direção indisponível'}
      </Badge>
      {distanceKm !== undefined && (
        <span title={distanceTitle}>
          <Badge color={distanceColor}>
            {hasCurrentDistance ? 'Distância' : 'Distância aprox.'}: {formatDistance(distanceKm)}
          </Badge>
        </span>
      )}
      {distanceKm === undefined && showMissingDistance && <Badge color="gray">Distância indisponível</Badge>}
    </div>
  );
}
