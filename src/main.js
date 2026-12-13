const canvas = document.querySelector("#painting");
const ctx = canvas.getContext("2d");
const maskCanvas = document.createElement("canvas");
const maskCtx = maskCanvas.getContext("2d");
const grainCanvas = document.createElement("canvas");
const grainCtx = grainCanvas.getContext("2d");
const washPatternCanvas = document.createElement("canvas");
const washPatternCtx = washPatternCanvas.getContext("2d");
const washMaskCanvas = document.createElement("canvas");
const washMaskCtx = washMaskCanvas.getContext("2d", { willReadFrequently: true });
const simCanvas = document.createElement("canvas");
const simCtx = simCanvas.getContext("2d");
const sheenCanvas = document.createElement("canvas");
const sheenCtx = sheenCanvas.getContext("2d");
const hint = document.querySelector(".hint");
const paper = document.querySelector(".paper");
const fudeCursor = document.querySelector(".fude-cursor");
const verse = document.querySelector(".verse");
const verseOriginal = document.querySelector(".verse-original");
const verseTranslation = document.querySelector(".verse-translation");
const verseAuthor = document.querySelector(".verse-author");

const assetPath = (file) => {
  const baseUrl = import.meta.env?.BASE_URL;
  return baseUrl
    ? `${baseUrl}assets/${file}`
    : new URL(`../public/assets/${file}`, import.meta.url).href;
};
// Each painting is paired with a classical verse that surfaces once its paint has dried away.
const paintings = [
  {
    file: "cherry-tree.jpg",
    original: "久方の　光のどけき\n春の日に　しづ心なく\n花の散るらむ",
    translation: "On a spring day\nsteeped in tranquil light,\nwhy must the blossoms\nscatter with such restless hearts?",
    author: "Ki no Tomonori · Kokinshū",
  },
  {
    file: "daoist-pine-sage.jpg",
    original: "この道や\n行く人なしに\n秋の暮",
    translation: "Along this road\nnot one traveler goes:\nautumn dusk.",
    author: "Matsuo Bashō",
  },
  {
    file: "daoist-waterfall-hermitage.jpg",
    original: "ゆく河の流れは絶えずして\nしかももとの水にあらず",
    translation: "The flowing river never ceases,\nyet it is never the same water.",
    author: "Kamo no Chōmei · Hōjōki",
  },
  {
    file: "daoist-crane-lotus.jpg",
    original: "露の世は\n露の世ながら\nさりながら",
    translation: "This world of dew\nis a world of dew,\nand yet, and yet…",
    author: "Kobayashi Issa",
  },
  {
    file: "daoist-river-gorge.jpg",
    original: "五月雨を\nあつめて早し\n最上川",
    translation: "Gathering in\nthe early summer rains,\nswift Mogami River.",
    author: "Matsuo Bashō",
  },
  {
    file: "daoist-moon-gate.jpg",
    original: "盗人に\n取り残されし\n窓の月",
    translation: "Left behind\nby the thief:\nthe moon in the window.",
    author: "Ryōkan",
  },
];
const revealSources = paintings.map(({ file }) => assetPath(file));
const revealImages = revealSources.map(() => {
  const artwork = new Image();
  artwork.decoding = "async";
  return artwork;
});
// Load the first painting straight away and the rest once it has arrived.
revealImages[0].src = revealSources[0];
revealImages[0].addEventListener(
  "load",
  () => revealImages.forEach((artwork, index) => {
    if (index > 0) artwork.src = revealSources[index];
  }),
  { once: true },
);
let revealIndex = 0;
let image = revealImages[revealIndex];
paper.style.setProperty("--fude-image", `url("${assetPath("fude-brush.png")}")`);
paper.style.setProperty("--paper-image", `url("${assetPath("watercolor-paper.jpg")}")`);

const washTexture = new Image();
washTexture.src = assetPath("watercolor-wash-texture.jpg");
const paperTexture = new Image();
paperTexture.src = assetPath("watercolor-paper.jpg");
let washPatternReady = false;
let washPattern = null;
let washMaskPattern = null;
let canvasIsClear = true;
let verseTimer = 0;

