import { useEffect, useRef } from "react";

// Live preview of JS Buddy's glowing-eye face (a browser version of firmware faces.cpp drawGlowFace).
const SHAPES = {
  //           w     h     r     tIn   tOut  bot   lookX lookY  colour
  neutral:    [1.00, 1.00, 0.35, 0.00, 0.00, 0.00, 0, 0, [60, 220, 255]],
  happy:      [1.05, 0.95, 0.45, 0.00, 0.00, 0.55, 0, 0, [80, 230, 255]],
  laugh:      [1.10, 0.80, 0.45, 0.00, 0.00, 0.70, 0, -0.1, [90, 235, 255]],
  sad:        [0.95, 0.80, 0.35, 0.05, 0.40, 0.00, 0, 0.35, [80, 150, 255]],
  cry:        [0.95, 0.80, 0.35, 0.05, 0.45, 0.00, 0, 0.35, [90, 160, 255]],
  angry:      [1.00, 0.85, 0.25, 0.50, 0.05, 0.00, 0, 0.05, [255, 90, 40]],
  spooky:     [1.00, 0.90, 0.20, 0.55, 0.00, 0.10, 0, 0.05, [255, 140, 0]],
  surprised:  [1.10, 1.20, 0.50, 0.00, 0.00, 0.00, 0, -0.1, [120, 240, 255]],
  sleepy:     [1.05, 0.95, 0.35, 0.62, 0.62, 0.10, 0, 0.30, [70, 170, 200]],
  thinking:   [0.95, 0.95, 0.35, 0.15, 0.00, 0.00, 0.55, -0.45, [80, 220, 255]],
  shy:        [0.95, 0.75, 0.45, 0.00, 0.00, 0.35, 0.2, 0.45, [255, 150, 200]],
  suspicious: [1.05, 0.95, 0.25, 0.48, 0.48, 0.12, 0, 0, [120, 230, 200]],
  cool:       [1.10, 0.85, 0.30, 0.00, 0.00, 0.00, 0, 0, [60, 220, 255]],
  wink:       [1.00, 1.00, 0.35, 0.00, 0.00, 0.00, 0, 0, [80, 230, 255]],
  love:       [1.00, 1.00, 0.35, 0.00, 0.00, 0.00, 0, 0, [255, 90, 150]],
  excited:    [1.00, 1.00, 0.35, 0.00, 0.00, 0.00, 0, 0, [255, 210, 60]],
  dizzy:      [1.00, 1.00, 0.35, 0.00, 0.00, 0.00, 0, 0, [180, 120, 255]],
  gift:       [1.00, 1.00, 0.35, 0.00, 0.00, 0.00, 0, 0, [255, 80, 80]],
};

const ease = (cur, target, dt, tau) => cur + (target - cur) * (1 - Math.exp(-dt / tau));

function roundedRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function heartPath(ctx, x, y, r) {
  ctx.beginPath();
  ctx.moveTo(x, y + r * 0.9);
  ctx.bezierCurveTo(x - r * 1.6, y - r * 0.2, x - r * 0.6, y - r * 1.3, x, y - r * 0.45);
  ctx.bezierCurveTo(x + r * 0.6, y - r * 1.3, x + r * 1.6, y - r * 0.2, x, y + r * 0.9);
  ctx.closePath();
}

function starPath(ctx, x, y, r, rot) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (rot + i * 36) * (Math.PI / 180), rr = i % 2 ? r * 0.45 : r;
    ctx[i ? "lineTo" : "moveTo"](x + rr * Math.sin(a), y - rr * Math.cos(a));
  }
  ctx.closePath();
}

