import { useCallback, useRef, useState } from 'react';
import { Alert, AppState, FlatList, StyleSheet, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Button, SegmentedButtons, Switch, Text, useTheme } from 'react-native-paper';
import * as Notifications from 'expo-notifications';
import { AppCard } from '@/components/ui/Card';
import { AppTextInput } from '@/components/ui/TextInput';
import { formatLocalDueTime, parseLocalDueTime } from '@/engine/reminder-timing';
import { reminderPrefix } from '@/engine/reminder-schedule';
import { ReminderService, reminderSupported, type ReminderSnapshot } from '@/services/reminder-service';
import { reminderTypes, type ReminderInput, type ReminderRule, type ReminderType } from '@/types/reminders';

const typeLabels = Object.entries(reminderTypes) as [ReminderType, string][];
const accessLabels = {
  ready: '系统通知权限已开启',
  notification: '请开启系统通知权限和本地提醒通知类别。',
  exact: '请允许「闹钟和提醒」，系统才能按指定时间触发。',
  unsupported: '系统通知需要安装 Android 或 iOS 原生版本。',
};

type Draft = Omit<ReminderInput, 'dueAt' | 'leadTimeDays' | 'quietFrom' | 'quietTo'> & {
  id?: string;
  due: string;
  lead: string;
  quietFrom: string;
  quietTo: string;
};

function makeDraft(rule?: ReminderRule): Draft {
  return {
    id: rule?.id, title: rule?.title ?? '', type: rule?.type ?? 'custom',
    enabled: rule?.enabled ?? true,
    due: formatLocalDueTime(rule?.dueAt ?? Date.now() + 60 * 60 * 1000),
    lead: String(rule?.leadTimeDays ?? 0),
    quietFrom: rule?.quietFrom ?? '', quietTo: rule?.quietTo ?? '',
  };
}

