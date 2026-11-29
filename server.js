import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { scryptSync, randomBytes, randomInt, timingSafeEqual, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const onDisk = import.meta.url?.startsWith('file:'); // false when bundled for Cloudflare (cf/worker.js)
const dir = onDisk ? path.dirname(fileURLToPath(import.meta.url)) : '/';
const publicDir = path.join(dir, 'public');
export const STAGES = ['Idea', 'Pre-seed', 'Seed', 'Series A', 'Series B+', 'Bootstrapped'];
export const KINDS = ['Update', 'Milestone', 'Ask', 'Team', 'Hiring', 'Insight'];
const ROUTED = ['Ask', 'Team']; // posts tagged with skills and sent to matching members
export const TEAM_GOALS = {
  founder: ['Looking for a co-founder', 'Hiring a founding team'],
  builder: ['Looking for a co-founder', 'Looking to join a founding team', 'Have an idea, building a team'],
};
export const AVAILABILITY = ['Full-time now', 'Full-time within 3 months', 'Part-time, exploring'];
// Shared in ranges so founders can signal traction without disclosing exact numbers.
export const TRACTION = {
  revenue: ['Pre-revenue', 'Under $10k MRR', '$10k–50k MRR', '$50k–250k MRR', '$250k+ MRR'],
  team_size: ['1 person', '2–5 people', '6–15 people', '16–50 people', '51+ people'],
  raised: ['Bootstrapped', 'Under $500k raised', '$500k–2M raised', '$2M–10M raised', '$10M+ raised'],
};
const PHOTO_MAX = 2_000_000;
const sniffImage = (b) =>
  b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'image/png'
    : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg'
      : b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' ? 'image/webp' : null;
export const REPORT_REASONS = ['Spam or self-promotion', 'Fake or misleading profile', 'Harassment', 'Other'];
const FREE_MAIL = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'icloud.com',
  'me.com', 'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'yandex.com', 'mail.com', 'zoho.com']);
const WEEK = 7 * 864e5;
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; frame-ancestors 'none'",
};

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const str = (v, max) => String(v ?? '').trim().slice(0, max);
const sha = (t) => createHash('sha256').update(t).digest('hex');
const hashPw = (pw) => { const salt = randomBytes(16); return `${salt.toString('hex')}:${scryptSync(pw, salt, 64).toString('hex')}`; };
const checkPw = (pw, stored) => {
  if (!stored.includes(':')) return false; // accounts made with GitHub have no password
  const [salt, h] = stored.split(':');
  return timingSafeEqual(Buffer.from(h, 'hex'), scryptSync(pw, Buffer.from(salt, 'hex'), 64));
};

const skillList = (v, max) => {
  const seen = new Set();
  return (Array.isArray(v) ? v : String(v ?? '').split(','))
    .map((s) => str(s, 40)).filter((s) => s && !seen.has(s.toLowerCase()) && seen.add(s.toLowerCase())).slice(0, max);
};
const STREAM = Symbol('stream');

function cleanProfile(b) {
  const member_type = b.member_type === 'builder' ? 'builder' : 'founder';
  const p = {
    member_type, name: str(b.name, 80), headline: str(b.headline, 140), startup: str(b.startup, 80),
    stage: str(b.stage, 20), role: str(b.role, 40), bio: str(b.bio, 800), website: str(b.website, 200),
    team_goal: str(b.team_goal, 60), availability: str(b.availability, 40),
  };
  for (const k of Object.keys(TRACTION)) {
    p[k] = member_type === 'founder' ? str(b[k], 40) : '';
    if (p[k] && !TRACTION[k].includes(p[k])) fail(400, 'Choose a traction range from the list.');
  }
  if (member_type === 'builder') {
    p.stage = '';
    if (!TEAM_GOALS.builder.includes(p.team_goal)) fail(400, 'Choose what kind of team you are looking for.');
    if (!AVAILABILITY.includes(p.availability)) fail(400, 'Tell people how much time you can commit.');
  } else {
    p.availability = '';
    if (p.team_goal && !TEAM_GOALS.founder.includes(p.team_goal)) fail(400, 'Choose a valid team status.');
  }
  const skills = skillList(b.skills, 12);
  const needs = skillList(b.needs, 8);
  if (!p.name || !p.headline || !p.role) fail(400, 'Name, role and headline are required.');
  if (member_type === 'founder' && !p.startup) fail(400, 'Add your startup name.');
  if (member_type === 'founder' && !STAGES.includes(p.stage)) fail(400, 'Choose your company stage.');
  if (!skills.length) fail(400, 'Add at least one skill you can help with.');
  if (!needs.length) fail(400, 'Add at least one skill you are looking for.');
  if (p.bio.length < 40) fail(400, 'Write at least 40 characters about what you are building.');
  if (p.website && !/^https?:\/\/[^\s]+$/i.test(p.website)) fail(400, 'Website must start with http:// or https://');
  return { ...p, skills, needs };
}

// Badge = verified work email on the same domain as the startup's website.
export function domainMatch(email, website) {
  const domain = email.split('@')[1]?.toLowerCase();
  if (!domain || FREE_MAIL.has(domain) || !website) return false;
  let host;
  try { host = new URL(website).hostname.toLowerCase().replace(/^www\./, ''); } catch { return false; }
  return domain === host || domain.endsWith(`.${host}`) || host.endsWith(`.${domain}`);
}

// Sends through Resend's HTTP API when RESEND_API_KEY is set; otherwise prints to the console for development.
export function mailer({ apiKey = process.env.RESEND_API_KEY, from = process.env.MAIL_FROM } = {}) {
  if (!apiKey) return (to, subject, text) => console.log(`[dev] Email to ${to}: ${subject}\n${text}\n`);
  return (to, subject, text) => fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to, subject, text }),
  }).then((r) => { if (!r.ok) console.error(`Email "${subject}" failed: HTTP ${r.status}`); })
    .catch((e) => console.error(`Email "${subject}" failed: ${e.message}`));
}

// Sign-in providers. profile() returns the account's stable id and whether the provider has verified its email.
const PROVIDERS = {
  github: {
    authUrl: 'https://github.com/login/oauth/authorize', tokenUrl: 'https://github.com/login/oauth/access_token', scope: 'read:user user:email',
    async profile(token, f) {
      const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'Foundry' };
      const u = await (await f('https://api.github.com/user', { headers })).json();
      const primary = (await (await f('https://api.github.com/user/emails', { headers })).json()).find?.((e) => e.primary && e.verified);
      return { sub: u.id && String(u.id), email: primary?.email, verified: !!primary, name: u.name || u.login };
    },
  },
};
const envOAuth = () => Object.fromEntries(Object.keys(PROVIDERS).map((p) => [p, {
  id: process.env[`${p.toUpperCase()}_CLIENT_ID`], secret: process.env[`${p.toUpperCase()}_CLIENT_SECRET`] }]));

