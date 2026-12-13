import { useEffect, useRef, useState } from 'react';
import { Alert, Keyboard, View } from 'react-native';
import { messageOf } from '@desk-flow/core';
import type { Snapshot } from '@desk-flow/core';
import { controller } from './platform';
import { Button, Card, Eyebrow, Input, Text } from './ui';

type Drag = { index: number; startY: number; offset: number; stride: number };

function rowOffset(drag: Drag | undefined, index: number) {
  if (!drag) return 0;
  if (index === drag.index) return drag.offset;
  const target = drag.index + Math.round(drag.offset / drag.stride);
  if (index > drag.index && index <= target) return -drag.stride;
  if (index < drag.index && index >= target) return drag.stride;
  return 0;
}

export function SavedPositions({
  state,
  canMove,
  setDragging,
  move,
}: {
  state: Snapshot;
  canMove: boolean;
  setDragging: (dragging: boolean) => void;
  move: (height: number) => void;
}) {
  const [name, setName] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [drag, setDrag] = useState<Drag>();
  const rowY = useRef<number[]>([]);
  const canReorder = canMove && !state.saving && state.presets.length > 1;

  useEffect(() => {
    if (!canReorder) {
      setDrag(undefined);
      setDragging(false);
    }
  }, [canReorder, setDragging]);
  useEffect(() => () => setDragging(false), [setDragging]);

  function reorder(from: number, to: number) {
    if (!canReorder || from === to || !state.presets[to]) return;
    setError('');
    void controller
      .reorderPosition(state.presets[from].id, state.presets[to].id)
      .catch((cause) => setError(messageOf(cause)));
  }

  function cancelDrag() {
    setDrag(undefined);
    setDragging(false);
  }
  return (
    <Card className="gap-3 p-4">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Eyebrow>Saved positions</Eyebrow>
        {state.device && !adding && (
          <Button
            variant="outline"
            disabled={!canMove || !state.libraryReady || state.saving}
            onPress={() => {
              setError('');
              setAdding(true);
            }}
          >
            <Text>+ Save current height</Text>
          </Button>
        )}
      </View>
      {!state.device ? (
        <Text className="text-sm text-subtle">Connect a desk to use your saved positions.</Text>
      ) : (
        state.presets.length === 0 &&
        !adding && <Text className="text-sm text-subtle">No saved positions for this desk yet.</Text>
      )}
      {adding && (
        <View className="gap-2">
          <Text className="text-sm font-semibold">Position name</Text>
          <Input
            autoFocus
            accessibilityLabel="Position name"
            maxLength={80}
            placeholder="e.g. Writing"
            value={name}
            onChangeText={setName}
          />
          <Text className="text-xs text-subtle">Save reads the desk’s current height.</Text>
          <View className="flex-row flex-wrap gap-2">
            <Button
              variant="ghost"
              disabled={state.saving}
              onPress={() => {
                setName('');
                setError('');
                setAdding(false);
              }}
            >
              <Text>Cancel</Text>
            </Button>
            <Button
              disabled={!canMove || state.saving}
              onPress={async () => {
                setError('');
                try {
                  await controller.savePosition(name);
                  Keyboard.dismiss();
                  setName('');
                  setAdding(false);
                } catch (cause) {
                  setError(messageOf(cause));
                }
              }}
            >
              <Text>Save position</Text>
            </Button>
          </View>
        </View>
      )}
      {state.presets.map((preset, index) => (
        <View
          key={preset.id}
          className={`flex-row items-center gap-2 rounded-lg bg-panel ${drag?.index === index ? 'z-10 shadow-lg' : ''}`}
          onLayout={({ nativeEvent }) => {
            rowY.current[index] = nativeEvent.layout.y;
          }}
          style={{ transform: [{ translateY: rowOffset(drag, index) }] }}
        >
          {state.presets.length > 1 && (
            <View
              accessible
              accessibilityRole="adjustable"
              accessibilityLabel={`Reorder ${preset.name}`}
              accessibilityState={{ disabled: !canReorder }}
              accessibilityValue={{ min: 1, now: index + 1, max: state.presets.length }}
              accessibilityActions={[
                { name: 'decrement', label: 'Move up' },
                { name: 'increment', label: 'Move down' },
              ]}
              onAccessibilityAction={({ nativeEvent }) =>
                reorder(index, index + (nativeEvent.actionName === 'increment' ? 1 : -1))
              }
              className={`h-11 w-9 items-center justify-center gap-1 ${canReorder ? '' : 'opacity-45'}`}
              onStartShouldSetResponder={() => canReorder && !drag}
              onResponderGrant={({ nativeEvent }) => {
                const stride = rowY.current[1] - rowY.current[0];
                if (!(stride > 0)) return;
                setDragging(true);
                setDrag({ index, startY: nativeEvent.pageY, stride, offset: 0 });
                return true;
              }}
              onResponderMove={({ nativeEvent }) => {
                if (!drag) return;
                const min = -drag.index * drag.stride;
                const max = (state.presets.length - 1 - drag.index) * drag.stride;
                const offset = Math.max(min, Math.min(max, nativeEvent.pageY - drag.startY));
                setDrag({ ...drag, offset });
              }}
              onResponderRelease={({ nativeEvent }) => {
                if (drag) {
                  const steps = Math.round((nativeEvent.pageY - drag.startY) / drag.stride);
                  const target = Math.max(0, Math.min(state.presets.length - 1, drag.index + steps));
                  reorder(drag.index, target);
                }
                cancelDrag();
              }}
              onResponderTerminationRequest={() => false}
              onResponderTerminate={cancelDrag}
            >
              {[0, 1, 2].map((row) => (
                <View key={row} className="flex-row gap-1">
                  <View className="size-1 rounded-full bg-subtle" />
                  <View className="size-1 rounded-full bg-subtle" />
                </View>
              ))}
            </View>
          )}
          <Button
            variant="outline"
            className={`min-w-0 flex-1 ${drag ? 'opacity-100' : ''}`}
            disabled={!canMove || !!drag}
            onPress={() => move(preset.heightCm)}
          >
            <Text numberOfLines={1}>
              {preset.name} · {preset.heightCm} cm
            </Text>
          </Button>
          <Button
            variant="ghost"
            disabled={state.saving || !!drag}
            accessibilityLabel={`Delete ${preset.name}`}
            onPress={() =>
              Alert.alert('Delete position?', `“${preset.name}” will be removed for this desk.`, [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Delete',
                  style: 'destructive',
                  onPress: () =>
                    void controller.deletePosition(preset.id).catch((cause) => setError(messageOf(cause))),
                },
              ])
            }
          >
            <Text>Delete</Text>
          </Button>
        </View>
      ))}
      {error ? (
        <Text accessibilityRole="alert" className="text-sm text-warning">
          {error}
        </Text>
      ) : null}
    </Card>
  );
}