export function BuddyFacePreview({ mood = "neutral", size = 240, label }) {
  const canvas = useRef(null);
  const moodRef = useRef(mood);
  moodRef.current = SHAPES[mood] ? mood : "neutral";

  useEffect(() => {
    const ctx = canvas.current.getContext("2d");
    const off = document.createElement("canvas");
    off.width = off.height = 240;
    const octx = off.getContext("2d");
    const st = { s: [...SHAPES.neutral.slice(0, 8), ...SHAPES.neutral[8]], last: performance.now(), blinkAt: 0, nextBlink: 1500,
      look: [0, 0], lookT: [0, 0], nextLook: 0, mood: "neutral", since: 0 };
    let frame;

    function eye(c, cx, cy, w, h, r, tIn, tOut, bot, left) {
      c.save();
      roundedRect(c, cx - w / 2, cy - h / 2, w, h, r);
      c.fill();
      c.globalCompositeOperation = "destination-out";
      if (tIn > 0.01 || tOut > 0.01) {  // angled lid
        const innerX = left ? cx + w / 2 : cx - w / 2, outerX = left ? cx - w / 2 : cx + w / 2;
        c.beginPath();
        c.moveTo(outerX - (left ? 4 : -4), cy - h / 2 - 4);
        c.lineTo(innerX + (left ? 4 : -4), cy - h / 2 - 4);
        c.lineTo(innerX + (left ? 4 : -4), cy - h / 2 + tIn * h);
        c.lineTo(outerX - (left ? 4 : -4), cy - h / 2 + tOut * h);
        c.closePath();
        c.fill();
      }
      if (bot > 0.01) {  // smile cut
        const R = w * 0.75;
        c.beginPath();
        c.arc(cx, cy + h / 2 - bot * h + R, R, 0, Math.PI * 2);
        c.fill();
      }
      c.restore();
    }

    function draw(now) {
      const m = moodRef.current;
      const dt = Math.min(200, now - st.last);
      st.last = now;
      if (m !== st.mood) { st.mood = m; st.since = now; }
      const t = now / 1000, since = (now - st.since) / 1000;
      const target = SHAPES[m];
      for (let i = 0; i < 8; i++) st.s[i] = ease(st.s[i], target[i], dt, i >= 6 ? 160 : 110);
      for (let i = 0; i < 3; i++) st.s[8 + i] = ease(st.s[8 + i], target[8][i], dt, 200);
      const [w, h, r, tIn, tOut, bot, lookX, lookY] = st.s;
      const color = `rgb(${st.s[8] | 0}, ${st.s[9] | 0}, ${st.s[10] | 0})`;

      if (now > st.nextLook) {
        const wander = ["neutral", "happy", "shy", "surprised"].includes(m) && Math.random() > 0.4;
        st.lookT = wander ? [Math.random() * 1.1 - 0.55, Math.random() * 0.7 - 0.35] : [0, 0];
        st.nextLook = now + 1300 + Math.random() * 2500;
      }
      if (m === "suspicious") st.lookT = [Math.sin(t * 0.9) > 0 ? 0.55 : -0.55, 0];
      st.look = st.look.map((v, i) => ease(v, st.lookT[i], dt, 55));
      if (now > st.nextBlink) { st.blinkAt = now; st.nextBlink = now + (Math.random() < 0.18 ? 260 : 2500 + Math.random() * 3500); }
      const bp = (now - st.blinkAt) / 170, blink = bp < 1 ? 1 - Math.sin(bp * Math.PI) * 0.95 : 1;

      const S = 1.12, breathe = 1 + 0.018 * Math.sin(t * 1.6);
      let shake = 0, bounce = 0;
      if (m === "laugh") { shake = Math.sin(t * 22) * 2.5; bounce = -Math.abs(Math.sin(t * 7)) * 4; }
      if (["happy", "excited", "gift"].includes(m)) bounce = -Math.abs(Math.sin(t * 4)) * 3;
      if (m === "angry") shake = Math.sin(t * 40) * 0.8;
      const cx = 120, cy = 120, D = 44 * S;
      const lx = (lookX + st.look[0]) * 16 * S + shake, ly = (lookY + st.look[1]) * 10 * S + bounce;
      const ew = 52 * S * w * breathe, eh = 57 * S * h * breathe;

      ctx.clearRect(0, 0, 240, 240);
      ctx.fillStyle = "#000";
      ctx.beginPath();
      ctx.arc(120, 120, 120, 0, Math.PI * 2);
      ctx.fill();
      octx.clearRect(0, 0, 240, 240);
      octx.fillStyle = color;
      octx.strokeStyle = color;
      octx.lineCap = "round";

      for (const side of [-1, 1]) {
        const left = side < 0, ex = cx + side * D + lx, ey = cy + ly, hb = eh * (m === "sleepy" ? blink * 0.95 : blink);
        if (m === "love") { heartPath(octx, ex, ey, 22 * S * (1 + 0.12 * Math.abs(Math.sin(t * 3.2)) ** 6)); octx.fill(); continue; }
        if (m === "excited") { starPath(octx, ex, ey, 24 * S, t * 60 * side); octx.fill(); continue; }
        if (m === "dizzy") {
          octx.lineWidth = 3.2 * S;
          octx.beginPath();
          for (let k = 0; k <= 80; k++) {
            const a = k * 0.23 + t * 5.6 * side, rr = (2 + k * 0.24) * S;
            octx[k ? "lineTo" : "moveTo"](ex + rr * Math.cos(a), ey + rr * Math.sin(a));
          }
          octx.stroke();
          continue;
        }
        if (m === "gift") {
          octx.fillStyle = "#e63c46"; octx.fillRect(ex - 18 * S, ey - 8 * S, 36 * S, 24 * S);
          octx.fillStyle = "#ff5a5a"; octx.fillRect(ex - 21 * S, ey - 14 * S, 42 * S, 9 * S);
          octx.fillStyle = "#50dc78"; octx.fillRect(ex - 3 * S, ey - 14 * S, 6 * S, 30 * S);
          octx.fillStyle = "#ffd65a"; octx.beginPath(); octx.arc(ex - 6 * S, ey - 17 * S, 5 * S, 0, 7); octx.arc(ex + 6 * S, ey - 17 * S, 5 * S, 0, 7); octx.fill();
          octx.fillStyle = color;
          continue;
        }
        if (m === "laugh" || (m === "wink" && !left)) {
          octx.lineWidth = 7 * S;
          octx.beginPath();
          octx.arc(ex, ey + ew * 0.22, ew * 0.4, Math.PI * 1.15, Math.PI * 1.85);
          octx.stroke();
          continue;
        }
        if (hb < 3) { octx.lineWidth = 4 * S; octx.beginPath(); octx.moveTo(ex - ew / 2 + 3, ey); octx.lineTo(ex + ew / 2 - 3, ey); octx.stroke(); continue; }
        eye(octx, ex, ey, ew, hb, r * Math.min(ew, hb), tIn, tOut, bot, left);
      }
      if (m === "cry") {
        for (const side of [-1, 1]) for (let k = 0; k < 2; k++) {
          const p = (t * 0.9 + k * 0.5) % 1;
          octx.globalAlpha = 1 - p * 0.7;
          octx.beginPath();
          octx.arc(cx + side * (D + 10 * S) + lx, cy + ly + 22 * S + p * 46 * S, 3.4 * S, 0, 7);
          octx.fill();
          octx.globalAlpha = 1;
        }
      }
      // glow: the whole shape layer drawn with a bloom
      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = 16;
      ctx.drawImage(off, 0, 0);
      ctx.shadowBlur = 6;
      ctx.drawImage(off, 0, 0);
      ctx.restore();

      if (m === "cool") {
        const drop = Math.min(1, since / 0.35), gh = eh + 14 * S, gw = ew + 14 * S, gy = cy + ly - gh / 2 + (1 - drop) * -60;
        for (const side of [-1, 1]) {
          const gx = cx + side * D + lx;
          ctx.fillStyle = "#0e1016";
          ctx.strokeStyle = color;
          ctx.lineWidth = 1;
          roundedRect(ctx, gx - gw / 2, gy, gw, gh, 13 * S);
          ctx.fill();
          ctx.stroke();
          ctx.strokeStyle = "rgba(120,220,255,.5)";
          ctx.lineWidth = 3;
          ctx.beginPath(); ctx.moveTo(gx - gw * 0.3, gy + gh * 0.75); ctx.lineTo(gx - gw * 0.08, gy + gh * 0.2); ctx.stroke();
        }
        ctx.fillStyle = "#0e1016";
        ctx.fillRect(cx - D + lx + gw / 2, gy + 8 * S, 2 * D - gw, 4 * S);
      }
      if (m === "shy") for (const side of [-1, 1]) {
        const g = ctx.createRadialGradient(cx + side * (D + 6 * S) + lx, cy + ly + 40 * S, 0, cx + side * (D + 6 * S) + lx, cy + ly + 40 * S, 16 * S);
        g.addColorStop(0, "rgba(255,110,160,.75)"); g.addColorStop(1, "rgba(255,110,160,0)");
        ctx.fillStyle = g;
        ctx.fillRect(cx + side * (D + 6 * S) + lx - 18 * S, cy + ly + 22 * S, 36 * S, 36 * S);
      }
      if (m === "sleepy") {
        ctx.fillStyle = color;
        for (let k = 0; k < 2; k++) {
          const p = (t * 0.45 + k * 0.5) % 1;
          ctx.globalAlpha = 1 - p;
          ctx.font = `bold ${12 + k * 5}px sans-serif`;
          ctx.fillText("z", cx + D + 34 * S + k * 10 * S, cy - 30 * S - p * 34 * S);
          ctx.globalAlpha = 1;
        }
      }
      if (m === "thinking") {
        ctx.fillStyle = color;
        for (let k = 0; k < Math.floor(now / 380) % 4; k++) { ctx.beginPath(); ctx.arc(cx + D + 30 * S + k * 9 * S, cy - 44 * S, 3 * S, 0, 7); ctx.fill(); }
      }
      frame = requestAnimationFrame(draw);
    }
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div className="buddy-device" style={{ width: size + 36 }}>
      <div className="buddy-device-screen">
        <canvas ref={canvas} width={240} height={240} style={{ width: size, height: size }} aria-label={`JS Buddy preview: ${mood}`} role="img" />
      </div>
      {label && <p className="buddy-device-label">{label}</p>}
    </div>
  );
}
