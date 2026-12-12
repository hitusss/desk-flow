import type { Controller } from '@desk-flow/core';

// A hidden native window is still controlled from the tray. A hidden browser
// tab, a minimized window, or a page being unloaded must still pause the desk.
export function desktopLifecycle(controller: Controller, isInTray?: () => Promise<boolean>) {
  let revision = 0;
  let quitting = false;

  function visibility(visible: boolean) {
    if (quitting) return;
    const request = ++revision;
    if (visible || !isInTray) {
      controller.setForeground(visible);
      return;
    }
    void isInTray()
      .catch(() => false)
      .then((tray) => {
        if (request === revision) controller.setForeground(tray);
      });
  }

  function unload() {
    revision++;
    controller.setForeground(false);
  }

  async function quit() {
    quitting = true;
    unload(); // Cancels any movement and pauses the flow before disconnecting.
    const pending = () => controller.getSnapshot().busy || controller.getSnapshot().saving;
    if (pending()) {
      await new Promise<void>((resolve) => {
        const unsubscribe = controller.subscribe(() => {
          if (pending()) return;
          unsubscribe();
          resolve();
        });
      });
    }
  }

  return { visibility, unload, quit };
}
