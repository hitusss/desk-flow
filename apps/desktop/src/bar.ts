import { nextId, withinLimits } from '@desk-flow/core';
import type { Controller, Device } from '@desk-flow/core';

// Only expose the connected desk's display data. Never accept a flow definition,
// Bluetooth address or raw controller command from a socket client.
export function createBar(controller: Controller) {
  let device: Device | null = null;
  let desk: string | null = null;

  function state() {
    const s = controller.getSnapshot();
    if (device !== s.device) {
      device = s.device;
      desk = device ? nextId() : null;
    }
    const session = s.session;
    const limits = s.profile?.limits ?? null;
    return {
      desk,
      simulated: s.simulated,
      foreground: s.foreground,
      busy: s.busy ?? (s.saving ? 'saving' : null),
      error: s.error?.slice(0, 300) ?? null,
      height: s.position?.heightCm ?? null,
      limits,
      presets: s.presets
        .filter(({ heightCm }) => limits && withinLimits(heightCm, limits))
        .map(({ id, name, heightCm }) => ({ id, name, heightCm })),
      flows: s.flows.map(({ id, name }) => ({ id, name })),
      session: session && {
        name: session.flow.name,
        step: session.flow.steps[session.index].name,
        phase: session.phase,
        seconds: Math.ceil(session.remainingMs / 1000),
        loop: session.loop,
      },
    };
  }

  function dispatch(line: string) {
    let cmd;
    try {
      cmd = JSON.parse(line);
    } catch {
      return;
    }
    const s = controller.getSnapshot();
    if (!device || device !== s.device || cmd?.desk !== desk) return;
    // Cancellation must work even when busy or backgrounded.
    switch (cmd.action) {
      case 'stop':
        return controller.stop();
      case 'pause':
        return controller.pause();
      case 'end':
        return controller.endSession();
    }
    if (!s.foreground || s.busy || s.saving) return;
    if (!Number.isSafeInteger(cmd.at) || Math.abs(Date.now() - cmd.at) > 2000) return;
    if (cmd.action === 'resume') return controller.resume();
    if (cmd.action === 'refresh') return controller.refresh();
    if (s.session && s.session.phase !== 'complete') return;
    switch (cmd.action) {
      case 'move':
        if (s.profile && Number.isFinite(cmd.height) && withinLimits(cmd.height, s.profile.limits)) {
          return controller.moveTo(cmd.height);
        }
        break;
      case 'preset': {
        const preset = s.presets.find(({ id }) => id === cmd.id);
        if (preset) return controller.moveTo(preset.heightCm);
        break;
      }
      case 'start': {
        const flow = s.flows.find(({ id }) => id === cmd.id);
        if (flow) return controller.startFlow(flow, { loop: cmd.loop === true });
        break;
      }
    }
  }

  return { state, dispatch };
}
