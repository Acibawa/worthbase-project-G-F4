import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useRouter } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { reminderPrefix } from '@/engine/reminder-schedule';
import { ReminderService, reminderSupported } from '@/services/reminder-service';

if (reminderSupported) {
  Notifications.setNotificationHandler({
    handleNotification: async notification => {
      const isReminder = notification.request.identifier.startsWith(reminderPrefix);
      return { shouldShowBanner: isReminder, shouldShowList: isReminder,
        shouldPlaySound: isReminder, shouldSetBadge: false };
    },
  });
}

export function useLocalReminders(ready: boolean, unlocked: boolean) {
  const router = useRouter();
  const lastHandled = useRef<string | null>(null);

  useEffect(() => {
    if (!ready || !reminderSupported) return;
    const refresh = () => {
      void ReminderService.refresh().catch(error => console.warn('Reminder sync failed:', error));
    };
    refresh();
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') refresh();
    });
    return () => listener.remove();
  }, [ready]);

  useEffect(() => {
    if (!ready || !unlocked || !reminderSupported) return;
    const openReminder = (response: Notifications.NotificationResponse | null) => {
      const identifier = response?.notification.request.identifier;
      if (!identifier?.startsWith(reminderPrefix) || lastHandled.current === identifier) return;
      lastHandled.current = identifier;
      const id = identifier.slice(reminderPrefix.length).split(':')[0];
      router.navigate({ pathname: '/reminders', params: { id } });
      void Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
    };
    const listener = Notifications.addNotificationResponseReceivedListener(openReminder);
    openReminder(Notifications.getLastNotificationResponse());
    return () => listener.remove();
  }, [ready, unlocked, router]);
}
