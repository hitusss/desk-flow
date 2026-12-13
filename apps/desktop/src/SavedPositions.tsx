import { useState } from 'react';
import type { ReactNode } from 'react';
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { restrictToParentElement, restrictToVerticalAxis } from '@dnd-kit/modifiers';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, Plus, Trash2 } from 'lucide-react';
import { messageOf } from '@desk-flow/core';
import type { Preset, Snapshot } from '@desk-flow/core';
import { controller } from './platform';
import { Button, Input } from './ui';

function PositionRow({
  preset,
  showHandle,
  disabled,
  children,
}: {
  preset: Preset;
  showHandle: boolean;
  disabled: boolean;
  children: ReactNode;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: preset.id, disabled });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex flex-wrap items-center gap-1 rounded-lg ${isDragging ? 'relative z-10 bg-panel shadow-lg' : ''}`}
    >
      {showHandle && (
        <Button
          ref={setActivatorNodeRef}
          variant="ghost"
          className="cursor-grab touch-none px-2 text-subtle active:cursor-grabbing"
          disabled={disabled}
          {...attributes}
          {...listeners}
          aria-label={`Reorder ${preset.name}`}
          title="Drag to reorder"
        >
          <GripVertical />
        </Button>
      )}
      {children}
    </li>
  );
}

export function SavedPositions({
  state,
  canMove,
  move,
}: {
  state: Snapshot;
  canMove: boolean;
  move: (height: number) => void;
}) {
  const [name, setName] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState<string>();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const canReorder = canMove && !state.saving && !deleting;
  return (
    <section className="space-y-2 border-t border-line pt-4" aria-label="Saved positions">
      <div className="flex items-center justify-between gap-2">
        <p className="eyebrow">Saved positions</p>
        {state.device && !adding && (
          <Button
            variant="outline"
            disabled={!canMove || !state.libraryReady || state.saving}
            onClick={() => {
              setError('');
              setAdding(true);
            }}
          >
            <Plus /> Save current height
          </Button>
        )}
      </div>
      {!state.device ? (
        <p className="text-sm text-subtle">Connect a desk to use your saved positions.</p>
      ) : (
        state.presets.length === 0 &&
        !adding && <p className="text-sm text-subtle">No saved positions for this desk yet.</p>
      )}
      {adding && (
        <form
          className="space-y-2"
          onSubmit={async (event) => {
            event.preventDefault();
            setError('');
            try {
              await controller.savePosition(name);
              setName('');
              setAdding(false);
            } catch (cause) {
              setError(messageOf(cause));
            }
          }}
        >
          <label className="grid gap-1 text-sm font-semibold">
            Position name
            <Input
              autoFocus
              required
              maxLength={80}
              placeholder="e.g. Writing"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <p className="text-xs text-subtle">Save reads the desk’s current height.</p>
          <div className="flex gap-2">
            <Button
              variant="ghost"
              disabled={state.saving}
              onClick={() => {
                setName('');
                setError('');
                setAdding(false);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!canMove || state.saving}>
              Save position
            </Button>
          </div>
        </form>
      )}
      {state.presets.length > 0 && (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={[restrictToVerticalAxis, restrictToParentElement]}
          onDragEnd={({ active, over }) => {
            if (!canReorder || !over || active.id === over.id) return;
            setError('');
            void controller
              .reorderPosition(String(active.id), String(over.id))
              .catch((cause) => setError(messageOf(cause)));
          }}
        >
          <SortableContext items={state.presets.map(({ id }) => id)} strategy={verticalListSortingStrategy}>
            <ul className="space-y-1">
              {state.presets.map((preset) => (
                <PositionRow
                  key={preset.id}
                  preset={preset}
                  showHandle={state.presets.length > 1}
                  disabled={!canReorder}
                >
                  <Button
                    className="min-w-0 flex-1 justify-between"
                    variant="outline"
                    disabled={!canMove}
                    onClick={() => move(preset.heightCm)}
                  >
                    <span className="truncate">{preset.name}</span>
                    <span className="shrink-0 text-xs text-subtle">{preset.heightCm} cm</span>
                  </Button>
                  {deleting === preset.id ? (
                    <>
                      <Button variant="ghost" onClick={() => setDeleting(undefined)}>
                        Cancel
                      </Button>
                      <Button
                        variant="danger"
                        disabled={state.saving}
                        onClick={async () => {
                          setError('');
                          try {
                            await controller.deletePosition(preset.id);
                            setDeleting(undefined);
                          } catch (cause) {
                            setError(messageOf(cause));
                          }
                        }}
                      >
                        Delete
                      </Button>
                    </>
                  ) : (
                    <Button
                      variant="ghost"
                      aria-label={`Delete ${preset.name}`}
                      disabled={state.saving}
                      onClick={() => {
                        setError('');
                        setDeleting(preset.id);
                      }}
                    >
                      <Trash2 />
                    </Button>
                  )}
                </PositionRow>
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      )}
      {error && (
        <p role="alert" className="text-sm text-warning">
          {error}
        </p>
      )}
    </section>
  );
}
