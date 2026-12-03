import { describe, expect, it } from "vitest";
import { isAudioFile } from "./musicLibrary";

const file = (name, type = "") => ({ name, type });

describe("isAudioFile (MP3 and WAV only)", () => {
  it("accepts mp3 and wav, any letter case", () => {
    expect(isAudioFile(file("song.mp3", "audio/mpeg"))).toBe(true);
    expect(isAudioFile(file("Take 1.WAV", "audio/wav"))).toBe(true);
  });
  it("rejects other audio formats even when the browser calls them audio", () => {
    for (const name of ["a.m4a", "a.flac", "a.ogg", "a.opus", "a.aac", "a.webm", "a.wma"]) {
      expect(isAudioFile(file(name, "audio/whatever"))).toBe(false);
    }
  });
  it("falls back to the MIME type when a file has no extension", () => {
    expect(isAudioFile(file("recording", "audio/mpeg"))).toBe(true);
    expect(isAudioFile(file("recording", "audio/ogg"))).toBe(false);
  });
  it("rejects non-audio files", () => {
    expect(isAudioFile(file("cover.jpg", "image/jpeg"))).toBe(false);
    expect(isAudioFile(null)).toBe(false);
  });
});
