const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];

const modules = [
  ["doctor", "Doctor notes (SOAP)"],
  ["lab", "Laboratory"],
  ["radiology", "Radiology / X-ray"],
  ["nursing", "Nursing & MEWS"],
  ["fluid", "Fluid balance"],
  ["transfer", "ISBAR transfers"],
  ["lifesupport", "Life support / ICU"],
  ["discharge", "Discharge summary"],
  ["other", "Consent & docs"]
];

const ROLES = {
  admin: {
    label: "Admin", icon: "🛡️", badgeClass: "admin", defaultName: "Administrator",
    subtitle: "Full NABH Hospital Control",
    canRegisterPatient: true, canEditPatient: true, canDeletePatient: true,
    canViewTabs: ["doctor", "lab", "radiology", "nursing", "fluid", "transfer", "lifesupport", "discharge", "other", "graphs", "gallery"],
    canEditModules: ["doctor", "lab", "radiology", "nursing", "fluid", "transfer", "lifesupport", "discharge", "other"],
    canPrintFull: true, canPrintDischarge: true, canPrintLab: true, canPrintRadiology: true, canChronoRead: true,
    tipTitle: "Full Administrator Access",
    tipBody: "Manage hospital logo & letterhead PDFs, register/edit patients, read all entries date-wise in writer format, and configure department PINs."
  },
  doctor: {
    label: "Doctor / Nursing", icon: "🩺", badgeClass: "doctor", defaultName: "Dr. Clinician",
    subtitle: "Clinical & Nursing Care",
    canRegisterPatient: true, canEditPatient: true, canDeletePatient: false,
    canViewTabs: ["doctor", "nursing", "fluid", "transfer", "lifesupport", "discharge", "other", "lab", "radiology", "graphs", "gallery"],
    canEditModules: ["doctor", "nursing", "fluid", "transfer", "lifesupport", "discharge", "other"],
    canPrintFull: true, canPrintDischarge: true, canPrintLab: true, canPrintRadiology: true, canChronoRead: true,
    tipTitle: "Doctor & Nursing Workspace",
    tipBody: "Register/edit patients, write & edit SOAP notes, MEWS vitals, ISBAR transfers, life support timers, NABH Discharge Summaries, and use the Date-Wise Chronological Reader."
  },
  lab: {
    label: "Laboratory", icon: "🧪", badgeClass: "lab", defaultName: "Lab Technician",
    subtitle: "Pathology & Diagnostics",
    canRegisterPatient: false, canEditPatient: false, canDeletePatient: false,
    canViewTabs: ["lab", "gallery"],
    canEditModules: ["lab"],
    canPrintFull: false, canPrintDischarge: false, canPrintLab: true, canPrintRadiology: false, canChronoRead: false,
    tipTitle: "Laboratory Department Portal",
    tipBody: "Upload lab reports patient-wise, record critical value alerts, edit/delete Lab entries, slide through uploaded files, and print official Hospital Letterhead Lab PDFs."
  },
  radiology: {
    label: "Radiology", icon: "🩻", badgeClass: "radiology", defaultName: "Radiology Staff",
    subtitle: "X-ray, CT, USG & MRI",
    canRegisterPatient: false, canEditPatient: false, canDeletePatient: false,
    canViewTabs: ["radiology", "gallery"],
    canEditModules: ["radiology"],
    canPrintFull: false, canPrintDischarge: false, canPrintLab: false, canPrintRadiology: true, canChronoRead: false,
    tipTitle: "Radiology Department Portal",
    tipBody: "Upload auto-optimized X-ray/CT/USG/MRI scans, document radiation safety checks, slide through patient scans, and print official Hospital Letterhead Radiology PDFs."
  }
};

const sessionKey = "anvi_hospital_session_v6";
const DEFAULT_SETTINGS = {
  prefix: "ANVI",
  facility: "ANVI New Born and Child Hospital",
  tagline: "Multi-Specialty Pediatric & Neonatal Care · Reg. No. JH/RNC/2027",
  location: "Lalpur, Ranchi, Jharkhand",
  phone: "+91 98765 00000",
  email: "care@anvihospital.in",
  logo: "",
  pins: { admin: "1234", doctor: "2222", lab: "3333", radiology: "4444" },
  consultants: [
    "Dr. A. Verma (Pediatrics)",
    "Dr. R. Sharma (Neonatology)",
    "Dr. S. Kumari (General Medicine)",
    "Dr. P. Mishra (Pediatric Surgery)"
  ]
};

let db = { patients: [], audit: [], settings: structuredClone(DEFAULT_SETTINGS) };
let patientMap = new Map();
const fileCache = new Map();
const FILE_CACHE_MAX = 120;
let session = JSON.parse(sessionStorage.getItem(sessionKey) || "null");
let selectedLoginRole = "admin";
let activeView = "overview";
let currentPatient = null;
let activeRecordTab = "doctor";
let pendingFiles = [];
let editingEntryIndex = null;
let editingKeptFiles = [];
let editingRemovedFileIds = [];
let idb = null;
let lastStorageCheck = 0;
const dirty = { overview: true, patients: true, reports: true, ai: true, settings: true, alerts: true };

// Lightbox Carousel State
let lbSlideList = []; // array of fileIds
let lbSlideIdx = 0;
let lbZoom = 1;
let touchStartX = 0;

// High-Load Pagination & Search State
const PAGE_SIZE = 25;
let currentPage = 1;
let searchQuery = "";
let statusFilterVal = "all";
let searchTimer = null;
let thumbObserver = null;

// ============================================================
// HIGH-LOAD INDEXEDDB ENGINE
// ============================================================
function initIDB() {
  return new Promise((resolve) => {
    if (!window.indexedDB) { resolve(null); return; }
    const req = indexedDB.open("anvi_files_db_v1", 2);
    req.onupgradeneeded = e => {
      const store = e.target.result;
      if (!store.objectStoreNames.contains("files")) store.createObjectStore("files", { keyPath: "id" });
      if (!store.objectStoreNames.contains("patients")) store.createObjectStore("patients", { keyPath: "uhid" });
      if (!store.objectStoreNames.contains("meta")) store.createObjectStore("meta", { keyPath: "key" });
    };
    req.onsuccess = e => { idb = e.target.result; resolve(idb); };
    req.onerror = () => resolve(null);
  });
}

function idbReq(storeName, mode, op) {
  return new Promise((resolve) => {
    if (!idb) return resolve(null);
    try {
      const tx = idb.transaction(storeName, mode);
      const st = tx.objectStore(storeName);
      const r = op(st);
      if (r && "onsuccess" in r) { r.onsuccess = () => resolve(r.result); r.onerror = () => resolve(null); }
      else { tx.oncomplete = () => resolve(true); tx.onerror = () => resolve(null); }
    } catch { resolve(null); }
  });
}

function cacheFile(rec) {
  if (!rec || !rec.id) return;
  if (fileCache.size >= FILE_CACHE_MAX) fileCache.delete(fileCache.keys().next().value);
  fileCache.set(rec.id, rec);
}
const idbPutFile = async f => { cacheFile(f); return idbReq("files", "readwrite", st => st.put(f)); };
const idbGetFile = async id => {
  if (fileCache.has(id)) return fileCache.get(id);
  const rec = await idbReq("files", "readonly", st => st.get(id));
  if (rec) cacheFile(rec);
  return rec;
};
const idbDelFile = async id => { fileCache.delete(id); return idbReq("files", "readwrite", st => st.delete(id)); };
const idbPutPatient = p => idbReq("patients", "readwrite", st => st.put(p));
const idbPutMeta = (key, val) => idbReq("meta", "readwrite", st => st.put({ key, val }));
const idbGetMeta = async key => { const r = await idbReq("meta", "readonly", st => st.get(key)); return r ? r.val : null; };

function normalizeSettings(raw) {
  return {
    ...DEFAULT_SETTINGS,
    ...(raw || {}),
    pins: { ...DEFAULT_SETTINGS.pins, ...((raw && raw.pins) || {}) },
    consultants: Array.isArray(raw && raw.consultants) && raw.consultants.length
      ? raw.consultants
      : [...DEFAULT_SETTINGS.consultants]
  };
}

function rebuildPatientIndex() {
  patientMap.clear();
  for (let i = 0; i < db.patients.length; i++) patientMap.set(db.patients[i].uhid, db.patients[i]);
}

function markAllDirty() {
  dirty.overview = dirty.patients = dirty.reports = dirty.ai = dirty.settings = dirty.alerts = true;
}

async function loadAllFromIDB() {
  const patients = (await idbReq("patients", "readonly", st => st.getAll())) || [];
  let settings = await idbGetMeta("settings");
  let audit = (await idbGetMeta("audit")) || [];

  patients.sort((a, b) => new Date(b.created || 0) - new Date(a.created || 0));
  db.patients = patients;
  rebuildPatientIndex();
  db.settings = normalizeSettings(settings);
  db.audit = audit;
  markAllDirty();
  applyHospitalBranding();
  updateStorageEstimate(true);
}

async function persistPatient(p, { skipRefresh = false } = {}) {
  patientMap.set(p.uhid, p);
  await Promise.all([idbPutPatient(p), idbPutMeta("audit", db.audit)]);
  markAllDirty();
  updateStorageEstimate();
  if (session && !skipRefresh) refresh(activeView);
}

async function persistMeta({ skipRefresh = false } = {}) {
  await Promise.all([idbPutMeta("settings", db.settings), idbPutMeta("audit", db.audit)]);
  markAllDirty();
  applyHospitalBranding();
  if (session && !skipRefresh) refresh(activeView);
}

async function updateStorageEstimate(force = false) {
  const now = Date.now();
  if (!force && now - lastStorageCheck < 5000) return;
  lastStorageCheck = now;
  const pill = $("#storageUsageText"), box = $("#storageHealthBox");
  if (!navigator.storage || !navigator.storage.estimate) { if (pill) pill.textContent = `${db.patients.length} pts`; return; }
  try {
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    const usedMB = (usage / 1048576).toFixed(1), quotaGB = (quota / 1073741824).toFixed(1);
    if (pill) pill.textContent = `${usedMB} MB used`;
    if (box) box.innerHTML = `<b>High-Load IndexedDB Active:</b> Using <b>${usedMB} MB</b> of <b>${quotaGB} GB</b> available quota · <b>${db.patients.length}</b> patients · Paginated (${PAGE_SIZE}/page) & auto image compression ON.`;
  } catch {}
}

// --- Hospital Branding (Logo + Name on Front Page, Sidebar & Settings) ---
function applyHospitalBranding() {
  const s = db.settings || DEFAULT_SETTINGS;
  const logoHtml = s.logo ? `<img src="${s.logo}" alt="Hospital Logo">` : `A<span>+</span>`;
  if ($("#frontLogoBox")) $("#frontLogoBox").innerHTML = logoHtml;
  if ($("#sideLogoBox")) $("#sideLogoBox").innerHTML = logoHtml;
  if ($("#frontHospitalName")) $("#frontHospitalName").textContent = s.facility || DEFAULT_SETTINGS.facility;
  if ($("#frontHospitalLoc")) $("#frontHospitalLoc").textContent = (s.location || DEFAULT_SETTINGS.location) + " · NABH-Aligned Care";
  if ($("#frontHospitalPhone")) $("#frontHospitalPhone").textContent = s.phone || DEFAULT_SETTINGS.phone;
  if ($("#footerHospitalName")) $("#footerHospitalName").textContent = s.facility || DEFAULT_SETTINGS.facility;
  if ($("#footerHospitalLoc")) $("#footerHospitalLoc").textContent = s.location || DEFAULT_SETTINGS.location;

  const prev = $("#settingsLogoPreview"), ph = $("#settingsLogoPlaceholder");
  if (prev && ph) {
    if (s.logo) { prev.src = s.logo; prev.style.display = "block"; ph.style.display = "none"; }
    else { prev.style.display = "none"; ph.style.display = "grid"; }
  }
}

// --- Image Auto-Compression ---
function readAsDataURL(file) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
}
async function compressImageIfNeeded(file, maxDim = 1600, quality = 0.82) {
  const rawUrl = await readAsDataURL(file);
  if (!file.type.startsWith("image/") || file.type === "image/svg+xml" || file.size < 180 * 1024) {
    return { dataUrl: rawUrl, size: file.size, type: file.type || "application/octet-stream" };
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let w = img.width, h = img.height;
      if (w > maxDim || h > maxDim) {
        if (w >= h) { h = Math.round((h * maxDim) / w); w = maxDim; }
        else { w = Math.round((w * maxDim) / h); h = maxDim; }
      }
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      c.getContext("2d").drawImage(img, 0, 0, w, h);
      const outUrl = c.toDataURL(file.type === "image/png" ? "image/png" : "image/jpeg", quality);
      resolve({ dataUrl: outUrl, size: Math.round((outUrl.length * 3) / 4), type: file.type === "image/png" ? "image/png" : "image/jpeg" });
    };
    img.onerror = () => resolve({ dataUrl: rawUrl, size: file.size, type: file.type });
    img.src = rawUrl;
  });
}

