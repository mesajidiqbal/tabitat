import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../model/types";
import { NOW } from "../testing/fixtures";
import { complete, phaseDurationMs, remainingMs, skip, start } from "./machine";

const p = DEFAULT_SETTINGS.pomodoro; // 25 / 5 / 15, long every 4
const MIN = 60_000;

describe("pomodoro machine", () => {
  it("starts with round 1 work", () => {
    expect(start(p, NOW)).toEqual({ phase: "work", endsAt: NOW + 25 * MIN, round: 1 });
  });

  it("cycles work -> break -> work … -> longBreak and then restarts at round 1", () => {
    const run = (every: number, steps: number) => {
      const cfg = { ...p, roundsBeforeLong: every };
      let s = start(cfg, NOW);
      const seen: string[] = [];
      for (let i = 0; i < steps; i++) {
        s = complete(s, cfg, NOW);
        seen.push(`${s.phase}:${s.round}`);
      }
      return seen;
    };
    expect(run(4, 16)).toEqual([
      "break:1",
      "work:2",
      "break:2",
      "work:3",
      "break:3",
      "work:4",
      "longBreak:4",
      "work:1",
      "break:1",
      "work:2",
      "break:2",
      "work:3",
      "break:3",
      "work:4",
      "longBreak:4",
      "work:1",
    ]);
    expect(run(1, 6)).toEqual([
      "longBreak:1",
      "work:1",
      "longBreak:1",
      "work:1",
      "longBreak:1",
      "work:1",
    ]);
  });

  it("schedules each phase from now", () => {
    const later = NOW + 123;
    expect(complete(start(p, NOW), p, later).endsAt).toBe(later + 5 * MIN);
    expect(complete({ phase: "work", endsAt: 0, round: 4 }, p, later).endsAt).toBe(
      later + 15 * MIN,
    );
    expect(complete({ phase: "longBreak", endsAt: 0, round: 4 }, p, later)).toEqual({
      phase: "work",
      endsAt: later + 25 * MIN,
      round: 1,
    });
  });

  it("lowering roundsBeforeLong mid-cycle takes effect at the next work completion", () => {
    // Round 3 of 4: the setting drops to 2 (already passed), so this work ends in a long break.
    const lowered = { ...p, roundsBeforeLong: 2 };
    const s = complete({ phase: "work", endsAt: 0, round: 3 }, lowered, NOW);
    expect(s).toMatchObject({ phase: "longBreak", round: 3 });
    expect(complete(s, lowered, NOW)).toMatchObject({ phase: "work", round: 1 });
    // Raising it again keeps counting: round 3 of 4 is a short break.
    expect(complete({ phase: "work", endsAt: 0, round: 3 }, p, NOW).phase).toBe("break");
  });

  it("treats roundsBeforeLong < 1 as every round", () => {
    const s = complete({ phase: "work", endsAt: 0, round: 3 }, { ...p, roundsBeforeLong: 0 }, NOW);
    expect(s.phase).toBe("longBreak");
  });

  it("skip is complete", () => {
    expect(skip).toBe(complete);
  });

  it("remainingMs clamps at zero", () => {
    const s = start(p, NOW);
    expect(remainingMs(s, NOW)).toBe(25 * MIN);
    expect(remainingMs(s, NOW + 30 * MIN)).toBe(0);
  });

  it("phaseDurationMs", () => {
    expect(phaseDurationMs("break", p)).toBe(5 * MIN);
  });
});
