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
 * The `Flow:` section of the top-level help: the run loop in order, the gate that guards money,
 * and how the user answers. SKILL.md and workflows/*.md hold the full steps.
 */
export const FLOW_HELP = `
Flow:
  The run loop; SKILL.md and workflows/*.md of the install hold the full steps.
  1. mycs doctor; mycs init <dir>; mycs workflow find --inputs <kinds> --outputs <outputs>
     picks a workflow (or none), mycs workflow show <name> prints it; mycs run start
     --title <title> --size standard --workflow <name>. Start mycs serve in the background
     and give the user its URL.
  2. Enter each stage when its work starts: mycs stage <stage>. Stages: W0 brief,
     W1 concept, W2 pre-production, W3 production, W4 post, W5 review rounds,
     W6 delivery, W7 wrap.
  3. Composed blocks: mycs doc put brief|storyboard <id> --file work/<file>.json.
  4. Sources and tools: mycs asset add <file> --licence <id> --source <url|text>;
     mycs tools lists the tools; mycs run <tool> makes one asset, records its checks and
     prints {asset_id, path, type, cost_usd, parents, checks}. Motion: mycs motion init
     <name> writes Remotion code to edit; mycs run motion.preview shows it on the page at
     once; mycs run motion.render makes the checked video.
  5. Checks: mycs check record --kind looked after you look at a contact sheet. A standard
     or full run needs an independent review (--kind reviewed) before the final gate.
  6. Gates: mycs gate open <gate> --title <question>, then mycs wait (call again on
     "waiting"). The user answers on the studio page, or in chat: relay the user's own
     words with mycs gate resolve <gate> <answer> --by user. While a gate waits, the
     run cannot move past it (exit 3 gate_open).
  7. Deliver and end, after the final gate passes: mycs run deliver.platform, then
     mycs end. The files wait for the user in Results on the page. Then leave one
     mycs wait --timeout 86400 in the background: it prints "notes" when the user asks
     for a change, which opens the job again. Make the next version, answer each note
     with mycs note reply <note> <text> --addressed-in <version>, and run mycs end again.
  A run with a $0 budget (the default) is free and never stops for an approval: each gate
  passes at once ("waiting":false) unless the user set it to ask. Do not ask for a budget
  or an approval; go on, and tell the user when the files are ready.
  Craft: mycs craft show W<n> when a stage starts; before a paid call, the engine note
  that mycs models --json names in "craft"; mycs craft list for the rest.
  The concept-and-budget gate guards money: no paid call (a paid tool, or mycs spend
  reserve) before the user approves it, also after the user raises a $0 budget. The
  budget and the spend_caps of each provider in the home settings are per run.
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