// --- Utilities ---
function roleCfg() { return ROLES[session ? session.role : "admin"]; }
function canEdit(modKey) { return roleCfg().canEditModules.includes(modKey); }
function canViewTab(tabKey) { return roleCfg().canViewTabs.includes(tabKey); }
function logAudit(action, detail = "") {
  db.audit = db.audit || [];
  const actor = session ? `${session.name} (${ROLES[session.role].label})` : "System";
  db.audit.unshift({ at: new Date().toISOString(), action, detail: `${detail}${detail ? " · " : ""}by ${actor}` });
  if (db.audit.length > 80) db.audit.length = 80;
}
function toast(t) {
  const el = $("#toast"); el.textContent = t; el.classList.add("show");
  clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.remove("show"), 2700);
}
function esc(s) { return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function calcDetailedAge(d) {
  if (!d) return null;
  const b = new Date(d + "T00:00:00"), n = new Date();
  if (isNaN(b) || b > n) return null;
  let years = n.getFullYear() - b.getFullYear();
  let months = n.getMonth() - b.getMonth();
  let days = n.getDate() - b.getDate();
  if (days < 0) {
    months--;
    const prevMonthDays = new Date(n.getFullYear(), n.getMonth(), 0).getDate();
    days += prevMonthDays;
  }
  if (months < 0) { years--; months += 12; }
  const decimalYears = Number((years + months / 12 + days / 365.25).toFixed(2));
  let label = "";
  if (years >= 2) label = months ? `${years} yrs ${months} mos` : `${years} yrs`;
  else if (years === 1) label = months ? `1 yr ${months} mos` : `1 yr`;
  else if (months >= 1) label = days ? `${months} mos ${days} d` : `${months} mos`;
  else label = days === 0 ? "Newborn (0 days)" : `${days} days`;
  return { years: years >= 1 ? years : decimalYears, decimalYears, label };
}
function ageFromDob(d) {
  const info = calcDetailedAge(d);
  return info ? info.years : "";
}
function localDateInputVal(d = new Date()) {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, "0"), day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function localDateTimeInputVal(d = new Date()) {
  return `${localDateInputVal(d)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
function syncPatientWardFromTransfers(p) {
  if (!p) return false;
  const transfers = (p.records && p.records.transfer) || [];
  if (!transfers.length) return false;
  let latest = null, latestTs = -Infinity;
  for (let i = 0; i < transfers.length; i++) {
    const en = transfers[i];
    const toWard = (en.data && en.data["To ward / bed"] || "").trim();
    if (!toWard) continue;
    const dt = new Date(en.data["Date & time"] || en.created);
    const ts = isNaN(dt) ? i : dt.getTime();
    if (ts >= latestTs) { latestTs = ts; latest = toWard; }
  }
  if (latest && p.ward !== latest) { p.ward = latest; return true; }
  return false;
}
function formatPatientAge(p) {
  const info = calcDetailedAge(p.dob);
  if (info) return info.label;
  if (p.age !== undefined && p.age !== null && String(p.age).trim() !== "") return `${p.age} yrs`;
  return "Age N/R";
}
function formatBytes(b) { if (!b) return ""; if (b < 1024) return b + " B"; if (b < 1048576) return (b / 1024).toFixed(1) + " KB"; return (b / 1048576).toFixed(2) + " MB"; }
function parseBP(bpStr) { if (!bpStr) return null; const m = String(bpStr).match(/(\d{2,3})\s*\/\s*(\d{2,3})/); return m ? { sys: Number(m[1]), dia: Number(m[2]) } : null; }
function calcMEWS(data) {
  let score = 0;
  const rr = parseFloat(data["Respiratory rate (/min)"] || data["Respiratory rate"]);
  if (!isNaN(rr)) { if (rr < 9 || rr >= 30) score += 3; else if (rr >= 21) score += 2; else if (rr >= 15) score += 1; }
  const hr = parseFloat(data["Pulse (bpm)"]);
  if (!isNaN(hr)) { if (hr <= 40 || hr >= 130) score += 3; else if (hr >= 111) score += 2; else if (hr <= 50 || hr >= 101) score += 1; }
  const bp = parseBP(data["BP (mmHg)"] || data["BP"]);
  if (bp) { if (bp.sys <= 70) score += 3; else if (bp.sys <= 80 || bp.sys >= 200) score += 2; else if (bp.sys <= 100) score += 1; }
  const t = parseFloat(data["Temperature (°C)"]);
  if (!isNaN(t) && (t < 35 || t >= 38.5)) score += 2;
  const spo2 = parseFloat(data["SpO₂ (%)"]);
  if (!isNaN(spo2) && spo2 < 94) score += 2;
  const avpu = (data["Consciousness (AVPU)"] || "").toLowerCase();
  if (avpu.includes("unresponsive")) score += 3; else if (avpu.includes("pain")) score += 2; else if (avpu.includes("voice")) score += 1;
  return score;
}
function formatDuration(startStr, stopStr) {
  if (!startStr) return { text: "Start time not set", hours: 0, ongoing: false };
  const start = new Date(startStr); if (isNaN(start)) return { text: "Invalid start time", hours: 0, ongoing: false };
  const ongoing = !stopStr, end = stopStr ? new Date(stopStr) : new Date(), diffMs = Math.max(0, end - start);
  const totalMin = Math.floor(diffMs / 60000), days = Math.floor(totalMin / 1440), hrs = Math.floor((totalMin % 1440) / 60), mins = totalMin % 60;
  const parts = []; if (days > 0) parts.push(days + "d"); if (hrs > 0 || days > 0) parts.push(hrs + "h"); parts.push(mins + "m");
  return { text: parts.join(" ") + (ongoing ? " (ongoing)" : ""), hours: diffMs / 3600000, ongoing };
}
function getFluidTotals(d) {
  const iv = parseFloat(d["Intake IV (mL)"]) || 0, oral = parseFloat(d["Intake Oral / NG (mL)"]) || 0, lIn = parseFloat(d["Intake (mL)"]) || 0;
  const intake = (iv + oral) > 0 ? (iv + oral) : lIn;
  const ur = parseFloat(d["Output Urine (mL)"]) || 0, dr = parseFloat(d["Output Drain / Emesis (mL)"]) || 0, lOut = parseFloat(d["Output (mL)"]) || 0;
  const output = (ur + dr) > 0 ? (ur + dr) : lOut;
  return { intake, output, net: intake - output };
}

// --- LOGIN & ROLE UI ---
function selectLoginRole(role) {
  selectedLoginRole = role;
  $$(".role-tile").forEach(t => t.classList.toggle("selected", t.dataset.role === role));
  $("#loginPin").value = db.settings.pins[role] || "";
}

function applyRoleUI() {
  applyHospitalBranding();
  if (!session) {
    $("#loginScreen").classList.remove("hidden");
    $("#appShell").classList.add("hidden");
    return;
  }
  const cfg = roleCfg();
  $("#loginScreen").classList.add("hidden");
  $("#appShell").classList.remove("hidden");

  const initials = (session.name || cfg.defaultName).split(/\s+/).map(w => w[0]).join("").slice(0, 2).toUpperCase();
  $("#sideAvatar").textContent = initials || "ST";
  $("#sideUserName").textContent = session.name || cfg.defaultName;
  $("#sideUserRole").textContent = cfg.label;
  $("#sideRoleSubtitle").textContent = cfg.subtitle;
  const pill = $("#topRolePill"); pill.className = "role-pill " + cfg.badgeClass; pill.textContent = `${cfg.icon} ${cfg.label}`;

  $$("#nav [data-roles]").forEach(el => el.classList.toggle("hidden", !el.dataset.roles.split(",").includes(session.role)));
  $("#overviewRegisterBtn").classList.toggle("hidden", !cfg.canRegisterPatient);
  $("#registryRegisterBtn").classList.toggle("hidden", !cfg.canRegisterPatient);

  const now = new Date(), hr = now.getHours(), greet = hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening";
  $("#welcomeEyebrow").textContent = `${now.toLocaleDateString(undefined, { weekday: "long" }).toUpperCase()} · ${cfg.label.toUpperCase()} PORTAL`;
  $("#welcomeHeading").innerHTML = `${greet}, <span>${esc(session.name || cfg.defaultName)}.</span>`;
  $("#roleTipTitle").textContent = cfg.tipTitle;
  $("#roleTipBody").textContent = cfg.tipBody;

  const allCards = [
    { view: "doctor", roles: ["admin", "doctor"], icon: "✚", cls: "blue", title: "Doctor notes (SOAP)", sub: "NABH SOAP assessment, ICD-10 & plan" },
    { view: "lab", roles: ["admin", "doctor", "lab"], icon: "⌁", cls: "purple", title: "Laboratory", sub: session.role === "lab" ? "Upload, critical alerts & letterhead PDFs" : "View & manage lab orders/results" },
    { view: "radiology", roles: ["admin", "doctor", "radiology"], icon: "▧", cls: "teal", title: "Radiology / X-ray", sub: session.role === "radiology" ? "Upload scans, safety check & letterhead PDFs" : "View X-ray, CT, USG, MRI reports" },
    { view: "nursing", roles: ["admin", "doctor"], icon: "♡", cls: "pink", title: "Nursing & MEWS", sub: "Vitals, pain/fall risk, MEWS & graphs" },
    { view: "fluid", roles: ["admin", "doctor"], icon: "◉", cls: "orange", title: "Fluid balance", sub: "IV/oral intake, urine/drain & chart" },
    { view: "transfer", roles: ["admin", "doctor"], icon: "⇄", cls: "green", title: "ISBAR transfers", sub: "NABH structured ward handover" },
    { view: "lifesupport", roles: ["admin", "doctor"], icon: "♥", cls: "red", title: "Life support / ICU", sub: "Start/stop period & total duration" },
    { view: "discharge", roles: ["admin", "doctor"], icon: "⇪", cls: "violet", title: "Discharge summary", sub: "NABH AI scan & letterhead PDF" }
  ];
  $("#overviewModules").innerHTML = allCards.filter(c => c.roles.includes(session.role)).map(c => `<button class="module-card" data-view="${c.view}"><span class="module-icon ${c.cls}">${c.icon}</span><b>${c.title}</b><small>${c.sub}</small><span class="arrow">↗</span></button>`).join("");

  activeRecordTab = session.role === "lab" ? "lab" : session.role === "radiology" ? "radiology" : "doctor";
  markAllDirty();
  go("overview");
}

function logout() {
  sessionStorage.removeItem(sessionKey);
  session = null; currentPatient = null; editingEntryIndex = null;
  applyRoleUI(); toast("Signed out");
}

function go(view) {
  if (!session) return;
  if (modules.some(x => x[0] === view)) {
    if (!canViewTab(view)) { toast("Your role does not have access to this department."); return; }
    activeRecordTab = view; editingEntryIndex = null;
    if (currentPatient) { openRecord(currentPatient.uhid); return; }
    go("patients"); toast("Select a patient to open " + modules.find(x => x[0] === view)[1]); return;
  }
  if ((view === "settings" || view === "reports") && session.role !== "admin") { toast("Admin access required."); return; }
  activeView = view;
  $$(".page").forEach(p => p.classList.remove("active"));
  const p = $("#view-" + view); if (p) p.classList.add("active");
  $$(".nav-item").forEach(n => n.classList.toggle("active", n.dataset.view === view));
  $("#crumb").textContent = ({ overview: "Overview", patients: "Patient registry", records: "Patient record", ai: "Free AI illness check", reports: "Reports & audit", settings: "Settings, logo & roles" })[view] || view;
  $("#sidebar").classList.remove("open");
  refresh(view);
  if (view === "settings") updateStorageEstimate(true);
}

function makeUHID() {
  const prefix = (db.settings && db.settings.prefix) || "ANVI";
  const yr = new Date().getFullYear();
  let n = db.patients.length + 1, id = `${prefix}-${yr}-${String(n).padStart(6, "0")}`;
  while (patientMap.has(id)) { n++; id = `${prefix}-${yr}-${String(n).padStart(6, "0")}`; }
  return id;
}

function renderConsultantSettingsList() {
  const el = $("#consultantList");
  if (!el) return;
  const list = (db.settings && db.settings.consultants) || [];
  el.innerHTML = list.length
    ? list.map((name, i) => `<span class="consultant-chip">${esc(name)} <button type="button" data-rm-consultant="${i}" title="Remove">×</button></span>`).join("")
    : `<span class="muted">No consultants added yet. Add at least one consultant above.</span>`;
}

function populateConsultantDropdown(selectedVal = "") {
  const sel = $("#patientDoctorSelect");
  if (!sel) return;
  const list = (db.settings && db.settings.consultants) || [];
  const options = [`<option value="">— Select Attending Consultant —</option>`];
  list.forEach(c => options.push(`<option value="${esc(c)}">${esc(c)}</option>`));
  if (selectedVal && !list.includes(selectedVal)) {
    options.push(`<option value="${esc(selectedVal)}">${esc(selectedVal)} (Saved)</option>`);
  }
  sel.innerHTML = options.join("");
  sel.value = selectedVal || "";
}

function updateAgeFromDobField() {
  const dobEl = $("#patientDobInput"), ageInput = $("#patientAgeInput"), preview = $("#dobAgePreview");
  if (!dobEl || !ageInput || !preview) return;
  const info = calcDetailedAge(dobEl.value);
  if (info) {
    ageInput.value = info.years;
    preview.textContent = `Auto-calculated: ${info.label}`;
    preview.classList.add("show");
  } else {
    preview.textContent = "";
    preview.classList.remove("show");
  }
}

function openNewPatientModal(editP = null) {
  if (!roleCfg().canRegisterPatient) { toast("Access Denied: Only Admin or Doctor / Nursing can register patients."); return; }
  const f = $("#patientForm"); f.reset();
  f.querySelectorAll(".input-error").forEach(el => el.classList.remove("input-error"));
  const errBox = $("#patientFormError");
  if (errBox) { errBox.classList.remove("show"); errBox.textContent = ""; }
  $("#patientDobInput").max = localDateInputVal();
  populateConsultantDropdown(editP ? editP.doctor : "");
  $("#editUhid").value = editP ? editP.uhid : "";
  $("#patientModalTitle").textContent = editP ? "Edit patient — " + editP.uhid : "Register patient (NABH AAC)";
  $("#savePatient").textContent = editP ? "Save changes" : "Create patient UHID";
  if (editP) ["name", "guardian", "dob", "age", "weight", "sex", "blood", "admType", "triage", "mlc", "ward", "doctor", "phone", "nok", "idProof", "address", "allergies"].forEach(k => { if (f.elements[k]) f.elements[k].value = editP[k] || ""; });
  updateAgeFromDobField();
  $("#patientDialog").showModal();
}

async function submitPatientForm(e) {
  e.preventDefault();
  if (!roleCfg().canRegisterPatient) { toast("Access Denied."); return; }
  const form = $("#patientForm");
  const errBox = $("#patientFormError");
  form.querySelectorAll(".input-error").forEach(el => el.classList.remove("input-error"));
  if (errBox) { errBox.classList.remove("show"); errBox.textContent = ""; }

  const fd = new FormData(form), editUhid = fd.get("editUhid");
  const dob = (fd.get("dob") || "").trim();
  const autoAge = dob ? String(ageFromDob(dob)) : "";
  const age = (fd.get("age") || "").trim() || autoAge;
  const weight = (fd.get("weight") || "").trim();

  const data = {
    name: (fd.get("name") || "").trim(), guardian: (fd.get("guardian") || "").trim(),
    dob, age, weight, sex: (fd.get("sex") || "").trim(), blood: (fd.get("blood") || "").trim(),
    admType: (fd.get("admType") || "").trim(), triage: (fd.get("triage") || "").trim(), mlc: (fd.get("mlc") || "").trim(),
    ward: (fd.get("ward") || "").trim(), doctor: (fd.get("doctor") || "").trim(), phone: (fd.get("phone") || "").trim(),
    nok: (fd.get("nok") || "").trim(), idProof: (fd.get("idProof") || "").trim(), address: (fd.get("address") || "").trim(),
    allergies: (fd.get("allergies") || "").trim()
  };

  const fail = (msg, fieldName) => {
    if (errBox) { errBox.textContent = "⚠ " + msg; errBox.classList.add("show"); }
    if (fieldName && form.elements[fieldName]) { form.elements[fieldName].classList.add("input-error"); form.elements[fieldName].focus(); }
    toast(msg);
  };

  if (!data.name) return fail("Full name cannot be blank.", "name");
  if (!data.dob && !data.age) return fail("Enter Date of Birth or Age.", "dob");
  if (!data.weight || Number(data.weight) <= 0) return fail("Enter a valid patient Weight (kg).", "weight");
  if (!data.sex) return fail("Please select patient Sex.", "sex");
  if (!data.doctor) return fail("Please select an Attending Consultant from the dropdown.", "doctor");
  if (!data.allergies) return fail("Enter Known Allergies or 'NKDA' (cannot be blank).", "allergies");

  if (editUhid) {
    const p = patientMap.get(editUhid);
    if (p) { Object.assign(p, data); logAudit("Patient updated", `${p.name} (${p.uhid})`); await persistPatient(p, { skipRefresh: true }); $("#patientDialog").close(); toast("Patient updated"); openRecord(p.uhid); }
  } else {
    const p = { uhid: makeUHID(), ...data, created: new Date().toISOString(), records: {} };
    db.patients.unshift(p); patientMap.set(p.uhid, p); logAudit("Patient registered", `${p.name} (${p.uhid})`); await persistPatient(p, { skipRefresh: true }); $("#patientDialog").close(); toast("Patient registered: " + p.uhid); openRecord(p.uhid);
  }
}

function countPatientFiles(p, onlyDept = null) {
  let c = 0;
  Object.entries(p.records || {}).forEach(([k, arr]) => { if (onlyDept && k !== onlyDept) return; arr.forEach(en => { c += (en.files || []).length; }); });
  return c;
}
function countActiveLifeSupport(p) { return (p.records.lifesupport || []).filter(en => en.data["Start date & time"] && !en.data["Stop date & time"]).length; }
function getPatientStatus(p) { if ((p.records.discharge || []).length > 0) return "discharged"; if (countActiveLifeSupport(p) > 0) return "icu"; return "admitted"; }

function buildAlerts() {
  const alerts = [];
  db.patients.slice(0, 150).forEach(p => {
    const nursing = p.records.nursing || [];
    if (nursing.length) {
      const last = nursing[nursing.length - 1].data, mews = calcMEWS(last);
      if (mews >= 4) alerts.push({ crit: true, msg: `<b>${esc(p.name)}</b>: High MEWS Score <b>${mews}</b>` });
      if (parseFloat(last["SpO₂ (%)"]) < 94) alerts.push({ crit: true, msg: `<b>${esc(p.name)}</b>: Low SpO₂ <b>${last["SpO₂ (%)"]}%</b>` });
    }
    (p.records.lab || []).forEach(l => { if ((l.data["Critical Value Alert"] || "").startsWith("Yes")) alerts.push({ crit: true, msg: `<b>${esc(p.name)}</b>: Critical Lab Alert (${esc(l.title)})` }); });
    const activeLS = countActiveLifeSupport(p);
    if (activeLS > 0) alerts.push({ crit: false, msg: `<b>${esc(p.name)}</b> has ${activeLS} active life support run(s).` });
  });
  return alerts.slice(0, 30);
}

function renderPatientTable() {
  const q = searchQuery.trim().toLowerCase();
  const filtered = [];
  for (let i = 0; i < db.patients.length; i++) {
    const p = db.patients[i];
    const st = getPatientStatus(p);
    if (statusFilterVal !== "all" && st !== statusFilterVal) continue;
    if (q) {
      const hit = (p.name && p.name.toLowerCase().includes(q)) || (p.uhid && p.uhid.toLowerCase().includes(q)) || (p.guardian && p.guardian.toLowerCase().includes(q)) || (p.phone && p.phone.toLowerCase().includes(q)) || (p.ward && p.ward.toLowerCase().includes(q));
      if (!hit) continue;
    }
    filtered.push({ p, st });
  }
  const total = filtered.length, totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (currentPage > totalPages) currentPage = totalPages;
  const start = (currentPage - 1) * PAGE_SIZE, pageItems = filtered.slice(start, start + PAGE_SIZE);
  $("#registryCount").textContent = `${total} matching of ${db.patients.length}`;
  $("#pagerInfo").textContent = total ? `Showing ${start + 1}–${Math.min(start + PAGE_SIZE, total)} of ${total} (Page ${currentPage}/${totalPages})` : "Showing 0 of 0";
  $("#prevPageBtn").disabled = currentPage <= 1; $("#nextPageBtn").disabled = currentPage >= totalPages;

  const role = session ? session.role : "admin";
  $("#patientRows").innerHTML = pageItems.length ? pageItems.map(({ p, st }) => {
    const statusBadge = st === "discharged" ? `<span class="badge purple">Discharged</span>` : st === "icu" ? `<span class="badge red">Active ICU/O₂</span>` : `<span class="badge green">Admitted</span>`;
    const tri = (p.triage || "Green"), triBadge = tri.startsWith("Red") ? `<span class="badge red">Red</span>` : tri.startsWith("Yellow") ? `<span class="badge orange">Yellow</span>` : `<span class="badge green">Green</span>`;
    const fileCnt = role === "lab" ? countPatientFiles(p, "lab") : role === "radiology" ? countPatientFiles(p, "radiology") : countPatientFiles(p);
    return `<tr>
      <td><b>${esc(p.name)}</b>${p.guardian ? `<br><small class="muted">C/O ${esc(p.guardian)}</small>` : ""}</td>
      <td><b>${esc(p.uhid)}</b>${p.mlc === "Yes (MLC)" ? ` <span class="badge red">MLC</span>` : ""}</td>
      <td><span class="age-badge">${esc(formatPatientAge(p))}</span> · ${esc(p.sex || "—")}${p.weight ? ` · <b>${esc(p.weight)} kg</b>` : ""}<br><small class="muted">${esc(p.admType || "IPD")}</small></td>
      <td>${triBadge} ${p.ward ? `<small class="muted">${esc(p.ward)}</small>` : ""}</td>
      <td><span class="badge blue">${fileCnt} file(s)</span></td>
      <td>${statusBadge}</td>
      <td><button class="patient-link" data-open="${p.uhid}">Open file →</button></td>
    </tr>`;
  }).join("") : `<tr><td colspan="7" class="empty">No matching patient records found.</td></tr>`;
  dirty.patients = false;
}

function computeStats() {
  const count = db.patients.length;
  let entries = 0, files = 0, activeLS = 0;
  for (let i = 0; i < count; i++) {
    const p = db.patients[i], recs = p.records || {};
    for (const k in recs) {
      const arr = recs[k];
      entries += arr.length;
      for (let j = 0; j < arr.length; j++) if (arr[j].files) files += arr[j].files.length;
    }
    activeLS += countActiveLifeSupport(p);
  }
  return { count, entries, files, activeLS };
}

function refreshAlerts() {
  if (!dirty.alerts) return;
  const alerts = buildAlerts(), nc = $("#notifCount");
  if (alerts.length) { nc.style.display = "grid"; nc.textContent = alerts.length; $("#notifList").className = ""; $("#notifList").innerHTML = alerts.map(a => `<div class="notif-item ${a.crit ? "crit" : ""}">${a.msg}</div>`).join(""); }
  else { nc.style.display = "none"; $("#notifList").className = "empty"; $("#notifList").textContent = "No critical alerts right now."; }
  dirty.alerts = false;
}

function refresh(view = activeView) {
  const count = db.patients.length;
  $("#patientCount").textContent = count;
  if (db.settings) $("#sideFacility").textContent = (db.settings.facility || "ANVI Hospital").split(" ").slice(0, 2).join(" ");

  if (view === "overview" && dirty.overview) {
    const st = computeStats();
    $("#statPatients").textContent = st.count; $("#statEntries").textContent = st.entries; $("#statFiles").textContent = st.files; $("#statICU").textContent = st.activeLS;
    $("#recentPatients").innerHTML = count ? db.patients.slice(0, 5).map(p => `
      <div class="entry"><div class="entry-head"><div><b>${esc(p.name)}</b> <small class="muted">· ${esc(p.uhid)}</small></div><button class="patient-link" data-open="${p.uhid}">Open →</button></div>
      <p><span class="age-badge">${esc(formatPatientAge(p))}</span> · ${esc(p.sex || "Sex N/R")}${p.weight ? " · <b>" + esc(p.weight) + " kg</b>" : ""} ${p.ward ? "· " + esc(p.ward) : ""} · Allergies: <b>${esc(p.allergies || "NKDA")}</b></p></div>`).join("") : `<div class="empty">No patients registered yet. Click "Load demo patient" to explore immediately.</div>`;
    dirty.overview = false;
  } else if (view === "patients" && dirty.patients) {
    renderPatientTable();
  } else if (view === "reports" && dirty.reports) {
    const st = computeStats();
    $("#rPatients").textContent = st.count; $("#rEntries").textContent = st.entries; $("#rFiles").textContent = st.files; $("#rLife").textContent = st.activeLS;
    $("#deptCounts").innerHTML = modules.map(([k, n]) => `<div class="entry" style="display:flex;justify-content:space-between;align-items:center"><b>${n}</b><span class="badge blue">${db.patients.reduce((a, p) => a + (p.records[k] || []).length, 0)} entries</span></div>`).join("");
    const auditEl = $("#auditLog");
    if (db.audit && db.audit.length) {
      auditEl.className = "";
      auditEl.innerHTML = db.audit.slice(0, 20).map(a => `<div class="entry" style="padding:10px 12px"><div class="entry-head" style="margin:0"><b>${esc(a.action)}</b><small class="muted">${new Date(a.at).toLocaleString()}</small></div>${a.detail ? `<small class="muted">${esc(a.detail)}</small>` : ""}</div>`).join("");
    } else { auditEl.className = "empty"; auditEl.textContent = "No activity recorded yet."; }
    dirty.reports = false;
  } else if (view === "settings" && dirty.settings && db.settings) {
    $("#facilityName").value = db.settings.facility || "";
    $("#facilityTagline").value = db.settings.tagline || "";
    $("#facilityLocation").value = db.settings.location || "";
    $("#facilityPhone").value = db.settings.phone || "";
    $("#facilityEmail").value = db.settings.email || "";
    $("#uhidPrefix").value = db.settings.prefix || "ANVI";
    $("#pinAdmin").value = db.settings.pins.admin || "1234";
    $("#pinDoctor").value = db.settings.pins.doctor || "2222";
    $("#pinLab").value = db.settings.pins.lab || "3333";
    $("#pinRadiology").value = db.settings.pins.radiology || "4444";
    renderConsultantSettingsList();
    dirty.settings = false;
  } else if (view === "ai" && dirty.ai) {
    const sel = $("#aiPatient");
    if (sel) { const old = sel.value; sel.innerHTML = '<option value="">— Optional: choose patient —</option>' + db.patients.slice(0, 200).map(p => `<option value="${p.uhid}">${esc(p.name)} — ${esc(p.uhid)}</option>`).join(""); sel.value = old; }
    dirty.ai = false;
  }

  refreshAlerts();
}

// --- Patient Record View ---
function openRecord(id) {
  const p = patientMap.get(id); if (!p) return;
  currentPatient = p;
  const cfg = roleCfg(), role = session ? session.role : "admin";
  if (!canViewTab(activeRecordTab)) activeRecordTab = cfg.canViewTabs[0];

  $("#recordName").textContent = p.name;
  const ageText = formatPatientAge(p);
  $("#recordMeta").textContent = `${p.uhid} · Age: ${ageText} · ${p.sex || "Sex N/R"} · Weight: ${p.weight ? p.weight + " kg" : "N/R"}${p.ward ? " · " + p.ward : ""}`;

  const actions = [];
  if (cfg.canChronoRead) actions.push(`<button class="primary" id="btnChronoRead">📖 Date-Wise Reader</button>`);
  if (cfg.canPrintFull) actions.push(`<button class="success" id="btnPrintFull">↓ Full Letterhead PDF</button>`);
  if (cfg.canPrintDischarge) actions.push(`<button class="teal-btn" id="btnPrintDischarge">⇪ Discharge PDF</button>`);
  if (role === "lab") actions.push(`<button class="primary" id="btnPrintLab">🖨 Lab Letterhead PDF</button>`);
  if (role === "radiology") actions.push(`<button class="primary" id="btnPrintRad">🖨 Radiology Letterhead PDF</button>`);
  if (cfg.canEditPatient) actions.push(`<button class="secondary" id="btnEditPatient">✎ Edit patient</button>`);
  actions.push(`<button class="secondary" data-view="patients">← Registry</button>`);
  $("#recordHeaderActions").innerHTML = actions.join("");

  if ($("#btnChronoRead")) $("#btnChronoRead").onclick = () => openChronologicalReader(currentPatient);
  if ($("#btnPrintFull")) $("#btnPrintFull").onclick = () => downloadFullPatientPdf(currentPatient);
  if ($("#btnPrintDischarge")) $("#btnPrintDischarge").onclick = () => downloadDischargePdf(currentPatient);
  if ($("#btnPrintLab")) $("#btnPrintLab").onclick = () => downloadDepartmentPdf(currentPatient, "lab", "LABORATORY REPORT");
  if ($("#btnPrintRad")) $("#btnPrintRad").onclick = () => downloadDepartmentPdf(currentPatient, "radiology", "RADIOLOGY / IMAGING REPORT");
  if ($("#btnEditPatient")) $("#btnEditPatient").onclick = () => openNewPatientModal(currentPatient);

  const hasAllergy = p.allergies && !/^(nkda|none|no known|not known)/i.test(p.allergies.trim());
  $("#patientBanner").innerHTML = `
    <div>
      <b>${esc(p.name)} <span style="font-weight:500;font-size:13px;opacity:.85">(${esc(p.uhid)})</span></b>
      <small>${p.guardian ? "C/O " + esc(p.guardian) + " · " : ""}${esc(p.admType || "IPD")} · Admitted ${new Date(p.created).toLocaleString()}${p.doctor ? " · Dr. " + esc(p.doctor.replace(/^Dr\.\s*/i, "")) : ""}</small>
      <div class="banner-alerts">
        <span class="banner-pill age-highlight">🎂 Age: ${esc(ageText)}${p.dob ? ` (DOB: ${esc(p.dob)})` : ""}</span>
        <span class="banner-pill weight-pill">⚖️ Weight: ${p.weight ? esc(p.weight) + " kg" : "N/R"}</span>
        <span class="banner-pill ${hasAllergy ? "allergy" : ""}">Allergy: ${esc(p.allergies || "NKDA")}</span>
        <span class="banner-pill">Blood: ${esc(p.blood || "N/R")}</span>
        <span class="banner-pill">Triage: ${esc(p.triage || "Green")}</span>
        ${p.mlc === "Yes (MLC)" ? `<span class="banner-pill mlc">⚠ MLC CASE</span>` : ""}
      </div>
    </div>
    <div style="text-align:right">
      <small>Ward / Bed: <b>${esc(p.ward || "N/R")}</b></small><br>
      <small>Contact: <b>${esc(p.phone || "N/R")}</b></small><br>
      <small>Attachments: <b>${countPatientFiles(p)} file(s)</b></small>
    </div>`;

  const allTabs = [...modules, ["graphs", "Vitals & Graphs"], ["gallery", "All Files & Images"]];
  $("#recordTabs").innerHTML = allTabs.filter(([k]) => canViewTab(k)).map(([k, n]) => {
    let cnt = k === "gallery" ? (role === "lab" ? countPatientFiles(p, "lab") : role === "radiology" ? countPatientFiles(p, "radiology") : countPatientFiles(p))
      : k === "graphs" ? ((p.records.nursing || []).length + (p.records.fluid || []).length)
      : (p.records[k] || []).length;
    return `<button data-tab="${k}" class="${k === activeRecordTab ? "active" : ""}">${n} <span class="tab-count">${cnt}</span></button>`;
  }).join("");

  renderRecord();
  go("records");
}

function getFieldDefs(key) {
  return {
    doctor: [["Date & time", "datetime-local"], ["Note type (NABH)", "select:Initial Assessment,Daily Progress (SOAP),Procedure Note,Specialist Consult,Pre-Discharge Review"], ["Doctor name & Reg. No.", "text"], ["Next reassessment / review", "datetime-local"], ["Subjective — Chief complaints & history", "textarea"], ["Objective — Examination findings", "textarea"], ["Assessment — Provisional / Working Dx (ICD-10)", "textarea"], ["Plan — Investigations, medicines & care orders", "textarea"]],
    lab: [["Order / test name", "text"], ["Sample type & Sample ID", "text"], ["Collection date & time", "datetime-local"], ["Reporting date & time", "datetime-local"], ["Status", "select:Ordered,Collected,Processing,Verified / Completed,Critical Alert"], ["Critical Value Alert", "select:No,Yes — Clinician Notified & Read-Back Done"], ["Result / key values & reference range", "textarea"], ["Verified by (Pathologist / Tech)", "text"]],
    radiology: [["Modality", "select:X-ray,CT,USG,MRI,Echo,Fluoroscopy,Other"], ["Body part & view (e.g. Chest PA)", "text"], ["Study date & time", "datetime-local"], ["Radiation safety / LMP & shielding check", "select:Verified / Lead Apron Used,Not Applicable (USG/MRI),Emergency Override"], ["Critical finding communicated", "select:No,Yes — Doctor Informed Immediately"], ["Reported by (Radiologist / Tech)", "text"], ["Clinical indication", "textarea"], ["Radiology findings & impression", "textarea"]],
    nursing: [["Date & time", "datetime-local"], ["Shift", "select:Morning,Evening,Night"], ["Nurse name", "text"], ["Temperature (°C)", "number"], ["Pulse (bpm)", "number"], ["BP (mmHg)", "text"], ["SpO₂ (%)", "number"], ["Respiratory rate (/min)", "number"], ["Pain score (0–10 / FLACC)", "select:0 (No Pain),1–3 (Mild),4–6 (Moderate),7–10 (Severe)"], ["Fall risk (NABH)", "select:Low Risk,Moderate Risk,High Risk (Side Rails Up)"], ["Consciousness (AVPU)", "select:Alert,Voice responsive,Pain responsive,Unresponsive"], ["Nursing care & medication administration notes", "textarea"]],
    fluid: [["Date & time", "datetime-local"], ["Shift / period", "select:Morning (8h),Evening (8h),Night (8h),24-Hour Total"], ["Intake IV (mL)", "number"], ["Intake Oral / NG (mL)", "number"], ["Output Urine (mL)", "number"], ["Output Drain / Emesis (mL)", "number"], ["Intake & output details", "text"], ["Recorded by", "text"]],
    transfer: [["Date & time", "datetime-local"], ["From ward / bed", "text"], ["To ward / bed", "text"], ["Transfer stability", "select:Stable,Guarded / Monitored,Critical (Doctor Escort)"], ["ISBAR Handover — Situation, Background, Assessment & Recommendation", "textarea"], ["Handover given by", "text"], ["Handover received by", "text"]],
    lifesupport: [["Support type", "select:Oxygen (Nasal Prongs/Mask),HFNC,CPAP,Non-invasive ventilation (NIV),Mechanical ventilation,Inotropes,Phototherapy / Warmer,Other"], ["Device / settings (FiO₂, PEEP, flow, mode)", "text"], ["Start date & time", "datetime-local"], ["Stop date & time", "datetime-local"], ["Status", "select:Active (Ongoing),Completed (Stopped),Weaned / Stepped down"], ["Responsible clinician", "text"], ["Observations / ABG / weaning notes", "textarea"]],
    discharge: [["Discharge date & time", "datetime-local"], ["Discharge type", "select:Routine / Recovered,LAMA (Against Medical Advice),Referred / Transferred,Follow-up Discharge,Death Summary"], ["Condition & vitals at discharge", "text"], ["Discharging doctor & Reg. No.", "text"], ["Final diagnosis (with ICD-10 if applicable)", "textarea"], ["Presenting complaints & admission findings", "textarea"], ["Key investigations & radiology summary", "textarea"], ["Hospital course, treatment & life support duration", "textarea"], ["Discharge medications (Dose, Route, Frequency, Duration)", "textarea"], ["Diet, activity & home care instructions", "textarea"], ["When to seek urgent care (Red-Flag warning signs)", "textarea"], ["Follow-up date, consultant & patient education status", "text"]],
    other: [["Date & time", "datetime-local"], ["Document category (NABH PRE)", "select:Informed Procedure Consent,General Admission Consent,High-Risk Consent,Referral Letter,External Report,Insurance / TPA,Birth / Vaccination Record,Other"], ["Document title", "text"], ["Notes / consent witness details", "textarea"], ["Uploaded by", "text"]]
  }[key];
}

function generateDischargeSummaryFromRecords(p) {
  const docs = p.records.doctor || [], labs = p.records.lab || [], rads = p.records.radiology || [];
  const nurs = p.records.nursing || [], fluid = p.records.fluid || [], ls = p.records.lifesupport || [];
  const dxSet = new Set(), symList = [], planList = [];
  docs.forEach(d => {
    const dx = d.data["Assessment — Provisional / Working Dx (ICD-10)"] || d.data["Clinical impression / provisional Dx"];
    const sy = d.data["Subjective — Chief complaints & history"] || d.data["Assessment / symptoms"];
    const pl = d.data["Plan — Investigations, medicines & care orders"] || d.data["Plan / medicines / follow-up"];
    if (dx) dxSet.add(dx); if (sy) symList.push(sy); if (pl) planList.push(pl);
  });
  let admVitals = "", disVitals = "Stable, afebrile, maintaining SpO₂ on room air";
  if (nurs.length) {
    const f = nurs[0].data, l = nurs[nurs.length - 1].data;
    admVitals = `Admission Vitals: Temp ${f["Temperature (°C)"] || "—"}°C, Pulse ${f["Pulse (bpm)"] || "—"} bpm, BP ${f["BP (mmHg)"] || f["BP"] || "—"}, SpO₂ ${f["SpO₂ (%)"] || "—"}%.`;
    disVitals = `Stable / Improved — Temp ${l["Temperature (°C)"] || "—"}°C, Pulse ${l["Pulse (bpm)"] || "—"} bpm, BP ${l["BP (mmHg)"] || l["BP"] || "—"}, SpO₂ ${l["SpO₂ (%)"] || "—"}%`;
  }
  const invLines = [
    ...labs.map(l => `Lab (${l.data["Order / test name"] || l.title}): ${l.data["Result / key values & reference range"] || l.data["Status"] || "Done"}`),
    ...rads.map(r => `Radiology (${r.data["Body part & view (e.g. Chest PA)"] || r.data["Modality"]}): ${r.data["Radiology findings & impression"] || "Scan attached"}`)
  ];
  let fluidStr = "";
  if (fluid.length) { let tin = 0, tout = 0; fluid.forEach(x => { const ft = getFluidTotals(x.data); tin += ft.intake; tout += ft.output; }); fluidStr = `Fluid Balance monitored (Intake ${tin} mL, Output ${tout} mL, Net ${tin - tout >= 0 ? "+" : ""}${tin - tout} mL).`; }
  let lsStr = ls.length ? "Life Support / Oxygen therapy: " + ls.map(x => `${x.data["Support type"] || "Support"} — ${formatDuration(x.data["Start date & time"], x.data["Stop date & time"]).text}`).join("; ") + "." : "";
  const course = [`Patient ${p.name} (${p.uhid}) was admitted under ${p.doctor || "treating team"}${p.ward ? " in " + p.ward : ""} and managed as per NABH clinical protocols.`, fluidStr, lsStr, "Patient responded well to treatment and is discharged in stable condition."].filter(Boolean).join("\n");
  const nextWeek = new Date(Date.now() + 7 * 86400000).toLocaleDateString();
  return {
    cond: disVitals, finalDx: dxSet.size ? [...dxSet].join("; ") : "To be confirmed by discharging doctor",
    complaints: [symList.join(" | "), admVitals].filter(Boolean).join("\n") || "Recorded in SOAP notes.",
    investigations: invLines.join("\n") || "No abnormal investigations recorded.", course,
    meds: planList.join("\n") || "1. Continue prescribed oral medications as advised.",
    diet: "Soft nutritious home-cooked diet, plenty of oral fluids, adequate rest.",
    warnings: `Return immediately or call ${db.settings.phone || "Hospital Emergency"} if high fever, fast/difficult breathing, SpO₂ < 94%, persistent vomiting, poor feeding, or drowsiness occurs.`,
    followup: `OPD Review on ${nextWeek} with ${p.doctor || "Treating Consultant"} · Patient/Guardian discharge education completed.`
  };
}

// --- POPUP SINGLE ENTRY VIEW MODAL ---
function openEntryPopup(modKey, idx) {
  if (!currentPatient) return;
  const modLabel = modules.find(x => x[0] === modKey)?.[1] || modKey;
  const en = (currentPatient.records[modKey] || [])[idx];
  if (!en) return;
  $("#evDept").textContent = `${modLabel} · ${currentPatient.name} (${currentPatient.uhid})`;
  $("#evTitle").textContent = en.title || modLabel;
  $("#evMeta").textContent = `Saved: ${new Date(en.created).toLocaleString()} · Entered by: ${en.by || "Staff"}${en.updated ? " · Last edited: " + new Date(en.updated).toLocaleString() : ""}`;
  $("#evBody").innerHTML = Object.entries(en.data)
    .filter(([, v]) => v !== "" && v != null)
    .map(([k, v]) => `<div style="margin-bottom:10px"><b style="color:#0a2239;display:block;font-size:12px;text-transform:uppercase;letter-spacing:.4px">${esc(k)}</b><div style="color:#22384f;white-space:pre-wrap">${esc(v)}</div></div>`)
    .join("") || `<div class="empty">No details recorded.</div>`;

  const filesWrap = $("#evFiles");
  if ((en.files || []).length) {
    filesWrap.innerHTML = en.files.map(f => `
      <div class="att-card" data-open-file="${esc(f.id)}" title="Click to slide & view">
        ${f.type.startsWith("image/") ? `<img src="" data-thumb="${esc(f.id)}" alt="${esc(f.name)}">` : `<div class="att-icon">${f.name.split(".").pop().slice(0,4).toUpperCase()}</div>`}
        <div class="att-meta"><b>${esc(f.name)}</b><small>${formatBytes(f.size)}</small></div>
      </div>`).join("");
    hydrateThumbnailsLazy(filesWrap);
  } else { filesWrap.innerHTML = ""; }
  $("#entryViewDialog").showModal();
}

// --- CHRONOLOGICAL DATE-WISE WRITER FORMAT READER (DOCTOR & ADMIN) ---
function buildChronologicalItems(p, order = "desc") {
  const all = [];
  modules.forEach(([k, label]) => {
    (p.records[k] || []).forEach((en, idx) => {
      const dtStr = en.data["Date & time"] || en.data["Study date & time"] || en.data["Collection date & time"] || en.data["Start date & time"] || en.data["Discharge date & time"] || en.created;
      const dt = new Date(dtStr || en.created);
      all.push({ modKey: k, modLabel: label, idx, en, ts: isNaN(dt) ? new Date(en.created).getTime() : dt.getTime() });
    });
  });
  all.sort((a, b) => order === "asc" ? a.ts - b.ts : b.ts - a.ts);
  return all;
}

function renderChronologicalBody(p) {
  const order = $("#chronoOrder").value || "desc";
  const items = buildChronologicalItems(p, order);
  if (!items.length) { $("#chronoBody").innerHTML = `<div class="empty">No clinical entries recorded yet for this patient.</div>`; return; }

  // Group by calendar date
  const groups = new Map();
  items.forEach(it => {
    const dayKey = new Date(it.ts).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    if (!groups.has(dayKey)) groups.set(dayKey, []);
    groups.get(dayKey).push(it);
  });

  let html = "";
  groups.forEach((list, dayLabel) => {
    html += `<div class="writer-date-group"><div class="writer-date-hdr">📅 ${esc(dayLabel)}</div>`;
    list.forEach(it => {
      const timeStr = new Date(it.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      const lines = Object.entries(it.en.data)
        .filter(([, v]) => v !== "" && v != null)
        .map(([k, v]) => `<b>${esc(k)}:</b> ${esc(v)}`)
        .join("\n");
      const filesHtml = (it.en.files || []).length
        ? `<div class="preview-strip" style="margin-top:8px">${it.en.files.map(f => `<span class="badge blue" style="cursor:pointer" data-open-file="${esc(f.id)}">📎 ${esc(f.name)}</span>`).join("")}</div>` : "";
      html += `<div class="writer-entry">
        <div class="writer-entry-meta">
          <span><span class="badge blue">${esc(it.modLabel)}</span> &nbsp;<b>${esc(it.en.title || it.modLabel)}</b></span>
          <span>🕒 ${esc(timeStr)} · by ${esc(it.en.by || "Staff")}</span>
        </div>
        <div class="writer-entry-body">${lines}</div>
        ${filesHtml}
      </div>`;
    });
    html += `</div>`;
  });
  $("#chronoBody").innerHTML = html;
}

function openChronologicalReader(p) {
  if (!p) return;
  $("#chronoTitle").textContent = `${p.name} (${p.uhid}) — Date-Wise Clinical Book`;
  $("#chronoSub").textContent = `All saved entries across every department in one continuous writer-style timeline.`;
  renderChronologicalBody(p);
  $("#chronologicalDialog").showModal();
}

function renderRecord() {
  if (!currentPatient) return;
  if (activeRecordTab === "graphs") { renderGraphsTab(); return; }
  if (activeRecordTab === "gallery") { renderGalleryTab(); return; }

  const key = activeRecordTab, title = modules.find(x => x[0] === key)[1], fields = getFieldDefs(key);
  const entries = currentPatient.records[key] || [], writable = canEdit(key);
  const isEditing = writable && editingEntryIndex !== null && entries[editingEntryIndex];
  const editObj = isEditing ? entries[editingEntryIndex] : null;
  if (!isEditing) { pendingFiles = []; editingKeptFiles = []; editingRemovedFileIds = []; }

  let deptPrintBtn = "";
  if (key === "lab" && roleCfg().canPrintLab) deptPrintBtn = `<button class="primary" id="inlinePrintLab">🖨 Print Lab Letterhead PDF</button>`;
  else if (key === "radiology" && roleCfg().canPrintRadiology) deptPrintBtn = `<button class="primary" id="inlinePrintRad">🖨 Print Radiology Letterhead PDF</button>`;
  else if (key === "discharge" && roleCfg().canPrintDischarge) deptPrintBtn = `<button class="teal-btn" id="inlinePrintDis">⇪ Download Letterhead Discharge PDF</button>`;
  else deptPrintBtn = `<button class="secondary" data-tab="gallery">View all files →</button>`;

  let topWidgetHtml = "";
  if (!writable) topWidgetHtml = `<div class="notice readonly" style="margin-bottom:12px">👁️ <b>View-only department report:</b> Logged in as <b>${esc(roleCfg().label)}</b>. Click <b>View</b> on any entry or click any image to slide through scans.</div>`;
  else if (key === "lifesupport") {
    const totals = {}; let activeCount = 0;
    entries.forEach(en => { const t = en.data["Support type"] || "Other", dur = formatDuration(en.data["Start date & time"], en.data["Stop date & time"]); if (dur.ongoing) activeCount++; totals[t] = (totals[t] || 0) + dur.hours; });
    topWidgetHtml = `<div class="ls-summary-grid"><div class="ls-card ${activeCount ? "active-run" : ""}"><small>Currently active runs</small><b>${activeCount}</b><small>${activeCount ? "Leave Stop time blank while running" : "All runs completed"}</small></div>${Object.entries(totals).map(([t, hrs]) => `<div class="ls-card"><small>${esc(t)}</small><b>${Math.floor(hrs/24)?Math.floor(hrs/24)+"d ":""}${Math.floor(hrs%24)}h ${Math.round((hrs-Math.floor(hrs))*60)}m</b><small>Total recorded duration</small></div>`).join("")}</div>`;
  } else if (key === "nursing" && entries.length) {
    topWidgetHtml = `<div class="charts-grid" style="margin-bottom:14px"><div class="chart-card"><h4>Blood Pressure & Pulse Trend</h4><div class="chart-sub">Auto-plotted from Nursing entries</div><canvas id="miniBpCanvas"></canvas><div class="chart-legend"><span><i style="background:#d9384e"></i>Systolic</span><span><i style="background:#e0781f"></i>Diastolic</span><span><i style="background:#1868db"></i>Pulse</span></div></div><div class="chart-card"><h4>SpO₂ (%) & Temperature (°C)</h4><div class="chart-sub">Oxygen drop & fever spikes</div><canvas id="miniSpo2Canvas"></canvas><div class="chart-legend"><span><i style="background:#139367"></i>SpO₂</span><span><i style="background:#6646d1"></i>Temp</span></div></div></div>`;
  } else if (key === "fluid" && entries.length) {
    topWidgetHtml = `<div class="chart-card" style="margin-bottom:14px"><h4>Fluid Balance Graph (Intake vs Output vs Net mL)</h4><div class="chart-sub">IV + Oral Intake vs Urine + Drain Output</div><canvas id="miniFluidCanvas"></canvas><div class="chart-legend"><span><i style="background:#1868db"></i>Intake</span><span><i style="background:#e0781f"></i>Output</span><span><i style="background:#139367"></i>Net</span></div></div>`;
  } else if (key === "discharge") {
    topWidgetHtml = `<div class="notice" style="margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap"><div><b>NABH AAC.14 Discharge Assistant:</b> Auto-scan SOAP Notes, Labs, Radiology, Vitals, Fluid Balance & Life Support duration.</div><button type="button" class="primary" id="aiGenerateDischargeBtn">✧ Auto-Generate AI Discharge Summary</button></div>`;
  }

  const keptFilesHtml = editingKeptFiles.length ? `<div class="preview-strip" id="keptFilesStrip">${editingKeptFiles.map((f, i) => `<div class="att-card" style="cursor:default">${f.type.startsWith("image/") ? `<img src="" data-thumb="${esc(f.id)}">` : `<div class="att-icon">${f.name.split(".").pop().slice(0,4).toUpperCase()}</div>`}<div class="att-meta"><b>${esc(f.name)}</b><small>Existing</small></div><button type="button" class="att-rm" data-rm-kept="${i}">×</button></div>`).join("")}</div>` : "";

  const formSectionHtml = writable ? `
    <form id="entryForm" class="entry-form">
      <div id="entryFormError" class="form-error-banner"></div>
      ${fields.map((f, i) => {
        const name = "f" + i, defaultVal = (!isEditing && key === "transfer" && f[0] === "From ward / bed") ? (currentPatient.ward || "") : "";
        const val = isEditing ? (editObj.data[f[0]] ?? "") : defaultVal;
        const placeholder = f[0].includes("BP") ? "e.g. 120/80" : f[0].includes("Stop date") ? "Leave blank if ongoing" : "";
        const el = f[1] === "textarea" ? `<textarea name="${name}" rows="${key === "discharge" ? "3" : "2"}">${esc(val)}</textarea>`
          : f[1].startsWith("select:") ? `<select name="${name}">${f[1].slice(7).split(",").map(x => `<option ${x === val ? "selected" : ""}>${x}</option>`).join("")}</select>`
          : `<input name="${name}" type="${f[1]}" ${f[1] === "number" ? 'step="any"' : ""} value="${esc(val)}" placeholder="${placeholder}">`;
        return `<label class="${f[1] === "textarea" ? "wide" : ""}">${f[0]}${el}</label>`;
      }).join("")}
      <div class="wide upload-box">
        <label style="cursor:pointer;gap:4px"><span>📎 Upload files / images (X-ray, lab PDF, photo, consent)</span><input type="file" id="entryFileInput" multiple accept="image/*,.pdf,.doc,.docx,.txt"></label>
        ${keptFilesHtml}<div class="preview-strip" id="pendingPreview"></div>
      </div>
      <div class="wide btn-row">
        <button class="primary" type="submit">${isEditing ? "✓ Update " + title.toLowerCase() + " entry" : "＋ Save " + title.toLowerCase() + " entry"}</button>
        ${isEditing ? `<button class="secondary" type="button" id="cancelEditBtn">Cancel edit</button>` : ""}
      </div>
    </form>` : "";

  const html = `
    <div class="panel-head">
      <div><h3>${isEditing ? "✎ Editing " + title + " entry" : title}</h3><p class="muted">UHID: <b>${esc(currentPatient.uhid)}</b></p></div>
      <div class="btn-row">${deptPrintBtn}</div>
    </div>
    ${topWidgetHtml}${formSectionHtml}
    <div class="entry-list">
      <h3>Saved entries (${entries.length})</h3>
      <div id="entriesContainer">${entries.length ? entries.slice().reverse().map((en, revIdx) => {
        const origIdx = entries.length - 1 - revIdx;
        let extraBadge = "";
        if (key === "lifesupport") { const dur = formatDuration(en.data["Start date & time"], en.data["Stop date & time"]); extraBadge = `<span class="badge ${dur.ongoing ? "red" : "green"}">⏱ ${esc(dur.text)}</span>`; }
        else if (key === "nursing") { const mews = calcMEWS(en.data); extraBadge = `<span class="badge ${mews >= 4 ? "red" : mews >= 2 ? "orange" : "green"}">MEWS: ${mews}</span>`; }
        else if (key === "fluid") { const ft = getFluidTotals(en.data); extraBadge = `<span class="badge ${ft.net < -300 ? "red" : "blue"}">Net: ${ft.net > 0 ? "+" : ""}${ft.net} mL</span>`; }
        const filesHtml = (en.files || []).length ? `<div class="preview-strip" style="margin-top:8px">${en.files.map(f => `<div class="att-card" data-open-file="${esc(f.id)}" title="Click to slide & view">${f.type.startsWith("image/") ? `<img src="" data-thumb="${esc(f.id)}">` : `<div class="att-icon">${f.name.split(".").pop().slice(0,4).toUpperCase()}</div>`}<div class="att-meta"><b>${esc(f.name)}</b><small>${formatBytes(f.size)}</small></div></div>`).join("")}</div>` : "";
        return `<div class="entry ${isEditing && editingEntryIndex === origIdx ? "editing" : ""}">
          <div class="entry-head">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><b>${esc(en.title || title)}</b>${extraBadge}<small class="muted">· ${new Date(en.created).toLocaleString()} · by ${esc(en.by || "Staff")}${en.updated ? " (edited)" : ""}</small></div>
            <div class="btn-row">
              <button class="secondary" style="padding:4px 9px;font-size:11px" data-view-entry="${key}:${origIdx}">👁 View</button>
              ${key === "discharge" ? `<button class="teal-btn" style="padding:4px 10px;font-size:11px" data-print-discharge="${origIdx}">⇪ Letterhead PDF</button>` : ""}
              ${writable && key === "lifesupport" && !en.data["Stop date & time"] ? `<button class="success" style="padding:4px 9px;font-size:11px" data-stop-ls="${origIdx}">⏹ Stop Now</button>` : ""}
              ${writable ? `<button class="secondary" style="padding:4px 9px;font-size:11px" data-edit-entry="${key}:${origIdx}">✎ Edit</button>` : ""}
              ${writable ? `<button class="danger" style="padding:4px 9px;font-size:11px" data-del-entry="${key}:${origIdx}">Delete</button>` : ""}
            </div>
          </div>
          <div class="entry-kv">${Object.entries(en.data).filter(([, v]) => v !== "" && v != null).map(([k, v]) => `<span><b>${esc(k)}:</b> ${esc(v).replace(/\n/g, "<br>")}</span>`).join("")}</div>
          ${filesHtml}
        </div>`;
      }).join("") : `<div class="empty">No ${title.toLowerCase()} entries yet for this patient.</div>`}</div>
    </div>`;

  $("#recordPanel").innerHTML = html;
  hydrateThumbnailsLazy($("#recordPanel"));

  if ($("#inlinePrintLab")) $("#inlinePrintLab").onclick = () => downloadDepartmentPdf(currentPatient, "lab", "LABORATORY REPORT");
  if ($("#inlinePrintRad")) $("#inlinePrintRad").onclick = () => downloadDepartmentPdf(currentPatient, "radiology", "RADIOLOGY / IMAGING REPORT");
  if ($("#inlinePrintDis")) $("#inlinePrintDis").onclick = () => downloadDischargePdf(currentPatient);
  if (key === "nursing" && entries.length) drawVitalsCharts(currentPatient, "miniBpCanvas", "miniSpo2Canvas");
  else if (key === "fluid" && entries.length) drawFluidChart(currentPatient, "miniFluidCanvas");
  if (!writable) return;

  const aiDisBtn = $("#aiGenerateDischargeBtn");
  if (aiDisBtn) aiDisBtn.onclick = () => {
    const gen = generateDischargeSummaryFromRecords(currentPatient), form = $("#entryForm");
    if (form.elements["f0"] && !form.elements["f0"].value) form.elements["f0"].value = localDateTimeInputVal();
    if (form.elements["f2"]) form.elements["f2"].value = gen.cond;
    if (form.elements["f3"] && !form.elements["f3"].value) form.elements["f3"].value = currentPatient.doctor || (session ? session.name : "");
    if (form.elements["f4"]) form.elements["f4"].value = gen.finalDx;
    if (form.elements["f5"]) form.elements["f5"].value = gen.complaints;
    if (form.elements["f6"]) form.elements["f6"].value = gen.investigations;
    if (form.elements["f7"]) form.elements["f7"].value = gen.course;
    if (form.elements["f8"]) form.elements["f8"].value = gen.meds;
    if (form.elements["f9"]) form.elements["f9"].value = gen.diet;
    if (form.elements["f10"]) form.elements["f10"].value = gen.warnings;
    if (form.elements["f11"]) form.elements["f11"].value = gen.followup;
    toast("NABH Discharge Summary pre-filled!");
  };

  $$("#keptFilesStrip [data-rm-kept]").forEach(btn => {
    btn.onclick = () => {
      const removed = editingKeptFiles.splice(Number(btn.dataset.rmKept), 1)[0];
      if (removed && removed.id) editingRemovedFileIds.push(removed.id);
      renderRecord();
    };
  });
  const cancelBtn = $("#cancelEditBtn");
  if (cancelBtn) cancelBtn.onclick = () => { editingEntryIndex = null; pendingFiles = []; editingKeptFiles = []; editingRemovedFileIds = []; renderRecord(); };

  $("#entryFileInput").addEventListener("change", async e => {
    for (const file of [...e.target.files]) {
      try {
        const comp = await compressImageIfNeeded(file);
        pendingFiles.push({ id: "f_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8), name: file.name, type: comp.type, size: comp.size, dataUrl: comp.dataUrl, module: title, uploadedAt: new Date().toISOString() });
      } catch {
        toast(`Could not read file: ${file.name}`);
      }
    }
    renderPendingPreview(); e.target.value = "";
  });

  $("#entryForm").addEventListener("submit", async e => {
    e.preventDefault();
    const form = e.target;
    const errBox = $("#entryFormError");
    form.querySelectorAll(".input-error").forEach(el => el.classList.remove("input-error"));
    if (errBox) { errBox.classList.remove("show"); errBox.textContent = ""; }

    const fd = new FormData(form), data = {};
    let hasNonSelectContent = false;
    let firstEmptyEl = null;

    fields.forEach((f, i) => {
      const raw = fd.get("f" + i);
      const val = raw == null ? "" : String(raw).trim();
      data[f[0]] = val;
      if (!f[1].startsWith("select:") && val !== "") hasNonSelectContent = true;
      else if (!f[1].startsWith("select:") && !firstEmptyEl) firstEmptyEl = form.elements["f" + i];
    });

    const hasAnyFiles = pendingFiles.length > 0 || editingKeptFiles.length > 0;
    const missing = [];
    if (!hasNonSelectContent && !hasAnyFiles) {
      missing.push(`Please fill in the ${title} details — blank entries cannot be saved.`);
    } else if (key === "doctor" && !data["Subjective — Chief complaints & history"] && !data["Objective — Examination findings"] && !data["Assessment — Provisional / Working Dx (ICD-10)"] && !data["Plan — Investigations, medicines & care orders"]) {
      missing.push("Enter at least one SOAP clinical note (Subjective, Objective, Assessment, or Plan).");
    } else if (key === "lab" && !data["Order / test name"]) {
      missing.push("Enter the Order / test name before saving.");
    } else if (key === "radiology" && !data["Body part & view (e.g. Chest PA)"]) {
      missing.push("Enter the Body part & view before saving.");
    } else if (key === "nursing" && !data["Temperature (°C)"] && !data["Pulse (bpm)"] && !data["BP (mmHg)"] && !data["SpO₂ (%)"] && !data["Respiratory rate (/min)"] && !data["Nursing care & medication administration notes"]) {
      missing.push("Enter at least one vital sign or nursing note.");
    } else if (key === "fluid" && !data["Intake IV (mL)"] && !data["Intake Oral / NG (mL)"] && !data["Output Urine (mL)"] && !data["Output Drain / Emesis (mL)"] && !data["Intake & output details"]) {
      missing.push("Enter at least one fluid intake/output measurement or detail.");
    } else if (key === "transfer" && !data["To ward / bed"]) {
      missing.push("Enter the destination 'To ward / bed' before saving transfer.");
    } else if (key === "transfer" && !data["ISBAR Handover — Situation, Background, Assessment & Recommendation"]) {
      missing.push("Enter ISBAR Handover details before saving.");
    } else if (key === "lifesupport" && !data["Start date & time"]) {
      missing.push("Enter Start date & time for Life Support.");
    } else if (key === "discharge" && !data["Final diagnosis (with ICD-10 if applicable)"]) {
      missing.push("Enter Final diagnosis before saving the Discharge Summary.");
    } else if (key === "other" && !data["Document title"] && !hasAnyFiles) {
      missing.push("Enter a Document title or upload a file.");
    }

    if (missing.length) {
      if (errBox) { errBox.textContent = "⚠ " + missing[0]; errBox.classList.add("show"); }
      if (firstEmptyEl) { firstEmptyEl.classList.add("input-error"); firstEmptyEl.focus(); }
      toast(missing[0]);
      return;
    }

    const transferTitle = key === "transfer" ? `Transfer: ${data["From ward / bed"] || currentPatient.ward || "Current"} → ${data["To ward / bed"]}` : "";
    const titleVal = transferTitle || data["Order / test name"] || data["Body part & view (e.g. Chest PA)"] || data["Document title"] || data["Support type"] || data["Note type (NABH)"] || (key === "discharge" ? "NABH Discharge Summary" : title);
    const newFileRefs = [];
    for (const pf of pendingFiles) { await idbPutFile(pf); newFileRefs.push({ id: pf.id, name: pf.name, type: pf.type, size: pf.size, module: title, uploadedAt: pf.uploadedAt }); }
    currentPatient.records[key] = currentPatient.records[key] || [];

    let wardUpdatedMsg = "";
    if (isEditing) {
      const target = currentPatient.records[key][editingEntryIndex];
      target.title = titleVal; target.data = data; target.files = [...editingKeptFiles, ...newFileRefs]; target.updated = new Date().toISOString();
      for (const rmId of editingRemovedFileIds) await idbDelFile(rmId);
      if (key === "transfer" && syncPatientWardFromTransfers(currentPatient)) wardUpdatedMsg = ` · Ward updated to ${currentPatient.ward}`;
      logAudit(`${title} edited`, `${currentPatient.name} (${currentPatient.uhid})${wardUpdatedMsg}`);
      editingEntryIndex = null; editingKeptFiles = []; editingRemovedFileIds = []; pendingFiles = [];
      await persistPatient(currentPatient, { skipRefresh: true }); openRecord(currentPatient.uhid); toast(`${title} entry updated${wardUpdatedMsg}`);
    } else {
      currentPatient.records[key].push({ title: titleVal, data, files: newFileRefs, created: new Date().toISOString(), by: session ? `${session.name} (${roleCfg().label})` : "Staff" });
      if (key === "transfer" && data["To ward / bed"]) {
        currentPatient.ward = data["To ward / bed"];
        wardUpdatedMsg = ` · Ward updated to ${currentPatient.ward}`;
      }
      logAudit(`${title} added`, `${currentPatient.name} (${currentPatient.uhid})${wardUpdatedMsg}${newFileRefs.length ? ` · ${newFileRefs.length} file(s)` : ""}`);
      pendingFiles = []; await persistPatient(currentPatient, { skipRefresh: true }); openRecord(currentPatient.uhid); toast(`${title} entry saved${wardUpdatedMsg}`);
    }
  });
}

function renderPendingPreview() {
  const el = $("#pendingPreview"); if (!el) return;
  el.innerHTML = pendingFiles.map((f, i) => `<div class="att-card" style="cursor:default">${f.type.startsWith("image/") ? `<img src="${f.dataUrl}">` : `<div class="att-icon">${f.name.split(".").pop().slice(0,4).toUpperCase()}</div>`}<div class="att-meta"><b>${esc(f.name)}</b><small>${formatBytes(f.size)}</small></div><button type="button" class="att-rm" data-rm-pending="${i}">×</button></div>`).join("");
  el.querySelectorAll("[data-rm-pending]").forEach(btn => { btn.onclick = () => { pendingFiles.splice(Number(btn.dataset.rmPending), 1); renderPendingPreview(); }; });
}

function hydrateThumbnailsLazy(container) {
  const imgs = [...container.querySelectorAll("img[data-thumb]")]; if (!imgs.length) return;
  const toObserve = [];
  for (let i = 0; i < imgs.length; i++) {
    const img = imgs[i], id = img.dataset.thumb;
    const cached = fileCache.get(id);
    if (cached && cached.dataUrl) { img.src = cached.dataUrl; continue; }
    toObserve.push(img);
  }
  if (!toObserve.length) return;
  if (!("IntersectionObserver" in window)) { toObserve.forEach(async img => { const rec = await idbGetFile(img.dataset.thumb); if (rec && rec.dataUrl) img.src = rec.dataUrl; }); return; }
  if (!thumbObserver) {
    thumbObserver = new IntersectionObserver(entries => {
      entries.forEach(async ent => {
        if (!ent.isIntersecting) return;
        const img = ent.target;
        thumbObserver.unobserve(img);
        const rec = await idbGetFile(img.dataset.thumb);
        if (rec && rec.dataUrl) img.src = rec.dataUrl;
      });
    }, { rootMargin: "150px" });
  }
  toObserve.forEach(img => thumbObserver.observe(img));
}

// ============================================================
// OFFICIAL HOSPITAL LETTERHEAD PDF ENGINE (WITH UPLOADED LOGO)
// ============================================================
function openPrintableWindow(title, bodyHtml) {
  const win = window.open("", "_blank");
  if (!win) { toast("Please allow pop-ups in your browser to download/print the PDF."); return; }
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
    <style>
      body{font-family:"Segoe UI",Arial,Helvetica,sans-serif;color:#14263a;margin:20px auto;max-width:860px;line-height:1.52;font-size:12.5px}
      .no-print{background:#f0f6ff;border:1px solid #c9ddf8;padding:10px 14px;border-radius:10px;margin-bottom:16px;display:flex;align-items:center;justify-content:space-between;gap:12px}
      .no-print button{background:#1868db;color:#fff;border:0;padding:9px 16px;border-radius:8px;font-weight:700;cursor:pointer;font-size:12.5px}
      .letterhead{display:flex;align-items:center;justify-content:space-between;gap:18px;padding-bottom:12px;border-bottom:4px solid #0a2239;position:relative}
      .letterhead::after{content:"";position:absolute;left:0;right:0;bottom:-8px;height:2px;background:#0c8f83}
      .lh-left{display:flex;align-items:center;gap:14px}
      .lh-logo{width:70px;height:70px;object-fit:contain;border-radius:10px;border:1px solid #dce6f2;padding:3px;background:#fff}
      .lh-fallback{width:64px;height:64px;border-radius:12px;background:#0a2239;color:#fff;font-weight:800;font-size:26px;display:grid;place-items:center}
      .lh-title{margin:0;color:#0a2239;font-size:22px;font-weight:800;letter-spacing:.3px;text-transform:uppercase}
      .lh-tag{font-size:11.5px;color:#0c8f83;font-weight:700;margin-top:2px}
      .lh-addr{font-size:11px;color:#4a6078;margin-top:3px}
      .lh-right{text-align:right;font-size:11px;color:#4a6078}
      .doc-ribbon{margin:18px 0 12px;text-align:center}
      .doc-ribbon span{background:#0a2239;color:#fff;padding:6px 18px;border-radius:20px;font-size:12px;font-weight:700;letter-spacing:1px;display:inline-block}
      .pt-grid{background:#f5f8fc;border:1px solid #d5e1ee;border-radius:8px;padding:10px 14px;display:grid;grid-template-columns:1fr 1fr;gap:5px 18px;margin-bottom:14px;font-size:12px}
      .sec{margin-bottom:11px;border:1px solid #e1e8f0;border-radius:8px;overflow:hidden;page-break-inside:avoid}
      .sec-h{background:#eef4fb;color:#0a2239;font-weight:700;padding:6px 12px;font-size:11.5px;border-bottom:1px solid #dce6f2;text-transform:uppercase;letter-spacing:.5px}
      .sec-b{padding:9px 12px;white-space:pre-wrap}
      .warn-sec{border-color:#f0b8c0;background:#fff8f9}
      .warn-sec .sec-h{background:#ffe8ec;color:#a81c30;border-bottom-color:#f3c4cb}
      .sig-grid{display:grid;grid-template-columns:1fr 1fr;gap:28px;margin-top:28px;page-break-inside:avoid}
      .sig-box{border-top:1px solid #7f93a8;padding-top:6px;font-size:11.5px;color:#3f566e}
      .lh-footer{margin-top:24px;padding-top:8px;border-top:1px solid #d5e1ee;font-size:10px;color:#6c7f95;display:flex;justify-content:space-between}
      .img-wrap{display:inline-block;margin:8px 8px 0 0;border:1px solid #d5dfe9;padding:4px;border-radius:6px;text-align:center;page-break-inside:avoid}
      .img-wrap img{max-width:260px;max-height:220px;display:block;border-radius:4px}
      @media print{.no-print{display:none!important} body{margin:6px}}
    </style></head><body>
    <div class="no-print"><span><b>Official Hospital Letterhead PDF:</b> Click to save as PDF or print.</span><button onclick="window.print()">🖨 Download PDF / Print</button></div>
    ${bodyHtml}
    <div class="lh-footer"><span>${esc(db.settings.facility || "ANVI Hospital")} · Computer-generated clinical document</span><span>Printed: ${new Date().toLocaleString()}</span></div>
    </body></html>`);
  win.document.close();
}

