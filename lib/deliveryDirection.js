const STORE_LATITUDE = -7.224483;
const STORE_LONGITUDE = -35.868339;
const DIRECTIONS = [
  { name: 'Norte', color: 'blue', arrow: '↑' },
  { name: 'Nordeste', color: 'teal', arrow: '↗' },
  { name: 'Leste', color: 'green', arrow: '→' },
  { name: 'Sudeste', color: 'yellow', arrow: '↘' },
  { name: 'Sul', color: 'orange', arrow: '↓' },
  { name: 'Sudoeste', color: 'red', arrow: '↙' },
  { name: 'Oeste', color: 'purple', arrow: '←' },
  { name: 'Noroeste', color: 'pink', arrow: '↖' }
];

function coordinate(value, limit) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const result = Number(value);
  return Number.isFinite(result) && Math.abs(result) <= limit ? result : null;
}

export function getDeliveryDirection(order) {
  const latitude = coordinate(order?.latitude, 90);
  const longitude = coordinate(order?.longitude, 180);
  if (latitude === null || longitude === null) return null;
  if (latitude === STORE_LATITUDE && longitude === STORE_LONGITUDE) {
    return { name: 'Na loja', color: 'gray', arrow: '' };
  }
  const radians = Math.PI / 180;
  const lat1 = STORE_LATITUDE * radians;
  const lat2 = latitude * radians;
  const deltaLongitude = (longitude - STORE_LONGITUDE) * radians;
  const y = Math.sin(deltaLongitude) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLongitude);
  const bearing = (Math.atan2(y, x) / radians + 360) % 360;
  return DIRECTIONS[Math.floor((bearing + 22.5) / 45) % 8];
}
