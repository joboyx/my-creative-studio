import { createHash } from 'node:crypto';
import { hostname } from 'node:os';
import { ulid } from 'ulid';
import { readEvents } from './log.js';
import { withLogLock } from './log-lock.js';
import { fold } from './projection.js';
import { type PaidCall, canonicalProvider, checkPaidCall } from './rules/spend.js';
import { type ProductionStop, productionStop } from './rules/stops.js';
import type { EventDataOf, EventOf, KnownEvent } from './schema/event.js';
import { type Refused, type WriterContext, refused, writeEvent } from './writer.js';

/**
 * The money steps of a paid call, shared by `mycs spend` and the paid tools: reserve the worst
 * case under the log lock (the rules and the write are one step), settle what the call cost, or
 * release a call that did not run. A reservation a running tool holds names its process
 * (`owner`); `settleDangling` settles the ones whose process died.
 *
 * @module
 */

/**
 * A paid call to reserve: the rule input, its model and capability for the log, and whether a
 * running process holds it (a paid tool; not `mycs spend reserve`).
 */
export interface ReserveRequest extends PaidCall {
  /**
   * The run of the call.
   */
  run: string;
  /**
   * The model, as the log names it.
   */
  model?: string;
  /**
   * True when this process holds the reservation until it settles or releases it.
   */
  owned?: boolean;
}

/**
 * The owner tag of this process: its pid and a short hash of the machine name (the name itself
 * stays out of the log, which can be shared).
 */
export function processOwner(): { pid: number; host: string } {
  return { pid: process.pid, host: hostHash() };
}

function hostHash(): string {
  return createHash('sha256').update(hostname()).digest('hex').slice(0, 12);
}

/**
 * Reserves money for one paid call. Under the log lock it first settles the dangling
 * reservations of the project (`settleDangling`), then checks the call with `checkPaidCall`
 * against the run state and the provider caps, and writes `spend.reserve` by the studio. Returns
 * the event, or the refusal of the rules.
 */
export function reserveCall(
  context: WriterContext,
  request: ReserveRequest,
): EventOf<'spend.reserve'> | Refused {
  return withLogLock(context.projectDir, () => {
    settleDanglingLocked(context);
    const state = fold(readEvents(context.projectDir), request.run);
    const provider = canonicalProvider(request.provider);
    const decision = checkPaidCall(
      state,
      { ...request, provider },
      context.settings.spend_caps ?? {},
    );
    if (!decision.ok) return refused(decision.code, decision.message);
    const written = writeEvent(context, {
      run: request.run,
      by: 'studio',
      type: 'spend.reserve',
      data: {
        call: `sp_${ulid()}`,
        provider,
        usd: request.usd,
        ...(request.model === undefined ? {} : { model: request.model }),
        ...(request.generation === undefined ? {} : { capability: request.generation.capability }),
        ...(request.owned === true ? { owner: processOwner() } : {}),
      },
    });
    return 'refused' in written ? written : written.event;
  });
}

/**
 * Settles a reserved call and, when spend is then over the budget or another production stop
 * holds, pauses the run as the studio (also over an agent's pause, so only the user resumes a
 * stop). `check` runs first under the same lock (the CLI checks that the call is still
 * reserved) and may throw. Returns the settle event and the stop that paused the run, or null.
 */
export function settleCall(
  context: WriterContext,
  run: string,
  data: EventDataOf<'spend.settle'>,
  check: () => void = () => {},
): { event: EventOf<'spend.settle'>; paused: ProductionStop | null } {
  return withLogLock(context.projectDir, () => {
    check();
    return settleLocked(context, run, data);
  });
}

function settleLocked(
  context: WriterContext,
  run: string,
  data: EventDataOf<'spend.settle'>,
): { event: EventOf<'spend.settle'>; paused: ProductionStop | null } {
  const settled = writeEvent(context, { run, by: 'studio', type: 'spend.settle', data });
  // spend.settle is neither an authority nor a held type, so the writer never refuses it.
  if ('refused' in settled) throw new Error(settled.message);
  const after = fold(readEvents(context.projectDir), run);
  const stop = productionStop(after);
  const userHolds = after.paused && after.pausedBy !== 'agent';
  if (stop === null || userHolds || after.stopped || after.ended) {
    return { event: settled.event, paused: null };
  }
  writeEvent(context, { run, by: 'studio', type: 'run.pause', data: { reason: stop.message } });
  return { event: settled.event, paused: stop };
}

/**
 * Releases a reserved call that did not run, with the reason for the feed. `check` runs first
 * under the same lock and may throw.
 */
export function releaseCall(
  context: WriterContext,
  run: string,
  call: string,
  reason?: string,
  check: () => void = () => {},
): EventOf<'spend.release'> {
  return withLogLock(context.projectDir, () => {
    check();
    const written = writeEvent(context, {
      run,
      by: 'studio',
      type: 'spend.release',
      data: { call, ...(reason === undefined ? {} : { reason }) },
    });
    if ('refused' in written) throw new Error(written.message);
    return written.event;
  });
}

/**
 * Settles every dangling reservation of the project: one that a tool process on this machine
 * held (`owner`) and that is still reserved, while that process no longer runs (it was killed or
 * crashed). Its outcome is unknown (the provider may have charged), so it settles at the reserved
 * worst case, labelled as such; the user can check the provider's dashboard. Reservations with
 * no owner (`mycs spend reserve`) wait for the agent. `mycs run start` and every paid reservation
 * call it. Returns the settled call ids.
 */
export function settleDangling(context: WriterContext): string[] {
  return withLogLock(context.projectDir, () => settleDanglingLocked(context));
}

function settleDanglingLocked(context: WriterContext): string[] {
  const events = readEvents(context.projectDir);
  const host = hostHash();
  const open = new Map<string, EventOf<'spend.reserve'>>();
  for (const event of events) {
    const known = event as KnownEvent;
    if (known.type === 'spend.reserve') open.set(`${known.run}\0${known.data.call}`, known);
    if (known.type === 'spend.settle' || known.type === 'spend.release') {
      open.delete(`${known.run}\0${known.data.call}`);
    }
  }
  const settled: string[] = [];
  for (const reserve of open.values()) {
    const owner = reserve.data.owner;
    if (owner === undefined || owner.host !== host || isRunning(owner.pid)) continue;
    settleLocked(context, reserve.run, {
      call: reserve.data.call,
      usd: reserve.data.usd,
      basis: 'reserved',
      reason: `the process that made the call (pid ${owner.pid}) ended before it settled; the outcome is unknown, so the reserved worst case counts (check the ${reserve.data.provider} dashboard)`,
    });
    settled.push(reserve.data.call);
  }
  return settled;
}

// True when a process with this id runs (a signal-0 probe sends nothing).
function isRunning(pid: number): boolean {
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process runs under another user.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
