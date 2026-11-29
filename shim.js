// Gives the app the same small "db" + "sample" interface it had inside Claude,
// backed by Supabase (shared data, live updates) and Gemini (reads photos, translates).
(function () {
  const C = window.HALO_CONFIG || {};
  if (!C.SUPABASE_URL || C.SUPABASE_URL.includes("PASTE") || !window.supabase) return;

  // crew code gate: a branded screen, not a browser popup. The app waits on `gate`.
  let gate = Promise.resolve();
  if (C.CREW_CODE) {
    let ok = false;
    try { ok = localStorage.getItem("halo_crew") === C.CREW_CODE; } catch {}
    if (!ok) gate = new Promise((res) => {
      const show = () => {
        const g = document.createElement("form");
        g.id = "gate"; g.autocomplete = "off";
        g.innerHTML = '<img src="logo.png" alt="HALO Productions"><div class="gate-t">Handoff</div>' +
          '<label for="gateIn">Crew code · Código · קוד צוות · Код · კოდი</label>' +
          '<input id="gateIn" type="text" inputmode="text" autocapitalize="none" autocorrect="off" spellcheck="false" aria-describedby="gateErr">' +
          '<div id="gateErr" role="alert"></div><button class="primary" type="submit">Enter</button>';
        document.body.appendChild(g);
        const inp = g.querySelector("input");
        setTimeout(() => inp.focus(), 50);
        g.onsubmit = (e) => {
          e.preventDefault();
          if (inp.value.trim().toLowerCase() === String(C.CREW_CODE).toLowerCase()) {
            try { localStorage.setItem("halo_crew", C.CREW_CODE); } catch {}
            g.remove(); res();
          } else { g.querySelector("#gateErr").textContent = "Wrong code · Código incorrecto · קוד שגוי · Неверный код"; g.classList.remove("shake"); void g.offsetWidth; g.classList.add("shake"); inp.select(); }
        };
      };
      document.body ? show() : document.addEventListener("DOMContentLoaded", show);
    });
  }

  const sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY);
  const T = "docs";
  const rid = () => Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  const parentOf = (p) => p.split("/").slice(0, -1).join("/");
  const idOf = (p) => p.split("/").pop();
  const subs = {};
  const bump = (parent) => (subs[parent] || []).forEach((f) => f());
  const wrap = (row) => row ? { id: row.id, exists: true, data: () => row.data } : { exists: false, data: () => undefined };

  function docRef(path) {
    return {
      id: idOf(path),
      collection: (sub) => colRef(path + "/" + sub),
      async get() {
        const { data, error } = await sb.from(T).select("id,data").eq("path", path).maybeSingle();
        if (error) throw error;
        return wrap(data);
      },
      async set(d) {
        const { error } = await sb.from(T).upsert({ path, parent: parentOf(path), id: idOf(path), data: d, updated_at: new Date().toISOString() });
        if (error) throw error;
        bump(parentOf(path));
      },
      async update(part) {
        const cur = await this.get();
        await this.set({ ...(cur.exists ? cur.data() : {}), ...part });
      },
      async delete() {
        const { error } = await sb.from(T).delete().eq("path", path);
        if (error) throw error;
        bump(parentOf(path));
      },
    };
  }

  function colRef(path, order, lim) {
    return {
      doc: (id) => docRef(path + "/" + (id || rid())),
      orderBy: (f, dir = "asc") => colRef(path, { f, dir }, lim),
      limit: (n) => colRef(path, order, n),
      async get() {
        const { data, error } = await sb.from(T).select("id,data").eq("parent", path);
        if (error) throw error;
        return { docs: (data || []).map(wrap) };
      },
      onSnapshot(cb) {
        let dead = false;
        const load = async () => {
          const { data, error } = await sb.from(T).select("id,data").eq("parent", path);
          if (error || dead) return;
          let rows = data || [];
          if (order) rows.sort((a, b) => { const x = a.data?.[order.f] ?? 0, y = b.data?.[order.f] ?? 0; return (x > y ? 1 : x < y ? -1 : 0) * (order.dir === "desc" ? -1 : 1); });
          if (lim) rows = rows.slice(0, lim);
          cb({ docs: rows.map(wrap) });
        };
        load();
        (subs[path] = subs[path] || []).push(load);
        const ch = sb.channel("c_" + rid())
          .on("postgres_changes", { event: "*", schema: "public", table: T, filter: "parent=eq." + path }, load)
          .subscribe();
        const onVis = () => { if (!document.hidden) load(); };
        document.addEventListener("visibilitychange", onVis);
        return () => { dead = true; subs[path] = (subs[path] || []).filter((f) => f !== load); sb.removeChannel(ch); document.removeEventListener("visibilitychange", onVis); };
      },
    };
  }

  const db = { collection: colRef, doc: docRef };

  const toB64 = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.onerror = rej; r.readAsDataURL(blob); });
  let aiKey = C.GEMINI_KEY || "";
  const getKey = async () => { if (!aiKey) { try { const d = await docRef("_config/ai").get(); aiKey = (d.exists && d.data().key) || ""; } catch {} } if (!aiKey) throw new Error("no AI key"); return aiKey; };
  const sample = {
    async limits() { return { images: { maxCount: 8 } }; },
    async json(prompt, opts) {
      const imgs = opts?.images ? (Array.isArray(opts.images) ? opts.images : [opts.images]) : [];
      const parts = [{ text: prompt }];
      for (const b of imgs) parts.push({ inline_data: { mime_type: b.type || "image/jpeg", data: await toB64(b) } });
      const base = "https://generativelanguage.googleapis.com/v1beta/models";
      const H = { "Content-Type": "application/json", "x-goog-api-key": await getKey() };
      const body = JSON.stringify({ contents: [{ parts }], generationConfig: { responseMimeType: "application/json", temperature: 0.2 } });
      // Try the fast model first; if Google is overloaded, slow, or retired the name, move down the list.
      const call = (m) => fetch(`${base}/${m}:generateContent`, { method: "POST", headers: H, body, signal: AbortSignal.timeout(imgs.length ? 45000 : 25000) });
      const chain = [...new Set([C._model, C.GEMINI_MODEL, "gemini-3.5-flash", "gemini-3.8-flash", "gemini-flash-latest"].filter(Boolean))];
      let r = null;
      for (const m of chain) {
        try { r = await call(m); } catch { r = null; continue; }
        if (r.ok) { C._model = m; break; }
        if (r.status === 429) break;
      }
      if (!r) throw new Error("AI is not answering. Try again in a minute.");
      if (r.status === 429) { const e = new Error("rate limited"); e.code = "rate_limited"; throw e; }
      if (!r.ok) throw new Error("AI error " + r.status);
      const j = await r.json();
      const txt = j?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "{}";
      return JSON.parse(txt.replace(/^```json\s*|```$/g, ""));
    },
  };

  window.claude = { use: async (name) => { await gate; return name === "db" ? db : name === "sample" ? sample : null; } };
})();
