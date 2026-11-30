import { getDatabase } from './client';
import type { ReminderChoice, ReminderRule } from '@/types/reminders';

export const ReminderRepository = {
  async list(): Promise<ReminderRule[]> {
    const rows = await getDatabase().getAllAsync<Omit<ReminderRule, 'enabled'> & { enabled: number }>(
      'SELECT * FROM reminder_rules ORDER BY nextTriggerAt IS NULL, nextTriggerAt, id',
    );
    return rows.map(row => ({ ...row, enabled: row.enabled === 1 }));
  },

  async save(rule: ReminderRule): Promise<void> {
    await getDatabase().runAsync(
      `INSERT INTO reminder_rules
        (id, title, type, enabled, dueAt, leadTimeDays, quietFrom, quietTo,
         nextTriggerAt, lastChoice, lastChoiceAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title, type = excluded.type, enabled = excluded.enabled,
         dueAt = excluded.dueAt, leadTimeDays = excluded.leadTimeDays,
         quietFrom = excluded.quietFrom, quietTo = excluded.quietTo,
         nextTriggerAt = excluded.nextTriggerAt,
         lastChoice = excluded.lastChoice, lastChoiceAt = excluded.lastChoiceAt`,
      rule.id, rule.title, rule.type, Number(rule.enabled), rule.dueAt, rule.leadTimeDays,
      rule.quietFrom, rule.quietTo, rule.nextTriggerAt, rule.lastChoice, rule.lastChoiceAt,
    );
  },

  async recordChoice(rule: ReminderRule, choice: ReminderChoice, time: number, next: number | null) {
    // One SQLite statement commits both the user action and the next intended trigger.
    await getDatabase().runAsync(
      'UPDATE reminder_rules SET lastChoice = ?, lastChoiceAt = ?, nextTriggerAt = ? WHERE id = ?',
      choice, time, next, rule.id,
    );
  },

  async remove(id: string) {
    await getDatabase().runAsync('DELETE FROM reminder_rules WHERE id = ?', id);
  },
};
