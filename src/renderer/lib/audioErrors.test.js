import { describe, expect, it } from "vitest";
import { mediaErrorMessage, playErrorMessage, unsupportedFormatMessage } from "./audioErrors";

describe("audio error messages", () => {
  it("ignores interrupted playback", () => {
    expect(playErrorMessage({ name: "AbortError" }, null, "a.mp3")).toBeNull();
  });
  it("explains blocked playback", () => {
    expect(playErrorMessage({ name: "NotAllowedError" }, null, "a.mp3")).toMatch(/blocked/);
  });
  it("names the file and type when the format is unsupported", () => {
    expect(playErrorMessage({ name: "NotSupportedError" }, null, "song.wma")).toMatch(/\.wma.*song\.wma/);
  });
  it("flags Apple DRM files", () => {
    expect(unsupportedFormatMessage("track.m4p")).toMatch(/copy-protected/);
  });
  it("reads decode errors from the audio element", () => {
    expect(mediaErrorMessage({ error: { code: 3 } }, "x.m4a")).toMatch(/Apple Lossless/);
    expect(mediaErrorMessage({ error: { code: 1 } }, "x.mp3")).toBeNull();
    expect(mediaErrorMessage({ error: null }, "x.mp3")).toBeNull();
  });
});

describe("supported formats", () => {
  it("does not tell the user to convert an MP3 to MP3", () => {
    expect(unsupportedFormatMessage("Netru Ponavai.mp3")).not.toMatch(/Try MP3/);
    expect(unsupportedFormatMessage("Netru Ponavai.mp3")).toMatch(/import its folder again/);
  });
});