let width = 0;
let height = 0;
let dpr = 1;
let drawing = false;
let hasPainted = false;
let lastPoint = null;
let lastMoveAt = 0;
let lastSampleAt = 0;
let lastRenderAt = 0;
let lastCursorFrameAt = 0;
let cycleHasPaint = false;
let imageRect = { x: 0, y: 0, width: 0, height: 0 };

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

// ---- Wet paper ---------------------------------------------------------------
// The sheet is a coarse grid. Each cell holds standing water, pigment suspended in that
// water, and pigment that has settled into the fibres. Water seeps into its neighbours but
// only crosses onto dry paper where the fibres let it, so edges creep out raggedly and stop.
// It evaporates fastest at the rim of a wash, so water flows outward to replace it and
// carries pigment along, leaving a darker tide line. Once a cell is dry its pigment fades:
// the painting dissolves as the paper dries, thin passages first, pooled edges last.
const WET = 0.015;
const EVAPORATION = 0.085;
const ABSORPTION = 0.015;
const SETTLING = 0.2;
const FADE = 0.045;
const FADE_PROPORTIONAL = 0.22;
const PIGMENT_DRIFT = 0.5;
const FRONT_PIGMENT = 0.45;
const PIGMENT_LOAD = 0.7;
const MAX_WATER = 1.6;
const BRISTLE_COUNT = 22;

let cell = 3;
let gw = 0;
let gh = 0;
let water = null;
let pigment = null;
let deposit = null;
let nextWater = null;
let deltaPigment = null;
let fibre = null;
let wetThreshold = null;
let dryness = null;
let simImage = null;
let sheenImage = null;
let box = null;
let renderedBox = null;

// Brush state: how much paint is left, and how unevenly each bristle gives it up.
const brush = { load: 1, angle: -Math.PI / 2, traveled: 0, phase: 0, speed: 0, bristles: [] };
const REST_HANDLE = -1.12;
const cursorState = { x: 0, t: 0, vx: 0, handle: REST_HANDLE, spin: 0, press: 0 };

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const lerpAngle = (from, to, t) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * t;

function seededNoise(x, y) {
  const value = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return value - Math.floor(value);
}

function hash(x, y, seed) {
  const value = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  return value - Math.floor(value);
}

