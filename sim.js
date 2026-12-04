const simCanvas = document.getElementById("simCanvas");
const simCtx = simCanvas.getContext("2d");
const graphCanvas = document.getElementById("graphCanvas");
const graphCtx = graphCanvas.getContext("2d");

const WIDTH = simCanvas.width;
const HEIGHT = simCanvas.height;
const DOT_RADIUS = 5.5;
const CELL_SIZE = DOT_RADIUS * 3;
const SECONDS_PER_DAY = 10.0;
const TURN_RATE = 2.2;
const RESOURCE_RESPONSE_RATE = 4.0;
const MATURITY_AGE_DAYS = 0.25;
const REPRO_COOLDOWN_DAYS = 0.25;
const BASE_SPEED = 90.0;

const SPECIES = {
  red:    { color: "#ff2a2a", speed: BASE_SPEED,        lifespan: 100000, reproProb: 2 / 3 },
  yellow: { color: "#facc15", speed: BASE_SPEED,        lifespan: 100000, reproProb: 1.0 },
  blue:   { color: "#3b82f6", speed: BASE_SPEED * 1.30, lifespan: 100000, reproProb: 2 / 3 },
};

const config = {
  supply: 1.0,
  infightRatio: 2.0,
  maxDots: 600,
  stopWhenFed: true,
  infightEnabled: true,
  initRed: 6,
  initYellow: 25,
  initBlue: 25,
};

// Load experiment parameters from URL query string if present
function loadConfigFromURL() {
  const params = new URLSearchParams(window.location.search);
  if (params.has("supply")) config.supply = clamp(Number(params.get("supply")) / 100, 0, 2);
  if (params.has("ratio")) config.infightRatio = clamp(Number(params.get("ratio")), 0.5, 5.0);
  if (params.has("cap")) config.maxDots = clamp(Number(params.get("cap")), 150, 1200);
  if (params.has("fedcap")) config.stopWhenFed = params.get("fedcap") === "1";
  if (params.has("infight")) config.infightEnabled = params.get("infight") === "1";
  if (params.has("r")) config.initRed = clamp(Number(params.get("r")), 1, 60);
  if (params.has("y")) config.initYellow = clamp(Number(params.get("y")), 5, 120);
  if (params.has("b")) config.initBlue = clamp(Number(params.get("b")), 0, 120);
}

function clamp(v, min, max) {
  return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : min;
}

function lerpColor(c1, c2, t) {
  const r = Math.round(c1[0] + (c2[0] - c1[0]) * t);
  const g = Math.round(c1[1] + (c2[1] - c1[1]) * t);
  const b = Math.round(c1[2] + (c2[2] - c1[2]) * t);
  return `rgb(${r}, ${g}, ${b})`;
}

// Simulation state
let dots = [];
let activeContacts = new Set();
let history = [];
let nextUid = 0;
let simDays = 0;
let currentDay = 0;
let nextSampleDay = 0;
let simSpeed = 1.0;
let popPressure = 0;
let resources = 1.0;
let paused = false;
let lastTime = performance.now();

function spawnDot(kind, x = null, y = null, initialAge = 0) {
  return {
    uid: nextUid++,
    kind,
    x: x ?? DOT_RADIUS + Math.random() * (WIDTH - 2 * DOT_RADIUS),
    y: y ?? DOT_RADIUS + Math.random() * (HEIGHT - 2 * DOT_RADIUS),
    angle: Math.random() * Math.PI * 2,
    age: initialAge,
    reproCooldown: 0,
    ateToday: false,
    alive: true,
  };
}

function counts() {
  let r = 0, y = 0, b = 0;
  for (const d of dots) {
    if (!d.alive) continue;
    if (d.kind === "red") r++;
    else if (d.kind === "yellow") y++;
    else b++;
  }
  return { r, y, b };
}

