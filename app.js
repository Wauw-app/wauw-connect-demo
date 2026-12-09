// Connect Wauw demo: a front-end-only app that signs in with Wauw (OAuth 2.0 +
// PKCE, public client, no secret), posts lifts with video and plays them back.
// Everything Wauw-specific goes through api() and the three auth functions.

const $ = (id) => document.getElementById(id);
const store = {
  get(k, fallback) { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  sget(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
  sset(k, v) { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch {} },
};

const config = store.get("config", { mode: "mock", baseUrl: "https://app.wauw.app", clientId: "" });
const isMock = () => config.mode === "mock";
const base = () => (isMock() ? WauwMock.origin : config.baseUrl.replace(/\/$/, ""));
const redirectUri = location.origin + location.pathname;
let pickedExercise = null;

// ---------- API ----------
async function api(method, path, body) {
  const url = path.startsWith("http") ? path : base() + path;
  const headers = { Authorization: `Bearer ${store.sget("access_token")}` };
  let res;
  if (isMock()) {
    res = await WauwMock.handle(method, url, body, headers);
  } else {
    const opts = { method, headers };
    if (body !== undefined) { opts.body = JSON.stringify(body); headers["Content-Type"] = "application/json"; }
    res = await fetch(url, opts);
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (data?.error === "invalid_token") signOutLocally();
    throw new Error(data?.message || `Wauw said ${res.status}`);
  }
  return data;
}

// Basic upload (spec 5.2): one PUT of the whole file, straight to the URL Wauw returned.
async function uploadVideo(url, file) {
  const res = isMock() ? await WauwMock.handle("PUT", url, file, {}) : await fetch(url, { method: "PUT", body: file });
  if (!res.ok) throw new Error("The video upload failed. Try again.");
}

// ---------- Sign in with Wauw (OAuth 2.0 + PKCE) ----------
const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const randomString = () => b64url(crypto.getRandomValues(new Uint8Array(32)));

async function signIn() {
  const verifier = randomString();
  const state = randomString();
  store.sset("pkce_verifier", verifier);
  store.sset("oauth_state", state);
  if (isMock()) { show("mock-consent"); return; }
  if (!config.clientId) { alertBox("Add your Client ID under Settings first."); return; }
  const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const q = new URLSearchParams({ response_type: "code", client_id: config.clientId, redirect_uri: redirectUri,
    scope: "lifts:write", state, code_challenge: challenge, code_challenge_method: "S256" });
  location.href = `${base()}/oauth/authorize?${q}`;
}

async function finishSignIn(code, state) {
  if (state !== store.sget("oauth_state")) throw new Error("Sign-in was interrupted. Try again.");
  const form = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri,
    client_id: config.clientId, code_verifier: store.sget("pkce_verifier") });
  const res = isMock()
    ? await WauwMock.handle("POST", base() + "/oauth/token", form, {})
    : await fetch(base() + "/oauth/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.message || "Wauw didn't accept the sign-in.");
  store.sset("access_token", data.access_token); // short-lived, kept for this tab only
  store.sset("pkce_verifier", null); store.sset("oauth_state", null);
}

async function disconnect() {
  const token = store.sget("access_token");
  const form = new URLSearchParams({ token, client_id: config.clientId });
  try {
    if (isMock()) await WauwMock.handle("POST", base() + "/oauth/revoke", form, {});
    else await fetch(base() + "/oauth/revoke", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form });
  } finally { signOutLocally(); }
}

function signOutLocally() { store.sset("access_token", null); render(); }

// ---------- UI ----------
function show(id) { for (const s of ["signed-out", "mock-consent", "signed-in"]) $(s).hidden = s !== id; }
function alertBox(msg) { $("post-status").textContent = msg; console.warn(msg); }

function render() {
  $("mode-badge").textContent = isMock() ? "Mock Wauw (in your browser)" : `Real Wauw · ${config.baseUrl}`;
  if (store.sget("access_token")) { show("signed-in"); loadLifts(); } else show("signed-out");
}

let searchTimer;
$("exercise-search").addEventListener("input", (e) => {
  clearTimeout(searchTimer);
  const q = e.target.value.trim();
  searchTimer = setTimeout(async () => {
    const list = $("exercise-results"); list.innerHTML = "";
    if (!q) return;
    try {
      const hits = await api("GET", `/partner/v1/exercises?search=${encodeURIComponent(q)}`);
      for (const ex of hits.slice(0, 6)) {
        const li = document.createElement("li"); li.textContent = ex.name;
        li.onclick = () => { pickedExercise = ex; $("exercise-picked").textContent = `Picked: ${ex.name}`; list.innerHTML = ""; $("exercise-search").value = ex.name; };
        list.appendChild(li);
      }
    } catch (err) { alertBox(err.message); }
  }, 250);
});

