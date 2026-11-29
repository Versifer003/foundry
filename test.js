import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, domainMatch } from './server.js';

// Email sign-up creates no account until the emailed code is entered, so do both steps.
const signUp = async (c, codes, body) => {
  const r = await c('POST', '/api/signup', body);
  return r.data?.pending ? c('POST', '/api/verify', { code: codes[body.email.toLowerCase()] }) : r;
};

test('domainMatch', () => {
  assert.equal(domainMatch('a@helix.dev', 'https://www.helix.dev'), true);
  assert.equal(domainMatch('a@eu.helix.dev', 'https://helix.dev/about'), true);
  assert.equal(domainMatch('a@gmail.com', 'https://gmail.com'), false);
  assert.equal(domainMatch('a@helix.dev', 'https://other.dev'), false);
  assert.equal(domainMatch('a@helix.dev', ''), false);
});

test('verify, match, connect, decline, block, quota', async (t) => {
  const codes = {}, emails = [];
  const { server } = createApp({ dbPath: ':memory:', seed: false, weeklyLimit: 2, sendCode: (email, code) => { codes[email] = code; },
    sendEmail: (to, subject) => emails.push({ to, subject }) });
  await new Promise((r) => server.listen(0, r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://localhost:${server.address().port}`;

  const client = () => {
    let cookie = '';
    return async (method, path, body) => {
      const res = await fetch(base + path, {
        method, headers: { 'Content-Type': 'application/json', cookie },
        body: body && JSON.stringify(body),
      });
      cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie;
      return { status: res.status, data: await res.json() };
    };
  };
  const profile = (name, skills, needs, website = '') => ({
    email: `${name}@${name}.io`, password: 'longpassword', name, role: 'CEO', startup: `${name} Inc`, stage: 'Seed', website,
    headline: 'Building something real', bio: 'A bio that is long enough to pass the forty character minimum.', skills, needs,
  });
  const note = 'Would value comparing notes on hiring.';

  const a = client(), b = client(), c = client(), d = client();
  assert.equal((await a('POST', '/api/signup', profile('ann', 'Fintech', ''))).status, 400); // needs required

  // No account until the emailed code is entered
  assert.deepEqual((await a('POST', '/api/signup', profile('ann', 'Fintech, Go', 'Hiring', 'https://ann.io'))).data, { pending: true, email: 'ann@ann.io' });
  assert.equal((await a('GET', '/api/me')).status, 401);
  assert.equal((await a('POST', '/api/login', { email: 'ann@ann.io', password: 'longpassword' })).status, 401);
  assert.equal((await a('GET', '/api/signup/pending')).data.email, 'ann@ann.io');
  assert.equal((await a('POST', '/api/verify', { code: '000000' === codes['ann@ann.io'] ? '111111' : '000000' })).status, 400);
  const ann = (await a('POST', '/api/verify', { code: codes['ann@ann.io'] })).data;
  assert.equal((await a('GET', '/api/signup/pending')).data.email, null); // used up
  const bob = (await signUp(b, codes, profile('bob', ['Hiring'], ['Go']))).data;
  const cat = (await signUp(c, codes, profile('cat', ['Design'], ['Sales']))).data;
  const dan = (await signUp(d, codes, profile('dan', ['Sales'], ['Design']))).data;
  assert.deepEqual(ann.needs, ['Hiring']);
  assert.equal(ann.verified, true); // ann@ann.io + https://ann.io

  // Signing up with a member's email looks the same as a new email, sends no code, and tells the owner instead
  const e = client();
  delete codes['ann@ann.io'];
  const taken = await e('POST', '/api/signup', profile('ann', 'Sales', 'Go'));
  assert.equal(taken.status, 200);
  assert.deepEqual(taken.data, { pending: true, email: 'ann@ann.io' });
  assert.equal(codes['ann@ann.io'], undefined);
  assert.match(emails.at(-1).subject, /tried to sign up/);
  assert.equal((await e('POST', '/api/verify', { code: '123456' })).data.error, 'That code is not correct.');
  assert.equal((await e('GET', '/api/me')).status, 401);
  assert.equal((await e('POST', '/api/login', { email: 'ann@ann.io', password: 'longpassword' })).status, 200); // ann's own password is untouched

  // Matching: bob offers what ann needs and needs what ann offers
  const sug = (await a('GET', '/api/suggestions')).data;
  assert.equal(sug[0].id, bob.id);
  assert.deepEqual(sug[0].helps_me, ['Hiring']);
  assert.deepEqual(sug[0].i_help, ['Go']);
  assert.equal((await a('GET', '/api/users?skill=go&mode=needs')).data[0].id, bob.id);
  assert.equal((await a('GET', '/api/users?skill=go')).data.length, 0); // nobody else offers Go

  const me = (await a('GET', '/api/me')).data;
  assert.equal(me.email_verified, true);
  assert.equal(me.verified, true); // ann@ann.io + https://ann.io
  assert.equal(me.requests_left, 2);

  // Note required
  assert.equal((await a('POST', `/api/users/${bob.id}/connect`, { note: 'hi' })).status, 400);
  const req = (await a('POST', `/api/users/${bob.id}/connect`, { note })).data;
  assert.equal(req.status, 'outgoing');
  assert.equal((await a('POST', `/api/messages/${bob.id}`, { body: 'hi' })).status, 403);

  // Bob declines: ann still sees pending, bob sees none, ann can't resend
  assert.equal((await b('POST', `/api/connections/${req.id}/decline`, {})).status, 200);
  assert.equal((await a('GET', `/api/users/${bob.id}`)).data.relation.status, 'outgoing');
  assert.equal((await b('GET', `/api/users/${ann.id}`)).data.relation.status, 'none');
  assert.equal((await a('POST', `/api/users/${bob.id}/connect`, { note })).status, 409);
  // Bob changes his mind: connecting back accepts
  assert.equal((await b('POST', `/api/users/${ann.id}/connect`, {})).data.status, 'connected');
  assert.equal((await a('POST', `/api/messages/${bob.id}`, { body: 'Hello Bob' })).status, 200);
  assert.equal((await b('GET', '/api/me')).data.unread, 1);

  // Weekly quota (limit 2 in this test)
  await a('POST', `/api/users/${cat.id}/connect`, { note });
  assert.equal((await a('POST', `/api/users/${dan.id}/connect`, { note })).status, 429);

  // Block: removes connection, hides from search/feed, blocks messaging
  await b('POST', '/api/posts', { kind: 'Hiring', body: 'Hiring a Go engineer now' });
  assert.equal((await a('GET', '/api/posts')).data.length, 1);
  assert.equal((await a('POST', `/api/users/${bob.id}/block`, {})).status, 200);
  assert.equal((await a('GET', '/api/posts')).data.length, 0);
  assert.equal((await b('GET', '/api/users?q=ann')).data.length, 0);
  assert.equal((await b('GET', `/api/users/${ann.id}`)).status, 404);
  assert.equal((await a('GET', `/api/users/${bob.id}`)).data.relation.status, 'blocked');
  assert.equal((await b('POST', `/api/messages/${ann.id}`, { body: 'hi' })).status, 403);
  assert.equal((await b('POST', `/api/users/${ann.id}/connect`, { note })).status, 404);
  assert.equal((await a('GET', '/api/blocks')).data[0].id, bob.id);
  assert.equal((await a('POST', `/api/users/${bob.id}/unblock`, {})).status, 200);
  assert.equal((await a('GET', '/api/blocks')).data.length, 0);

  // Report
  assert.equal((await a('POST', `/api/users/${dan.id}/report`, { reason: 'nope' })).status, 400);
  assert.equal((await a('POST', `/api/users/${dan.id}/report`, { reason: 'Spam or self-promotion' })).status, 200);

  // Unauthenticated access is blocked
  assert.equal((await client()('GET', '/api/posts')).status, 401);
});

test('asks, replies, notifications, email, live events', async (t) => {
  const codes = {}, emails = [];
  const { server } = createApp({ dbPath: ':memory:', seed: false,
    sendCode: (email, code) => { codes[email] = code; }, sendEmail: (to, subject) => emails.push({ to, subject }) });
  await new Promise((r) => server.listen(0, r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://localhost:${server.address().port}`;
  const client = () => {
    let cookie = '';
    const call = async (method, path, body) => {
      const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body && JSON.stringify(body) });
      cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie;
      return { status: res.status, data: await res.json() };
    };
    call.cookie = () => cookie;
    return call;
  };
  const signup = async (c, name, skills, needs) => {
    const u = (await signUp(c, codes, { email: `${name}@${name}.io`, password: 'longpassword', name, role: 'CEO',
      startup: `${name} Inc`, stage: 'Seed', headline: 'Building something real', skills, needs,
      bio: 'A bio that is long enough to pass the forty character minimum.' })).data;
    await c('POST', '/api/verify', { code: codes[`${name}@${name}.io`] });
    return u;
  };
  const a = client(), b = client(), c = client();
  const ann = await signup(a, 'ann', 'Fundraising', 'Hardware');
  const bob = await signup(b, 'bob', 'Hardware', 'Sales');
  await signup(c, 'cat', 'Design', 'Sales');

  // Asks need skill tags, and reach founders with those skills
  assert.equal((await a('POST', '/api/posts', { kind: 'Ask', body: 'Who has scaled hardware production?' })).status, 400);
  const ask = (await a('POST', '/api/posts', { kind: 'Ask', body: 'Who has scaled hardware production?', skills: 'Hardware' })).data;
  assert.deepEqual(ask.skills, ['Hardware']);
  assert.deepEqual((await b('GET', '/api/posts?scope=asks')).data.map((p) => p.id), [ask.id]);
  assert.equal((await c('GET', '/api/posts?scope=asks')).data.length, 0);
  assert.equal((await b('GET', '/api/me')).data.notifications, 1);
  assert.equal((await b('GET', '/api/notifications')).data[0].type, 'ask_match');
  assert.ok(emails.some((e) => e.to === 'bob@bob.io' && /needs help/.test(e.subject))); // bob has no tab open
  assert.equal((await b('GET', '/api/posts?scope=asks')).data[0].author.relation.status, 'none');

  // Replies notify the author
  assert.equal((await b('POST', `/api/posts/${ask.id}/replies`, { body: 'We did 20k units.' })).status, 200);
  assert.equal((await a('GET', `/api/posts/${ask.id}/replies`)).data[0].body, 'We did 20k units.');
  assert.equal((await a('GET', `/api/posts/${ask.id}`)).data.replies, 1);
  assert.equal((await a('GET', '/api/notifications')).data[0].type, 'reply');

  // "I can help": connection request linked to the Ask
  assert.equal((await b('POST', `/api/users/${ann.id}/connect`, { note: 'I can help with hardware scaling.', ask_id: 999 })).status, 400);
  const req = (await b('POST', `/api/users/${ann.id}/connect`, { note: 'I can help with hardware scaling.', ask_id: ask.id })).data;
  assert.equal((await a('GET', '/api/connections')).data.incoming[0].ask.id, ask.id);

  // Ann opens a live stream: she is "online", so no email for the accept she triggers... and bob gets one
  const ctrl = new AbortController();
  const stream = await fetch(`${base}/api/events`, { headers: { cookie: a.cookie() }, signal: ctrl.signal });
  const reader = stream.body.getReader();
  await reader.read(); // ": connected"
  emails.length = 0;
  await a('POST', `/api/connections/${req.id}/accept`, {});
  assert.ok(emails.some((e) => e.to === 'bob@bob.io' && /accepted/.test(e.subject)));

  // Bob messages ann: pushed instantly over the stream, and no email since she's online
  await b('POST', `/api/messages/${ann.id}`, { body: 'Hi Ann' });
  let got = '';
  while (!got.includes('event: message')) got += new TextDecoder().decode((await reader.read()).value);
  assert.match(got, new RegExp(`"from":${bob.id}`));
  assert.ok(!emails.some((e) => e.to === 'ann@ann.io'));

  // Email preference off: nothing sent
  await b('POST', '/api/me/email-notifications', { on: false });
  emails.length = 0;
  await a('POST', `/api/posts/${ask.id}/replies`, { body: 'Thanks Bob' }); // own post, no notification
  await c('POST', `/api/posts/${ask.id}/replies`, { body: 'Following this.' }); // notifies ann (online)
  await a('POST', '/api/posts', { kind: 'Ask', body: 'Any hardware founders around?', skills: ['Hardware'] });
  assert.equal(emails.length, 0);
  assert.equal((await b('GET', '/api/me')).data.email_notify, false);

  await a('POST', '/api/notifications/read', {});
  assert.equal((await a('GET', '/api/me')).data.notifications, 0);

  ctrl.abort();
});

test('builders looking for a team', async (t) => {
  const codes = {};
  const { server } = createApp({ dbPath: ':memory:', seed: false, sendCode: (e, c) => { codes[e] = c; }, sendEmail: () => {} });
  await new Promise((r) => server.listen(0, r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://localhost:${server.address().port}`;
  const client = () => {
    let cookie = '';
    return async (method, path, body) => {
      const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body && JSON.stringify(body) });
      cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie;
      return { status: res.status, data: await res.json() };
    };
  };
  const base_ = { password: 'longpassword', headline: 'Building something real', bio: 'A bio that is long enough to pass the forty character minimum.' };
  const a = client(), b = client(), c = client();

  // Builders need a team goal and availability, but no startup or stage
  const builder = { ...base_, email: 'pia@pia.io', name: 'Pia', role: 'Engineer', member_type: 'builder', skills: 'Go', needs: 'Sales' };
  assert.equal((await signUp(a, codes, builder)).status, 400);
  assert.equal((await signUp(a, codes, { ...builder, team_goal: 'Looking for a co-founder' })).status, 400);
  const pia = (await signUp(a, codes, { ...builder, team_goal: 'Looking for a co-founder', availability: 'Full-time now', stage: 'Seed' })).data;
  assert.equal(pia.member_type, 'builder');
  assert.equal(pia.stage, ''); // ignored for builders
  await a('POST', '/api/verify', { code: codes['pia@pia.io'] });

  // Founders can't pick a builder-only goal
  const founder = { ...base_, email: 'fay@fay.io', name: 'Fay', role: 'CEO', startup: 'Fay Inc', stage: 'Seed', skills: 'Sales', needs: 'Design' };
  assert.equal((await signUp(b, codes, { ...founder, team_goal: 'Looking to join a founding team' })).status, 400);
  const fay = (await signUp(b, codes, { ...founder, team_goal: 'Hiring a founding team' })).data;
  const sam = (await signUp(c, codes, { ...founder, email: 'sam@sam.io', name: 'Sam', skills: 'Legal', needs: 'Legal', team_goal: '' })).data;

  // Discover filters
  assert.deepEqual((await b('GET', '/api/users?who=builders')).data.map((u) => u.id), [pia.id]);
  assert.deepEqual((await a('GET', '/api/users?who=recruiting')).data.map((u) => u.id), [fay.id]);
  assert.equal((await a('GET', '/api/users?who=founders')).data.length, 2);

  // Matching: recruiting founder ranks first for the builder, and team fit alone is enough to suggest
  const sug = (await a('GET', '/api/suggestions')).data;
  assert.equal(sug[0].id, fay.id);
  assert.equal(sug[0].team_fit, true);
  assert.ok(!(await c('GET', '/api/suggestions')).data.some((u) => u.id === pia.id)); // Sam isn't recruiting, no overlap

  // Team posts need tags and reach people with those skills
  assert.equal((await a('POST', '/api/posts', { kind: 'Team', body: 'Looking for a sales co-founder for B2B.' })).status, 400);
  const post = (await a('POST', '/api/posts', { kind: 'Team', body: 'Looking for a sales co-founder for B2B.', skills: 'Sales' })).data;
  assert.equal((await b('GET', '/api/notifications')).data[0].type, 'team_match');
  assert.deepEqual((await b('GET', '/api/posts?scope=asks')).data.map((p) => p.id), [post.id]);
  assert.equal(sam.member_type, 'founder');
});

test('photos, traction, focus, co-founders', async (t) => {
  const codes = {};
  const { server } = createApp({ dbPath: ':memory:', seed: false, sendCode: (e, c) => { codes[e] = c; }, sendEmail: () => {} });
  await new Promise((r) => server.listen(0, r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://localhost:${server.address().port}`;
  const client = () => {
    let cookie = '';
    const call = async (method, path, body, type = 'application/json') => {
      const res = await fetch(base + path, { method, headers: { 'Content-Type': type, cookie },
        body: body === undefined ? undefined : type === 'application/json' ? JSON.stringify(body) : body });
      cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie;
      const isJson = res.headers.get('content-type')?.includes('json');
      return { status: res.status, data: isJson ? await res.json() : Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type') };
    };
    return call;
  };
  const common = { password: 'longpassword', headline: 'Building something real', bio: 'A bio that is long enough to pass the forty character minimum.', skills: 'Go', needs: 'Sales' };
  const founder = { ...common, email: 'fay@fay.io', name: 'Fay', role: 'CEO', startup: 'Fay Inc', stage: 'Seed' };
  const a = client(), b = client();

  // Traction must use the listed ranges
  assert.equal((await signUp(a, codes, { ...founder, revenue: '$1B' })).status, 400);
  const fay = (await signUp(a, codes, { ...founder, revenue: '$10k–50k MRR', team_size: '2–5 people' })).data;
  assert.deepEqual(fay.traction, { revenue: '$10k–50k MRR', team_size: '2–5 people', raised: '' });
  assert.ok(fay.company_id);

  // Focus status
  const focused = (await a('PUT', '/api/me/focus', { focus: 'Closing our first enterprise pilot' })).data;
  assert.equal(focused.focus, 'Closing our first enterprise pilot');
  assert.ok(focused.focus_at);
  assert.equal((await a('PUT', '/api/me/focus', { focus: '' })).data.focus_at, null);

  // Photos: type sniffed from bytes, size capped
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 1)]);
  assert.equal((await a('PUT', '/api/me/photo', png, 'application/json')).status, 415); // must be sent as an image
  assert.equal((await a('PUT', '/api/me/photo', Buffer.from('<svg/>'), 'image/png')).status, 415); // lies about type
  assert.equal((await a('PUT', '/api/me/photo', Buffer.alloc(2_100_000), 'image/jpeg')).status, 413);
  const withPhoto = (await a('PUT', '/api/me/photo', png, 'image/png')).data;
  assert.match(withPhoto.photo, new RegExp(`^/api/photos/${fay.id}\\?v=\\d+$`));
  const img = await a('GET', withPhoto.photo);
  assert.equal(img.type, 'image/png');
  assert.ok(img.data.equals(png));
  assert.equal((await client()('GET', withPhoto.photo)).status, 401); // members only
  await a('DELETE', '/api/me/photo');
  assert.equal((await a('GET', '/api/me')).data.photo, null);

  // Co-founder invite: builder joins founder's company
  const bea = (await signUp(b, codes, { ...common, email: 'bea@bea.io', name: 'Bea', role: 'Engineer', member_type: 'builder',
    team_goal: 'Looking to join a founding team', availability: 'Full-time now' })).data;
  await b('POST', '/api/verify', { code: codes['bea@bea.io'] });
  assert.equal((await a('POST', `/api/users/${bea.id}/cofounder`, {})).status, 403); // not connected
  const req = (await b('POST', `/api/users/${fay.id}/connect`, { note: 'I would love to help build Fay Inc.' })).data;
  await a('POST', `/api/connections/${req.id}/accept`, {});
  assert.equal((await a('GET', `/api/users/${bea.id}`)).data.cofounder, 'can_invite');
  assert.equal((await b('POST', `/api/users/${fay.id}/cofounder`, {})).status, 400); // builders have no company
  assert.equal((await a('POST', `/api/users/${bea.id}/cofounder`, {})).status, 200);
  assert.equal((await a('POST', `/api/users/${bea.id}/cofounder`, {})).status, 409);
  assert.equal((await a('GET', `/api/users/${bea.id}`)).data.cofounder, 'invited');
  const invites = (await b('GET', '/api/cofounder-invites')).data;
  assert.equal(invites[0].company.name, 'Fay Inc');
  const joined = (await b('POST', `/api/cofounder-invites/${invites[0].id}/accept`, {})).data;
  assert.equal(joined.member_type, 'founder');
  assert.equal(joined.role, 'Co-founder');
  assert.equal(joined.company_id, fay.company_id);
  assert.equal(joined.startup, 'Fay Inc');
  assert.equal((await a('GET', '/api/notifications')).data[0].type, 'cofounder_joined');

  // One company page, shared edits
  const company = (await a('GET', `/api/companies/${fay.company_id}`)).data;
  assert.deepEqual(company.members.map((m) => m.name).sort(), ['Bea', 'Fay']);
  assert.equal((await a('GET', `/api/users/${bea.id}`)).data.cofounder, 'same');
  assert.deepEqual((await a('GET', `/api/users/${fay.id}`)).data.team.map((m) => m.id), [bea.id]);
  await b('PUT', '/api/me', { ...common, ...joined, startup: 'Fay Labs', stage: 'Series A', raised: '$2M–10M raised' });
  const fayNow = (await a('GET', '/api/me')).data;
  assert.equal(fayNow.startup, 'Fay Labs');
  assert.equal(fayNow.stage, 'Series A');
  assert.equal(fayNow.traction.raised, '$2M–10M raised');

  // Switching to builder leaves the company; the company survives with its other member
  await b('PUT', '/api/me', { ...common, ...joined, member_type: 'builder', team_goal: 'Looking for a co-founder', availability: 'Full-time now' });
  assert.equal((await b('GET', '/api/me')).data.company_id, null);
  assert.equal((await a('GET', `/api/companies/${fay.company_id}`)).data.members.length, 1);
});

test('rate limits, password reset, admin review, leaving a company, deleting an account', async (t) => {
  const codes = {};
  const emails = [];
  const { server } = createApp({ dbPath: ':memory:', seed: false, appUrl: 'https://foundry.test', adminEmails: 'ada@ada.io',
    sendCode: (e, c) => { codes[e] = c; }, sendEmail: (to, subject, text) => emails.push({ to, subject, text }) });
  await new Promise((r) => server.listen(0, r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://localhost:${server.address().port}`;
  const client = () => {
    let cookie = '';
    const call = async (method, path, body) => {
      const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body && JSON.stringify(body) });
      call.setCookie = res.headers.get('set-cookie') || '';
      cookie = call.setCookie.split(';')[0] || cookie;
      return { status: res.status, data: await res.json() };
    };
    return call;
  };
  const common = { password: 'longpassword', role: 'CEO', stage: 'Seed', headline: 'Building something real',
    bio: 'A bio that is long enough to pass the forty character minimum.', skills: 'Go', needs: 'Sales' };
  const a = client(), b = client(), c = client();
  const ada = (await signUp(a, codes, { ...common, email: 'ada@ada.io', name: 'Ada', startup: 'Ada Co' })).data;
  assert.match(a.setCookie, /; Secure/); // https APP_URL → Secure cookie
  const ben = (await signUp(b, codes, { ...common, email: 'ben@ben.io', name: 'Ben', startup: 'Ben Co' })).data;
  const cy = (await signUp(c, codes, { ...common, email: 'cy@cy.io', name: 'Cy', startup: 'Cy Co' })).data;

  // Admin rights come from the verified admin address
  assert.equal((await a('GET', '/api/me')).data.is_admin, true);
  assert.equal((await b('GET', '/api/admin/reports')).status, 404);

  // Login: failures for one email are limited
  const x = client();
  for (let i = 0; i < 8; i++) assert.equal((await x('POST', '/api/login', { email: 'ben@ben.io', password: 'wrong-password' })).status, 401);
  assert.equal((await x('POST', '/api/login', { email: 'ben@ben.io', password: 'longpassword' })).status, 429);

  // Forgot password: same answer for unknown emails, link resets and signs out other devices
  assert.equal((await x('POST', '/api/password/forgot', { email: 'nobody@nowhere.io' })).status, 200);
  assert.equal(emails.length, 0);
  await x('POST', '/api/password/forgot', { email: 'cy@cy.io' });
  const token = /#\/reset\/([a-f0-9]{64})/.exec(emails.at(-1).text)[1];
  assert.ok(emails.at(-1).text.startsWith('Someone asked'));
  assert.equal((await x('POST', '/api/password/reset', { token, password: 'short' })).status, 400);
  assert.equal((await x('POST', '/api/password/reset', { token, password: 'a-new-password' })).data.id, cy.id);
  assert.equal((await c('GET', '/api/me')).status, 401); // old session gone
  assert.equal((await x('POST', '/api/password/reset', { token, password: 'again-password' })).status, 400); // single use
  assert.equal((await c('POST', '/api/login', { email: 'cy@cy.io', password: 'a-new-password' })).status, 200);

  // Change password needs the current one
  assert.equal((await c('POST', '/api/me/password', { current: 'wrong', password: 'third-password' })).status, 400);
  assert.equal((await c('POST', '/api/me/password', { current: 'a-new-password', password: 'third-password' })).status, 200);
  assert.equal((await c('GET', '/api/me')).status, 200); // this device stays signed in

  // Co-founders: Ben joins Ada, Ada removes Ben, Ben is notified and back to looking for a team
  await b('POST', '/api/verify', { code: codes['ben@ben.io'] });
  const req = (await b('POST', `/api/users/${ada.id}/connect`, { note: 'Would like to compare notes on hiring.' })).data;
  await a('POST', `/api/connections/${req.id}/accept`, {});
  await a('POST', `/api/users/${ben.id}/cofounder`, {});
  await b('POST', `/api/cofounder-invites/${(await b('GET', '/api/cofounder-invites')).data[0].id}/accept`, {});
  assert.equal((await c('POST', `/api/companies/${ada.company_id}/members/${ben.id}/remove`, {})).status, 403); // outsider
  assert.equal((await a('POST', `/api/companies/${ada.company_id}/members/${ben.id}/remove`, {})).status, 200);
  const benNow = (await b('GET', '/api/me')).data;
  assert.equal(benNow.company_id, null);
  assert.equal(benNow.member_type, 'builder');
  assert.equal((await b('GET', '/api/notifications')).data[0].type, 'cofounder_removed');
  assert.equal((await a('POST', '/api/me/leave-company', {})).data.company_id, null);
  assert.equal((await a('GET', `/api/companies/${ada.company_id}`)).status, 404); // last member left

  // Reports: admin dismisses one, suspends the reported member
  await b('POST', `/api/users/${cy.id}/report`, { reason: 'Harassment', details: 'Rude messages' });
  await a('POST', `/api/users/${cy.id}/report`, { reason: 'Spam or self-promotion' });
  const { open } = (await a('GET', '/api/admin/reports')).data;
  assert.equal(open.length, 2);
  assert.equal(open[0].total, 2);
  await a('POST', `/api/admin/reports/${open[0].id}/dismiss`, {});
  assert.equal((await a('GET', '/api/me')).data.open_reports, 1);
  assert.equal((await a('POST', `/api/admin/users/${ada.id}/suspend`, {})).status, 400);
  await a('POST', `/api/admin/users/${cy.id}/suspend`, {});
  assert.equal((await c('GET', '/api/me')).status, 401); // signed out
  assert.equal((await c('POST', '/api/login', { email: 'cy@cy.io', password: 'third-password' })).status, 403);
  assert.equal((await b('GET', `/api/users/${cy.id}`)).status, 404); // hidden from members
  assert.ok(!(await b('GET', '/api/users')).data.some((u) => u.id === cy.id));
  assert.equal((await a('GET', `/api/users/${cy.id}`)).status, 200); // admins can still look
  assert.equal((await a('GET', '/api/admin/reports')).data.open.length, 0);
  await a('POST', `/api/admin/users/${cy.id}/unsuspend`, {});
  assert.equal((await c('POST', '/api/login', { email: 'cy@cy.io', password: 'third-password' })).status, 200);

  // Delete account needs the password and removes everything
  assert.equal((await b('DELETE', '/api/me', { password: 'wrong' })).status, 400);
  assert.equal((await b('DELETE', '/api/me', { password: 'longpassword' })).status, 200);
  assert.equal((await b('GET', '/api/me')).status, 401);
  assert.equal((await a('GET', `/api/users/${ben.id}`)).status, 404);
});

test('sign in with GitHub', async (t) => {
  const codes = {};
  // Fake GitHub API; the signed-in GitHub user can be swapped mid-test.
  let gh = { id: 77, login: 'gita', name: 'Gita Rao', email: 'gita@rao.io', verified: true };
  const fakeFetch = async (url, opts = {}) => {
    const json = (d) => ({ json: async () => d });
    if (url.includes('access_token'))
      return json(String(opts.body).includes('code=bad') ? { error: 'bad_verification_code' } : { access_token: 'tok' });
    if (url === 'https://api.github.com/user') return json({ id: gh.id, login: gh.login, name: gh.name });
    if (url === 'https://api.github.com/user/emails') return json([{ email: gh.email, primary: true, verified: gh.verified }]);
    throw new Error(`unexpected ${url}`);
  };
  const { server } = createApp({ dbPath: ':memory:', seed: false, sendCode: (e, c) => { codes[e] = c; }, sendEmail: () => {}, oauthFetch: fakeFetch,
    oauth: { github: { id: 'gh-id', secret: 'gh-secret' } } });
  await new Promise((r) => server.listen(0, r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://localhost:${server.address().port}`;
  const browser = () => {
    const jar = new Map();
    return async (method, path, body) => {
      const res = await fetch(base + path, { method, redirect: 'manual',
        headers: { 'Content-Type': 'application/json', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }, body: body && JSON.stringify(body) });
      for (const c of res.headers.getSetCookie()) { const [kv] = c.split(';'); const [k, v] = kv.split('='); v ? jar.set(k, v) : jar.delete(k); }
      return { status: res.status, location: res.headers.get('location'), data: res.headers.get('content-type')?.includes('json') ? await res.json() : null };
    };
  };
  const signIn = async (b, provider, code = 'ok') => {
    const start = await b('GET', `/api/auth/${provider}`);
    const state = new URL(start.location).searchParams.get('state');
    return { start, done: await b('GET', `/api/auth/${provider}/callback?code=${code}&state=${state}`) };
  };
  const profile = { name: 'Gita Rao', role: 'Engineer', member_type: 'builder', team_goal: 'Looking for a co-founder', availability: 'Full-time now',
    headline: 'Payments engineer', bio: 'A bio that is long enough to pass the forty character minimum.', skills: 'Go', needs: 'Sales' };

  assert.deepEqual((await browser()('GET', '/api/meta')).data.oauth, ['github']);

  // New GitHub user: sent to finish their profile, no password needed, email already verified
  const a = browser();
  const { start, done } = await signIn(a, 'github');
  assert.match(start.location, /^https:\/\/github\.com\/login\/oauth\/authorize\?client_id=gh-id&redirect_uri=http%3A%2F%2Flocalhost%3A3000%2Fapi%2Fauth%2Fgithub%2Fcallback/);
  assert.equal(done.location, '/#/join?via=github');
  assert.deepEqual((await a('GET', '/api/auth/pending')).data, { provider: 'github', email: 'gita@rao.io', name: 'Gita Rao' });
  const gita = (await signUp(a, codes, { ...profile, email: 'ignored@evil.io' })).data;
  const me = (await a('GET', '/api/me')).data;
  assert.equal(me.email, 'gita@rao.io'); // the provider's email wins over the form
  assert.equal(me.email_verified, true);
  assert.equal(me.has_password, false);
  assert.deepEqual(me.sign_in_with, ['github']);
  assert.equal((await a('GET', '/api/auth/pending')).data.email, undefined); // used up
  assert.equal((await a('POST', '/api/login', { email: 'gita@rao.io', password: '' })).status, 401); // no password to guess

  // Returning GitHub user goes straight to the feed
  const b = browser();
  assert.equal((await signIn(b, 'github')).done.location, '/#/feed');
  assert.equal((await b('GET', '/api/me')).data.id, gita.id);

  // Bad state, provider errors and unverified emails are refused
  const c = browser();
  await c('GET', '/api/auth/github');
  assert.equal((await c('GET', '/api/auth/github/callback?code=ok&state=forged')).location, '/#/login?oauth=state');
  assert.equal((await signIn(c, 'github', 'bad')).done.location, '/#/login?oauth=failed');
  assert.equal((await c('GET', '/api/auth/github/callback?error=access_denied')).location, '/#/login?oauth=denied');
  gh = { id: 88, login: 'pat', name: 'Pat', email: 'pat@pat.io', verified: false };
  assert.equal((await signIn(c, 'github')).done.location, '/#/login?oauth=unverified');
  gh.verified = true;

  // Someone else's unfinished email sign-up doesn't create an account, so it can't block or squat the real owner
  const d = browser();
  await d('POST', '/api/signup', { ...profile, name: 'Pat', email: 'pat@pat.io', password: 'squatter-password' });
  assert.equal((await signIn(c, 'github')).done.location, '/#/join?via=github');
  await c('POST', '/api/signup', { ...profile, name: 'Pat' });
  assert.equal((await c('GET', '/api/me')).data.email, 'pat@pat.io');
  assert.equal((await d('POST', '/api/verify', { code: codes['pat@pat.io'] })).status, 400); // even the right code: the email is taken now
  assert.equal((await d('GET', '/api/me')).status, 401);
  assert.equal((await d('POST', '/api/login', { email: 'pat@pat.io', password: 'squatter-password' })).status, 401);

  // A GitHub account can set a first password without a current one, and delete itself by typing DELETE
  assert.equal((await a('POST', '/api/me/password', { password: 'my-first-password' })).status, 200);
  assert.equal((await a('GET', '/api/me')).data.has_password, true);
  assert.equal((await c('DELETE', '/api/me', {})).status, 400);
  assert.equal((await c('DELETE', '/api/me', { confirm: 'DELETE' })).status, 200);
});

test('audit run-1 regressions: verify brute force, stale invites, team visibility, email fan-out, withdraw', async (t) => {
  const codes = {}, emails = [];
  const { server } = createApp({ dbPath: ':memory:', seed: false, weeklyLimit: 2, adminEmails: 'adm@adm.io', trustProxy: true,
    sendCode: (e, c) => { codes[e] = c; }, sendEmail: (to) => emails.push(to) });
  await new Promise((r) => server.listen(0, r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://localhost:${server.address().port}`;
  let ip = 0;
  const client = () => {
    let cookie = '';
    const xff = `10.0.0.${++ip}`; // own IP per client, so the 10-signups-per-IP cap doesn't trip
    return async (method, path, body) => {
      const raw = Buffer.isBuffer(body);
      const res = await fetch(base + path, { method, headers: { 'Content-Type': raw ? 'image/png' : 'application/json', cookie, 'X-Forwarded-For': xff },
        body: raw ? body : body && JSON.stringify(body) });
      cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie;
      return { status: res.status, data: await res.json() };
    };
  };
  const common = { password: 'longpassword', role: 'CEO', stage: 'Seed', headline: 'Building something real',
    bio: 'A bio that is long enough to pass the forty character minimum.', skills: 'Robotics', needs: 'Sales' };
  const join = async (name, extra = {}, verify = true) => {
    const c = client();
    const body = { ...common, email: `${name}@${name}.io`, name, startup: `${name} Co`, ...extra };
    const u = (verify ? await signUp(c, codes, body) : await c('POST', '/api/signup', body)).data;
    return [c, u];
  };
  const connect = async (ca, cb, b) => {
    const r = (await ca('POST', `/api/users/${b.id}/connect`, { note: 'Would value comparing notes on robotics.' })).data;
    await cb('POST', `/api/connections/${r.id}/accept`, {});
  };
  const builder = { member_type: 'builder', team_goal: 'Looking to join a founding team', availability: 'Full-time now', startup: '' };

  // Verify: wrong guesses are capped per account across resends
  const [sq] = await join('sq', {}, false);
  const realNow = Date.now;
  t.after(() => { Date.now = realNow; });
  let wrong = 0, offset = 0;
  for (let cycle = 0; cycle < 6; cycle++) {
    for (let i = 0; i < 5; i++) if ((await sq('POST', '/api/verify', { code: codes['sq@sq.io'] === '000000' ? '111111' : '000000' })).status === 400) wrong++;
    offset += 61e3; Date.now = () => realNow() + offset;
    await sq('POST', '/api/verify/resend', {});
  }
  assert.equal(wrong, 20);
  assert.equal((await sq('POST', '/api/verify', { code: codes['sq@sq.io'] })).status, 429); // locked even with the right code
  Date.now = realNow;

  // Stale invite: blocked invitee can't accept
  const [fay, fayU] = await join('fay');
  const [gus, gusU] = await join('gus', builder);
  await connect(gus, fay, fayU);
  await fay('POST', `/api/users/${gusU.id}/cofounder`, {});
  const invId = (await gus('GET', '/api/cofounder-invites')).data[0].id;
  await fay('POST', `/api/users/${gusU.id}/block`, {});
  assert.equal((await gus('POST', `/api/cofounder-invites/${invId}/accept`, {})).status, 404);
  assert.equal((await gus('GET', '/api/me')).data.company_id, null);

  // Stale invite: invite from a removed co-founder dies with their membership
  const [ivy, ivyU] = await join('ivy');
  const [hal, halU] = await join('hal', builder);
  const [jon, jonU] = await join('jon', builder);
  await connect(hal, ivy, ivyU);
  await ivy('POST', `/api/users/${halU.id}/cofounder`, {});
  await hal('POST', `/api/cofounder-invites/${(await hal('GET', '/api/cofounder-invites')).data[0].id}/accept`, {});
  await connect(jon, hal, halU);
  await hal('POST', `/api/users/${jonU.id}/cofounder`, {});
  const jonInv = (await jon('GET', '/api/cofounder-invites')).data[0].id;
  assert.equal((await ivy('POST', `/api/companies/${ivyU.company_id}/members/${halU.id}/remove`, {})).status, 200);
  assert.equal((await jon('POST', `/api/cofounder-invites/${jonInv}/accept`, {})).status, 404);

  // Team list hides co-founders who blocked the viewer, and suspended ones (and their photos)
  const [kim, kimU] = await join('kim');
  const [leo, leoU] = await join('leo', builder);
  const [max, maxU] = await join('max');
  await connect(leo, kim, kimU);
  await kim('POST', `/api/users/${leoU.id}/cofounder`, {});
  await leo('POST', `/api/cofounder-invites/${(await leo('GET', '/api/cofounder-invites')).data[0].id}/accept`, {});
  await leo('POST', `/api/users/${maxU.id}/block`, {});
  assert.deepEqual((await max('GET', `/api/users/${kimU.id}`)).data.team, []);
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4b50000000049454e44ae426082', 'hex');
  assert.equal((await kim('PUT', '/api/me/photo', png)).status, 200);
  const [adm] = await join('adm');
  await adm('POST', `/api/admin/users/${kimU.id}/suspend`, {});
  assert.deepEqual((await gus('GET', `/api/users/${leoU.id}`)).data.team, []);
  assert.equal((await gus('GET', `/api/photos/${kimU.id}`)).status, 404);

  // Email fan-out: an unfinished sign-up can't post at all; per-user post limit; per-recipient email cap
  const [un] = await join('un', {}, false);
  assert.equal((await un('POST', '/api/posts', { kind: 'Ask', body: 'Looking for robotics help please', skills: ['Robotics'] })).status, 401);
  const [poster] = await join('poster', { skills: 'Sales' });
  emails.length = 0;
  for (let i = 0; i < 12; i++) await poster('POST', '/api/posts', { kind: 'Ask', body: `Looking for robotics help, request ${i}`, skills: ['Robotics'] });
  assert.equal((await poster('POST', '/api/posts', { kind: 'Ask', body: 'One more robotics ask', skills: ['Robotics'] })).status, 429);
  assert.ok(emails.filter((e) => e === 'fay@fay.io').length <= 10);

  // Withdraw: declined stays declined (silently), and withdrawing doesn't refund the weekly quota
  const [p1, p1U] = await join('pa');
  const [p2, p2U] = await join('pb');
  const r1 = (await max('POST', `/api/users/${p1U.id}/connect`, { note: 'Would value comparing notes on robotics.' })).data;
  await p1('POST', `/api/connections/${r1.id}/decline`, {});
  assert.equal((await max('POST', `/api/connections/${r1.id}/withdraw`, {})).status, 200);
  assert.equal((await max('POST', `/api/users/${p1U.id}/connect`, { note: 'Would value comparing notes on robotics.' })).status, 409);
  const r2 = (await max('POST', `/api/users/${p2U.id}/connect`, { note: 'Would value comparing notes on robotics.' })).data;
  await max('POST', `/api/connections/${r2.id}/withdraw`, {});
  assert.equal((await max('POST', `/api/users/${p2U.id}/connect`, { note: 'Would value comparing notes on robotics.' })).status, 429);
});

test('rate limits key on the IP the proxy appended, not one the client can fake', async (t) => {
  const { server } = createApp({ dbPath: ':memory:', seed: false, trustProxy: true, sendCode: () => {}, sendEmail: () => {} });
  await new Promise((r) => server.listen(0, r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const signup = (i) => fetch(`http://localhost:${server.address().port}/api/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `6.6.6.${i}, 1.2.3.4` },
    body: JSON.stringify({ email: `u${i}@u.io`, password: 'longpassword', name: 'U', role: 'CEO', startup: 'U Co', stage: 'Seed',
      headline: 'Building something real', bio: 'A bio that is long enough to pass the forty character minimum.', skills: 'Go', needs: 'Sales' }) });
  for (let i = 0; i < 10; i++) assert.equal((await signup(i)).status, 200);
  assert.equal((await signup(10)).status, 429); // a new fake first entry doesn't buy a fresh limit
});

test('Cloudflare SQLite shim turns named parameters into positional ones', async () => {
  const { compile } = await import('./cf/sqlite.js');
  const c = compile(`SELECT * FROM t WHERE a = :me AND b = ? AND c = '12:30 :x' AND d = @id OR e = :me`);
  assert.equal(c.sql, `SELECT * FROM t WHERE a = ? AND b = ? AND c = '12:30 :x' AND d = ? OR e = ?`);
  assert.deepEqual(c.names, ['me', null, 'id', 'me']);
});
