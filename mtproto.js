// ─────────────────────────────────────────────────────────────────────────
// mtproto.js  (v3 — pool dinamis, 100% dari api.json)
//
// Semua kredensial MTProto (api_id/api_hash) HIDUP DI api.json.
// Gak ada fallback/default dari config.js atau env buat api_id/api_hash —
// kalau file-nya kosong, bot ya belum bisa transfer file sampai ditambah
// pakai /addapi apiid|apihash.
//
//   [
//     { "id": "wf1", "label": "Wolker 1", "apiId": 123456, "apiHash": "...",
//       "role": "download", "enabled": true, "addedBy": 111, "addedAt": "..." },
//     { "id": "wf2", ..., "role": "upload", ... }
//   ]
//
// Tiap wolker punya PERAN: "download" ATAU "upload" (dipilih pas nambah,
// lewat tombol di bot — lihat addWorker()). Operasi download cuma milih
// dari wolker ber-role "download", operasi upload cuma dari yang "upload",
// jadi jalur baca & tulis gak rebutan satu sama lain. Di dalam satu peran,
// wolker yang paling SEPI (transfer aktif paling sedikit) yang dipilih.
//
// Satu-satunya hal dari config.js yang masih dipakai di sini adalah
// BOT_TOKEN (punya BOT, bukan punya wolker) -- karena semua wolker login
// sebagai bot yang sama.
// ─────────────────────────────────────────────────────────────────────────

const { TelegramClient } = require("telegram");
const { StringSession } = require("telegram/sessions");
const fs = require("fs");
const path = require("path");
const CONFIG = require("./config");
const { dataPath } = require("./storage");

const STORE_PATH = dataPath("api.json");
const SESSION_DIR = dataPath("sessions");

const ROLES = ["download", "upload"];
const STALL_MS = 90 * 1000; // gak ada progres transfer segini lama -> dianggap macet
const FAIL_COOLDOWN_MS = 30 * 1000; // wolker gagal 3x beruntun -> di-skip sebentar

const CLIENT_OPTS = {
  connectionRetries: 10,
  retryDelay: 2000,
  downloadRetries: 5,
  requestRetries: 5,
  floodSleepThreshold: 60,
  autoReconnect: true,
  useWSS: false,
  timeout: 30,
};

// ── Store (api.json) ──────────────────────────────────────────────
function parseLenient(raw) {
  return JSON.parse(raw.replace(/,\s*([\]}])/g, "$1")); // maafin trailing comma
}

function readStore() {
  if (!fs.existsSync(STORE_PATH)) return null;
  try {
    const list = parseLenient(fs.readFileSync(STORE_PATH, "utf8"));
    return Array.isArray(list) ? list : null;
  } catch (e) {
    console.error(`[mtproto] ❌ api.json rusak (${e.message}) -- pakai daftar yang sudah di memori.`);
    return null;
  }
}

function saveStore(list) {
  const tmp = STORE_PATH + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2));
  fs.renameSync(tmp, STORE_PATH);
  try { lastMtime = fs.statSync(STORE_PATH).mtimeMs; } catch (_) {}
}

function sessionPathOf(def) {
  return path.join(SESSION_DIR, `wf_${def.id}.txt`);
}

function readSessionString(file) {
  try { return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim() : ""; } catch (_) { return ""; }
}

function writeSessionString(file, str) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, str);
}

// ── State runtime per-wolker ────────────────────────────────────────────
// id -> { def, client, isReady, readyPromise, active, failStreak, coolUntil, ok, fail }
const slots = new Map();
let lastMtime = 0;
const rrCursor = { download: 0, upload: 0 };

function makeSlot(def) {
  return {
    def, client: null, isReady: false, readyPromise: null,
    active: 0, failStreak: 0, coolUntil: 0, ok: 0, fail: 0,
  };
}

function defsEqual(a, b) {
  return Number(a.apiId) === Number(b.apiId) && String(a.apiHash) === String(b.apiHash);
}

async function dropSlot(slot) {
  try { if (slot.client && slot.isReady) await slot.client.disconnect(); } catch (_) {}
  slot.isReady = false;
  slot.readyPromise = null;
}

/** Sinkronkan slot runtime dengan isi api.json (dipanggil tiap ada perubahan file). */
function syncSlots(list) {
  const ids = new Set();
  for (const def of list) {
    if (!def || !def.id) continue;
    ids.add(def.id);
    const cur = slots.get(def.id);
    if (!cur) {
      slots.set(def.id, makeSlot(def));
    } else if (!defsEqual(cur.def, def)) {
      // api_id/api_hash diganti -> koneksi lama gak valid lagi, buang & mulai baru
      dropSlot(cur);
      try { fs.unlinkSync(sessionPathOf(cur.def)); } catch (_) {}
      slots.set(def.id, makeSlot(def));
    } else {
      cur.def = def; // label/role/enabled boleh berubah tanpa reconnect
    }
  }
  for (const [id, slot] of slots) {
    if (!ids.has(id)) { dropSlot(slot); slots.delete(id); }
  }
}

