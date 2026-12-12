import { useState } from 'react';
import { Alert, Keyboard, View } from 'react-native';
import { messageOf } from '@desk-flow/core';
import type { Snapshot } from '@desk-flow/core';
import { controller } from './platform';
import { Button, Card, Eyebrow, Input, Text } from './ui';

export function SavedPositions({
  state,
  canMove,
  move,
}: {
  state: Snapshot;
  canMove: boolean;
  move: (height: number) => void;
}) {
  const [name, setName] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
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
      {state.presets.map((preset) => (
        <View key={preset.id} className="flex-row gap-2">
          <Button
            variant="outline"
            className="min-w-0 flex-1"
            disabled={!canMove}
            onPress={() => move(preset.heightCm)}
          >
            <Text numberOfLines={1}>
              {preset.name} · {preset.heightCm} cm
            </Text>
          </Button>
          <Button
            variant="ghost"
            disabled={state.saving}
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
