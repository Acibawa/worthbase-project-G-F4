import { Linking, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import * as Notifications from 'expo-notifications';
import { generateId } from '@/db/client';
import { ReminderRepository } from '@/db/reminder-repository';
import { endOfQuietTime, initialTrigger, validateReminder } from '@/engine/reminder-timing';
import { planReminderSchedules, reminderNotificationId, reminderPrefix } from '@/engine/reminder-schedule';
import type { ReminderChoice, ReminderInput, ReminderRule } from '@/types/reminders';

export const reminderSupported = Platform.OS === 'android' || Platform.OS === 'ios';
const android = Platform.OS === 'android';
const channelId = 'worthbase-reminders';
const alarmAccess = android ? requireOptionalNativeModule<{
  canScheduleExactAlarms(): boolean;
  openSettings(): Promise<void>;
}>('WorthBaseReminderAlarm') : null;

export type ReminderAccess = 'ready' | 'notification' | 'exact' | 'unsupported';
export interface ReminderSnapshot {
  rules: ReminderRule[];
  access: ReminderAccess;
  registered: string[];
  waiting: number;
  failed: boolean;
}

let queue: Promise<unknown> = Promise.resolve();
let armAndroid = android;

function serial<T>(work: () => Promise<T>): Promise<T> {
  const result = queue.then(work);
  queue = result.catch(() => undefined);
  return result;
}

async function ensureChannel() {
  if (android) {
    await Notifications.setNotificationChannelAsync(channelId, {
      name: '本地提醒',
      importance: Notifications.AndroidImportance.HIGH,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    });
  }
}

async function readPermissions() {
  // Expo returns these fields at runtime. SDK 55's standalone notification
  // declarations cannot resolve the PermissionResponse type in the nested core package.
  return await Notifications.getPermissionsAsync() as Notifications.NotificationPermissionsStatus & {
    granted: boolean;
    canAskAgain: boolean;
  };
}

async function getAccess(): Promise<ReminderAccess> {
  if (!reminderSupported || (android && !alarmAccess)) return 'unsupported';
  const permissions = await readPermissions();
  if (!permissions.granted && permissions.ios?.status !== Notifications.IosAuthorizationStatus.PROVISIONAL &&
      permissions.ios?.status !== Notifications.IosAuthorizationStatus.EPHEMERAL) return 'notification';
  if (android && (await Notifications.getNotificationChannelAsync(channelId))?.importance ===
      Notifications.AndroidImportance.NONE) return 'notification';
  return alarmAccess && !alarmAccess.canScheduleExactAlarms() ? 'exact' : 'ready';
}

async function reconcile(): Promise<ReminderSnapshot> {
  const rules = await ReminderRepository.list();
  const snapshot: ReminderSnapshot = { rules, access: 'unsupported', registered: [], waiting: 0, failed: false };
  if (!reminderSupported || (android && !alarmAccess)) return snapshot;
  try {
    await ensureChannel();
    snapshot.access = await getAccess();
    const pending = (await Notifications.getAllScheduledNotificationsAsync()).map(item => item.identifier);
    const otherCount = pending.filter(id => !id.startsWith(reminderPrefix)).length;
    // Reserve slots for non-F4 requests on platforms with pending-notification limits.
    const limit = android ? 400 : 60;
    const capacity = snapshot.access === 'ready' ? Math.max(0, limit - otherCount) : 0;
    const plan = planReminderSchedules(rules, pending, Date.now(), capacity, armAndroid);
    if (snapshot.access !== 'ready') armAndroid = android;
    snapshot.waiting = snapshot.access === 'ready' ? plan.waiting : 0;

    for (const id of plan.cancel) await Notifications.cancelScheduledNotificationAsync(id);
    const registering = new Set(plan.register.map(item => item.identifier));
    for (const item of plan.selected) {
      try {
        if (registering.has(item.identifier)) {
          if (item.fireAt <= Date.now()) continue;
          await Notifications.scheduleNotificationAsync({
            identifier: item.identifier,
            content: { title: '家底 · 本地提醒', body: '有一条提醒待处理。打开家底查看。' },
            trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE,
              date: item.fireAt, ...(android ? { channelId } : {}) },
          });
        }
        snapshot.registered.push(item.id);
      } catch {
        snapshot.failed = true;
      }
    }
    if (snapshot.access === 'ready' && !snapshot.failed) armAndroid = false;
  } catch {
    snapshot.failed = true;
  }
  return snapshot;
}

async function dismiss(rule: ReminderRule | undefined) {
  if (!reminderSupported || !rule || rule.nextTriggerAt === null) return;
  try {
    await Notifications.dismissNotificationAsync(reminderNotificationId(rule.id, rule.nextTriggerAt));
  } catch {
    // The notification may already have been dismissed by opening it.
  }
}

export const ReminderService = {
  refresh: () => serial(reconcile),

  requestAccess: () => serial(async () => {
    await ensureChannel();
    const access = await getAccess();
    if (access === 'notification') {
      const { canAskAgain, granted } = await readPermissions();
      if (!granted && canAskAgain) await Notifications.requestPermissionsAsync();
      else await Linking.openSettings();
    } else if (access === 'exact') {
      await alarmAccess?.openSettings();
    }
    return reconcile();
  }),

  save: (input: ReminderInput, id?: string) => serial(async () => {
    validateReminder(input);
    const previous = id ? (await ReminderRepository.list()).find(rule => rule.id === id) : undefined;
    if (id && !previous) throw new Error('提醒已删除。');
    const now = Date.now();
    const timingChanged = !previous || input.dueAt !== previous.dueAt ||
      input.type !== previous.type || input.leadTimeDays !== previous.leadTimeDays ||
      input.quietFrom !== previous.quietFrom || input.quietTo !== previous.quietTo;
    if (timingChanged && input.dueAt <= now) throw new Error('到期时间必须晚于当前时间。');

    let nextTriggerAt = previous?.nextTriggerAt ?? null;
    if (timingChanged || (input.enabled && !previous?.enabled && previous?.lastChoice !== 'acknowledged')) {
      nextTriggerAt = input.dueAt > now ? initialTrigger(input, now) : null;
    }
    if (!input.enabled) nextTriggerAt = null;
    await ReminderRepository.save({
      ...input, title: input.title.trim(), id: id ?? generateId(), nextTriggerAt,
      lastChoice: timingChanged ? null : previous?.lastChoice ?? null,
      lastChoiceAt: timingChanged ? null : previous?.lastChoiceAt ?? null,
    });
    const snapshot = await reconcile();
    if (previous?.nextTriggerAt !== nextTriggerAt) await dismiss(previous);
    return snapshot;
  }),

  remove: (id: string) => serial(async () => {
    const rule = (await ReminderRepository.list()).find(item => item.id === id);
    await ReminderRepository.remove(id);
    const snapshot = await reconcile();
    await dismiss(rule);
    return snapshot;
  }),

  respond: (id: string, expectedTrigger: number, choice: ReminderChoice) => serial(async () => {
    const rule = (await ReminderRepository.list()).find(item => item.id === id);
    const now = Date.now();
    if (!rule?.enabled || rule.nextTriggerAt !== expectedTrigger || expectedTrigger > now) {
      throw new Error('提醒状态已更新，请刷新后再试。');
    }
    const next = choice === 'deferred' ? endOfQuietTime(now + 60 * 60 * 1000, rule) : null;
    await ReminderRepository.recordChoice(rule, choice, now, next);
    const snapshot = await reconcile();
    await dismiss(rule);
    return snapshot;
  }),
};
