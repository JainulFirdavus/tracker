// Turns browser audio failures into messages that say what actually went wrong.
// audio.play() rejects for several unrelated reasons; only some of them are format problems.

function extension(name = "") {
  const match = /\.([a-z0-9]+)$/i.exec(name);
  return match ? match[1].toLowerCase() : "";
}

function isSafari() {
  const agent = globalThis.navigator?.userAgent ?? "";
  return /Safari\//.test(agent) && !/Chrome\/|Chromium\/|Edg\//.test(agent);
}

/** Why this file type can't be played here, with a fix. */
export function unsupportedFormatMessage(name = "this track") {
  const ext = extension(name);
  const label = `"${name}"`;
  if (ext === "m4p") {
    return `${label} is copy-protected (Apple Music / iTunes DRM) and can only be played in Apple's Music app.`;
  }
  if (["ogg", "opus", "webm", "oga"].includes(ext) && isSafari()) {
    return `Safari can't play .${ext} audio (${label}). Open the dashboard in Chrome, or convert the file to MP3 or AAC (.m4a).`;
  }
  if (["m4a", "mp4", "caf"].includes(ext)) {
    return `${label} couldn't be decoded. It is probably Apple Lossless (ALAC), which most browsers can't play. Convert it to AAC or MP3.`;
  }
  if (["mp3", "wav"].includes(ext)) {
    return `${label} couldn't be loaded. MP3 and WAV are supported, so the saved copy may be damaged - remove it and import its folder again.`;
  }
  if (["wma", "aiff", "aif", "ape", "alac"].includes(ext)) {
    return `Browsers can't play .${ext} files (${label}). Convert it to MP3, AAC (.m4a) or FLAC.`;
  }
  return `This browser can't play ${label}${ext ? ` (.${ext})` : ""}. The file may be damaged or use an unusual codec. Try MP3 or AAC (.m4a).`;
}

/** Message for a rejected audio.play() promise, or null when nothing needs to be shown. */
export function playErrorMessage(error, audioElement, name) {
  switch (error?.name) {
    case "AbortError":
      return null; // interrupted by a track change or pause - not a real failure
    case "NotAllowedError":
      return "The browser blocked playback. Click Play again.";
    case "NotSupportedError":
      return unsupportedFormatMessage(name);
    default: {
      const fromElement = mediaErrorMessage(audioElement, name);
      return fromElement ?? `Couldn't play "${name ?? "this track"}": ${error?.message || "unknown error"}.`;
    }
  }
}

/** Message for the <audio> element's own error (fires when loading/decoding fails). */
export function mediaErrorMessage(audioElement, name) {
  const code = audioElement?.error?.code;
  if (!code) return null;
  if (code === 1) return null; // MEDIA_ERR_ABORTED: loading was cancelled on purpose
  if (code === 2) return `A read error stopped "${name ?? "this track"}". Import its folder again.`;
  return unsupportedFormatMessage(name); // 3 = decode error, 4 = source not supported
}

/** Quick check before playing: false when the browser says it definitely can't play this type. */
export function browserCanPlay(mimeType) {
  if (!mimeType || typeof document === "undefined") return true; // unknown type: let the browser try
  return document.createElement("audio").canPlayType(mimeType) !== "";
}
