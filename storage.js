// storage.js
// Pusat lokasi semua data (JSON, sesi Telegram, api.json, backup).
// Di Railway, set env DATA_DIR ke path volume (contoh: /app/data).
// Kalau DATA_DIR tidak di-set, pakai folder ./data di dalam project.
const fs = require("fs");
const path = require("path");

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, "data"));
const SEED_DIR = path.join(__dirname, "seed");

function dataPath(...parts) {
  return path.join(DATA_DIR, ...parts);
}

// Salin file dari folder seed/ ke DATA_DIR HANYA kalau file tujuannya belum ada.
// Jadi data lama (users, credits, sesi, api.json) ikut pindah ke volume saat
// pertama kali jalan, dan setelah itu tidak pernah ditimpa lagi.
function copyMissing(srcDir, destDir) {
  if (!fs.existsSync(srcDir)) return 0;
  let copied = 0;
  fs.mkdirSync(destDir, { recursive: true });
  for (const name of fs.readdirSync(srcDir)) {
    const src = path.join(srcDir, name);
    const dest = path.join(destDir, name);
    const stat = fs.statSync(src);
    if (stat.isDirectory()) {
      copied += copyMissing(src, dest);
    } else if (stat.isFile() && !fs.existsSync(dest)) {
      fs.copyFileSync(src, dest);
      copied++;
    }
  }
  return copied;
}

function init() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const n = copyMissing(SEED_DIR, DATA_DIR);
  console.log(`💾 [storage] DATA_DIR = ${DATA_DIR} (seed baru disalin: ${n} file)`);
}

init();

module.exports = { DATA_DIR, dataPath };
