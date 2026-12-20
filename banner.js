// ─────────────────────────────────────────────────────────────────────────
// banner.js — Tema "Neon Tech" (biru-cyan-hijau), terinspirasi dari poster
// "WEB TO APK — TOOL BY ZIPERR": gradient biru diagonal, pola halftone,
// garis hexagon neon cyan, ikon-ikon outline melayang, teks tebal gradient
// hijau-putih dengan outline gelap.
//
// Dipakai buat 3 banner: welcome (user baru join), build (hasil build apk),
// dan ping (dashboard performa bot, dengan speedometer buat CPU).
// ─────────────────────────────────────────────────────────────────────────

let CanvasLib;
try {
  CanvasLib = require("@napi-rs/canvas");
} catch (_) {
  CanvasLib = null;
}
const { createCanvas, loadImage, GlobalFonts } = CanvasLib || {};

// ── Palet warna tema (dari referensi poster) ────────────────────────────
const PALETTE = {
  bgBlueDark: "#0b3d91",
  bgBlueMid: "#1565d8",
  bgBlueLight: "#2f9bff",
  white: "#f2fbff",
  neonCyan: "#4de8ff",
  neonGreen: "#7CFF6B",
  neonGreenDark: "#1f8a3c",
  textDark: "#052a52",
  gaugeGreen: "#39ff6a",
  gaugeYellow: "#ffe14d",
  gaugeRed: "#ff4d4d",
};

