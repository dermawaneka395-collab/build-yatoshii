// ─────────────────────────────────────────────────────────────────────────
// webdeploy.js  (v2 — FULL VERCEL, TANPA GITHUB SAMA SEKALI)
//
// Dulu alurnya: bikin repo GitHub -> push file ke situ -> bikin project
// Vercel yang "nempel" ke repo itu -> trigger deploy dari git source.
// Ribet dan butuh GITHUB_TOKEN segala, padahal gak perlu.
//
// Sekarang pakai Vercel punya "Direct File Upload" API -- metode yang
// SAMA PERSIS dipakai vercel.com/drop dan Vercel CLI: file di-upload
// langsung ke Vercel (dialamatkan pakai SHA1 masing-masing file, biar
// kalau isinya sama gak perlu upload ulang), lalu deployment dibuat
// langsung nunjuk ke file-file itu. Gak ada GitHub yang terlibat blas.
//
// Butuh env: VERCEL_TOKEN, (opsional) VERCEL_TEAM_ID. GITHUB_TOKEN/
// GITHUB_USERNAME TIDAK dipakai lagi di modul ini (dibiarkan di config.js
// karena masih dipakai fitur LAIN yang gak ada hubungannya, mis. backup
// database manual -- itu modul terpisah, lihat credits.js).
// ─────────────────────────────────────────────────────────────────────────

const axios = require("axios");
const crypto = require("crypto");
const AdmZip = require("adm-zip");
const fs = require("fs");
const path = require("path");

let VERCEL_TOKEN, VERCEL_TEAM_ID;

function init(config) {
  VERCEL_TOKEN = config.VERCEL_TOKEN;
  VERCEL_TEAM_ID = config.VERCEL_TEAM_ID || "";
}

function isConfigured() {
  return !!VERCEL_TOKEN;
}

const vercelHeaders = () => ({
  Authorization: `Bearer ${VERCEL_TOKEN}`,
});

const vercelParams = (extra = {}) => VERCEL_TEAM_ID ? { teamId: VERCEL_TEAM_ID, ...extra } : { ...extra };

function sha1(buf) {
  return crypto.createHash("sha1").update(buf).digest("hex");
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Extract pesan error yang lebih informatif dari axios error object
function extractApiError(err, stepLabel) {
  const data = err.response?.data;
  const status = err.response?.status ? ` (HTTP ${err.response.status})` : "";
  let apiMsg = data?.error?.message || data?.message;
  let detailParts = [];
  if (Array.isArray(data?.errors) && data.errors.length > 0) {
    detailParts = data.errors.map(e => [e.field, e.code, e.message].filter(Boolean).join(": "));
  }
  if (!apiMsg) apiMsg = typeof data === "string" ? data : err.message;
  const detailText = detailParts.length > 0 ? `\n→ ${detailParts.join("\n→ ")}` : "";
  const wrapped = new Error(`[${stepLabel}]${status} ${apiMsg}${detailText}`);
  wrapped.original = err;
  wrapped.step = stepLabel;
  return wrapped;
}

// ─── VERCEL: FILE UPLOAD LANGSUNG (gak lewat GitHub) ───────────────────────
// Upload 1 file mentah ke "content store" Vercel, dialamatkan pakai SHA1-nya.
// Kalau file dengan SHA itu udah pernah di-upload (isinya identik), Vercel
// gak minta upload ulang -- hemat bandwidth buat file yang gak berubah.
async function vercelUploadFile(buf) {
  const digest = sha1(buf);
  await axios.post("https://api.vercel.com/v2/files", buf, {
    headers: {
      ...vercelHeaders(),
      "Content-Type": "application/octet-stream",
      "Content-Length": buf.length,
      "x-vercel-digest": digest,
    },
    params: vercelParams(),
    maxBodyLength: Infinity,
    maxContentLength: Infinity,
  });
  return { sha: digest, size: buf.length };
}

async function vercelDeleteProject(name) {
  try {
    await axios.delete(`https://api.vercel.com/v9/projects/${name}`, { headers: vercelHeaders(), params: vercelParams() });
  } catch (_) {}
}

// Project Vercel MURNI (gak ada gitRepository sama sekali) -- API-only project,
// sama kayak yang dibikin Vercel CLI pas kamu `vercel deploy` dari folder lokal.
async function vercelCreateProject(projectName) {
  await vercelDeleteProject(projectName);
  const response = await axios.post(
    "https://api.vercel.com/v10/projects",
    { name: projectName, framework: null },
    { headers: vercelHeaders(), params: vercelParams() }
  );
  return response.data;
}

// Bikin deployment langsung dari file yang sudah di-upload (referensi by SHA),
// TANPA gitSource sama sekali.
async function vercelCreateDeploymentDirect(projectName, fileRefs) {
  const response = await axios.post(
    "https://api.vercel.com/v13/deployments",
    {
      name: projectName,
      project: projectName,
      target: "production",
      files: fileRefs, // [{ file: "index.html", sha, size }]
      projectSettings: { framework: null },
    },
    { headers: vercelHeaders(), params: vercelParams() }
  );
  return response.data;
}

async function vercelGetDeployment(id) {
  const response = await axios.get(`https://api.vercel.com/v13/deployments/${id}`, { headers: vercelHeaders(), params: vercelParams() });
  return response.data;
}

async function vercelGetProductionURL(projectName) {
  try {
    const response = await axios.get(`https://api.vercel.com/v9/projects/${projectName}`, { headers: vercelHeaders(), params: vercelParams() });
    const aliases = response.data?.targets?.production?.alias || [];
    if (aliases.length > 0) return `https://${aliases[0]}`;
  } catch (_) {}
  return null;
}

async function vercelAddDomain(projectName, domain) {
  const response = await axios.post(
    `https://api.vercel.com/v10/projects/${projectName}/domains`,
    { name: domain },
    { headers: vercelHeaders(), params: vercelParams() }
  );
  return response.data;
}

async function vercelWaitForDeployment(deploymentId, onProgress, timeout = 180000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const deployment = await vercelGetDeployment(deploymentId);
    const state = deployment.readyState || deployment.state || "";
    const elapsed = Math.round((Date.now() - start) / 1000);
    if (state === "READY") return deployment;
    if (["ERROR", "CANCELED", "FAILED"].includes(state)) throw new Error(`Deployment ${state}`);
    if (typeof onProgress === "function") await onProgress({ state, elapsed, deploymentId });
    await sleep(6000);
  }
  throw new Error("Timeout — deployment lebih dari 3 menit");
}

