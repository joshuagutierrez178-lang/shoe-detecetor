/* views-admin.js — user management and feedback review (administrator only). */
(function () {
  const { $, $$, esc, toast } = U;
  const V = (window.V = window.V || {});
  const KIND = { incorrect_label: "Incorrect label", false_detection: "False detection", missed_object: "Missed object" };

  V.admin = async function (root) {
    if (U.S.profile.role !== "admin") {
      root.innerHTML = `
        <h1>Access denied</h1>
        <div class="msg err">User management is reserved for administrators. Your account has the role “${esc(U.S.profile.role)}”.</div>
        <div class="card"><h2>Server-side check</h2>
          <p class="muted small">The database enforces this rule, not only the menu. Press the button to try the administrator action “make my own account an admin”; the database should refuse it.</p>
          <button class="btn" id="try">Try the admin action anyway</button><div id="tryOut"></div></div>`;
      $("#try", root).onclick = async () => {
        $("#tryOut", root).innerHTML = "";
        try { await API.updateProfile(U.S.session.user.id, { role: "admin" }); $("#tryOut", root).innerHTML = `<div class="msg err">Unexpected: the change was accepted.</div>`; }
        catch (e) { $("#tryOut", root).innerHTML = `<div class="msg ok">Denied as expected: ${esc(U.errText(e))}</div>`; }
      };
      return;
    }

    root.innerHTML = `<h1>Administration</h1><p class="sub">Manage accounts and review feedback.</p>
      <div class="card"><h2>User accounts</h2><div class="tbl-wrap" id="users"><p class="muted">Loading…</p></div></div>
      <div class="card"><h2>User feedback</h2><div class="tbl-wrap" id="fbs"><p class="muted">Loading…</p></div></div>`;

    async function drawUsers() {
      let list;
      try { list = await API.listProfiles(); } catch (e) { $("#users", root).innerHTML = `<div class="msg err">${esc(U.errText(e))}</div>`; return; }
      const me = U.S.session.user.id;
      $("#users", root).innerHTML = `<table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Created</th><th>Actions</th></tr></thead><tbody>
        ${list.map((p) => `<tr>
          <td>${esc(p.full_name || "—")}</td><td>${esc(p.email)}</td>
          <td><span class="badge ${p.role === "admin" ? "admin" : ""}">${esc(p.role)}</span></td>
          <td>${p.is_active ? "Active" : '<span class="badge off">Deactivated</span>'}</td>
          <td>${U.fmtDate(p.created_at)}</td>
          <td>${p.id === me ? '<span class="muted small">this is you</span>' : `
            <button class="btn sm" data-id="${p.id}" data-patch='${JSON.stringify({ role: p.role === "admin" ? "user" : "admin" })}'>${p.role === "admin" ? "Make user" : "Make admin"}</button>
            <button class="btn sm" data-id="${p.id}" data-patch='${JSON.stringify({ is_active: !p.is_active })}'>${p.is_active ? "Deactivate" : "Activate"}</button>`}</td></tr>`).join("")}</tbody></table>`;
      $$("button[data-id]", root).forEach((b) => (b.onclick = async () => {
        b.disabled = true;
        try { await API.updateProfile(b.dataset.id, JSON.parse(b.dataset.patch)); toast("Account updated."); await drawUsers(); }
        catch (e) { toast(U.errText(e), true); b.disabled = false; }
      }));
    }
    async function drawFeedback() {
      let list;
      try { list = await API.listAllFeedback(); } catch (e) { $("#fbs", root).innerHTML = `<div class="msg err">${esc(U.errText(e))}</div>`; return; }
      $("#fbs", root).innerHTML = list.length
        ? `<table><thead><tr><th>Date</th><th>User</th><th>Record</th><th>Type</th><th>Comment</th></tr></thead><tbody>
          ${list.map((x) => `<tr><td>${U.fmtDate(x.created_at)}<div class="muted small">${U.fmtTime(x.created_at)}</div></td><td>${esc(x.profiles ? x.profiles.email : "")}</td>
            <td><a href="#/history/${x.detection_id}">${esc(x.detections ? x.detections.image_name || "record" : "record")}</a><div class="muted small">${esc(x.detections ? x.detections.model_id : "")}</div></td>
            <td>${KIND[x.kind] || esc(x.kind)}</td><td>${esc(x.comment)}</td></tr>`).join("")}</tbody></table>`
        : `<p class="empty">No feedback has been submitted yet.</p>`;
    }
    drawUsers(); drawFeedback();
  };
})();
