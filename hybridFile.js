// ─────────────────────────────────────────────────────────────────────────
// hybridFile.js  (v3)
//
// SEMUA transfer file (kirim & terima) lewat GramJS/MTProto, TANPA
// pengecualian ukuran. Gambar/foto UI tetap lewat telegramAdapter.js
// (Telegraf) supaya warna tombol tetap kepakai.
//
// Yang baru dibanding versi lama:
//  • Tiap percobaan (retry) AMBIL WOLKER BARU lewat mtproto.run() — dulu
//    retry memakai client yang sama padahal sudah di-reconnect (mati).
//  • Watchdog "stall": kalau gak ada progres N detik, transfer dianggap
//    macet -> diulang di wolker lain, bukan nunggu selamanya.
//  • Download ditulis ke  <file>.part  lalu di-rename setelah ukurannya
//    dicek cocok -> gak pernah ada file setengah jadi yang dianggap utuh.
//  • Download & upload file besar pakai paralelisasi BAWAAN GramJS lewat
//    opsi `workers` (bukan implementasi manual -- sempat dicoba manual tapi
//    error "Cannot find the DC" karena salah pakai API internal library,
//    jadi sekarang dipercayakan ke downloadMedia/sendFile-nya sendiri).
//
// Setelan (opsional, lewat env var):
//   FILE_STALL_MS       default 90000  (ms tanpa progres = macet)
//   FAST_DOWNLOAD       default true   (false = download berurutan, 1 worker)
//   DOWNLOAD_PARALLEL   default 4      (jumlah worker paralel saat download)
//   UPLOAD_WORKERS      default 6      (jumlah worker paralel saat upload)
// ─────────────────────────────────────────────────────────────────────────

const fs = require("fs");
const path = require("path");
const mtproto = require("./mtproto");

// Setelan jalur cepat transfer -- murni lewat env var, TIDAK lewat config.js
// (biar config.js gak jadi tempat nyimpen macem-macem lagi).
const num = (v, d) => (Number.isFinite(parseInt(v, 10)) ? parseInt(v, 10) : d);
const FAST_DOWNLOAD = String(process.env.FAST_DOWNLOAD ?? "true") !== "false";
const DOWNLOAD_PARALLEL = Math.max(1, Math.min(10, num(process.env.DOWNLOAD_PARALLEL, 4)));
const UPLOAD_WORKERS = Math.max(1, Math.min(10, num(process.env.UPLOAD_WORKERS, 6)));
// File di bawah ini dikirim 1 koneksi aja -- upload paralel buat file kecil
// malah nambah overhead buka koneksi, gak kerasa lebih cepat.
const UPLOAD_PARALLEL_MIN_BYTES = 3 * 1024 * 1024;
const STALL_MS = num(process.env.FILE_STALL_MS, mtproto.STALL_MS);

function fmtMB(bytes) {
  return ((bytes || 0) / 1024 / 1024).toFixed(1);
}

function safeUnlink(p) {
  try { fs.unlinkSync(p); } catch (_) {}
}

function buildGramButtons(inlineKeyboard) {
  const { Button } = require("telegram/tl/custom/button");
  return inlineKeyboard.map((row) =>
    row.map((btn) =>
      btn.url ? Button.url(btn.text, btn.url) : Button.inline(btn.text, Buffer.from(btn.callback_data || ""))
    )
  );
}

function toGramParseMode(parse_mode) {
  if (parse_mode === "HTML") return "html";
  if (parse_mode === "Markdown" || parse_mode === "MarkdownV2") return "md";
  return undefined;
}

// ── KIRIM FILE ────────────────────────────────────────────────────────────
async function sendFileSmart(bot, chatId, opts = {}) {
  const { file, forwardRef, caption = "", parse_mode, reply_markup, forceDocument = false } = opts;

  // Forward pesan asli (broadcast reply media dst) -> native forward via MTProto.
  if (forwardRef && forwardRef.chatId && forwardRef.messageId) {
    return await mtproto.run(
      "forward file",
      (client) => client.forwardMessages(chatId, { messages: [forwardRef.messageId], fromPeer: forwardRef.chatId }),
      { role: "upload" }
    );
  }

  if (!file) throw new Error("[hybridFile] sendFileSmart dipanggil tanpa file/forwardRef yang valid");

  const stat = fs.statSync(file);
  const workers = stat.size > UPLOAD_PARALLEL_MIN_BYTES ? UPLOAD_WORKERS : 1;
  console.log(`[hybridFile] 📦 Kirim ${path.basename(file)} (${fmtMB(stat.size)}MB) via GramJS, workers=${workers}`);

  const gramButtons = reply_markup?.inline_keyboard ? buildGramButtons(reply_markup.inline_keyboard) : undefined;
  let lastLogPct = -1;

  return await mtproto.run(
    "upload file",
    (client, ctl) =>
      client.sendFile(chatId, {
        file,
        caption,
        parseMode: toGramParseMode(parse_mode),
        forceDocument,
        workers,
        progressCallback: (a, b) => {
          ctl.beat();
          // GramJS beda-beda versi kadang kasih (bytesUploaded, totalBytes),
          // kadang cuma progress 0..1 -- ditangani dua-duanya biar gak error.
          let pct = null;
          if (typeof b === "number" && b > 0) pct = Math.floor((Number(a) / Number(b)) * 100);
          else if (typeof a === "number" && a >= 0 && a <= 1) pct = Math.floor(a * 100);
          if (pct !== null && pct >= lastLogPct + 20) { // log tiap +20% biar gak spam console, tapi keliatan jalan
            lastLogPct = pct;
            console.log(`[hybridFile] 📤 Upload ${path.basename(file)}: ${pct}%`);
          }
        },
        ...(gramButtons ? { buttons: gramButtons } : {}),
      }),
    { role: "upload", attempts: 5, stallMs: STALL_MS }
  );
}

async function downloadFileSmart(bot, src, destPath) {
  const { chatId, messageId, fileSize = 0 } = src;
  const part = destPath + ".part";
  console.log(`[hybridFile] 📥 Terima file (${fmtMB(fileSize)}MB) via GramJS`);

  try {
    await mtproto.run(
      "download file",
      async (client, ctl) => {
        safeUnlink(part);

        const msgs = await client.getMessages(chatId, { ids: [messageId] });
        const msg = msgs?.[0];
        if (!msg) throw new Error("Pesan tidak ditemukan untuk didownload via MTProto");
        ctl.beat();

        const workers = FAST_DOWNLOAD && fileSize > 10 * 1024 * 1024 ? DOWNLOAD_PARALLEL : undefined;
        await client.downloadMedia(msg, {
          outputFile: part,
          progressCallback: () => ctl.beat(),
          ...(workers ? { workers } : {}),
        });

        const expected = Number(msg?.media?.document?.size || fileSize || 0);
        const got = fs.existsSync(part) ? fs.statSync(part).size : 0;
        if (!got) throw new Error("File hasil download kosong");
        if (expected && got !== expected) throw new Error(`Ukuran file tidak cocok (${got} vs ${expected} byte)`);
      },
      { role: "download", attempts: 5, stallMs: STALL_MS }
    );
  } catch (e) {
    safeUnlink(part);
    throw e;
  }

  safeUnlink(destPath);
  fs.renameSync(part, destPath);
  return destPath;
}

module.exports = {
  sendFileSmart,
  downloadFileSmart,
};
