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
 * The `Flow:` section of the top-level help: the stages, the gate that guards money, and how the
 * user answers.
 */
export const FLOW_HELP = `
Flow:
  Stages: W0 brief, W1 concept, W2 pre-production, W3 production, W4 post,
  W5 review rounds, W6 delivery, W7 wrap. Enter one with mycs stage <stage>.
  At a gate, ask the user and wait: mycs gate open <gate> --title <question>, then mycs wait.
  The concept-and-budget gate guards money: no paid call (mycs spend reserve) before the
  user approves it.
  Tools: mycs tools lists them; mycs run <tool> makes one asset, records its checks and
  prints {asset_id, path, type, cost_usd, parents, checks}. Bring in a source with
  mycs asset add <file> --licence <id> --source <url|text>.
  A standard or full run needs an independent review (mycs check record --kind reviewed)
  before the final gate.
  How the user answers: in this version, in chat; relay the user's own words with
  mycs gate resolve <gate> <answer> --by user. From the next milestone the user can also
  answer on the studio page.
  Never answer for the user: --by user only relays what the user said.`;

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
    "who acts: agent, or user only when relaying the user's own answer",
  ).choices(['agent', 'user']);
  return required ? option.makeOptionMandatory() : option.default('agent');
}