// ── Helper dasar ─────────────────────────────────────────────────────────
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Background utama: gradient biru + stripe diagonal putih tipis + halftone dots
function drawNeonBackground(ctx, W, H, seed = 1) {
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, PALETTE.bgBlueDark);
  g.addColorStop(0.55, PALETTE.bgBlueMid);
  g.addColorStop(1, PALETTE.bgBlueLight);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.globalAlpha = 0.10;
  ctx.fillStyle = "#ffffff";
  const stripeW = W * 0.22;
  for (let i = -2; i < 4; i++) {
    ctx.beginPath();
    const x0 = i * stripeW * 1.6;
    ctx.moveTo(x0, 0);
    ctx.lineTo(x0 + stripeW, 0);
    ctx.lineTo(x0 + stripeW - H * 0.5, H);
    ctx.lineTo(x0 - H * 0.5, H);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  ctx.save();
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = "#ffffff";
  const dotArea = (ox, oy, w, h, spacing) => {
    for (let y = oy; y < oy + h; y += spacing) {
      for (let x = ox; x < ox + w; x += spacing) {
        const r = 1.4 + ((x * 7 + y * 13 + seed) % 5) * 0.25;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  };
  dotArea(0, H * 0.55, W * 0.22, H * 0.45, 9);
  dotArea(W * 0.86, 0, W * 0.14, H * 0.35, 9);
  ctx.restore();

  ctx.save();
  ctx.globalAlpha = 0.35;
  ctx.strokeStyle = PALETTE.neonCyan;
  ctx.lineWidth = 2;
  const hex = (cx, cy, r) => {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i - Math.PI / 6;
      const px = cx + r * Math.cos(a), py = cy + r * Math.sin(a);
      i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
  };
  hex(W * 0.5, H * 0.22, H * 0.34);
  ctx.beginPath();
  ctx.moveTo(W * 0.08, H * 0.42);
  ctx.lineTo(W * 0.22, H * 0.18);
  ctx.lineTo(W * 0.4, H * 0.18);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(W * 0.62, H * 0.15);
  ctx.lineTo(W * 0.8, H * 0.32);
  ctx.lineTo(W * 0.94, H * 0.32);
  ctx.stroke();
  ctx.restore();

  ctx.save();
  const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.2, W / 2, H / 2, W * 0.7);
  vg.addColorStop(0, "rgba(0,0,0,0)");
  vg.addColorStop(1, "rgba(2,10,30,0.35)");
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

function drawGlow(ctx, color, blur, fn) {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  fn();
  ctx.restore();
}

function iconLightning(ctx, x, y, s, color = PALETTE.neonCyan) {
  drawGlow(ctx, color, 14, () => {
    ctx.beginPath();
    ctx.moveTo(x + s * 0.55, y);
    ctx.lineTo(x + s * 0.15, y + s * 0.55);
    ctx.lineTo(x + s * 0.4, y + s * 0.55);
    ctx.lineTo(x + s * 0.1, y + s);
    ctx.lineTo(x + s * 0.65, y + s * 0.4);
    ctx.lineTo(x + s * 0.4, y + s * 0.4);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  });
}

function iconAtom(ctx, x, y, r, color = PALETTE.neonCyan) {
  drawGlow(ctx, color, 12, () => {
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, r * 0.09);
    for (const rot of [0, 60, 120]) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((rot * Math.PI) / 180);
      ctx.beginPath();
      ctx.ellipse(0, 0, r, r * 0.42, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(x, y, r * 0.16, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  });
}

function iconRocket(ctx, x, y, s, color = PALETTE.neonCyan) {
  drawGlow(ctx, color, 12, () => {
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, s * 0.06);
    ctx.beginPath();
    ctx.moveTo(x, y - s * 0.5);
    ctx.quadraticCurveTo(x + s * 0.35, y - s * 0.1, x + s * 0.22, y + s * 0.35);
    ctx.lineTo(x - s * 0.22, y + s * 0.35);
    ctx.quadraticCurveTo(x - s * 0.35, y - s * 0.1, x, y - s * 0.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y - s * 0.05, s * 0.1, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - s * 0.22, y + s * 0.2);
    ctx.lineTo(x - s * 0.42, y + s * 0.42);
    ctx.moveTo(x + s * 0.22, y + s * 0.2);
    ctx.lineTo(x + s * 0.42, y + s * 0.42);
    ctx.stroke();
  });
}

function iconSpark(ctx, x, y, s, color = PALETTE.neonGreen) {
  drawGlow(ctx, color, 10, () => {
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, s * 0.14);
    ctx.lineCap = "round";
    for (const a of [0, 90, 45, 135]) {
      const rad = (a * Math.PI) / 180;
      ctx.beginPath();
      ctx.moveTo(x - Math.cos(rad) * s, y - Math.sin(rad) * s);
      ctx.lineTo(x + Math.cos(rad) * s, y + Math.sin(rad) * s);
      ctx.stroke();
    }
  });
}

function scatterIcons(ctx, W, H) {
  iconLightning(ctx, W * 0.60, H * 0.06, H * 0.16, PALETTE.neonCyan);
  iconAtom(ctx, W * 0.90, H * 0.28, H * 0.09, PALETTE.neonCyan);
  iconAtom(ctx, W * 0.10, H * 0.68, H * 0.075, PALETTE.neonCyan);
  iconRocket(ctx, W * 0.88, H * 0.78, H * 0.16, PALETTE.neonCyan);
  iconSpark(ctx, W * 0.06, H * 0.14, H * 0.03, PALETTE.neonGreen);
  iconSpark(ctx, W * 0.95, H * 0.60, H * 0.025, PALETTE.neonGreen);
}

function drawBadgeTag(ctx, text, cx, y) {
  ctx.font = "700 22px sans-serif";
  const padX = 22;
  const w = ctx.measureText(text.toUpperCase()).width + padX * 2;
  const h = 42;
  const x = cx - w / 2;
  ctx.save();
  ctx.fillStyle = "rgba(3, 20, 45, 0.75)";
  roundRect(ctx, x, y, w, h, 8);
  ctx.fill();
  ctx.strokeStyle = PALETTE.neonCyan;
  ctx.lineWidth = 2;
  roundRect(ctx, x, y, w, h, 8);
  ctx.stroke();
  ctx.fillStyle = PALETTE.white;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text.toUpperCase(), cx, y + h / 2 + 1);
  ctx.restore();
}

function drawPosterTitle(ctx, lines, cx, topY, opts = {}) {
  const {
    fontSize = 100,
    lineHeight = fontSize * 0.92,
    skew = -0.06,
    outlineColor = "#052a1a",
    outlineWidth = fontSize * 0.11,
  } = opts;

  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `900 ${fontSize}px sans-serif`;

  lines.forEach((line, i) => {
    const y = topY + i * lineHeight;
    ctx.save();
    ctx.translate(cx, y);
    ctx.transform(1, 0, skew, 1, 0, 0);

    ctx.fillStyle = outlineColor;
    const off = outlineWidth * 0.18;
    for (const [dx, dy] of [[-off, -off], [off, -off], [-off, off], [off, off], [0, -off], [0, off], [-off, 0], [off, 0]]) {
      ctx.fillText(line, dx, dy);
    }

    const grad = ctx.createLinearGradient(0, -fontSize / 2, 0, fontSize / 2);
    grad.addColorStop(0, PALETTE.white);
    grad.addColorStop(0.55, PALETTE.neonGreen);
    grad.addColorStop(1, PALETTE.neonGreenDark);
    ctx.fillStyle = grad;
    ctx.fillText(line, 0, 0);
    ctx.restore();
  });
  ctx.restore();
}