function resetSim() {
  dots = [];
  activeContacts.clear();
  history = [];
  nextUid = 0;
  simDays = 0;
  currentDay = 0;
  nextSampleDay = 0;

  for (let i = 0; i < config.initRed; i++) dots.push(spawnDot("red", null, null, MATURITY_AGE_DAYS));
  for (let i = 0; i < config.initYellow; i++) dots.push(spawnDot("yellow", null, null, MATURITY_AGE_DAYS));
  for (let i = 0; i < config.initBlue; i++) dots.push(spawnDot("blue", null, null, MATURITY_AGE_DAYS));

  popPressure = dots.length / config.maxDots;
  resources = clamp(config.supply - popPressure, 0, 1);
  recordHistory();
  updateUI();
}

function step(realDt) {
  const simDtSec = realDt * simSpeed;
  const dtDays = simDtSec / SECONDS_PER_DAY;
  simDays += dtDays;

  const rawPressure = dots.length / config.maxDots;
  const alpha = 1 - Math.exp(-RESOURCE_RESPONSE_RATE * dtDays);
  popPressure += (rawPressure - popPressure) * alpha;
  resources = clamp(config.supply - popPressure, 0, 1);

  // 1. Movement & aging
  for (const dot of dots) {
    const spec = SPECIES[dot.kind];
    dot.age += dtDays;
    if (dot.age >= spec.lifespan) {
      dot.alive = false;
      continue;
    }
    if (dot.reproCooldown > 0) {
      dot.reproCooldown = Math.max(0, dot.reproCooldown - dtDays);
    }

    dot.angle += (Math.random() * 2 - 1) * TURN_RATE * simDtSec;
    const dist = spec.speed * simDtSec;
    let vx = Math.cos(dot.angle) * dist;
    let vy = Math.sin(dot.angle) * dist;
    dot.x += vx;
    dot.y += vy;

    let bounced = false;
    if (dot.x < DOT_RADIUS) { dot.x = DOT_RADIUS; vx = Math.abs(vx); bounced = true; }
    else if (dot.x > WIDTH - DOT_RADIUS) { dot.x = WIDTH - DOT_RADIUS; vx = -Math.abs(vx); bounced = true; }

    if (dot.y < DOT_RADIUS) { dot.y = DOT_RADIUS; vy = Math.abs(vy); bounced = true; }
    else if (dot.y > HEIGHT - DOT_RADIUS) { dot.y = HEIGHT - DOT_RADIUS; vy = -Math.abs(vy); bounced = true; }

    if (bounced) dot.angle = Math.atan2(vy, vx);
  }

  // 2. Spatial hash grid
  const grid = new Map();
  const reds = [];
  for (const dot of dots) {
    if (!dot.alive) continue;
    const cx = Math.floor(dot.x / CELL_SIZE);
    const cy = Math.floor(dot.y / CELL_SIZE);
    const key = `${cx},${cy}`;
    let bucket = grid.get(key);
    if (!bucket) {
      bucket = [];
      grid.set(key, bucket);
    }
    bucket.push(dot);
    if (dot.kind === "red") reds.push(dot);
  }

  const collideDistSq = (2 * DOT_RADIUS) ** 2;

  // 3. Red predation on Yellow/Blue
  for (let i = reds.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [reds[i], reds[j]] = [reds[j], reds[i]];
  }

  for (const red of reds) {
    if (!red.alive || (config.stopWhenFed && red.ateToday)) continue;
    const cx = Math.floor(red.x / CELL_SIZE);
    const cy = Math.floor(red.y / CELL_SIZE);

    let ate = false;
    for (let dx = -1; dx <= 1 && !ate; dx++) {
      for (let dy = -1; dy <= 1 && !ate; dy++) {
        const bucket = grid.get(`${cx + dx},${cy + dy}`);
        if (!bucket) continue;
        for (const target of bucket) {
          if (!target.alive || target.kind === "red") continue;
          const ddx = red.x - target.x;
          const ddy = red.y - target.y;
          if (ddx * ddx + ddy * ddy <= collideDistSq) {
            target.alive = false;
            red.ateToday = true;
            if (config.stopWhenFed) {
              ate = true;
              break;
            }
          }
        }
      }
    }
  }

  // 4. Same-color reproduction & Red infighting
  const newDots = [];
  const nextContacts = new Set();
  let { r: liveR, y: liveY, b: liveB } = counts();
  let aliveCount = liveR + liveY + liveB;

  for (const a of dots) {
    if (!a.alive) continue;
    const cx = Math.floor(a.x / CELL_SIZE);
    const cy = Math.floor(a.y / CELL_SIZE);

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = grid.get(`${cx + dx},${cy + dy}`);
        if (!bucket) continue;
        for (const b of bucket) {
          if (!b.alive || a.uid >= b.uid || a.kind !== b.kind) continue;
          const ddx = a.x - b.x;
          const ddy = a.y - b.y;
          if (ddx * ddx + ddy * ddy <= collideDistSq) {
            const preyCount = liveY + liveB;
            if (
              config.infightEnabled &&
              a.kind === "red" &&
              liveR > config.infightRatio * preyCount
            ) {
              b.alive = false;
              liveR--;
              aliveCount--;
              continue;
            }

            const pairKey = `${a.uid}:${b.uid}`;
            nextContacts.add(pairKey);
            if (activeContacts.has(pairKey)) continue;

            if (
              a.age >= MATURITY_AGE_DAYS &&
              b.age >= MATURITY_AGE_DAYS &&
              a.reproCooldown <= 0 &&
              b.reproCooldown <= 0 &&
              aliveCount + newDots.length < config.maxDots
            ) {
              const prob = SPECIES[a.kind].reproProb * resources;
              if (Math.random() < prob) {
                newDots.push(spawnDot(a.kind, (a.x + b.x) * 0.5, (a.y + b.y) * 0.5));
                a.reproCooldown = REPRO_COOLDOWN_DAYS;
                b.reproCooldown = REPRO_COOLDOWN_DAYS;
                if (a.kind === "red") liveR++;
                else if (a.kind === "yellow") liveY++;
                else liveB++;
              }
            }
          }
        }
      }
    }
  }
  activeContacts = nextContacts;

  // 5. Midnight check: first-day starvation & daily appetite reset
  const dayIdx = Math.floor(simDays);
  if (dayIdx > currentDay) {
    currentDay = dayIdx;
    for (const dot of dots) {
      if (dot.alive && dot.kind === "red") {
        if (!dot.ateToday && dot.age >= 0.5 && dot.age < 1.5) {
          dot.alive = false;
        } else {
          dot.ateToday = false;
        }
      }
    }
  }

  dots = dots.filter((d) => d.alive);
  dots.push(...newDots);

  if (simDays >= nextSampleDay) {
    nextSampleDay += 0.25;
    recordHistory();
  }
}

