import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/+esm";

// ───────────────────────── Game data ─────────────────────────
const SEASON = { first: "2026-12-01", lastStart: "2026-12-20", last: "2026-12-31" };

const DAYS = [
  { gift: "A partridge in a pear tree", emoji: "🍐", quest: "Go past a tree. Pick a good one." },
  { gift: "Two turtle doves", emoji: "🕊️", quest: "Go with a buddy (two legs or four)." },
  { gift: "Three French hens", emoji: "🐔", quest: "Throw in 3 surges of 30 seconds." },
  { gift: "Four calling birds", emoji: "📞", quest: "Send someone a voice note on the way round." },
  { gift: "Five gold rings", emoji: "💍", quest: "Do 5 laps of something: a park, a block, a car park." },
  { gift: "Six geese a-laying", emoji: "🪿", quest: "Finish with 6 quick bursts." },
  { gift: "Seven swans a-swimming", emoji: "🦢", quest: "Go past water: river, canal, lake or puddle." },
  { gift: "Eight maids a-milking", emoji: "🥛", quest: "Earn a hot chocolate stop." },
  { gift: "Nine ladies dancing", emoji: "💃", quest: "9 minutes of fartlek: speed up whenever the music tells you." },
  { gift: "Ten lords a-leaping", emoji: "🦵", quest: "10 hill repeats. Leap optional." },
  { gift: "Eleven pipers piping", emoji: "🎶", quest: "Festive playlist only. No exceptions." },
  { gift: "Twelve drummers drumming", emoji: "🥁", quest: "12 minutes at tempo. Feel the beat." },
];

const UNITS = {
  partridge: { emoji: "🐦", name: "Partridge", per: 0.5, unit: "km", input: "Distance (km)", total: "39 km in total" },
  dove: { emoji: "🕊️", name: "Turtle Dove", per: 1, unit: "km", input: "Distance (km)", total: "78 km in total" },
  lord: { emoji: "🦵", name: "Leaping Lord", per: 1, unit: "mile", input: "Distance (miles)", total: "78 miles in total" },
  time: { emoji: "⏱️", name: "Clockwork", per: 5, unit: "min", input: "Time (minutes)", total: "6½ hours in total" },
};

// ───────────────────────── Setup ─────────────────────────
const cfg = window.RUNMAS_CONFIG || {};
const $app = document.getElementById("app");
const $signOut = document.getElementById("signOut");

const configured = cfg.supabaseUrl && !cfg.supabaseUrl.includes("YOUR-PROJECT");
const sb = configured
  ? createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: { flowType: "implicit", persistSession: true, detectSessionInUrl: true },
    })
  : null;

const state = {
  session: null, player: null, flock: null, attempt: null, logs: [],
  lbTab: "all", focusYesterday: false, pendingEmail: null,
};

const invite = new URLSearchParams(location.search).get("flock");
if (invite) {
  try { localStorage.setItem("runmasInvite", invite.toUpperCase()); } catch {}
  history.replaceState(null, "", location.pathname);
}
const getInvite = () => { try { return localStorage.getItem("runmasInvite"); } catch { return null; } };
const clearInvite = () => { try { localStorage.removeItem("runmasInvite"); } catch {} };

// ───────────────────────── Helpers ─────────────────────────
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const giftsFor = (n) => (n * (n + 1)) / 2;

let toastTimer;
function toast(msg, bad = false) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.className = "toast" + (bad ? " bad" : "");
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3800);
}

function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

function localNow(tz) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date()).map((p) => [p.type, p.value])
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

function prettyDate(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

function targetText(unitKey, n) {
  const u = UNITS[unitKey] || UNITS.dove;
  const v = Math.round(u.per * n * 10) / 10;
  if (u.unit === "mile") return `${v} ${v === 1 ? "mile" : "miles"}`;
  return `${v} ${u.unit}`;
}

const unitOf = (key) => UNITS[key] || UNITS.dove;
const targetAmount = (key, n) => Math.round(unitOf(key).per * n * 100) / 100;
const bonusFor = (key, n, amount) => {
  const a = Number(amount);
  if (!a || a < targetAmount(key, n)) return 0;
  return Math.min(12, Math.floor((a - targetAmount(key, n)) / unitOf(key).per + 1e-9));
};
const logGifts = (l) => giftsFor(l.day_number) + (l.side_quest ? 1 : 0) + (l.bonus || 0);

function fmtAmount(key, a) {
  const u = unitOf(key), v = Number(a);
  return u.unit === "mile" ? `${v} ${v === 1 ? "mile" : "miles"}` : `${v} ${u.unit}`;
}

function fail(error) {
  console.error(error);
  const msg = (error && (error.message || error.error_description)) || "Something went wrong";
  toast(msg, true);
}

async function busy(btn, fn) {
  const label = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = "…"; }
  try { await fn(); } finally { if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = label; } }
}

