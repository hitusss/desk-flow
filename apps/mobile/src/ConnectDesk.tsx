import { ScrollView, View } from 'react-native';
import type { Snapshot } from '@desk-flow/core';
import { controller } from './platform';
import { Button, Card, Eyebrow, Text } from './ui';

export function ConnectDesk({ state }: { state: Snapshot }) {
  const disabled = !!state.busy || !state.foreground;
  return (
    <ScrollView
      contentContainerStyle={{
        flexGrow: 1,
        justifyContent: 'center',
        padding: 20,
        width: '100%',
        maxWidth: 560,
        alignSelf: 'center',
      }}
    >
      <Card className="gap-4 p-5">
        <View className="gap-2">
          <Eyebrow>{state.simulated ? 'Simulator' : 'Bluetooth setup'}</Eyebrow>
          <Text accessibilityRole="header" className="text-3xl font-semibold">
            {state.simulated ? 'Connect a virtual desk' : 'Connect your desk'}
          </Text>
          <Text className="text-sm text-subtle">
            {state.simulated
              ? 'Try desk controls and flows without moving any hardware.'
              : 'Put your desk into Bluetooth pairing mode, then scan and select it to open your workspace.'}
          </Text>
        </View>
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
        <Button disabled={disabled} onPress={() => void controller.scan()}>
          <Text>
            {state.busy === 'scanning'
              ? 'Looking for desks…'
              : state.busy === 'connecting'
                ? 'Connecting…'
                : state.simulated
                  ? 'Find virtual desk'
                  : state.found === null
                    ? 'Find nearby desks'
                    : 'Scan again'}
          </Text>
        </Button>
        {state.found?.length === 0 && (
          <Text accessibilityLiveRegion="polite" className="text-sm text-subtle">
            No desks found. Make sure pairing mode is active and close any other apps connected to the desk.
          </Text>
        )}
        {state.found?.map((device) => (
          <Button
            key={device.id}
            variant="outline"
            disabled={disabled}
            onPress={() => void controller.connect(device.id)}
          >
            <Text>
              {device.name}
              {!state.simulated && ` · ${device.id.slice(-8)}`}
            </Text>
          </Button>
        ))}
        {__DEV__ && state.simulatorAvailable && (
          <View className="border-t border-line pt-2">
            <Button
              variant="ghost"
              disabled={disabled}
              onPress={() => controller.setSimulated(!state.simulated)}
            >
              <Text>{state.simulated ? 'Use Bluetooth instead' : 'Try the simulator'}</Text>
            </Button>
          </View>
        )}
      </Card>
    </ScrollView>
  );
}
