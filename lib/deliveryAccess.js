export function canAccessDeliveries(profile) {
  return profile?.role === 'admin' || (profile?.role === 'driver' && profile.driver_approved === true);
}