function hospitalLetterheadHtml(docTitle) {
  const s = db.settings || DEFAULT_SETTINGS;
  const logoEl = s.logo ? `<img class="lh-logo" src="${s.logo}" alt="Logo">` : `<div class="lh-fallback">A+</div>`;
  return `
    <div class="letterhead">
      <div class="lh-left">
        ${logoEl}
        <div>
          <h1 class="lh-title">${esc(s.facility || DEFAULT_SETTINGS.facility)}</h1>
          <div class="lh-tag">${esc(s.tagline || DEFAULT_SETTINGS.tagline)}</div>
          <div class="lh-addr">${esc(s.location || "")}</div>
        </div>
      </div>
      <div class="lh-right">
        <div><b>24×7 Emergency:</b> ${esc(s.phone || "")}</div>
        ${s.email ? `<div><b>Email / Web:</b> ${esc(s.email)}</div>` : ""}
        <div><b>Date:</b> ${new Date().toLocaleDateString()}</div>
      </div>
    </div>
    <div class="doc-ribbon"><span>${esc(docTitle)}</span></div>`;
}

function patientMetaGridHtml(p, extra = []) {
  const rows = [
    ["Patient Name (ID 1)", p.name], ["UHID (ID 2)", p.uhid],
    ["Guardian / C/O", p.guardian || "—"], ["Age / Sex", `${formatPatientAge(p)} / ${p.sex || "N/R"}`],
    ["Weight", p.weight ? `${p.weight} kg` : "N/R"], ["Blood Group", p.blood || "N/R"], ["MLC / Triage", `${p.mlc || "No"} · ${p.triage || "Green"}`],
    ["Ward / Bed", p.ward || "N/R"], ["Attending Consultant", p.doctor || "N/R"],
    ["Admission Date", new Date(p.created).toLocaleString()], ["Known Allergies", p.allergies || "NKDA"],
    ...extra
  ];
  return `<div class="pt-grid">${rows.map(([k, v]) => `<div><b>${esc(k)}:</b> ${esc(v)}</div>`).join("")}</div>`;
}

