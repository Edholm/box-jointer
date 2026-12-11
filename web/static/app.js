"use strict";

// Box Jointer UI. Layout rules mirror internal/jig (the reference
// implementation); suggestions and width recommendations come from the API.

const $ = (sel) => document.querySelector(sel);

// ---------- Units ----------
// All length formatting and parsing goes through `units`, so the rest of the
// UI never says "mm" or "inches". State, the API and share links are always
// in millimetres; only what the user sees and types changes.
const MM_PER_INCH = 25.4;
const UNITS_KEY = "box-jointer:units";

// mmParam is a length for the URL and storage: always mm.
const mmParam = (mm) => trim((Math.round(mm * 10) / 10).toFixed(1));

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

// fraction formats inches as a mixed fraction rounded to 1/den: 5-7/8".
function fraction(inches, den) {
  const total = Math.round(Math.abs(inches) * den);
  const whole = Math.floor(total / den);
  let num = total % den;
  let d = den;
  if (num) {
    const g = gcd(num, d);
    num /= g;
    d /= g;
  }
  const s = whole && num ? `${whole}-${num}/${d}` : whole ? `${whole}` : num ? `${num}/${d}` : "0";
  return `${s}"`;
}

const metric = {
  id: "mm",
  label: "mm",
  inputMode: "decimal",
  // Approximate length: keys vary slightly, so round to 0.5 mm.
  len(mm) {
    const r = Math.round(mm * 2) / 2;
    return `≈${trim(r.toFixed(1))} mm`;
  },
  delta(mm) {
    const r = Math.round(mm * 10) / 10;
    if (r === 0) return "±0 mm";
    return `${r > 0 ? "+" : "−"}${trim(Math.abs(r).toFixed(1))} mm`;
  },
  // A nominal size, such as a blade thickness: exact, so no ≈.
  size(mm) {
    return `${trim((Math.round(mm * 10) / 10).toFixed(1))} mm`;
  },
  // The key pitch, which is small enough to need more digits.
  pitch(mm) {
    return `≈${mm.toFixed(2)} mm`;
  },
  // Part sizes for a cut list, such as "300 × 100 × 15 mm", to 0.5 mm.
  dims(...mms) {
    return `${mms.map((mm) => trim((Math.round(mm * 2) / 2).toFixed(1))).join(" × ")} mm`;
  },
  // Value for a length input.
  input(mm) {
    return mmParam(mm);
  },
  // parse reads a typed length, returning mm or NaN.
  parse(s) {
    return parseFloat(String(s).replace(",", "."));
  },
};