// ─── VERCEL: MANAJEMEN (buat panel owner) ──────────────────────────────────
async function vercelListProjects(limit = 100) {
  const response = await axios.get("https://api.vercel.com/v9/projects", {
    headers: vercelHeaders(), params: vercelParams({ limit }),
  });
  return response.data.projects || [];
}

async function vercelListDeployments(projectIdOrName, limit = 5) {
  const response = await axios.get("https://api.vercel.com/v6/deployments", {
    headers: vercelHeaders(), params: vercelParams({ projectId: projectIdOrName, limit }),
  });
  return response.data.deployments || [];
}

// Tree file mentah dari 1 deployment (nested: folder punya .children)
async function vercelGetDeploymentFileTree(deploymentId) {
  const response = await axios.get(`https://api.vercel.com/v6/deployments/${deploymentId}/files`, {
    headers: vercelHeaders(), params: vercelParams(),
  });
  return response.data || [];
}

// Isi 1 file di dalam deployment (lewat uid dari tree di atas)
async function vercelGetFileContent(deploymentId, fileUid) {
  const response = await axios.get(`https://api.vercel.com/v7/deployments/${deploymentId}/files/${fileUid}`, {
    headers: vercelHeaders(), params: vercelParams(),
    responseType: "text", transformResponse: [(d) => d],
  });
  // v7 kadang bungkus { data: "..." } (base64) buat file binary, kadang teks mentah.
  try {
    const parsed = JSON.parse(response.data);
    if (parsed && typeof parsed.data === "string") return Buffer.from(parsed.data, "base64").toString("utf8");
  } catch (_) {}
  return response.data;
}

// Ratain tree bercabang jadi list datar [{ path, uid }] -- buat ditampilin
// sebagai daftar file yang bisa dipencet satu-satu.
function flattenFileTree(nodes, prefix = "") {
  let out = [];
  for (const n of nodes || []) {
    const p = prefix ? `${prefix}/${n.name}` : n.name;
    if (n.type === "directory" && n.children) out = out.concat(flattenFileTree(n.children, p));
    else if (n.type === "file") out.push({ path: p, uid: n.uid });
  }
  return out;
}

// Ambil SEMUA file (path + isi) dari deployment production TERBARU sebuah
// project -- dipakai buat alur "edit 1 file lalu redeploy semuanya" dan buat
// nge-cache sebelum project di-"matiin" (biar bisa di-"nyalain" lagi nanti).
async function getProjectFiles(projectName) {
  const deployments = await vercelListDeployments(projectName, 1);
  if (deployments.length === 0) throw new Error("Belum ada deployment buat project ini.");
  const deploymentId = deployments[0].uid;
  const tree = await vercelGetDeploymentFileTree(deploymentId);
  const flat = flattenFileTree(tree);
  const files = [];
  for (const f of flat) {
    const content = await vercelGetFileContent(deploymentId, f.uid);
    files.push({ path: f.path, content, isBinary: false });
  }
  return files;
}

