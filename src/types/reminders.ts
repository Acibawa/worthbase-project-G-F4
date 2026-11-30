export const reminderTypes = {
  custom: '自定义',
  maturity: '到期',
  renewal: '续费',
  maintenance: '维护',
  sellWindow: '出售窗口',
} as const;

export type ReminderType = keyof typeof reminderTypes;
export type ReminderChoice = 'acknowledged' | 'deferred';

export interface ReminderInput {
  title: string;
  type: ReminderType;
  enabled: boolean;
  dueAt: number;
  leadTimeDays: number;
  quietFrom: string | null;
  quietTo: string | null;
}

export interface ReminderRule extends ReminderInput {
  id: string;
  nextTriggerAt: number | null;
  lastChoice: ReminderChoice | null;
  lastChoiceAt: number | null;
}