const imperial = {
  id: "in",
  label: "in",
  // Fractions need "/" and "-", which the decimal keypad lacks.
  inputMode: "text",
  // Lengths to the nearest 1/32": about 0.8 mm, close to the metric 0.5 mm.
  len(mm) {
    return `≈${fraction(mm / MM_PER_INCH, 32)}`;
  },
  delta(mm) {
    const n = Math.round((mm / MM_PER_INCH) * 64);
    if (n === 0) return '±0"';
    return `${n > 0 ? "+" : "−"}${fraction(Math.abs(n) / 64, 64)}`;
  },
  size(mm) {
    return fraction(mm / MM_PER_INCH, 64);
  },
  pitch(mm) {
    return `≈${(mm / MM_PER_INCH).toFixed(4)}"`;
  },
  dims(...mms) {
    return mms.map((mm) => fraction(mm / MM_PER_INCH, 32)).join(" × ");
  },
  // A fraction if the length is a whole 1/32", otherwise decimal inches.
  // Share links round to 0.1 mm (0.002"), so allow that much.
  input(mm) {
    const inches = mm / MM_PER_INCH;
    const n = Math.round(inches * 32);
    if (Math.abs(n / 32 - inches) < 0.002) return fraction(n / 32, 32).replace('"', "");
    return String(parseFloat(inches.toFixed(3)));
  },
  // Accepts 5.875, 5 7/8, 5-7/8, 7/8, with or without " or in.
  parse(s) {
    const t = String(s).trim().replace(",", ".").replace(/\s*("|in|inch|inches)$/i, "");
    let m = t.match(/^(\d+(?:\.\d+)?|\.\d+)$/);
    if (m) return parseFloat(m[1]) * MM_PER_INCH;
    m = t.match(/^(\d+)(?:\s+|\s*-\s*)(\d+)\/(\d+)$/);
    if (m && +m[3]) return (+m[1] + m[2] / m[3]) * MM_PER_INCH;
    m = t.match(/^(\d+)\/(\d+)$/);
    if (m && +m[2]) return (m[1] / m[2]) * MM_PER_INCH;
    return NaN;
  },
};

let units = metric;
try {
  if (localStorage.getItem(UNITS_KEY) === imperial.id) units = imperial;
} catch {}

const trim = (s) => s.replace(/\.0$/, "");

// ---------- State ----------
let cfg = null;
const state = {
  width: 150,
  blade: "1-8",
  layout: [],
  plan: null,
  // The box maker: outside length and depth, board thickness, how many boxes
  // and the saw kerf for the cut list. The box's height is the board width.
  // stock is the longest board you have, which the cut list packs boxes onto.
  // grain keeps each box's four sides together on a board, in order.
  box: { length: 300, depth: 200, thickness: 15, count: 1, kerf: 3, stock: 2400, grain: true },
  // Bottom panel set in a groove: shown in the 3D preview with its thickness.
  bottom: { on: true, thickness: 6, height: null }, // height null: placed automatically
};

const minRun = () => cfg.blades.find((b) => b.id === state.blade).minRun;
const sum = (l) => l.reduce((a, b) => a + b, 0);
const keysToMM = (k) => k * cfg.keyPitchMM;

// ---------- Layout logic (mirrors internal/jig) ----------
const TOWARD = "toward";
const AWAY = "away";
const runOrientation = (i) => (i % 2 === 0 ? TOWARD : AWAY);

// orientations returns the orientation of every key in the layout; index 0 is
// key 1. Key 0 is a fixed stop and never part of a layout.
function orientations(layout) {
  const out = [];
  layout.forEach((r, i) => {
    for (let j = 0; j < r; j++) out.push(runOrientation(i));
  });
  return out;
}

// fromOrientations rebuilds runs from per-key orientations. Key 1 always
// faces the user, so the first run is toward.
function fromOrientations(o) {
  const runs = [];
  let cur = TOWARD;
  let n = 0;
  for (const k of o) {
    if (k === cur) {
      n++;
    } else {
      runs.push(n);
      cur = k;
      n = 1;
    }
  }
  runs.push(n);
  return runs;
}

// ---------- Two passes (mirrors internal/jig) ----------
// A board wider than the template is cut from both edges: once with each
// edge against the fence, each pass stopping at the board's centre line. One
// template serves both passes, so the layout must read the same from either
// edge: an odd number of runs that mirror each other.
const twoPass = (keys) => keys > cfg.adjustableKeys;
// templateKeys is how many keys of the layout are set on the template.
const templateKeys = (layout) => Math.min(sum(layout), cfg.adjustableKeys);
const centreRun = (layout) => (layout.length - 1) / 2;
// mirrored reports whether the editor should change both halves together.
const mirrored = (layout) => twoPass(sum(layout)) && symmetric(layout);

function symmetric(l) {
  if (l.length % 2 === 0) return false;
  for (let i = 0; i < l.length / 2; i++) if (l[i] !== l[l.length - 1 - i]) return false;
  return true;
}

// equalRuns mirrors jig.Equal: keys split into runs as evenly as possible,
// leftovers in mirrored pairs from the edges and the centre run.
function equalRuns(keys, runs) {
  const l = Array(runs).fill(Math.floor(keys / runs));
  let rem = keys % runs;
  if (rem % 2 === 1) {
    l[Math.floor(runs / 2)]++;
    rem--;
  }
  for (let i = 0; rem > 0; i++, rem -= 2) {
    l[i]++;
    l[runs - 1 - i]++;
  }
  return l;
}

// fitSymmetric mirrors the first half of l onto the second and sizes the
// centre run so the layout spans target keys. If the centre run can't take
// the difference, the runs are made equal instead.
function fitSymmetric(l, target) {
  const left = l.slice(0, Math.ceil(l.length / 2));
  const s = [...left, ...left.slice(0, -1).reverse()];
  const mid = centreRun(s);
  const centre = s[mid] + target - sum(s);
  if (centre >= 1) {
    s[mid] = centre;
    return s;
  }
  let runs = Math.min(s.length, target);
  if (runs % 2 === 0) runs--;
  return equalRuns(target, runs);
}

function validate(layout) {
  const errors = [];
  const shortRuns = new Set();
  const warnings = [];
  if (layout.length < 2) errors.push("A box joint needs at least two runs.");
  const total = sum(layout);
  if (total > cfg.maxKeys) {
    errors.push(`The layout is ${total} keys; the jig cuts at most ${cfg.maxKeys} (${units.len(keysToMM(cfg.maxKeys))}), from both edges.`);
  } else if (twoPass(total) && !symmetric(layout)) {
    errors.push(
      `The layout is wider than the template (${cfg.adjustableKeys} keys, ${units.len(keysToMM(cfg.adjustableKeys))}), so it's cut from both edges ` +
        `and must read the same from each: an odd number of runs that mirror each other. ` +
        `<button type="button" id="make-symmetric">Make symmetrical</button>`,
    );
  }
  layout.forEach((r, i) => {
    if (r < minRun()) shortRuns.add(i);
  });
  // The manual's minimum is advice: a thin enough blade cuts a 1-key socket.
  if (shortRuns.size) {
    const blade = cfg.blades.find((b) => b.id === state.blade).name;
    const runs = [...shortRuns].map((i) => i + 1);
    const which = runs.length === 1 ? `Run ${runs[0]} is` : `Runs ${runs.slice(0, -1).join(", ")} and ${runs.at(-1)} are`;
    warnings.push(
      `${which} narrower than the ${minRun()} keys (${units.len(keysToMM(minRun()))}) the manual asks for with a ${blade} blade. ` +
        `That's fine if your blade cuts a clean socket that narrow; test on scrap first.`,
    );
  }
  const boardKeys = state.plan?.keys;
  if (boardKeys && total !== boardKeys && total <= cfg.maxKeys) {
    const diff = total - boardKeys;
    // Cut from both edges, the passes meet at the board's centre line, so
    // the centre run takes the difference instead of the last run.
    const both = twoPass(total) || twoPass(boardKeys);
    const head = `The layout is ${total} keys (${units.len(keysToMM(total))}), the board is ${boardKeys}. `;
    if (both && symmetric(layout) && layout[centreRun(layout)] - diff < 1) {
      warnings.push(head + "The passes meet at the board's centre line, past the centre run: use Fit to board.");
    } else {
      warnings.push(
        head + `The ${both ? "centre" : "last"} ${diff > 0 ? "run is cut short" : "run gets extra width"} by ${units.len(keysToMM(Math.abs(diff)))}.`,
      );
    }
  }
  return { errors, warnings, shortRuns };
}

// ---------- SVG drawing ----------
const FINGER_H = 8;
const BODY_H = 10;

// boardSVG draws one board end. cut is TOWARD for board A, AWAY for board B.
// With physical=true the SVG is sized in mm for printing, at scale. With
// passes=true a board cut from both edges shows the two passes: a bar under
// each half, the centre line where they stop, and both edges marked ▲ as
// reference edges.
function boardSVG(layout, cut, { physical = false, labels = true, passes = false, scale = 1 } = {}) {
  const p = cfg.keyPitchMM;
  const W = keysToMM(sum(layout));
  const H = FINGER_H + BODY_H;
  const two = passes && twoPass(sum(layout));
  let d = `M0 ${H}`;
  let x = 0;
  const texts = [];
  layout.forEach((r, i) => {
    const w = r * p;
    const y = runOrientation(i) === cut ? 0 : FINGER_H;
    d += ` L${x} ${y} L${x + w} ${y}`;
    if (labels) {
      texts.push(`<text x="${x + w / 2}" y="${FINGER_H + BODY_H / 2 + 1.2}" text-anchor="middle" font-size="3.2" fill="currentColor">${r}</text>`);
    }
    x += w;
  });
  d += ` L${W} ${H} Z`;
  const ref = (x) => `<polygon class="board-ref" points="${x},${H} ${x - 1.8},${H + 1.8} ${x + 1.8},${H + 1.8}"/>`;
  let extra = "";
  let top = -2;
  let h = H + 4;
  if (two) {
    const c = W / 2;
    top = -4;
    h = H + 10;
    extra = `<rect class="pass1" x="0" y="${H + 3}" width="${c}" height="1.6"/>
      <rect class="pass2" x="${c}" y="${H + 3}" width="${W - c}" height="1.6"/>
      <line class="centre-line" x1="${c}" y1="-3.5" x2="${c}" y2="${H + 5.5}"/>
      ${ref(W)}`;
  }
  const size = physical ? `width="${(W + 4) * scale}mm" height="${h * scale}mm"` : "";
  const label = `Board ${cut === TOWARD ? "A" : "B"}${two ? ", cut from both edges up to the centre line" : ""}`;
  return `<svg viewBox="-2 ${top} ${W + 4} ${h}" ${size} role="img" aria-label="${label}">
    <path class="board-outline" d="${d}"/>
    ${ref(0)}
    ${texts.join("")}
    ${extra}
  </svg>`;
}

// passLegendHTML explains the pass bars under a board cut from both edges.
function passLegendHTML() {
  return `<span class="swatch pass1"></span>Pass 1: edge 1 against the fence.
    <span class="swatch pass2"></span>Pass 2: board turned around, edge 2 against the fence.
    Each pass stops at the dashed centre line.`;
}

// keyStripSVG draws the template keys at 1:1 for printing, seen from above
// like on the jig: the table side at the top, your side at the bottom. Each
// key is a plate on the shaft whose long end sticks out on the side it faces.
// A board cut from both edges gets a dashed centre line where each pass stops.
function keyStripSVG(layout) {
  const p = cfg.keyPitchMM;
  const o = orientations(layout).slice(0, cfg.adjustableKeys);
  const W = o.length * p;
  const PLATE = 10; // plate length, mm
  const SHIFT = 4; // how far a key facing you sits lower than one facing the table
  const H = PLATE + SHIFT;
  const LABEL = 13; // room on the left for the side labels
  const runStarts = new Set();
  let acc = 0;
  layout.forEach((r) => {
    runStarts.add(acc);
    acc += r;
  });
  const plate = (x, y, h, fill) =>
    `<rect x="${x + 0.12}" y="${y}" width="${p - 0.24}" height="${h}" rx=".3" fill="${fill}" stroke="#333" stroke-width=".18"/>`;
  let body = `<pattern id="hatch" width="1.2" height="1.2" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <line x1="0" y1="0" x2="0" y2="1.2" stroke="#777" stroke-width=".4"/></pattern>
    <rect x="${-p}" y="${H / 2 - 1.5}" width="${W + p}" height="3" fill="#bbb" stroke="#777" stroke-width=".15"/>
    <text x="${-p - 1.5}" y="2.5" text-anchor="end" font-size="2.4" fill="#000">table ↑</text>
    <text x="${-p - 1.5}" y="${H - 0.5}" text-anchor="end" font-size="2.4" fill="#000">you ↓</text>
    ${plate(-p, 0, H, "url(#hatch)")}
    <text x="${-p / 2}" y="${H + 3.6}" text-anchor="middle" font-size="2.6" fill="#000">0</text>`;
  o.forEach((k, i) => {
    const x = i * p;
    const key = i + 1;
    body += k === AWAY ? plate(x, 0, PLATE, "#e4e4e4") : plate(x, SHIFT, PLATE, "#fff");
    if (runStarts.has(i) && i > 0) {
      body += `<line x1="${x}" y1="-1.5" x2="${x}" y2="${H + 1.5}" stroke="#b5561c" stroke-width=".5"/>`;
    }
    if (key === 1 || key % 5 === 0) {
      body += `<text x="${x + p / 2}" y="${H + 3.6}" text-anchor="middle" font-size="2.6" fill="#000">${key}</text>`;
    }
  });
  if (twoPass(sum(layout))) {
    const c = (sum(layout) / 2) * p;
    body += `<line x1="${c}" y1="-1.5" x2="${c}" y2="${H + 1.5}" stroke="#000" stroke-width=".5" stroke-dasharray="1.2 .8"/>`;
  }
  const x0 = -p - LABEL;
  const w = W + p + LABEL + 1;
  return `<svg viewBox="${x0} -2 ${w} ${H + 6}" width="${w}mm" height="${H + 6}mm">${body}</svg>`;
}

function rulerSVG(mm = 50) {
  let ticks = "";
  for (let i = 0; i <= mm; i += 1) {
    const h = i % 10 === 0 ? 4 : i % 5 === 0 ? 3 : 1.8;
    ticks += `<line x1="${i}" y1="0" x2="${i}" y2="${h}" stroke="#000" stroke-width=".15"/>`;
    if (i % 10 === 0) ticks += `<text x="${i}" y="7.5" text-anchor="middle" font-size="2.8">${i}</text>`;
  }
  return `<svg viewBox="-2 -1 ${mm + 4} 10" width="${mm + 4}mm" height="10mm">
    <line x1="0" y1="0" x2="${mm}" y2="0" stroke="#000" stroke-width=".2"/>${ticks}</svg>`;
}

// ---------- Rendering ----------
function renderBlades() {
  $("#blades").innerHTML = cfg.blades
    .map((b) => `<button type="button" role="radio" data-blade="${b.id}" aria-checked="${b.id === state.blade}">${b.name}${units === metric ? `<small>${units.size(b.thicknessMM)}</small>` : ""}</button>`)
    .join("");
  const current = cfg.blades.find((b) => b.id === state.blade);
  $("#blade-summary").textContent = units === metric ? `${current.name} blade (${units.size(current.thicknessMM)})` : `${current.name} blade`;
  $("#options").setAttribute("aria-label", `Options: ${current.name} blade`);
  $("#blade-hint").textContent =
    "Suggestions keep to the manual's narrowest finger and socket: " +
    cfg.blades.map((b) => `${b.minRun} keys (${units.len(keysToMM(b.minRun))}) with ${b.name}`).join(", ") +
    ". You can edit narrower runs; they get a warning.";
}

function widthChips(opts, label) {
  if (!opts.length) return "";
  const chips = opts
    .map((o) => `<button type="button" class="chip" data-width="${o.widthMM}">${units.len(o.widthMM)}<small>${o.keys} keys · ${units.delta(o.deltaMM)}</small></button>`)
    .join("");
  return `<p>${label}</p><div class="chips">${chips}</div>`;
}

function renderStatus() {
  const plan = state.plan;
  const el = $("#width-status");
  if (!plan) {
    el.innerHTML = "";
    return;
  }
  let html = "";
  const two = plan.fits && twoPass(plan.keys);
  if (!plan.fits) {
    const minK = 2 * minRun();
    html += `<p class="bad">The jig cuts boards from ${units.len(keysToMM(minK))} to ${units.len(keysToMM(cfg.maxKeys))} with this blade, ` +
      `cutting from both edges past ${units.len(keysToMM(cfg.adjustableKeys))}.</p>`;
  } else if (plan.aligned) {
    html += `<p>✓ Lines up with the keys: <strong>${plan.keys} keys</strong>.</p>`;
  } else {
    // Cut from both edges, the difference ends up in the centre run, the
    // same on both boards, instead of at the far edge.
    const off = plan.requestedMM - keysToMM(plan.keys);
    html += two
      ? `<p>${plan.keys} keys, ${units.delta(-off)} off the key grid. The centre run takes the difference (${units.delta(off)}), the same on both boards, so the joint still fits.</p>`
      : `<p>${plan.keys} keys, ${units.delta(-off)} off the key grid.</p>`;
    html += widthChips(plan.widths, two ? "For a centre run as drawn, use:" : "For full-width edge fingers, use:");
  }
  // Note widths already offered above instead of repeating them.
  const shown = new Set(plan.aligned ? [plan.keys] : plan.widths.map((o) => o.keys));
  const equalShown = plan.equalWidths.filter((o) => shown.has(o.keys)).map((o) => o.keys);
  const equal = plan.equalWidths.filter((o) => !shown.has(o.keys));
  if (equalShown.length) {
    html += `<p class="hint">${equalShown.map((k) => `${k} keys`).join(" and ")} also ${equalShown.length > 1 ? "split" : "splits"} into perfectly equal fingers.</p>`;
  }
  html += widthChips(equal, "For perfectly equal fingers:");
  if (two) {
    html += `<div class="two-pass">
      <p><strong>Wider than the template</strong> (${cfg.adjustableKeys} keys, ${units.len(keysToMM(cfg.adjustableKeys))}): cut each end in two passes, one from each edge, turning the board around in between. The layout is kept symmetrical so one template serves both.</p>
      <p>Rip every board for this joint at one fence setting. Boards that differ in width don't line up in the second half of the joint.</p>
    </div>`;
  }
  el.innerHTML = html;
}

function renderSuggestions() {
  const el = $("#suggestions");
  const list = state.plan?.suggestions ?? [];
  if (!list.length) {
    el.innerHTML = `<p class="empty">Enter a width the jig can cut to see suggestions.</p>`;
    return;
  }
  const cur = state.layout.join(".");
  el.innerHTML = list
    .map((l, i) => {
      const median = [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)];
      const finger = units.len(keysToMM(median));
      return `<button type="button" class="suggestion" data-suggestion="${i}" aria-pressed="${l.join(".") === cur}">
        ${boardSVG(l, TOWARD, { labels: false })}
        <span>${l.length} runs<br><small>fingers ${finger}</small></span>
      </button>`;
    })
    .join("");
}

function renderEditor() {
  const { errors, warnings, shortRuns } = validate(state.layout);
  $("#issues").innerHTML =
    errors.map((e) => `<p class="error">${e}</p>`).join("") + warnings.map((w) => `<p class="warn">${w}</p>`).join("");

  const l = state.layout;
  const total = sum(l);
  const mirror = mirrored(l);
  if (l.length) {
    // Board B first: the manual cuts it first, with the template as set.
    $("#board-b").innerHTML = `<p class="board-label">Board B · 1st cut, template facing the table</p>${boardSVG(l, AWAY, { passes: true })}`;
    $("#board-a").innerHTML = `<p class="board-label">Board A · 2nd cut, template flipped to face you</p>${boardSVG(l, TOWARD, { passes: true })}`;
  } else {
    $("#board-a").innerHTML = "";
    $("#board-b").innerHTML = "";
  }
  const legend = $("#board-passes");
  legend.hidden = !twoPass(total);
  if (!legend.hidden) legend.innerHTML = passLegendHTML();
  $("#keys-mirror").hidden = !mirror;

  // Key strip. data-key is the index into orientations(); the key number is
  // one more. Key 1 must face the user, so it can't be flipped. Cut from
  // both edges, a key and its mirror on the other half flip together.
  const mirrorOf = (i) => (mirror ? total - 1 - i : null);
  setKeepingScroll($("#keys"), keyStripHTML(l, {
    attr: (i) => `data-key="${i}" ${i === 0 ? "disabled" : ""}`,
    label: (i, o) => (i === 0 ? "Key 1, must face you" : `Key ${i + 1}${mirror ? ` and key ${mirrorOf(i) + 1}` : ""}, faces ${faceText(o)}`),
    cls: (i, run) => (shortRuns.has(run) ? "short" : ""),
  }));

  // Run list. Cut from both edges, only the first half and the centre run
  // are listed: each run there changes together with its mirror.
  const limit = mirror ? cfg.maxKeys : cfg.adjustableKeys;
  const mid = centreRun(l);
  $("#runs").innerHTML = l
    .map((r, i) => {
      if (mirror && i > mid) return "";
      const a = runOrientation(i) === TOWARD;
      const pair = mirror && i < mid;
      const where = !mirror ? "" : pair ? ` · runs ${i + 1} and ${l.length - i}` : " · centre run";
      const grow = pair ? 2 : 1;
      return `<li class="${shortRuns.has(i) ? "short" : ""}">
        <span class="run-name">${a ? "A finger" : "B finger"} · ${units.len(keysToMM(r))}${pair ? " ×2" : ""}
          <small>faces ${a ? "you" : "the table"}${where}</small></span>
        <span class="stepper">
          <button type="button" data-run="${i}" data-step="-1" aria-label="Remove a key from run ${i + 1}${pair ? ` and run ${l.length - i}` : ""}" ${i === 0 && r <= 1 ? "disabled" : ""}>−</button>
          <output>${r}</output>
          <button type="button" data-run="${i}" data-step="1" aria-label="Add a key to run ${i + 1}${pair ? ` and run ${l.length - i}` : ""}" ${total + grow > limit ? "disabled" : ""}>+</button>
        </span>
      </li>`;
    })
    .join("");
  const add = $("#add-run");
  add.textContent = mirror ? "Split centre run" : "Add run";
  add.disabled = mirror ? !splitCentre(l) : total + minRun() > cfg.adjustableKeys;
  $("#fit").disabled = !state.plan?.fits || total === state.plan.keys;
}

const faceText = (o) => (o === TOWARD ? "you" : "the table");

// setKeepingScroll replaces el's content without losing its horizontal
// scroll. Reading scrollLeft forces a layout, so it's skipped on the first
// render, when there is nothing to keep (and the stylesheet may still be
// loading).
function setKeepingScroll(el, html) {
  if (!el.childElementCount) {
    el.innerHTML = html;
    return;
  }
  const scroll = el.scrollLeft;
  el.innerHTML = html;
  el.scrollLeft = scroll;
}

// keyStripHTML draws the template seen from above: the fixed stop (key 0),
// then one button per key of the layout on the template. opts adds
// attributes, an aria-label and classes per key (index i, run index). A board
// cut from both edges gets a dashed line at its centre, where each pass stops.
function keyStripHTML(layout, opts) {
  const runOf = [];
  const runStart = new Set();
  layout.forEach((r, run) => {
    runStart.add(runOf.length);
    for (let j = 0; j < r; j++) runOf.push(run);
  });
  const total = sum(layout);
  const centre = twoPass(total) ? total / 2 : null; // in keys from the fence
  const stop = `<span class="key fixed" role="img" aria-label="Key 0, fixed stop, not part of the layout"><span class="plate"></span><span class="num">0</span></span>`;
  return (
    stop +
    orientations(layout)
      .slice(0, cfg.adjustableKeys)
      .map((o, i) => {
        const cls = ["key", o, runStart.has(i) && i > 0 ? "run-start" : "", opts.cls(i, runOf[i])].join(" ");
        // The line is on key i+1's right edge, or through its middle.
        const line = centre !== null && i < centre && centre <= i + 1 ? `<span class="centre-line" style="left: ${(centre - i) * 100}%"></span>` : "";
        return `<button type="button" class="${cls}" ${opts.attr(i)} aria-label="${opts.label(i, o)}"><span class="plate"></span><span class="num">${i + 1}</span>${line}</button>`;
      })
      .join("")
  );
}

function render() {
  // The server renders the title in mm for link previews; the tab follows
  // the chosen units.
  if (state.layout.length) document.title = `Box joint layout for a ${units.len(keysToMM(sum(state.layout)))} board`;
  renderStatus();
  renderSuggestions();
  renderEditor();
  renderBox();
  syncURL();
}

// ---------- Print ----------
// keyRanges groups the keys on the template by run, numbered from key 1.
// Runs past the template's last key (on a board cut from both edges) are
// left out, so index r is still run r.
function keyRanges(layout) {
  const out = [];
  let k = 0;
  layout.forEach((r, i) => {
    if (k < cfg.adjustableKeys) out.push({ from: k + 1, to: Math.min(k + r, cfg.adjustableKeys), o: runOrientation(i) });
    k += r;
  });
  return out;
}

function renderPrint() {
  const l = state.layout;
  const total = sum(l);
  const two = twoPass(total);
  const blade = cfg.blades.find((b) => b.id === state.blade);
  const rows = keyRanges(l)
    .map(({ from, to, o }) => {
      const keys = from === to ? `${from}` : `${from}–${to}`;
      return `<tr><td>${keys}</td><td>${to - from + 1}</td><td>${o === TOWARD ? "Toward you (A)" : "Toward the table (B)"}</td></tr>`;
    })
    .join("");
  // A board cut from both edges is wider than the page at 1:1.
  const scale = two ? 0.5 : 1;
  const boardOpts = { physical: true, passes: true, scale };
  const keyNote = two
    ? ` The dashed line is the board's centre line, ${centreText(total)}: each pass stops there. The keys after it mirror the ones before; set them too, so a cut past the line only re-cuts the same sockets.`
    : total < cfg.adjustableKeys
      ? ` Keys after ${total} are past the board and don't matter.`
      : "";
  $("#print-view").innerHTML = `
    <h1>Adjusta-Joint template</h1>
    <p class="meta">Board width ${units.len(keysToMM(total))} (${total} keys${two ? ", cut from both edges" : ""}) · ${blade.name} blade and stylus · ${l.length} runs: ${l.join("-")}</p>
    <section>
      <h2>Template keys (1:1)</h2>
      <div class="strip">${keyStripSVG(l)}</div>
      <p class="note">Seen from above, like on the jig: keys sticking up face the table (B), keys sticking down face you (A). Hatched is the fixed stop (key 0), not part of the layout. Key width ${units.pitch(cfg.keyPitchMM)}; small differences add up across the template.</p>
    </section>
    <section>
      <h2>Boards (${two ? "1:2, both edges ▲ go against the fence in turn" : "1:1, reference edge ▲ at the fence"})</h2>
      <div class="pboard"><p>Board B, 1st cut: template facing the table</p>${boardSVG(l, AWAY, boardOpts)}</div>
      <div class="pboard"><p>Board A, 2nd cut: template flipped to face you</p>${boardSVG(l, TOWARD, boardOpts)}</div>
      ${two ? `<p class="note">${passLegendHTML()}</p>` : ""}
    </section>
    ${two ? `<section><h2>Cut order</h2><ol>${cutSteps().map((st) => `<li>${st}</li>`).join("")}</ol></section>` : ""}
    <div class="cols">
      <section>
        <h2>Key settings</h2>
        <p class="note">Key 0 is the fixed stop at the fence end; start at key 1.${keyNote}</p>
        <table><thead><tr><th>Keys</th><th>Count</th><th>Flip to face</th></tr></thead><tbody>${rows}</tbody></table>
      </section>
      <section>
        <h2>Scale check</h2>
        <div class="scale">${rulerSVG(50)}</div>
        <p class="note">This line should measure exactly 50 mm. If it doesn't, print at 100% / "actual size".</p>
      </section>
    </div>
    ${cutListPrintHTML()}`;
}

// centreText says where a board's centre line falls on the template.
function centreText(total) {
  const c = total / 2;
  return Number.isInteger(c) ? `between keys ${c} and ${c + 1}` : `through the middle of key ${Math.ceil(c)}`;
}

// ---------- URL state ----------
// shareParams is the current design as a query string: the share link's,
// and what a saved layout stores.
function shareParams() {
  const q = new URLSearchParams({ w: mmParam(state.width), b: state.blade });
  if (state.layout.length) q.set("l", state.layout.join("."));
  q.set("bl", mmParam(state.box.length));
  q.set("bd", mmParam(state.box.depth));
  q.set("bt", mmParam(state.box.thickness));
  q.set("bb", state.bottom.on ? mmParam(state.bottom.thickness) : "0");
  if (state.bottom.on && state.bottom.height !== null) q.set("bh", mmParam(state.bottom.height));
  q.set("bn", String(state.box.count));
  q.set("bk", mmParam(state.box.kerf));
  q.set("bs", mmParam(state.box.stock));
  q.set("bg", state.box.grain ? "1" : "0");
  return q.toString();
}

const DEFAULT_BOTTOM_MM = 6;
const DEFAULT_COUNT = 1;
const DEFAULT_KERF_MM = 3;
const DEFAULT_STOCK_MM = 2400;

// normalizeParams fills in parameters added after a link or saved layout was
// made, so comparing it with shareParams() only finds real edits.
function normalizeParams(params) {
  const q = new URLSearchParams(params);
  if (!q.has("bb")) q.set("bb", mmParam(DEFAULT_BOTTOM_MM));
  if (!q.has("bn")) q.set("bn", String(DEFAULT_COUNT));
  if (!q.has("bk")) q.set("bk", mmParam(DEFAULT_KERF_MM));
  if (!q.has("bs")) q.set("bs", mmParam(DEFAULT_STOCK_MM));
  if (!q.has("bg")) q.set("bg", "1");
  return q.toString();
}

let lastParams = null;
function syncURL() {
  const params = shareParams();
  history.replaceState(null, "", `?${params}${location.hash}`);
  // Any change after the first render counts as working on a layout.
  if (lastParams !== null && params !== lastParams) scheduleRecent();
  lastParams = params;
  renderDesignStatus();
}

function readURL() {
  applyParams(new URLSearchParams(location.search));
}

// applyParams sets the state from share-link parameters.
function applyParams(q) {
  const w = parseFloat(q.get("w"));
  if (w > 0) state.width = w;
  if (cfg.blades.some((b) => b.id === q.get("b"))) state.blade = q.get("b");
  const l = (q.get("l") || "").split(".").map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (l.length) state.layout = l;
  for (const [key, field] of [["bl", "length"], ["bd", "depth"], ["bt", "thickness"]]) {
    const v = parseFloat(q.get(key));
    if (v > 0) state.box[field] = v;
  }
  // bb is the bottom panel thickness; 0 means no bottom. Links and saved
  // layouts from before the bottom option get the default.
  const bb = q.has("bb") ? parseFloat(q.get("bb")) : DEFAULT_BOTTOM_MM;
  state.bottom.on = bb > 0;
  if (bb > 0) state.bottom.thickness = bb;
  // bh is the panel height; without it the groove is placed automatically.
  const bh = parseFloat(q.get("bh"));
  state.bottom.height = bh > 0 ? bh : null;
  // bn is the number of boxes and bk the saw kerf, for the cut list.
  const bn = parseInt(q.get("bn"), 10);
  state.box.count = bn >= 1 ? bn : DEFAULT_COUNT;
  const bk = q.has("bk") ? parseFloat(q.get("bk")) : DEFAULT_KERF_MM;
  state.box.kerf = bk >= 0 ? bk : DEFAULT_KERF_MM;
  // bs is the longest board available.
  const bs = parseFloat(q.get("bs"));
  state.box.stock = bs > 0 ? bs : DEFAULT_STOCK_MM;
  // bg=0 packs the parts for the fewest boards instead of matching the grain.
  state.box.grain = q.get("bg") !== "0";
}

// ---------- API ----------
let planReq = 0;
async function loadPlan() {
  const id = ++planReq;
  const q = new URLSearchParams({ width: state.width, blade: state.blade });
  let plan = null;
  try {
    const res = await fetch(`/api/plan?${q}`);
    if (res.ok) plan = await res.json();
  } catch (err) {
    console.error(err);
  }
  if (id !== planReq) return; // a newer request is in flight
  state.plan = plan;
  // Keep the current layout while it still matches the board; otherwise pick
  // a middle-of-the-road suggestion.
  if (plan?.fits && plan.suggestions.length) {
    const ok = sum(state.layout) === plan.keys && validate(state.layout).errors.length === 0;
    if (!ok) state.layout = [...plan.suggestions[Math.floor(plan.suggestions.length / 2)]];
  }
  render();
}

// ---------- Events ----------
let widthTimer;
function setWidth(mm, { immediate = false } = {}) {
  state.width = mm;
  clearTimeout(widthTimer);
  if (immediate) loadPlan();
  else widthTimer = setTimeout(loadPlan, 300);
}

function bind() {
  // The board width and the box height are the same length, typed in either
  // place: each field updates the other.
  const input = $("#width");
  const height = $("#box-height");
  for (const [el, other] of [[input, height], [height, input]]) {
    el.addEventListener("input", () => {
      const v = units.parse(el.value);
      if (v > 0) {
        other.value = units.input(v);
        setWidth(v);
      }
    });
  }

  document.addEventListener("click", (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    if (handleDesignClick(t)) return;
    if (t.dataset.units) {
      setUnits(t.dataset.units);
    } else if (t.dataset.blade) {
      state.blade = t.dataset.blade;
      renderBlades();
      loadPlan();
    } else if (t.dataset.width) {
      const mm = parseFloat(t.dataset.width);
      input.value = units.input(mm);
      height.value = units.input(mm);
      setWidth(mm, { immediate: true });
    } else if (t.dataset.suggestion) {
      state.layout = [...state.plan.suggestions[+t.dataset.suggestion]];
      render();
    } else if (t.dataset.key) {
      const o = orientations(state.layout);
      const k = +t.dataset.key;
      // Key 1 must face the user. Cut from both edges, so must the last key,
      // and each key flips with its mirror on the other half.
      const m = mirrored(state.layout) ? o.length - 1 - k : k;
      if (k === 0 || m === 0) return;
      const flip = (i) => (o[i] = o[i] === TOWARD ? AWAY : TOWARD);
      flip(k);
      if (m !== k) flip(m);
      state.layout = fromOrientations(o);
      render();
    } else if (t.dataset.run) {
      changeRun(+t.dataset.run, +t.dataset.step);
      render();
    } else if (t.id === "add-run") {
      state.layout = mirrored(state.layout) ? splitCentre(state.layout) ?? state.layout : [...state.layout, minRun()];
      render();
    } else if (t.id === "make-symmetric") {
      state.layout = fitSymmetric(state.layout, Math.min(sum(state.layout), cfg.maxKeys));
      render();
    } else if (t.id === "fit") {
      fitToBoard();
      render();
    } else if (t.dataset.tkey) {
      toggleDone([+t.dataset.tkey]);
    } else if (t.dataset.trun) {
      toggleRun(+t.dataset.trun);
    } else if (t.id === "transfer") {
      openTransfer();
    } else if (t.id === "options") {
      $("#options-view").showModal();
    } else if (t.id === "options-close" || t.id === "options-done") {
      $("#options-view").close();
    } else if (t.id === "transfer-close" || t.id === "transfer-finish") {
      $("#transfer-view").close();
    } else if (t.id === "transfer-reset") {
      transfer.done.clear();
      saveTransfer();
      renderTransfer();
    } else if (t.id === "print") {
      recordRecent();
      renderPrint();
      window.print();
    }
  });

  window.addEventListener("beforeprint", renderPrint);

  for (const [id, field] of [["#box-length", "length"], ["#box-depth", "depth"], ["#box-thickness", "thickness"]]) {
    const el = $(id);
    el.addEventListener("input", () => {
      const v = units.parse(el.value);
      if (v > 0) {
        state.box[field] = v;
        renderBox();
        syncURL();
      }
    });
  }
  $("#box-count").addEventListener("input", (e) => {
    const v = parseInt(e.target.value, 10);
    if (v >= 1 && v <= MAX_BOXES) {
      state.box.count = v;
      renderBox();
      syncURL();
    }
  });
  $("#box-kerf").addEventListener("input", (e) => {
    const v = units.parse(e.target.value);
    if (v >= 0 && v <= MAX_KERF_MM) {
      state.box.kerf = v;
      renderBox();
      syncURL();
    }
  });
  $("#stock-length").addEventListener("input", (e) => {
    const v = units.parse(e.target.value);
    if (v >= MIN_STOCK_MM && v <= MAX_STOCK_MM) {
      state.box.stock = v;
      renderBox();
      syncURL();
    }
  });
  $("#grain-match").addEventListener("change", (e) => {
    state.box.grain = e.target.checked;
    renderBox();
    syncURL();
  });
  $("#bottom-on").addEventListener("change", (e) => {
    state.bottom.on = e.target.checked;
    renderBox();
    syncURL();
  });
  $("#bottom-thickness").addEventListener("input", (e) => {
    const v = units.parse(e.target.value);
    if (v > 0) {
      state.bottom.thickness = v;
      renderBox();
      syncURL();
    }
  });
  $("#bottom-height").addEventListener("input", (e) => {
    const v = units.parse(e.target.value);
    if (e.target.value.trim() === "") state.bottom.height = null;
    else if (v > 0) state.bottom.height = v;
    else return;
    renderBox();
    syncURL();
  });
  $("#bottom-fit").addEventListener("click", () => {
    const y0 = fitToFinger();
    if (y0 === null) return;
    state.bottom.height = y0;
    $("#bottom-height").value = units.input(y0);
    renderBox();
    syncURL();
  });
  $("#show-3d").addEventListener("click", openPreview);
  window.addEventListener("hashchange", () => showTab(tabFromHash(), { scroll: true }));
  $("#reset-view").addEventListener("click", () => {
    preview?.resetView();
    renderBox();
  });
  $("#explode").addEventListener("click", toggleExplode);
}

// ---------- Transfer ----------
// A checklist for setting the keys on the jig: the same top-down view, but
// tapping a key marks it done instead of flipping it. Progress is kept per
// layout in localStorage, so a reload or a closed tab doesn't lose it.
const transfer = { done: new Set(), wakeLock: null };
const transferStorageKey = () => `box-jointer:transfer:${state.layout.join(".")}`;

function saveTransfer() {
  try {
    localStorage.setItem(transferStorageKey(), JSON.stringify([...transfer.done]));
  } catch {
    // Private mode or full storage: progress just isn't kept.
  }
}

function loadTransfer() {
  let saved = [];
  try {
    saved = JSON.parse(localStorage.getItem(transferStorageKey()) || "[]");
  } catch {
    saved = [];
  }
  const total = templateKeys(state.layout);
  transfer.done = new Set(saved.filter((i) => Number.isInteger(i) && i >= 0 && i < total));
}

// runKeys returns the key indexes of run r that are on the template.
function runKeys(r) {
  const start = sum(state.layout.slice(0, r));
  return Array.from({ length: state.layout[r] }, (_, j) => start + j).filter((k) => k < cfg.adjustableKeys);
}

function toggleDone(keys) {
  const allDone = keys.every((k) => transfer.done.has(k));
  for (const k of keys) {
    if (allDone) transfer.done.delete(k);
    else transfer.done.add(k);
  }
  saveTransfer();
  renderTransfer();
}

function toggleRun(r) {
  toggleDone(runKeys(r));
}

function renderTransfer() {
  const total = templateKeys(state.layout);
  const n = transfer.done.size;
  $("#transfer-progress").textContent = n === total ? `All ${total} keys set ✓` : `${n} of ${total} keys set`;
  $("#transfer-bar").style.width = `${total ? (100 * n) / total : 0}%`;
  const passes = $("#transfer-passes");
  passes.hidden = !twoPass(sum(state.layout));
  if (!passes.hidden) {
    passes.textContent = `The dashed line is the board's centre line, ${centreText(sum(state.layout))}. Set the keys past it too: they mirror the ones before it, so a cut past the line only re-cuts the same sockets.`;
  }

  setKeepingScroll($("#transfer-keys"), keyStripHTML(state.layout, {
    attr: (i) => `data-tkey="${i}" aria-pressed="${transfer.done.has(i)}"`,
    label: (i, o) => `Key ${i + 1}: face ${faceText(o)}${transfer.done.has(i) ? ", done" : ""}`,
    cls: (i) => (transfer.done.has(i) ? "done" : ""),
  }));

  $("#transfer-runs").innerHTML = keyRanges(state.layout)
    .map(({ from, to, o }, r) => {
      const done = runKeys(r).every((k) => transfer.done.has(k));
      const keys = from === to ? `Key ${from}` : `Keys ${from}–${to}`;
      return `<li><button type="button" data-trun="${r}" aria-pressed="${done}">
        <span>${keys} <small>· ${to - from + 1} keys</small><br>Face ${faceText(o)}</span>
        <span class="check" aria-hidden="true">${done ? "✓" : "○"}</span></button></li>`;
    })
    .join("");
}

// scrollToNext brings the first key that isn't done into view.
function scrollToNext() {
  const total = templateKeys(state.layout);
  let next = 0;
  while (next < total && transfer.done.has(next)) next++;
  const el = $(`#transfer-keys [data-tkey="${Math.min(next, total - 1)}"]`);
  if (el) el.scrollIntoView({ inline: "center", block: "nearest" });
}

async function openTransfer() {
  recordRecent();
  loadTransfer();
  renderTransfer();
  const dlg = $("#transfer-view");
  dlg.showModal();
  scrollToNext();
  // Keep the screen on while working at the jig, where supported.
  try {
    transfer.wakeLock = await navigator.wakeLock?.request("screen");
  } catch {
    transfer.wakeLock = null;
  }
}

function bindOptions() {
  // Tapping the backdrop closes the sheet.
  const d = $("#options-view");
  d.addEventListener("click", (e) => {
    if (e.target === d) d.close();
  });
}

function bindTransfer() {
  $("#transfer-view").addEventListener("close", () => {
    renderJig();
    transfer.wakeLock?.release();
    transfer.wakeLock = null;
  });
}

// ---------- 3D preview ----------
// three.js is only loaded once the user opens the preview.
let preview = null;
let explode = 0;
let explodeTarget = 0;

function boxIssue() {
  const { length, depth, thickness } = state.box;
  if (thickness < 3 || thickness > 60) return `Board thickness should be between ${units.len(3)} and ${units.len(60)}.`;
  if (Math.min(length, depth) <= 2 * thickness) return "Length and depth must be more than twice the board thickness.";
  return "";
}

// Bottom groove. The groove must sit wholly inside one run, or it comes out
// through a finger's end grain at the corners. In that run one pair of
// boards has a socket and the other a finger: on the socket boards the groove
// runs straight through and its ends disappear inside the joint; on the
// finger boards it stops short of the end.
//
// It goes in the lowest finger of the shorter boards (so those get the
// stopped groove) that leaves at least BOTTOM_REST_MM of wood under it, low
// in that finger. If the panel is thicker than the groove can be there, the
// groove takes what fits and the panel's edges are rabbeted to a tongue.
const BOTTOM_WALL_MM = 1; // the least wood between the groove and a run's edge
const BOTTOM_REST_MM = 5; // the least wood below the groove
const BOTTOM_MIN_GROOVE_MM = 3; // the narrowest groove worth cutting
const BOTTOM_GAP_MM = 0.5; // clearance at each panel edge for wood movement

// grooveIn returns where a groove for a panel bt thick goes in run i:
// { y0, width }, or null if not even BOTTOM_MIN_GROOVE_MM fits.
function grooveIn(i, bt) {
  const start = keysToMM(sum(state.layout.slice(0, i)));
  const end = start + keysToMM(state.layout[i]);
  const width = Math.min(bt, Math.floor((end - Math.max(start + BOTTOM_WALL_MM, BOTTOM_REST_MM) - BOTTOM_WALL_MM) * 2) / 2);
  if (width < BOTTOM_MIN_GROOVE_MM) return null;
  // Low in the run: about 2 mm above its start, less in a tight run.
  const margin = Math.min(2, Math.max(BOTTOM_WALL_MM, (end - start - width) / 2));
  return { y0: Math.max(start + margin, BOTTOM_REST_MM), width };
}

// runAt returns the index of the run that y mm up from the bottom edge is in.
function runAt(y) {
  let top = 0;
  for (let i = 0; i < state.layout.length; i++) {
    top += keysToMM(state.layout[i]);
    if (y < top) return i;
  }
  return state.layout.length - 1;
}

const runStartMM = (i) => keysToMM(sum(state.layout.slice(0, i)));
const fingerOf = (i) => (runOrientation(i) === TOWARD ? "a" : "b");
// The front and back are board A (fingers on even runs), the sides board B.
const shortBoardOf = () => (state.box.depth <= state.box.length ? "b" : "a");

// fitToFinger suggests a panel height near the current one where the groove
// fits inside one finger, with BOTTOM_REST_MM of wood under it: the nearest
// such spot. A finger narrower than the panel gets a narrower groove, and the
// panel a rabbet. Ties go to the wider groove, then to a finger on the
// shorter boards. It returns null if no run has room.
function fitToFinger() {
  if (!state.layout.length) return null;
  const bt = state.bottom.thickness;
  const auto = bottomPlan(true);
  const current = state.bottom.height ?? (auto && auto.fits ? auto.y0 : BOTTOM_REST_MM);
  const shortBoard = shortBoardOf();
  let best = null;
  state.layout.forEach((_, i) => {
    const g = grooveIn(i, bt);
    if (!g) return;
    const end = runStartMM(i) + keysToMM(state.layout[i]);
    // In tenths of a mm, so the rounding can't push the groove out.
    const lo = Math.ceil(Math.max(runStartMM(i) + BOTTOM_WALL_MM, BOTTOM_REST_MM) * 10 - 1e-6) / 10;
    const top = Math.min(end - BOTTOM_WALL_MM, state.width - BOTTOM_REST_MM);
    const hi = Math.floor((top - g.width) * 10 + 1e-6) / 10;
    if (hi < lo) return;
    const y0 = Math.min(hi, Math.max(lo, Math.round(current * 10) / 10));
    const c = { y0, width: g.width, dist: Math.abs(y0 - current), short: fingerOf(i) === shortBoard };
    const tie = best && Math.abs(c.dist - best.dist) < 1e-6;
    const better =
      !best ||
      c.dist < best.dist - 1e-6 ||
      (tie && (c.width > best.width || (c.width === best.width && c.short && !best.short)));
    if (better) best = c;
  });
  return best ? best.y0 : null;
}

// bottomPlan places the groove: at the panel height the user set, or
// automatically (always, with auto set).
function bottomPlan(auto = false) {
  if (!state.bottom.on || !state.layout.length) return null;
  const t = state.box.thickness;
  const bt = state.bottom.thickness;
  const depth = t / 2; // half the board thickness
  const shortBoard = shortBoardOf();
  const manual = !auto && state.bottom.height !== null;
  let run, y0, width;
  let crosses = false;
  if (manual) {
    // The groove takes what fits above y0 in its run, like an automatic one;
    // with not even BOTTOM_MIN_GROOVE_MM there, it crosses into the next run.
    y0 = state.bottom.height;
    run = runAt(y0);
    const room = runStartMM(run) + keysToMM(state.layout[run]) - BOTTOM_WALL_MM - y0;
    width = Math.min(bt, Math.floor(room * 2 + 1e-6) / 2);
    crosses = y0 < runStartMM(run) + BOTTOM_WALL_MM || width < BOTTOM_MIN_GROOVE_MM;
    if (crosses) width = bt;
  } else {
    const runs = state.layout.map((_, i) => i);
    run = runs.find((i) => fingerOf(i) === shortBoard && grooveIn(i, bt));
    if (run === undefined) run = runs.find((i) => grooveIn(i, bt));
    if (run === undefined) return { fits: false, thickness: bt, shortBoard };
    ({ y0, width } = grooveIn(run, bt));
  }
  // The keys the groove spans: one run's, or more where it crosses runs.
  const firstRun = crosses ? runAt(Math.max(0, y0 - BOTTOM_WALL_MM)) : run;
  const topRun = crosses ? runAt(y0 + width + BOTTOM_WALL_MM - 0.001) : run;
  const firstKey = sum(state.layout.slice(0, firstRun));
  const lastKey = sum(state.layout.slice(0, topRun + 1));
  const span = lastKey - firstKey;
  const reach = t - depth + BOTTOM_GAP_MM;
  return {
    fits: true,
    manual,
    crosses,
    thickness: bt,
    groove: width,
    depth,
    y0,
    gap: BOTTOM_GAP_MM,
    shortBoard,
    onShort: fingerOf(run) === shortBoard,
    keys: span === 1 ? `key ${firstKey + 1}` : `keys ${firstKey + 1}–${lastKey}`,
    runStart: keysToMM(firstKey),
    runEnd: keysToMM(lastKey),
    stoppedOn: fingerOf(run),
    stopFromEnd: t - depth,
    panelLength: state.box.length - 2 * reach,
    panelDepth: state.box.depth - 2 * reach,
  };
}

function bottomIssue() {
  const bt = state.bottom.thickness;
  if (!state.bottom.on) return "";
  if (bt < 2 || bt > 25) return `Bottom thickness should be between ${units.len(2)} and ${units.len(25)}.`;
  const h = state.bottom.height;
  if (h !== null && h + bt > state.width - BOTTOM_REST_MM)
    return `The panel height plus the bottom's thickness must leave ${units.len(BOTTOM_REST_MM)} below the top of the ${units.len(state.width)} box.`;
  return "";
}

function renderBottomInfo(plan) {
  const el = $("#bottom-info");
  const auto = plan && !plan.manual ? plan : bottomPlan(true);
  $("#bottom-height").placeholder = auto && auto.fits ? `auto: ${units.input(auto.y0)}` : "auto";
  $("#bottom-fit").disabled = !state.layout.length;
  if (!plan) {
    el.innerHTML = "";
    return;
  }
  const names = { a: "the front and back (board A)", b: "the sides (board B)" };
  if (!plan.fits) {
    el.innerHTML = `<p class="warn">No finger leaves room for even a ${units.len(BOTTOM_MIN_GROOVE_MM)} groove with ${units.len(BOTTOM_REST_MM)} of wood under it. Widen the lower fingers.</p>`;
    return;
  }
  const through = names[plan.stoppedOn === "a" ? "b" : "a"];
  const stopped = names[plan.stoppedOn];
  let html = "";
  if (plan.crosses) {
    html += `<p class="warn">At ${units.len(plan.y0)} up, the ${units.len(plan.groove)} groove crosses from one finger into the next (${plan.keys}), so it will show at the corners. It needs ${units.len(BOTTOM_WALL_MM)} of wood above and below it inside one finger. Tap Fit to a finger to move it.</p>`;
  } else if (plan.manual && plan.y0 < BOTTOM_REST_MM) {
    html += `<p class="warn">Only ${units.len(plan.y0)} of wood is left under the groove, which can break off. ${units.len(BOTTOM_REST_MM)} or more is safer.</p>`;
  }
  if (!plan.onShort && !plan.manual) {
    html += `<p class="warn">No finger on ${names[plan.shortBoard]} has room for the groove, so it goes in the lowest run that does.</p>`;
  }
  if (plan.groove < plan.thickness) {
    // Say what limits the groove: the run's width, or the wood kept under it.
    const keys = `${plan.keys[0].toUpperCase()}${plan.keys.slice(1)}`;
    const limit = plan.manual
      ? `${keys} end ${units.len(plan.runEnd)} from the bottom edge. Keeping ${units.len(BOTTOM_WALL_MM)} of wood above the groove`
      : BOTTOM_REST_MM > plan.runStart + BOTTOM_WALL_MM
        ? `${keys} end ${units.len(plan.runEnd)} from the bottom edge. Keeping ${units.len(BOTTOM_REST_MM)} of wood under the groove and ${units.len(BOTTOM_WALL_MM)} above it`
        : `${keys} are ${units.len(plan.runEnd - plan.runStart)} wide. Keeping ${units.len(BOTTOM_WALL_MM)} of wood on each side of the groove, so it can't break into the next finger,`;
    html += `<p class="warn">${limit} leaves room for a ${units.len(plan.groove)} groove, less than the ${units.len(plan.thickness)} bottom. Rabbet the panel's edges on the top face to leave a ${units.len(plan.groove)} tongue, or use a thinner bottom.</p>`;
  }
  html +=
    `<p>Cut the groove ${units.len(plan.groove)} wide and ${units.len(plan.depth)} deep, ${units.len(plan.y0)} up from the bottom edge, ${plan.crosses ? "across" : "inside"} ${plan.keys}.</p>` +
    `<p>Run it straight through on ${through}: its ends are hidden inside the joint. On ${stopped}, stop it ${units.len(plan.stopFromEnd)} from each end so it doesn't come out through the end fingers.</p>` +
    `<p>Bottom panel: ${units.len(plan.panelLength)} × ${units.len(plan.panelDepth)}, leaving ${units.len(plan.gap)} at each edge. Let it float: don't glue it. For a solid wood panel, make it a few mm narrower across the grain so it can swell.</p>`;
  el.innerHTML = html;
}

function renderBox() {
  const issue = boxIssue() || bottomIssue();
  $("#box-issue").innerHTML = issue ? `<p class="error">${issue}</p>` : "";
  $("#bottom-fields").hidden = !state.bottom.on;
  $("#bottom-on").checked = state.bottom.on;
  const plan = issue ? null : bottomPlan();
  renderBottomInfo(plan);
  renderCutList(issue, plan);
  renderJig();
  updatePreview();
}

// updatePreview redraws the 3D box, on its own while it animates.
function updatePreview() {
  if (!preview) return;
  const issue = boxIssue() || bottomIssue();
  const plan = issue ? null : bottomPlan();
  const ok = !issue && validate(state.layout).errors.length === 0;
  preview.update({
    layout: ok ? state.layout : [],
    pitch: cfg.keyPitchMM,
    ...state.box,
    explode,
    bottom: plan && plan.fits ? plan : null,
  });
}

async function openPreview() {
  const btn = $("#show-3d");
  if (preview || btn.disabled) return;
  btn.hidden = false;
  btn.disabled = true;
  btn.textContent = "Loading 3D…";
  try {
    const { createPreview } = await import("./preview3d.js");
    $("#preview-wrap").hidden = false;
    preview = createPreview($("#preview"));
    btn.hidden = true;
    renderBox();
  } catch (err) {
    console.error(err);
    btn.disabled = false;
    btn.textContent = "Show 3D preview";
    $("#box-issue").innerHTML = `<p class="error">Could not load the 3D preview (WebGL may be unavailable).</p>`;
  }
}

function toggleExplode() {
  explodeTarget = explodeTarget ? 0 : 1;
  $("#explode").setAttribute("aria-pressed", String(explodeTarget === 1));
  const start = performance.now();
  const from = explode;
  const step = (now) => {
    const k = Math.min(1, (now - start) / 350);
    explode = from + (explodeTarget - from) * (1 - (1 - k) ** 3);
    updatePreview();
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// changeRun grows or shrinks run i. A run shrunk to zero disappears and its
// neighbours merge, keeping runs alternating. Cut from both edges, the run's
// mirror on the other half changes with it.
function changeRun(i, step) {
  const l = [...state.layout];
  const mirror = mirrored(l);
  const j = l.length - 1 - i;
  // The higher index first, so a merge there doesn't move the other run.
  const order = mirror && i !== j ? [Math.max(i, j), Math.min(i, j)] : [i];
  for (const k of order) {
    l[k] += step;
    if (k === 0 && l[0] < 1) return;
    if (mirror && k === l.length - 1 && l[k] < 1) return;
    if (l[k] <= 0) {
      if (k === l.length - 1) {
        l.pop();
      } else {
        const merged = l[k - 1] + l[k + 1];
        l.splice(k - 1, 3, merged);
      }
    }
  }
  if (step > 0 && sum(l) > (mirror ? cfg.maxKeys : cfg.adjustableKeys)) return;
  state.layout = l;
}

// splitCentre adds two runs to a layout cut from both edges by splitting its
// centre run in three of the same total width, the middle one about the
// blade's minimum. It returns null if the centre run is too narrow to split.
function splitCentre(l) {
  const mid = centreRun(l);
  const c = l[mid];
  const a = Math.max(1, Math.floor((c - minRun()) / 2));
  const m = c - 2 * a;
  if (m < 1) return null;
  return [...l.slice(0, mid), a, m, a, ...l.slice(mid + 1)];
}

// fitToBoard adjusts the last run so the layout matches the board width. Cut
// from both edges, the layout stays symmetrical and the centre run adjusts.
function fitToBoard() {
  const target = state.plan.keys;
  if (twoPass(target) || twoPass(sum(state.layout))) {
    state.layout = fitSymmetric(state.layout, target);
    return;
  }
  const l = [...state.layout];
  let diff = target - sum(l);
  while (diff !== 0 && l.length) {
    const last = l.length - 1;
    if (diff > 0) {
      l[last] += diff;
      diff = 0;
    } else {
      const take = Math.min(-diff, l[last]);
      l[last] -= take;
      diff += take;
      if (l[last] === 0) l.pop();
    }
  }
  state.layout = l;
}

// ---------- Tabs ----------
// The page has three tabs: the joint layout, the box maker and setting up the
// jig. The tab is in the URL hash, so it survives a reload and the share
// parameters in the query stay as they are.
const TABS = ["layout", "box", "jig"];

function tabFromHash() {
  const t = location.hash.slice(1);
  return TABS.includes(t) ? t : TABS[0];
}

function showTab(tab, { scroll = false } = {}) {
  for (const el of document.querySelectorAll("[data-panel]")) el.hidden = el.dataset.panel !== tab;
  for (const a of document.querySelectorAll("[data-tab]")) {
    if (a.dataset.tab === tab) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  if (scroll) window.scrollTo(0, 0);
  // three.js only loads once someone looks at the box.
  if (tab === "box" && !preview) openPreview();
}

// ---------- Jig tab ----------
function renderJig() {
  const l = state.layout;
  const blade = cfg.blades.find((b) => b.id === state.blade);
  const total = sum(l);
  const two = twoPass(total);
  $("#jig-summary").innerHTML = !total
    ? "Pick a layout first."
    : two
      ? `Keys 1–${cfg.adjustableKeys} for a ${total}-key board cut from both edges, ${l.length} runs, ${blade.name} blade. The dashed line is the board's centre line, ${centreText(total)}: each pass stops there. ${transferProgress(l)}`
      : `Keys 1–${total}, ${l.length} runs, ${blade.name} blade. ${transferProgress(l)}`;
  setKeepingScroll($("#jig-keys"), keyStripHTML(l, {
    attr: () => `disabled tabindex="-1"`,
    label: (i, o) => `Key ${i + 1}, faces ${faceText(o)}`,
    cls: () => "",
  }));
  $("#transfer").disabled = !total || validate(l).errors.length > 0;
  $("#print").disabled = $("#transfer").disabled;

  $("#cut-order").innerHTML = cutSteps().map((st) => `<li>${st}</li>`).join("");
}

// cutSteps is the order of work, from setting the template to glue-up. A
// board wider than the template is cut in two passes per end.
function cutSteps() {
  const l = state.layout;
  const total = sum(l);
  const n = state.box.count;
  const plan = boxIssue() || bottomIssue() ? null : bottomPlan();
  const pieces = `${2 * n} ${2 * n === 1 ? "piece" : "pieces"}`;
  let steps;
  if (twoPass(total) && symmetric(l)) {
    // The centre run is where the passes meet: a socket on one board, cut
    // half from each edge, and a finger on the other.
    const centreSocket = runOrientation(centreRun(l)) === TOWARD ? "B" : "A";
    const centre = (b) =>
      b === centreSocket
        ? `The centre run is a socket on this board: in each pass, cut it only up to the centre line.`
        : `The centre run is a finger on this board.`;
    const passes = `For each end: edge 1 against the fence, cut up to the centre line. Turn the board around (same end down, the other face against the table) so edge 2 is against the fence, and cut up to the centre line again.`;
    steps = [
      `Set the template with <b>Transfer to jig</b>, all ${cfg.adjustableKeys} keys, then dial in the fit on scrap of the same stock.`,
      `Rip every board for the joint at one fence setting, to ${units.len(keysToMM(total))} (${total} keys) if you can. Mark the centre line across each end and number the edges 1 and 2.`,
      `<b>Board B</b>, template facing the table: the sides, ${pieces}, both ends. ${passes} ${centre("B")}`,
      `Flip the template. <b>Board A</b>: the front and back, ${pieces}, both ends, in the same two passes. ${centre("A")}`,
    ];
  } else {
    steps = [
      `Set the template with <b>Transfer to jig</b>, then dial in the fit on scrap of the same stock.`,
      `<b>Board B</b>, template facing the table: the sides, ${pieces}. Cut the joint on both ends of each.`,
      `Flip the template. <b>Board A</b>: the front and back, ${pieces}, both ends.`,
    ];
  }
  if (plan?.fits) {
    const through = plan.stoppedOn === "a" ? "B (sides)" : "A (front and back)";
    const stopped = plan.stoppedOn === "a" ? "A (front and back)" : "B (sides)";
    steps.push(
      `Groove for the bottom, ${units.len(plan.groove)} wide and ${units.len(plan.depth)} deep, ${units.len(plan.y0)} up, inside ${plan.keys}: straight through on board ${through}, stopped ${units.len(plan.stopFromEnd)} from each end on board ${stopped}.`,
      `Bottom ${n === 1 ? "panel" : `panels (${n})`}: ${units.dims(plan.panelLength, plan.panelDepth, plan.thickness)}${plan.groove < plan.thickness ? `, edges rabbeted to a ${units.len(plan.groove)} tongue` : ""}. Dry-fit, then glue the corners and let the bottom float.`,
    );
  } else {
    steps.push("Dry-fit, then glue up.");
  }
  return steps;
}

// ---------- Cut list ----------
// Parts for the boxes, drawn to one scale, and how much board they take when
// cut from one length per box in front, side, back, side order (so the grain
// wraps around the corners), with a saw kerf after each part.
const MAX_BOXES = 99;
const MAX_KERF_MM = 10;

function cutIssue() {
  const { count, kerf } = state.box;
  if (!(count >= 1 && count <= MAX_BOXES)) return `Make between 1 and ${MAX_BOXES} boxes.`;
  if (!(kerf >= 0 && kerf <= MAX_KERF_MM)) return `The saw kerf should be between ${units.len(0)} and ${units.len(MAX_KERF_MM)}.`;
  return "";
}

function cutParts(plan) {
  const { length, depth, thickness, count } = state.box;
  const H = state.width;
  const parts = [
    { id: "a", name: "Front and back", note: "board A", qty: 2 * count, len: length, wid: H, thk: thickness },
    { id: "b", name: "Sides", note: "board B", qty: 2 * count, len: depth, wid: H, thk: thickness },
  ];
  if (plan?.fits) {
    parts.push({
      id: "bottom",
      name: "Bottom",
      note: plan.groove < plan.thickness ? `edges rabbeted to a ${units.len(plan.groove)} tongue` : "floats in the groove",
      qty: count,
      len: plan.panelLength,
      wid: plan.panelDepth,
      thk: plan.thickness,
    });
  }
  return parts;
}

// partSVG draws a side of the box from the outside, in mm: the joint on both
// ends (fingers reach the end, sockets stop the board thickness short) and the
// bottom groove dashed, since it's on the inside.
function partSVG(part, plan) {
  const { len, wid: H, thk: t } = part;
  const runs = [];
  let y = 0;
  state.layout.forEach((r, i) => {
    if (y >= H) return;
    const last = i === state.layout.length - 1;
    const h = last ? H - y : Math.min(keysToMM(r), H - y);
    runs.push({ y, h, finger: (runOrientation(i) === TOWARD ? "a" : "b") === part.id });
    y += h;
  });
  // Before a layout loads, draw the plain board.
  if (!runs.length) runs.push({ y: 0, h: H, finger: true });
  // y counts up from the bottom (reference) edge; SVG y counts down.
  const Y = (v) => H - v;
  let d = "";
  runs.forEach((r) => {
    const x = r.finger ? 0 : t;
    d += `${d ? "L" : "M"}${x} ${Y(r.y)} L${x} ${Y(r.y + r.h)} `;
  });
  [...runs].reverse().forEach((r) => {
    const x = r.finger ? len : len - t;
    d += `L${x} ${Y(r.y + r.h)} L${x} ${Y(r.y)} `;
  });
  d += "Z";
  let groove = "";
  if (plan?.fits) {
    const stop = plan.stoppedOn === part.id ? plan.stopFromEnd : 0;
    const through = plan.stoppedOn !== part.id;
    const x0 = through ? t : stop;
    groove = `<rect class="groove" x="${x0}" y="${Y(plan.y0 + plan.groove)}" width="${len - 2 * x0}" height="${plan.groove}"/>`;
  }
  return `<svg viewBox="-1 -1 ${len + 2} ${H + 2}" role="img" aria-label="${part.name}">
    <path class="board-outline" d="${d}"/>${groove}</svg>`;
}

// grooveDetailSVG is an end view of a side at the groove: the board's
// thickness, with the groove cut into its inside face, and the groove's
// height above the bottom edge, width and depth. It's drawn at a fixed height
// (see .groove-detail), so its text can be sized in mm and stay readable.
function grooveDetailSVG(part, plan) {
  const t = part.thk;
  const H = part.wid;
  const { y0, groove: g, depth: d } = plan;
  const fs = H / 9; // about 13px at the CSS height
  const Y = (v) => H - v;
  const section = `M0 ${Y(0)} H${t} V${Y(y0)} H${t - d} V${Y(y0 + g)} H${t} V${Y(H)} H0 Z`;
  const x = t + fs * 0.6; // dimension line
  const tick = fs * 0.3;
  const ticks = [0, y0, y0 + g].map((v) => `<line x1="${x - tick}" y1="${Y(v)}" x2="${x + tick}" y2="${Y(v)}"/>`).join("");
  // Labels to the right: how far up, then the width, then the depth above
  // it, pushed apart if they would overlap.
  const gap = fs * 1.25;
  const upY = Math.min(Y(y0 / 2), Y(0) - fs * 0.2);
  const wideY = Math.min(Y(y0 + g / 2), upY - gap);
  const deepY = Math.min(Y(y0 + g) - fs * 0.5, wideY - gap);
  const label = (y, text) => `<text x="${x + fs * 0.6}" y="${y}" font-size="${fs}" dominant-baseline="central">${text}</text>`;
  const w = x + fs * 7.5;
  return `<svg class="groove-detail" viewBox="${-fs * 0.3} ${-fs * 0.3} ${w} ${H + fs * 0.6}" role="img" aria-label="End view of the groove">
    <path class="board-outline" d="${section}"/>
    <g class="dim"><line x1="${x}" y1="${Y(0)}" x2="${x}" y2="${Y(y0 + g)}"/>${ticks}
      <line x1="${t - d}" y1="${Y(y0 + g) - fs * 0.35}" x2="${t}" y2="${Y(y0 + g) - fs * 0.35}"/></g>
    ${label(upY, `${units.len(y0)} up`)}${label(wideY, `${units.len(g)} wide`)}${label(deepY, `${units.len(d)} deep`)}
    <text class="face" x="${t / 2}" y="${fs * 0.5}" font-size="${fs * 0.7}" text-anchor="middle" dominant-baseline="central">in →</text>
  </svg>`;
}

// grooveNote describes the groove, which is the same on every side; only
// where it ends differs.
function grooveNote(plan) {
  const names = { a: "the front and back", b: "the sides" };
  const through = names[plan.stoppedOn === "a" ? "b" : "a"];
  return `Groove, the same on all four sides: ${units.len(plan.groove)} wide and ${units.len(plan.depth)} deep, ${units.len(plan.y0)} up from the bottom edge. Straight through on ${through}; stopped ${units.len(plan.stopFromEnd)} from each end on ${names[plan.stoppedOn]}.`;
}

// panelSVG draws the bottom from above, with the rabbet's edge dashed if the
// panel needs a tongue.
function panelSVG(part, plan) {
  const { len, wid } = part;
  let rabbet = "";
  if (plan.groove < plan.thickness) {
    const r = plan.depth - plan.gap;
    rabbet = `<rect class="groove" x="${r}" y="${r}" width="${len - 2 * r}" height="${wid - 2 * r}"/>`;
  }
  return `<svg viewBox="-1 -1 ${len + 2} ${wid + 2}" role="img" aria-label="Bottom panel">
    <rect class="panel-outline" x="0" y="0" width="${len}" height="${wid}"/>${rabbet}</svg>`;
}

// The four sides of one box in the order they come off the board: front,
// side, back, side, so the grain wraps around the corners.
function boxSides() {
  const { length, depth } = state.box;
  return [
    { id: "a", name: "Front", len: length },
    { id: "b", name: "Side", len: depth },
    { id: "a", name: "Back", len: length },
    { id: "b", name: "Side", len: depth },
  ];
}

// perBoxSVG lays one box's sides along a board, each followed by a kerf.
function perBoxSVG(kerf) {
  const H = state.width;
  let x = 0;
  let body = "";
  for (const p of boxSides()) {
    body += `<rect class="board-outline stock-${p.id}" x="${x}" y="0" width="${p.len}" height="${H}"/>`;
    body += `<text x="${x + p.len / 2}" y="${H / 2}" font-size="${Math.min(H * 0.4, p.len / 5)}" text-anchor="middle" dominant-baseline="central">${p.name}</text>`;
    x += p.len;
    if (kerf > 0) body += `<rect class="kerf" x="${x}" y="${-H * 0.08}" width="${kerf}" height="${H * 1.16}"/>`;
    x += kerf;
  }
  return `<svg viewBox="-1 ${-H * 0.1} ${x + 2} ${H * 1.2}" role="img" aria-label="The sides of one box along one board">${body}</svg>`;
}

const MIN_STOCK_MM = 100;
const MAX_STOCK_MM = 10000;

// packLengths puts nL fronts and backs and nD sides on as few boards as
// possible. With only two part lengths this is exact: try every mix of the
// two that fits on a board, and find the fewest boards by dynamic programming
// over how many of each are left. Ties go to filling the earlier boards.
function packLengths(nL, nD) {
  const { length: L, depth: D, kerf, stock: S } = state.box;
  const fits = (a, b) => a * (L + kerf) + b * (D + kerf) - kerf <= S;
  const patterns = [];
  for (let a = 0; fits(a, 0); a++) {
    for (let b = 0; fits(a, b); b++) if (a + b) patterns.push([a, b]);
  }
  const W = nD + 1;
  const best = new Int32Array((nL + 1) * W).fill(-1);
  const pick = new Int32Array((nL + 1) * W);
  best[0] = 0;
  const solve = (a, b) => {
    const i = a * W + b;
    if (best[i] >= 0) return best[i];
    let min = Infinity;
    let fill = -1;
    patterns.forEach(([pa, pb], j) => {
      if ((pa && a) || (pb && b)) {
        const v = 1 + solve(Math.max(0, a - pa), Math.max(0, b - pb));
        // Among equally few boards, fill this one fullest, so what's left
        // over ends up together on the last board.
        const f = Math.min(pa, a) * L + Math.min(pb, b) * D;
        if (v < min || (v === min && f > fill)) {
          min = v;
          fill = f;
          pick[i] = j;
        }
      }
    });
    best[i] = min;
    return min;
  };
  // Fill the table bottom-up, so deep recursion can't overflow the stack.
  for (let a = 0; a <= nL; a++) for (let b = 0; b <= nD; b++) solve(a, b);
  const boards = [];
  let a = nL;
  let b = nD;
  let fronts = 0;
  while (a || b) {
    const [pa, pb] = patterns[pick[a * W + b]];
    const segs = [];
    for (let k = 0; k < Math.min(pa, a); k++) segs.push({ id: "a", name: fronts++ % 2 ? "Back" : "Front", len: L, split: true });
    for (let k = 0; k < Math.min(pb, b); k++) segs.push({ id: "b", name: "Side", len: D, split: true });
    boards.push({ segs, used: segs.reduce((u, p) => u + p.len + kerf, 0) });
    a = Math.max(0, a - pa);
    b = Math.max(0, b - pb);
  }
  return boards;
}

// stockPlan packs the boxes onto boards of the stock length. Each part is
// followed by a kerf; the last kerf on a board can run off its end. A box's
// four sides stay together on one board where they fit, so the grain wraps
// around it. Boxes that would need a board of their own go into the other
// boards' offcuts instead, one part at a time, if that saves a board. If a
// box doesn't fit on one board at all, the parts are packed on as few boards
// as possible (see packLengths). Identical boards are grouped.
function stockPlan() {
  const { count: n, kerf, stock: S } = state.box;
  const sides = boxSides();
  const perBox = sides.reduce((a, p) => a + p.len + kerf, 0);
  const longest = Math.max(...sides.map((p) => p.len));
  if (longest > S) return { error: `A ${longest === state.box.length ? "front" : "side"} is ${units.len(longest)} long, more than your ${units.len(S)} boards.`, perBox };
  const fit = Math.floor((S + kerf) / perBox);
  const boards = []; // { segs, used }
  const parts = (box) => sides.map((p) => ({ ...p, box }));
  // packParts puts parts on the boards first-fit, longest first. With
  // grow=false it fails instead of starting a board, leaving boards as they
  // were.
  const packParts = (items, grow) => {
    const trial = boards.map((b) => ({ segs: [...b.segs], used: b.used }));
    for (const it of [...items].sort((a, b) => b.len - a.len)) {
      let b = trial.find((t) => t.used + it.len <= S);
      if (!b) {
        if (!grow) return false;
        b = { segs: [], used: 0 };
        trial.push(b);
      }
      b.segs.push({ ...it, split: true });
      b.used += it.len + kerf;
    }
    boards.splice(0, boards.length, ...trial);
    return true;
  };
  let split = 0;
  if (state.box.grain && fit >= 1) {
    const full = Math.floor(n / fit);
    for (let b = 0; b < full; b++) {
      const segs = [];
      for (let i = b * fit; i < (b + 1) * fit; i++) segs.push(...parts(i + 1));
      boards.push({ segs, used: fit * perBox });
    }
    const rest = [];
    for (let i = full * fit; i < n; i++) rest.push(i + 1);
    if (rest.length) {
      if (full && packParts(rest.flatMap(parts), false)) {
        split = rest.length;
      } else {
        boards.push({ segs: rest.flatMap(parts), used: rest.length * perBox });
      }
    }
  } else {
    boards.push(...packLengths(2 * n, 2 * n));
    split = n;
  }
  const groups = [];
  for (const b of boards) {
    const key = b.segs.map((p) => `${p.name}:${p.len}:${p.split ? 1 : 0}`).join("|");
    const boxes = b.segs.filter((p) => !p.split).map((p) => p.box);
    const last = groups.at(-1);
    if (last && last.key === key) {
      last.count++;
      last.boxes.push(...boxes);
    } else {
      groups.push({ key, count: 1, segs: b.segs, boxes, offcut: Math.max(0, S - b.used + kerf) });
    }
  }
  return { fit, perBox, boards: boards.length, groups, split };
}

// stockBoardSVG draws one board of the stock length with its parts, kerfs
// and the offcut. It's drawn taller than to scale so it can be read. Boxes
// kept together get one label; other parts are labelled F, S or B.
function stockBoardSVG(g) {
  const S = state.box.stock;
  const kerf = state.box.kerf;
  const V = S / 9;
  let x = 0;
  let body = "";
  let boxStart = 0;
  g.segs.forEach((p, i) => {
    body += `<rect class="board-outline stock-${p.id}" x="${x}" y="0" width="${p.len}" height="${V}"/>`;
    if (p.split) {
      body += `<text x="${x + p.len / 2}" y="${V / 2}" font-size="${Math.min(V * 0.4, p.len / 2.5)}" text-anchor="middle" dominant-baseline="central">${p.name[0]}</text>`;
    }
    x += p.len;
    const next = g.segs[i + 1];
    const endOfBox = !p.split && (!next || next.box !== p.box || next.split);
    if (endOfBox) {
      body += `<text class="box-label" x="${(boxStart + x) / 2}" y="${V / 2}" font-size="${V * 0.4}" text-anchor="middle" dominant-baseline="central">${g.count === 1 ? `Box ${p.box}` : "Box"}</text>`;
    }
    if (kerf > 0 && x < S) body += `<rect class="kerf" x="${x}" y="${-V * 0.08}" width="${Math.min(kerf, S - x)}" height="${V * 1.16}"/>`;
    x += kerf;
    if (endOfBox || p.split) boxStart = x;
  });
  if (x < S) body += `<rect class="offcut" x="${x}" y="0" width="${S - x}" height="${V}"/>`;
  return `<svg viewBox="-1 ${-V * 0.1} ${S + 2} ${V * 1.2}" role="img" aria-label="A board of ${units.len(S)} with its parts">
    <rect class="stock-edge" x="0" y="0" width="${S}" height="${V}"/>${body}</svg>`;
}

// boxRange names the boxes kept together on a group of boards: " · boxes 1–4".
function boxRange(boxes) {
  const u = [...new Set(boxes)];
  if (u.length < 2) return "";
  return ` <small>· boxes ${Math.min(...u)}–${Math.max(...u)}</small>`;
}

function renderStock(plan) {
  const { count: n, kerf, stock: S } = state.box;
  const sp = stockPlan();
  $("#per-box").innerHTML = `
    <div class="per-box">
      <small>Rough-cut for each box</small>
      <b>${units.len(sp.perBox)}</b>
      <small>all 4 sides + ${kerf > 0 ? `4 kerfs of ${units.size(kerf)}` : "no kerf"}, ${units.len(state.width)} wide plus what you rip off</small>
    </div>
    <div class="stock">${perBoxSVG(kerf)}</div>
    <p class="hint">${state.box.grain ? "Front, side, back, side from one piece, kept together so the grain wraps around the corners." : "The length of one box's sides, if you'd rather rough-cut a piece per box."}</p>`;
  if (sp.error) {
    $("#stock-plan").innerHTML = `<p class="empty">${sp.error}</p>`;
    return;
  }
  const takes = `${n === 1 ? "The box takes" : `${n} boxes take`} ${sp.boards === 1 ? "one board" : `${sp.boards} boards`}`;
  let summary;
  if (state.box.grain && sp.fit < 1) {
    summary = `A box's sides don't fit on one ${units.len(S)} board, so the parts are spread over the boards as F, S and B (front, side, back). ${takes}, and the grain won't wrap all the way around.`;
  } else if (!state.box.grain) {
    summary = `Parts packed on as few boards as possible, as F, S and B (front, side, back), with the offcut on the last board. ${takes}.`;
  } else {
    summary = `${sp.fit === 1 ? "One box" : `${sp.fit} boxes`} per board. ${takes}.`;
    if (sp.split) {
      summary += ` To save a board, the sides of ${sp.split === 1 ? "the last box go" : `the last ${sp.split} boxes go`} into the offcuts as F, S and B (front, side, back), so ${sp.split === 1 ? "its" : "their"} grain won't wrap around.`;
    }
  }
  const groups = sp.groups
    .map(
      (g) => `<li>
        <div class="part-head"><span>${g.count === 1 ? "1 board" : `${g.count} boards`}${boxRange(g.boxes)}</span><small>${units.len(g.offcut)} left over${g.count > 1 ? " on each" : ""}</small></div>
        <div class="stock">${stockBoardSVG(g)}</div>
      </li>`,
    )
    .join("");
  const totalOffcut = sp.groups.reduce((a, g) => a + g.count * g.offcut, 0);
  $("#stock-plan").innerHTML = `
    <p class="hint">${summary}</p>
    <ul class="boards-plan">${groups}</ul>
    <div class="totals">
      <div><small>Boards of ${units.len(S)}</small><b>${sp.boards}</b></div>
      <div><small>Crosscuts</small><b>${4 * n}</b></div>
      <div><small>Left over</small><b>${units.len(totalOffcut)}</b></div>
      ${plan?.fits ? `<div><small>Bottom stock, ${units.size(plan.thickness)}</small><b>${n} × ${units.dims(plan.panelLength, plan.panelDepth)}</b></div>` : ""}
    </div>
    <p class="hint">Leave a little for squaring the first end and for a test piece.</p>`;
}

function renderCutList(issue, plan) {
  const el = $("#cutlist");
  issue = issue || cutIssue();
  $("#from-board").hidden = !!issue;
  if (issue) {
    el.innerHTML = `<p class="empty">${issue}</p>`;
    return;
  }
  const parts = cutParts(plan);
  const longest = Math.max(...parts.map((p) => p.len));
  const n = state.box.count;
  const rows = parts
    .map((p) => {
      const side = p.id !== "bottom";
      // The groove's end view goes once, after the last side.
      const grooved = p.id === "b" && plan?.fits;
      const draw = side ? partSVG(p, plan) : panelSVG(p, plan);
      return `<li>
        <div class="part-head"><b>${p.name}</b><span class="qty">${p.qty}×</span></div>
        <div class="part-size">${units.dims(p.len, p.wid, p.thk)} <small>· ${p.note}</small></div>
        <div class="part-draw${side ? "" : " panel"}" style="width:${(100 * p.len) / longest}%">${draw}</div>
        ${grooved ? `<div class="groove-row">${grooveDetailSVG(p, plan)}<p class="groove-note">${grooveNote(plan)}</p></div>` : ""}
      </li>`;
    })
    .join("");
  el.innerHTML = `
    <p class="hint">For ${n === 1 ? "one box" : `${n} boxes`}, drawn to scale from the outside. Dashed: the groove on the inside${plan?.fits && plan.groove < plan.thickness ? " and the rabbet on the bottom" : ""}.</p>
    <ul class="parts">${rows}</ul>`;
  renderStock(plan);
}

function cutListPrintHTML() {
  const issue = boxIssue() || bottomIssue() || cutIssue();
  if (issue) return "";
  const plan = bottomPlan();
  const parts = cutParts(plan);
  const sp = stockPlan();
  const n = state.box.count;
  const rows = parts
    .map((p) => `<tr><td>${p.name} (${p.note})</td><td>${p.qty}</td><td>${units.dims(p.len, p.wid, p.thk)}</td></tr>`)
    .join("");
  const groove = plan?.fits
    ? `<p class="note">Groove: ${units.len(plan.groove)} wide, ${units.len(plan.depth)} deep, ${units.len(plan.y0)} up from the bottom edge, inside ${plan.keys}. Through on board ${plan.stoppedOn === "a" ? "B" : "A"}; stopped ${units.len(plan.stopFromEnd)} from each end on board ${plan.stoppedOn.toUpperCase()}.</p>`
    : "";
  const boards = sp.error
    ? sp.error
    : `${sp.boards} ${sp.boards === 1 ? "board" : "boards"} of ${units.len(state.box.stock)}${
        !state.box.grain || sp.fit < 1
          ? ", parts packed for the fewest boards"
          : `, ${sp.fit} ${sp.fit === 1 ? "box" : "boxes"} per board${sp.split ? `; the sides of ${sp.split} ${sp.split === 1 ? "box go" : "boxes go"} in the offcuts` : ""}`
      }.`;
  return `<section>
      <h2>Cut list: ${n === 1 ? "1 box" : `${n} boxes`}, ${units.dims(state.box.length, state.box.depth, state.width)} outside</h2>
      <table><thead><tr><th>Part</th><th>Qty</th><th>Size (L × W × T)</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="note">Rough-cut ${units.len(sp.perBox)} per box (front, side, back, side and ${units.size(state.box.kerf)} kerfs), ${units.len(state.width)} wide. ${boards}</p>
      ${groove}
    </section>`;
}

// ---------- Saved layouts ----------
// Saved layouts and a list of recent ones, kept in localStorage on this
// device. Each entry stores the share-link parameters (see shareParams), so
// loading one is the same as opening its link. The saved layout being worked
// on is remembered per tab, so the page can say when it has been edited.
const SAVED_KEY = "box-jointer:saved";
const RECENT_KEY = "box-jointer:recent";
const CURRENT_KEY = "box-jointer:current";
const RECENT_MAX = 10;
const RECENT_DELAY_MS = 8000;

const designs = { currentId: null, menuId: null, deleted: null, saveMode: null };
let recentTimer;
let toastTimer;

function readList(key) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(v) ? v.filter((d) => d && typeof d.params === "string") : [];
  } catch {
    return [];
  }
}

function writeList(key, list) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // Private mode or full storage: nothing is kept.
  }
}

