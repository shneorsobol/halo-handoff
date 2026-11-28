// Gives the app the same small "db" + "sample" interface it had inside Claude,
// backed by Supabase (shared data, live updates) and Gemini (reads photos, translates).
(function () {
  const C = window.HALO_CONFIG || {};
  if (!C.SUPABASE_URL || C.SUPABASE_URL.includes("PASTE") || !window.supabase) return;

  // crew code gate: keeps random people who find the link out
  if (C.CREW_CODE) {
    let ok = false;
    try { ok = localStorage.getItem("halo_crew") === C.CREW_CODE; } catch {}
    if (!ok) {
      const v = prompt("Crew code / Código / קוד צוות / Код / კოდი");
      if (v !== C.CREW_CODE) { document.addEventListener("DOMContentLoaded", () => { document.body.innerHTML = '<p style="font:18px sans-serif;color:#fff;padding:40px">Wrong crew code. Reload to try again.</p>'; }); return; }
      try { localStorage.setItem("halo_crew", v); } catch {}
    }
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
  const sample = C.GEMINI_KEY && !C.GEMINI_KEY.includes("PASTE") ? {
    async limits() { return { images: { maxCount: 8 } }; },
    async json(prompt, opts) {
      const imgs = opts?.images ? (Array.isArray(opts.images) ? opts.images : [opts.images]) : [];
      const parts = [{ text: prompt }];
      for (const b of imgs) parts.push({ inline_data: { mime_type: b.type || "image/jpeg", data: await toB64(b) } });
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${C.GEMINI_MODEL || "gemini-2.5-flash"}:generateContent?key=${C.GEMINI_KEY}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseMimeType: "application/json", temperature: 0.2 } }),
      });
      if (r.status === 429) { const e = new Error("rate limited"); e.code = "rate_limited"; throw e; }
      if (!r.ok) throw new Error("AI error " + r.status);
      const j = await r.json();
      const txt = j?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "{}";
      return JSON.parse(txt.replace(/^```json\s*|```$/g, ""));
    },
  } : null;

  window.claude = { use: async (name) => name === "db" ? db : name === "sample" ? sample : null };
})();