// ───────────────────────── Tree ─────────────────────────
const BAUBLES = [
  [82, 82], [118, 82],
  [65, 124], [100, 128], [135, 124],
  [58, 160], [100, 166], [142, 160],
  [44, 192], [81, 196], [119, 196], [156, 192],
];

function treeSVG(done, size = 260) {
  const lit = (i) => i < done;
  const baubles = BAUBLES.map(([x, y], i) => {
    const fill = lit(i) ? (i % 2 ? "#e5b85c" : "#e04a52") : "#0b2018";
    const stroke = lit(i) ? "#fff4" : "#ffffff30";
    const txt = lit(i) ? "#0f2a1f" : "#ffffff55";
    return `<g ${lit(i) ? 'filter="url(#glow)"' : ""}>
      <circle class="bauble" cx="${x}" cy="${y}" r="10" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>
      <text x="${x}" y="${y + 4}" text-anchor="middle" font-family="Inter, sans-serif" font-size="10" font-weight="700" fill="${txt}">${i + 1}</text>
    </g>`;
  }).join("");
  const starFill = done >= 12 ? "#ffd98a" : "#ffffff22";
  return `<svg xmlns="http://www.w3.org/2000/svg" class="tree" viewBox="0 0 200 230" width="${size}" height="${Math.round(size * 1.15)}" role="img" aria-label="${done} of 12 baubles lit">
    <defs><filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
    <rect x="89" y="205" width="22" height="22" rx="3" fill="#6b4226"/>
    <polygon points="100,30 40,110 160,110" fill="#2f7a55"/>
    <polygon points="100,62 26,155 174,155" fill="#286b4a"/>
    <polygon points="100,100 14,210 186,210" fill="#215d40"/>
    ${baubles}
    <polygon points="100,6 106,22 123,22 109,32 114,48 100,38 86,48 91,32 77,22 94,22" fill="${starFill}" ${done >= 12 ? 'filter="url(#glow)"' : ""}/>
  </svg>`;
}

