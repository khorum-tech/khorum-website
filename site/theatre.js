// khorum.org's only script. Everything it does is an extra: with it blocked, the page still shows the flat theatre
// plan and the whole list.
//
//   1. Lifts the plan into a 3D theatre that turns slowly and follows the pointer.
//   2. Ties each seat to its entry: point at one and the other lights up; click a seat to jump to the entry.
//   3. Makes the language buttons narrow the library index.
//   4. With more than one app, makes the app buttons bring that app's panel into view.
(() => {
  "use strict";
  const svg = document.querySelector(".theatre");
  const NS = "http://www.w3.org/2000/svg";
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const rad = (deg) => (deg * Math.PI) / 180;

  // ---- Seats and entries ----------------------------------------------------------------------------------
  const seats = svg ? [...svg.querySelectorAll(".seat-at")] : [];
  const entryOf = (seat) => document.getElementById(seat.dataset.id);
  for (const seat of seats) {
    const entry = entryOf(seat);
    if (!entry) continue;
    const light = (on) => {
      seat.classList.toggle("is-lit", on);
      entry.classList.toggle("is-lit", on);
    };
    seat.addEventListener("pointerenter", () => light(true));
    seat.addEventListener("pointerleave", () => light(false));
    seat.addEventListener("click", () => {
      entry.scrollIntoView({ behavior: still.matches ? "auto" : "smooth", block: "center", inline: "start" });
      history.replaceState(null, "", `#${seat.dataset.id}`);
    });
    entry.addEventListener("pointerenter", () => seat.classList.add("is-lit"));
    entry.addEventListener("pointerleave", () => seat.classList.remove("is-lit"));
    entry.addEventListener("focusin", () => seat.classList.add("is-lit"));
    entry.addEventListener("focusout", () => seat.classList.remove("is-lit"));
  }

  // ---- Language filter ------------------------------------------------------------------------------------
  const filter = document.querySelector(".filter");
  if (filter) {
    const rows = [...document.querySelectorAll(".rows > .row")];
    const chips = [...filter.querySelectorAll(".chip")];
    const has = (el, language) => !language || el.dataset.languages.split(" ").includes(language);
    filter.hidden = false;
    filter.addEventListener("click", (event) => {
      const chip = event.target.closest(".chip");
      if (!chip) return;
      const language = chip.dataset.language;
      for (const c of chips) c.setAttribute("aria-pressed", String(c === chip));
      for (const row of rows) row.hidden = !has(row, language);
      for (const seat of seats) seat.classList.toggle("is-dim", !has(seat, language));
    });
  }

  // ---- App panels, one at a time --------------------------------------------------------------------------
  const pager = document.querySelector(".pager");
  const panels = document.querySelector(".panels.is-carousel");
  if (pager && panels) {
    const chips = [...pager.querySelectorAll(".chip")];
    pager.hidden = false;
    panels.classList.add("is-paged");
    pager.addEventListener("click", (event) => {
      const chip = event.target.closest(".chip");
      const panel = chip && document.getElementById(chip.dataset.show);
      if (panel) panels.scrollTo({ left: panel.offsetLeft, behavior: still.matches ? "auto" : "smooth" });
    });
    // Whichever panel fills the view, by button, swipe or a link to it, is the one marked as showing.
    const showing = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          for (const chip of chips) chip.setAttribute("aria-pressed", String(chip.dataset.show === entry.target.id));
        }
      },
      { root: panels, threshold: 0.6 },
    );
    for (const panel of panels.children) showing.observe(panel);
  }

  // ---- The theatre in 3D ----------------------------------------------------------------------------------
  if (!svg) return;
  const tiers = svg.dataset.tiers.split(",").map(Number);
  const aisleAngles = svg.dataset.aisles.split(",").map(Number);
  const RISE = 17; // how much higher each tier sits than the one in front
  const STEP = tiers[1] - tiers[0];
  const DISTANCE = 1100; // camera distance, for a mild perspective
  const REST = { yaw: rad(-12), pitch: rad(40) };
  const height = (tier) => tier * RISE;

  // World: x to the right, y up, z away from the stage. A camera pitch of 90 degrees looks straight down, which
  // is exactly the flat plan the build drew, so the opening move starts from the picture already on screen.
  let yaw = 0;
  let pitch = rad(90);
  const project = (x, y, z) => {
    const xr = x * Math.cos(yaw) + z * Math.sin(yaw);
    const zr = -x * Math.sin(yaw) + z * Math.cos(yaw);
    const up = zr * Math.sin(pitch) + y * Math.cos(pitch);
    const depth = zr * Math.cos(pitch) - y * Math.sin(pitch);
    const scale = DISTANCE / (DISTANCE + depth);
    return [xr * scale, -up * scale, scale];
  };
  const trace = (points, close = false) =>
    points.map(([x, y, z], i) => {
      const [sx, sy] = project(x, y, z);
      return `${i ? "L" : "M"}${sx.toFixed(1)} ${sy.toFixed(1)}`;
    }).join("") + (close ? "Z" : "");
  const arc = (r, y, from = 0, to = 180, parts = 40) =>
    Array.from({ length: parts + 1 }, (_, i) => {
      const a = rad(from + ((to - from) * i) / parts);
      return [r * Math.cos(a), y, r * Math.sin(a)];
    });

  // Each shape is a function of the camera, so a frame is: project every shape again and set its path.
  const plan = svg.querySelector(".plan");
  plan.replaceChildren();
  const shapes = [];
  const add = (className, points, close = false) => {
    const path = document.createElementNS(NS, "path");
    if (className) path.setAttribute("class", className);
    plan.append(path);
    shapes.push({ path, points, close });
  };
  // Painted back to front, so nearer tiers cover the ones behind them: each tier is a tread (where people sit)
  // and a riser (the step up to it).
  const back = tiers.at(-1) + STEP * 0.6;
  for (let tier = tiers.length - 1; tier >= 0; tier--) {
    const [r, y] = [tiers[tier], height(tier)];
    const behind = tiers[tier + 1] ?? back;
    add("tread", [...arc(r, y), ...arc(behind, y).reverse()], true);
    if (tier < tiers.length - 1) add("crowd", arc(r + STEP / 2, y, 3, 177));
    if (tier > 0) add("riser", [...arc(r, height(tier - 1)), ...arc(r, y).reverse()], true);
  }
  for (const deg of aisleAngles) {
    const [c, s] = [Math.cos(rad(deg)), Math.sin(rad(deg))];
    const stairs = [];
    tiers.forEach((r, tier) => {
      if (tier > 0) stairs.push([r * c, height(tier - 1), r * s]);
      stairs.push([r * c, height(tier), r * s]);
    });
    stairs.push([back * c, height(tiers.length - 1), back * s]);
    add("", stairs);
  }
  add("floor", arc(tiers[0], 0), true); // the ground in front of the first tier
  add("", arc(42, 0, 0, 360, 48), true); // the orchestra
  const [x0, x1, z0, z1, top] = [-96, 96, -34, -16, 26]; // the stage building: back, sides, front, roof
  const wall = (xa, za, xb, zb) => add("stage", [[xa, 0, za], [xb, 0, zb], [xb, top, zb], [xa, top, za]], true);
  wall(x0, z1, x1, z1);
  wall(x0, z0, x0, z1);
  wall(x1, z0, x1, z1);
  wall(x0, z0, x1, z0);
  add("stage roof", [[x0, top, z0], [x1, top, z0], [x1, top, z1], [x0, top, z1]], true);

  const marks = seats.map((seat) => {
    const tier = Number(seat.dataset.tier);
    const a = rad(Number(seat.dataset.deg));
    const r = tiers[tier] + STEP / 2;
    const circle = seat.querySelector("circle");
    return {
      at: [r * Math.cos(a), height(tier) + 4, r * Math.sin(a)],
      circle,
      size: Number(circle.getAttribute("r")),
      text: seat.querySelector("text"),
    };
  });

  // Redrawing the theatre rewrites every path, and the browser then repaints the whole drawing. So a frame only
  // draws when the camera has moved enough to see.
  let drawn = { yaw: NaN, pitch: NaN };
  const draw = () => {
    if (Math.abs(yaw - drawn.yaw) < 2e-4 && Math.abs(pitch - drawn.pitch) < 2e-4) return;
    drawn = { yaw, pitch };
    for (const { path, points, close } of shapes) path.setAttribute("d", trace(points, close));
    for (const { at, circle, size, text } of marks) {
      const [x, y, scale] = project(...at);
      circle.setAttribute("cx", x.toFixed(1));
      circle.setAttribute("cy", y.toFixed(1));
      circle.setAttribute("r", (size * scale).toFixed(1));
      if (text) {
        text.setAttribute("x", x.toFixed(1));
        text.setAttribute("y", (y - 15).toFixed(1));
      }
    }
  };

  svg.classList.add("is-3d");
  if (still.matches) {
    // No motion wanted: show the theatre already raised, and leave it alone.
    ({ yaw, pitch } = REST);
    draw();
    return;
  }

  const pointer = { x: 0, y: 0 }; // -1..1 across the hero, 0 when the pointer is elsewhere
  const hero = svg.closest(".hero") ?? svg;
  // Measured once per pointer visit, not on every move, so moving the pointer never forces a layout.
  let box = null;
  hero.addEventListener("pointerenter", () => (box = null));
  hero.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch") return;
    box ??= hero.getBoundingClientRect();
    pointer.x = ((event.clientX - box.left) / box.width) * 2 - 1;
    pointer.y = ((event.clientY - box.top) / box.height) * 2 - 1;
  });
  hero.addEventListener("pointerleave", () => Object.assign(pointer, { x: 0, y: 0 }));

  const ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
  const RAISE = { delay: 350, length: 1700 };
  let started = 0;
  let frame = 0;
  let visible = true;
  // While the page scrolls (a wheel, a swipe, or the smooth scroll after clicking Apps or Libraries), the theatre
  // holds still: repainting it on every frame of a scroll is what made those links stutter. It picks up again a
  // moment after the scrolling stops.
  let scrolling = false;
  let settle = 0;
  const tick = (now) => {
    frame = 0;
    started ||= now;
    const raised = ease(Math.min(1, Math.max(0, (now - started - RAISE.delay) / RAISE.length)));
    const sway = Math.sin((now - started) / 4200) * rad(9);
    const wantYaw = (REST.yaw + sway + pointer.x * rad(24)) * raised;
    const wantPitch = rad(90) + (REST.pitch - pointer.y * rad(9) - rad(90)) * raised;
    const follow = raised < 1 ? 1 : 0.07; // follow the opening move exactly, then drift after the pointer
    yaw += (wantYaw - yaw) * follow;
    pitch += (wantPitch - pitch) * follow;
    draw();
    if (visible && !scrolling && !document.hidden) frame = requestAnimationFrame(tick);
  };
  const run = () => {
    if (!frame && visible && !scrolling && !document.hidden) frame = requestAnimationFrame(tick);
  };
  const pause = () => {
    scrolling = true;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    clearTimeout(settle);
    settle = setTimeout(() => {
      scrolling = false;
      box = null;
      run();
    }, 200);
  };
  addEventListener("scroll", pause, { passive: true });
  // Clicking an in-page link starts a smooth scroll; stop drawing before its first frame, not after.
  document.addEventListener("click", (event) => {
    if (event.target.closest?.('a[href^="#"]')) pause();
  });
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    run();
  }).observe(svg);
  document.addEventListener("visibilitychange", run);
  run();
})();
