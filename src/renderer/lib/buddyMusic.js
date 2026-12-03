// Tells JS Buddy when music plays in the dashboard, so it shows its dancing face.
// Both players (Music page and the header mini-player) report here; only the player that
// started the music can stop the dance, so one pausing because the other started doesn't stop it.
let owner = null;
let heartbeat = null;

function send(playing, title) {
  fetch("/api/buddy/music", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ playing, title }),
  }).catch(() => {
    /* buddy offline or not set up - music keeps playing normally */
  });
}

export function songTitle(name = "") {
  return name.split("/").pop().replace(/\.[^.]+$/, "");  // "Music/Netru Ponavai.mp3" -> "Netru Ponavai"
}

export function reportMusic(source, playing, name) {
  if (playing) {
    owner = source;
    const title = songTitle(name);
    clearInterval(heartbeat);
    send(true, title);
    heartbeat = setInterval(() => send(true, title), 60000);  // the buddy stops by itself without this
  } else if (owner === source) {
    owner = null;
    clearInterval(heartbeat);
    heartbeat = null;
    send(false, "");
  }
}