const savedList = () => readList(SAVED_KEY);
const findSaved = (id) => savedList().find((d) => d.id === id);
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`);

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// designKey identifies a layout on a board, ignoring the 3D preview's box
// sizes, so recent entries don't repeat for every box tweak.
function designKey(params) {
  const q = new URLSearchParams(params);
  return `${q.get("w")}|${q.get("b")}|${q.get("l")}`;
}

// describe summarises share-link parameters for a list row.
function describe(params) {
  const q = new URLSearchParams(params);
  const layout = (q.get("l") || "").split(".").map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const blade = cfg.blades.find((b) => b.id === q.get("b")) || cfg.blades[0];
  const w = parseFloat(q.get("w")) || 0;
  return { layout, meta: `${units.size(w)} · ${blade.name} · ${layout.length} runs` };
}

function defaultName() {
  return `${units.size(state.width)} · ${state.layout.length} runs`;
}

// transferProgress reads the Transfer checklist kept for a layout.
function transferProgress(layout) {
  const total = templateKeys(layout);
  if (!total) return "";
  let done = [];
  try {
    done = JSON.parse(localStorage.getItem(`box-jointer:transfer:${layout.join(".")}`) || "[]");
  } catch {
    done = [];
  }
  const n = new Set(done.filter((i) => Number.isInteger(i) && i >= 0 && i < total)).size;
  if (!n) return "";
  return n === total ? `<small class="ok">All ${total} keys set ✓</small>` : `<small class="ok">${n} of ${total} keys set</small>`;
}

function formatWhen(ts) {
  const d = new Date(ts);
  const today = new Date();
  const days = Math.round((new Date(today.toDateString()) - new Date(d.toDateString())) / 86400000);
  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Yesterday ${time}`;
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
}

