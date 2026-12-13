import './global.css';
import { useEffect, useState } from 'react';
import { AppState, Image, Keyboard, Platform, ScrollView, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useKeepAwake } from 'expo-keep-awake';
import { parseHeight, toDraft } from '@desk-flow/core';
import type { FlowDraft, Snapshot } from '@desk-flow/core';
import { useDeskFlow, useNotificationPermission } from '@desk-flow/react';
import { notificationPermissions } from './src/notifications';
import { controller } from './src/platform';
import { FlowEditor } from './src/FlowEditor';
import { FlowPlayer } from './src/FlowPlayer';
import { Button, Card, Eyebrow, Input, SafeArea, Text } from './src/ui';
import { SavedPositions } from './src/SavedPositions';
import { ConnectDesk } from './src/ConnectDesk';
import { HoldControls } from './src/HoldControls';
import { Settings } from './src/Settings';

export function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="auto" />
      <DeskFlow />
    </SafeAreaProvider>
  );
}

function DeskFlow() {
  const state = useDeskFlow(controller);

  useEffect(() => {
    controller.setForeground(AppState.currentState === 'active');
    const change = AppState.addEventListener('change', (next) => controller.setForeground(next === 'active'));
    const blur =
      Platform.OS === 'android'
        ? AppState.addEventListener('blur', () => controller.setForeground(false))
        : undefined;
    const focus =
      Platform.OS === 'android'
        ? AppState.addEventListener('focus', () =>
            controller.setForeground(AppState.currentState === 'active'),
          )
        : undefined;
    return () => {
      change.remove();
      blur?.remove();
      focus?.remove();
      controller.setForeground(false);
    };
  }, []);

  return (
    <SafeArea className="flex-1 bg-canvas">
      <View className="flex-row flex-wrap items-center justify-between gap-1 border-b border-line bg-panel px-4 py-3">
        <View className="flex-row items-center gap-3">
          <Image
            source={require('./assets/icon.png')}
            style={{ width: 40, height: 40, borderRadius: 9 }}
            accessible={false}
          />
          <View>
            <Text className="text-base font-bold">Desk Flow</Text>
            {!state.device && <Text className="text-xs text-subtle">Not connected</Text>}
            {state.device && state.simulated && <Text className="text-xs text-subtle">Simulator</Text>}
          </View>
        </View>
        {state.busy === 'moving' || state.busy === 'session' ? (
          <Button variant="danger" onPress={() => void controller.stop()}>
            <Text>Stop</Text>
          </Button>
        ) : (
          <View className="ml-auto flex-row items-center gap-1">
            {state.device && (
              <Button
                variant="outline"
                disabled={!!state.busy || !state.foreground}
                onPress={() => void controller.disconnect()}
              >
                <Text>{state.busy === 'disconnecting' ? 'Disconnecting…' : 'Disconnect'}</Text>
              </Button>
            )}
            <Settings state={state} />
          </View>
        )}
      </View>
      {state.device ? <Workspace key={state.device.id} state={state} /> : <ConnectDesk state={state} />}
    </SafeArea>
  );
}

function Workspace({ state }: { state: Snapshot }) {
  const [selectedId, setSelectedId] = useState<string>();
  const [loop, setLoop] = useState(false);
  const [editing, setEditing] = useState<FlowDraft>();
  const [view, setView] = useState<'desk' | 'flow'>('desk');
  const [draggingPosition, setDraggingPosition] = useState(false);
  const session = state.session;
  const active = session !== null && session.phase !== 'complete';
  const selected = state.flows.find((item) => item.id === selectedId) ?? state.flows[0];
  const flow = active ? session.flow : selected;
  const canEdit = state.libraryReady && !active && !state.busy && !state.saving;
  const notifications = useNotificationPermission(notificationPermissions, state.foreground);

  return (
    <>
      {(session?.phase === 'running' || session?.phase === 'positioning' || state.busy === 'moving') && (
        <KeepScreenAwake />
      )}
      <View className="w-full max-w-[720px] self-center px-5 pt-4">
        <View
          className="flex-row gap-1 rounded-lg border border-line bg-muted p-1"
          accessibilityRole="tablist"
        >
          <Button
            className={view === 'desk' ? 'flex-1 border-line bg-panel' : 'flex-1'}
            variant={view === 'desk' ? 'outline' : 'ghost'}
            accessibilityRole="tab"
            accessibilityState={{ selected: view === 'desk' }}
            onPress={() => setView('desk')}
          >
            <Text>Desk</Text>
          </Button>
          <Button
            className={view === 'flow' ? 'flex-1 border-line bg-panel' : 'flex-1'}
            variant={view === 'flow' ? 'outline' : 'ghost'}
            accessibilityRole="tab"
            accessibilityState={{ selected: view === 'flow' }}
            onPress={() => setView('flow')}
          >
            <Text>Flow</Text>
          </Button>
        </View>
      </View>
      <ScrollView
        key={view}
        scrollEnabled={!draggingPosition}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 20, gap: 16, width: '100%', maxWidth: 720, alignSelf: 'center' }}
      >
        {state.error && (
          <View className="gap-2 rounded-xl bg-warning-bg p-3">
            <Text accessibilityRole="alert" className="text-sm text-warning">
              {state.error}
            </Text>
            <Button className="self-end" variant="ghost" onPress={controller.clearError}>
              <Text>Dismiss</Text>
            </Button>
          </View>
        )}
        {view === 'desk' ? (
          <DeskPanel state={state} active={active} setDraggingPosition={setDraggingPosition} />
        ) : (
          <Card>
            {!flow && (
              <View className="flex-row items-center justify-between gap-2 px-4 pt-4">
                <Text accessibilityRole="header" className="text-xl font-bold">
                  Your flows
                </Text>
                <Button disabled={!canEdit} onPress={() => setEditing(toDraft())}>
                  <Text>+ New flow</Text>
                </Button>
              </View>
            )}
            {(notifications.showEnable || notifications.error) && (
              <View className="items-start gap-1 px-4 pt-3">
                {notifications.showEnable && (
                  <Button
                    variant="outline"
                    disabled={active || notifications.pending || !state.foreground}
                    onPress={() => void notifications.enable()}
                  >
                    <Text>Enable flow notifications</Text>
                  </Button>
                )}
                {notifications.error && (
                  <Text accessibilityRole="alert" className="text-sm text-warning">
                    {notifications.error}
                  </Text>
                )}
              </View>
            )}
            {flow ? (
              <FlowPlayer
                flow={flow}
                select={setSelectedId}
                create={() => setEditing(toDraft())}
                state={state}
                loop={loop}
                setLoop={setLoop}
                canEdit={canEdit}
                edit={() => setEditing(toDraft(flow, state.presets))}
              />
            ) : (
              <View className="gap-2 p-4">
                {state.loading ? (
                  <Text>Loading flows…</Text>
                ) : state.libraryReady ? (
                  <Text>Build a flow with steps that fit how you work.</Text>
                ) : (
                  <Button variant="outline" onPress={() => void controller.load()}>
                    <Text>Retry loading flows</Text>
                  </Button>
                )}
              </View>
            )}
          </Card>
        )}
      </ScrollView>
      {editing && (
        <FlowEditor
          initial={editing}
          limits={state.profile?.limits}
          presets={state.presets}
          close={() => setEditing(undefined)}
          save={async (value) => {
            await controller.saveFlow(value);
            setSelectedId(value.id);
          }}
        />
      )}
    </>
  );
}

