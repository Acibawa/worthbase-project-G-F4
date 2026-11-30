import { initialTrigger, parseLocalDueTime, endOfQuietTime, validateReminder } from '@/engine/reminder-timing';
import { planReminderSchedules, reminderNotificationId } from '@/engine/reminder-schedule';
import { ReminderService } from '@/services/reminder-service';
import { ReminderRepository } from '@/db/reminder-repository';
import * as Notifications from 'expo-notifications';
import type { ReminderInput, ReminderRule } from '@/types/reminders';
import { initMockDatabase, resetMockDatabase } from './helpers/mock-database';

let mockDb: Awaited<ReturnType<typeof initMockDatabase>>;
let mockExact = true;
let mockNotificationGranted = true;
let mockNative: Set<string>;
let mockSequence = 0;

jest.mock('@/db/client', () => ({
  getDatabase: () => mockDb,
  generateId: () => `test-${++mockSequence}`,
}));
jest.mock('react-native', () => ({ Platform: { OS: 'android' }, Linking: { openSettings: jest.fn() } }));
jest.mock('expo', () => ({
  requireOptionalNativeModule: () => ({ canScheduleExactAlarms: () => mockExact, openSettings: jest.fn() }),
}));
jest.mock('expo-notifications', () => ({
  AndroidImportance: { NONE: 0, HIGH: 4 },
  AndroidNotificationVisibility: { PRIVATE: 0 },
  IosAuthorizationStatus: { PROVISIONAL: 3, EPHEMERAL: 4 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
  setNotificationChannelAsync: jest.fn(),
  getNotificationChannelAsync: jest.fn(),
  getPermissionsAsync: jest.fn(async () => ({ granted: mockNotificationGranted, canAskAgain: false })),
  getAllScheduledNotificationsAsync: jest.fn(async () => [...mockNative].map(identifier => ({ identifier }))),
  scheduleNotificationAsync: jest.fn(async ({ identifier }: { identifier: string }) => {
    mockNative.add(identifier);
    return identifier;
  }),
  cancelScheduledNotificationAsync: jest.fn(async (identifier: string) => { mockNative.delete(identifier); }),
  dismissNotificationAsync: jest.fn(),
}));

const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute).getTime();
const input: ReminderInput = {
  title: '定期到期', enabled: true, type: 'maturity', dueAt: at(26, 23),
  leadTimeDays: 1, quietFrom: '22:00', quietTo: '07:00',
};

test('subtracts local calendar days and moves a cross-midnight trigger to the end of quiet time', () => {
  expect(initialTrigger(input, at(24, 12))).toBe(at(26, 7));
  expect(endOfQuietTime(at(26, 4), input)).toBe(at(26, 7));
  expect(endOfQuietTime(at(26, 7), input)).toBe(at(26, 7));
  expect(initialTrigger({ ...input, enabled: false }, at(24, 12))).toBeNull();
});

test('validates local dates, integer lead times and paired quiet hours', () => {
  expect(parseLocalDueTime('2026-11-26 23:00')).toBe(input.dueAt);
  expect(parseLocalDueTime('2026-02-30 12:00')).toBeNaN();
  expect(() => validateReminder({ ...input, quietTo: null })).toThrow();
  expect(() => validateReminder({ ...input, leadTimeDays: 1.5 })).toThrow();
});

test('prioritizes earliest eligible requests, avoids duplicates and preserves unrelated notifications', () => {
  const rule = (id: string, fire: number, enabled = true): ReminderRule => ({
    ...input, id, enabled, nextTriggerAt: fire, lastChoice: null, lastChoiceAt: null,
  });
  const earliest = reminderNotificationId('first', 20);
  const obsolete = reminderNotificationId('deleted', 15);
  const plan = planReminderSchedules(
    [rule('later', 30), rule('disabled', 12, false), rule('first', 20), rule('expired', 8)],
    [earliest, obsolete, 'unrelated'],
    10, 1,
  );
  expect(plan.selected.map(item => item.id)).toEqual(['first']);
  expect(plan.waiting).toBe(1);
  expect(plan.cancel).toEqual([obsolete]);
  expect(plan.register).toEqual([]);
});