function downloadDischargePdf(p, entryIdx = null) {
  if (!p) return;
  const arr = p.records.discharge || [];
  let d = arr.length ? (entryIdx !== null && arr[entryIdx] ? arr[entryIdx] : arr[arr.length - 1]).data : null;
  if (!d) {
    const gen = generateDischargeSummaryFromRecords(p);
    d = {
      "Discharge date & time": localDateTimeInputVal(), "Discharge type": "Routine / Recovered",
      "Condition & vitals at discharge": gen.cond, "Discharging doctor & Reg. No.": p.doctor || "",
      "Final diagnosis (with ICD-10 if applicable)": gen.finalDx, "Presenting complaints & admission findings": gen.complaints,
      "Key investigations & radiology summary": gen.investigations, "Hospital course, treatment & life support duration": gen.course,
      "Discharge medications (Dose, Route, Frequency, Duration)": gen.meds, "Diet, activity & home care instructions": gen.diet,
      "When to seek urgent care (Red-Flag warning signs)": gen.warnings, "Follow-up date, consultant & patient education status": gen.followup
    };
  }
  const sec = (h, t, cls = "") => t ? `<div class="sec ${cls}"><div class="sec-h">${esc(h)}</div><div class="sec-b">${esc(t)}</div></div>` : "";
  const body = `
    ${hospitalLetterheadHtml("NABH DISCHARGE SUMMARY")}
    ${patientMetaGridHtml(p, [["Discharge Date & Time", d["Discharge date & time"] ? new Date(d["Discharge date & time"]).toLocaleString() : new Date().toLocaleString()], ["Discharge Type", d["Discharge type"] || "Routine / Recovered"]])}
    ${sec("Final Diagnosis", d["Final diagnosis (with ICD-10 if applicable)"] || d["Final diagnosis"])}
    ${sec("Presenting Complaints & Examination on Admission", d["Presenting complaints & admission findings"])}
    ${sec("Key Investigations & Radiology Summary", d["Key investigations & radiology summary"])}
    ${sec("Hospital Course, Treatment Given & Life Support Duration", d["Hospital course, treatment & life support duration"] || d["Hospital course, treatment & life support"])}
    ${sec("Condition & Vitals at Discharge", d["Condition & vitals at discharge"])}
    ${sec("Discharge Medications (Dose, Route, Frequency & Duration)", d["Discharge medications (Dose, Route, Frequency, Duration)"] || d["Medicines prescribed on discharge"])}
    ${sec("Diet, Activity & Home Care Instructions", d["Diet, activity & home care instructions"])}
    ${sec("When to Seek Urgent Care (Red-Flag Warning Signs)", d["When to seek urgent care (Red-Flag warning signs)"] || d["When to seek urgent care (warning signs)"], "warn-sec")}
    ${sec("Follow-Up Plan & Patient Education", d["Follow-up date, consultant & patient education status"] || d["Follow-up date & department"])}
    <div class="sig-grid">
      <div class="sig-box"><b>Discharging Doctor Signature & Stamp</b><br>${esc(d["Discharging doctor & Reg. No."] || p.doctor || "Treating Physician")}<br>Date & Time: ${new Date().toLocaleString()}</div>
      <div class="sig-box"><b>Patient / Guardian Acknowledgement</b><br>Discharge summary, medications & warning signs explained.<br>Name & Signature: _______________________</div>
    </div>`;
  openPrintableWindow(`${p.name} - NABH Discharge Summary`, body);
}