function recordHistory() {
  history.push(counts());
  if (history.length > 260) history.shift();
  drawGraph();
}

function drawGraph() {
  const w = graphCanvas.width;
  const h = graphCanvas.height;
  graphCtx.fillStyle = "#0f172a";
  graphCtx.fillRect(0, 0, w, h);

  if (history.length < 2) return;
  const maxPop = Math.max(10, ...history.map((e) => Math.max(e.r, e.y, e.b)));
  const padX = 10;
  const padY = 12;
  const usableW = w - padX * 2;
  const usableH = h - padY * 2;

  const series = [
    { key: "r", color: SPECIES.red.color },
    { key: "y", color: SPECIES.yellow.color },
    { key: "b", color: SPECIES.blue.color },
  ];

  for (const s of series) {
    graphCtx.beginPath();
    graphCtx.strokeStyle = s.color;
    graphCtx.lineWidth = 2;
    history.forEach((entry, i) => {
      const gx = padX + (i / (history.length - 1)) * usableW;
      const gy = h - padY - (entry[s.key] / maxPop) * usableH;
      if (i === 0) graphCtx.moveTo(gx, gy);
      else graphCtx.lineTo(gx, gy);
    });
    graphCtx.stroke();
  }

  graphCtx.fillStyle = "#94a3b8";
  graphCtx.font = "11px monospace";
  graphCtx.fillText(`Peak: ${maxPop}`, 12, 16);
}

