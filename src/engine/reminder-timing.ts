import { reminderTypes, type ReminderInput } from '@/types/reminders';

const clock = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function validateReminder(input: ReminderInput) {
  if (!input.title.trim() || input.title.trim().length > 80) {
    throw new Error('请输入 1–80 个字符的提醒名称。');
  }
  if (!Object.hasOwn(reminderTypes, input.type) || !Number.isFinite(new Date(input.dueAt).getTime())) {
    throw new Error('请选择提醒类型并输入有效的到期时间。');
  }
  if (!Number.isInteger(input.leadTimeDays) || input.leadTimeDays < 0 || input.leadTimeDays > 365) {
    throw new Error('提前天数必须为 0–365 的整数。');
  }
  if (input.quietFrom === null && input.quietTo === null) return;
  if (!input.quietFrom || !input.quietTo || !clock.test(input.quietFrom) ||
      !clock.test(input.quietTo) || input.quietFrom === input.quietTo) {
    throw new Error('请填写不同的免打扰起止时间（HH:mm），或将两个时间都留空。');
  }
}

export function endOfQuietTime(time: number, rule: Pick<ReminderInput, 'quietFrom' | 'quietTo'>): number {
  if (!rule.quietFrom || !rule.quietTo) return time;
  const date = new Date(time);
  const localTime = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  const overnight = rule.quietFrom > rule.quietTo;
  const inside = overnight
    ? localTime >= rule.quietFrom || localTime < rule.quietTo
    : localTime >= rule.quietFrom && localTime < rule.quietTo;
  if (!inside) return time;

  if (overnight && localTime >= rule.quietFrom) date.setDate(date.getDate() + 1);
  const [hours, minutes] = rule.quietTo.split(':').map(Number);
  date.setHours(hours, minutes, 0, 0);
  return date.getTime();
}

export function initialTrigger(rule: ReminderInput, now: number): number | null {
  if (!rule.enabled) return null;
  const trigger = new Date(rule.dueAt);
  trigger.setDate(trigger.getDate() - rule.leadTimeDays);
  // An elapsed lead window still allows a reminder for a future due item.
  return endOfQuietTime(Math.max(trigger.getTime(), now + 5000), rule);
}

export function parseLocalDueTime(value: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2}) ([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return NaN;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const date = new Date(year, month - 1, day, hour, minute);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day ||
      date.getHours() !== hour || date.getMinutes() !== minute) return NaN;
  return date.getTime();
}

export function formatLocalDueTime(time: number): string {
  const date = new Date(time);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