function loadInitial() {
  if (!fs.existsSync(STORE_PATH)) fs.writeFileSync(STORE_PATH, "[]");
  const list = readStore() || [];
  syncSlots(list);
  try { lastMtime = fs.statSync(STORE_PATH).mtimeMs; } catch (_) {}
  if (list.length === 0) {
    console.warn("[mtproto] ⚠️ api.json masih kosong -- transfer file BELUM BISA jalan. Tambah lewat /addapi apiid|apihash.");
  } else {
    for (const role of ROLES) {
      const n = list.filter((w) => w.role === role && w.enabled !== false).length;
      if (n === 0) console.warn(`[mtproto] ⚠️ Belum ada wolker aktif dengan role "${role}". Tambah lewat /addapi lalu pilih tombol ${role === "download" ? "Download" : "Upload"}.`);
    }
  }
}

/** Auto-reload kalau file JSON diedit manual di luar bot (dicek murah pakai mtime). */
function maybeReload() {
  try {
    const m = fs.statSync(STORE_PATH).mtimeMs;
    if (m === lastMtime) return;
    lastMtime = m;
    const list = readStore();
    if (list) { syncSlots(list); console.log(`[mtproto] 🔄 api.json berubah -> dimuat ulang (${list.length} wolker).`); }
  } catch (_) {}
}

loadInitial();

// ── Koneksi ──────────────────────────────────────────────────────────────
async function doConnect(slot, sessionStr) {
  const { def } = slot;
  console.log(`[mtproto] 🔌 Menghubungkan wolker ${def.id} (${def.label || "-"}, role=${def.role})...`);
  slot.client = new TelegramClient(new StringSession(sessionStr), Number(def.apiId), String(def.apiHash), CLIENT_OPTS);
  await slot.client.start({
    botAuthToken: CONFIG.BOT_TOKEN,
    onError: (err) => console.error(`[mtproto] ❌ Error wolker ${def.id}:`, err.message),
  });
  writeSessionString(sessionPathOf(def), slot.client.session.save());
}

async function ensureSlotConnected(slot) {
  if (slot.isReady && slot.client) return slot.client;
  if (!slot.readyPromise) {
    slot.readyPromise = (async () => {
      try {
        await doConnect(slot, readSessionString(sessionPathOf(slot.def)));
      } catch (e) {
        const msg = e?.message || String(e);
        if (msg.includes("AUTH_KEY_DUPLICATED") || msg.includes("AUTH_KEY_UNREGISTERED")) {
          console.warn(`[mtproto] ⚠️ ${msg} di wolker ${slot.def.id} -- buang session & login ulang...`);
          try { await slot.client?.disconnect(); } catch (_) {}
          try { fs.unlinkSync(sessionPathOf(slot.def)); } catch (_) {}
          await doConnect(slot, "");
        } else {
          throw e;
        }
      }
      slot.isReady = true;
      console.log(`[mtproto] ✅ Wolker ${slot.def.id} (${slot.def.role}) siap.`);
    })();
    slot.readyPromise.catch(() => { slot.readyPromise = null; slot.isReady = false; });
  }
  await slot.readyPromise;
  return slot.client;
}

// ── Pemilihan wolker per-role: paling sepi dulu, lalu gantian ────────────
function pickSlot(role, exclude) {
  maybeReload();
  const now = Date.now();
  let pool = [...slots.values()].filter((s) => s.def.enabled !== false);
  if (role) pool = pool.filter((s) => s.def.role === role);
  if (pool.length === 0) {
    throw new Error(
      role
        ? `Belum ada wolker file aktif untuk role "${role}". Tambah pakai /addapi apiid|apihash lalu pilih ${role === "download" ? "Download" : "Upload"}.`
        : "Belum ada wolker file aktif. Tambah pakai /addapi apiid|apihash"
    );
  }

  const tiers = [
    pool.filter((s) => !exclude?.has(s.def.id) && s.coolUntil <= now),
    pool.filter((s) => !exclude?.has(s.def.id)),
    pool.filter((s) => s.coolUntil <= now),
    pool,
  ];
  const chosen = tiers.find((t) => t.length > 0);
  const minActive = Math.min(...chosen.map((s) => s.active));
  const least = chosen.filter((s) => s.active === minActive);
  const cursorKey = role || "download";
  const pick = least[rrCursor[cursorKey] % least.length];
  rrCursor[cursorKey] = (rrCursor[cursorKey] + 1) % least.length;
  return pick;
}

