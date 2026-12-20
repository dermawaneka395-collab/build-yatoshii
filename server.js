// ─── SERVER.JS — GITHUB ACTIONS BUILD ENGINE ────────────────────────────────
// File ini MENGGANTIKAN TOTAL server.js lama (yang obfuscated/tidak terbaca).
// Build APK sepenuhnya lewat GitHub Actions (GitHub-only worker, tanpa VPS),
// diadaptasi dari pola worker/githubWorker.js project WEB2APK_GEN_2 /
// ziperbuild, memakai kontrak dispatch yang SAMA PERSIS dengan workflow
// .github/workflows/build.yml & build-android.yml (inputs: jobId,
// userId, payload -- payload.url dibaca oleh workflow untuk download+unzip
// source project, artifact hasil build dinamai apk-${jobId}).
//
// Mendukung BANYAK worker GitHub (multi repo/token) dengan pemilihan
// round-robin, supaya beban build tersebar & tidak kena rate-limit satu
// repo saja. Kelola lewat command /addworkergithub, /listworkergithub,
// /removeworkergithub di bot (owner-only).
//
// Setiap "worker" = { id, label, repo (owner/repo), token,
//                      workflows: { flutter, android }, enabled, addedBy, addedAt }

const fs = require("fs");
const path = require("path");
const { dataPath } = require("./storage");
const axios = require("axios");

// ─── AUTO-SETUP WORKER (bikin repo + isi workflow otomatis dari 1 token) ────
// Isi persis .github/workflows/build.yml yang dipasang ke tiap repo
// baru yang dibikin otomatis lewat /autosetupwolker.
const BUILD_FLUTTER_YML = `name: Build Flutter APK (Fallback Worker)
on:
  workflow_dispatch:
    inputs:
      jobId:
        description: 'Job ID from Bot'
        required: true
      userId:
        description: 'User ID'
        required: true
      payload:
        description: 'Build Payload (JSON)'
        required: true
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout Repository
        uses: actions/checkout@v4
      - name: Setup Java
        uses: actions/setup-java@v4
        with:
          distribution: 'zulu'
          java-version: '17'
      - name: Setup Flutter
        uses: subosito/flutter-action@v2
        with:
          flutter-version: '3.38.0'
          channel: 'stable'
      - name: Prepare Project
        env:
          GH_TOKEN: \${{ secrets.GITHUB_TOKEN }}
        run: |
          set -e
          echo '\${{ github.event.inputs.payload }}' > payload.json
          cat payload.json
          ASSET_URL=$(jq -r '.zipAssetUrl // .url // empty' payload.json)
          if [ -z "$ASSET_URL" ]; then
            echo "::error::Tidak ada zipAssetUrl atau url di payload. Isi payload:"
            cat payload.json
            exit 1
          fi
          echo "Downloading project source from: $ASSET_URL"
          rm -rf project project.zip
          mkdir -p project
          if [[ "$ASSET_URL" == *"api.github.com"* ]]; then
            curl -fL \\
              -H "Authorization: Bearer \${GH_TOKEN}" \\
              -H "Accept: application/octet-stream" \\
              -o project.zip \\
              "$ASSET_URL"
          else
            curl -fL -o project.zip "$ASSET_URL"
          fi
          unzip -q project.zip -d project
          PUBSPEC=$(find project -maxdepth 5 -type f -name pubspec.yaml | head -n 1)
          if [ -z "$PUBSPEC" ]; then
            echo "::error::pubspec.yaml tidak ditemukan di dalam ZIP. Pastikan ini project Flutter yang valid."
            find project -maxdepth 3
            exit 1
          fi
          PROJECT_ROOT=$(dirname "$PUBSPEC")
          echo "PROJECT_ROOT=$PROJECT_ROOT" >> "$GITHUB_ENV"
          echo "Detected Flutter project root: $PROJECT_ROOT"
      - name: Build APK
        run: |
          set -e
          cd "$PROJECT_ROOT"
          flutter clean
          flutter pub get
          flutter build apk --release
      - name: Locate APK
        run: |
          set -e
          APK_PATH=$(find "$PROJECT_ROOT" -type f -name "app-release.apk" -path "*/flutter-apk/*" | head -n 1)
          if [ -z "$APK_PATH" ]; then
            echo "::error::app-release.apk tidak ditemukan setelah build."
            find "$PROJECT_ROOT/build" -maxdepth 5 2>/dev/null || true
            exit 1
          fi
          echo "APK_PATH=$APK_PATH" >> "$GITHUB_ENV"
          echo "Found APK at: $APK_PATH"
      - name: Upload Artifact
        uses: actions/upload-artifact@v4
        with:
          name: apk-\${{ github.event.inputs.jobId }}
          path: \${{ env.APK_PATH }}
`;

function ghHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github.v3+json",
  };
}

/**
 * Bikin N repo baru pakai 1 token GitHub, isi masing-masing dengan workflow
 * build.yml, lalu daftarin semuanya sebagai worker. Lanjut jalan
 * walau salah satu repo gagal dibuat (dilaporkan di akhir, gak ngehenti-in
 * semuanya gara-gara 1 gagal).
 *
 * @param {string} token - Personal Access Token (scope: repo, workflow)
 * @param {number} count - jumlah repo yang mau dibikin
 * @param {number} addedBy - userId owner yang minta
 * @param {(msg:string)=>void} onProgress - dipanggil tiap 1 repo selesai/gagal
 */
async function createWorkerReposFromToken(token, count, addedBy, onProgress = () => {}) {
  // 1) Validasi token & ambil username
  let username;
  try {
    const me = await axios.get("https://api.github.com/user", { headers: ghHeaders(token), timeout: 15000 });
    username = me.data.login;
  } catch (err) {
    const status = err.response?.status;
    throw new Error(
      status === 401
        ? "Token GitHub tidak valid (401). Pastikan token masih aktif & belum dicabut."
        : `Gagal validasi token: ${err.response?.data?.message || err.message}`
    );
  }

  const results = { success: [], failed: [] };
  const stamp = Date.now().toString(36);

  for (let i = 1; i <= count; i++) {
    const repoName = `ziper-worker-${stamp}-${i}`;
    try {
      // 2) Bikin repo baru (auto_init supaya ada commit awal, jadi bisa
      // langsung nambah file lewat Contents API tanpa perlu init manual)
      await axios.post(
        "https://api.github.com/user/repos",
        { name: repoName, private: true, auto_init: true, description: "Auto-generated build worker" },
        { headers: ghHeaders(token), timeout: 20000 }
      );

      // 3) Kasih jeda dikit -- repo yang baru dibuat kadang belum langsung
      // siap nerima file lewat Contents API kalau langsung ditembak.
      await new Promise(r => setTimeout(r, 1500));

      // 4) Isi file workflow-nya
      await axios.put(
        `https://api.github.com/repos/${username}/${repoName}/contents/.github/workflows/build.yml`,
        {
          message: "Add build-flutter workflow",
          content: Buffer.from(BUILD_FLUTTER_YML).toString("base64"),
        },
        { headers: ghHeaders(token), timeout: 20000 }
      );

      // 5) Daftarin sebagai worker
      const worker = addWorker({
        label: repoName,
        repo: `${username}/${repoName}`,
        token,
        addedBy,
      });

      results.success.push(worker);
      onProgress(`✅ [${i}/${count}] Repo "${repoName}" berhasil dibuat & didaftarkan.`);
    } catch (err) {
      const reason = err.response?.data?.message || err.message;
      results.failed.push({ repoName, reason });
      onProgress(`❌ [${i}/${count}] Repo "${repoName}" gagal: ${reason}`);
    }
  }

  return results;
}

const WORKERS_PATH = dataPath("githubworkers.json");

function ensureJson(p, def) {
  if (!fs.existsSync(p)) fs.writeFileSync(p, JSON.stringify(def, null, 2));
}
ensureJson(WORKERS_PATH, []);

// ─── WORKER CRUD ──────────────────────────────────────────────────────────
function listWorkers() {
  try { return JSON.parse(fs.readFileSync(WORKERS_PATH, "utf-8")); } catch { return []; }
}
function saveWorkers(list) {
  fs.writeFileSync(WORKERS_PATH, JSON.stringify(list, null, 2));
}
function getWorker(id) {
  return listWorkers().find(w => w.id === id) || null;
}
function addWorker({ label, repo, token, workflowFlutter, workflowAndroid, addedBy }) {
  const list = listWorkers();
  const id = "gh-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const worker = {
    id,
    label: label || repo,
    repo,   // format: "owner/repo"
    token,
    workflows: {
      flutter: workflowFlutter || "build.yml",
      android: workflowAndroid || workflowFlutter || "build.yml",
    },
    enabled: true,
    addedBy: Number(addedBy),
    addedAt: new Date().toISOString(),
  };
  list.push(worker);
  saveWorkers(list);
  return worker;
}
function removeWorker(id) {
  const list = listWorkers();
  const filtered = list.filter(w => w.id !== id);
  if (filtered.length === list.length) return false;
  saveWorkers(filtered);
  return true;
}
function setWorkerEnabled(id, enabled) {
  const list = listWorkers();
  const w = list.find(x => x.id === id);
  if (!w) return false;
  w.enabled = !!enabled;
  saveWorkers(list);
  return true;
}

