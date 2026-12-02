import type { RunState } from '../run-state.js';
import { countsAsAnswer, effectiveGateMode, isPassingAnswer } from './gates.js';

/**
 * Tells whether the promise was swapped and no passing `concept-and-budget` answer (see
 * `isPassingAnswer`; an agent answer at an `ask` gate does not count, see `countsAsAnswer`) came
 * after the latest swap. A swap re-opens the concept and budget: only a
 * fresh pass of that gate clears it.
 */
export function isSwapPending(state: RunState): boolean {
  const swapIndex = state.lastSwapIndex;
  if (swapIndex === null) return false;
  const mode = effectiveGateMode(state, 'concept-and-budget');
  return !state.resolvedGates.some(
    (resolved) =>
      resolved.gate === 'concept-and-budget' &&
      countsAsAnswer(resolved, mode) &&
      isPassingAnswer(resolved.answer) &&
      resolved.index > swapIndex,
  );
}
