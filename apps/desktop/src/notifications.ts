import { isTauri } from '@tauri-apps/api/core';
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification';
import { flowNotification } from '@desk-flow/core';
import type { FlowEvent } from '@desk-flow/core';

export const notificationPermissions = {
  available: isTauri(),
  enabled: isPermissionGranted,
  request: async () => (await requestPermission()) === 'granted',
};

export async function notifyFlow(event: FlowEvent) {
  if (notificationPermissions.available && (await isPermissionGranted())) {
    sendNotification(flowNotification(event));
  }
}