async function downloadDepartmentPdf(p, deptKey, badgeTitle) {
  if (!p) return;
  const arr = p.records[deptKey] || [];
  let html = "";
  for (const en of arr) {
    let imgHtml = "";
    for (const f of (en.files || [])) {
      const rec = await idbGetFile(f.id);
      if (rec && rec.type.startsWith("image/") && rec.dataUrl) imgHtml += `<div class="img-wrap"><img src="${rec.dataUrl}"><small style="font-size:10px;color:#556b82">${esc(f.name)}</small></div>`;
      else imgHtml += `<div style="font-size:11px;margin-top:4px">📎 Attached: <b>${esc(f.name)}</b> (${formatBytes(f.size)})</div>`;
    }
    html += `<div class="sec"><div class="sec-h">${esc(en.title || badgeTitle)} <span style="float:right;font-weight:400">${new Date(en.created).toLocaleString()}</span></div><div class="sec-b">${Object.entries(en.data).filter(([, v]) => v).map(([k, v]) => `<b>${esc(k)}:</b> ${esc(v)}`).join("\n")}${imgHtml ? `<div style="margin-top:8px">${imgHtml}</div>` : ""}</div></div>`;
  }
  openPrintableWindow(`${p.name} - ${badgeTitle}`, `${hospitalLetterheadHtml(badgeTitle)}${patientMetaGridHtml(p)}${html || `<p style="padding:20px;text-align:center;color:#7a8b9f">No ${badgeTitle.toLowerCase()} recorded yet.</p>`}<div class="sig-grid"><div class="sig-box"><b>Prepared By</b><br>${esc(session ? session.name : "Staff")} (${esc(roleCfg().label)})</div><div class="sig-box"><b>Authorized Signatory</b><br>Department Head / Pathologist / Radiologist</div></div>`);
}

