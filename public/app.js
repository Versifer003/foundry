// ---------- tiny safe templating: every interpolation is escaped unless it came from html`` ----------
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);
const raw = (s) => ({ __html: s });
const val = (v) => (v == null || v === false ? '' : Array.isArray(v) ? v.map(val).join('') : v.__html != null ? v.__html : esc(v));
const html = (s, ...v) => raw(s.reduce((o, part, i) => o + part + (i < v.length ? val(v[i]) : ''), ''));
const $ = (sel, el = document) => el.querySelector(sel);
const set = (el, tpl) => { el.innerHTML = tpl.__html; };

let me = null;
let meta = { stages: [], kinds: [], skills: [] };
let timers = [];
let events = null; // live EventSource
let onLiveMessage = null; // set by the messages view
let reloadThread = null;

async function api(method, path, body) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && me) { me = null; render(); } // session expired mid-use
  if (!res.ok) throw new Error(data.error || 'Request failed.');
  return data;
}

function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = `show${err ? ' err' : ''}`;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { t.className = ''; }, 2800);
}

const ago = (ts) => {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 604800) return `${Math.floor(s / 86400)}d`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};
const initials = (n) => n.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
const avatar = (u, size = '') => (u.photo
  ? html`<img class="av ${size}" src="${u.photo}" alt="" loading="lazy">`
  : html`<span class="av ${size} av-${u.id % 8}" aria-hidden="true">${initials(u.name)}</span>`);
const brand = html`<span class="brand"><svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#1E3A8A"/><g transform="translate(-2 0)"><path d="M11.5 8h7a1.5 1.5 0 0 1 1.5 1.5v1.5a1.5 1.5 0 0 1-1.5 1.5h-4.5v2.5h3a1.5 1.5 0 0 1 1.5 1.5v1a1.5 1.5 0 0 1-1.5 1.5h-3v3.5a1.5 1.5 0 0 1-1.5 1.5h-1a1.5 1.5 0 0 1-1.5-1.5v-13A1.5 1.5 0 0 1 11.5 8z" fill="#fff"/><rect x="21.5" y="8" width="4.5" height="4.5" rx="1.5" fill="#F5A524"/></g></svg><span>Foundry</span></span>`;
const overlap = (a, b) => a.filter((s) => b.some((x) => x.toLowerCase() === s.toLowerCase()));
const skillChips = (skills, active = [], mode = '') => html`<div class="chips">${skills.map((s) =>
  html`<a class="chip ${overlap([s], active).length ? 'match' : ''}" href="#/discover?skill=${encodeURIComponent(s)}${mode ? `&mode=${mode}` : ''}">${s}</a>`)}</div>`;
const verifiedMark = html`<svg class="vf" viewBox="0 0 16 16" role="img" aria-label="Verified founder"><title>Verified founder: work email matches the company domain</title><circle cx="8" cy="8" r="8"/><path d="M4.8 8.3l2.1 2.1 4.3-4.6"/></svg>`;
const nameTag = (u) => html`<b>${u.name}</b>${u.verified ? verifiedMark : ''}`;
const rateLine = (u) => (u.response_rate == null ? '' : html`<span>Responds to ${u.response_rate}% of requests</span>`);
const skillGroups = (u, extraOffer = [], extraNeed = []) => html`
  <div><p class="label">Can help with</p>${skillChips(u.skills, [...overlap(u.skills, me.needs), ...extraOffer])}</div>
  <div><p class="label">Looking for</p>${u.needs.length ? skillChips(u.needs, [...overlap(u.needs, me.skills), ...extraNeed], 'needs') : html`<p class="small muted">Not specified</p>`}</div>`;
const isBuilder = (u) => u.member_type === 'builder';
const roleLine = (u) => [u.role, isBuilder(u) ? u.availability : u.startup].filter(Boolean).join(' · ');
const stageTag = (u) => html`<span class="stage">${isBuilder(u) ? 'Builder' : u.stage}</span>`;
const teamTag = (u) => (u.team_goal ? html`<span class="team-tag">${u.team_goal}</span>` : '');
const tractionList = (t) => (t ? [t.revenue, t.team_size, t.raised].filter(Boolean) : []);
const tractionLine = (t) => (tractionList(t).length ? html`<span class="traction">${tractionList(t).join(' · ')}</span>` : '');
const focusLine = (u) => (u.focus ? html`<p class="focus"><span>Focused on</span> ${u.focus} <span class="muted">· ${ago(u.focus_at)}</span></p>` : '');
const companyLink = (u) => (u.company_id ? html`<a href="#/company/${u.company_id}"><b>${u.startup}</b></a>` : html`<b>${u.startup}</b>`);