function render() {
  const phase = (simDays % 1) * Math.PI * 2;
  const daylight = 0.5 * (1 - Math.cos(phase));
  simCtx.fillStyle = lerpColor([9, 13, 22], [42, 54, 72], daylight);
  simCtx.fillRect(0, 0, WIDTH, HEIGHT);

  for (const dot of dots) {
    simCtx.beginPath();
    simCtx.arc(dot.x, dot.y, DOT_RADIUS, 0, Math.PI * 2);
    simCtx.fillStyle = SPECIES[dot.kind].color;
    simCtx.fill();

    if (dot.kind === "red" && dot.ateToday) {
      simCtx.lineWidth = 1.5;
      simCtx.strokeStyle = "#ffffff";
      simCtx.stroke();
    }
  }

  updateUI();
}

function updateUI() {
  const { r, y, b } = counts();
  const hourF = (simDays % 1) * 24;
  const hh = String(Math.floor(hourF)).padStart(2, "0");
  const mm = String(Math.floor((hourF % 1) * 60)).padStart(2, "0");
  const period = hourF >= 6 && hourF < 18 ? "DAY" : "NIGHT";
  const state = paused ? " [PAUSED]" : "";

  document.getElementById("hudStats").textContent =
    `Day ${String(currentDay).padStart(2, "0")} | ${hh}:${mm} (${period}) | Speed: ${simSpeed}x${state} | ` +
    `Red: ${r}  Yellow: ${y}  Blue: ${b}  Total: ${r + y + b}/${config.maxDots}`;

  const pct = Math.round(resources * 100);
  const drainPct = Math.round(popPressure * 100);
  const meterFill = document.getElementById("meterFill");
  meterFill.style.height = `${pct}%`;
  meterFill.style.backgroundColor = resources >= 0.6 ? "#22c55e" : resources >= 0.3 ? "#eab308" : "#ef4444";

  document.getElementById("resourcePct").textContent = `${pct}%`;
  document.getElementById("birthMult").textContent = `Birth Mult: ${resources.toFixed(2)}x`;
  document.getElementById("popDrain").textContent = `Pop Drain: -${drainPct}%`;

  const rRate = Math.round(SPECIES.red.reproProb * resources * 100);
  const yRate = Math.round(SPECIES.yellow.reproProb * resources * 100);
  const bRate = Math.round(SPECIES.blue.reproProb * resources * 100);
  document.getElementById("effectiveRates").textContent = `R: ${rRate}% | Y: ${yRate}% | B: ${bRate}%`;
}