async function downloadFullPatientPdf(p) {
  if (!p) return;
  toast("Compiling official Hospital Letterhead PDF with all notes & images...");
  let sectionsHtml = "";
  for (const [k, label] of modules) {
    const arr = p.records[k] || []; if (!arr.length) continue;
    let itemsHtml = "";
    for (const en of arr) {
      let extra = k === "lifesupport" ? ` [Duration: ${formatDuration(en.data["Start date & time"], en.data["Stop date & time"]).text}]` : "";
      let imgHtml = "";
      for (const f of (en.files || [])) {
        const rec = await idbGetFile(f.id);
        if (rec && rec.type.startsWith("image/") && rec.dataUrl) imgHtml += `<div class="img-wrap"><img src="${rec.dataUrl}"><small style="font-size:10px;color:#556b82">${esc(f.name)}</small></div>`;
        else imgHtml += `<div style="font-size:11px;margin-top:4px">📎 Attachment: <b>${esc(f.name)}</b> (${formatBytes(f.size)})</div>`;
      }
      itemsHtml += `<div class="sec"><div class="sec-h">${esc(en.title || label)}${esc(extra)} <span style="float:right;font-weight:400">${new Date(en.created).toLocaleString()}</span></div><div class="sec-b">${Object.entries(en.data).filter(([, v]) => v).map(([fk, fv]) => `<b>${esc(fk)}:</b> ${esc(fv)}`).join("\n")}${imgHtml ? `<div style="margin-top:8px">${imgHtml}</div>` : ""}</div></div>`;
    }
    sectionsHtml += `<h2 style="font-size:14.5px;color:#0a2239;border-bottom:2px solid #1868db;padding-bottom:4px;margin:16px 0 8px">${esc(label)} (${arr.length})</h2>${itemsHtml}`;
  }
  openPrintableWindow(`${p.name} - Full Patient Record`, `${hospitalLetterheadHtml("COMPLETE PATIENT MEDICAL RECORD")}${patientMetaGridHtml(p)}${sectionsHtml || "<p>No clinical entries yet.</p>"}`);
}

function downloadChronologicalPdf(p) {
  if (!p) return;
  const order = $("#chronoOrder").value || "desc";
  const items = buildChronologicalItems(p, order);
  const html = items.map(it => `<div class="sec"><div class="sec-h">${esc(it.modLabel)} — ${esc(it.en.title || it.modLabel)} <span style="float:right;font-weight:400">${new Date(it.ts).toLocaleString()} · ${esc(it.en.by || "Staff")}</span></div><div class="sec-b">${Object.entries(it.en.data).filter(([, v]) => v).map(([k, v]) => `<b>${esc(k)}:</b> ${esc(v)}`).join("\n")}</div></div>`).join("");
  openPrintableWindow(`${p.name} - Chronological Record`, `${hospitalLetterheadHtml("CHRONOLOGICAL PATIENT TIMELINE")}${patientMetaGridHtml(p)}${html || "<p>No entries recorded.</p>"}`);
}

// ============================================================
// SLIDE-TO-NEXT DOCUMENT LIGHTBOX CAROUSEL
// ============================================================
function getVisiblePatientFileIds() {
  if (!currentPatient) return [];
  const allowedDepts = session.role === "lab" ? ["lab"] : session.role === "radiology" ? ["radiology"] : modules.map(m => m[0]);
  const ids = [];
  modules.filter(([k]) => allowedDepts.includes(k)).forEach(([k]) => {
    (currentPatient.records[k] || []).forEach(en => (en.files || []).forEach(f => ids.push(f.id)));
  });
  return ids;
}

async function renderLightboxSlide() {
  const fileId = lbSlideList[lbSlideIdx];
  if (!fileId) return;
  const rec = await idbGetFile(fileId);
  if (!rec) { toast("File not found in browser storage."); return; }
  lbZoom = 1;
  $("#lbTitle").textContent = rec.name;
  $("#lbCounter").textContent = `${lbSlideIdx + 1} / ${lbSlideList.length}`;
  $("#lbMeta").textContent = `${rec.module || "Attachment"} · ${formatBytes(rec.size)} · ${new Date(rec.uploadedAt).toLocaleString()}`;
  const dl = $("#lbDownload"); dl.href = rec.dataUrl; dl.download = rec.name;
  const stage = $("#lbStage");
  if (rec.type.startsWith("image/")) stage.innerHTML = `<img id="lbImg" src="${rec.dataUrl}" alt="${esc(rec.name)}">`;
  else if (rec.type === "application/pdf" || rec.name.toLowerCase().endsWith(".pdf")) stage.innerHTML = `<iframe src="${rec.dataUrl}"></iframe>`;
  else stage.innerHTML = `<div style="text-align:center;padding:30px"><div style="font-size:48px">📄</div><p>${esc(rec.name)}</p><p class="muted">Click Download above.</p></div>`;

  const multi = lbSlideList.length > 1;
  $("#lbPrevBtn").style.display = multi ? "grid" : "none";
  $("#lbNextBtn").style.display = multi ? "grid" : "none";
  $("#lbZoomReset").textContent = "100%";
}

async function openFileLightbox(fileId) {
  lbSlideList = getVisiblePatientFileIds();
  if (!lbSlideList.includes(fileId)) lbSlideList = [fileId];
  lbSlideIdx = lbSlideList.indexOf(fileId);
  await renderLightboxSlide();
  $("#lightbox").showModal();
}

function slideLightbox(dir) {
  if (lbSlideList.length <= 1) return;
  lbSlideIdx = (lbSlideIdx + dir + lbSlideList.length) % lbSlideList.length;
  renderLightboxSlide();
}
function applyLbZoom() { const img = $("#lbImg"); if (img) img.style.transform = `scale(${lbZoom})`; $("#lbZoomReset").textContent = Math.round(lbZoom * 100) + "%"; }

// --- Gallery, Graphs, Free AI ---
function renderGalleryTab() {
  const all = [];
  const allowedDepts = session.role === "lab" ? ["lab"] : session.role === "radiology" ? ["radiology"] : modules.map(m => m[0]);
  modules.filter(([k]) => allowedDepts.includes(k)).forEach(([k, label]) => {
    (currentPatient.records[k] || []).forEach(en => (en.files || []).forEach(f => all.push({ ...f, deptKey: k, deptLabel: label })));
  });
  $("#recordPanel").innerHTML = `
    <div class="panel-head">
      <div><h3>All Uploaded Images & Files (${all.length})</h3><p class="muted">Click any file to open the slide-to-next viewer (use ‹ › arrows or swipe).</p></div>
      <select id="galleryFilter" style="width:auto"><option value="all">All visible departments</option>${modules.filter(([k]) => allowedDepts.includes(k)).map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select>
    </div>
    <div id="galleryGrid" class="gallery-grid"></div>`;
  const paint = filter => {
    const items = filter === "all" ? all : all.filter(x => x.deptKey === filter);
    const grid = $("#galleryGrid");
    if (!items.length) { grid.innerHTML = `<div class="empty" style="grid-column:1/-1">No uploaded files found.</div>`; return; }
    grid.innerHTML = items.slice().reverse().map(f => `
      <div class="gallery-item" data-open-file="${esc(f.id)}">
        <div class="gallery-thumb">${f.type.startsWith("image/") ? `<img src="" data-thumb="${esc(f.id)}" alt="${esc(f.name)}">` : `<div style="font-size:30px;font-weight:800;color:#1868db">${f.name.split(".").pop().slice(0,4).toUpperCase()}</div>`}</div>
        <div class="gallery-info"><b>${esc(f.name)}</b><small>${esc(f.deptLabel)} · ${formatBytes(f.size)}</small><small>${new Date(f.uploadedAt).toLocaleDateString()}</small></div>
      </div>`).join("");
    hydrateThumbnailsLazy(grid);
  };
  paint("all");
  $("#galleryFilter").addEventListener("change", e => paint(e.target.value));
}

function renderGraphsTab() {
  const nursing = currentPatient.records.nursing || [], fluid = currentPatient.records.fluid || [];
  let totalIn = 0, totalOut = 0; fluid.forEach(x => { const ft = getFluidTotals(x.data); totalIn += ft.intake; totalOut += ft.output; });
  const net = totalIn - totalOut;
  $("#recordPanel").innerHTML = `
    <div class="panel-head"><div><h3>Vitals & Fluid Balance Graphs</h3><p class="muted">Visual trend tracking for doctors & nurses.</p></div><div class="btn-row"><button class="secondary" data-tab="nursing">＋ Add vitals</button><button class="secondary" data-tab="fluid">＋ Add fluid</button></div></div>
    <div class="stats" style="margin:14px 0"><div class="stat-card"><span>Vitals recordings</span><strong>${nursing.length}</strong></div><div class="stat-card"><span>Total Intake</span><strong>${totalIn} mL</strong></div><div class="stat-card"><span>Total Output</span><strong>${totalOut} mL</strong></div><div class="stat-card"><span>Net Fluid Balance</span><strong style="color:${net < -500 ? "#d9384e" : net > 1000 ? "#e0781f" : "#139367"}">${net > 0 ? "+" : ""}${net} mL</strong></div></div>
    <div class="charts-grid"><div class="chart-card"><h4>Blood Pressure & Pulse</h4><div class="chart-sub">Systolic, Diastolic & Pulse</div><canvas id="tabBpCanvas"></canvas></div><div class="chart-card"><h4>SpO₂ (%) & Temperature (°C)</h4><div class="chart-sub">Oxygen saturation & fever curve</div><canvas id="tabSpo2Canvas"></canvas></div><div class="chart-card" style="grid-column:1 / -1"><h4>Fluid Balance Chart</h4><div class="chart-sub">Intake vs Output vs Net (mL)</div><canvas id="tabFluidCanvas"></canvas></div></div>`;
  drawVitalsCharts(currentPatient, "tabBpCanvas", "tabSpo2Canvas");
  drawFluidChart(currentPatient, "tabFluidCanvas");
}

function setupCanvas(id) {
  const c = document.getElementById(id); if (!c) return null;
  const dpr = window.devicePixelRatio || 1, w = Math.max(c.getBoundingClientRect().width, 300), h = 210;
  c.width = w * dpr; c.height = h * dpr;
  const ctx = c.getContext("2d"); ctx.scale(dpr, dpr); ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}
