const path = require("path");

module.exports = {
  BOT_NAME: "𝐁𝐨𝐭 𝐁𝐮𝐢𝐥𝐝",
  BOT_VERSION: "1.0.0",
  
  // Token bot
  BOT_TOKEN: process.env.BOT_TOKEN || "",

  // API Telegram buat wolker file (upload/download) TIDAK ADA DI SINI LAGI --
  // semua api_id/api_hash + role-nya hidup penuh di wolkerfile.json, dikelola
  // lewat command /addwolkerfile apiid|apihash (lihat mtproto.js).

  // Owner & Admin#
  OWNER_ID: parseInt(process.env.OWNER_ID || "5371803364"),
  OWNER_ID_2: parseInt(process.env.OWNER_ID_2 || "") || null, // isi kalau mau owner ke-2, kosongin/0 kalau cuma 1 owner
  ADMIN_IDS: (process.env.ADMIN_IDS || "5371803364").split(",").map(Number).filter(Boolean),
  
  // Channel
  CHANNEL_USERNAME: process.env.CHANNEL_USERNAME || "informasiyatoshishop",
  CHANNEL_USERNAME2: process.env.CHANNEL_USERNAME2 || "yatoshicommunity",
  CHANNEL_USERNAME3: process.env.CHANNEL_USERNAME3 || "testiyatoshi",
  CHANNEL_USERNAME4: process.env.CHANNEL_USERNAME4 || "",
  CHANNEL_USERNAME5: process.env.CHANNEL_USERNAME5 || "",
  CHANNEL_USERNAME6: process.env.CHANNEL_USERNAME6 || "",
  
  // GitHub & Vercel
  GITHUB_TOKEN: process.env.GITHUB_TOKEN || "",
  GITHUB_USERNAME: process.env.GITHUB_USERNAME || "putrax2804",
  VERCEL_TOKEN: process.env.VERCEL_TOKEN || "",
  VERCEL_TEAM_ID: process.env.VERCEL_TEAM_ID || "team_2sxYT90u2v8CJbAZ2F8FW7za",
  
  // PHOTO - PAKAI FILE LOKAL
  WELCOME_PHOTO: path.join(__dirname, "images", "welcome.jpg"),
  PHOTO_BUILD_APK: path.join(__dirname, "images", "welcome2.jpg"),
  PHOTO_WEB2APK: path.join(__dirname, "images", "welcome2.jpg"),
  PHOTO_DEPLOY_WEB: path.join(__dirname, "images", "welcome2.jpg"),
  PHOTO_ENC_HTML: path.join(__dirname, "images", "welcome2.jpg"),
  PHOTO_ENC_JS: path.join(__dirname, "images", "welcome2.jpg"),
  PHOTO_MOD_DOMAIN: path.join(__dirname, "images", "welcome2.jpg"),
  PHOTO_MOD_COLOR: path.join(__dirname, "images", "welcome2.jpg"),
  PHOTO_MOD_ICON: path.join(__dirname, "images", "welcome2.jpg"),
  PHOTO_MOD_NAME: path.join(__dirname, "images", "welcome2.jpg"),
  PHOTO_NEW_USER: path.join(__dirname, "images", "welcome3.jpg"),
  PHOTO_REPORT_BUG: path.join(__dirname, "images", "welcome3.jpg"),
  
  // Directories
  TMP_DIR: "./tmp",
  
  // Build settings
  BUILD_TIMEOUT_MS: 30 * 60 * 1000,
  POLL_INTERVAL_MS: 7000,
  WEB2APK_MAINTENANCE: false,

  // PEMBAYARAN MANUAL — QRIS & DANA
  // Isi sekali di sini, otomatis dikirim ke user begitu mereka pilih metode
  // pembayaran (gak perlu admin kirim QRIS/nomor manual tiap ada order lagi).
  // - QRIS_IMAGE: taruh file gambar QRIS kamu di images/qris.jpg (atau ganti pathnya)
  // - Kalau file QRIS_IMAGE belum ada / DANA_NUMBER masih placeholder, bot
  //   otomatis fallback ke alur lama (admin kirim manual) biar gak error.
  PAYMENT: {
    QRIS_IMAGE: path.join(__dirname, "images", "qris.jpg"),
    DANA_NUMBER: process.env.DANA_NUMBER || "-",
    DANA_NAME: process.env.DANA_NAME || "-",
  },

  // PANEL Hosting (buat fitur Create Panel Free — reward referral)
  // Isi sesuai panel Pterodactyl kamu.
  PANEL: {
    domain: process.env.PANEL_DOMAIN || "https://ISI_DOMAIN_PANEL_LU",
    apikey: process.env.PANEL_APIKEY || "ISI_APPLICATION_API_KEY_LU",
    nestId: parseInt(process.env.PANEL_NEST_ID || "5"),
    eggId: parseInt(process.env.PANEL_EGG_ID || "15"),
    locationId: parseInt(process.env.PANEL_LOCATION_ID || "1"),
    startup: "if [[ -d .git ]] && [[ {{AUTO_UPDATE}} == \"1\" ]]; then git pull; fi; if [[ ! -z ${NODE_PACKAGES} ]]; then /usr/local/bin/npm install ${NODE_PACKAGES}; fi; if [[ ! -z ${UNNODE_PACKAGES} ]]; then /usr/local/bin/npm uninstall ${UNNODE_PACKAGES}; fi; if [ -f /home/container/package.json ]; then /usr/local/bin/npm install; fi; if [[ ! -z ${CUSTOM_ENVIRONMENT_VARIABLES} ]]; then vars=$(echo ${CUSTOM_ENVIRONMENT_VARIABLES} | tr \";\" \"\\n\"); for line in $vars; do export $line; done fi; /usr/local/bin/${CMD_RUN};",
    image: process.env.PANEL_IMAGE || "ghcr.io/parkervcp/yolks:nodejs_24",
  },
};