async function deleteAllProjects(onProgress) {
  const projects = await vercelListProjects();
  let deleted = 0, failed = 0;
  for (const p of projects) {
    try {
      await vercelDeleteProject(p.name);
      deleted++;
    } catch (_) {
      failed++;
    }
    if (typeof onProgress === "function") await onProgress(deleted + failed, projects.length, p.name);
  }
  return { total: projects.length, deleted, failed };
}

// ─── CACHE LOKAL (buat fitur "matiin" / "nyalain lagi") ────────────────────
// Vercel gak punya tombol "pause" project lewat API -- yang ada cuma
// live atau dihapus. Jadi "matiin" di sini diimplementasikan sebagai:
// simpan semua file project ke disk lokal bot, BARU hapus project-nya dari
// Vercel (situs beneran down). "Nyalain lagi" = baca balik file dari cache
// terus deploy ulang dengan nama project yang sama (URL balik kayak semula).
const CACHE_DIR = path.join(__dirname, "vercel_offline_cache");

function cacheSlug(name) {
  return String(name).replace(/[^a-zA-Z0-9_-]/g, "_");
}

function cacheProjectFiles(projectName, files) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const serializable = files.map(f => ({
    path: f.path,
    isBinary: !!f.isBinary,
    content: Buffer.isBuffer(f.content) ? f.content.toString("base64") : Buffer.from(String(f.content), "utf8").toString("base64"),
  }));
  fs.writeFileSync(
    path.join(CACHE_DIR, cacheSlug(projectName) + ".json"),
    JSON.stringify({ projectName, cachedAt: Date.now(), files: serializable })
  );
}

function getCachedProjectFiles(projectName) {
  const p = path.join(CACHE_DIR, cacheSlug(projectName) + ".json");
  if (!fs.existsSync(p)) return null;
  const data = JSON.parse(fs.readFileSync(p, "utf8"));
  return data.files.map(f => ({ path: f.path, isBinary: f.isBinary, content: Buffer.from(f.content, "base64") }));
}

function listCachedProjects() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  return fs.readdirSync(CACHE_DIR)
    .filter(f => f.endsWith(".json"))
    .map(f => {
      try {
        const data = JSON.parse(fs.readFileSync(path.join(CACHE_DIR, f), "utf8"));
        return { projectName: data.projectName, cachedAt: data.cachedAt };
      } catch (_) {
        return null;
      }
    })
    .filter(Boolean);
}

function deleteCachedProject(projectName) {
  try { fs.unlinkSync(path.join(CACHE_DIR, cacheSlug(projectName) + ".json")); } catch (_) {}
}

// ─── EKSTRAK ZIP PROJECT WEB ────────────────────────────────────────────────
const TEXT_EXTENSIONS = [".html", ".htm", ".css", ".js", ".json", ".txt", ".md", ".svg", ".xml", ".webmanifest"];
function isTextFile(filePath) {
  const lower = filePath.toLowerCase();
  return TEXT_EXTENSIONS.some(ext => lower.endsWith(ext));
}

function extractWebZip(zipPath) {
  let zip;
  try {
    zip = new AdmZip(zipPath);
  } catch (err) {
    throw new Error(
      `File ZIP tidak bisa dibaca (${err.message}). ` +
      `Kemungkinan file corrupt saat upload, atau format ZIP tidak didukung. ` +
      `Coba: 1) zip ulang project-nya, 2) pastikan tidak ada karakter aneh di nama file di dalam ZIP, 3) upload ulang.`
    );
  }

  let entries;
  try {
    entries = zip.getEntries().filter(e => !e.isDirectory);
  } catch (err) {
    throw new Error(`Gagal membaca isi ZIP (${err.message}). File ZIP mungkin rusak/tidak lengkap.`);
  }

  const skip = (name) => (
    name.includes("__MACOSX") ||
    name.endsWith(".DS_Store") ||
    name.startsWith(".git/") ||
    name.includes("/.git/") ||
    name === ".gitignore"
  );

  const usableEntries = entries.filter(e => !skip(e.entryName));
  if (usableEntries.length === 0) {
    throw new Error("ZIP kosong atau tidak ada file yang bisa di-deploy.");
  }

  const topLevelDirs = new Set(usableEntries.map(e => e.entryName.split("/")[0]));
  let stripPrefix = null;
  if (topLevelDirs.size === 1) {
    const candidate = [...topLevelDirs][0];
    const allNested = usableEntries.every(e => e.entryName.startsWith(candidate + "/"));
    if (allNested && candidate) stripPrefix = candidate + "/";
  }

  return usableEntries.map(e => {
    const normalizedPath = stripPrefix ? e.entryName.slice(stripPrefix.length) : e.entryName;
    const binary = !isTextFile(normalizedPath);
    return {
      path: normalizedPath,
      content: e.getData(), // selalu Buffer
      isBinary: binary,
    };
  });
}

