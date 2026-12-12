import { Platform } from 'react-native';
import { flowNotification } from '@desk-flow/core';
import type { FlowEvent } from '@desk-flow/core';

const channelId = 'flow-steps';
let setup: Promise<typeof import('expo-notifications')> | undefined;
function notifications() {
  return (setup ??= import('expo-notifications')
    .then(async (api) => {
      api.setNotificationHandler({
        handleNotification: async () => ({
          shouldShowBanner: true,
          shouldShowList: true,
          shouldPlaySound: true,
          shouldSetBadge: false,
        }),
      });
      if (Platform.OS === 'android') {
        await api.setNotificationChannelAsync(channelId, {
          name: 'Flow steps',
          importance: api.AndroidImportance.HIGH,
          sound: 'default',
        });
      }
      return api;
    })
    .catch((error) => {
      setup = undefined;
      throw error;
    }));
}

export const notificationPermissions = {
  available: true,
  enabled: async () => {
    const api = await notifications();
    const permissions = await api.getPermissionsAsync();
    return permissions.granted || permissions.ios?.status === api.IosAuthorizationStatus.PROVISIONAL;
  },
  request: async () => (await (await notifications()).requestPermissionsAsync()).granted,
};

export async function notifyFlow(event: FlowEvent) {
  const api = await notifications();
  if (!(await notificationPermissions.enabled())) return;
  await api.scheduleNotificationAsync({
    content: { ...flowNotification(event), sound: 'default' },
    trigger: Platform.OS === 'android' ? { channelId } : null,
  });
}
