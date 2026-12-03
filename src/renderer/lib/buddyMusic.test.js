import { afterEach, describe, expect, it, vi } from "vitest";

describe("reportMusic", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules(); });

  async function setup() {
    vi.useFakeTimers();
    const calls = [];
    vi.stubGlobal("fetch", vi.fn((url, options) => { calls.push(JSON.parse(options.body)); return Promise.resolve({}); }));
    const mod = await import("./buddyMusic");
    return { calls, ...mod };
  }

  it("cleans the song title", async () => {
    const { songTitle } = await setup();
    expect(songTitle("Music/Netru Ponavai.mp3")).toBe("Netru Ponavai");
  });

  it("starts the dance and keeps it alive with a heartbeat", async () => {
    const { calls, reportMusic } = await setup();
    reportMusic("page", true, "Music/Netru Ponavai.mp3");
    vi.advanceTimersByTime(120000);
    expect(calls).toEqual([
      { playing: true, title: "Netru Ponavai" },
      { playing: true, title: "Netru Ponavai" },
      { playing: true, title: "Netru Ponavai" },
    ]);
  });

  it("ignores a stop from the player that didn't start the music", async () => {
    const { calls, reportMusic } = await setup();
    reportMusic("page", true, "a.mp3");
    reportMusic("header", false);  // header paused because the page started playing
    reportMusic("page", false);
    expect(calls.map((c) => c.playing)).toEqual([true, false]);
  });
});