// ----- Current design -----
function loadCurrentDesign() {
  let id = null;
  try {
    id = sessionStorage.getItem(CURRENT_KEY);
  } catch {}
  designs.currentId = id && findSaved(id) ? id : null;
}

function setCurrentDesign(id) {
  designs.currentId = id;
  try {
    if (id) sessionStorage.setItem(CURRENT_KEY, id);
    else sessionStorage.removeItem(CURRENT_KEY);
  } catch {}
  renderDesignStatus();
}

function renderDesignStatus() {
  const list = savedList();
  $("#saved-count").textContent = list.length || "";
  const el = $("#design-status");
  const d = designs.currentId && list.find((x) => x.id === designs.currentId);
  if (!d) {
    el.hidden = true;
    return;
  }
  const edited = normalizeParams(d.params) !== shareParams();
  el.innerHTML = `${esc(d.name)}${edited ? ' · <span class="edited">edited</span>' : ""}`;
  el.hidden = false;
}

// ----- Recent -----
function scheduleRecent() {
  clearTimeout(recentTimer);
  recentTimer = setTimeout(recordRecent, RECENT_DELAY_MS);
}

function recordRecent() {
  clearTimeout(recentTimer);
  if (!state.layout.length) return;
  const params = shareParams();
  const key = designKey(params);
  const list = readList(RECENT_KEY).filter((r) => designKey(r.params) !== key);
  list.unshift({ params, usedAt: Date.now() });
  writeList(RECENT_KEY, list.slice(0, RECENT_MAX));
}