function valueNoise(x, y, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi, seed);
  const b = hash(xi + 1, yi, seed);
  const c = hash(xi, yi + 1, seed);
  const d = hash(xi + 1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function buildPaperGrain() {
  grainCanvas.width = Math.round(width * dpr);
  grainCanvas.height = Math.round(height * dpr);
  grainCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  grainCtx.clearRect(0, 0, width, height);

  const spacing = 3.8;
  for (let y = 1; y < height; y += spacing) {
    for (let x = 1; x < width; x += spacing) {
      const noise = seededNoise(Math.floor(x / spacing), Math.floor(y / spacing));
      if (noise < 0.46) continue;
      const radius = 0.25 + noise * 0.82;
      grainCtx.fillStyle = `rgba(0,0,0,${0.04 + noise * 0.12})`;
      grainCtx.beginPath();
      grainCtx.ellipse(x, y, radius * 1.8, radius * 0.55, noise * Math.PI, 0, Math.PI * 2);
      grainCtx.fill();
    }
  }
}

function buildWashPattern() {
  if (!washTexture.naturalWidth) return;

  const size = 720;
  washPatternCanvas.width = size;
  washPatternCanvas.height = size;
  washPatternCtx.clearRect(0, 0, size, size);
  washPatternCtx.filter = "grayscale(1) contrast(185%) brightness(122%)";
  drawCoverImage(washPatternCtx, washTexture, size, size);
  washPatternCtx.filter = "none";

  washMaskCanvas.width = size;
  washMaskCanvas.height = size;
  washMaskCtx.clearRect(0, 0, size, size);
  washMaskCtx.drawImage(washPatternCanvas, 0, 0);
  const mask = washMaskCtx.getImageData(0, 0, size, size);
  for (let index = 0; index < mask.data.length; index += 4) {
    const luminance = mask.data[index] / 255;
    const pigmentAmount = 0.66 + (1 - luminance) * 0.34;
    mask.data[index] = 0;
    mask.data[index + 1] = 0;
    mask.data[index + 2] = 0;
    mask.data[index + 3] = Math.round(pigmentAmount * 255);
  }
  washMaskCtx.putImageData(mask, 0, 0);
  washPattern = ctx.createPattern(washPatternCanvas, "repeat");
  washMaskPattern = maskCtx.createPattern(washMaskCanvas, "repeat");
  washPatternReady = Boolean(washPattern && washMaskPattern);
}

// Fibre height decides where water can creep onto dry paper and where a dry brush catches;
// a broader, slower noise makes some patches of the sheet dry sooner than others.
function buildPaperFields() {
  if (!fibre) return;
  let sample = null;
  let mean = 0;
  if (paperTexture.naturalWidth) {
    const sampleCanvas = document.createElement("canvas");
    sampleCanvas.width = gw;
    sampleCanvas.height = gh;
    const sampleCtx = sampleCanvas.getContext("2d", { willReadFrequently: true });
    drawCoverImage(sampleCtx, paperTexture, gw * cell, gh * cell, 1 / cell);
    const data = sampleCtx.getImageData(0, 0, gw, gh).data;
    sample = new Float32Array(gw * gh);
    for (let i = 0; i < sample.length; i += 1) {
      sample[i] = data[i * 4] / 255;
      mean += sample[i];
    }
    mean /= sample.length;
  }

  for (let y = 0; y < gh; y += 1) {
    for (let x = 0; x < gw; x += 1) {
      const i = y * gw + x;
      const px = x * cell;
      const py = y * cell;
      let height = valueNoise(px / 5, py / 5, 1) * 0.45
        + valueNoise(px / 17, py / 17, 2) * 0.35
        + valueNoise(px / 60, py / 60, 3) * 0.2;
      if (sample) height = height * 0.72 + clamp(0.5 + (sample[i] - mean) * 4, 0, 1) * 0.28;
      fibre[i] = height;
      wetThreshold[i] = 0.2 + (1 - height) * 0.4 + (valueNoise(px / 9, py / 9, 4) - 0.5) * 0.16;
      dryness[i] = 0.65 + valueNoise(px / 90, py / 90, 5) * 0.55 + valueNoise(px / 24, py / 24, 6) * 0.35;
    }
  }
}

function buildSimulation() {
  const nextCell = clamp(Math.round(Math.sqrt((width * height) / 160000)), 2, 4);
  const nextGw = Math.ceil(width / nextCell) + 2;
  const nextGh = Math.ceil(height / nextCell) + 2;
  if (water && nextCell === cell && nextGw === gw && nextGh === gh) return;

  const previous = water ? { gw, gh, cell, water, pigment, deposit } : null;
  cell = nextCell;
  gw = nextGw;
  gh = nextGh;
  const size = gw * gh;
  water = new Float32Array(size);
  pigment = new Float32Array(size);
  deposit = new Float32Array(size);
  nextWater = new Float32Array(size);
  deltaPigment = new Float32Array(size);
  fibre = new Float32Array(size);
  wetThreshold = new Float32Array(size);
  dryness = new Float32Array(size);

  // Keep any wet paint where it was when the window changes size.
  box = null;
  if (previous) {
    for (let y = 1; y < gh - 1; y += 1) {
      const oy = Math.min(previous.gh - 1, Math.round((y * cell) / previous.cell));
      for (let x = 1; x < gw - 1; x += 1) {
        const ox = Math.min(previous.gw - 1, Math.round((x * cell) / previous.cell));
        const from = oy * previous.gw + ox;
        const i = y * gw + x;
        water[i] = previous.water[from];
        pigment[i] = previous.pigment[from];
        deposit[i] = previous.deposit[from];
        if (water[i] || pigment[i] || deposit[i]) includeInBox(x, y, x, y);
      }
    }
  }
  renderedBox = null;

  simCanvas.width = gw;
  simCanvas.height = gh;
  sheenCanvas.width = gw;
  sheenCanvas.height = gh;
  simImage = simCtx.createImageData(gw, gh);
  sheenImage = sheenCtx.createImageData(gw, gh);
  buildPaperFields();
  canvasIsClear = false;
}

function includeInBox(x0, y0, x1, y1) {
  if (!box) {
    box = { x0, y0, x1, y1 };
    return;
  }
  if (x0 < box.x0) box.x0 = x0;
  if (y0 < box.y0) box.y0 = y0;
  if (x1 > box.x1) box.x1 = x1;
  if (y1 > box.y1) box.y1 = y1;
}

function resize() {
  const rect = canvas.getBoundingClientRect();
  dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const sizeChanged = rect.width !== width || rect.height !== height;
  width = rect.width;
  height = rect.height;

  if (sizeChanged || canvas.width !== Math.round(width * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    maskCanvas.width = canvas.width;
    maskCanvas.height = canvas.height;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    maskCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    buildPaperGrain();
    buildSimulation();
    canvasIsClear = false;
  }

  const imageRatio = image.naturalWidth / image.naturalHeight || 1.6;
  const viewportRatio = width / height;
  const scale = viewportRatio > imageRatio ? width / image.naturalWidth : height / image.naturalHeight;
  const artWidth = image.naturalWidth * scale;
  const artHeight = image.naturalHeight * scale;
  imageRect = {
    x: (width - artWidth) / 2,
    y: (height - artHeight) / 2,
    width: artWidth,
    height: artHeight,
  };
}

function setRevealImage(index) {
  revealIndex = index % revealImages.length;
  image = revealImages[revealIndex];
  paper.style.setProperty("--reveal-image", `url("${revealSources[revealIndex]}")`);
  resize();
}

function showVerse(index) {
  const { original, translation, author } = paintings[index];
  window.clearTimeout(verseTimer);
  verseOriginal.textContent = original;
  verseTranslation.textContent = translation;
  verseAuthor.textContent = author;
  verse.classList.remove("is-leaving");
  verse.classList.add("is-visible");
  verseTimer = window.setTimeout(() => verse.classList.remove("is-visible"), 11000);
}

function hideVerse() {
  if (!verse.classList.contains("is-visible")) return;
  window.clearTimeout(verseTimer);
  verse.classList.add("is-leaving");
  verse.classList.remove("is-visible");
}

function advanceRevealImage() {
  showVerse(revealIndex);
  setRevealImage(revealIndex + 1);
  cycleHasPaint = false;
}

// ---- The brush -----------------------------------------------------------------
function loadBrush() {
  brush.load = 1;
  brush.traveled = 0;
  brush.speed = 0;
  brush.phase = Math.random() * 100;
  brush.bristles = Array.from({ length: BRISTLE_COUNT }, () => ({
    dryness: Math.pow(Math.random(), 1.6) * 0.95,
    flow: 0.8 + Math.random() * 0.4,
  }));
}

function baseBrushWidth(pressure) {
  return Math.min(width, height) * 0.085 * (0.62 + pressure * 0.55);
}

// Press the brush onto the paper at (x, y). `amount` is the water given to a cell under the
// full belly of a loaded brush. `roundness` turns the flattened, travelling footprint into a
// rounder blot for a brush that is resting in place.
function stamp(x, y, angle, brushWidth, amount, roundness = 0) {
  if (!water || amount <= 0) return;
  const halfW = Math.max(cell, brushWidth / 2);
  const halfL = roundness ? halfW * roundness : Math.max(cell * 1.2, halfW * 0.44);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const reach = Math.max(halfW, halfL) + cell;
  const gx0 = Math.max(1, Math.floor((x - reach) / cell));
  const gx1 = Math.min(gw - 2, Math.ceil((x + reach) / cell));
  const gy0 = Math.max(1, Math.floor((y - reach) / cell));
  const gy1 = Math.min(gh - 2, Math.ceil((y + reach) / cell));
  if (gx0 > gx1 || gy0 > gy1) return;

  let touched = false;
  for (let gy = gy0; gy <= gy1; gy += 1) {
    for (let gx = gx0; gx <= gx1; gx += 1) {
      const dx = gx * cell - x;
      const dy = gy * cell - y;
      const along = (dx * cos + dy * sin) / halfL;
      const across = (-dx * sin + dy * cos) / halfW;
      const r = along * along + across * across;
      const i = gy * gw + gx;
      const limit = 0.8 + fibre[i] * 0.2;
      if (r >= limit) continue;

      const profile = Math.min(1, (1 - r / limit) * 2.4);
      const bristleIndex = clamp(Math.floor((across + 1) * 0.5 * BRISTLE_COUNT), 0, BRISTLE_COUNT - 1);
      const bristle = brush.bristles[bristleIndex];
      const wet = clamp(brush.load * 1.5 - bristle.dryness * (1 - brush.load) * 1.4, 0, 1) * bristle.flow;
      if (wet <= 0.01) continue;
      // A nearly dry brush only catches the raised tooth of the paper.
      const contact = wet < 0.6 ? clamp((fibre[i] - (1 - wet * 1.55)) * 5, 0, 1) : 1;
      const added = amount * profile * wet * contact;
      if (added <= 0.0005) continue;

      // Fresh water lifts a little of the pigment that had already settled.
      const lifted = deposit[i] * Math.min(0.35, added * 0.5);
      deposit[i] -= lifted;
      pigment[i] = Math.min(2.4, pigment[i] + lifted + added * PIGMENT_LOAD * (0.85 + fibre[i] * 0.3));
      water[i] = Math.min(MAX_WATER, water[i] + added);
      touched = true;
    }
  }

  if (touched) {
    includeInBox(gx0, gy0, gx1, gy1);
    cycleHasPaint = true;
    canvasIsClear = false;
  }
}

function paintSegment(from, to, elapsed) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 0.5) return;

  const speed = distance / Math.max(elapsed, 1);
  brush.speed += (speed - brush.speed) * 0.3;
  brush.angle = lerpAngle(brush.angle, Math.atan2(dy, dx), brush.traveled ? 0.5 : 1);

  const spacing = Math.max(1, cell * 0.75);
  const steps = Math.ceil(distance / spacing);
  const stepLength = distance / steps;
  const minDim = Math.min(width, height);
  const speedNarrow = clamp(1.12 - brush.speed * 0.28, 0.62, 1.12);
  const speedFlow = clamp(1.15 - brush.speed * 0.22, 0.6, 1.15);

  for (let step = 1; step <= steps; step += 1) {
    const t = step / steps;
    const pressure = from.pressure + (to.pressure - from.pressure) * t;
    brush.traveled += stepLength;
    // The brush settles onto the paper over its first stroke-width, and the hand never holds
    // a perfectly even line.
    const landing = Math.min(1, 0.45 + brush.traveled / (minDim * 0.08));
    const wobble = 1
      + 0.07 * Math.sin(brush.traveled * 0.021 + brush.phase)
      + 0.05 * Math.sin(brush.traveled * 0.057 + brush.phase * 1.7);
    const brushWidth = baseBrushWidth(pressure) * speedNarrow * wobble * landing;
    const halfL = Math.max(cell * 1.2, brushWidth * 0.22);
    const amount = (1.05 * spacing) / (2 * halfL) * speedFlow;
    stamp(from.x + dx * t, from.y + dy * t, brush.angle, brushWidth, amount);
    brush.load = Math.max(0.2, brush.load - (stepLength / (minDim * 5.5)) * (0.7 + pressure * 0.5));
  }
}