// ─── ROUND ROBIN SELECTION ──────────────────────────────────────────────────
// Worker yang token-nya kedeteksi mati (401/403) ditandai "unhealthy" selama
// beberapa menit dan di-skip dulu di rotasi, supaya user gak kena error cuma
// gara-gara kebagian giliran worker yang tokennya udah expired/dicabut —
// selama masih ada minimal 1 worker sehat, build tetap jalan mulus.
const UNHEALTHY_COOLDOWN_MS = 10 * 60 * 1000; // 10 menit, abis itu dicoba lagi
const _unhealthyWorkers = new Map(); // workerId -> { until: timestamp, reason }

function markWorkerUnhealthy(workerId, reason) {
  _unhealthyWorkers.set(workerId, { until: Date.now() + UNHEALTHY_COOLDOWN_MS, reason });
  console.error(`[server] ⚠️ Worker ${workerId} ditandai unhealthy (${reason}), di-skip ${UNHEALTHY_COOLDOWN_MS / 60000} menit.`);
}
function isWorkerHealthy(workerId) {
  const entry = _unhealthyWorkers.get(workerId);
  if (!entry) return true;
  if (Date.now() >= entry.until) { _unhealthyWorkers.delete(workerId); return true; }
  return false;
}

let _cursor = 0;
function pickWorkerRoundRobin() {
  const all = listWorkers().filter(w => w.enabled !== false);
  if (all.length === 0) return null;

  const healthy = all.filter(w => isWorkerHealthy(w.id));
  const candidates = healthy.length > 0 ? healthy : all;

  const idx = _cursor % candidates.length;
  _cursor = (idx + 1) % candidates.length;
  return candidates[idx];
}

// Ubah error axios generik ("Request failed with status code 401") jadi
// pesan yang jelas nunjuk ke worker & alasannya, dan tandai worker unhealthy
// kalau ternyata soal token (401/403) -- bukan cuma error jaringan biasa.
function describeGithubError(err, worker) {
  const status = err.response?.status;
  const ghMsg = err.response?.data?.message;

  if (status === 401 || status === 403) {
    markWorkerUnhealthy(worker.id, `HTTP ${status}`);
    return new Error(
      `Token GitHub worker "${worker.label}" tidak valid/sudah kedaluwarsa (${status}). ` +
      `Worker ini otomatis di-skip sementara -- generate token baru & update lewat /listworkergithub.`
    );
  }
  if (status) {
    return new Error(`GitHub API error (${status}) di worker "${worker.label}": ${ghMsg || err.message}`);
  }
  return err;
}

// Bungkus semua fungsi yang manggil GitHub API (parameter pertama = worker)
// biar error-nya otomatis lewat describeGithubError() di atas, TANPA perlu
// ubah isi tiap fungsi satu-satu.
function withWorkerErrorHandling(fn) {
  return async function (worker, ...args) {
    try {
      return await fn(worker, ...args);
    } catch (err) {
      throw describeGithubError(err, worker);
    }
  };
}

// Cek token worker SEKARANG JUGA (bukan nunggu ketauan pas lagi build) --
// dipake sama /listwolker biar owner bisa liat status real-time.
//
// PENTING: pakai hard-timeout manual (Promise.race + AbortController), BUKAN
// cuma andalin opsi `timeout` axios doang -- di beberapa kondisi (DNS lookup
// nge-hang dsb) opsi timeout axios gak selalu ke-enforce, dan kalau 1 worker
// aja nyangkut, Promise.all() yang nunggu SEMUA worker ikut nyangkut total
// (ini yang bikin /listwolker "stuck").
async function checkWorkerHealth(worker) {
  const controller = new AbortController();
  const hardTimeout = setTimeout(() => controller.abort(), 8000);
  try {
    await axios.get(`https://api.github.com/repos/${worker.repo}`, {
      headers: authHeaders(worker),
      timeout: 8000,
      signal: controller.signal,
    });
    clearTimeout(hardTimeout);
    _unhealthyWorkers.delete(worker.id);
    return { healthy: true };
  } catch (err) {
    clearTimeout(hardTimeout);
    const status = err.response?.status;
    if (status === 401 || status === 403) {
      markWorkerUnhealthy(worker.id, `HTTP ${status}`);
      return { healthy: false, reason: "Token tidak valid / kedaluwarsa" };
    }
    if (status === 404) {
      return { healthy: false, reason: "Repo tidak ditemukan (cek nama repo)" };
    }
    if (err.name === "CanceledError" || err.code === "ERR_CANCELED" || controller.signal.aborted) {
      return { healthy: false, reason: "Timeout (gak respon dalam 8 detik)" };
    }
    return { healthy: false, reason: err.code === "ECONNABORTED" ? "Timeout" : (err.message || "Gagal konek") };
  }
}

