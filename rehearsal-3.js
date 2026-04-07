let mic, amp;
let audioStarted = false;

// ---- layout ----
let margin = 48;
let cellW = 22;
let lineH = 30;
let cols, rows, capacity;

// fixed fade start
let fadeStartCountFixed = 600;
let fadeStartCount = 600;

// ---- texts ----
let fullText0 = "";
let fullText1 = "";
let fullText2 = "";
let totalChars = 0;

let lang0Lines = [];
let lang1Lines = [];
let lang2Lines = [];

let drawableIndices = [];
let drawableCount = 0;

let seen = [];
let seenDrawableCount = 0;
let allSeenOnce = false;

// ---- phase ----
const APPEARING = 0;
const FADING = 1;
let phase = APPEARING;

// typing
let typeIndex = 0;
let minAmpToType = 0.008;
let loudAmp = 0.10;
let maxCharsPerFrame = 4;
let typeAccumulator = 0;
let pauseTyping = false;

// ---- slot system ----
let slots = [];
let glyphs = [];
let glyphAtSlot = [];
let slotOfGlyph = [];
let emptySlots = [];

// ---- timing ----
let lastFrameTime = 0;
let dt = 0;

// ---- audio smooth / motion ----
let ampSmooth = 0;
let prevAmpSmooth = 0;
let motionFactor = 0;

// ---- onset / beat ----
let onset = 0;
let onsetEnergy = 0;
let onsetDecay = 0.72;
let onsetGain = 3.5;
let beatThreshold = 0.035;

let beatPulse = 0;
let beatPulseDecay = 0.82;

let translateIntensity = 0;
let translateIntensityDecay = 0.90;

let alphaBoostOnBeat = 190;
let minAlphaRatio = 0.35;

// ---- font / size ----
let baseFontSize = 11;
let maxSizeScale = 1.6;

// ---- cooldown ----
let langCooldown = 0;

// ---------- preload ----------
function preload() {
  lang0Lines = loadStrings("lang0.txt");
  lang1Lines = loadStrings("lang1.txt");
  lang2Lines = loadStrings("lang2.txt");
}

// ---------- classes ----------
class Slot {
  constructor(x, y) {
    this.x = x;
    this.y = y;
  }
}

class Glyph {
  constructor(idx, c0, c1, c2, x, y, initialSize) {
    this.charIndex = idx;
    this.variant = [c0, c1, c2];
    this.lang = 0;

    this.langFrom = 0;
    this.langTo = 0;
    this.langMix = 1;
    this.langDur = 0.12;

    this.pos = createVector(x, y);
    this.prevTarget = createVector(x, y);
    this.baseTarget = createVector(x, y);
    this.freeOffset = createVector(0, 0);
    this.freeOffsetTarget = createVector(0, 0);

    this.t = 1;
    this.dur = 1.1;

    this.size = initialSize;
    this.sizeTarget = initialSize;

    this.fadingOut = false;
    this.fade = 1.0;
    this.fadeDur = 0.55;
  }

  currentChar() {
    return this.variant[this.lang];
  }

  beginLanguageSwitch(toLang, durSec) {
    if (toLang === this.lang) return;
    this.langFrom = this.lang;
    this.langTo = toLang;
    this.langMix = 0;
    this.langDur = max(0.05, durSec);
  }

  beginFadeOut(durSec) {
    this.fadingOut = true;
    this.fadeDur = max(0.06, durSec);
  }

  update(dt, motionFactor) {
    this.size = lerp(this.size, this.sizeTarget, 0.15);

    this.t = min(1, this.t + dt / this.dur);
    let e = easeInOutCubic(this.t);
    let base = p5.Vector.lerp(this.prevTarget, this.baseTarget, e);

    let driftAmt = lerp(0.2, 10.0, motionFactor);
    this.freeOffsetTarget.x =
      (noise(this.charIndex * 0.13, millis() * 0.00035) - 0.5) * 2.0 * driftAmt;
    this.freeOffsetTarget.y =
      (noise(this.charIndex * 0.17 + 99, millis() * 0.00035) - 0.5) * 2.0 * driftAmt;

    this.freeOffset.lerp(this.freeOffsetTarget, 0.06);
    this.pos.set(base.x + this.freeOffset.x, base.y + this.freeOffset.y);

    if (this.langMix < 1) {
      this.langMix = min(1, this.langMix + dt / this.langDur);
      if (this.langMix >= 1) {
        this.lang = this.langTo;
        this.langMix = 1;
      }
    }

    if (this.fadingOut) {
      this.fade = max(0, this.fade - dt / this.fadeDur);
      if (this.fade <= 0) return true;
    }
    return false;
  }
}