function KeepScreenAwake() {
  useKeepAwake('desk-flow-session', { suppressDeactivateWarnings: true });
  return null;
}

function DeskPanel({
  state,
  active,
  setDraggingPosition,
}: {
  state: Snapshot;
  active: boolean;
  setDraggingPosition: (dragging: boolean) => void;
}) {
  const [target, setTarget] = useState('');
  const limits = state.profile?.limits;
  const height = state.position?.heightCm;
  const progress =
    height === undefined || !limits
      ? 0
      : Math.max(0, Math.min(100, ((height - limits.min) / (limits.max - limits.min)) * 100));
  const canMove = !!state.device && !active && !state.busy && state.foreground;
  const canStop = !!state.device && (!state.busy || state.busy === 'moving' || state.busy === 'session');
  return (
    <>
      <Card className="gap-4 p-4">
        <View>
          <Eyebrow>Desk control</Eyebrow>
          <Text className="mt-1 text-xl font-bold">
            {state.profile?.model ??
              state.device?.name ??
              (state.simulated ? 'Virtual desk' : 'Standing desk')}
          </Text>
          {state.profile && !state.simulated && (
            <Text className="mt-1 text-xs text-subtle">{state.profile.controller} controller</Text>
          )}
        </View>
        <View className="gap-2 rounded-xl border border-line bg-muted p-3">
          <View className="flex-row items-center justify-between">
            <Eyebrow>Current height</Eyebrow>
            <Button
              variant="ghost"
              disabled={!state.device || !!state.busy}
              onPress={() => void controller.refresh()}
            >
              <Text>Refresh</Text>
            </Button>
          </View>
          <View className="flex-row items-baseline gap-2">
            <Text className="text-5xl font-semibold">{height?.toFixed(1) ?? '—'}</Text>
            <Text className="text-sm font-bold text-subtle">cm</Text>
          </View>
          {limits && (
            <>
              <View className="h-1.5 overflow-hidden rounded-full bg-track">
                <View className="h-full rounded-full bg-accent" style={{ width: `${progress}%` }} />
              </View>
              <View className="flex-row justify-between">
                <Text className="text-xs text-subtle">{limits.min} cm</Text>
                <Text className="text-xs text-subtle">{limits.max} cm</Text>
              </View>
            </>
          )}
        </View>
        <HoldControls enabled={canMove} />
        <View className="gap-2">
          <Text className="text-sm font-semibold">Target height (cm)</Text>
          <View className="flex-row gap-2">
            <Input
              className="flex-1"
              accessibilityLabel="Target height in centimeters"
              keyboardType="decimal-pad"
              editable={!!state.device}
              value={target}
              onChangeText={setTarget}
            />
            <Button
              disabled={!canMove}
              onPress={() => {
                Keyboard.dismiss();
                void controller.moveTo(parseHeight(target));
              }}
            >
              <Text>Move</Text>
            </Button>
            <Button variant="danger" disabled={!canStop} onPress={() => void controller.stop()}>
              <Text>Stop</Text>
            </Button>
          </View>
        </View>
        {state.device && !state.simulated && (
          <Text className="text-xs text-subtle">
            Keep the desk’s path clear. Use the physical control if Bluetooth Stop doesn’t respond.
          </Text>
        )}
      </Card>
      <SavedPositions
        state={state}
        setDragging={setDraggingPosition}
        canMove={canMove}
        move={(height) => {
          setTarget(String(height));
          void controller.moveTo(height);
        }}
      />
    </>
  );
}
