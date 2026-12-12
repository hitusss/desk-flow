export type FlowEvent =
  | {
      type: 'step-finished';
      flowName: string;
      stepName: string;
      nextStepName: string;
      nextStep: number;
      totalSteps: number;
    }
  | { type: 'flow-completed'; flowName: string };

export function flowNotification(event: FlowEvent): { title: string; body: string } {
  return event.type === 'step-finished'
    ? {
        title: `${event.stepName} finished`,
        body: `Next: ${event.nextStepName} · ${event.flowName} · Step ${event.nextStep} of ${event.totalSteps}`,
      }
    : { title: 'Flow complete', body: `${event.flowName} has finished.` };
}
