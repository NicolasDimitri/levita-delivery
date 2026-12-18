const DAY_MS = 24 * 60 * 60 * 1000;

function isoDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function isoUtcDate(date) {
  return date.toISOString().slice(0, 10);
}

export function payableWeekFor(date) {
  const selected = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(selected.getTime())) throw new Error('Data inválida');
  const daysSinceWednesday = (selected.getUTCDay() - 3 + 7) % 7;
  const start = new Date(selected.getTime() - daysSinceWednesday * DAY_MS);
  const end = new Date(start.getTime() + 6 * DAY_MS);
  return { start: isoUtcDate(start), end: isoUtcDate(end) };
}

export function cardsDueInWeek(cards, week) {
  return cards
    .filter(card => {
      if (!card.due?.dueDate || card.owed <= 0.005) return false;
      const dueDate = isoDate(card.due.dueDate);
      return dueDate >= week.start && dueDate <= week.end;
    })
    .sort((a, b) => isoDate(a.due.dueDate).localeCompare(isoDate(b.due.dueDate)));
}