function syncControls() {
  const supplySlider = document.getElementById("supplySlider");
  const infightSlider = document.getElementById("infightSlider");
  const maxDotsSlider = document.getElementById("maxDotsSlider");
  const stopWhenFedCheck = document.getElementById("stopWhenFedCheck");
  const infightEnabledCheck = document.getElementById("infightEnabledCheck");
  const initRedSlider = document.getElementById("initRedSlider");
  const initYellowSlider = document.getElementById("initYellowSlider");
  const initBlueSlider = document.getElementById("initBlueSlider");

  supplySlider.value = Math.round(config.supply * 100);
  document.getElementById("supplyVal").textContent = `${supplySlider.value}%`;

  infightSlider.value = config.infightRatio.toFixed(1);
  document.getElementById("infightVal").textContent = `${config.infightRatio.toFixed(1)} : 1`;

  maxDotsSlider.value = config.maxDots;
  document.getElementById("maxDotsVal").textContent = config.maxDots;

  stopWhenFedCheck.checked = config.stopWhenFed;
  infightEnabledCheck.checked = config.infightEnabled;

  initRedSlider.value = config.initRed;
  document.getElementById("initRedVal").textContent = config.initRed;
  initYellowSlider.value = config.initYellow;
  document.getElementById("initYellowVal").textContent = config.initYellow;
  initBlueSlider.value = config.initBlue;
  document.getElementById("initBlueVal").textContent = config.initBlue;

  supplySlider.addEventListener("input", (e) => {
    config.supply = Number(e.target.value) / 100;
    document.getElementById("supplyVal").textContent = `${e.target.value}%`;
  });

  infightSlider.addEventListener("input", (e) => {
    config.infightRatio = Number(e.target.value);
    document.getElementById("infightVal").textContent = `${config.infightRatio.toFixed(1)} : 1`;
  });

  maxDotsSlider.addEventListener("input", (e) => {
    config.maxDots = Number(e.target.value);
    document.getElementById("maxDotsVal").textContent = e.target.value;
  });

  stopWhenFedCheck.addEventListener("change", (e) => { config.stopWhenFed = e.target.checked; });
  infightEnabledCheck.addEventListener("change", (e) => { config.infightEnabled = e.target.checked; });

  initRedSlider.addEventListener("input", (e) => {
    config.initRed = Number(e.target.value);
    document.getElementById("initRedVal").textContent = e.target.value;
  });
  initYellowSlider.addEventListener("input", (e) => {
    config.initYellow = Number(e.target.value);
    document.getElementById("initYellowVal").textContent = e.target.value;
  });
  initBlueSlider.addEventListener("input", (e) => {
    config.initBlue = Number(e.target.value);
    document.getElementById("initBlueVal").textContent = e.target.value;
  });

  document.getElementById("pauseBtn").addEventListener("click", () => {
    paused = !paused;
    lastTime = performance.now();
  });
  document.getElementById("speedDownBtn").addEventListener("click", () => {
    simSpeed = Math.max(0.25, simSpeed * 0.5);
  });
  document.getElementById("speedUpBtn").addEventListener("click", () => {
    simSpeed = Math.min(16, simSpeed * 2);
  });
  document.getElementById("resetBtn").addEventListener("click", resetSim);

  document.getElementById("shareBtn").addEventListener("click", async () => {
    const params = new URLSearchParams({
      supply: Math.round(config.supply * 100),
      ratio: config.infightRatio.toFixed(1),
      cap: config.maxDots,
      fedcap: config.stopWhenFed ? "1" : "0",
      infight: config.infightEnabled ? "1" : "0",
      r: config.initRed,
      y: config.initYellow,
      b: config.initBlue,
    });
    const url = `${window.location.origin}${window.location.pathname}?${params.toString()}`;
    window.history.replaceState({}, "", url);
    await navigator.clipboard.writeText(url);
    const btn = document.getElementById("shareBtn");
    btn.textContent = "Copied Link!";
    setTimeout(() => { btn.textContent = "Copy Experiment Link"; }, 1500);
  });

  window.addEventListener("keydown", (e) => {
    if (e.code === "Space") { e.preventDefault(); paused = !paused; lastTime = performance.now(); }
    else if (e.key === "+" || e.key === "=") simSpeed = Math.min(16, simSpeed * 2);
    else if (e.key === "-") simSpeed = Math.max(0.25, simSpeed * 0.5);
    else if (e.key === "r" || e.key === "R") resetSim();
  });
}

function loop(now) {
  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;
  if (!paused) {
    step(dt);
    render();
  } else {
    updateUI();
  }
  requestAnimationFrame(loop);
}

loadConfigFromURL();
syncControls();
resetSim();
requestAnimationFrame(loop);
