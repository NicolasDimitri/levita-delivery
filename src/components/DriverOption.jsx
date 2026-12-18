export default function DriverOption({ driver, onSelect, disabled, selected, busyLabel }) {
  return (
    <button
      type="button"
      onClick={() => onSelect(driver.id)}
      disabled={disabled}
      aria-pressed={selected === undefined ? undefined : selected}
      className={`flex w-full items-center justify-between rounded-xl border px-4 py-3 text-left hover:border-brand-300 hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-60 ${selected ? 'border-brand-500 bg-brand-50' : 'border-gray-200'}`}
    >
      <span>
        <span className="block text-sm font-medium text-gray-800">{driver.name}</span>
        {driver.phone && <span className="mt-0.5 block text-xs text-gray-500">{driver.phone}</span>}
      </span>
      {busyLabel && <span className="text-xs text-gray-500">{busyLabel}</span>}
    </button>
  );
}