function authHeaders(worker) {
  return {
    "Authorization": `Bearer ${worker.token}`,
    "Accept": "application/vnd.github.v3+json",
  };
}

// ─── AUTO-SETUP WORKER (bikin repo + workflow + daftar otomatis) ───────────
const BUILD_FLUTTER_WORKFLOW_YAML = `name: Build Flutter APK (Fallback Worker)
on:
  workflow_dispatch:
    inputs:
      jobId:
        description: 'Job ID from Bot'
        required: true
      userId:
        description: 'User ID'
        required: true
      payload:
        description: 'Build Payload (JSON)'
        required: true
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout Repository
        uses: actions/checkout@v4
      - name: Setup Java
        uses: actions/setup-java@v4
        with:
          distribution: 'zulu'
          java-version: '17'
      - name: Setup Flutter
        uses: subosito/flutter-action@v2
        with:
          flutter-version: '3.38.0'
          channel: 'stable'
      - name: Prepare Project
        env:
          GH_TOKEN: \${{ secrets.GITHUB_TOKEN }}
        run: |
          set -e
          echo '\${{ github.event.inputs.payload }}' > payload.json
          cat payload.json
          ASSET_URL=$(jq -r '.zipAssetUrl // .url // empty' payload.json)
          if [ -z "$ASSET_URL" ]; then
            echo "::error::Tidak ada zipAssetUrl atau url di payload. Isi payload:"
            cat payload.json
            exit 1
          fi
          echo "Downloading project source from: $ASSET_URL"
          rm -rf project project.zip
          mkdir -p project
          if [[ "$ASSET_URL" == *"api.github.com"* ]]; then
            curl -fL \\
              -H "Authorization: Bearer \${GH_TOKEN}" \\
              -H "Accept: application/octet-stream" \\
              -o project.zip \\
              "$ASSET_URL"
          else
            curl -fL -o project.zip "$ASSET_URL"
          fi
          unzip -q project.zip -d project
          PUBSPEC=$(find project -maxdepth 5 -type f -name pubspec.yaml | head -n 1)
          if [ -z "$PUBSPEC" ]; then
            echo "::error::pubspec.yaml tidak ditemukan di dalam ZIP. Pastikan ini project Flutter yang valid."
            find project -maxdepth 3
            exit 1
          fi
          PROJECT_ROOT=$(dirname "$PUBSPEC")
          echo "PROJECT_ROOT=$PROJECT_ROOT" >> "$GITHUB_ENV"
          echo "Detected Flutter project root: $PROJECT_ROOT"
      - name: Build APK
        run: |
          set -e
          cd "$PROJECT_ROOT"
          flutter clean
          flutter pub get
          flutter build apk --release
      - name: Locate APK
        run: |
          set -e
          APK_PATH=$(find "$PROJECT_ROOT" -type f -name "app-release.apk" -path "*/flutter-apk/*" | head -n 1)
          if [ -z "$APK_PATH" ]; then
            echo "::error::app-release.apk tidak ditemukan setelah build."
            find "$PROJECT_ROOT/build" -maxdepth 5 2>/dev/null || true
            exit 1
          fi
          echo "APK_PATH=$APK_PATH" >> "$GITHUB_ENV"
          echo "Found APK at: $APK_PATH"
      - name: Upload Artifact
        uses: actions/upload-artifact@v4
        with:
          name: apk-\${{ github.event.inputs.jobId }}
          path: \${{ env.APK_PATH }}
`;

async function getGithubUsername(token) {
  const res = await axios.get("https://api.github.com/user", {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github.v3+json" },
    timeout: 15000,
  });
  return res.data.login;
}

