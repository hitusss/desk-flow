import { useState } from 'react';
import { Alert, Image, Modal, ScrollView, View } from 'react-native';
import { messageOf } from '@desk-flow/core';
import type { Snapshot } from '@desk-flow/core';
import { deletionPrompt, savedDataSettings } from '@desk-flow/react';
import { controller } from './platform';
import { Button, Card, Eyebrow, SafeArea, Text } from './ui';

export function Settings({ state }: { state: Snapshot }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" accessibilityLabel="Settings" onPress={() => setOpen(true)}>
        <Image
          source={require('../assets/settings.png')}
          className="size-5"
          tintColorClassName="accent-ink"
          accessible={false}
        />
      </Button>
      {open && <SettingsScreen state={state} close={() => setOpen(false)} />}
    </>
  );
}

function SettingsScreen({ state, close }: { state: Snapshot; close: () => void }) {
  const { desks, disabled, notice } = savedDataSettings(state);

  function confirm({ title, message, action, target }: ReturnType<typeof deletionPrompt>) {
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: action,
        style: 'destructive',
        onPress: () =>
          void controller
            .deleteSavedData(target)
            .catch((error) => Alert.alert('Could not delete saved data', messageOf(error))),
      },
    ]);
  }

  return (
    <Modal animationType="slide" onRequestClose={close}>
      <SafeArea className="flex-1 bg-canvas">
        <View className="flex-row items-center justify-between border-b border-line bg-panel px-5 py-3">
          <Text accessibilityRole="header" className="text-xl font-bold">
            Settings
          </Text>
          <Button variant="ghost" onPress={close}>
            <Text>Done</Text>
          </Button>
        </View>
        <ScrollView
          contentContainerStyle={{ padding: 20, gap: 16, width: '100%', maxWidth: 720, alignSelf: 'center' }}
        >
          <Eyebrow>Saved data</Eyebrow>
          <Text className="text-sm text-subtle">
            Manage flows and saved positions on this device. Deleting data won’t unpair a desk.
          </Text>
          {state.loading ? (
            <Text>Loading saved data…</Text>
          ) : !state.libraryReady ? (
            <Button variant="outline" onPress={() => void controller.load()}>
              <Text>Retry loading saved data</Text>
            </Button>
          ) : desks.length === 0 ? (
            <Text className="text-sm text-subtle">No saved flows or positions on this device.</Text>
          ) : (
            <>
              {notice && <Text className="text-sm text-warning">{notice}</Text>}
              <Card className="px-4">
                {desks.map((desk, index) => (
                  <View
                    key={desk.deskKey}
                    className={`flex-row items-center gap-3 py-4 ${index ? 'border-t border-line' : ''}`}
                  >
                    <View className="flex-1 gap-1">
                      <Text className="font-semibold">{desk.label}</Text>
                      <Text className="text-xs text-subtle">
                        {desk.connected && 'Connected · '}
                        {desk.counts}
                      </Text>
                    </View>
                    <Button
                      variant="ghost"
                      accessibilityLabel={`Delete data for ${desk.label}`}
                      disabled={disabled}
                      onPress={() => confirm(deletionPrompt(desk))}
                    >
                      <Text className="text-warning">Delete</Text>
                    </Button>
                  </View>
                ))}
              </Card>
              <Button variant="danger" disabled={disabled} onPress={() => confirm(deletionPrompt('all'))}>
                <Text>Delete all saved data</Text>
              </Button>
            </>
          )}
        </ScrollView>
      </SafeArea>
    </Modal>
  );
}