describe('SQLite and OS scheduling adapter', () => {
  beforeEach(async () => {
    mockDb = await initMockDatabase();
    mockNative = new Set(['unrelated']);
    mockExact = mockNotificationGranted = true;
    jest.clearAllMocks();
    jest.spyOn(Date, 'now').mockReturnValue(at(24, 12));
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await resetMockDatabase();
  });

  test('saves while denied, registers on grant, and cancels when disabled or deleted', async () => {
    mockNotificationGranted = false;
    let state = await ReminderService.save(input);
    expect(state.access).toBe('notification');
    expect(state.registered).toEqual([]);
    expect(state.rules[0].nextTriggerAt).toBe(at(26, 7));
    mockNotificationGranted = true;
    mockExact = false;
    expect((await ReminderService.refresh()).access).toBe('exact');
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    mockExact = true;
    state = await ReminderService.refresh();
    const item = state.rules[0];
    const identifier = reminderNotificationId(item.id, at(26, 7));
    expect(state.registered).toEqual([item.id]);
    expect(mockNative.has(identifier)).toBe(true);
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith(expect.objectContaining({
      trigger: { type: 'date', date: at(26, 7), channelId: 'worthbase-reminders' },
    }));
    await ReminderService.refresh();
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    await ReminderService.save({ ...item, enabled: false }, item.id);
    expect((await ReminderRepository.list())[0]).toMatchObject({ enabled: false, nextTriggerAt: null });
    expect(mockNative).toEqual(new Set(['unrelated']));
    await ReminderService.save({ ...item, enabled: true }, item.id);
    await ReminderService.remove(item.id);
    expect(await ReminderRepository.list()).toEqual([]);
    expect(mockNative).toEqual(new Set(['unrelated']));
  });

  test('replaces an edited schedule and rebuilds a future registration missing from the OS', async () => {
    const { rules: [item] } = await ReminderService.save(input);
    const original = item.nextTriggerAt!;
    const updated = await ReminderService.save({ ...item, dueAt: at(28, 10) }, item.id);
    const next = updated.rules[0].nextTriggerAt!;
    const identifier = reminderNotificationId(item.id, next);
    expect(next).toBe(at(27, 10));
    expect(mockNative.has(reminderNotificationId(item.id, original))).toBe(false);
    expect(mockNative.has(identifier)).toBe(true);
    mockNative.delete(identifier);
    expect((await ReminderService.refresh()).registered).toEqual([item.id]);
    expect(mockNative).toEqual(new Set(['unrelated', identifier]));
  });

  test('records defer and acknowledgement with the next trigger and rejects stale actions', async () => {
    const { rules: [item] } = await ReminderService.save(input);
    jest.mocked(Date.now).mockReturnValue(at(26, 7));
    const deferred = await ReminderService.respond(item.id, at(26, 7), 'deferred');
    expect(deferred.rules[0]).toMatchObject({ lastChoice: 'deferred', lastChoiceAt: at(26, 7), nextTriggerAt: at(26, 8) });
    expect(deferred.registered).toEqual([item.id]);
    await expect(ReminderService.respond(item.id, at(26, 7), 'acknowledged')).rejects.toThrow();
    jest.mocked(Date.now).mockReturnValue(at(26, 8));
    await ReminderService.respond(item.id, at(26, 8), 'acknowledged');
    expect((await ReminderRepository.list())[0]).toMatchObject({
      lastChoice: 'acknowledged', lastChoiceAt: at(26, 8), nextTriggerAt: null,
    });
    expect(mockNative).toEqual(new Set(['unrelated']));
  });

  test('recovers a failed registration without rewriting the saved trigger', async () => {
    jest.mocked(Notifications.scheduleNotificationAsync).mockRejectedValueOnce(new Error('OS failure'));
    const first = await ReminderService.save(input);
    expect(first.failed).toBe(true);
    expect(first.registered).toEqual([]);
    const retried = await ReminderService.refresh();
    expect(retried.failed).toBe(false);
    expect(retried.rules).toEqual(first.rules);
    expect(retried.registered).toEqual([first.rules[0].id]);
  });
});
