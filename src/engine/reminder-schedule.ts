import type { ReminderRule } from '@/types/reminders';

export const reminderPrefix = 'worthbase-f4:';

export function reminderNotificationId(id: string, fireAt: number) {
  return `${reminderPrefix}${id}:${fireAt}`;
}

export function planReminderSchedules(
  rules: ReminderRule[],
  pending: string[],
  now: number,
  capacity: number,
  rearm = false,
) {
  const eligible = rules.flatMap(rule => {
    const fireAt = rule.nextTriggerAt;
    if (!rule.enabled || fireAt === null || fireAt <= now) return [];
    return [{ id: rule.id, fireAt, identifier: reminderNotificationId(rule.id, fireAt) }];
  }).sort((a, b) => a.fireAt - b.fireAt || a.id.localeCompare(b.id));

  const selected = eligible.slice(0, capacity);
  const desired = new Set(selected.map(item => item.identifier));
  const existing = new Set(pending);
  return {
    selected,
    waiting: Math.max(0, eligible.length - selected.length),
    cancel: pending.filter(id => id.startsWith(reminderPrefix) && !desired.has(id)),
    register: selected.filter(item => rearm || !existing.has(item.identifier)),
  };
}