// A brush resting on wet paper keeps feeding it, and the wash blooms outward.
function holdBrush(now, dt) {
  const held = Math.min(1, (now - lastMoveAt) / 2500);
  const brushWidth = baseBrushWidth(lastPoint.pressure) * (0.62 + held * 0.2);
  stamp(lastPoint.x, lastPoint.y, brush.angle, brushWidth, dt * (0.5 + held * 0.4), 0.85);
  brush.load = Math.max(0.2, brush.load - dt * 0.025);
}

// ---- Water moving and drying ---------------------------------------------------
function simulate(dt) {
  const pace = reducedMotion.matches ? 0.6 : 1;
  const substeps = clamp(Math.ceil(dt / 0.017), 1, 4);
  const h = (dt / substeps) * pace;
  for (let s = 0; s < substeps && box; s += 1) step(h);
}

function step(h) {
  const x0 = Math.max(1, box.x0 - 1);
  const y0 = Math.max(1, box.y0 - 1);
  const x1 = Math.min(gw - 3, box.x1);
  const y1 = Math.min(gh - 3, box.y1);
  const kWet = Math.min(0.2, 9 * h);
  const kDry = Math.min(0.2, 6 * h);

  for (let y = y0; y <= y1 + 1; y += 1) {
    nextWater.fill(0, y * gw + x0, y * gw + x1 + 2);
    deltaPigment.fill(0, y * gw + x0, y * gw + x1 + 2);
  }

  // Water exchanged with the right and lower neighbour of every cell.
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const i = y * gw + x;
      const wi = water[i];
      for (let n = 0; n < 2; n += 1) {
        const j = n === 0 ? i + 1 : i + gw;
        const wj = water[j];
        if (wi <= WET && wj <= WET) continue;
        let flow = 0;
        let front = 1;
        if (wi > WET && wj > WET) {
          flow = kWet * (wi - wj);
          front = PIGMENT_DRIFT;
        } else if (wi > WET) {
          const over = wi - wetThreshold[j];
          if (over > 0) flow = kDry * over;
          front = FRONT_PIGMENT;
        } else {
          const over = wj - wetThreshold[i];
          if (over > 0) flow = -kDry * over;
          front = FRONT_PIGMENT;
        }
        if (flow === 0) continue;
        const carried = flow > 0 ? flow * (pigment[i] / wi) * front : flow * (pigment[j] / wj) * front;
        nextWater[i] -= flow;
        nextWater[j] += flow;
        deltaPigment[i] -= carried;
        deltaPigment[j] += carried;
      }
    }
  }

  for (let y = y0; y <= y1 + 1; y += 1) {
    for (let i = y * gw + x0, end = y * gw + x1 + 1; i <= end; i += 1) {
      water[i] = Math.max(0, water[i] + nextWater[i]);
      pigment[i] = Math.max(0, pigment[i] + deltaPigment[i]);
    }
  }

  // Evaporation (faster at the rim of a wash), settling, and fading once dry.
  for (let y = y0; y <= y1 + 1; y += 1) {
    for (let x = x0; x <= x1 + 1; x += 1) {
      const i = y * gw + x;
      let w = water[i];
      if (w > 0) {
        let dryNeighbours = 0;
        if (water[i - 1] <= WET) dryNeighbours += 1;
        if (water[i + 1] <= WET) dryNeighbours += 1;
        if (water[i - gw] <= WET) dryNeighbours += 1;
        if (water[i + gw] <= WET) dryNeighbours += 1;
        w -= EVAPORATION * h * dryness[i] * (1 + 0.3 * dryNeighbours) + ABSORPTION * h;
      }
      nextWater[i] = Math.max(0, w);
    }
  }

  let nx0 = gw;
  let ny0 = gh;
  let nx1 = -1;
  let ny1 = -1;
  for (let y = y0; y <= y1 + 1; y += 1) {
    for (let x = x0; x <= x1 + 1; x += 1) {
      const i = y * gw + x;
      let w = nextWater[i];
      let p = pigment[i];
      let d = deposit[i];
      if (w > WET * 0.5) {
        const settled = p * SETTLING * h * (1.3 - fibre[i]);
        p -= settled;
        d += settled;
      } else {
        w = 0;
        d += p;
        p = 0;
        if (d > 0) {
          d -= (FADE + d * FADE_PROPORTIONAL) * h * (0.6 + dryness[i] * 0.5);
          if (d < 0.004) d = 0;
        }
      }
      water[i] = w;
      pigment[i] = p;
      deposit[i] = d;
      if (w > 0 || p > 0 || d > 0) {
        if (x < nx0) nx0 = x;
        if (x > nx1) nx1 = x;
        if (y < ny0) ny0 = y;
        if (y > ny1) ny1 = y;
      }
    }
  }
  box = nx1 >= 0 ? { x0: nx0, y0: ny0, x1: nx1, y1: ny1 } : null;
}

