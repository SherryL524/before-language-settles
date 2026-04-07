let mic, amp, fft;
let audioStarted = false;

// ===== Canvas / Grid =====
let margin = 48;
let cellW = 22;
let lineH = 32;
let cols, rows, capacity;
let writeSlot = 0;

// ===== Font / size =====
let minFS = 5;
let maxFS = 18;
let baseFS = 8;

// ===== Audio =====
let ampSmooth = 0;
let ampGain = 2.2;
let ampSmoothFactor = 0.15;

let fftSize = 1024;
let spec = [];
let lastSpec = [];
let fluxSmooth = 0;
let fluxDecay = 0.08;
let fluxScale = 1.2;

// ===== Spectral Bandwidth =====
let spectralBandwidth = 0;
let bwSmooth = 0;
let bwLerp = 0.18;

let bwLowHz = 200;
let bwHighHz = 2000;
let contrastBoost = 2.2;

let alphaMin = 2;
let alphaMax = 100;

// ===== Lifetime / cleanup =====
let maxGlyphs = 2500;
let minLife = 6;
let maxLife = 14;
let fadeTail = 3;

// ===== Flow field =====
let flowScale = 0.0018;
let flowTime = 0.12;
let flowStrength = 22;
let flowAmpBoost = 260;
let velDamping = 0.90;
let sizeDamping = 0.92;
let maxSpeed = 18;
let spawnAccumulator = 0;

// ===== Pulses =====
let pulses = [];
let pulseMinInterval = 0.12;
let lastPulse = -999;
let pulseFluxGate = 0.45;
let pulseAmpGate = 0.18;
let maxPulses = 6;

// ===== Text =====
let journal = [
  "Five minutes before sunset ends, I race to the rooftop, rosy-orange clouds fall onto my shoulders.",
  "離日落結束還有五分鐘，我奔向天台，粉橙色的雲落在我的肩膀上。",
  "해가 저물기까지 아직 다섯 분, 나는 옥상으로 달려간다, 분홍빛 주황 구름이 어깨 위에 내려앉았다."
];

let masterText = "";
let nextChar = 0;
let firstPass = true;
let charPool = [];

let glyphs = [];

// ---------- Classes ----------
class Pulse {
  constructor(c, r, thick, strength, decay, grow, warpAmp, nscale, seed) {
    this.c = c.copy();
    this.r = r;
    this.thick = thick;
    this.strength = strength;
    this.decay = decay;
    this.grow = grow;
    this.warpAmp = warpAmp;
    this.nscale = nscale;
    this.seed = seed;
  }

  update(dt) {
    this.r += this.grow * dt;
    this.strength *= Math.pow(1.0 - this.decay, dt * 60.0);
  }

  dead() {
    return this.strength < 0.18;
  }
}

class Glyph {
  constructor(c, x, y, fs0) {
    this.c = c;
    this.pos = createVector(x, y);
    this.vel = createVector(0, 0);
    this.fs = fs0;
    this.fsVel = 0;
    this.age = 0;
    this.life = random(minLife, maxLife);
  }

  applyForces(dt) {
    let t = millis() * 0.001 * flowTime;

    let nx = noise(this.pos.x * flowScale, this.pos.y * flowScale, t + 31.7);
    let ny = noise(this.pos.y * flowScale, this.pos.x * flowScale, t + 77.9);

    let fx = nx * 2 - 1;
    let fy = ny * 2 - 1;

    let ampBoost = flowStrength * (0.15 + flowAmpBoost * 0.001 * ampSmooth);

    this.vel.x += fx * ampBoost * dt;
    this.vel.y += fy * ampBoost * dt;

    for (let p of pulses) {
      let d = p5.Vector.sub(this.pos, p.c);
      let baseDist = max(1e-3, d.mag());

      let kx = (this.pos.x + p.seed) * p.nscale;
      let ky = (this.pos.y - p.seed) * p.nscale;
      let warp =
        (noise(kx, ky, millis() * 0.001 * 0.35 + p.seed) * 2 - 1) * p.warpAmp;

      let warpedDist = baseDist + warp;
      let bandDist = abs(warpedDist - p.r);
      let sigma = p.thick * 0.5;
      let influence = Math.exp(-(bandDist * bandDist) / (2 * sigma * sigma));

      d.normalize();
      let push = p.strength * influence;

      this.vel.x += d.x * push;
      this.vel.y += d.y * push;

      this.fsVel += 0.10 * push * 0.5;
    }

    this.vel.limit(maxSpeed);
    this.vel.mult(velDamping);
  }

