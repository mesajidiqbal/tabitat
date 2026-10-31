/**
 * Pure pomodoro state machine. The worker persists the state under `pomodoro` and schedules an
 * alarm at `endsAt`; when it fires it calls `complete`.
 */
import type { PomodoroPhase, PomodoroState, Settings } from "../model/types";

export type PomodoroSettings = Settings["pomodoro"];

const MINUTE = 60_000;

export function phaseDurationMs(phase: PomodoroPhase, settings: PomodoroSettings): number {
  switch (phase) {
    case "work":
      return settings.workMin * MINUTE;
    case "break":
      return settings.breakMin * MINUTE;
    case "longBreak":
      return settings.longBreakMin * MINUTE;
  }
}

/** A fresh session: round 1, work phase. */
export function start(settings: PomodoroSettings, now: number): PomodoroState {
  return { phase: "work", endsAt: now + phaseDurationMs("work", settings), round: 1 };
}

/**
 * Advances to the next phase starting at `now`: work -> break, or longBreak once the round has
 * reached `roundsBeforeLong` (>=, so lowering the setting mid-cycle applies at the next work
 * completion); break -> work with round + 1; longBreak -> work with round 1 (a new cycle).
 */
export function complete(
  state: PomodoroState,
  settings: PomodoroSettings,
  now: number,
): PomodoroState {
  if (state.phase === "work") {
    const every = Math.max(1, settings.roundsBeforeLong);
    const phase: PomodoroPhase = state.round >= every ? "longBreak" : "break";
    return { phase, endsAt: now + phaseDurationMs(phase, settings), round: state.round };
  }
  const round = state.phase === "longBreak" ? 1 : state.round + 1;
  return { phase: "work", endsAt: now + phaseDurationMs("work", settings), round };
}

/** Skipping a phase is the same transition as completing it. */
export const skip = complete;

export function remainingMs(state: PomodoroState, now: number): number {
  return Math.max(0, state.endsAt - now);
}