function unionBox(a, b) {
  if (!a) return b ? { ...b } : null;
  if (!b) return { ...a };
  return {
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
  };
}

function renderSimulation() {
  const region = unionBox(renderedBox, box);
  renderedBox = box ? { ...box } : null;
  if (!region) return;
  const alpha = simImage.data;
  const sheen = sheenImage.data;
  for (let y = region.y0; y <= region.y1; y += 1) {
    for (let x = region.x0; x <= region.x1; x += 1) {
      const i = y * gw + x;
      const o = i * 4;
      const amount = pigment[i] + deposit[i];
      const w = Math.min(1, water[i]);
      let a = 0;
      if (amount > 0.012) {
        const edge = Math.min(1, (amount - 0.012) / 0.07);
        // Wet paint reads a shade deeper than the same paint once dry.
        a = (1 - Math.exp(-2.4 * amount * (1 + 0.15 * w))) * edge * edge * (3 - 2 * edge);
      }
      alpha[o + 3] = a * 255;
      sheen[o] = 62;
      sheen[o + 1] = 55;
      sheen[o + 2] = 46;
      sheen[o + 3] = w * 13;
    }
  }
  simCtx.putImageData(simImage, 0, 0);
  sheenCtx.putImageData(sheenImage, 0, 0);
}