function drawLineChart(canvasId, labels, series) {
  const s = setupCanvas(canvasId); if (!s) return;
  const { ctx, w, h } = s, allVals = series.flatMap(sr => sr.data).filter(v => v !== null && !isNaN(v));
  if (!allVals.length) { ctx.fillStyle = "#8a99ab"; ctx.font = "12px DM Sans, sans-serif"; ctx.textAlign = "center"; ctx.fillText("No numeric data recorded yet.", w / 2, h / 2); return; }
  const padL = 42, padR = 18, padT = 18, padB = 30, cw = w - padL - padR, ch = h - padT - padB;
  let minV = Math.min(...allVals), maxV = Math.max(...allVals); if (minV === maxV) { minV -= 10; maxV += 10; }
  const margin = (maxV - minV) * 0.15; minV = Math.max(0, minV - margin); maxV += margin;
  ctx.strokeStyle = "#e8edf3"; ctx.fillStyle = "#7c8da1"; ctx.font = "10px DM Sans, sans-serif"; ctx.textAlign = "right";
  for (let i = 0; i <= 4; i++) { const y = padT + (ch * i) / 4; ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke(); ctx.fillText(Math.round(maxV - ((maxV - minV) * i) / 4), padL - 6, y + 3); }
  const xPos = i => labels.length === 1 ? padL + cw / 2 : padL + (cw * i) / (labels.length - 1), yPos = v => padT + ch - ((v - minV) / (maxV - minV)) * ch;
  ctx.textAlign = "center";
  labels.forEach((lbl, i) => { if (labels.length <= 7 || i % Math.ceil(labels.length / 6) === 0 || i === labels.length - 1) ctx.fillText(lbl, xPos(i), h - 10); });
  series.forEach(sr => {
    ctx.strokeStyle = sr.color; ctx.lineWidth = 2.4; ctx.beginPath(); let started = false;
    sr.data.forEach((v, i) => { if (v === null || isNaN(v)) return; if (!started) { ctx.moveTo(xPos(i), yPos(v)); started = true; } else ctx.lineTo(xPos(i), yPos(v)); });
    ctx.stroke();
    sr.data.forEach((v, i) => { if (v === null || isNaN(v)) return; ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(xPos(i), yPos(v), 4.5, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = sr.color; ctx.beginPath(); ctx.arc(xPos(i), yPos(v), 3, 0, Math.PI * 2); ctx.fill(); ctx.font = "bold 9.5px DM Sans, sans-serif"; ctx.fillText(v, xPos(i), yPos(v) - 8); });
  });
}
function drawVitalsCharts(p, bpId, spo2Id) {
  const nursing = (p.records.nursing || []).slice(-20);
  const labels = nursing.map(n => { const dt = n.data["Date & time"] ? new Date(n.data["Date & time"]) : new Date(n.created); return `${dt.getDate()}/${dt.getMonth()+1} ${String(dt.getHours()).padStart(2,"0")}:${String(dt.getMinutes()).padStart(2,"0")}`; });
  drawLineChart(bpId, labels, [{ color: "#d9384e", data: nursing.map(n => { const b = parseBP(n.data["BP (mmHg)"] || n.data["BP"]); return b ? b.sys : null; }) }, { color: "#e0781f", data: nursing.map(n => { const b = parseBP(n.data["BP (mmHg)"] || n.data["BP"]); return b ? b.dia : null; }) }, { color: "#1868db", data: nursing.map(n => { const v = parseFloat(n.data["Pulse (bpm)"]); return isNaN(v) ? null : v; }) }]);
  drawLineChart(spo2Id, labels, [{ color: "#139367", data: nursing.map(n => { const v = parseFloat(n.data["SpO₂ (%)"]); return isNaN(v) ? null : v; }) }, { color: "#6646d1", data: nursing.map(n => { const v = parseFloat(n.data["Temperature (°C)"]); return isNaN(v) ? null : v; }) }]);
}
function drawFluidChart(p, canvasId) {
  const s = setupCanvas(canvasId); if (!s) return;
  const { ctx, w, h } = s, fluid = (p.records.fluid || []).slice(-16);
  if (!fluid.length) { ctx.fillStyle = "#8a99ab"; ctx.font = "12px DM Sans, sans-serif"; ctx.textAlign = "center"; ctx.fillText("No fluid entries yet.", w / 2, h / 2); return; }
  const labels = fluid.map(n => { const dt = n.data["Date & time"] ? new Date(n.data["Date & time"]) : new Date(n.created); return `${dt.getDate()}/${dt.getMonth()+1} ${String(dt.getHours()).padStart(2,"0")}:00`; });
  const totals = fluid.map(n => getFluidTotals(n.data)), intakes = totals.map(t => t.intake), outputs = totals.map(t => t.output), nets = totals.map(t => t.net);
  const maxV = Math.max(100, ...intakes, ...outputs, ...nets.map(Math.abs)) * 1.18, minV = Math.min(0, ...nets) * 1.18;
  const padL = 48, padR = 18, padT = 18, padB = 30, cw = w - padL - padR, ch = h - padT - padB;
  const yPos = v => padT + ch - ((v - minV) / (maxV - minV)) * ch, zeroY = yPos(0);
  ctx.strokeStyle = "#e8edf3"; ctx.fillStyle = "#7c8da1"; ctx.font = "10px DM Sans, sans-serif"; ctx.textAlign = "right";
  for (let i = 0; i <= 4; i++) { const y = padT + (ch * i) / 4; ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke(); ctx.fillText(Math.round(maxV - ((maxV - minV) * i) / 4), padL - 6, y + 3); }
  ctx.strokeStyle = "#94a6ba"; ctx.beginPath(); ctx.moveTo(padL, zeroY); ctx.lineTo(w - padR, zeroY); ctx.stroke();
  const groupW = cw / labels.length, barW = Math.min(26, groupW * 0.28);
  labels.forEach((lbl, i) => {
    const cx = padL + groupW * i + groupW / 2;
    ctx.fillStyle = "#1868db"; ctx.fillRect(cx - barW - 2, Math.min(yPos(intakes[i]), zeroY), barW, Math.abs(zeroY - yPos(intakes[i])));
    ctx.fillStyle = "#e0781f"; ctx.fillRect(cx + 2, Math.min(yPos(outputs[i]), zeroY), barW, Math.abs(zeroY - yPos(outputs[i])));
    ctx.fillStyle = "#5c6f85"; ctx.textAlign = "center"; ctx.fillText(lbl, cx, h - 10);
  });
  ctx.strokeStyle = "#139367"; ctx.lineWidth = 2.4; ctx.beginPath();
  nets.forEach((v, i) => { const cx = padL + groupW * i + groupW / 2; if (i === 0) ctx.moveTo(cx, yPos(v)); else ctx.lineTo(cx, yPos(v)); });
  ctx.stroke();
  nets.forEach((v, i) => { const cx = padL + groupW * i + groupW / 2; ctx.fillStyle = "#139367"; ctx.beginPath(); ctx.arc(cx, yPos(v), 3.5, 0, Math.PI * 2); ctx.fill(); ctx.font = "bold 9.5px DM Sans, sans-serif"; ctx.fillText((v > 0 ? "+" : "") + v, cx, yPos(v) - 7); });
}

const symptomList = ["Fever", "Cough", "Breathlessness", "Fast breathing", "Chest pain", "Low SpO2", "High BP", "Low BP", "Fast pulse", "Vomiting", "Diarrhea", "Dehydration", "Poor urine output", "Abdominal pain", "Headache", "Dizziness", "Jaundice", "Rash", "Convulsions / Seizure", "Fatigue / Weakness", "Poor feeding"];
const selectedSymptoms = new Set();
const illnessKB = [
  { name: "Lower Respiratory Tract Infection / Pneumonia", keys: ["fever", "cough", "breathlessness", "fast breathing", "low spo2", "chest pain", "poor feeding"], severity: "high", tests: "Chest X-ray, CBC, CRP, SpO₂ monitoring", redFlags: "SpO₂ < 94%, chest indrawing, cyanosis" },
  { name: "Acute Gastroenteritis with Dehydration", keys: ["vomiting", "diarrhea", "dehydration", "poor urine output", "abdominal pain", "fever", "fast pulse", "low bp"], severity: "mod", tests: "Electrolytes, RFT, strict Fluid Balance charting", redFlags: "Low urine output, lethargy, hypotension" },
  { name: "Dengue / Acute Viral Febrile Illness", keys: ["fever", "headache", "rash", "vomiting", "abdominal pain", "fatigue / weakness", "low bp", "fast pulse"], severity: "high", tests: "CBC with Platelet/HCT, Dengue NS1/IgM, Malaria antigen", redFlags: "Bleeding, rising HCT, falling platelets" },
  { name: "Sepsis / Systemic Infection", keys: ["fever", "fast pulse", "low bp", "breathlessness", "poor urine output", "low spo2", "convulsions / seizure"], severity: "high", tests: "Blood culture, Lactate, CBC, CRP, ABG", redFlags: "Hypotension, altered sensorium, oliguria" },
  { name: "Hypertensive Urgency / Cardiovascular Stress", keys: ["high bp", "headache", "chest pain", "dizziness", "breathlessness"], severity: "high", tests: "ECG, Troponin, RFT, Urine routine", redFlags: "BP ≥ 180/120, chest pain, neuro deficits" },
  { name: "Hepatitis / Pediatric Jaundice", keys: ["jaundice", "vomiting", "abdominal pain", "fatigue / weakness", "poor feeding", "fever"], severity: "mod", tests: "Total/Direct Bilirubin, LFT, USG abdomen", redFlags: "Deepening jaundice, altered behavior" }
];
function renderSymptomChips() {
  const wrap = $("#symptomChips");
  wrap.innerHTML = symptomList.map(s => `<span class="chip ${selectedSymptoms.has(s) ? "active" : ""}" data-sym="${esc(s)}">${esc(s)}</span>`).join("");
  wrap.querySelectorAll("[data-sym]").forEach(el => { el.onclick = () => { const s = el.dataset.sym; if (selectedSymptoms.has(s)) selectedSymptoms.delete(s); else selectedSymptoms.add(s); el.classList.toggle("active"); }; });
}
function buildRecordSummaryText(p) {
  let out = `NABH PATIENT RECORD SUMMARY\nPatient: ${p.name} | UHID: ${p.uhid}\nAge/Sex: ${formatPatientAge(p)} / ${p.sex || "N/R"} | Weight: ${p.weight ? p.weight + " kg" : "N/R"} | Blood: ${p.blood || "N/R"}\n\n`;
  modules.forEach(([k, n]) => { const arr = p.records[k] || []; if (!arr.length) return; out += `${n} (${arr.length}):\n`; arr.forEach(en => { out += `  • ${new Date(en.created).toLocaleString()} — ${Object.entries(en.data).filter(([, v]) => v).map(([a, b]) => `${a}: ${b}`).join("; ")}\n`; }); });
  return out;
}
function runFreeIllnessIdentifier() {
  const p = patientMap.get($("#aiPatient").value) || null;
  const detected = new Set([...selectedSymptoms].map(s => s.toLowerCase()));
  const textParts = [$("#aiFocus").value || ""];
  if (p) {
    ["doctor", "lab", "radiology"].forEach(k => (p.records[k] || []).forEach(e => textParts.push(Object.values(e.data).join(" "))));
    const nurs = p.records.nursing || [];
    if (nurs.length) {
      const last = nurs[nurs.length - 1].data, bp = parseBP(last["BP (mmHg)"] || last["BP"]);
      if (bp && (bp.sys >= 140 || bp.dia >= 90)) detected.add("high bp");
      if (bp && bp.sys < 90) detected.add("low bp");
      if (parseFloat(last["SpO₂ (%)"]) < 94) detected.add("low spo2");
      if (parseFloat(last["Temperature (°C)"]) >= 37.8) detected.add("fever");
      if (parseFloat(last["Pulse (bpm)"]) > 110) detected.add("fast pulse");
    }
  }
  const blob = textParts.join(" ").toLowerCase();
  if (blob.includes("fever")) detected.add("fever"); if (blob.includes("cough")) detected.add("cough");
  if (blob.includes("breathless")) detected.add("breathlessness"); if (blob.includes("vomit")) detected.add("vomiting");
  if (blob.includes("diarrhea") || blob.includes("loose motion")) detected.add("diarrhea"); if (blob.includes("jaundice")) detected.add("jaundice");
  if (!detected.size) { $("#aiDxResults").innerHTML = `<div class="notice warning">Select a patient, tap symptoms, or enter notes first.</div>`; return; }
  const ranked = illnessKB.map(item => { const matched = item.keys.filter(k => detected.has(k)); return { ...item, matched, score: Math.min(96, Math.round((matched.length / Math.min(4, item.keys.length)) * 100)) }; }).filter(x => x.matched.length > 0).sort((a, b) => b.score - a.score);
  $("#aiDxResults").innerHTML = ranked.length ? ranked.map(r => `<div class="dx-card ${r.severity}"><div class="dx-head"><b>${esc(r.name)}</b><span class="badge ${r.severity === "high" ? "red" : "orange"}">${r.score}% match</span></div><p><b>Matched:</b> ${r.matched.map(esc).join(", ")}</p><p><b>Workup:</b> ${esc(r.tests)}</p><p><b>Red flags:</b> ${esc(r.redFlags)}</p></div>`).join("") : `<div class="notice">No strong rule match.</div>`;
  if (p) $("#aiOutput").textContent = buildRecordSummaryText(p);
  toast("AI illness screening complete");
}

// --- Demo Data Loader (with 2 slideable images) ---
async function loadDemoPatients() {
  const now = Date.now(), h = hrs => new Date(now - hrs * 3600000).toISOString();
  const svgXray = `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="420" viewBox="0 0 520 420"><rect width="520" height="420" fill="#0d1520"/><ellipse cx="260" cy="210" rx="145" ry="165" fill="#1e2d40"/><path d="M260 65 L260 355" stroke="#dce8f5" stroke-width="14" opacity="0.7"/><ellipse cx="195" cy="195" rx="58" ry="108" fill="#0b111a"/><ellipse cx="325" cy="195" rx="58" ry="108" fill="#0b111a"/><ellipse cx="280" cy="240" rx="34" ry="44" fill="#9db4cc" opacity="0.45"/><text x="20" y="34" fill="#89b8ff" font-family="monospace" font-size="14">SAMPLE CHEST X-RAY (PA VIEW)</text></svg>`;
  const svgLab = `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="360" viewBox="0 0 520 360"><rect width="520" height="360" fill="#ffffff"/><rect width="520" height="58" fill="#0a2239"/><text x="20" y="36" fill="#ffffff" font-family="sans-serif" font-size="18" font-weight="bold">ANVI PATHOLOGY LAB — CBC REPORT</text><text x="24" y="100" fill="#14263a" font-family="monospace" font-size="14">Hemoglobin : 11.8 g/dL  (Normal: 11.5 - 14.5)</text><text x="24" y="132" fill="#d9384e" font-family="monospace" font-size="14">Total WBC  : 15,800 /uL (HIGH)</text><text x="24" y="164" fill="#14263a" font-family="monospace" font-size="14">Platelets  : 2.6 Lakh   (Normal)</text><text x="24" y="196" fill="#d9384e" font-family="monospace" font-size="14">CRP        : 42 mg/L    (Elevated)</text></svg>`;
  const xrayId = "demo_xray_" + now, labImgId = "demo_lab_" + now;
  await idbPutFile({ id: xrayId, name: "Chest_Xray_PA_Demo.svg", type: "image/svg+xml", size: svgXray.length, dataUrl: "data:image/svg+xml;base64," + btoa(svgXray), module: "Radiology / X-ray", uploadedAt: h(6) });
  await idbPutFile({ id: labImgId, name: "CBC_Lab_Report_Demo.svg", type: "image/svg+xml", size: svgLab.length, dataUrl: "data:image/svg+xml;base64," + btoa(svgLab), module: "Laboratory", uploadedAt: h(14) });

  const p1 = {
    uhid: makeUHID(), name: "Aarav Kumar (Demo)", guardian: "Rajesh Kumar", dob: "2021-06-15", age: "5", weight: "18.5", sex: "Male", phone: "9876543210", blood: "O+",
    admType: "IPD (In-Patient)", triage: "Yellow (Urgent)", mlc: "No", ward: "Pediatric Ward B4", doctor: "Dr. A. Verma (Pediatrics)",
    nok: "Sunita Devi (Mother) · 9876501122", idProof: "Aadhaar ****4821", address: "Lalpur, Ranchi", allergies: "NKDA", created: h(24),
    records: {
      doctor: [{ title: "Initial Assessment", data: { "Date & time": h(22).slice(0,16), "Note type (NABH)": "Initial Assessment", "Doctor name & Reg. No.": "Dr. A. Verma (MCI-44120)", "Subjective — Chief complaints & history": "High fever since 3 days, productive cough, mild breathlessness.", "Objective — Examination findings": "Febrile, bilateral crepitations, mild subcostal retractions.", "Assessment — Provisional / Working Dx (ICD-10)": "Lower Respiratory Tract Infection (J22)", "Plan — Investigations, medicines & care orders": "1. Syrup Amoxicillin-Clavulanate 5ml BD x 5 days\n2. Syrup Paracetamol 5ml SOS\n3. CBC, CRP, Chest X-ray PA" }, files: [], created: h(22), by: "Dr. A. Verma" }],
      lab: [{ title: "CBC & CRP", data: { "Order / test name": "CBC & CRP", "Sample type & Sample ID": "EDTA Whole Blood · LAB-2027-019", "Status": "Verified / Completed", "Critical Value Alert": "No", "Result / key values & reference range": "Hb 11.8 g/dL, WBC 15,800/uL (High), Platelets 2.6 Lakh, CRP 42 mg/L", "Verified by (Pathologist / Tech)": "Dr. S. Kumari" }, files: [{ id: labImgId, name: "CBC_Lab_Report_Demo.svg", type: "image/svg+xml", size: svgLab.length, module: "Laboratory", uploadedAt: h(14) }], created: h(14), by: "Laboratory" }],
      radiology: [{ title: "Chest X-ray PA", data: { "Modality": "X-ray", "Body part & view (e.g. Chest PA)": "Chest X-ray PA", "Study date & time": h(6).slice(0,16), "Radiation safety / LMP & shielding check": "Verified / Lead Apron Used", "Critical finding communicated": "No", "Reported by (Radiologist / Tech)": "Dr. R. Singh (Radiology)", "Clinical indication": "Fever with cough & tachypnea", "Radiology findings & impression": "Mild bilateral perihilar opacity. Heart size normal." }, files: [{ id: xrayId, name: "Chest_Xray_PA_Demo.svg", type: "image/svg+xml", size: svgXray.length, module: "Radiology / X-ray", uploadedAt: h(6) }], created: h(6), by: "Radiology" }],
      nursing: [
        { title: "Nursing & MEWS", data: { "Date & time": h(18).slice(0,16), "Shift": "Evening", "Nurse name": "Sister Priya", "Temperature (°C)": "39.1", "Pulse (bpm)": "124", "BP (mmHg)": "102/68", "SpO₂ (%)": "92", "Respiratory rate (/min)": "34", "Pain score (0–10 / FLACC)": "4–6 (Moderate)", "Fall risk (NABH)": "Moderate Risk", "Consciousness (AVPU)": "Alert", "Nursing care & medication administration notes": "Febrile, started humidified O2 2L/min." }, files: [], created: h(18), by: "Sister Priya" },
        { title: "Nursing & MEWS", data: { "Date & time": h(6).slice(0,16), "Shift": "Morning", "Nurse name": "Sister Kavita", "Temperature (°C)": "37.4", "Pulse (bpm)": "98", "BP (mmHg)": "108/72", "SpO₂ (%)": "98", "Respiratory rate (/min)": "22", "Pain score (0–10 / FLACC)": "0 (No Pain)", "Fall risk (NABH)": "Low Risk", "Consciousness (AVPU)": "Alert", "Nursing care & medication administration notes": "Afebrile, comfortable on room air." }, files: [], created: h(6), by: "Sister Kavita" }
      ],
      fluid: [
        { title: "Fluid balance", data: { "Date & time": h(18).slice(0,16), "Shift / period": "Evening (8h)", "Intake IV (mL)": "300", "Intake Oral / NG (mL)": "150", "Output Urine (mL)": "260", "Output Drain / Emesis (mL)": "0", "Intake & output details": "IV DNS + oral water", "Recorded by": "Sister Priya" }, files: [], created: h(18), by: "Sister Priya" },
        { title: "Fluid balance", data: { "Date & time": h(6).slice(0,16), "Shift / period": "Morning (8h)", "Intake IV (mL)": "180", "Intake Oral / NG (mL)": "300", "Output Urine (mL)": "420", "Output Drain / Emesis (mL)": "0", "Intake & output details": "Oral feeds + maintenance", "Recorded by": "Sister Kavita" }, files: [], created: h(6), by: "Sister Kavita" }
      ],
      lifesupport: [{ title: "Oxygen (Nasal Prongs/Mask)", data: { "Support type": "Oxygen (Nasal Prongs/Mask)", "Device / settings (FiO₂, PEEP, flow, mode)": "2 L/min Nasal Prongs", "Start date & time": h(18).slice(0,16), "Stop date & time": h(8).slice(0,16), "Status": "Completed (Stopped)", "Responsible clinician": "Dr. A. Verma", "Observations / ABG / weaning notes": "SpO2 improved from 92% to 98%. Weaned to room air." }, files: [], created: h(18), by: "Dr. A. Verma" }]
    }
  };
  db.patients.unshift(p1); patientMap.set(p1.uhid, p1);
  logAudit("Demo patient loaded", `${p1.name} (${p1.uhid})`);
  await persistPatient(p1, { skipRefresh: true });
  toast("Demo patient loaded with 2 slideable scans & date-wise timeline!");
  openRecord(p1.uhid);
}

async function runStressTest100() {
  const t0 = performance.now(), names = ["Rohan", "Ananya", "Vivaan", "Diya", "Aditya", "Myra", "Kabir", "Saanvi", "Arjun", "Aadhya"], wards = ["NICU-1", "PICU-2", "Ward A", "Ward B", "Emergency"];
  const tx = idb ? idb.transaction("patients", "readwrite") : null, st = tx ? tx.objectStore("patients") : null;
  const defDoc = (db.settings.consultants && db.settings.consultants[0]) || "Dr. A. Verma (Pediatrics)";
  for (let i = 0; i < 100; i++) {
    const p = { uhid: makeUHID(), name: `${names[i % names.length]} Test-${db.patients.length + 1}`, guardian: "Parent Demo", age: String((i % 12) + 1), weight: String(((i % 12) + 1) * 3 + 4), sex: i % 2 ? "Female" : "Male", phone: "98000" + String(10000 + i), blood: ["O+", "A+", "B+", "AB+"][i % 4], admType: "IPD (In-Patient)", triage: ["Green (Routine)", "Yellow (Urgent)", "Red (Emergency)"][i % 3], mlc: "No", ward: wards[i % wards.length], doctor: defDoc, allergies: "NKDA", created: new Date(Date.now() - i * 3600000).toISOString(), records: {} };
    db.patients.unshift(p); patientMap.set(p.uhid, p); if (st) st.put(p);
  }
  if (tx) await new Promise(res => { tx.oncomplete = res; tx.onerror = res; });
  logAudit("High-load stress test", "+100 patients inserted into IndexedDB");
  await persistMeta(); updateStorageEstimate(true);
  toast(`Added 100 patients in ${Math.round(performance.now() - t0)} ms — zero lag!`);
}

// --- Event Wiring ---
$$(".role-tile").forEach(tile => tile.onclick = () => selectLoginRole(tile.dataset.role));
$("#loginForm").addEventListener("submit", async e => {
  e.preventDefault();
  if ($("#loginPin").value.trim() !== db.settings.pins[selectedLoginRole]) { toast("Incorrect PIN for " + ROLES[selectedLoginRole].label); return; }
  const staffName = $("#loginName").value.trim() || ROLES[selectedLoginRole].defaultName;
  session = { role: selectedLoginRole, name: staffName };
  sessionStorage.setItem(sessionKey, JSON.stringify(session));
  logAudit("Staff sign in", `${staffName} as ${ROLES[selectedLoginRole].label}`);
  await persistMeta({ skipRefresh: true }); applyRoleUI();
  toast(`Welcome, ${staffName} (${ROLES[selectedLoginRole].label})`);
});

$("#logoutBtnSide").onclick = logout;
$("#switchRoleBtn").onclick = logout;
$("#nav").addEventListener("click", e => { const b = e.target.closest("[data-view]"); if (b) go(b.dataset.view); });

document.addEventListener("click", async e => {
  const rmCons = e.target.closest("[data-rm-consultant]");
  if (rmCons) {
    const idx = Number(rmCons.dataset.rmConsultant);
    const removed = (db.settings.consultants || []).splice(idx, 1)[0];
    if (removed) { logAudit("Consultant removed", removed); await persistMeta(); toast(`Removed ${removed}`); }
    return;
  }

  const v = e.target.closest("[data-view]"); if (v && !e.target.closest("#nav")) { go(v.dataset.view); return; }
  const a = e.target.closest("[data-action='new-patient']"); if (a) { openNewPatientModal(); return; }
  const o = e.target.closest("[data-open]"); if (o) { editingEntryIndex = null; openRecord(o.dataset.open); return; }
  const t = e.target.closest("[data-tab]");
  if (t && currentPatient) {
    activeRecordTab = t.dataset.tab;
    editingEntryIndex = null;
    $$("#recordTabs button").forEach(b => b.classList.toggle("active", b.dataset.tab === activeRecordTab));
    renderRecord();
    return;
  }
  const f = e.target.closest("[data-open-file]"); if (f) { openFileLightbox(f.dataset.openFile); return; }
  const pd = e.target.closest("[data-print-discharge]"); if (pd) { downloadDischargePdf(currentPatient, Number(pd.dataset.printDischarge)); return; }

  const ve = e.target.closest("[data-view-entry]");
  if (ve) { const [mod, idx] = ve.dataset.viewEntry.split(":"); openEntryPopup(mod, Number(idx)); return; }

  const editBtn = e.target.closest("[data-edit-entry]");
  if (editBtn) {
    const [mod, idx] = editBtn.dataset.editEntry.split(":");
    if (!canEdit(mod)) { toast("Permission denied."); return; }
    activeRecordTab = mod; editingEntryIndex = Number(idx);
    const entry = currentPatient.records[mod][editingEntryIndex];
    editingKeptFiles = [...(entry.files || [])]; editingRemovedFileIds = []; pendingFiles = [];
    renderRecord(); window.scrollTo({ top: 180, behavior: "smooth" });
    toast("Editing entry — update fields above and click Update.");
    return;
  }

  const stopLs = e.target.closest("[data-stop-ls]");
  if (stopLs && canEdit("lifesupport")) {
    const entry = currentPatient.records.lifesupport[Number(stopLs.dataset.stopLs)];
    entry.data["Stop date & time"] = localDateTimeInputVal();
    entry.data["Status"] = "Completed (Stopped)"; entry.updated = new Date().toISOString();
    logAudit("Life support stopped", `${currentPatient.name} — ${entry.title}`);
    await persistPatient(currentPatient, { skipRefresh: true }); openRecord(currentPatient.uhid); toast("Life support stopped!");
    return;
  }

  const d = e.target.closest("[data-del-entry]");
  if (d) {
    const [mod, idx] = d.dataset.delEntry.split(":");
    if (!canEdit(mod)) { toast("Permission denied."); return; }
    if (confirm("Delete this entry?")) {
      const entry = currentPatient.records[mod][Number(idx)];
      for (const fl of (entry.files || [])) await idbDelFile(fl.id);
      currentPatient.records[mod].splice(Number(idx), 1);
      if (mod === "transfer") syncPatientWardFromTransfers(currentPatient);
      logAudit("Entry deleted", `${mod} on ${currentPatient.uhid}`);
      editingEntryIndex = null; await persistPatient(currentPatient, { skipRefresh: true }); openRecord(currentPatient.uhid); toast("Entry deleted");
    }
  }
});

// Modal & Carousel Controls
$("#evClose").onclick = () => $("#entryViewDialog").close();
$("#chronoClose").onclick = () => $("#chronologicalDialog").close();
$("#chronoOrder").onchange = () => { if (currentPatient) renderChronologicalBody(currentPatient); };
$("#chronoPrintBtn").onclick = () => { if (currentPatient) downloadChronologicalPdf(currentPatient); };

$("#lbClose").onclick = () => $("#lightbox").close();
$("#lbPrevBtn").onclick = () => slideLightbox(-1);
$("#lbNextBtn").onclick = () => slideLightbox(1);
$("#lbZoomIn").onclick = () => { lbZoom = Math.min(3, lbZoom + 0.25); applyLbZoom(); };
$("#lbZoomOut").onclick = () => { lbZoom = Math.max(0.5, lbZoom - 0.25); applyLbZoom(); };
$("#lbZoomReset").onclick = () => { lbZoom = 1; applyLbZoom(); };

document.addEventListener("keydown", e => {
  if (!$("#lightbox").open) return;
  if (e.key === "ArrowLeft") slideLightbox(-1);
  else if (e.key === "ArrowRight") slideLightbox(1);
});
$("#lbStage").addEventListener("touchstart", e => { touchStartX = e.changedTouches[0].screenX; }, { passive: true });
$("#lbStage").addEventListener("touchend", e => {
  const dx = e.changedTouches[0].screenX - touchStartX;
  if (Math.abs(dx) > 45) slideLightbox(dx < 0 ? 1 : -1);
}, { passive: true });

// Hospital Logo Upload / Remove (Admin)
$("#hospitalLogoInput").addEventListener("change", async e => {
  const file = e.target.files[0]; if (!file) return;
  const comp = await compressImageIfNeeded(file, 420, 0.9);
  db.settings.logo = comp.dataUrl;
  logAudit("Hospital logo updated", file.name);
  await persistMeta();
  toast("Hospital logo updated across site & all letterhead PDFs!");
  e.target.value = "";
});
$("#removeLogoBtn").onclick = async () => {
  db.settings.logo = "";
  logAudit("Hospital logo removed", "Reverted to default emblem");
  await persistMeta();
  toast("Hospital logo removed");
};

// Search, Pagination, Settings & AI
$("#patientSearch").addEventListener("input", e => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { searchQuery = e.target.value; currentPage = 1; renderPatientTable(); }, 180); });
$("#statusFilter").addEventListener("change", e => { statusFilterVal = e.target.value; currentPage = 1; renderPatientTable(); });
$("#prevPageBtn").onclick = () => { if (currentPage > 1) { currentPage--; renderPatientTable(); } };
$("#nextPageBtn").onclick = () => { currentPage++; renderPatientTable(); };
$("#patientForm").addEventListener("submit", submitPatientForm);
$("#patientDobInput").addEventListener("input", updateAgeFromDobField);
$("#patientDobInput").addEventListener("change", updateAgeFromDobField);
$("#addConsultantBtn").onclick = async () => {
  const input = $("#newConsultantInput");
  const name = (input.value || "").trim();
  if (!name) { toast("Consultant name cannot be blank."); input.focus(); return; }
  db.settings.consultants = db.settings.consultants || [];
  if (db.settings.consultants.some(c => c.toLowerCase() === name.toLowerCase())) {
    toast("Consultant already exists in the list."); return;
  }
  db.settings.consultants.push(name);
  input.value = "";
  logAudit("Consultant added", name);
  await persistMeta();
  toast(`Added ${name} to Attending Consultants`);
};
$("#newConsultantInput").addEventListener("keydown", e => {
  if (e.key === "Enter") { e.preventDefault(); $("#addConsultantBtn").click(); }
});
$("#closePatientModal").onclick = () => $("#patientDialog").close();
$("#cancelPatientModal").onclick = () => $("#patientDialog").close();
$("#loadDemoBtn").onclick = loadDemoPatients;
$("#stressTestBtn").onclick = runStressTest100;
$("#mobileMenu").onclick = () => $("#sidebar").classList.toggle("open");
$("#notifBtn").onclick = () => $("#notifPanel").classList.toggle("open");
$("#closeNotif").onclick = () => $("#notifPanel").classList.remove("open");
$("#identifyIllnessBtn").onclick = runFreeIllnessIdentifier;
$("#makeSummary").onclick = () => { const p = patientMap.get($("#aiPatient").value); if (!p) { toast("Choose a patient first"); return; } $("#aiOutput").textContent = buildRecordSummaryText(p); toast("Summary built"); };
$("#copyPromptBtn").onclick = () => { navigator.clipboard.writeText($("#aiOutput").textContent).then(() => toast("Copied!")).catch(() => toast("Copy manually.")); };
$("#runOllamaBtn").onclick = async () => {
  const url = $("#ollamaUrl").value.trim(), model = $("#ollamaModel").value.trim() || "llama3.2";
  $("#aiOutput").textContent = "Connecting to local Ollama...";
  try { const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model, prompt: $("#aiOutput").textContent || $("#aiFocus").value, stream: false }) }); const json = await res.json(); $("#aiOutput").textContent = json.response || "No response."; }
  catch (err) { $("#aiOutput").textContent = `Could not reach local Ollama (${err.message}).`; }
};
$("#saveSettings").onclick = async () => {
  const fac = $("#facilityName").value.trim(), pref = $("#uhidPrefix").value.trim();
  if (!fac || !pref) { toast("Facility name and UHID prefix cannot be blank."); return; }
  db.settings.prefix = pref;
  db.settings.facility = fac;
  db.settings.tagline = $("#facilityTagline").value.trim();
  db.settings.location = $("#facilityLocation").value.trim();
  db.settings.phone = $("#facilityPhone").value.trim();
  db.settings.email = $("#facilityEmail").value.trim();
  logAudit("Hospital letterhead updated", db.settings.facility);
  await persistMeta(); toast("Hospital letterhead & profile saved");
};
$("#savePinsBtn").onclick = async () => {
  const a = $("#pinAdmin").value.trim(), d = $("#pinDoctor").value.trim(), l = $("#pinLab").value.trim(), r = $("#pinRadiology").value.trim();
  if (!a || !d || !l || !r) { toast("Role PINs cannot be blank."); return; }
  db.settings.pins = { admin: a, doctor: d, lab: l, radiology: r };
  logAudit("Department PINs updated", "Role credentials");
  await persistMeta(); toast("Role PINs updated!");
};
$("#exportDataBtn").onclick = () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(db, null, 2)], { type: "application/json" }));
  const a = document.createElement("a"); a.href = url; a.download = `ANVI_NABH_Backup_${localDateInputVal()}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast("Backup exported");
};
$("#importDataInput").addEventListener("change", async e => {
  const file = e.target.files[0]; if (!file) return;
  try {
    const parsed = JSON.parse(await file.text()); if (!Array.isArray(parsed.patients)) throw 0;
    if (idb) {
      const tx = idb.transaction("patients", "readwrite"), st = tx.objectStore("patients");
      st.clear(); parsed.patients.forEach(p => st.put(p));
      await new Promise(res => { tx.oncomplete = res; tx.onerror = res; });
    }
    db.patients = parsed.patients;
    rebuildPatientIndex();
    if (parsed.settings) db.settings = normalizeSettings(parsed.settings);
    if (parsed.audit) db.audit = parsed.audit;
    await persistMeta(); updateStorageEstimate(true); toast("Backup imported");
  } catch { toast("Invalid JSON backup"); }
  e.target.value = "";
});
$("#clearDataBtn").onclick = async () => {
  if (!confirm("Delete ALL patients, records & uploaded files?")) return;
  db.patients = []; db.audit = []; currentPatient = null; patientMap.clear(); fileCache.clear();
  if (idb) { idb.transaction("patients", "readwrite").objectStore("patients").clear(); idb.transaction("files", "readwrite").objectStore("files").clear(); }
  await persistMeta({ skipRefresh: true }); updateStorageEstimate(true); go("overview"); toast("All data cleared");
};

$("#today").textContent = new Date().toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
renderSymptomChips();
initIDB().then(loadAllFromIDB).then(() => applyRoleUI());