// ---------- setup ----------
function setup() {
  let canvas = createCanvas(windowWidth, windowHeight);
  canvas.parent("sketch-holder");

  textFont("Inter");
  textAlign(LEFT, TOP);

  buildTexts();
  rebuildDrawableIndices();

  seen = new Array(totalChars).fill(false);
  seenDrawableCount = 0;
  allSeenOnce = false;

  rebuildGrid();
  resetSlotsKeepTextPointer();

  lastFrameTime = millis() / 1000.0;
  background(0);
}

// ---------- draw ----------
function draw() {
  let now = millis() / 1000.0;
  dt = now - lastFrameTime;
  lastFrameTime = now;

  background(0);

  // --- audio analyze ---
  let a = 0;
  if (audioStarted && amp) {
    a = constrain(amp.getLevel(), 0, loudAmp);
  }

  ampSmooth = lerp(ampSmooth, a, 0.3);
  motionFactor = map(constrain(ampSmooth, 0, loudAmp), 0, loudAmp, 0.02, 1.0);

  // onset energy
  onset = max(0, ampSmooth - prevAmpSmooth) * onsetGain;
  prevAmpSmooth = ampSmooth;
  onsetEnergy = max(onsetEnergy * onsetDecay, onset);

  translateIntensity = max(
    translateIntensity * translateIntensityDecay,
    constrain(onsetEnergy, 0, 1)
  );

  beatPulse *= beatPulseDecay;
  if (langCooldown > 0) langCooldown--;

  let beat = onsetEnergy > beatThreshold && langCooldown === 0;
  let beatStrength = constrain(
    map(onsetEnergy, beatThreshold, beatThreshold * 4.0, 0, 1),
    0,
    1
  );

  if (beat) {
    beatPulse = 1;
    languageSwitchBurst(beatStrength);
    langCooldown = floor(lerp(12, 4, beatStrength));
  }

  // ---- phase logic ----
  if (phase === APPEARING) {
    doAppearing(a, beat, beatStrength);

    if (glyphs.length >= fadeStartCount) {
      phase = FADING;
    }
  } else if (phase === FADING) {
    doFading(beat, beatStrength);

    if (glyphs.length === 0) {
      resetSlotsKeepTextPointer();
      phase = APPEARING;
    }
  }

  // ---- update & draw glyphs ----
  let ampNorm = constrain(ampSmooth, 0, loudAmp);
  let sizeScale = map(ampNorm, 0, loudAmp, 1.0, maxSizeScale);
  let targetSize = baseFontSize * sizeScale;

  let minAlpha = 255.0 * minAlphaRatio;
  let baseAlpha = map(ampNorm, 0, loudAmp, minAlpha, 230);

  textFont("Inter");
  textAlign(LEFT, TOP);

  for (let gi = glyphs.length - 1; gi >= 0; gi--) {
    let g = glyphs[gi];
    g.sizeTarget = targetSize;

    let remove = g.update(dt, motionFactor);
    if (remove) {
      removeGlyph(gi);
      continue;
    }

    textSize(g.size);

    let grain = (noise(gi * 0.07, now * 1.8) - 0.5) * 2.0;
    let quiet01 = 1.0 - constrain(ampNorm / loudAmp, 0, 1);
    let breath = (noise(gi * 0.11 + 1000, now * 0.35) - 0.5) * 2.0;
    let ghost = breath * lerp(6, 22, quiet01);

    let alpha =
      baseAlpha +
      ghost +
      beatPulse * alphaBoostOnBeat +
      grain * (40 + 120 * translateIntensity);

    alpha = constrain(alpha, 0, 255);
    if (!g.fadingOut) {
      alpha = max(alpha, minAlpha);
    }
    alpha *= g.fade;

    if (g.langMix < 1) {
      let mix = g.langMix;
      let wobble = 1.0 - abs(mix * 2.0 - 1.0);
      let off = wobble * (3 + 14 * translateIntensity);

      fill(255, alpha * (1.0 - mix));
      text(g.variant[g.langFrom], g.pos.x - off, g.pos.y);

      fill(255, alpha * mix);
      text(g.variant[g.langTo], g.pos.x + off, g.pos.y);
    } else {
      fill(255, alpha);
      text(g.currentChar(), g.pos.x, g.pos.y);
    }
  }
}