$("lift-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const file = $("video").files[0];
  if (!pickedExercise) return alertBox("Pick an exercise first.");
  const status = $("post-status");
  try {
    status.textContent = "Posting…";
    const lift = await api("POST", "/partner/v1/lifts", {
      exerciseCode: pickedExercise.code,
      recordedAt: new Date().toISOString(),
      weightKg: $("weight").value ? Number($("weight").value) : null,
      reps: $("reps").value ? Number($("reps").value) : null,
      video: file ? { fileSize: file.size, uploadProtocol: "basic" } : undefined,
      externalId: "demo-" + crypto.randomUUID(),
    });
    if (file) { status.textContent = "Uploading video…"; await uploadVideo(lift.upload.url, file); }
    status.textContent = "Posted. Wauw is processing the video.";
    e.target.reset(); pickedExercise = null; $("exercise-picked").textContent = "";
    await loadLifts();
    pollUntilReady(lift.code);
  } catch (err) { status.textContent = err.message; }
});

async function pollUntilReady(code, tries = 20) {
  for (let i = 0; i < tries; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    try {
      const l = await api("GET", `/partner/v1/lifts/${code}`);
      if (l.state === "ready" || l.state === "failed") {
        await loadLifts();
        $("post-status").textContent = l.state === "ready" ? "In Wauw ✓" : "Wauw couldn't process the video.";
        return;
      }
    } catch { return; }
  }
}

async function loadLifts() {
  try {
    const { lifts } = await api("GET", "/partner/v1/lifts?limit=50");
    const ul = $("lifts"); ul.innerHTML = "";
    $("lifts-empty").hidden = lifts.length > 0;
    for (const l of lifts) {
      const li = document.createElement("li");
      const nums = [l.weightKg != null ? `${l.weightKg} kg` : null, l.reps != null ? `× ${l.reps}` : null].filter(Boolean).join(" ");
      li.innerHTML = `<div><div>${escapeHtml(l.exercise?.name || "Needs an exercise")} <span class="dim">${nums}</span></div>
        <div class="state">${new Date(l.recordedAt).toLocaleDateString()} · ${l.state.replace(/_/g, " ")}</div></div>`;
      const actions = document.createElement("div"); actions.className = "row";
      if (l.video?.playbackUrl && l.state === "ready") {
        const play = document.createElement("button"); play.textContent = "Play";
        play.onclick = () => playLift(l); actions.appendChild(play);
      }
      const del = document.createElement("button"); del.className = "link"; del.textContent = "Delete";
      del.onclick = async () => { await api("DELETE", `/partner/v1/lifts/${l.code}`); loadLifts(); };
      actions.appendChild(del); li.appendChild(actions); ul.appendChild(li);
    }
  } catch (err) { alertBox(err.message); }
}

let hls;
function playLift(l) {
  const v = $("player"); $("player-title").textContent = l.exercise?.name || "Lift";
  $("player-wrap").hidden = false;
  if (hls) { hls.destroy(); hls = null; }
  const src = l.video.playbackUrl; // short-lived signed HLS link in the real API; fetch a fresh one when it expires
  if (src.endsWith(".m3u8") && !v.canPlayType("application/vnd.apple.mpegurl") && window.Hls?.isSupported()) {
    hls = new Hls(); hls.loadSource(src); hls.attachMedia(v);
  } else v.src = src;
  v.play().catch(() => {});
  $("player-wrap").scrollIntoView({ behavior: "smooth" });
}

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

$("connect").onclick = signIn;
$("disconnect").onclick = disconnect;
$("refresh").onclick = loadLifts;
$("player-close").onclick = () => { $("player").pause(); $("player-wrap").hidden = true; };
$("mock-allow").onclick = async () => { await finishSignIn("mock_code", store.sget("oauth_state")); render(); };
$("mock-cancel").onclick = () => show("signed-out");

// Settings
for (const r of document.querySelectorAll('input[name=mode]')) r.checked = r.value === config.mode;
$("base-url").value = config.baseUrl; $("client-id").value = config.clientId; $("redirect-uri").textContent = redirectUri;
$("save-settings").onclick = () => {
  config.mode = document.querySelector('input[name=mode]:checked').value;
  config.baseUrl = $("base-url").value.trim() || "https://app.wauw.app";
  config.clientId = $("client-id").value.trim();
  store.set("config", config); signOutLocally();
};

// Back from Wauw's authorize page with ?code=…&state=… (real mode)
(async () => {
  const p = new URLSearchParams(location.search);
  if (p.get("code")) {
    try { await finishSignIn(p.get("code"), p.get("state")); }
    catch (err) { alertBox(err.message); }
    history.replaceState(null, "", location.pathname);
  } else if (p.get("error")) {
    history.replaceState(null, "", location.pathname);
  }
  render();
})();
