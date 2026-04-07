let mic, amp;
let audioStarted = false;

// -------- Canvas & layout --------
let margin = 48;
let cellW = 22;
let lineH = 30;
let cols, rows, capacity;
let baselineOffset = 0;

// -------- Typing source --------
let cnLines = [];
let enLines = [];
let krLines = [];
let textLines = [];

let fullText = "";
let totalChars = 0;
let sentencePool = [];

// -------- Typing state --------
let typeIndex = 0;
let sequentialDone = false;
let typingBuffer = "";
let bufferIndex = 0;

let minAmpToType = 0.0;
let loudAmp = 0.18;
let maxCharsPerFrame = 6;
let typeAccumulator = 0;

// -------- Glyph storage --------
let glyphs = [];
let maxKeepMultiplier = 3;

// -------- Pulse --------
let pulses = [];
let onsetPrev = 0;
let onsetThresh = 0.012;
let pulseAmpGate = 0.02;
let pulseCooldown = 0;
let pulseCooldownFrames = 10;

let lastSentence = "";

// preload text files
function preload() {
  cnLines = loadStrings("journal_cn.txt");
  enLines = loadStrings("journal_en.txt");
  krLines = loadStrings("journal_kr.txt");
}

class Glyph {
  constructor(c, x, y, a) {
    this.ch = c;
    this.pos = createVector(x, y);
    this.vel = createVector(0, 0);
    this.alpha = a;
  }
}

class Pulse {
  constructor(x, y, r, s) {
    this.p = createVector(x, y);
    this.radius = r;
    this.strength = s;
    this.life = 1;
  }

  update() {
    this.life *= 0.94;
  }

  dead() {
    return this.life < 0.06;
  }
}

function setup() {
  let canvas = createCanvas(windowWidth, windowHeight);
  canvas.parent("sketch-holder");

  textFont("Inter");
  textAlign(LEFT, TOP);

  loadJournalFromData();
  buildFullText();
  buildSentencePool();
  recomputeGrid();

  background(248);
}

function draw() {
  clear();
  background(248, 248, 248);

  let a = 0;
  if (audioStarted && amp) {
    a = amp.getLevel();
  }

  // ---- Typing ----
  let ampClamped = constrain(a, 0, loudAmp);
  let baseSpeed = 0.18;
  let soundBoost = map(ampClamped, 0, loudAmp, 0, maxCharsPerFrame);
  let speed = baseSpeed + soundBoost * 0.35;
  typeAccumulator += speed * 0.35;
  let charsThisFrame = floor(typeAccumulator);
  if (charsThisFrame > 0) typeAccumulator -= charsThisFrame;
  charsThisFrame = min(charsThisFrame, max(1, floor(maxCharsPerFrame)));

  for (let n = 0; n < charsThisFrame; n++) {
    let next = nextCharToType();
    if (next === null) break;

    let c = next;
    if (c === "\n") continue;

    let placed = glyphs.length;
    let slot = placed % capacity;
    let col = slot % cols;
    let row = floor(slot / cols);

    let x = margin + col * cellW;
    let y = margin + row * lineH + baselineOffset - textAscent();

    let alphaVal = map(ampClamped, 0, loudAmp, 60, 240);

    glyphs.push(new Glyph(c, x, y, alphaVal));

    let maxGlyphs = getMaxGlyphs();
    if (glyphs.length > maxGlyphs) {
      glyphs.splice(0, glyphs.length - maxGlyphs);
    }
  }

  // ---- Pulse trigger ----
  let onset = max(0, a - onsetPrev);
  onsetPrev = lerp(onsetPrev, a, 0.25);

  if (pulseCooldown > 0) pulseCooldown--;

  let onsetHit = onset > onsetThresh;
  let ampHit = a > pulseAmpGate;

  if ((onsetHit || ampHit) && pulseCooldown === 0 && glyphs.length > 0) {
    let px = random(margin, width - margin);
    let py = random(margin, height - margin);

    let a2 = constrain(a, 0, 0.25);
    let rad = map(a2, 0, 0.25, 90, 230);
    let str = map(a2, 0, 0.25, 7, 24);

    pulses.push(new Pulse(px, py, rad, str));
    pulseCooldown = pulseCooldownFrames;
  }

  // ---- Pulse affects glyphs ----
  for (let p of pulses) {
    for (let g of glyphs) {
      let dx = g.pos.x - p.p.x;
      let dy = g.pos.y - p.p.y;
      let d = sqrt(dx * dx + dy * dy);

      if (d < p.radius) {
        let force = (1.0 - d / p.radius) * p.strength * p.life;
        if (d < 1) {
          dx = random(-1, 1);
          dy = random(-1, 1);
          d = 1;
        }
        g.vel.x += (dx / d) * force;
        g.vel.y += (dy / d) * force;
      }
    }
    p.update();
  }

  for (let i = pulses.length - 1; i >= 0; i--) {
    if (pulses[i].dead()) pulses.splice(i, 1);
  }

  // ---- Update glyph positions ----
  for (let g of glyphs) {
    g.pos.add(g.vel);
    g.vel.mult(0.94);
  }

  // ---- Draw glyphs ----
  textFont("Inter");
  textAlign(LEFT, TOP);
  textSize(13);

  for (let g of glyphs) {
    fill(30, g.alpha);
    text(g.ch, g.pos.x, g.pos.y);
  }
}

