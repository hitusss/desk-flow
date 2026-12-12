import { View } from 'react-native';
import { useHoldMove } from '@desk-flow/react';
import type { HoldDirection } from '@desk-flow/react';
import { controller } from './platform';
import { Button, Eyebrow, Text } from './ui';

const directions = [
  { direction: 'up', label: 'Up', arrow: '↑' },
  { direction: 'down', label: 'Down', arrow: '↓' },
] as const;

export function HoldControls({ enabled }: { enabled: boolean }) {
  const { held, begin, release } = useHoldMove(controller);
  return (
    <View className="gap-2">
      <Eyebrow>Hold to move</Eyebrow>
      <View className="flex-row gap-2">
        {directions.map(({ direction, label, arrow }) => (
          <Button
            key={direction}
            variant="outline"
            className={`flex-1 ${held === direction ? 'bg-soft-accent' : ''}`}
            accessibilityLabel={`Hold to move ${direction}`}
            accessibilityHint="Release to stop the desk"
            disabled={held ? held !== direction : !enabled}
            pressRetentionOffset={0}
            cancelable
            onTouchStart={(event) => {
              if (event.nativeEvent.touches.length === 1) begin(direction);
              else release();
            }}
            onPressOut={() => release(direction)}
            onTouchEnd={() => release(direction)}
            onTouchCancel={() => release(direction)}
          >
            <Text>
              {arrow} {label}
            </Text>
          </Button>
        ))}
      </View>
    </View>
  );
}
