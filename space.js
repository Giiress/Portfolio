/**
 * SPACE ENGINE — realistic deep-space background
 * Features: multi-layer parallax stars, nebulae, animated sun with corona,
 *           shooting stars. Camera drag is handled by the universe engine
 *           (index.html); this file reads window.SPACE_CAM for parallax.
 */
(function () {
  const canvas = document.getElementById('starfield');
  if (!canvas) return;
  const ctx = canvas.getContext('2d', { alpha: false }); // fond opaque : composition moins coûteuse

  let W, H;

  // On project pages (no universe engine) we allow drag directly on the canvas
  const IS_PROJECT = !document.getElementById('universe');
  // Respecte le réglage système « réduire les animations » : ciel figé, pas d'étoiles filantes
  const RM = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  const reduced = () => !!(RM && RM.matches);
  let cam  = { x: 0, y: 0 };
  let vel  = { x: 0, y: 0 };
  let drag = { active: false, sx: 0, sy: 0, cx: 0, cy: 0 };

  // ── SPRITES ───────────────────────────────────────────────────────────────
  // Les halos (shadowBlur) et les grands dégradés coûtent cher : on les peint une
  // seule fois hors écran, puis on ne fait que recopier l'image à chaque frame.
  const SPRITE_SS = 2; // suréchantillonnage, pour rester net entre deux pixels
  function makeSprite(half, paint) {
    const c = document.createElement('canvas');
    c.width = c.height = Math.ceil(half * 2 * SPRITE_SS);
    const g = c.getContext('2d');
    g.scale(SPRITE_SS, SPRITE_SS);
    g.translate(half, half);
    paint(g);
    return { c, half };
  }
  function drawSprite(sp, x, y) {
    ctx.drawImage(sp.c, x - sp.half, y - sp.half, sp.half * 2, sp.half * 2);
  }

  // ── LAYERS ────────────────────────────────────────────────────────────────
  const LAYER_CFG = [
    { count: 500, rMin: 0.15, rMax: 0.65, parallax: 0.06, twinkle: 0.018 },
    { count: 200, rMin: 0.4,  rMax: 1.1,  parallax: 0.18, twinkle: 0.012 },
    { count:  70, rMin: 1.0,  rMax: 2.2,  parallax: 0.38, twinkle: 0.008 },
    { count:  18, rMin: 2.3,  rMax: 3.5,  parallax: 0.62, twinkle: 0.005 },
  ];
  let layers = [];

  // ── NEBULAE ───────────────────────────────────────────────────────────────
  const NEBULA_CFG = [
    { wx: 0.15, wy: 0.22, rx: 0.28, ry: 0.18, c0: 'rgba(60,0,120,0.18)',  c1: 'rgba(30,0,80,0.06)',  parallax: 0.04 },
    { wx: 0.70, wy: 0.15, rx: 0.22, ry: 0.14, c0: 'rgba(0,60,140,0.16)',  c1: 'rgba(0,30,90,0.06)',  parallax: 0.03 },
    { wx: 0.55, wy: 0.72, rx: 0.30, ry: 0.20, c0: 'rgba(80,10,60,0.14)',  c1: 'rgba(40,0,40,0.05)',  parallax: 0.05 },
    { wx: 0.20, wy: 0.65, rx: 0.18, ry: 0.22, c0: 'rgba(0,40,80,0.12)',   c1: 'rgba(0,20,60,0.04)',  parallax: 0.03 },
    { wx: 0.82, wy: 0.50, rx: 0.16, ry: 0.26, c0: 'rgba(100,20,10,0.10)', c1: 'rgba(60,10,0,0.04)',  parallax: 0.04 },
    { wx: 0.40, wy: 0.40, rx: 0.12, ry: 0.10, c0: 'rgba(0,80,100,0.09)',  c1: 'rgba(0,40,60,0.03)',  parallax: 0.06 },
  ];

  // ── SUN (only on project pages) ───────────────────────────────────────────
  const SUN = { wx: 0.82, wy: 0.13, r: 0, parallax: 0.10, coronaRays: 24 };

  // ── SHOOTING STARS ────────────────────────────────────────────────────────
  let shooters = [];
  let nextShooter = 0;

  // ── RESIZE ────────────────────────────────────────────────────────────────
  // Fond fixe (dégradé + nébuleuses + atmosphère du soleil), repeint seulement
  // au redimensionnement ou quand la caméra a assez bougé pour que ça se voie.
  const backdrop = document.createElement('canvas');
  const bctx = backdrop.getContext('2d', { alpha: false });
  const BACKDROP_STEP = 6; // unités caméra : moins d'un demi-pixel de parallaxe
  let backdropCam = null, sunSprite = null, needsDraw = true;

  function resize() {
    W = canvas.width  = window.innerWidth;
    H = canvas.height = window.innerHeight;
    SUN.r = Math.min(W, H) * 0.055;
    sunSprite = null;
    backdrop.width = W; backdrop.height = H;
    backdropCam = null;
    needsDraw = true;
    buildLayers();
  }

  function buildLayers() {
    layers = LAYER_CFG.map(cfg => {
      const arr = [];
      for (let i = 0; i < cfg.count; i++) arr.push({
        wx:    (Math.random() - 0.5) * W * 2.8,
        wy:    (Math.random() - 0.5) * H * 2.8,
        r:     cfg.rMin + Math.random() * (cfg.rMax - cfg.rMin),
        base:  0.15 + Math.random() * 0.7,
        speed: cfg.twinkle * (0.6 + Math.random() * 0.8),
        phase: Math.random() * Math.PI * 2,
        tint:  Math.random() < 0.08 ? 1 : Math.random() < 0.06 ? 2 : 0,
      });
      return { cfg, stars: arr };
    });
  }

  // ── GET CAM (reads universe engine cam if on home page) ───────────────────
  function getCam() {
    if (!IS_PROJECT && window.SPACE_CAM) return window.SPACE_CAM;
    return cam;
  }

  // ── SHOOTING STARS ────────────────────────────────────────────────────────
  function spawnShooter() {
    const angle = (Math.PI / 5) + Math.random() * (Math.PI / 6);
    const speed = 8 + Math.random() * 14;
    shooters.push({
      x: Math.random() * W, y: -20,
      vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
      len: 120 + Math.random() * 220,
      speed, life: 1,
      decay: 0.012 + Math.random() * 0.01,
      width: 1 + Math.random() * 1.5,
    });
    nextShooter = Date.now() + 1800 + Math.random() * 5000;
  }

  function updateShooters(k) { // k = nombre de frames 60 Hz écoulées
    if (Date.now() > nextShooter) spawnShooter();
    shooters = shooters.filter(s => s.life > 0);
    for (const s of shooters) { s.x += s.vx * k; s.y += s.vy * k; s.life -= s.decay * k; }
  }

  function drawShooters() {
    for (const s of shooters) {
      const alpha = Math.pow(s.life, 2);
      const tx = s.x - s.vx / s.speed * s.len;
      const ty = s.y - s.vy / s.speed * s.len;
      const grad = ctx.createLinearGradient(s.x, s.y, tx, ty);
      grad.addColorStop(0,    `rgba(255,255,255,${(alpha * .95).toFixed(3)})`);
      grad.addColorStop(0.15, `rgba(200,220,255,${(alpha * .6).toFixed(3)})`);
      grad.addColorStop(1,    'rgba(180,200,255,0)');
      ctx.save();
      ctx.strokeStyle = grad; ctx.lineWidth = s.width * alpha;
      ctx.lineCap = 'round';
      ctx.shadowBlur = 8; ctx.shadowColor = `rgba(200,220,255,${(alpha * .4).toFixed(3)})`;
      ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(tx, ty); ctx.stroke();
      ctx.restore();
    }
  }

  function paintSunDisk(g, r) {
    // Mid glow
    const mg = g.createRadialGradient(0, 0, r * .3, 0, 0, r * 2.5);
    mg.addColorStop(0,   'rgba(255,230,140,.22)');
    mg.addColorStop(.4,  'rgba(255,180,60,.1)');
    mg.addColorStop(1,   'transparent');
    g.fillStyle = mg;
    g.beginPath(); g.arc(0, 0, r * 2.5, 0, Math.PI * 2); g.fill();

    // Disk (shadowBlur ignore l'échelle du contexte, d'où SPRITE_SS)
    const dk = g.createRadialGradient(-r * .25, -r * .25, r * .05, 0, 0, r);
    dk.addColorStop(0,   'rgba(255,255,220,1)');
    dk.addColorStop(.35, 'rgba(255,230,120,1)');
    dk.addColorStop(.7,  'rgba(255,180,40,1)');
    dk.addColorStop(1,   'rgba(220,100,20,.9)');
    g.fillStyle = dk;
    g.shadowBlur = 60 * SPRITE_SS; g.shadowColor = 'rgba(255,180,60,.6)';
    g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill();
    g.shadowBlur = 0;

    // Limb darkening
    const lb = g.createRadialGradient(0, 0, r * .6, 0, 0, r);
    lb.addColorStop(0, 'transparent'); lb.addColorStop(1, 'rgba(160,60,0,.35)');
    g.fillStyle = lb;
    g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill();
  }

  // ── SUN (project pages only) ──────────────────────────────────────────────
  function drawSun(t, c) {
    const px = W * SUN.wx - c.x * SUN.parallax;
    const py = H * SUN.wy - c.y * SUN.parallax;
    const r  = SUN.r;

    ctx.save();

    // Corona
    for (let i = 0; i < SUN.coronaRays; i++) {
      const ang   = (Math.PI * 2 / SUN.coronaRays) * i + .04 * Math.sin(t * .0008 + i * 1.3);
      const inner = r * 1.1;
      const outer = r * (2.2 + .5 * Math.sin(t * .0006 + i * .7));
      const al    = (.08 + .05 * Math.sin(t * .001 + i * .9)).toFixed(3);
      const rg    = ctx.createLinearGradient(
        px + Math.cos(ang) * inner, py + Math.sin(ang) * inner,
        px + Math.cos(ang) * outer, py + Math.sin(ang) * outer
      );
      rg.addColorStop(0, `rgba(255,210,100,${al})`);
      rg.addColorStop(1, 'transparent');
      ctx.strokeStyle = rg; ctx.lineWidth = 2 + 3 * Math.sin(t * .0005 + i);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(px + Math.cos(ang) * inner, py + Math.sin(ang) * inner);
      ctx.lineTo(px + Math.cos(ang) * outer, py + Math.sin(ang) * outer);
      ctx.stroke();
    }

    // Disque + lueur : ne changent pas, donc pré-rendus
    if (!sunSprite) sunSprite = makeSprite(r + Math.max(r * 1.5, 70), g => paintSunDisk(g, r));
    drawSprite(sunSprite, px, py);

    // Lens flares
    const fd = { x: .5 - SUN.wx, y: .5 - SUN.wy };
    for (const f of [
      { t: .15, r: 6,  a: .18 }, { t: .30, r: 14, a: .10 },
      { t: .50, r: 22, a: .14 }, { t: .65, r: 8,  a: .08 },
      { t: .85, r: 35, a: .07 }, { t: 1.10, r: 18, a: .09 },
    ]) {
      const fx = px + fd.x * W * f.t, fy = py + fd.y * H * f.t;
      const fg = ctx.createRadialGradient(fx, fy, 0, fx, fy, f.r);
      fg.addColorStop(0, `rgba(255,240,200,${f.a})`);
      fg.addColorStop(1, 'transparent');
      ctx.fillStyle = fg;
      ctx.beginPath(); ctx.arc(fx, fy, f.r, 0, Math.PI * 2); ctx.fill();
    }

    ctx.restore();
  }

  // ── NEBULAE ───────────────────────────────────────────────────────────────
  function drawNebulae(c) {
    for (const n of NEBULA_CFG) {
      const px = n.wx * W - c.x * n.parallax;
      const py = n.wy * H - c.y * n.parallax;
      const rx = n.rx * W, ry = n.ry * H;
      const r  = Math.max(rx, ry);
      bctx.save(); bctx.scale(rx / r, ry / r);
      const sx = px * (r / rx), sy = py * (r / ry);
      const g  = bctx.createRadialGradient(sx, sy, 0, sx, sy, r);
      g.addColorStop(0, n.c0); g.addColorStop(.5, n.c1); g.addColorStop(1, 'transparent');
      bctx.fillStyle = g;
      bctx.beginPath(); bctx.arc(sx, sy, r, 0, Math.PI * 2); bctx.fill();
      bctx.restore();
    }
  }

  // ── BACKDROP (static layer) ───────────────────────────────────────────────
  function paintBackdrop(c) {
    const bg = bctx.createRadialGradient(W * .5, H * .3, 0, W * .5, H * .5, Math.max(W, H) * .9);
    bg.addColorStop(0,   '#08062a');
    bg.addColorStop(.4,  '#04041a');
    bg.addColorStop(1,   '#02020e');
    bctx.fillStyle = bg; bctx.fillRect(0, 0, W, H);

    drawNebulae(c);

    if (IS_PROJECT) {
      const px = W * SUN.wx - c.x * SUN.parallax;
      const py = H * SUN.wy - c.y * SUN.parallax;
      const r  = SUN.r;
      const atmo = bctx.createRadialGradient(px, py, r * .5, px, py, r * 9);
      atmo.addColorStop(0,   'rgba(255,200,80,.04)');
      atmo.addColorStop(.3,  'rgba(255,160,40,.022)');
      atmo.addColorStop(1,   'transparent');
      bctx.fillStyle = atmo;
      bctx.beginPath(); bctx.arc(px, py, r * 9, 0, Math.PI * 2); bctx.fill();
    }
    backdropCam = { x: c.x, y: c.y };
  }

  // ── STARS ─────────────────────────────────────────────────────────────────
  const TINTS = [null, [200, 220, 255], [255, 220, 180]];

  const STAR_FILL = TINTS.map(c => c ? `rgb(${c.join(',')})` : 'white');

  function buildStarSprites(s) {
    const rgb   = (TINTS[s.tint] || [255, 255, 255]).join(',');
    const spike = s.r * 4;
    s.spikes = makeSprite(spike + 1, g => {
      for (const [x1, y1, x2, y2, w, h] of [
        [-spike, 0, spike, 0, spike * 2, 1],
        [0, -spike, 0, spike, 1, spike * 2],
      ]) {
        const sg = g.createLinearGradient(x1, y1, x2, y2);
        sg.addColorStop(0,  'transparent');
        sg.addColorStop(.5, `rgb(${rgb})`);
        sg.addColorStop(1,  'transparent');
        g.fillStyle = sg; g.fillRect(x1, y1, w, h);
      }
    });
    s.glow = makeSprite(s.r * 7, g => {
      g.shadowBlur = s.r * 5 * SPRITE_SS; g.shadowColor = STAR_FILL[s.tint];
      g.fillStyle  = STAR_FILL[s.tint];
      g.beginPath(); g.arc(0, 0, s.r, 0, Math.PI * 2); g.fill();
    });
  }

  function drawLayers(t, c) {
    for (const layer of layers) {
      for (const s of layer.stars) {
        const sx = W / 2 + s.wx - c.x * layer.cfg.parallax;
        const sy = H / 2 + s.wy - c.y * layer.cfg.parallax;
        const pad = s.r * 4;
        if (sx < -pad || sx > W + pad || sy < -pad || sy > H + pad) continue;

        const a = s.base * (0.45 + 0.55 * Math.sin(t * s.speed + s.phase));
        if (a <= 0) continue;

        if (s.r > 1.5) {
          if (!s.glow) buildStarSprites(s);
          ctx.globalAlpha = a * a * 0.35;
          drawSprite(s.spikes, sx, sy);
          ctx.globalAlpha = a;
          drawSprite(s.glow, sx, sy);
        } else {
          ctx.globalAlpha = a;
          ctx.fillStyle = STAR_FILL[s.tint];
          ctx.beginPath(); ctx.arc(sx, sy, s.r, 0, Math.PI * 2); ctx.fill();
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  // ── PROJECT PAGE DRAG (only when no universe canvas) ──────────────────────
  if (IS_PROJECT) {
    function onDown(e) {
      drag.active = true;
      drag.sx = e.clientX ?? e.touches?.[0].clientX;
      drag.sy = e.clientY ?? e.touches?.[0].clientY;
      drag.cx = cam.x; drag.cy = cam.y;
      vel.x = vel.y = 0;
      canvas.style.cursor = 'grabbing';
    }
    function onMove(e) {
      if (!drag.active) return;
      const mx = e.clientX ?? e.touches?.[0].clientX;
      const my = e.clientY ?? e.touches?.[0].clientY;
      const prevX = cam.x, prevY = cam.y;
      cam.x = drag.cx - (mx - drag.sx);
      cam.y = drag.cy - (my - drag.sy);
      vel.x = cam.x - prevX; vel.y = cam.y - prevY;
    }
    function onUp() { drag.active = false; canvas.style.cursor = 'default'; }
    canvas.addEventListener('mousedown',  onDown);
    canvas.addEventListener('mousemove',  onMove);
    canvas.addEventListener('mouseup',    onUp);
    canvas.addEventListener('mouseleave', onUp);
    canvas.addEventListener('touchstart', onDown, { passive: true });
    canvas.addEventListener('touchmove',  onMove, { passive: true });
    canvas.addEventListener('touchend',   onUp);
  }

  // ── MAIN LOOP ─────────────────────────────────────────────────────────────
  const IDLE_MS = 30; // ciel immobile (scintillement seul) : ~30 images/s suffisent
  let lastT = 0, lastCam = { x: 0, y: 0 };

  function loop(t) {
    requestAnimationFrame(loop);

    const c = getCam();
    const moving = drag.active || shooters.length > 0 ||
      Math.abs(c.x - lastCam.x) + Math.abs(c.y - lastCam.y) > .01;
    // SPACE_PAUSED : posé par index.html quand un écran opaque recouvre le ciel
    if (!needsDraw && (window.SPACE_PAUSED || (!moving && (reduced() || t - lastT < IDLE_MS)))) return;

    const k = Math.min(t - lastT, 50) / (1000 / 60); // vitesse identique à 30, 60 ou 144 Hz
    lastT = t; lastCam = { x: c.x, y: c.y };
    needsDraw = false;

    if (!drag.active && IS_PROJECT) {
      const f = Math.pow(0.92, k);
      cam.x += vel.x * k; cam.y += vel.y * k;
      vel.x *= f;         vel.y *= f;
    }

    if (!backdropCam ||
        Math.abs(c.x - backdropCam.x) > BACKDROP_STEP || Math.abs(c.y - backdropCam.y) > BACKDROP_STEP) {
      paintBackdrop(c);
    }
    ctx.drawImage(backdrop, 0, 0);

    const tt = reduced() ? 0 : t;
    if (IS_PROJECT) drawSun(tt, c);
    drawLayers(tt, c);
    if (!reduced()) {
      updateShooters(k);
      drawShooters();
    }
  }

  window.addEventListener('resize', resize);
  resize();
  nextShooter = Date.now() + 800;
  requestAnimationFrame(loop);
})();

// ── Accessibilité clavier sur les pages projet : éléments cliquables non natifs ──
(function () {
  if (document.getElementById('universe')) return; // index.html gère déjà ce cas
  function init() {
    document.querySelectorAll('[onclick]:not(button):not(a):not(input)').forEach(function (el) {
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
      if (!el.hasAttribute('role')) el.setAttribute('role', 'button');
      el.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); }
      });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