async function createRepo(token, name) {
  const res = await axios.post(
    "https://api.github.com/user/repos",
    { name, private: true, auto_init: true, description: "Auto-generated build worker" },
    { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github.v3+json" }, timeout: 20000 }
  );
  return res.data; // { full_name, default_branch, ... }
}

async function pushWorkflowFile(token, owner, repoName) {
  const content = Buffer.from(BUILD_FLUTTER_WORKFLOW_YAML, "utf8").toString("base64");
  await axios.put(
    `https://api.github.com/repos/${owner}/${repoName}/contents/.github/workflows/build.yml`,
    { message: "Add Flutter build workflow", content },
    { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github.v3+json" }, timeout: 20000 }
  );
}

/**
 * Bikin `count` repo GitHub baru (private), isi masing-masing dengan workflow
 * build.yml, dan langsung daftarin sebagai worker ke githubworkers.json.
 * Owner cuma perlu ngirim 1 token GitHub, sisanya otomatis.
 *
 * @param {string} token - GitHub Personal Access Token (butuh scope 'repo' + 'workflow')
 * @param {number} count - jumlah repo/worker yang mau dibuat
 * @param {number} addedBy - userId owner yang minta setup ini
 * @param {(line: string) => void} onProgressLine - dipanggil tiap 1 baris progress (buat ditampilin live di chat)
 * @returns {Promise<{success: object[], failed: {repoName:string, reason:string}[]}>}
 */
async function createWorkerReposFromToken(token, count, addedBy, onProgressLine = () => {}) {
  const username = await getGithubUsername(token); // sekalian validasi token di awal, biar gagal cepet kalau token salah
  const namePrefix = `zbuild-worker`;
  const suffix = Date.now().toString(36).slice(-4);

  const success = [];
  const failed = [];

  for (let i = 1; i <= count; i++) {
    const repoName = `${namePrefix}-${i}-${suffix}`;
    onProgressLine(`⏳ (${i}/${count}) Membuat repo "${repoName}"...`);
    try {
      await createRepo(token, repoName);
      // Kasih jeda dikit -- repo yang baru dibuat (apalagi dengan auto_init)
      // kadang butuh sepersekian detik sebelum branch default-nya beneran
      // siap dipakai Contents API buat push file.
      await sleep(1500);
      await pushWorkflowFile(token, username, repoName);

      const worker = addWorker({
        label: repoName,
        repo: `${username}/${repoName}`,
        token,
        addedBy,
      });
      success.push(worker);
      onProgressLine(`✅ (${i}/${count}) "${repoName}" siap & terdaftar sebagai worker.`);
    } catch (err) {
      const reason = err.response?.data?.message || err.message;
      failed.push({ repoName, reason });
      onProgressLine(`❌ (${i}/${count}) "${repoName}" gagal: ${reason}`);
    }
  }

  return { username, success, failed };
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ─── RELEASE / ASSET UPLOAD (dipakai untuk kirim ZIP source ke GitHub) ──────

const _defaultBranchCache = new Map();

async function getDefaultBranch(worker) {
  if (_defaultBranchCache.has(worker.repo)) return _defaultBranchCache.get(worker.repo);
  try {
    const res = await axios.get(`https://api.github.com/repos/${worker.repo}`, { headers: authHeaders(worker) });
    const branch = res.data.default_branch || "main";
    _defaultBranchCache.set(worker.repo, branch);
    return branch;
  } catch (_) {
    return "main";
  }
}

async function getLatestCommitSha(worker) {
  const branch = await getDefaultBranch(worker);
  const res = await axios.get(
    `https://api.github.com/repos/${worker.repo}/git/ref/heads/${branch}`,
    { headers: authHeaders(worker) }
  );
  return res.data.object.sha;
}

// Upload file ZIP project sebagai release asset sementara.
// Return { releaseId, browserUrl } — browserUrl dipakai workflow untuk download source.
async function uploadZipToRelease(worker, localZipPath, fileName, tag) {
  const headers = authHeaders(worker);

  try {
    const sha = await getLatestCommitSha(worker);
    await axios.post(`https://api.github.com/repos/${worker.repo}/git/refs`, {
      ref: `refs/tags/${tag}`,
      sha,
    }, { headers }).catch(() => {}); // tag mungkin sudah ada, lanjut saja
  } catch (_) {}

  const releaseRes = await axios.post(
    `https://api.github.com/repos/${worker.repo}/releases`,
    {
      tag_name: tag,
      name: `Build Source ${tag}`,
      body: `Temporary release untuk build ${tag}. Akan dihapus otomatis setelah build selesai.`,
      draft: false,
      prerelease: true,
    },
    { headers }
  );

  const releaseId = releaseRes.data.id;
  const uploadUrl = releaseRes.data.upload_url.replace("{?name,label}", `?name=${encodeURIComponent(fileName || "project.zip")}`);
  const fileData = fs.readFileSync(localZipPath);

  const assetRes = await axios.post(uploadUrl, fileData, {
    headers: { ...headers, "Content-Type": "application/zip" },
    maxBodyLength: Infinity,
    maxContentLength: Infinity,
    timeout: 300000,
  });

  return { releaseId, browserUrl: assetRes.data.browser_download_url };
}

// Buat release kosong (tanpa asset) — dipakai untuk upload icon Web2APK.
// Return { releaseId, uploadUrl }
async function createReleaseOnly(worker, tag) {
  const headers = authHeaders(worker);
  const releaseRes = await axios.post(
    `https://api.github.com/repos/${worker.repo}/releases`,
    {
      tag_name: tag,
      name: `Asset ${tag}`,
      body: `Temporary release untuk asset ${tag}.`,
      draft: false,
      prerelease: true,
    },
    { headers }
  );
  return {
    releaseId: releaseRes.data.id,
    uploadUrl: releaseRes.data.upload_url,
  };
}

// Upload satu file ke release yang sudah dibuat lewat createReleaseOnly.
async function uploadAssetFile(worker, uploadUrl, filePath, assetName, contentType) {
  const cleanUploadUrl = uploadUrl.replace("{?name,label}", `?name=${encodeURIComponent(assetName)}`);
  const fileData = fs.readFileSync(filePath);
  await axios.post(cleanUploadUrl, fileData, {
    headers: { ...authHeaders(worker), "Content-Type": contentType || "application/octet-stream" },
    maxBodyLength: Infinity,
    maxContentLength: Infinity,
    timeout: 300000,
  });
}

// "Publish" — di sini cukup ambil browser_download_url dari asset yang baru diupload
// (release sudah dibuat non-draft dari awal, jadi otomatis publik).
async function publishRelease(worker, releaseId) {
  const res = await axios.get(
    `https://api.github.com/repos/${worker.repo}/releases/${releaseId}`,
    { headers: authHeaders(worker) }
  );
  const asset = (res.data.assets || [])[0];
  return asset ? asset.browser_download_url : null;
}

async function deleteRelease(worker, releaseId) {
  if (!releaseId) return;
  const headers = authHeaders(worker);
  try {
    const res = await axios.get(
      `https://api.github.com/repos/${worker.repo}/releases/${releaseId}`,
      { headers }
    );
    const tag = res.data.tag_name;
    await axios.delete(`https://api.github.com/repos/${worker.repo}/releases/${releaseId}`, { headers }).catch(() => {});
    if (tag) {
      await axios.delete(`https://api.github.com/repos/${worker.repo}/git/refs/tags/${tag}`, { headers }).catch(() => {});
    }
  } catch (_) {
    // release mungkin sudah tidak ada, abaikan
  }
}

// ─── WORKFLOW DISPATCH & POLLING ────────────────────────────────────────────
// PENTING: kontrak input dispatch ini SENGAJA disamakan persis dengan
// project WEB2APK_GEN_2 (worker/githubWorker.js) — inputs: { jobId, userId, payload }
// — supaya repo & file workflow (.yml) GitHub Actions yang sudah kamu pakai di
// WEB2APK_GEN_2 bisa langsung dipakai ulang di sini tanpa bikin workflow baru.
// Workflow di GitHub diasumsikan mem-parse `payload` (JSON string) dan
// menamai artifact hasil build sebagai `apk-${jobId}`.

// Cari run terbaru yang baru saja di-dispatch (dalam window 2 menit terakhir).
async function findWorkflowRun(worker, workflowFile, maxRetries = 8) {
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      const res = await axios.get(
        `https://api.github.com/repos/${worker.repo}/actions/workflows/${workflowFile}/runs?event=workflow_dispatch&per_page=5`,
        { headers: authHeaders(worker) }
      );
      const runs = res.data.workflow_runs || [];
      const now = Date.now();
      for (const run of runs) {
        const createdAt = new Date(run.created_at).getTime();
        if (now - createdAt < 120000) {
          return run.id;
        }
      }
    } catch (_) {}
    await sleep(4000);
  }
  return null;
}

// Trigger build dari ZIP source (browserUrl = link download ZIP dari release).
// jobId dipakai sebagai `tag` (juga jadi jobId unik untuk matching artifact).
// Return runId.
async function triggerWorkflow(worker, browserUrl, tag, buildType) {
  const workflowFile = worker.workflows?.flutter || "build.yml";
  const jobId = String(tag);
  const branch = await getDefaultBranch(worker);

  await axios.post(
    `https://api.github.com/repos/${worker.repo}/actions/workflows/${workflowFile}/dispatches`,
    {
      ref: branch,
      inputs: {
        jobId,
        userId: "0", // bot ini tidak selalu punya userId numerik terpisah dari job; jobId sudah unik
        payload: JSON.stringify({
          mode: "zip",
          url: browserUrl,
          buildType: buildType || "release",
          tag,
        }),
      },
    },
    { headers: authHeaders(worker), timeout: 30000 }
  );

  await sleep(5000);
  const runId = await findWorkflowRun(worker, workflowFile);
  if (!runId) throw new Error("Gagal menemukan workflow run di GitHub Actions setelah dispatch.");
  return runId;
}

// Trigger build Web2APK (URL + nama app + icon). Return runId.
async function triggerWeb2ApkWorkflow(worker, webUrl, appName, iconUrl) {
  const workflowFile = worker.workflows?.flutter || "build.yml";
  const jobId = "w2a-" + Date.now();
  const branch = await getDefaultBranch(worker);

  await axios.post(
    `https://api.github.com/repos/${worker.repo}/actions/workflows/${workflowFile}/dispatches`,
    {
      ref: branch,
      inputs: {
        jobId,
        userId: "0",
        payload: JSON.stringify({
          mode: "url",
          url: webUrl,
          appName,
          iconUrl: iconUrl || "",
        }),
      },
    },
    { headers: authHeaders(worker), timeout: 30000 }
  );

  await sleep(5000);
  const runId = await findWorkflowRun(worker, workflowFile);
  if (!runId) throw new Error("Gagal menemukan workflow run di GitHub Actions setelah dispatch.");
  return runId;
}

// Ambil status run terkini. Return { status, conclusion, durationSec }.
async function getRunStatus(worker, runId) {
  const res = await axios.get(
    `https://api.github.com/repos/${worker.repo}/actions/runs/${runId}`,
    { headers: authHeaders(worker) }
  );
  const run = res.data;
  let durationSec = 0;
  if (run.run_started_at) {
    const start = new Date(run.run_started_at).getTime();
    const end = run.updated_at ? new Date(run.updated_at).getTime() : Date.now();
    durationSec = Math.max(0, Math.round((end - start) / 1000));
  }
  return { status: run.status, conclusion: run.conclusion, durationSec };
}

// Ambil daftar artifact dari sebuah run. Return [{ id, name }]
async function getArtifacts(worker, runId) {
  const res = await axios.get(
    `https://api.github.com/repos/${worker.repo}/actions/runs/${runId}/artifacts`,
    { headers: authHeaders(worker) }
  );
  return (res.data.artifacts || []).map(a => ({ id: a.id, name: a.name }));
}

// Download artifact (berupa .zip berisi APK) ke path lokal.
async function downloadArtifactZip(worker, artifactId, destPath) {
  const res = await axios.get(
    `https://api.github.com/repos/${worker.repo}/actions/artifacts/${artifactId}/zip`,
    {
      headers: authHeaders(worker),
      responseType: "arraybuffer",
      maxContentLength: 500 * 1024 * 1024,
      timeout: 300000,
    }
  );
  fs.writeFileSync(destPath, res.data);
}

// Ambil log ASLI (bukan cuma nama step) dari step yang gagal di sebuah run.
// Return { stepName, errorLines } — errorLines berisi baris-baris log mentah
// (compiler/gradle/flutter error beneran), dipakai index.js buat dikirim ke user.
async function getFailedStepLog(worker, runId) {
  const headers = authHeaders(worker);
  let failedJob = null;

  try {
    const res = await axios.get(
      `https://api.github.com/repos/${worker.repo}/actions/runs/${runId}/jobs`,
      { headers }
    );
    const jobs = res.data.jobs || [];
    failedJob = jobs.find(j => j.conclusion === "failure");
  } catch (_) {
    return null;
  }

  if (!failedJob) return null;

  const failedStep = failedJob.steps?.find(s => s.conclusion === "failure");
  const stepName = failedStep?.name || failedJob.name;

  try {
    const logRes = await axios.get(
      `https://api.github.com/repos/${worker.repo}/actions/jobs/${failedJob.id}/logs`,
      {
        headers,
        responseType: "text",
        transformResponse: [(d) => d], // jangan di-JSON.parse, ini teks mentah
        timeout: 30000,
      }
    );

    const rawLines = String(logRes.data || "")
      .split("\n")
      .map(line => line.replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z\s?/, "")) // buang timestamp GitHub
      .filter(Boolean);

    // FIX: dulu ambil 60 baris PALING BAWAH dari log, asumsinya "error pasti
    // di paling bawah". Itu salah -- log yang diambil di sini itu log SATU
    // JOB PENUH (bukan cuma step yang gagal), jadi setelah step build gagal,
    // masih ada step lain yang tetep jalan (Debug scan, Locate APK, Upload
    // artifact, post-job cleanup) dan nambahin banyak baris LAGI di bawahnya.
    // Hasilnya 60 baris terakhir sering isinya cuma sampah beres-beres GitHub
    // Actions, bukan error compiler yang sebenernya.
    //
    // Fix: cari baris PERTAMA yang keliatan kayak error beneran (pola umum
    // Gradle/Flutter/Dart: "Error:", "error:", "FAILURE:", "Exception",
    // atau "##[error]" dari GitHub Actions sendiri), lalu ambil potongan
    // MULAI DARI SITU (bukan dari akhir log). Kalau ada baris "FAILURE:
    // Build failed with an exception" belakangan (ringkasan Gradle), itu
    // ikut disertakan juga karena biasanya paling gampang dibaca manusia.
    const ERROR_MARKER = /(^|\s)(Error:|error:|FAILURE:|##\[error\]|Exception in thread|Unhandled exception:)/;
    let startIdx = rawLines.findIndex(l => ERROR_MARKER.test(l));
    if (startIdx === -1) {
      // Gak nemu marker sama sekali -> fallback ke perilaku lama (mending
      // dari pada gak dapet apa-apa), tapi ini jarang kejadian.
      startIdx = Math.max(0, rawLines.length - 60);
    } else {
      startIdx = Math.max(0, startIdx - 3); // sedikit konteks sebelum baris error
    }

    let errorLines = rawLines.slice(startIdx, startIdx + 120);

    // Kalau ada ringkasan "FAILURE: Build failed with an exception" di
    // tempat lain (biasanya emang gitu formatnya Gradle: detail error duluan,
    // ringkasan "What went wrong" menyusul beberapa baris/step kemudian),
    // ikutan tempelin ringkasan itu di akhir walau di luar jendela 120 baris
    // -- ini bagian paling gampang dibaca orang awam.
    const summaryIdx = rawLines.findIndex(l => /FAILURE: Build failed with an exception/.test(l));
    if (summaryIdx !== -1 && (summaryIdx < startIdx || summaryIdx >= startIdx + 120)) {
      errorLines = errorLines.concat(["", "── Ringkasan Gradle ──"], rawLines.slice(summaryIdx, summaryIdx + 25));
    }

    return { stepName, errorLines };
  } catch (_) {
    // Gagal ambil log mentah, minimal masih kasih tau nama step yang gagal.
    return { stepName, errorLines: [] };
  }
}

module.exports = {
  // CRUD & selection
  listWorkers, addWorker, removeWorker, getWorker, setWorkerEnabled, pickWorkerRoundRobin,
  isWorkerHealthy, markWorkerUnhealthy, checkWorkerHealth, createWorkerReposFromToken, createWorkerReposFromToken,
  // GitHub Actions API -- dibungkus withWorkerErrorHandling() biar error 401/403
  // (token mati) otomatis ketauan jelas & worker-nya di-skip sementara,
  // bukan cuma nongol "Request failed with status code 401" doang.
  uploadZipToRelease: withWorkerErrorHandling(uploadZipToRelease),
  deleteRelease: withWorkerErrorHandling(deleteRelease),
  triggerWorkflow: withWorkerErrorHandling(triggerWorkflow),
  getRunStatus: withWorkerErrorHandling(getRunStatus),
  getArtifacts: withWorkerErrorHandling(getArtifacts),
  downloadArtifactZip: withWorkerErrorHandling(downloadArtifactZip),
  getFailedStepLog: withWorkerErrorHandling(getFailedStepLog),
  sleep,
  createReleaseOnly: withWorkerErrorHandling(createReleaseOnly),
  uploadAssetFile: withWorkerErrorHandling(uploadAssetFile),
  triggerWeb2ApkWorkflow: withWorkerErrorHandling(triggerWeb2ApkWorkflow),
  publishRelease: withWorkerErrorHandling(publishRelease),
};
