/* api.js — every call to Supabase lives here (auth, profiles, detections, feedback). */
(function () {
  const cfg = window.APP_CONFIG || {};
  const configured = !!(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && window.supabase);
  const sb = configured ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY) : null;

  const must = ({ data, error }) => { if (error) throw error; return data; };
  const LIST_COLS = "id,user_id,model_id,source,image_name,threshold,img_w,img_h,counts,total,inference_ms,created_at,profiles(email)";

  window.API = {
    configured,
    client: sb,

    /* ---- auth ---- */
    async session() { return must(await sb.auth.getSession()).session; },
    async signUp(email, password, fullName) {
      return must(await sb.auth.signUp({ email, password, options: { data: { full_name: fullName } } }));
    },
    async signIn(email, password) { return must(await sb.auth.signInWithPassword({ email, password })); },
    async signOut() { await sb.auth.signOut(); },
    onAuth(cb) { return sb.auth.onAuthStateChange((event, session) => cb(event, session)); },

    /* ---- profiles / user management ---- */
    async profile(id) { return must(await sb.from("profiles").select("*").eq("id", id).single()); },
    async listProfiles() { return must(await sb.from("profiles").select("*").order("created_at", { ascending: true })); },
    async updateProfile(id, patch) {
      // RLS only lets administrators update profiles; a blocked update returns 0 rows.
      const rows = must(await sb.from("profiles").update(patch).eq("id", id).select());
      if (!rows || !rows.length) throw new Error("Not allowed: this action is reserved for administrators.");
      return rows[0];
    },

    /* ---- detections ---- */
    async saveDetection(rec) {
      return must(await sb.from("detections").insert(rec).select("id,created_at").single());
    },
    async listDetections(uid, all) {
      let q = sb.from("detections").select(LIST_COLS).order("created_at", { ascending: false }).limit(1000);
      if (!all) q = q.eq("user_id", uid);
      return must(await q);
    },
    async getDetection(id) { return must(await sb.from("detections").select("*,profiles(email)").eq("id", id).single()); },
    async deleteDetection(id) {
      const rows = must(await sb.from("detections").delete().eq("id", id).select("id"));
      if (!rows || !rows.length) throw new Error("Could not delete this record.");
    },

    /* ---- feedback ---- */
    async listFeedback(detectionId) {
      return must(await sb.from("feedback").select("*").eq("detection_id", detectionId).order("created_at", { ascending: false }));
    },
    async addFeedback(detectionId, kind, comment) {
      return must(await sb.from("feedback").insert({ detection_id: detectionId, kind, comment }).select().single());
    },
    async listAllFeedback() {
      return must(await sb.from("feedback").select("*,detections(image_name,model_id),profiles(email)").order("created_at", { ascending: false }).limit(500));
    },
  };
})();