// ---- Pointer --------------------------------------------------------------------
function eventPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
    pressure: event.pointerType === "pen" ? event.pressure || 0.5 : 0.5,
  };
}

function trackCursor(point, event) {
  fudeCursor.style.setProperty("--x", `${point.x}px`);
  fudeCursor.style.setProperty("--y", `${point.y}px`);
  fudeCursor.classList.toggle("is-visible", event.pointerType !== "touch");
  const elapsed = (event.timeStamp - cursorState.t) / 1000;
  if (cursorState.t && elapsed > 0.001 && elapsed < 0.2) {
    const velocity = (point.x - cursorState.x) / elapsed;
    cursorState.vx += (velocity - cursorState.vx) * 0.3;
  }
  cursorState.x = point.x;
  cursorState.t = event.timeStamp;
}

function begin(event) {
  drawing = true;
  hasPainted = true;
  paper.classList.add("is-painting");
  hint.classList.add("is-hidden");
  hideVerse();
  try {
    canvas.setPointerCapture(event.pointerId);
  } catch {
    // Pointer capture is a nicety; painting works without it.
  }
  lastPoint = eventPoint(event);
  trackCursor(lastPoint, event);
  lastMoveAt = performance.now();
  lastSampleAt = event.timeStamp;
  loadBrush();
  // Touching down leaves a soft blot before the stroke starts to travel.
  stamp(lastPoint.x, lastPoint.y, brush.angle, baseBrushWidth(lastPoint.pressure) * 0.55, 0.3, 0.9);
}

