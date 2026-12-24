import * as Dialog from '@radix-ui/react-dialog';
import { Command as Cmdk } from 'cmdk';
import { useRef } from 'react';
import { type Command, keyLabel } from './commands.js';

const GROUPS: Command['group'][] = [
  'Gate',
  'Review',
  'Library',
  'Pages',
  'Commands',
  'Now',
  'Results',
  'Stages',
  'Runs',
];

/**
 * The command palette: every page command by group, with its key, or the reason it cannot run
 * now. A command runs after the palette closes, so it can move focus.
 */
export function Palette(props: {
  open: boolean;
  commands: readonly Command[];
  mac: boolean;
  onOpenChange: (open: boolean) => void;
  placeholder?: string;
}) {
  const pending = useRef<Command | null>(null);
  return (
    <Dialog.Root open={props.open} onOpenChange={props.onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="pal-overlay" />
        <Dialog.Content
          className="pal"
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            const command = pending.current;
            pending.current = null;
            if (command === null) return;
            event.preventDefault();
            command.run();
          }}
        >
          <Dialog.Title className="sr-only">Command palette</Dialog.Title>
          <Cmdk label="Command palette" loop>
            <Cmdk.Input placeholder={props.placeholder ?? 'Type a command, stage or run'} />
            <Cmdk.List>
              <Cmdk.Empty>No command matches.</Cmdk.Empty>
              {GROUPS.map((group) => {
                const items = props.commands.filter((command) => command.group === group);
                if (items.length === 0) return null;
                return (
                  <Cmdk.Group key={group} heading={group}>
                    {items.map((command) => (
                      <Cmdk.Item
                        key={command.id}
                        value={`${command.title} ${command.id}`}
                        disabled={command.unavailable !== undefined}
                        onSelect={() => {
                          pending.current = command;
                          props.onOpenChange(false);
                        }}
                      >
                        <span>{command.title}</span>
                        {command.unavailable !== undefined ? (
                          <span className="why">{command.unavailable}</span>
                        ) : (
                          command.key !== undefined && (
                            <span className="kbd">{keyLabel(command.key, props.mac)}</span>
                          )
                        )}
                      </Cmdk.Item>
                    ))}
                  </Cmdk.Group>
                );
              })}
            </Cmdk.List>
          </Cmdk>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * Asks before the run stops: a stop is not undone from the page.
 */
export function StopConfirm(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStop: () => void;
}) {
  return (
    <Dialog.Root open={props.open} onOpenChange={props.onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="pal-overlay" />
        <Dialog.Content className="confirm" aria-describedby="stop-text">
          <Dialog.Title>Stop the run?</Dialog.Title>
          <p id="stop-text">
            The studio refuses new paid calls in a stopped run, and the page cannot undo a stop.
          </p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Dialog.Close asChild>
              <button type="button" className="btn">
                Keep running
              </button>
            </Dialog.Close>
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                props.onOpenChange(false);
                props.onStop();
              }}
            >
              Stop the run
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
