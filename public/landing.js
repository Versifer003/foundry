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
    title: 'Where startups and founding teams form',
    sub: "Foundry connects founders, and people ready to join a founding team, through what they can actually do. List what you can help with and what you're looking for, and we match you with the people who fit.",
    primary: 'Create your profile',
    secondary: 'Sign in',
    // The hero visual: one example match, drawn in HTML. Rows are [you're looking for, they can help with]; equal names are a fit.
    preview: {
      label: 'Suggested for you',
      person: { initials: 'MC', name: 'Maya Chen', first: 'Maya', role: 'CEO · Helix Labs', badge: 'Verified founder' },
      rows: [['Enterprise sales', 'Enterprise sales'], ['Pricing', 'Pricing'], ['Design partners', 'Fundraising']],
      note: "We start enterprise pilots next month. I'd value 20 minutes on how you priced Helix for the first three customers.",
      button: 'Send request',
    },
  },
  steps: {
    kicker: 'How it works',
    title: 'Three steps to the right conversation',
    items: [
      ['Profile built on skills', "What you've proven, and what you need right now. Two short lists do the matching."],
      ['Matched on fit', 'People who can help with what you need come first, then people who need what you know.'],
      ['Connect with a reason', 'Every request carries a short note. Messages open only after it is accepted.'],
    ],
  },
  audiences: {
    kicker: 'Members',
    title: 'Two kinds of members, one network',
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
    title: 'Built to stay serious',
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
    title: 'Progress, asks and introductions',
    items: [
      ['Asks that reach the right people', 'Ask and Team posts are sent to members with the matching skills.'],
      ['“I can help” starts an introduction', 'One click turns a post into a connection request about it.'],
      ['Replies and a focus status', "Comment on posts and share what you're working on this week."],
    ],
  },
  contactCta: { title: 'Ready to find your people?', sub: 'Free to join', primary: 'Create your profile', secondary: 'Sign in' },
};