function move(event) {
  const point = eventPoint(event);
  trackCursor(point, event);
  if (!drawing || !lastPoint) return;

  const coalesced = event.getCoalescedEvents ? event.getCoalescedEvents() : [];
  const samples = coalesced.length ? coalesced : [event];
  let moved = false;
  for (const sample of samples) {
    const next = eventPoint(sample);
    if (Math.hypot(next.x - lastPoint.x, next.y - lastPoint.y) < 0.7) continue;
    paintSegment(lastPoint, next, sample.timeStamp - lastSampleAt);
    lastPoint = next;
    lastSampleAt = sample.timeStamp;
    moved = true;
  }
  if (moved) lastMoveAt = performance.now();
}

function end(event) {
  if (drawing && lastPoint) {
    // Lifting the brush leaves a small bead of water that pools where it left the paper.
    stamp(lastPoint.x, lastPoint.y, brush.angle, baseBrushWidth(lastPoint.pressure) * 0.45, 0.3 * brush.load, 0.8);
  }
  drawing = false;
  lastPoint = null;
  paper.classList.remove("is-painting");
  fudeCursor.classList.remove("is-pressed");
  if (event.pointerId !== undefined && canvas.hasPointerCapture(event.pointerId)) {
    canvas.releasePointerCapture(event.pointerId);
  }
}

// ---- Drawing --------------------------------------------------------------------
function drawCoverImage(context, artwork, targetWidth, targetHeight, outputScale = 1) {
  if (!artwork.naturalWidth) return;
  const scale = Math.max(targetWidth / artwork.naturalWidth, targetHeight / artwork.naturalHeight);
  const drawWidth = artwork.naturalWidth * scale;
  const drawHeight = artwork.naturalHeight * scale;
  context.drawImage(
    artwork,
    ((targetWidth - drawWidth) / 2) * outputScale,
    ((targetHeight - drawHeight) / 2) * outputScale,
    drawWidth * outputScale,
    drawHeight * outputScale,
  );
}

function drawWashTexture(context, targetWidth, targetHeight) {
  if (!washPatternReady) return;

  context.save();
  context.globalCompositeOperation = "multiply";
  context.globalAlpha = 0.38;
  context.fillStyle = washPattern;
  context.fillRect(0, 0, targetWidth, targetHeight);
  context.restore();
}