function markOk(slot) { slot.failStreak = 0; slot.coolUntil = 0; slot.ok++; }
function markFail(slot) {
  slot.fail++;
  slot.failStreak++;
  if (slot.failStreak >= 3) slot.coolUntil = Date.now() + FAIL_COOLDOWN_MS;
}

// Error jaringan yang nandain koneksi beneran putus / macet.
const NETWORK_ERROR_HINTS = [
  "ECONNRESET", "ETIMEDOUT", "EAI_AGAIN", "ENOTFOUND", "ECONNREFUSED", "EPIPE",
  "socket", "disconnect", "Disconnect", "not connected", "Not connected",
  "Connection closed", "CONNECTION", "TIMEOUT", "Timeout", "STALL",
];
function isNetworkError(err) {
  const s = `${err?.code || ""} ${err?.message || err}`;
  return NETWORK_ERROR_HINTS.some((h) => s.includes(h));
}

async function reconnectSlot(slot) {
  console.warn(`[mtproto] 🔄 Wolker ${slot.def.id} bermasalah, reconnect...`);
  try { await slot.client?.disconnect(); } catch (_) {}
  slot.isReady = false;
  slot.readyPromise = null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Jalankan 1 operasi MTProto dengan retry lintas wolker (dalam role yang sama).
 *
 * @param {string} label
 * @param {(client, ctl:{beat:()=>void, slotId:string}) => Promise<any>} fn
 *        Panggil ctl.beat() tiap ada progres supaya watchdog tahu masih hidup.
 * @param {{role?: "download"|"upload", attempts?:number, stallMs?:number}} [opts]
 *        role kosong = boleh pakai wolker manapun (buat operasi ringan spt getMessages).
 */
async function run(label, fn, opts = {}) {
  const attempts = opts.attempts ?? 5;
  const stallMs = opts.stallMs ?? 0;
  const role = opts.role;
  const failed = new Set();
  let lastErr;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    const slot = pickSlot(role, failed);
    slot.active++;
    let timer = null;
    let rejectStall;
    try {
      const client = await ensureSlotConnected(slot);

      const stalled = new Promise((_, rej) => { rejectStall = rej; });
      stalled.catch(() => {});
      const arm = () => {
        if (!stallMs) return;
        clearTimeout(timer);
        timer = setTimeout(
          () => rejectStall(new Error(`STALL: tidak ada progres ${Math.round(stallMs / 1000)}s (${label})`)),
          stallMs
        );
      };
      arm();

      const work = Promise.resolve(fn(client, { beat: arm, slotId: slot.def.id }));
      work.catch(() => {}); // kalau kalah race sama stall, jangan jadi unhandled rejection
      const result = stallMs ? await Promise.race([work, stalled]) : await work;
      markOk(slot);
      return result;
    } catch (e) {
      lastErr = e;
      markFail(slot);
      failed.add(slot.def.id);
      console.warn(`[mtproto] ⚠️ ${label} percobaan ${attempt}/${attempts} gagal di wolker ${slot.def.id}: ${e?.message || e}`);
      if (isNetworkError(e) || !slot.isReady) await reconnectSlot(slot);
      if (attempt < attempts) await sleep(Math.min(1500 * attempt, 8000));
    } finally {
      clearTimeout(timer);
      slot.active = Math.max(0, slot.active - 1);
    }
  }
  throw new Error(`Gagal ${label} setelah ${attempts}x percobaan: ${lastErr?.message || lastErr}`);
}

// ── API kompatibel dengan versi lama ─────────────────────────────────────
async function getDownloadClient() { return ensureSlotConnected(pickSlot("download")); }
async function getUploadClient()   { return ensureSlotConnected(pickSlot("upload")); }
async function ensureConnected()   { return ensureSlotConnected(pickSlot()); } // operasi ringan, role bebas

function slotOf(client) { return [...slots.values()].find((s) => s.client === client); }

async function forceReconnect(client) {
  const slot = client ? slotOf(client) : null;
  if (slot) return reconnectSlot(slot);
  for (const s of slots.values()) await reconnectSlot(s);
}

async function disconnect() {
  await Promise.all([...slots.values()].map((s) => dropSlot(s)));
}

