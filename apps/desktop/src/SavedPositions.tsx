import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { messageOf } from '@desk-flow/core';
import type { Snapshot } from '@desk-flow/core';
import { controller } from './platform';
import { Button, Input } from './ui';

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
        <ul className="space-y-1">
          {state.presets.map((preset) => (
            <li key={preset.id} className="flex flex-wrap items-center gap-1">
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
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="text-sm text-warning">
          {error}
        </p>
      )}
    </section>
  );
}