// The brush is held like a real one: the handle rests up and to the right, leans a little
// into the direction of travel, sways back on a spring, and dips as it presses down.
function animateBrush(now) {
  const elapsed = lastCursorFrameAt ? Math.min((now - lastCursorFrameAt) / 1000, 0.05) : 0;
  lastCursorFrameAt = now;
  if (!elapsed) return;

  cursorState.vx *= Math.exp(-elapsed * 5);
  const lean = clamp(cursorState.vx / 1400, -1, 1) * 0.42;
  const target = REST_HANDLE + lean;
  const acceleration = 64 * (target - cursorState.handle) - 11 * cursorState.spin;
  cursorState.spin += acceleration * elapsed;
  cursorState.handle += cursorState.spin * elapsed;
  cursorState.press += ((drawing ? 1 : 0) - cursorState.press) * Math.min(1, elapsed * 16);
  fudeCursor.style.setProperty("--angle", `${cursorState.handle + Math.PI}rad`);
  fudeCursor.style.setProperty("--squash", (1 - cursorState.press * 0.04).toFixed(4));
}

function composite() {
  const offset = -cell / 2;
  const span = { w: gw * cell, h: gh * cell };

  maskCtx.clearRect(0, 0, width, height);
  maskCtx.imageSmoothingEnabled = true;
  maskCtx.imageSmoothingQuality = "high";
  maskCtx.drawImage(simCanvas, offset, offset, span.w, span.h);

  maskCtx.save();
  maskCtx.globalCompositeOperation = "destination-out";
  maskCtx.globalAlpha = 0.62;
  maskCtx.drawImage(grainCanvas, 0, 0, width, height);
  maskCtx.restore();

  if (washPatternReady) {
    maskCtx.save();
    maskCtx.globalCompositeOperation = "destination-in";
    maskCtx.fillStyle = washMaskPattern;
    maskCtx.fillRect(0, 0, width, height);
    maskCtx.restore();
  }

  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.drawImage(image, imageRect.x, imageRect.y, imageRect.width, imageRect.height);
  drawWashTexture(ctx, width, height);
  ctx.globalCompositeOperation = "destination-in";
  ctx.drawImage(maskCanvas, 0, 0, width, height);
  ctx.restore();

  // Wet paper sits a touch darker than dry, so you can watch the water itself recede.
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(sheenCanvas, offset, offset, span.w, span.h);
}

function draw(now) {
  requestAnimationFrame(draw);
  animateBrush(now);

  if (now - lastRenderAt < 32) return;
  const dt = lastRenderAt ? Math.min((now - lastRenderAt) / 1000, 0.1) : 0.032;
  lastRenderAt = now;

  if (drawing && lastPoint && now - lastMoveAt > 70) holdBrush(now, dt);
  if (box) simulate(dt);

  if (!box) {
    if (cycleHasPaint && !drawing) advanceRevealImage();
    // Nothing wet on the paper: clear once, then rest until the next stroke.
    if (!canvasIsClear) {
      renderSimulation();
      ctx.clearRect(0, 0, width, height);
      canvasIsClear = true;
    }
    return;
  }

  canvasIsClear = false;
  renderSimulation();
  composite();
}

canvas.addEventListener("pointerdown", begin);
canvas.addEventListener("pointerdown", (event) => {
  if (event.pointerType !== "touch") fudeCursor.classList.add("is-pressed");
});
canvas.addEventListener("pointermove", move);
canvas.addEventListener("pointerup", end);
canvas.addEventListener("pointercancel", end);
canvas.addEventListener("pointerleave", (event) => {
  fudeCursor.classList.remove("is-visible");
  if (event.buttons === 0) end(event);
});

window.addEventListener("resize", resize);
revealImages.forEach((artwork) => artwork.addEventListener("load", resize));
washTexture.addEventListener("load", buildWashPattern);
paperTexture.addEventListener("load", buildPaperFields);
loadBrush();
setRevealImage(0);
resize();
buildWashPattern();
requestAnimationFrame(draw);

window.setTimeout(() => {
  if (!hasPainted) hint.classList.add("is-present");
}, 900);