export function createApp({
  dbPath = path.join(dir, 'foundry.db'), seed = true, weeklyLimit = 15,
  appUrl = process.env.APP_URL || 'http://localhost:3000',
  sendEmail = mailer(),
  sendCode = (email, code) => sendEmail(email, `Your Foundry verification code: ${code}`,
    `Enter this code in Foundry to verify your email: ${code}\n\nIt expires in 15 minutes.`),
  adminEmails = process.env.ADMIN_EMAILS || '',
  trustProxy = process.env.TRUST_PROXY === '1', // set behind a reverse proxy so rate limits see the real client IP
  ipHeader = '', // a header the platform sets to the client IP and clients can't forge, e.g. cf-connecting-ip on Cloudflare
  oauth = envOAuth(), // { github: { id, secret } }; the button shows only when both are set
  oauthFetch = fetch, // replaced in tests
} = {}) {
  const providers = Object.keys(PROVIDERS).filter((p) => oauth[p]?.id && oauth[p]?.secret);
  const secure = appUrl.startsWith('https://');
  const HEADERS = secure ? { ...SECURITY_HEADERS, 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : SECURITY_HEADERS;
  const sidCookie = (v, age) => `sid=${v}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${secure ? '; Secure' : ''}`;
  // Lax, not Strict: these must survive the redirect back from GitHub.
  const laxCookie = (name, v, age) => `${name}=${v}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}${secure ? '; Secure' : ''}`;
  const addCookie = (res, c) => res.setHeader('Set-Cookie', [res.getHeader('Set-Cookie') || []].flat().concat(c));
  const readCookie = (req, name) => new RegExp(`(?:^|;\\s*)${name}=([a-z0-9.]+)`).exec(req.headers.cookie || '')?.[1];
  const admins = new Set(adminEmails.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean));
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, pw TEXT NOT NULL,
      name TEXT NOT NULL, headline TEXT NOT NULL, startup TEXT NOT NULL, stage TEXT NOT NULL,
      role TEXT NOT NULL, bio TEXT NOT NULL, website TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS user_skills (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, skill TEXT NOT NULL COLLATE NOCASE,
      PRIMARY KEY (user_id, skill));
    CREATE INDEX IF NOT EXISTS skill_idx ON user_skills(skill);
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS connections (
      id INTEGER PRIMARY KEY, requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      addressee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, status TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS conn_pair ON connections(min(requester_id, addressee_id), max(requester_id, addressee_id));
    CREATE TABLE IF NOT EXISTS posts (
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY, sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, body TEXT NOT NULL,
      created_at INTEGER NOT NULL, read_at INTEGER);
    CREATE INDEX IF NOT EXISTS msg_pair ON messages(sender_id, recipient_id);
    CREATE TABLE IF NOT EXISTS user_needs (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, skill TEXT NOT NULL COLLATE NOCASE,
      PRIMARY KEY (user_id, skill));
    CREATE INDEX IF NOT EXISTS need_idx ON user_needs(skill);
    CREATE TABLE IF NOT EXISTS blocks (
      blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL,
      PRIMARY KEY (blocker_id, blocked_id));
    CREATE TABLE IF NOT EXISTS post_skills (
      post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE, skill TEXT NOT NULL COLLATE NOCASE,
      PRIMARY KEY (post_id, skill));
    CREATE TABLE IF NOT EXISTS replies (
      id INTEGER PRIMARY KEY, post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, body TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS reply_post ON replies(post_id);
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, type TEXT NOT NULL,
      actor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      post_id INTEGER REFERENCES posts(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, read_at INTEGER);
    CREATE INDEX IF NOT EXISTS notif_user ON notifications(user_id, read_at);
    CREATE TABLE IF NOT EXISTS companies (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, stage TEXT NOT NULL, revenue TEXT NOT NULL DEFAULT '',
      team_size TEXT NOT NULL DEFAULT '', raised TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS cofounder_invites (
      id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      inviter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      invitee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL,
      UNIQUE (company_id, invitee_id));
    CREATE TABLE IF NOT EXISTS photos (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, mime TEXT NOT NULL,
      data BLOB NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS oauth_accounts (
      provider TEXT NOT NULL, subject TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL, PRIMARY KEY (provider, subject));
    CREATE TABLE IF NOT EXISTS oauth_pending (
      token TEXT PRIMARY KEY, provider TEXT NOT NULL, subject TEXT NOT NULL, email TEXT NOT NULL, name TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS signups (
      token TEXT PRIMARY KEY, email TEXT NOT NULL, pw TEXT NOT NULL, profile TEXT NOT NULL, code_hash TEXT NOT NULL DEFAULT '',
      code_expires INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS connect_sends (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS connect_sends_user ON connect_sends(user_id, created_at);
    CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY, reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, reason TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
  `);
  // Migrate databases created by earlier versions.
  const addCols = (table, defs) => {
    const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
    for (const [name, def] of defs) if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
  };
  addCols('users', [['email_verified_at', 'INTEGER'], ['verify_hash', 'TEXT'], ['verify_expires', 'INTEGER'],
    ['verify_attempts', 'INTEGER NOT NULL DEFAULT 0'], ['badge', 'INTEGER NOT NULL DEFAULT 0'], ['email_notify', 'INTEGER NOT NULL DEFAULT 1'],
    ['member_type', "TEXT NOT NULL DEFAULT 'founder'"], ['team_goal', "TEXT NOT NULL DEFAULT ''"], ['availability', "TEXT NOT NULL DEFAULT ''"],
    ['company_id', 'INTEGER REFERENCES companies(id) ON DELETE SET NULL'], ['focus', "TEXT NOT NULL DEFAULT ''"], ['focus_at', 'INTEGER'],
    ['reset_hash', 'TEXT'], ['reset_expires', 'INTEGER'], ['suspended_at', 'INTEGER']]);
  addCols('reports', [['resolved_at', 'INTEGER']]);
  addCols('connections', [['ask_id', 'INTEGER REFERENCES posts(id) ON DELETE SET NULL']]);

  const q = (sql) => db.prepare(sql);
  const migrateCompanies = () => {
    for (const u of q(`SELECT * FROM users WHERE member_type = 'founder' AND company_id IS NULL`).all()) syncCompany(u.id, u);
  };
  const USER = `u.id, u.name, u.headline, u.startup, u.stage, u.role, u.bio, u.website, u.created_at, u.badge,
    u.member_type, u.team_goal, u.availability, u.company_id, u.focus, u.focus_at,
    (SELECT updated_at FROM photos WHERE user_id = u.id) AS photo_v,
    (SELECT json_object('revenue', revenue, 'team_size', team_size, 'raised', raised) FROM companies WHERE id = u.company_id) AS traction,
    (SELECT group_concat(skill, '|') FROM user_skills WHERE user_id = u.id) AS skills,
    (SELECT group_concat(skill, '|') FROM user_needs WHERE user_id = u.id) AS needs,
    (SELECT count(*) FROM connections WHERE addressee_id = u.id) AS rx,
    (SELECT count(*) FROM connections WHERE addressee_id = u.id AND status != 'pending') AS rx_done`;
  const VISIBLE = `u.suspended_at IS NULL AND NOT EXISTS (SELECT 1 FROM blocks b WHERE
    (b.blocker_id = :me AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = :me))`;
  const split = (v) => (v ? v.split('|') : []);
  const pub = (r) => r && { id: r.id, name: r.name, headline: r.headline, startup: r.startup, stage: r.stage, role: r.role,
    bio: r.bio, website: r.website, created_at: r.created_at, verified: !!r.badge, skills: split(r.skills), needs: split(r.needs),
    member_type: r.member_type, team_goal: r.team_goal, availability: r.availability, company_id: r.company_id,
    focus: r.focus, focus_at: r.focus_at, photo: r.photo_v ? `/api/photos/${r.id}?v=${r.photo_v}` : null,
    traction: r.traction ? JSON.parse(r.traction) : null,
    response_rate: r.rx >= 3 ? Math.round((r.rx_done / r.rx) * 100) : null };
  const getUser = (id) => pub(q(`SELECT ${USER} FROM users u WHERE u.id = ?`).get(id));

  function saveSkills(userId, { skills, needs }) {
    for (const [table, list] of [['user_skills', skills], ['user_needs', needs]]) {
      q(`DELETE FROM ${table} WHERE user_id = ?`).run(userId);
      const ins = q(`INSERT INTO ${table} (user_id, skill) VALUES (?, ?)`);
      for (const s of list) ins.run(userId, s);
    }
  }

  function issueCode(userId) {
    const code = String(randomInt(0, 1e6)).padStart(6, '0');
    q('UPDATE users SET verify_hash = ?, verify_expires = ?, verify_attempts = 0 WHERE id = ?')
      .run(sha(`${userId}:${code}`), Date.now() + 15 * 60e3, userId);
    sendCode(q('SELECT email FROM users WHERE id = ?').get(userId).email, code);
  }

  const active = (id) => !!q('SELECT 1 FROM users WHERE id = ? AND suspended_at IS NULL').get(id);
  const isAdmin = (id) => {
    const u = q('SELECT email, email_verified_at FROM users WHERE id = ?').get(id);
    return !!u?.email_verified_at && admins.has(u.email.toLowerCase()); // verified, so nobody can claim an admin address first
  };
  const mustBeAdmin = (id) => isAdmin(id) || fail(404, 'Not found.');

  // shortcut: in-memory, one process; use the proxy's limiter or Redis when running several servers.
  const hits = new Map();
  setInterval(() => { for (const [k, h] of hits) if (h.at(-1) < Date.now() - 864e5) hits.delete(k); }, 600e3).unref?.(); // Cloudflare's timers have no unref
  const limit = (key, max, windowMs, { record = true } = {}) => {
    const now = Date.now();
    const h = (hits.get(key) || []).filter((t) => t > now - windowMs);
    if (h.length >= max) fail(429, `Too many attempts. Try again in ${Math.ceil((h[0] + windowMs - now) / 60e3)} min.`);
    if (record) { h.push(now); hits.set(key, h); }
  };
  // Same window as limit(), but answers true/false instead of failing the request.
  const allow = (key, max, windowMs) => { try { limit(key, max, windowMs); return true; } catch { return false; } };
  // The last entry is the one our proxy appended; earlier entries come from the client and can be faked.
  const clientIp = (req) => (ipHeader && req.headers[ipHeader]) || (trustProxy && req.headers['x-forwarded-for']?.split(',').at(-1).trim()) || req.socket.remoteAddress;
  const HOUR = 3600e3;

  const isBlocked = (me, other) =>
    !!q('SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)').get(me, other, other, me);

  // Open event streams per user. shortcut: in-memory, single process; use Redis pub/sub to run several servers.
  const streams = new Map();
  const push = (userId, event, data = {}) => {
    for (const res of streams.get(userId) || []) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const emailIfAway = (userId, subject, text) => {
    const u = q('SELECT email, email_notify FROM users WHERE id = ?').get(userId);
    // Only email founders with no Foundry tab open, so active users aren't spammed.
    // At most 10 notification emails per member per hour; the in-app notification is still recorded.
    if (u.email_notify && !streams.has(userId) && allow(`mail:${userId}`, 10, HOUR)) sendEmail(u.email, subject, `${text}\n\nOpen Foundry: ${appUrl}`);
  };
  const EMAILS = {
    connect_request: (a) => [`${a.name} wants to connect on Foundry`, `${a.name} (${a.role}, ${a.startup}) sent you a connection request.`],
    connect_accepted: (a) => [`${a.name} accepted your connection request`, `You can now message ${a.name} directly.`],
    reply: (a) => [`${a.name} replied to your post`, `${a.name} replied to your post on Foundry.`],
    ask_match: (a) => [`${a.name} needs help with your skills`, `${a.name} posted an Ask that matches your skills.`],
    cofounder_invite: (a) => [`${a.name} invited you to join ${a.startup} as a co-founder`, `${a.name} invited you to join ${a.startup} as a co-founder on Foundry.`],
    cofounder_removed: (a) => [`${a.name} removed you from ${a.startup}`, `${a.name} removed you from ${a.startup} on Foundry. Update your profile to show what you're doing next.`],
    cofounder_joined: (a) => [`${a.name} joined your company as a co-founder`, `${a.name} accepted your co-founder invite.`],
    team_match: (a) => [`${a.name} is looking for someone with your skills`, `${a.name} is building a team and is looking for skills you have.`],
  };
  function notify(userId, type, actorId, postId = null) {
    q('INSERT INTO notifications (user_id, type, actor_id, post_id, created_at) VALUES (?, ?, ?, ?, ?)').run(userId, type, actorId, postId, Date.now());
    push(userId, 'notify');
    emailIfAway(userId, ...EMAILS[type](getUser(actorId)));
  }

  // Co-founders share one company row; its name and stage are mirrored onto each member's profile.
  function leaveCompany(userId) {
    const { company_id } = q('SELECT company_id FROM users WHERE id = ?').get(userId);
    if (company_id) q('DELETE FROM cofounder_invites WHERE inviter_id = ? AND company_id = ?').run(userId, company_id);
    q('UPDATE users SET company_id = NULL WHERE id = ?').run(userId);
    if (company_id && !q('SELECT 1 FROM users WHERE company_id = ?').get(company_id)) q('DELETE FROM companies WHERE id = ?').run(company_id);
  }
  function syncCompany(userId, p) {
    if (p.member_type !== 'founder') return leaveCompany(userId);
    const t = [p.revenue || '', p.team_size || '', p.raised || ''];
    let cid = q('SELECT company_id FROM users WHERE id = ?').get(userId).company_id;
    if (cid) q('UPDATE companies SET name = ?, stage = ?, revenue = ?, team_size = ?, raised = ? WHERE id = ?').run(p.startup, p.stage, ...t, cid);
    else {
      cid = Number(q('INSERT INTO companies (name, stage, revenue, team_size, raised, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(p.startup, p.stage, ...t, Date.now()).lastInsertRowid);
      q('UPDATE users SET company_id = ? WHERE id = ?').run(cid, userId);
    }
    q('UPDATE users SET startup = ?, stage = ? WHERE company_id = ?').run(p.startup, p.stage, cid);
  }
  // Off the company and onto a "looking for a team" profile; the member picks what's next in their profile.
  function exitCompany(userId) {
    leaveCompany(userId);
    q(`UPDATE users SET member_type = 'builder', startup = '', stage = '', team_goal = '', availability = '', badge = 0 WHERE id = ?`).run(userId);
  }
  function joinCompany(userId, companyId) {
    const c = q('SELECT name, stage FROM companies WHERE id = ?').get(companyId);
    leaveCompany(userId);
    // Builders who join become co-founders; existing founders keep their role.
    q(`UPDATE users SET company_id = ?, startup = ?, stage = ?, member_type = 'founder', team_goal = '', availability = '',
      role = CASE WHEN member_type = 'builder' THEN 'Co-founder' ELSE role END WHERE id = ?`).run(companyId, c.name, c.stage, userId);
    q('DELETE FROM cofounder_invites WHERE company_id = ? AND invitee_id = ?').run(companyId, userId);
  }

  function createUser(email, password, profile) {
    const { lastInsertRowid: id } = q(`INSERT INTO users (email, pw, name, headline, startup, stage, role, bio, website,
      member_type, team_goal, availability, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(email, password ? hashPw(password) : '',
      profile.name, profile.headline, profile.startup, profile.stage, profile.role, profile.bio, profile.website,
      profile.member_type || 'founder', profile.team_goal || '', profile.availability || '', Date.now());
    saveSkills(id, profile);
    syncCompany(Number(id), { member_type: 'founder', ...profile });
    return Number(id);
  }

  const findConn = (me, other) =>
    q(`SELECT * FROM connections WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`)
      .get(me, other, other, me);
  function relation(me, other) {
    const c = findConn(me, other);
    if (!c) return { status: 'none' };
    if (c.status === 'accepted') return { status: 'connected', id: c.id };
    // Declines are silent: the requester keeps seeing "pending", the decliner sees nothing.
    if (c.status === 'declined') return c.requester_id === me ? { status: 'outgoing', id: c.id } : { status: 'none' };
    return { status: c.requester_id === me ? 'outgoing' : 'incoming', id: c.id, note: c.note };
  }
  const withRel = (me) => (u) => ({ ...u, relation: u.id === me ? { status: 'self' } : relation(me, u.id) });

  function newSession(res, userId) {
    const token = randomBytes(32).toString('hex');
    q('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run(sha(token), userId, Date.now());
    addCookie(res, sidCookie(token, 2592000));
  }
  function sessionUser(req) {
    const token = /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];
    if (!token) return null;
    const s = q('SELECT user_id FROM sessions WHERE token = ? AND created_at > ?').get(sha(token), Date.now() - 2592e6);
    return s ? { id: s.user_id, token } : null;
  }

  // ---- routes ----
  const routes = [];
  const on = (method, pattern, fn, auth = false, { raw = false } = {}) =>
    routes.push({ method, auth, raw, re: new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>\\d+)')}$`), fn });

  const setPassword = (id, pw) => {
    q('UPDATE users SET pw = ?, reset_hash = NULL WHERE id = ?').run(hashPw(pw), id);
    q('DELETE FROM sessions WHERE user_id = ?').run(id); // signs out every device
  };
  const endStreams = (id) => { for (const r of streams.get(id) || []) r.end(); };
  const checkCurrentPw = (me, pw) => {
    limit(`pw:${me}`, 10, 15 * 60e3);
    if (!checkPw(String(pw ?? ''), q('SELECT pw FROM users WHERE id = ?').get(me).pw)) fail(400, 'Your current password is not correct.');
  };

  on('GET', '/api/health', () => ({ ok: true }));

  // Someone who came back from GitHub without an account yet, and is now filling in their profile.
  const pendingOAuth = (req) => {
    const t = readCookie(req, 'oauth_pending');
    return t ? q('SELECT * FROM oauth_pending WHERE token = ? AND expires > ?').get(sha(t), Date.now()) : null;
  };

  on('POST', '/api/signup', ({ req, body, res }) => {
    limit(`signup:${clientIp(req)}`, 10, HOUR);
    const pending = pendingOAuth(req);
    const email = pending ? pending.email : str(body.email, 200).toLowerCase();
    const password = pending ? '' : String(body.password ?? '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Enter a valid email address.');
    if (!pending && password.length < 8) fail(400, 'Password must be at least 8 characters.');
    const profile = cleanProfile(body);
    if (!pending) {
      // No account until the email is proven, and the same answer whether or not it's already a member,
      // so sign-up can't be used to check who's on Foundry. The password is hashed either way so timing matches.
      const token = randomBytes(32).toString('hex');
      q('DELETE FROM signups WHERE expires < ?').run(Date.now());
      q('INSERT INTO signups (token, email, pw, profile, expires) VALUES (?, ?, ?, ?, ?)')
        .run(sha(token), email, hashPw(password), JSON.stringify(profile), Date.now() + 24 * HOUR);
      addCookie(res, laxCookie('signup', token, 86400));
      issueSignupCode(sha(token), email);
      return { pending: true, email };
    }
    // The provider proved this email, so a 409 here tells the caller nothing they couldn't already know.
    if (q('SELECT 1 FROM users WHERE email = ?').get(email)) fail(409, 'An account with this email already exists.');
    const id = createUser(email, '', profile);
    q('UPDATE users SET email_verified_at = ?, badge = ? WHERE id = ?').run(Date.now(), domainMatch(email, profile.website) ? 1 : 0, id);
    q('INSERT INTO oauth_accounts (provider, subject, user_id, created_at) VALUES (?, ?, ?, ?)').run(pending.provider, pending.subject, id, Date.now());
    q('DELETE FROM oauth_pending WHERE token = ?').run(pending.token);
    addCookie(res, laxCookie('oauth_pending', '', 0));
    newSession(res, id);
    return getUser(id);
  });

  const pendingSignup = (req) => {
    const t = readCookie(req, 'signup');
    return t ? q('SELECT * FROM signups WHERE token = ? AND expires > ?').get(sha(t), Date.now()) : null;
  };
  function issueSignupCode(token, email) {
    const expires = Date.now() + 15 * 60e3;
    if (q('SELECT 1 FROM users WHERE email = ?').get(email)) {
      // Already a member: no code exists to guess, and the owner is told instead of the person signing up.
      q("UPDATE signups SET code_hash = '', code_expires = ?, attempts = 0 WHERE token = ?").run(expires, token);
      if (allow(`taken-mail:${email}`, 3, 24 * HOUR)) sendEmail(email, 'Someone tried to sign up to Foundry with your email',
        `Someone tried to create a Foundry account with this email, but you already have one.\n\nIf it was you, sign in at ${appUrl}/#/login`
        + ` or reset your password at ${appUrl}/#/forgot.\n\nIf it wasn't you, you can ignore this email. Nothing changed on your account.`);
      return;
    }
    const code = String(randomInt(0, 1e6)).padStart(6, '0');
    q('UPDATE signups SET code_hash = ?, code_expires = ?, attempts = 0 WHERE token = ?').run(sha(`${token}:${code}`), expires, token);
    sendCode(email, code);
  }

  on('GET', '/api/signup/pending', ({ req }) => ({ email: pendingSignup(req)?.email || null }));

  // ---- sign in with GitHub ----
  const redirect = (res, to) => { res.writeHead(302, { Location: to, 'Cache-Control': 'no-store' }); res.end(); return STREAM; };
  for (const name of providers) {
    const P = PROVIDERS[name];
    const callback = `${appUrl}/api/auth/${name}/callback`;
    on('GET', `/api/auth/${name}`, ({ res }) => {
      const state = randomBytes(24).toString('hex');
      addCookie(res, laxCookie('oauth_state', `${name}.${state}`, 600));
      return redirect(res, `${P.authUrl}?${new URLSearchParams({ client_id: oauth[name].id, redirect_uri: callback,
        response_type: 'code', scope: P.scope, state, prompt: 'select_account' })}`);
    });
    on('GET', `/api/auth/${name}/callback`, async ({ req, res, url }) => {
      addCookie(res, laxCookie('oauth_state', '', 0));
      const back = (code) => redirect(res, `/#/login?oauth=${code}`);
      if (url.searchParams.get('error')) return back('denied');
      // The state proves this callback answers a sign-in started from this browser.
      if (!url.searchParams.get('state') || readCookie(req, 'oauth_state') !== `${name}.${url.searchParams.get('state')}`) return back('state');
      let who;
      try {
        const tok = await (await oauthFetch(P.tokenUrl, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ client_id: oauth[name].id, client_secret: oauth[name].secret, code: url.searchParams.get('code') || '',
            redirect_uri: callback, grant_type: 'authorization_code' }) })).json();
        if (!tok.access_token) throw new Error(tok.error || 'no access token');
        who = await P.profile(tok.access_token, oauthFetch);
      } catch (err) { console.error(`${name} sign-in failed: ${err.message}`); return back('failed'); }
      if (!who.sub) return back('failed');
      if (!who.email || !who.verified) return back('unverified');
      const email = who.email.toLowerCase();
      const linked = q('SELECT user_id FROM oauth_accounts WHERE provider = ? AND subject = ?').get(name, who.sub);
      const user = linked ? q('SELECT * FROM users WHERE id = ?').get(linked.user_id) : q('SELECT * FROM users WHERE email = ?').get(email);
      if (user) {
        if (user.suspended_at) return back('suspended');
        if (!linked) {
          q('INSERT INTO oauth_accounts (provider, subject, user_id, created_at) VALUES (?, ?, ?, ?)').run(name, who.sub, user.id, Date.now());
          // Never verified: whoever set that password didn't prove they own the email, so it stops working.
          if (!user.email_verified_at) {
            q("UPDATE users SET email_verified_at = ?, pw = '', badge = ? WHERE id = ?").run(Date.now(), domainMatch(user.email, user.website) ? 1 : 0, user.id);
            q('DELETE FROM sessions WHERE user_id = ?').run(user.id);
          }
        }
        newSession(res, user.id);
        return redirect(res, '/#/feed');
      }
      const token = randomBytes(32).toString('hex');
      q('DELETE FROM oauth_pending WHERE expires < ?').run(Date.now());
      q('INSERT INTO oauth_pending (token, provider, subject, email, name, expires) VALUES (?, ?, ?, ?, ?, ?)')
        .run(sha(token), name, who.sub, email, str(who.name, 80), Date.now() + 30 * 60e3);
      addCookie(res, laxCookie('oauth_pending', token, 1800));
      return redirect(res, `/#/join?via=${name}`);
    });
  }

  on('GET', '/api/auth/pending', ({ req }) => {
    const p = pendingOAuth(req);
    return p ? { provider: p.provider, email: p.email, name: p.name } : {};
  });
  on('POST', '/api/auth/pending/cancel', ({ req, res }) => {
    const p = pendingOAuth(req);
    if (p) q('DELETE FROM oauth_pending WHERE token = ?').run(p.token);
    addCookie(res, laxCookie('oauth_pending', '', 0));
  });

  on('POST', '/api/login', ({ req, body, res }) => {
    const email = str(body.email, 200).toLowerCase();
    limit(`login:${clientIp(req)}`, 30, 15 * 60e3);
    limit(`login:${email}`, 8, 15 * 60e3, { record: false }); // only failures count, so a member can't be locked out by their own logins
    const row = q('SELECT id, pw, suspended_at FROM users WHERE email = ?').get(email);
    if (!row || !checkPw(String(body.password ?? ''), row.pw)) {
      limit(`login:${email}`, 8, 15 * 60e3);
      fail(401, 'Email or password is incorrect.');
    }
    if (row.suspended_at) fail(403, 'This account has been suspended. Contact support if you think this is a mistake.');
    newSession(res, row.id);
    return getUser(row.id);
  });

  on('POST', '/api/logout', ({ req, res }) => {
    const s = sessionUser(req);
    if (s) q('DELETE FROM sessions WHERE token = ?').run(sha(s.token));
    res.setHeader('Set-Cookie', sidCookie('', 0));
  });

  on('POST', '/api/password/forgot', ({ req, body }) => {
    const email = str(body.email, 200).toLowerCase();
    limit(`forgot:${clientIp(req)}`, 10, HOUR);
    limit(`forgot:${email}`, 3, HOUR);
    const u = q('SELECT id FROM users WHERE email = ? AND suspended_at IS NULL').get(email);
    // Same response whether or not the account exists, so this can't be used to check who's a member.
    if (!u) return;
    const token = randomBytes(32).toString('hex');
    q('UPDATE users SET reset_hash = ?, reset_expires = ? WHERE id = ?').run(sha(token), Date.now() + 30 * 60e3, u.id);
    sendEmail(email, 'Reset your Foundry password', `Someone asked to reset the password for your Foundry account. This link works for 30 minutes:\n\n`
      + `${appUrl}/#/reset/${token}\n\nIf it wasn't you, ignore this email. Your password stays the same.`);
  });

  on('POST', '/api/password/reset', ({ body, res }) => {
    const token = str(body.token, 64);
    const password = String(body.password ?? '');
    if (password.length < 8) fail(400, 'Password must be at least 8 characters.');
    const u = /^[a-f0-9]{64}$/.test(token) && q('SELECT id FROM users WHERE reset_hash = ? AND reset_expires > ? AND suspended_at IS NULL')
      .get(sha(token), Date.now());
    if (!u) fail(400, 'This reset link has expired or was already used. Request a new one.');
    setPassword(u.id, password);
    newSession(res, u.id);
    return getUser(u.id);
  });

  const hasPassword = (me) => !!q('SELECT pw FROM users WHERE id = ?').get(me).pw;

  on('POST', '/api/me/password', ({ me, body, res }) => {
    if (hasPassword(me)) checkCurrentPw(me, body.current); // GitHub accounts can set a first password
    if (String(body.password ?? '').length < 8) fail(400, 'New password must be at least 8 characters.');
    setPassword(me, String(body.password));
    newSession(res, me); // keep this device signed in
  }, true);

  on('DELETE', '/api/me', ({ me, body, res }) => {
    if (hasPassword(me)) checkCurrentPw(me, body.password);
    else if (body.confirm !== 'DELETE') fail(400, 'Type DELETE to confirm.');
    leaveCompany(me);
    q('DELETE FROM users WHERE id = ?').run(me); // cascades to profile, posts, messages, connections and photo
    endStreams(me);
    res.setHeader('Set-Cookie', sidCookie('', 0));
  }, true);

  on('POST', '/api/me/leave-company', ({ me }) => {
    if (!q('SELECT company_id FROM users WHERE id = ?').get(me).company_id) fail(400, "You're not on a company.");
    exitCompany(me);
    return getUser(me);
  }, true);

  on('POST', '/api/companies/:id/members/:uid/remove', ({ me, params }) => {
    const cid = Number(params.id);
    const uid = Number(params.uid);
    if (q('SELECT company_id FROM users WHERE id = ?').get(me).company_id !== cid) fail(403, 'Only co-founders can change the team.');
    if (uid === me) fail(400, 'Use "Leave company" to leave.');
    if (q('SELECT company_id FROM users WHERE id = ?').get(uid)?.company_id !== cid) fail(404, 'Not on this team.');
    exitCompany(uid);
    notify(uid, 'cofounder_removed', me);
  }, true);

  // ---- admin: report review ----
  on('GET', '/api/admin/reports', ({ me }) => {
    mustBeAdmin(me);
    return {
      open: q(`SELECT r.id, r.reason, r.details, r.created_at, r.user_id, ru.name AS user_name, ru.email AS user_email,
          ru.headline AS user_headline, r.reporter_id, rp.name AS reporter_name,
          (SELECT count(*) FROM reports x WHERE x.user_id = r.user_id) AS total
        FROM reports r JOIN users ru ON ru.id = r.user_id JOIN users rp ON rp.id = r.reporter_id
        WHERE r.resolved_at IS NULL ORDER BY r.id DESC LIMIT 200`).all(),
      suspended: q('SELECT id, name, email, suspended_at FROM users WHERE suspended_at IS NOT NULL ORDER BY suspended_at DESC').all(),
    };
  }, true);

  on('POST', '/api/admin/reports/:id/dismiss', ({ me, params }) => {
    mustBeAdmin(me);
    q('UPDATE reports SET resolved_at = ? WHERE id = ? AND resolved_at IS NULL').run(Date.now(), params.id);
  }, true);

  on('POST', '/api/admin/users/:id/suspend', ({ me, params }) => {
    mustBeAdmin(me);
    const id = Number(params.id);
    if (id === me || isAdmin(id)) fail(400, "Admins can't be suspended here.");
    if (!q('UPDATE users SET suspended_at = ? WHERE id = ? AND suspended_at IS NULL').run(Date.now(), id).changes) fail(404, 'Member not found.');
    q('DELETE FROM sessions WHERE user_id = ?').run(id);
    endStreams(id);
    q('UPDATE reports SET resolved_at = ? WHERE user_id = ? AND resolved_at IS NULL').run(Date.now(), id);
  }, true);

  on('POST', '/api/admin/users/:id/unsuspend', ({ me, params }) => {
    mustBeAdmin(me);
    q('UPDATE users SET suspended_at = NULL WHERE id = ?').run(params.id);
  }, true);

  on('GET', '/api/me', ({ me }) => ({
    ...getUser(me),
    ...(({ email, email_verified_at, email_notify }) => ({ email, email_verified: !!email_verified_at, email_notify: !!email_notify }))(
      q('SELECT email, email_verified_at, email_notify FROM users WHERE id = ?').get(me)),
    notifications: q('SELECT count(*) n FROM notifications WHERE user_id = ? AND read_at IS NULL').get(me).n,
    requests_left: Math.max(0, weeklyLimit - q('SELECT count(*) n FROM connect_sends WHERE user_id = ? AND created_at > ?').get(me, Date.now() - WEEK).n),
    pending: q(`SELECT count(*) n FROM connections WHERE addressee_id = ? AND status = 'pending'`).get(me).n
      + q('SELECT count(*) n FROM cofounder_invites WHERE invitee_id = ?').get(me).n,
    unread: q('SELECT count(*) n FROM messages WHERE recipient_id = ? AND read_at IS NULL').get(me).n,
    has_password: hasPassword(me),
    sign_in_with: q('SELECT provider FROM oauth_accounts WHERE user_id = ?').all(me).map((r) => r.provider),
    ...(isAdmin(me) && { is_admin: true, open_reports: q('SELECT count(*) n FROM reports WHERE resolved_at IS NULL').get().n }),
  }), true);

  on('PUT', '/api/me', ({ me, body }) => {
    const p = cleanProfile(body);
    const { email, email_verified_at } = q('SELECT email, email_verified_at FROM users WHERE id = ?').get(me);
    q(`UPDATE users SET name=?, headline=?, startup=?, stage=?, role=?, bio=?, website=?, member_type=?, team_goal=?, availability=?,
      badge=? WHERE id=?`).run(p.name, p.headline, p.startup, p.stage, p.role, p.bio, p.website, p.member_type, p.team_goal,
      p.availability, email_verified_at && domainMatch(email, p.website) ? 1 : 0, me);
    saveSkills(me, p);
    syncCompany(me, p);
    return getUser(me);
  }, true);

  // Signed out: finish a pending sign-up. Signed in: verify an account made before sign-up required it.
  on('POST', '/api/verify', ({ req, res, me, body }) => {
    if (!me) {
      const s = pendingSignup(req) || fail(400, 'This sign-up has expired. Please sign up again.');
      limit(`verify:${s.email}`, 20, 24 * HOUR, { record: false }); // per email, across codes and repeat sign-ups
      limit(`verify-ip:${clientIp(req)}`, 60, HOUR);
      if (s.code_expires < Date.now()) fail(400, 'This code has expired. Send a new one.');
      if (s.attempts >= 5) fail(429, 'Too many attempts. Send a new code.');
      // A taken email has no code (code_hash ''), so it fails here exactly like a wrong guess.
      if (sha(`${s.token}:${str(body.code, 10)}`) !== s.code_hash || q('SELECT 1 FROM users WHERE email = ?').get(s.email)) {
        limit(`verify:${s.email}`, 20, 24 * HOUR);
        q('UPDATE signups SET attempts = attempts + 1 WHERE token = ?').run(s.token);
        fail(400, 'That code is not correct.');
      }
      const profile = JSON.parse(s.profile);
      const id = createUser(s.email, '', profile);
      q('UPDATE users SET pw = ?, email_verified_at = ?, badge = ? WHERE id = ?').run(s.pw, Date.now(), domainMatch(s.email, profile.website) ? 1 : 0, id);
      q('DELETE FROM signups WHERE email = ?').run(s.email);
      newSession(res, id);
      addCookie(res, laxCookie('signup', '', 0));
      return getUser(id);
    }
    const u = q('SELECT email, website, email_verified_at, verify_hash, verify_expires, verify_attempts FROM users WHERE id = ?').get(me);
    if (u.email_verified_at) return { ok: true };
    // Cumulative across codes (issueCode resets only the per-code count), so a 6-digit code can't be brute-forced.
    limit(`verify:${me}`, 20, 24 * HOUR, { record: false });
    limit(`verify-ip:${clientIp(req)}`, 60, HOUR);
    if (!u.verify_hash || u.verify_expires < Date.now()) fail(400, 'This code has expired. Send a new one.');
    if (u.verify_attempts >= 5) fail(429, 'Too many attempts. Send a new code.');
    if (sha(`${me}:${str(body.code, 10)}`) !== u.verify_hash) {
      limit(`verify:${me}`, 20, 24 * HOUR);
      q('UPDATE users SET verify_attempts = verify_attempts + 1 WHERE id = ?').run(me);
      fail(400, 'That code is not correct.');
    }
    q('UPDATE users SET email_verified_at = ?, verify_hash = NULL, badge = ? WHERE id = ?')
      .run(Date.now(), domainMatch(u.email, u.website) ? 1 : 0, me);
  });

  on('POST', '/api/verify/resend', ({ req, me }) => {
    if (!me) {
      const s = pendingSignup(req) || fail(400, 'This sign-up has expired. Please sign up again.');
      if (s.code_expires - 14 * 60e3 > Date.now()) fail(429, 'Please wait a minute before requesting another code.');
      limit(`resend:${s.email}`, 10, 24 * HOUR);
      return issueSignupCode(s.token, s.email);
    }
    const u = q('SELECT email_verified_at, verify_expires FROM users WHERE id = ?').get(me);
    if (u.email_verified_at) return { ok: true };
    if (u.verify_expires && u.verify_expires - 14 * 60e3 > Date.now()) fail(429, 'Please wait a minute before requesting another code.');
    limit(`resend:${me}`, 10, 24 * HOUR);
    issueCode(me);
  });

  on('GET', '/api/meta', () => ({
    stages: STAGES, kinds: KINDS, reasons: REPORT_REASONS, weeklyLimit, oauth: providers, teamGoals: TEAM_GOALS, availability: AVAILABILITY, traction: TRACTION,
    skills: q(`SELECT skill, count(*) n FROM user_skills GROUP BY skill ORDER BY n DESC, skill LIMIT 24`).all(),
    needs: q(`SELECT skill, count(*) n FROM user_needs GROUP BY skill ORDER BY n DESC, skill LIMIT 24`).all(),
  }));

  on('GET', '/api/users', ({ me, url }) => {
    const text = str(url.searchParams.get('q'), 80);
    const skill = str(url.searchParams.get('skill'), 40);
    const table = url.searchParams.get('mode') === 'needs' ? 'user_needs' : 'user_skills';
    const who = { founders: `u.member_type = 'founder'`, builders: `u.member_type = 'builder'`,
      recruiting: `u.member_type = 'founder' AND u.team_goal != ''` }[url.searchParams.get('who')] || '1';
    const like = `%${text}%`;
    return q(`SELECT ${USER} FROM users u WHERE u.id != :me AND ${VISIBLE} AND ${who}
      AND (:text = '' OR u.name LIKE :like OR u.startup LIKE :like OR u.headline LIKE :like
           OR EXISTS (SELECT 1 FROM user_skills s WHERE s.user_id = u.id AND s.skill LIKE :like)
           OR EXISTS (SELECT 1 FROM user_needs s WHERE s.user_id = u.id AND s.skill LIKE :like))
      AND (:skill = '' OR EXISTS (SELECT 1 FROM ${table} s WHERE s.user_id = u.id AND s.skill = :skill))
      ORDER BY u.badge DESC, u.created_at DESC LIMIT 60`).all({ me, text, like, skill }).map(pub).map(withRel(me));
  }, true);

  // Rank unconnected founders: they can help with what I need > I can help them > shared skills.
  on('GET', '/api/suggestions', ({ me }) =>
    q(`SELECT * FROM (SELECT ${USER},
        (SELECT group_concat(o.skill, '|') FROM user_skills o JOIN user_needs n ON n.skill = o.skill AND n.user_id = :me WHERE o.user_id = u.id) AS helps_me,
        (SELECT group_concat(n.skill, '|') FROM user_needs n JOIN user_skills o ON o.skill = n.skill AND o.user_id = :me WHERE n.user_id = u.id) AS i_help,
        (SELECT count(*) FROM user_skills a JOIN user_skills b ON b.skill = a.skill AND b.user_id = :me WHERE a.user_id = u.id) AS shared,
        -- a builder and a founder who is recruiting (either direction), or two builders both seeking co-founders
        EXISTS (SELECT 1 FROM users m WHERE m.id = :me AND (
          (m.member_type = 'builder' AND u.team_goal != '') OR (m.team_goal != '' AND u.member_type = 'builder'))) AS team_fit
      FROM users u WHERE u.id != :me AND ${VISIBLE} AND NOT EXISTS (SELECT 1 FROM connections c WHERE
        (c.requester_id = :me AND c.addressee_id = u.id) OR (c.requester_id = u.id AND c.addressee_id = :me)))
      WHERE helps_me IS NOT NULL OR i_help IS NOT NULL OR shared > 0 OR team_fit
      ORDER BY (helps_me IS NOT NULL) * 4 + (i_help IS NOT NULL) * 2 + shared + badge + team_fit * 3 DESC, created_at DESC LIMIT 6`).all({ me })
      .map((r) => ({ ...pub(r), helps_me: split(r.helps_me), i_help: split(r.i_help), shared: r.shared, team_fit: !!r.team_fit })), true);

  on('GET', '/api/users/:id', ({ me, params }) => {
    const u = getUser(params.id) || fail(404, 'Founder not found.');
    if (!active(u.id) && !isAdmin(me)) fail(404, 'Founder not found.');
    const iBlocked = !!q('SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?').get(me, u.id);
    if (!iBlocked && isBlocked(me, u.id)) fail(404, 'Founder not found.');
    const rel = u.id === me ? { status: 'self' } : iBlocked ? { status: 'blocked' } : relation(me, u.id);
    const mine = q('SELECT company_id, member_type FROM users WHERE id = ?').get(me);
    const sameCompany = !!u.company_id && u.company_id === mine.company_id;
    const invited = !!mine.company_id && !!q('SELECT 1 FROM cofounder_invites WHERE company_id = ? AND invitee_id = ?').get(mine.company_id, u.id);
    return {
      ...u, relation: rel, posts: iBlocked ? [] : postsWhere('p.user_id = :uid', { uid: u.id }, me),
      team: u.company_id ? q(`SELECT ${USER} FROM users u WHERE u.company_id = :cid AND u.id != :uid AND ${VISIBLE}`).all({ cid: u.company_id, uid: u.id, me }).map(pub) : [],
      cofounder: u.id === me ? null : sameCompany ? 'same' : invited ? 'invited'
        : mine.member_type === 'founder' && mine.company_id && rel.status === 'connected' ? 'can_invite' : null,
    };
  }, true);

  const toPost = (r) => ({ id: r.post_id, kind: r.kind, body: r.body, created_at: r.posted_at,
    skills: split(r.post_skills), replies: r.reply_count, author: pub(r) });
  function postsWhere(where, args, me) {
    const rels = new Map();
    const rel = (id) => (id === me ? { status: 'self' } : rels.get(id) || rels.set(id, relation(me, id)).get(id));
    const sql = `SELECT p.id AS post_id, p.kind, p.body, p.created_at AS posted_at,
        (SELECT group_concat(skill, '|') FROM post_skills WHERE post_id = p.id) AS post_skills,
        (SELECT count(*) FROM replies WHERE post_id = p.id) AS reply_count, ${USER}
      FROM posts p JOIN users u ON u.id = p.user_id WHERE ${where} ORDER BY p.id DESC LIMIT 60`;
    // node:sqlite rejects named params the statement doesn't use.
    return q(sql).all(Object.fromEntries(Object.entries({ ...args, me }).filter(([k]) => new RegExp(`:${k}\\b`).test(sql))))
      .map(toPost).map((p) => ({ ...p, author: { ...p.author, relation: rel(p.author.id) } }));
  }

  // Asks tagged with a skill I can help with, from someone else.
  const ASK_FOR_ME = `p.kind IN ('Ask', 'Team') AND p.user_id != :me AND EXISTS (SELECT 1 FROM post_skills ps
    JOIN user_skills us ON us.skill = ps.skill AND us.user_id = :me WHERE ps.post_id = p.id)`;

  on('GET', '/api/posts', ({ me, url }) => {
    const scope = url.searchParams.get('scope');
    const kind = KINDS.includes(url.searchParams.get('kind')) ? url.searchParams.get('kind') : '';
    const where = [VISIBLE, kind ? 'p.kind = :kind' : '1',
      scope === 'asks' ? ASK_FOR_ME
        : scope === 'network' ? `(p.user_id = :me OR EXISTS (SELECT 1 FROM connections c WHERE c.status = 'accepted' AND
          ((c.requester_id = :me AND c.addressee_id = p.user_id) OR (c.requester_id = p.user_id AND c.addressee_id = :me))))` : '1'];
    return postsWhere(where.join(' AND '), { kind }, me);
  }, true);

  on('GET', '/api/posts/:id', ({ me, params }) =>
    postsWhere(`p.id = :id AND ${VISIBLE}`, { id: params.id }, me)[0] || fail(404, 'Post not found.'), true);

  on('POST', '/api/posts', ({ me, body }) => {
    const text = str(body.body, 2000);
    if (text.length < 10) fail(400, 'Posts need at least 10 characters.');
    if (!KINDS.includes(body.kind)) fail(400, 'Choose a post type.');
    // Ask/Team posts email up to 50 members, so they need a verified email like connection requests do.
    if (ROUTED.includes(body.kind) && !q('SELECT email_verified_at FROM users WHERE id = ?').get(me).email_verified_at)
      fail(403, `Verify your email before posting ${body.kind === 'Team' ? 'a team post' : 'an Ask'}.`);
    limit(`post:${me}`, 10, HOUR);
    const skills = skillList(body.skills, 3);
    if (ROUTED.includes(body.kind) && !skills.length) fail(400, `Tag your ${body.kind === 'Team' ? 'team post' : 'Ask'} with 1 to 3 skills so the right people see it.`);
    const id = Number(q('INSERT INTO posts (user_id, kind, body, created_at) VALUES (?, ?, ?, ?)').run(me, body.kind, text, Date.now()).lastInsertRowid);
    const ins = q('INSERT INTO post_skills (post_id, skill) VALUES (?, ?)');
    for (const s of skills) ins.run(id, s);
    if (ROUTED.includes(body.kind)) {
      // shortcut: notifies the 50 newest matching founders inline; move to a job queue at scale
      const matches = q(`SELECT DISTINCT u.id FROM users u JOIN user_skills us ON us.user_id = u.id
        JOIN post_skills ps ON ps.skill = us.skill AND ps.post_id = :id
        WHERE u.id != :me AND ${VISIBLE} ORDER BY u.id DESC LIMIT 50`).all({ id, me });
      for (const m of matches) notify(m.id, body.kind === 'Team' ? 'team_match' : 'ask_match', me, id);
    }
    return postsWhere('p.id = :id', { id }, me)[0];
  }, true);

  const toReply = (r) => ({ id: r.reply_id, body: r.reply_body, created_at: r.replied_at, author: pub(r) });
  const visiblePost = (me, id) => {
    const p = q('SELECT id, user_id FROM posts WHERE id = ?').get(id);
    if (!p || isBlocked(me, p.user_id)) fail(404, 'Post not found.');
    return p;
  };

  on('GET', '/api/posts/:id/replies', ({ me, params }) => {
    visiblePost(me, params.id);
    return q(`SELECT r.id AS reply_id, r.body AS reply_body, r.created_at AS replied_at, ${USER}
      FROM replies r JOIN users u ON u.id = r.user_id WHERE r.post_id = :pid AND ${VISIBLE} ORDER BY r.id`)
      .all({ pid: params.id, me }).map(toReply);
  }, true);

  on('POST', '/api/posts/:id/replies', ({ me, params, body }) => {
    const post = visiblePost(me, params.id);
    const text = str(body.body, 1000);
    if (text.length < 2) fail(400, 'Reply is empty.');
    limit(`reply:${me}`, 30, HOUR);
    const id = q('INSERT INTO replies (post_id, user_id, body, created_at) VALUES (?, ?, ?, ?)').run(post.id, me, text, Date.now()).lastInsertRowid;
    if (post.user_id !== me) notify(post.user_id, 'reply', me, post.id);
    return toReply(q(`SELECT r.id AS reply_id, r.body AS reply_body, r.created_at AS replied_at, ${USER}
      FROM replies r JOIN users u ON u.id = r.user_id WHERE r.id = ?`).get(id));
  }, true);

  on('GET', '/api/notifications', ({ me }) =>
    q(`SELECT n.id AS nid, n.type, n.post_id, n.created_at AS at, n.read_at, substr(p.body, 1, 160) AS snippet, ${USER}
      FROM notifications n JOIN users u ON u.id = n.actor_id LEFT JOIN posts p ON p.id = n.post_id
      WHERE n.user_id = :me AND ${VISIBLE} ORDER BY n.id DESC LIMIT 50`).all({ me })
      .map((r) => ({ id: r.nid, type: r.type, post_id: r.post_id, created_at: r.at, read: !!r.read_at, snippet: r.snippet, actor: pub(r) })), true);

  on('POST', '/api/notifications/read', ({ me }) => {
    q('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(Date.now(), me);
  }, true);

  on('POST', '/api/me/email-notifications', ({ me, body }) => {
    q('UPDATE users SET email_notify = ? WHERE id = ?').run(body.on ? 1 : 0, me);
  }, true);

  on('PUT', '/api/me/focus', ({ me, body }) => {
    const focus = str(body.focus, 140);
    q('UPDATE users SET focus = ?, focus_at = ? WHERE id = ?').run(focus, focus ? Date.now() : null, me);
    return getUser(me);
  }, true);

  on('PUT', '/api/me/photo', ({ me, raw }) => {
    const mime = sniffImage(raw) || fail(415, 'Upload a JPEG, PNG or WebP image.');
    q('INSERT OR REPLACE INTO photos (user_id, mime, data, updated_at) VALUES (?, ?, ?, ?)').run(me, mime, raw, Date.now());
    return getUser(me);
  }, true, { raw: true });

  on('DELETE', '/api/me/photo', ({ me }) => { q('DELETE FROM photos WHERE user_id = ?').run(me); }, true);

  on('GET', '/api/photos/:id', ({ me, params, res }) => {
    const p = q('SELECT mime, data FROM photos WHERE user_id = ?').get(params.id);
    if (!p || isBlocked(me, Number(params.id)) || (!active(Number(params.id)) && !isAdmin(me))) fail(404, 'Not found.');
    // URLs carry ?v=updated_at, so the image can be cached for good.
    res.writeHead(200, { 'Content-Type': p.mime, 'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" });
    res.end(p.data);
    return STREAM;
  }, true);

  on('GET', '/api/companies/:id', ({ me, params }) => {
    const c = q('SELECT * FROM companies WHERE id = ?').get(params.id) || fail(404, 'Company not found.');
    const members = q(`SELECT ${USER} FROM users u WHERE u.company_id = :cid AND ${VISIBLE} ORDER BY u.created_at`)
      .all({ cid: c.id, me }).map(pub).map(withRel(me));
    if (!members.length) fail(404, 'Company not found.');
    return { ...c, members, posts: postsWhere(`u.company_id = :cid AND ${VISIBLE}`, { cid: c.id }, me) };
  }, true);

  on('POST', '/api/users/:id/cofounder', ({ me, params }) => {
    const other = Number(params.id);
    const mine = q('SELECT company_id, member_type FROM users WHERE id = ?').get(me);
    if (mine.member_type !== 'founder' || !mine.company_id) fail(400, 'Only founders can invite co-founders.');
    if (relation(me, other).status !== 'connected' || !active(other)) fail(403, 'You can only invite people you are connected with.');
    if (q('SELECT company_id FROM users WHERE id = ?').get(other).company_id === mine.company_id) fail(409, 'Already on your team.');
    if (q('SELECT 1 FROM cofounder_invites WHERE company_id = ? AND invitee_id = ?').get(mine.company_id, other)) fail(409, 'Invite already sent.');
    q('INSERT INTO cofounder_invites (company_id, inviter_id, invitee_id, created_at) VALUES (?, ?, ?, ?)').run(mine.company_id, me, other, Date.now());
    notify(other, 'cofounder_invite', me);
  }, true);

  on('GET', '/api/cofounder-invites', ({ me }) =>
    q(`SELECT i.id AS iid, c.id AS cid, c.name AS cname, c.stage AS cstage, ${USER}
      FROM cofounder_invites i JOIN companies c ON c.id = i.company_id JOIN users u ON u.id = i.inviter_id
      WHERE i.invitee_id = :me AND ${VISIBLE} ORDER BY i.id DESC`).all({ me })
      .map((r) => ({ id: r.iid, company: { id: r.cid, name: r.cname, stage: r.cstage }, inviter: pub(r) })), true);

  on('POST', '/api/cofounder-invites/:id/accept', ({ me, params }) => {
    const inv = q('SELECT * FROM cofounder_invites WHERE id = ? AND invitee_id = ?').get(params.id, me) || fail(404, 'Invite not found.');
    // Re-check what made the invite valid: inviter still on the company, still connected (block disconnects), both active.
    if (q('SELECT company_id FROM users WHERE id = ?').get(inv.inviter_id)?.company_id !== inv.company_id
      || relation(me, inv.inviter_id).status !== 'connected' || !active(inv.inviter_id) || !active(me)) {
      q('DELETE FROM cofounder_invites WHERE id = ?').run(inv.id);
      fail(404, 'Invite not found.');
    }
    joinCompany(me, inv.company_id);
    notify(inv.inviter_id, 'cofounder_joined', me);
    return getUser(me);
  }, true);

  on('POST', '/api/cofounder-invites/:id/decline', ({ me, params }) => {
    if (!q('DELETE FROM cofounder_invites WHERE id = ? AND invitee_id = ?').run(params.id, me).changes) fail(404, 'Invite not found.');
  }, true);

  on('GET', '/api/events', ({ me, req, res }) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', ...HEADERS });
    res.write(': connected\n\n');
    if (!streams.has(me)) streams.set(me, new Set());
    streams.get(me).add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => {
      clearInterval(ping);
      streams.get(me)?.delete(res);
      if (!streams.get(me)?.size) streams.delete(me);
    });
    return STREAM;
  }, true);

  on('DELETE', '/api/posts/:id', ({ me, params }) => {
    if (!q('DELETE FROM posts WHERE id = ? AND user_id = ?').run(params.id, me).changes) fail(404, 'Post not found.');
  }, true);

  on('POST', '/api/users/:id/connect', ({ me, params, body }) => {
    const other = Number(params.id);
    if (other === me) fail(400, 'You cannot connect with yourself.');
    if (!active(other) || isBlocked(me, other)) fail(404, 'Founder not found.');
    const c = findConn(me, other);
    // They already asked me (even if I declined earlier): connecting back accepts it.
    if (c && c.requester_id === other && c.status !== 'accepted') {
      q(`UPDATE connections SET status = 'accepted' WHERE id = ?`).run(c.id);
      notify(other, 'connect_accepted', me);
      return relation(me, other);
    }
    if (c) fail(409, 'A request already exists.');
    if (!q('SELECT email_verified_at FROM users WHERE id = ?').get(me).email_verified_at)
      fail(403, 'Verify your email before sending connection requests.');
    const note = str(body.note, 300);
    if (note.length < 20) fail(400, 'Add a short note (at least 20 characters) explaining why you want to connect.');
    // Counted from an append-only log, so withdrawing a request doesn't refund it.
    const sent = q('SELECT count(*) n FROM connect_sends WHERE user_id = ? AND created_at > ?').get(me, Date.now() - WEEK).n;
    if (sent >= weeklyLimit) fail(429, `You've reached ${weeklyLimit} requests this week. Your limit resets 7 days after each request.`);
    const askId = body.ask_id ? Number(body.ask_id) : null;
    if (askId && !q(`SELECT 1 FROM posts WHERE id = ? AND user_id = ? AND kind IN ('Ask', 'Team')`).get(askId, other)) fail(400, 'That post was not found.');
    q(`INSERT INTO connections (requester_id, addressee_id, status, note, ask_id, created_at) VALUES (?, ?, 'pending', ?, ?, ?)`)
      .run(me, other, note, askId, Date.now());
    q('INSERT INTO connect_sends (user_id, created_at) VALUES (?, ?)').run(me, Date.now());
    notify(other, 'connect_request', me, askId);
    return relation(me, other);
  }, true);

  on('POST', '/api/connections/:id/accept', ({ me, params }) => {
    const c = q(`SELECT requester_id FROM connections WHERE id = ? AND addressee_id = ? AND status = 'pending'`).get(params.id, me)
      || fail(404, 'Request not found.');
    q(`UPDATE connections SET status = 'accepted' WHERE id = ?`).run(params.id);
    notify(c.requester_id, 'connect_accepted', me);
  }, true);

  // Kept (not deleted) so the requester can't immediately re-send, and so response rate counts it.
  on('POST', '/api/connections/:id/decline', ({ me, params }) => {
    if (!q(`UPDATE connections SET status = 'declined' WHERE id = ? AND addressee_id = ? AND status = 'pending'`).run(params.id, me).changes)
      fail(404, 'Request not found.');
  }, true);

  on('POST', '/api/connections/:id/withdraw', ({ me, params }) => {
    // A declined row stays (so the decline sticks) but answers the same as a withdraw, keeping the decline silent.
    if (q(`SELECT 1 FROM connections WHERE id = ? AND requester_id = ? AND status = 'declined'`).get(params.id, me)) return;
    if (!q(`DELETE FROM connections WHERE id = ? AND requester_id = ? AND status = 'pending'`).run(params.id, me).changes)
      fail(404, 'Request not found.');
  }, true);

  on('POST', '/api/users/:id/block', ({ me, params }) => {
    const other = Number(params.id);
    if (other === me || !getUser(other)) fail(404, 'Founder not found.');
    q('INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)').run(me, other, Date.now());
    q('DELETE FROM connections WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)').run(me, other, other, me);
    q('DELETE FROM cofounder_invites WHERE (inviter_id = ? AND invitee_id = ?) OR (inviter_id = ? AND invitee_id = ?)').run(me, other, other, me);
  }, true);

  on('POST', '/api/users/:id/unblock', ({ me, params }) => {
    q('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?').run(me, params.id);
  }, true);

  on('GET', '/api/blocks', ({ me }) =>
    q(`SELECT ${USER} FROM blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = ? ORDER BY b.created_at DESC`).all(me).map(pub), true);

  on('POST', '/api/users/:id/report', ({ me, params, body }) => {
    const other = Number(params.id);
    if (other === me || !getUser(other)) fail(404, 'Founder not found.');
    if (!REPORT_REASONS.includes(body.reason)) fail(400, 'Choose a reason.');
    // shortcut: reports are stored for manual review; no admin UI yet
    q('INSERT INTO reports (reporter_id, user_id, reason, details, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(me, other, body.reason, str(body.details, 1000), Date.now());
  }, true);

  on('GET', '/api/connections', ({ me }) => {
    const rows = q(`SELECT c.id AS cid, c.requester_id, c.status, c.note, c.created_at AS since,
        c.ask_id, substr(ap.body, 1, 160) AS ask_snippet, ${USER}
      FROM connections c JOIN users u ON u.id = CASE WHEN c.requester_id = :me THEN c.addressee_id ELSE c.requester_id END
      LEFT JOIN posts ap ON ap.id = c.ask_id
      WHERE (c.requester_id = :me OR c.addressee_id = :me) AND u.suspended_at IS NULL ORDER BY c.id DESC`).all({ me });
    const item = (r) => ({ id: r.cid, note: r.note, since: r.since, user: pub(r), ask: r.ask_id ? { id: r.ask_id, snippet: r.ask_snippet } : null });
    return {
      incoming: rows.filter((r) => r.status === 'pending' && r.requester_id !== me).map(item),
      outgoing: rows.filter((r) => r.status !== 'accepted' && r.requester_id === me).map(item),
      connected: rows.filter((r) => r.status === 'accepted').map(item),
    };
  }, true);

  on('GET', '/api/threads', ({ me }) =>
    q(`SELECT ${USER}, m.body AS last_body, m.created_at AS last_at, m.sender_id AS last_sender,
        (SELECT count(*) FROM messages WHERE sender_id = u.id AND recipient_id = :me AND read_at IS NULL) AS unread
      FROM connections c
      JOIN users u ON u.id = CASE WHEN c.requester_id = :me THEN c.addressee_id ELSE c.requester_id END
      LEFT JOIN messages m ON m.id = (SELECT max(id) FROM messages WHERE
        (sender_id = :me AND recipient_id = u.id) OR (sender_id = u.id AND recipient_id = :me))
      WHERE c.status = 'accepted' AND (c.requester_id = :me OR c.addressee_id = :me) AND u.suspended_at IS NULL
      ORDER BY coalesce(m.id, 0) DESC, u.name`).all({ me })
      .map((r) => ({ user: pub(r), last_body: r.last_body, last_at: r.last_at, last_mine: r.last_sender === me, unread: r.unread })), true);

  const mustBeConnected = (me, other) => {
    if (relation(me, other).status !== 'connected' || !active(other)) fail(403, 'You can only message founders you are connected with.');
  };

  on('GET', '/api/messages/:id', ({ me, params }) => {
    const other = Number(params.id);
    mustBeConnected(me, other);
    q('UPDATE messages SET read_at = ? WHERE sender_id = ? AND recipient_id = ? AND read_at IS NULL').run(Date.now(), other, me);
    return {
      user: getUser(other),
      messages: q(`SELECT id, sender_id, body, created_at FROM messages WHERE
        (sender_id = :me AND recipient_id = :o) OR (sender_id = :o AND recipient_id = :me) ORDER BY id DESC LIMIT 200`)
        .all({ me, o: other }).reverse().map((m) => ({ ...m, mine: m.sender_id === me })),
    };
  }, true);

  on('POST', '/api/messages/:id', ({ me, params, body }) => {
    const other = Number(params.id);
    mustBeConnected(me, other);
    const text = str(body.body, 4000);
    if (!text) fail(400, 'Message is empty.');
    const { lastInsertRowid: id } = q('INSERT INTO messages (sender_id, recipient_id, body, created_at) VALUES (?, ?, ?, ?)').run(me, other, text, Date.now());
    push(other, 'message', { from: me });
    push(me, 'message', { from: other }); // the sender's other tabs
    // One email per unread streak, not one per message.
    if (q('SELECT count(*) n FROM messages WHERE sender_id = ? AND recipient_id = ? AND read_at IS NULL').get(me, other).n === 1) {
      const sender = getUser(me);
      emailIfAway(other, `New message from ${sender.name}`, `${sender.name} (${sender.startup}) sent you a message on Foundry.`);
    }
    return { id: Number(id), sender_id: me, body: text, created_at: Date.now(), mine: true };
  }, true);

  // ---- server ----
  function send(res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...HEADERS });
    res.end(JSON.stringify(data));
  }

  async function readBody(req, limit) {
    if (Number(req.headers['content-length']) > limit * 10) { req.destroy(); fail(413, 'Request too large.'); }
    const chunks = [];
    let size = 0;
    // Drain oversized bodies before replying, so the client gets the 413 instead of a reset connection.
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit * 10) { req.destroy(); break; }
      if (size <= limit) chunks.push(chunk);
    }
    if (size > limit) fail(413, limit > 64_000 ? 'That image is too large (max 2 MB).' : 'Request too large.');
    return Buffer.concat(chunks);
  }
  async function readJson(req) {
    const raw = (await readBody(req, 64_000)).toString('utf8');
    try { return raw ? JSON.parse(raw) : {}; } catch { fail(400, 'Invalid JSON.'); }
  }

  async function serveStatic(pathname, res) {
    const file = path.normalize(path.join(publicDir, pathname === '/' ? 'index.html' : pathname));
    if (!file.startsWith(publicDir + path.sep)) { res.writeHead(403).end(); return; }
    try {
      const data = await readFile(file);
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', ...HEADERS });
      res.end(data);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
    }
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith('/api/')) return serveStatic(url.pathname, res);
    try {
      const route = routes.find((r) => r.method === req.method && r.re.test(url.pathname)) || fail(404, 'Not found.');
      let body = {};
      let raw = null;
      const type = req.headers['content-type'] || '';
      if (route.raw) {
        // Image uploads: a non-form content type still forces a CORS preflight, so cross-site posts are blocked.
        if (!/^image\/(png|jpeg|webp)$/.test(type)) fail(415, 'Upload a JPEG, PNG or WebP image.');
        raw = await readBody(req, PHOTO_MAX);
      } else if (req.method !== 'GET') {
        // JSON-only writes + SameSite=Strict cookie block cross-site form posts.
        if (!type.startsWith('application/json')) fail(415, 'JSON required.');
        body = await readJson(req);
      }
      const s = sessionUser(req);
      if (route.auth && !s) fail(401, 'Please sign in.');
      const params = url.pathname.match(route.re).groups || {};
      const out = await route.fn({ req, res, url, params, body, raw, me: s?.id });
      if (out !== STREAM) send(res, 200, out ?? { ok: true });
    } catch (e) {
      if (e.status) send(res, e.status, { error: e.message });
      else { console.error(e); send(res, 500, { error: 'Something went wrong.' }); }
    }
  });

  migrateCompanies();
  q('DELETE FROM sessions WHERE created_at < ?').run(Date.now() - 2592e6);
  if (seed && !q('SELECT 1 FROM users LIMIT 1').get()) seedDemo({ createUser, q, joinCompany });
  return { server, db };
}