// ───────────────────────── Data ─────────────────────────
async function loadPlayer() {
  const uid = state.session.user.id;
  const { data: player, error } = await sb.from("players").select("*").eq("id", uid).maybeSingle();
  if (error) throw error;
  state.player = player;
  if (!player) return;

  const [att, logs, flock] = await Promise.all([
    sb.from("attempts").select("*").order("created_at", { ascending: false }).limit(1),
    sb.from("logs").select("*").order("run_date"),
    player.flock_id ? sb.from("flocks").select("*").eq("id", player.flock_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  if (att.error) throw att.error;
  if (logs.error) throw logs.error;
  state.attempt = att.data?.[0] || null;
  state.logs = logs.data || [];
  state.flock = flock.data || null;
}

function status() {
  const tz = state.player.timezone;
  const { date: today, hour } = localNow(tz);
  const yesterday = addDays(today, -1);
  const dayBefore = addDays(today, -2);
  const beforeNoon = hour < 12;
  const attemptLogs = state.attempt
    ? state.logs.filter((l) => l.attempt_id === state.attempt.id).sort((a, b) => a.day_number - b.day_number)
    : [];
  const last = attemptLogs[attemptLogs.length - 1];
  const loggedOn = (d) => state.logs.some((l) => l.run_date === d);
  const inSeason = (d) => d >= SEASON.first && d <= SEASON.last;
  const complete = last?.day_number === 12;
  const alive = !!last && !complete && (last.run_date >= yesterday || (last.run_date === dayBefore && beforeNoon));

  const todayDay = last && !complete && last.run_date === yesterday ? last.day_number + 1 : 1;
  const yDay = last && !complete && last.run_date === dayBefore ? last.day_number + 1 : 1;
  const loggedToday = loggedOn(today);

  const canLogToday = !complete && !loggedToday && inSeason(today) && (todayDay > 1 || today <= SEASON.lastStart);
  const canLogYesterday = !complete && beforeNoon && !loggedToday && !loggedOn(yesterday) && inSeason(yesterday)
    && (yDay > 1 || yesterday <= SEASON.lastStart);
  const mustLogYesterdayFirst = canLogYesterday && yDay > 1;

  const gifts = attemptLogs.reduce((s, l) => s + logGifts(l), 0);
  const bonus = attemptLogs.reduce((s, l) => s + (l.bonus || 0), 0);
  const quests = attemptLogs.filter((l) => l.side_quest).length;

  return {
    today, yesterday, beforeNoon, attemptLogs, last, complete, alive, todayDay, yDay, loggedToday,
    canLogToday, canLogYesterday, mustLogYesterdayFirst, gifts, quests, bonus,
    beforeSeason: today < SEASON.first, afterSeason: today > SEASON.last,
  };
}

// ───────────────────────── Views ─────────────────────────
function giftsList() {
  return `<ol class="gifts">${DAYS.map((d, i) => `
    <li><span class="n">${i + 1}</span><div><div class="g">${d.emoji} ${esc(d.gift)}</div><div class="q">${esc(d.quest)}</div></div></li>`).join("")}
  </ol>`;
}

function tiersHTML(selected, interactive) {
  return `<div class="tiers">${Object.entries(UNITS).map(([k, u]) => interactive ? `
    <label class="tier"><input type="radio" name="unit" value="${k}" ${k === selected ? "checked" : ""} required>
      <span class="em">${u.emoji}</span><strong>${u.name}</strong><small>Day N = ${u.per === 1 ? "" : u.per + " × "}N ${u.unit}${u.unit === "mile" ? "s" : ""}<br>${u.total}</small></label>` : `
    <div class="tier"><span class="em">${u.emoji}</span><strong>${u.name}</strong><small>Day N = ${u.per === 1 ? "" : u.per + " × "}N ${u.unit}${u.unit === "mile" ? "s" : ""}<br>${u.total}</small></div>`).join("")}
  </div>`;
}

async function statsHTML() {
  const { data } = await sb.rpc("runmas_stats");
  const s = data?.[0] || { players: 0, running_today: 0, finishers: 0 };
  return `<div class="stats">
    <div class="stat"><b>${s.players}</b><span>players signed up</span></div>
    <div class="stat"><b>${s.running_today}</b><span>out today</span></div>
    <div class="stat"><b>${s.finishers}</b><span>finished all 12</span></div>
  </div>`;
}

function renderSetupNeeded() {
  $app.innerHTML = `<section class="card"><h2>Almost there</h2><p>Add your Supabase URL and anon key to <code>config.js</code>, then reload.</p></section>`;
}

async function renderLanding() {
  $signOut.classList.add("hidden");
  const lastStartLeft = Math.max(0, Math.round((Date.parse(SEASON.lastStart) - Date.parse(localNow("Europe/London").date)) / 864e5));
  $app.innerHTML = `
    <section class="hero">
      <div class="kicker">December 2026 · a festive run or walk streak</div>
      <h1>The 12 Days<br>of <em>Runmas</em></h1>
      <p class="lede">Pick any 12 days in a row in December. Each day, run or walk the verse. Collect all 364 gifts from the song.</p>
      <a class="btn" href="#join">Join the fun 🎄</a>
      ${lastStartLeft > 0 ? `<p class="muted small" style="margin-top:12px">${lastStartLeft} days left to start your streak</p>` : ""}
    </section>
    <section id="stats"></section>
    <section class="card">
      <h2>How it works</h2>
      <ol class="steps">
        <li><div><b>Pick your pace.</b> Choose a tier below. Day N means N of your units.</div></li>
        <li><div><b>Start any day from 1 to 20 December.</b> Your 12 days must be back to back. Miss one and you start again.</div></li>
        <li><div><b>Log each day.</b> Day N earns that verse's gifts: 1, then 3, then 6… all the way to 364.</div></li>
        <li><div><b>Go further for bonus gifts.</b> Every extra unit beyond the day's target earns +1 🎁 (up to 12 a day). So Day 1 can be part of your usual 5k.</div></li>
        <li><div><b>Do the side quest</b> for each day's gift for another bonus 🎁, and team up in a flock with friends.</div></li>
      </ol>
    </section>
    <section><h2>Choose your tier</h2><p class="muted">Walking counts! Run, walk or mix the two. Partridge suits most walkers.</p>${tiersHTML(null, false)}</section>
    <section><h2>The twelve gifts</h2>${giftsList()}</section>
    <section class="card" id="join">${signInHTML()}</section>
    <section class="card"><h2>Leaderboard</h2><div id="lb"></div></section>`;
  bindSignIn();
  document.getElementById("stats").innerHTML = await statsHTML();
  renderLeaderboard(document.getElementById("lb"), false);
}

function signInHTML() {
  if (state.pendingEmail) {
    return `<h2>Check your inbox 📬</h2>
      <p>We've sent a sign-in link to <b>${esc(state.pendingEmail)}</b>. Tap it on this device, or enter the 6-digit code from the email.</p>
      <form id="codeForm">
        <label class="field">Code<input type="text" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label>
        <button class="btn block" type="submit">Sign in</button>
      </form>
      <p class="center small" style="margin-top:10px"><button class="link" id="restart" type="button">Use a different email</button></p>`;
  }
  return `<h2>Join in</h2>
    <p class="muted">No password needed. We'll email you a sign-in link.</p>
    <form id="emailForm">
      <label class="field">Email<input type="email" name="email" autocomplete="email" required placeholder="you@example.com"></label>
      <button class="btn block" type="submit">Send my link 🎁</button>
    </form>`;
}

function bindSignIn() {
  document.getElementById("emailForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = new FormData(e.target).get("email").trim();
    await busy(e.submitter, async () => {
      const { error } = await sb.auth.signInWithOtp({
        email, options: { emailRedirectTo: location.origin + location.pathname },
      });
      if (error) return fail(error);
      state.pendingEmail = email;
      document.getElementById("join").innerHTML = signInHTML();
      bindSignIn();
    });
  });
  document.getElementById("codeForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const token = new FormData(e.target).get("code").trim();
    await busy(e.submitter, async () => {
      const { error } = await sb.auth.verifyOtp({ email: state.pendingEmail, token, type: "email" });
      if (error) return fail(error);
      state.pendingEmail = null;
    });
  });
  document.getElementById("restart")?.addEventListener("click", () => {
    state.pendingEmail = null;
    document.getElementById("join").innerHTML = signInHTML();
    bindSignIn();
  });
}

function renderOnboarding() {
  $signOut.classList.remove("hidden");
  const p = state.player;
  const detected = Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/London";
  const zones = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [detected];
  const tz = p?.timezone || detected;
  if (!zones.includes(tz)) zones.unshift(tz);
  $app.innerHTML = `
    <section class="card">
      <h2>${p ? "Edit your profile" : "Welcome to Runmas 🎄"}</h2>
      <form id="profileForm">
        <label class="field">Display name
          <input type="text" name="name" minlength="2" maxlength="30" required value="${esc(p?.display_name || "")}" placeholder="e.g. Rudolph Runs">
          <span class="muted small">Shown on the public leaderboard.</span>
        </label>
        <div class="field"><b>Your tier</b>${tiersHTML(p?.unit || "dove", true)}</div>
        <label class="field">Timezone
          <select name="tz">${zones.map((z) => `<option ${z === tz ? "selected" : ""}>${esc(z)}</option>`).join("")}</select>
          <span class="muted small">Your days run midnight to midnight here.</span>
        </label>
        <button class="btn block" type="submit">${p ? "Save" : "Let's go"}</button>
        ${p ? `<button class="btn ghost block" type="button" id="cancel">Cancel</button>` : ""}
      </form>
      <p class="center small" style="margin-top:20px"><button class="link" type="button" id="deleteAccount">Delete my account</button></p>
    </section>`;
  document.getElementById("profileForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    await busy(e.submitter, async () => {
      const { error } = await sb.rpc("save_player", { p_display_name: f.get("name").trim(), p_unit: f.get("unit"), p_timezone: f.get("tz") });
      if (error) return fail(error);
      await refresh();
    });
  });
  document.getElementById("cancel")?.addEventListener("click", renderDashboard);
  document.getElementById("deleteAccount").addEventListener("click", async (e) => {
    if (!confirm("Delete your account? This permanently removes your email, profile and every day you've logged. It can't be undone.")) return;
    await busy(e.currentTarget, async () => {
      const { error } = await sb.rpc("delete_account");
      if (error) return fail(error);
      await sb.auth.signOut({ scope: "local" }); // the user no longer exists server-side
      toast("Your account has been deleted. 🎄");
    });
  });
}

