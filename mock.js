// A fake Wauw that follows the Partner API spec (PARTNER_API_BACKEND_TASK.md,
// sections 3 and 5). Runs in the browser so the demo works before the real API
// exists. Videos are kept in memory only: they're gone after a page reload.
const WauwMock = (() => {
  const catalog = [
    { code: "ex_bench_bb", name: "Bench Press (Barbell)", aliases: ["bench", "bænkpres"], attributes: ["weight", "repetitions"] },
    { code: "ex_squat_bb", name: "Back Squat (Barbell)", aliases: ["squat", "back squat"], attributes: ["weight", "repetitions"] },
    { code: "ex_deadlift_bb", name: "Deadlift (Barbell)", aliases: ["deadlift", "dødløft"], attributes: ["weight", "repetitions"] },
    { code: "ex_ohp_bb", name: "Overhead Press (Barbell)", aliases: ["ohp", "press", "military press"], attributes: ["weight", "repetitions"] },
    { code: "ex_pullup", name: "Pull Up", aliases: ["pullup", "chin up"], attributes: ["repetitions", "added_weight"] },
    { code: "ex_pushup", name: "Push Up", aliases: ["pushup", "armbøjning"], attributes: ["repetitions"] },
  ];
  const KEY = "wauwMockLifts";
  const videos = new Map(); // lift code -> object URL
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
  const save = (l) => { try { localStorage.setItem(KEY, JSON.stringify(l)); } catch {} };
  const fold = (s) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/æ/g, "ae").replace(/ø/g, "o").replace(/å/g, "a");
  const json = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const err = (status, code, message) => json(status, { error: code, message });
  const id = () => Math.random().toString(36).slice(2, 10);
  let token = null;

  function liftView(l) {
    const v = videos.get(l.code);
    return {
      code: l.code, url: `https://app.wauw.app/exerciseSet/${l.code}`,
      exercise: catalog.find((e) => e.code === l.exerciseCode) ? { code: l.exerciseCode, name: catalog.find((e) => e.code === l.exerciseCode).name } : null,
      recordedAt: l.recordedAt, updatedAt: l.updatedAt, weightKg: l.weightKg, reps: l.reps,
      visibility: "private", source: { partnerId: "demo", name: "My Lifting App" },
      state: l.state, exerciseState: l.exerciseCode ? "matched" : "needs_exercise",
      video: l.hasVideo ? { state: l.state, playbackUrl: v || null, playbackUrlExpiresAt: null, thumbnailUrl: null } : null,
      personalRecords: [],
    };
  }

  async function handle(method, url, body, headers) {
    await new Promise((r) => setTimeout(r, 250)); // feel like a network
    const u = new URL(url);
    const path = u.pathname;

    if (path === "/oauth/token") {
      token = "mock_" + id();
      return json(200, { access_token: token, token_type: "Bearer", expires_in: 3600, scope: "lifts:write" });
    }
    if (path === "/oauth/revoke") { token = null; return json(200, {}); }

    if (path.startsWith("/upload/") && method === "PUT") {
      const code = path.split("/").pop();
      const lifts = load(); const l = lifts.find((x) => x.code === code);
      if (!l) return err(404, "not_found", "Unknown upload.");
      videos.set(code, URL.createObjectURL(body));
      l.state = "processing"; l.updatedAt = new Date().toISOString(); save(lifts);
      setTimeout(() => { const ls = load(); const x = ls.find((y) => y.code === code); if (x) { x.state = "ready"; x.updatedAt = new Date().toISOString(); save(ls); } }, 2500);
      return json(200, {});
    }

    if (!path.startsWith("/partner/v1/")) return err(404, "not_found", "No such route.");
    if (!token || headers.Authorization !== `Bearer ${token}`) return err(401, "invalid_token", "Sign in with Wauw again.");

    if (path === "/partner/v1/exercises" && method === "GET") {
      const q = fold(u.searchParams.get("search") || "");
      const hits = catalog.filter((e) => !q || fold(e.name).includes(q) || e.aliases.some((a) => fold(a).includes(q)));
      return json(200, hits.map(({ code, name, attributes, aliases }) => ({ code, name, attributes, aliases, variants: [] })));
    }

    if (path === "/partner/v1/lifts" && method === "POST") {
      const lifts = load();
      if (body.externalId) {
        const existing = lifts.find((l) => l.externalId === body.externalId);
        if (existing) return json(200, liftView(existing));
      }
      if (body.exerciseCode && !catalog.some((e) => e.code === body.exerciseCode)) return err(422, "unknown_exercise_code", "That exerciseCode doesn't exist. Search /partner/v1/exercises.");
      const now = new Date().toISOString();
      const l = { code: id(), exerciseCode: body.exerciseCode || null, recordedAt: body.recordedAt || now, updatedAt: now,
        weightKg: body.weightKg ?? null, reps: body.reps ?? null, externalId: body.externalId || null,
        hasVideo: !!body.video, state: body.video ? "waiting_for_upload" : "ready" };
      lifts.unshift(l); save(lifts);
      const ex = catalog.find((e) => e.code === l.exerciseCode);
      return json(201, {
        code: l.code, url: `https://app.wauw.app/exerciseSet/${l.code}`,
        exercise: ex ? { code: ex.code, name: ex.name } : null,
        upload: body.video ? { protocol: "basic", url: `${u.origin}/upload/${l.code}`, expiresAt: new Date(Date.now() + 3600e3).toISOString() } : null,
        warnings: [],
      });
    }

    if (path === "/partner/v1/lifts" && method === "GET") {
      return json(200, { lifts: load().map(liftView), cursor: null });
    }

    const m = path.match(/^\/partner\/v1\/lifts\/(\w+)$/);
    if (m) {
      const lifts = load(); const i = lifts.findIndex((l) => l.code === m[1]);
      if (i < 0) return err(404, "not_found", "No such lift.");
      if (method === "GET") return json(200, liftView(lifts[i]));
      if (method === "DELETE") { lifts.splice(i, 1); save(lifts); videos.delete(m[1]); return json(204); }
    }
    return err(404, "not_found", "No such route.");
  }

  return { handle, origin: "https://mock.wauw.local" };
})();
