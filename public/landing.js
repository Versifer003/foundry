// Signed-out home page. Everything a non-developer may want to change lives in LANDING.
export const LANDING = {
  brand: { name: 'Foundry', logo: '/logo.svg' }, // logo is inlined so its wordmark can be recolored for the dark page
  nav: [
    { id: 'how', label: 'How it works' },
    { id: 'members', label: 'Members' },
    { id: 'trust', label: 'Trust' },
  ],
  links: { join: '#/join', signIn: '#/login' },
  hero: {
    kicker: 'Free to join',
    title: 'Where startups and founding teams form.',
    emphasis: 'founding teams',
    sub: "Foundry connects founders, and people ready to join a founding team, through what they can actually do. List what you can help with and what you're looking for, and we match you with the people who fit.",
    primary: 'Create your profile',
    secondary: 'Sign in',
  },
  steps: {
    kicker: 'How it works',
    title: 'Three steps to the right conversation.',
    items: [
      ['Profile built on skills', "What you've proven, and what you need right now. Two short lists do the matching."],
      ['Matched on fit', 'People who can help with what you need come first, then people who need what you know.'],
      ['Connect with a reason', 'Every request carries a short note. Messages open only after it is accepted.'],
    ],
  },
  audiences: {
    kicker: 'Members',
    title: 'Two kinds of members. One network.',
    items: [
      ['Building a startup', [
        "Find people who've solved your exact problem before.",
        'Post an Ask and it goes to members with those skills.',
        'Recruit a co-founder and share one company page.',
      ]],
      ['Looking for a team', [
        'Show what you bring and when you can start.',
        'Founders who are recruiting can find you.',
        'Find the founders building what you want to build.',
      ]],
    ],
  },
  trust: {
    kicker: 'Trust',
    title: 'Built to stay serious.',
    items: [
      ['Verified founder badge', "Your work email matches your company's website."],
      ['15 requests a week', 'Each one with a note. No mass outreach.'],
      ['Traction in ranges', 'Signal progress without exact numbers.'],
      ['No followers or likes', 'No public counts to perform for.'],
      ['Block and report', 'Every report is reviewed by a person.'],
    ],
  },
  features: {
    kicker: 'On Foundry',
    title: 'Progress, asks, and introductions.',
    items: [
      ['Asks that reach the right people', 'Ask and Team posts are sent to members with the matching skills.'],
      ['“I can help” starts an introduction', 'One click turns a post into a connection request about it.'],
      ['Replies and a focus status', "Comment on posts and share what you're working on this week."],
    ],
  },
  contactCta: { title: 'Ready to find your people?', sub: 'Free to join.', primary: 'Create your profile', secondary: 'Sign in' },
  heroRing: {
    colors: ['#6b3dff', '#3f5bff'], // violet → blue along the ring
    particleDensity: 1, // 0 turns particles off
    motionIntensity: 1, // 0 keeps the ring still apart from scrolling
    // Pose per section. x, y: fraction of half the screen; s: size; rx/ry/rz: rotation in radians.
    poses: {
      hero: { x: 0, y: -0.86, s: 1.05, rx: 1.22, ry: 0, rz: 0.05 },
      how: { x: 0.52, y: 0.02, s: 0.95, rx: 0.32, ry: -0.62, rz: 0.42 },
      members: { x: 0, y: 0.04, s: 1.38, rx: 0.18, ry: 0, rz: 0 },
      trust: { x: -0.6, y: 0.04, s: 0.82, rx: -0.42, ry: 0.68, rz: -0.48 },
      features: { x: 0.52, y: -0.06, s: 0.85, rx: 0.92, ry: 0.42, rz: 0.2 },
      cta: { x: 0, y: -0.38, s: 1.05, rx: 1.0, ry: 0, rz: 0 },
    },
  },
};

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const e = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);
const check = `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 10.5l3.2 3.2L15 6.8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function markup(c) {
  const { hero } = c;
  const title = e(hero.title).replace(e(hero.emphasis), `<em>${e(hero.emphasis)}</em>`);
  const ctas = (p, s) => `<div class="lp-ctas"><a class="lp-btn primary" href="${c.links.join}">${e(p)}</a><a class="lp-btn ghost" href="${c.links.signIn}">${e(s)}</a></div>`;
  const head = (k, t, id) => `<p class="lp-kicker">${e(k)}</p><h2 class="lp-h2" id="${id}-title">${e(t)}</h2>`;
  return `
  <canvas class="lp-canvas" aria-hidden="true"></canvas>
  <a class="lp-skip" href="#lp-main" data-scroll="lp-main">Skip to content</a>
  <header class="lp-head">
    <a class="lp-brand" href="#top" data-scroll="top" aria-label="${e(c.brand.name)}, back to top"><span class="lp-logo">${e(c.brand.name)}</span></a>
    <nav class="lp-nav" aria-label="Sections">${c.nav.map((n) => `<a href="#${n.id}" data-scroll="${n.id}">${e(n.label)}</a>`).join('')}</nav>
    <div class="lp-head-cta"><a class="lp-link" href="${c.links.signIn}">Sign in</a><a class="lp-btn primary sm" href="${c.links.join}">Create profile</a></div>
  </header>
  <main id="lp-main" tabindex="-1">
    <section class="lp-sec lp-hero" data-ring="hero" aria-labelledby="hero-title">
      <div class="reveal">
        <p class="lp-kicker">${e(hero.kicker)}</p>
        <h1 id="hero-title">${title}</h1>
        <p class="lp-sub">${e(hero.sub)}</p>
        ${ctas(hero.primary, hero.secondary)}
      </div>
    </section>

    <section class="lp-sec" id="how" data-ring="how" aria-labelledby="how-title" tabindex="-1">
      <div class="lp-col reveal">
        ${head(c.steps.kicker, c.steps.title, 'how')}
        <ol class="lp-steps">${c.steps.items.map(([t, d], i) => `<li class="lp-card"><span class="lp-num">0${i + 1}</span><div><h3>${e(t)}</h3><p>${e(d)}</p>
          ${i === 1 ? `<div class="lp-match" role="img" aria-label="Example match: Maya Chen, CEO at Helix Labs, can help you with enterprise sales">
            <span class="lp-av" aria-hidden="true">MC</span><span class="lp-match-text"><b>Maya Chen</b><small>CEO · Helix Labs</small><small><span>Can help you with</span> Enterprise sales</small></span>
            <span class="lp-fake-btn" aria-hidden="true">Connect</span><span class="lp-tag" aria-hidden="true">Example</span></div>` : ''}
        </div></li>`).join('')}</ol>
      </div>
    </section>

    <section class="lp-sec lp-center" id="members" data-ring="members" aria-labelledby="members-title" tabindex="-1">
      <div class="reveal">
        <div class="lp-center-head">${head(c.audiences.kicker, c.audiences.title, 'members')}</div>
        <div class="lp-grid-2">${c.audiences.items.map(([t, list]) => `<article class="lp-card lp-aud"><h3>${e(t)}</h3>
          <ul class="lp-checks">${list.map((x) => `<li>${check}<span>${e(x)}</span></li>`).join('')}</ul></article>`).join('')}</div>
      </div>
    </section>

    <section class="lp-sec lp-right" id="trust" data-ring="trust" aria-labelledby="trust-title" tabindex="-1">
      <div class="lp-col reveal">
        ${head(c.trust.kicker, c.trust.title, 'trust')}
        <ul class="lp-list">${c.trust.items.map(([t, d]) => `<li>${check}<div><h3>${e(t)}</h3><p>${e(d)}</p></div></li>`).join('')}</ul>
      </div>
    </section>

    <section class="lp-sec" data-ring="features" aria-labelledby="features-title">
      <div class="lp-col reveal">
        ${head(c.features.kicker, c.features.title, 'features')}
        <div class="lp-stack">${c.features.items.map(([t, d]) => `<div class="lp-card"><h3>${e(t)}</h3><p>${e(d)}</p></div>`).join('')}</div>
      </div>
    </section>

    <section class="lp-sec lp-cta" data-ring="cta" aria-labelledby="cta-title">
      <div class="reveal">
        <h2 class="lp-h2 lp-big" id="cta-title">${e(c.contactCta.title)}</h2>
        <p class="lp-sub">${e(c.contactCta.sub)}</p>
        ${ctas(c.contactCta.primary, c.contactCta.secondary)}
      </div>
    </section>
  </main>
  <footer class="lp-foot">
    <span>© ${new Date().getFullYear()} ${e(c.brand.name)}</span>
    <span class="lp-foot-links"><a href="${c.links.signIn}">Sign in</a><a href="${c.links.join}">Create profile</a></span>
  </footer>
  <button class="lp-pause" type="button" aria-pressed="false">Pause motion</button>`;
}

// ---------- 3D: a glossy infinity ring and drifting particles, in plain WebGL ----------
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const smooth = (t) => t * t * (3 - 2 * t);
const KEYS = ['x', 'y', 's', 'rx', 'ry', 'rz'];

// Lemniscate tube; z = b·sin t lifts one lobe over the other where the curve crosses.
function ringGeometry(N = 360, M = 28, a = 1.55, b = 0.3, r = 0.2) {
  const P = [], T = [];
  for (let i = 0; i < N; i++) {
    const t = (i / N) * Math.PI * 2, d = 1 + Math.sin(t) ** 2;
    P.push([a * Math.cos(t) / d, a * Math.sin(t) * Math.cos(t) / d, b * Math.sin(t)]);
  }
  const sub = (u, v) => [u[0] - v[0], u[1] - v[1], u[2] - v[2]];
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const norm = (u) => { const l = Math.hypot(...u); return u.map((x) => x / l); };
  for (let i = 0; i < N; i++) T.push(norm(sub(P[(i + 1) % N], P[(i - 1 + N) % N])));
  // Parallel-transport frames (no twisting), then spread the closing mismatch evenly around the loop.
  const Nn = [norm(cross(T[0], [0, 0, 1]))];
  for (let i = 1; i <= N; i++) {
    const t = T[i % N], p = Nn[i - 1];
    Nn.push(norm(sub(p, t.map((x) => x * dot(p, t)))));
  }
  const twist = Math.atan2(dot(cross(Nn[0], Nn[N]), T[0]), dot(Nn[0], Nn[N]));
  const pos = [], nor = [], par = [], idx = [];
  for (let i = 0; i < N; i++) {
    const t = T[i], ang = (-twist * i) / N;
    const n0 = Nn[i], b0 = cross(t, n0);
    const n = n0.map((x, k) => x * Math.cos(ang) + b0[k] * Math.sin(ang)), bn = cross(t, n);
    for (let j = 0; j < M; j++) {
      const th = (j / M) * Math.PI * 2;
      const v = n.map((x, k) => x * Math.cos(th) + bn[k] * Math.sin(th));
      pos.push(...P[i].map((x, k) => x + r * v[k])); nor.push(...v); par.push(i / N);
      const i2 = (i + 1) % N, j2 = (j + 1) % M;
      idx.push(i * M + j, i2 * M + j, i * M + j2, i * M + j2, i2 * M + j, i2 * M + j2);
    }
  }
  return { pos: new Float32Array(pos), nor: new Float32Array(nor), par: new Float32Array(par), idx: new Uint16Array(idx) };
}

const RING_VS = `attribute vec3 aPos; attribute vec3 aNor; attribute float aT;
uniform mat4 uProj, uModel; uniform mat3 uNorm; uniform float uCamZ;
varying vec3 vN, vW; varying float vT;
void main(){ vec4 w = uModel * vec4(aPos, 1.0); vW = w.xyz; vN = uNorm * aNor; vT = aT;
  gl_Position = uProj * vec4(w.xyz - vec3(0.0, 0.0, uCamZ), 1.0); }`;
const RING_FS = `precision highp float; // must match the vertex shader, which shares uCamZ
uniform vec3 uColA, uColB; uniform float uCamZ, uDim, uTime;
varying vec3 vN, vW; varying float vT;
void main(){
  vec3 N = normalize(vN), V = normalize(vec3(0.0, 0.0, uCamZ) - vW);
  vec3 base = mix(uColA, uColB, 0.5 + 0.5 * sin(vT * 6.2832 * 2.0 + uTime * 0.25));
  vec3 L1 = normalize(vec3(-0.5, 0.8, 0.6)), L2 = normalize(vec3(0.7, -0.35, 0.5));
  float diff = max(dot(N, L1), 0.0) * 0.75 + max(dot(N, L2), 0.0) * 0.3;
  float spec = pow(max(dot(N, normalize(L1 + V)), 0.0), 90.0) * 1.3 + pow(max(dot(N, normalize(L2 + V)), 0.0), 36.0) * 0.35;
  vec3 R = reflect(-V, N);
  float env = smoothstep(0.15, 0.9, R.y) * 0.6 + smoothstep(0.55, 1.0, R.x) * 0.3; // soft studio light, reflected
  float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  vec3 col = base * (0.16 + diff * 0.95) + spec + mix(base, vec3(1.0), 0.45) * env * 0.55 + vec3(0.68, 0.62, 1.0) * fres * 0.65;
  gl_FragColor = vec4(col * uDim, 1.0);
}`;
const DOT_VS = `attribute vec3 aP; uniform mat4 uProj; uniform float uTime, uScroll, uCamZ, uPx;
varying float vA;
void main(){ vec3 p = aP; p.y = mod(p.y + uTime * 0.03 + uScroll + 4.0, 8.0) - 4.0; p.x += sin(uTime * 0.15 + aP.z * 3.0) * 0.06;
  vec3 v = p - vec3(0.0, 0.0, uCamZ); gl_Position = uProj * vec4(v, 1.0);
  gl_PointSize = uPx * 9.0 / -v.z; vA = clamp(1.2 - (-v.z - 3.0) * 0.12, 0.25, 1.0); }`;
const DOT_FS = `precision mediump float; varying float vA;
void main(){ float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(0.62, 0.55, 1.0, 1.0) * smoothstep(0.5, 0.05, d) * 0.55 * vA; }`;

function scene(canvas, cfg) {
  const gl = canvas.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: true });
  if (!gl) return null;
  const prog = (vs, fs) => {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  };
  const buf = (data, target = gl.ARRAY_BUFFER) => { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW); return b; };
  const attr = (p, name, b, size) => { const l = gl.getAttribLocation(p, name); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, 0, 0); return l; };
  const U = (p) => new Proxy({}, { get: (_, n) => gl.getUniformLocation(p, n) });

  const ring = prog(RING_VS, RING_FS), dots = prog(DOT_VS, DOT_FS);
  const g = ringGeometry();
  const rb = { pos: buf(g.pos), nor: buf(g.nor), par: buf(g.par), idx: buf(g.idx, gl.ELEMENT_ARRAY_BUFFER) };
  const small = matchMedia('(max-width: 760px)').matches;
  const count = Math.round(cfg.particleDensity * (small ? 160 : 420));
  const pts = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) pts.set([(Math.random() * 2 - 1) * 6, (Math.random() * 2 - 1) * 4, -4 + Math.random() * 5.5], i * 3);
  const pb = buf(pts);
  const ru = U(ring), du = U(dots);
  const [colA, colB] = cfg.colors.map(hex);
  const camZ = 6, fov = 35 * Math.PI / 180;

  return function draw(pose, { time, scroll, dim }) {
    const dpr = Math.min(devicePixelRatio || 1, small ? 1.5 : 2);
    const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const aspect = w / h, f = 1 / Math.tan(fov / 2), near = 0.1, far = 50;
    const proj = new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0]);
    const halfH = camZ * Math.tan(fov / 2), halfW = halfH * aspect;
    const size = (pose.s * Math.min(halfW, halfH * 1.25)) / 1.75;
    const [cx, sx, cy, sy, cz, sz] = [Math.cos(pose.rx), Math.sin(pose.rx), Math.cos(pose.ry), Math.sin(pose.ry), Math.cos(pose.rz), Math.sin(pose.rz)];
    // R = Rz·Ry·Rx, column-major
    const R = [cz * cy, sz * cy, -sy, cz * sy * sx - sz * cx, sz * sy * sx + cz * cx, cy * sx, cz * sy * cx + sz * sx, sz * sy * cx - cz * sx, cy * cx];
    const model = new Float32Array([...R.slice(0, 3).map((v) => v * size), 0, ...R.slice(3, 6).map((v) => v * size), 0,
      ...R.slice(6, 9).map((v) => v * size), 0, pose.x * halfW, pose.y * halfH, 0, 1]);

    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND);
    gl.useProgram(ring);
    const used = [attr(ring, 'aPos', rb.pos, 3), attr(ring, 'aNor', rb.nor, 3), attr(ring, 'aT', rb.par, 1)];
    gl.uniformMatrix4fv(ru.uProj, false, proj); gl.uniformMatrix4fv(ru.uModel, false, model);
    gl.uniformMatrix3fv(ru.uNorm, false, new Float32Array(R));
    gl.uniform1f(ru.uCamZ, camZ); gl.uniform1f(ru.uDim, dim); gl.uniform1f(ru.uTime, time);
    gl.uniform3fv(ru.uColA, colA); gl.uniform3fv(ru.uColB, colB);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, rb.idx);
    gl.drawElements(gl.TRIANGLES, g.idx.length, gl.UNSIGNED_SHORT, 0);
    used.forEach((l) => gl.disableVertexAttribArray(l));

    if (!count) return;
    gl.useProgram(dots);
    gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); // the ring hides particles behind it
    const l = attr(dots, 'aP', pb, 3);
    gl.uniformMatrix4fv(du.uProj, false, proj); gl.uniform1f(du.uTime, time); gl.uniform1f(du.uScroll, scroll);
    gl.uniform1f(du.uCamZ, camZ); gl.uniform1f(du.uPx, dpr);
    gl.drawArrays(gl.POINTS, 0, count);
    gl.disableVertexAttribArray(l);
  };
}

// ---------- page ----------
export function renderLanding(root, cfg = LANDING) {
  root.innerHTML = `<div class="lp" id="top">${markup(cfg)}</div>`;
  const lp = root.firstElementChild;
  fetch(cfg.brand.logo).then((r) => (r.ok ? r.text() : '')).then((svg) => {
    if (svg.startsWith('<svg') && !/<script|\son\w+=/i.test(svg)) lp.querySelector('.lp-logo').innerHTML = svg.replace('<svg', '<svg aria-hidden="true" focusable="false"');
  }).catch(() => {}); // the brand name stays as text if the file can't load
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pauseBtn = lp.querySelector('.lp-pause');
  let paused = reduced || cfg.heroRing.motionIntensity === 0;
  const setPaused = (p) => { paused = p; pauseBtn.setAttribute('aria-pressed', p); pauseBtn.textContent = p ? 'Play motion' : 'Pause motion'; };
  setPaused(paused);
  pauseBtn.hidden = reduced || cfg.heroRing.motionIntensity === 0;
  const off = [];
  const on = (el, ev, fn, opt) => { el.addEventListener(ev, fn, opt); off.push(() => el.removeEventListener(ev, fn, opt)); };

  // Section links scroll in place; the app's own routes (#/join, #/login) still navigate.
  on(lp, 'click', (ev) => {
    const a = ev.target.closest('[data-scroll]');
    if (a) {
      ev.preventDefault();
      const target = a.dataset.scroll === 'top' ? lp : lp.querySelector(`#${a.dataset.scroll}`);
      target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
      if (target !== lp) target.focus({ preventScroll: true });
    }
    if (ev.target === pauseBtn) setPaused(!paused);
  });

  // Active nav item follows the section in view.
  const navLinks = [...lp.querySelectorAll('.lp-nav a')];
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting)
      navLinks.forEach((a) => (a.dataset.scroll === en.target.id ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
  }, { rootMargin: '-45% 0px -50% 0px' });
  lp.querySelectorAll('section[data-ring]').forEach((s) => io.observe(s));

  // Text eases in once per section (skipped for reduced motion).
  let reveal = null;
  if (!reduced && 'IntersectionObserver' in window) {
    lp.classList.add('lp-anim');
    reveal = new IntersectionObserver((entries) => entries.forEach((en) => en.isIntersecting && en.target.classList.add('in')), { threshold: 0.15 });
    lp.querySelectorAll('.reveal').forEach((el) => reveal.observe(el));
  }

  let draw = null;
  try { draw = scene(lp.querySelector('.lp-canvas'), cfg.heroRing); } catch (err) { console.warn('3D disabled:', err); }
  if (!draw) { lp.classList.add('lp-nogl'); pauseBtn.hidden = true; }

  const sections = [...lp.querySelectorAll('[data-ring]')];
  let centers = [], dirty = true;
  const measure = () => { centers = sections.map((s) => { const r = s.getBoundingClientRect(); return r.top + scrollY + r.height / 2; }); dirty = true; };
  const poseFor = (key) => {
    const p = { ...cfg.heroRing.poses[key] };
    if (innerWidth / innerHeight < 0.85) { p.x *= 0.2; p.y = key === 'hero' ? -0.62 : p.y; p.s *= 1.15; } // phones: ring stays behind the stacked content
    return p;
  };
  const target = () => {
    if (reduced) return poseFor('hero');
    const vc = scrollY + innerHeight / 2;
    let i = 0;
    while (i < centers.length - 2 && vc > centers[i + 1]) i++;
    const t = smooth(Math.min(1, Math.max(0, (vc - centers[i]) / (centers[i + 1] - centers[i] || 1))));
    const a = poseFor(sections[i].dataset.ring), b = poseFor(sections[i + 1].dataset.ring);
    return Object.fromEntries(KEYS.map((k) => [k, a[k] + (b[k] - a[k]) * t]));
  };

  measure();
  let cur = target(), time = 0, last = performance.now(), raf = 0, mx = 0, my = 0, pmx = 0, pmy = 0;
  if (!reduced && matchMedia('(pointer: fine)').matches)
    on(window, 'pointermove', (ev) => { pmx = ev.clientX / innerWidth - 0.5; pmy = ev.clientY / innerHeight - 0.5; });
  on(window, 'resize', measure);
  on(window, 'scroll', () => { dirty = true; }, { passive: true });
  document.fonts?.ready.then(measure);

  const frame = (now) => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const tgt = target();
    let moving = false;
    for (const k of KEYS) { const d = tgt[k] - cur[k]; if (Math.abs(d) > 1e-4) moving = true; cur[k] += d * (reduced ? 1 : 1 - Math.exp(-dt * 6)); }
    mx += (pmx - mx) * 0.06; my += (pmy - my) * 0.06;
    if (Math.abs(pmx - mx) + Math.abs(pmy - my) > 1e-4) moving = true;
    if (!paused) time += dt * cfg.heroRing.motionIntensity;
    if (!draw || (paused && !moving && !dirty)) return; // nothing changed: skip the frame
    dirty = false;
    const wob = paused ? 0 : cfg.heroRing.motionIntensity;
    const pose = { ...cur, ry: cur.ry + Math.sin(time * 0.35) * 0.1 * wob + mx * 0.25, rx: cur.rx + Math.sin(time * 0.27) * 0.05 * wob + my * 0.15, rz: cur.rz + Math.sin(time * 0.2) * 0.04 * wob };
    draw(pose, { time, scroll: scrollY * 0.0006, dim: innerWidth / innerHeight < 0.85 ? 0.62 : 1 });
  };
  raf = requestAnimationFrame(frame);

  return () => { cancelAnimationFrame(raf); off.forEach((f) => f()); io.disconnect(); reveal?.disconnect(); };
}