// Recent layouts that aren't also saved.
function recentList() {
  const saved = new Set(savedList().map((d) => designKey(d.params)));
  return readList(RECENT_KEY).filter((r) => !saved.has(designKey(r.params)));
}

// ----- Loading -----
function loadDesign(params, id = null) {
  applyParams(new URLSearchParams(params));
  syncInputs();
  renderBlades();
  setCurrentDesign(id);
  $("#saved-view").close();
  loadPlan();
}

// ----- Save sheet -----
// kind is "save" (the current layout) or "rename" (a saved one, by id).
function openSaveSheet(kind, id = null) {
  designs.saveMode = { kind, id };
  const current = kind === "save" && designs.currentId ? findSaved(designs.currentId) : null;
  const target = kind === "rename" ? findSaved(id) : current;
  $("#save-h").textContent = kind === "rename" ? "Rename layout" : "Save layout";
  $("#save-submit").textContent = kind === "rename" ? "Rename" : current ? "Update" : "Save";
  $("#save-new").hidden = !current;
  $("#save-name").value = target ? target.name : defaultName();
  $("#save-meta").textContent = describe(kind === "rename" ? target.params : shareParams()).meta;
  $("#save-error").hidden = true;
  $("#save-view").showModal();
  $("#save-name").select();
}

