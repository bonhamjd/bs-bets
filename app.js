(() => {
  const ROLE_KEY = "bs-bets-who";
  const ESPN_API = "https://site.api.espn.com/apis/site/v2/sports/golf/pga/scoreboard";

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const norm = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\(a\)|\*/g, "").replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim();
  const parPar = (v) => {
    const s = String(v ?? "").trim().toUpperCase();
    if (s === "E" || s === "EVEN") return 0;
    if (/^[+-]?\d+$/.test(s)) return parseInt(s, 10);
    return null;
  };
  const fmtPar = (n) => (n == null ? "--" : n === 0 ? "E" : n > 0 ? "+" + n : String(n));
  const parCls = (n) => (n != null && n < 0 ? "under" : "");
  const clockTime = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
  const ago = (t) => {
    const m = Math.round((Date.now() - t) / 60000);
    return m < 1 ? "just now" : m < 60 ? m + " min ago" : Math.round(m / 60) + " hr ago";
  };

  function betIdFromPath() {
    const parts = location.pathname.replace(/\/+$/, "").split("/").filter(Boolean);
    return parts[parts.length - 1] || "";
  }
  function teamById(cfg, id) {
    return (cfg.teams || []).find((t) => t.id === id) || null;
  }
  function teamColor(id) {
    return id === "br" ? "var(--br)" : "var(--jd)";
  }
  function teamClass(id) {
    return id === "br" ? "brc" : "jdc";
  }

  function onClock(picks, cfg) {
    const teams = cfg.teams || [];
    const n = teams.length;
    const total = (cfg.picksPerTeam || 0) * n;
    const i = picks.length;
    if (!n || i >= total) return null;
    const start = Math.max(0, teams.findIndex((t) => t.id === cfg.firstPick));
    if (cfg.pickOrder === "snake") {
      const round = Math.floor(i / n);
      const pos = i % n;
      const idx = round % 2 === 0 ? pos : n - 1 - pos;
      return teams[(start + idx) % n].id;
    }
    return teams[(start + i) % n].id;
  }
  function ownerOf(picks, cfg, fieldIndex) {
    const i = picks.indexOf(fieldIndex);
    if (i < 0) return null;
    return onClock(picks.slice(0, i), cfg);
  }
  function teamPicks(picks, cfg, teamId) {
    return picks.filter((_, i) => onClock(picks.slice(0, i), cfg) === teamId);
  }

  function applyPick(state, fieldIndex, who, cfg) {
    const picks = state.picks || [];
    const turn = onClock(picks, cfg);
    if (!turn) return { error: "The draft is done." };
    if (who !== turn) {
      const t = teamById(cfg, turn);
      return { error: "It's " + (t ? t.name : turn) + "'s turn." };
    }
    if (!Number.isInteger(fieldIndex) || fieldIndex < 0 || fieldIndex >= cfg.field.length) return { error: "That player isn't in this field." };
    if (picks.includes(fieldIndex)) return { error: "Already taken." };
    return { picks: picks.concat(fieldIndex) };
  }
  function teamScore(ids, scores, cfg) {
    const rule = (cfg.scoring && cfg.scoring.type) || "lowest_team_total_to_par";
    if (rule === "lowest_team_total_strokes") {
      let strokes = 0;
      ids.forEach((id) => { strokes += strokeTotal(scores && scores[id]); });
      return { value: strokes, label: String(strokes) };
    }
    const pars = ids.map((id) => (scores && scores[id] && scores[id].par != null ? scores[id].par : null)).filter((n) => n != null);
    let used = pars;
    if (rule === "best_n_to_par") {
      const n = cfg.scoring.bestN || pars.length;
      used = pars.slice().sort((a, b) => a - b).slice(0, n);
    }
    const value = used.reduce((a, b) => a + b, 0);
    return { value, label: fmtPar(used.length ? value : null) };
  }
  function strokeTotal(s) {
    if (!s) return 0;
    if (s.mid) return null;
    return (s.r || []).reduce((a, v) => a + (v || 0), 0) + (s.part || []).reduce((a, v) => a + (v || 0), 0);
  }

  /* ---------- ESPN ---------- */
  function buildNameIndex(cfg) {
    const names = cfg.field.map((p, i) => {
      const n = norm(p.name);
      return { id: i, n, last: n.split(" ").slice(-1)[0], first: n[0] };
    });
    const aliases = cfg.nameAliases || {};
    Object.keys(aliases).forEach((alias) => {
      const target = norm(aliases[alias]);
      const hit = names.find((x) => x.n === target);
      if (hit) names.push({ id: hit.id, n: norm(alias), last: hit.last, first: hit.first });
    });
    return names;
  }
  function matchName(raw, names) {
    const n = norm(raw);
    if (!n) return null;
    const ex = names.find((x) => x.n === n);
    if (ex) return ex.id;
    const parts = n.split(" "), last = parts[parts.length - 1];
    const c = names.filter((x) => x.last && x.last === last);
    if (c.length === 1) return c[0].id;
    const c2 = c.filter((x) => x.first === parts[0][0]);
    return c2.length === 1 ? c2[0].id : null;
  }
  function parseEspn(json, cfg, names) {
    const eventId = String(cfg.espn && cfg.espn.eventId || "");
    const ev = ((json && json.events) || []).find((e) => String(e.id) === eventId);
    if (!ev) return null;
    const comps = (ev.competitions && ev.competitions[0] && ev.competitions[0].competitors) || [];
    const all = [], out = {};
    for (const c of comps) {
      const a = c.athlete || {};
      const par = parPar(typeof c.score === "object" && c.score ? c.score.displayValue : c.score);
      const rounds = [null, null, null, null], part = [null, null, null, null];
      let thru = "", today = null;
      for (const ls of c.linescores || []) {
        const p = ls.period;
        if (!(p >= 1 && p <= 4)) continue;
        const holes = (ls.linescores || []).length;
        const val = typeof ls.value === "number" ? ls.value : parseFloat(ls.value);
        if (!holes && !(val > 0)) continue;
        if (holes >= 18 || (!holes && val >= 55)) { rounds[p - 1] = val; thru = "F"; }
        else { part[p - 1] = val; thru = String(holes); }
        today = parPar(ls.displayValue);
      }
      if (!thru && par == null) continue;
      const st = /wd|withdr/i.test(JSON.stringify(c.status || "")) ? "WD" : "";
      all.push({ name: a.displayName || a.fullName, par, rounds, part, thru, today, st });
    }
    const sorted = all.filter((x) => x.par != null && x.thru).map((x) => x.par).sort((x, y) => x - y);
    for (const x of all) {
      const id = matchName(x.name, names);
      if (id == null || out[id]) continue;
      let pos = "";
      if (x.par != null && x.thru) {
        const r = sorted.indexOf(x.par) + 1;
        const tie = sorted.filter((v) => v === x.par).length > 1;
        pos = (tie ? "T" : "") + r;
      }
      out[id] = { pos, par: x.par, today: x.today, thru: x.thru, r: x.rounds, part: x.part, st: x.st };
    }
    return Object.keys(out).length ? out : null;
  }

  /* ---------- manual scores (no ESPN feed) ---------- */
  function applyManual(cfg) {
    const m = cfg && cfg.manualScores;
    if (!m || !m.scores) return false;
    const coursePar = cfg.par || 72;
    const out = {};
    cfg.field.forEach((p, i) => {
      const v = m.scores[p.name];
      if (v == null) return;
      const o = typeof v === "number" ? { r1: v } : v;
      const r1 = o.r1 > 0 ? o.r1 : null;
      if (!r1) return;
      const thruRaw = String(o.thru ?? "").trim().toUpperCase();
      const today = o.today != null ? o.today : null;
      let par, thru = "F", r2 = o.r2 > 0 ? o.r2 : null, partial = null, showToday = null;
      if (r2) {
        par = r1 + r2 - 2 * coursePar;
      } else if (o.toPar != null && thruRaw) {
        // Round 2 score so far, from the leaderboard's total to par (never a made-up stroke count).
        const soFar = coursePar + (today != null ? today : o.toPar - (r1 - coursePar));
        par = o.toPar;
        showToday = today;
        if (thruRaw === "F" || thruRaw === "18") r2 = soFar;
        else { thru = thruRaw; partial = soFar; }
      } else {
        par = r1 - coursePar;
      }
      out[i] = { pos: "", par, today: showToday, thru, r: [r1, r2, null, null], part: [null, null, null, null], st: "", mid: partial != null };
    });
    const vals = Object.values(out).map((x) => x.par).sort((a, b) => a - b);
    Object.values(out).forEach((x) => {
      const r = vals.indexOf(x.par) + 1;
      x.pos = (vals.filter((q) => q === x.par).length > 1 ? "T" : "") + r;
    });
    state.scores = out;
    state.scoresAt = Date.now();
    return true;
  }

  /* ---------- sync ---------- */
  function emptyRoom() { return { v: 0, picks: [] }; }
  async function getJson(url, opts) {
    const r = await fetch(url, Object.assign({ cache: "no-store" }, opts || {}));
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }
  function makeStore(sync) {
    const headers = { "Content-Type": "application/json" };
    if (sync.writeHeader && sync.writeKey) headers[sync.writeHeader] = sync.writeKey;
    return {
      async readAll() {
        const url = sync.url + (sync.url.includes("?") ? "&" : "?") + "_=" + Date.now();
        const data = await getJson(url);
        return data && typeof data === "object" ? data : { rooms: {} };
      },
      async writeAll(all) {
        const r = await fetch(sync.url, { method: "PUT", headers, cache: "no-store", body: JSON.stringify(all) });
        if (!r.ok) throw new Error("HTTP " + r.status);
      }
    };
  }

  /* ---------- app ---------- */
  const state = {
    cfg: null,
    names: [],
    store: null,
    betId: "",
    role: null,
    picks: [],
    v: 0,
    scores: null,
    scoresAt: 0,
    reachedEspn: false,
    feedErr: "",
    feedState: "idle",
    tab: "draft",
    flash: "",
    syncErr: "",
    busy: false,
    choosing: false,
    started: false,
  };

  function loadRole() {
    try { state.role = localStorage.getItem(ROLE_KEY) || null; } catch (e) { state.role = null; }
    if (state.role !== "jd" && state.role !== "br") state.role = null;
  }
  function saveRole(role) {
    state.role = role;
    try { localStorage.setItem(ROLE_KEY, role); } catch (e) {}
  }

  async function loadRoom(createIfMissing) {
    const all = await state.store.readAll();
    const rooms = all.rooms && typeof all.rooms === "object" ? all.rooms : {};
    let room = rooms[state.betId];
    if (!room || !Array.isArray(room.picks)) {
      room = emptyRoom();
      if (createIfMissing) {
        rooms[state.betId] = room;
        all.rooms = rooms;
        await state.store.writeAll(all);
      }
    }
    state.picks = room.picks.slice();
    state.v = room.v || 0;
    state.syncErr = "";
    return room;
  }

  async function mutate(mutator) {
    if (state.busy) return { error: "One moment…" };
    state.busy = true;
    render();
    try {
      const all = await state.store.readAll();
      const rooms = all.rooms && typeof all.rooms === "object" ? all.rooms : {};
      const room = rooms[state.betId] && Array.isArray(rooms[state.betId].picks) ? rooms[state.betId] : emptyRoom();
      const result = mutator(room);
      if (result.error) { state.picks = room.picks.slice(); state.v = room.v || 0; return result; }
      const next = { v: (room.v || 0) + 1, picks: result.picks };
      rooms[state.betId] = next;
      all.rooms = rooms;
      await state.store.writeAll(all);
      const check = await state.store.readAll();
      const saved = check.rooms && check.rooms[state.betId];
      if (!saved || JSON.stringify(saved.picks) !== JSON.stringify(next.picks)) {
        if (saved) { state.picks = saved.picks.slice(); state.v = saved.v || 0; }
        return { error: "The draft updated on the other phone first. Try again." };
      }
      state.picks = saved.picks.slice();
      state.v = saved.v || 0;
      state.syncErr = "";
      return { ok: true };
    } catch (e) {
      state.syncErr = "Can't reach the shared draft right now.";
      return { error: state.syncErr };
    } finally {
      state.busy = false;
      render();
    }
  }

  function flash(msg) {
    state.flash = msg;
    clearTimeout(flash.t);
    flash.t = setTimeout(() => { state.flash = ""; render(); }, 6000);
    render();
  }

  function render() {
    const root = $("app");
    if (!root || !state.cfg) return;
    const cfg = state.cfg;
    if (state.choosing || !state.role) {
      root.innerHTML = renderChooser(cfg);
      return;
    }
    const live = !!state.scores && Object.values(state.scores).some((s) => s && s.thru);
    const turn = onClock(state.picks, cfg);
    const lead = leadText(cfg, turn, live);
    root.innerHTML = `
      <header class="top"><div class="wrap">
        <h1>${esc(cfg.title)}</h1>
        <p>${esc(cfg.eventName)} · ${esc(cfg.venue)} · ${esc(cfg.datesLabel)}</p>
        <button class="who-pill" id="whoBtn">You're ${esc(teamById(cfg, state.role).name)} · change</button>
      </div></header>
      <main class="wrap">
        <section class="board" aria-label="Team totals">
          <div class="lead" id="lead" style="color:${lead.color}">${esc(lead.text)}</div>
          <div class="teams">${cfg.teams.map((t) => teamPanel(t, live)).join("")}</div>
          <div class="status"><span class="dot${live && Date.now() - state.scoresAt < 10 * 60000 ? " on" : ""}"></span><span>${esc(feedText())}</span><button id="feedBtn">Refresh</button></div>
        </section>
        ${state.flash ? `<div class="flash">${esc(state.flash)}</div>` : ""}
        ${state.syncErr ? `<div class="warnbox">${esc(state.syncErr)}</div>` : ""}
        <div class="tabs"><div class="seg" role="tablist">
          <button role="tab" data-tab="draft" aria-selected="${state.tab === "draft"}">Draft</button>
          <button role="tab" data-tab="teams" aria-selected="${state.tab === "teams"}">Teams</button>
          <button role="tab" data-tab="field" aria-selected="${state.tab === "field"}">Leaderboard</button>
        </div></div>
        <section id="panel">${state.tab === "teams" ? renderTeams(live) : state.tab === "field" ? renderField(live) : renderDraft(turn)}</section>
        <div class="pad"></div>
      </main>`;
    $("lead") && ($("lead").style.color = lead.color);
  }

  function renderChooser(cfg) {
    return `<div class="choose"><div class="wrap" style="width:100%;max-width:640px;margin:0 auto;flex:1;display:flex;flex-direction:column">
      <h1>${esc(cfg.title)}</h1>
      <p>Same link on both phones. Pick who you are on this phone, then draft by tapping a name.</p>
      <div class="pick">
        ${cfg.teams.map((t) => `<button data-role="${esc(t.id)}" class="${teamClass(t.id)}">I am ${esc(t.name)}</button>`).join("")}
      </div>
    </div></div>`;
  }

  function leadText(cfg, turn, live) {
    if (live) {
      const a = teamScore(teamPicks(state.picks, cfg, cfg.teams[0].id), state.scores, cfg);
      const b = teamScore(teamPicks(state.picks, cfg, cfg.teams[1].id), state.scores, cfg);
      const d = a.value - b.value;
      if (d === 0) return { text: "All square", color: "" };
      const ahead = d < 0 ? cfg.teams[0] : cfg.teams[1];
      return { text: ahead.name + " leads by " + Math.abs(d), color: teamColor(ahead.id) };
    }
    if (turn) {
      const t = teamById(cfg, turn);
      const yours = turn === state.role;
      return { text: yours ? "Your pick, " + t.name : t.name + " is up", color: teamColor(turn) };
    }
    const start = Date.parse(cfg.start);
      return { text: Date.now() < start ? "Draft done · scores start " + (cfg.manualScores ? "Saturday" : "Thursday") : "Draft done · waiting for first scores", color: "" };
  }

  function teamPanel(t, live) {
    const ids = teamPicks(state.picks, state.cfg, t.id);
    const tot = live ? teamScore(ids, state.scores, state.cfg).label : String(ids.length);
    const bestN = state.cfg.scoring && state.cfg.scoring.type === "best_n_to_par" ? state.cfg.scoring.bestN : 0;
    const mid = live && ids.some((id) => state.scores[id] && state.scores[id].mid);
    const sub = live ? (mid ? (bestN ? "best " + bestN + " of " + ids.length + " · to par" : "to par") : bestN ? countedStrokes(ids, bestN) + " strokes · best " + bestN + " of " + ids.length : strokeTotalSum(ids) + " strokes so far") : (ids.length + " of " + state.cfg.picksPerTeam + " drafted");
    return `<div class="team"><span class="tname ${teamClass(t.id)}">${esc(t.name)}</span><div class="big ${live ? parCls(teamScore(ids, state.scores, state.cfg).value) : ""}">${esc(tot)}</div><div class="sub">${esc(sub)}</div></div>`;
  }
  function countedStrokes(ids, n) {
    return ids.filter((id) => state.scores && state.scores[id] && state.scores[id].par != null)
      .sort((a, b) => state.scores[a].par - state.scores[b].par).slice(0, n)
      .reduce((a, id) => a + strokeTotal(state.scores[id]), 0);
  }
  function strokeTotalSum(ids) {
    return ids.reduce((a, id) => a + strokeTotal(state.scores && state.scores[id]), 0);
  }
  function feedText() {
    const start = Date.parse(state.cfg.start);
    const started = !!(state.scores && Object.values(state.scores).some((s) => s && s.thru));
    let t = started
      ? (state.cfg.manualScores ? (state.cfg.manualScores.label || "Scores entered by hand") : "Live from ESPN · updated " + ago(state.scoresAt))
      : state.feedErr
        ? "Can't reach ESPN right now"
        : (state.reachedEspn || state.scores ? "Connected to ESPN · " : "") + (Date.now() < start ? (state.cfg.manualScores ? "scores start Saturday, Dec 19" : "scores start Thursday, Dec 3") : "waiting for first scores");
    t = t[0].toUpperCase() + t.slice(1);
    if (state.feedState === "checking") t += " · checking…";
    else if (state.manualMsg) t += " · " + state.manualMsg;
    if (state.refreshedAt) t += " · Refreshed " + clockTime(state.refreshedAt);
    if (state.busy) t += " · saving…";
    return t;
  }

  function renderDraft(turn) {
    const cfg = state.cfg;
    const total = cfg.picksPerTeam * cfg.teams.length;
    let h = "";
    if (turn) {
      const t = teamById(cfg, turn);
      const yours = turn === state.role;
      h += `<div class="clock" style="background:${teamColor(turn)}"><div><span>Pick ${state.picks.length + 1} of ${total}</span><br><b>${yours ? "Your pick, " + t.name : t.name + " is up"}</b></div><span>${cfg.field.length - state.picks.length} left</span></div>`;
      if (!yours) h += `<div class="note">Waiting on ${esc(t.name)}. This phone can only pick when it's your turn.</div>`;
    } else {
      h += `<div class="note" style="margin-top:12px">Draft complete. Check the Teams tab once play starts ${state.cfg.manualScores ? "Saturday" : "Thursday"}.</div>`;
    }
    h += `<div class="list">`;
    cfg.field.forEach((p, i) => {
      const owner = ownerOf(state.picks, cfg, i);
      const taken = owner != null;
      const can = !taken && turn && turn === state.role && !state.busy;
      const ownerName = taken ? teamById(cfg, owner).name : "";
      const label = p.rank ? `${esc(p.country)} · world #${p.rank}` : p.country ? `${esc(p.country)} · tournament invite` : "PNC team";
      const inner = `<span class="rk">${p.rank || "—"}</span><span><span class="nm">${esc(p.name)}</span><br><span class="ct">${label}</span></span>${taken ? `<span class="chip ${teamClass(owner)}">${esc(ownerName)}</span>` : "<span></span>"}`;
      h += can
        ? `<button class="row" data-pick="${i}">${inner}</button>`
        : `<button class="row" disabled>${inner}</button>`;
    });
    h += `</div>`;
    h += `<div class="h2">Draft board <small>${state.picks.length} of ${total} picked</small></div><div class="picks">`;
    cfg.teams.forEach((t) => {
      const ids = teamPicks(state.picks, cfg, t.id);
      h += `<div class="pcol"><h3 style="color:${teamColor(t.id)}">${esc(t.name)}</h3>${ids.length ? "<ol>" + ids.map((id) => "<li>" + esc(cfg.field[id].name) + "</li>").join("") + "</ol>" : '<div class="empty">No picks yet</div>'}</div>`;
    });
    h += `</div>`;
    return h;
  }

  function playerLine(id, showOwner) {
    const cfg = state.cfg, p = cfg.field[id], s = state.scores && state.scores[id], par = s ? s.par : null, o = ownerOf(state.picks, cfg, id);
    const thru = s ? (s.st || (s.thru === "F" ? "Finished" : s.thru ? "Thru " + s.thru : "")) : "";
    const today = s && s.today != null && !s.st ? " · today " + fmtPar(s.today) : "";
    const rds = s ? s.r.map((v, i) => "R" + (i + 1) + " " + (v ?? (s.part[i] != null ? s.part[i] + "*" : "–"))).join("  ") : "No score yet";
    const tot = strokeTotal(s);
    const midRound = !!(s && s.mid);
    return `<div class="trow${showOwner ? " lrow" : ""}">${showOwner ? `<span class="rk">${esc(s && s.pos ? s.pos : "–")}</span>` : ""}<div><span class="nm">${esc(p.name)}</span>${s && s.st ? `<span class="flag">${esc(s.st)}</span>` : ""}${showOwner && o ? ` <span class="chip ${teamClass(o)}">${esc(teamById(cfg, o).name)}</span>` : ""}<div class="rds">${esc(thru + today)}</div><div class="rds">${esc(rds)}${tot ? " · " + tot + " strokes" : midRound ? " · R2 in progress" : ""}</div></div><div class="sc ${parCls(par)}">${fmtPar(par)}</div></div>`;
  }
  function byPar(a, b) {
    const x = state.scores && state.scores[a], y = state.scores && state.scores[b];
    return (x && x.par != null ? x.par : 99) - (y && y.par != null ? y.par : 99) || state.cfg.field[a].name.localeCompare(state.cfg.field[b].name);
  }
  function renderTeams(live) {
    const cfg = state.cfg;
    let h = "";
    cfg.teams.forEach((t) => {
      const ids = teamPicks(state.picks, cfg, t.id).slice().sort(byPar);
      const tot = live ? teamScore(ids, state.scores, cfg).label : ids.length + "/" + cfg.picksPerTeam;
      h += `<div class="tcard"><div class="thead" style="background:${teamColor(t.id)}"><b>${esc(t.name)}</b><span>${esc(tot)}</span></div>${ids.length ? ids.map((id) => playerLine(id, false)).join("") : '<div class="trow"><span class="empty">No players drafted yet</span></div>'}</div>`;
    });
    const rule = (cfg.scoring && cfg.scoring.type) || "lowest_team_total_to_par";
    let explain = "Team score is all players' totals to par added up, and lowest wins.";
    if (rule === "best_n_to_par") explain = "Team score is the best " + cfg.scoring.bestN + " totals to par added up, and lowest wins.";
    if (rule === "lowest_team_total_strokes") explain = "Team score is all players' strokes added up, and lowest wins.";
    h += `<p class="sub" style="margin-top:12px">${explain} A * marks a round still in progress.</p>`;
    return h;
  }
  function renderField(live) {
    const ids = state.cfg.field.map((_, i) => i).sort(byPar);
    return `<div class="tcard">${ids.map((id) => playerLine(id, true)).join("")}</div>`;
  }

  document.addEventListener("click", async (e) => {
    const roleBtn = e.target.closest("[data-role]");
    if (roleBtn) {
      saveRole(roleBtn.getAttribute("data-role"));
      state.choosing = false;
      render();
      return;
    }
    if (e.target.id === "whoBtn") { state.choosing = true; render(); return; }
    const tab = e.target.closest("[data-tab]");
    if (tab) { state.tab = tab.getAttribute("data-tab"); render(); window.scrollTo({ top: 0 }); return; }
    if (e.target.id === "feedBtn") { if (state.cfg && state.cfg.manualScores) refreshManual(true); else runFeed(true); return; }
    const pick = e.target.closest("[data-pick]");
    if (pick) {
      const id = +pick.getAttribute("data-pick");
      const res = await mutate((room) => applyPick(room, id, state.role, state.cfg));
      if (res.error) flash(res.error);
      else {
        const p = state.cfg.field[id];
        flash(p.name + " is on " + teamById(state.cfg, state.role).name + "'s team.");
      }
      return;
    }
  });

  async function refreshManual(mark) {
    if (state.feedState === "checking") return;
    state.feedState = "checking";
    state.manualMsg = "";
    render();
    try {
      const base = new URL("../bets/", location.href);
      const fresh = await getJson(new URL(state.betId + ".json?t=" + Date.now(), base).href);
      if (fresh && Array.isArray(fresh.field)) {
        state.cfg = fresh;
        state.names = buildNameIndex(fresh);
      }
      applyManual(state.cfg);
      state.manualMsg = "";
      state.feedErr = "";
      if (mark) state.refreshedAt = Date.now();
    } catch (e) {
      state.manualMsg = "couldn't refresh, try again";
    }
    state.feedState = "idle";
    render();
  }

  async function runFeed(mark) {
    if (state.cfg && state.cfg.manualScores) {
      // Re-fetch so new hand-entered scores show up, including on the automatic check.
      await refreshManual(mark || !state.refreshedAt);
      return;
    }
    if (state.feedState === "checking") return;
    state.feedState = "checking";
    render();
    try {
      let j = await getJson(ESPN_API + "?_=" + Date.now());
      let t = parseEspn(j, state.cfg, state.names);
      const eventId = String(state.cfg.espn.eventId);
      if (!t && !((j.events || []).some((e) => String(e.id) === eventId))) {
        const dates = state.cfg.espn.dates;
        j = await getJson(ESPN_API + "?dates=" + dates + "&_=" + Date.now());
        t = parseEspn(j, state.cfg, state.names);
      }
      state.feedErr = "";
      state.reachedEspn = true;
      if (mark || !state.refreshedAt) state.refreshedAt = Date.now();
      if (t) {
        state.scores = t;
        state.scoresAt = Date.now();
        try { localStorage.setItem("bs-bets-scores-" + state.betId, JSON.stringify({ t, at: state.scoresAt })); } catch (e) {}
      }
    } catch (e) {
      state.feedErr = "Couldn't reach ESPN just now. It will try again in a minute.";
    }
    state.feedState = "idle";
    if (state.feedErr && state.scores) flash(state.feedErr);
    render();
  }

  async function pollRoom() {
    if (state.busy || document.hidden) return;
    try {
      const all = await state.store.readAll();
      const room = all.rooms && all.rooms[state.betId];
      if (room && Array.isArray(room.picks) && (room.v !== state.v || JSON.stringify(room.picks) !== JSON.stringify(state.picks))) {
        state.picks = room.picks.slice();
        state.v = room.v || 0;
        state.syncErr = "";
        render();
      }
    } catch (e) {
      state.syncErr = "Can't reach the shared draft right now.";
      render();
    }
  }

  async function start() {
    const betId = betIdFromPath();
    const root = $("app");
    if (!betId) { if (root) root.innerHTML = `<p class="boot">Missing event.</p>`; return; }
    state.betId = betId;
    loadRole();
    try {
      const base = new URL("../bets/", location.href);
      const [cfg, sync] = await Promise.all([
        getJson(new URL(betId + ".json", base).href),
        getJson(new URL("sync.json", base).href),
      ]);
      state.cfg = cfg;
      state.names = buildNameIndex(cfg);
      state.store = makeStore(sync);
      document.title = cfg.title || "BS Bets";
    } catch (e) {
      if (root) root.innerHTML = `<p class="boot">Couldn't load this bet. Check the link and try again.</p>`;
      return;
    }
    try {
      const c = JSON.parse(localStorage.getItem("bs-bets-scores-" + betId) || "null");
      if (c && c.t) { state.scores = c.t; state.scoresAt = c.at; }
    } catch (e) {}
    try { await loadRoom(true); } catch (e) { state.syncErr = "Can't reach the shared draft right now."; }
    render();
    runFeed();
    setInterval(() => { if (!document.hidden) runFeed(); }, 60000);
    setInterval(pollRoom, 1500);
    setInterval(() => { if (state.scores) render(); }, 30000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) { pollRoom(); runFeed(); } });
  }

  window.BSBets = { start, applyPick, onClock };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