  integrate(dt) {
    this.pos.add(this.vel);
    this.fs += this.fsVel;
    this.fsVel *= sizeDamping;
    this.fs = constrain(this.fs, minFS, maxFS);
  }

  drawSelf() {
    let bw = constrain(spectralBandwidth, bwLowHz, bwHighHz);

    let t = (bw - bwLowHz) / max(1e-6, bwHighHz - bwLowHz);
    t = constrain(t, 0, 1);

    // smoothstep
    t = t * t * (3 - 2 * t);

    // stronger contrast
    t = Math.pow(t, 1.0 / contrastBoost);

    let alphaBW = lerp(alphaMin, alphaMax, t);

    let remaining = this.life - this.age;
    let lifeMul = 1.0;
    if (remaining <= fadeTail) {
      lifeMul = constrain(remaining / fadeTail, 0, 1);
    }

    let a = alphaBW * lifeMul;
    if (a < 0.35) return;

    textSize(this.fs);
    fill(0, a);
    text(this.c, this.pos.x, this.pos.y);
  }
}

// ---------- Setup ----------
function setup() {
  let canvas = createCanvas(windowWidth, windowHeight);
  canvas.parent("sketch-holder");

  background(255);

  textAlign(LEFT, BASELINE);
  textFont("Inter");

  cols = max(1, floor((width - 2 * margin) / cellW));
  rows = max(1, floor((height - 2 * margin) / lineH));
  capacity = cols * rows;

  let pieces = [];
  for (let s of journal) {
    pieces.push(s);
  }
  masterText = pieces.join("   ");

  for (let s of journal) {
    for (let i = 0; i < s.length; i++) {
      let ch = s.charAt(i);
      if (!/\s/.test(ch)) {
        charPool.push(ch);
      }
    }
  }

  spec = new Array(fftSize / 2).fill(0);
  lastSpec = new Array(fftSize / 2).fill(0);
}

// ---------- Draw ----------
function draw() {
  background(255);

  let dt = frameRate() > 0 ? 1.0 / frameRate() : 1.0 / 60.0;

  let aRaw = 0;
  if (audioStarted && amp) {
    aRaw = amp.getLevel() * ampGain;
  }
  ampSmooth = lerp(ampSmooth, aRaw, ampSmoothFactor);

  if (audioStarted && fft) {
    spec = fft.analyze();
  } else {
    spec = new Array(fftSize / 2).fill(0);
  }

  // -------- spectral flux --------
  let curFlux = 0;
  for (let i = 0; i < spec.length; i++) {
    let diff = spec[i] - lastSpec[i];
    if (diff > 0) curFlux += diff;
    lastSpec[i] = spec[i];
  }

  curFlux *= fluxScale * 0.01;
  fluxSmooth = max(fluxSmooth * (1.0 - fluxDecay), curFlux);

  // -------- spectral bandwidth --------
  let sr = getAudioContext().sampleRate || 44100;
  let nyquist = sr * 0.5;
  let binHz = nyquist / spec.length;

  let wSum = 0;
  let fSum = 0;
  let eps = 1e-12;

  for (let i = 0; i < spec.length; i++) {
    let w = max(spec[i], 0);
    let f = i * binHz;
    wSum += w;
    fSum += f * w;
  }

  if (wSum < eps) {
    bwSmooth = lerp(bwSmooth, bwLowHz, 0.02);
  } else {
    let centroid = fSum / wSum;

    let varSum = 0;
    for (let i = 0; i < spec.length; i++) {
      let w = max(spec[i], 0);
      let f = i * binHz;
      let df = f - centroid;
      varSum += df * df * w;
    }

    let bandwidth = Math.sqrt(varSum / wSum);
    bwSmooth = lerp(bwSmooth, bandwidth, bwLerp);
  }

  spectralBandwidth = bwSmooth;

  // -------- trigger pulses --------
  let now = millis() / 1000.0;
  let gate = fluxSmooth > pulseFluxGate || ampSmooth > pulseAmpGate;

  if (gate && now - lastPulse > pulseMinInterval) {
    spawnPulse();
    lastPulse = now;
  }

  // update pulses
  for (let i = pulses.length - 1; i >= 0; i--) {
    pulses[i].update(dt);
    if (pulses[i].dead()) {
      pulses.splice(i, 1);
    }
  }

  // -------- spawn glyphs --------
  let spawnRate = 10 + ampSmooth * 140;
  spawnAccumulator += spawnRate * dt;

  while (spawnAccumulator >= 1.0) {
    spawnOneGlyph();
    spawnAccumulator -= 1.0;
  }

  // -------- update / draw glyphs --------
  for (let i = glyphs.length - 1; i >= 0; i--) {
    let g = glyphs[i];

    g.age += dt;
    if (g.age >= g.life) {
      glyphs.splice(i, 1);
      continue;
    }

    g.applyForces(dt);
    g.integrate(dt);
    g.drawSelf();
  }
}