function saveName() {
  const name = $("#save-name").value.trim();
  $("#save-error").hidden = !!name;
  if (!name) $("#save-name").focus();
  return name;
}

function saveAsNew(name) {
  const now = Date.now();
  const d = { id: newId(), name, params: shareParams(), savedAt: now, updatedAt: now };
  writeList(SAVED_KEY, [d, ...savedList()]);
  setCurrentDesign(d.id);
}

function submitSave() {
  const name = saveName();
  if (!name) return;
  const { kind, id } = designs.saveMode;
  const list = savedList();
  const target = list.find((d) => d.id === (kind === "rename" ? id : designs.currentId));
  if (kind === "rename" && target) {
    target.name = name;
    writeList(SAVED_KEY, list);
  } else if (target) {
    Object.assign(target, { name, params: shareParams(), updatedAt: Date.now() });
    writeList(SAVED_KEY, list);
  } else {
    saveAsNew(name);
  }
  $("#save-view").close();
  renderDesignStatus();
  if ($("#saved-view").open) renderSaved();
}

// ----- Saved panel -----
function designRow(cls, params, title, lines, actions) {
  const { layout } = describe(params);
  const thumb = layout.length ? boardSVG(layout, TOWARD, { labels: false }) : "";
  return `<li class="design ${cls}">${actions.open}${thumb}<span class="design-text">${title}${lines}</span></button>${actions.side}${actions.menu || ""}</li>`;
}