async function drawAvatar(ctx, photoBuffer, cx, cy, radius, ringColor = PALETTE.neonCyan) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  if (photoBuffer) {
    try {
      const img = await loadImage(photoBuffer);
      ctx.drawImage(img, cx - radius, cy - radius, radius * 2, radius * 2);
    } catch (_) {
      drawAvatarPlaceholder(ctx, cx, cy, radius);
    }
  } else {
    drawAvatarPlaceholder(ctx, cx, cy, radius);
  }
  ctx.restore();

  drawGlow(ctx, ringColor, 20, () => {
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.lineWidth = 6;
    ctx.strokeStyle = ringColor;
    ctx.stroke();
  });
}

function drawAvatarPlaceholder(ctx, cx, cy, r) {
  const g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  g.addColorStop(0, PALETTE.bgBlueLight);
  g.addColorStop(1, PALETTE.neonGreenDark);
  ctx.fillStyle = g;
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  ctx.fillStyle = "#fff";
  ctx.font = `bold ${r}px sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("?", cx, cy + r * 0.08);
}

function fitText(ctx, text, maxWidth, baseSize, weight = "900") {
  let size = baseSize;
  ctx.font = `${weight} ${size}px sans-serif`;
  while (ctx.measureText(text).width > maxWidth && size > 18) {
    size -= 2;
    ctx.font = `${weight} ${size}px sans-serif`;
  }
  return size;
}

function truncate(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + "…").width > maxWidth) t = t.slice(0, -1);
  return t + "…";
}

function drawStatBox(ctx, x, y, w, h, label, value, color) {
  ctx.save();
  ctx.fillStyle = "rgba(3, 20, 45, 0.55)";
  roundRect(ctx, x, y, w, h, 14);
  ctx.fill();
  ctx.strokeStyle = "rgba(77, 232, 255, 0.35)";
  ctx.lineWidth = 1.5;
  roundRect(ctx, x, y, w, h, 14);
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(x + 20, y + 22, 4, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 8;
  ctx.fill();
  ctx.restore();

  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = "600 15px sans-serif";
  ctx.fillStyle = "#a9d4ff";
  ctx.fillText(label, x + 32, y + 22);

  ctx.font = "800 28px sans-serif";
  ctx.fillStyle = "#ffffff";
  ctx.fillText(String(value), x + 20, y + h - 24);
}

// ── SPEEDOMETER (buat CPU di ping banner) ───────────────────────────────
function drawSpeedometer(ctx, cx, cy, radius, percent, label) {
  const startAngle = Math.PI * 1.0;
  const p = Math.max(0, Math.min(100, Number(percent) || 0));

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, startAngle, startAngle + Math.PI);
  ctx.lineWidth = radius * 0.16;
  ctx.strokeStyle = "rgba(255,255,255,0.10)";
  ctx.lineCap = "round";
  ctx.stroke();
  ctx.restore();

  const zones = [
    { from: 0, to: 60, color: PALETTE.gaugeGreen },
    { from: 60, to: 85, color: PALETTE.gaugeYellow },
    { from: 85, to: 100, color: PALETTE.gaugeRed },
  ];
  ctx.save();
  ctx.lineCap = "butt";
  for (const z of zones) {
    const a0 = startAngle + (z.from / 100) * Math.PI;
    const a1 = startAngle + (z.to / 100) * Math.PI;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, a0, a1);
    ctx.lineWidth = radius * 0.16;
    ctx.strokeStyle = z.color;
    ctx.globalAlpha = 0.35;
    ctx.stroke();
  }
  ctx.restore();

  const fillAngle = startAngle + (p / 100) * Math.PI;
  const activeColor = p < 60 ? PALETTE.gaugeGreen : p < 85 ? PALETTE.gaugeYellow : PALETTE.gaugeRed;
  drawGlow(ctx, activeColor, 18, () => {
    ctx.beginPath();
    ctx.arc(cx, cy, radius, startAngle, fillAngle);
    ctx.lineWidth = radius * 0.16;
    ctx.strokeStyle = activeColor;
    ctx.lineCap = "round";
    ctx.stroke();
  });

  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.5)";
  ctx.lineWidth = 2;
  for (let t = 0; t <= 100; t += 10) {
    const a = startAngle + (t / 100) * Math.PI;
    const r1 = radius + radius * 0.12;
    const r2 = radius + radius * 0.20;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
    ctx.stroke();
  }
  ctx.restore();

  const needleAngle = fillAngle;
  const needleLen = radius * 0.86;
  ctx.save();
  ctx.translate(cx, cy);
  drawGlow(ctx, "#ffffff", 10, () => {
    ctx.beginPath();
    ctx.moveTo(Math.cos(needleAngle) * needleLen, Math.sin(needleAngle) * needleLen);
    ctx.lineTo(Math.cos(needleAngle + Math.PI / 2) * (radius * 0.05), Math.sin(needleAngle + Math.PI / 2) * (radius * 0.05));
    ctx.lineTo(Math.cos(needleAngle - Math.PI / 2) * (radius * 0.05), Math.sin(needleAngle - Math.PI / 2) * (radius * 0.05));
    ctx.closePath();
    ctx.fillStyle = "#ffffff";
    ctx.fill();
  });
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.09, 0, Math.PI * 2);
  ctx.fillStyle = PALETTE.neonCyan;
  ctx.shadowColor = PALETTE.neonCyan;
  ctx.shadowBlur = 12;
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "900 40px sans-serif";
  ctx.fillStyle = "#ffffff";
  ctx.fillText(`${p.toFixed(1)}%`, cx, cy - radius * 0.28);
  ctx.font = "600 17px sans-serif";
  ctx.fillStyle = "#a9d4ff";
  ctx.fillText(label.toUpperCase(), cx, cy - radius * 0.02);
  ctx.restore();
}

// ═════════════════════════════ BANNER 1: WELCOME ═════════════════════════
async function generateWelcomeBanner({ name, userId, username, photoBuffer, botName, totalUsers }) {
  if (!CanvasLib) throw new Error("Modul @napi-rs/canvas tidak terinstall di server.");

  const W = 1600, H = 700;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");

  drawNeonBackground(ctx, W, H, userId % 97);
  scatterIcons(ctx, W, H);

  drawBadgeTag(ctx, `${botName || "BOT"}`, W / 2, 46);

  drawPosterTitle(ctx, ["WELCOME", "USER BARU"], W / 2, H * 0.40, { fontSize: 92, lineHeight: 88 });

  const avR = 74;
  const avCx = W / 2 - 260, avCy = H * 0.78;
  await drawAvatar(ctx, photoBuffer, avCx, avCy, avR, PALETTE.neonCyan);

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  const nameX = avCx + avR + 30;
  const nameMaxW = W - nameX - 60;
  const nameSize = fitText(ctx, name || "User", nameMaxW, 42);
  ctx.font = `800 ${nameSize}px sans-serif`;
  ctx.fillStyle = "#ffffff";
  ctx.fillText(truncate(ctx, name || "User", nameMaxW), nameX, avCy - 6);

  ctx.font = "500 24px sans-serif";
  ctx.fillStyle = PALETTE.neonCyan;
  ctx.fillText(`@${username || "-"}  •  ID ${userId}`, nameX, avCy + 30);

  drawBadgeTag(ctx, `Total User: ${totalUsers}`, W - 190, H - 70);

  return canvas.toBuffer("image/png");
}

// ═════════════════════════════ BANNER 2: BUILD RESULT ═════════════════════
async function generateBuildBanner({ name, userId, project, mode, apkSize, duration, botName, type }) {
  if (!CanvasLib) throw new Error("Modul @napi-rs/canvas tidak terinstall di server.");

  const W = 1600, H = 700;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");

  drawNeonBackground(ctx, W, H, (userId || 1) % 89);
  scatterIcons(ctx, W, H);

  drawBadgeTag(ctx, `${botName || "BOT"} — ${type || "build"}`, W / 2, 40);

  drawPosterTitle(ctx, ["BUILD", "SUKSES!"], W / 2, H * 0.36, { fontSize: 96, lineHeight: 90 });

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.font = "600 26px sans-serif";
  ctx.fillStyle = "#dff3ff";
  const nameMaxW = W - 640;
  ctx.fillText(`👤 ${truncate(ctx, name || "User", nameMaxW)}  (ID: ${userId})`, 80, H * 0.60);
  ctx.fillText(`📦 Project: ${truncate(ctx, project || "-", nameMaxW)}`, 80, H * 0.68);
  ctx.fillText(`⚙️ Mode: ${mode || "-"}`, 80, H * 0.76);

  const boxW = 300, boxH = 130, gap = 30;
  const boxY = H - boxH - 60;
  drawStatBox(ctx, W - (boxW * 2 + gap) - 80, boxY, boxW, boxH, "UKURAN APK", `${apkSize} MB`, PALETTE.neonGreen);
  drawStatBox(ctx, W - boxW - 80, boxY, boxW, boxH, "DURASI BUILD", duration, PALETTE.neonCyan);

  return canvas.toBuffer("image/png");
}

// ═════════════════════════════ BANNER 3: PING / PERFORMA ══════════════════
async function generatePingBanner({
  botName, cpuPercent, ramUsedMB, ramTotalMB, uptimeStr,
  totalUsers, buildSuccess, buildFailed, successRate,
  activeBuilds, queueWaiting, maxSlot,
}) {
  if (!CanvasLib) throw new Error("Modul @napi-rs/canvas tidak terinstall di server.");

  const W = 1400, H = 900;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");

  drawNeonBackground(ctx, W, H, 42);
  scatterIcons(ctx, W, H);

  drawBadgeTag(ctx, `${botName || "BOT"} — LIVE PERFORMANCE`, W / 2, 40);

  const gaugeCx = W / 2, gaugeCy = 330, gaugeR = 210;
  drawSpeedometer(ctx, gaugeCx, gaugeCy, gaugeR, cpuPercent, "CPU Usage");

  const stats = [
    { label: "RAM Terpakai", value: `${ramUsedMB} MB`, color: PALETTE.neonCyan },
    { label: "RAM Total", value: `${ramTotalMB} MB`, color: PALETTE.neonGreen },
    { label: "Uptime", value: uptimeStr, color: PALETTE.gaugeGreen },
    { label: "Total User", value: String(totalUsers), color: PALETTE.gaugeYellow },
    { label: "Sedang Build", value: `${activeBuilds}/${maxSlot}`, color: "#ff8ad1" },
    { label: "Build Sukses", value: String(buildSuccess), color: PALETTE.gaugeGreen },
    { label: "Build Gagal", value: String(buildFailed), color: PALETTE.gaugeRed },
    { label: "Success Rate", value: `${successRate}%`, color: PALETTE.neonCyan },
  ];

  const cols = 4;
  const gridMarginX = 70;
  const gridW = W - gridMarginX * 2;
  const boxGap = 18;
  const boxW = (gridW - boxGap * (cols - 1)) / cols;
  const boxH = 120;
  const gridTop = 560;

  stats.forEach((s, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    const x = gridMarginX + col * (boxW + boxGap);
    const y = gridTop + row * (boxH + boxGap);
    drawStatBox(ctx, x, y, boxW, boxH, s.label, s.value, s.color);
  });

  if (queueWaiting > 0) {
    ctx.textAlign = "center";
    ctx.font = "700 20px sans-serif";
    ctx.fillStyle = PALETTE.gaugeYellow;
    ctx.fillText(`⏳ ${queueWaiting} job menunggu di antrean`, W / 2, gridTop + 2 * (boxH + boxGap) + 30);
  }

  ctx.textAlign = "center";
  ctx.font = "500 16px sans-serif";
  ctx.fillStyle = "#8fbde8";
  ctx.fillText(new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) + " WIB", W / 2, H - 30);

  return canvas.toBuffer("image/png");
}

module.exports = {
  isAvailable: !!CanvasLib,
  generateWelcomeBanner,
  generateBuildBanner,
  generatePingBanner,
};
