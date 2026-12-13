import { createContext, useContext } from 'react';
import type { ComponentProps } from 'react';
import { Pressable, Text as RNText, TextInput, View } from 'react-native';
import { Text as SlotText } from '@rn-primitives/slot';
import { SafeAreaView } from 'react-native-safe-area-context';
import { withUniwind } from 'uniwind';
import { cva } from 'class-variance-authority';
import type { VariantProps } from 'class-variance-authority';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

// Local React Native Reusables primitives with Uniwind classes.
const cn = (...classes: Parameters<typeof clsx>) => twMerge(clsx(...classes));
const TextClassContext = createContext<string | undefined>(undefined);
export const SafeArea = withUniwind(SafeAreaView);

export function Text({
  className,
  asChild,
  ...props
}: ComponentProps<typeof RNText> & { asChild?: boolean }) {
  const context = useContext(TextClassContext);
  const Tag = asChild ? SlotText : RNText;
  return <Tag className={cn('text-ink', context, className)} {...props} />;
}

const buttonVariants = cva('min-h-11 shrink-0 flex-row items-center justify-center rounded-lg px-3 py-2', {
  variants: {
    variant: {
      default: 'bg-accent active:opacity-80',
      outline: 'border border-input-line bg-control active:bg-muted',
      ghost: 'active:bg-muted',
      danger: 'bg-warning-bg active:opacity-80',
    },
  },
  defaultVariants: { variant: 'default' },
});
const textVariants = cva('text-center text-sm font-semibold', {
  variants: {
    variant: { default: 'text-accent-ink', outline: 'text-ink', ghost: 'text-ink', danger: 'text-warning' },
  },
  defaultVariants: { variant: 'default' },
});

export function Button({
  className,
  variant,
  disabled,
  ...props
}: ComponentProps<typeof Pressable> & VariantProps<typeof buttonVariants>) {
  return (
    <TextClassContext.Provider value={textVariants({ variant })}>
      <Pressable
        accessibilityRole="button"
        className={cn(buttonVariants({ variant }), disabled && 'opacity-45', className)}
        disabled={disabled}
        {...props}
      />
    </TextClassContext.Provider>
  );
}
export function Input({ className, ...props }: ComponentProps<typeof TextInput>) {
  return (
    <TextInput
      className={cn(
        'min-h-11 min-w-0 rounded-lg border border-input-line bg-control px-3 py-2 text-base text-ink',
        className,
      )}
      placeholderTextColorClassName="accent-subtle"
      {...props}
    />
  );
}
export function Card({ className, style, ...props }: ComponentProps<typeof View>) {
  return (
    <View
      className={cn('rounded-xl border border-line bg-panel', className)}
      style={[{ boxShadow: '0px 1px 3px rgba(0, 0, 0, 0.1)' }, style]}
      {...props}
    />
  );
}
export function Eyebrow({ className, ...props }: ComponentProps<typeof RNText>) {
  return (
    <Text
      className={cn('text-xs font-semibold tracking-wider text-subtle uppercase', className)}
      {...props}
    />
  );
}