function renderSaved() {
  const saved = [...savedList()].sort((a, b) => b.updatedAt - a.updatedAt);
  const recent = recentList();
  let html = "";
  if (saved.length) {
    html += `<ul class="designs">${saved
      .map((d) => {
        const { meta, layout } = describe(d.params);
        const open = designs.menuId === d.id;
        return designRow(
          "",
          d.params,
          `<b>${esc(d.name)}</b>`,
          `<small>${meta}</small>${transferProgress(layout) || `<small>Saved ${formatWhen(d.updatedAt)}</small>`}`,
          {
            open: `<button type="button" class="design-open" data-open-saved="${d.id}">`,
            side: `<button type="button" data-menu="${d.id}" aria-expanded="${open}" aria-label="More for ${esc(d.name)}">⋯</button>`,
            menu: open
              ? `<div class="design-actions">
                  <button type="button" data-rename="${d.id}">Rename</button>
                  <button type="button" data-copy="${d.id}">Copy link</button>
                  <button type="button" data-delete="${d.id}" class="danger">Delete</button>
                </div>`
              : "",
          },
        );
      })
      .join("")}</ul>`;
  } else {
    html += `<p class="designs-empty">Tap Save on a layout to keep it here. Layouts you work on also show up under Recent.</p>`;
  }
  if (recent.length) {
    html += `<h3 class="designs-h">Recent, not saved</h3><ul class="designs">${recent
      .map((r, i) => {
        const { meta } = describe(r.params);
        return designRow("recent", r.params, `<b>${meta}</b>`, `<small>${formatWhen(r.usedAt)}</small>`, {
          open: `<button type="button" class="design-open" data-open-recent="${i}">`,
          side: `<button type="button" data-save-recent="${i}" aria-label="Save this layout"><svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M5 3h10v14l-5-4-5 4Z"/></svg></button>`,
        });
      })
      .join("")}</ul>`;
  }
  $("#saved-list").innerHTML = html;
}

function openSaved() {
  designs.menuId = null;
  renderSaved();
  hideToast();
  $("#saved-view").showModal();
}

function showToast(text, undo = false) {
  const t = $("#toast");
  t.innerHTML = `<span>${esc(text)}</span>${undo ? '<button type="button" data-undo="1">Undo</button>' : ""}`;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 5000);
}

function hideToast() {
  $("#toast").hidden = true;
  designs.deleted = null;
}

function deleteDesign(id) {
  const list = savedList();
  const index = list.findIndex((d) => d.id === id);
  if (index < 0) return;
  const [d] = list.splice(index, 1);
  writeList(SAVED_KEY, list);
  const wasCurrent = designs.currentId === id;
  if (wasCurrent) setCurrentDesign(null);
  designs.menuId = null;
  renderSaved();
  renderDesignStatus();
  showToast(`Deleted “${d.name}”`, true);
  designs.deleted = { d, index, wasCurrent };
}

function undoDelete() {
  const del = designs.deleted;
  if (!del) return;
  const list = savedList();
  list.splice(Math.min(del.index, list.length), 0, del.d);
  writeList(SAVED_KEY, list);
  if (del.wasCurrent) setCurrentDesign(del.d.id);
  hideToast();
  renderSaved();
  renderDesignStatus();
}

async function copyLink(id) {
  const d = findSaved(id);
  if (!d) return;
  try {
    await navigator.clipboard.writeText(`${location.origin}/?${d.params}`);
    showToast("Link copied");
  } catch {
    showToast("Couldn't copy the link");
  }
  designs.menuId = null;
  renderSaved();
}

// handleDesignClick handles the buttons of the save sheet and saved panel. It
// returns true if it handled the click.
function handleDesignClick(t) {
  const ds = t.dataset;
  if (t.id === "save") openSaveSheet("save");
  else if (t.id === "save-close") $("#save-view").close();
  else if (t.id === "save-new") {
    const name = saveName();
    if (!name) return true;
    saveAsNew(name);
    $("#save-view").close();
  } else if (t.id === "saved-open") openSaved();
  else if (t.id === "saved-close") $("#saved-view").close();
  else if (ds.openSaved) {
    const d = findSaved(ds.openSaved);
    if (d) loadDesign(d.params, d.id);
  } else if (ds.openRecent) {
    const r = recentList()[+ds.openRecent];
    if (r) loadDesign(r.params);
  } else if (ds.saveRecent) {
    const r = recentList()[+ds.saveRecent];
    if (r) {
      loadDesign(r.params);
      openSaveSheet("save");
    }
  } else if (ds.menu) {
    designs.menuId = designs.menuId === ds.menu ? null : ds.menu;
    renderSaved();
  } else if (ds.rename) openSaveSheet("rename", ds.rename);
  else if (ds.copy) copyLink(ds.copy);
  else if (ds.delete) deleteDesign(ds.delete);
  else if (ds.undo) undoDelete();
  else return false;
  return true;
}

function bindDesigns() {
  $("#save-form").addEventListener("submit", (e) => {
    e.preventDefault();
    submitSave();
  });
  $("#save-name").addEventListener("input", () => ($("#save-error").hidden = true));
  for (const d of [$("#save-view"), $("#saved-view")]) {
    d.addEventListener("click", (e) => {
      if (e.target === d) d.close();
    });
  }
  // Keep the recent list when the tab is closed before the timer fires.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && recentTimer) {
      clearTimeout(recentTimer);
      recentTimer = null;
      recordRecent();
    }
  });
  // Saves made in another tab.
  window.addEventListener("storage", (e) => {
    if (e.key === SAVED_KEY) {
      renderDesignStatus();
      if ($("#saved-view").open) renderSaved();
    }
  });
  renderDesignStatus();
}

// ---------- Units choice ----------
function renderUnits() {
  for (const b of document.querySelectorAll("[data-units]")) b.setAttribute("aria-checked", String(b.dataset.units === units.id));
}

function setUnits(id) {
  units = id === imperial.id ? imperial : metric;
  try {
    localStorage.setItem(UNITS_KEY, units.id);
  } catch {}
  renderUnits();
  syncInputs();
  renderBlades();
  render();
  if ($("#saved-view").open) renderSaved();
}

// ---------- Theme ----------
// The theme is "auto" (follow the system), "light" or "dark". index.html
// applies the saved choice before the first paint; this keeps the switch in
// step and saves changes.
const THEME_KEY = "box-jointer:theme";

function renderTheme() {
  const current = document.documentElement.dataset.theme || "auto";
  document.querySelectorAll("[data-theme-choice]").forEach((b) => {
    b.setAttribute("aria-checked", String(b.dataset.themeChoice === current));
  });
}

function setTheme(choice) {
  if (choice === "light" || choice === "dark") {
    document.documentElement.dataset.theme = choice;
  } else {
    delete document.documentElement.dataset.theme;
  }
  try {
    if (choice === "auto") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, choice);
  } catch {}
  renderTheme();
}

function bindTheme() {
  $("#theme").addEventListener("click", (e) => {
    const b = e.target.closest("[data-theme-choice]");
    if (b) setTheme(b.dataset.themeChoice);
  });
  // Follow a change made in another tab.
  window.addEventListener("storage", (e) => {
    if (e.key === THEME_KEY) setTheme(e.newValue || "auto");
  });
  renderTheme();
}

function syncInputs() {
  for (const el of document.querySelectorAll("[data-unit-label]")) el.textContent = units.label;
  for (const el of document.querySelectorAll("[data-length]")) el.inputMode = units.inputMode;
  $("#width").value = units.input(state.width);
  $("#box-height").value = units.input(state.width);
  $("#box-count").value = String(state.box.count);
  $("#box-kerf").value = units.input(state.box.kerf);
  $("#stock-length").value = units.input(state.box.stock);
  $("#grain-match").checked = state.box.grain;
  $("#box-length").value = units.input(state.box.length);
  $("#box-depth").value = units.input(state.box.depth);
  $("#box-thickness").value = units.input(state.box.thickness);
  $("#bottom-thickness").value = units.input(state.bottom.thickness);
  $("#bottom-height").value = state.bottom.height === null ? "" : units.input(state.bottom.height);
}

// ---------- Init ----------
async function init() {
  bindTheme();
  try {
    cfg = await (await fetch("/api/config")).json();
  } catch (err) {
    $("#width-status").innerHTML = `<p class="bad">Could not reach the server.</p>`;
    return;
  }
  readURL();
  loadCurrentDesign();
  syncInputs();
  renderBlades();
  renderUnits();
  bind();
  bindOptions();
  bindTransfer();
  bindDesigns();
  showTab(tabFromHash());
  await loadPlan();
}

init();