// ─── FULL PIPELINE ──────────────────────────────────────────────────────────
// Deploy banyak file sekaligus LANGSUNG ke Vercel (tanpa GitHub).
// files = [{ path: "index.html", content: Buffer|string, isBinary: bool }]
// Wajib ada index.html di root (setelah normalisasi path).
// Dipanggil juga buat "redeploy"/"nyalain lagi" -- pakai projectName yang
// sama persis bakal menghasilkan URL yang sama (<projectName>.vercel.app).
async function deployFiles(files, projectName, domainName, onProgress) {
  const baseName = projectName || ("site" + Date.now().toString().slice(-4));
  const projName = baseName;

  const notify = async (step, total, title, detail) => {
    if (typeof onProgress === "function") await onProgress(step, total, title, detail);
  };

  const hasIndexHtml = files.some(f => f.path.toLowerCase() === "index.html");
  if (!hasIndexHtml) {
    throw new Error("Tidak ditemukan index.html di root project. Pastikan ada file index.html.");
  }

  await notify(1, 4, "Upload File ke Vercel", `${files.length} file`);
  let fileRefs;
  try {
    fileRefs = [];
    for (const f of files) {
      const buf = Buffer.isBuffer(f.content) ? f.content : Buffer.from(f.content, "utf8");
      const { sha, size } = await vercelUploadFile(buf);
      fileRefs.push({ file: f.path, sha, size });
    }
  } catch (err) {
    throw extractApiError(err, "Vercel Upload File");
  }

  await notify(2, 4, "Membuat Vercel Project", `Project: ${projName}`);
  try {
    await vercelCreateProject(projName);
  } catch (err) {
    throw extractApiError(err, "Vercel Create Project");
  }
  await sleep(1000);

  await notify(3, 4, "Trigger Deployment", "Target: production");
  let deployment;
  try {
    deployment = await vercelCreateDeploymentDirect(projName, fileRefs);
  } catch (err) {
    await vercelDeleteProject(projName).catch(() => {});
    throw extractApiError(err, "Vercel Trigger Deploy");
  }
  const deploymentId = deployment.id || deployment.uid;
  if (!deploymentId) {
    await vercelDeleteProject(projName).catch(() => {});
    throw new Error("[Vercel Trigger Deploy] Deploy ID tidak ditemukan di response");
  }

  let readyDeployment;
  try {
    readyDeployment = await vercelWaitForDeployment(deploymentId, async ({ state, elapsed }) => {
      await notify(3, 4, "Building...", `Status: ${state} | ${elapsed}s`);
    });
  } catch (err) {
    await vercelDeleteProject(projName).catch(() => {});
    throw err;
  }

  await notify(4, 4, "Mengambil URL Production", "");
  await sleep(500);

  let siteUrl = await vercelGetProductionURL(projName);
  if (!siteUrl) {
    const aliases = readyDeployment.alias || readyDeployment.aliases || [];
    const cleanAlias = aliases.find(a => !a.match(/[a-f0-9]{8,}-[a-f0-9]{6,}/));
    siteUrl = cleanAlias ? `https://${cleanAlias}` : `https://${readyDeployment.url}`;
  }

  let domainError = null;
  if (domainName) {
    try {
      await vercelAddDomain(projName, domainName);
    } catch (err) {
      domainError = err.response?.data?.error?.message || err.message;
    }
  }

  return { siteUrl, projName, domainName: domainName || null, domainError, fileCount: files.length };
}

// Deploy 1 file HTML doang (shortcut buat alur "paste HTML langsung").
async function deployHTML(html, projectName, domainName, onProgress) {
  return deployFiles(
    [{ path: "index.html", content: Buffer.from(html, "utf8"), isBinary: false }],
    projectName, domainName, onProgress
  );
}

module.exports = {
  init,
  isConfigured,
  deployHTML,
  deployFiles,
  extractWebZip,
  // manajemen Vercel (owner panel)
  vercelListProjects,
  vercelListDeployments,
  vercelGetDeploymentFileTree,
  vercelGetFileContent,
  flattenFileTree,
  getProjectFiles,
  deleteAllProjects,
  cacheProjectFiles,
  getCachedProjectFiles,
  listCachedProjects,
  deleteCachedProject,
  // primitif (dipakai internal, tapi diekspor juga buat jaga-jaga)
  vercelCreateProject,
  vercelDeleteProject,
  vercelGetProductionURL,
  vercelAddDomain,
};
