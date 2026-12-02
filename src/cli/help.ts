import { type Command, Help, Option } from 'commander';

/*
 * The help of the top-level command lists every leaf command (`run start`, `gate open`), not the
 * groups, so one `mycs --help` shows all an agent can do. The flag is set only while the help
 * text is built: the unknown-command suggestions still use the plain list.
 */
type FlatHelp = Help & { flatten?: boolean };

/**
 * Help settings for the top-level command: a flat list of every command with its one-line
 * description, and `<group> <command>` terms for nested commands.
 */
export const flatHelp: Partial<Help> = {
  formatHelp(this: FlatHelp, command: Command, helper: Help): string {
    this.flatten = command.parent === null;
    return Help.prototype.formatHelp.call(this, command, helper);
  },
  visibleCommands(this: FlatHelp, command: Command): Command[] {
    const own = Help.prototype.visibleCommands.call(this, command);
    if (this.flatten !== true || command.parent !== null) return own;
    return own.flatMap((sub) =>
      sub.commands.length === 0
        ? [sub]
        : Help.prototype.visibleCommands.call(this, sub).filter((leaf) => leaf.name() !== 'help'),
    );
  },
  subcommandTerm(this: FlatHelp, command: Command): string {
    const term = Help.prototype.subcommandTerm.call(this, command);
    const group = command.parent;
    return group?.parent ? `${group.name()} ${term}` : term;
  },
};

/**
 * Adds an `Example:` section to a command's help.
 */
export function example(command: Command, ...lines: string[]): Command {
  return command.addHelpText(
    'after',
    `\nExample:\n${lines.map((line) => `  $ ${line}`).join('\n')}`,
  );
}

/**
 * The `--by agent|user` option, for commands where the user may act through the agent. It
 * defaults to `agent`; with `required`, it has no default and must be given (a gate answer must
 * say who decided).
 */
export function byOption(required = false): Option {
  const option = new Option(
    '--by <who>',
    'who acts: the agent, or the user through the agent',
  ).choices(['agent', 'user']);
  return required ? option.makeOptionMandatory() : option.default('agent');
}