function todayCardHTML(st) {
  const p = state.player;
  if (st.complete) {
    return `<div class="today"><div class="day">All 12 days done</div><div class="target">⭐ 364+</div>
      <p class="gift">You've collected every gift in the song. Merry Runmas!</p>
      <p><button class="btn gold" type="button" data-daycard="12">📸 Day 12 image for Strava</button></p></div>`;
  }
  if (st.beforeSeason) {
    return `<div class="today"><div class="day">Coming soon</div><div class="gift">Runmas starts on 1 December</div>
      <p class="muted">Your Day 1 will be ${targetText(p.unit, 1)}. Get the trainers ready.</p></div>`;
  }

  const focusY = st.mustLogYesterdayFirst || (st.canLogYesterday && (state.focusYesterday || !st.canLogToday));
  const canLog = focusY ? st.canLogYesterday : st.canLogToday;
  const n = focusY ? st.yDay : st.todayDay;

  if (!canLog) {
    if (st.loggedToday && st.alive) {
      const next = st.last.day_number + 1;
      return `<div class="today"><div class="day">Day ${st.last.day_number} done ✅</div>
        <div class="gift">${DAYS[st.last.day_number - 1].emoji} ${esc(DAYS[st.last.day_number - 1].gift)}</div>
        <p class="muted">+${logGifts(st.last)} gifts${st.last.bonus ? ` (incl. ${st.last.bonus} distance bonus)` : ""}</p>
        <p><button class="btn gold" type="button" data-daycard="${st.last.day_number}">📸 Image for your Strava activity</button></p>
        <p class="muted small">Save it to your photos, then add it to the activity in Strava.</p>
        <p class="muted">Tomorrow is Day ${next}: ${targetText(p.unit, next)}, and ${esc(DAYS[next - 1].gift.toLowerCase())}.</p></div>`;
    }
    const closed = st.today > SEASON.lastStart;
    return `<div class="today"><div class="day">${closed ? "Starting window closed" : "That's a wrap"}</div>
      <p class="muted">${closed ? "The last day to start a 12-day streak was 20 December. See you next year! 🎅" : "Nothing to log right now."}</p></div>`;
  }

  const d = DAYS[n - 1];
  const broken = !st.alive && st.last && !focusY && n === 1;
  return `<div class="today">
    ${broken ? `<div class="notice bad">💔 Your last streak ended on Day ${st.last.day_number}. Get out today to start again. You can start any day up to 20 December.</div>` : ""}
    ${st.mustLogYesterdayFirst ? `<div class="notice">⏰ You haven't logged yesterday. Log Day ${n} before midday or your streak resets.</div>` : ""}
    <div class="day">${focusY ? `Yesterday · ${prettyDate(st.yesterday)}` : `Today · ${prettyDate(st.today)}`} · Day ${n} of 12</div>
    <div class="target">${targetText(p.unit, n)}</div>
    <div class="gift">${d.emoji} ${esc(d.gift)}</div>
    <div class="quest"><b>Side quest:</b> ${esc(d.quest)}</div>
    <form id="logForm" data-day="${n}">
      <label class="field">${unitOf(p.unit).input} <span class="muted small">(optional: go further for bonus gifts)</span>
        <input type="number" name="amount" inputmode="decimal" step="any" min="${targetAmount(p.unit, n)}" max="1000" value="${targetAmount(p.unit, n)}">
        <span class="muted small" id="bonusHint">Hit ${targetText(p.unit, n)} for the verse. +1 🎁 for every extra ${unitOf(p.unit).per === 1 ? "" : unitOf(p.unit).per + " "}${unitOf(p.unit).unit}, up to 12.</span>
      </label>
      <label class="check"><input type="checkbox" name="quest"> I did the side quest (+1 🎁)</label>
      <label class="field">Link to your activity <span class="muted small">(optional: Strava, Garmin, anywhere)</span>
        <input type="url" name="link" placeholder="https://" inputmode="url"></label>
      <button class="btn block" type="submit">Done it! +${giftsFor(n)} gifts</button>
    </form>
    ${!st.mustLogYesterdayFirst && st.canLogYesterday && !focusY ? `<p class="small" style="margin-top:12px"><button class="link" id="toYesterday" type="button">Went out yesterday too? Log it as Day 1 instead</button></p>` : ""}
    ${focusY && !st.mustLogYesterdayFirst && st.canLogToday ? `<p class="small" style="margin-top:12px"><button class="link" id="toToday" type="button">Back to today</button></p>` : ""}
  </div>`;
}

async function renderDashboard() {
  $signOut.classList.remove("hidden");
  const st = status();
  const p = state.player;
  const done = st.complete ? 12 : st.alive ? st.attemptLogs.length : 0;
  const inv = getInvite();

  $app.innerHTML = `
    <section class="hero" style="padding-top:18px">
      <div class="kicker">${UNITS[p.unit].emoji} ${UNITS[p.unit].name} · ${esc(p.display_name)}</div>
    </section>
    <section class="card">${todayCardHTML(st)}</section>
    <section class="card center">
      <h2>Your tree</h2>
      ${treeSVG(done)}
      <div class="progress-meta">
        <div><b>${done}/12</b><span>days</span></div>
        <div><b>${st.alive || st.complete ? st.gifts : 0}</b><span>gifts</span></div>
        <div><b>${st.alive || st.complete ? st.quests : 0}</b><span>side quests</span></div>
        <div><b>${st.alive || st.complete ? st.bonus : 0}</b><span>bonus</span></div>
      </div>
      ${done > 0 ? `<ul class="daylist">${st.attemptLogs.map((l) => `
        <li><span>${DAYS[l.day_number - 1].emoji} <b>Day ${l.day_number}</b> <span class="muted small">${prettyDate(l.run_date)}${l.amount ? ` · ${fmtAmount(p.unit, l.amount)}` : ""}</span></span>
          <span class="right">+${logGifts(l)} <button class="link" type="button" data-daycard="${l.day_number}" aria-label="Image for day ${l.day_number}">📸</button></span></li>`).join("")}</ul>` : ""}
      ${done > 0 ? `<p style="margin-top:16px"><button class="btn gold" id="share" type="button">Share my tree 📸</button></p>` : ""}
    </section>
    <section class="card" id="flockCard">${flockHTML(inv)}</section>
    <section class="card"><h2>Leaderboard</h2>
      <div class="tabs" role="tablist">
        <button role="tab" data-tab="all" aria-selected="${state.lbTab === "all"}">Everyone</button>
        <button role="tab" data-tab="flock" aria-selected="${state.lbTab === "flock"}" ${state.flock ? "" : "disabled"}>My flock</button>
      </div>
      <div id="lb"></div>
    </section>
    <section id="stats"></section>
    <section><details><summary>The twelve gifts</summary><div style="margin-top:12px">${giftsList()}</div></details></section>
    <p class="center"><button class="link" id="editProfile" type="button">Edit profile</button></p>`;

  bindDashboard(st, done);
  renderLeaderboard(document.getElementById("lb"), true);
  statsHTML().then((h) => { const el = document.getElementById("stats"); if (el) el.innerHTML = h; });
}

function flockHTML(inv) {
  if (state.flock) {
    const link = `${location.origin}${location.pathname}?flock=${state.flock.invite_code}`;
    return `<h2>🐑 ${esc(state.flock.name)}</h2>
      <p class="muted">Invite friends with this code or link:</p>
      <p class="code">${esc(state.flock.invite_code)}</p>
      <div class="row"><button class="btn ghost" id="copyInvite" type="button" data-link="${esc(link)}">Copy invite link</button>
      <button class="btn ghost" id="leaveFlock" type="button">Leave flock</button></div>`;
  }
  return `<h2>Join a flock</h2>
    <p class="muted">Team up with friends and see how your flock stacks up.</p>
    <form id="joinForm" class="row">
      <input type="text" name="code" placeholder="Invite code" maxlength="6" value="${esc(inv || "")}" required style="flex:2 1 140px; text-transform:uppercase">
      <button class="btn" type="submit">Join</button>
    </form>
    <p class="muted small center" style="margin:14px 0 8px">or start your own</p>
    <form id="createForm" class="row">
      <input type="text" name="name" placeholder="Flock name" minlength="2" maxlength="40" required style="flex:2 1 140px">
      <button class="btn ghost" type="submit">Create</button>
    </form>`;
}

function bindDashboard(st, done) {
  document.getElementById("logForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const focusY = st.mustLogYesterdayFirst || (st.canLogYesterday && (state.focusYesterday || !st.canLogToday));
    await busy(e.submitter, async () => {
      const amount = f.get("amount") ? Number(f.get("amount")) : null;
      const { data, error } = await sb.rpc("log_day", {
        p_yesterday: focusY, p_side_quest: f.get("quest") === "on", p_link: f.get("link") || null, p_amount: amount,
      });
      if (error) return fail(error);
      state.focusYesterday = false;
      const n = data?.day_number;
      toast(n === 12 ? "🌟 All 12 days! Merry Runmas!" : `🎄 Day ${n} logged!${data?.bonus ? ` +${data.bonus} bonus` : ""}`);
      await refresh();
    });
  });
  const logForm = document.getElementById("logForm");
  if (logForm) {
    const n = Number(logForm.dataset.day);
    const amt = logForm.elements.amount;
    const btn = logForm.querySelector('button[type="submit"]');
    const update = () => {
      const unit = state.player.unit;
      const ok = !amt.value || Number(amt.value) >= targetAmount(unit, n);
      const b = bonusFor(unit, n, amt.value);
      const quest = logForm.elements.quest.checked ? 1 : 0;
      btn.textContent = ok ? `Done it! +${giftsFor(n) + b + quest} gifts` : `Day ${n} needs ${targetText(unit, n)}`;
      btn.disabled = !ok;
      document.getElementById("bonusHint").textContent = b > 0
        ? `🎁 +${b} distance bonus${b === 12 ? " (max)" : ""}`
        : `Hit ${targetText(unit, n)} for the verse. Go further for bonus gifts.`;
    };
    amt.addEventListener("input", update);
    logForm.elements.quest.addEventListener("change", update);
  }
  document.querySelectorAll("[data-daycard]").forEach((b) => b.addEventListener("click", (e) =>
    busy(e.currentTarget, () => dayCard(Number(e.currentTarget.dataset.daycard), st))));
  document.getElementById("toYesterday")?.addEventListener("click", () => { state.focusYesterday = true; renderDashboard(); });
  document.getElementById("toToday")?.addEventListener("click", () => { state.focusYesterday = false; renderDashboard(); });
  document.getElementById("share")?.addEventListener("click", (e) => busy(e.currentTarget, () => shareCard(st, done)));
  document.getElementById("editProfile")?.addEventListener("click", renderOnboarding);

  document.getElementById("joinForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    await busy(e.submitter, async () => {
      const { error } = await sb.rpc("join_flock", { p_code: new FormData(e.target).get("code") });
      if (error) return fail(error);
      clearInvite();
      toast("🐑 Welcome to the flock!");
      await refresh();
    });
  });
  document.getElementById("createForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    await busy(e.submitter, async () => {
      const { error } = await sb.rpc("create_flock", { p_name: new FormData(e.target).get("name").trim() });
      if (error) return fail(error);
      toast("🐑 Flock created. Invite your friends!");
      await refresh();
    });
  });
  document.getElementById("copyInvite")?.addEventListener("click", async (e) => {
    const link = e.currentTarget.dataset.link;
    if (navigator.share) {
      try { await navigator.share({ title: "Join my Runmas flock", text: "Join my flock for the 12 Days of Runmas 🎄", url: link }); return; } catch (err) { if (err.name === "AbortError") return; }
    }
    try { await navigator.clipboard.writeText(link); toast("Invite link copied"); } catch { prompt("Copy this link", link); }
  });
  document.getElementById("leaveFlock")?.addEventListener("click", async (e) => {
    if (!confirm("Leave this flock?")) return;
    await busy(e.currentTarget, async () => {
      const { error } = await sb.rpc("leave_flock");
      if (error) return fail(error);
      state.lbTab = "all";
      await refresh();
    });
  });
  document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => {
    state.lbTab = b.dataset.tab;
    document.querySelectorAll(".tabs button").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
    renderLeaderboard(document.getElementById("lb"), true);
  }));
}

async function renderLeaderboard(el, full) {
  if (!el) return;
  const flockId = state.lbTab === "flock" && state.flock ? state.flock.id : null;
  const { data, error } = await sb.rpc("leaderboard", { p_flock: flockId, p_limit: full ? 100 : 10 });
  if (error) { el.innerHTML = `<p class="muted">Couldn't load the leaderboard.</p>`; return; }
  if (!data?.length) { el.innerHTML = `<p class="muted">Nothing logged yet. Be the first! 🎄</p>`; return; }
  const label = (r) => r.status === "complete" ? "⭐ 12/12" : r.status === "active" ? `🔥 Day ${r.days}` : `💔 ${r.days}/12`;
  el.innerHTML = `<table class="lb"><thead><tr><th>#</th><th>Player</th><th>Streak</th><th class="num">Gifts</th></tr></thead><tbody>
    ${data.map((r, i) => `<tr class="${r.is_me ? "me" : ""}"><td>${i + 1}</td>
      <td>${esc(r.display_name)}${r.flock_name && !flockId ? `<span class="flock">🐑 ${esc(r.flock_name)}</span>` : ""}</td>
      <td>${label(r)}</td><td class="num">${r.gifts}</td></tr>`).join("")}
  </tbody></table>`;
}

