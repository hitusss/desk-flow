import type { ComponentProps } from 'react';
import { cva } from 'class-variance-authority';
import type { VariantProps } from 'class-variance-authority';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { Dialog as Primitive, Slot } from 'radix-ui';
import { X } from 'lucide-react';

// Local shadcn/ui primitives, adapted to Desk Flow’s design tokens.
const cn = (...classes: Parameters<typeof clsx>) => twMerge(clsx(...classes));
const buttonVariants = cva(
  'inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4',
  {
    variants: {
      variant: {
        default: 'bg-accent text-accent-ink shadow-xs hover:bg-accent-hover',
        outline: 'border border-input-line bg-control shadow-xs hover:bg-muted',
        ghost: 'hover:bg-muted',
        danger: 'bg-warning-bg text-warning hover:bg-warning-hover',
      },
    },
    defaultVariants: { variant: 'default' },
  },
);
export function Button({
  className,
  variant,
  asChild,
  type = 'button',
  ...props
}: ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Tag = asChild ? Slot.Root : 'button';
  return <Tag type={type} className={cn(buttonVariants({ variant }), className)} {...props} />;
}
export function Input({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input
      className={cn(
        'h-10 w-full min-w-0 rounded-lg border border-input-line bg-control px-3 text-sm text-ink placeholder:text-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
        className,
      )}
      {...props}
    />
  );
}
export function Card({ className, ...props }: ComponentProps<'section'>) {
  return (
    <section className={cn('rounded-xl border border-line bg-panel shadow-card', className)} {...props} />
  );
}
export const Dialog = Primitive.Root;
export const DialogTitle = Primitive.Title;
export const DialogDescription = Primitive.Description;
export function DialogContent({ children, ...props }: ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal>
      <Primitive.Overlay className="fixed inset-0 z-30 bg-scrim" />
      <Primitive.Content
        className="fixed top-1/2 left-1/2 z-40 max-h-[90vh] w-[min(94vw,640px)] -translate-1/2 overflow-y-auto rounded-xl border border-line bg-panel p-6 shadow-xl focus:outline-none"
        {...props}
      >
        {children}
        <Primitive.Close asChild>
          <Button variant="ghost" className="absolute top-3 right-3 px-2.5" aria-label="Close">
            <X />
          </Button>
        </Primitive.Close>
      </Primitive.Content>
    </Primitive.Portal>
  );
}