/** Panaskan wolker aktif di background (biar request pertama gak nunggu connect). */
function warmup(perRole = 2) {
  maybeReload();
  const targets = [];
  for (const role of ROLES) {
    targets.push(...[...slots.values()].filter((s) => s.def.role === role && s.def.enabled !== false).slice(0, perRole));
  }
  if (targets.length === 0) return Promise.resolve();
  return Promise.all(targets.map((s) => ensureSlotConnected(s)))
    .then(() => console.log(`✅ ${targets.length} wolker file siap dari awal.`))
    .catch((e) => console.error("⚠️ Pre-warm wolker gagal (dicoba lagi otomatis saat dipakai):", e.message));
}

// ── Manajemen wolker (dipakai command owner) ─────────────────────────────
function listWorkers() {
  maybeReload();
  return [...slots.values()].map((s) => ({
    id: s.def.id, label: s.def.label, role: s.def.role, apiId: s.def.apiId,
    apiHashMasked: String(s.def.apiHash).slice(0, 4) + "…" + String(s.def.apiHash).slice(-4),
    enabled: s.def.enabled !== false, ready: s.isReady, active: s.active, ok: s.ok, fail: s.fail,
  }));
}

function nextId(list) {
  const max = list.reduce((m, w) => Math.max(m, parseInt(String(w.id).replace(/\D/g, ""), 10) || 0), 0);
  return `wf${max + 1}`;
}

/**
 * Tambah wolker baru. Diverifikasi dulu (login bot beneran ke Telegram)
 * SEBELUM disimpan, jadi kredensial salah gak nyampur ke api.json.
 * @param {{apiId:number|string, apiHash:string, role:"download"|"upload", label?:string, addedBy?:number}} o
 */
async function addWorker({ apiId, apiHash, role, label, addedBy }) {
  apiId = parseInt(apiId, 10);
  apiHash = String(apiHash || "").trim();
  if (!Number.isInteger(apiId) || apiId <= 0) throw new Error("api_id harus angka.");
  if (!/^[0-9a-fA-F]{32}$/.test(apiHash)) throw new Error("api_hash harus 32 karakter hex.");
  if (!ROLES.includes(role)) throw new Error('role harus "download" atau "upload".');

  const list = readStore() || [];
  if (list.some((w) => Number(w.apiId) === apiId && String(w.apiHash) === apiHash)) {
    throw new Error("api_id/api_hash itu sudah terdaftar.");
  }

  const id = nextId(list);
  const def = {
    id, label: label || `Wolker ${id.slice(2)}`, apiId, apiHash, role,
    enabled: true, addedBy: Number(addedBy) || 0, addedAt: new Date().toISOString(),
  };

  // Tes koneksi pakai slot sementara. Gagal -> gak disimpan.
  const probe = makeSlot(def);
  try {
    await Promise.race([
      ensureSlotConnected(probe),
      new Promise((_, rej) => setTimeout(() => rej(new Error("Timeout 45s saat login ke Telegram")), 45000)),
    ]);
  } catch (e) {
    try { await probe.client?.disconnect(); } catch (_) {}
    try { fs.unlinkSync(sessionPathOf(def)); } catch (_) {}
    throw new Error(`Verifikasi gagal: ${e?.message || e}`);
  }

  list.push(def);
  saveStore(list);
  slots.set(id, probe); // koneksi hasil verifikasi langsung dipakai, gak connect ulang
  return def;
}

async function removeWorker(id) {
  const list = readStore() || [];
  const idx = list.findIndex((w) => w.id === id);
  if (idx === -1) return { ok: false, reason: "ID tidak ditemukan." };

  const target = list[idx];
  if (target.enabled !== false) {
    const sameRoleActiveLeft = list.filter((w, i) => i !== idx && w.role === target.role && w.enabled !== false).length;
    if (sameRoleActiveLeft === 0) {
      return { ok: false, reason: `Ini wolker "${target.role}" aktif terakhir -- minimal 1 per role harus ada.` };
    }
  }

  const [removed] = list.splice(idx, 1);
  saveStore(list);
  const slot = slots.get(id);
  if (slot) { await dropSlot(slot); slots.delete(id); }
  try { fs.unlinkSync(sessionPathOf(removed)); } catch (_) {}
  return { ok: true, worker: removed };
}

function setWorkerEnabled(id, enabled) {
  const list = readStore() || [];
  const w = list.find((x) => x.id === id);
  if (!w) return false;
  w.enabled = !!enabled;
  saveStore(list);
  const s = slots.get(id);
  if (s) s.def = w;
  return true;
}

process.once("SIGINT", disconnect);
process.once("SIGTERM", disconnect);
process.once("beforeExit", disconnect);

module.exports = {
  run,
  warmup,
  addWorker, removeWorker, setWorkerEnabled, listWorkers,
  STALL_MS,
  // kompatibilitas
  getDownloadClient, getUploadClient, ensureConnected,
  disconnect, forceReconnect, isNetworkError,
};