function seedDemo({ createUser, q, joinCompany }) {
  const pw = 'foundry-demo-2026'; // demo-only password, documented in README
  const people = [
    ['maya@helix.dev', 'Maya Chen', 'CEO', 'Helix Labs', 'Seed', 'Building infrastructure for clinical trial data pipelines',
      'Former data platform lead at a top-5 pharma. We help trial sponsors cut data reconciliation from weeks to hours. 14 paying customers.',
      ['Data engineering', 'Healthcare', 'Enterprise sales', 'Fundraising'], ['Machine learning', 'Hiring']],
    ['dev@ledgerline.io', 'Dev Malhotra', 'CTO', 'Ledgerline', 'Series A', 'Real-time reconciliation for B2B payments',
      'Second-time founder (first exit 2022). Leading a 22-person engineering team building ledger infrastructure for mid-market finance teams.',
      ['Distributed systems', 'Fintech', 'Hiring', 'Go'], ['Enterprise sales', 'Pricing']],
    ['sara@northwind.ag', 'Sara Okafor', 'CEO', 'Northwind Agro', 'Pre-seed', 'Soil analytics for smallholder farms in West Africa',
      'Agronomist turned founder. Running pilots with 3 cooperatives across 1,200 farms. Looking for hardware and supply-chain operators.',
      ['Agritech', 'Hardware', 'Operations', 'Go-to-market'], ['Manufacturing', 'Fundraising']],
    ['tomas@quill.so', 'Tomás Rivera', 'Founder', 'Quill', 'Bootstrapped', 'Contract review for small legal teams, profitable since month 9',
      'Ex-litigator, self-taught engineer. $38k MRR, team of four, no outside capital. Happy to talk pricing and bootstrapping.',
      ['Product design', 'Pricing', 'Legal tech', 'TypeScript'], ['Enterprise sales', 'Hiring']],
    ['amara@gridcell.energy', 'Amara Lind', 'Co-founder', 'Gridcell', 'Seed', 'Battery storage scheduling for commercial buildings',
      'PhD in power systems. We optimize when buildings charge and discharge storage to cut demand charges by 20-30%.',
      ['Climate tech', 'Machine learning', 'Fundraising', 'Hardware'], ['Enterprise sales', 'Go-to-market']],
    ['kenji@tessellate.ai', 'Kenji Watanabe', 'CEO', 'Tessellate', 'Series A', 'Computer vision QA for electronics manufacturing',
      'Deployed in 9 factories across Japan and Vietnam. Previously ran manufacturing ops at a contract manufacturer for 8 years.',
      ['Machine learning', 'Manufacturing', 'Enterprise sales', 'Operations'], ['Fundraising', 'Healthcare']],
    ['lena@cartograph.app', 'Lena Fischer', 'CEO', 'Cartograph', 'Idea', 'Validating a planning tool for multi-site retail operators',
      '20 customer interviews in, prototype in testing with two regional chains. Looking for a technical co-founder with B2B SaaS experience.',
      ['Go-to-market', 'Customer research', 'Retail', 'Product design'], ['TypeScript', 'Distributed systems', 'Fundraising']],
  ];
  people.push(
    ['priya@nair.dev', 'Priya Nair', 'Engineer', '', '', 'Ex-payments engineer looking for a commercial co-founder in B2B fintech',
      'Seven years building payment rails at two scale-ups. Leaving in January to start something in finance automation. I want a co-founder who owns sales and customers.',
      ['Distributed systems', 'TypeScript', 'Fintech'], ['Go-to-market', 'Enterprise sales'], 'builder', 'Looking for a co-founder', 'Full-time within 3 months'],
    ['marcus.bell@fastmail.com', 'Marcus Bell', 'Operator', '', '', 'Supply chain operator ready to join an early hardware or climate team',
      'Ran operations for a 300-person contract manufacturer and scaled two product lines to 50k units. Looking to join a founding team as the operations lead.',
      ['Operations', 'Manufacturing', 'Hardware'], ['Fundraising', 'Product design'], 'builder', 'Looking to join a founding team', 'Full-time now'],
  );
  people.push(['omar@gridcell.energy', 'Omar Haddad', 'CTO', 'Gridcell', 'Seed', 'Building the scheduling engine behind Gridcell',
    'Controls engineer, previously built demand-response software for a national grid operator. Co-founded Gridcell with Amara in 2025.',
    ['Machine learning', 'Distributed systems', 'Climate tech'], ['Enterprise sales', 'Hiring']]);
  const goals = { 'sara@northwind.ag': 'Hiring a founding team', 'lena@cartograph.app': 'Looking for a co-founder' };
  const now = Date.now();
  const ids = people.map(([email, name, role, startup, stage, headline, bio, skills, needs, member_type = 'founder', team_goal = goals[email] || '', availability = '']) => {
    // Lena and the builders have no company website, so they're email-verified but without the badge.
    const website = email.startsWith('lena') || member_type === 'builder' ? '' : `https://${email.split('@')[1]}`;
    const id = createUser(email, pw, { name, role, startup, stage, headline, bio, skills, needs, website, member_type, team_goal, availability });
    q('UPDATE users SET email_verified_at = ?, badge = ? WHERE id = ?').run(now, domainMatch(email, website) ? 1 : 0, id);
    return id;
  });
  const posts = [
    [0, 'Milestone', 'Closed our seed round: $4.2M to expand from oncology into cardiology trials. Most useful thing we did: sending investors a monthly update for 9 months before we raised.', 26],
    [1, 'Hiring', 'Hiring two senior backend engineers (Go, Postgres, anything ledger-adjacent). Remote within ±3h of CET. Message me if you know someone who has built money-movement systems.', 20],
    [2, 'Ask', 'Looking for intros to anyone who has manufactured low-cost sensors at 10k+ unit volumes. We are about to move off dev boards and want to avoid the obvious mistakes.', 14],
    [3, 'Insight', 'We raised prices 40% on new customers last quarter. Churn didn’t move, conversion dropped 6%. Net revenue per lead up 31%. Most founders are underpriced, including us a year ago.', 9],
    [5, 'Update', 'Q3: defect escape rate down 62% at our largest customer site. Expanding to a second line next month. Biggest lesson: plant managers buy on uptime, not on accuracy.', 5],
    [6, 'Ask', 'Retail ops founders: how did you get your first 10 multi-site customers to commit before the product was finished? Design partner agreements, LOIs, paid pilots?', 2],
    [7, 'Team', 'Looking for a commercial co-founder for a finance-automation company. I bring the payments infrastructure; you bring enterprise sales and customer obsession. Full-time from January.', 1],
  ];
  joinCompany(ids[9], q('SELECT company_id FROM users WHERE id = ?').get(ids[4]).company_id); // Omar joins Amara at Gridcell
  const traction = [
    [0, '$50k–250k MRR', '6–15 people', '$2M–10M raised'], [1, '$250k+ MRR', '16–50 people', '$10M+ raised'],
    [2, 'Pre-revenue', '2–5 people', 'Under $500k raised'], [3, '$10k–50k MRR', '2–5 people', 'Bootstrapped'],
    [4, 'Under $10k MRR', '2–5 people', '$500k–2M raised'], [5, '$250k+ MRR', '16–50 people', '$10M+ raised'],
    [6, 'Pre-revenue', '1 person', 'Bootstrapped'],
  ];
  for (const [i, ...t] of traction)
    q('UPDATE companies SET revenue = ?, team_size = ?, raised = ? WHERE id = (SELECT company_id FROM users WHERE id = ?)').run(...t, ids[i]);
  const focus = [[0, 'Hiring a VP Sales for EU pharma accounts', 30], [2, 'Choosing a contract manufacturer for our first 2k sensors', 50],
    [5, 'Rolling out our second production line in Hai Phong', 120], [6, 'Finding a technical co-founder', 10],
    [7, 'Validating three finance-automation ideas with CFOs', 4]];
  for (const [i, text, h] of focus) q('UPDATE users SET focus = ?, focus_at = ? WHERE id = ?').run(text, now - h * 3600e3, ids[i]);
  const postIds = posts.map(([i, kind, body, h]) =>
    q('INSERT INTO posts (user_id, kind, body, created_at) VALUES (?, ?, ?, ?)').run(ids[i], kind, body, now - h * 3600e3).lastInsertRowid);
  const tag = q('INSERT INTO post_skills (post_id, skill) VALUES (?, ?)');
  for (const s of ['Hardware', 'Manufacturing', 'Operations']) tag.run(postIds[2], s);
  for (const s of ['Go-to-market', 'Enterprise sales']) tag.run(postIds[5], s);
  for (const s of ['Enterprise sales', 'Go-to-market']) tag.run(postIds[6], s);
  const reply = q('INSERT INTO replies (post_id, user_id, body, created_at) VALUES (?, ?, ?, ?)');
  reply.run(postIds[2], ids[5], 'Lock your BOM before you get quotes, and budget for a second EVT run. Happy to share our CM checklist.', now - 12 * 3600e3);
  reply.run(postIds[5], ids[3], 'Paid pilots with a clear success metric. Free design partners churned on us every time.', now - 3600e3);
  reply.run(postIds[0], ids[4], 'The monthly-update-before-raising approach is underrated. Congrats.', now - 20 * 3600e3);
  q(`INSERT INTO connections (requester_id, addressee_id, status, note, created_at) VALUES (?, ?, 'accepted', '', ?)`).run(ids[0], ids[4], now);
  q(`INSERT INTO connections (requester_id, addressee_id, status, note, created_at) VALUES (?, ?, 'pending', ?, ?)`)
    .run(ids[5], ids[0], 'Saw your work on enterprise pharma sales, would value comparing notes on long procurement cycles.', now);
  const notif = q('INSERT INTO notifications (user_id, type, actor_id, post_id, created_at) VALUES (?, ?, ?, ?, ?)');
  notif.run(ids[0], 'reply', ids[4], postIds[0], now - 20 * 3600e3);
  notif.run(ids[0], 'connect_request', ids[5], null, now);
  notif.run(ids[0], 'ask_match', ids[6], postIds[5], now - 2 * 3600e3);
  const conn = q('INSERT INTO connections (requester_id, addressee_id, status, note, created_at) VALUES (?, ?, ?, ?, ?)');
  conn.run(ids[2], ids[5], 'accepted', 'Would love to learn how you scaled factory deployments.', now - 9 * 864e5);
  conn.run(ids[6], ids[5], 'declined', 'Looking for advice on retail ops tooling and enterprise pilots.', now - 6 * 864e5);
  conn.run(ids[3], ids[5], 'pending', 'Interested in how you price enterprise contracts for factories.', now - 2 * 864e5);
  conn.run(ids[1], ids[3], 'accepted', 'Your pricing post was great. Would like to compare notes.', now - 4 * 864e5);
  conn.run(ids[4], ids[9], 'accepted', 'Co-founders.', now - 300 * 864e5);
  conn.run(ids[8], ids[2], 'accepted', 'Scaled two hardware lines to 50k units, would love to hear about Northwind.', now - 3 * 864e5);
  q('INSERT INTO cofounder_invites (company_id, inviter_id, invitee_id, created_at) VALUES ((SELECT company_id FROM users WHERE id = ?), ?, ?, ?)')
    .run(ids[2], ids[2], ids[8], now - 864e5);
  q('INSERT INTO notifications (user_id, type, actor_id, post_id, created_at) VALUES (?, ?, ?, NULL, ?)').run(ids[8], 'cofounder_invite', ids[2], now - 864e5);
  q('INSERT INTO messages (sender_id, recipient_id, body, created_at) VALUES (?, ?, ?, ?)')
    .run(ids[4], ids[0], 'Congrats on the round. Free for 20 minutes next week to talk about how you structured investor updates?', now - 3600e3);
}

if (onDisk && process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  const prod = process.env.NODE_ENV === 'production';
  if (prod) {
    // Refuse to start a live server that would print codes to the console or send cookies over plain HTTP.
    // DB_PATH must point at a persistent volume, or every redeploy starts from an empty database.
    const missing = ['APP_URL', 'RESEND_API_KEY', 'MAIL_FROM', 'DB_PATH'].filter((k) => !process.env[k]);
    if (missing.length) { console.error(`Set ${missing.join(', ')} before running in production.`); process.exit(1); }
    if (!process.env.APP_URL.startsWith('https://')) { console.error('APP_URL must start with https:// in production.'); process.exit(1); }
  }
  createApp({ dbPath: process.env.DB_PATH, seed: !prod }).server.listen(port, () => console.log(`Foundry running at http://localhost:${port}`));
}