export default function RemindersScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [snapshot, setSnapshot] = useState<ReminderSnapshot>();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const working = useRef(false);
  const list = useRef<FlatList<ReminderRule>>(null);

  const run = useCallback(async (work = ReminderService.refresh, closeEditor = false) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    try {
      setSnapshot(await work());
      setNow(Date.now());
      if (closeEditor) setDraft(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败，请重试。');
    } finally {
      working.current = false;
      setBusy(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    void run();
    if (!reminderSupported) return;
    const state = AppState.addEventListener('change', value => {
      if (value === 'active') void run();
    });
    const clock = setInterval(() => setNow(Date.now()), 15000);
    const received = Notifications.addNotificationReceivedListener(notification => {
      if (notification.request.identifier.startsWith(reminderPrefix)) void run();
    });
    return () => {
      clearInterval(clock);
      state.remove();
      received.remove();
    };
  }, [run]));

  function save() {
    if (!draft) return;
    const oldRule = snapshot?.rules.find(rule => rule.id === draft.id);
    const dueAt = oldRule && draft.due === formatLocalDueTime(oldRule.dueAt)
      ? oldRule.dueAt : parseLocalDueTime(draft.due);
    void run(() => ReminderService.save({
      title: draft.title, enabled: draft.enabled, type: draft.type, dueAt,
      leadTimeDays: /^\d+$/.test(draft.lead.trim()) ? Number(draft.lead) : NaN,
      quietFrom: draft.quietFrom.trim() || null, quietTo: draft.quietTo.trim() || null,
    }, draft.id), true);
  }

  const rules = snapshot?.rules ?? [];
  const target = rules.find(rule => rule.id === id);
  const ordered = target ? [target, ...rules.filter(rule => rule.id !== target.id)] : rules;
  const registered = new Set(snapshot?.registered);

  return (
    <FlatList
      ref={list}
      data={ordered}
      keyExtractor={rule => rule.id}
      style={{ backgroundColor: theme.colors.background }}
      contentContainerStyle={styles.list}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={
        <View style={styles.group}>
          <Button onPress={() => router.navigate('/settings')}>返回设置</Button>
          {snapshot && <Text accessibilityLiveRegion="polite">{accessLabels[snapshot.access]}</Text>}
          {snapshot && (snapshot.access === 'notification' || snapshot.access === 'exact') &&
            <Button mode="outlined" disabled={busy} onPress={() => void run(ReminderService.requestAccess)}>
              {snapshot.access === 'exact' ? '设置精确闹钟权限' : '设置通知权限'}
            </Button>}
          {!!snapshot?.waiting && <Text>另有 {snapshot.waiting} 条未来提醒等待系统空位。打开应用时会重新安排。</Text>}
          {snapshot?.failed && <Text style={{ color: theme.colors.error }} accessibilityLiveRegion="polite">有提醒未能与系统同步，请刷新重试。</Text>}
          {error !== '' && <Text style={{ color: theme.colors.error }} accessibilityLiveRegion="polite">{error}</Text>}
          <Button disabled={busy} onPress={() => void run()}>刷新提醒</Button>
          {!draft && <Button mode="contained" disabled={busy} onPress={() => setDraft(makeDraft())}>新建提醒</Button>}
          {draft && <AppCard>
            <View style={styles.group}>
              <Text variant="titleMedium">{draft.id ? '编辑提醒' : '新建提醒'}</Text>
              <AppTextInput label="提醒名称" value={draft.title} maxLength={80}
                onChangeText={title => setDraft({ ...draft, title })} />
              <Text>提醒类型</Text>
              <SegmentedButtons value={draft.type} onValueChange={type => setDraft({ ...draft, type: type as ReminderType })}
                buttons={typeLabels.slice(0, 3).map(([value, label]) => ({ value, label, disabled: busy }))} />
              <SegmentedButtons value={draft.type} onValueChange={type => setDraft({ ...draft, type: type as ReminderType })}
                buttons={typeLabels.slice(3).map(([value, label]) => ({ value, label, disabled: busy }))} />
              <AppTextInput label="到期时间（本地）" placeholder="YYYY-MM-DD HH:mm" value={draft.due}
                onChangeText={due => setDraft({ ...draft, due })} />
              <AppTextInput label="提前天数" keyboardType="number-pad" value={draft.lead}
                onChangeText={lead => setDraft({ ...draft, lead })} />
              <AppTextInput label="免打扰开始（可选）" placeholder="HH:mm" value={draft.quietFrom}
                onChangeText={quietFrom => setDraft({ ...draft, quietFrom })} />
              <AppTextInput label="免打扰结束（可选）" placeholder="HH:mm" value={draft.quietTo}
                onChangeText={quietTo => setDraft({ ...draft, quietTo })} />
              <View style={styles.switchRow}>
                <Text>启用提醒</Text>
                <Switch accessibilityLabel="启用提醒" value={draft.enabled}
                  onValueChange={enabled => setDraft({ ...draft, enabled })} />
              </View>
              <View style={styles.actions}>
                <Button disabled={busy} onPress={() => setDraft(null)}>取消</Button>
                <Button mode="contained" disabled={busy} onPress={save}>保存规则</Button>
              </View>
            </View>
          </AppCard>}
        </View>
      }
      ListEmptyComponent={snapshot ? <Text>暂无本地提醒。</Text> : null}
      renderItem={({ item }) => {
        const next = item.nextTriggerAt;
        const actionable = item.enabled && next !== null && next <= now;
        let status = '无下一次提醒';
        if (!item.enabled) status = '已停用';
        else if (item.lastChoice === 'acknowledged') status = '已确认';
        else if (actionable) status = '触发时间已到 · 待处理';
        else if (registered.has(item.id)) status = '已注册到系统';
        else if (next !== null) status = '待注册到系统';
        return <AppCard selected={item.id === id}>
          <View style={styles.group}>
            <Text variant="titleMedium">{item.title}</Text>
            <Text>{reminderTypes[item.type]} · {status}</Text>
            <Text>到期 {formatLocalDueTime(item.dueAt)}</Text>
            {next !== null && <Text>提醒时间 {formatLocalDueTime(next)}</Text>}
            {item.lastChoiceAt !== null && <Text>
              {item.lastChoice === 'deferred' ? '最近延期' : '最近确认'} {formatLocalDueTime(item.lastChoiceAt)}
            </Text>}
            {actionable && <View style={styles.actions}>
              <Button disabled={busy} onPress={() => void run(() => ReminderService.respond(item.id, next, 'acknowledged'))}>确认</Button>
              <Button disabled={busy} onPress={() => void run(() => ReminderService.respond(item.id, next, 'deferred'))}>延后 1 小时</Button>
            </View>}
            <View style={styles.actions}>
              <Button disabled={busy} onPress={() => {
                setDraft(makeDraft(item));
                list.current?.scrollToOffset({ offset: 0 });
              }}>编辑</Button>
              <Button disabled={busy} onPress={() => void run(() => ReminderService.save({ ...item, enabled: !item.enabled }, item.id))}>
                {item.enabled ? '停用' : '启用'}
              </Button>
              <Button disabled={busy} onPress={() => Alert.alert('删除提醒？', item.title, [
                { text: '取消', style: 'cancel' },
                { text: '删除', style: 'destructive', onPress: () => void run(() => ReminderService.remove(item.id), draft?.id === item.id) },
              ])}>删除</Button>
            </View>
          </View>
        </AppCard>;
      }}
    />
  );
}

const styles = StyleSheet.create({
  list: { padding: 16, gap: 12 },
  group: { gap: 8 },
  actions: { flexDirection: 'row', flexWrap: 'wrap' },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
});