// ================== text build ==================
function buildTexts() {
  if (!lang0Lines || lang0Lines.length === 0) {
    lang0Lines = ["Please put lang0.txt in the folder."];
  }
  if (!lang1Lines || lang1Lines.length === 0) {
    lang1Lines = lang0Lines;
  }
  if (!lang2Lines || lang2Lines.length === 0) {
    lang2Lines = lang0Lines;
  }

  fullText0 = lang0Lines.join("\n");
  fullText1 = lang1Lines.join("\n");
  fullText2 = lang2Lines.join("\n");

  let L = fullText0.length;

  if (fullText1.length < L) {
    fullText1 += fullText0.substring(fullText1.length);
  }
  if (fullText2.length < L) {
    fullText2 += fullText0.substring(fullText2.length);
  }

  totalChars = fullText0.length;
}

function rebuildDrawableIndices() {
  drawableIndices = [];
  for (let i = 0; i < totalChars; i++) {
    let c = fullText0.charAt(i);
    if (c !== "\n" && c !== "\r") {
      drawableIndices.push(i);
    }
  }
  drawableCount = drawableIndices.length;
}

// ================== appearing ==================
function doAppearing(a, beat, beatStrength) {
  if (pauseTyping) return;
  if (emptySlots.length === 0) {
    phase = FADING;
    return;
  }

  let speed =
    a <= minAmpToType
      ? 0
      : map(a, minAmpToType, loudAmp, 0.15, maxCharsPerFrame * 0.5);

  if (beat) speed *= 1.0 + 0.8 * beatStrength;

  typeAccumulator += speed * 0.35;
  let charsThisFrame = floor(typeAccumulator);
  if (charsThisFrame > 0) typeAccumulator -= charsThisFrame;
  charsThisFrame = min(charsThisFrame, floor(max(1, maxCharsPerFrame)));

  for (let n = 0; n < charsThisFrame; n++) {
    if (emptySlots.length === 0) break;

    let idx;
    if (!allSeenOnce) {
      idx = nextUnseenDrawableIndexScan();
      if (idx < 0) {
        allSeenOnce = true;
        idx = randomDrawableIndex();
      }
    } else {
      idx = randomDrawableIndex();
    }

    if (idx < 0) return;

    markSeenIfDrawable(idx);

    let c0 = fullText0.charAt(idx);
    let c1 = idx < fullText1.length ? fullText1.charAt(idx) : c0;
    let c2 = idx < fullText2.length ? fullText2.charAt(idx) : c0;

    let pick = floor(random(emptySlots.length));
    let slotIndex = emptySlots[pick];
    emptySlots.splice(pick, 1);

    let s = slots[slotIndex];
    let g = new Glyph(idx, c0, c1, c2, s.x, s.y, baseFontSize);
    glyphs.push(g);

    ensureSlotOfGlyphSize(glyphs.length);
    glyphAtSlot[slotIndex] = glyphs.length - 1;
    slotOfGlyph[glyphs.length - 1] = slotIndex;

    if (glyphs.length >= fadeStartCount) break;
  }
}

function nextUnseenDrawableIndexScan() {
  if (drawableCount <= 0) return -1;

  let steps = 0;
  while (steps < totalChars) {
    if (typeIndex >= totalChars) typeIndex = 0;

    let idx = typeIndex;
    typeIndex++;

    if (isDrawable(idx) && !seen[idx]) {
      return idx;
    }
    steps++;
  }

  return -1;
}

function isDrawable(idx) {
  let c = fullText0.charAt(idx);
  return c !== "\n" && c !== "\r";
}

function markSeenIfDrawable(idx) {
  if (!isDrawable(idx)) return;
  if (!seen[idx]) {
    seen[idx] = true;
    seenDrawableCount++;
    if (seenDrawableCount >= drawableCount) {
      allSeenOnce = true;
    }
  }
}

function randomDrawableIndex() {
  if (drawableCount <= 0) return -1;
  let k = floor(random(drawableCount));
  return drawableIndices[k];
}

// ================== fading ==================
function doFading(beat, beatStrength) {
  if (glyphs.length === 0) return;

  let startCount = beat ? max(1, floor(lerp(1, 3, beatStrength))) : 1;

  for (let i = 0; i < startCount; i++) {
    let gi = pickRandomNonFadingGlyphIndex();
    if (gi < 0) break;

    let g = glyphs[gi];
    let durSec = lerp(0.95, 0.18, max(beatStrength, translateIntensity));
    g.beginFadeOut(durSec);
  }
}

function pickRandomNonFadingGlyphIndex() {
  if (glyphs.length === 0) return -1;

  for (let k = 0; k < 20; k++) {
    let gi = floor(random(glyphs.length));
    if (!glyphs[gi].fadingOut) return gi;
  }

  for (let gi = 0; gi < glyphs.length; gi++) {
    if (!glyphs[gi].fadingOut) return gi;
  }
  return -1;
}

