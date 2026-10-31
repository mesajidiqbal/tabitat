import { describe, expect, it, vi } from "vitest";
import { type PresenceDeps, startSidePanelPresence } from "./presence";

function fakePort() {
  const msg: Array<(m: unknown) => void> = [];
  const disc: Array<() => void> = [];
  return {
    sent: [] as unknown[],
    port: {
      onMessage: { addListener: (f: (m: unknown) => void) => msg.push(f) },
      onDisconnect: { addListener: (f: () => void) => disc.push(f) },
      postMessage(m: unknown) {
        (this as unknown as { sent: unknown[] }).sent?.push(m);
      },
    },
    msg,
    disc,
  };
}

describe("startSidePanelPresence", () => {
  it("announces its window, closes on request, reconnects on disconnect", async () => {
    const ports: ReturnType<typeof fakePort>[] = [];
    const posted: unknown[] = [];
    const timers: Array<() => void> = [];
    const close = vi.fn();
    const deps: PresenceDeps = {
      connect: () => {
        const p = fakePort();
        p.port.postMessage = (m: unknown) => void posted.push(m);
        ports.push(p);
        return p.port as unknown as chrome.runtime.Port;
      },
      currentWindowId: async () => 7,
      close,
      setTimeout: (fn) => void timers.push(fn),
    };
    startSidePanelPresence(deps);
    await Promise.resolve();
    await Promise.resolve();
    expect(posted).toEqual([{ windowId: 7 }]);
    ports[0]?.msg[0]?.({ type: "close" });
    expect(close).toHaveBeenCalledOnce();
    ports[0]?.disc[0]?.();
    expect(timers).toHaveLength(1);
    timers[0]?.();
    expect(ports).toHaveLength(2);
  });
});