// ───────────────────────── Share images ─────────────────────────
const W = 1080, H = 1350;

async function canvasBase() {
  await document.fonts?.ready;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(W / 2, 0, 100, W / 2, 300, 1100);
  g.addColorStop(0, "#2a5e46"); g.addColorStop(1, "#0f2a1f");
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#ffffff18";
  for (let i = 0; i < 90; i++) {
    ctx.beginPath();
    ctx.arc((i * 397) % W, (i * 211) % H, (i % 4) + 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  return { c, ctx };
}

function footer(ctx) {
  ctx.fillStyle = "#cfc6b4";
  ctx.font = "600 34px Inter, sans-serif";
  ctx.fillText(location.host || "12 Days of Runmas", W / 2, 1270);
}

async function deliver(c, filename, text) {
  const blob = await new Promise((r) => c.toBlob(r, "image/png"));
  const file = new File([blob], filename, { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], text }); return; } catch (err) { if (err.name === "AbortError") return; }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// One image per logged day, sized for a Strava activity photo (4:5).
async function dayCard(n, st) {
  const l = st.attemptLogs.find((x) => x.day_number === n);
  if (!l) return;
  const d = DAYS[n - 1];
  const unit = state.player.unit;
  const soFar = st.attemptLogs.filter((x) => x.day_number <= n).reduce((s, x) => s + logGifts(x), 0);
  const { c, ctx } = await canvasBase();

  ctx.fillStyle = "#e5b85c";
  ctx.font = "700 34px Inter, sans-serif";
  ctx.fillText("THE 12 DAYS OF RUNMAS", W / 2, 120);

  ctx.fillStyle = "#f6efe2";
  ctx.font = "800 190px Fraunces, Georgia, serif";
  ctx.fillText(`Day ${n}`, W / 2, 330);

  ctx.font = "190px 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif";
  ctx.fillText(d.emoji, W / 2, 560);

  ctx.fillStyle = "#f6efe2";
  let size = 72;
  do { ctx.font = `800 ${size}px Fraunces, Georgia, serif`; size -= 4; } while (ctx.measureText(d.gift).width > W - 120);
  ctx.fillText(d.gift, W / 2, 700);

  // 12 baubles in a row
  const gap = 76, r = 27, x0 = W / 2 - gap * 5.5, y = 800;
  for (let i = 0; i < 12; i++) {
    const lit = i < n, x = x0 + i * gap;
    ctx.save();
    if (lit) { ctx.shadowColor = "#ffd98a"; ctx.shadowBlur = 18; }
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = lit ? (i % 2 ? "#e5b85c" : "#e04a52") : "#0b2018"; ctx.fill();
    ctx.restore();
    ctx.lineWidth = 3; ctx.strokeStyle = lit ? "#ffffff55" : "#ffffff30"; ctx.stroke();
    ctx.fillStyle = lit ? "#0f2a1f" : "#ffffff55";
    ctx.font = "700 24px Inter, sans-serif";
    ctx.fillText(String(i + 1), x, y + 9);
  }

  const bits = [l.amount ? fmtAmount(unit, l.amount) : targetText(unit, n)];
  if (l.side_quest) bits.push("✅ side quest");
  if (l.bonus) bits.push(`+${l.bonus} distance bonus`);
  ctx.fillStyle = "#cfc6b4";
  ctx.font = "600 42px Inter, sans-serif";
  ctx.fillText(bits.join("  ·  "), W / 2, 930);

  ctx.fillStyle = "#e5b85c";
  ctx.font = "800 78px Fraunces, Georgia, serif";
  ctx.fillText(`+${logGifts(l)} gifts 🎁`, W / 2, 1060);
  ctx.fillStyle = "#f6efe2";
  ctx.font = "600 42px Inter, sans-serif";
  ctx.fillText(n === 12 ? `All 12 days done · ${soFar} gifts ⭐` : `${soFar} gifts so far`, W / 2, 1135);

  footer(ctx);
  await deliver(c, `runmas-day-${n}.png`, `Day ${n} of the 12 Days of Runmas ${d.emoji} ${location.origin}${location.pathname}`);
}

async function shareCard(st, done) {
  const { c, ctx } = await canvasBase();
  ctx.fillStyle = "#e5b85c";
  ctx.font = "700 34px Inter, sans-serif";
  ctx.fillText("THE 12 DAYS OF", W / 2, 120);
  ctx.fillStyle = "#f6efe2";
  ctx.font = "800 120px Fraunces, Georgia, serif";
  ctx.fillText("Runmas", W / 2, 240);

  const img = new Image();
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(treeSVG(done, 600));
  await img.decode();
  ctx.drawImage(img, (W - 600) / 2, 290, 600, 690);

  ctx.fillStyle = "#f6efe2";
  ctx.font = "800 84px Fraunces, Georgia, serif";
  ctx.fillText(done >= 12 ? "All 12 days ⭐" : `Day ${done} of 12`, W / 2, 1090);
  ctx.fillStyle = "#e5b85c";
  ctx.font = "700 46px Inter, sans-serif";
  ctx.fillText(`${st.gifts} gifts collected 🎁`, W / 2, 1165);
  footer(ctx);
  await deliver(c, "runmas-tree.png", `Day ${done} of the 12 Days of Runmas 🎄 ${location.origin}${location.pathname}`);
}

// ───────────────────────── Boot ─────────────────────────
async function refresh() {
  try {
    if (!state.session) return renderLanding();
    await loadPlayer();
    if (!state.player) return renderOnboarding();
    await renderDashboard();
  } catch (e) {
    fail(e);
  }
}

$signOut.addEventListener("click", async () => {
  await sb.auth.signOut();
});

if (!configured) {
  renderSetupNeeded();
} else {
  const { data } = await sb.auth.getSession();
  state.session = data.session;
  await refresh();
  sb.auth.onAuthStateChange((event, session) => {
    const changed = (session?.user?.id || null) !== (state.session?.user?.id || null);
    state.session = session;
    if (changed) setTimeout(refresh, 0);
  });
}