// ---------- Spawning ----------
function spawnPulse() {
  if (pulses.length >= maxPulses) {
    pulses.shift();
  }

  let c = createVector(
    random(width * 0.25, width * 0.75),
    random(height * 0.25, height * 0.75)
  );

  let r = 0;
  let thick = random(18, 45);
  let strength = random(0.8, 1.6) + ampSmooth * 2.0;
  let decay = random(0.10, 0.22);
  let grow = random(260, 520);
  let warpAmp = random(18, 60);
  let nscale = random(0.006, 0.015);
  let seed = random(1000);

  pulses.push(
    new Pulse(c, r, thick, strength, decay, grow, warpAmp, nscale, seed)
  );
}

function spawnOneGlyph() {
  let x = margin + (writeSlot % cols) * cellW + random(-2, 2);
  let y = margin + floor(writeSlot / cols) * lineH + random(-2, 2);
  writeSlot = (writeSlot + 1) % capacity;

  let ch;

  if (firstPass) {
    if (nextChar >= masterText.length) {
      firstPass = false;
      nextChar = 0;
    } else {
      ch = masterText.charAt(nextChar++);
      if (/\s/.test(ch)) return;

      let fs0 = random(minFS, maxFS);
      glyphs.push(new Glyph(ch, x, y, fs0));
      clampGlyphCount();
      return;
    }
  }

  ch = random(charPool);
  let fs0 = random(minFS, maxFS);
  glyphs.push(new Glyph(ch, x, y, fs0));
  clampGlyphCount();
}

function clampGlyphCount() {
  if (glyphs.length > maxGlyphs) {
    let kill = max(glyphs.length - maxGlyphs, 80);
    glyphs.splice(0, kill);
  }
}

// ---------- Audio ----------
async function startAudio() {
  try {
    await userStartAudio();

    const ctx = getAudioContext();
    if (ctx.state !== "running") {
      await ctx.resume();
    }

    mic = new p5.AudioIn();

    await new Promise((resolve, reject) => {
      mic.start(
        () => {
          console.log("Mic started successfully");
          resolve();
        },
        (err) => {
          console.error("Mic start failed:", err);
          reject(err);
        }
      );
    });

    amp = new p5.Amplitude();
    amp.setInput(mic);
    amp.smooth(0.85);

    fft = new p5.FFT(0.8, fftSize);
    fft.setInput(mic);

    audioStarted = true;

    const overlay = document.getElementById("startOverlay");
if (overlay) {
  overlay.style.transition = "opacity 0.6s ease";
  overlay.style.opacity = "0";

  setTimeout(() => {
    overlay.style.display = "none";
  }, 600);
}

    console.log("Audio context state:", ctx.state);
    console.log("Mic enabled:", mic.enabled);
  } catch (err) {
    console.error("startAudio error:", err);
    const btn = document.getElementById("startAudioBtn");
    if (btn) btn.textContent = "Audio Failed";
  }
}

// ---------- Resize / UI ----------
window.addEventListener("DOMContentLoaded", () => {
  const btn = document.getElementById("startAudioBtn");
  if (btn) {
    btn.addEventListener("click", startAudio);
  }
});

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  cols = max(1, floor((width - 2 * margin) / cellW));
  rows = max(1, floor((height - 2 * margin) / lineH));
  capacity = cols * rows;
}