// ================== reset / remove / grid ==================
function resetSlotsKeepTextPointer() {
  glyphs = [];
  glyphAtSlot = [];
  slotOfGlyph = [];
  emptySlots = [];

  typeAccumulator = 0;

  for (let i = 0; i < capacity; i++) {
    glyphAtSlot.push(-1);
    emptySlots.push(i);
  }

  shuffleArray(emptySlots);
}

function hardResetAll() {
  typeIndex = 0;
  typeAccumulator = 0;

  seen.fill(false);
  seenDrawableCount = 0;
  allSeenOnce = false;

  resetSlotsKeepTextPointer();
  phase = APPEARING;
}

function removeGlyph(gi) {
  let slotIndex = slotOfGlyph[gi];
  if (slotIndex >= 0) {
    glyphAtSlot[slotIndex] = -1;
    emptySlots.push(slotIndex);
  }

  glyphs.splice(gi, 1);
  slotOfGlyph.splice(gi, 1);

  for (let s = 0; s < glyphAtSlot.length; s++) {
    let gIndex = glyphAtSlot[s];
    if (gIndex > gi) glyphAtSlot[s] = gIndex - 1;
  }
}

function rebuildGrid() {
  cols = max(1, floor((width - margin * 2) / cellW));
  rows = max(1, floor((height - margin * 2) / lineH));
  capacity = cols * rows;

  fadeStartCount = min(fadeStartCountFixed, capacity);

  slots = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let x = margin + c * cellW;
      let y = margin + r * lineH;
      slots.push(new Slot(x, y));
    }
  }
}

function ensureSlotOfGlyphSize(n) {
  while (slotOfGlyph.length < n) {
    slotOfGlyph.push(-1);
  }
}

// ================== language switching ==================
function languageSwitchBurst(strength) {
  if (glyphs.length === 0) return;

  let portion = lerp(0.08, 0.45, strength);
  let count = max(1, floor(glyphs.length * portion));
  let durSec = lerp(0.22, 0.06, strength);

  for (let i = 0; i < count; i++) {
    let gi = floor(random(glyphs.length));
    let g = glyphs[gi];

    let toLang = (g.lang + 1) % 3;
    if (strength > 0.70 && random(1) < 0.25) {
      toLang = (g.lang + 2) % 3;
    }
    g.beginLanguageSwitch(toLang, durSec);
  }
}

// ================== helpers ==================
function easeInOutCubic(x) {
  return x < 0.5
    ? 4 * x * x * x
    : 1 - Math.pow(-2 * x + 2, 3) / 2.0;
}

function shuffleArray(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    let j = floor(random(i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

// ================== audio ==================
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

// ================== ui / input ==================
window.addEventListener("DOMContentLoaded", () => {
  const btn = document.getElementById("startAudioBtn");
  if (btn) {
    btn.addEventListener("click", startAudio);
  }
});

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  rebuildGrid();
  resetSlotsKeepTextPointer();
  phase = APPEARING;
}

function keyPressed() {
  if (key === "p" || key === "P") pauseTyping = !pauseTyping;

  if (key === "r" || key === "R") {
    rebuildGrid();
    hardResetAll();
  }

  if (key === "s" || key === "S") {
    phase = FADING;
  }

  if (key === "a" || key === "A") {
    resetSlotsKeepTextPointer();
    phase = APPEARING;
  }

  if (key === "1") setAllLanguage(0);
  if (key === "2") setAllLanguage(1);
  if (key === "3") setAllLanguage(2);

  if (keyCode === LEFT_ARROW) {
    cellW = max(12, cellW - 1);
    rebuildGrid();
    resetSlotsKeepTextPointer();
    phase = APPEARING;
  }
  if (keyCode === RIGHT_ARROW) {
    cellW = min(60, cellW + 1);
    rebuildGrid();
    resetSlotsKeepTextPointer();
    phase = APPEARING;
  }
  if (keyCode === UP_ARROW) {
    lineH = max(14, lineH - 1);
    rebuildGrid();
    resetSlotsKeepTextPointer();
    phase = APPEARING;
  }
  if (keyCode === DOWN_ARROW) {
    lineH = min(80, lineH + 1);
    rebuildGrid();
    resetSlotsKeepTextPointer();
    phase = APPEARING;
  }
}

function setAllLanguage(lang) {
  let dur = 0.10;
  for (let g of glyphs) {
    g.beginLanguageSwitch(lang, dur);
  }
}