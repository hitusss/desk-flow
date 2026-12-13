import { memo, useRef, useState } from 'react';
import { Alert, Modal, Platform, Pressable, ScrollView, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { withUniwind } from 'uniwind';
import { formatDuration, messageOf } from '@desk-flow/core';
import type { Flow, Snapshot } from '@desk-flow/core';
import { flowPlayback, flowSummary } from '@desk-flow/react';
import { controller } from './platform';
import { Button, Eyebrow, SafeArea, Text } from './ui';

const Icon = withUniwind(Feather, { color: { fromClassName: 'colorClassName', styleProperty: 'color' } });

type FlowPlayerProps = {
  flow: Flow;
  state: Snapshot;
  loop: boolean;
  setLoop: (loop: boolean) => void;
  canEdit: boolean;
  select: (id: string) => void;
  create: () => void;
  edit: () => void;
};

function confirmDelete(flow: Flow) {
  Alert.alert('Delete flow?', `“${flow.name}” will be removed from this device.`, [
    { text: 'Cancel', style: 'cancel' },
    {
      text: 'Delete',
      style: 'destructive',
      onPress: () =>
        void controller
          .deleteFlow(flow.id)
          .catch((error) => Alert.alert('Could not delete', messageOf(error))),
    },
  ]);
}

export function FlowPlayer({ flow, state, loop, setLoop, canEdit, select, create, edit }: FlowPlayerProps) {
  const { active, paused, complete, looping, canStart, countdown, summary, current } = flowPlayback(
    flow,
    state,
  );
  return (
    <>
      <View className="mx-4 mt-4 flex-row items-center gap-2 sm:mx-6">
        {canEdit ? (
          <FlowPicker flow={flow} flows={state.flows} select={select} create={create} />
        ) : (
          <View className="flex-1 gap-0.5">
            <Text accessibilityRole="header" className="text-xl font-bold">
              {flow.name}
            </Text>
            <Text className="text-sm text-subtle">
              {summary}
              {looping ? ' · Looping' : ''}
            </Text>
          </View>
        )}
        <View className="flex-row">
          <Button
            variant="ghost"
            className="w-11"
            accessibilityLabel="Edit flow"
            disabled={!canEdit}
            onPress={edit}
          >
            <Icon name="edit-2" size={17} colorClassName="text-subtle" />
          </Button>
          <Button
            variant="ghost"
            className="w-11"
            accessibilityLabel="Delete flow"
            disabled={!canEdit}
            onPress={() => confirmDelete(flow)}
          >
            <Icon name="trash-2" size={17} colorClassName="text-subtle" />
          </Button>
        </View>
      </View>
      <View className="gap-5 px-4 py-5 sm:flex-row sm:gap-8 sm:p-6">
        <View className="items-center gap-4 sm:w-56">
          <Countdown {...countdown} />
          <View className="w-full max-w-72 flex-row gap-2">
            {active ? (
              <>
                <Button
                  className="flex-1 gap-2"
                  accessibilityLabel={paused ? 'Resume' : 'Pause'}
                  disabled={paused && !canStart}
                  onPress={paused ? () => void controller.resume() : controller.pause}
                >
                  <Icon
                    name={paused ? 'play' : 'pause'}
                    size={16}
                    colorClassName="text-accent-ink"
                    accessible={false}
                  />
                  <Text>{paused ? 'Resume' : 'Pause'}</Text>
                </Button>
                <Button
                  variant="outline"
                  className="gap-2"
                  accessibilityLabel="End"
                  onPress={controller.endSession}
                >
                  <Icon name="square" size={16} colorClassName="text-ink" accessible={false} />
                  <Text>End</Text>
                </Button>
              </>
            ) : (
              <>
                <Button
                  className="flex-1 gap-2"
                  accessibilityLabel={complete ? 'Run again' : 'Start flow'}
                  disabled={!canStart}
                  onPress={() => void controller.startFlow(flow, { loop })}
                >
                  <Icon name="play" size={16} colorClassName="text-accent-ink" accessible={false} />
                  <Text>{complete ? 'Run again' : 'Start flow'}</Text>
                </Button>
                <Button
                  variant="outline"
                  className={loop ? 'gap-2 border-accent bg-soft-accent' : 'gap-2'}
                  accessibilityRole="togglebutton"
                  accessibilityLabel="Loop flow"
                  accessibilityState={{ checked: loop }}
                  onPress={() => setLoop(!loop)}
                >
                  <Icon
                    name="repeat"
                    size={16}
                    colorClassName={loop ? 'text-soft-ink' : 'text-ink'}
                    accessible={false}
                  />
                  <Text className={loop ? 'text-soft-ink' : ''}>Loop</Text>
                </Button>
              </>
            )}
          </View>
          {!state.simulated && (
            <Text className="text-center text-xs text-subtle">
              Keep the desk’s path clear. Locking or leaving the app pauses the flow.
            </Text>
          )}
        </View>
        <View className="border-t border-line pt-2 sm:flex-1 sm:border-t-0 sm:pt-0">
          <Timeline steps={flow.steps} current={current} />
        </View>
      </View>
      {state.simulated && (
        <View className="flex-row items-center gap-2 border-t border-line px-4 py-3">
          <Icon name="info" size={15} colorClassName="text-subtle" accessible={false} />
          <Text className="flex-1 text-xs text-subtle">Simulator only. No physical movement.</Text>
        </View>
      )}
    </>
  );
}

function FlowPicker({
  flow,
  flows,
  select,
  create,
}: Pick<FlowPlayerProps, 'flow' | 'select' | 'create'> & { flows: readonly Flow[] }) {
  const [open, setOpen] = useState(false);
  const createOnDismiss = useRef(false);
  const close = () => setOpen(false);

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Choose flow: ${flow.name}`}
        accessibilityState={{ expanded: open }}
        accessibilityValue={{ text: flowSummary(flow) }}
        onPress={() => setOpen(true)}
        className="flex-1 gap-0.5 active:opacity-60"
      >
        <View className="flex-row items-center gap-2">
          <Text className="shrink text-xl font-bold">{flow.name}</Text>
          <Icon name="chevron-down" size={20} colorClassName="text-subtle" />
        </View>
        <Text className="text-sm text-subtle">{flowSummary(flow)}</Text>
      </Pressable>
      <Modal
        transparent
        visible={open}
        animationType="fade"
        onRequestClose={close}
        onDismiss={() => {
          if (createOnDismiss.current) {
            createOnDismiss.current = false;
            create();
          }
        }}
      >
        <View className="flex-1 justify-end bg-black/40">
          <Pressable accessible={false} onPress={close} className="absolute inset-0" />
          <SafeArea
            edges={['bottom', 'left', 'right']}
            className="max-h-[80%] w-full max-w-[540px] self-center rounded-t-3xl bg-panel px-4 pt-3 pb-2"
          >
            <View className="mb-2 flex-row items-center justify-between pl-2">
              <Text accessibilityRole="header" className="text-lg font-bold">
                Saved flows
              </Text>
              <Button variant="ghost" accessibilityLabel="Close" onPress={close}>
                <Icon name="x" size={20} colorClassName="text-subtle" />
              </Button>
            </View>
            <ScrollView className="shrink" accessibilityRole="radiogroup">
              {flows.map((item) => {
                const selected = item.id === flow.id;
                const details = flowSummary(item);
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    accessibilityLabel={`${item.name}, ${details}`}
                    onPress={() => {
                      select(item.id);
                      close();
                    }}
                    className={`flex-row items-center gap-3 rounded-xl p-3 active:opacity-70 ${selected ? 'bg-soft-accent' : ''}`}
                  >
                    <View className="flex-1 gap-0.5">
                      <Text className={`text-base font-semibold ${selected ? 'text-soft-ink' : ''}`}>
                        {item.name}
                      </Text>
                      <Text className={`text-sm ${selected ? 'text-soft-ink' : 'text-subtle'}`}>
                        {details}
                      </Text>
                    </View>
                    {selected && <Icon name="check" size={20} colorClassName="text-soft-ink" />}
                  </Pressable>
                );
              })}
            </ScrollView>
            <View className="mt-2 border-t border-line pt-2">
              <Button
                variant="ghost"
                className="justify-start gap-2"
                accessibilityLabel="New flow"
                onPress={() => {
                  close();
                  if (Platform.OS === 'ios') createOnDismiss.current = true;
                  else create();
                }}
              >
                <Icon name="plus" size={18} colorClassName="text-ink" />
                <Text className="text-base">New flow</Text>
              </Button>
            </View>
          </SafeArea>
        </View>
      </Modal>
    </>
  );
}

const DialTicks = memo(function DialTicks() {
  return (
    <View className="absolute inset-2 items-center justify-center" accessible={false}>
      {Array.from({ length: 30 }, (_, i) => (
        <View
          key={i}
          className="absolute h-full w-px border-y-4 border-subtle opacity-40"
          style={{ transform: [{ rotate: `${i * 6}deg` }] }}
        />
      ))}
    </View>
  );
});

function Countdown({ label, time, fraction, caption }: ReturnType<typeof flowPlayback>['countdown']) {
  return (
    <View className="size-52 overflow-hidden rounded-full bg-track sm:size-56">
      <View className="absolute inset-0" style={{ transform: [{ rotate: `${360 * fraction}deg` }] }}>
        <View className="h-full w-1/2 bg-accent" />
      </View>
      <View className={`absolute h-full w-1/2 ${fraction > 0.5 ? 'right-0 bg-accent' : 'left-0 bg-track'}`} />
      <View className="absolute inset-1.5 items-center justify-center gap-1 rounded-full bg-panel px-6">
        <DialTicks />
        <Eyebrow accessibilityLiveRegion="polite" numberOfLines={1} adjustsFontSizeToFit>
          {label}
        </Eyebrow>
        <Text
          accessibilityRole="timer"
          accessibilityLabel={`Time remaining: ${time}`}
          numberOfLines={1}
          adjustsFontSizeToFit
          className="text-center text-5xl font-semibold"
          style={{ fontVariant: ['tabular-nums'] }}
        >
          {time}
        </Text>
        <Text className="text-sm font-medium text-subtle" numberOfLines={1}>
          {caption}
        </Text>
      </View>
    </View>
  );
}

const Timeline = memo(function Timeline({ steps, current }: { steps: Flow['steps']; current?: number }) {
  return (
    <View>
      {steps.map((step, index) => {
        const done = index < (current ?? 0);
        const selected = index === (current ?? 0);
        const height = step.heightCm === undefined ? 'Timer only' : `${step.heightCm} cm`;
        const duration = formatDuration(step.durationSeconds);
        return (
          <View
            key={step.id}
            accessible
            accessibilityLabel={`Step ${index + 1}, ${step.name}, ${height}, ${duration}${done ? ', completed' : ''}`}
            accessibilityState={{ selected: index === current }}
            className="min-h-16 flex-row items-center gap-3"
          >
            <View className="w-8 items-center self-stretch">
              <View
                className={`w-px flex-1 ${index === 0 ? '' : done || selected ? 'bg-accent' : 'bg-input-line'}`}
              />
              <View
                className={`my-1 size-8 items-center justify-center rounded-full ${selected ? 'bg-accent' : done ? 'bg-soft-accent' : 'bg-muted'}`}
              >
                {done ? (
                  <Icon name="check" size={16} colorClassName="text-soft-ink" />
                ) : (
                  <Text className={`text-sm font-semibold ${selected ? 'text-accent-ink' : 'text-subtle'}`}>
                    {index + 1}
                  </Text>
                )}
              </View>
              <View
                className={`w-px flex-1 ${index === steps.length - 1 ? '' : done ? 'bg-accent' : 'bg-input-line'}`}
              />
            </View>
            <View className="flex-1 gap-0.5 py-2">
              <Text
                className={`text-base font-semibold ${selected ? 'text-accent' : done ? 'text-subtle' : ''}`}
              >
                {step.name}
              </Text>
              <View className="flex-row items-center gap-1.5">
                <Icon
                  name={step.heightCm === undefined ? 'clock' : 'move'}
                  size={13}
                  colorClassName="text-subtle"
                />
                <Text className="shrink text-xs text-subtle">{height}</Text>
              </View>
            </View>
            <Text className="max-w-[40%] text-right text-sm font-medium text-subtle">{duration}</Text>
          </View>
        );
      })}
    </View>
  );
});