function loadJournalFromData() {
  let n = max(cnLines.length, max(enLines.length, krLines.length));
  textLines = new Array(n);

  for (let i = 0; i < n; i++) {
    let cn = i < cnLines.length ? cnLines[i] : "";
    let en = i < enLines.length ? enLines[i] : "";
    let kr = i < krLines.length ? krLines[i] : "";

    cn = cn ? cn.trim() : "";
    en = en ? en.trim() : "";
    kr = kr ? kr.trim() : "";

    if (cn.length === 0 && en.length === 0 && kr.length === 0) {
      textLines[i] = "";
    } else {
      textLines[i] = cn + " / " + en + " / " + kr;
    }
  }
}

function buildFullText() {
  fullText = textLines.join("\n");
  totalChars = fullText.length;
}

function recomputeGrid() {
  cols = max(1, floor((width - margin * 2) / cellW));
  rows = max(1, floor((height - margin * 2) / lineH));
  capacity = cols * rows;

  baselineOffset =
    (lineH - textAscent() - textDescent()) * 0.5 + textAscent();

  if (capacity <= 0) capacity = 1;
}

function buildSentencePool() {
  sentencePool = [];
  let cur = "";
  let enders = ".?!。？！";

  for (let line of textLines) {
    if (!line) continue;
    let s = line.trim();
    if (s.length === 0) continue;

    for (let i = 0; i < s.length; i++) {
      let c = s.charAt(i);
      cur += c;

      if (enders.includes(c)) {
        let seg = cur.trim();
        if (seg.length > 0) sentencePool.push(seg);
        cur = "";
      }
    }

    let tail = cur.trim();
    if (tail.length > 0) {
      sentencePool.push(tail);
      cur = "";
    }
  }
}

function chooseRandomSentence() {
  if (sentencePool.length === 0) return;

  let weights = [];
  let totalW = 0;

  for (let i = 0; i < sentencePool.length; i++) {
    let s = sentencePool[i];
    let len = s.length;
    let w = 1.0 / (1 + len * 0.2);

    if (s === lastSentence) w *= 0.2;

    weights[i] = w;
    totalW += w;
  }

  let r = random(totalW);
  let chosen = 0;

  for (let i = 0; i < weights.length; i++) {
    r -= weights[i];
    if (r <= 0) {
      chosen = i;
      break;
    }
  }

  let s = sentencePool[chosen];
  typingBuffer = " " + s;
  bufferIndex = 0;
  lastSentence = s;
}

function nextCharToType() {
  if (!sequentialDone) {
    if (typeIndex < totalChars) {
      let c = fullText.charAt(typeIndex++);
      if (typeIndex >= totalChars) sequentialDone = true;
      return c;
    } else {
      sequentialDone = true;
    }
  }

  if (!typingBuffer || bufferIndex >= typingBuffer.length) {
    chooseRandomSentence();
    if (!typingBuffer || typingBuffer.length === 0) return null;
  }

  return typingBuffer.charAt(bufferIndex++);
}

function getMaxGlyphs() {
  return max(capacity, capacity * maxKeepMultiplier);
}

async function startAudio() {
  try {
    await userStartAudio();

    // force resume audio context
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

window.addEventListener("DOMContentLoaded", () => {
  const btn = document.getElementById("startAudioBtn");
  if (btn) {
    btn.addEventListener("click", startAudio);
  }
});

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  recomputeGrid();
}

function keyPressed() {
  if (keyCode === LEFT_ARROW) cellW = max(12, cellW - 1);
  if (keyCode === RIGHT_ARROW) cellW = min(60, cellW + 1);
  if (keyCode === UP_ARROW) lineH = min(72, lineH + 1);
  if (keyCode === DOWN_ARROW) lineH = max(22, lineH - 1);

  recomputeGrid();
}