// Square-crop and re-encode in the browser: keeps uploads small and strips EXIF data such as GPS location.
async function uploadPhoto(file) {
  if (!file.type.startsWith('image/')) throw new Error('Choose an image file.');
  const img = await createImageBitmap(file);
  const side = Math.min(img.width, img.height);
  const canvas = Object.assign(document.createElement('canvas'), { width: 400, height: 400 });
  canvas.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 400, 400);
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.88));
  const res = await fetch('/api/me/photo', { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Upload failed.');
  return data;
}
// What's missing from a strong profile, as [missing, advice, link]; shown on the feed until done.
const profileChecks = (u) => [
  [!u.photo, 'Add a profile photo', '#/settings'],
  [u.bio.length < 150, 'Expand your background: traction, team, what you need', '#/settings'],
  [u.skills.length < 3, 'List at least 3 skills you can help with', '#/settings'],
  [!u.focus, "Say what you're focused on this week", null],
  [!isBuilder(u) && !u.website, 'Add your company website (it can earn the Verified badge)', '#/settings'],
];
const bioHint = (n) => (n < 40 ? `${n} of 40 characters minimum`
  : n < 150 ? `${n} characters. Profiles past 150 read as serious: add traction, team, or what you need.` : `${n} characters. Good detail.`);
// Popular skills as one-click chips, so new members use the same names others match on.
const skillPicker = (target, pool) => (pool?.length ? html`<div class="chips pick" aria-label="Common skills">${pool.slice(0, 12).map((s) =>
  html`<button type="button" class="chip" data-act="add-skill" data-target="${target}" data-skill="${s.skill}">+ ${s.skill}</button>`)}</div>` : '');
const suggestionRow = (u) => html`<div class="person-row">
  <a href="#/u/${u.id}">${avatar(u)}</a>
  <div class="grow">
    <a href="#/u/${u.id}">${nameTag(u)}</a>
    <p class="meta-line truncate">${roleLine(u)}</p>
    ${u.helps_me.length ? html`<p class="reason"><span>Can help you with</span> ${u.helps_me.join(', ')}</p>` : ''}
    ${u.i_help.length ? html`<p class="reason"><span>Needs your</span> ${u.i_help.join(', ')}</p>` : ''}
    ${u.team_fit ? html`<p class="reason"><span>Team:</span> ${u.team_goal}</p>` : ''}
    ${u.helps_me.length || u.i_help.length || u.team_fit ? '' : html`<p class="reason">${u.shared} shared skill${u.shared > 1 ? 's' : ''}</p>`}
    <div style="margin-top:8px">${relationButton({ ...u, relation: { status: 'none' } })}</div>
  </div></div>`;
const ROLES = {
  founder: ['Founder', 'Co-founder', 'CEO', 'CTO', 'COO', 'CPO'],
  builder: ['Engineer', 'Designer', 'Product', 'Operator', 'Sales / GTM', 'Domain expert', 'Aspiring founder'],
};

// ---------- router ----------
function parseHash() {
  const [p, qs] = location.hash.replace(/^#\/?/, '').split('?');
  const [name, arg] = p.split('/');
  return { name: name || 'feed', arg, params: new URLSearchParams(qs) };
}

let leaveLanding = null; // removes the landing page's listeners when navigating away
async function render() {
  leaveLanding?.();
  leaveLanding = null;
  timers.forEach(clearInterval);
  timers = [];
  onLiveMessage = null;
  reloadThread = null;
  const r = parseHash();
  if (r.name === 'reset') return renderReset(r.arg);
  if (!me) {
    if (r.name === 'join') return renderJoin();
    if (r.name === 'check-email') return renderCheckEmail();
    if (r.name === 'forgot') return renderForgot();
    // The bare address shows the landing page; any other signed-out link (e.g. an old #/messages bookmark) asks to sign in.
    if (!location.hash.replace(/^#\/?/, '')) {
      const { renderLanding } = await import('./landing.js');
      leaveLanding = renderLanding($('#app'));
      return;
    }
    return renderLogin(r.params);
  }
  if (['login', 'join', 'forgot', 'check-email'].includes(r.name)) { location.hash = '#/feed'; return; }
  shell(r.name);
  connectEvents();
  const view = views[r.name] || views.feed;
  try { await view(r); } catch (e) { toast(e.message, true); }
  window.scrollTo(0, 0);
  timers.push(setInterval(refreshMe, 20000));
}

function connectEvents() {
  if (events) return;
  events = new EventSource('/api/events'); // reconnects on its own if the connection drops
  events.addEventListener('notify', () => { refreshMe(); if (parseHash().name === 'activity') render(); });
  events.addEventListener('message', (e) => { refreshMe(); onLiveMessage?.(JSON.parse(e.data).from); });
}

async function refreshMe() {
  try { me = await api('GET', '/me'); updateBadges(); } catch { /* handled in api */ }
}

function shell(active) {
  const link = (name, label, count) =>
    html`<a href="#/${name}" class="${active === name ? 'on' : ''}">${label}${count ? html`<span class="badge" data-badge="${name}">${count}</span>` : html`<span data-badge="${name}"></span>`}</a>`;
  set($('#app'), html`
    <header class="topbar"><div class="topbar-in">
      <a href="#/feed" aria-label="Foundry home">${brand}</a>
      <nav class="nav" aria-label="Main">
        ${link('feed', 'Feed')}${link('discover', 'Discover')}${link('network', 'Network', me.pending)}${link('messages', 'Messages', me.unread)}
        ${me.is_admin ? link('admin', 'Reports', me.open_reports) : ''}
      </nav>
      <a class="bell ${active === 'activity' ? 'on' : ''}" href="#/activity" aria-label="Activity">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>
        <span data-badge="activity" class="${me.notifications ? 'badge' : ''}">${me.notifications || ''}</span>
      </a>
      <a class="me-link" href="#/u/${me.id}">${avatar(me, 'xs')}<span>${me.name.split(' ')[0]}</span></a>
    </div></header>
    ${me.email_verified || active === 'welcome' ? '' : html`<div class="banner"><div class="banner-in">
      <p><b>Verify your email</b> to send connection requests. We sent a 6-digit code to ${me.email}.</p>
      <form data-form="verify" class="row">
        <label class="sr" for="vcode">Verification code</label>
        <input id="vcode" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="6-digit code" required>
        <button class="btn sm primary" type="submit">Verify</button>
        <button class="btn sm ghost" type="button" data-act="resend">Resend</button>
      </form>
    </div></div>`}
    ${isBuilder(me) && !me.availability ? html`<div class="banner"><div class="banner-in">
      <p><b>You're no longer on a company.</b> Update your profile so people know what you're doing next.</p>
      <a class="btn sm primary" href="#/settings">Update profile</a>
    </div></div>` : ''}
    <main id="view"></main>`);
}

function updateBadges() {
  for (const [name, n] of [['network', me.pending], ['messages', me.unread], ['activity', me.notifications], ['admin', me.open_reports]]) {
    const el = $(`[data-badge="${name}"]`);
    if (el) { el.className = n ? 'badge' : ''; el.textContent = n || ''; }
  }
}

// ---------- auth ----------
function authLayout(content) {
  set($('#app'), html`<div class="auth">
    <section class="auth-side">
      <div>
        <a href="#/" aria-label="Foundry home">${brand}</a>
        <h1>Where startups and founding teams form.</h1>
        <p class="lede">No influencers, no growth hacks. Founders and future co-founders connecting on real skills, sharing real progress, and talking directly.</p>
        <div class="principles">
          <div><i>01</i><p><b>Connect on skills</b><span>Find the person who has solved your exact problem before.</span></p></div>
          <div><i>02</i><p><b>Find your founding team</b><span>Builders looking for a team meet founders who are recruiting.</span></p></div>
          <div><i>03</i><p><b>Mutual consent</b><span>Messaging opens only after a connection request is accepted.</span></p></div>
        </div>
      </div>
      <p class="small" style="color:#6d727d">© ${new Date().getFullYear()} Foundry</p>
    </section>
    <section class="auth-main"><div class="auth-card">${content}</div></section>
  </div>`);
}

const PROVIDER = {
  github: ['GitHub', html`<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>`],
};
// Shown only for providers the server has keys for (see README, "Sign in with GitHub").
const oauthButtons = (verb) => (meta.oauth?.length ? html`<div class="oauth">
    ${meta.oauth.map((p) => html`<a class="btn block oauth-btn" href="/api/auth/${p}">${PROVIDER[p][1]}<span>${verb} ${PROVIDER[p][0]}</span></a>`)}
  </div><p class="or"><span>or use email</span></p>` : '');
const OAUTH_ERRORS = {
  denied: 'Sign-in was cancelled.',
  state: 'That sign-in attempt expired. Please try again.',
  failed: "We couldn't complete sign-in with that provider. Please try again.",
  unverified: 'That account has no verified email address. Verify one with the provider, or use email instead.',
  suspended: 'This account has been suspended. Contact support if you think this is a mistake.',
};

function renderLogin(params = new URLSearchParams()) {
  authLayout(html`
    <h2>Sign in</h2>
    <p class="muted">Welcome back. Pick up where you left off.</p>
    ${OAUTH_ERRORS[params.get('oauth')] ? html`<p class="form-error" role="alert" style="margin-top:16px">${OAUTH_ERRORS[params.get('oauth')]}</p>` : ''}
    <div style="margin-top:24px">${oauthButtons('Continue with')}</div>
    <form data-form="login">
      <label class="field">Work email<input name="email" type="email" autocomplete="email" required autofocus></label>
      <label class="field"><span class="row between">Password <a class="small" href="#/forgot">Forgot password?</a></span>
        <input name="password" type="password" autocomplete="current-password" required></label>
      <p class="form-error" data-error></p>
      <button class="btn primary block" type="submit">Sign in</button>
    </form>
    <p class="auth-switch">New to Foundry? <a href="#/join">Create your profile</a></p>`);
}

// Sign-up waits here, signed out, until the emailed code proves the address.
async function renderCheckEmail() {
  const { email } = await api('GET', '/signup/pending');
  if (!email) { location.hash = '#/join'; return; }
  authLayout(html`
    <h2>Check your email</h2>
    <p class="muted">We sent a 6-digit code to <b>${email}</b>. Enter it to create your account. It expires in 15 minutes.</p>
    <form data-form="signup-verify">
      <label class="field">Verification code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="6-digit code" required autofocus></label>
      <p class="form-error" data-error></p>
      <button class="btn primary block" type="submit">Create my account</button>
    </form>
    <p class="small muted" style="margin-top:12px">No email? Check spam, or <button class="linklike" type="button" data-act="resend">send a new code</button>.
      If you already have an account, <a href="#/login">sign in</a> instead.</p>
    <p class="auth-switch"><a href="#/join">Use a different email</a></p>`);
}

function renderForgot() {
  authLayout(html`
    <h2>Reset your password</h2>
    <p class="muted">Enter the email you signed up with. We'll send a link to choose a new password.</p>
    <form data-form="forgot">
      <label class="field">Work email<input name="email" type="email" autocomplete="email" required autofocus></label>
      <p class="form-error" data-error></p>
      <button class="btn primary block" type="submit">Send reset link</button>
    </form>
    <p class="auth-switch"><a href="#/login">Back to sign in</a></p>`);
}

function renderReset(token) {
  authLayout(html`
    <h2>Choose a new password</h2>
    <p class="muted">You'll be signed out on every other device.</p>
    <form data-form="reset">
      <input type="hidden" name="token" value="${token || ''}">
      <label class="field">New password <small>At least 8 characters</small>
        <input name="password" type="password" minlength="8" autocomplete="new-password" required autofocus></label>
      <p class="form-error" data-error></p>
      <button class="btn primary block" type="submit">Save password and sign in</button>
    </form>
    <p class="auth-switch"><a href="#/forgot">Request a new link</a></p>`);
}

function profileFields(u = {}) {
  const type = u.member_type || 'founder';
  const roleSelect = (t) => html`<select name="role" required>
    ${ROLES[t].map((r) => html`<option ${u.role === r ? 'selected' : ''}>${r}</option>`)}</select>`;
  return html`<div class="pf" data-type="${type}">
    <fieldset data-step="2"><legend>You are</legend>
      <div class="type-pick">
        <label class="type-card"><input type="radio" name="member_type" value="founder" data-change="member-type" ${type === 'founder' ? 'checked' : ''}>
          <b>Building a startup</b><span>You run a company, at any stage.</span></label>
        <label class="type-card"><input type="radio" name="member_type" value="builder" data-change="member-type" ${type === 'builder' ? 'checked' : ''}>
          <b>Looking for a team</b><span>You want to start a company or join a founding team.</span></label>
      </div>
    </fieldset>
    <fieldset data-step="2"><legend>About you</legend>
      <label class="field">Full name<input name="name" value="${u.name || ''}" maxlength="80" required></label>
      <label class="field">Headline <small>What you're building or want to build, in one line. Specific beats clever: “Soil analytics for smallholder farms” says more than “Changing agriculture”.</small>
        <input name="headline" value="${u.headline || ''}" maxlength="140" required placeholder="Infrastructure for clinical trial data pipelines"></label>
    </fieldset>
    <fieldset data-step="3" class="only-founder" ${type === 'founder' ? '' : 'disabled'}><legend>Company</legend>
      <div class="grid-2">
        <label class="field">Startup name<input name="startup" value="${u.startup || ''}" maxlength="80" required></label>
        <label class="field">Your role${roleSelect('founder')}</label>
      </div>
      <div class="grid-2">
        <label class="field">Stage<select name="stage" required>
          <option value="" disabled ${u.stage ? '' : 'selected'}>Select stage</option>
          ${meta.stages.map((s) => html`<option ${u.stage === s ? 'selected' : ''}>${s}</option>`)}
        </select></label>
        <label class="field">Team <small>Shown on your profile</small><select name="team_goal">
          <option value="">Not recruiting right now</option>
          ${meta.teamGoals.founder.map((g) => html`<option ${u.team_goal === g ? 'selected' : ''}>${g}</option>`)}
        </select></label>
      </div>
      <div class="field" role="group" aria-labelledby="traction-label">
        <span id="traction-label">Traction <small>Optional. Ranges only, never exact numbers. Shared with your co-founders.</small></span>
        <div class="grid-3">
          ${Object.entries({ revenue: 'Revenue', team_size: 'Team size', raised: 'Raised' }).map(([k, label]) => html`
            <label class="sr" for="t-${k}">${label}</label>
            <select id="t-${k}" name="${k}"><option value="">${label}: not shared</option>
              ${meta.traction[k].map((o) => html`<option ${u.traction?.[k] === o ? 'selected' : ''}>${o}</option>`)}</select>`)}
        </div>
      </div>
      <label class="field">Website <small>Optional. Same domain as your email earns the Verified badge.</small>
        <input name="website" type="url" value="${u.website || ''}" placeholder="https://"></label>
    </fieldset>
    <fieldset data-step="3" class="only-builder" ${type === 'builder' ? '' : 'disabled'}><legend>Your team search</legend>
      <div class="grid-2">
        <label class="field">What you bring${roleSelect('builder')}</label>
        <label class="field">Looking to<select name="team_goal" required>
          <option value="" disabled ${u.team_goal ? '' : 'selected'}>Choose one</option>
          ${meta.teamGoals.builder.map((g) => html`<option ${u.team_goal === g ? 'selected' : ''}>${g}</option>`)}
        </select></label>
      </div>
      <label class="field">Availability <small>Be honest. It's what makes this network work.</small><select name="availability" required>
        <option value="" disabled ${u.availability ? '' : 'selected'}>Choose one</option>
        ${meta.availability.map((a) => html`<option ${u.availability === a ? 'selected' : ''}>${a}</option>`)}
      </select></label>
      <label class="field">Portfolio, GitHub or LinkedIn <small>Optional</small>
        <input name="website" type="url" value="${u.website || ''}" placeholder="https://"></label>
    </fieldset>
    <fieldset data-step="4"><legend>Your story</legend>
      <label class="field">Background <small>Founders: traction, team, what you need. Builders: what you've done and what you want to build. Numbers help: customers, revenue, years, units shipped.</small>
        <textarea name="bio" maxlength="800" minlength="40" required data-count
          placeholder="Former data platform lead at a top-5 pharma. We cut trial data reconciliation from weeks to hours. 14 paying customers, team of 6. Looking for an ML lead.">${u.bio || ''}</textarea>
        <small data-counter>${bioHint((u.bio || '').length)}</small></label>
    </fieldset>
    <fieldset data-step="4"><legend>Skills</legend>
      <div class="field"><label for="pf-skills">Can help with <small>Expertise you've proven. Up to 12, comma separated. Common names match best.</small></label>
        <input id="pf-skills" name="skills" value="${(u.skills || []).join(', ')}" required placeholder="Enterprise sales, Fundraising, Distributed systems">
        ${skillPicker('skills', meta.skills)}</div>
      <div class="field"><label for="pf-needs">Looking for <small>Expertise you need right now. Up to 8. We match you with people who have it.</small></label>
        <input id="pf-needs" name="needs" value="${(u.needs || []).join(', ')}" required placeholder="Hardware manufacturing, Series A fundraising">
        ${skillPicker('needs', meta.needs)}</div>
    </fieldset>
  </div>`;
}

async function renderJoin() {
  // Back from GitHub without an account: the provider covers step 1 (email, verified, no password).
  const pending = meta.oauth?.length ? await api('GET', '/auth/pending').catch(() => ({})) : {};
  const via = pending.email && PROVIDER[pending.provider][0];
  authLayout(html`
    <h2>Create your profile</h2>
    <p class="muted">For founders and for people ready to start or join a startup. Specific profiles get accepted more often.</p>
    ${via ? html`<p class="note" style="margin-top:18px">Signing up with ${via} as <b>${pending.email}</b>. Your email is already verified.
      <button class="linklike" type="button" data-act="cancel-oauth">Use a different email</button></p>` : ''}
    <ol class="steps" aria-label="Sign-up progress">
      ${[via || 'Account', 'About you', 'Company', 'Story and skills'].map((l, i) => html`<li data-step-label="${i + 1}"><span>${l}</span></li>`)}
    </ol>
    <form data-form="join" class="wizard" data-at="1" data-first="${via ? 2 : 1}" novalidate>
      <fieldset data-step="1" ${via ? 'disabled' : ''}><legend>Account</legend>
        ${oauthButtons('Sign up with')}
        <label class="field">Work email<input name="email" type="email" autocomplete="email" required></label>
        <label class="field">Password <small>At least 8 characters</small><input name="password" type="password" minlength="8" autocomplete="new-password" required></label>
      </fieldset>
      ${profileFields({ name: pending.name })}
      <p class="form-error" data-error></p>
      <div class="row between">
        <button class="btn" type="button" data-act="step" data-dir="-1">Back</button>
        <span class="grow"></span>
        <button class="btn primary" type="submit" data-next>Continue</button>
      </div>
    </form>
    <p class="auth-switch">Already a member? <a href="#/login">Sign in</a></p>`);
  showStep($('[data-form="join"]'), via ? 2 : 1);
}

const STEPS = 4;
function showStep(form, n) {
  form.dataset.at = n;
  form.querySelectorAll('[data-step]').forEach((el) => { el.hidden = Number(el.dataset.step) !== n; });
  document.querySelectorAll('[data-step-label]').forEach((li) => {
    const i = Number(li.dataset.stepLabel);
    li.className = i === n ? 'on' : i < n ? 'done' : '';
    li.toggleAttribute('aria-current', i === n);
  });
  const builder = form.querySelector('[name=member_type]:checked')?.value === 'builder';
  $('[data-step-label="3"] span').textContent = builder ? 'Team search' : 'Company';
  $('[data-act=step][data-dir="-1"]', form).hidden = n === Number(form.dataset.first);
  $('[data-next]', form).textContent = n === STEPS ? 'Create profile' : 'Continue';
  form.querySelector('[data-error]').textContent = '';
  if (n > 1) form.querySelector(`[data-step="${n}"]:not([disabled]) input:not([type=radio]), [data-step="${n}"]:not([disabled]) select`)?.focus();
}
// The form is novalidate so Enter moves through steps; each step is checked before leaving it.
const stepValid = (form) => {
  const bad = [...form.querySelectorAll(`[data-step="${form.dataset.at}"] :is(input, select, textarea)`)]
    .find((el) => !el.closest('fieldset:disabled') && !el.checkValidity());
  return bad ? (bad.reportValidity(), false) : true;
};

// ---------- shared pieces ----------
function relationButton(u) {
  const r = u.relation || { status: 'none' };
  if (r.status === 'self') return html`<a class="btn sm" href="#/settings">Edit profile</a>`;
  if (r.status === 'blocked') return html`<button class="btn sm" data-act="unblock" data-user="${u.id}">Unblock</button>`;
  if (r.status === 'connected') return html`<a class="btn sm primary" href="#/messages/${u.id}">Message</a>`;
  if (r.status === 'outgoing') return html`<button class="btn sm" data-act="withdraw" data-id="${r.id}" title="Withdraw request">Pending</button>`;
  if (r.status === 'incoming') return html`<button class="btn sm primary" data-act="accept" data-id="${r.id}">Accept request</button>`;
  return html`<button class="btn sm primary" data-act="connect" data-user="${u.id}" data-name="${u.name}">Connect</button>`;
}

function helpAction(p) {
  const a = p.author;
  if (!['Ask', 'Team'].includes(p.kind) || !a.relation || a.relation.status === 'self') return '';
  if (a.relation.status === 'connected') return html`<a class="btn sm" href="#/messages/${a.id}">Message ${a.name.split(' ')[0]}</a>`;
  if (a.relation.status === 'outgoing') return html`<span class="meta-line">Request sent</span>`;
  if (a.relation.status === 'incoming') return html`<a class="btn sm" href="#/network">Respond to their request</a>`;
  return html`<button class="btn sm primary" data-act="connect" data-user="${a.id}" data-name="${a.name}" data-ask="${p.id}" data-kind="${p.kind}" data-snippet="${p.body.slice(0, 140)}">${p.kind === 'Team' ? "I'm interested" : 'I can help'}</button>`;
}

function postCard(p, open = false) {
  const a = p.author;
  return html`<article class="post">
    <div class="row" style="align-items:flex-start">
      <a href="#/u/${a.id}">${avatar(a)}</a>
      <div class="grow">
        <div class="row between">
          <div class="who grow truncate"><a href="#/u/${a.id}">${nameTag(a)}</a> <span class="meta-line">· ${roleLine(a)}</span></div>
          <a class="meta-line" href="#/post/${p.id}" title="${new Date(p.created_at).toLocaleString()}">${ago(p.created_at)}</a>
        </div>
        <div class="row" style="gap:8px;margin-top:2px"><span class="kind kind-${p.kind}">${p.kind}</span>${stageTag(a)}</div>
        <p class="post-body">${p.body}</p>
        ${p.skills.length ? html`<div class="tags-line"><span class="label" style="margin:0">${p.kind === 'Team' ? 'Looking for' : 'Needs help with'}</span>${skillChips(p.skills, me.skills)}</div>` : ''}
        <div class="post-actions">
          <button class="btn ghost sm" data-act="replies" data-id="${p.id}" aria-expanded="${open}">${p.replies ? `${p.replies} repl${p.replies === 1 ? 'y' : 'ies'}` : 'Reply'}</button>
          ${helpAction(p)}
          ${a.id === me.id ? html`<button class="btn ghost sm danger" data-act="delete-post" data-id="${p.id}">Delete</button>` : ''}
        </div>
        <div class="replies" id="replies-${p.id}" hidden></div>
      </div>
    </div>
  </article>`;
}

const replyRow = (r) => html`<div class="reply-row">
  <a href="#/u/${r.author.id}">${avatar(r.author, 'xs')}</a>
  <div class="grow">
    <div class="truncate"><a href="#/u/${r.author.id}">${nameTag(r.author)}</a> <span class="meta-line">· ${r.author.startup} · ${ago(r.created_at)}</span></div>
    <p class="reply-body">${r.body}</p>
  </div>
</div>`;

async function loadReplies(postId) {
  const list = await api('GET', `/posts/${postId}/replies`);
  const box = $(`#replies-${postId}`);
  set(box, html`${list.map(replyRow)}
    <form class="reply-form" data-form="reply" data-post="${postId}">
      ${avatar(me, 'xs')}
      <label class="sr" for="reply-${postId}">Reply</label>
      <textarea id="reply-${postId}" name="body" rows="1" maxlength="1000" placeholder="Add something useful…" required></textarea>
      <button class="btn sm primary" type="submit">Reply</button>
    </form>`);
  box.hidden = false;
  const btn = $(`[data-act="replies"][data-id="${postId}"]`);
  if (btn) { btn.textContent = list.length ? `${list.length} repl${list.length === 1 ? 'y' : 'ies'}` : 'Reply'; btn.setAttribute('aria-expanded', 'true'); }
}

const emptyState = (title, body, action = '') => html`<div class="empty"><h3>${title}</h3><p>${body}</p>${action}</div>`;

// ---------- views ----------
const views = {
  async feed({ params }) {
    const scope = ['network', 'asks'].includes(params.get('scope')) ? params.get('scope') : 'all';
    const kind = params.get('kind') || '';
    const [posts, suggestions] = await Promise.all([
      api('GET', `/posts?scope=${scope}&kind=${encodeURIComponent(kind)}`),
      api('GET', '/suggestions'),
    ]);
    const href = (s, k) => `#/feed?scope=${s}${k ? `&kind=${k}` : ''}`;
    set($('#view'), html`<div class="layout-3">
      <aside class="left sticky">
        <div class="card card-pad stack">
          <div class="row">${avatar(me, 'md')}<div class="grow"><a href="#/u/${me.id}">${nameTag(me)}</a><p class="meta-line truncate">${roleLine(me)}</p></div></div>
          <p class="small" style="color:var(--ink-2)">${me.headline}</p>
          ${tractionLine(me.traction)}
          <form class="focus-form" data-form="focus">
            <label class="label" for="focus-in">Currently focused on</label>
            <div class="row" style="gap:6px"><input id="focus-in" name="focus" value="${me.focus}" maxlength="140" placeholder="What are you working on this week?">
            <button class="btn sm" type="submit">Save</button></div>
          </form>
          <div class="row wrap" style="gap:6px">${stageTag(me)}${teamTag(me)}</div>
          <div><p class="label">Can help with</p>${skillChips(me.skills)}</div>
          <div><p class="label">Looking for</p>${skillChips(me.needs, [], 'needs')}</div>
          <a class="btn sm" href="#/settings">Edit profile</a>
        </div>
        ${(() => {
          const checks = profileChecks(me);
          const gaps = checks.filter(([missing]) => missing);
          return gaps.length ? html`<div class="card card-pad stack">
            <div class="row between"><h3 style="font:600 13px var(--sans)">Strengthen your profile</h3><span class="meta-line">${checks.length - gaps.length} of ${checks.length}</span></div>
            <div class="meter" role="progressbar" aria-label="Profile strength" aria-valuemin="0" aria-valuemax="${checks.length}" aria-valuenow="${checks.length - gaps.length}">
              <span style="width:${Math.round(((checks.length - gaps.length) / checks.length) * 100)}%"></span></div>
            <ul class="gaps">${gaps.map(([, text, href]) => html`<li>${href ? html`<a href="${href}">${text}</a>` : text}</li>`)}</ul>
          </div>` : '';
        })()}
      </aside>
      <section class="stack">
        <form class="card card-pad composer" data-form="post">
          <label class="sr" for="post-body">Share an update</label>
          <textarea id="post-body" name="body" maxlength="2000" placeholder="Share progress, a lesson, a specific ask, or the team you're looking for…" required></textarea>
          <div class="ask-tags" hidden>
            <label class="field">Skills you're looking for <small>1–3, comma separated. People with these skills are notified.</small>
              <input name="skills" placeholder="Hardware, Manufacturing"></label>
          </div>
          <div class="composer-foot">
            <div class="seg" role="radiogroup" aria-label="Post type">
              ${meta.kinds.map((k, i) => html`<button type="button" role="radio" aria-checked="${i === 0}" class="${i === 0 ? 'on' : ''}" data-act="kind" data-kind="${k}">${k}</button>`)}
            </div>
            <input type="hidden" name="kind" value="${meta.kinds[0]}">
            <button class="btn primary" type="submit">Post</button>
          </div>
        </form>
        <div class="card">
          <div style="padding:0 18px">
            <nav class="tabs" style="margin:0">
              <a href="${href('all', kind)}" class="${scope === 'all' ? 'on' : ''}">All founders</a>
              <a href="${href('network', kind)}" class="${scope === 'network' ? 'on' : ''}">My network</a>
              <a href="${href('asks')}" class="${scope === 'asks' ? 'on' : ''}">For you</a>
            </nav>
          </div>
          <div class="chips" style="padding:12px 18px;border-bottom:1px solid var(--line)" ${scope === 'asks' ? 'hidden' : ''}>
            <a class="chip ${kind ? '' : 'on'}" href="${href(scope)}">Everything</a>
            ${meta.kinds.map((k) => html`<a class="chip ${kind === k ? 'on' : ''}" href="${href(scope, k)}">${k}</a>`)}
          </div>
          ${scope === 'asks' && posts.length ? html`<p class="meta-line" style="padding:12px 18px 0">Asks and team posts looking for skills you have.</p>` : ''}
          ${posts.length ? posts.map((p) => postCard(p)) : emptyState(...{
            all: ['No posts yet', 'Be the first to share an update.'],
            network: ['Your network is quiet', 'Connect with founders who share your skills to see their updates here.', html`<a class="btn" href="#/discover">Find founders</a>`],
            asks: ['Nothing matches your skills yet', "When someone asks for help or looks for a teammate with a skill you have, it shows up here and you're notified."],
          }[scope])}
        </div>
      </section>
      <aside class="right sticky">
        <div class="card">
          <div class="card-head"><h3>Matched to what you need</h3></div>
          ${suggestions.length ? suggestions.map(suggestionRow) : html`<p class="card-pad small muted">No new matches right now. Add more skills you're looking for to get better matches.</p>`}
        </div>
        <div class="card card-pad stack">
          <h3 style="font:600 13px var(--sans)">Skills on Foundry</h3>
          <div class="chips">${meta.skills.slice(0, 14).map((s) => html`<a class="chip" href="#/discover?skill=${encodeURIComponent(s.skill)}">${s.skill} <span class="n">${s.n}</span></a>`)}</div>
        </div>
      </aside>
    </div>`);
  },

  async welcome() {
    const suggestions = me.email_verified ? await api('GET', '/suggestions') : [];
    const sent = meta.weeklyLimit - me.requests_left > 0;
    const done = [me.email_verified, !!me.photo, sent];
    const step = (i, title, body, content) => html`<section class="card welcome-step ${done[i] ? 'done' : ''}">
      <div class="row" style="align-items:flex-start">
        <span class="step-dot" aria-hidden="true">${done[i] ? '✓' : i + 1}</span>
        <div class="grow stack">
          <div><h3>${title}${done[i] ? html` <span class="sr">(done)</span>` : ''}</h3><p class="small muted">${body}</p></div>
          ${content}
        </div>
      </div>
    </section>`;
    set($('#view'), html`<div class="stack" style="max-width:720px;margin:0 auto">
      <div class="page-head" style="margin:0"><div><h1>Welcome to Foundry, ${me.name.split(' ')[0]}</h1>
        <p>Three steps to your first useful conversation. ${done.filter(Boolean).length} of 3 done.</p></div></div>
      ${step(0, 'Verify your email', me.email_verified ? 'Done. You can send connection requests.' : `We sent a 6-digit code to ${me.email}. It expires in 15 minutes.`,
        me.email_verified ? '' : html`<form data-form="verify" class="row wrap">
          <label class="sr" for="wcode">Verification code</label>
          <input id="wcode" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="6-digit code" required style="max-width:160px">
          <button class="btn primary" type="submit">Verify</button>
          <button class="btn ghost" type="button" data-act="resend">Send a new code</button>
        </form>`)}
      ${step(1, 'Add a photo', me.photo ? 'Done. People can put a face to your name.' : "A clear photo of your face builds trust with people who don't know you yet.",
        html`<div class="row">${avatar(me, 'md')}<label class="btn sm">${me.photo ? 'Change photo' : 'Upload photo'}<input type="file" accept="image/jpeg,image/png,image/webp" data-change="photo" class="sr"></label></div>`)}
      ${step(2, 'Send your first connection request', sent ? "Done. You'll be notified when they accept, and then you can message each other."
        : 'These people match what you need or what you can offer. Add a short note saying why you want to connect.',
        !me.email_verified ? html`<p class="small muted">Verify your email first.</p>`
          : suggestions.length ? html`<div class="card flat">${suggestions.slice(0, 4).map(suggestionRow)}</div>`
          : html`<p class="small muted">No matches yet. <a href="#/discover">Search by skill in Discover</a>.</p>`)}
      <div class="row between wrap"><a class="meta-line" href="#/discover">Browse everyone in Discover</a>
        <a class="btn primary" href="#/feed">${done.every(Boolean) ? 'Go to your feed' : 'Skip for now, go to your feed'}</a></div>
    </div>`);
  },

  async discover({ params }) {
    const q = params.get('q') || '';
    const skill = params.get('skill') || '';
    const mode = params.get('mode') === 'needs' ? 'needs' : 'skills';
    const who = params.get('who') || '';
    const [users, m] = await Promise.all([
      api('GET', `/users?${new URLSearchParams({ q, skill, mode, who })}`),
      api('GET', '/meta'),
    ]);
    meta = m;
    const link = (o) => `#/discover?${new URLSearchParams(Object.entries({ q, skill, mode, who, ...o })
      .filter(([k, v]) => v && !(k === 'mode' && v === 'skills')))}`;
    const pool = mode === 'needs' ? meta.needs : meta.skills;
    const verb = mode === 'needs' ? 'looking for' : 'who can help with';
    set($('#view'), html`
      <div class="page-head"><div><h1>Discover people</h1><p>Find founders who've solved your problem, future co-founders, and early teammates.</p></div></div>
      <nav class="tabs" aria-label="Who">
        ${[['', 'Everyone'], ['founders', 'Founders'], ['builders', 'Looking for a team'], ['recruiting', 'Founders recruiting']].map(([id, label]) =>
          html`<a href="${link({ who: id })}" class="${who === id ? 'on' : ''}">${label}</a>`)}
      </nav>
      <form data-form="search" class="search" role="search">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <label class="sr" for="q">Search founders</label>
        <input id="q" name="q" value="${q}" placeholder="Try “enterprise sales”, “Go”, or a startup name" autocomplete="off">
        <input type="hidden" name="skill" value="${skill}">
        <input type="hidden" name="mode" value="${mode === 'needs' ? 'needs' : ''}">
        <input type="hidden" name="who" value="${who}">
      </form>
      <div class="row wrap" style="margin:16px 0 10px">
        <div class="seg" role="tablist" aria-label="Filter skills by">
          <a role="tab" aria-selected="${mode === 'skills'}" class="${mode === 'skills' ? 'on' : ''}" href="${link({ mode: 'skills', skill: '' })}">Can help with</a>
          <a role="tab" aria-selected="${mode === 'needs'}" class="${mode === 'needs' ? 'on' : ''}" href="${link({ mode: 'needs', skill: '' })}">Looking for</a>
        </div>
        <span class="meta-line">${mode === 'needs' ? 'Founders who need this skill: you might be able to help.' : 'Founders who have this skill.'}</span>
      </div>
      <div class="chips" style="margin-bottom:24px">
        <a class="chip ${skill ? '' : 'on'}" href="${link({ skill: '' })}">All</a>
        ${pool.map((s) => html`<a class="chip ${skill.toLowerCase() === s.skill.toLowerCase() ? 'on' : ''}" href="${link({ skill: s.skill })}">${s.skill} <span class="n">${s.n}</span></a>`)}
      </div>
      <p class="meta-line" style="margin-bottom:12px">${users.length} ${users.length === 1 ? 'person' : 'people'}${skill ? html` ${verb} <b>${skill}</b>` : ''}${q ? html` matching “${q}”` : ''} · <span class="chip match" style="height:20px;cursor:default">highlighted</span> skills match your profile</p>
      ${users.length ? html`<div class="founders">${users.map((u) => html`<article class="card founder">
        <div class="row">
          <a href="#/u/${u.id}">${avatar(u, 'md')}</a>
          <div class="grow"><a href="#/u/${u.id}">${nameTag(u)}</a><p class="meta-line truncate">${roleLine(u)}</p></div>
          ${stageTag(u)}
        </div>
        <p class="headline">${u.headline}</p>
        ${u.team_goal || tractionList(u.traction).length ? html`<div class="row wrap" style="gap:8px">${teamTag(u)}${tractionLine(u.traction)}</div>` : ''}
        ${focusLine(u)}
        ${skillGroups(u, mode === 'skills' && skill ? [skill] : [], mode === 'needs' && skill ? [skill] : [])}
        ${u.response_rate != null ? html`<p class="meta-line">${rateLine(u)}</p>` : ''}
        <div class="actions">${relationButton(u)}<a class="btn sm ghost" href="#/u/${u.id}">View profile</a></div>
      </article>`)}</div>` : html`<div class="card">${emptyState('No one matches', 'Try a broader skill or clear the filters.', html`<a class="btn" href="#/discover">Clear filters</a>`)}</div>`}`);
  },

  async network({ params }) {
    const tab = params.get('tab') || 'requests';
    const [c, invites] = await Promise.all([api('GET', '/connections'), api('GET', '/cofounder-invites')]);
    const tabs = [['requests', 'Requests', c.incoming.length + invites.length], ['sent', 'Sent', c.outgoing.length], ['connections', 'Connections', c.connected.length]];
    const inviteRows = invites.map((i) => html`<div class="person-row invite">
      <a href="#/u/${i.inviter.id}">${avatar(i.inviter, 'md')}</a>
      <div class="grow">
        <div class="row between wrap">
          <p><a href="#/u/${i.inviter.id}">${nameTag(i.inviter)}</a> invited you to join <a href="#/company/${i.company.id}"><b>${i.company.name}</b></a> as a co-founder</p>
          <div class="row"><button class="btn sm" data-act="decline-invite" data-id="${i.id}">Decline</button>
            <button class="btn sm primary" data-act="accept-invite" data-id="${i.id}" data-company="${i.company.name}" data-cid="${i.company.id}">Join as co-founder</button></div>
        </div>
        <p class="meta-line">${i.company.stage} · You'd share one company page and can both edit its details.</p>
      </div></div>`);
    const person = (it, actions) => html`<div class="person-row">
      <a href="#/u/${it.user.id}">${avatar(it.user, 'md')}</a>
      <div class="grow">
        <div class="row between wrap">
          <div><a href="#/u/${it.user.id}">${nameTag(it.user)}</a><p class="meta-line">${roleLine(it.user)} · ${stageTag(it.user)}</p></div>
          <div class="row">${actions}</div>
        </div>
        <p class="small" style="color:var(--ink-2);margin-top:6px">${it.user.headline}</p>
        ${it.ask ? html`<p class="ask-ref">Responding to the post <a href="#/post/${it.ask.id}">“${it.ask.snippet}${it.ask.snippet.length >= 160 ? '…' : ''}”</a></p>` : ''}
        ${it.note ? html`<p class="note">“${it.note}”</p>` : ''}
        <p class="meta-line" style="margin-top:8px">${ago(it.since)}</p>
      </div></div>`;
    const lists = {
      requests: [c.incoming, (it) => html`<button class="btn sm" data-act="decline" data-id="${it.id}">Decline</button><button class="btn sm primary" data-act="accept" data-id="${it.id}">Accept</button>`,
        emptyState('No pending requests', 'When a founder asks to connect, it will appear here.')],
      sent: [c.outgoing, (it) => html`<span class="meta-line">Pending</span><button class="btn sm" data-act="withdraw" data-id="${it.id}">Withdraw</button>`,
        emptyState('No sent requests', 'Find founders by skill and send a request with a short note.', html`<a class="btn" href="#/discover">Discover founders</a>`)],
      connections: [c.connected, (it) => html`<a class="btn sm primary" href="#/messages/${it.user.id}">Message</a>`,
        emptyState('No connections yet', 'Connections are mutual. Once accepted, you can message each other directly.', html`<a class="btn" href="#/discover">Discover founders</a>`)],
    };
    const [items, actions, empty] = lists[tab] || lists.requests;
    set($('#view'), html`
      <div class="page-head"><div><h1>Your network</h1><p>Every connection is mutual. Direct messages open once a request is accepted.</p></div>
        <p class="meta-line">${me.requests_left} of ${meta.weeklyLimit} requests left this week</p></div>
      <nav class="tabs">${tabs.map(([id, label, n]) => html`<a href="#/network?tab=${id}" class="${tab === id ? 'on' : ''}">${label} <span class="muted">${n}</span></a>`)}</nav>
      ${tab === 'requests' && invites.length ? html`<div class="card" style="margin-bottom:14px"><div class="card-head"><h3>Co-founder invites</h3></div>${inviteRows}</div>` : ''}
      <div class="card">${items.length ? items.map((it) => person(it, actions(it))) : empty}</div>`);
  },

  async messages({ arg }) {
    const threads = await api('GET', '/threads');
    const otherId = Number(arg) || 0;
    const threadList = (list) => html`${list.length ? list.map((t) => html`<a href="#/messages/${t.user.id}" class="thread ${t.user.id === otherId ? 'on' : ''} ${t.unread ? 'unread' : ''}">
          ${avatar(t.user)}
          <div class="grow">
            <div class="row between"><span class="truncate">${nameTag(t.user)}</span><span class="meta-line">${t.last_at ? ago(t.last_at) : ''}</span></div>
            <p class="preview truncate">${t.last_body ? html`${t.last_mine ? 'You: ' : ''}${t.last_body}` : `${t.user.startup} · say hello`}</p>
          </div>${t.unread ? html`<span class="dot" aria-label="unread"></span>` : ''}</a>`)
      : emptyState('No conversations', 'Messaging opens once a founder accepts your connection request.', html`<a class="btn" href="#/discover">Find founders</a>`)}`;
    set($('#view'), html`<div class="card inbox ${otherId ? 'has-thread' : ''}">
      <div class="threads" aria-label="Conversations">${threadList(threads)}</div>
      <section class="convo" id="convo">${otherId ? '' : html`<div class="empty" style="margin:auto"><h3>Select a conversation</h3><p>Choose a connection to start talking.</p></div>`}</section>
    </div>`);
    const refreshThreads = async () => set($('.threads'), threadList(await api('GET', '/threads')));
    onLiveMessage = () => refreshThreads().catch(() => {});
    if (!otherId) return;

    let count = -1;
    const load = async () => {
      const { user, messages } = await api('GET', `/messages/${otherId}`);
      if (messages.length === count) return;
      const first = count === -1;
      count = messages.length;
      if (first) {
        set($('#convo'), html`
          <div class="convo-head row">
            <a class="btn ghost sm back" href="#/messages" aria-label="Back to conversations">←</a>
            <a href="#/u/${user.id}">${avatar(user)}</a>
            <div class="grow"><a href="#/u/${user.id}"><b>${user.name}</b></a><p class="meta-line truncate">${roleLine(user)}</p></div>
          </div>
          <div class="msgs" id="msgs"></div>
          <form class="reply" data-form="message" data-to="${user.id}">
            <label class="sr" for="reply">Message</label>
            <textarea id="reply" name="body" rows="1" maxlength="4000" placeholder="Write a message…  (Enter to send, Shift+Enter for new line)" required></textarea>
            <button class="btn primary" type="submit">Send</button>
          </form>`);
        $('#reply').focus();
      }
      let prev = 0;
      set($('#msgs'), messages.length ? html`${messages.map((m) => {
        const stamp = m.created_at - prev > 30 * 60e3 ? html`<p class="msg-time">${new Date(m.created_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</p>` : '';
        prev = m.created_at;
        return html`${stamp}<div class="msg ${m.mine ? 'mine' : ''}">${m.body}</div>`;
      })}` : html`<div class="empty" style="margin:auto"><p>You're connected with ${user.name}. Start with context: what you're working on and what you'd like to learn.</p></div>`);
      $('#msgs').scrollTop = $('#msgs').scrollHeight;
      refreshMe();
    };
    await load();
    reloadThread = async () => { await load(); await refreshThreads(); };
    onLiveMessage = (from) => (from === otherId ? reloadThread() : refreshThreads()).catch(() => {});
  },

  async u({ arg }) {
    const u = await api('GET', `/users/${Number(arg)}`);
    const self = u.relation.status === 'self';
    const blocked = u.relation.status === 'blocked';
    const helpsMe = overlap(u.skills, me.needs);
    const iHelp = overlap(u.needs, me.skills);
    const shared = overlap(u.skills, me.skills);
    set($('#view'), html`<div class="layout-2">
      <section class="stack">
        <div class="card">
          <div class="profile-head">
            ${avatar(u, 'lg')}
            <div>
              <h1>${u.name}</h1>
              <p class="headline">${u.headline}</p>
              <div class="facts">
                ${isBuilder(u) ? html`<span>${roleLine(u)}</span>` : html`<span>${u.role} at ${companyLink(u)}</span>`}
                ${stageTag(u)}${teamTag(u)}${tractionLine(u.traction)}
                ${u.verified ? html`<span class="vf-text">${verifiedMark} Verified founder</span>` : ''}
                ${u.website ? html`<a href="${u.website}" target="_blank" rel="noopener noreferrer nofollow">${u.website.replace(/^https?:\/\//, '')}</a>` : ''}
                ${rateLine(u)}
                <span>Joined ${new Date(u.created_at).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</span>
              </div>
            </div>
            <div class="actions row">${relationButton(u)}
              ${u.cofounder === 'can_invite' ? html`<button class="btn sm" data-act="invite-cofounder" data-user="${u.id}" data-name="${u.name}">Invite as co-founder</button>`
                : u.cofounder === 'invited' ? html`<span class="meta-line">Co-founder invite sent</span>`
                : u.cofounder === 'same' ? html`<span class="team-tag">Your co-founder</span>` : ''}
            </div>
          </div>
          ${u.focus ? html`<div class="section"><h3>Currently focused on</h3><p class="bio">${u.focus} <span class="meta-line">· updated ${ago(u.focus_at)}</span></p></div>` : ''}
          ${blocked ? html`<div class="section"><p class="note" style="margin:0">You blocked ${u.name}. They can't find you, see your profile, or contact you.</p></div>` : ''}
          ${u.relation.status === 'incoming' && u.relation.note ? html`<div class="section"><h3>Their note to you</h3><p class="note" style="margin:0">“${u.relation.note}”</p></div>` : ''}
          <div class="section"><h3>Building</h3><p class="bio">${u.bio}</p></div>
          <div class="section"><h3>Can help with</h3>${skillChips(u.skills, self ? [] : helpsMe)}</div>
          <div class="section"><h3>Looking for</h3>${u.needs.length ? skillChips(u.needs, self ? [] : iHelp, 'needs') : html`<p class="small muted">Not specified</p>`}</div>
          ${self ? '' : html`<div class="section row" style="gap:4px">
            <button class="btn ghost sm" data-act="report" data-user="${u.id}" data-name="${u.name}">Report</button>
            ${blocked ? '' : html`<button class="btn ghost sm danger" data-act="block" data-user="${u.id}" data-name="${u.name}">Block</button>`}
          </div>`}
        </div>
        ${blocked ? '' : html`<div class="card">
          <div class="card-head"><h3>Posts</h3><span class="meta-line">${u.posts.length}</span></div>
          ${u.posts.length ? u.posts.map((p) => postCard(p)) : emptyState('No posts yet', `${u.name.split(' ')[0]} hasn't shared anything yet.`)}
        </div>`}
      </section>
      <aside class="sticky">
        ${u.company_id ? html`<div class="card">
          <div class="card-head"><h3>${u.startup}</h3><a class="meta-line" href="#/company/${u.company_id}">Company page →</a></div>
          ${[u, ...u.team].map((m) => html`<a class="person-row" href="#/u/${m.id}">${avatar(m)}<div class="grow"><b>${m.name}</b><p class="meta-line">${m.role}</p></div></a>`)}
        </div>` : ''}
        <div class="card card-pad stack">
          <h3 style="font:600 13px var(--sans)">${self ? 'Your public profile' : 'How you can help each other'}</h3>
          ${self ? html`<p class="small muted">This is how other founders see you. Specific "Looking for" skills get you better matches.</p>`
            : helpsMe.length || iHelp.length || shared.length ? html`
              ${helpsMe.length ? html`<div><p class="label">They can help you with</p>${skillChips(helpsMe, helpsMe)}</div>` : ''}
              ${iHelp.length ? html`<div><p class="label">You can help them with</p>${skillChips(iHelp, iHelp, 'needs')}</div>` : ''}
              ${shared.length ? html`<div><p class="label">Skills in common</p>${skillChips(shared)}</div>` : ''}`
            : html`<p class="small muted">No direct overlap yet. Different backgrounds often make the best connections.</p>`}
        </div>
      </aside>
    </div>`);
  },

  async company({ arg }) {
    const c = await api('GET', `/companies/${Number(arg)}`);
    const traction = tractionList(c);
    const mine = me.company_id === c.id;
    set($('#view'), html`<div class="stack" style="max-width:900px">
      <div class="card">
        <div class="profile-head" style="grid-template-columns:auto 1fr">
          <span class="av lg company-mark av-${c.id % 8}" aria-hidden="true">${c.name.slice(0, 1).toUpperCase()}</span>
          <div>
            <h1>${c.name}</h1>
            <div class="facts"><span class="stage">${c.stage}</span>
              <span>${c.members.length} founder${c.members.length === 1 ? '' : 's'} on Foundry</span>
              ${c.members.some((m) => m.team_goal) ? teamTag(c.members.find((m) => m.team_goal)) : ''}</div>
          </div>
        </div>
        ${traction.length ? html`<div class="section"><h3>Traction</h3><div class="stats">${traction.map((t) => html`<span>${t}</span>`)}</div></div>` : ''}
        <div class="section"><h3>Founding team</h3>
          <div class="founders">${c.members.map((m) => html`<div class="founder card">
            <div class="row"><a href="#/u/${m.id}">${avatar(m, 'md')}</a>
              <div class="grow"><a href="#/u/${m.id}">${nameTag(m)}</a><p class="meta-line">${m.role}</p></div></div>
            <p class="headline">${m.headline}</p>
            ${focusLine(m)}
            <div class="actions">${relationButton(m)}
              ${mine && m.id !== me.id ? html`<button class="btn sm ghost danger" data-act="remove-cofounder" data-company="${c.id}" data-user="${m.id}" data-name="${m.name}">Remove</button>` : ''}</div>
          </div>`)}</div>
        </div>
        ${mine ? html`<div class="section row between wrap"><p class="small muted">Any co-founder can edit company details and change the team.</p>
          <button class="btn sm ghost danger" data-act="leave-company">Leave ${c.name}</button></div>` : ''}
      </div>
      <div class="card">
        <div class="card-head"><h3>Posts from the team</h3><span class="meta-line">${c.posts.length}</span></div>
        ${c.posts.length ? c.posts.map((p) => postCard(p)) : emptyState('No posts yet', 'Updates from this team will show up here.')}
      </div>
    </div>`);
  },

  async post({ arg }) {
    const p = await api('GET', `/posts/${Number(arg)}`);
    set($('#view'), html`<div style="max-width:680px;margin:0 auto" class="stack">
      <a class="meta-line" href="#/feed">← Back to feed</a>
      <div class="card">${postCard(p, true)}</div>
    </div>`);
    await loadReplies(p.id);
  },

  async activity() {
    const items = await api('GET', '/notifications');
    const describe = (n) => ({
      connect_request: n.post_id ? 'responded to your post' : 'wants to connect with you',
      connect_accepted: 'accepted your connection request. You can message each other now.',
      reply: 'replied to your post',
      ask_match: 'needs help with a skill you have',
      team_match: 'is looking for a teammate with your skills',
      cofounder_invite: 'invited you to join their company as a co-founder',
      cofounder_joined: 'joined your company as a co-founder',
      cofounder_removed: 'removed you from their company',
    })[n.type];
    const target = (n) => (['connect_request', 'cofounder_invite'].includes(n.type) ? '#/network'
      : n.type === 'cofounder_joined' ? `#/company/${n.actor.company_id}`
      : n.type === 'cofounder_removed' ? '#/settings'
      : n.type === 'connect_accepted' ? `#/messages/${n.actor.id}` : n.post_id ? `#/post/${n.post_id}` : `#/u/${n.actor.id}`);
    set($('#view'), html`<div style="max-width:720px">
      <div class="page-head"><div><h1>Activity</h1><p>Requests, replies, and posts that match your skills.</p></div></div>
      <div class="card">${items.length ? items.map((n) => html`<a class="notif ${n.read ? '' : 'unread'}" href="${target(n)}">
        ${avatar(n.actor)}
        <div class="grow">
          <p>${nameTag(n.actor)} <span>${describe(n)}</span></p>
          ${n.snippet ? html`<p class="snippet truncate">“${n.snippet}”</p>` : ''}
          <p class="meta-line">${ago(n.created_at)}</p>
        </div>${n.read ? '' : html`<span class="dot" aria-label="unread"></span>`}
      </a>`) : emptyState('Nothing yet', "When founders connect, reply, or ask for help with your skills, you'll see it here.")}</div>
    </div>`);
    if (me.notifications) { await api('POST', '/notifications/read'); me.notifications = 0; updateBadges(); }
  },

  async settings() {
    const blocks = await api('GET', '/blocks');
    set($('#view'), html`<div style="max-width:640px" class="stack">
      <div class="page-head" style="margin:0"><div><h1>Settings</h1><p>A specific profile gets more accepted requests.</p></div></div>
      <div class="card card-pad row wrap" style="gap:16px">
        ${avatar(me, 'lg')}
        <div class="grow"><b>Profile photo</b><p class="small muted">A clear photo of your face builds trust. JPEG, PNG or WebP. We crop it square.</p></div>
        <div class="row">
          <label class="btn sm">${me.photo ? 'Change photo' : 'Upload photo'}<input type="file" accept="image/jpeg,image/png,image/webp" data-change="photo" class="sr"></label>
          ${me.photo ? html`<button class="btn sm ghost danger" data-act="remove-photo">Remove</button>` : ''}
        </div>
      </div>
      <div class="card card-pad row between wrap">
        <div><b>Verification</b><p class="small muted">${me.verified ? 'Verified founder: your work email matches your company website.'
          : me.email_verified ? 'Email verified. Add your company website on the same domain as your email to get the Verified badge.'
          : 'Verify your email using the code in the banner above.'}</p></div>
        ${me.verified ? html`<span class="vf-text">${verifiedMark} Verified</span>` : ''}
      </div>
      <div class="card card-pad">
        <label class="row" style="align-items:flex-start;cursor:pointer">
          <input type="checkbox" data-change="email-notify" ${me.email_notify ? 'checked' : ''} style="width:auto;margin-top:3px">
          <span><b>Email notifications</b><br><span class="small muted">Connection requests, accepted requests, replies, matching Asks and new messages. Only sent when you don't have Foundry open.</span></span>
        </label>
      </div>
      <form class="card card-pad stack" data-form="settings">
        ${profileFields(me)}
        <p class="form-error" data-error></p>
        <div class="row between"><button class="btn danger ghost" type="button" data-act="logout">Sign out</button><button class="btn primary" type="submit">Save changes</button></div>
      </form>
      <div class="card">
        <div class="card-head"><h3>Blocked founders</h3><span class="meta-line">${blocks.length}</span></div>
        ${blocks.length ? blocks.map((b) => html`<div class="person-row">${avatar(b)}<div class="grow"><b>${b.name}</b><p class="meta-line">${roleLine(b)}</p></div>
          <button class="btn sm" data-act="unblock" data-user="${b.id}">Unblock</button></div>`) : html`<p class="card-pad small muted">You haven't blocked anyone.</p>`}
      </div>
      <form class="card card-pad stack" data-form="password">
        <div><b>${me.has_password ? 'Password' : 'Set a password'}</b><p class="small muted">${me.sign_in_with.length
          ? `You can sign in with ${me.sign_in_with.map((p) => PROVIDER[p][0]).join(' and ')}${me.has_password ? ' or your password' : ''}. ` : ''}${me.has_password
          ? 'Changing your password signs you out everywhere else.' : 'Add one to also sign in with your email.'}</p></div>
        <input type="text" name="username" value="${me.email}" autocomplete="username" hidden>
        <div class="grid-2">
          ${me.has_password ? html`<label class="field">Current password<input name="current" type="password" autocomplete="current-password" required></label>` : ''}
          <label class="field">New password <small>At least 8 characters</small><input name="password" type="password" minlength="8" autocomplete="new-password" required></label>
        </div>
        <p class="form-error" data-error></p>
        <div class="row" style="justify-content:flex-end"><button class="btn" type="submit">${me.has_password ? 'Change password' : 'Set password'}</button></div>
      </form>
      <div class="card">
        <div class="card-head"><h3>Account</h3></div>
        ${me.company_id ? html`<div class="card-pad row between wrap" style="border-bottom:1px solid var(--line)">
          <div class="grow"><b>Leave ${me.startup}</b><p class="small muted">You'll come off the company page and your profile switches to looking for a team.</p></div>
          <button class="btn sm" data-act="leave-company">Leave company</button></div>` : ''}
        <div class="card-pad row between wrap">
          <div class="grow"><b>Delete account</b><p class="small muted">Permanently removes your profile, posts, messages and connections.</p></div>
          <button class="btn sm danger" data-act="delete-account">Delete account</button>
        </div>
      </div>
    </div>`);
  },

  async admin() {
    if (!me.is_admin) { location.hash = '#/feed'; return; }
    const { open, suspended } = await api('GET', '/admin/reports');
    set($('#view'), html`<div style="max-width:820px" class="stack">
      <div class="page-head" style="margin:0"><div><h1>Reports</h1><p>Suspending a member signs them out, hides them everywhere, and closes their open reports.</p></div></div>
      <div class="card">
        <div class="card-head"><h3>Open</h3><span class="meta-line">${open.length}</span></div>
        ${open.length ? open.map((r) => html`<div class="person-row">
          <div class="grow">
            <div class="row between wrap">
              <p><a href="#/u/${r.user_id}"><b>${r.user_name}</b></a> <span class="meta-line">${r.user_email}</span></p>
              <div class="row"><button class="btn sm" data-act="dismiss-report" data-id="${r.id}">Dismiss</button>
                <button class="btn sm danger" data-act="suspend" data-user="${r.user_id}" data-name="${r.user_name}">Suspend</button></div>
            </div>
            <p class="meta-line">${r.user_headline}</p>
            <p style="margin-top:8px"><span class="kind">${r.reason}</span> <span class="meta-line">from ${r.reporter_name} · ${ago(r.created_at)}${r.total > 1 ? ` · ${r.total} reports in total` : ''}</span></p>
            ${r.details ? html`<p class="note">“${r.details}”</p>` : ''}
          </div></div>`) : emptyState('No open reports', 'New reports from members show up here.')}
      </div>
      <div class="card">
        <div class="card-head"><h3>Suspended</h3><span class="meta-line">${suspended.length}</span></div>
        ${suspended.length ? suspended.map((u) => html`<div class="person-row"><div class="grow"><a href="#/u/${u.id}"><b>${u.name}</b></a>
          <p class="meta-line">${u.email} · suspended ${ago(u.suspended_at)}</p></div>
          <button class="btn sm" data-act="unsuspend" data-user="${u.id}">Lift suspension</button></div>`)
          : html`<p class="card-pad small muted">No suspended members.</p>`}
      </div>
    </div>`);
  },
};

// ---------- actions ----------
const actions = {
  connect(el) {
    if (!me.email_verified) return toast('Verify your email first. Enter the code from the banner at the top.', true);
    if (!me.requests_left) return toast(`You've used all ${meta.weeklyLimit} connection requests this week.`, true);
    const modal = $('#modal');
    const ask = el.dataset.ask;
    set(modal, html`<form data-form="connect" data-user="${el.dataset.user}">
      <h2>${!ask ? `Connect with ${el.dataset.name}` : el.dataset.kind === 'Team' ? `Interested in ${el.dataset.name}'s team` : `Offer help to ${el.dataset.name}`}</h2>
      ${ask ? html`<input type="hidden" name="ask_id" value="${ask}"><p class="note" style="margin:0">“${el.dataset.snippet}…”</p>
        <p class="muted small">${el.dataset.kind === 'Team' ? 'Say what you bring and why this team.' : "Explain how you've solved this before."} Once ${el.dataset.name.split(' ')[0]} accepts, you can message directly.</p>`
        : html`<p class="muted small">People accept requests that have context. Say who you are and why you'd like to connect.</p>`}
      <label class="field">Note <small>Required, 20–300 characters</small>
        <textarea name="note" minlength="20" maxlength="300" required placeholder="I'm working on a similar go-to-market problem and would value comparing notes on…"></textarea></label>
      <p class="form-error" data-error></p>
      <div class="row between"><span class="meta-line">${me.requests_left} of ${meta.weeklyLimit} requests left this week</span>
        <div class="row"><button class="btn" type="button" data-act="close-modal">Cancel</button><button class="btn primary" type="submit">Send request</button></div></div>
    </form>`);
    modal.showModal();
    $('textarea', modal).focus();
  },
  report(el) {
    const modal = $('#modal');
    set(modal, html`<form data-form="report" data-user="${el.dataset.user}">
      <h2>Report ${el.dataset.name}</h2>
      <p class="muted small">Reports are confidential. We review every one.</p>
      <label class="field">Reason<select name="reason" required>
        <option value="" disabled selected>Choose a reason</option>
        ${meta.reasons.map((r) => html`<option>${r}</option>`)}
      </select></label>
      <label class="field">Details <small>Optional</small><textarea name="details" maxlength="1000"></textarea></label>
      <p class="form-error" data-error></p>
      <div class="row" style="justify-content:flex-end"><button class="btn" type="button" data-act="close-modal">Cancel</button><button class="btn primary" type="submit">Send report</button></div>
    </form>`);
    modal.showModal();
  },
  async block(el) {
    if (!confirm(`Block ${el.dataset.name}? You'll be disconnected, and they won't be able to find you, see your profile, or message you.`)) return;
    await api('POST', `/users/${el.dataset.user}/block`); toast(`${el.dataset.name} blocked.`); render();
  },
  async unblock(el) { await api('POST', `/users/${el.dataset.user}/unblock`); toast('Unblocked.'); render(); },
  async 'invite-cofounder'(el) {
    if (!confirm(`Invite ${el.dataset.name} to join ${me.startup} as a co-founder? You'll share one company page, and they can edit its details.`)) return;
    await api('POST', `/users/${el.dataset.user}/cofounder`); toast('Co-founder invite sent.'); render();
  },
  async 'accept-invite'(el) {
    const warn = isBuilder(me) ? 'Your profile will switch from builder to co-founder.'
      : me.company_id ? `You'll leave ${me.startup} on Foundry.` : '';
    if (!confirm(`Join ${el.dataset.company} as a co-founder? ${warn}`)) return;
    me = { ...me, ...(await api('POST', `/cofounder-invites/${el.dataset.id}/accept`)) };
    await refreshMe();
    toast(`You're now a co-founder of ${el.dataset.company}.`);
    location.hash = `#/company/${el.dataset.cid}`;
  },
  async 'decline-invite'(el) { await api('POST', `/cofounder-invites/${el.dataset.id}/decline`); toast('Invite declined.'); await refreshMe(); render(); },
  async 'cancel-oauth'() { await api('POST', '/auth/pending/cancel'); location.hash = '#/join'; render(); },
  step(el) { showStep(el.closest('form'), Number(el.closest('form').dataset.at) + Number(el.dataset.dir)); },
  'add-skill'(el) {
    const input = el.closest('.field').querySelector('input');
    const list = input.value.split(',').map((x) => x.trim()).filter(Boolean);
    const max = el.dataset.target === 'skills' ? 12 : 8;
    if (list.some((x) => x.toLowerCase() === el.dataset.skill.toLowerCase())) return;
    if (list.length >= max) return toast(`Up to ${max} skills.`, true);
    input.value = [...list, el.dataset.skill].join(', ');
    el.classList.add('on');
  },
  async 'leave-company'() {
    if (!confirm(`Leave ${me.startup}? You'll come off the company page and your profile switches to looking for a team. If you're the last founder, the company page is removed.`)) return;
    me = { ...me, ...(await api('POST', '/me/leave-company')) };
    toast(`You left the company. Update your profile to show what's next.`);
    location.hash = '#/settings'; render();
  },
  async 'remove-cofounder'(el) {
    if (!confirm(`Remove ${el.dataset.name} from ${me.startup}? They'll be notified and their profile switches to looking for a team.`)) return;
    await api('POST', `/companies/${el.dataset.company}/members/${el.dataset.user}/remove`); toast(`${el.dataset.name} removed.`); render();
  },
  'delete-account'() {
    const modal = $('#modal');
    set(modal, html`<form data-form="delete-account">
      <h2>Delete your account?</h2>
      <p class="muted small">This permanently deletes your profile, posts, replies, messages and connections. It can't be undone.</p>
      <input type="text" name="username" value="${me.email}" autocomplete="username" hidden>
      ${me.has_password ? html`<label class="field">Enter your password to confirm<input name="password" type="password" autocomplete="current-password" required></label>`
        : html`<label class="field">Type DELETE to confirm<input name="confirm" autocomplete="off" pattern="DELETE" required></label>`}
      <p class="form-error" data-error></p>
      <div class="row" style="justify-content:flex-end"><button class="btn" type="button" data-act="close-modal">Cancel</button><button class="btn danger" type="submit">Delete permanently</button></div>
    </form>`);
    modal.showModal();
    $('input[type=password]', modal).focus();
  },
  async 'dismiss-report'(el) { await api('POST', `/admin/reports/${el.dataset.id}/dismiss`); toast('Report dismissed.'); await refreshMe(); render(); },
  async suspend(el) {
    if (!confirm(`Suspend ${el.dataset.name}? They'll be signed out and hidden from everyone until you lift it.`)) return;
    await api('POST', `/admin/users/${el.dataset.user}/suspend`); toast(`${el.dataset.name} suspended.`); await refreshMe(); render();
  },
  async unsuspend(el) { await api('POST', `/admin/users/${el.dataset.user}/unsuspend`); toast('Suspension lifted.'); render(); },
  async 'remove-photo'() { await api('DELETE', '/me/photo'); me.photo = null; toast('Photo removed.'); render(); },
  async resend() { await api('POST', '/verify/resend'); toast('A new code is on its way.'); },
  'close-modal': () => $('#modal').close(),
  async accept(el) { await api('POST', `/connections/${el.dataset.id}/accept`); toast('Connected. You can now message each other.'); await refreshMe(); render(); },
  async decline(el) { await api('POST', `/connections/${el.dataset.id}/decline`); toast('Request declined.'); await refreshMe(); render(); },
  async withdraw(el) {
    if (!confirm('Withdraw this connection request?')) return;
    await api('POST', `/connections/${el.dataset.id}/withdraw`); toast('Request withdrawn.'); await refreshMe(); render();
  },
  async 'delete-post'(el) {
    if (!confirm('Delete this post? This cannot be undone.')) return;
    await api('DELETE', `/posts/${el.dataset.id}`); toast('Post deleted.'); render();
  },
  kind(el) {
    el.parentElement.querySelectorAll('button').forEach((b) => { b.classList.toggle('on', b === el); b.setAttribute('aria-checked', b === el); });
    const form = el.closest('form');
    form.kind.value = el.dataset.kind;
    const tags = $('.ask-tags', form);
    tags.hidden = !['Ask', 'Team'].includes(el.dataset.kind);
    form.skills.required = !tags.hidden;
  },
  async replies(el) {
    const box = $(`#replies-${el.dataset.id}`);
    if (!box.hidden) { box.hidden = true; el.setAttribute('aria-expanded', 'false'); return; }
    await loadReplies(el.dataset.id);
    $('textarea', box).focus();
  },
  async logout() { await api('POST', '/logout'); events?.close(); events = null; me = null; location.hash = '#/login'; render(); },
};

const forms = {
  async login(f, d) { me = await api('POST', '/login', d); await refreshMe(); location.hash = '#/feed'; render(); },
  async forgot(f, d) {
    await api('POST', '/password/forgot', d);
    set(f, html`<p class="note" style="margin:0">If an account exists for <b>${d.email}</b>, a reset link is on its way. It works for 30 minutes.</p>`);
  },
  async reset(f, d) {
    me = await api('POST', '/password/reset', d);
    await refreshMe(); toast('Password changed. You are signed in.'); location.hash = '#/feed';
  },
  async password(f, d) {
    await api('POST', '/me/password', d);
    toast(me.has_password ? 'Password changed. Other devices were signed out.' : 'Password set. You can now also sign in with your email.');
    await refreshMe(); render();
  },
  async 'delete-account'(f, d) {
    await api('DELETE', '/me', d);
    $('#modal').close(); events?.close(); events = null; me = null;
    toast('Your account was deleted.'); location.hash = '#/'; render();
  },
  async join(f, d) {
    if (!stepValid(f)) return;
    const at = Number(f.dataset.at);
    if (at < STEPS) return showStep(f, at + 1);
    let out;
    try { out = await api('POST', '/signup', d); } catch (e) {
      if (/email/i.test(e.message) && f.dataset.first === '1') showStep(f, 1); // e.g. the email is already registered
      throw e;
    }
    if (out.pending) { location.hash = '#/check-email'; return; } // email sign-up: no account until the code is entered
    me = out; await refreshMe(); location.hash = '#/welcome';
  },
  async settings(f, d) { me = { ...me, ...(await api('PUT', '/me', d)) }; toast('Profile saved.'); render(); },
  async post(f, d) { await api('POST', '/posts', d); toast('Posted.'); render(); },
  async connect(f, d) {
    await api('POST', `/users/${f.dataset.user}/connect`, d);
    $('#modal').close(); toast('Request sent.'); await refreshMe(); render();
  },
  async report(f, d) { await api('POST', `/users/${f.dataset.user}/report`, d); $('#modal').close(); toast('Report sent. Thank you.'); },
  async 'signup-verify'(f, d) { me = await api('POST', '/verify', d); await refreshMe(); location.hash = '#/welcome'; },
  async verify(f, d) { await api('POST', '/verify', d); await refreshMe(); toast(me.verified ? 'Verified. Your badge is live.' : 'Email verified.'); render(); },
  async message(f, d) {
    const body = d.body.trim();
    if (!body) return;
    f.body.value = '';
    await api('POST', `/messages/${f.dataset.to}`, { body });
    await reloadThread?.();
  },
  async focus(f, d) {
    me = { ...me, ...(await api('PUT', '/me/focus', d)) };
    toast(d.focus.trim() ? 'Focus updated.' : 'Focus cleared.');
    render(); // refresh the profile-strength card
  },
  async reply(f, d) {
    await api('POST', `/posts/${f.dataset.post}/replies`, d);
    await loadReplies(f.dataset.post);
  },
  search(f, d) { location.hash = `#/discover?${new URLSearchParams(Object.entries(d).filter(([, v]) => v))}`; },
};

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  e.preventDefault();
  el.disabled = true;
  try { await actions[el.dataset.act](el); } catch (err) { toast(err.message, true); } finally { el.disabled = false; }
});

document.addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-form]');
  if (!f) return;
  e.preventDefault();
  const btn = f.querySelector('[type=submit]');
  const errEl = f.querySelector('[data-error]');
  if (btn) btn.disabled = true;
  if (errEl) errEl.textContent = '';
  try { await forms[f.dataset.form](f, Object.fromEntries(new FormData(f))); }
  catch (err) { errEl ? (errEl.textContent = err.message) : toast(err.message, true); }
  finally { if (btn) btn.disabled = false; }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && (e.target.id === 'reply' || e.target.closest('.reply-form'))) { e.preventDefault(); e.target.form.requestSubmit(); }
});

document.addEventListener('change', async (e) => {
  if (e.target.dataset.change === 'member-type') {
    const pf = e.target.closest('.pf');
    pf.dataset.type = e.target.value;
    // Disabled fieldsets are hidden and skipped by validation and FormData.
    $('.only-founder', pf).disabled = e.target.value !== 'founder';
    $('.only-builder', pf).disabled = e.target.value !== 'builder';
    return;
  }
  if (e.target.dataset.change === 'photo' && e.target.files[0]) {
    try { me = { ...me, ...(await uploadPhoto(e.target.files[0])) }; toast('Photo updated.'); render(); }
    catch (err) { toast(err.message, true); }
    return;
  }
  if (e.target.dataset.change !== 'email-notify') return;
  try {
    await api('POST', '/me/email-notifications', { on: e.target.checked });
    me.email_notify = e.target.checked;
    toast(e.target.checked ? 'Email notifications on.' : 'Email notifications off.');
  } catch (err) { e.target.checked = !e.target.checked; toast(err.message, true); }
});

document.addEventListener('input', (e) => {
  if (e.target.dataset.count == null) return;
  e.target.closest('label').querySelector('[data-counter]').textContent = bioHint(e.target.value.trim().length);
});

window.addEventListener('hashchange', render);

(async () => {
  meta = await api('GET', '/meta');
  try { me = await api('GET', '/me'); } catch { me = null; }
  render();
})();