const NOTE_MAX = 300; // matches the connection note limit in server.js
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const e = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);
const check = `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 10.5l3.2 3.2L15 6.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function preview(p) {
  const fits = p.rows.filter(([a, b]) => a === b).map(([a]) => a);
  const label = `Example match: ${p.person.name}, ${p.person.role}, can help with ${fits.join(' and ')}, which you are looking for.`;
  return `<figure class="lp-preview" role="img" aria-label="${e(label)}">
    <div class="lp-pv-label"><span>${e(p.label)}</span><span>Example</span></div>
    <div class="lp-pv-person"><span class="lp-pv-av">${e(p.person.initials)}</span>
      <span><b>${e(p.person.name)}</b><small>${e(p.person.role)}</small></span><span class="lp-pv-badge">${e(p.person.badge)}</span></div>
    <div class="lp-pv-grid">
      <span class="lp-pv-head">You're looking for</span><span></span><span class="lp-pv-head">${e(p.person.first)} can help with</span>
      ${p.rows.map(([a, b]) => {
        const fit = a === b ? ' fit' : '';
        return `<span class="lp-pv-skill${fit}">${e(a)}</span><span class="${fit ? 'lp-pv-link' : ''}"></span><span class="lp-pv-skill${fit}">${e(b)}</span>`;
      }).join('')}
    </div>
    <div class="lp-pv-note">${e(p.note)}</div>
    <div class="lp-pv-foot"><span class="lp-pv-count">${p.note.length} / ${NOTE_MAX}</span><span class="lp-pv-btn">${e(p.button)}</span></div>
  </figure>`;
}

function markup(c) {
  const { hero } = c;
  const ctas = (p, s) => `<div class="lp-ctas"><a class="lp-btn primary" href="${c.links.join}">${e(p)}</a><a class="lp-btn ghost" href="${c.links.signIn}">${e(s)}</a></div>`;
  const head = (k, t, id) => `<p class="lp-kicker">${e(k)}</p><h2 class="lp-h2" id="${id}-title">${e(t)}</h2>`;
  return `
  <a class="lp-skip" href="#lp-main" data-scroll="lp-main">Skip to content</a>
  <header class="lp-head">
    <a class="lp-brand" href="#top" data-scroll="top" aria-label="${e(c.brand.name)}, back to top"><span class="lp-logo">${e(c.brand.name)}</span></a>
    <nav class="lp-nav" aria-label="Sections">${c.nav.map((n) => `<a href="#${n.id}" data-scroll="${n.id}">${e(n.label)}</a>`).join('')}</nav>
    <div class="lp-head-cta"><a class="lp-link" href="${c.links.signIn}">Sign in</a><a class="lp-btn primary sm" href="${c.links.join}">Create profile</a></div>
  </header>
  <main id="lp-main" tabindex="-1">
    <section class="lp-sec lp-hero" aria-labelledby="hero-title">
      <div class="lp-wrap">
        <div>
          <p class="lp-kicker">${e(hero.kicker)}</p>
          <h1 id="hero-title">${e(hero.title)}</h1>
          <p class="lp-sub">${e(hero.sub)}</p>
          ${ctas(hero.primary, hero.secondary)}
        </div>
        ${preview(hero.preview)}
      </div>
    </section>

    <section class="lp-sec" id="how" aria-labelledby="how-title" tabindex="-1">
      <div class="lp-wrap lp-split">
        <div>${head(c.steps.kicker, c.steps.title, 'how')}</div>
        <ol class="lp-steps">${c.steps.items.map(([t, d], i) => `<li><span class="lp-num">0${i + 1}</span><div><h3>${e(t)}</h3><p class="lp-d">${e(d)}</p></div></li>`).join('')}</ol>
      </div>
    </section>

    <section class="lp-sec" id="members" aria-labelledby="members-title" tabindex="-1">
      <div class="lp-wrap">
        ${head(c.audiences.kicker, c.audiences.title, 'members')}
        <div class="lp-grid-2">${c.audiences.items.map(([t, list]) => `<article class="lp-aud"><h3>${e(t)}</h3>
          <ul class="lp-checks">${list.map((x) => `<li>${check}<span>${e(x)}</span></li>`).join('')}</ul></article>`).join('')}</div>
      </div>
    </section>

    <section class="lp-sec" id="trust" aria-labelledby="trust-title" tabindex="-1">
      <div class="lp-wrap">
        ${head(c.trust.kicker, c.trust.title, 'trust')}
        <ul class="lp-rows">${c.trust.items.map(([t, d]) => `<li><h3>${e(t)}</h3><p class="lp-d">${e(d)}</p></li>`).join('')}</ul>
      </div>
    </section>

    <section class="lp-sec" aria-labelledby="features-title">
      <div class="lp-wrap">
        ${head(c.features.kicker, c.features.title, 'features')}
        <div class="lp-cols">${c.features.items.map(([t, d]) => `<div><h3>${e(t)}</h3><p class="lp-d">${e(d)}</p></div>`).join('')}</div>
      </div>
    </section>

    <section class="lp-sec lp-cta" aria-labelledby="cta-title">
      <h2 class="lp-h2" id="cta-title">${e(c.contactCta.title)}</h2>
      <p class="lp-sub">${e(c.contactCta.sub)}</p>
      ${ctas(c.contactCta.primary, c.contactCta.secondary)}
    </section>
  </main>
  <footer class="lp-foot">
    <span>© ${new Date().getFullYear()} ${e(c.brand.name)}</span>
    <span class="lp-foot-links"><a href="${c.links.signIn}">Sign in</a><a href="${c.links.join}">Create profile</a></span>
  </footer>`;
}

// ---------- page ----------
export function renderLanding(root, cfg = LANDING) {
  root.innerHTML = `<div class="lp" id="top">${markup(cfg)}</div>`;
  const lp = root.firstElementChild;
  fetch(cfg.brand.logo).then((r) => (r.ok ? r.text() : '')).then((svg) => {
    if (svg.startsWith('<svg') && !/<script|\son\w+=/i.test(svg)) lp.querySelector('.lp-logo').innerHTML = svg.replace('<svg', '<svg aria-hidden="true" focusable="false"');
  }).catch(() => {}); // the brand name stays as text if the file can't load
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Section links scroll in place; the app's own routes (#/join, #/login) still navigate.
  const onClick = (ev) => {
    const a = ev.target.closest('[data-scroll]');
    if (!a) return;
    ev.preventDefault();
    const target = a.dataset.scroll === 'top' ? lp : lp.querySelector(`#${a.dataset.scroll}`);
    target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
    if (target !== lp) target.focus({ preventScroll: true });
  };
  lp.addEventListener('click', onClick);

  // Active nav item follows the section in view.
  const navLinks = [...lp.querySelectorAll('.lp-nav a')];
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting)
      navLinks.forEach((a) => (a.dataset.scroll === en.target.id ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
  }, { rootMargin: '-45% 0px -50% 0px' });
  lp.querySelectorAll('.lp-sec').forEach((s) => io.observe(s));

  return () => { lp.removeEventListener('click', onClick); io.disconnect(); };
}
