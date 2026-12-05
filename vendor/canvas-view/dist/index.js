// src/view/view.ts
import { codeFolding, foldable, foldedRanges, foldEffect, foldState, getIndentUnit, Language as Language2, ParseContext, syntaxTree, unfoldEffect } from "@codemirror/language";
import { TreeFragment as TreeFragment2 } from "@lezer/common";
import {
  CharCategory as CharCategory2,
  EditorSelection as EditorSelection6,
  EditorState as EditorState3,
  findClusterBreak as findClusterBreak3,
  StateEffect,
  Transaction
} from "@codemirror/state";
import { BidiSpan, BlockType, Direction, EditorView as EditorView7, gutterLineClass, lineNumberMarkers } from "@codemirror/view";

// src/core/metrics.ts
function makeCanvas(w, h) {
  if (typeof OffscreenCanvas != "undefined")
    return new OffscreenCanvas(w, h);
  let c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}
function fontString(spec, dpr, bold = false, italic = false) {
  return `${italic ? "italic " : ""}${bold ? "bold " : ""}${spec.size * dpr}px ${spec.family}`;
}
function measureFont(spec, dpr, lineHeight) {
  let cx = makeCanvas(8, 8).getContext("2d");
  cx.font = fontString(spec, dpr);
  let sample = "abcdefghijklmnopqrstuvwxyz0123456789";
  let advanceDev = cx.measureText(sample.repeat(4)).width / (sample.length * 4);
  let m = cx.measureText("Mgjy|");
  let ascent = m.fontBoundingBoxAscent ?? m.actualBoundingBoxAscent;
  let descent = m.fontBoundingBoxDescent ?? m.actualBoundingBoxDescent;
  let cellWidthDev = Math.max(1, Math.round(advanceDev));
  let lh = Math.max(1 / dpr, lineHeight ?? Math.floor(spec.size * spec.lineHeight * 64) / 64);
  let lineHeightDev = lh * dpr;
  let baselineDev = Math.round((lineHeightDev - (ascent + descent)) / 2 + ascent);
  return {
    spec,
    dpr,
    cellWidthDev,
    lineHeightDev,
    baselineDev,
    advanceDev,
    cellWidth: cellWidthDev / dpr,
    lineHeight: lh
  };
}

// src/core/atlas.ts
function roundRectPath(cx, x, y, w, h, radii) {
  let [tl, tr, br, bl] = typeof radii == "number" ? [radii, radii, radii, radii] : radii;
  let f = Math.min(1, w / (tl + tr || 1), w / (bl + br || 1), h / (tl + bl || 1), h / (tr + br || 1));
  tl *= f;
  tr *= f;
  br *= f;
  bl *= f;
  cx.moveTo(x + tl, y);
  cx.arcTo(x + w, y, x + w, y + h, tr);
  cx.arcTo(x + w, y + h, x, y + h, br);
  cx.arcTo(x, y + h, x, y, bl);
  cx.arcTo(x, y, x + w, y, tl);
  cx.closePath();
}
var rtlText = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;
var rtlBoundsMirrored;
var EMPTY_GLYPH = { u: 0, v: 0, w: 0, h: 0, ox: 0, oy: 0, cells: 1, colored: false };
function fontVariant(bold, italic) {
  return (bold ? 1 : 0) | (italic ? 2 : 0);
}
var colorGlyph = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3|\ufe0f/u;
var LIGATURE_CHARS = new Uint8Array(128);
for (let ch of "!#$%&()*+-./:;<=>?@[\\]^_{|}~")
  LIGATURE_CHARS[ch.charCodeAt(0)] = 1;
var MAX_LIGATURE = 160;
var LIGATURE_PROBE = "=> -> != == <= >= && || // :: ++ |> <!--";
var PROBE = -1;
var shapes = new Map;

class GlyphAtlas {
  metrics;
  maskColor;
  size;
  maxSize;
  canvas;
  cx;
  ascii = [[], [], [], []];
  other = [new Map, new Map, new Map, new Map];
  cellCache = new Map;
  ligs = [new Map, new Map, new Map, new Map];
  ligFont = [];
  ligaturesWanted = 0;
  ligatureVersion = 0;
  shapes = [];
  ligCanvas = null;
  ligCx = null;
  ligatures = false;
  padY;
  slotH;
  penX = 0;
  penY = 0;
  dirty = null;
  generation = 0;
  sizeVersion = 0;
  uploadedTexels = 0;
  constructor(metrics, maxTextureSize = 4096, maskColor = "#fff") {
    this.metrics = metrics;
    this.maskColor = maskColor;
    this.maxSize = Math.min(4096, maxTextureSize);
    this.size = Math.min(1024, this.maxSize);
    this.padY = Math.ceil(metrics.lineHeightDev * 0.2);
    this.slotH = Math.ceil(metrics.lineHeightDev) + this.padY * 2;
    this.canvas = makeCanvas(this.size, this.size);
    this.cx = this.context();
  }
  context() {
    let cx = this.canvas.getContext("2d");
    cx.textBaseline = "alphabetic";
    return cx;
  }
  cellsOf(g) {
    let code = g.charCodeAt(0);
    if (g.length == 1 && code < 768)
      return 1;
    let cached = this.cellCache.get(g);
    if (cached != null)
      return cached;
    let cells = this.measureCells(g);
    this.cellCache.set(g, cells);
    return cells;
  }
  measureCells(text) {
    this.cx.font = fontString(this.metrics.spec, this.metrics.dpr);
    let ratio = this.cx.measureText(text).width / this.metrics.advanceDev;
    let whole = Math.round(ratio);
    return whole > 0 && Math.abs(ratio - whole) < 0.02 * whole ? whole : Math.max(0.25, ratio);
  }
  asciiGlyph(variant, code) {
    let table = this.ascii[variant];
    return table[code] ?? (table[code] = this.rasterize(variant, String.fromCharCode(code), 1));
  }
  glyph(variant, g) {
    if (g.length == 1) {
      let code = g.charCodeAt(0);
      if (code < 128)
        return this.asciiGlyph(variant, code);
    }
    let map = this.other[variant];
    let found = map.get(g);
    if (!found)
      map.set(g, found = this.rasterize(variant, g, this.cellsOf(g)));
    return found;
  }
  shape(key, w, h, draw, colored = false) {
    let map = this.other[0], fullKey = "\x02" + key;
    let found = map.get(fullKey);
    if (found)
      return found;
    w = Math.min(this.maxSize, Math.ceil(w));
    h = Math.ceil(h);
    while ((w > this.size || h > this.size) && this.size < this.maxSize)
      this.grow();
    if (this.penX + w > this.size) {
      this.penX = 0;
      this.penY += this.slotH;
    }
    let rowH = Math.max(this.slotH, h);
    if (this.penY + rowH > this.size) {
      if (this.size < this.maxSize)
        this.grow();
      else
        this.clear();
      return this.shape(key, w, h, draw, colored);
    }
    let x = this.penX, y = this.penY;
    this.penX += w;
    if (rowH > this.slotH) {
      this.penX = 0;
      this.penY += rowH;
    }
    let cx = this.cx;
    cx.save();
    cx.beginPath();
    cx.rect(x, y, w, h);
    cx.clip();
    cx.translate(x, y);
    cx.fillStyle = cx.strokeStyle = this.maskColor;
    try {
      draw(cx);
    } finally {
      cx.restore();
    }
    this.markDirty(x, y, x + w, y + h);
    found = { u: x, v: y, w, h, ox: 0, oy: 0, cells: 0, colored };
    map.set(fullKey, found);
    return found;
  }
  prewarm(variants, deadline) {
    for (let v of variants) {
      let table = this.ascii[v];
      for (let code = 33;code < 127; code++) {
        if (table[code])
          continue;
        if (performance.now() > deadline)
          return false;
        table[code] = this.rasterize(v, String.fromCharCode(code), 1);
      }
    }
    return true;
  }
  shapedCells(text) {
    return this.measureCells(text);
  }
  shapedGlyph(variant, text, cells) {
    let map = this.other[variant], key = "\x01" + text;
    let found = map.get(key);
    if (!found) {
      if (variant & 2) {
        this.cx.font = fontString(this.metrics.spec, this.metrics.dpr, (variant & 1) > 0, true);
        let ratio = this.cx.measureText(text).width / (cells * this.metrics.advanceDev);
        if (Math.abs(ratio - 1) > 0.05)
          variant = variant & ~2;
      }
      map.set(key, found = this.rasterize(variant, text, cells));
    }
    return found;
  }
  ligature(variant, text, from, to) {
    if (!this.ligaturesOf(variant) || (to - from) * this.metrics.cellWidthDev > this.maxSize)
      return null;
    let key;
    if (to - from <= 8) {
      key = 0;
      for (let i = from;i < to; i++)
        key = key * 95 + text.charCodeAt(i) - 32;
    } else {
      key = text.slice(from, to);
    }
    let found = this.ligs[variant].get(key);
    if (found === undefined) {
      let run = typeof key == "string" ? key : text.slice(from, to), known = this.shapesOf(variant);
      let differs = known.get(key);
      if (differs == null)
        known.set(key, differs = this.shapesDifferently(variant, run));
      found = differs ? this.rasterizeRun(variant, run) : null;
      this.ligs[variant].set(key, found);
    }
    return found;
  }
  ligaturesOf(variant) {
    let has = this.ligFont[variant];
    if (has == null) {
      has = this.shapesOf(variant).get(PROBE);
      if (has == null) {
        this.ligaturesWanted |= 1 << variant;
        return false;
      }
      this.ligFont[variant] = has;
    }
    return has;
  }
  probeLigatures() {
    let found = false;
    for (let v = 0;v < 4; v++) {
      if (!(this.ligaturesWanted & 1 << v))
        continue;
      let known = this.shapesOf(v), has = known.get(PROBE);
      if (has == null)
        known.set(PROBE, has = this.shapesDifferently(v, LIGATURE_PROBE));
      this.ligFont[v] = has;
      if (has)
        found = true;
    }
    this.ligaturesWanted = 0;
    if (found)
      this.ligatureVersion++;
    return found;
  }
  shapesOf(variant) {
    let found = this.shapes[variant];
    if (!found) {
      let id = variant + this.metrics.spec.family;
      let shared = shapes.get(id);
      if (!shared)
        shapes.set(id, shared = new Map);
      found = this.shapes[variant] = shared;
    }
    return found;
  }
  static fontsChanged() {
    shapes.clear();
  }
  shapesDifferently(variant, text) {
    let m = this.metrics, size = Math.max(24, Math.round(m.spec.size * m.dpr));
    let w = Math.ceil(text.length * size * 0.75 + size * 2), h = Math.ceil(size * 1.6), base = Math.round(size * 1.2);
    let canvas = this.ligCanvas;
    if (!canvas || canvas.width < w || canvas.height < h * 2) {
      canvas = this.ligCanvas = makeCanvas(Math.max(w, canvas?.width ?? 0), Math.max(h * 2, canvas?.height ?? 0));
      this.ligCx = canvas.getContext("2d", { willReadFrequently: true });
    }
    let cx = this.ligCx;
    cx.font = fontString({ ...m.spec, size }, 1, (variant & 1) > 0, (variant & 2) > 0);
    cx.fillStyle = "#000";
    cx.textBaseline = "alphabetic";
    w = Math.min(canvas.width, Math.ceil(cx.measureText(text).width) + size * 2);
    cx.clearRect(0, 0, w, h * 2);
    cx.fillText(text, size, base);
    for (let i = 0, x = size;i < text.length; i++) {
      let ch = text[i];
      if (ch != " ")
        cx.fillText(ch, x, h + base);
      x += cx.measureText(ch).width;
    }
    let data = cx.getImageData(0, 0, w, h * 2).data, half = w * h * 4, changed = 0;
    for (let i = 3;i < half; i += 4)
      if (Math.abs(data[i] - data[i + half]) > 64 && ++changed > 2)
        return true;
    return false;
  }
  rasterizeRun(variant, text) {
    let m = this.metrics, n = text.length;
    this.cx.font = fontString(m.spec, m.dpr, (variant & 1) > 0, (variant & 2) > 0);
    let advance = this.cx.measureText(text).width / n;
    let shift = Math.round((n - 1) * (m.cellWidthDev - advance) / 2);
    let g = this.rasterize(variant, text, n);
    return shift ? { ...g, ox: g.ox + shift / m.dpr } : g;
  }
  rasterize(variant, g, cells) {
    if (g == " " || g == " ")
      return EMPTY_GLYPH;
    let m = this.metrics;
    let cx = this.cx;
    cx.font = fontString(m.spec, m.dpr, (variant & 1) > 0, (variant & 2) > 0);
    let ink = cx.measureText(g), inkLeft = ink.actualBoundingBoxLeft, inkRight = ink.actualBoundingBoxRight;
    if (rtlText.test(g)) {
      if (rtlBoundsMirrored === undefined) {
        let alef = cx.measureText("א");
        rtlBoundsMirrored = alef.actualBoundingBoxRight < alef.actualBoundingBoxLeft;
      }
      if (rtlBoundsMirrored) {
        inkLeft -= ink.width;
        inkRight += ink.width;
      }
    }
    let left = Math.floor(-inkLeft) - 1;
    let right = Math.ceil(inkRight) + 1;
    if (!(right > left + 2))
      return { ...EMPTY_GLYPH, cells };
    let w = Math.min(this.maxSize, right - left), h = this.slotH;
    while (w > this.size && this.size < this.maxSize)
      this.grow();
    if (this.penX + w > this.size) {
      this.penX = 0;
      this.penY += h;
    }
    if (this.penY + h > this.size) {
      if (this.size < this.maxSize)
        this.grow();
      else
        this.clear();
      return this.rasterize(variant, g, cells);
    }
    let x = this.penX, y = this.penY;
    this.penX += w;
    cx.fillStyle = this.maskColor;
    cx.save();
    cx.beginPath();
    cx.rect(x, y, w, h);
    cx.clip();
    cx.fillText(g, x - left, y + this.padY + m.baselineDev);
    cx.restore();
    this.markDirty(x, y, x + w, y + h);
    return { u: x, v: y, w, h, ox: left / m.dpr, oy: -this.padY / m.dpr, cells, colored: colorGlyph.test(g) };
  }
  markDirty(x0, y0, x1, y1) {
    let d = this.dirty;
    if (!d) {
      this.dirty = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    } else {
      let nx = Math.min(d.x, x0), ny = Math.min(d.y, y0);
      d.w = Math.max(d.x + d.w, x1) - nx;
      d.h = Math.max(d.y + d.h, y1) - ny;
      d.x = nx;
      d.y = ny;
    }
  }
  grow() {
    let old = this.canvas;
    this.size *= 2;
    this.canvas = makeCanvas(this.size, this.size);
    this.cx = this.context();
    this.cx.drawImage(old, 0, 0);
    this.sizeVersion++;
  }
  clear() {
    this.cx.clearRect(0, 0, this.size, this.size);
    this.penX = this.penY = 0;
    for (let i = 0;i < this.ascii.length; i++) {
      this.ascii[i] = [];
      this.other[i] = new Map;
      this.ligs[i] = new Map;
    }
    this.ligFont = [];
    this.shapes = [];
    this.ligaturesWanted = 0;
    this.generation++;
    this.dirty = null;
  }
  get source() {
    return this.canvas;
  }
  get usedHeight() {
    return Math.min(this.size, this.penY + this.slotH);
  }
  markAllDirty() {
    if (this.penY || this.penX)
      this.markDirty(0, 0, this.size, this.usedHeight);
  }
  takeDirty() {
    let d = this.dirty;
    if (!d)
      return null;
    this.dirty = null;
    d.w = Math.min(d.w, this.size - d.x);
    d.h = Math.min(d.h, this.size - d.y);
    this.uploadedTexels += d.w * d.h;
    return d;
  }
  readPremultiplied(r) {
    let img = this.cx.getImageData(r.x, r.y, r.w, r.h);
    let data = new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength);
    for (let i = 0;i < data.length; i += 4) {
      let a = data[i + 3];
      if (a == 0) {
        data[i] = data[i + 1] = data[i + 2] = 0;
      } else if (a < 255) {
        data[i] = (data[i] * a + 127) / 255;
        data[i + 1] = (data[i + 1] * a + 127) / 255;
        data[i + 2] = (data[i + 2] * a + 127) / 255;
      }
    }
    return data;
  }
}

// src/core/backend.ts
function deviceSize(px, dpr) {
  return Math.max(1, Math.round(px * dpr));
}

// src/core/color.ts
function packRGBA(r, g, b, a = 255) {
  return ((a & 255) << 24 | (b & 255) << 16 | (g & 255) << 8 | r & 255) >>> 0;
}
function unpackRGBA(c) {
  return [c & 255, c >>> 8 & 255, c >>> 16 & 255, c >>> 24];
}
var cache = new Map;
var probe = null;
function probeContext() {
  if (probe)
    return probe;
  let canvas = typeof OffscreenCanvas != "undefined" ? new OffscreenCanvas(1, 1) : document.createElement("canvas");
  probe = canvas.getContext("2d", { willReadFrequently: true });
  if (!probe)
    throw new Error("canvas-view: no 2D context available for color parsing");
  return probe;
}
var hexRe = /^#([0-9a-f]{3,8})$/i;
var rgbRe = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i;
function parseFast(css) {
  let m = hexRe.exec(css);
  if (m) {
    let h = m[1];
    if (h.length == 3 || h.length == 4) {
      let v = [...h].map((c) => parseInt(c + c, 16));
      return packRGBA(v[0], v[1], v[2], h.length == 4 ? v[3] : 255);
    }
    if (h.length == 6 || h.length == 8) {
      let n = (i) => parseInt(h.slice(i, i + 2), 16);
      return packRGBA(n(0), n(2), n(4), h.length == 8 ? n(6) : 255);
    }
    return null;
  }
  m = rgbRe.exec(css);
  if (m) {
    let a = m[4] == null ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return packRGBA(Math.round(+m[1]), Math.round(+m[2]), Math.round(+m[3]), Math.round(a * 255));
  }
  return null;
}
function parseColor(css) {
  let cached = cache.get(css);
  if (cached != null)
    return cached;
  let result = parseFast(css.trim());
  if (result == null) {
    let cx = probeContext();
    cx.clearRect(0, 0, 1, 1);
    cx.fillStyle = "#000";
    cx.fillStyle = css;
    cx.fillRect(0, 0, 1, 1);
    let d = cx.getImageData(0, 0, 1, 1).data;
    result = packRGBA(d[0], d[1], d[2], d[3]);
  }
  cache.set(css, result);
  return result;
}

// src/core/instances.ts
class InstanceBuffer {
  stride;
  buffer;
  f32;
  u32;
  u16;
  count = 0;
  dirtyFrom = 0;
  constructor(stride, capacity = 1024) {
    this.stride = stride;
    this.buffer = new ArrayBuffer(capacity * stride * 4);
    this.f32 = new Float32Array(this.buffer);
    this.u32 = new Uint32Array(this.buffer);
    this.u16 = new Uint16Array(this.buffer);
  }
  get capacity() {
    return this.f32.length / this.stride;
  }
  get byteLength() {
    return this.count * this.stride * 4;
  }
  reset() {
    this.count = 0;
    this.dirtyFrom = 0;
  }
  touch(index) {
    if (index < this.dirtyFrom)
      this.dirtyFrom = index;
  }
  markClean() {
    this.dirtyFrom = this.count;
  }
  alloc(n) {
    let need = this.count + n;
    if (need > this.capacity) {
      let cap = this.capacity;
      while (cap < need)
        cap *= 2;
      let next = new ArrayBuffer(cap * this.stride * 4);
      new Uint32Array(next).set(this.u32.subarray(0, this.count * this.stride));
      this.buffer = next;
      this.f32 = new Float32Array(next);
      this.u32 = new Uint32Array(next);
      this.u16 = new Uint16Array(next);
    }
    let at = this.count * this.stride;
    this.touch(this.count);
    this.count = need;
    return at;
  }
}
var GLYPH_STRIDE = 5;
var RECT_STRIDE = 5;
function pushRect(buf, x, y, w, h, color) {
  if (w <= 0 || h <= 0 || color >>> 24 == 0)
    return;
  let at = buf.alloc(1);
  let f = buf.f32;
  f[at] = x;
  f[at + 1] = y;
  f[at + 2] = w;
  f[at + 3] = h;
  buf.u32[at + 4] = color;
}
function pushGlyph(buf, x, y, g, color) {
  let at = buf.alloc(1);
  buf.f32[at] = x;
  buf.f32[at + 1] = y;
  let h = (at + 2) * 2;
  buf.u16[h] = g.u;
  buf.u16[h + 1] = g.v;
  buf.u16[h + 2] = g.w;
  buf.u16[h + 3] = g.h;
  buf.u32[at + 4] = g.colored ? 0 : color;
}
function pushGlyphPart(buf, x, y, g, du, w, color) {
  let at = buf.alloc(1);
  buf.f32[at] = x;
  buf.f32[at + 1] = y;
  let h = (at + 2) * 2;
  buf.u16[h] = g.u + du;
  buf.u16[h + 1] = g.v;
  buf.u16[h + 2] = w;
  buf.u16[h + 3] = g.h;
  buf.u32[at + 4] = g.colored ? 0 : color;
}

// src/core/webgl2.ts
var header = `#version 300 es
precision highp float;
precision highp int;
uniform vec2 u_viewport;
uniform vec2 u_offset;
uniform float u_dpr;
vec2 corner() { return vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)); }
// Positions and the pass offset snap to device pixels separately, so
// rows (a fractional number of device pixels apart, like the DOM's)
// keep their pixel spacing while scrolling.
vec2 snap(vec2 p) { return floor(p * u_dpr + 0.5); }
vec4 clip(vec2 p) { return vec4(p.x / u_viewport.x * 2.0 - 1.0, 1.0 - p.y / u_viewport.y * 2.0, 0.0, 1.0); }
`;
var vertexShader = header + `
uniform bool u_rect;
layout(location = 0) in vec4 a_box;
layout(location = 1) in vec2 a_uv;
layout(location = 2) in vec2 a_size;
layout(location = 3) in vec4 a_color;
uniform vec2 u_atlas;
out vec2 v_uv;
flat out vec4 v_color;
void main() {
  vec2 c = corner();
  vec2 off = snap(u_offset);
  if (u_rect) {
    vec2 a = snap(a_box.xy) + off;
    vec2 b = max(snap(a_box.xy + a_box.zw) + off, a + 1.0);
    v_uv = vec2(0.0);
    v_color = vec4(a_color.rgb * a_color.a, a_color.a);
    gl_Position = clip(mix(a, b, c));
  } else {
    vec2 origin = snap(a_box.xy) + off;
    v_uv = (a_uv + c * a_size) / u_atlas;
    v_color = a_color;
    gl_Position = clip(origin + c * a_size);
  }
}`;
var fragmentShader = `#version 300 es
precision mediump float;
uniform bool u_rect;
uniform sampler2D u_tex;
in vec2 v_uv;
flat in vec4 v_color;
out vec4 o;
void main() {
  if (u_rect) {
    o = v_color;
  } else {
    vec4 t = texture(u_tex, v_uv);
    // Tint the coverage mask; a zero tint marks color glyphs (emoji).
    o = v_color.a == 0.0 ? t : vec4(v_color.rgb, 1.0) * (t.a * v_color.a);
  }
}`;
if (GLYPH_STRIDE != RECT_STRIDE)
  throw new Error("canvas-view: glyph and rect instances must be the same size");
var STRIDE_BYTES = GLYPH_STRIDE * 4;

class WebGL2Backend {
  canvas;
  kind = "webgl2";
  maxTextureSize;
  lost = false;
  onLost = null;
  onRestored = null;
  gl;
  program;
  texture = null;
  textureSize = 0;
  atlas = null;
  buffers = new WeakMap;
  width = 1;
  height = 1;
  dpr = 1;
  atlasSize = 1;
  transparent;
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.transparent = !!options.transparent;
    let gl = canvas.getContext("webgl2", {
      alpha: this.transparent,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      desynchronized: !!options.lowLatency,
      powerPreference: "default"
    });
    if (!gl)
      throw new Error("canvas-view: WebGL2 is not available");
    this.gl = gl;
    this.lost = gl.isContextLost();
    this.maxTextureSize = this.lost ? 4096 : gl.getParameter(gl.MAX_TEXTURE_SIZE);
    if (!this.lost)
      this.init();
    canvas.addEventListener("webglcontextlost", this.handleLost);
    canvas.addEventListener("webglcontextrestored", this.handleRestored);
  }
  handleLost = (e) => {
    e.preventDefault();
    this.lost = true;
    this.onLost?.(false);
  };
  handleRestored = () => {
    this.buffers = new WeakMap;
    this.texture = null;
    this.textureSize = 0;
    this.init();
    this.lost = false;
    this.onRestored?.();
  };
  init() {
    let gl = this.gl;
    this.program = this.link(vertexShader, fragmentShader);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }
  link(vs, fs) {
    let gl = this.gl;
    let compile = (type, src) => {
      let s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
        throw new Error("canvas-view: shader compile failed: " + gl.getShaderInfoLog(s));
      return s;
    };
    let program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw new Error("canvas-view: program link failed: " + gl.getProgramInfoLog(program));
    let vao = gl.createVertexArray();
    return {
      program,
      vao,
      viewport: gl.getUniformLocation(program, "u_viewport"),
      offset: gl.getUniformLocation(program, "u_offset"),
      dpr: gl.getUniformLocation(program, "u_dpr"),
      atlas: gl.getUniformLocation(program, "u_atlas"),
      rect: gl.getUniformLocation(program, "u_rect")
    };
  }
  resize(width, height, dpr) {
    this.width = deviceSize(width, dpr);
    this.height = deviceSize(height, dpr);
    this.dpr = dpr;
    if (this.canvas.width == this.width && this.canvas.height == this.height)
      return false;
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    return true;
  }
  createTexture(size) {
    let gl = this.gl;
    let tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, size, size);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }
  syncAtlas(atlas) {
    if (this.lost)
      return;
    let gl = this.gl;
    if (!this.texture || atlas != this.atlas || this.textureSize > atlas.size) {
      if (this.texture)
        gl.deleteTexture(this.texture);
      this.texture = this.createTexture(atlas.size);
      this.textureSize = atlas.size;
      atlas.markAllDirty();
    } else if (this.textureSize < atlas.size) {
      let old = this.texture, oldSize = this.textureSize;
      let fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, old, 0);
      this.texture = this.createTexture(atlas.size);
      gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, oldSize, oldSize);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(old);
      this.textureSize = atlas.size;
    }
    this.atlas = atlas;
    this.atlasSize = atlas.size;
    let d = atlas.takeDirty();
    if (!d || d.w <= 0 || d.h <= 0)
      return;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, d.x);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, d.y);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, d.x, d.y, d.w, d.h, gl.RGBA, gl.UNSIGNED_BYTE, atlas.source);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  }
  upload(buf) {
    let gl = this.gl;
    let state = this.buffers.get(buf);
    if (!state) {
      state = { buffer: gl.createBuffer(), bytes: 0 };
      this.buffers.set(buf, state);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, state.buffer);
    let from = buf.dirtyFrom;
    if (buf.byteLength > state.bytes) {
      state.bytes = buf.buffer.byteLength;
      gl.bufferData(gl.ARRAY_BUFFER, state.bytes, gl.DYNAMIC_DRAW);
      from = 0;
    }
    if (from < buf.count) {
      let w = buf.stride;
      gl.bufferSubData(gl.ARRAY_BUFFER, from * w * 4, buf.u32, from * w, (buf.count - from) * w);
    }
    buf.markClean();
  }
  render(background, passes) {
    if (this.lost)
      return;
    let gl = this.gl;
    gl.viewport(0, 0, this.width, this.height);
    gl.disable(gl.SCISSOR_TEST);
    let [r, g, b, a] = unpackRGBA(background);
    let alpha = this.transparent ? a / 255 : 1;
    gl.clearColor(r / 255 * alpha, g / 255 * alpha, b / 255 * alpha, alpha);
    gl.clear(gl.COLOR_BUFFER_BIT);
    let p = this.program, rect = null;
    gl.useProgram(p.program);
    gl.bindVertexArray(p.vao);
    gl.uniform2f(p.viewport, this.width, this.height);
    gl.uniform1f(p.dpr, this.dpr);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.uniform2f(p.atlas, this.atlasSize, this.atlasSize);
    for (let pass of passes) {
      if (!pass.count)
        continue;
      if (pass.kind == "rect" !== rect) {
        rect = pass.kind == "rect";
        gl.uniform1i(p.rect, rect ? 1 : 0);
      }
      gl.uniform2f(p.offset, pass.offsetX, pass.offsetY);
      this.upload(pass.buffer);
      let base = pass.first * pass.buffer.stride * 4, stride = STRIDE_BYTES;
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, stride, base);
      gl.vertexAttribDivisor(0, 1);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 2, gl.UNSIGNED_SHORT, false, stride, base + 8);
      gl.vertexAttribDivisor(1, 1);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 2, gl.UNSIGNED_SHORT, false, stride, base + 12);
      gl.vertexAttribDivisor(2, 1);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, stride, base + 16);
      gl.vertexAttribDivisor(3, 1);
      if (pass.clip) {
        let c = pass.clip, d = this.dpr;
        gl.enable(gl.SCISSOR_TEST);
        let x = Math.round(c.x * d), y = Math.round(c.y * d);
        let w = Math.round((c.x + c.w) * d) - x, h = Math.round((c.y + c.h) * d) - y;
        gl.scissor(x, this.height - y - h, Math.max(0, w), Math.max(0, h));
      } else {
        gl.disable(gl.SCISSOR_TEST);
      }
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, pass.count);
    }
  }
  setTransparent(on) {
    return on == this.transparent;
  }
  destroy() {
    this.onLost = this.onRestored = null;
    this.canvas.removeEventListener("webglcontextlost", this.handleLost);
    this.canvas.removeEventListener("webglcontextrestored", this.handleRestored);
    if (!this.lost)
      this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

// src/core/webgpu.ts
var shared = `
struct U { viewport: vec2f, offset: vec2f, atlas: vec2f, dpr: f32, pad: f32, clip: vec4f }
@group(0) @binding(0) var<uniform> u: U;
fn corner(vi: u32) -> vec2f { return vec2f(f32(vi & 1u), f32(vi >> 1u)); }
// Positions and the pass offset snap to device pixels separately, so
// rows (a fractional number of device pixels apart, like the DOM's)
// keep their pixel spacing while scrolling.
fn snap(p: vec2f) -> vec2f { return floor(p * u.dpr + 0.5); }
fn toClip(p: vec2f) -> vec4f {
  return vec4f(p.x / u.viewport.x * 2.0 - 1.0, 1.0 - p.y / u.viewport.y * 2.0, 0.0, 1.0);
}
fn clipped(p: vec4f) -> bool {
  return p.x < u.clip.x || p.y < u.clip.y || p.x >= u.clip.z || p.y >= u.clip.w;
}
`;
var glyphWGSL = shared + `
@group(0) @binding(1) var tex: texture_2d<f32>;
struct VOut {
  @builtin(position) pos: vec4f,
  @location(0) @interpolate(flat) texel: vec2u,
  @location(1) local: vec2f,
  @location(2) @interpolate(flat) color: vec4f
}
@vertex fn vs(@builtin(vertex_index) vi: u32, @location(0) pos: vec2f,
              @location(1) uv: vec2u, @location(2) size: vec2u, @location(3) color: vec4f) -> VOut {
  let c = corner(vi);
  let s = vec2f(size);
  let origin = snap(pos) + snap(u.offset);
  var out: VOut;
  out.pos = toClip(origin + c * s);
  out.texel = uv;
  out.local = c * s;
  out.color = color;
  return out;
}
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  if (clipped(in.pos)) { discard; }
  // Glyph quads map 1:1 onto atlas texels, so load texels directly.
  let t = textureLoad(tex, in.texel + vec2u(in.local), 0);
  // Tint the coverage mask; a zero tint marks color glyphs (emoji).
  if (in.color.a == 0.0) { return t; }
  return vec4f(in.color.rgb, 1.0) * (t.a * in.color.a);
}
`;
var rectWGSL = shared + `
struct VOut { @builtin(position) pos: vec4f, @location(0) color: vec4f }
@vertex fn vs(@builtin(vertex_index) vi: u32, @location(0) rect: vec4f, @location(1) color: vec4f) -> VOut {
  let c = corner(vi);
  let off = snap(u.offset);
  let a = snap(rect.xy) + off;
  let b = max(snap(rect.xy + rect.zw) + off, a + 1.0);
  var out: VOut;
  out.pos = toClip(mix(a, b, c));
  out.color = vec4f(color.rgb * color.a, color.a);
  return out;
}
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  if (clipped(in.pos)) { discard; }
  return in.color;
}
`;
var UNIFORM_SLOT = 256;
var UNIFORM_FLOATS = 12;
var NO_CLIP = 1e7;
var blend = {
  color: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
  alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" }
};

class WebGPUBackend {
  canvas;
  device;
  kind = "webgpu";
  lost = false;
  onLost = null;
  onRestored = null;
  maxTextureSize;
  destroyed = false;
  context;
  format;
  glyphPipeline;
  rectPipeline;
  glyphLayout;
  rectLayout;
  uniforms;
  indirect;
  slots = 0;
  uniformData = new Float32Array(0);
  indirectData = new Uint32Array(0);
  texture = null;
  atlas = null;
  glyphGroup = null;
  rectGroup;
  buffers = new WeakMap;
  bundle = null;
  bundleKey = [];
  passDescriptor;
  colorAttachment;
  width = 1;
  height = 1;
  dpr = 1;
  static async requestDevice() {
    let gpu = globalThis.navigator?.gpu;
    if (!gpu)
      return null;
    let adapter = await gpu.requestAdapter({ powerPreference: "low-power" });
    return adapter ? adapter.requestDevice() : null;
  }
  static async create(canvas, device = WebGPUBackend.requestDevice(), transparent = false) {
    let dev = await device;
    return dev && new WebGPUBackend(canvas, dev, navigator.gpu.getPreferredCanvasFormat(), transparent);
  }
  transparent;
  constructor(canvas, device, format, transparent) {
    this.canvas = canvas;
    this.device = device;
    this.transparent = transparent;
    this.format = format;
    this.maxTextureSize = device.limits.maxTextureDimension2D;
    let context = canvas.getContext("webgpu");
    if (!context)
      throw new Error("canvas-view: WebGPU canvas context unavailable");
    this.context = context;
    context.configure({ device, format, alphaMode: transparent ? "premultiplied" : "opaque" });
    device.lost.then(() => {
      if (this.destroyed)
        return;
      this.lost = true;
      this.onLost?.(true);
    });
    let uniformEntry = {
      binding: 0,
      visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
      buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: UNIFORM_FLOATS * 4 }
    };
    this.glyphLayout = device.createBindGroupLayout({ entries: [
      uniformEntry,
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } }
    ] });
    this.rectLayout = device.createBindGroupLayout({ entries: [uniformEntry] });
    let glyphModule = device.createShaderModule({ code: glyphWGSL });
    this.glyphPipeline = device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.glyphLayout] }),
      vertex: { module: glyphModule, entryPoint: "vs", buffers: [{
        arrayStride: GLYPH_STRIDE * 4,
        stepMode: "instance",
        attributes: [
          { shaderLocation: 0, offset: 0, format: "float32x2" },
          { shaderLocation: 1, offset: 8, format: "uint16x2" },
          { shaderLocation: 2, offset: 12, format: "uint16x2" },
          { shaderLocation: 3, offset: 16, format: "unorm8x4" }
        ]
      }] },
      fragment: { module: glyphModule, entryPoint: "fs", targets: [{ format, blend }] },
      primitive: { topology: "triangle-strip" }
    });
    let rectModule = device.createShaderModule({ code: rectWGSL });
    this.rectPipeline = device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.rectLayout] }),
      vertex: { module: rectModule, entryPoint: "vs", buffers: [{
        arrayStride: RECT_STRIDE * 4,
        stepMode: "instance",
        attributes: [
          { shaderLocation: 0, offset: 0, format: "float32x4" },
          { shaderLocation: 1, offset: 16, format: "unorm8x4" }
        ]
      }] },
      fragment: { module: rectModule, entryPoint: "fs", targets: [{ format, blend }] },
      primitive: { topology: "triangle-strip" }
    });
    this.allocSlots(16);
    this.colorAttachment = { view: undefined, clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: "clear", storeOp: "store" };
    this.passDescriptor = { colorAttachments: [this.colorAttachment] };
  }
  allocSlots(slots) {
    this.uniforms?.destroy();
    this.indirect?.destroy();
    this.slots = slots;
    this.uniformData = new Float32Array(slots * UNIFORM_SLOT / 4);
    this.indirectData = new Uint32Array(slots * 4);
    this.indirectData.fill(4294967295);
    this.uniforms = this.device.createBuffer({ size: slots * UNIFORM_SLOT, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.indirect = this.device.createBuffer({ size: slots * 16, usage: GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST });
    this.rectGroup = this.device.createBindGroup({ layout: this.rectLayout, entries: [
      { binding: 0, resource: { buffer: this.uniforms, size: UNIFORM_FLOATS * 4 } }
    ] });
    this.glyphGroup = this.makeGlyphGroup();
    this.bundle = null;
  }
  makeGlyphGroup() {
    if (!this.texture)
      return null;
    return this.device.createBindGroup({ layout: this.glyphLayout, entries: [
      { binding: 0, resource: { buffer: this.uniforms, size: UNIFORM_FLOATS * 4 } },
      { binding: 1, resource: this.texture.createView() }
    ] });
  }
  resize(width, height, dpr) {
    this.width = deviceSize(width, dpr);
    this.height = deviceSize(height, dpr);
    this.dpr = dpr;
    if (this.canvas.width == this.width && this.canvas.height == this.height)
      return false;
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    return true;
  }
  createTexture(size) {
    return this.device.createTexture({
      size: [size, size],
      format: "rgba8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT
    });
  }
  syncAtlas(atlas) {
    if (this.lost)
      return;
    let tex = this.texture;
    if (!tex || atlas != this.atlas || tex.width > atlas.size) {
      tex?.destroy();
      this.texture = this.createTexture(atlas.size);
      atlas.markAllDirty();
      this.onTextureChanged();
    } else if (tex.width < atlas.size) {
      let next = this.createTexture(atlas.size);
      let encoder = this.device.createCommandEncoder();
      encoder.copyTextureToTexture({ texture: tex }, { texture: next }, [tex.width, tex.height]);
      this.device.queue.submit([encoder.finish()]);
      tex.destroy();
      this.texture = next;
      this.onTextureChanged();
    }
    this.atlas = atlas;
    let d = atlas.takeDirty();
    if (d && d.w > 0 && d.h > 0) {
      this.device.queue.copyExternalImageToTexture({ source: atlas.source, origin: { x: d.x, y: d.y } }, { texture: this.texture, origin: { x: d.x, y: d.y }, premultipliedAlpha: true }, { width: d.w, height: d.h });
    }
  }
  onTextureChanged() {
    this.glyphGroup = this.makeGlyphGroup();
    this.bundle = null;
  }
  upload(buf) {
    let state = this.buffers.get(buf);
    let from = buf.dirtyFrom;
    if (!state || state.bytes < buf.byteLength) {
      state?.buffer.destroy();
      let size = Math.max(256, buf.buffer.byteLength);
      state = { buffer: this.device.createBuffer({ size, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST }), bytes: size };
      this.buffers.set(buf, state);
      this.bundle = null;
      from = 0;
    }
    if (from < buf.count) {
      let w = buf.stride * 4;
      this.device.queue.writeBuffer(state.buffer, from * w, buf.buffer, from * w, (buf.count - from) * w);
    }
    buf.markClean();
    return state.buffer;
  }
  render(background, passes) {
    if (this.lost)
      return;
    if (passes.length > this.slots)
      this.allocSlots(Math.max(passes.length, this.slots * 2));
    let data = this.uniformData, ind = this.indirectData, slot = UNIFORM_SLOT / 4;
    let atlasSize = this.texture?.width ?? 1;
    let key = this.bundleKey, keyChanged = key.length != passes.length * 2, countsChanged = false;
    for (let i = 0;i < passes.length; i++) {
      let p = passes[i];
      let gpuBuffer = this.upload(p.buffer);
      if (key[i * 2] !== gpuBuffer || key[i * 2 + 1] !== p.kind)
        keyChanged = true;
      key[i * 2] = gpuBuffer;
      key[i * 2 + 1] = p.kind;
      let o = i * slot;
      data[o] = this.width;
      data[o + 1] = this.height;
      data[o + 2] = p.offsetX;
      data[o + 3] = p.offsetY;
      data[o + 4] = atlasSize;
      data[o + 5] = atlasSize;
      data[o + 6] = this.dpr;
      let c = p.clip;
      if (c) {
        data[o + 8] = Math.round(c.x * this.dpr);
        data[o + 9] = Math.round(c.y * this.dpr);
        data[o + 10] = Math.round((c.x + c.w) * this.dpr);
        data[o + 11] = Math.round((c.y + c.h) * this.dpr);
      } else {
        data[o + 8] = data[o + 9] = -NO_CLIP;
        data[o + 10] = data[o + 11] = NO_CLIP;
      }
      let count = p.kind == "glyph" && !this.glyphGroup ? 0 : p.count;
      if (ind[i * 4 + 1] != count || ind[i * 4] != 4) {
        ind[i * 4] = 4;
        ind[i * 4 + 1] = count;
        ind[i * 4 + 2] = 0;
        ind[i * 4 + 3] = 0;
        countsChanged = true;
      }
      if (p.first != 0)
        throw new RangeError("canvas-view: WebGPU passes must start at instance 0");
    }
    key.length = passes.length * 2;
    let queue = this.device.queue;
    queue.writeBuffer(this.uniforms, 0, data.buffer, 0, passes.length * UNIFORM_SLOT);
    if (countsChanged)
      queue.writeBuffer(this.indirect, 0, ind.buffer, 0, passes.length * 16);
    if (keyChanged || !this.bundle)
      this.bundle = this.record(passes);
    let [r, g, b, a] = unpackRGBA(background);
    let clear = this.colorAttachment.clearValue;
    let alpha = this.transparent ? a / 255 : 1;
    clear.r = r / 255 * alpha;
    clear.g = g / 255 * alpha;
    clear.b = b / 255 * alpha;
    clear.a = alpha;
    this.colorAttachment.view = this.context.getCurrentTexture().createView();
    let encoder = this.device.createCommandEncoder();
    let pass = encoder.beginRenderPass(this.passDescriptor);
    pass.executeBundles([this.bundle]);
    pass.end();
    queue.submit([encoder.finish()]);
  }
  record(passes) {
    let enc = this.device.createRenderBundleEncoder({ colorFormats: [this.format] });
    let current = null;
    for (let i = 0;i < passes.length; i++) {
      let p = passes[i];
      let glyph = p.kind == "glyph";
      if (glyph && !this.glyphGroup)
        continue;
      let pipeline = glyph ? this.glyphPipeline : this.rectPipeline;
      if (pipeline != current)
        enc.setPipeline(current = pipeline);
      enc.setBindGroup(0, glyph ? this.glyphGroup : this.rectGroup, [i * UNIFORM_SLOT]);
      enc.setVertexBuffer(0, this.buffers.get(p.buffer).buffer);
      enc.drawIndirect(this.indirect, i * 16);
    }
    return enc.finish();
  }
  setTransparent(on) {
    if (on != this.transparent) {
      this.transparent = on;
      this.context.configure({ device: this.device, format: this.format, alphaMode: on ? "premultiplied" : "opaque" });
    }
    return true;
  }
  destroy() {
    this.destroyed = true;
    this.onLost = this.onRestored = null;
    this.texture?.destroy();
    this.uniforms.destroy();
    this.indirect.destroy();
    this.context.unconfigure();
    this.device.destroy();
  }
}

// src/view/syntax.ts
import { DocInput as DocInput2, Language, language } from "@codemirror/language";
import { MapMode } from "@codemirror/state";
import { NodeProp as NodeProp2, Tree as Tree2, TreeFragment } from "@lezer/common";
import { getStyleTags, highlightTree } from "@lezer/highlight";

// src/view/syntaxworker.ts
import { DocInput } from "@codemirror/language";
import { Facet } from "@codemirror/state";

// src/core/syntaxprotocol.ts
var SYNTAX_PROTOCOL = 1;

class TextInput {
  doc;
  cursorPos = 0;
  string = "";
  cursor;
  constructor(doc) {
    this.doc = doc;
    this.cursor = doc.iter();
  }
  get length() {
    return this.doc.length;
  }
  get lineChunks() {
    return true;
  }
  syncTo(pos) {
    this.string = this.cursor.next(pos - this.cursorPos).value;
    this.cursorPos = pos + this.string.length;
    return this.cursorPos - this.string.length;
  }
  chunk(pos) {
    this.syncTo(pos);
    return this.string;
  }
  read(from, to) {
    let start = this.cursorPos - this.string.length;
    if (from < start || to >= this.cursorPos)
      return this.doc.sliceString(from, to);
    return this.string.slice(from - start, to - start);
  }
}

// src/core/treecodec.ts
import {
  IterMode,
  MountedTree,
  NodeProp,
  NodeType,
  parseMixed,
  Tree,
  TreeBuffer
} from "@lezer/common";
function setFingerprint(set) {
  let h = 5381;
  for (let t of set.types) {
    let name = t.name;
    for (let i = 0;i < name.length; i++)
      h = h * 33 + name.charCodeAt(i) | 0;
    h = h * 33 + 44 | 0;
  }
  return set.types.length + ":" + (h >>> 0).toString(36);
}
function parserFingerprint(parser) {
  let p = parser;
  return (p.nodeSet ? setFingerprint(p.nodeSet) : "?") + "/" + (p.wrappers?.length ?? 0) + "/" + (p.dialect?.source ?? "") + "/" + (p.top?.[1] ?? "");
}
function propId(prop) {
  return prop.id;
}
var stoppedInner;
function stoppedInnerId() {
  if (stoppedInner !== undefined)
    return stoppedInner;
  stoppedInner = null;
  try {
    let empty = new Tree(NodeType.none, [], [], 0);
    let base = { advance: () => empty, parsedPos: 0, stopAt() {}, stoppedAt: null };
    let parse = parseMixed(() => null)(base, emptyInput, [], [{ from: 0, to: 0 }]);
    parse.stopAt(0);
    let tree = null;
    for (let i = 0;i < 10 && !tree; i++)
      tree = parse.advance();
    let known = [propId(NodeProp.lookAhead), propId(NodeProp.contextHash), propId(NodeProp.mounted)];
    for (let [id] of tree?.propValues ?? []) {
      let n = typeof id == "number" ? id : propId(id);
      if (!known.includes(n))
        stoppedInner = n;
    }
  } catch {}
  return stoppedInner;
}
var emptyInput = { length: 0, chunk: () => "", lineChunks: false, read: () => "" };
function propCodes() {
  let codes = [propId(NodeProp.lookAhead), propId(NodeProp.contextHash)];
  let stopped = stoppedInnerId();
  if (stopped != null)
    codes.push(stopped);
  return codes;
}
var REC_TREE = 1;
var REC_BUFFER = 2;
var REC_REF = 3;
function transferables(enc) {
  return [enc.data.buffer, enc.buffer.buffer];
}

class TreeEncoder {
  sent = new Map;
  nextId = 1;
  sets = [];
  fingerprints = [];
  data = [];
  buffers = [];
  bufferSize = 0;
  live = new Set;
  codes = new Map;
  constructor() {
    propCodes().forEach((id, code) => this.codes.set(id, code));
  }
  encode(tree, set, keep = []) {
    this.data = [];
    this.buffers = [];
    this.bufferSize = 0;
    this.live = new Set;
    this.tree(tree, set);
    let seen = new Set;
    for (let k of keep)
      this.keepLive(k, seen);
    let released = [];
    for (let [obj, { id }] of this.sent)
      if (!this.live.has(id)) {
        released.push(id);
        this.sent.delete(obj);
      }
    let buffer = new Uint16Array(this.bufferSize), at = 0;
    for (let b of this.buffers) {
      buffer.set(b, at);
      at += b.length;
    }
    let data = Float64Array.from(this.data);
    this.data = [];
    this.buffers = [];
    return { data, buffer, sets: this.fingerprints.slice(), released };
  }
  adopt(decoder) {
    for (let [id, obj] of decoder.known()) {
      this.sent.set(obj, { id, mount: obj instanceof Tree ? obj.prop(NodeProp.mounted) ?? null : null });
      this.nextId = Math.max(this.nextId, id + 1);
    }
  }
  known() {
    let out = [];
    for (let [obj, { id }] of this.sent)
      out.push([id, obj]);
    return out;
  }
  setIndex(set) {
    let i = this.sets.indexOf(set);
    if (i < 0) {
      i = this.sets.length;
      this.sets.push(set);
      this.fingerprints.push(setFingerprint(set));
    }
    return i;
  }
  typeSet(type, set) {
    if (type == NodeType.none)
      return -1;
    if (set.types[type.id] != type)
      throw new Error(`Node type ${type.name} isn't in its tree's node set`);
    return this.setIndex(set);
  }
  ref(obj, mount) {
    let known = this.sent.get(obj);
    if (known && known.mount == mount) {
      this.data.push(REC_REF, known.id);
      this.markLive(obj);
      return true;
    }
    let id = this.nextId++;
    this.sent.set(obj, { id, mount });
    this.live.add(id);
    return id;
  }
  keepLive(tree, seen) {
    if (seen.has(tree))
      return;
    seen.add(tree);
    if (this.sent.has(tree))
      return this.markLive(tree);
    for (let child of tree.children) {
      if (child instanceof Tree)
        this.keepLive(child, seen);
      else if (this.sent.has(child))
        this.markLive(child);
    }
    let mount = tree.prop(NodeProp.mounted);
    if (mount)
      this.keepLive(mount.tree, seen);
  }
  markLive(obj) {
    let known = this.sent.get(obj);
    if (!known || this.live.has(known.id))
      return;
    this.live.add(known.id);
    if (obj instanceof Tree) {
      for (let child of obj.children)
        this.markLive(child);
      let mount = obj.prop(NodeProp.mounted);
      if (mount)
        this.markLive(mount.tree);
    }
  }
  tree(tree, set) {
    let mount = tree.prop(NodeProp.mounted) ?? null;
    let id = this.ref(tree, mount);
    if (id === true)
      return;
    let d = this.data;
    d.push(REC_TREE, id, this.typeSet(tree.type, set), tree.type.id, tree.length, tree.children.length);
    for (let i = 0;i < tree.children.length; i++) {
      d.push(tree.positions[i]);
      let child = tree.children[i];
      if (child instanceof TreeBuffer)
        this.buffer(child);
      else
        this.tree(child, set);
    }
    let propsAt = d.length;
    d.push(0);
    for (let [prop, value] of tree.propValues) {
      let code = this.codes.get(typeof prop == "number" ? prop : propId(prop));
      if (code == null || typeof value != "number")
        continue;
      d.push(code, value);
      d[propsAt]++;
    }
    if (!mount) {
      d.push(0);
      return;
    }
    let inner = mount.parser.nodeSet;
    if (!inner)
      throw new Error("A tree is mounted by a parser without a nodeSet property, so it can't be copied");
    d.push(1, this.setIndex(inner), mount.bracketed ? 1 : 0, mount.overlay ? mount.overlay.length : -1);
    if (mount.overlay)
      for (let r of mount.overlay)
        d.push(r.from, r.to);
    let lengthAt = d.length;
    d.push(0);
    this.tree(mount.tree, inner);
    d[lengthAt] = d.length - lengthAt - 1;
  }
  buffer(buf) {
    let id = this.ref(buf, null);
    if (id === true)
      return;
    this.data.push(REC_BUFFER, id, this.setIndex(buf.set), this.bufferSize, buf.buffer.length, buf.length);
    this.buffers.push(buf.buffer);
    this.bufferSize += buf.buffer.length;
  }
}

class TreeDecoder {
  objects = new Map;
  codes = propCodes();
  decode(enc, parser, ctx) {
    let pos = 0, data = enc.data;
    let sets = enc.sets.map((f) => ctx.set(f));
    let mounts = [];
    let container = { parser, tree: Tree.empty, from: 0 };
    let added = [];
    let setOf = (i) => {
      if (i < 0)
        return null;
      let s = sets[i];
      if (!s)
        throw new Error(`Unknown node set ${enc.sets[i]}`);
      return s;
    };
    let read = (offset) => {
      let kind = data[pos++], id = data[pos++];
      if (kind == REC_REF) {
        let obj = this.objects.get(id);
        if (!obj)
          throw new Error(`Unknown tree ${id}`);
        return obj;
      }
      if (kind == REC_BUFFER) {
        let set2 = setOf(data[pos++]), from = data[pos++], size = data[pos++], length2 = data[pos++];
        if (from + size > enc.buffer.length)
          throw new Error("Buffer out of range");
        let tb = new TreeBuffer(enc.buffer.subarray(from, from + size), length2, set2);
        this.objects.set(id, tb);
        added.push(id);
        return tb;
      }
      if (kind != REC_TREE)
        throw new Error(`Bad record ${kind}`);
      let setI = data[pos++], typeId = data[pos++], length = data[pos++], count = data[pos++];
      let set = setOf(setI), type = set ? set.types[typeId] : NodeType.none;
      if (!type)
        throw new Error(`Unknown node type ${typeId}`);
      let children = [], positions = [];
      for (let i = 0;i < count; i++) {
        let p = data[pos++];
        positions.push(p);
        children.push(read(offset + p));
      }
      let props = [];
      for (let n = data[pos++];n > 0; n--) {
        let id2 = this.codes[data[pos++]], value = data[pos++];
        if (id2 != null)
          props.push([id2, value]);
      }
      let self = new Tree(type, children, positions, length, props.length ? props : undefined);
      if (data[pos++]) {
        let mset = data[pos++], bracketed = data[pos++] == 1, nOverlay = data[pos++];
        let overlay = null;
        if (nOverlay >= 0) {
          overlay = [];
          for (let i = 0;i < nOverlay; i++)
            overlay.push({ from: data[pos++], to: data[pos++] });
        }
        let len = data[pos++];
        mounts.push({ target: self, from: offset, set: mset, bracketed, overlay, start: pos, container });
        pos += len;
      }
      this.objects.set(id, self);
      added.push(id);
      return self;
    };
    try {
      let root = read(0);
      if (!(root instanceof Tree))
        throw new Error("Root isn't a tree");
      if (pos != data.length)
        throw new Error("Trailing records");
      container.tree = root;
      for (let i = 0;i < mounts.length; i++) {
        let m = mounts[i];
        let found = ctx.mount(m.container, m.target, m.from, enc.sets[m.set]);
        let set = found && found.nodeSet;
        if (!found || !set)
          throw new Error(`No parser for nested node set ${enc.sets[m.set]}`);
        sets[m.set] = set;
        let start = m.from + (m.overlay ? m.overlay[0].from : 0);
        container = { parser: found, tree: Tree.empty, from: start };
        pos = m.start;
        let inner = read(start);
        if (!(inner instanceof Tree))
          throw new Error("Mounted tree isn't a tree");
        container.tree = inner;
        let props = Object.assign(Object.create(null), m.target.props);
        props[propId(NodeProp.mounted)] = new MountedTree(inner, m.overlay, found, m.bracketed);
        m.target.props = props;
      }
      for (let id of enc.released)
        this.objects.delete(id);
      return root;
    } catch (e) {
      for (let id of added)
        this.objects.delete(id);
      throw e;
    }
  }
  adopt(encoder) {
    for (let [id, obj] of encoder.known())
      this.objects.set(id, obj);
  }
  known() {
    return this.objects;
  }
}
var nests = new WeakMap;
function nestOf(wrapper) {
  let nest = nests.get(wrapper);
  if (nest === undefined) {
    nest = null;
    try {
      let base = { advance: () => null, parsedPos: 0, stopAt() {}, stoppedAt: null };
      let parse = wrapper(base, emptyInput, [], [{ from: 0, to: 0 }]);
      if (typeof parse.nest == "function")
        nest = parse.nest;
    } catch {}
    nests.set(wrapper, nest);
  }
  return nest;
}
function nestedParser(input) {
  return (container, target, from, fingerprint) => {
    let wrappers = container.parser.wrappers;
    if (!wrappers?.length)
      return null;
    let Node2 = Tree.empty.topNode.constructor;
    let cursor = new Node2(container.tree, container.from, 0, null).cursor(IterMode.IncludeAnonymous | IterMode.IgnoreMounts);
    if (!seek(cursor, target, from, from + target.length))
      return null;
    for (let i = wrappers.length - 1;i >= 0; i--) {
      let nest = nestOf(wrappers[i]);
      let found = nest && nest(cursor, input);
      let set = found && found.parser.nodeSet;
      if (set && setFingerprint(set) == fingerprint)
        return found.parser;
    }
    return null;
  };
}
function seek(cursor, target, from, to) {
  if (cursor.tree === target && cursor.from == from)
    return true;
  if (!cursor.firstChild())
    return false;
  do {
    if (cursor.from > from)
      break;
    if (cursor.to >= to && cursor.tree && seek(cursor, target, from, to))
      return true;
  } while (cursor.nextSibling());
  cursor.parent();
  return false;
}

// src/view/syntaxworker.ts
function syntaxWorker(create, options = {}) {
  let client = clients.get(create);
  if (!client)
    clients.set(create, client = new WorkerClient(create, options.timeout ?? 1e4));
  return syntaxWorkerFacet.of(client);
}
var clients = new WeakMap;
var syntaxWorkerFacet = Facet.define({
  combine: (values) => values.length ? values[0] : null
});
var VISIBLE_STEP = 1000;

class RemoteDocImpl {
  client;
  id;
  spec;
  decoder = new TreeDecoder;
  history = [];
  version = 0;
  treeVersion = -1;
  treeLen = 0;
  closed = false;
  sentVisible;
  constructor(client, id, spec) {
    this.client = client;
    this.id = id;
    this.spec = spec;
    this.sentVisible = spec.visible;
  }
  get owed() {
    if (this.closed)
      return false;
    let doc = this.history[this.history.length - 1].doc;
    return doc.length > 0 && !(this.treeVersion == this.version && this.treeLen >= doc.length);
  }
  edit(changes, doc) {
    if (this.closed)
      return;
    this.version++;
    this.history.push({ version: this.version, doc, changes });
    this.client.post({ t: "edit", id: this.id, version: this.version, changes: changes.toJSON() });
  }
  visible(to) {
    if (this.closed || Math.abs(to - this.sentVisible) < VISIBLE_STEP)
      return;
    this.sentVisible = to;
    this.client.post({ t: "visible", id: this.id, to });
  }
  close() {
    if (this.closed)
      return;
    this.closed = true;
    this.client.close(this);
  }
  receive(m) {
    if (this.closed)
      return;
    let i = this.history.findIndex((h) => h.version == m.version);
    if (i < 0)
      return this.fail(`Tree for unknown version ${m.version}`);
    let base = this.history[i], parser = this.spec.parser;
    let set = parser.nodeSet, fp = setFingerprint(set);
    let tree;
    try {
      tree = this.decoder.decode(m.tree, parser, { set: (f) => f == fp ? set : null, mount: nestedParser(new DocInput(base.doc)) });
    } catch (e) {
      return this.fail(`Couldn't decode its tree: ${e}`);
    }
    let since = null;
    for (let j = i + 1;j < this.history.length; j++)
      since = since ? since.compose(this.history[j].changes) : this.history[j].changes;
    this.history.splice(0, i);
    this.treeVersion = m.version;
    this.treeLen = m.len;
    this.spec.onTree(tree, m.len, base.doc, since);
  }
  fail(reason, warn = true) {
    if (this.closed)
      return;
    this.close();
    if (warn)
      console.warn(`canvas-view: the syntax worker can't parse a document, parsing it on the main thread instead. ${reason}`);
    this.spec.onFail(reason);
  }
}

class WorkerClient {
  create;
  worker = null;
  status = "idle";
  queue = [];
  docs = new Map;
  nextId = 1;
  quiet = 0;
  timer = null;
  tick;
  limit;
  constructor(create, timeout) {
    this.create = create;
    this.tick = Math.min(1000, Math.max(10, timeout / 5));
    this.limit = Math.ceil(timeout / this.tick);
  }
  get dead() {
    return this.status == "dead";
  }
  open(spec) {
    if (this.status == "idle")
      this.start();
    if (this.status == "dead")
      return null;
    let doc = new RemoteDocImpl(this, this.nextId++, spec);
    let seed = null, text = spec.doc, seedLen = 0;
    if (spec.seed) {
      try {
        let encoder = new TreeEncoder;
        seed = encoder.encode(spec.seed.tree, spec.parser.nodeSet);
        doc.decoder.adopt(encoder);
        text = spec.seed.doc;
        seedLen = spec.seed.len;
      } catch {
        seed = null;
      }
    }
    doc.history.push({ version: 0, doc: text, changes: null });
    this.docs.set(doc.id, doc);
    this.post({
      t: "open",
      id: doc.id,
      lang: spec.lang,
      fp: parserFingerprint(spec.parser),
      text: text.toString(),
      version: 0,
      visible: spec.visible,
      seed,
      seedLen
    }, seed ? transferables(seed) : []);
    if (seed && spec.since && text !== spec.doc)
      doc.edit(spec.since, spec.doc);
    this.watch();
    return this.dead ? null : doc;
  }
  post(message, transfer = []) {
    if (this.status == "starting")
      this.queue.push({ message, transfer });
    else if (this.status == "ready") {
      try {
        this.worker.postMessage(message, transfer);
      } catch (e) {
        this.fail(`Couldn't post to it: ${e}`);
      }
    }
    if (message.t != "close")
      this.watch();
  }
  close(doc) {
    if (this.docs.get(doc.id) != doc)
      return;
    this.docs.delete(doc.id);
    this.post({ t: "close", id: doc.id });
  }
  start() {
    this.status = "starting";
    try {
      let worker = this.create();
      worker.addEventListener("message", (e) => this.receive(e.data));
      worker.addEventListener("error", (e) => this.fail(e?.message ? `It reported an error: ${e.message}` : "It didn't load or threw an error"));
      worker.addEventListener("messageerror", () => this.fail("A message couldn't be read"));
      worker.start?.();
      this.worker = worker;
      worker.postMessage({ t: "hello", protocol: SYNTAX_PROTOCOL }, []);
    } catch (e) {
      this.fail(`Couldn't create it: ${e}`);
      return;
    }
    this.watch();
  }
  receive(m) {
    if (this.status == "dead")
      return;
    this.quiet = 0;
    try {
      if (m.t == "hello") {
        if (m.protocol != SYNTAX_PROTOCOL)
          return this.fail(`It speaks protocol ${m.protocol}, not ${SYNTAX_PROTOCOL}`);
        if (this.status != "starting")
          return;
        this.status = "ready";
        let queue = this.queue;
        this.queue = [];
        for (let { message, transfer } of queue)
          this.post(message, transfer);
      } else if (m.t == "tree") {
        this.docs.get(m.id)?.receive(m);
      } else if (m.t == "unsupported") {
        this.docs.get(m.id)?.fail(m.reason, false);
      } else if (m.t == "error") {
        if (m.id == null)
          this.fail(m.message);
        else
          this.docs.get(m.id)?.fail(m.message);
      }
    } catch (e) {
      this.fail(`Its message couldn't be handled: ${e}`);
    }
  }
  watch() {
    if (this.timer != null || this.status == "dead" || this.status == "idle")
      return;
    this.quiet = 0;
    this.timer = setInterval(() => {
      let owed = this.status == "starting" || [...this.docs.values()].some((d) => d.owed);
      if (!owed) {
        clearInterval(this.timer);
        this.timer = null;
      } else if (++this.quiet >= this.limit) {
        this.fail(`No reply for ${this.limit * this.tick}ms`);
      }
    }, this.tick);
  }
  fail(reason) {
    if (this.status == "dead")
      return;
    this.status = "dead";
    if (this.timer != null)
      clearInterval(this.timer);
    this.timer = null;
    this.queue = [];
    try {
      this.worker?.terminate?.();
    } catch {}
    this.worker = null;
    console.warn(`canvas-view: the syntax worker failed, parsing on the main thread instead. ${reason}`);
    let docs = [...this.docs.values()];
    this.docs.clear();
    for (let doc of docs)
      doc.fail(reason, false);
  }
}

// src/view/syntax.ts
var WINDOW_LINES = 128;
var WINDOW_LEAD = 48;
var MAX_WINDOWS = 24;
var MAX_CACHED_LINES = 4000;
var PARSE_AHEAD = 400000;
var SCROLL_AHEAD = 30000;
var WINDOW_GAP = 30000;
var MIXED_WINDOW_GAP = 400000;
var MIXED_STAGE_AHEAD = 3000;
var VISIBLE_BUDGET = 40;
var URGENT_BUDGET = 40;
var CLOCK_EVERY = 8;
var STABLE_MARGIN = 2000;
var treeCache = new WeakMap;
var defaultScheduler = (() => {
  if (typeof MessageChannel == "undefined")
    return (cb) => setTimeout(cb, 0);
  let channel = new MessageChannel, queue = [];
  channel.port1.onmessage = () => queue.shift()?.();
  return (cb) => {
    queue.push(cb);
    channel.port2.postMessage(null);
  };
})();

class SyntaxDriver {
  highlighter;
  onUpdate;
  schedule;
  version = 0;
  parser = null;
  doc;
  tree = Tree2.empty;
  treeLen = 0;
  treeDoc = null;
  treeDocLen = 0;
  sinceTree = null;
  published = 0;
  treeSource = 1;
  fragments = [];
  parse = null;
  parsePending = null;
  windows = new Map;
  lines = new Map;
  classIds = new Map;
  classes = [];
  nextSource = 2;
  changed = null;
  editing = false;
  useCounter = 0;
  visibleFrom = 0;
  visibleTo = 0;
  scheduled = false;
  destroyed = false;
  worker = null;
  remote = null;
  remoteFailed = false;
  remoteStarted = false;
  budget = () => 8;
  scrolling = () => false;
  constructor(state, highlighter, onUpdate, schedule = defaultScheduler) {
    this.highlighter = highlighter;
    this.onUpdate = onUpdate;
    this.schedule = schedule;
    this.reset(state);
  }
  reset(state) {
    this.closeRemote();
    this.worker = state.facet(syntaxWorkerFacet);
    this.remoteFailed = false;
    this.parser = state.facet(language)?.parser ?? null;
    this.langName = state.facet(language)?.name ?? "";
    this.mixed = !!this.parser?.wrappers?.length;
    this.doc = state.doc;
    this.visibleTo = Math.min(this.visibleTo, this.doc.length);
    this.visibleFrom = Math.min(this.visibleFrom, this.visibleTo);
    this.tree = Tree2.empty;
    this.treeLen = 0;
    this.treeDoc = null;
    this.treeDocLen = 0;
    this.sinceTree = null;
    this.treeSource = this.nextSource++;
    this.fragments = [];
    this.parse = null;
    this.parsePending = null;
    this.windows.clear();
    this.lines.clear();
    this.version++;
    this.noteChanged(0, this.doc.length);
    this.adoptExisting(state);
    this.kick();
  }
  adoptExisting(state) {
    if (!this.parser)
      return;
    let best = null;
    let cached = treeCache.get(this.doc);
    if (cached && cached.parser == this.parser)
      best = cached;
    let field = this.stateTree(state);
    if (field && (!best || field.len > best.len))
      best = field;
    if (!best || !best.len)
      return;
    this.fragments = TreeFragment.addTree(best.tree, [], best.len < this.doc.length);
    this.publish(best.tree, best.len);
  }
  stateTree(state) {
    if (state.facet(language)?.parser != this.parser)
      return null;
    let field = state.field(Language.state, false);
    if (!field?.tree)
      return null;
    return { tree: field.tree, len: Math.min(field.context?.treeLen ?? field.tree.length, field.tree.length, state.doc.length) };
  }
  setHighlighter(h) {
    this.highlighter = h;
    this.lines.clear();
    this.treeSource = this.nextSource++;
    this.version++;
    this.noteChanged(0, this.doc.length);
  }
  get hasLanguage() {
    return !!this.parser;
  }
  get visibleEnd() {
    return this.visibleTo;
  }
  canonicalTree(doc) {
    if (this.treeDoc !== doc || !this.parser || !this.treeLen)
      return null;
    return { tree: this.tree, len: this.treeLen, id: this.published, parser: this.parser };
  }
  get windowGap() {
    return this.mixed ? MIXED_WINDOW_GAP : WINDOW_GAP;
  }
  mixed = false;
  langName = "";
  get copyable() {
    return !!this.parser?.nodeSet;
  }
  update(state, changes) {
    let parser = state.facet(language)?.parser ?? null;
    if (parser != this.parser)
      return this.reset(state);
    let worker = state.facet(syntaxWorkerFacet);
    if (worker != this.worker) {
      this.closeRemote();
      this.worker = worker;
      this.remoteFailed = false;
      this.kick();
    }
    if (!changes || changes.empty)
      return;
    this.editing = true;
    let oldDoc = this.doc;
    this.doc = state.doc;
    let ranges = [];
    changes.iterChangedRanges((fromA, toA, fromB, toB) => ranges.push({ fromA, toA, fromB, toB }));
    let firstChange = ranges[0].fromA;
    if (this.parse && this.mixed && (this.parsePending || this.treeLen < Math.min(this.visibleTo, oldDoc.length)))
      this.parsePending = this.parsePending ? this.parsePending.compose(changes) : changes;
    else if (this.parse)
      this.takeTree();
    let prevTree = this.tree, prevSource = this.treeSource, prevLen = this.treeLen;
    let base = this.treeDoc === oldDoc ? TreeFragment.addTree(this.tree, this.fragments, true) : this.fragments;
    this.fragments = TreeFragment.applyChanges(base, ranges);
    this.treeLen = Math.min(this.treeLen, firstChange);
    if (!this.parsePending)
      this.parse = null;
    let lastChange = ranges[ranges.length - 1].toA, delta = changes.newLength - changes.length;
    let { edited, shifted } = this.mapWindows(changes, ranges, oldDoc.lines == this.doc.lines, delta);
    let sources = new Set([prevSource, ...edited.map((e) => e.source)]);
    let near = this.mapLines(changes, firstChange, lastChange, sources, shifted);
    if (this.parser) {
      this.visibleTo = Math.min(this.doc.length, changes.mapPos(this.visibleTo, 1));
      this.visibleFrom = Math.min(this.visibleFrom, this.visibleTo);
      let windowed = this.visibleFrom > this.treeLen + this.windowGap;
      if (!this.adoptStateTree(state) && !windowed)
        this.workCanonical(performance.now() + 6, this.visibleTo);
      this.keepReused(near, prevSource, prevTree, prevLen, this.tree, this.treeSource, this.treeLen, 0, delta);
      let end = performance.now() + 6;
      for (let { window: w, tree, source } of edited)
        if (this.workWindow(w, end) && tree && w.from <= firstChange)
          this.keepReused(near, source, tree, w.to - delta, w.tree, w.source, w.to, w.from, delta);
    }
    if (this.treeDoc && this.treeDoc !== this.doc)
      this.sinceTree = this.sinceTree ? this.sinceTree.compose(changes) : changes;
    this.remote?.edit(changes, this.doc);
    this.version++;
    this.noteChanged(ranges[0].fromB, this.doc.length);
    this.editing = false;
    this.kick();
  }
  mapWindows(changes, ranges, sameLines, delta) {
    let first = ranges[0].fromA, last = ranges[ranges.length - 1].toA;
    let edited = [], shifted = new Set;
    for (let [k, w] of this.windows) {
      if (w.to < first)
        continue;
      let after = w.from > last;
      if (!sameLines || !after && (w.from > first || w.to < last)) {
        this.windows.delete(k);
        continue;
      }
      if (after)
        w.from += delta;
      w.to += delta;
      if (w.parse) {
        w.pending = w.pending ? w.pending.compose(changes) : changes;
        edited.push({ window: w, tree: null, source: w.source });
      } else if (after) {
        shifted.add(w.source);
      } else {
        let fragments = TreeFragment.applyChanges([new TreeFragment(w.from, w.to - delta, w.tree, -w.from)], ranges);
        edited.push({ window: w, tree: w.tree, source: w.source });
        w.tree = null;
        w.source = -1 - this.nextSource++;
        this.startWindowParse(w, fragments);
      }
    }
    return { edited, shifted };
  }
  startWindowParse(w, fragments) {
    w.parseFrom = w.from;
    w.parseTo = w.to;
    w.pending = null;
    w.parse = this.parser.startParse(new DocInput2(this.doc), fragments, [{ from: w.from, to: w.to }]);
  }
  mapLines(changes, firstChange, lastChange, sources, shifted) {
    let next = new Map, near = [];
    for (let entry of this.lines.values()) {
      let from = changes.mapPos(entry.from, 1, MapMode.TrackDel);
      if (from == null)
        continue;
      let line = this.doc.lineAt(from);
      if (line.from != from || line.text != entry.text)
        continue;
      let end = entry.from + entry.text.length, unchanged = end < firstChange, after = entry.from >= lastChange;
      let isNear = sources.has(entry.source) && entry.from <= this.visibleTo && end >= this.visibleFrom && (unchanged || after);
      let keep = isNear ? false : unchanged || after && shifted.has(entry.source);
      let mapped = { from, text: line.text, runs: entry.runs, source: keep ? entry.source : -1 };
      next.set(line.number, mapped);
      if (isNear)
        near.push({ line: mapped, source: entry.source, after });
    }
    this.lines = next;
    near.sort((a, b) => a.line.from - b.line.from);
    return near;
  }
  keepReused(lines, source, prev, prevLen, tree, treeSource, len, offset, delta) {
    let until = -1, untilAfter = -1;
    for (let { line, source: s, after } of lines) {
      if (s != source)
        continue;
      let from = line.from - offset, to = from + line.text.length, d = after ? delta : 0;
      if (to + offset > len || to - d + offset > prevLen)
        continue;
      if (after) {
        if (to > untilAfter && (untilAfter = reusedUntil(prev, tree, from, to, d)) < 0)
          continue;
      } else {
        if (to > until && (until = reusedUntil(prev, tree, from, to, 0)) < 0)
          continue;
      }
      line.source = treeSource;
    }
  }
  setVisible(from, to) {
    if (from == this.visibleFrom && to == this.visibleTo)
      return;
    this.visibleFrom = from;
    this.visibleTo = to;
    this.remote?.visible(to);
    this.kick();
  }
  kick() {
    if (this.scheduled || this.destroyed || !this.parser)
      return;
    this.scheduled = true;
    this.schedule(this.run);
  }
  run = () => {
    this.scheduled = false;
    if (this.destroyed || !this.parser)
      return;
    let scrolling = this.scrolling();
    let budget = !scrolling && this.treeLen < Math.min(this.visibleTo, this.doc.length) ? Math.max(this.budget(), URGENT_BUDGET) : this.budget();
    let end = performance.now() + budget;
    let changed = false;
    if (!this.remote && this.worker && !this.remoteFailed && !this.worker.dead && this.treeLen < this.doc.length && this.copyable)
      this.openRemote();
    if (this.visibleFrom > this.treeLen + this.windowGap)
      changed = this.workWindows(end) || changed;
    if (performance.now() < end) {
      let target = this.remote ? this.screenTarget() : Math.min(this.doc.length, this.visibleTo + (scrolling ? SCROLL_AHEAD : PARSE_AHEAD));
      if (this.treeLen < target)
        changed = this.workCanonical(end, target) || changed;
    }
    if (changed) {
      this.version++;
      this.onUpdate();
    }
    if (!this.needsWork())
      return;
    if (!scrolling)
      this.kick();
    else if (this.urgent())
      this.kickAfterFrame();
    else
      this.kickLater(120);
  };
  workVisible() {
    if (!this.parser || this.destroyed || this.scrolling())
      return;
    let to = Math.min(this.visibleTo, this.doc.length);
    if (this.treeLen >= to || this.visibleFrom > this.treeLen + this.windowGap)
      return;
    if (this.workCanonical(performance.now() + VISIBLE_BUDGET, to))
      this.version++;
  }
  urgent() {
    let target = Math.min(this.doc.length, this.visibleTo + SCROLL_AHEAD);
    if (this.visibleFrom > this.treeLen + this.windowGap)
      return this.windowsNeeded().some((i) => !this.windows.get(i)?.tree);
    return this.treeLen < (this.remote ? this.screenTarget() : target);
  }
  openRemote() {
    let seed = this.treeDoc && this.treeDocLen ? { tree: this.tree, len: this.treeDocLen, doc: this.treeDoc } : null;
    let remote = null;
    this.remoteStarted = false;
    remote = this.worker.open({
      parser: this.parser,
      lang: this.langName,
      doc: this.doc,
      visible: this.visibleTo,
      seed,
      since: seed && this.treeDoc !== this.doc ? this.sinceTree : null,
      onTree: (tree, len, doc, since) => {
        if (this.remote != remote)
          return;
        this.remoteStarted = true;
        this.remoteTree(tree, len, doc, since);
      },
      onFail: () => {
        if (this.remote != remote)
          return;
        this.remote = null;
        this.remoteFailed = true;
        this.kick();
      }
    });
    if (!this.remoteFailed)
      this.remote = remote;
    if (!remote)
      this.remoteFailed = true;
  }
  closeRemote() {
    let remote = this.remote;
    this.remote = null;
    remote?.close();
  }
  remoteTree(tree, len, doc, since) {
    if (this.destroyed || !this.parser)
      return;
    let ranges = since ? changedRanges(since) : [];
    let valid = ranges.length ? Math.min(len, ranges[0].fromA) : len;
    if (valid <= this.treeLen)
      return;
    this.parse = null;
    this.parsePending = null;
    let fragments = TreeFragment.addTree(tree, [], len < doc.length);
    this.fragments = ranges.length ? TreeFragment.applyChanges(fragments, ranges) : fragments;
    this.publish(tree, valid, doc, len, ranges.length ? since : null);
    this.version++;
    this.onUpdate();
    this.kick();
  }
  kickAfterFrame() {
    if (this.scheduled || this.destroyed || !this.parser)
      return;
    this.scheduled = true;
    requestAnimationFrame(() => setTimeout(this.run, 0));
  }
  kickLater(ms) {
    if (this.scheduled || this.destroyed || !this.parser)
      return;
    this.scheduled = true;
    setTimeout(this.run, ms);
  }
  screenTarget() {
    let ahead = Math.min(this.doc.length, this.visibleTo + SCROLL_AHEAD);
    if (!this.remoteStarted && !this.mixed)
      return ahead;
    return this.treeLen < Math.min(this.visibleTo, this.doc.length) ? ahead : 0;
  }
  needsWork() {
    let target = this.remote ? this.screenTarget() : Math.min(this.doc.length, this.visibleTo + PARSE_AHEAD);
    if (this.treeLen < target)
      return true;
    return this.visibleFrom > this.treeLen + this.windowGap && this.windowsNeeded().some((i) => !this.windows.get(i)?.tree);
  }
  adoptStateTree(state) {
    let found = this.stateTree(state);
    if (!found)
      return false;
    let { tree, len } = found;
    if (len < Math.min(this.visibleTo, this.doc.length) || len <= this.treeLen)
      return false;
    this.parse = null;
    this.parsePending = null;
    this.fragments = TreeFragment.addTree(tree, [], len < this.doc.length);
    this.publish(tree, len);
    return true;
  }
  workCanonical(end, target) {
    if (this.mixed)
      return this.workMixed(end, target);
    let parser = this.parser;
    if (!this.parse) {
      this.parse = parser.startParse(new DocInput2(this.doc), this.fragments);
    }
    for (let steps = 1;; steps++) {
      let done = this.parse.advance();
      if (done) {
        this.publish(done, this.doc.length);
        this.fragments = TreeFragment.addTree(done);
        this.parse = null;
        return true;
      }
      let pos = this.parse.parsedPos;
      if (pos >= target) {
        if (pos <= this.treeLen)
          return false;
        this.takeTree();
        return true;
      }
      if (steps % CLOCK_EVERY == 0 && performance.now() > end) {
        let gain = pos - this.treeLen;
        if (gain > 0 && (this.treeLen < this.visibleTo && pos > this.visibleFrom || gain > 1e5)) {
          this.takeTree();
          return true;
        }
        return false;
      }
    }
  }
  workMixed(end, target) {
    let stage = this.treeLen < this.visibleTo ? Math.min(target, this.visibleTo + MIXED_STAGE_AHEAD) : target;
    if (!this.parse) {
      if (this.treeLen >= stage)
        return false;
      this.parse = this.parser.startParse(new DocInput2(this.doc), this.fragments);
    }
    let parse = this.parse;
    if (!this.parsePending && stage < this.doc.length && (parse.stoppedAt == null || parse.stoppedAt > stage))
      parse.stopAt(stage);
    for (let steps = 1;; steps++) {
      let done = parse.advance();
      if (done && this.parsePending) {
        let pending = this.parsePending, ranges = [];
        pending.iterChangedRanges((fromA, toA, fromB, toB) => ranges.push({ fromA, toA, fromB, toB }));
        let len = Math.min(parse.stoppedAt ?? pending.length, pending.length);
        this.fragments = TreeFragment.applyChanges(TreeFragment.addTree(done, [], len < pending.length), ranges);
        this.parsePending = null;
        parse = this.parse = this.parser.startParse(new DocInput2(this.doc), this.fragments);
        if (stage < this.doc.length)
          parse.stopAt(stage);
        continue;
      }
      if (done) {
        let len = Math.min(parse.stoppedAt ?? this.doc.length, this.doc.length);
        this.parse = null;
        if (len <= this.treeLen)
          return false;
        this.publish(done, len);
        this.fragments = TreeFragment.addTree(done, this.fragments, len < this.doc.length);
        return true;
      }
      if (steps % CLOCK_EVERY == 0 && performance.now() > end)
        return false;
    }
  }
  takeTree() {
    let parse = this.parse;
    if (!parse)
      return;
    if (this.mixed) {
      this.parse = null;
      this.parsePending = null;
      return;
    }
    let pos = parse.parsedPos;
    if (pos < this.treeLen)
      return;
    if (parse.stoppedAt == null || parse.stoppedAt > pos)
      parse.stopAt(pos);
    let tree;
    while (!(tree = parse.advance())) {}
    this.publish(tree, pos);
    this.fragments = TreeFragment.addTree(tree, this.fragments, true);
    this.parse = null;
  }
  publish(tree, len, doc = this.doc, docLen = len, since = null) {
    let oldSource = this.treeSource;
    let stable = Math.max(0, Math.min(this.treeLen, len) - STABLE_MARGIN);
    this.tree = tree;
    this.treeLen = len;
    this.treeDoc = doc;
    this.treeDocLen = docLen;
    this.sinceTree = since;
    this.published++;
    this.treeSource = this.nextSource++;
    for (let e of this.lines.values())
      if (e.source == oldSource && e.from + e.text.length < stable)
        e.source = this.treeSource;
    this.noteChanged(stable, len);
  }
  noteChanged(from, to) {
    let c = this.changed;
    let other = this.editing ? -1 : from;
    if (!c)
      this.changed = { from, to, other };
    else {
      c.from = Math.min(c.from, from);
      c.to = Math.max(c.to, to);
      if (other >= 0)
        c.other = c.other < 0 ? other : Math.min(c.other, other);
    }
  }
  takeChanged() {
    let c = this.changed;
    this.changed = null;
    return c;
  }
  windowsNeeded() {
    let first = this.doc.lineAt(this.visibleFrom).number, last = this.doc.lineAt(this.visibleTo).number;
    let out = [];
    for (let i = Math.floor((first - 1) / WINDOW_LINES);i <= Math.floor((last - 1) / WINDOW_LINES); i++)
      out.push(i);
    return out;
  }
  workWindows(end) {
    let changed = false;
    for (let index of this.windowsNeeded()) {
      let w = this.windows.get(index);
      if (!w) {
        let firstLine = Math.max(1, index * WINDOW_LINES + 1 - WINDOW_LEAD);
        let lastLine = Math.min(this.doc.lines, (index + 1) * WINDOW_LINES);
        let from = this.doc.line(firstLine).from, to = this.doc.line(lastLine).to;
        w = {
          index,
          source: -1 - this.nextSource++,
          from,
          to,
          parse: null,
          parseFrom: from,
          parseTo: to,
          pending: null,
          tree: null,
          used: ++this.useCounter
        };
        this.startWindowParse(w, []);
        this.evictWindows();
        this.windows.set(index, w);
      }
      w.used = ++this.useCounter;
      if (w.tree)
        continue;
      if (this.workWindow(w, end))
        changed = true;
      else
        return changed;
    }
    return changed;
  }
  workWindow(w, end) {
    for (let steps = 1;w.parse; steps++) {
      let done = w.parse.advance();
      if (done && w.pending) {
        let ranges = [];
        w.pending.iterChangedRanges((fromA, toA, fromB, toB) => ranges.push({ fromA, toA, fromB, toB }));
        this.startWindowParse(w, TreeFragment.applyChanges([new TreeFragment(w.parseFrom, w.parseTo, done, -w.parseFrom)], ranges));
      } else if (done) {
        w.tree = done;
        w.parse = null;
        this.noteChanged(w.from, w.to);
        return true;
      }
      if (steps % CLOCK_EVERY == 0 && performance.now() > end)
        return false;
    }
    return !!w.tree;
  }
  evictWindows() {
    if (this.windows.size < MAX_WINDOWS)
      return;
    let oldest = null;
    for (let w of this.windows.values())
      if (!oldest || w.used < oldest.used)
        oldest = w;
    if (oldest)
      this.windows.delete(oldest.index);
  }
  classId(cls) {
    let id = this.classIds.get(cls);
    if (id == null) {
      id = this.classes.length;
      this.classes.push(cls);
      this.classIds.set(cls, id);
    }
    return id;
  }
  runsFor(first, last, out, trim = true) {
    let doc = this.doc;
    if (!this.parser) {
      for (let n2 = first;n2 <= last; n2++)
        out(n2, null, true);
      return;
    }
    let n = first;
    while (n <= last) {
      let line = doc.line(n);
      let cached = this.lines.get(n);
      let source = null;
      if (line.to <= this.treeLen) {
        source = { tree: this.tree, id: this.treeSource, to: this.treeLen, offset: 0 };
      } else {
        let w = this.windows.get(Math.floor((n - 1) / WINDOW_LINES));
        if (w?.tree && line.from >= w.from && line.to <= w.to)
          source = { tree: w.tree, id: w.source, to: w.to, offset: w.from };
      }
      if (source && current(cached, line, source.id)) {
        out(n, cached.runs, source.id >= 0);
        n++;
        continue;
      }
      if (!source) {
        let stale = cached && cached.text === line.text ? cached.runs : null;
        out(n, stale, false);
        n++;
        continue;
      }
      let end = n, endLine = line;
      while (end < last) {
        let next = doc.line(end + 1);
        if (next.to > source.to || current(this.lines.get(end + 1), next, source.id))
          break;
        end++;
        endLine = next;
      }
      this.highlightBatch(source.tree, source.id, source.offset, line.from, endLine.to, n);
      for (let k = n;k <= end; k++)
        out(k, this.lines.get(k).runs, source.id >= 0);
      n = end + 1;
    }
    if (trim)
      this.trimLines(first, last);
  }
  highlightBatch(tree, sourceId, offset, from, to, firstLine) {
    let doc = this.doc;
    let lineNo = firstLine, line = doc.line(lineNo);
    let runs = [];
    let flush = () => {
      this.lines.set(lineNo, { from: line.from, text: line.text, runs, source: sourceId });
    };
    let { tree: sub, at, highlighters } = highlightRoot(tree, this.highlighter, from - offset, to - offset);
    offset += at;
    highlightTree(sub, highlighters, (start, end, cls) => {
      let id = this.classId(cls);
      start += offset;
      end += offset;
      for (;; ) {
        while (start > line.to) {
          flush();
          runs = [];
          line = doc.line(++lineNo);
        }
        let stop = Math.min(end, line.to);
        if (stop > start)
          runs.push(start - line.from, stop - line.from, id);
        if (end <= line.to)
          break;
        start = line.to + 1;
      }
    }, from - offset, to - offset);
    for (;; ) {
      flush();
      if (line.to >= to || lineNo >= doc.lines)
        break;
      runs = [];
      line = doc.line(++lineNo);
    }
  }
  trimLines(first, last) {
    if (this.lines.size <= MAX_CACHED_LINES)
      return;
    let keepFrom = first - MAX_CACHED_LINES / 4, keepTo = last + MAX_CACHED_LINES / 4;
    for (let k of this.lines.keys())
      if (k < keepFrom || k > keepTo)
        this.lines.delete(k);
  }
  get progress() {
    return {
      treeLen: this.treeLen,
      docLength: this.doc.length,
      windows: this.windows.size,
      parsing: !!this.parse,
      worker: !!this.remote
    };
  }
  destroy() {
    this.destroyed = true;
    this.closeRemote();
    if (this.parser && this.treeDoc === this.doc && this.treeLen) {
      let kept = treeCache.get(this.doc);
      if (!kept || kept.parser != this.parser || kept.len < this.treeLen)
        treeCache.set(this.doc, { parser: this.parser, tree: this.tree, len: this.treeLen });
    }
  }
}
function changedRanges(changes) {
  let ranges = [];
  changes.iterChangedRanges((fromA, toA, fromB, toB) => ranges.push({ fromA, toA, fromB, toB }));
  return ranges;
}
function current(cached, line, source) {
  return cached != null && cached.source == source && cached.from == line.from && cached.text === line.text;
}
function reusedUntil(prev, next, from, to, delta) {
  let path = [], node = next, at = 0;
  for (;; ) {
    if (!node.type.isAnonymous)
      path.push(node.type);
    let inner = null;
    for (let i = 0;i < node.children.length; i++) {
      let child = node.children[i], start = at + node.positions[i];
      if (start > from)
        break;
      if (start + child.length < to)
        continue;
      if (child instanceof Tree2 && !child.prop(NodeProp2.mounted)) {
        if (heldAt(prev, child, start - delta, path))
          return start + child.length;
        inner = child;
        at = start;
      }
      break;
    }
    if (!inner)
      return -1;
    node = inner;
  }
}
function heldAt(prev, target, pos, path) {
  let node = prev, at = 0, depth = 0, end = pos + target.length;
  for (;; ) {
    if (!node.type.isAnonymous && path[depth++] !== node.type)
      return false;
    let inner = null;
    for (let i = 0;i < node.children.length; i++) {
      let child = node.children[i], start = at + node.positions[i];
      if (start > pos)
        break;
      if (child === target)
        return start == pos && depth == path.length;
      if (start + child.length < end || !(child instanceof Tree2))
        continue;
      inner = child;
      at = start;
      break;
    }
    if (!inner)
      return false;
    node = inner;
  }
}
function highlightRoot(tree, highlighter, from, to) {
  let all = Array.isArray(highlighter) ? highlighter : [highlighter];
  let highlighters = all.filter((h) => !h.scope || h.scope(tree.type));
  let at = 0, sub = tree;
  if (!tree.prop(NodeProp2.mounted) && !getStyleTags(tree.topNode)) {
    descend:
      for (;; ) {
        for (let i = 0;i < sub.children.length; i++) {
          let child = sub.children[i], start = at + sub.positions[i];
          if (start > from)
            break;
          if (child instanceof Tree2 && child.type.isAnonymous && start + child.length >= to && !child.prop(NodeProp2.mounted)) {
            sub = child;
            at = start;
            continue descend;
          }
        }
        break;
      }
  }
  return { tree: sub, at, highlighters };
}

// src/view/brackets.ts
var darkRainbow = ["#e5c07b", "#c678dd", "#56b6c2", "#61afef", "#98c379", "#d19a66"];
var lightRainbow = ["#795e26", "#af00db", "#005cc5", "#008000", "#b15c00", "#267f99"];
var LOOK_BEHIND = 24000;
var REPARSE_BEFORE = 2000;
var MAX_PENDING = 1000;

class RainbowBrackets {
  colors;
  depth = new Map;
  brackets = new Map;
  tree = null;
  skipTypes = new Map;
  pending = null;
  constructor(colors) {
    this.colors = colors;
  }
  invalidateFrom(n) {
    for (let k of this.depth.keys())
      if (k > n)
        this.depth.delete(k);
    for (let k of this.brackets.keys())
      if (k >= n)
        this.brackets.delete(k);
    if (this.pending && this.pending.from + this.pending.depths.length > n)
      this.pending = null;
  }
  mapEdit(changes, oldDoc, doc, tree, treeLen) {
    let firstA = -1, lastA = 0;
    changes.iterChangedRanges((fromA, toA) => {
      if (firstA < 0)
        firstA = fromA;
      lastA = toA;
    });
    if (firstA < 0)
      return;
    let first = oldDoc.lineAt(Math.max(0, firstA - REPARSE_BEFORE)).number;
    let prev = this.tree, oldDepth = this.depth, oldBrackets = this.brackets;
    this.tree = tree;
    this.depth = new Map;
    this.brackets = new Map;
    for (let [k, d] of oldDepth)
      if (k <= first)
        this.depth.set(k, d);
    for (let [k, b] of oldBrackets)
      if (k < first)
        this.brackets.set(k, b);
    this.pending = null;
    if (!prev || !tree || prev == tree)
      return;
    for (let k = first, edited = oldDoc.lineAt(firstA).number, until2 = -1;k < edited; k++) {
      let line = oldDoc.line(k), list = oldBrackets.get(k);
      if (!list || !oldDepth.has(k + 1) || line.to > treeLen || line.to > until2 && (until2 = reusedUntil(prev, tree, line.from, line.to, 0)) < 0)
        break;
      this.brackets.set(k, list);
      this.depth.set(k + 1, oldDepth.get(k + 1));
    }
    let after = oldDoc.lineAt(lastA).number + 1, delta = changes.newLength - changes.length;
    let depths = [], brackets = [], until = -1, start = -1;
    for (let k = after;k <= oldDoc.lines && k < after + MAX_PENDING && oldDepth.has(k); k++) {
      let line = oldDoc.line(k), list = oldBrackets.get(k);
      let from = line.from + delta, to = line.to + delta;
      if (list && to <= treeLen && (to <= until || (until = reusedUntil(prev, tree, from, to, delta)) >= 0)) {
        if (start < 0)
          start = k;
        depths.push(oldDepth.get(k));
        brackets.push(list);
      } else if (start >= 0) {
        depths.push(oldDepth.get(k));
        break;
      }
    }
    if (start >= 0)
      this.pending = { from: start + doc.lines - oldDoc.lines, depths, brackets };
  }
  lineBrackets(doc, tree, treeLen, n) {
    if (!tree)
      return null;
    if (tree !== this.tree) {
      this.tree = tree;
    }
    let found = this.brackets.get(n);
    if (found)
      return found;
    let line = doc.line(n);
    if (line.to > treeLen)
      return null;
    if (this.brackets.size > 6000)
      this.trim(n);
    this.scan(doc, tree, n);
    return this.brackets.get(n) ?? null;
  }
  depthAt(doc, tree, treeLen, n) {
    if (!this.lineBrackets(doc, tree, treeLen, n))
      return null;
    return this.depth.get(n) ?? null;
  }
  trim(n) {
    for (let k of this.brackets.keys())
      if (Math.abs(k - n) > 2000)
        this.brackets.delete(k);
    for (let k of this.depth.keys())
      if (Math.abs(k - n) > 2000 && k % 256)
        this.depth.delete(k);
  }
  scan(doc, tree, target) {
    let start = target;
    while (start > 1 && !this.depth.has(start) && doc.line(target).from - doc.line(start - 1).from < LOOK_BEHIND)
      start--;
    let depth = this.depth.get(start) ?? 0;
    let last = Math.min(doc.lines, target + 200);
    let from = doc.line(start).from, to = doc.line(last).to;
    let lineNo = start, lineEnd = doc.line(start).to, lineFrom = from, out = [];
    this.depth.set(start, depth);
    let pending = this.pending, stop = false;
    if (pending && start >= pending.from)
      pending = this.pending = null;
    let advance = (pos) => {
      while (pos > lineEnd && lineNo < last) {
        this.brackets.set(lineNo, out);
        out = [];
        lineNo++;
        let l = doc.line(lineNo);
        lineFrom = l.from;
        lineEnd = l.to;
        this.depth.set(lineNo, depth);
        if (pending && lineNo == pending.from) {
          this.pending = null;
          if (depth == pending.depths[0]) {
            pending.depths.forEach((d, i) => this.depth.set(lineNo + i, d));
            pending.brackets.forEach((b, i) => this.brackets.set(lineNo + i, b));
            if (target < lineNo + pending.brackets.length) {
              stop = true;
              return;
            }
          }
          pending = null;
        }
      }
    };
    let n = this.colors.length;
    tree.iterate({
      from,
      to,
      enter: (node) => {
        if (stop)
          return false;
        let type = node.type;
        let skip = this.skipTypes.get(type.id);
        if (skip == null) {
          let name2 = type.name.toLowerCase();
          this.skipTypes.set(type.id, skip = /string|comment|regexp|regex/.test(name2));
        }
        if (skip)
          return false;
        let name = type.name;
        if (name.length != 1 || node.to - node.from != 1)
          return;
        let open = name == "(" || name == "[" || name == "{";
        if (!open && name != ")" && name != "]" && name != "}")
          return;
        advance(node.from);
        if (open) {
          out.push(node.from - lineFrom, depth % n);
          depth++;
        } else {
          depth = Math.max(0, depth - 1);
          out.push(node.from - lineFrom, depth % n);
        }
      }
    });
    if (stop)
      return;
    advance(to + 1);
    if (!stop)
      this.brackets.set(lineNo, out);
  }
}

// src/view/compat.ts
import {
  drawSelection,
  dropCursor,
  EditorView,
  gutters,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  highlightTrailingWhitespace,
  highlightWhitespace,
  lineNumbers,
  placeholder,
  scrollPastEnd,
  ViewPlugin,
  ViewUpdate
} from "@codemirror/view";
import { foldGutter, HighlightStyle, language as language2, syntaxHighlighting } from "@codemirror/language";
import { StyleModule } from "style-mod";
var domViews = new WeakMap;
var viewPluginFacet = (() => {
  let found = findProvider(ViewPlugin.define(() => ({})).extension, (p) => p.value && ("plugin" in p.value));
  if (!found)
    throw new Error("canvas-view: can't find CodeMirror's viewPlugin facet");
  return found.facet;
})();
var themeFacet = (() => {
  let found = findProvider(EditorView.theme({}), (p) => typeof p.value == "string");
  return found ? found.facet : null;
})();
var baseClasses = (() => {
  let ids = { base: "", light: "", dark: "" };
  let found = findProvider(EditorView.baseTheme({ "&": { "--cv": "base" }, "&light": { "--cv": "light" }, "&dark": { "--cv": "dark" } }), (p) => p.value instanceof StyleModule);
  let rules = found?.value?.rules ?? [];
  for (let rule of rules) {
    let m = /^\.([^\s{.,]+)\s*\{\s*--cv:\s*(\w+)/.exec(rule);
    if (m)
      ids[m[2]] = m[1];
  }
  return ids;
})();
function findProvider(ext, test) {
  let seen = new Set;
  let walk = (e) => {
    if (!e || typeof e != "object" || seen.has(e))
      return null;
    seen.add(e);
    if (Array.isArray(e)) {
      for (let x of e) {
        let r = walk(x);
        if (r)
          return r;
      }
      return null;
    }
    if (e.facet && "value" in e && test(e))
      return e;
    if (e.inner)
      return walk(e.inner);
    if (e.extension)
      return walk(e.extension);
    return null;
  };
  return walk(ext);
}
var replacedPlugins = (() => {
  let out = new Set;
  let collect = (e, seen = new Set) => {
    if (!e || typeof e != "object" || seen.has(e))
      return;
    seen.add(e);
    if (e instanceof ViewPlugin) {
      out.add(e);
      collect(e.baseExtensions, seen);
      return;
    }
    if (Array.isArray(e)) {
      for (let x of e)
        collect(x, seen);
      return;
    }
    if (e.facet == viewPluginFacet && e.value?.plugin)
      out.add(e.value.plugin);
    if (e.inner)
      collect(e.inner, seen);
    if (e.extension)
      collect(e.extension, seen);
  };
  let sources = [
    drawSelection,
    highlightActiveLine,
    highlightActiveLineGutter,
    lineNumbers,
    gutters,
    highlightSpecialChars,
    dropCursor,
    scrollPastEnd,
    highlightWhitespace,
    highlightTrailingWhitespace,
    () => placeholder("x"),
    foldGutter
  ];
  for (let source of sources) {
    try {
      collect(source());
    } catch {}
  }
  try {
    collect(syntaxHighlighting(HighlightStyle.define([])));
  } catch {}
  try {
    collect(language2.extensions);
  } catch {}
  return out;
})();
function pluginsOf(ext) {
  let out = new Set;
  let walk = (e, seen = new Set) => {
    if (!e || typeof e != "object" || seen.has(e))
      return;
    seen.add(e);
    if (e instanceof ViewPlugin) {
      out.add(e);
      return;
    }
    if (Array.isArray(e)) {
      for (let x of e)
        walk(x, seen);
      return;
    }
    if (e.facet == viewPluginFacet && e.value?.plugin)
      out.add(e.value.plugin);
    if (e.inner)
      walk(e.inner, seen);
    if (e.extension)
      walk(e.extension, seen);
  };
  try {
    walk(ext());
  } catch {}
  return out;
}
var nativeEquivalents = {
  whitespace: pluginsOf(highlightWhitespace),
  trailingWhitespace: pluginsOf(highlightTrailingWhitespace)
};
var canvasBaseTheme = EditorView.baseTheme({
  "&": { position: "relative", display: "flex", flexDirection: "column", boxSizing: "border-box" },
  ".cm-scroller": {
    flex: "1 1 0",
    minHeight: "0",
    position: "relative",
    overflow: "hidden",
    contain: "strict",
    lineHeight: 1.4
  },
  ".cm-panels": { boxSizing: "border-box", position: "relative", left: 0, right: 0, zIndex: 300 },
  "&light .cm-panels": { backgroundColor: "#f5f5f5", color: "black" },
  "&light .cm-panels-top": { borderBottom: "1px solid #ddd" },
  "&light .cm-panels-bottom": { borderTop: "1px solid #ddd" },
  "&dark .cm-panels": { backgroundColor: "#333338", color: "white" },
  ".cm-dialog": { padding: "2px 19px 4px 6px", position: "relative", "& label": { fontSize: "80%" } },
  ".cm-dialog-close": {
    position: "absolute",
    top: "3px",
    right: "4px",
    backgroundColor: "inherit",
    border: "none",
    font: "inherit",
    fontSize: "14px",
    padding: "0"
  },
  ".cm-button": { verticalAlign: "middle", color: "inherit", fontSize: "70%", padding: ".2em 1em", borderRadius: "1px" },
  "&light .cm-button": {
    backgroundImage: "linear-gradient(#eff1f5, #d9d9df)",
    border: "1px solid #888",
    "&:active": { backgroundImage: "linear-gradient(#b4b4b4, #d0d3d6)" }
  },
  "&dark .cm-button": {
    backgroundImage: "linear-gradient(#393939, #111)",
    border: "1px solid #888",
    "&:active": { backgroundImage: "linear-gradient(#111, #333)" }
  },
  ".cm-textfield": { verticalAlign: "middle", color: "inherit", fontSize: "70%", border: "1px solid silver", padding: ".2em .5em" },
  "&light .cm-textfield": { backgroundColor: "white" },
  "&dark .cm-textfield": { border: "1px solid #555", backgroundColor: "inherit" },
  ".cm-vimCursorLayer": { display: "none !important" }
});
var canvasBaseModule = findProvider(canvasBaseTheme, (p) => p.value instanceof StyleModule).value;
function themeClassesOf(state) {
  return baseClasses.base + " " + (state.facet(EditorView.darkTheme) ? baseClasses.dark : baseClasses.light) + (themeFacet ? " " + state.facet(themeFacet) : "");
}

class PluginHost {
  view;
  instances = [];
  specs = [];
  measures = [];
  mountedModules = null;
  classes = "";
  attrs = {};
  updating = false;
  specsVersion = 0;
  constructor(view, prev) {
    this.view = view;
    if (prev) {
      this.classes = prev.classes;
      this.attrs = prev.attrs;
    }
  }
  get isUpdating() {
    return this.updating;
  }
  uses(plugins) {
    return this.specs.some((s) => plugins.has(s.plugin));
  }
  init() {
    this.mountStyles();
    this.syncPlugins();
    this.syncEditorAttrs();
  }
  syncPlugins() {
    let specs = this.view.state.facet(viewPluginFacet);
    if (specs === this.specs)
      return null;
    let old = this.instances, next = [], kept = new Set;
    for (let spec of specs) {
      let known = old.find((i) => i.spec && i.spec.plugin == spec.plugin && i.spec.arg == spec.arg);
      if (known) {
        next.push(known);
        kept.add(known);
      } else
        next.push({ spec: replacedPlugins.has(spec.plugin) ? null : spec, value: null, mustUpdate: null });
    }
    for (let inst of old)
      if (!kept.has(inst))
        this.destroyInstance(inst);
    this.specs = specs;
    this.specsVersion++;
    this.instances = next;
    for (let inst of next)
      this.ensure(inst);
    return kept;
  }
  ensure(inst) {
    if (inst.value || !inst.spec)
      return inst;
    try {
      inst.value = inst.spec.plugin.create(this.view, inst.spec.arg);
    } catch (e) {
      this.log(e, "CodeMirror plugin crashed");
      inst.spec = inst.value = null;
    }
    return inst;
  }
  runUpdate(inst) {
    let update = inst.mustUpdate;
    inst.mustUpdate = null;
    if (!update || !inst.value?.update)
      return;
    try {
      inst.value.update(update);
    } catch (e) {
      this.log(e, "CodeMirror plugin crashed");
      try {
        inst.value.destroy?.();
      } catch {}
      inst.spec = inst.value = null;
    }
  }
  destroyInstance(inst) {
    try {
      inst.value?.destroy?.();
    } catch (e) {
      this.log(e, "CodeMirror plugin crashed");
    }
  }
  log(e, context) {
    let sink = this.view.state.facet(EditorView.exceptionSink);
    if (sink.length)
      sink[0](e);
    else
      console.error(context + ":", e);
  }
  makeUpdate(state, trs, flags = 0) {
    let update = ViewUpdate.create(this.view, state, trs);
    update.flags |= flags;
    return update;
  }
  update(update) {
    this.updating = true;
    try {
      let reconfigured = update.transactions.some((tr) => tr.reconfigured), kept = null;
      if (reconfigured) {
        this.mountStyles();
        kept = this.syncPlugins();
      }
      for (let inst of this.instances)
        if (!kept || kept.has(inst))
          inst.mustUpdate = update;
      for (let inst of this.instances)
        this.runUpdate(inst);
      this.syncEditorAttrs();
    } finally {
      this.updating = false;
    }
    for (let listener of this.view.state.facet(EditorView.updateListener)) {
      try {
        listener(update);
      } catch (e) {
        this.log(e, "update listener");
      }
    }
  }
  get(plugin) {
    for (let inst of this.instances) {
      if (inst.spec?.plugin != plugin)
        continue;
      this.ensure(inst);
      if (inst.mustUpdate)
        this.runUpdate(inst);
      return inst.value;
    }
    return null;
  }
  observe(type, event) {
    for (let inst of this.instances) {
      let obs = inst.spec?.plugin?.domEventObservers?.[type];
      if (obs && inst.value) {
        try {
          obs.call(inst.value, event, this.view);
        } catch (e) {
          this.log(e, "event observer");
        }
      }
    }
  }
  handle(type, event) {
    this.observe(type, event);
    for (let inst of this.instances) {
      let handler = inst.spec?.plugin?.domEventHandlers?.[type];
      if (handler && inst.value) {
        try {
          if (handler.call(inst.value, event, this.view) || event.defaultPrevented)
            return true;
        } catch (e) {
          this.log(e, "event handler");
        }
      }
    }
    return false;
  }
  requestMeasure(req) {
    if (req) {
      if (req.key != null) {
        let i = this.measures.findIndex((m) => m.key === req.key);
        if (i > -1) {
          this.measures[i] = req;
          this.view.requestFrame();
          return;
        }
      }
      this.measures.push(req);
    }
    this.view.requestFrame();
  }
  get hasMeasures() {
    return this.measures.length > 0;
  }
  runMeasures() {
    if (!this.measures.length)
      return;
    let reqs = this.measures;
    this.measures = [];
    let results = reqs.map((r) => {
      try {
        return r.read(this.view);
      } catch (e) {
        this.log(e, "measure");
        return null;
      }
    });
    reqs.forEach((r, i) => {
      if (r.write)
        try {
          r.write(results[i], this.view);
        } catch (e) {
          this.log(e, "measure");
        }
    });
  }
  get themeClasses() {
    return themeClassesOf(this.view.state);
  }
  mountStyles() {
    let modules = this.view.state.facet(EditorView.styleModule);
    if (modules === this.mountedModules)
      return;
    this.mountedModules = modules;
    let nonce = this.view.state.facet(EditorView.cspNonce);
    StyleModule.mount(this.view.dom.ownerDocument, modules.concat(canvasBaseModule).reverse(), nonce ? { nonce } : undefined);
  }
  syncEditorAttrs() {
    let dom = this.view.dom;
    let cls = "cm-editor " + this.themeClasses, attrs = {};
    for (let source of this.view.state.facet(EditorView.editorAttributes)) {
      let value = typeof source == "function" ? source(this.view) : source;
      if (!value)
        continue;
      for (let name in value) {
        if (name == "class")
          cls += " " + value[name];
        else
          attrs[name] = value[name];
      }
    }
    if (cls != this.classes) {
      for (let c of this.classes.split(" "))
        if (c && !cls.split(" ").includes(c))
          dom.classList.remove(c);
      for (let c of cls.split(" "))
        if (c)
          dom.classList.add(c);
      this.classes = cls;
    }
    for (let name in this.attrs)
      if (!(name in attrs))
        dom.removeAttribute(name);
    for (let name in attrs)
      if (this.attrs[name] != attrs[name])
        dom.setAttribute(name, attrs[name]);
    this.attrs = attrs;
  }
  focusEffects(focused) {
    let state = this.view.state, effects = [];
    for (let f of state.facet(EditorView.focusChangeEffect)) {
      let e = f(state, focused);
      if (e)
        effects.push(e);
    }
    return effects;
  }
  destroy() {
    for (let inst of this.instances)
      this.destroyInstance(inst);
    this.instances = [];
  }
}
function wantsLineWrapping(state, view) {
  for (let source of state.facet(EditorView.contentAttributes)) {
    let value = typeof source == "function" ? source(view) : source;
    if (value && typeof value.class == "string" && /(^|\s)cm-lineWrapping(\s|$)/.test(value.class))
      return true;
  }
  return false;
}

// src/view/csstheme.ts
import { EditorView as EditorView2 } from "@codemirror/view";

// src/view/cssresolve.ts
function splitTop(text, sep) {
  let out = [], depth = 0, quote = "", start = 0;
  for (let i = 0;i < text.length; i++) {
    let ch = text[i];
    if (quote) {
      if (ch == "\\")
        i++;
      else if (ch == quote)
        quote = "";
    } else if (ch == '"' || ch == "'")
      quote = ch;
    else if (ch == "(" || ch == "[")
      depth++;
    else if (ch == ")" || ch == "]")
      depth--;
    else if (ch == sep && depth <= 0) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out;
}
function words(value) {
  return splitTop(value.trim().replace(/\s+/g, " "), " ").filter(Boolean);
}
var lengthRe = /^[+-]?(\d*\.)?\d+([a-z%]*)$/i;
var lineStyles = new Set(["solid", "dashed", "dotted", "double", "groove", "ridge", "inset", "outset", "none", "hidden", "wavy"]);
var widthWords = new Set(["thin", "medium", "thick", "auto", "from-font"]);
var decorationLines = new Set(["underline", "line-through", "overline", "none", "blink"]);
var backgroundWords = new Set([
  "none",
  "repeat",
  "repeat-x",
  "repeat-y",
  "no-repeat",
  "space",
  "round",
  "scroll",
  "fixed",
  "local",
  "center",
  "top",
  "left",
  "right",
  "bottom",
  "border-box",
  "padding-box",
  "content-box",
  "cover",
  "contain",
  "auto",
  "/"
]);
function cssLength(value, em = 16) {
  let m = lengthRe.exec(value.trim());
  if (!m)
    return widthWords.has(value) ? value == "thin" ? 1 : value == "thick" ? 5 : 3 : null;
  let n = parseFloat(value), unit = m[2].toLowerCase();
  return unit == "" || unit == "px" ? n : unit == "em" || unit == "rem" ? n * em : unit == "pt" ? n * 4 / 3 : null;
}
function expand(prop, value, out) {
  out[prop] = value;
  if (prop == "background") {
    let color = "transparent";
    for (let w of words(splitTop(value, ",").pop())) {
      if (backgroundWords.has(w) || lengthRe.test(w) || /^(url|[a-z-]*gradient|image-set|image|cross-fade|element)\(/i.test(w))
        continue;
      color = w;
    }
    out["background-color"] = color;
  } else if (/^(border|outline)(-(top|right|bottom|left))?$/.test(prop)) {
    let color = "currentcolor", width = "medium", style = "none";
    for (let w of words(value)) {
      if (lineStyles.has(w))
        style = w;
      else if (lengthRe.test(w) || widthWords.has(w))
        width = w;
      else
        color = w;
    }
    for (let side of prop == "border" ? ["border-top", "border-right", "border-bottom", "border-left"] : [prop]) {
      out[side + "-color"] = color;
      out[side + "-width"] = width;
      out[side + "-style"] = style;
    }
  } else if (prop == "border-color" || prop == "border-width" || prop == "border-style") {
    let w = words(value), kind = prop.slice(6);
    let sides = [w[0], w[1] ?? w[0], w[2] ?? w[0], w[3] ?? w[1] ?? w[0]];
    ["top", "right", "bottom", "left"].forEach((side, i) => out[`border-${side}${kind}`] = sides[i]);
  } else if (prop == "text-decoration") {
    let line = [], style = "solid", color = "currentcolor";
    for (let w of words(value)) {
      if (decorationLines.has(w))
        line.push(w);
      else if (lineStyles.has(w))
        style = w;
      else if (!lengthRe.test(w) && !widthWords.has(w))
        color = w;
    }
    out["text-decoration-line"] = line.join(" ") || "none";
    out["text-decoration-style"] = style;
    out["text-decoration-color"] = color;
  }
}
function parseDeclarations(body) {
  let decls = {}, important = null;
  for (let d of splitTop(body, ";")) {
    let colon = d.indexOf(":");
    if (colon < 1)
      continue;
    let prop = d.slice(0, colon).trim(), value = d.slice(colon + 1).trim();
    if (!prop.startsWith("--"))
      prop = prop.toLowerCase();
    if (/!\s*important$/i.test(value))
      expand(prop, value.replace(/\s*!\s*important$/i, ""), important ??= {});
    else
      expand(prop, value, decls);
  }
  return { decls, important };
}
var classRe = /\.((?:[^\s.#:[\]>+~,*()\\{}]|\\.)+)/g;
function parseSelector(sel) {
  let parts = [], child = [], specificity = 0;
  let cur = null, pendingChild = false, i = 0, n = sel.length;
  let open = () => {
    if (!cur) {
      if (parts.length)
        child.push(pendingChild);
      pendingChild = false;
      parts.push(cur = []);
    }
    return cur;
  };
  while (i < n) {
    let ch = sel[i];
    if (ch == " " || ch == `
` || ch == "\t") {
      cur = null;
      i++;
    } else if (ch == ">") {
      if (!parts.length || pendingChild)
        return null;
      cur = null;
      pendingChild = true;
      i++;
    } else if (ch == "*") {
      open();
      i++;
    } else if (ch == ".") {
      let end = i + 1;
      while (end < n && !` 
	.#:[]>+~,*()\\`.includes(sel[end]))
        end++;
      if (end == i + 1 || sel[end] == "\\")
        return null;
      open().push(sel.slice(i + 1, end));
      specificity += 256;
      i = end;
    } else if (/[a-zA-Z]/.test(ch)) {
      let end = i + 1;
      while (end < n && /[\w-]/.test(sel[end]))
        end++;
      if (cur)
        return null;
      open().push("<" + sel.slice(i, end).toLowerCase());
      specificity += 1;
      i = end;
    } else
      return null;
  }
  if (!parts.length || pendingChild)
    return null;
  return { parts, child, specificity };
}
function parseCSS(text) {
  let rules = [], classes = new Set;
  let i = 0, n = text.length;
  while (i < n) {
    let open = text.indexOf("{", i);
    if (open < 0)
      break;
    let depth = 1, close = open + 1, quote = "";
    for (;close < n && depth; close++) {
      let ch = text[close];
      if (quote) {
        if (ch == "\\")
          close++;
        else if (ch == quote)
          quote = "";
      } else if (ch == '"' || ch == "'")
        quote = ch;
      else if (ch == "{")
        depth++;
      else if (ch == "}")
        depth--;
    }
    let prelude = text.slice(i, open).replace(/\/\*[^]*?\*\//g, "").trim();
    i = close;
    if (!prelude)
      continue;
    let mentions = prelude[0] == "@" ? text.slice(open, close) : prelude;
    for (let m;m = classRe.exec(mentions); )
      classes.add(m[1]);
    if (prelude[0] == "@")
      continue;
    let parsed = null;
    for (let sel of splitTop(prelude, ",")) {
      let s = parseSelector(sel.trim());
      if (!s)
        continue;
      parsed ??= parseDeclarations(text.slice(open + 1, close - 1).replace(/\/\*[^]*?\*\//g, ""));
      rules.push({ ...s, order: 0, decls: parsed.decls, important: parsed.important });
    }
  }
  return { rules, classes };
}
var parsedModules = new WeakMap;
var parsedText = new Map;
function parseSource(source) {
  if (typeof source == "string") {
    let found2 = parsedText.get(source);
    if (!found2) {
      if (parsedText.size > 32)
        parsedText.clear();
      parsedText.set(source, found2 = parseCSS(source));
    }
    return found2;
  }
  let found = parsedModules.get(source);
  if (!found)
    parsedModules.set(source, found = parseCSS(source.getRules()));
  return found;
}
var models = new WeakMap;
function includes(element, part) {
  for (let token of part)
    if (!element.includes(token))
      return false;
  return true;
}
function matches(rule, path, j, i) {
  if (!includes(path[i], rule.parts[j]))
    return false;
  if (j == 0)
    return true;
  if (rule.child[j - 1])
    return i > 0 && matches(rule, path, j - 1, i - 1);
  for (let k = i - 1;k >= 0; k--)
    if (matches(rule, path, j - 1, k))
      return true;
  return false;
}
var empty = Object.freeze({});

class StyleSheetModel {
  byClass = new Map;
  classes = new Set;
  cache = new Map;
  ruleCount;
  constructor(sources) {
    let order = 0;
    for (let source of sources) {
      let parsed = parseSource(source);
      for (let cls of parsed.classes)
        this.classes.add(cls);
      for (let rule of parsed.rules) {
        let own = { ...rule, order: order++ };
        let last = rule.parts[rule.parts.length - 1], key = "";
        for (let token of last)
          if (token[0] != "<") {
            key = token;
            break;
          }
        let bucket = this.byClass.get(key);
        if (bucket)
          bucket.push(own);
        else
          this.byClass.set(key, [own]);
      }
    }
    this.ruleCount = order;
  }
  static of(modules, extra = []) {
    let list = models.get(modules);
    if (!list)
      models.set(modules, list = []);
    for (let entry of list)
      if (entry.extra.length == extra.length && entry.extra.every((e, i) => e === extra[i]))
        return entry.model;
    let model = new StyleSheetModel(modules.concat(extra));
    list.push({ extra, model });
    return model;
  }
  defines(cls) {
    return this.classes.has(cls);
  }
  resolve(path, without = "") {
    let key = without + "\x01" + path.map((e) => e.join(" ")).join("\x00");
    let found = this.cache.get(key);
    if (found)
      return found;
    let leaf = path[path.length - 1], hits = [];
    let collect = (bucket) => {
      if (bucket)
        for (let rule of bucket) {
          if (without && rule.parts[0].includes(without))
            continue;
          if (matches(rule, path, rule.parts.length - 1, path.length - 1))
            hits.push(rule);
        }
    };
    collect(this.byClass.get(""));
    for (let token of leaf)
      if (token[0] != "<")
        collect(this.byClass.get(token));
    let result = empty;
    if (hits.length) {
      hits.sort((a, b) => a.specificity - b.specificity || a.order - b.order);
      let out = {};
      for (let rule of hits)
        Object.assign(out, rule.decls);
      for (let rule of hits)
        if (rule.important)
          Object.assign(out, rule.important);
      result = out;
    }
    if (this.cache.size > 2000)
      this.cache.clear();
    this.cache.set(key, result);
    return result;
  }
  inherited(path, prop, without = "") {
    for (let end = path.length;end > 0; end--) {
      let value = this.resolve(end == path.length ? path : path.slice(0, end), without)[prop];
      if (value != null && value != "inherit" && value != "unset")
        return value;
    }
    return null;
  }
  value(value, path, env, depth = 0) {
    if (value == null)
      return null;
    let at = value.indexOf("var(");
    if (at < 0)
      return value;
    if (depth > 8)
      return null;
    let level = 1, end = at + 4;
    for (;end < value.length && level; end++) {
      if (value[end] == "(")
        level++;
      else if (value[end] == ")")
        level--;
    }
    if (level)
      return null;
    let args = splitTop(value.slice(at + 4, end - 1), ","), name = args[0].trim();
    let fallback = args.length > 1 ? args.slice(1).join(",").trim() : null;
    let found = this.inherited(path, name) ?? env?.(name) ?? null;
    let sub = this.value(found && found.trim() ? found.trim() : fallback, path, env, depth + 1);
    if (sub == null)
      return null;
    return this.value(value.slice(0, at) + sub + value.slice(end), path, env, depth + 1);
  }
}
function insetFrame(shadow) {
  if (!shadow || shadow == "none")
    return null;
  for (let layer of splitTop(shadow, ",")) {
    let lengths = [], color = "", inset = false;
    for (let w of words(layer)) {
      let px = lengthRe.test(w) ? cssLength(w) : null;
      if (px != null)
        lengths.push(px);
      else if (w == "inset")
        inset = true;
      else
        color = w;
    }
    if (inset && color && lengths.length == 4 && !lengths[0] && !lengths[1] && !lengths[2] && lengths[3] > 0)
      return { color, width: lengths[3] };
  }
  return null;
}

// src/view/theme.ts
import { tagHighlighter, tags as t } from "@lezer/highlight";
class CanvasTheme {
  spec;
  dark;
  background;
  opaque;
  foreground;
  gutterBackground;
  gutterForeground;
  gutterActiveForeground;
  gutterBorder;
  activeLine;
  activeLineBorder;
  activeLineBorderWidth;
  activeLineGutter;
  selection;
  cursor;
  selectionHandle;
  scrollbar;
  indentGuide;
  whitespace;
  trailingSpace;
  activeIndentGuide;
  stickyBackground;
  stickyShadow;
  highlighter;
  specs;
  resolved = new Map;
  constructor(spec) {
    this.spec = spec;
    let c = (v, fallback) => parseColor(v ?? fallback);
    this.dark = spec.dark ?? true;
    this.background = c(spec.background, "#000");
    this.opaque = this.background >>> 24 == 255;
    this.foreground = c(spec.foreground, "#fff");
    this.gutterBackground = c(spec.gutterBackground, spec.background);
    this.gutterForeground = c(spec.gutterForeground, this.dark ? "#6b717d" : "#999");
    this.gutterActiveForeground = c(spec.gutterActiveForeground, spec.foreground);
    this.gutterBorder = c(spec.gutterBorder, "transparent");
    this.activeLine = c(spec.activeLine, this.dark ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.04)");
    this.activeLineBorder = c(spec.activeLineBorder, "transparent");
    this.activeLineBorderWidth = spec.activeLineBorderWidth ?? 1;
    this.activeLineGutter = c(spec.activeLineGutter, spec.activeLine ?? "transparent");
    this.selection = c(spec.selection, this.dark ? "rgba(62,68,81,0.9)" : "rgba(170,200,255,0.6)");
    this.cursor = c(spec.cursor, this.dark ? "#528bff" : "#000");
    this.selectionHandle = spec.selectionHandle ? c(spec.selectionHandle, "#528bff") : this.cursor;
    this.scrollbar = c(spec.scrollbar, this.dark ? "rgba(255,255,255,0.25)" : "rgba(0,0,0,0.25)");
    this.whitespace = c(spec.whitespace, this.dark ? "rgba(255,255,255,0.22)" : "rgba(0,0,0,0.25)");
    this.trailingSpace = c(spec.trailingSpace, "rgba(255,77,77,0.22)");
    this.indentGuide = c(spec.indentGuide, this.dark ? "rgba(255,255,255,0.09)" : "rgba(0,0,0,0.1)");
    this.activeIndentGuide = c(spec.activeIndentGuide, this.dark ? "rgba(255,255,255,0.28)" : "rgba(0,0,0,0.3)");
    this.stickyBackground = spec.stickyBackground ? c(spec.stickyBackground, "#000") : this.opaque ? this.background : null;
    this.stickyShadow = c(spec.stickyShadow, this.dark ? "rgba(0,0,0,0.6)" : "rgba(0,0,0,0.18)");
    let h = spec.highlight;
    this.specs = !h ? [] : ("specs" in h) ? h.specs : h;
    this.highlighter = tagHighlighter(this.specs.map((s, i) => ({ tag: s.tag, class: "" + i })));
  }
  classStyle(cls) {
    return this.spec.classes?.[cls] ?? null;
  }
  tokenStyle(classes) {
    let found = this.resolved.get(classes);
    if (found)
      return found;
    let style = { color: null, background: null, bold: false, italic: false, underline: false, strike: false };
    for (let id of classes.split(" ")) {
      let s = this.specs[+id];
      if (!s)
        continue;
      if (s.color)
        style.color = parseColor(s.color);
      if (s.backgroundColor)
        style.background = parseColor(s.backgroundColor);
      if (s.fontWeight != null)
        style.bold = s.fontWeight == "bold" || +s.fontWeight >= 600;
      if (s.fontStyle)
        style.italic = s.fontStyle == "italic" || s.fontStyle == "oblique";
      if (s.textDecoration) {
        style.underline = s.textDecoration.includes("underline");
        style.strike = s.textDecoration.includes("line-through");
      }
    }
    this.resolved.set(classes, style);
    return style;
  }
}
var darkTheme = {
  dark: true,
  background: "#282c34",
  foreground: "#abb2bf",
  gutterBackground: "#282c34",
  gutterForeground: "#5c6370",
  gutterActiveForeground: "#abb2bf",
  activeLine: "#2c313c",
  activeLineGutter: "#2c313c",
  selection: "#3e4451",
  cursor: "#528bff",
  highlight: [
    { tag: t.keyword, color: "#c678dd" },
    { tag: [t.name, t.deleted, t.character, t.propertyName, t.macroName], color: "#e06c75" },
    { tag: [t.function(t.variableName), t.labelName], color: "#61afef" },
    { tag: [t.color, t.constant(t.name), t.standard(t.name)], color: "#d19a66" },
    { tag: [t.definition(t.name), t.separator], color: "#abb2bf" },
    { tag: [t.typeName, t.className, t.number, t.changed, t.annotation, t.modifier, t.self, t.namespace], color: "#e5c07b" },
    { tag: [t.operator, t.operatorKeyword, t.url, t.escape, t.regexp, t.link, t.special(t.string)], color: "#56b6c2" },
    { tag: [t.meta, t.comment], color: "#7d8799", fontStyle: "italic" },
    { tag: t.strong, fontWeight: "bold" },
    { tag: t.emphasis, fontStyle: "italic" },
    { tag: t.strikethrough, textDecoration: "line-through" },
    { tag: t.link, color: "#7d8799", textDecoration: "underline" },
    { tag: t.heading, fontWeight: "bold", color: "#e06c75" },
    { tag: [t.atom, t.bool, t.special(t.variableName)], color: "#d19a66" },
    { tag: [t.processingInstruction, t.string, t.inserted], color: "#98c379" },
    { tag: t.invalid, color: "#ffffff" },
    { tag: t.tagName, color: "#e06c75" },
    { tag: t.attributeName, color: "#d19a66" }
  ]
};
var lightTheme = {
  dark: false,
  background: "#ffffff",
  foreground: "#383a42",
  gutterBackground: "#f5f5f5",
  gutterForeground: "#9d9d9f",
  gutterActiveForeground: "#383a42",
  activeLine: "#f2f6ff",
  activeLineGutter: "#e8edf7",
  selection: "#c9d8f5",
  cursor: "#526fff",
  highlight: [
    { tag: t.keyword, color: "#a626a4" },
    { tag: [t.name, t.deleted, t.character, t.propertyName, t.macroName], color: "#e45649" },
    { tag: [t.function(t.variableName), t.labelName], color: "#4078f2" },
    { tag: [t.color, t.constant(t.name), t.standard(t.name)], color: "#986801" },
    { tag: [t.definition(t.name), t.separator], color: "#383a42" },
    { tag: [t.typeName, t.className, t.number, t.changed, t.annotation, t.modifier, t.self, t.namespace], color: "#c18401" },
    { tag: [t.operator, t.operatorKeyword, t.url, t.escape, t.regexp, t.link, t.special(t.string)], color: "#0184bc" },
    { tag: [t.meta, t.comment], color: "#a0a1a7", fontStyle: "italic" },
    { tag: t.strong, fontWeight: "bold" },
    { tag: t.emphasis, fontStyle: "italic" },
    { tag: t.heading, fontWeight: "bold", color: "#e45649" },
    { tag: [t.atom, t.bool, t.special(t.variableName)], color: "#986801" },
    { tag: [t.processingInstruction, t.string, t.inserted], color: "#50a14f" },
    { tag: t.tagName, color: "#e45649" },
    { tag: t.attributeName, color: "#986801" }
  ]
};

// src/view/csstheme.ts
var keywords = /^(inherit|initial|unset|revert|revert-layer|currentcolor)$/i;

class ThemeCSS {
  model;
  env;
  editor;
  focused;
  line;
  vars = new Map;
  pending = false;
  constructor(model, classes, env) {
    this.model = model;
    this.env = env;
    this.editor = ["cm-editor", ...classes.split(" ").filter((c) => c && c != "cm-editor")];
    this.focused = [...this.editor, "cm-focused"];
    this.line = [this.editor, ["cm-scroller"], ["cm-content"], ["cm-line"]];
  }
  lookup = (name) => {
    let found = this.vars.get(name);
    if (found === undefined) {
      let read = this.env(name);
      if (read === undefined) {
        this.pending = true;
        return null;
      }
      this.vars.set(name, found = read);
    }
    return found;
  };
  get(path, prop, without = "") {
    let value = this.model.value(this.model.resolve(path, without)[prop], path, this.lookup);
    return value == null || keywords.test(value) ? null : value;
  }
  under(...rest) {
    return [this.editor, ["cm-scroller"], ...rest];
  }
  defines(classes) {
    for (let c of classes)
      if (c && !this.model.defines(c))
        return false;
    return true;
  }
  token(classes) {
    let list = classes.split(" ").filter(Boolean);
    if (!list.length || !this.defines(list))
      return;
    let path = [...this.line, ["<span", ...list]];
    let color = this.get(path, "color"), background = this.get(path, "background-color");
    let bg = background ? parseColor(background) : 0;
    let weight = this.get(path, "font-weight"), style = this.get(path, "font-style");
    let line = this.get(path, "text-decoration-line") ?? "";
    return {
      color: color ? parseColor(color) : null,
      background: bg >>> 24 ? bg : null,
      bold: weight == "bold" || weight == "bolder" || +weight >= 600,
      italic: style == "italic" || !!style && style.startsWith("oblique"),
      underline: line.includes("underline"),
      strike: line.includes("line-through")
    };
  }
  mark(classes, without = "") {
    let list = classes.split(" ").filter((c) => c && this.model.defines(c));
    if (!list.length)
      return null;
    let path = [this.focused, ...this.line.slice(1), ["<span", ...list]], get = (prop) => this.get(path, prop, without);
    let style = {}, any = false;
    let set = (key, value) => {
      if (value) {
        style[key] = value;
        any = true;
      }
    };
    set("color", get("color"));
    set("background", get("background-color"));
    let line = get("text-decoration-line") ?? "";
    if (line.includes("underline")) {
      set("underline", get("text-decoration-style") == "wavy" ? "wavy" : "solid");
      set("underlineColor", get("text-decoration-color"));
    }
    set("strike", line.includes("line-through"));
    let weight = get("font-weight"), font = get("font-style");
    set("bold", weight == "bold" || weight == "bolder" || +weight >= 600);
    set("italic", font == "italic" || !!font && font.startsWith("oblique"));
    let none = get("border-top-style") == "none" || get("outline-style") == "none";
    set("border", this.edge(path, "border-top", without) ?? this.edge(path, "outline", without) ?? (none ? "transparent" : null));
    return any ? style : null;
  }
  edge(path, prop, without = "") {
    let style = this.get(path, prop + "-style", without);
    if (!style || style == "none" || style == "hidden")
      return null;
    let width = this.get(path, prop + "-width", without);
    if (width != null && cssLength(width) === 0)
      return null;
    return this.get(path, prop + "-color", without);
  }
  gutterElement(gutter, classes) {
    let list = classes.split(" ").filter(Boolean);
    if (!this.defines(list))
      return;
    let path = this.under(["cm-gutters"], ["cm-gutter", ...gutter.split(" ").filter(Boolean)], ["cm-gutterElement", ...list]);
    let bg = this.get(path, "background-color"), color = bg ? parseColor(bg) : 0;
    return color >>> 24 ? color : null;
  }
  themeSpec() {
    let spec = {}, m = this.model;
    let set = (key, value) => {
      if (value != null)
        spec[key] = value;
    };
    let inherited = (path, prop) => {
      let value = m.value(m.inherited(path, prop), path, this.lookup);
      return value == null || keywords.test(value) ? null : value;
    };
    set("background", this.get([this.editor], "background-color"));
    let content = this.line.slice(0, 3);
    set("foreground", inherited(this.line, "color"));
    let cursor = [this.focused, ["cm-scroller"], ["cm-cursorLayer"], ["cm-cursor", "cm-cursor-primary"]];
    set("cursor", this.get(cursor, "border-left-color") ?? this.get(content, "caret-color"));
    set("selection", this.get([this.focused, ["cm-scroller"], ["cm-selectionLayer"], ["cm-selectionBackground"]], "background-color"));
    let active = [...content, ["cm-line", "cm-activeLine"]];
    set("activeLine", this.get(active, "background-color"));
    let frame = insetFrame(this.get(active, "box-shadow")), outline = this.edge(active, "outline");
    if (frame) {
      spec.activeLineBorder = frame.color;
      spec.activeLineBorderWidth = frame.width;
    } else if (outline) {
      spec.activeLineBorder = outline;
      spec.activeLineBorderWidth = cssLength(this.get(active, "outline-width") ?? "medium") ?? 1;
    }
    if (spec.activeLineBorder && !spec.activeLine)
      spec.activeLine = "transparent";
    let gutters2 = this.under(["cm-gutters"]);
    set("gutterBackground", this.get(gutters2, "background-color"));
    let numbers = [...gutters2, ["cm-gutter", "cm-lineNumbers"]];
    set("gutterForeground", inherited([...numbers, ["cm-gutterElement"]], "color"));
    set("gutterBorder", this.edge(gutters2, "border-right"));
    let activeGutter = [...numbers, ["cm-gutterElement", "cm-activeLineGutter"]];
    set("activeLineGutter", this.get(activeGutter, "background-color"));
    set("gutterActiveForeground", inherited(activeGutter, "color"));
    return spec;
  }
}
var cascadeOrders = new WeakMap;
function themeCSSOf(state, extra, env = () => null) {
  let modules = state.facet(EditorView2.styleModule);
  let order = cascadeOrders.get(modules);
  if (!order)
    cascadeOrders.set(modules, order = modules.concat(canvasBaseModule).reverse());
  return new ThemeCSS(StyleSheetModel.of(order, extra ? [extra] : []), themeClassesOf(state), env);
}
function cssThemeSpec(state, css = themeCSSOf(state)) {
  let found = css.themeSpec(), dark = state.facet(EditorView2.darkTheme);
  if (!dark && found.background == null)
    return { ...darkTheme, ...found };
  let base = dark ? darkTheme : lightTheme;
  return { dark, background: base.background, foreground: base.foreground, highlight: base.highlight, ...found };
}

// src/view/atomic.ts
import { EditorSelection } from "@codemirror/state";
function skipAtomicRanges(atoms, pos, bias) {
  for (;; ) {
    let moved = 0;
    for (let set of atoms) {
      set.between(pos - 1, pos + 1, (from, to) => {
        if (pos > from && pos < to) {
          let side = moved || bias || (pos - from < to - pos ? -1 : 1);
          pos = side < 0 ? from : to;
          moved = side;
        }
      });
    }
    if (!moved)
      return pos;
  }
}
function skipAtomsForSelection(atoms, sel) {
  let ranges = null;
  for (let i = 0;i < sel.ranges.length; i++) {
    let range = sel.ranges[i], updated = null;
    if (range.empty) {
      let pos = skipAtomicRanges(atoms, range.from, 0);
      if (pos != range.from)
        updated = EditorSelection.cursor(pos, -1);
    } else {
      let from = skipAtomicRanges(atoms, range.from, -1);
      let to = skipAtomicRanges(atoms, range.to, 1);
      if (from != range.from || to != range.to)
        updated = range.undirectional ? EditorSelection.undirectionalRange(from, to) : EditorSelection.range(range.from == range.anchor ? from : to, range.from == range.head ? from : to);
    }
    if (updated)
      (ranges ??= sel.ranges.slice())[i] = updated;
  }
  return ranges ? EditorSelection.create(ranges, sel.mainIndex) : sel;
}

// src/view/blocks.ts
var MAX_HIDDEN = 64;

class BlockLayer {
  host;
  view;
  dom;
  entries = new Map;
  points = new Map;
  byDom = new WeakMap;
  heights = new WeakMap;
  typical = new Map;
  spare = [];
  observer;
  constructor(host, view, parent) {
    this.host = host;
    this.view = view;
    this.dom = document.createElement("div");
    this.dom.className = "cv-blocks";
    Object.assign(this.dom.style, {
      position: "absolute",
      left: "0",
      top: "0",
      right: "0",
      bottom: "0",
      overflow: "hidden",
      pointerEvents: "none",
      zIndex: "1"
    });
    parent.appendChild(this.dom);
    this.observer = new ResizeObserver((records) => {
      for (let r of records) {
        let entry = this.byDom.get(r.target);
        if (!entry || !entry.shown)
          continue;
        let h = r.target.offsetHeight;
        if (Math.abs(h - entry.height) < 0.5)
          continue;
        let before = this.rowsOf(entry.height);
        this.setHeight(entry, h);
        let point = this.points.get(entry.widget);
        if (point && this.rowsOf(h) != before)
          this.host.blockResized(point);
      }
    });
  }
  rowsOf(height) {
    return Math.max(1, Math.ceil(height / this.host.lineHeight - 0.01));
  }
  setHeight(entry, h) {
    entry.height = h;
    this.heights.set(entry.widget, h);
    this.typical.set(entry.widget.constructor, h);
  }
  rows(point) {
    let widget = point.deco.spec.widget;
    let h = this.entries.get(widget)?.height ?? this.heights.get(widget);
    if (h == null)
      h = widget.estimatedHeight >= 0 ? widget.estimatedHeight : this.typical.get(widget.constructor) ?? this.host.lineHeight;
    return this.rowsOf(h);
  }
  entry(point) {
    let widget = point.deco.spec.widget;
    this.points.set(widget, point);
    let entry = this.entries.get(widget);
    if (entry)
      return entry;
    for (let pass = 0;pass < 2; pass++)
      for (let i = 0;i < this.spare.length; i++) {
        let e = this.spare[i], old = e.widget;
        if (old.constructor != widget.constructor)
          continue;
        if (pass == 0 ? !widget.eq(old) : !widget.updateDOM(e.dom, this.view, old))
          continue;
        this.spare.splice(i, 1);
        e.widget = widget;
        this.entries.set(widget, e);
        this.heights.set(widget, e.height);
        return e;
      }
    let guess = this.rows(point);
    let dom = widget.toDOM(this.view);
    domViews.set(dom, this.view);
    Object.assign(dom.style, {
      position: "absolute",
      left: "0",
      top: "0",
      pointerEvents: "auto",
      boxSizing: "border-box",
      visibility: "hidden"
    });
    dom.classList.add("cm-widgetBuffer");
    this.dom.appendChild(dom);
    entry = { widget, dom, height: 0, shown: false, hidden: 0 };
    this.byDom.set(dom, entry);
    this.setHeight(entry, dom.offsetHeight || this.host.lineHeight);
    this.entries.set(widget, entry);
    this.observer.observe(dom);
    if (this.rowsOf(entry.height) != guess)
      this.host.blockResized(point);
    return entry;
  }
  placed = new Set;
  left = 0;
  setLeft(px) {
    if (px != this.left) {
      this.left = px;
      this.dom.style.left = px + "px";
    }
  }
  begin() {
    this.placed.clear();
    for (let [widget, entry] of this.entries) {
      if (this.host.isLive(widget))
        continue;
      this.entries.delete(widget);
      this.points.delete(widget);
      this.spare.push(entry);
    }
  }
  place(point, x, y, width) {
    let entry = this.entry(point);
    this.placed.add(entry);
    let style = entry.dom.style;
    let transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    if (style.transform != transform)
      style.transform = transform;
    let w = Math.round(width) + "px";
    if (style.width != w)
      style.width = w;
    if (!entry.shown) {
      entry.shown = true;
      style.visibility = "";
    }
  }
  end() {
    for (let e of this.spare)
      this.drop(e);
    this.spare = [];
    for (let [widget, entry] of this.entries) {
      if (this.placed.has(entry)) {
        entry.hidden = 0;
        continue;
      }
      if (entry.shown) {
        entry.shown = false;
        entry.dom.style.visibility = "hidden";
      }
      if (++entry.hidden > MAX_HIDDEN) {
        this.entries.delete(widget);
        this.points.delete(widget);
        this.drop(entry);
      }
    }
  }
  drop(entry) {
    this.observer.unobserve(entry.dom);
    entry.dom.remove();
    try {
      entry.widget.destroy(entry.dom);
    } catch {}
  }
  contains(target) {
    return target instanceof Node && target != this.dom && this.dom.contains(target);
  }
  get size() {
    return this.entries.size + this.spare.length;
  }
  destroy() {
    this.observer.disconnect();
    for (let [widget, entry] of this.entries)
      try {
        widget.destroy(entry.dom);
      } catch {}
    for (let e of this.spare)
      try {
        e.widget.destroy(e.dom);
      } catch {}
    this.dom.remove();
  }
}

// src/view/decorations.ts
import { ChangeSet, RangeSet } from "@codemirror/state";
import { EditorView as EditorView3 } from "@codemirror/view";
var lightDefaults = {
  "cm-searchMatch": { background: "rgba(255,255,0,0.33)" },
  "cm-searchMatch-selected": { background: "rgba(255,106,0,0.33)" },
  "cm-selectionMatch": { background: "rgba(153,255,119,0.5)" },
  "cm-matchingBracket": { background: "rgba(50,140,130,0.32)" },
  "cm-nonmatchingBracket": { background: "rgba(187,85,85,0.27)" },
  "cm-lintRange-error": { underline: "wavy", underlineColor: "#d11" },
  "cm-lintRange-warning": { underline: "wavy", underlineColor: "orange" },
  "cm-lintRange-info": { underline: "wavy", underlineColor: "#999" },
  "cm-lintRange-hint": { underline: "wavy", underlineColor: "#66d" },
  "cm-lintRange-active": { background: "rgba(255,221,153,0.5)" },
  "cm-lintPoint": { underlineColor: "#d11" },
  "cm-lintPoint-warning": { underlineColor: "orange" },
  "cm-lintPoint-info": { underlineColor: "#999" },
  "cm-lintPoint-hint": { underlineColor: "#66d" },
  "cm-foldPlaceholder": { background: "#eee", border: "#ddd", color: "#888" },
  "cm-inlay-hint": { color: "#888", background: "rgba(0,0,0,0.05)" },
  "cm-snippetField": { background: "rgba(0,0,0,0.13)" },
  "cm-specialChar": { color: "#d44" },
  "cm-trailingSpace": { background: "#ff9696" }
};
var darkDefaults = {
  ...lightDefaults,
  "cm-searchMatch": { background: "rgba(114,161,255,0.35)" },
  "cm-searchMatch-selected": { background: "rgba(97,153,255,0.6)" },
  "cm-selectionMatch": { background: "rgba(170,254,102,0.1)" },
  "cm-matchingBracket": { background: "rgba(186,208,248,0.28)" },
  "cm-foldPlaceholder": { background: "rgba(255,255,255,0.08)", border: "rgba(255,255,255,0.2)", color: "#999" },
  "cm-inlay-hint": { color: "#7d8799", background: "rgba(255,255,255,0.06)" },
  "cm-snippetField": { background: "rgba(255,255,255,0.13)" }
};
var ignoredClasses = new Set(["cm-activeLine", "cm-activeLineGutter", "cm-line"]);

class DecoState {
  classStyle;
  dark;
  cssStyle;
  sets = [];
  blockCount = 0;
  coverCount = 0;
  points = [];
  joins = [];
  styleCache = new WeakMap;
  decoIds = new WeakMap;
  single = new WeakMap;
  nextId = 1;
  combos = new Map;
  marks = [];
  widgetSpecs = new WeakMap;
  widgetDOM = new WeakMap;
  onWidgetChange = () => {};
  observer = typeof MutationObserver == "undefined" ? null : new MutationObserver((recs) => this.domChanged(recs));
  view = null;
  constructor(classStyle, dark, cssStyle = () => null) {
    this.classStyle = classStyle;
    this.dark = dark;
    this.cssStyle = cssStyle;
  }
  styleOf(classes) {
    let style = null, themed = null, builtin = false, list = "";
    let defaults = this.dark() ? darkDefaults : lightDefaults;
    for (let c of classes.split(" ")) {
      if (!c || ignoredClasses.has(c))
        continue;
      list += (list ? " " : "") + c;
      let own = this.classStyle(c), def = own ? null : defaults[c];
      if (own)
        themed = { ...themed, ...own };
      else if (def) {
        style = { ...style, ...def };
        builtin = true;
      }
    }
    let css = list ? this.cssStyle(list, builtin) : null;
    if (css)
      style = { ...style, ...css };
    return themed ? { ...style, ...themed } : style;
  }
  get empty() {
    return this.sets.length == 0;
  }
  update(view, doc, changes) {
    let next = [];
    for (let source of view.state.facet(EditorView3.decorations))
      next.push(typeof source == "function" ? source(view) : source);
    for (let source of view.state.facet(EditorView3.outerDecorations))
      next.push(typeof source == "function" ? source(view) : source);
    next = next.filter((s) => s.size > 0);
    let prev = this.sets;
    if (!changes && next.length == prev.length && next.every((s, i) => s === prev[i]))
      return null;
    let marks = [], points = [];
    RangeSet.compare(prev, next, changes ?? ChangeSet.empty(doc.length), {
      compareRange(from, to) {
        addRange(marks, from, to);
      },
      comparePoint(from, to) {
        addRange(points, from, to);
      }
    });
    this.sets = next;
    this.view = view;
    if (changes || points.length)
      this.rebuildPoints(doc, changes, points);
    return { marks, points };
  }
  rebuildPoints(doc, changes, changed) {
    let kept = [], dropped = [], recheck = null;
    if (changes || changed.length) {
      for (let p of this.points) {
        let from = changes ? changes.mapPos(p.from, 1) : p.from;
        let to = changes ? changes.mapPos(p.to, -1) : p.to;
        if (inRanges(changed, from, to)) {
          if (!p.block && p.deco.spec.widget)
            dropped.push({ ...p, from });
          continue;
        }
        if (changes && p.to > p.from && changes.touchesRange(p.from, p.to))
          (recheck ??= new Set).add(p);
        p.from = from;
        p.to = Math.max(from, to);
        kept.push(p);
      }
    }
    let fresh = [];
    let collect = (from, to) => {
      for (let set of this.sets)
        set.between(from, to, (f, t2, deco) => {
          if (!deco.point || !("isReplace" in deco))
            return;
          let isBlock = !!deco.block, isReplace = !!deco.isReplace;
          fresh.push({
            from: f,
            to: t2,
            deco,
            side: deco.startSide < 0 ? -1 : 1,
            joins: false,
            block: isBlock && !isReplace,
            blockReplace: isBlock && isReplace
          });
        });
    };
    for (let i = 0;i < changed.length; i += 2)
      collect(changed[i], changed[i + 1]);
    if (dropped.length)
      this.reuseWidgets(dropped, fresh);
    let order = (a, b) => a.from - b.from || a.side - b.side || a.to - b.to;
    fresh.sort(order);
    let out = [], blocks = 0, covers = 0, lineEnd = -1;
    this.joins = [];
    let push = (p, isKept) => {
      let last = out[out.length - 1];
      if (last && last.from == p.from && last.to == p.to && last.deco == p.deco)
        return;
      out.push(p);
      if (p.block || p.blockReplace)
        blocks++;
      if (p.blockReplace)
        covers++;
      if (!isKept || recheck?.has(p)) {
        p.joins = false;
        if (p.to > p.from && p.from > lineEnd)
          lineEnd = doc.lineAt(p.from).to;
        if (p.to > p.from && p.to > lineEnd)
          p.joins = true;
      }
      if (p.joins) {
        let j = this.joins;
        if (j.length && j[j.length - 1] >= p.from)
          j[j.length - 1] = Math.max(j[j.length - 1], p.to);
        else
          j.push(p.from, p.to);
      }
    };
    for (let i = 0, k = 0;i < kept.length || k < fresh.length; ) {
      if (k == fresh.length || i < kept.length && order(kept[i], fresh[k]) <= 0)
        push(kept[i++], true);
      else
        push(fresh[k++], false);
    }
    this.points = out;
    this.blockCount = blocks;
    this.coverCount = covers;
  }
  reuseWidgets(dropped, fresh) {
    for (let p of fresh) {
      let widget = p.deco.spec.widget;
      if (!widget || p.block || this.widgetSpecs.has(widget))
        continue;
      let i = dropped.findIndex((q) => q.from == p.from && q.deco.spec.widget.constructor == widget.constructor);
      if (i < 0)
        continue;
      let old = dropped[i].deco.spec.widget, spec = this.widgetSpecs.get(old);
      if (!spec || old == widget)
        continue;
      let dom = spec.dom;
      if (widget.eq(old)) {
        this.widgetSpecs.set(widget, spec);
      } else if (dom && this.view && widget.updateDOM(dom, this.view, old)) {
        this.widgetSpecs.set(widget, this.readDOM(dom, this.view));
      } else {
        continue;
      }
      if (dom)
        this.widgetDOM.set(dom, widget);
      dropped.splice(i, 1);
    }
  }
  domChanged(records) {
    let changed = new Set;
    for (let r of records) {
      for (let node = r.target;node; node = node.parentNode) {
        let widget = this.widgetDOM.get(node);
        if (!widget)
          continue;
        let spec = this.widgetSpecs.get(widget);
        if (spec?.dom == node && this.view) {
          this.widgetSpecs.set(widget, this.readDOM(node, this.view));
          changed.add(widget);
        }
        break;
      }
    }
    if (!changed.size)
      return;
    let ranges = [];
    for (let p of this.points)
      if (changed.has(p.deco.spec.widget))
        ranges.push(p.from, p.to);
    if (ranges.length)
      this.onWidgetChange(ranges);
  }
  destroy() {
    this.observer?.disconnect();
  }
  clear() {
    this.sets = [];
    this.points = [];
    this.joins = [];
    this.blockCount = 0;
    this.coverCount = 0;
  }
  reset(view, doc) {
    this.sets = [];
    this.points = [];
    this.joins = [];
    this.update(view, doc, null);
    this.points = [];
    this.rebuildPoints(doc, null, [0, doc.length]);
  }
  pointsIn(from, to, out = []) {
    let ps = this.points;
    let lo = 0, hi = ps.length;
    while (lo < hi) {
      let mid = lo + hi >> 1;
      if (ps[mid].from < from)
        lo = mid + 1;
      else
        hi = mid;
    }
    for (let i = lo;i < ps.length && ps[i].from <= to; i++)
      out.push(ps[i]);
    return out;
  }
  joinAt(pos) {
    let j = this.joins, lo = 0, hi = j.length / 2;
    while (lo < hi) {
      let mid = lo + hi >> 1;
      if (j[mid * 2 + 1] < pos)
        lo = mid + 1;
      else
        hi = mid;
    }
    return lo < j.length / 2 && j[lo * 2] < pos && j[lo * 2 + 1] >= pos ? lo : -1;
  }
  resolve(deco) {
    let found = this.styleCache.get(deco);
    if (found !== undefined)
      return found;
    let spec = deco.spec;
    let style = null;
    let merge = (s) => {
      if (s)
        style = { ...style, ...s };
    };
    let cls = spec.class ?? spec.attributes?.class;
    if (cls)
      merge(this.styleOf(cls));
    if (spec.attributes?.style)
      merge(parseInlineStyle(spec.attributes.style));
    if (spec.canvas)
      merge(spec.canvas);
    let result = style ? resolveMark(style) : null;
    this.styleCache.set(deco, result);
    return result;
  }
  combo(active) {
    if (!active.length)
      return -1;
    if (active.length == 1) {
      let one = this.single.get(active[0]);
      if (one != null)
        return one;
    }
    let key = "";
    for (let d of active) {
      let id = this.decoIds.get(d);
      if (id == null)
        this.decoIds.set(d, id = this.nextId++);
      key += id + ",";
    }
    let found = this.combos.get(key);
    if (found == null) {
      let merged = null;
      for (let d of active) {
        let r = this.resolve(d);
        if (r)
          merged = merged ? mergeResolved(merged, r) : r;
      }
      found = merged ? this.marks.push(merged) - 1 : -1;
      if (this.combos.size > 2000)
        this.combos.clear();
      this.combos.set(key, found);
    }
    if (active.length == 1)
      this.single.set(active[0], found);
    return found;
  }
  markRuns(from, to, base, out, onLine) {
    out.length = 0;
    if (!this.sets.length)
      return out;
    RangeSet.spans(this.sets, from, to, {
      span: (f, t2, active) => {
        if (!active.length)
          return;
        let id = this.combo(active);
        if (id < 0)
          return;
        let n = out.length;
        if (n && out[n - 1] == id && out[n - 2] == f - base)
          out[n - 2] = t2 - base;
        else
          out.push(f - base, t2 - base, id);
      },
      point: (f, t2, deco) => {
        if (onLine && f == t2 && !("isReplace" in deco))
          onLine(f, deco);
      }
    });
    return out;
  }
  lineStyle(lineFrom) {
    let style = null;
    for (let set of this.sets)
      set.between(lineFrom, lineFrom, (f, t2, deco) => {
        if (f != lineFrom || t2 != lineFrom || !deco.point || "isReplace" in deco)
          return;
        let r = this.resolve(deco);
        if (r)
          style = style ? mergeResolved(style, r) : r;
      });
    return style;
  }
  widgetSpec(widget, view) {
    let found = this.widgetSpecs.get(widget);
    if (found)
      return found;
    let w = widget;
    if (typeof w.toCanvas == "function") {
      found = w.toCanvas(view);
    } else {
      try {
        let dom = widget.toDOM(view);
        this.widgetDOM.set(dom, widget);
        domViews.set(dom, view);
        found = this.readDOM(dom, view);
        this.observer?.observe(dom, { childList: true, characterData: true, attributes: true, subtree: true });
      } catch (e) {
        console.warn("canvas-view: widget toDOM failed", e);
      }
      found ??= { text: "" };
    }
    this.widgetSpecs.set(widget, found);
    return found;
  }
  readDOM(dom, view) {
    let style, padLeft = 0, padRight = 0;
    let text = (dom.textContent ?? "").replace(/\s+/g, " ");
    let cls = dom.className && typeof dom.className == "string" ? dom.className : "";
    for (let c of cls.split(" ")) {
      if (!c)
        continue;
      if (c.endsWith("-pl"))
        padLeft = 0.5;
      else if (c.endsWith("-pr"))
        padRight = 0.5;
    }
    let classStyle = this.styleOf(cls);
    if (classStyle)
      style = classStyle;
    let cells;
    if (dom.style?.cssText) {
      style = { ...style, ...parseInlineStyle(dom.style.cssText) };
      if (!text) {
        let size = (v) => {
          let m = /^([\d.]+)(px|em|ch|rem)?$/.exec(v.trim());
          if (!m)
            return 0;
          let n = +m[1], cw = view.defaultCharacterWidth || 8, fs = view.fontSizePx || 14;
          return m[2] == "em" || m[2] == "rem" ? n * fs / cw : m[2] == "ch" ? n : n / cw;
        };
        let w = size(dom.style.width || "");
        if (w > 0) {
          cells = Math.max(0.5, Math.round(w * 4) / 4);
          let ml = size(dom.style.marginLeft || ""), mr = size(dom.style.marginRight || "");
          padLeft += ml;
          padRight += mr;
          if (/radius/.test(dom.style.cssText))
            style = { ...style, rounded: true };
        }
      }
    }
    let point = !text && /(^| )cm-lintPoint( |$)/.test(cls) ? style?.underlineColor : undefined;
    return { text, style, padLeft, padRight, dom, cells, point };
  }
  widgetElement(widget, view) {
    let spec = this.widgetSpecs.get(widget);
    if (!spec)
      return null;
    if (spec.dom)
      return spec.dom;
    let lazy = this.lazyDOM.get(widget);
    if (lazy === undefined && typeof widget.toCanvas == "function") {
      try {
        lazy = widget.toDOM(view);
        this.widgetDOM.set(lazy, widget);
        domViews.set(lazy, view);
      } catch {
        lazy = null;
      }
      this.lazyDOM.set(widget, lazy);
    }
    return lazy ?? null;
  }
  lazyDOM = new WeakMap;
  clearStyles() {
    this.styleCache = new WeakMap;
    this.decoIds = new WeakMap;
    this.single = new WeakMap;
    this.combos.clear();
    this.marks = [];
    this.widgetSpecs = new WeakMap;
  }
}
function resolveMark(s) {
  let c = (v) => v ? parseColor(v) : null;
  return {
    color: c(s.color),
    background: c(s.background),
    underline: s.underline == "wavy" ? 2 : s.underline == "solid" ? 1 : 0,
    underlineColor: c(s.underlineColor),
    strike: !!s.strike,
    bold: s.bold ?? null,
    italic: s.italic ?? null,
    border: c(s.border),
    rounded: !!s.rounded
  };
}
function mergeResolved(a, b) {
  return {
    color: b.color ?? a.color,
    background: b.background ?? a.background,
    underline: b.underline || a.underline,
    underlineColor: b.underlineColor ?? a.underlineColor,
    strike: a.strike || b.strike,
    bold: b.bold ?? a.bold,
    italic: b.italic ?? a.italic,
    border: b.border ?? a.border,
    rounded: a.rounded || b.rounded
  };
}
function parseInlineStyle(css) {
  let out = {}, any = false;
  for (let decl of css.split(";")) {
    let colon = decl.indexOf(":");
    if (colon < 0)
      continue;
    let prop = decl.slice(0, colon).trim().toLowerCase(), value = decl.slice(colon + 1).trim();
    if (!value)
      continue;
    any = true;
    if (prop == "color")
      out.color = value;
    else if (prop == "background-color" || prop == "background" && !/url\(|gradient/.test(value))
      out.background = value;
    else if (prop == "font-weight")
      out.bold = value == "bold" || +value >= 600;
    else if (prop == "font-style")
      out.italic = value == "italic" || value == "oblique";
    else if (prop == "text-decoration" || prop == "text-decoration-line") {
      if (value.includes("underline"))
        out.underline = value.includes("wavy") ? "wavy" : "solid";
      if (value.includes("line-through"))
        out.strike = true;
    } else if (prop == "border" || prop == "outline") {
      let m = /(#[0-9a-f]{3,8}|rgba?\([^)]*\)|[a-z]+)\s*$/i.exec(value);
      if (m && m[1] != "none")
        out.border = m[1];
    }
  }
  return any ? out : null;
}
function addRange(ranges, from, to) {
  let n = ranges.length;
  if (n && ranges[n - 1] >= from)
    ranges[n - 1] = Math.max(ranges[n - 1], to);
  else
    ranges.push(from, to);
}
function inRanges(ranges, from, to) {
  for (let i = 0;i < ranges.length; i += 2)
    if (ranges[i] <= to && ranges[i + 1] >= from)
      return true;
  return false;
}

// src/view/gutters.ts
import { gutter } from "@codemirror/view";
var probe2 = gutter({ class: "cv-probe" });
var activeGutters = (() => {
  let walk = (e) => {
    if (!e || typeof e != "object")
      return null;
    if (Array.isArray(e)) {
      for (let x of e) {
        let r = walk(x);
        if (r)
          return r;
      }
      return null;
    }
    if (e.facet && e.value?.class == "cv-probe")
      return e;
    return e.inner ? walk(e.inner) : null;
  };
  return walk(probe2)?.facet ?? null;
})();
var defaultLineMarker = (() => {
  let walk = (e) => Array.isArray(e) ? e.map(walk).find(Boolean) : e?.value?.class == "cv-probe" ? e.value.lineMarker : null;
  return walk(probe2);
})();
var nativeGutterClasses = /(^|\s)(cm-lineNumbers|cm-foldGutter)(\s|$)/;
var lintShapes = {
  error: { shape: "dot", color: "#e5484d" },
  warning: { shape: "triangle", color: "#f5a623" },
  info: { shape: "dot", color: "#4c9aff" },
  hint: { shape: "dot", color: "#8f8f9d" }
};

class Gutters {
  looks = new WeakMap;
  columns(state) {
    if (!activeGutters)
      return [];
    let all = state.facet(activeGutters);
    return all.filter((g) => !nativeGutterClasses.test(g.class));
  }
  hasLineMarker(g) {
    return g.lineMarker !== defaultLineMarker;
  }
  markerSets(g, view) {
    let m = g.markers(view);
    return Array.isArray(m) ? m : [m];
  }
  look(marker, view) {
    let found = this.looks.get(marker);
    if (found)
      return found;
    let m = marker;
    let look = { shape: null, color: null, text: "", textColor: null, dom: null };
    if (typeof m.toCanvas == "function") {
      let spec = m.toCanvas(view);
      look.shape = spec.shape ?? null;
      look.text = spec.text ?? "";
      look.color = spec.style?.background ? parseColor(spec.style.background) : null;
      look.textColor = spec.style?.color ? parseColor(spec.style.color) : null;
    } else {
      let dom = null;
      try {
        dom = marker.toDOM?.(view) ?? null;
      } catch {}
      let cls = ((dom?.className ?? "") + " " + (marker.elementClass ?? "")).trim();
      let lint = /cm-lint-marker-(error|warning|info|hint)/.exec(cls);
      look.dom = dom;
      if (lint) {
        look.shape = lintShapes[lint[1]].shape;
        look.color = parseColor(lintShapes[lint[1]].color);
      } else {
        look.text = (dom?.textContent ?? "").trim();
        let style = dom?.style?.cssText ? parseInlineStyle(dom.style.cssText) : null;
        if (style?.color)
          look.textColor = parseColor(style.color);
        if (style?.background)
          look.color = parseColor(style.background);
        if (!look.text && look.color != null)
          look.shape = /radius/.test(dom?.style?.cssText ?? "") ? "dot" : "bar";
      }
    }
    this.looks.set(marker, look);
    return look;
  }
}

// src/view/input.ts
import { EditorSelection as EditorSelection2, Text as TextClass } from "@codemirror/state";
import { EditorView as EditorView4, runScopeHandlers } from "@codemirror/view";
function createInput(host, prefer = "auto") {
  let hasEC = typeof window.EditContext == "function";
  if (prefer != "textarea" && hasEC)
    return new EditContextInput(host);
  return new TextareaInput(host);
}
function applyInput(host, view, from, to, insert, selection, composing) {
  let state = host.state;
  if (state.readOnly)
    return;
  let main = state.selection.main, multi = state.selection.ranges.length > 1;
  if (multi && !composing && !insert && main.empty && from < to) {
    let key = to == main.head && from >= to - 2 ? ["Backspace", 8] : from == main.head && to <= from + 2 ? ["Delete", 46] : null;
    if (key && runScopeHandlers(view, new KeyboardEvent("keydown", { key: key[0], code: key[0], keyCode: key[1] }), "editor"))
      return;
  }
  let defaultTr = () => state.update(makeSpec());
  let makeSpec = () => {
    let userEvent = insert ? composing ? "input.type.compose" : "input.type" : to <= main.head ? "delete.backward" : "delete.forward";
    if (multi && from == main.from && to == main.to && !composing)
      return { ...state.replaceSelection(insert), userEvent, scrollIntoView: true };
    if (multi && (composing || !insert) && to <= main.to + 10 && to >= main.to - 10)
      return { ...repeatAtCursors(state, from, to, insert, selection, composing), userEvent, scrollIntoView: true };
    return {
      changes: { from, to, insert },
      selection: selection ? EditorSelection2.single(selection.anchor, selection.head) : undefined,
      userEvent,
      scrollIntoView: true
    };
  };
  if (insert && !composing && from <= to) {
    let focused = document.activeElement;
    try {
      for (let h of state.facet(EditorView4.inputHandler))
        if (h(view, from, to, insert, defaultTr))
          return;
    } finally {
      if (focused instanceof HTMLElement && document.activeElement != focused && focused.isConnected && (document.activeElement == document.body || document.activeElement == null))
        focused.focus({ preventScroll: true });
    }
  }
  host.dispatch(makeSpec());
}
function repeatAtCursors(state, from, to, insert, selection, composing) {
  let main = state.selection.main, changes = state.changes({ from, to, insert });
  let mainSel = selection && Math.max(selection.anchor, selection.head) <= changes.newLength ? EditorSelection2.range(selection.anchor, selection.head) : null;
  let replaced = state.sliceDoc(from, to), offset = main.to - to;
  let line = composing ? state.doc.lineAt(main.head) : null;
  return state.changeByRange((range) => {
    if (range.from == main.from && range.to == main.to)
      return { changes, range: mainSel ?? range.map(changes) };
    let rTo = range.to - offset, rFrom = rTo - replaced.length;
    if (rFrom < 0 || rTo > state.doc.length || state.sliceDoc(rFrom, rTo) != replaced || line && rTo >= line.from && rFrom <= line.to)
      return { range };
    let rangeChanges = state.changes({ from: rFrom, to: rTo, insert }), selOff = range.to - main.to;
    return {
      changes: rangeChanges,
      range: mainSel ? EditorSelection2.range(Math.max(0, mainSel.anchor + selOff), Math.max(0, mainSel.head + selOff)) : range.map(rangeChanges)
    };
  });
}
function clipboardFilter(state, kind, text) {
  for (let filter of state.facet(kind == "input" ? EditorView4.clipboardInputFilter : EditorView4.clipboardOutputFilter))
    text = filter(text, state);
  return text;
}
function attachCommon(host, view, el, isComposing) {
  let { onKeyDown, onCopy, onPaste } = inputHandlers(host, view, isComposing);
  let onKeyUp = (e) => {
    host.runEventHandlers("keyup", e);
  };
  let onFocus = () => host.onFocusChange(true);
  let onBlur = () => host.onFocusChange(false);
  el.addEventListener("keydown", onKeyDown);
  el.addEventListener("keyup", onKeyUp);
  el.addEventListener("copy", onCopy);
  el.addEventListener("cut", onCopy);
  el.addEventListener("paste", onPaste);
  el.addEventListener("focus", onFocus);
  el.addEventListener("blur", onBlur);
  return () => {
    el.removeEventListener("keydown", onKeyDown);
    el.removeEventListener("keyup", onKeyUp);
    el.removeEventListener("copy", onCopy);
    el.removeEventListener("cut", onCopy);
    el.removeEventListener("paste", onPaste);
    el.removeEventListener("focus", onFocus);
    el.removeEventListener("blur", onBlur);
  };
}
function inputHandlers(host, view, isComposing) {
  let onKeyDown = (e) => {
    host.noteInput(e.timeStamp);
    let composing = isComposing() || e.isComposing || e.keyCode == 229;
    if (!composing)
      host.flushTreeSync();
    if (host.runEventHandlers("keydown", e)) {
      e.preventDefault();
      return;
    }
    if (composing)
      return;
    if (runScopeHandlers(view, e, "editor")) {
      e.preventDefault();
      return;
    }
    let state = host.state;
    if (e.key == "Enter" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      let { from, to } = state.selection.main;
      applyInput(host, view, from, to, state.lineBreak, null, false);
    } else if (e.key == "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      let { from, to } = state.selection.main;
      applyInput(host, view, from, to, "\t", null, false);
    }
  };
  let selected = () => {
    let state = host.state;
    let ranges = state.selection.ranges.filter((r) => !r.empty);
    if (ranges.length)
      return { text: ranges.map((r) => state.sliceDoc(r.from, r.to)).join(state.lineBreak), linewise: false };
    let line = state.doc.lineAt(state.selection.main.head);
    return { text: line.text + state.lineBreak, linewise: true, from: line.from, to: Math.min(state.doc.length, line.to + 1) };
  };
  let onCopy = (e) => {
    if (host.runEventHandlers(e.type, e))
      return;
    let sel = selected();
    if (!e.clipboardData)
      return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", clipboardFilter(host.state, "output", sel.text));
    if (e.type == "cut" && !host.state.readOnly) {
      if (sel.linewise)
        host.dispatch({ changes: { from: sel.from, to: sel.to }, userEvent: "delete.cut", scrollIntoView: true });
      else
        host.dispatch({ ...host.state.replaceSelection(""), userEvent: "delete.cut", scrollIntoView: true });
    }
  };
  let onPaste = (e) => {
    if (host.runEventHandlers("paste", e))
      return;
    let text = e.clipboardData?.getData("text/plain");
    if (text == null)
      return;
    e.preventDefault();
    if (host.state.readOnly || !text)
      return;
    text = clipboardFilter(host.state, "input", text);
    text = text.includes("\r") ? text.replace(/\r\n?/g, `
`) : text;
    host.dispatch({ ...host.state.replaceSelection(host.state.toText(text)), userEvent: "input.paste", scrollIntoView: true });
  };
  return { onKeyDown, onCopy, onPaste };
}
function placeInputElement(el, surface, cursor) {
  let x = Math.max(0, Math.min(surface.width - 1, cursor.left - surface.left));
  let y = Math.max(0, Math.min(surface.height - cursor.height, cursor.top - surface.top));
  el.style.transform = `translate(${x}px, ${y}px)`;
}
function styleInputElement(el) {
  Object.assign(el.style, {
    position: "absolute",
    left: "0",
    top: "0",
    width: "1px",
    height: "1em",
    opacity: "0",
    overflow: "hidden",
    outline: "none",
    border: "0",
    padding: "0",
    margin: "0",
    resize: "none",
    whiteSpace: "pre",
    caretColor: "transparent",
    color: "transparent",
    background: "transparent",
    zIndex: "-1",
    pointerEvents: "none"
  });
  el.setAttribute("autocorrect", "off");
  el.setAttribute("autocapitalize", "off");
  el.setAttribute("spellcheck", "false");
  el.setAttribute("translate", "no");
  el.setAttribute("role", "textbox");
  el.setAttribute("aria-multiline", "true");
}
var MARGIN = 1e4;
var MIN_MARGIN = 500;

class EditContextInput {
  host;
  kind = "editcontext";
  element;
  context;
  from = 0;
  to = 0;
  pending = null;
  composition = null;
  composingFlag = false;
  detach;
  handlers = {};
  constructor(host) {
    this.host = host;
    let el = this.element = document.createElement("div");
    el.className = "cv-input";
    el.tabIndex = 0;
    styleInputElement(el);
    host.surface.appendChild(el);
    let state = host.state;
    this.resetRange(state);
    let context = this.context = new window.EditContext({
      text: state.doc.sliceString(this.from, this.to),
      selectionStart: this.toContext(Math.max(this.from, Math.min(this.to, state.selection.main.anchor))),
      selectionEnd: this.toContext(state.selection.main.head)
    });
    el.editContext = context;
    this.handlers.textupdate = (e) => {
      host.noteInput(e.timeStamp);
      if (!this.composingFlag)
        host.flushTreeSync();
      let state2 = host.state, main = state2.selection.main;
      let from = this.toEditor(e.updateRangeStart), to = this.toEditor(e.updateRangeEnd);
      if (this.composingFlag && !this.composition)
        this.composition = { contextBase: e.updateRangeStart, editorBase: from, drifted: false };
      if (from == this.from && main.anchor < this.from)
        from = main.anchor;
      else if (to == this.to && main.anchor > this.to)
        to = main.anchor;
      let text = e.text;
      let deletes = to - from > text.length;
      let diff = findDiff(state2.sliceDoc(from, to), text, (deletes ? main.from : main.to) - from, deletes ? "end" : null);
      let newLen = this.to - this.from + (diff ? text.length - (to - from) : 0);
      let selection = { anchor: this.toEditor(e.selectionStart, newLen), head: this.toEditor(e.selectionEnd, newLen) };
      if (!diff) {
        let sel = state2.selection.main;
        if (selection.anchor != sel.anchor || selection.head != sel.head)
          host.dispatch({ selection: EditorSelection2.single(selection.anchor, selection.head), userEvent: "select" });
        return;
      }
      let change = { from: diff.from + from, to: diff.toA + from, insert: TextClass.of(text.slice(diff.from, diff.toB).split(`
`)) };
      this.pending = change;
      applyInput(host, host, change.from, change.to, change.insert.toString(), selection, this.composingFlag);
      if (this.pending) {
        this.revertPending(host.state);
        this.setSelection(host.state);
      }
    };
    this.handlers.characterboundsupdate = (e) => {
      let rects = [], prev = null;
      for (let i = this.toEditor(e.rangeStart), end = this.toEditor(e.rangeEnd);i < end; i++) {
        prev = host.charRect(i) ?? prev ?? new DOMRect;
        rects.push(prev);
      }
      context.updateCharacterBounds(e.rangeStart, rects);
    };
    this.handlers.textformatupdate = (e) => {
      let ranges = [];
      for (let f of e.getTextFormats()) {
        if (/none/i.test(f.underlineStyle) || /none/i.test(f.underlineThickness))
          continue;
        let from = this.toEditor(f.rangeStart), to = this.toEditor(f.rangeEnd);
        if (from < to)
          ranges.push({ from, to, thick: !/thin/i.test(f.underlineThickness) });
      }
      host.setComposition(ranges.length ? ranges : null);
    };
    this.handlers.compositionstart = () => {
      this.composingFlag = true;
    };
    this.handlers.compositionend = () => {
      this.composingFlag = false;
      host.setComposition(null);
      let c = this.composition;
      this.composition = null;
      if (c?.drifted)
        this.reset(host.state);
    };
    for (let type in this.handlers)
      context.addEventListener(type, this.handlers[type]);
    this.detach = attachCommon(host, host, el, () => this.composingFlag);
    this.updateBounds();
  }
  get composing() {
    return this.composingFlag;
  }
  focus() {
    this.element.focus({ preventScroll: true });
  }
  blur() {
    this.element.blur();
  }
  hasFocus() {
    return document.activeElement == this.element;
  }
  update(trs, startState) {
    let state = this.host.state;
    let changes = null;
    for (let tr of trs)
      changes = changes ? changes.compose(tr.changes) : tr.changes;
    let startSel = startState.selection.main;
    let c = this.composition;
    if (c && (c.drifted || changes && !changes.touchesRange(startSel.from, startSel.to) && trs.some((tr) => !tr.isUserEvent("input.type") && tr.changes.touchesRange(this.from, this.to)))) {
      c.drifted = true;
      if (changes)
        c.editorBase = changes.mapPos(c.editorBase);
    } else if (changes && !changes.empty && (!this.applyEdits(changes, state) || !this.rangeIsValid(state))) {
      this.pending = null;
      this.reset(state);
    } else if (!this.rangeIsValid(state)) {
      this.reset(state);
    } else {
      if (this.pending)
        this.revertPending(state);
      this.setSelection(state);
    }
    this.updateBounds();
  }
  applyEdits(changes, state) {
    let off = 0, abort = false, pending = this.pending;
    changes.iterChanges((fromA, toA, _fromB, _toB, insert) => {
      if (abort)
        return;
      let dLen = insert.length - (toA - fromA);
      if (pending && toA >= pending.to) {
        if (pending.from == fromA && pending.to == toA && pending.insert.eq(insert)) {
          pending = this.pending = null;
          off += dLen;
          this.to += dLen;
          return;
        }
        pending = null;
        this.revertPending(state);
      }
      fromA += off;
      toA += off;
      if (toA <= this.from) {
        this.from += dLen;
        this.to += dLen;
      } else if (fromA < this.to) {
        if (fromA < this.from || toA > this.to || this.to - this.from + insert.length > MARGIN * 3) {
          abort = true;
          return;
        }
        this.context.updateText(this.toContext(fromA), this.toContext(toA), insert.toString());
        this.to += dLen;
      }
      off += dLen;
    });
    if (pending && !abort)
      this.revertPending(state);
    return !abort;
  }
  resetRange(state) {
    let { head } = state.selection.main;
    this.from = Math.max(0, head - MARGIN);
    this.to = Math.min(state.doc.length, head + MARGIN);
  }
  setState(state) {
    this.pending = null;
    this.composition = null;
    this.reset(state);
    this.updateBounds();
  }
  reset(state) {
    this.resetRange(state);
    this.context.updateText(0, this.context.text.length, state.doc.sliceString(this.from, this.to));
    this.setSelection(state);
  }
  revertPending(state) {
    let p = this.pending;
    if (!p)
      return;
    this.pending = null;
    this.context.updateText(this.toContext(p.from), this.toContext(p.from + p.insert.length), state.doc.sliceString(p.from, p.to));
  }
  setSelection(state) {
    let { main } = state.selection;
    let start = this.toContext(Math.max(this.from, Math.min(this.to, main.anchor)));
    let end = this.toContext(main.head);
    if (this.context.selectionStart != start || this.context.selectionEnd != end)
      this.context.updateSelection(start, end);
  }
  rangeIsValid(state) {
    let { head } = state.selection.main;
    return !(this.from > 0 && head - this.from < MIN_MARGIN || this.to < state.doc.length && this.to - head < MIN_MARGIN || this.to - this.from > MARGIN * 3);
  }
  toEditor(contextPos, clipLen = this.to - this.from) {
    contextPos = Math.min(contextPos, clipLen);
    let c = this.composition;
    return c && c.drifted ? c.editorBase + (contextPos - c.contextBase) : contextPos + this.from;
  }
  toContext(editorPos) {
    let c = this.composition;
    return c && c.drifted ? c.contextBase + (editorPos - c.editorBase) : editorPos - this.from;
  }
  updateBounds() {
    let rect = this.host.surface.getBoundingClientRect();
    this.context.updateControlBounds(rect);
    let cursor = this.host.cursorRect();
    if (cursor) {
      this.context.updateSelectionBounds(cursor);
      placeInputElement(this.element, rect, cursor);
    }
  }
  destroy() {
    for (let type in this.handlers)
      this.context.removeEventListener(type, this.handlers[type]);
    this.detach();
    this.element.editContext = null;
    this.element.remove();
  }
}

class TextareaInput {
  host;
  kind = "textarea";
  element;
  from = 0;
  value = "";
  composingFlag = false;
  detach;
  applying = false;
  constructor(host) {
    this.host = host;
    let el = this.element = document.createElement("textarea");
    el.className = "cv-input";
    styleInputElement(el);
    host.surface.appendChild(el);
    el.addEventListener("input", this.onInput);
    el.addEventListener("compositionstart", this.onCompositionStart);
    el.addEventListener("compositionend", this.onCompositionEnd);
    document.addEventListener("selectionchange", this.onSelectionChange);
    this.detach = attachCommon(host, host, el, () => this.composingFlag);
    this.sync(host.state);
  }
  get composing() {
    return this.composingFlag;
  }
  focus() {
    this.element.focus({ preventScroll: true });
  }
  blur() {
    this.element.blur();
  }
  hasFocus() {
    return document.activeElement == this.element;
  }
  sync(state) {
    let doc = state.doc, main = state.selection.main;
    let first = doc.lineAt(main.from), last = doc.lineAt(main.to);
    let from = doc.line(Math.max(1, first.number - 3)).from;
    let to = doc.line(Math.min(doc.lines, last.number + 3)).to;
    if (to - from > 8000) {
      from = Math.max(first.from, main.from - 4000);
      to = Math.min(last.to, main.to + 4000);
    }
    this.from = from;
    this.value = doc.sliceString(from, to);
    let el = this.element;
    if (el.value != this.value)
      el.value = this.value;
    el.setSelectionRange(main.from - from, main.to - from, main.head < main.anchor ? "backward" : "forward");
    this.position();
  }
  position() {
    let rect = this.host.surface.getBoundingClientRect(), cursor = this.host.cursorRect();
    if (cursor)
      placeInputElement(this.element, rect, cursor);
  }
  onInput = (e) => {
    this.host.noteInput(e.timeStamp);
    if (!this.composingFlag)
      this.host.flushTreeSync();
    let el = this.element, next = el.value, prev = this.value;
    if (next == prev)
      return;
    let main = this.host.state.selection.main, base = this.from;
    let deletes = next.length < prev.length;
    let diff = findDiff(prev, next, (deletes ? main.from : main.to) - base, deletes ? "end" : null);
    this.value = next;
    if (!diff)
      return;
    this.applying = true;
    applyInput(this.host, this.host, base + diff.from, base + diff.toA, next.slice(diff.from, diff.toB), { anchor: base + el.selectionStart, head: base + el.selectionEnd }, this.composingFlag);
    this.applying = false;
    if (!this.composingFlag && this.host.state.doc.sliceString(this.from, this.from + this.value.length) != this.value)
      this.sync(this.host.state);
  };
  onCompositionStart = () => {
    this.composingFlag = true;
  };
  onCompositionEnd = () => {
    this.composingFlag = false;
    this.host.setComposition(null);
    this.sync(this.host.state);
  };
  onSelectionChange = () => {
    if (!this.hasFocus() || this.composingFlag || this.applying)
      return;
    let el = this.element, state = this.host.state;
    let anchor = this.from + (el.selectionDirection == "backward" ? el.selectionEnd : el.selectionStart);
    let head = this.from + (el.selectionDirection == "backward" ? el.selectionStart : el.selectionEnd);
    let main = state.selection.main;
    if (anchor != main.anchor || head != main.head)
      this.host.dispatch({ selection: EditorSelection2.single(Math.min(anchor, state.doc.length), Math.min(head, state.doc.length)), userEvent: "select" });
  };
  update(trs) {
    if (this.applying || this.composingFlag)
      return;
    if (trs.some((tr) => tr.docChanged || tr.selection))
      this.sync(this.host.state);
  }
  setState(state) {
    this.sync(state);
  }
  destroy() {
    let el = this.element;
    el.removeEventListener("input", this.onInput);
    el.removeEventListener("compositionstart", this.onCompositionStart);
    el.removeEventListener("compositionend", this.onCompositionEnd);
    document.removeEventListener("selectionchange", this.onSelectionChange);
    this.detach();
    el.remove();
  }
}
function findDiff(a, b, preferredPos, preferredSide) {
  let minLen = Math.min(a.length, b.length);
  let from = 0;
  while (from < minLen && a.charCodeAt(from) == b.charCodeAt(from))
    from++;
  if (from == minLen && a.length == b.length)
    return null;
  let toA = a.length, toB = b.length;
  while (toA > 0 && toB > 0 && a.charCodeAt(toA - 1) == b.charCodeAt(toB - 1)) {
    toA--;
    toB--;
  }
  if (preferredSide == "end") {
    let adjust = Math.max(0, from - Math.min(toA, toB));
    preferredPos -= toA + adjust - from;
  }
  if (toA < from && a.length < b.length) {
    let move = preferredPos <= from && preferredPos >= toA ? from - preferredPos : 0;
    from -= move;
    toB = from + (toB - toA);
    toA = from;
  } else if (toB < from) {
    let move = preferredPos <= from && preferredPos >= toB ? from - preferredPos : 0;
    from -= move;
    toA = from + (toA - toB);
    toB = from;
  }
  return { from, toA, toB };
}

// src/view/layout.ts
import { findClusterBreak } from "@codemirror/state";
var simpleLine = /^[\x20-\x7e]*$/;
var needsSegmenting = /[^\x00-\x7f]/;
var rtlScripts = "\\u0590-\\u08ff\\ufb1d-\\ufdff\\ufe70-\\ufefc";
var ltrComplex = "\\u0900-\\u0dff\\u1cd0-\\u1cff\\ua8e0-\\ua8ff" + "\\u0e00-\\u0fff\\u1000-\\u109f\\u1780-\\u17ff\\uaa60-\\uaa7f";
var runOf = (cls) => `[${cls}](?:[${cls}\\u200c\\u200d]*[${cls}])?`;
var shapedRun = new RegExp(`${runOf(rtlScripts)}|${runOf(ltrComplex)}`, "g");
var MAX_SHAPED_CELLS = 48;
var segmenter;
function tabCells(x, tab) {
  let cells = tab - (x % tab + tab) % tab;
  return cells < 0.5 - 0.000001 ? cells + tab : cells;
}
function retab(clusters, from, shift, tab) {
  let out = null, delta = 0;
  for (let i = 0;i < clusters.length; i++) {
    let c = clusters[i];
    if (c.from < from)
      continue;
    let cells = c.kind == 1 /* Tab */ ? tabCells(c.col + delta + shift, tab) : c.cells;
    if (!out && (delta || cells != c.cells))
      out = clusters.slice();
    if (out)
      out[i] = { ...c, col: c.col + delta, cells };
    delta += cells - c.cells;
  }
  return out ?? clusters;
}

class LineLayouts {
  atlas;
  tabSize;
  cache = new Map;
  constructor(atlas, tabSize) {
    this.atlas = atlas;
    this.tabSize = tabSize;
  }
  clear() {
    this.cache.clear();
  }
  get(text) {
    if (simpleLine.test(text))
      return null;
    let found = this.cache.get(text);
    if (found)
      return found;
    if (this.cache.size > 4000)
      this.cache.clear();
    found = this.layout(text);
    this.cache.set(text, found);
    return found;
  }
  layout(text) {
    let out = [], col = 0, atlas = this.atlas(), tab = this.tabSize;
    let push = (from, to, seg) => {
      let code = seg.charCodeAt(0);
      if (code == 9) {
        let cells = tabCells(col, tab);
        out.push({ from, to, col, cells, text: seg, kind: 1 /* Tab */ });
        col += cells;
      } else if (code < 32 || code == 127) {
        out.push({ from, to, col, cells: 1, text: String.fromCharCode(code == 127 ? 9249 : 9216 + code), kind: 2 /* Control */ });
        col++;
      } else {
        let cells = seg.length == 1 && code < 128 ? 1 : atlas.cellsOf(seg);
        out.push({ from, to, col, cells, text: seg, kind: 0 /* Text */ });
        col += cells;
      }
    };
    let plain = (from, to) => {
      if (!needsSegmenting.test(text.slice(from, to))) {
        for (let i = from;i < to; i++)
          push(i, i + 1, text[i]);
        return;
      }
      if (segmenter === undefined)
        segmenter = typeof Intl.Segmenter == "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
      if (segmenter) {
        for (let { segment, index } of segmenter.segment(text.slice(from, to)))
          push(from + index, from + index + segment.length, segment);
      } else {
        for (let i = from, next;i < to; i = next) {
          next = Math.min(to, findClusterBreak(text, i, true));
          push(i, next, text.slice(i, next));
        }
      }
    };
    let pos = 0;
    shapedRun.lastIndex = 0;
    for (let m;m = shapedRun.exec(text); ) {
      plain(pos, m.index);
      for (let start = m.index, end = m.index + m[0].length;start < end; ) {
        let stop = Math.min(end, start + MAX_SHAPED_CELLS);
        let piece = text.slice(start, stop);
        let cells = atlas.shapedCells(piece);
        out.push({ from: start, to: start + piece.length, col, cells, text: piece, kind: 3 /* Shaped */ });
        col += cells;
        start += piece.length;
      }
      pos = m.index + m[0].length;
    }
    plain(pos, text.length);
    return out;
  }
  columnAt(text, offset, clusters = this.get(text)) {
    if (!clusters)
      return offset;
    for (let c of clusters) {
      if (offset <= c.from)
        return c.col;
      if (offset < c.to) {
        return c.col + (offset - c.from) / (c.to - c.from) * c.cells;
      }
    }
    let last = clusters[clusters.length - 1];
    return last ? last.col + last.cells : 0;
  }
  offsetAtColumn(text, column, clusters = this.get(text)) {
    if (!clusters)
      return Math.max(0, Math.min(text.length, Math.round(column)));
    for (let c of clusters) {
      if (column < c.col + c.cells / 2 && c.kind != 3 /* Shaped */)
        return c.from;
      if (c.kind == 3 /* Shaped */ && column < c.col + c.cells)
        return c.from + Math.max(0, Math.round((column - c.col) / c.cells * (c.to - c.from)));
    }
    return text.length;
  }
  width(text) {
    let clusters = this.get(text);
    if (!clusters)
      return text.length;
    let last = clusters[clusters.length - 1];
    return last ? last.col + last.cells : 0;
  }
}

// src/view/bidi.ts
function dec(str) {
  let result = [];
  for (let i = 0;i < str.length; i++)
    result.push(1 << +str[i]);
  return result;
}
var LowTypes = dec("88888888888888888888888888888888888666888888787833333333337888888000000000000000000000000008888880000000000000000000000000088888888888888888888888888888888888887866668888088888663380888308888800000000000000000000000800000000000000000000000000000008");
LowTypes[47] = 128 /* CS */;
LowTypes[43] = LowTypes[45] = 32 /* ES */;
var ArabicTypes = dec("4444448826627288999999999992222222222222222222222222222222222222222222222229999999999999999999994444444444644222822222222222222222222222222222222222222222222222222222222222222222222222222222222222222222222222222222999999949999999229989999223333333333");
var Brackets = new Int16Array(128);
for (let p of ["()", "[]", "{}"]) {
  let l = p.charCodeAt(0), r = p.charCodeAt(1);
  Brackets[l] = r;
  Brackets[r] = -l;
}
function charType(ch) {
  if (ch <= 247)
    return LowTypes[ch];
  if (ch < 768)
    return 1 /* L */;
  if (ch <= 879)
    return 512 /* NSM */;
  if (ch < 1424)
    return 1 /* L */;
  if (ch <= 1535)
    return ch >= 1425 && ch <= 1469 || ch == 1471 || ch == 1473 || ch == 1474 || ch == 1476 || ch == 1477 || ch == 1479 ? 512 /* NSM */ : 2 /* R */;
  if (ch <= 1785)
    return ch < 1536 ? 2 /* R */ : ArabicTypes[ch - 1536];
  if (ch <= 2303)
    return ch >= 1984 && ch <= 2143 ? 2 /* R */ : 4 /* AL */;
  if (ch < 8192)
    return 1 /* L */;
  if (ch <= 8203)
    return 256 /* NI */;
  if (ch <= 8205)
    return 512 /* NSM */;
  if (ch == 8206)
    return 1 /* L */;
  if (ch == 8207)
    return 2 /* R */;
  if (ch <= 8297)
    return 256 /* NI */;
  if (ch >= 8352 && ch <= 8399)
    return 64 /* ET */;
  if (ch >= 8592 && ch <= 11263)
    return 256 /* NI */;
  if (ch == 12288)
    return 256 /* NI */;
  if (ch < 55296)
    return 1 /* L */;
  if (ch <= 56319) {
    if (ch >= 55356 && ch <= 55358)
      return 256 /* NI */;
    return ch == 55298 || ch == 55299 || ch == 55354 || ch == 55355 ? 2 /* R */ : 1 /* L */;
  }
  if (ch <= 57343)
    return 512 /* NSM */;
  if (ch < 64285)
    return 1 /* L */;
  if (ch <= 64335)
    return 2 /* R */;
  if (ch <= 65023)
    return 4 /* AL */;
  if (ch <= 65039)
    return ch >= 65024 ? 512 /* NSM */ : 1 /* L */;
  if (ch >= 65136 && ch <= 65278)
    return 4 /* AL */;
  return 1 /* L */;
}
var mirrorPairs = "()[]{}<>«»‹›≤≥";
var mirrors = Object.create(null);
for (let i = 0;i < mirrorPairs.length; i += 2) {
  mirrors[mirrorPairs.charCodeAt(i)] = mirrorPairs.charCodeAt(i + 1);
  mirrors[mirrorPairs.charCodeAt(i + 1)] = mirrorPairs.charCodeAt(i);
}
function mirrorChar(ch) {
  return mirrors[ch] ?? 0;
}
var rtlChars = /[֐-ࣿ‏יִ-﷿ﹰ-﻾]|[\ud802\ud803\ud83a\ud83b][\udc00-\udfff]/;
function isBidiSpace(ch) {
  return ch == 32 || ch == 9 || ch >= 8192 && ch <= 8202 || ch == 12288 || ch == 5760 || ch == 8287;
}
function autoLevel(text) {
  for (let i = 0;i < text.length; i++) {
    let type = charType(text.charCodeAt(i));
    if (type == 1 /* L */)
      return 0;
    if (type == 2 /* R */ || type == 4 /* AL */)
      return 1;
  }
  return 0;
}
var types = [];
function computeCharTypes(line, rFrom, rTo, outerType) {
  for (let i = rFrom, prev = outerType, prevStrong = outerType;i < rTo; i++) {
    let ch = line.charCodeAt(i), type = ch <= 247 ? LowTypes[ch] : charType(ch);
    if (type == 512 /* NSM */)
      type = prev;
    else if (type == 8 /* EN */ && prevStrong == 4 /* AL */)
      type = 16 /* AN */;
    types[i] = type == 4 /* AL */ ? 2 /* R */ : type;
    if (type & 7 /* Strong */)
      prevStrong = type;
    prev = type;
  }
  for (let i = rFrom, prev = outerType, prevStrong = outerType;i < rTo; i++) {
    let type = types[i];
    if (type == 128 /* CS */ || type == 32 /* ES */) {
      if (i < rTo - 1 && prev == types[i + 1] && (type == 128 /* CS */ ? prev & 24 /* Num */ : prev == 8 /* EN */))
        type = types[i] = prev;
      else
        types[i] = 256 /* NI */;
    } else if (type == 64 /* ET */) {
      let end = i + 1;
      while (end < rTo && types[end] == 64 /* ET */)
        end++;
      let replace = i && prev == 8 /* EN */ || end < rTo && types[end] == 8 /* EN */ ? prevStrong == 1 /* L */ ? 1 /* L */ : 8 /* EN */ : 256 /* NI */;
      for (let j = i;j < end; j++)
        types[j] = replace;
      i = end - 1;
    } else if (type == 8 /* EN */ && prevStrong == 1 /* L */) {
      types[i] = 1 /* L */;
    }
    prev = type;
    if (type & 7 /* Strong */)
      prevStrong = type;
  }
}
var BracketStack = [];
function processBracketPairs(line, rFrom, rTo, outerType) {
  let oppositeType = outerType == 1 /* L */ ? 2 /* R */ : 1 /* L */;
  for (let i = rFrom, sI = 0, context = 0, ch, br, type;i < rTo; i++) {
    if ((ch = line.charCodeAt(i)) < 128 && (br = Brackets[ch])) {
      if (br < 0) {
        for (let sJ = sI - 3;sJ >= 0; sJ -= 3) {
          if (BracketStack[sJ + 1] == -br) {
            let flags = BracketStack[sJ + 2];
            let type2 = flags & 2 /* EmbedInside */ ? outerType : !(flags & 4 /* OppositeInside */) ? 0 : flags & 1 /* OppositeBefore */ ? oppositeType : outerType;
            if (type2)
              types[i] = types[BracketStack[sJ]] = type2;
            sI = sJ;
            break;
          }
        }
      } else if (sI == 189 /* MaxDepth */) {
        break;
      } else {
        BracketStack[sI++] = i;
        BracketStack[sI++] = ch;
        BracketStack[sI++] = context;
      }
    } else if ((type = types[i]) & (2 /* R */ | 1 /* L */ | 24 /* Num */)) {
      let embed = (type == 1 /* L */ ? 1 /* L */ : 2 /* R */) == outerType;
      context = embed ? 0 : 1 /* OppositeBefore */;
      for (let sJ = sI - 3;sJ >= 0; sJ -= 3) {
        let cur = BracketStack[sJ + 2];
        if (cur & 2 /* EmbedInside */)
          break;
        if (embed) {
          BracketStack[sJ + 2] |= 2 /* EmbedInside */;
        } else {
          if (cur & 4 /* OppositeInside */)
            break;
          BracketStack[sJ + 2] |= 4 /* OppositeInside */;
        }
      }
    }
  }
}
function processNeutrals(rFrom, rTo, outerType) {
  for (let i = rFrom, prev = outerType;i < rTo; ) {
    let type = types[i];
    if (type == 256 /* NI */) {
      let end = i + 1;
      while (end < rTo && types[end] == 256 /* NI */)
        end++;
      let beforeL = prev == 1 /* L */;
      let afterL = (end < rTo ? types[end] : outerType) == 1 /* L */;
      let replace = beforeL == afterL ? beforeL ? 1 /* L */ : 2 /* R */ : outerType;
      for (let j = i;j < end; j++)
        types[j] = replace;
      i = end;
    } else {
      prev = type;
      i++;
    }
  }
}
function bidiLevels(line, base) {
  let len = line.length, outerType = base ? 2 /* R */ : 1 /* L */;
  computeCharTypes(line, 0, len, outerType);
  processBracketPairs(line, 0, len, outerType);
  processNeutrals(0, len, outerType);
  let levels = new Uint8Array(len);
  for (let i = 0;i < len; i++) {
    let type = types[i];
    levels[i] = base ? type == 2 /* R */ ? 1 : 2 : type == 2 /* R */ ? 1 : type & 24 /* Num */ ? 2 : 0;
  }
  return levels;
}
function reorderRuns(runs) {
  let max = 0, minOdd = 255;
  for (let r of runs) {
    if (r.level > max)
      max = r.level;
    if (r.level & 1 && r.level < minOdd)
      minOdd = r.level;
  }
  for (let level = max;level >= minOdd; level--) {
    for (let i = 0;i < runs.length; ) {
      if (runs[i].level < level) {
        i++;
        continue;
      }
      let end = i + 1;
      while (end < runs.length && runs[end].level >= level)
        end++;
      for (let a = i, b = end - 1;a < b; a++, b--) {
        let tmp = runs[a];
        runs[a] = runs[b];
        runs[b] = tmp;
      }
      i = end;
    }
  }
  let x = 0;
  for (let r of runs) {
    r.x = x;
    x += r.colTo - r.colFrom;
  }
  return x;
}
function spanSide(span, end, dir) {
  return (span.level & 1) == dir == end ? span.to : span.from;
}
function spanForward(span, forward, dir) {
  return forward == ((span.level & 1) == dir);
}
function findSpan(order, index, level, assoc) {
  let maybe = -1;
  for (let i = 0;i < order.length; i++) {
    let span = order[i];
    if (span.from <= index && span.to >= index) {
      if (span.level == level)
        return i;
      if (maybe < 0 || (assoc != 0 ? assoc < 0 ? span.from < index : span.to > index : order[maybe].level > span.level))
        maybe = i;
    }
  }
  return maybe < 0 ? 0 : maybe;
}
function moveVisually(length, order, dir, head, assoc, bidiLevel, forward, next) {
  if (!length)
    return null;
  let startIndex = head, spanI;
  if (head == 0 && assoc < 0) {
    if (!forward)
      return null;
    startIndex = spanSide(order[spanI = 0], false, dir);
  } else if (head == length && assoc > 0) {
    if (forward)
      return null;
    startIndex = spanSide(order[spanI = order.length - 1], true, dir);
  } else {
    spanI = findSpan(order, startIndex, bidiLevel, assoc);
  }
  let span = order[spanI], spanEnd = spanSide(span, forward, dir);
  if (startIndex == spanEnd) {
    let nextI = spanI += forward ? 1 : -1;
    if (nextI < 0 || nextI >= order.length)
      return null;
    span = order[spanI = nextI];
    startIndex = spanSide(span, !forward, dir);
    spanEnd = spanSide(span, forward, dir);
  }
  let nextIndex = next(startIndex, spanForward(span, forward, dir));
  if (nextIndex < span.from || nextIndex > span.to)
    nextIndex = spanEnd;
  let nextSpan = spanI == (forward ? order.length - 1 : 0) ? null : order[spanI + (forward ? 1 : -1)];
  if (nextIndex == spanEnd) {
    if (!nextSpan)
      return forward ? { pos: length, assoc: 1, level: span.level } : { pos: 0, assoc: -1, level: span.level };
    if (nextSpan.level + (forward ? 0 : 1) < span.level)
      return { pos: spanSide(nextSpan, !forward, dir), assoc: spanForward(nextSpan, forward, dir) ? 1 : -1, level: nextSpan.level };
  }
  return { pos: nextIndex, assoc: spanForward(span, forward, dir) ? -1 : 1, level: span.level };
}
function lineSide(order, dir, end) {
  let span = order[end ? order.length - 1 : 0];
  return { pos: spanSide(span, end, dir), assoc: spanForward(span, !end, dir) ? 1 : -1 };
}

// src/view/rowmap.ts
var CHUNK = 512;
var MAX_CHUNK = 1024;

class RowMap {
  chunks = [];
  lineStart = new Float64Array(16);
  rowStart = new Float64Array(16);
  dirtyFrom = 0;
  total = 0;
  lines = 0;
  gen = 0;
  constructor(lines) {
    this.rebuild(lines);
  }
  rebuild(lines, valid = false) {
    this.gen++;
    this.chunks = [];
    for (let at = 0;at < lines; at += CHUNK) {
      let len = Math.min(CHUNK, lines - at);
      let c = newChunk(len, CHUNK);
      c.valid = valid;
      this.chunks.push(c);
    }
    if (!this.chunks.length)
      this.chunks.push(newChunk(0, CHUNK));
    this.lines = lines;
    this.dirtyFrom = 0;
  }
  get chunkCount() {
    return this.chunks.length;
  }
  get totalRows() {
    this.fix();
    return this.total;
  }
  fix() {
    let n = this.chunks.length;
    if (this.dirtyFrom > n)
      return;
    if (this.lineStart.length < n + 1) {
      let size = Math.max(n + 1, this.lineStart.length * 2);
      let ls = new Float64Array(size), rs = new Float64Array(size);
      ls.set(this.lineStart.subarray(0, this.dirtyFrom));
      rs.set(this.rowStart.subarray(0, this.dirtyFrom));
      this.lineStart = ls;
      this.rowStart = rs;
    }
    let i = this.dirtyFrom;
    let lines = i ? this.lineStart[i - 1] + this.chunks[i - 1].len : 0;
    let rows = i ? this.rowStart[i - 1] + this.chunks[i - 1].rows : 0;
    for (;i < n; i++) {
      this.lineStart[i] = lines;
      this.rowStart[i] = rows;
      lines += this.chunks[i].len;
      rows += this.chunks[i].rows;
    }
    this.lineStart[n] = lines;
    this.rowStart[n] = rows;
    this.total = rows;
    this.dirtyFrom = n + 1;
  }
  dirty(i) {
    if (i < this.dirtyFrom)
      this.dirtyFrom = i;
  }
  find(n) {
    this.fix();
    let lo = 0, hi = this.chunks.length - 1, line = n - 1;
    while (lo < hi) {
      let mid = lo + hi + 1 >> 1;
      if (this.lineStart[mid] <= line)
        lo = mid;
      else
        hi = mid - 1;
    }
    return { chunk: lo, at: line - this.lineStart[lo] };
  }
  count(n) {
    let { chunk, at } = this.find(n);
    return this.chunks[chunk].counts[at];
  }
  rowsBefore(n) {
    let { chunk, at } = this.find(n);
    let c = this.chunks[chunk], rows = this.rowStart[chunk];
    for (let i = 0;i < at; i++)
      rows += c.counts[i];
    return rows;
  }
  lineAtRow(row) {
    this.fix();
    row = Math.max(0, Math.min(this.total - 1, row));
    let lo = 0, hi = this.chunks.length - 1;
    while (lo < hi) {
      let mid = lo + hi + 1 >> 1;
      if (this.rowStart[mid] <= row)
        lo = mid;
      else
        hi = mid - 1;
    }
    while (lo < this.chunks.length - 1 && this.rowStart[lo] + this.chunks[lo].rows <= row)
      lo++;
    let c = this.chunks[lo], rows = this.rowStart[lo], lastVisible = -1, lastStart = rows;
    for (let i = 0;i < c.len; i++) {
      let k = c.counts[i];
      if (k > 0) {
        if (row < rows + k)
          return { line: this.lineStart[lo] + i + 1, rowStart: rows };
        lastVisible = i;
        lastStart = rows;
      }
      rows += k;
    }
    if (lastVisible >= 0)
      return { line: this.lineStart[lo] + lastVisible + 1, rowStart: lastStart };
    return { line: Math.max(1, this.lineStart[lo] + 1), rowStart: rows };
  }
  splice(n, remove, insert) {
    this.gen++;
    let { chunk, at } = this.find(Math.min(n, this.lines + 1));
    if (n > this.lines) {
      chunk = this.chunks.length - 1;
      at = this.chunks[chunk].len;
    }
    let first = chunk;
    let ci = chunk, o = at, left = remove;
    while (left > 0 && ci < this.chunks.length) {
      let c2 = this.chunks[ci];
      let take = Math.min(left, c2.len - o);
      if (take > 0) {
        let gone = 0;
        for (let i = o;i < o + take; i++)
          gone += c2.counts[i];
        c2.counts.copyWithin(o, o + take, c2.len);
        c2.len -= take;
        c2.rows -= gone;
        c2.valid = false;
        left -= take;
      }
      if (left > 0) {
        ci++;
        o = 0;
      }
    }
    let c = this.chunks[chunk];
    if (insert > 0) {
      if (c.len + insert <= MAX_CHUNK) {
        if (c.counts.length < c.len + insert) {
          let next = new Int32Array(Math.max(MAX_CHUNK, c.len + insert));
          next.set(c.counts.subarray(0, c.len));
          c.counts = next;
        }
        c.counts.copyWithin(at + insert, at, c.len);
        c.counts.fill(1, at, at + insert);
        c.len += insert;
        c.rows += insert;
        c.valid = false;
      } else {
        let tail = newChunk(c.len - at, MAX_CHUNK);
        let tailRows = 0;
        for (let i = at;i < c.len; i++)
          tailRows += tail.counts[i - at] = c.counts[i];
        tail.rows = tailRows;
        c.len = at;
        c.rows -= tailRows;
        c.valid = false;
        let added = [];
        for (let done = 0;done < insert; done += CHUNK)
          added.push(newChunk(Math.min(CHUNK, insert - done), CHUNK));
        this.chunks.splice(chunk + 1, 0, ...added, tail);
      }
    }
    for (let i = this.chunks.length - 1;i >= first && this.chunks.length > 1; i--)
      if (!this.chunks[i].len)
        this.chunks.splice(i, 1);
    this.lines += insert - remove;
    this.dirty(first);
    if (this.chunks.length > this.lines / CHUNK * 2 + 32)
      this.repack();
  }
  repack() {
    let out = [];
    for (let c of this.chunks) {
      let last = out[out.length - 1];
      if (last && last.len + c.len <= CHUNK) {
        if (last.counts.length < last.len + c.len) {
          let next = new Int32Array(MAX_CHUNK);
          next.set(last.counts.subarray(0, last.len));
          last.counts = next;
        }
        last.counts.set(c.counts.subarray(0, c.len), last.len);
        last.len += c.len;
        last.rows += c.rows;
        last.valid = last.valid && c.valid;
      } else {
        out.push(c);
      }
    }
    this.chunks = out;
    this.dirty(0);
  }
  invalidate(a, b) {
    if (!this.lines)
      return;
    this.gen++;
    let from = this.find(Math.max(1, a)).chunk, to = this.find(Math.min(this.lines, Math.max(a, b))).chunk;
    for (let i = from;i <= to; i++)
      this.chunks[i].valid = false;
  }
  invalidateAll() {
    this.gen++;
    for (let c of this.chunks)
      c.valid = false;
  }
  clone() {
    let copy = new RowMap(0);
    copy.copyFrom(this);
    return copy;
  }
  copyFrom(other) {
    this.gen++;
    this.chunks = other.chunks.map((c) => ({ ...c, counts: c.counts.slice() }));
    this.lines = other.lines;
    this.dirtyFrom = 0;
  }
  chunkOf(n) {
    return this.find(Math.max(1, Math.min(this.lines, n))).chunk;
  }
  isValid(i) {
    return this.chunks[i].valid;
  }
  chunkLines(i) {
    this.fix();
    return { first: this.lineStart[i] + 1, len: this.chunks[i].len };
  }
  measure(i, rows) {
    this.fix();
    let c = this.chunks[i], first = this.lineStart[i] + 1, total = 0;
    for (let k = 0;k < c.len; k++)
      total += c.counts[k] = rows(first + k);
    let delta = total - c.rows;
    c.rows = total;
    c.valid = true;
    if (delta)
      this.dirty(i + 1);
    return delta;
  }
  markValid(i) {
    this.chunks[i].valid = true;
  }
  setIn(i, k, count) {
    let c = this.chunks[i], delta = count - c.counts[k];
    if (!delta)
      return 0;
    c.counts[k] = count;
    c.rows += delta;
    this.dirty(i + 1);
    return delta;
  }
  fill(a, b, count) {
    if (b < a)
      return;
    let { chunk, at } = this.find(a), left = b - a + 1;
    this.dirty(chunk + 1);
    for (let ci = chunk;left > 0 && ci < this.chunks.length; ci++, at = 0) {
      let c = this.chunks[ci], end = Math.min(c.len, at + left);
      for (let i = at;i < end; i++) {
        c.rows += count - c.counts[i];
        c.counts[i] = count;
      }
      left -= end - at;
    }
  }
  set(n, count) {
    let { chunk, at } = this.find(n);
    let c = this.chunks[chunk], delta = count - c.counts[at];
    if (!delta)
      return 0;
    c.counts[at] = count;
    c.rows += delta;
    this.dirty(chunk + 1);
    return delta;
  }
}
function newChunk(len, capacity) {
  let counts = new Int32Array(Math.max(capacity, len));
  counts.fill(1, 0, len);
  return { counts, len, rows: len, valid: false };
}

// src/view/lines.ts
var MAX_CACHE = 3000;

class LineModel {
  host;
  map = null;
  cache = new Map;
  wrap = 0;
  version = 0;
  dirty = false;
  wrapIndent = "same";
  lastJoins = [];
  hadBlocks = false;
  direction = "ltr";
  alignCols = 0;
  bidiVersion = 0;
  spanCache = new Map;
  constructor(host) {
    this.host = host;
  }
  get identity() {
    return !this.map;
  }
  setWrap(cols, indent = this.wrapIndent) {
    cols = Math.max(0, Math.floor(cols));
    if (cols == this.wrap && indent == this.wrapIndent)
      return false;
    this.wrap = cols;
    this.wrapIndent = indent;
    this.cache.clear();
    this.syncMode(true);
    return true;
  }
  setDirection(direction, alignCols) {
    let changed = false;
    alignCols = Math.max(0, Math.floor(alignCols));
    if (direction != this.direction) {
      this.direction = direction;
      this.cache.clear();
      this.spanCache.clear();
      changed = true;
    }
    if (alignCols != this.alignCols) {
      this.alignCols = alignCols;
      if (this.direction != "ltr") {
        for (let [k, vl] of this.cache)
          if (vl.rtl)
            this.cache.delete(k);
        changed = true;
      }
    }
    if (changed) {
      this.bidiVersion++;
      this.version++;
    }
    return changed;
  }
  baseLevel(text) {
    let dir = this.direction;
    return dir == "ltr" ? 0 : dir == "rtl" ? 1 : simpleLine.test(text) ? 0 : autoLevel(text);
  }
  syncMode(remeasure = false) {
    let need = this.wrap > 0 || this.host.decos.joins.length > 0 || this.host.decos.blockCount > 0;
    if (!need) {
      if (this.map) {
        this.map = null;
        this.version++;
      }
      return;
    }
    if (!this.wrap && !this.host.decos.blockCount) {
      this.rebuildNoWrap();
      return;
    }
    if (!this.map) {
      this.map = new RowMap(this.host.doc.lines);
      this.version++;
    } else if (this.map.lines != this.host.doc.lines) {
      this.map.rebuild(this.host.doc.lines);
      this.version++;
    } else if (remeasure) {
      this.map.invalidateAll();
      this.version++;
    }
    this.dirty = true;
  }
  rebuildNoWrap() {
    let doc = this.host.doc, joins = this.host.decos.joins;
    let map = this.map ??= new RowMap(0);
    map.rebuild(doc.lines, true);
    for (let i = 0;i < joins.length; i += 2)
      map.fill(doc.lineAt(joins[i]).number + 1, doc.lineAt(joins[i + 1]).number, 0);
    this.version++;
  }
  get totalRows() {
    return this.map ? this.map.totalRows : this.host.doc.lines;
  }
  head = undefined;
  get headBlocks() {
    if (this.head === undefined) {
      let found = this.host.decos.blockCount ? this.blockBefore(1) : null;
      this.head = found && found.map((point) => ({ point, rows: this.host.blockRows(point) }));
    }
    return this.head;
  }
  get headRows() {
    let head = this.headBlocks, rows = 0;
    if (head)
      for (let b of head)
        rows += b.rows;
    return rows;
  }
  vlineStart(n) {
    let decos = this.host.decos;
    if (!decos.joins.length)
      return n;
    let doc = this.host.doc;
    for (;; ) {
      let j = decos.joinAt(doc.line(n).from);
      if (j < 0)
        return n;
      n = doc.lineAt(decos.joins[j * 2]).number;
    }
  }
  innerAt(vl, r) {
    if (vl.inner) {
      for (let b of vl.inner)
        if (r >= b.row && r < b.row + b.rows)
          return b;
    }
    return null;
  }
  textRow(vl) {
    let b = vl.inner?.[0];
    if (!b || b.row > 0 || b.point.from > vl.from)
      return { row: 0, line: vl.first };
    return { row: b.rows, line: this.host.doc.lineAt(b.point.to).number };
  }
  covered(n) {
    return this.host.decos.coverCount > 0 && !this.hidden(n) && this.vline(n).cover != null;
  }
  hidden(n) {
    let decos = this.host.decos;
    return decos.joins.length > 0 && decos.joinAt(this.host.doc.line(n).from) >= 0;
  }
  rowOf(n) {
    if (!this.map)
      return n - 1;
    return this.map.rowsBefore(this.vlineStart(n));
  }
  lineAtRow(row) {
    if (!this.map) {
      let line = Math.max(1, Math.min(this.host.doc.lines, Math.floor(row) + 1));
      return { line, rowStart: line - 1 };
    }
    return this.map.lineAtRow(Math.floor(row));
  }
  rowsAt(n) {
    return this.map ? this.map.count(n) : 1;
  }
  vline(n) {
    let start = this.vlineStart(n);
    let found = this.cache.get(start);
    if (found)
      return found;
    if (this.cache.size > MAX_CACHE)
      this.cache.clear();
    found = this.build(start);
    this.cache.set(start, found);
    return found;
  }
  mapChanges(changes, startDoc, doc) {
    this.head = undefined;
    if (this.cache.size) {
      let next = new Map;
      for (let vl of this.cache.values()) {
        if (changes.touchesRange(vl.from, vl.to))
          continue;
        let from = changes.mapPos(vl.from);
        let delta = from - vl.from;
        vl.from = from;
        vl.to += delta;
        let first = doc.lineAt(from).number, dl = first - vl.first;
        vl.first = first;
        vl.last += dl;
        next.set(first, vl);
      }
      this.cache = next;
    }
    if (this.map) {
      let ranges = [];
      changes.iterChangedRanges((fromA, toA, fromB, toB) => {
        ranges.push(startDoc.lineAt(fromA).number, startDoc.lineAt(toA).number, doc.lineAt(fromB).number, doc.lineAt(toB).number);
      });
      for (let i = ranges.length - 4;i >= 0; i -= 4)
        this.map.splice(ranges[i], ranges[i + 1] - ranges[i] + 1, ranges[i + 3] - ranges[i + 2] + 1);
      this.version++;
      this.dirty = true;
    }
  }
  invalidate(ranges) {
    if (!ranges.length)
      return;
    this.head = undefined;
    let doc = this.host.doc;
    for (let [k, vl] of this.cache)
      for (let i = 0;i < ranges.length; i += 2)
        if (vl.from <= ranges[i + 1] && vl.to >= ranges[i]) {
          this.cache.delete(k);
          break;
        }
    let joins = this.host.decos.joins;
    let joinsChanged = joins.length != this.lastJoins.length || joins.some((v, i) => v != this.lastJoins[i]);
    this.lastJoins = joins.slice();
    let blocks = this.host.decos.blockCount > 0;
    if (blocks != this.hadBlocks) {
      this.hadBlocks = blocks;
      this.syncMode(true);
    } else if (!this.wrap && !blocks) {
      if (joinsChanged)
        this.syncMode();
    } else if (!this.map) {
      this.syncMode();
    } else {
      let map = this.map;
      for (let i = 0;i < ranges.length; i += 2) {
        let a = Math.max(1, this.vlineStart(doc.lineAt(Math.min(ranges[i], doc.length)).number) - 1);
        let b = Math.min(doc.lines, doc.lineAt(Math.min(ranges[i + 1], doc.length)).number + 1);
        if (b - a > 400) {
          map.invalidate(a, b);
          this.dirty = true;
          continue;
        }
        let pos = doc.line(a).from, iter = doc.iterLines(a, b + 1);
        for (let n = a;n <= b; n++) {
          let text = iter.next().value;
          map.set(n, this.lineRows(n, text, pos));
          pos += text.length + 1;
        }
      }
    }
    this.version++;
  }
  saveRows() {
    if (!this.map)
      return null;
    let saved = this.map.clone();
    this.invalidateDecorated(saved);
    return saved;
  }
  restoreRows(saved) {
    if (!this.map || saved.lines != this.host.doc.lines)
      return false;
    this.map.copyFrom(saved);
    this.invalidateDecorated(this.map);
    this.cache.clear();
    this.head = undefined;
    this.dirty = true;
    this.version++;
    return true;
  }
  invalidateDecorated(map) {
    let doc = this.host.doc, decos = this.host.decos;
    let lineOf = (pos) => doc.lineAt(Math.min(pos, doc.length)).number;
    for (let p of decos.points)
      map.invalidate(lineOf(p.from), lineOf(p.to) + 1);
    let joins = decos.joins;
    for (let i = 0;i < joins.length; i += 2)
      map.invalidate(lineOf(joins[i]), lineOf(joins[i + 1]));
  }
  reset() {
    this.cache.clear();
    this.head = undefined;
    this.syncMode(true);
    this.version++;
  }
  measure(a, b, anchor) {
    let map = this.map, res = { above: 0, total: 0 };
    if (!map)
      return res;
    let lines = this.host.doc.lines;
    let from = map.chunkOf(Math.max(1, a)), to = map.chunkOf(Math.min(lines, b));
    for (let c = from;c <= to; c++) {
      if (map.isValid(c))
        continue;
      let { first, len } = map.chunkLines(c);
      let before = anchor > first ? map.rowsBefore(anchor) : 0;
      let delta = this.measureChunk(c);
      if (delta) {
        res.total += delta;
        if (anchor >= first + len)
          res.above += delta;
        else if (anchor > first)
          res.above += map.rowsBefore(anchor) - before;
        this.version++;
      }
    }
    return res;
  }
  measureIdle(around, anchor, deadline) {
    let map = this.map, res = { above: 0, total: 0, done: true };
    if (!map) {
      this.dirty = false;
      return res;
    }
    let center = map.chunkOf(around), n = map.chunkCount;
    for (let d = 0;d < n * 2; d++) {
      let c = d % 2 ? center + (d + 1) / 2 : center - d / 2;
      if (c < 0 || c >= n || map.isValid(c))
        continue;
      if (performance.now() > deadline) {
        res.done = false;
        break;
      }
      let m = this.measurePart(c, anchor, deadline);
      res.above += m.above;
      res.total += m.total;
      if (!m.done) {
        res.done = false;
        break;
      }
    }
    if (res.done)
      this.dirty = false;
    return res;
  }
  idleAt = null;
  measurePart(c, anchor, deadline) {
    let map = this.map, doc = this.host.doc, res = { above: 0, total: 0, done: true };
    let { first, len } = map.chunkLines(c), last = first + len - 1;
    let at = this.idleAt, start = at && at.gen == map.gen && at.line > first && at.line <= last ? at.line : first;
    let pos = doc.line(start).from, n = start;
    for (let iter = doc.iterLines(start, last + 1);!iter.next().done; n++) {
      if (n > start && (n - start) % 16 == 0 && performance.now() > deadline) {
        res.done = false;
        break;
      }
      let text = iter.value, delta = map.setIn(c, n - first, this.lineRows(n, text, pos));
      pos += text.length + 1;
      if (delta) {
        res.total += delta;
        if (n < anchor)
          res.above += delta;
      }
    }
    if (res.done) {
      map.markValid(c);
      this.idleAt = null;
    } else {
      this.idleAt = { gen: map.gen, line: n };
    }
    if (res.total)
      this.version++;
    return res;
  }
  measureChunk(c) {
    let map = this.map, host = this.host, doc = host.doc, decos = host.decos;
    let { first, len } = map.chunkLines(c);
    let pos = doc.line(first).from;
    let texts = [];
    for (let iter = doc.iterLines(first, first + len);!iter.next().done; )
      texts.push(iter.value);
    return map.measure(c, (n) => {
      let text = texts[n - first], from = pos;
      pos += text.length + 1;
      return this.lineRows(n, text, from);
    });
  }
  scratch = [];
  lineRows(n, text, from) {
    let decos = this.host.decos, wrap = this.wrap;
    if (decos.joins.length && decos.joinAt(from) >= 0)
      return 0;
    if (decos.points.length) {
      this.scratch.length = 0;
      let end = from + text.length;
      if (decos.pointsIn(from, end, this.scratch).length || decos.blockCount && n < this.host.doc.lines && this.blockBefore(n + 1)) {
        let vl = this.vline(n);
        return vl.rows + vl.blockRows;
      }
    }
    if (!wrap)
      return 1;
    if (simpleLine.test(text))
      return asciiRows(text, wrap, this.indentOf(text));
    return this.vline(n).rows;
  }
  build(n) {
    let { doc, decos, layouts } = this.host;
    let line = doc.line(n), from = line.from, to = line.to, last = n;
    if (decos.joins.length) {
      for (let j = decos.joins, i = 0;i < j.length; i += 2) {
        if (j[i] > to)
          break;
        if (j[i] >= from && j[i + 1] > to) {
          let end = doc.lineAt(j[i + 1]);
          to = end.to;
          last = end.number;
        }
      }
    }
    let all = decos.points.length ? decos.pointsIn(from, to) : [];
    let points = decos.blockCount ? all.filter((p) => !p.block) : all;
    let vl = {
      first: n,
      last,
      from,
      to,
      text: line.text,
      layout: null,
      pieces: null,
      width: 0,
      breaks: null,
      breakPos: null,
      rows: 1,
      indent: 0,
      blocks: null,
      blockRows: 0,
      cover: null,
      inner: null,
      flush: null,
      bidi: null,
      rtl: false
    };
    if (decos.blockCount) {
      let blocks = all.filter((p) => p.block && p.side > 0);
      if (last < doc.lines)
        blocks = blocks.concat(this.blockBefore(last + 1) ?? []);
      if (blocks.length) {
        vl.blocks = blocks.map((point) => ({ point, rows: this.host.blockRows(point) }));
        vl.blockRows = vl.blocks.reduce((s, b) => s + b.rows, 0);
      }
    }
    let cover = decos.coverCount ? all.find((p) => p.blockReplace && p.from == from && p.to == to) : null;
    if (cover) {
      let widget = cover.deco.spec.widget;
      vl.cover = cover;
      vl.rows = widget ? this.host.blockRows(cover) : 0;
      vl.pieces = [{
        kind: 2 /* Replace */,
        from: 0,
        to: to - from,
        col: 0,
        cells: 0,
        text: "",
        lineStart: 0,
        colBase: 0,
        layout: null,
        point: cover,
        label: null
      }];
      return vl;
    }
    if (!points.length && last == n) {
      vl.width = layouts.width(line.text);
    } else {
      vl.pieces = this.buildPieces(from, to, points);
      let lastPiece = vl.pieces[vl.pieces.length - 1];
      vl.width = lastPiece ? lastPiece.col + lastPiece.cells : 0;
    }
    this.host.noteWidth?.(vl.width);
    let inner = decos.coverCount > 0 && vl.pieces != null && vl.pieces.some((p) => p.point?.blockReplace);
    if (inner || this.wrap && vl.width > this.wrap) {
      let breaks = [], breakPos = [];
      let indent = vl.indent = this.wrap ? this.indentOf(vl.text) : 0;
      if (!vl.pieces && simpleLine.test(vl.text))
        asciiBreaks(vl.text, this.wrap, breaks, indent);
      else
        unitBreaks(vl, layouts, this.wrap || Infinity, indent, breaks, breakPos, (p) => this.host.blockRows(p));
      if (breaks.length) {
        vl.breaks = breaks;
        vl.breakPos = breakPos.length ? breakPos : breaks.slice();
        vl.rows = breaks.length + 1;
      }
    }
    this.buildBidi(vl);
    return vl;
  }
  buildBidi(vl) {
    let base = this.baseLevel(vl.text);
    if (!base) {
      let rtl = false;
      if (!vl.pieces)
        rtl = !simpleLine.test(vl.text) && rtlChars.test(vl.text);
      else
        for (let p of vl.pieces)
          if (p.kind == 0 /* Text */ && !simpleLine.test(p.text) && rtlChars.test(p.text)) {
            rtl = true;
            break;
          }
      if (!rtl)
        return;
    }
    let u = new Units;
    if (!vl.pieces) {
      u.text(vl.text, clustersOf(this.host.layouts, vl), bidiLevels(vl.text, base), 0, 0, vl.text.length, 0);
    } else {
      let levels = null, lineStart = -1;
      for (let p of vl.pieces) {
        if (p.kind == 0 /* Text */) {
          if (p.lineStart != lineStart || !levels) {
            lineStart = p.lineStart;
            levels = bidiLevels(p.text, base);
          }
          u.text(p.text, clustersOf(this.host.layouts, p), levels, p.lineStart, p.from - p.lineStart, p.to - p.lineStart, p.col - p.colBase);
        } else {
          u.push(p.from, p.to, p.col, p.cells, -1, 0);
        }
      }
      u.resolveNeutral(base);
    }
    let rows = [], align = this.wrap || this.alignCols;
    for (let r = 0, i = 0;r < vl.rows; r++) {
      let end = this.rowEndCol(vl, r) - 0.000001, start = i, last = r == vl.rows - 1;
      while (i < u.length && (last || u.col[i] < end))
        i++;
      let runs = u.runs(start, i, base);
      let width = reorderRuns(runs);
      let x0 = base ? Math.max(0, align - width - this.rowX(vl, r)) : this.rowX(vl, r);
      rows.push({ runs, x0, width });
    }
    vl.bidi = rows;
    vl.rtl = base == 1;
  }
  lineSpans(text) {
    let base = this.baseLevel(text);
    if (!base && (simpleLine.test(text) || !rtlChars.test(text)))
      return [{ from: 0, to: text.length, level: 0 }];
    let key = base + text, found = this.spanCache.get(key);
    if (found)
      return found;
    if (this.spanCache.size > 500)
      this.spanCache.clear();
    let u = new Units;
    u.text(text, this.host.layouts.get(text), bidiLevels(text, base), 0, 0, text.length, 0);
    let runs = u.runs(0, u.length, base);
    reorderRuns(runs);
    if (base)
      runs.reverse();
    found = runs.length ? runs.map((r) => ({ from: r.from, to: r.to, level: r.level })) : [{ from: 0, to: 0, level: base }];
    this.spanCache.set(key, found);
    return found;
  }
  buildPieces(from, to, points) {
    let { doc, layouts } = this.host;
    let pieces = [], col = 0, pos = from, origin = 0;
    let text = (a, b) => {
      while (a <= b) {
        let line = doc.lineAt(a), end = Math.min(b, line.to);
        let clusters = layouts.get(line.text), layout = null;
        let colBase = layouts.columnAt(line.text, a - line.from, clusters);
        if (clusters && col - origin != colBase && line.text.indexOf("\t", a - line.from) >= 0) {
          let moved = retab(clusters, a - line.from, col - origin - colBase, layouts.tabSize);
          if (moved != clusters)
            layout = moved;
        }
        let cells = layouts.columnAt(line.text, end - line.from, layout ?? clusters) - colBase;
        pieces.push({
          kind: 0 /* Text */,
          from: a - from,
          to: end - from,
          col,
          cells,
          text: line.text,
          lineStart: line.from - from,
          colBase,
          layout,
          point: null,
          label: null
        });
        col += cells;
        if (end >= b)
          break;
        a = end + 1;
      }
    };
    for (let p of points) {
      if (p.from < pos || p.from > to)
        continue;
      text(pos, p.from);
      let widget = p.deco.spec.widget ?? null;
      let label = widget && !p.blockReplace ? this.host.widgetSpec(widget) : null;
      let cells = label ? (label.cells ?? layouts.width(label.text)) + (label.padLeft ?? 0) + (label.padRight ?? 0) : 0;
      let isReplace = p.deco.isReplace;
      pieces.push({
        kind: isReplace ? 2 /* Replace */ : 1 /* Widget */,
        from: p.from - from,
        to: p.to - from,
        col,
        cells,
        text: "",
        lineStart: 0,
        colBase: 0,
        layout: null,
        point: p,
        label
      });
      col += cells;
      if (p.blockReplace)
        origin = col;
      pos = isReplace ? p.to : p.from;
    }
    text(pos, to);
    return pieces;
  }
  indentOf(text) {
    return wrapIndentColumns(text, this.host.layouts.tabSize, Math.floor(this.wrap / 2), this.wrapIndent);
  }
  blockBefore(n) {
    let line = this.host.doc.line(n);
    let found = this.host.decos.pointsIn(line.from, line.to).filter((p) => p.block && p.side < 0);
    return found.length ? found : null;
  }
  colAt(vl, pos, side = 1) {
    let layouts = this.host.layouts;
    if (!vl.pieces)
      return layouts.columnAt(vl.text, pos, clustersOf(layouts, vl));
    let ps = vl.pieces;
    for (let i = 0;i < ps.length; i++) {
      let p = ps[i];
      if (p.kind == 0 /* Text */) {
        if (pos < p.from)
          return p.col;
        if (pos < p.to || pos == p.to && !nextAt(ps, i, pos, side)) {
          return p.col + layouts.columnAt(p.text, pos - p.lineStart, clustersOf(layouts, p)) - p.colBase;
        }
      } else if (p.kind == 1 /* Widget */) {
        if (pos < p.from || pos == p.from && p.point.side > 0)
          return p.col;
      } else {
        if (pos <= p.from)
          return p.col;
        if (pos < p.to)
          return side < 0 ? p.col : p.col + p.cells;
      }
    }
    return vl.width;
  }
  posAtCol(vl, col) {
    let layouts = this.host.layouts;
    if (!vl.pieces)
      return layouts.offsetAtColumn(vl.text, col, clustersOf(layouts, vl));
    let ps = vl.pieces;
    for (let p of ps) {
      if (col >= p.col + p.cells && p !== ps[ps.length - 1])
        continue;
      if (p.kind == 0 /* Text */) {
        let off = layouts.offsetAtColumn(p.text, col - p.col + p.colBase, clustersOf(layouts, p)) + p.lineStart;
        return Math.max(p.from, Math.min(p.to, off));
      }
      if (p.kind == 1 /* Widget */)
        return p.from;
      return col < p.col + p.cells / 2 ? p.from : p.to;
    }
    return vl.to - vl.from;
  }
  rowAt(vl, pos, side = 1) {
    let bp = vl.breakPos;
    if (!bp)
      return 0;
    let r = 0;
    while (r < bp.length && (pos > bp[r] || pos == bp[r] && side >= 0))
      r++;
    return r;
  }
  rowStartCol(vl, r) {
    return r && vl.breaks ? vl.breaks[r - 1] : 0;
  }
  rowX(vl, r) {
    return r && !vl.flush?.includes(r) ? vl.indent : 0;
  }
  rowEndCol(vl, r) {
    return vl.breaks && r < vl.breaks.length ? vl.breaks[r] : vl.width;
  }
  guideRows(vl, col, f) {
    if (vl.rows <= 1 || col >= vl.indent)
      return f(0, Math.min(1, vl.rows));
    let flush = vl.flush;
    if (!flush)
      return f(0, vl.rows);
    let start = 0;
    for (let r = 1;r <= vl.rows; r++) {
      if (r < vl.rows && !flush.includes(r))
        continue;
      if (r > start)
        f(start, r);
      start = r + 1;
    }
  }
  coordsIn(vl, pos, side = 1) {
    if (vl.cover)
      return { row: pos > 0 ? Math.max(0, vl.rows - 1) : 0, x: 0 };
    if (vl.inner)
      for (let b of vl.inner) {
        let from = b.point.from - vl.from, to = b.point.to - vl.from;
        if (b.rows && (pos == from && side >= 0 || pos > from && pos < to))
          return { row: b.row, x: 0 };
        if (b.rows && pos == to && side < 0)
          return { row: b.row + b.rows - 1, x: 0 };
      }
    let r = this.rowAt(vl, pos, side);
    let col = this.colAt(vl, pos, side);
    if (vl.bidi) {
      let row = vl.bidi[r], run = runAt(row, pos, side);
      if (!run)
        return { row: r, x: vl.rtl ? row.x0 + row.width : row.x0 };
      if (side > 0 && pos == vl.to - vl.from || side < 0 && pos == 0)
        return { row: r, x: side > 0 == !vl.rtl ? row.x0 + row.width : row.x0 };
      col = Math.max(run.colFrom, Math.min(run.colTo, col));
      return { row: r, x: row.x0 + run.x + (run.level & 1 ? run.colTo - col : col - run.colFrom) };
    }
    return { row: r, x: col - this.rowStartCol(vl, r) + this.rowX(vl, r) };
  }
  colAtX(vl, r, x) {
    if (!vl.bidi)
      return { col: this.rowStartCol(vl, r) + x - this.rowX(vl, r), run: null };
    let row = vl.bidi[r], runs = row.runs;
    if (!runs.length)
      return { col: this.rowStartCol(vl, r), run: null };
    let lx = x - row.x0, run = runs[0];
    for (let i = 0;i < runs.length; i++) {
      run = runs[i];
      if (lx < run.x + run.colTo - run.colFrom)
        break;
    }
    let off = Math.max(0, Math.min(run.colTo - run.colFrom, lx - run.x));
    return { col: run.level & 1 ? run.colTo - off : run.colFrom + off, run };
  }
  boxX(vl, r, col, cells) {
    let row = vl.bidi[r], found = this.runAtCol(vl, r, col);
    if (!found)
      return row.x0;
    return row.x0 + found.x + (found.level & 1 ? found.colTo - col - cells : col - found.colFrom);
  }
  runAtCol(vl, r, col) {
    let found = null;
    for (let run of vl.bidi[r].runs) {
      if (col >= run.colFrom - 0.000001 && col < run.colTo - 0.000001)
        return run;
      if (!found && Math.abs(col - run.colTo) < 0.000001)
        found = run;
    }
    return found;
  }
  rowRight(vl, r) {
    if (vl.bidi)
      return vl.bidi[r].x0 + vl.bidi[r].width;
    return this.rowEndCol(vl, r) - this.rowStartCol(vl, r) + this.rowX(vl, r);
  }
  colSpans(vl, a, b, f) {
    let r = 0, breaks = vl.breaks;
    if (breaks)
      while (r < breaks.length && breaks[r] <= a)
        r++;
    for (;a < b && r < vl.rows; r++) {
      let rs = this.rowStartCol(vl, r), end = Math.min(b, breaks && r < breaks.length ? breaks[r] : Infinity);
      if (!vl.bidi) {
        f(r, a - rs + this.rowX(vl, r), end - a);
      } else {
        let row = vl.bidi[r];
        for (let run of row.runs) {
          let lo = Math.max(a, run.colFrom), hi = Math.min(end, run.colTo);
          if (hi > lo)
            f(r, row.x0 + run.x + (run.level & 1 ? run.colTo - hi : lo - run.colFrom), hi - lo);
        }
      }
      a = end;
    }
  }
  colWindow(vl, r, x1, x2) {
    if (!vl.bidi) {
      let shift = this.rowStartCol(vl, r) - this.rowX(vl, r);
      return { from: x1 + shift, to: x2 + shift };
    }
    let row = vl.bidi[r], from = Infinity, to = -Infinity;
    for (let run of row.runs) {
      let lo = Math.max(x1 - row.x0, run.x), hi = Math.min(x2 - row.x0, run.x + run.colTo - run.colFrom);
      if (hi < lo)
        continue;
      let a = run.level & 1 ? run.colTo - (hi - run.x) : run.colFrom + (lo - run.x);
      let b = run.level & 1 ? run.colTo - (lo - run.x) : run.colFrom + (hi - run.x);
      from = Math.min(from, a);
      to = Math.max(to, b);
    }
    return from > to ? { from: 0, to: 0 } : { from, to };
  }
  posInRow(vl, r, x) {
    if (vl.cover)
      return r < vl.rows / 2 ? { pos: 0, side: 1 } : { pos: vl.to - vl.from, side: -1 };
    let b = this.innerAt(vl, r);
    if (b)
      return r - b.row < b.rows / 2 ? { pos: b.point.from - vl.from, side: 1 } : { pos: b.point.to - vl.from, side: -1 };
    if (vl.bidi) {
      let { col: col2, run } = this.colAtX(vl, r, x);
      if (!run)
        return { pos: r && vl.breakPos ? vl.breakPos[r - 1] : 0, side: 0 };
      let pos2 = Math.max(run.from, Math.min(run.to, this.posAtCol(vl, col2)));
      return { pos: pos2, side: run.to == run.from ? 0 : pos2 == run.to ? -1 : pos2 == run.from ? 1 : 0 };
    }
    let start = this.rowStartCol(vl, r), end = this.rowEndCol(vl, r);
    let col = Math.max(start, Math.min(end, start + x - this.rowX(vl, r)));
    let pos = this.posAtCol(vl, col);
    let bp = vl.breakPos;
    if (bp) {
      if (r > 0 && pos < bp[r - 1])
        pos = bp[r - 1];
      if (r < bp.length && pos >= bp[r])
        return { pos: bp[r], side: -1 };
    }
    return { pos, side: 0 };
  }
}
function runAt(row, pos, side) {
  let best = null;
  for (let run of row.runs) {
    if (run.from > pos || run.to < pos)
      continue;
    if (!best || (side < 0 ? run.from < pos && !(best.from < pos) : side > 0 ? run.to > pos && !(best.to > pos) : run.level < best.level))
      best = run;
  }
  return best;
}
function clustersOf(layouts, x) {
  return x.layout ?? layouts.get(x.text);
}

class Units {
  static from = new Int32Array(256);
  static to = new Int32Array(256);
  static col = new Float64Array(256);
  static cells = new Float64Array(256);
  static level = new Int16Array(256);
  static space = new Uint8Array(256);
  length = 0;
  get col() {
    return Units.col;
  }
  push(from, to, col, cells, level, space) {
    let n = this.length++;
    if (n == Units.from.length)
      Units.grow();
    Units.from[n] = from;
    Units.to[n] = to;
    Units.col[n] = col;
    Units.cells[n] = cells;
    Units.level[n] = level;
    Units.space[n] = space;
  }
  static grow() {
    let size = Units.from.length * 2;
    let copy = (a, make) => {
      let b = make(size);
      b.set(a);
      return b;
    };
    Units.from = copy(Units.from, (n) => new Int32Array(n));
    Units.to = copy(Units.to, (n) => new Int32Array(n));
    Units.col = copy(Units.col, (n) => new Float64Array(n));
    Units.cells = copy(Units.cells, (n) => new Float64Array(n));
    Units.level = copy(Units.level, (n) => new Int16Array(n));
    Units.space = copy(Units.space, (n) => new Uint8Array(n));
  }
  text(text, clusters, levels, lineStart, from, to, colShift) {
    if (!clusters) {
      for (let i = from;i < to; i++) {
        let ch = text.charCodeAt(i);
        this.push(lineStart + i, lineStart + i + 1, i + colShift, 1, levels[i], ch == 9 ? 2 : ch == 32 ? 1 : 0);
      }
      return;
    }
    for (let c of clusters) {
      if (c.to <= from)
        continue;
      if (c.from >= to)
        break;
      let level = 255, space = 0;
      if (c.kind == 1 /* Tab */)
        space = 2;
      else if (c.to - c.from == 1 && isBidiSpace(text.charCodeAt(c.from)))
        space = 1;
      else
        for (let i = c.from;i < c.to; i++)
          if (levels[i] < level && !isBidiSpace(text.charCodeAt(i)))
            level = levels[i];
      if (level == 255)
        level = levels[c.from];
      this.push(lineStart + c.from, lineStart + c.to, c.col + colShift, c.cells, level, space);
    }
  }
  resolveNeutral(base) {
    let level = Units.level;
    for (let i = 0;i < this.length; i++) {
      if (level[i] >= 0)
        continue;
      let j = i + 1;
      while (j < this.length && level[j] < 0)
        j++;
      let before = i ? level[i - 1] : base, after = j < this.length ? level[j] : base;
      level[i] = before == after ? before : base;
    }
  }
  runs(start, end, base) {
    let runs = [], space = Units.space, levels = Units.level, cols = Units.col, cells = Units.cells;
    let trail = end;
    while (trail > start && space[trail - 1])
      trail--;
    for (let i = start;i < end; i++) {
      let level = levels[i];
      if (i >= trail || space[i] == 2)
        level = base;
      else if (space[i] == 1) {
        let j = i + 1;
        while (j < end && space[j] == 1)
          j++;
        if (j < end && space[j] == 2)
          level = base;
      }
      let last = runs.length ? runs[runs.length - 1] : null, col = cols[i];
      if (last && last.level == level) {
        last.to = Units.to[i];
        last.colTo = col + cells[i];
      } else {
        runs.push({ from: Units.from[i], to: Units.to[i], colFrom: col, colTo: col + cells[i], level, x: 0 });
      }
    }
    return runs;
  }
}
function nextAt(ps, i, pos, side) {
  let n = ps[i + 1];
  if (!n || n.from != pos)
    return null;
  return n.kind == 1 /* Widget */ ? n.point.side < 0 ? n : null : n.kind == 2 /* Replace */ && side >= 0 ? n : null;
}
function wrapIndentColumns(text, tabSize, limit, mode) {
  if (mode == "none" || limit <= 0)
    return 0;
  let extra = typeof mode == "number" ? Math.max(0, Math.round(mode)) : mode == "indent" ? tabSize : mode == "deepIndent" ? 2 * tabSize : 0;
  let first = text.charCodeAt(0);
  if (first != 32 && first != 9)
    return Math.min(extra, typeof mode == "number" ? limit : Math.floor(limit / tabSize) * tabSize);
  let step = text.includes("\t") && typeof mode != "number" ? tabSize : 1;
  let cap = Math.max(0, Math.floor(limit / step) * step), cols = 0;
  for (let i = 0;i < text.length; i++) {
    let c = text.charCodeAt(i);
    if (c == 32)
      cols++;
    else if (c == 9)
      cols += tabSize - cols % tabSize;
    else
      break;
    if (cols >= cap)
      return cap;
  }
  return Math.min(cap, Math.ceil((cols + extra) / step) * step);
}
var asciiClass = new Uint8Array(128).fill(4 /* Op */);
for (let i = 0;i < 128; i++) {
  let ch = String.fromCharCode(i);
  if (/[\w$'"`\\@#]/.test(ch))
    asciiClass[i] = 0 /* Word */;
}
asciiClass[32] = asciiClass[9] = 1 /* Space */;
for (let ch of "([{")
  asciiClass[ch.charCodeAt(0)] = 2 /* Open */;
for (let ch of ")]},;.:")
  asciiClass[ch.charCodeAt(0)] = 3 /* Close */;
function canBreak(a, b) {
  if (b == 1 /* Space */)
    return false;
  if (a == 1 /* Space */)
    return true;
  if (b == 3 /* Close */)
    return false;
  if (a == 5 /* Wide */ || b == 5 /* Wide */)
    return true;
  return !(a == 0 /* Word */ && b == 0 /* Word */ || a == 4 /* Op */ && b == 4 /* Op */);
}
function asciiRows(text, cols, indent = 0) {
  if (text.length <= cols)
    return 1;
  let rows = 1;
  for (let start = 0, len = text.length;len - start > (start ? cols - indent : cols); rows++) {
    let brk = asciiBreak(text, start, start ? cols - indent : cols);
    if (brk < 0)
      break;
    start = brk;
  }
  return rows;
}
function asciiBreak(text, start, cols) {
  let limit = start + cols, len = text.length;
  if (text.charCodeAt(limit) == 32) {
    let brk = limit;
    while (brk < len && text.charCodeAt(brk) == 32)
      brk++;
    return brk >= len ? -1 : brk;
  }
  for (let p = limit;p > start; p--) {
    if (canBreak(asciiClass[text.charCodeAt(p - 1)], asciiClass[text.charCodeAt(p)])) {
      if (hasNonSpace(text, start, p))
        return p;
      break;
    }
  }
  return limit;
}
function hasNonSpace(text, from, to) {
  for (let i = from;i < to; i++)
    if (text.charCodeAt(i) != 32)
      return true;
  return false;
}
function asciiBreaks(text, cols, out, indent = 0) {
  for (let start = 0, len = text.length;len - start > (start ? cols - indent : cols); ) {
    let brk = asciiBreak(text, start, start ? cols - indent : cols);
    if (brk < 0)
      break;
    out.push(brk);
    start = brk;
  }
  return out;
}
function unitBreaks(vl, layouts, wrap, indent, breaks, breakPos, blockRows) {
  let rowStart = 0, rowIndent = 0, opp = -1, oppPos = 0, content = false, prev = 1 /* Space */;
  let moved = 0;
  let unit = (col, cells, pos, _end, kind) => {
    if (content && col > rowStart && canBreak(prev, kind)) {
      opp = col;
      oppPos = pos;
    }
    prev = kind;
    if (kind == 1 /* Space */)
      return;
    while (col + cells - rowStart > wrap - rowIndent + 0.000001 && col > rowStart) {
      let useOpp = opp > rowStart && opp <= col;
      let bc = useOpp ? opp : col, bp = useOpp ? oppPos : pos;
      breaks.push(bc);
      breakPos.push(bp);
      rowStart = bc;
      rowIndent = indent;
      opp = -1;
    }
    content = true;
  };
  let block = (p, col) => {
    let point = p.point, rows = point.deco.spec.widget ? blockRows(point) : 0;
    let starts = [];
    for (let i = 0;i < rows; i++)
      starts.push(p.from);
    if (p.to < vl.to - vl.from)
      starts.push(p.to);
    let first = p.from > 0 ? breaks.length + 1 : 0;
    if (p.from == 0)
      starts.shift();
    for (let pos of starts) {
      breaks.push(col);
      breakPos.push(pos);
    }
    (vl.inner ??= []).push({ point, row: first, rows });
    let flush = vl.flush ??= [];
    for (let r = first;r <= first + rows; r++)
      if (r > 0)
        flush.push(r);
    rowStart = col;
    rowIndent = 0;
    opp = -1;
    content = false;
    prev = 1 /* Space */;
  };
  let textUnits = (text, layout, lineStart, from, to, colShift) => {
    let clusters = layout ?? layouts.get(text);
    if (!clusters) {
      for (let i = from;i < to; i++)
        unit(i + colShift + moved, 1, lineStart + i, lineStart + i + 1, asciiClass[text.charCodeAt(i)]);
      return null;
    }
    let out = null, start = moved;
    for (let i = 0;i < clusters.length; i++) {
      let c = clusters[i];
      if (c.to <= from)
        continue;
      if (c.from >= to)
        break;
      let col = c.col + colShift + moved, cells = c.cells;
      if (c.kind == 1 /* Tab */)
        cells = tabCells(col - rowStart + rowIndent, layouts.tabSize);
      if (out || cells != c.cells || moved != start)
        (out ??= clusters.slice())[i] = { ...c, col: c.col + moved - start, cells };
      moved += cells - c.cells;
      let code = c.text.charCodeAt(0);
      let kind = c.kind == 1 /* Tab */ ? 1 /* Space */ : c.text.length == 1 && code < 128 ? asciiClass[code] : c.kind == 0 /* Text */ && code > 11903 ? 5 /* Wide */ : 0 /* Word */;
      unit(col, cells, lineStart + c.from, lineStart + c.to, kind);
    }
    return out;
  };
  if (!vl.pieces) {
    let layout = textUnits(vl.text, vl.layout, 0, 0, vl.text.length, 0);
    if (layout)
      vl.layout = layout;
    vl.width += moved;
    return;
  }
  for (let p of vl.pieces) {
    let start = moved;
    if (p.kind == 0 /* Text */) {
      let layout = textUnits(p.text, p.layout, p.lineStart, p.from - p.lineStart, p.to - p.lineStart, p.col - p.colBase);
      if (layout)
        p.layout = layout;
      p.cells += moved - start;
    } else if (p.point?.blockReplace) {
      block(p, p.col + moved);
    } else if (p.cells > 0) {
      unit(p.col + moved, p.cells, p.from, p.to, 5 /* Wide */);
    }
    p.col += start;
  }
  vl.width += moved;
}

// src/view/mouse.ts
import { EditorSelection as EditorSelection4 } from "@codemirror/state";
import { EditorView as EditorView6 } from "@codemirror/view";

// src/view/touchselect.ts
import { CharCategory, EditorSelection as EditorSelection3, EditorState, Facet as Facet2, findClusterBreak as findClusterBreak2 } from "@codemirror/state";
import { EditorView as EditorView5 } from "@codemirror/view";
var TAP_INTERVAL = 400;
var HIT_SLOP = 0.6;
var AUTOSCROLL_ZONE = 1.2;

class TouchSelection {
  host;
  config;
  mode = "none";
  version = 0;
  handleSize;
  style;
  menuWanted = false;
  menuShown = false;
  menuTrigger = "selection";
  cursorTimer = null;
  lastTap = { time: 0, pos: -1, count: 0 };
  drag = null;
  autoscrollFrame = 0;
  own = false;
  magnifierPoint = null;
  constructor(host, config = {}) {
    this.host = host;
    this.config = config;
    this.handleSize = config.handleSize ?? 20;
    this.style = config.style ?? (ios ? "ios" : "android");
  }
  get dragging() {
    return !!this.drag;
  }
  setMode(mode) {
    if (mode != this.mode) {
      this.mode = mode;
      this.version++;
      this.host.requestFrame();
    }
    if (this.cursorTimer != null)
      clearTimeout(this.cursorTimer);
    this.cursorTimer = null;
    if (mode == "cursor" && this.style == "android") {
      this.cursorTimer = setTimeout(() => {
        this.cursorTimer = null;
        if (this.mode == "cursor" && !this.drag) {
          this.setMode("none");
          if (this.menuTrigger == "cursor")
            this.hideMenu();
        }
      }, this.config.cursorHandleTimeout ?? 3000);
    }
  }
  select(anchor, head, assoc = 0) {
    this.own = true;
    try {
      let selection = anchor == head ? EditorSelection3.create([EditorSelection3.cursor(head, assoc)]) : EditorSelection3.single(anchor, head);
      this.host.dispatch({ selection, userEvent: "select.pointer", scrollIntoView: false });
    } finally {
      this.own = false;
    }
  }
  showMenu(trigger, handle) {
    this.menuWanted = true;
    this.menuTrigger = trigger;
    this.emitShow(handle);
  }
  emitShow(handle) {
    if (!this.config.onMenu)
      return;
    this.menuShown = true;
    this.config.onMenu({
      type: "show",
      trigger: this.menuTrigger,
      selectionRect: this.selectionRect(),
      handleRect: handle ? this.handleRect(handle) : this.mode == "selection" ? this.handleRect("end") : null,
      readOnly: this.host.state.readOnly
    });
  }
  hideMenu(transient = false) {
    if (!transient)
      this.menuWanted = false;
    if (this.menuShown) {
      this.menuShown = false;
      this.config.onMenu?.({ type: "hide", transient });
    }
  }
  openMenu() {
    let sel = this.host.state.selection.main;
    if (!sel.empty)
      this.setMode("selection");
    this.showMenu(sel.empty ? "cursor" : "selection", null);
  }
  selectionRect() {
    let sel = this.host.state.selection.main, lh = this.host.lineHeight;
    let a = this.host.handleAnchor(sel.from), b = this.host.handleAnchor(sel.to);
    let rect = this.host.surface.getBoundingClientRect();
    let left = a.y == b.y ? Math.min(a.x, b.x) : rect.left, right = a.y == b.y ? Math.max(a.x, b.x) : rect.right;
    return new DOMRect(left, a.y - lh, Math.max(1, right - left), b.y - (a.y - lh));
  }
  handles() {
    if (!this.handleSize)
      return [];
    let sel = this.host.state.selection.main;
    if (this.mode == "cursor" && sel.empty)
      return [{ kind: "cursor", pos: sel.head, side: sel.assoc }];
    if (this.mode == "selection" && !sel.empty)
      return [{ kind: "start", pos: sel.from, side: 1 }, { kind: "end", pos: sel.to, side: -1 }];
    return [];
  }
  handleRect(kind) {
    let sel = this.host.state.selection.main, s = this.handleSize;
    let pos = kind == "start" ? sel.from : kind == "end" ? sel.to : sel.head;
    let { x, y } = this.host.handleAnchor(pos, kind == "start" ? 1 : kind == "end" ? -1 : sel.assoc);
    if (this.style == "ios") {
      let lh = this.host.lineHeight, k = s / 2;
      if (kind == "cursor")
        return new DOMRect(x - 1, y - lh, 2, lh);
      return new DOMRect(x - k / 2, kind == "start" ? y - lh - k : y - lh, k, lh + k);
    }
    if (kind == "cursor") {
      let d = s * Math.SQRT2;
      return new DOMRect(x - d / 2, y, d, d);
    }
    return new DOMRect(kind == "start" ? x - s : x, y, s, s);
  }
  hitHandle(x, y) {
    for (let { kind } of this.handles()) {
      let r = this.handleRect(kind), pad = this.handleSize * HIT_SLOP;
      if (x >= r.left - pad && x <= r.right + pad && y >= r.top - pad / 2 && y <= r.bottom + pad)
        return kind;
    }
    return null;
  }
  onTap(x, y, e) {
    let state = this.host.state;
    let { pos, side } = this.host.posAndSideAtClient(x, y);
    let now = e.timeStamp;
    let t2 = this.lastTap;
    let sameSpot = t2.pos >= 0 && Math.abs(state.doc.lineAt(t2.pos).number - state.doc.lineAt(pos).number) == 0 && Math.abs(t2.pos - pos) <= 2;
    t2.count = now - t2.time < TAP_INTERVAL && sameSpot ? t2.count + 1 : 1;
    t2.time = now;
    t2.pos = pos;
    this.host.focus();
    if (t2.count == 1 && addsSelectionRange(state, e)) {
      let sel = state.selection;
      let next = sel.ranges.length > 1 && removeRangeAround(sel, pos) || sel.addRange(EditorSelection3.cursor(pos, side));
      this.hideMenu();
      this.own = true;
      try {
        this.host.dispatch({ selection: next, userEvent: "select.pointer", scrollIntoView: false });
      } finally {
        this.own = false;
      }
      this.setMode("none");
      return;
    }
    if (extendsSelection(state, e)) {
      this.select(state.selection.main.anchor, pos);
      this.setMode("selection");
      this.showMenu("selection", "end");
      return;
    }
    if (t2.count == 2) {
      if (this.selectWord(pos, this.biasAt(pos, x)))
        this.config.onHaptic?.("word");
      return;
    }
    if (t2.count >= 3) {
      let line = state.doc.lineAt(pos);
      this.select(line.from, Math.min(state.doc.length, line.to + 1));
      this.setMode("selection");
      this.showMenu("selection", "end");
      this.config.onHaptic?.("line");
      return;
    }
    this.hideMenu();
    this.select(pos, pos, side);
    this.setMode(this.handleSize ? "cursor" : "none");
  }
  biasAt(pos, x) {
    return this.host.handleAnchor(pos).x > x ? -1 : 1;
  }
  selectWord(pos, bias) {
    let state = this.host.state;
    let range = this.config.wordRange?.(state, pos) ?? wordRangeAt(state, pos, bias);
    if (!range) {
      this.select(pos, pos);
      this.setMode("cursor");
      return false;
    }
    this.select(range.from, range.to);
    this.setMode("selection");
    this.showMenu("selection", "end");
    return true;
  }
  claimTouch(x, y) {
    let kind = this.hitHandle(x, y);
    if (!kind)
      return false;
    if (kind == "cursor" && this.style == "ios" && performance.now() - this.lastTap.time < TAP_INTERVAL)
      return false;
    let sel = this.host.state.selection.main;
    let pos = kind == "start" ? sel.from : kind == "end" ? sel.to : sel.head;
    let a = this.host.handleAnchor(pos, kind == "start" ? 1 : kind == "end" ? -1 : sel.assoc);
    let fixed = kind == "start" ? sel.to : sel.from;
    this.drag = { kind, dx: a.x - x, dy: a.y - this.host.lineHeight / 2 - y, x, y, moved: false, fixed, fixedTo: fixed };
    if (this.cursorTimer != null)
      clearTimeout(this.cursorTimer);
    this.cursorTimer = null;
    return true;
  }
  onLongPress(x, y) {
    let pos = this.host.posAtClient(x, y);
    this.host.focus();
    let state = this.host.state;
    let main = state.selection.main;
    if (!state.readOnly && !main.empty && this.onSelection(pos, x)) {
      this.hideMenu();
      this.setMode("none");
      this.config.onHaptic?.("drag");
      this.drag = { kind: "text", dx: 0, dy: 0, x, y, moved: false, fixed: main.from, fixedTo: main.to };
      this.host.setDropPos(pos);
      this.lastTap.count = 0;
      return true;
    }
    let range = this.config.wordRange?.(state, pos) ?? wordRangeAt(state, pos, this.biasAt(pos, x)) ?? { from: pos, to: pos };
    this.select(range.from, range.to);
    this.setMode(range.from == range.to ? "cursor" : "selection");
    this.config.onHaptic?.("word");
    this.drag = { kind: "extend", dx: 0, dy: 0, x, y, moved: false, fixed: range.from, fixedTo: range.to };
    this.lastTap.count = 0;
    return true;
  }
  gestureMove(x, y) {
    let d = this.drag;
    if (!d)
      return;
    if (!d.moved && Math.hypot(x - d.x, y - d.y) < 4)
      return;
    if (!d.moved) {
      d.moved = true;
      this.hideMenu(true);
    }
    d.x = x;
    d.y = y;
    this.applyDrag();
    this.autoscroll();
  }
  onSelection(pos, x) {
    let { from, to } = this.host.state.selection.main;
    if (pos < from || pos > to)
      return false;
    if (pos > from && pos < to)
      return true;
    let side = this.biasAt(pos, x);
    return pos == from ? side > 0 : side < 0;
  }
  applyDrag() {
    let d = this.drag;
    let { pos, side } = this.host.posAndSideAtClient(d.x + d.dx, d.y + d.dy);
    if (d.kind == "text") {
      this.host.setDropPos(pos);
      this.magnify();
      return;
    }
    if (d.kind == "cursor") {
      this.select(pos, pos, side);
      this.magnify();
      return;
    }
    let doc = this.host.state.doc, fixed = d.fixed;
    if (d.kind == "extend") {
      if (pos < d.fixed)
        this.select(d.fixedTo, pos);
      else
        this.select(d.fixed, Math.max(pos, d.fixedTo));
      if (this.host.state.selection.main.empty)
        this.setMode("cursor");
      else
        this.setMode("selection");
      this.magnify();
      return;
    }
    if (pos == fixed) {
      let line = doc.lineAt(pos);
      let forward = d.kind == "end";
      pos = forward ? pos < line.to ? line.from + findClusterBreak2(line.text, pos - line.from, true) : Math.min(doc.length, pos + 1) : pos > line.from ? line.from + findClusterBreak2(line.text, pos - line.from, false) : Math.max(0, pos - 1);
    }
    this.select(fixed, pos);
    this.magnify();
  }
  magnify() {
    if (this.config.magnifier === false || !this.drag?.moved)
      return;
    let d = this.drag, rect = this.host.surface.getBoundingClientRect(), lh = this.host.lineHeight;
    if (this.edgeDelta(d.x, d.y, rect).dy) {
      this.endMagnifier();
      return;
    }
    let y = d.kind == "extend" || d.kind == "text" ? d.y - lh : d.y + d.dy - lh / 2;
    this.magnifierPoint = { x: d.x + d.dx - rect.left, y: y - rect.top };
    this.host.requestFrame();
  }
  endMagnifier() {
    if (!this.magnifierPoint)
      return;
    this.magnifierPoint = null;
    this.host.requestFrame();
  }
  edgeDelta(x, y, rect) {
    let zone = this.host.lineHeight * AUTOSCROLL_ZONE;
    let dy = y < rect.top + zone ? -(rect.top + zone - y) : y > rect.bottom - zone ? y - (rect.bottom - zone) : 0;
    let dx = x < rect.left + zone ? -(rect.left + zone - x) : x > rect.right - zone ? x - (rect.right - zone) : 0;
    return { dx, dy };
  }
  autoscroll() {
    cancelAnimationFrame(this.autoscrollFrame);
    let d = this.drag;
    if (!d)
      return;
    let { dx, dy } = this.edgeDelta(d.x, d.y, this.host.surface.getBoundingClientRect());
    if (!dx && !dy)
      return;
    let step = () => {
      if (!this.drag)
        return;
      let top = this.host.scrollTop, left = this.host.scrollLeft;
      this.host.scrollTop = top + Math.sign(dy) * Math.min(40, Math.abs(dy) * 0.35);
      this.host.scrollLeft = left + Math.sign(dx) * Math.min(40, Math.abs(dx) * 0.35);
      if (this.host.scrollTop == top && this.host.scrollLeft == left)
        return;
      this.applyDrag();
      this.autoscrollFrame = requestAnimationFrame(step);
    };
    this.autoscrollFrame = requestAnimationFrame(step);
  }
  gestureEnd(_x, _y, cancelled = false) {
    let d = this.drag;
    this.drag = null;
    this.endMagnifier();
    cancelAnimationFrame(this.autoscrollFrame);
    if (!d)
      return;
    if (d.kind == "text") {
      this.host.setDropPos(null);
      if (d.moved && !cancelled)
        this.dropText(d.fixed, d.fixedTo, this.host.posAtClient(d.x, d.y));
      this.setMode("selection");
      this.showMenu("selection", "end");
      return;
    }
    let sel = this.host.state.selection.main;
    if (d.kind == "cursor") {
      this.setMode("cursor");
      if (!d.moved) {
        if (this.menuShown)
          this.hideMenu();
        else
          this.showMenu("cursor", "cursor");
      }
      return;
    }
    if (sel.empty) {
      this.setMode("cursor");
      return;
    }
    this.setMode("selection");
    this.showMenu("selection", d.kind == "start" ? "start" : "end");
  }
  dropText(from, to, pos) {
    let state = this.host.state;
    this.own = true;
    try {
      if (pos >= from && pos <= to) {
        this.host.dispatch({ selection: EditorSelection3.range(from, to), userEvent: "select.pointer", scrollIntoView: false });
        return;
      }
      let text = clipboardFilter(state, "input", clipboardFilter(state, "output", state.sliceDoc(from, to)));
      if (text.includes("\r"))
        text = text.replace(/\r\n?/g, `
`);
      if (!text)
        return;
      let changes = state.changes([{ from, to }, { from: pos, insert: text }]);
      this.host.dispatch({
        changes,
        selection: EditorSelection3.range(changes.mapPos(pos, -1), changes.mapPos(pos, 1)),
        userEvent: "move.drop",
        scrollIntoView: false
      });
    } finally {
      this.own = false;
    }
  }
  onScrollStart() {
    if (this.menuShown)
      this.hideMenu(true);
  }
  onScrollEnd() {
    if (this.menuWanted && !this.menuShown && !this.drag)
      this.emitShow(null);
  }
  onUpdate(trs) {
    let t2 = this.lastTap;
    if (t2.pos >= 0) {
      for (let tr of trs)
        if (tr.docChanged)
          t2.pos = tr.changes.mapPos(t2.pos);
    }
    if (this.own)
      return;
    let docChanged = trs.some((tr) => tr.docChanged);
    let selChanged = trs.some((tr) => tr.selection);
    if (!docChanged && !selChanged)
      return;
    if (this.mode != "none")
      this.setMode("none");
    this.hideMenu();
  }
  reset() {
    if (this.drag?.kind == "text")
      this.host.setDropPos(null);
    this.drag = null;
    this.endMagnifier();
    this.lastTap = { time: 0, pos: -1, count: 0 };
    if (this.mode != "none")
      this.setMode("none");
    this.hideMenu();
  }
  destroy() {
    if (this.drag?.kind == "text")
      this.host.setDropPos(null);
    if (this.cursorTimer != null)
      clearTimeout(this.cursorTimer);
    cancelAnimationFrame(this.autoscrollFrame);
  }
}
var mac = typeof navigator != "undefined" && /Mac/.test(navigator.platform);
var ios = typeof navigator != "undefined" && (/iPhone|iPad|iPod/.test(navigator.userAgent) || mac && navigator.maxTouchPoints > 1);
function addsSelectionRange(state, event) {
  if (!state.facet(EditorState.allowMultipleSelections))
    return false;
  let facet = state.facet(EditorView5.clickAddsSelectionRange);
  return facet.length ? facet[0](event) : mac ? event.metaKey : event.ctrlKey;
}
var clickExtendsSelection = Facet2.define();
function extendsSelection(state, event) {
  let facet = state.facet(clickExtendsSelection);
  return facet.length ? facet[0](event) : event.shiftKey;
}
function removeRangeAround(sel, pos) {
  for (let i = 0;i < sel.ranges.length; i++) {
    let { from, to } = sel.ranges[i];
    if (from <= pos && to >= pos)
      return EditorSelection3.create(sel.ranges.slice(0, i).concat(sel.ranges.slice(i + 1)), sel.mainIndex == i ? 0 : sel.mainIndex - (sel.mainIndex > i ? 1 : 0));
  }
  return null;
}
var EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u;
var EMOJI_GROUP = -1;
function wordRangeAt(state, pos, bias = 1) {
  let line = state.doc.lineAt(pos), text = line.text, at = pos - line.from;
  if (!text.length)
    return null;
  let categorize = state.charCategorizer(pos);
  let group = (from, to) => {
    let s = text.slice(from, to);
    return EMOJI.test(s) ? EMOJI_GROUP : categorize(s);
  };
  let before = at > 0 ? findClusterBreak2(text, at, false) : at;
  let after = at < text.length ? findClusterBreak2(text, at, true) : at;
  let sides = bias < 0 ? [[before, at], [at, after]] : [[at, after], [before, at]];
  for (let [from, to] of sides) {
    if (from == to)
      continue;
    let cat = group(from, to);
    if (cat == CharCategory.Space)
      continue;
    while (from > 0) {
      let prev = findClusterBreak2(text, from, false);
      if (group(prev, from) != cat)
        break;
      from = prev;
    }
    while (to < text.length) {
      let next = findClusterBreak2(text, to, true);
      if (group(to, next) != cat)
        break;
      to = next;
    }
    return { from: line.from + from, to: line.from + to };
  }
  return null;
}

// src/view/mouse.ts
function dragMovesSelection(state, event) {
  let facet = state.facet(EditorView6.dragMovesSelection);
  return facet.length ? facet[0](event) : mac ? !event.altKey : !event.ctrlKey;
}
function biasAt(host, pos, x) {
  return host.handleAnchor(pos).x > x ? -1 : 1;
}
function rangeForClick(host, pos, bias, type, side = 0) {
  let state = host.state;
  if (type == 1)
    return EditorSelection4.cursor(pos, side);
  if (type == 2) {
    let word = wordRangeAt(state, pos, bias);
    return word ? EditorSelection4.range(word.from, word.to) : EditorSelection4.cursor(pos);
  }
  let line = state.doc.lineAt(pos);
  return EditorSelection4.range(line.from, Math.min(state.doc.length, line.to + 1));
}
function basicMouseSelection(host, event, type) {
  let start = host.posAtClient(event.clientX, event.clientY);
  let startBias = biasAt(host, start, event.clientX);
  let startSel = host.state.selection;
  return {
    update(update) {
      if (update.docChanged) {
        start = update.changes.mapPos(start);
        startSel = startSel.map(update.changes);
      }
    },
    get(e, extend, multiple) {
      let { pos: cur, side } = host.posAndSideAtClient(e.clientX, e.clientY), removed;
      let range = rangeForClick(host, cur, biasAt(host, cur, e.clientX), type, side);
      if (start != cur && !extend) {
        let startRange = rangeForClick(host, start, startBias, type);
        let from = Math.min(startRange.from, range.from), to = Math.max(startRange.to, range.to);
        range = from < range.from ? EditorSelection4.range(from, to) : EditorSelection4.range(to, from);
      }
      if (extend)
        return startSel.replaceRange(startSel.main.extend(range.from, range.to));
      if (multiple && type == 1 && startSel.ranges.length > 1 && (removed = removeRangeAround(startSel, cur)))
        return removed;
      if (multiple)
        return startSel.addRange(range);
      return EditorSelection4.create([range]);
    }
  };
}
var DRAG_SCROLL_MARGIN = 6;

class MouseSelection {
  host;
  startEvent;
  style;
  mustSelect;
  onDestroy;
  dragging;
  moved = false;
  lastEvent;
  extend;
  multiple;
  scrollSpeed = { x: 0, y: 0 };
  scrollFrame = 0;
  destroyed = false;
  constructor(host, startEvent, style, mustSelect, clickCount, onDestroy) {
    this.host = host;
    this.startEvent = startEvent;
    this.style = style;
    this.mustSelect = mustSelect;
    this.onDestroy = onDestroy;
    this.lastEvent = startEvent;
    this.extend = extendsSelection(host.state, startEvent);
    this.multiple = addsSelectionRange(host.state, startEvent);
    this.dragging = clickCount == 1 && inMainSelection(host, startEvent) ? null : false;
    window.addEventListener("pointermove", this.move);
    window.addEventListener("pointerup", this.up);
    window.addEventListener("pointercancel", this.cancel);
  }
  start() {
    if (this.dragging === false)
      this.select(this.startEvent);
  }
  move = (e) => {
    if (e.pointerType != "mouse")
      return;
    if (e.buttons == 0)
      return this.destroy();
    if (this.dragging || this.dragging == null && Math.hypot(e.clientX - this.startEvent.clientX, e.clientY - this.startEvent.clientY) < 10)
      return;
    if (this.dragging == null) {
      this.dragging = false;
      this.host.surface.draggable = false;
    }
    this.moved = true;
    this.select(this.lastEvent = e);
    let r = this.host.surface.getBoundingClientRect(), m = DRAG_SCROLL_MARGIN;
    let speed = (d) => Math.max(2, Math.min(d * 0.7, 25));
    let sx = e.clientX <= r.left + m ? -speed(r.left + m - e.clientX) : e.clientX >= r.right - m ? speed(e.clientX - r.right + m) : 0;
    let sy = e.clientY <= r.top + m ? -speed(r.top + m - e.clientY) : e.clientY >= r.bottom - m ? speed(e.clientY - r.bottom + m) : 0;
    this.setScrollSpeed(sx, sy);
  };
  up = (e) => {
    if (e.pointerType != "mouse")
      return;
    if (this.dragging == null)
      this.select(this.lastEvent);
    this.destroy();
  };
  cancel = (e) => {
    if (e.pointerType == "mouse")
      this.destroy();
  };
  setScrollSpeed(x, y) {
    this.scrollSpeed = { x, y };
    if ((x || y) && !this.scrollFrame) {
      let step = () => {
        let { x: x2, y: y2 } = this.scrollSpeed;
        if (this.destroyed || !x2 && !y2) {
          this.scrollFrame = 0;
          return;
        }
        let host = this.host, top = host.scrollTop, left = host.scrollLeft;
        host.scrollTop = top + y2;
        host.scrollLeft = left + x2;
        if (host.scrollTop != top || host.scrollLeft != left)
          this.select(this.lastEvent);
        this.scrollFrame = requestAnimationFrame(step);
      };
      this.scrollFrame = requestAnimationFrame(step);
    }
  }
  select(event) {
    let host = this.host, selection = this.style.get(event, this.extend, this.multiple);
    if (this.mustSelect || !selection.eq(host.state.selection, this.dragging === false))
      host.dispatch({ selection, userEvent: "select.pointer" });
    this.mustSelect = false;
  }
  update(update) {
    if (update.transactions.some((tr) => tr.isUserEvent("input.type")))
      this.destroy();
    else if (this.style.update(update))
      setTimeout(() => {
        if (!this.destroyed)
          this.select(this.lastEvent);
      }, 20);
  }
  destroy() {
    if (this.destroyed)
      return;
    this.destroyed = true;
    cancelAnimationFrame(this.scrollFrame);
    window.removeEventListener("pointermove", this.move);
    window.removeEventListener("pointerup", this.up);
    window.removeEventListener("pointercancel", this.cancel);
    this.onDestroy();
  }
}
function inMainSelection(host, event) {
  let { main } = host.state.selection;
  if (main.empty)
    return false;
  let pos = host.posAtClient(event.clientX, event.clientY);
  if (pos < main.from || pos > main.to)
    return false;
  if (pos > main.from && pos < main.to)
    return true;
  let side = biasAt(host, pos, event.clientX);
  return pos == main.from ? side > 0 && pos < main.to : side < 0;
}

class TextDragDrop {
  host;
  dragged = null;
  scrollTime = 0;
  constructor(host) {
    this.host = host;
    let el = host.surface;
    el.addEventListener("dragstart", this.onDragStart);
    el.addEventListener("dragover", this.onDragOver);
    el.addEventListener("dragleave", this.onDragLeave);
    el.addEventListener("drop", this.onDrop);
    el.addEventListener("dragend", this.onDragEnd);
  }
  prepare() {
    this.host.surface.draggable = true;
    this.host.holdFocus(true);
    setTimeout(() => {
      this.host.focus();
      this.host.holdFocus(false);
    }, 0);
  }
  onDragStart = (e) => {
    let host = this.host;
    if (e.target != host.surface)
      return;
    if (host.runEventHandlers("dragstart", e))
      return;
    let range = host.state.selection.main;
    this.dragged = range;
    let text = host.state.sliceDoc(range.from, range.to);
    if (e.dataTransfer) {
      e.dataTransfer.setData("text/plain", clipboardFilter(host.state, "output", text));
      e.dataTransfer.effectAllowed = "copyMove";
      this.setDragImage(e.dataTransfer, text, e);
    }
  };
  setDragImage(dt, text, e) {
    let lines = text.split(`
`), shown = lines.slice(0, 8).map((l) => l.length > 60 ? l.slice(0, 60) + "…" : l);
    if (lines.length > 8)
      shown.push("…");
    let el = document.createElement("pre"), dark = this.host.dark;
    el.textContent = shown.join(`
`);
    Object.assign(el.style, {
      position: "fixed",
      left: "-10000px",
      top: "0",
      margin: "0",
      padding: "2px 4px",
      font: `${this.host.font.size}px ${this.host.font.family}`,
      lineHeight: this.host.lineHeight + "px",
      color: dark ? "#ddd" : "#222",
      background: dark ? "rgba(40,40,40,0.8)" : "rgba(255,255,255,0.8)",
      borderRadius: "3px",
      whiteSpace: "pre",
      pointerEvents: "none"
    });
    document.body.appendChild(el);
    let anchor = this.host.handleAnchor(this.host.state.selection.main.from);
    dt.setDragImage(el, Math.max(0, Math.min(40, e.clientX - anchor.x)), Math.max(0, Math.min(this.host.lineHeight, e.clientY - anchor.y + this.host.lineHeight)));
    setTimeout(() => el.remove(), 0);
  }
  onDragOver = (e) => {
    let host = this.host, dt = e.dataTransfer;
    if (host.runEventHandlers("dragover", e))
      return;
    if (!dt || host.state.readOnly || !(dt.types.includes("text/plain") || dt.types.includes("Files")))
      return;
    e.preventDefault();
    dt.dropEffect = this.dragged && dragMovesSelection(host.state, e) ? "move" : "copy";
    host.setDropPos(host.posAtClient(e.clientX, e.clientY));
    this.autoscroll(e);
  };
  autoscroll(e) {
    let host = this.host, r = host.surface.getBoundingClientRect(), zone = host.lineHeight * 1.5;
    let now = e.timeStamp, dt = Math.min(100, now - this.scrollTime);
    this.scrollTime = now;
    let dy = e.clientY < r.top + zone ? -(r.top + zone - e.clientY) : e.clientY > r.bottom - zone ? e.clientY - (r.bottom - zone) : 0;
    let dx = e.clientX < r.left + zone ? -(r.left + zone - e.clientX) : e.clientX > r.right - zone ? e.clientX - (r.right - zone) : 0;
    if (dy)
      host.scrollTop += dy / zone * dt * 0.8;
    if (dx)
      host.scrollLeft += dx / zone * dt * 0.8;
    if (dx || dy)
      host.setDropPos(host.posAtClient(e.clientX, e.clientY));
  }
  onDragLeave = (e) => {
    if (!this.host.surface.contains(e.relatedTarget))
      this.host.setDropPos(null);
  };
  onDrop = (e) => {
    let host = this.host;
    host.setDropPos(null);
    if (host.runEventHandlers("drop", e) || !e.dataTransfer)
      return;
    e.preventDefault();
    if (host.state.readOnly)
      return;
    let files = e.dataTransfer.files;
    if (files && files.length) {
      let text2 = Array(files.length).fill(null), read = 0;
      let finish = () => {
        if (++read == files.length)
          this.dropText(e, text2.filter((s) => s != null).join(host.state.lineBreak), false);
      };
      for (let i = 0;i < files.length; i++) {
        let reader = new FileReader;
        reader.onerror = finish;
        reader.onload = () => {
          if (!/[\x00-\x08\x0e-\x1f]{2}/.test(reader.result))
            text2[i] = reader.result;
          finish();
        };
        reader.readAsText(files[i]);
      }
      return;
    }
    let text = e.dataTransfer.getData("text/plain");
    if (text)
      this.dropText(e, text, true);
  };
  dropText(e, text, direct) {
    let host = this.host, state = host.state;
    text = clipboardFilter(state, "input", text);
    text = text.includes("\r") ? text.replace(/\r\n?/g, `
`) : text;
    if (!text)
      return;
    let pos = host.posAtClient(e.clientX, e.clientY), dragged = this.dragged;
    let del = direct && dragged && dragMovesSelection(state, e) ? { from: dragged.from, to: dragged.to } : null;
    this.dragged = null;
    host.focus();
    if (del && pos >= del.from && pos <= del.to) {
      host.dispatch({ selection: EditorSelection4.range(del.from, del.to), userEvent: "select.pointer" });
      return;
    }
    let changes = state.changes(del ? [del, { from: pos, insert: text }] : { from: pos, insert: text });
    host.dispatch({
      changes,
      selection: EditorSelection4.range(changes.mapPos(pos, -1), changes.mapPos(pos, 1)),
      userEvent: del ? "move.drop" : "input.drop"
    });
  }
  onDragEnd = (e) => {
    this.host.runEventHandlers("dragend", e);
    this.dragged = null;
    this.host.surface.draggable = false;
    this.host.setDropPos(null);
  };
  destroy() {
    let el = this.host.surface;
    el.removeEventListener("dragstart", this.onDragStart);
    el.removeEventListener("dragover", this.onDragOver);
    el.removeEventListener("dragleave", this.onDragLeave);
    el.removeEventListener("drop", this.onDrop);
    el.removeEventListener("dragend", this.onDragEnd);
  }
}

// src/view/scene.ts
import { MapMode as MapMode2 } from "@codemirror/state";
var FULL_LINE_COLS = 512;
var FULL_WRAP_ROWS = 256;
var MAX_ORIGIN_DISTANCE = 400000;
var FAR = 1e6;
var MARGIN_BATCH = 8;

class Scene {
  host;
  glyphs = new InstanceBuffer(GLYPH_STRIDE, 8192);
  rects = new InstanceBuffer(RECT_STRIDE, 256);
  gutter = new InstanceBuffer(GLYPH_STRIDE, 1024);
  origin = 0;
  segments = new Map;
  gutterSegs = new Map;
  partial = new Set;
  deadGlyphs = 0;
  deadRects = 0;
  deadGutter = 0;
  doc = null;
  stamp = 0;
  ready = { stamp: -1, first: 1, last: 0 };
  lastWant = { first: -1, last: -1 };
  key = [];
  rowsVersion = -1;
  rowsDirty = false;
  forced = [];
  markScratch = [];
  labelStyles = new WeakMap;
  emitted = 0;
  constructor(host) {
    this.host = host;
  }
  reset(origin) {
    this.glyphs.reset();
    this.rects.reset();
    this.gutter.reset();
    this.segments.clear();
    this.gutterSegs.clear();
    this.partial.clear();
    this.deadGlyphs = this.deadRects = this.deadGutter = 0;
    this.origin = origin;
    this.stamp++;
    this.lastWant.first = -1;
    this.forced.length = 0;
  }
  mapChanges(changes, doc) {
    let next = new Map;
    for (let seg of this.segments.values()) {
      let from = changes.mapPos(seg.from, 1, MapMode2.TrackDel);
      let line = from == null ? null : doc.lineAt(from);
      if (!line || line.from != from) {
        this.kill(seg);
        continue;
      }
      seg.line = line.number;
      seg.from = from;
      if (next.has(line.number))
        this.kill(next.get(line.number));
      next.set(line.number, seg);
    }
    this.segments = next;
    for (let [n, g] of this.gutterSegs)
      if (n > doc.lines)
        this.killGutter(n, g);
    this.rowsDirty = true;
  }
  invalidate(ranges) {
    for (let r of ranges)
      this.forced.push(r);
  }
  syncRows(doc) {
    let lines = this.host.lines;
    if (!this.rowsDirty && this.rowsVersion == lines.version)
      return;
    this.rowsDirty = false;
    this.rowsVersion = lines.version;
    let lh = this.host.lineHeight;
    for (let seg of this.segments.values()) {
      if (lines.hidden(seg.line)) {
        this.kill(seg);
        continue;
      }
      let row = lines.rowOf(seg.line);
      if (row != seg.row) {
        this.shiftY(seg, (row - seg.row) * lh);
        seg.row = row;
      }
    }
    for (let [n, g] of this.gutterSegs) {
      if (n > doc.lines || lines.hidden(n) || lines.covered(n)) {
        this.killGutter(n, g);
        continue;
      }
      let { row, num } = this.numberAt(n);
      if (num != g.num) {
        this.killGutter(n, g);
        continue;
      }
      if (row != g.row) {
        let buf = this.gutter, dy = (row - g.row) * lh;
        for (let i = g.n0;i < g.n0 + g.nN; i++)
          buf.f32[i * GLYPH_STRIDE + 1] += dy;
        buf.touch(g.n0);
        g.row = row;
      }
    }
  }
  ensure(doc, syntax, needFirst, needLast, wantFirst, wantLast, colFirst, colLast, rowFirst, rowLast, key, deadline, lineNumbers2, forward) {
    this.emitted = 0;
    let lh = this.host.lineHeight, lines = this.host.lines;
    if (key.length != this.key.length || key.some((v, i) => v !== this.key[i]) || Math.abs(rowFirst - this.origin) * lh > MAX_ORIGIN_DISTANCE) {
      this.key = key;
      this.reset(rowFirst);
    }
    if (this.doc !== doc)
      this.stamp++;
    this.doc = doc;
    this.syncRows(doc);
    if (wantFirst != this.lastWant.first || wantLast != this.lastWant.last) {
      this.lastWant.first = wantFirst;
      this.lastWant.last = wantLast;
      syntax.setVisible(doc.line(wantFirst).from, doc.line(wantLast).to);
    }
    syntax.workVisible();
    let changed = syntax.takeChanged();
    if (changed && changed.other >= 0)
      this.host.syntaxChanged(changed.other);
    let span = colLast - colFirst;
    let win = { colFrom: Math.max(0, colFirst - span), colTo: colLast + span, rowFrom: rowFirst - (rowLast - rowFirst), rowTo: rowLast * 2 - rowFirst };
    let vis = { colFrom: colFirst, colTo: colLast, rowFrom: rowFirst, rowTo: rowLast };
    let stamp = this.stamp;
    let ready = this.ready;
    if (ready.stamp != stamp) {
      ready.stamp = stamp;
      ready.first = 1;
      ready.last = 0;
    }
    let process = (first, last) => {
      let n = first;
      while (n <= last) {
        if (this.segments.get(n)?.stamp === stamp) {
          n++;
          continue;
        }
        let end = n;
        while (end < last && this.segments.get(end + 1)?.stamp !== stamp)
          end++;
        syntax.runsFor(n, end, (k, runs, exact) => {
          let seg = this.segments.get(k);
          if (lines.hidden(k)) {
            if (seg)
              this.kill(seg);
            return;
          }
          let vl = lines.vline(k);
          let brackets = this.host.rainbowColors ? this.host.lineBrackets(k) : null;
          if (seg) {
            if (!seg.forced && seg.vline === vl && sameRuns(seg.runs, runs) && sameRuns(seg.brackets, brackets) && this.covers(seg, vis)) {
              seg.exact = exact;
              seg.runs = runs;
              seg.stamp = stamp;
              return;
            }
            this.kill(seg);
          }
          this.emitLine(k, vl, runs, brackets, exact, lines.rowOf(k), win, syntax);
        });
        n = end + 1;
      }
      if (lineNumbers2) {
        for (let k = first;k <= last; k++)
          if (!this.gutterSegs.has(k) && !lines.hidden(k) && !lines.covered(k))
            this.emitNumber(k);
      }
    };
    let recheck = (a, b, force) => {
      a = Math.max(ready.first, a);
      b = Math.min(ready.last, b);
      if (a > b)
        return;
      for (let n = a;n <= b; n++) {
        let seg = this.segments.get(n);
        if (!seg)
          continue;
        seg.stamp = -1;
        if (force)
          seg.forced = true;
      }
      process(a, b);
    };
    if (changed && ready.last >= ready.first && changed.from <= doc.length)
      recheck(lines.vlineStart(doc.lineAt(changed.from).number), doc.lineAt(Math.min(changed.to, doc.length)).number, false);
    if (this.forced.length) {
      let spans = forcedSpans(this.forced, doc, lines);
      this.forced = [];
      if (ready.last >= ready.first)
        for (let i = 0;i < spans.length; i += 2)
          recheck(spans[i], spans[i + 1], true);
    }
    if (this.partial.size) {
      for (let seg of this.partial) {
        if (seg.line < needFirst || seg.line > needLast || this.covers(seg, vis))
          continue;
        seg.stamp = -1;
        seg.forced = true;
        process(seg.line, seg.line);
      }
    }
    let cover = (a, b) => {
      if (b < a)
        return;
      if (ready.last < ready.first || b < ready.first - 1 || a > ready.last + 1) {
        process(a, b);
        ready.first = a;
        ready.last = b;
        return;
      }
      if (a < ready.first)
        process(a, ready.first - 1);
      if (b > ready.last)
        process(ready.last + 1, b);
      ready.first = Math.min(a, ready.first);
      ready.last = Math.max(b, ready.last);
    };
    cover(needFirst, needLast);
    let ahead = () => {
      for (let a = Math.max(needLast, ready.last) + 1;a <= wantLast && performance.now() < deadline; a += MARGIN_BATCH)
        cover(a, Math.min(wantLast, a + MARGIN_BATCH - 1));
    };
    let behind = () => {
      for (let b = Math.min(needFirst, ready.first) - 1;b >= wantFirst && performance.now() < deadline; b -= MARGIN_BATCH)
        cover(Math.max(wantFirst, b - MARGIN_BATCH + 1), b);
    };
    if (forward) {
      ahead();
      behind();
    } else {
      behind();
      ahead();
    }
    this.evict(wantFirst, wantLast, needLast - needFirst + 1);
    this.compactIfNeeded();
  }
  covers(seg, win) {
    if (seg.complete)
      return true;
    let { from, to } = this.windowFor(seg.vline, seg.row, win);
    return seg.colFrom <= from && seg.colTo >= to;
  }
  windowFor(vl, row, win) {
    let lines = this.host.lines;
    if (!vl.breaks)
      return vl.bidi ? lines.colWindow(vl, 0, win.colFrom, win.colTo) : { from: win.colFrom, to: win.colTo };
    let r0 = Math.max(0, win.rowFrom - row), r1 = Math.min(vl.rows - 1, win.rowTo - row);
    if (r1 < r0)
      return { from: 0, to: 0 };
    return { from: lines.rowStartCol(vl, r0), to: lines.rowEndCol(vl, r1) };
  }
  coverage(first, last) {
    let plain = 0, approx = 0;
    for (let n = first;n <= last; n++) {
      let seg = this.segments.get(n);
      if (!seg)
        continue;
      if (!seg.runs)
        plain++;
      else if (!seg.exact)
        approx++;
    }
    return { plain, approx };
  }
  evict(wantFirst, wantLast, screen) {
    let keepFrom = wantFirst - screen * 2, keepTo = wantLast + screen * 2;
    this.ready.first = Math.max(this.ready.first, keepFrom);
    this.ready.last = Math.min(this.ready.last, keepTo);
    if (this.segments.size > (keepTo - keepFrom + 1) * 1.5) {
      for (let seg of this.segments.values())
        if (seg.line < keepFrom || seg.line > keepTo)
          this.kill(seg);
    }
    if (this.gutterSegs.size > (keepTo - keepFrom + 1) * 1.5) {
      for (let [n, g] of this.gutterSegs)
        if (n < keepFrom || n > keepTo)
          this.killGutter(n, g);
    }
  }
  emitLine(n, vl, runs, brackets, exact, row, win, syntax) {
    this.emitted++;
    let host = this.host, decos = host.decos;
    let g0 = this.glyphs.count, r0 = this.rects.count;
    let complete = vl.breaks ? vl.rows <= FULL_WRAP_ROWS : vl.width <= FULL_LINE_COLS;
    let { from: colFrom, to: colTo } = complete ? { from: 0, to: Infinity } : this.windowFor(vl, row, win);
    let seg = {
      stamp: this.stamp,
      line: n,
      from: vl.from,
      vline: vl,
      runs,
      brackets,
      exact,
      colFrom,
      colTo,
      complete,
      row,
      forced: false,
      g0,
      gN: 0,
      r0,
      rN: 0
    };
    this.segments.set(n, seg);
    if (!complete)
      this.partial.add(seg);
    if (vl.cover)
      return;
    let lh = host.lineHeight;
    let baseY = (row - this.origin) * lh;
    if (!decos.empty) {
      let ls = decos.lineStyle(vl.from);
      if (ls?.background != null)
        pushRect(this.rects, -FAR, baseY, 2 * FAR, vl.rows * lh, ls.background);
    }
    let guides = host.indentGuideColor;
    if (guides != null && !vl.rtl) {
      let { indent, step: unit } = host.guideInfo(n, vl.text), cw = host.cellWidth;
      for (let col = 0;col < indent && col >= colFrom - unit; col += unit) {
        if (col >= colTo)
          continue;
        if (vl.rows == 1)
          pushRect(this.rects, col * cw, baseY, 1, lh, guides);
        else
          host.lines.guideRows(vl, col, (a, b) => pushRect(this.rects, col * cw, baseY + a * lh, 1, (b - a) * lh, guides));
      }
    }
    let em = this.emitContent(this.glyphs, this.rects, vl, runs, brackets, baseY, colFrom, colTo, syntax);
    if (host.whitespace)
      em.whitespace(n, vl, host.whitespace, this.doc);
    seg.gN = this.glyphs.count - g0;
    seg.rN = this.rects.count - r0;
  }
  emitContent(glyphs, rects, vl, runs, brackets, baseY, colFrom, colTo, syntax) {
    let host = this.host, decos = host.decos;
    let marks = decos.empty ? null : decos.markRuns(vl.from, vl.to, vl.from, this.markScratch);
    if (marks && !marks.length)
      marks = null;
    let em = new Emitter(glyphs, rects, host, vl, baseY, colFrom, colTo, marks);
    if (!vl.pieces) {
      if (vl.text.length)
        em.text(vl.text, clustersOf(host.layouts, vl), 0, 0, vl.text.length, 0, runs, brackets);
    } else {
      let lineNo, lineRuns = runs, lineStart = 0, lineBrackets = brackets;
      for (let p of vl.pieces) {
        if (p.kind == 0 /* Text */) {
          if (p.lineStart != lineStart) {
            lineStart = p.lineStart;
            lineNo = this.doc.lineAt(vl.from + p.lineStart).number;
            lineRuns = null;
            syntax.runsFor(lineNo, lineNo, (_k, r) => {
              lineRuns = r;
            });
            lineBrackets = host.rainbowColors ? host.lineBrackets(lineNo) : null;
          }
          if (p.to > p.from)
            em.text(p.text, clustersOf(host.layouts, p), p.lineStart, p.from - p.lineStart, p.to - p.lineStart, p.col - p.colBase, lineRuns, lineBrackets);
        } else if (p.label && p.cells > 0) {
          em.label(p, this.labelStyle(p));
        } else if (p.label?.point) {
          em.point(p, p.label.point);
        }
      }
    }
    em.finish();
    return em;
  }
  emitRow(glyphs, rects, vl, runs, brackets, y, colFrom, colTo, syntax) {
    if (vl.cover)
      return;
    let lines = this.host.lines;
    if (vl.breaks) {
      colFrom = 0;
      colTo = lines.rowEndCol(vl, 0);
    } else if (vl.width <= FULL_LINE_COLS) {
      colFrom = 0;
      colTo = Infinity;
    } else if (vl.bidi) {
      let w = lines.colWindow(vl, 0, colFrom, colTo);
      colFrom = w.from;
      colTo = w.to;
    }
    this.emitContent(glyphs, rects, vl, runs, brackets, y, colFrom, colTo, syntax);
  }
  labelStyle(p) {
    let label = p.label;
    let found = this.labelStyles.get(label);
    if (found === undefined) {
      found = label.style ? resolveMark(label.style) : null;
      this.labelStyles.set(label, found);
    }
    return found;
  }
  numberAt(n) {
    let lines = this.host.lines, row = lines.rowOf(n);
    if (!this.host.decos.coverCount)
      return { row, num: n };
    let t2 = lines.textRow(lines.vline(n));
    return { row: row + t2.row, num: t2.line };
  }
  emitNumber(n) {
    let host = this.host, cw = host.cellWidth, buf = this.gutter;
    let { row, num } = this.numberAt(n);
    let n0 = buf.count, str = String(num), y = (row - this.origin) * host.lineHeight;
    for (let i = 0;i < str.length; i++) {
      let st = host.styles[host.gutterStyle];
      let g = host.atlas.asciiGlyph(st.variant, str.charCodeAt(i));
      pushGlyph(buf, host.gutterRight - (str.length - i) * cw + g.ox, y + g.oy, g, st.color);
    }
    this.gutterSegs.set(n, { n0, nN: buf.count - n0, row, num });
  }
  kill(seg) {
    blankGlyphs(this.glyphs, seg.g0, seg.gN);
    blankRects(this.rects, seg.r0, seg.rN);
    this.deadGlyphs += seg.gN;
    this.deadRects += seg.rN;
    this.partial.delete(seg);
    if (this.segments.get(seg.line) === seg)
      this.segments.delete(seg.line);
  }
  killGutter(n, g) {
    blankGlyphs(this.gutter, g.n0, g.nN);
    this.deadGutter += g.nN;
    this.gutterSegs.delete(n);
  }
  shiftY(seg, dy) {
    let g = this.glyphs, r = this.rects;
    for (let i = seg.g0;i < seg.g0 + seg.gN; i++)
      g.f32[i * GLYPH_STRIDE + 1] += dy;
    for (let i = seg.r0;i < seg.r0 + seg.rN; i++)
      r.f32[i * RECT_STRIDE + 1] += dy;
    g.touch(seg.g0);
    r.touch(seg.r0);
  }
  compactIfNeeded() {
    let g = this.glyphs;
    if (this.deadGlyphs > 4096 && this.deadGlyphs * 2 > g.count)
      this.compactText();
    if (this.deadGutter > 2048 && this.deadGutter * 2 > this.gutter.count)
      this.compactGutter();
  }
  compactText() {
    let segs = [...this.segments.values()];
    segs.sort((a, b) => a.g0 - b.g0);
    let g = this.glyphs, at = 0;
    for (let s of segs) {
      if (s.gN && s.g0 != at)
        g.u32.copyWithin(at * GLYPH_STRIDE, s.g0 * GLYPH_STRIDE, (s.g0 + s.gN) * GLYPH_STRIDE);
      s.g0 = at;
      at += s.gN;
    }
    g.count = at;
    g.touch(0);
    segs.sort((a, b) => a.r0 - b.r0);
    let r = this.rects;
    at = 0;
    for (let s of segs) {
      if (s.rN && s.r0 != at)
        r.u32.copyWithin(at * RECT_STRIDE, s.r0 * RECT_STRIDE, (s.r0 + s.rN) * RECT_STRIDE);
      s.r0 = at;
      at += s.rN;
    }
    r.count = at;
    r.touch(0);
    this.deadGlyphs = this.deadRects = 0;
  }
  compactGutter() {
    let segs = [...this.gutterSegs.values()].sort((a, b) => a.n0 - b.n0);
    let g = this.gutter, at = 0;
    for (let s of segs) {
      if (s.nN && s.n0 != at)
        g.u32.copyWithin(at * GLYPH_STRIDE, s.n0 * GLYPH_STRIDE, (s.n0 + s.nN) * GLYPH_STRIDE);
      s.n0 = at;
      at += s.nN;
    }
    g.count = at;
    g.touch(0);
    this.deadGutter = 0;
  }
}
var runColors = new Uint32Array(MAX_LIGATURE);
var runVariants = new Uint8Array(MAX_LIGATURE);

class Emitter {
  host;
  vl;
  baseY;
  colFrom;
  colTo;
  marks;
  glyphs;
  rects;
  cw;
  lh;
  breaks;
  ri = 0;
  rs = 0;
  next;
  y;
  rx = 0;
  lines;
  synFrom = -1;
  synCls = -1;
  markFrom = -1;
  markId = -1;
  constructor(glyphs, rects, host, vl, baseY, colFrom, colTo, marks) {
    this.host = host;
    this.vl = vl;
    this.baseY = baseY;
    this.colFrom = colFrom;
    this.colTo = colTo;
    this.marks = marks;
    this.glyphs = glyphs;
    this.rects = rects;
    this.cw = host.cellWidth;
    this.lh = host.lineHeight;
    this.breaks = vl.breaks;
    this.next = this.breaks ? this.breaks[0] : Infinity;
    this.y = baseY;
    this.lines = host.lines;
  }
  rtlAt(col) {
    let run = this.lines.runAtCol(this.vl, this.ri, col);
    return run != null && (run.level & 1) == 1;
  }
  xOf(col, cells) {
    return this.vl.bidi ? this.lines.boxX(this.vl, this.ri, col, cells) : col - this.rs + this.rx;
  }
  advance(col) {
    let br = this.breaks;
    while (col >= this.next) {
      this.rs = this.next;
      this.ri++;
      this.next = this.ri < br.length ? br[this.ri] : Infinity;
    }
    this.y = this.baseY + this.ri * this.lh;
    this.rx = this.lines.rowX(this.vl, this.ri);
  }
  text(text, clusters, lineStart, from, to, colShift, runs, brackets = null) {
    let rainbow = brackets && brackets.length ? this.host.rainbowColors : null, bi = 0;
    let host = this.host, atlas = host.atlas, styles = host.styles, def = host.defaultStyle;
    let glyphs = this.glyphs, cw = this.cw, marks = this.marks, bidi = this.vl.bidi != null;
    let colFrom = this.colFrom, colTo = this.colTo;
    let ri = 0, rEnd = -1, cls = -1, synStyle = def;
    let mi = 0, mEnd = -1, mark = -1;
    let style = def;
    let styleAt = (i) => {
      if (i >= rEnd) {
        if (!runs) {
          cls = -1;
          synStyle = def;
          rEnd = Infinity;
        } else {
          while (ri < runs.length && i >= runs[ri + 1])
            ri += 3;
          if (ri < runs.length && i >= runs[ri]) {
            cls = runs[ri + 2];
            rEnd = runs[ri + 1];
            synStyle = host.styleForClass(cls);
          } else {
            cls = -1;
            synStyle = def;
            rEnd = ri < runs.length ? runs[ri] : Infinity;
          }
        }
      }
      if (marks && i + lineStart >= mEnd) {
        let p = i + lineStart;
        while (mi < marks.length && p >= marks[mi + 1])
          mi += 3;
        if (mi < marks.length && p >= marks[mi]) {
          mark = marks[mi + 2];
          mEnd = marks[mi + 1];
        } else {
          mark = -1;
          mEnd = mi < marks.length ? marks[mi] : Infinity;
        }
      }
      style = synStyle;
      if (mark >= 0) {
        let m = host.decos.marks[mark];
        if (m.color != null || m.bold != null || m.italic != null) {
          let base = styles[synStyle];
          let v = base.variant;
          if (m.bold != null)
            v = v & ~1 | (m.bold ? 1 : 0);
          if (m.italic != null)
            v = v & ~2 | (m.italic ? 2 : 0);
          style = host.styleFor(v, m.color ?? base.color);
        }
      }
      return Math.min(rEnd, marks ? mEnd - lineStart : Infinity);
    };
    let boundary = -1;
    let lig = !bidi && atlas.ligatures && atlas.ligaturesOf(0) ? LIGATURE_CHARS : null, plainTo = -1;
    if (!clusters) {
      let start = Math.max(from, Math.ceil(colFrom - colShift)), end = Math.min(to, Math.ceil(colTo - colShift));
      if (rainbow)
        while (bi < brackets.length && brackets[bi] < start)
          bi += 2;
      for (let i = start;i < end; i++) {
        let col = i + colShift;
        if (i >= boundary) {
          boundary = styleAt(i);
          this.decoRuns(col, cls, mark);
        }
        if (col >= this.next)
          this.advance(col);
        let st = styles[style], color = st.color;
        if (rainbow && brackets[bi] == i) {
          color = rainbow[brackets[bi + 1]];
          bi += 2;
        }
        let code = text.charCodeAt(i);
        if (lig && lig[code] && i >= plainTo) {
          let limit = Math.min(end, this.next - colShift), j = i + 1;
          while (j < limit && lig[text.charCodeAt(j)])
            j++;
          if (j - i > MAX_LIGATURE) {
            plainTo = j;
          } else if (j - i > 1) {
            runColors[0] = color;
            runVariants[0] = st.variant;
            for (let k = i + 1;k < j; k++) {
              if (k >= boundary) {
                boundary = styleAt(k);
                this.decoRuns(k + colShift, cls, mark);
              }
              let s = styles[style], c = s.color;
              if (rainbow && brackets[bi] == k) {
                c = rainbow[brackets[bi + 1]];
                bi += 2;
              }
              runColors[k - i] = c;
              runVariants[k - i] = s.variant;
            }
            this.ligatureRun(text, i, j, col);
            i = j - 1;
            continue;
          }
        }
        if (bidi && mirrorChar(code) && this.rtlAt(col))
          code = mirrorChar(code);
        let g = atlas.asciiGlyph(st.variant, code);
        if (g.w)
          pushGlyph(glyphs, (bidi ? this.xOf(col, 1) : col - this.rs + this.rx) * cw + g.ox, this.y + g.oy, g, color);
      }
      this.endCol = Math.max(this.endCol, end + colShift);
      return;
    }
    for (let ci = 0;ci < clusters.length; ci++) {
      let c = clusters[ci];
      if (c.to <= from)
        continue;
      if (c.from >= to)
        break;
      let col = c.col + colShift;
      if (col + c.cells <= colFrom)
        continue;
      if (col >= colTo)
        break;
      if (c.from >= boundary) {
        boundary = styleAt(c.from);
        this.decoRuns(col, cls, mark);
      }
      if (col >= this.next)
        this.advance(col);
      this.endCol = Math.max(this.endCol, col + c.cells);
      if (c.kind == 1 /* Tab */)
        continue;
      let v = styles[style].variant, color = styles[style].color;
      if (rainbow) {
        while (bi < brackets.length && brackets[bi] < c.from)
          bi += 2;
        if (brackets[bi] == c.from)
          color = rainbow[brackets[bi + 1]];
      }
      let ch = c.text.length == 1 ? c.text.charCodeAt(0) : -1;
      if (lig && ch >= 0 && ch < 128 && lig[ch] && c.kind == 0 /* Text */ && ci >= plainTo) {
        let limit = Math.min(colTo, this.next), cj = ci + 1;
        for (let d;cj < clusters.length && (d = clusters[cj]).from < to && d.kind == 0 /* Text */ && d.text.length == 1 && d.text.charCodeAt(0) < 128 && lig[d.text.charCodeAt(0)] && d.col + colShift < limit; cj++) {}
        let n = cj - ci;
        if (n > MAX_LIGATURE) {
          plainTo = cj;
        } else if (n > 1) {
          runColors[0] = color;
          runVariants[0] = v;
          for (let k = 1;k < n; k++) {
            let d = clusters[ci + k];
            if (d.from >= boundary) {
              boundary = styleAt(d.from);
              this.decoRuns(d.col + colShift, cls, mark);
            }
            let s = styles[style], dc = s.color;
            if (rainbow) {
              while (bi < brackets.length && brackets[bi] < d.from)
                bi += 2;
              if (brackets[bi] == d.from)
                dc = rainbow[brackets[bi + 1]];
            }
            runColors[k] = dc;
            runVariants[k] = s.variant;
          }
          this.endCol = Math.max(this.endCol, col + n);
          this.ligatureRun(text, c.from, c.from + n, col);
          ci = cj - 1;
          continue;
        }
      }
      if (bidi && ch >= 0 && mirrorChar(ch) && this.rtlAt(col))
        ch = mirrorChar(ch);
      let g = c.kind == 3 /* Shaped */ ? atlas.shapedGlyph(v, c.text, c.cells) : ch >= 0 && ch < 128 ? atlas.asciiGlyph(v, ch) : atlas.glyph(v, ch >= 0 ? String.fromCharCode(ch) : c.text);
      if (g.w)
        pushGlyph(glyphs, (bidi ? this.xOf(col, c.cells) : col - this.rs + this.rx) * cw + g.ox, this.y + g.oy, g, color);
    }
  }
  ligatureRun(text, from, to, col) {
    let atlas = this.host.atlas, glyphs = this.glyphs, cw = this.cw, y = this.y;
    let x0 = (col - this.rs + this.rx) * cw;
    for (let a = from;a < to; ) {
      let v = runVariants[a - from], b = a + 1;
      while (b < to && runVariants[b - from] == v)
        b++;
      let g = b - a > 1 ? atlas.ligature(v, text, a, b) : null;
      if (!g) {
        for (let k = a;k < b; k++) {
          let cg = atlas.asciiGlyph(v, text.charCodeAt(k));
          if (cg.w)
            pushGlyph(glyphs, x0 + (k - from) * cw + cg.ox, y + cg.oy, cg, runColors[k - from]);
        }
      } else if (g.w) {
        let gx = x0 + (a - from) * cw + g.ox, dpr = this.host.dpr;
        for (let s = a;s < b; ) {
          let color = runColors[s - from], e = s + 1;
          while (e < b && runColors[e - from] == color)
            e++;
          let t0 = s == a ? 0 : Math.max(0, Math.min(g.w, Math.round(((s - a) * cw - g.ox) * dpr)));
          let t1 = e == b ? g.w : Math.max(0, Math.min(g.w, Math.round(((e - a) * cw - g.ox) * dpr)));
          if (t1 > t0)
            pushGlyphPart(glyphs, gx + t0 / dpr, y + g.oy, g, t0, t1 - t0, color);
          s = e;
        }
      }
      a = b;
    }
  }
  endCol = 0;
  point(p, color) {
    if (p.col < this.colFrom || p.col > this.colTo)
      return;
    if (p.col >= this.next)
      this.advance(p.col);
    let g = this.host.pointGlyph(), dpr = this.host.dpr;
    let x = this.xOf(p.col, 0) * this.cw - g.w / dpr / 2;
    pushGlyph(this.glyphs, x, this.y + this.lh - g.h / dpr, g, parseColor(color));
  }
  label(p, style) {
    let host = this.host, atlas = host.atlas, label = p.label;
    if (p.col + p.cells <= this.colFrom || p.col >= this.colTo)
      return;
    this.decoRuns(p.col, -1, -1);
    if (p.col >= this.next)
      this.advance(p.col);
    let x0 = this.xOf(p.col, p.cells) * this.cw, w = p.cells * this.cw, lh = this.lh, y = this.y;
    let inner = x0 + (label.padLeft ?? 0) * this.cw;
    if (label.draw) {
      let iw = (label.cells ?? p.cells - (label.padLeft ?? 0) - (label.padRight ?? 0)) * this.cw;
      pushGlyph(this.glyphs, inner, y, host.widgetImage(label, iw, lh), 0);
      this.endCol = Math.max(this.endCol, p.col + p.cells);
      return;
    }
    if (!label.text && label.cells) {
      let bw = label.cells * this.cw, bh = Math.min(lh - 4, bw), by = y + (lh - bh) / 2;
      if (style?.rounded) {
        if (style.background != null)
          pushGlyph(this.glyphs, inner, by, host.roundedBox(bw, bh, false), style.background);
        if (style.border != null)
          pushGlyph(this.glyphs, inner, by, host.roundedBox(bw, bh, true), style.border);
      } else {
        if (style?.background != null)
          pushRect(this.rects, inner, by, bw, bh, style.background);
        if (style?.border != null) {
          pushRect(this.rects, inner, by, bw, 1, style.border);
          pushRect(this.rects, inner, by + bh - 1, bw, 1, style.border);
          pushRect(this.rects, inner, by, 1, bh, style.border);
          pushRect(this.rects, inner + bw - 1, by, 1, bh, style.border);
        }
      }
      this.endCol = Math.max(this.endCol, p.col + p.cells);
      return;
    }
    if (style?.background != null)
      pushRect(this.rects, x0, y + 1, w, lh - 2, style.background);
    if (style?.border != null) {
      let b = style.border;
      pushRect(this.rects, x0, y + 1, w, 1, b);
      pushRect(this.rects, x0, y + lh - 2, w, 1, b);
      pushRect(this.rects, x0, y + 1, 1, lh - 2, b);
      pushRect(this.rects, x0 + w - 1, y + 1, 1, lh - 2, b);
    }
    let base = host.styles[host.defaultStyle];
    let st = host.styles[host.styleFor((style?.bold ? 1 : 0) | (style?.italic ? 2 : 0), style?.color ?? base.color)];
    let start = x0 + (label.padLeft ?? 0) * this.cw, text = label.text;
    let clusters = host.layouts.get(text);
    if (!clusters) {
      for (let i = 0;i < text.length; i++) {
        let g = atlas.asciiGlyph(st.variant, text.charCodeAt(i));
        if (g.w)
          pushGlyph(this.glyphs, start + i * this.cw + g.ox, y + g.oy, g, st.color);
      }
    } else {
      for (let c of clusters) {
        if (c.kind == 1 /* Tab */)
          continue;
        let g = c.kind == 3 /* Shaped */ ? atlas.shapedGlyph(st.variant, c.text, c.cells) : atlas.glyph(st.variant, c.text);
        if (g.w)
          pushGlyph(this.glyphs, start + c.col * this.cw + g.ox, y + g.oy, g, st.color);
      }
    }
    this.endCol = Math.max(this.endCol, p.col + p.cells);
  }
  decoRuns(col, cls, mark) {
    if (cls != this.synCls) {
      this.flushSyn(col);
      let d = cls >= 0 ? this.host.decoForClass(cls) : null;
      if (d && (d.bg != null || d.underline || d.strike)) {
        this.synCls = cls;
        this.synFrom = col;
      }
    }
    if (mark != this.markId) {
      this.flushMark(col);
      let m = mark >= 0 ? this.host.decos.marks[mark] : null;
      if (m && (m.background != null || m.underline || m.strike || m.border != null)) {
        this.markId = mark;
        this.markFrom = col;
      }
    }
  }
  flushSyn(col) {
    if (this.synCls >= 0 && col > this.synFrom) {
      let d = this.host.decoForClass(this.synCls), lh = this.lh;
      this.spans(this.synFrom, col, (x, y, w) => {
        if (d.bg != null)
          pushRect(this.rects, x, y, w, lh, d.bg);
        if (d.underline)
          pushRect(this.rects, x, y + lh - Math.max(1, lh * 0.12), w, 1, d.color);
        if (d.strike)
          pushRect(this.rects, x, y + lh * 0.5, w, 1, d.color);
      });
    }
    this.synCls = -1;
  }
  flushMark(col) {
    if (this.markId >= 0 && col > this.markFrom) {
      let m = this.host.decos.marks[this.markId], lh = this.lh;
      let line = m.underlineColor ?? m.color ?? this.host.styles[this.host.defaultStyle].color;
      this.spans(this.markFrom, col, (x, y, w) => {
        if (m.background != null)
          pushRect(this.rects, x, y, w, lh, m.background);
        if (m.underline == 1)
          pushRect(this.rects, x, y + lh - Math.max(1, Math.round(lh * 0.1)), w, 1, line);
        if (m.underline == 2) {
          let wave = this.host.waveGlyph(), cw = this.cw;
          for (let wx = x;wx < x + w - 0.5; wx += cw)
            pushGlyph(this.glyphs, wx, y + lh - 3.5, wave, line);
        }
        if (m.strike)
          pushRect(this.rects, x, y + lh * 0.5, w, 1, line);
        if (m.border != null) {
          pushRect(this.rects, x, y, w, 1, m.border);
          pushRect(this.rects, x, y + lh - 1, w, 1, m.border);
        }
      });
    }
    this.markId = -1;
  }
  spans(a, b, f) {
    let vl = this.vl, cw = this.cw;
    if (!vl.breaks && !vl.bidi) {
      f(a * cw, this.baseY, (b - a) * cw);
      return;
    }
    this.lines.colSpans(vl, a, b, (r, x, w) => f(x * cw, this.baseY + r * this.lh, w * cw));
  }
  finish() {
    this.flushSyn(this.endCol);
    this.flushMark(this.endCol);
  }
  whitespace(n, vl, ws, doc) {
    let host = this.host, atlas = host.atlas, lines = host.lines, cw = this.cw, lh = this.lh;
    let variant = host.styles[host.defaultStyle].variant;
    let place = (col, g, end = false) => {
      let r = end ? vl.rows - 1 : vl.breaks ? lines.rowAt(vl, lines.posAtCol(vl, col)) : 0;
      let x = (end ? lines.rowRight(vl, r) : vl.bidi ? lines.boxX(vl, r, col, 1) : col - lines.rowStartCol(vl, r) + lines.rowX(vl, r)) * cw;
      pushGlyph(this.glyphs, x + g.ox, this.baseY + r * lh + g.oy, g, ws.color);
    };
    let text = vl.text, trail = text.length;
    while (trail > 0 && (text.charCodeAt(trail - 1) == 32 || text.charCodeAt(trail - 1) == 9))
      trail--;
    if (!vl.pieces) {
      if (ws.spaces)
        for (let i = 0;i < text.length; i++) {
          let c = text.charCodeAt(i);
          if (c != 32 && c != 9)
            continue;
          let col = lines.colAt(vl, i);
          if (col < this.colFrom || col >= this.colTo)
            continue;
          place(col, atlas.glyph(variant, c == 32 ? "·" : "→"));
        }
      if (ws.trailing != null && trail < text.length && trail > 0) {
        let a = lines.colAt(vl, trail), b = lines.colAt(vl, text.length);
        lines.colSpans(vl, a, b, (r, x, w) => pushRect(this.rects, x * cw, this.baseY + r * lh, w * cw, lh, ws.trailing));
      }
    }
    if (ws.lineBreaks && vl.last < doc.lines)
      place(vl.width, atlas.glyph(variant, "↵"), true);
  }
}
function blankGlyphs(buf, from, count) {
  if (!count)
    return;
  for (let i = from;i < from + count; i++)
    buf.u32[i * GLYPH_STRIDE + 3] = 0;
  buf.touch(from);
}
function blankRects(buf, from, count) {
  if (!count)
    return;
  for (let i = from;i < from + count; i++)
    buf.u32[i * RECT_STRIDE + 4] = 0;
  buf.touch(from);
}
function forcedSpans(ranges, doc, lines) {
  let spans = [];
  for (let i = 0;i < ranges.length; i += 2) {
    if (ranges[i] > doc.length)
      continue;
    spans.push([lines.vlineStart(doc.lineAt(ranges[i]).number), doc.lineAt(Math.min(ranges[i + 1], doc.length)).number]);
  }
  spans.sort((x, y) => x[0] - y[0]);
  let out = [];
  for (let [a, b] of spans) {
    let last = out.length - 1;
    if (last > 0 && a <= out[last] + 1)
      out[last] = Math.max(out[last], b);
    else
      out.push(a, b);
  }
  return out;
}
function sameRuns(a, b) {
  if (a === b)
    return true;
  if (!a || !b || a.length != b.length)
    return false;
  for (let i = 0;i < a.length; i++)
    if (a[i] != b[i])
      return false;
  return true;
}

// src/view/spline.ts
var INFLEXION = 0.35;
var START_TENSION = 0.5;
var END_TENSION = 1;
var P1 = START_TENSION * INFLEXION;
var P2 = 1 - END_TENSION * (1 - INFLEXION);
var SAMPLES = 100;
var DECELERATION_RATE = Math.log(0.78) / Math.log(0.9);
var GRAVITY_EARTH = 9.80665;
var INCHES_PER_METER = 39.37;
var SCROLL_FRICTION = 0.015;
var SPLINE_POSITION = new Float64Array(SAMPLES + 1);
(function build() {
  let xMin = 0;
  for (let i = 0;i < SAMPLES; i++) {
    let alpha = i / SAMPLES;
    let xMax = 1, x = 0, coef = 0;
    for (;; ) {
      x = xMin + (xMax - xMin) / 2;
      coef = 3 * x * (1 - x);
      let tx = coef * ((1 - x) * P1 + x * P2) + x * x * x;
      if (Math.abs(tx - alpha) < 0.00001)
        break;
      if (tx > alpha)
        xMax = x;
      else
        xMin = x;
    }
    SPLINE_POSITION[i] = coef * ((1 - x) * START_TENSION + x) + x * x * x;
  }
  SPLINE_POSITION[SAMPLES] = 1;
})();
function splinePosition(t2) {
  if (t2 >= 1)
    return 1;
  if (t2 <= 0)
    return 0;
  let index = Math.floor(SAMPLES * t2);
  let tInf = index / SAMPLES, tSup = (index + 1) / SAMPLES;
  let dInf = SPLINE_POSITION[index], dSup = SPLINE_POSITION[index + 1];
  return dInf + (t2 - tInf) * (dSup - dInf) / (tSup - tInf);
}
function splineVelocity(t2) {
  if (t2 >= 1 || t2 < 0)
    return 0;
  let index = Math.floor(SAMPLES * t2);
  return (SPLINE_POSITION[index + 1] - SPLINE_POSITION[index]) * SAMPLES;
}
function computeFling(velocity, dpr) {
  let physicalCoeff = GRAVITY_EARTH * INCHES_PER_METER * (160 * dpr) * 0.84;
  let v = Math.abs(velocity) * dpr;
  if (v < 1)
    return { distance: 0, duration: 0, velocity: 0 };
  let l = Math.log(INFLEXION * v / (SCROLL_FRICTION * physicalCoeff));
  let duration = 1000 * Math.exp(l / (DECELERATION_RATE - 1));
  let distance = SCROLL_FRICTION * physicalCoeff * Math.exp(DECELERATION_RATE / (DECELERATION_RATE - 1) * l);
  return { distance: Math.sign(velocity) * distance / dpr, duration, velocity };
}

class VelocityTracker {
  t = [];
  x = [];
  static horizon = 100;
  static maxSamples = 20;
  reset() {
    this.t.length = this.x.length = 0;
  }
  add(time, pos) {
    let n = this.t.length;
    if (n && time - this.t[n - 1] > 40)
      this.reset();
    this.t.push(time);
    this.x.push(pos);
    if (this.t.length > VelocityTracker.maxSamples) {
      this.t.shift();
      this.x.shift();
    }
  }
  velocity(now) {
    let n = this.t.length;
    if (n < 2)
      return 0;
    let newest = this.t[n - 1];
    if (now - newest > 40)
      return 0;
    let start = n - 1;
    while (start > 0 && newest - this.t[start - 1] <= VelocityTracker.horizon)
      start--;
    let count = n - start;
    if (count < 2)
      return 0;
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, y0 = 0, y1 = 0, y2 = 0;
    for (let i = start;i < n; i++) {
      let ti = (this.t[i] - newest) / 1000, xi = this.x[i];
      let t2 = ti * ti;
      s0 += 1;
      s1 += ti;
      s2 += t2;
      s3 += t2 * ti;
      s4 += t2 * t2;
      y0 += xi;
      y1 += xi * ti;
      y2 += xi * t2;
    }
    if (count == 2) {
      let dt = (this.t[n - 1] - this.t[n - 2]) / 1000;
      return dt > 0 ? (this.x[n - 1] - this.x[n - 2]) / dt : 0;
    }
    let det = (a, b, c, d, e, f, g, h, i) => a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    let D = det(s0, s1, s2, s1, s2, s3, s2, s3, s4);
    if (Math.abs(D) < 0.000000000001) {
      let dt = (this.t[n - 1] - this.t[start]) / 1000;
      return dt > 0 ? (this.x[n - 1] - this.x[start]) / dt : 0;
    }
    let Db = det(s0, y0, s2, s1, y1, s3, s2, y2, s4);
    return Db / D;
  }
}

// src/view/scroll.ts
function axisPos(f, t2) {
  return f.start + f.distance * splinePosition(t2 / f.duration);
}
function axisVelocity(f, t2) {
  return f.distance / f.duration * 1000 * splineVelocity(t2 / f.duration);
}
var WHEEL_GAP = 150;
var RAIL_DECIDE = 8;
var RAIL_RATIO = 2;
var TOUCH_SLOP = 8;
var MIN_FLING = 50;
var MAX_FLING = 8000;
var LONG_PRESS_DELAY = 400;
var FLYWHEEL_CHECK = 40;
var MIN_BOOST = 350;
var MAX_BOOST = 3;

class ScrollController {
  host;
  pointerId = -1;
  startX = 0;
  startY = 0;
  lastX = 0;
  lastY = 0;
  dragging = false;
  lockX = false;
  lockY = false;
  stoppedFling = false;
  vx = new VelocityTracker;
  vy = new VelocityTracker;
  flingStart = 0;
  flingY = null;
  flingX = null;
  flywheel = null;
  flywheelAt = 0;
  fingerTop = 0;
  fingerLeft = 0;
  claimed = false;
  longPressTimer = null;
  wheelTimer = null;
  scrolling = false;
  constructor(host) {
    this.host = host;
    let dom = host.surface;
    dom.addEventListener("pointerdown", this.onDown);
    dom.addEventListener("pointermove", this.onMove);
    dom.addEventListener("pointerup", this.onUp);
    dom.addEventListener("pointercancel", this.onCancel);
    dom.addEventListener("wheel", this.onWheel, { passive: false });
  }
  get flinging() {
    return !!(this.flingX || this.flingY);
  }
  get active() {
    return this.dragging || this.flinging;
  }
  stop() {
    this.flingX = this.flingY = null;
    this.flywheel = null;
  }
  checkFlywheel(time) {
    let w = this.flywheel;
    if (!w || time - this.flywheelAt < FLYWHEEL_CHECK)
      return;
    let keep = (f, v) => f && Math.abs(v) >= MIN_FLING && Math.sign(v) == Math.sign(f.distance) ? f : null;
    w.y = keep(w.y, this.vy.velocity(time));
    w.x = keep(w.x, this.vx.velocity(time));
    this.flywheelAt = time;
    if (!w.x && !w.y)
      this.flywheel = null;
  }
  cancelFling() {
    if (!this.flinging)
      return;
    this.stop();
    if (!this.dragging)
      this.endScroll();
  }
  shift(dy) {
    if (this.flingY)
      this.flingY.start += dy;
    this.fingerTop += dy;
  }
  startScroll() {
    if (this.scrolling)
      return;
    this.scrolling = true;
    this.host.onScrollStart();
  }
  endScroll() {
    if (!this.scrolling)
      return;
    this.scrolling = false;
    this.host.onScrollEnd();
  }
  clearLongPress() {
    if (this.longPressTimer != null)
      clearTimeout(this.longPressTimer);
    this.longPressTimer = null;
  }
  onDown = (e) => {
    if (e.pointerType == "mouse" || this.pointerId >= 0)
      return;
    this.pointerId = e.pointerId;
    this.startX = this.lastX = e.clientX;
    this.startY = this.lastY = e.clientY;
    if (!this.host.foreignTarget?.(e.target))
      this.host.surface.setPointerCapture(e.pointerId);
    let wasFlinging = this.flinging;
    let stopped = { y: this.flingY, x: this.flingX, start: this.flingStart };
    this.claimed = this.host.claimTouch(e.clientX, e.clientY, e);
    this.stop();
    if (wasFlinging)
      this.endScroll();
    if (wasFlinging && !this.claimed) {
      this.flywheel = stopped;
      this.flywheelAt = e.timeStamp;
    }
    if (this.claimed)
      return;
    this.clearLongPress();
    if (!wasFlinging)
      this.longPressTimer = setTimeout(() => {
        this.longPressTimer = null;
        if (this.pointerId >= 0 && !this.dragging && this.host.onLongPress(this.lastX, this.lastY))
          this.claimed = true;
      }, LONG_PRESS_DELAY);
    this.dragging = false;
    this.lockX = this.lockY = false;
    this.stoppedFling = wasFlinging;
    this.vx.reset();
    this.vy.reset();
    this.fingerTop = this.host.scrollTop;
    this.fingerLeft = this.host.scrollLeft;
    this.track(e.clientX, e.clientY, e.timeStamp);
  };
  track(x, y, time) {
    this.vx.add(time, -x);
    this.vy.add(time, -y);
    this.checkFlywheel(time);
  }
  onMove = (e) => {
    if (e.pointerId != this.pointerId)
      return;
    if (this.claimed) {
      e.preventDefault();
      this.host.noteInput(e.timeStamp);
      this.host.gestureMove(e.clientX, e.clientY);
      return;
    }
    let events = e.getCoalescedEvents?.() ?? [];
    if (!events.length)
      events = [e];
    for (let ev of events)
      this.moveTo(ev.clientX, ev.clientY, ev.timeStamp);
    if (this.dragging) {
      e.preventDefault();
      this.host.noteInput(e.timeStamp);
      this.host.requestFrame();
    }
  };
  moveTo(x, y, time) {
    this.track(x, y, time);
    if (!this.dragging) {
      let dx2 = x - this.startX, dy2 = y - this.startY;
      if (Math.hypot(dx2, dy2) < TOUCH_SLOP)
        return;
      this.dragging = true;
      this.clearLongPress();
      this.startScroll();
      let canX = this.host.maxScrollLeft > 0;
      if (!canX || Math.abs(dy2) > Math.abs(dx2) * 1.6)
        this.lockY = true;
      else if (Math.abs(dx2) > Math.abs(dy2) * 1.6)
        this.lockX = true;
      this.lastX = x;
      this.lastY = y;
      return;
    }
    let dx = x - this.lastX, dy = y - this.lastY;
    this.lastX = x;
    this.lastY = y;
    if (!this.lockX) {
      this.fingerTop -= dy;
      this.host.scrollTop = this.fingerTop;
    }
    if (!this.lockY) {
      this.fingerLeft -= dx;
      this.host.scrollLeft = this.fingerLeft;
    }
  }
  onUp = (e) => {
    if (e.pointerId != this.pointerId)
      return;
    this.pointerId = -1;
    this.clearLongPress();
    if (this.claimed) {
      this.claimed = false;
      this.host.gestureEnd(e.clientX, e.clientY);
      return;
    }
    if (!this.dragging) {
      this.flywheel = null;
      if (!this.stoppedFling)
        this.host.onTap(e.clientX, e.clientY, e);
      return;
    }
    this.dragging = false;
    let now = e.timeStamp;
    let speed = this.host.scrollSpeed;
    let clamp = (v, max) => Math.max(-max, Math.min(max, v));
    let vy = this.lockX ? 0 : clamp(this.vy.velocity(now) * speed, MAX_FLING * speed);
    let vx = this.lockY ? 0 : clamp(this.vx.velocity(now) * speed, MAX_FLING * speed);
    this.checkFlywheel(now);
    let w = this.flywheel;
    if (w) {
      let t2 = now - w.start;
      let boost = (f, v) => {
        if (!f || Math.abs(v) < MIN_BOOST || t2 >= f.duration)
          return v;
        let cur = axisVelocity(f, t2);
        if (Math.abs(cur) < MIN_BOOST || Math.sign(cur) != Math.sign(v))
          return v;
        return clamp(v + cur, MAX_FLING * MAX_BOOST * speed);
      };
      vy = boost(w.y, vy);
      vx = boost(w.x, vx);
    }
    this.stop();
    this.fling(vx, vy, now);
    if (!this.flinging)
      this.endScroll();
  };
  onCancel = (e) => {
    if (e.pointerId != this.pointerId)
      return;
    this.pointerId = -1;
    this.clearLongPress();
    if (this.claimed) {
      this.claimed = false;
      this.host.gestureEnd(this.lastX, this.lastY, true);
    }
    this.dragging = false;
    this.stop();
    this.endScroll();
  };
  fling(vx, vy, now = performance.now()) {
    let dpr = this.host.dpr;
    let axis = (v, start) => {
      if (Math.abs(v) < MIN_FLING)
        return null;
      let f = computeFling(v, dpr);
      return f.duration > 0 ? { start, distance: f.distance, duration: f.duration } : null;
    };
    this.flingY = axis(vy, this.host.scrollTop);
    this.flingX = axis(vx, this.host.scrollLeft);
    this.flingStart = now;
    if (this.flinging) {
      this.startScroll();
      this.host.requestFrame();
    }
  }
  step(now) {
    if (!this.flinging)
      return false;
    let t2 = now - this.flingStart;
    let host = this.host;
    if (this.flingY) {
      let f = this.flingY;
      let top = axisPos(f, t2);
      host.scrollTop = top;
      if (t2 >= f.duration || (f.distance < 0 ? top <= 0 : top >= host.maxScrollTop))
        this.flingY = null;
    }
    if (this.flingX) {
      let f = this.flingX;
      let left = axisPos(f, t2);
      host.scrollLeft = left;
      if (t2 >= f.duration || (f.distance < 0 ? left <= 0 : left >= host.maxScrollLeft))
        this.flingX = null;
    }
    if (!this.flinging)
      this.endScroll();
    return this.flinging;
  }
  wheel = null;
  onWheel = (e) => {
    if (e.ctrlKey)
      return;
    let unit = (e.deltaMode == 1 ? 20 : e.deltaMode == 2 ? this.host.surface.clientHeight : 1) * this.host.scrollSpeed;
    let dx = e.deltaX * unit, dy = e.deltaY * unit;
    if (e.shiftKey && !dx) {
      dx = dy;
      dy = 0;
    }
    let g = this.wheel;
    if (!g)
      g = this.wheel = { own: this.canScroll(dx, dy), rail: 0 /* Undecided */, ax: 0, ay: 0 };
    if (this.wheelTimer != null)
      clearTimeout(this.wheelTimer);
    this.wheelTimer = setTimeout(this.endWheel, WHEEL_GAP);
    if (!g.own)
      return;
    e.preventDefault();
    this.stop();
    if (g.rail == 0 /* Undecided */) {
      g.ax += Math.abs(dx);
      g.ay += Math.abs(dy);
      if (g.ax + g.ay >= RAIL_DECIDE)
        g.rail = g.ay > RAIL_RATIO * g.ax ? 3 /* Y */ : g.ax > RAIL_RATIO * g.ay ? 2 /* X */ : 1 /* Free */;
    }
    let rail = g.rail == 0 /* Undecided */ ? g.ay >= g.ax ? 3 /* Y */ : 2 /* X */ : g.rail;
    if (rail == 3 /* Y */)
      dx = 0;
    else if (rail == 2 /* X */)
      dy = 0;
    this.startScroll();
    this.host.scrollTop += dy;
    this.host.scrollLeft += dx;
    this.host.noteInput(e.timeStamp);
    this.host.requestFrame();
  };
  canScroll(dx, dy) {
    let h = this.host;
    return dy < 0 && h.scrollTop > 0 || dy > 0 && h.scrollTop < h.maxScrollTop || dx < 0 && h.scrollLeft > 0 || dx > 0 && h.scrollLeft < h.maxScrollLeft;
  }
  endWheel = () => {
    this.wheelTimer = null;
    this.wheel = null;
    this.endScroll();
  };
  destroy() {
    this.clearLongPress();
    this.flywheel = null;
    if (this.wheelTimer != null)
      clearTimeout(this.wheelTimer);
    let dom = this.host.surface;
    dom.removeEventListener("pointerdown", this.onDown);
    dom.removeEventListener("pointermove", this.onMove);
    dom.removeEventListener("pointerup", this.onUp);
    dom.removeEventListener("pointercancel", this.onCancel);
    dom.removeEventListener("wheel", this.onWheel);
  }
}

// src/view/sticky.ts
import { foldNodeProp, language as language3, StreamLanguage } from "@codemirror/language";
var MAX_DEPTH = 32;
var MAX_CHAINS = 4096;
var INDENT_SCAN = 1500;
var BLANK_SCAN = 200;
var MAX_PARENTS = 1e5;
var noScopes = [];
var noHeaders = { lines: [], pushed: -1 };
var syntaxFoldCache = new WeakMap;
function syntaxFolds(lang) {
  if (!lang || lang instanceof StreamLanguage)
    return false;
  let found = syntaxFoldCache.get(lang);
  if (found == null) {
    let set = lang.parser.nodeSet;
    found = !set || set.types.some((t2) => t2.prop(foldNodeProp) != null);
    syntaxFoldCache.set(lang, found);
  }
  return found;
}
function indentWidth(text, tabSize) {
  let cols = 0;
  for (let i = 0;i < text.length; i++) {
    let c = text.charCodeAt(i);
    if (c == 32)
      cols++;
    else if (c == 9)
      cols += tabSize - cols % tabSize;
    else
      return cols;
  }
  return -1;
}
var continuation = /^\s*[)\]]/;
var lone = /^\s*\{\s*$/;
var statementEnd = /[;{}]\s*$/;

class ScopeFinder {
  chains = new Map;
  parents = new Map;
  key = [];
  state;
  tree = null;
  treeLen = 0;
  tabSize = 4;
  syntax = false;
  last = { key: [], value: noHeaders };
  sync(state, tree, treeLen, tabSize) {
    this.state = state;
    let lang = state.facet(language3);
    let syntax = syntaxFolds(lang);
    let key = [state.doc, syntax ? tree : null, syntax ? treeLen : 0, tabSize, lang];
    if (key.some((v, i) => v !== this.key[i])) {
      this.key = key;
      this.chains.clear();
      this.parents.clear();
      this.tree = tree;
      this.treeLen = Math.min(treeLen, tree?.length ?? 0);
      this.tabSize = tabSize;
      this.syntax = syntax;
    }
  }
  get version() {
    return this.key;
  }
  chain(n) {
    let found = this.chains.get(n);
    if (found)
      return found;
    if (this.chains.size > MAX_CHAINS)
      this.chains.clear();
    found = this.syntax ? this.syntaxChain(n) : this.indentChain(n);
    if (!found.length)
      found = noScopes;
    this.chains.set(n, found);
    return found;
  }
  syntaxChain(n) {
    let tree = this.tree, state = this.state, doc = state.doc;
    let line = doc.line(n);
    if (!tree || line.from > this.treeLen)
      return [];
    let out = [];
    for (let iter = tree.resolveStack(line.from, 1);iter; iter = iter.next) {
      let node = iter.node;
      if (node.from >= line.from)
        continue;
      let prop = node.type.prop(foldNodeProp);
      if (!prop || node.name.includes("Comment"))
        continue;
      let range = prop(node, state);
      if (!range || range.to <= range.from || range.from > doc.length)
        continue;
      let header2 = doc.lineAt(range.from).number;
      if (header2 >= n)
        continue;
      let end = node.to >= this.treeLen && this.treeLen < doc.length ? doc.lines : doc.lineAt(Math.min(range.to, doc.length)).number;
      if (end < n)
        continue;
      out.push({ header: this.signatureLine(node, header2), end });
      if (out.length == MAX_DEPTH)
        break;
    }
    out.reverse();
    return dedupe(out);
  }
  signatureLine(node, header2) {
    let doc = this.state.doc, line = doc.line(header2);
    if (lone.test(line.text) && header2 > 1) {
      let prev = doc.line(header2 - 1);
      if (prev.text.trim() && !statementEnd.test(prev.text))
        line = prev;
    }
    for (let s = node.prevSibling;s && continuation.test(line.text); s = s.prevSibling) {
      if (s.to < line.from)
        break;
      let start = doc.lineAt(s.from);
      if (start.number < line.number)
        line = start;
    }
    return line.number;
  }
  indent(n) {
    return indentWidth(this.state.doc.line(n).text, this.tabSize);
  }
  indentChain(n) {
    let doc = this.state.doc;
    let ind = this.indent(n), next = this.nextIndent(n);
    let header2 = ind < 0 ? next <= 0 ? 0 : this.parentBelow(n, next) : this.parentOf(n);
    let out = [];
    for (let k = header2;k > 0 && out.length < MAX_DEPTH; k = this.parentOf(k)) {
      out.push({ header: k, end: next <= this.indent(k) ? n : Math.min(doc.lines, n + 1) });
    }
    return out.reverse();
  }
  nextIndent(n) {
    let doc = this.state.doc;
    for (let k = n + 1, end = Math.min(doc.lines, n + BLANK_SCAN);k <= end; k++) {
      let i = this.indent(k);
      if (i >= 0)
        return i;
    }
    return -1;
  }
  parentOf(n) {
    let found = this.parents.get(n);
    if (found == null) {
      let ind = this.indent(n);
      found = ind <= 0 ? 0 : this.parentBelow(n, ind);
      if (this.parents.size > MAX_PARENTS)
        this.parents.clear();
      this.parents.set(n, found);
    }
    return found;
  }
  parentBelow(n, ind) {
    let doc = this.state.doc, same = [];
    let k = n - 1, found = 0, steps = 0;
    for (;k >= 1 && steps < INDENT_SCAN; steps++) {
      let i = indentWidth(doc.line(k).text, this.tabSize);
      if (i < 0) {
        k--;
        continue;
      }
      if (i < ind) {
        found = k;
        break;
      }
      if (i == ind)
        same.push(k);
      let p = this.parents.get(k);
      k = p ?? k - 1;
    }
    if (found || k < 1) {
      for (let s of same)
        if (!this.parents.has(s))
          this.parents.set(s, found);
    }
    return found;
  }
  headers(rows, probe3, maxLines, rowsVersion) {
    let key = [probe3, maxLines, rowsVersion, ...this.key];
    let last = this.last;
    if (key.length == last.key.length && key.every((v, i) => v === last.key[i]))
      return last.value;
    let lines = [], scopes = [], pushed = -1;
    let lastRow = rows.lastRow();
    let lineAt = (r) => r < 0 ? 0 : rows.lineAtRow(Math.min(r, lastRow));
    let matches2 = (chain, i) => {
      if (chain.length <= i)
        return false;
      for (let j = 0;j < i; j++)
        if (chain[j].header != scopes[j].header)
          return false;
      return true;
    };
    let below = lineAt(probe3 - 1);
    for (let i = 0;i < maxLines; i++) {
      let r = probe3 + i, at = lineAt(r), above = below;
      below = at;
      if (above && above != at) {
        let prev2 = this.chain(above);
        if (matches2(prev2, i) && prev2[i].end <= rows.lastLine(above)) {
          scopes.push(prev2[i]);
          pushed = i;
          break;
        }
      }
      let chain = this.chain(at);
      if (!matches2(chain, i))
        break;
      scopes.push(chain[i]);
    }
    for (let s of scopes)
      lines.push(s.header);
    let prev = last.value;
    let same = prev.lines.length == lines.length && prev.lines.every((l, i) => l == lines[i]);
    let value = !lines.length ? noHeaders : same && prev.pushed == pushed ? prev : { lines: same ? prev.lines : lines, pushed };
    this.last = { key, value };
    return value;
  }
}
function dedupe(scopes) {
  let out = [];
  for (let s of scopes) {
    let prev = out[out.length - 1];
    if (prev && prev.header >= s.header)
      prev.end = Math.max(prev.end, s.end);
    else
      out.push(s);
  }
  return out;
}

// src/view/highlight.ts
import { HighlightStyle as HighlightStyle2, syntaxHighlighting as syntaxHighlighting2 } from "@codemirror/language";
function highlighterFacet(fallback) {
  let probe3 = HighlightStyle2.define([]);
  return findProvider(syntaxHighlighting2(probe3, { fallback }), (p) => p.value === probe3)?.facet ?? null;
}
var mainFacet = highlighterFacet(false);
var fallbackFacet = highlighterFacet(true);
function stateHighlighters(state) {
  if (!mainFacet)
    return null;
  let main = state.facet(mainFacet);
  if (main.length)
    return main;
  let fallback = fallbackFacet ? state.facet(fallbackFacet) : null;
  return fallback?.length ? fallback : null;
}
function sameHighlighters(a, b) {
  return a == b || !!a && !!b && a.length == b.length && a.every((h, i) => h == b[i]);
}

class ClassStyleReader {
  parent;
  line = null;
  token = null;
  probe = null;
  constructor(parent) {
    this.parent = parent;
  }
  read(classes) {
    if (!this.connect())
      return null;
    this.token.className = classes;
    let t2 = getComputedStyle(this.token), l = getComputedStyle(this.line);
    let background = parseColor(t2.backgroundColor);
    let decoration = t2.textDecorationLine;
    return {
      color: t2.color == l.color ? null : parseColor(t2.color),
      background: background >>> 24 ? background : null,
      bold: +t2.fontWeight >= 600 && !(+l.fontWeight >= 600),
      italic: t2.fontStyle != l.fontStyle && t2.fontStyle != "normal",
      underline: decoration.includes("underline"),
      strike: decoration.includes("line-through")
    };
  }
  connect() {
    if (!this.parent.isConnected)
      return false;
    if (!this.token || this.line.parentNode.parentNode != this.parent) {
      let content = document.createElement("div");
      content.className = "cm-content";
      content.setAttribute("aria-hidden", "true");
      Object.assign(content.style, {
        position: "absolute",
        left: "0",
        top: "0",
        visibility: "hidden",
        pointerEvents: "none",
        whiteSpace: "pre",
        contain: "strict",
        width: "0",
        height: "0",
        overflow: "hidden"
      });
      this.line = content.appendChild(document.createElement("div"));
      this.line.className = "cm-line";
      this.token = this.line.appendChild(document.createElement("span"));
      this.token.textContent = "x";
      this.probe = content.appendChild(document.createElement("div"));
      this.probe.className = "cm-line";
      this.probe.textContent = "x";
      this.parent.appendChild(content);
    }
    return true;
  }
  lineHeight(font, multiple) {
    if (!this.connect())
      return null;
    let style = this.probe.style;
    style.fontFamily = font.family;
    style.fontSize = font.size + "px";
    style.lineHeight = multiple == null ? "" : String(multiple);
    let height = this.probe.getBoundingClientRect().height;
    return height > 0 ? height : null;
  }
  ligatures() {
    if (!this.connect())
      return null;
    let style = getComputedStyle(this.probe), variant = style.fontVariantLigatures;
    return !(variant == "none" || variant.includes("no-contextual") || /"calt" 0\b/.test(style.fontFeatureSettings));
  }
  destroy() {
    this.line?.parentNode?.remove();
    this.line = this.token = this.probe = null;
  }
}

// src/view/magnifier.ts
var MAX_FONT_SIZE = 28;

class Magnifier {
  config;
  style;
  dom;
  cx = null;
  shown = false;
  size = { w: 0, h: 0, dpr: 0 };
  left = NaN;
  top = NaN;
  constructor(parent, config = {}, style = "android") {
    this.config = config;
    this.style = style;
    let dom = this.dom = document.createElement("canvas");
    dom.className = "cm-canvasMagnifier";
    dom.setAttribute("aria-hidden", "true");
    Object.assign(dom.style, {
      position: "absolute",
      left: "0",
      top: "0",
      display: "none",
      pointerEvents: "none",
      zIndex: "5",
      willChange: "transform",
      ...style == "ios" ? { borderRadius: "999px", boxShadow: "0 0 0 0.5px rgba(0,0,0,0.12), 0 4px 14px rgba(0,0,0,0.22)" } : { borderRadius: "8px", boxShadow: "0 2px 6px rgba(0,0,0,0.4)" }
    });
    parent.appendChild(dom);
  }
  show(source, x, y, view, background = null) {
    if (view.fontSize > MAX_FONT_SIZE || !view.width || !source.width) {
      this.hide();
      return;
    }
    let ios2 = this.style == "ios";
    let zoom = this.config.zoom ?? (ios2 ? 1.4 : 1.25), lh = view.lineHeight;
    let dpr = window.devicePixelRatio || 1, size = this.size;
    let w = Math.round(Math.min(this.config.width ?? Math.min(ios2 ? 120 : Math.max(1, Math.floor(dpr)) * 250 / dpr, view.width * 0.6), view.width));
    let h = Math.round(this.config.height ?? (ios2 ? 44 : 70));
    if (w != size.w || h != size.h || dpr != size.dpr) {
      size.w = w;
      size.h = h;
      size.dpr = dpr;
      this.dom.width = Math.round(w * dpr);
      this.dom.height = Math.round(h * dpr);
      this.dom.style.width = w + "px";
      this.dom.style.height = h + "px";
      this.cx = null;
    }
    let cx = this.cx ??= this.dom.getContext("2d", { alpha: false });
    if (!cx)
      return;
    let scale = source.width / view.width;
    let sw = w / zoom, sh = h / zoom;
    let sx = Math.max(0, Math.min(view.width - sw, x - sw / 2)), sy = Math.max(0, Math.min(view.height - sh, y - sh / 2));
    if (background) {
      cx.fillStyle = background;
      cx.fillRect(0, 0, this.dom.width, this.dom.height);
    }
    cx.imageSmoothingEnabled = true;
    cx.drawImage(source, sx * scale, sy * scale, sw * scale, sh * scale, 0, 0, this.dom.width, this.dom.height);
    let left = Math.max(0, Math.min(view.width - w, x - w / 2)), top = Math.max(0, y - lh - h);
    if (left != this.left || top != this.top) {
      this.left = left;
      this.top = top;
      this.dom.style.transform = `translate(${left}px, ${top}px)`;
    }
    if (!this.shown) {
      this.shown = true;
      this.dom.style.display = "block";
    }
  }
  hide() {
    if (!this.shown)
      return;
    this.shown = false;
    this.dom.style.display = "none";
  }
  get visible() {
    return this.shown;
  }
  destroy() {
    this.dom.remove();
  }
}

// src/view/contextmenu.ts
import { EditorSelection as EditorSelection5 } from "@codemirror/state";
var PAD = "​";

class NativeContextMenu {
  host;
  ctl;
  el = null;
  armed = false;
  open = false;
  disarmTimer = -1;
  handlers;
  constructor(host, view, ctl) {
    this.host = host;
    this.ctl = ctl;
    this.handlers = inputHandlers(host, view, () => false);
  }
  get focused() {
    return this.open && this.el != null && document.activeElement == this.el;
  }
  owns(e) {
    return this.armed && this.el != null && e.target == this.el;
  }
  arm(x, y) {
    this.close(false);
    let el = this.el ?? this.create(), rect = this.host.surface.getBoundingClientRect();
    el.style.transform = `translate(${x - rect.left - 8}px, ${y - rect.top - 8}px)`;
    el.style.pointerEvents = "auto";
    el.style.display = "";
    this.armed = true;
    clearTimeout(this.disarmTimer);
    this.disarmTimer = window.setTimeout(() => {
      if (!this.open)
        this.close(false);
    }, 1000);
  }
  show() {
    let el = this.el, state = this.host.state;
    clearTimeout(this.disarmTimer);
    let text = state.selection.ranges.filter((r) => !r.empty).map((r) => state.sliceDoc(r.from, r.to)).join(state.lineBreak);
    el.value = PAD + text + PAD;
    el.readOnly = !this.ctl.writable();
    this.open = true;
    this.ctl.holdFocus(true);
    el.focus({ preventScroll: true });
    el.setSelectionRange(1, 1 + text.length);
    el.style.pointerEvents = "none";
  }
  close(refocus) {
    let el = this.el;
    if (!el || !this.armed && !this.open)
      return;
    let wasOpen = this.open;
    this.armed = this.open = false;
    clearTimeout(this.disarmTimer);
    if (refocus && document.activeElement == el)
      this.ctl.focus();
    el.style.pointerEvents = "none";
    el.style.display = "none";
    el.value = "";
    if (wasOpen)
      this.ctl.holdFocus(false);
  }
  create() {
    let el = this.el = document.createElement("textarea");
    el.className = "cv-menu-input";
    el.tabIndex = -1;
    el.setAttribute("aria-hidden", "true");
    el.setAttribute("autocorrect", "off");
    el.setAttribute("autocapitalize", "off");
    el.setAttribute("spellcheck", "false");
    Object.assign(el.style, {
      position: "absolute",
      left: "0",
      top: "0",
      width: "16px",
      height: "16px",
      opacity: "0",
      overflow: "hidden",
      outline: "none",
      border: "0",
      padding: "0",
      margin: "0",
      resize: "none",
      whiteSpace: "pre",
      caretColor: "transparent",
      color: "transparent",
      background: "transparent",
      zIndex: "10",
      cursor: "text",
      pointerEvents: "none",
      display: "none"
    });
    el.addEventListener("copy", this.onCopy);
    el.addEventListener("cut", this.onCopy);
    el.addEventListener("paste", this.onPaste);
    el.addEventListener("beforeinput", this.onBeforeInput);
    el.addEventListener("keydown", this.onKeyDown);
    el.addEventListener("blur", this.onBlur);
    document.addEventListener("selectionchange", this.onSelectionChange);
    this.host.surface.appendChild(el);
    return el;
  }
  onCopy = (e) => {
    this.handlers.onCopy(e);
    this.close(true);
  };
  onPaste = (e) => {
    this.handlers.onPaste(e);
    e.preventDefault();
    this.close(true);
  };
  onBeforeInput = (e) => {
    e.preventDefault();
    let state = this.host.state;
    if (this.ctl.writable() && (e.inputType == "insertText" || e.inputType == "insertReplacementText") && e.data)
      this.host.dispatch({ ...state.replaceSelection(e.data), userEvent: "input.type", scrollIntoView: true });
    this.close(true);
  };
  onSelectionChange = () => {
    let el = this.el;
    if (!this.open || !el || document.activeElement != el)
      return;
    if (el.selectionStart == 0 && el.selectionEnd == el.value.length) {
      this.host.dispatch({ selection: EditorSelection5.single(0, this.host.state.doc.length), userEvent: "select" });
      this.close(true);
    }
  };
  onKeyDown = (e) => {
    this.close(true);
    this.handlers.onKeyDown(e);
  };
  onBlur = () => {
    if (document.hasFocus())
      this.close(false);
  };
  destroy() {
    clearTimeout(this.disarmTimer);
    document.removeEventListener("selectionchange", this.onSelectionChange);
    this.el?.remove();
  }
}

// src/view/pairguides.ts
var LIMIT = 1500;
var isOpen = (ch) => ch == 40 || ch == 91 || ch == 123;
function bracketPairs(doc, first, last, tabSize, lineBrackets, depthAt) {
  let pairs = [];
  let depth = depthAt(first);
  if (depth == null)
    return pairs;
  let above = [], need = depth, closes = 0;
  for (let n = first - 1;n >= Math.max(1, first - LIMIT) && need > 0; n--) {
    let br = lineBrackets(n);
    if (!br)
      break;
    let line = doc.line(n);
    for (let i = br.length - 2;i >= 0 && need > 0; i -= 2) {
      if (!isOpen(line.text.charCodeAt(br[i])))
        closes++;
      else if (closes)
        closes--;
      else {
        above.push({ pos: line.from + br[i], line: n });
        need--;
      }
    }
  }
  above.reverse();
  let stack = [];
  for (let i = 0;i < need; i++)
    stack.push({ pos: -1, line: 0 });
  for (let o of above)
    stack.push(o);
  let crossing = stack.length;
  let indent = (n) => Math.max(0, indentWidth(doc.line(n).text, tabSize));
  let add = (o, close, closeLine, d) => {
    if (o.pos >= 0 && closeLine == o.line)
      return;
    if (o.pos < 0 && close < 0)
      return;
    let col = o.pos < 0 ? indent(closeLine) : close < 0 ? indent(o.line) : Math.min(indent(o.line), indent(closeLine));
    pairs.push({ open: o.pos, close, openLine: o.line, closeLine, depth: d, col });
  };
  let end = Math.min(doc.lines, last + LIMIT);
  for (let n = first;n <= end; n++) {
    if (n > last && !crossing)
      break;
    let br = lineBrackets(n);
    if (!br)
      break;
    let line = doc.line(n);
    for (let i = 0;i < br.length; i += 2) {
      let pos = line.from + br[i];
      if (isOpen(line.text.charCodeAt(br[i]))) {
        stack.push({ pos, line: n });
        if (n <= last)
          crossing++;
      } else {
        let o = stack.pop();
        if (!o)
          continue;
        if (o.pos < 0 || o.line <= last)
          crossing--;
        if (n >= first)
          add(o, pos, n, stack.length);
      }
    }
  }
  for (let d = 0;d < stack.length; d++) {
    let o = stack[d];
    if (o.pos >= 0 && o.line <= last)
      add(o, -1, 0, d);
  }
  return pairs;
}

// src/view/view.ts
var CARET_MS = 80;
var SCROLL_MS = 125;
var easeOut = (t2) => 1 - (1 - t2) ** 3;
function blinkLevel(mode, t2) {
  let ramp = (a, b, from, to) => {
    let u = (t2 - a) / (b - a), e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
    return from + (to - from) * e;
  };
  if (mode == "smooth") {
    if (t2 < 0.2)
      return { level: 1, wait: 0.2 - t2 };
    if (t2 < 0.6)
      return { level: ramp(0.2, 0.6, 1, 0), wait: 0 };
    if (t2 < 0.8)
      return { level: 0, wait: 0.8 - t2 };
    return { level: ramp(0.8, 1, 0, 1), wait: 0 };
  }
  if (t2 < 0.4)
    return { level: 1, wait: 0.4 - t2 };
  if (t2 < 0.5)
    return { level: ramp(0.4, 0.5, 1, 0), wait: 0 };
  if (t2 < 0.9)
    return { level: 0, wait: 0.9 - t2 };
  return { level: ramp(0.9, 1, 0, 1), wait: 0 };
}
var PAD_TOP = 4;
var TOUCH_SLOP2 = 10;
var TOUCH_EDGE = 0.35;
var SCROLLBAR = 4;
var FAR2 = 1e6;
var KEYBOARD_SETTLE = 150;
var nativeScrollTop = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
var nativeScrollLeft = Object.getOwnPropertyDescriptor(Element.prototype, "scrollLeft");
var RESTORE_TIMEOUT = 2000;
var RECOVERY_WINDOW = 60000;
var MAX_WEBGPU_LOSSES = 3;
var defaultFont = {
  family: "ui-monospace, 'Roboto Mono', 'Droid Sans Mono', Menlo, Consolas, monospace",
  size: 14,
  lineHeight: 1.4
};
var NO_PAIRS = [];

class CanvasView {
  state;
  dom;
  scrollDOM;
  canvas;
  backend = null;
  metrics;
  atlas;
  theme;
  dpr = 1;
  width = 1;
  height = 1;
  stats = [];
  recordStats = false;
  font;
  fixedLineHeight;
  lineHeightUnread = false;
  lineHeightKey = [];
  layouts;
  decos;
  lines;
  input;
  touchSelection;
  blocks;
  plugins;
  focused = false;
  cursorOn = true;
  steadyCursor = false;
  blinkTimer = null;
  composition = null;
  syntax;
  scroller;
  config;
  tabSize;
  lineNumbers;
  relativeNumbers = false;
  scrollPastEnd;
  wrapping = false;
  gutterHover = false;
  hoverFade = new Fade;
  markerFades = new Map;
  foldFading = false;
  cursorFold = { key: [], line: 0 };
  treeSyncTimer = null;
  treeSyncUrgent = false;
  syncedTree = -1;
  top = 0;
  left = 0;
  frameRequested = false;
  destroyed = false;
  pendingInput = -1;
  lastInput = -1e9;
  get interacting() {
    return this.scroller?.active || performance.now() - this.lastInput < 1000;
  }
  lastFrameTop = 0;
  lastObservedScroll = { top: 0, left: 0 };
  maxCols = 0;
  resizeObserver;
  dprQuery = null;
  idleTimer = null;
  vp = { first: 0, last: -1 };
  scene;
  underRects = new InstanceBuffer(RECT_STRIDE, 64);
  pairRects = new InstanceBuffer(RECT_STRIDE, 64);
  overRects = new InstanceBuffer(RECT_STRIDE, 16);
  cursorRects = new InstanceBuffer(RECT_STRIDE, 4);
  cursorGlyphs = new InstanceBuffer(GLYPH_STRIDE, 4);
  cursorBase = { rects: new Uint32Array(0), glyphs: new Uint32Array(0), level: 1 };
  caretAt = null;
  caretAnim = null;
  caretOffset = { x: 0, y: 0 };
  caretEdited = false;
  blinkStart = 0;
  scrollAnim = null;
  scrollAnimating = false;
  handleGlyphs = new InstanceBuffer(GLYPH_STRIDE, 4);
  gutterRects = new InstanceBuffer(RECT_STRIDE, 16);
  dynGlyphs = new InstanceBuffer(GLYPH_STRIDE, 64);
  placeholderGlyphs = new InstanceBuffer(GLYPH_STRIDE, 16);
  stickyParts = [stickyPart(), stickyPart()];
  scopes = new ScopeFinder;
  sticky = {
    key: [],
    lines: [],
    runs: [],
    exact: true,
    cols: { from: 0, to: 0 },
    long: false,
    push: 0,
    height: 0
  };
  blocksClip = 0;
  vThumb = new InstanceBuffer(RECT_STRIDE, 1);
  hThumb = new InstanceBuffer(RECT_STRIDE, 1);
  thumbs = { vSize: -1, hSize: -1, vY: 0, hX: 0, key: null };
  selWindow = { first: 0, last: -1 };
  coverage = { plain: 0, approx: 0 };
  styles = [];
  classStyles = [];
  classDeco = [];
  highlighters = null;
  highlightKey = [];
  classReader;
  stylesPending = false;
  variantStyles = new Map;
  defaultStyle = 0;
  gutterStyle = 0;
  gutterActiveStyle = 0;
  constructor(config = {}) {
    this.config = config;
    let device = config.backend == "webgpu" ? WebGPUBackend.requestDevice() : undefined;
    device?.catch(() => {});
    this.state = config.state ?? EditorState3.create({ doc: config.doc ?? "", extensions: config.extensions });
    this.font = { ...defaultFont, ...config.font };
    this.fixedLineHeight = config.font?.lineHeight ?? null;
    this.tabSize = config.tabSize ?? this.state.tabSize;
    this.lineNumbers = (config.lineNumbers ?? true) !== false;
    this.relativeNumbers = config.lineNumbers == "relative";
    let past = config.scrollPastEnd ?? true;
    this.scrollPastEnd = past === true ? 1 : past === false ? 0 : Math.max(0, Math.min(1, past));
    this.themeSource = config.theme ?? null;
    this.css = this.makeCSS();
    this.theme = new CanvasTheme(this.themeSpec());
    this.layouts = new LineLayouts(() => this.atlas, this.tabSize);
    this.decos = new DecoState((cls) => this.theme.classStyle(cls), () => this.theme.dark, (cls, builtin) => this.css.mark(cls, builtin ? baseClasses.base : ""));
    this.decos.onWidgetChange = (ranges) => this.widgetsChanged(ranges);
    let view = this;
    this.lines = new LineModel({
      get doc() {
        return view.state.doc;
      },
      layouts: this.layouts,
      decos: this.decos,
      widgetSpec: (w) => this.widgetSpec(w),
      blockRows: (point) => this.blocks.rows(point),
      noteWidth: (cells) => {
        if (cells > this.maxCols) {
          this.maxCols = Math.ceil(cells);
          this.requestFrame();
        }
      }
    });
    this.scene = new Scene(this);
    this.dom = document.createElement("div");
    this.dom.className = "cm-editor cv-editor";
    this.syncBackground();
    this.scrollDOM = document.createElement("div");
    this.scrollDOM.className = "cm-scroller";
    Object.assign(this.scrollDOM.style, {
      position: "relative",
      overflow: "hidden",
      touchAction: "none",
      flex: "1 1 0",
      minHeight: "0",
      userSelect: "none",
      webkitUserSelect: "none",
      contain: "strict"
    });
    this.dom.appendChild(this.scrollDOM);
    this.defineScrollProps();
    this.scrollDOM.addEventListener("scroll", this.undoNativeScroll);
    this.canvas = createCanvas();
    this.scrollDOM.appendChild(this.canvas);
    this.blocks = new BlockLayer({
      get lineHeight() {
        return view.lineHeight;
      },
      blockResized: (point) => this.blockResized(point),
      isLive: (widget) => this.liveBlockWidgets().has(widget)
    }, this, this.scrollDOM);
    this.dpr = window.devicePixelRatio || 1;
    this.classReader = new ClassStyleReader(this.scrollDOM);
    this.measure();
    this.highlighters = stateHighlighters(this.state);
    this.syntax = new SyntaxDriver(this.state, this.syntaxHighlighter, () => this.requestFrame());
    this.syntax.budget = () => this.scroller?.active ? 3 : 8;
    this.syntax.scrolling = () => this.interacting;
    this.scroller = new ScrollController(this);
    this.computeMaxCols();
    this.input = createInput(this, config.input);
    this.contextMenu = new NativeContextMenu(this, this, {
      writable: () => this.editable && !this.state.readOnly,
      focus: () => this.focus(),
      holdFocus: (hold) => this.holdFocus(hold)
    });
    for (let el of [this.dom, this.scrollDOM, this.input.element])
      domViews.set(el, this);
    this.touchSelection = new TouchSelection(this, config.touchSelection);
    this.plugins = new PluginHost(this);
    this.mouseHost = {
      get state() {
        return view.state;
      },
      surface: this.scrollDOM,
      get lineHeight() {
        return view.lineHeight;
      },
      get font() {
        return view.font;
      },
      get dark() {
        return view.theme.dark;
      },
      get scrollTop() {
        return view.scrollTop;
      },
      set scrollTop(v) {
        view.scrollTop = v;
      },
      get scrollLeft() {
        return view.scrollLeft;
      },
      set scrollLeft(v) {
        view.scrollLeft = v;
      },
      dispatch: this.dispatch,
      posAtClient: (x, y) => this.posAtClient(x, y),
      posAndSideAtClient: (x, y) => this.posAndSideAtClient(x, y),
      handleAnchor: (pos, side) => this.handleAnchor(pos, side),
      focus: () => this.focus(),
      holdFocus: (hold) => this.holdFocus(hold),
      runEventHandlers: (type, e) => this.runEventHandlers(type, e),
      setDropPos: (pos) => this.setDropPos(pos)
    };
    this.dragDrop = new TextDragDrop(this.mouseHost);
    this.resizeObserver = new ResizeObserver(() => this.onResize());
    this.resizeObserver.observe(this.scrollDOM);
    window.visualViewport?.addEventListener("resize", this.onViewportChange);
    window.visualViewport?.addEventListener("scroll", this.onViewportChange);
    this.watchDPR();
    document.fonts?.addEventListener?.("loadingdone", this.onFontsLoaded);
    this.scrollDOM.addEventListener("pointerdown", this.onPointerDownFirst, true);
    this.scrollDOM.addEventListener("pointerdown", this.onMouseDown);
    this.scrollDOM.addEventListener("mousedown", this.preventFocusLoss);
    this.scrollDOM.addEventListener("contextmenu", this.onContextMenu);
    this.scrollDOM.addEventListener("pointermove", this.onPointerHover);
    this.scrollDOM.addEventListener("pointerleave", this.onPointerHover);
    if (config.parent)
      config.parent.appendChild(this.dom);
    let rect = this.scrollDOM.getBoundingClientRect();
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    this.plugins.init();
    this.highlightKey = this.highlightStyleKey();
    this.syncLineHeight();
    this.syncWritable();
    this.decos.reset(this, this.state.doc);
    this.lines.invalidate([0, this.state.doc.length]);
    this.syncWrapping();
    this.initBackend(config.backend ?? "auto", device);
  }
  async initBackend(kind, device) {
    let backend = null;
    let size = () => {
      this.canvas.width = deviceSize(this.width, this.dpr);
      this.canvas.height = deviceSize(this.height, this.dpr);
    };
    if (kind == "webgpu" && this.webgpuLosses < MAX_WEBGPU_LOSSES) {
      size();
      try {
        backend = await WebGPUBackend.create(this.canvas, device, !this.theme.opaque);
      } catch (e) {
        console.warn("canvas-view: WebGPU init failed, using WebGL2", e);
        this.replaceCanvas();
      }
    }
    if (this.destroyed) {
      backend?.destroy();
      return;
    }
    if (!backend) {
      size();
      backend = new WebGL2Backend(this.canvas, { lowLatency: this.config.lowLatency, transparent: !this.theme.opaque });
    }
    let current2 = backend;
    backend.onLost = (permanent) => this.onContextLost(current2, permanent);
    backend.onRestored = () => this.onContextRestored(current2);
    this.backend = backend;
    if (this.atlas.maxSize > backend.maxTextureSize)
      this.measure();
    this.onResize();
    if (backend.lost)
      this.onContextLost(backend, backend.kind == "webgpu");
  }
  recoveryTimer = null;
  recoveries = [];
  webgpuLosses = 0;
  contextRecoveries = 0;
  onContextLost(backend, permanent) {
    if (backend != this.backend || this.destroyed)
      return;
    this.scheduleRecovery(permanent ? 0 : RESTORE_TIMEOUT);
  }
  onContextRestored(backend) {
    if (backend != this.backend || this.destroyed)
      return;
    if (this.recoveryTimer != null)
      clearTimeout(this.recoveryTimer);
    this.recoveryTimer = null;
    this.requestFrame();
  }
  scheduleRecovery(delay) {
    let now = performance.now();
    this.recoveries = this.recoveries.filter((t2) => now - t2 < RECOVERY_WINDOW);
    let n = this.recoveries.length;
    if (n)
      delay = Math.max(delay, Math.min(RECOVERY_WINDOW, 1000 * 4 ** (n - 1)));
    if (this.recoveryTimer != null)
      clearTimeout(this.recoveryTimer);
    this.recoveryTimer = setTimeout(this.recoverBackend, delay);
  }
  recoverBackend = () => {
    this.recoveryTimer = null;
    let old = this.backend;
    if (this.destroyed || !old || !old.lost)
      return;
    this.recoveries.push(performance.now());
    this.contextRecoveries++;
    if (old.kind == "webgpu")
      this.webgpuLosses++;
    old.onLost = old.onRestored = null;
    old.destroy();
    this.backend = null;
    this.replaceCanvas();
    this.initBackend(old.kind);
  };
  syncTransparency() {
    let old = this.backend, want = !this.theme.opaque;
    if (!old || old.transparent == want || old.setTransparent(want))
      return;
    old.onLost = old.onRestored = null;
    old.destroy();
    this.backend = null;
    if (this.recoveryTimer != null)
      clearTimeout(this.recoveryTimer);
    this.recoveryTimer = null;
    this.replaceCanvas();
    this.initBackend(old.kind);
  }
  replaceCanvas() {
    let next = createCanvas();
    this.canvas.replaceWith(next);
    this.canvas = next;
  }
  defineScrollProps() {
    let view = this;
    let external = () => view.scroller?.cancelFling();
    Object.defineProperties(this.scrollDOM, {
      scrollTop: { get() {
        return view.scrollTop;
      }, set(v) {
        external();
        view.scrollTop = v;
      }, configurable: true },
      scrollLeft: { get() {
        return view.scrollLeft;
      }, set(v) {
        external();
        view.scrollLeft = v;
      }, configurable: true },
      scrollHeight: { get() {
        return view.scrollHeightPx;
      }, configurable: true },
      scrollWidth: { get() {
        return view.width + view.maxScrollLeft;
      }, configurable: true },
      scrollTo: { value(a, b) {
        external();
        if (typeof a == "number") {
          view.scrollLeft = a;
          view.scrollTop = b ?? view.scrollTop;
        } else {
          if (a.top != null)
            view.scrollTop = a.top;
          if (a.left != null)
            view.scrollLeft = a.left;
        }
      }, configurable: true },
      scrollBy: { value(a, b) {
        external();
        if (typeof a == "number") {
          view.scrollLeft += a;
          view.scrollTop += b ?? 0;
        } else {
          view.scrollTop += a.top ?? 0;
          view.scrollLeft += a.left ?? 0;
        }
      }, configurable: true }
    });
  }
  undoNativeScroll = () => {
    let el = this.scrollDOM;
    if (nativeScrollTop.get.call(el))
      nativeScrollTop.set.call(el, 0);
    if (nativeScrollLeft.get.call(el))
      nativeScrollLeft.set.call(el, 0);
  };
  get surface() {
    return this.scrollDOM;
  }
  get lineHeight() {
    return this.metrics.lineHeight;
  }
  get cellWidth() {
    return this.metrics.cellWidth;
  }
  get gutterWidth() {
    let left = this.gutterLeft;
    if (!this.lineNumbers)
      return left ? left + 2 : 0;
    let digits = String(this.state.doc.lines).length;
    return left + Math.ceil((digits + (left ? 0.15 : 0.5)) * this.metrics.cellWidth + this.gutterPad);
  }
  gutters = new Gutters;
  get gutterColumns() {
    return this.gutters.columns(this.state);
  }
  get gutterColumnWidth() {
    return Math.round(Math.max(this.metrics.cellWidth * 1.1, this.metrics.lineHeight * 0.55));
  }
  get markerColumnCount() {
    let n = this.gutterColumns.length;
    if (this.overlayMarkers)
      return 0;
    return (this.config.gutterMarkers ?? "shared") == "columns" ? n : Math.min(1, n);
  }
  get overlayMarkers() {
    return this.config.gutterMarkers == "overlay" && !!this.lineNumbers;
  }
  numberLeft(n) {
    let { line } = this.gutterRow(n), shown = line;
    if (this.relativeNumbers) {
      let cur = this.state.doc.lineAt(this.state.selection.main.head).number;
      if (line != cur)
        shown = Math.abs(line - cur);
    }
    return this.gutterRight - String(shown).length * this.cellWidth;
  }
  overlayBox(n) {
    let w = this.gutterColumnWidth, free = this.numberLeft(n) - 1;
    return free >= w ? { x: free - w, w } : { x: 0, w: Math.max(0, free) };
  }
  onOverlayMarker(x, n) {
    return this.overlayMarkers && this.gutterColumns.length > 0 && x < Math.max(this.numberLeft(n), 10);
  }
  columnConfigs(col) {
    let all = this.gutterColumns;
    return this.markerColumnCount == all.length ? all.slice(col, col + 1) : all;
  }
  get gutterLeft() {
    return this.markerColumnCount * this.gutterColumnWidth;
  }
  get gutterPad() {
    let cw = this.metrics.cellWidth;
    return (this.config.foldMarkers ?? "fade") == "none" ? cw / 2 : Math.max(10, Math.round(cw * 1.25));
  }
  get contentLeft() {
    return this.gutterWidth + Math.round(this.metrics.cellWidth * (this.gutterWidth ? 0.4 : 0.5));
  }
  get rowsTop() {
    return PAD_TOP + this.lines.headRows * this.lineHeight;
  }
  rowTop(row) {
    return this.rowsTop + row * this.lineHeight;
  }
  get scrollHeightPx() {
    let rows = this.lines.totalRows * this.lineHeight + this.rowsTop;
    let past = Math.round(Math.max(0, this.height - this.lineHeight - PAD_TOP) * this.scrollPastEnd);
    return rows + Math.max(PAD_TOP, past);
  }
  get maxScrollTop() {
    return Math.max(0, this.scrollHeightPx + this.bottomInset - this.height);
  }
  get visibleHeight() {
    return Math.max(this.lineHeight * 2, this.height - this.bottomInset);
  }
  bottomInset = 0;
  get maxScrollLeft() {
    if (this.wrapping)
      return 0;
    let extra = Math.max(0, this.config.horizontalScrollPastEnd ?? 0) + SCROLLBAR + 4;
    return Math.max(0, (this.maxCols + 4) * this.cellWidth + extra - (this.width - this.contentLeft));
  }
  get scrollTop() {
    return this.top;
  }
  set scrollTop(v) {
    if (!this.scrollAnimating)
      this.scrollAnim = null;
    let next = Math.max(0, Math.min(this.maxScrollTop, v));
    if (next != this.top) {
      this.top = next;
      this.requestFrame();
    }
  }
  get scrollLeft() {
    return this.left;
  }
  set scrollLeft(v) {
    if (!this.scrollAnimating)
      this.scrollAnim = null;
    let next = Math.max(0, Math.min(this.maxScrollLeft, v));
    if (next != this.left) {
      this.left = next;
      this.requestFrame();
    }
  }
  lineTop(n) {
    return this.rowTop(this.lines.rowOf(n));
  }
  rowAtHeight(y) {
    return Math.max(0, Math.min(this.lines.totalRows - 1, Math.floor((y - this.rowsTop) / this.lineHeight)));
  }
  lineAtHeight(y) {
    return this.lines.lineAtRow(this.rowAtHeight(y)).line;
  }
  posCoords(pos, side = 1) {
    let vl = this.lines.vline(this.state.doc.lineAt(pos).number);
    let c = this.lines.coordsIn(vl, pos - vl.from, side);
    return { row: this.lines.rowOf(vl.first) + c.row, x: c.x, vl };
  }
  posAtRow(row, x) {
    let lines = this.lines;
    let { line, rowStart } = lines.lineAtRow(row);
    let vl = lines.vline(line);
    let r = Math.max(0, Math.min(vl.rows - 1, row - rowStart));
    let res = lines.posInRow(vl, r, x);
    return { pos: vl.from + res.pos, side: res.side };
  }
  surfaceRect() {
    return this.scrollDOM.getBoundingClientRect();
  }
  coordsAtPos(pos, side = 1) {
    let { row, x } = this.posCoords(pos, side);
    let rect = this.surfaceRect();
    let left = rect.left + this.contentLeft + x * this.cellWidth - this.left;
    let top = rect.top + this.rowTop(row) - this.top;
    return { left, right: left, top, bottom: top + this.lineHeight };
  }
  posAtCoords(coords, yOrPrecise) {
    if (typeof coords == "number")
      return this.posAtClient(coords, yOrPrecise);
    return this.posAtClient(coords.x, coords.y);
  }
  posAtClient(clientX, clientY) {
    return this.posAndSideAtClient(clientX, clientY).pos;
  }
  posAndSideAtClient(clientX, clientY) {
    let rect = this.surfaceRect();
    let y = clientY - rect.top + this.top, x = clientX - rect.left - this.contentLeft + this.left;
    return this.posAtRow(this.rowAtHeight(y), x / this.cellWidth);
  }
  posAndSideAtCoords(coords, _precise) {
    let { pos, side } = this.posAndSideAtClient(coords.x, coords.y);
    return { pos, assoc: side };
  }
  dispatch = (...input) => {
    let trs = input.length == 1 && input[0] instanceof Transaction ? [input[0]] : input.length == 1 && Array.isArray(input[0]) ? input[0] : [this.specTransaction(input)];
    if (this.config.dispatchTransactions)
      this.config.dispatchTransactions(trs, this);
    else
      this.update(trs);
  };
  specTransaction(specs) {
    let tr = this.state.update(...specs);
    if (tr.selection && !tr.docChanged && tr.isUserEvent("select.pointer")) {
      let atoms = this.atoms();
      let sel = atoms.length ? skipAtomsForSelection(atoms, tr.selection) : tr.selection;
      if (sel != tr.selection)
        tr = this.state.update(...specs, { selection: sel });
    }
    return tr;
  }
  update(trs) {
    this.applyUpdate(trs, 0);
  }
  applyUpdate(trs, flags) {
    if (this.plugins.isUpdating)
      throw new Error("Calls to EditorView.update are not allowed while an update is in progress");
    let startState = this.state;
    let finalState = trs.length ? trs[trs.length - 1].state : this.state;
    let vu = this.plugins.makeUpdate(finalState, trs, flags);
    let selectionChanged = false, scrollTargets = [], reconfigured = false;
    for (let tr of trs) {
      if (tr.startState != this.state)
        throw new RangeError("canvas-view: transaction doesn't start from the current state");
      this.state = tr.state;
      this.syntax.update(tr.state, tr.docChanged ? tr.changes : null);
      if (tr.docChanged) {
        this.lines.mapChanges(tr.changes, tr.startState.doc, tr.state.doc);
        this.scene.mapChanges(tr.changes, tr.state.doc);
        tr.changes.iterChangedRanges((_fA, _tA, fromB, toB) => {
          let doc = tr.state.doc;
          for (let n = doc.lineAt(fromB).number, end = doc.lineAt(toB).number;n <= end; n++)
            this.maxCols = Math.max(this.maxCols, this.layouts.width(doc.line(n).text));
        });
      }
      if (tr.reconfigured)
        reconfigured = true;
      if (tr.selection)
        selectionChanged = true;
      if (tr.scrollIntoView)
        scrollTargets.push(tr.state.selection.main.head);
      for (let e of tr.effects)
        if (e.is(scrollIntoViewType))
          scrollTargets.push(e.value);
    }
    this.plugins.update(vu);
    if (reconfigured) {
      this.syncCSS();
      this.syncLineHeight();
      this.syncHighlighting();
      this.syncWrapping();
      this.syncTabSize();
      this.syncWritable();
    }
    this.refreshDecorations(vu.docChanged ? vu.changes : null);
    if (vu.docChanged) {
      this.invalidateBlankNeighbors(vu.changes);
      let rainbow = this.rainbowState, pub = rainbow && this.syntax.canonicalTree(this.state.doc);
      rainbow?.mapEdit(vu.changes, startState.doc, this.state.doc, pub?.tree ?? null, pub?.len ?? 0);
    }
    this.clampScrollTop();
    let smooth = !trs.some((tr) => tr.isUserEvent("select.pointer"));
    for (let target of scrollTargets) {
      if (typeof target == "number")
        this.scrollPosIntoView(target, this.lineHeight, smooth);
      else
        this.applyScrollTarget(target, smooth);
    }
    if (vu.docChanged)
      this.caretEdited = true;
    if (trs.length) {
      this.input.update(trs, startState);
      this.touchSelection.onUpdate(trs);
    }
    this.mouseSelection?.update(vu);
    if (vu.docChanged && this.dropPos != null)
      this.dropPos = vu.changes.mapPos(this.dropPos);
    this.syncContentAttributes();
    if (selectionChanged || vu.docChanged)
      this.restartBlink();
    this.requestFrame();
  }
  refreshDecorations(changes) {
    let res = this.decos.update(this, this.state.doc, changes);
    if (!res)
      return;
    if (res.points.length) {
      let anchor = this.lines.lineAtRow(this.rowAtHeight(this.top));
      let offset = this.top - this.rowTop(anchor.rowStart);
      this.lines.invalidate(res.points);
      if (!this.lines.identity && !changes)
        this.keepAnchor(anchor.line, offset);
    }
    if (res.marks.length)
      this.scene.invalidate(res.marks);
    if (res.points.length)
      this.scene.invalidate(res.points);
    this.dynKey = [];
    this.sticky.key = [];
  }
  syncTabSize() {
    let size = this.config.tabSize ?? this.state.tabSize;
    if (size == this.tabSize)
      return;
    this.tabSize = this.layouts.tabSize = size;
    this.layouts.clear();
    this.lines.reset();
    this.computeMaxCols();
    this.requestFrame();
  }
  syncWrapping() {
    let wrap = this.config.lineWrapping ?? wantsLineWrapping(this.state, this);
    this.wrapping = wrap;
    let cols = wrap ? Math.max(8, Math.floor((this.width - this.contentLeft - this.cellWidth * 0.5) / this.cellWidth)) : 0;
    if (this.lines.setWrap(cols, this.config.wrapIndent ?? "same")) {
      this.scrollLeft = 0;
      this.requestFrame();
    }
    let dir = this.config.textDirection ?? (this.state.facet(EditorView7.perLineTextDirection) ? "auto" : "ltr");
    let area = Math.max(8, Math.floor((this.width - this.contentLeft - this.cellWidth * 0.5) / this.cellWidth));
    if (this.lines.setDirection(dir, area))
      this.requestFrame();
  }
  applyScrollTarget(target, smooth = false) {
    this.measureAround(target.range.head);
    let { row } = this.posCoords(target.range.head);
    let top = this.rowTop(row), lh = this.lineHeight;
    if (target.y == "start")
      this.scrollTo(top - target.yMargin, null, smooth);
    else if (target.y == "end")
      this.scrollTo(top + lh + target.yMargin - this.visibleHeight, null, smooth);
    else if (target.y == "center")
      this.scrollTo(top + lh / 2 - this.visibleHeight / 2, null, smooth);
    else
      this.scrollPosIntoView(target.range.head, Math.max(lh, target.yMargin), smooth);
  }
  get destTop() {
    return this.scrollAnim ? this.scrollAnim.toTop : this.top;
  }
  get destLeft() {
    return this.scrollAnim ? this.scrollAnim.toLeft : this.left;
  }
  scrollTo(top, left, smooth) {
    if (!smooth || !this.config.smoothScrolling) {
      if (top != null)
        this.scrollTop = top;
      if (left != null)
        this.scrollLeft = left;
      return;
    }
    let toTop = Math.max(0, Math.min(this.maxScrollTop, top ?? this.destTop));
    let toLeft = Math.max(0, Math.min(this.maxScrollLeft, left ?? this.destLeft));
    let fromTop = this.top, fromLeft = this.left;
    let spanY = this.visibleHeight * 1.5, spanX = (this.width - this.contentLeft) * 1.5;
    if (Math.abs(toTop - fromTop) > spanY)
      fromTop = toTop - Math.sign(toTop - fromTop) * spanY;
    if (Math.abs(toLeft - fromLeft) > spanX)
      fromLeft = toLeft - Math.sign(toLeft - fromLeft) * spanX;
    if (toTop == this.top && toLeft == this.left) {
      this.scrollAnim = null;
      return;
    }
    this.scrollAnimating = true;
    this.scrollTop = fromTop;
    this.scrollLeft = fromLeft;
    this.scrollAnimating = false;
    this.scrollAnim = { fromTop, toTop, fromLeft, toLeft, start: performance.now() };
    this.requestFrame();
  }
  stepScrollAnim(now) {
    let a = this.scrollAnim;
    if (!a)
      return false;
    let t2 = Math.min(1, (now - a.start) / SCROLL_MS), e = easeOut(t2);
    this.scrollAnimating = true;
    this.scrollTop = a.fromTop + (a.toTop - a.fromTop) * e;
    this.scrollLeft = a.fromLeft + (a.toLeft - a.fromLeft) * e;
    this.scrollAnimating = false;
    if (t2 < 1)
      return true;
    this.scrollAnim = null;
    return false;
  }
  setState(state) {
    let rows = this.lines.saveRows();
    if (rows)
      this.savedRows.set(this.state.doc, { rows, key: this.rowsKey() });
    this.plugins.destroy();
    this.touchSelection.reset();
    this.mouseSelection = null;
    this.dropPos = null;
    this.composition = null;
    this.state = state;
    this.input.setState(state);
    this.syntax.destroy();
    let prevHighlighters = this.highlighters;
    this.highlighters = stateHighlighters(state);
    this.syntax = new SyntaxDriver(state, this.syntaxHighlighter, () => this.requestFrame());
    this.syntax.budget = () => this.scroller.active ? 3 : 8;
    this.syntax.scrolling = () => this.interacting;
    this.computeMaxCols();
    this.decos.clear();
    this.lines.reset();
    this.syncWrapping();
    this.vp.first = 0;
    this.vp.last = -1;
    this.scrollTop = this.top;
    this.scrollLeft = this.left;
    this.plugins = new PluginHost(this, this.plugins);
    this.plugins.init();
    this.syncCSS();
    this.syncLineHeight();
    this.syncWritable();
    this.markerFades.clear();
    let key = this.highlightStyleKey();
    if (!sameHighlighters(prevHighlighters, this.highlighters) || !sameKey(key, this.highlightKey)) {
      this.highlightKey = key;
      this.resetStyles();
    }
    this.decos.reset(this, state.doc);
    this.lines.reset();
    this.lines.invalidate([0, state.doc.length]);
    this.syncWrapping();
    let saved = this.savedRows.get(state.doc);
    if (saved && sameKey(saved.key, this.rowsKey()))
      this.lines.restoreRows(saved.rows);
    this.scene.reset(this.scene.origin);
    this.dynKey = [];
    this.requestFrame();
  }
  savedRows = new WeakMap;
  rowsKey() {
    let l = this.lines;
    return [l.wrap, l.wrapIndent, l.direction, l.alignCols, this.tabSize, this.metrics];
  }
  measureAround(pos) {
    if (this.lines.identity)
      return;
    let n = this.state.doc.lineAt(pos).number;
    this.lines.measure(n - 50, n + 50, n);
  }
  scrollPosIntoView(pos, margin = this.lineHeight, smooth = false) {
    this.measureAround(pos);
    let { row, x } = this.posCoords(pos);
    let y = this.rowTop(row), above = margin + this.stickyInset(pos);
    let top = this.destTop, left = this.destLeft, toTop = null, toLeft = null;
    if (y - above < top)
      toTop = y - above;
    else if (y + this.lineHeight + margin > top + this.visibleHeight)
      toTop = y + this.lineHeight + margin - this.visibleHeight;
    let px = x * this.cellWidth;
    let room = this.width - this.contentLeft;
    if (px - this.cellWidth * 4 < left)
      toLeft = px - this.cellWidth * 4;
    else if (px + this.cellWidth * 4 > left + room)
      toLeft = px + this.cellWidth * 4 - room;
    if (toTop != null || toLeft != null)
      this.scrollTo(toTop, toLeft, smooth);
  }
  onTap(x, y, e) {
    if (this.blocks.contains(e.target))
      return;
    if (this.stickyClick(x, y, e))
      return;
    if (this.clickSpecial(x, y, e)) {
      if (x - this.surfaceRect().left < this.gutterWidth && this.hasFocus)
        this.input.element.blur();
      return;
    }
    this.tapMouseMove(x, y, e);
    this.touchSelection.onTap(x, y, e);
  }
  tapMouseMove(x, y, e) {
    this.surface.dispatchEvent(new MouseEvent("mousemove", {
      bubbles: true,
      clientX: x,
      clientY: y,
      shiftKey: e.shiftKey,
      ctrlKey: e.ctrlKey,
      altKey: e.altKey,
      metaKey: e.metaKey
    }));
  }
  claimTouch(x, y) {
    return this.touchSelection.claimTouch(x, y);
  }
  onLongPress(x, y) {
    return !this.stickyAt(x, y) && this.touchSelection.onLongPress(x, y);
  }
  gestureMove(x, y) {
    this.touchSelection.gestureMove(x, y);
  }
  gestureEnd(x, y, cancelled = false) {
    this.touchSelection.gestureEnd(x, y, cancelled);
  }
  foreignTarget(target) {
    return this.blocks.contains(target);
  }
  onScrollStart() {
    this.clearMarkerProxy();
    this.touchSelection.onScrollStart();
  }
  onScrollEnd() {
    this.touchSelection.onScrollEnd();
  }
  clickSpecial(clientX, clientY, e) {
    let rect = this.surfaceRect();
    let x = clientX - rect.left, y = clientY - rect.top + this.top;
    let row = this.rowAtHeight(y);
    if (y > this.rowTop(this.lines.totalRows))
      return false;
    if (x < this.gutterWidth) {
      let touch = e instanceof PointerEvent && e.pointerType != "mouse", slop = touch ? TOUCH_SLOP2 : 0;
      let line2 = this.lines.lineAtRow(row).line, overlay = this.overlayMarkers;
      if (this.gutterColumns.length && (overlay || this.gutterLeft > 0)) {
        let edge = overlay ? Math.max(this.numberLeft(line2), 10 + slop) : this.gutterLeft + slop;
        if (x < edge) {
          let col2 = overlay ? 0 : Math.min(this.markerColumnCount - 1, Math.floor(x / this.gutterColumnWidth));
          if (touch)
            line2 = this.touchSnap(y, row, line2, (n) => {
              let m = this.markerAt(col2, n);
              return m != null && this.gutterHasHover(m.config);
            }, (n) => this.markerAt(col2, n) != null);
          return this.gutterColumnClick(col2, line2, e);
        }
      }
      if (this.lineNumbers) {
        if (this.config.onLineNumberClick?.(line2, e, this)) {
          e.preventDefault();
          return true;
        }
        if (touch)
          line2 = this.touchSnap(y, row, line2, (n) => this.canFold(n), (n) => this.canFold(n));
        this.toggleFold(line2);
        return true;
      }
    }
    let { line, rowStart } = this.lines.lineAtRow(row);
    let vl = this.lines.vline(line);
    if (!vl.pieces)
      return false;
    let r = Math.min(vl.rows - 1, row - rowStart);
    let col = this.lines.colAtX(vl, r, (x - this.contentLeft + this.left) / this.cellWidth).col;
    for (let p of vl.pieces) {
      if (p.kind == 0 /* Text */ || !p.cells || col < p.col || col >= p.col + p.cells)
        continue;
      let from = vl.from + p.from, to = vl.from + p.to;
      if (p.kind == 2 /* Replace */) {
        let folded = false;
        foldedRanges(this.state).between(from, to, (a, b) => {
          if (a == from && b == to)
            folded = true;
        });
        if (folded) {
          this.dispatch({ effects: unfoldEffect.of({ from, to }) });
          return true;
        }
      }
      let widget = p.point?.deco.spec.widget;
      let dom = widget ? this.decos.widgetElement(widget, this) : null;
      if (dom) {
        let init = { bubbles: true, cancelable: true, clientX, clientY }, handled = false;
        for (let type of ["mousedown", "click"]) {
          let ev = new MouseEvent(type, init);
          dom.dispatchEvent(ev);
          if (this.plugins.handle(type, ev) || ev.defaultPrevented)
            handled = true;
        }
        if (handled)
          e.preventDefault();
        return handled;
      }
    }
    return false;
  }
  blockResized(point) {
    let anchor = this.lines.lineAtRow(this.rowAtHeight(this.top));
    let offset = this.top - this.rowTop(anchor.rowStart);
    this.lines.invalidate([Math.max(0, point.from - 1), point.to + 1]);
    this.keepAnchor(anchor.line, offset);
    this.requestFrame();
  }
  magnifier = null;
  placeMagnifier() {
    let at = this.touchSelection.magnifierPoint;
    if (!at) {
      this.magnifier?.hide();
      return;
    }
    let config = this.config.touchSelection?.magnifier;
    this.magnifier ??= new Magnifier(this.scrollDOM, typeof config == "object" ? config : {}, this.touchSelection.style);
    this.magnifier.show(this.canvas, at.x, at.y, { width: this.width, height: this.height, lineHeight: this.lineHeight, fontSize: this.font.size }, this.theme.opaque ? null : cssColor(this.solidBackground));
  }
  placeBlocks() {
    if (!this.decos.blockCount && !this.blocks.size)
      return;
    let blocks = this.blocks, lines = this.lines, lh = this.lineHeight;
    blocks.begin();
    if (this.decos.blockCount) {
      let { firstRow, lastRow } = this.visibleRows();
      blocks.setLeft(this.gutterWidth);
      let x = -this.left, width = this.width - this.gutterWidth + this.maxScrollLeft;
      let head = lines.headBlocks;
      if (head && this.top < this.rowsTop) {
        let y = PAD_TOP;
        for (let b of head) {
          blocks.place(b.point, x, y - this.top, width);
          y += b.rows * lh;
        }
      }
      for (let n = lines.lineAtRow(firstRow).line, end = lines.lineAtRow(lastRow).line;n <= end && n <= this.state.doc.lines; ) {
        let vl = lines.vline(n);
        if (vl.cover && vl.rows)
          blocks.place(vl.cover, x, this.rowTop(lines.rowOf(vl.first)) - this.top, width);
        if (vl.inner) {
          for (let b of vl.inner)
            if (b.rows)
              blocks.place(b.point, x, this.rowTop(lines.rowOf(vl.first) + b.row) - this.top, width);
        }
        if (vl.blocks) {
          let row = lines.rowOf(vl.first) + vl.rows;
          for (let b of vl.blocks) {
            blocks.place(b.point, x, this.rowTop(row) - this.top, width);
            row += b.rows;
          }
        }
        n = vl.last + 1;
      }
    }
    blocks.end();
  }
  liveBlocks = { points: null, set: new Set };
  gutterRow(n) {
    let row = this.lines.rowOf(n);
    if (!this.decos.coverCount)
      return { row, line: n };
    let t2 = this.lines.textRow(this.lines.vline(n));
    return { row: row + t2.row, line: t2.line };
  }
  liveBlockWidgets() {
    let live = this.liveBlocks, points = this.decos.points;
    if (live.points !== points) {
      live.points = points;
      live.set = new Set;
      for (let p of points)
        if (p.block || p.blockReplace && p.deco.spec.widget)
          live.set.add(p.deco.spec.widget);
    }
    return live.set;
  }
  widgetsChanged(ranges) {
    let anchor = this.lines.lineAtRow(this.rowAtHeight(this.top));
    let offset = this.top - this.rowTop(anchor.rowStart);
    this.lines.invalidate(ranges);
    if (!this.lines.identity)
      this.keepAnchor(anchor.line, offset);
    this.scene.invalidate(ranges);
    this.dynKey = [];
    this.requestFrame();
  }
  gutterColumnClick(col, n, e) {
    let configs = this.columnConfigs(col);
    if (!configs.length)
      return false;
    let block = this.lineBlockAt(this.state.doc.line(n).from);
    let shown = this.markerAt(col, n);
    let order = shown ? [shown.config, ...configs.filter((c) => c != shown.config)] : configs;
    if (!shown || !shown.look.dom || !this.gutterHasHover(shown.config)) {
      for (let config of order)
        for (let type of ["mousedown", "click"]) {
          let h = config.domEventHandlers?.[type];
          if (h && h(this, block, e)) {
            e.preventDefault();
            return true;
          }
        }
    }
    this.activateMarker(col, n, "mouseover");
    return true;
  }
  markerProxy = null;
  markerProxyAt = "";
  markerProxyLine = 0;
  markerProxyTop = 0;
  markerAt(col, n) {
    let line = this.state.doc.line(n);
    for (let config of this.columnConfigs(col)) {
      let found = null;
      for (let set of this.gutters.markerSets(config, this))
        set.between(line.from, line.from, (from, _to, marker) => {
          if (!found && from == line.from)
            found = marker;
        });
      if (found)
        return { config, marker: found, look: this.gutters.look(found, this) };
    }
    return null;
  }
  gutterHasHover(config) {
    return /cm-gutter-lint/.test(config.class);
  }
  activateMarker(col, n, type) {
    let dom = this.markerAt(col, n)?.look.dom ?? null;
    if (!dom)
      return false;
    let at = col + ":" + n;
    if (this.markerProxyAt == at && this.markerProxy == dom)
      return true;
    this.clearMarkerProxy();
    let box = this.overlayMarkers ? this.overlayBox(n) : { x: col * this.gutterColumnWidth, w: this.gutterColumnWidth }, el = dom;
    let top = this.rowTop(this.gutterRow(n).row) - this.top;
    Object.assign(el.style, {
      position: "absolute",
      left: box.x + "px",
      top: top + "px",
      width: Math.max(box.w, 4) + "px",
      height: this.lineHeight + "px",
      visibility: "hidden",
      pointerEvents: "none"
    });
    this.scrollDOM.appendChild(el);
    this.markerProxy = el;
    this.markerProxyAt = at;
    this.markerProxyLine = n;
    this.markerProxyTop = top;
    el.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    return true;
  }
  placeMarkerProxy() {
    let el = this.markerProxy;
    if (!el)
      return;
    let n = this.markerProxyLine;
    if (n > this.state.doc.lines) {
      this.clearMarkerProxy();
      return;
    }
    let top = this.rowTop(this.gutterRow(n).row) - this.top;
    if (top != this.markerProxyTop) {
      this.markerProxyTop = top;
      el.style.top = top + "px";
    }
  }
  clearMarkerProxy() {
    if (this.markerProxy) {
      this.markerProxy.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
      this.markerProxy.remove();
    }
    this.markerProxy = null;
    this.markerProxyAt = "";
  }
  touchSnap(y, row, line, wanted, has) {
    if (has(line))
      return line;
    let frac = (y - this.rowTop(row)) / this.lineHeight;
    let other = frac < TOUCH_EDGE ? row - 1 : frac > 1 - TOUCH_EDGE ? row + 1 : -1;
    if (other < 0 || other >= this.lines.totalRows)
      return line;
    let n = this.lines.lineAtRow(other).line;
    return n != line && wanted(n) ? n : line;
  }
  canFold(n) {
    let state = this.state, vl = this.lines.vline(n), folded = false;
    foldedRanges(state).between(vl.from, vl.to, () => {
      folded = true;
    });
    let line = state.doc.line(vl.first);
    return folded || !!foldable(state, line.from, line.to);
  }
  toggleFold(n) {
    let state = this.state, vl = this.lines.vline(n);
    let folded = null;
    foldedRanges(state).between(vl.from, vl.to, (from, to) => {
      if (!folded)
        folded = { from, to };
    });
    if (folded) {
      this.dispatch({ effects: unfoldEffect.of(folded) });
      return true;
    }
    let line = state.doc.line(vl.first);
    let range = foldable(state, line.from, line.to);
    if (!range)
      return false;
    let effects = [foldEffect.of(range)];
    if (!state.field(foldState, false))
      effects.unshift(StateEffect.appendConfig.of(codeFolding()));
    this.dispatch({ effects });
    return true;
  }
  handleAnchor(pos, side = 1) {
    let { row, x } = this.posCoords(pos, side), rect = this.surfaceRect();
    return {
      x: rect.left + this.contentLeft + x * this.cellWidth - this.left,
      y: rect.top + this.rowTop(row) - this.top + this.lineHeight
    };
  }
  contextMenu;
  onContextMenu = (e) => {
    if (this.blocks.contains(e.target))
      return;
    let ours = this.contextMenu.owns(e);
    if (ours || e.target == this.input.element) {
      if (this.plugins.handle("contextmenu", e) || e.defaultPrevented) {
        e.preventDefault();
        this.contextMenu.close(true);
        return;
      }
    }
    if (ours)
      this.contextMenu.show();
    else
      e.preventDefault();
  };
  menuPress(e) {
    if (this.config.nativeContextMenu === false)
      return false;
    if (!(e.button == 2 || mac && e.button == 0 && e.ctrlKey && !e.metaKey))
      return false;
    return e.clientX - this.surfaceRect().left >= this.gutterWidth;
  }
  onPointerHover = (e) => {
    if (e.pointerType != "mouse")
      return;
    if (e.type == "pointermove")
      this.plugins.handle("mousemove", e);
    let x = e.clientX - this.surfaceRect().left, mouse = e.type == "pointermove";
    let line = mouse && x < this.gutterWidth ? this.lines.lineAtRow(this.rowAtHeight(e.clientY - this.surfaceRect().top + this.top)).line : 0;
    if (mouse && (x < this.gutterLeft || line && this.onOverlayMarker(x, line))) {
      if (!this.activateMarker(this.overlayMarkers ? 0 : Math.floor(x / this.gutterColumnWidth), line, "mouseover"))
        this.clearMarkerProxy();
    } else if (this.markerProxy) {
      this.clearMarkerProxy();
    }
    let over = mouse && this.lineNumbers && x < this.gutterWidth && x >= this.gutterLeft;
    if (over != this.gutterHover) {
      this.gutterHover = over;
      this.dynKey = [];
      this.requestFrame();
    }
  };
  preventFocusLoss = (e) => {
    if (this.mouseSelection?.dragging === null)
      return;
    if (e.target != this.input.element && !this.blocks.contains(e.target))
      e.preventDefault();
  };
  lastClick = { time: 0, x: 0, y: 0, count: 0 };
  mouseHost;
  mouseSelection = null;
  dragDrop;
  dropPos = null;
  focusHeld = false;
  onMouseDown = (e) => {
    if (this.blocks.contains(e.target))
      return;
    if (e.pointerType != "mouse") {
      if (e.target != this.input.element)
        e.preventDefault();
      return;
    }
    if (e.button == 0 && this.stickyClick(e.clientX, e.clientY, e))
      return;
    let c = this.lastClick;
    c.count = e.timeStamp - c.time < 400 && Math.abs(e.clientX - c.x) < 4 && Math.abs(e.clientY - c.y) < 4 ? c.count % 3 + 1 : 1;
    c.time = e.timeStamp;
    c.x = e.clientX;
    c.y = e.clientY;
    this.mouseSelection?.destroy();
    this.contextMenu.close(true);
    let mustFocus = !this.hasFocus;
    this.focus();
    if (this.plugins.handle("mousedown", e) || this.clickSpecial(e.clientX, e.clientY, e)) {
      e.preventDefault();
      return;
    }
    if (this.menuPress(e)) {
      let { pos, side } = this.posAndSideAtClient(e.clientX, e.clientY), sel2 = this.state.selection;
      if (!sel2.ranges.some((r) => !r.empty && pos >= r.from && pos <= r.to))
        this.dispatch({ selection: EditorSelection6.cursor(pos, side), userEvent: "select.pointer" });
      this.contextMenu.arm(e.clientX, e.clientY);
      e.preventDefault();
      return;
    }
    let style = null;
    for (let make of this.state.facet(EditorView7.mouseSelectionStyle)) {
      style = make(this, e);
      if (style)
        break;
    }
    if (!style && e.button == 0)
      style = basicMouseSelection(this.mouseHost, e, c.count);
    if (!style) {
      e.preventDefault();
      return;
    }
    let sel = this.mouseSelection = new MouseSelection(this.mouseHost, e, style, mustFocus, c.count, () => {
      if (this.mouseSelection == sel)
        this.mouseSelection = null;
      if (sel.moved || this.dragDrop.dragged)
        c.time = 0;
      if (!this.dragDrop.dragged)
        this.scrollDOM.draggable = false;
    });
    if (sel.dragging === null)
      this.dragDrop.prepare();
    else
      e.preventDefault();
    sel.start();
  };
  holdFocus(hold) {
    this.focusHeld = hold;
    if (!hold && this.hasFocus != this.focused)
      this.onFocusChange(this.hasFocus);
  }
  setDropPos(pos) {
    if (pos == this.dropPos)
      return;
    this.dropPos = pos;
    this.dynKey = [];
    this.requestFrame();
  }
  fling(vx, vy) {
    this.scroller.fling(vx, vy);
  }
  get scrollSpeed() {
    let s = this.config.scrollSpeed ?? 1;
    if (typeof s == "number")
      return Math.max(0.1, Math.min(5, s));
    return { slow: 0.6, normal: 1, fast: 1.5, fastX2: 2.2 }[s] ?? 1;
  }
  reconfigure(options) {
    Object.assign(this.config, options);
    if ("fontLigatures" in options)
      this.syncLigatures();
    if ("readOnlyCursor" in options)
      this.syncWritable();
    if ("lineNumbers" in options) {
      this.lineNumbers = (options.lineNumbers ?? true) !== false;
      this.relativeNumbers = options.lineNumbers == "relative";
    }
    if ("cursorBlinkRate" in options || "cursorBlinking" in options)
      this.restartBlink();
    if ("smoothScrolling" in options && !options.smoothScrolling)
      this.scrollAnim = null;
    if ("scrollPastEnd" in options) {
      let past = options.scrollPastEnd ?? true;
      this.scrollPastEnd = past === true ? 1 : past === false ? 0 : Math.max(0, Math.min(1, past));
    }
    this.syncWrapping();
    this.scrollTop = this.top;
    this.scrollLeft = this.left;
    this.dynKey = [];
    this.sticky.key = [];
    this.scene.reset(this.scene.origin);
    this.requestFrame();
  }
  get scrolling() {
    return this.scroller.active;
  }
  get editable() {
    return this.state.facet(EditorView7.editable);
  }
  focus() {
    if (this.editable)
      this.input.focus();
  }
  syncWritable() {
    let writable = this.editable && !this.state.readOnly, el = this.input.element;
    this.steadyCursor = !this.editable && (this.config.readOnlyCursor ?? true);
    el.inputMode = writable ? "text" : "none";
    if (el instanceof HTMLTextAreaElement)
      el.readOnly = !writable;
    if (this.hasFocus && (!this.editable || this.writable && !writable))
      this.input.blur();
    this.writable = writable;
    this.syncContentAttributes();
  }
  writable = true;
  syncContentAttributes() {
    let attrs = {}, el = this.input.element, cursor = "";
    for (let source of this.state.facet(EditorView7.contentAttributes)) {
      let value = typeof source == "function" ? source(this) : source;
      if (!value)
        continue;
      for (let name in value) {
        if (name == "style")
          cursor = /(?:^|;)\s*cursor\s*:\s*([^;]+)/.exec(value[name])?.[1].trim() ?? cursor;
        else if (!/^(class|contenteditable|role|tabindex|inputmode)$/i.test(name))
          attrs[name] = value[name];
      }
    }
    for (let name of this.contentAttrs)
      if (!(name in attrs))
        el.removeAttribute(name);
    for (let name in attrs)
      if (el.getAttribute(name) != attrs[name])
        el.setAttribute(name, attrs[name]);
    this.contentAttrs = Object.keys(attrs);
    if (this.scrollDOM.style.cursor != cursor)
      this.scrollDOM.style.cursor = cursor;
  }
  contentAttrs = [];
  get hasFocus() {
    return this.input.hasFocus() || this.contextMenu.focused;
  }
  get contentDOM() {
    return this.input.element;
  }
  get composing() {
    return this.input.composing;
  }
  get compositionStarted() {
    return this.input.composing;
  }
  onFocusChange(focused) {
    if (this.focusHeld)
      return;
    this.focused = focused;
    this.restartBlink();
    this.dynKey = [];
    this.requestFrame();
    let notify = () => {
      if (this.destroyed)
        return;
      let effects = this.plugins.focusEffects(focused);
      this.applyUpdate(effects.length ? [this.state.update({ effects })] : [], 1);
    };
    if (this.plugins.isUpdating)
      queueMicrotask(notify);
    else
      notify();
  }
  runEventHandlers(type, event) {
    return this.plugins.handle(type, event);
  }
  restartBlink() {
    if (this.blinkTimer != null)
      clearTimeout(this.blinkTimer);
    this.blinkTimer = null;
    this.cursorOn = true;
    this.blinkStart = performance.now();
    let rate = this.config.cursorBlinkRate ?? 1200, mode = this.config.cursorBlinking ?? "blink";
    if (!this.focused || rate <= 0 || mode == "solid")
      return;
    if (mode != "blink")
      return this.requestFrame();
    let tick = () => {
      this.cursorOn = !this.cursorOn;
      this.requestFrame();
      this.blinkTimer = setTimeout(tick, rate / 2);
    };
    this.blinkTimer = setTimeout(tick, rate / 2);
  }
  setComposition(ranges) {
    this.composition = ranges;
    this.dynKey = [];
    this.requestFrame();
  }
  charRect(pos) {
    let doc = this.state.doc;
    if (pos < 0 || pos >= doc.length)
      return null;
    let a = this.posCoords(pos, 1), b = this.posCoords(Math.min(doc.length, pos + 1), -1);
    let rect = this.surfaceRect(), cw = this.cellWidth;
    let lo = b.row == a.row && b.x != a.x ? Math.min(a.x, b.x) : a.x, hi = b.row == a.row && b.x != a.x ? Math.max(a.x, b.x) : a.x + 1;
    let x1 = this.contentLeft + lo * cw - this.left, x2 = this.contentLeft + hi * cw - this.left;
    return new DOMRect(rect.left + x1, rect.top + this.rowTop(a.row) - this.top, Math.max(1, x2 - x1), this.lineHeight);
  }
  cursorRect() {
    let main = this.state.selection.main;
    let c = this.coordsAtPos(main.head, main.assoc);
    return new DOMRect(c.left, c.top, 1, c.bottom - c.top);
  }
  get defaultLineHeight() {
    return this.lineHeight;
  }
  get defaultCharacterWidth() {
    return this.cellWidth;
  }
  get lineWrapping() {
    return this.wrapping;
  }
  get root() {
    return document;
  }
  get win() {
    return window;
  }
  get inView() {
    return true;
  }
  get textDirection() {
    return this.lines.direction == "rtl" ? Direction.RTL : Direction.LTR;
  }
  get scaleX() {
    return 1;
  }
  get scaleY() {
    return 1;
  }
  get themeClasses() {
    return this.plugins.themeClasses;
  }
  get viewState() {
    return { scaleX: 1, scaleY: 1, printing: false };
  }
  docView = { tile: { nearest: () => ({ isWidget: () => false, posAtStart: 0 }) } };
  get documentTop() {
    return this.surfaceRect().top + PAD_TOP - this.top;
  }
  get documentPadding() {
    return { top: PAD_TOP, bottom: PAD_TOP };
  }
  get contentHeight() {
    return this.lines.totalRows * this.lineHeight + this.rowsTop + PAD_TOP;
  }
  get viewport() {
    if (this.vp.last < 0)
      this.updateViewportRows();
    let lines = this.lines, doc = this.state.doc;
    let first = lines.lineAtRow(this.vp.first).line, last = lines.vline(lines.lineAtRow(this.vp.last).line);
    return { from: doc.line(first).from, to: last.to };
  }
  get visibleRanges() {
    return [this.viewport];
  }
  get viewportLineBlocks() {
    let { from, to } = this.viewport, out = [];
    for (let pos = from;pos <= to; ) {
      let block = this.lineBlockAt(pos);
      out.push(block);
      pos = block.to + 1;
    }
    return out;
  }
  textDirectionAt(pos) {
    return this.lines.baseLevel(this.state.doc.lineAt(Math.max(0, Math.min(this.state.doc.length, pos))).text) ? Direction.RTL : Direction.LTR;
  }
  bidiSpans(line) {
    return this.lines.lineSpans(line.text).map((s) => new BidiSpan(s.from, s.to, s.level));
  }
  setTabFocusMode(_to) {}
  requestMeasure(req) {
    this.plugins.requestMeasure(req);
  }
  static findFromDOM(dom) {
    let content = dom.querySelector?.(".cv-input");
    let found = content && domViews.get(content) || domViews.get(dom);
    return found instanceof CanvasView && !found.destroyed ? found : null;
  }
  plugin(plugin) {
    return this.plugins.get(plugin);
  }
  lineBlockAt(pos) {
    let vl = this.lines.vline(this.state.doc.lineAt(Math.max(0, Math.min(this.state.doc.length, pos))).number);
    let top = this.rowTop(this.lines.rowOf(vl.first)) - PAD_TOP, height = vl.rows * this.lineHeight;
    let widget = vl.cover ? vl.cover.deco.spec.widget ?? null : null;
    return {
      from: vl.from,
      to: vl.to,
      length: vl.to - vl.from,
      top,
      height,
      bottom: top + height,
      type: vl.cover ? BlockType.WidgetRange : BlockType.Text,
      widget,
      widgetLineBreaks: vl.cover ? vl.last - vl.first : 0
    };
  }
  lineBlockAtHeight(height) {
    return this.lineBlockAt(this.state.doc.line(this.lineAtHeight(height + PAD_TOP)).from);
  }
  elementAtHeight(height) {
    return this.lineBlockAtHeight(height);
  }
  posAtDOM(node, _offset = 0) {
    for (let n = node;n; n = n.parentNode) {
      let widget = n instanceof HTMLElement ? this.decos.widgetDOM.get(n) : undefined;
      if (widget) {
        let found = this.state.selection.main.head;
        for (let p of this.decos.points)
          if (p.deco.spec.widget === widget) {
            found = p.from;
            break;
          }
        return found;
      }
    }
    return this.state.selection.main.head;
  }
  domAtPos(_pos) {
    return { node: this.contentDOM, offset: 0 };
  }
  moveByChar(start, forward, by) {
    return this.skipAtoms(start, this.charMotion(start, forward, by));
  }
  atoms() {
    let fs = this.state.facet(EditorView7.atomicRanges);
    return fs.length ? fs.map((f) => f(this)) : [];
  }
  skipAtoms(start, pos) {
    let atoms = this.atoms();
    if (!atoms.length)
      return pos;
    let next = skipAtomicRanges(atoms, pos.from, start.head > pos.from ? -1 : 1);
    return next == pos.from ? pos : EditorSelection6.cursor(next, next < pos.from ? 1 : -1);
  }
  charMotion(start, forward, by) {
    let doc = this.state.doc;
    if (this.lines.direction != "ltr" || rtlChars.test(doc.lineAt(start.head).text))
      return this.moveVisual(start, forward, by);
    let pos = start.head, check = null;
    for (;; ) {
      let line = doc.lineAt(pos), next, char;
      if (forward ? pos == line.to : pos == line.from) {
        if (forward ? line.number == doc.lines : line.number == 1)
          return EditorSelection6.cursor(pos);
        next = forward ? pos + 1 : pos - 1;
        char = `
`;
      } else {
        next = line.from + findClusterBreak3(line.text, pos - line.from, forward);
        char = doc.sliceString(Math.min(pos, next), Math.max(pos, next));
      }
      let skipped = this.skipReplaced(next, forward);
      if (skipped != next) {
        char = doc.sliceString(Math.min(pos, skipped), Math.max(pos, skipped));
        next = skipped;
      }
      if (!check) {
        if (!by)
          return EditorSelection6.cursor(next, forward ? -1 : 1);
        check = by(char);
      } else if (!check(char)) {
        return EditorSelection6.cursor(pos, forward ? -1 : 1);
      }
      pos = next;
    }
  }
  moveVisual(start, forward, by) {
    let doc = this.state.doc, lines = this.lines;
    let line = doc.lineAt(start.head), spans = lines.lineSpans(line.text), dir = lines.baseLevel(line.text);
    let step = (pos, fwd) => findClusterBreak3(line.text, pos, fwd);
    for (let cur = start, check = null;; ) {
      let next, char;
      let moved = moveVisually(line.length, spans, dir, cur.head - line.from, cur.assoc, cur.bidiLevel ?? -1, forward, step);
      if (!moved) {
        if (line.number == (forward ? doc.lines : 1))
          return cur;
        char = `
`;
        line = doc.line(line.number + (forward ? 1 : -1));
        spans = lines.lineSpans(line.text);
        dir = lines.baseLevel(line.text);
        let side = lineSide(spans, dir, !forward);
        next = EditorSelection6.cursor(line.from + side.pos, side.assoc);
      } else {
        let pos = line.from + moved.pos;
        char = doc.sliceString(Math.min(pos, cur.head), Math.max(pos, cur.head));
        next = EditorSelection6.cursor(pos, moved.assoc, moved.level);
      }
      let skipped = this.skipReplaced(next.head, next.head > cur.head);
      if (skipped != next.head) {
        char = doc.sliceString(Math.min(cur.head, skipped), Math.max(cur.head, skipped));
        next = EditorSelection6.cursor(skipped, next.assoc);
      }
      if (!check) {
        if (!by)
          return next;
        check = by(char);
      } else if (!check(char)) {
        return cur;
      }
      cur = next;
    }
  }
  skipReplaced(pos, forward) {
    if (!this.decos.points.length)
      return pos;
    let vl = this.lines.vline(this.state.doc.lineAt(pos).number);
    if (!vl.pieces)
      return pos;
    for (let p of vl.pieces) {
      if (p.kind != 2 /* Replace */)
        continue;
      let a = vl.from + p.from, b = vl.from + p.to;
      if (pos > a && pos < b)
        return forward ? b : a;
    }
    return pos;
  }
  moveByGroup(start, forward) {
    return this.moveByChar(start, forward, (initial) => {
      let categorize = this.state.charCategorizer(start.head);
      let cat = categorize(initial);
      return (next) => {
        let nextCat = categorize(next);
        if (cat == CharCategory2.Space)
          cat = nextCat;
        return cat == nextCat;
      };
    });
  }
  moveToLineBoundary(start, forward, includeWrap = true) {
    let { vl } = this.posCoords(start.head, start.assoc || 1);
    if (includeWrap && vl.breakPos) {
      let r = this.lines.rowAt(vl, start.head - vl.from, start.assoc || 1);
      if (forward) {
        if (r < vl.breakPos.length)
          return EditorSelection6.cursor(vl.from + vl.breakPos[r], -1);
      } else if (r > 0) {
        return EditorSelection6.cursor(vl.from + vl.breakPos[r - 1], 1);
      }
    }
    return EditorSelection6.cursor(forward ? vl.to : vl.from, forward ? -1 : 1);
  }
  moveVertically(start, forward, distance) {
    return this.skipAtoms(start, this.verticalMotion(start, forward, distance));
  }
  verticalMotion(start, forward, distance) {
    let { row, x, vl: from } = this.posCoords(start.head, start.assoc);
    let goal = start.goalColumn ?? x * this.cellWidth;
    if (from.cover)
      row = this.lines.rowOf(from.first) + (forward ? Math.max(0, from.rows - 1) : 0);
    let inside = from.inner && this.lines.innerAt(from, row - this.lines.rowOf(from.first));
    if (inside)
      row = this.lines.rowOf(from.first) + inside.row + (forward ? inside.rows - 1 : 0);
    let rows = distance ? Math.max(1, Math.round(distance / this.lineHeight)) : 1;
    let target = row + (forward ? rows : -rows);
    for (let i = 0;i < 100 && target >= 0 && target < this.lines.totalRows; i++) {
      let { line, rowStart } = this.lines.lineAtRow(target);
      let vl = this.lines.vline(line);
      if (vl.cover && target - rowStart < vl.rows)
        return EditorSelection6.cursor(forward ? vl.from : vl.to, forward ? 1 : -1, undefined, goal);
      let b = vl.inner && this.lines.innerAt(vl, target - rowStart);
      if (b)
        return EditorSelection6.cursor(forward ? b.point.from : b.point.to, forward ? 1 : -1, undefined, goal);
      if (target - rowStart < vl.rows)
        break;
      target = forward ? rowStart + vl.rows + vl.blockRows : rowStart + vl.rows - 1;
    }
    if (target < 0)
      return EditorSelection6.cursor(0, 1, undefined, goal);
    if (target >= this.lines.totalRows)
      return EditorSelection6.cursor(this.state.doc.length, -1, undefined, goal);
    let { pos, side } = this.posAtRow(target, goal / this.cellWidth);
    return EditorSelection6.cursor(pos, side, undefined, goal);
  }
  coordsForChar(pos) {
    let r = this.charRect(pos);
    return r && { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
  }
  noteInput(time) {
    this.lastInput = performance.now();
    if (this.pendingInput < 0)
      this.pendingInput = time;
  }
  requestFrame() {
    if (this.frameRequested || this.destroyed)
      return;
    this.frameRequested = true;
    requestAnimationFrame(this.frame);
  }
  frame = (time) => {
    this.frameRequested = false;
    this.draw(time);
  };
  draw(time) {
    if (this.destroyed || !this.backend)
      return;
    if (this.css.pending && this.dom.isConnected)
      this.syncCSS();
    if (this.lineHeightUnread && this.dom.isConnected)
      this.syncLineHeight();
    if (this.stylesPending && this.dom.isConnected) {
      this.stylesPending = false;
      this.resetStyles();
    }
    let start = performance.now();
    let animating = this.stepScrollAnim(start);
    animating = this.scroller.step(time) || animating;
    this.prepareRows();
    let t0a = performance.now();
    if (this.updateViewportRows())
      this.scheduleViewportUpdate();
    let t0b = performance.now();
    let rebuilt = this.ensureScene(start);
    let t1 = performance.now();
    this.buildDynamic();
    this.buildSticky();
    let t2 = performance.now();
    if (this.foldFading) {
      this.dynKey = [];
      animating = true;
    }
    if (this.stepCaret(start))
      animating = true;
    this.stepBlink(start);
    let uploads = this.atlas.uploadedTexels;
    this.backend.syncAtlas(this.atlas);
    let t3 = performance.now();
    this.backend.render(this.theme.background, this.passes());
    this.placeMagnifier();
    this.placeBlocks();
    this.clipBlocks();
    this.placeMarkerProxy();
    let end = performance.now();
    if (this.recordStats) {
      this.stats.push({
        time,
        work: end - start,
        rebuilt,
        glyphs: this.scene.glyphs.count,
        sceneMs: t1 - start,
        dynMs: t2 - t1,
        atlasMs: t3 - t2,
        renderMs: end - t3,
        rowsMs: t0a - start,
        viewportMs: t0b - t0a,
        atlasTexels: this.atlas.uploadedTexels - uploads,
        plainLines: this.coverage.plain,
        approxLines: this.coverage.approx,
        latency: this.pendingInput >= 0 ? end - this.pendingInput : -1,
        scrollTop: this.top
      });
    }
    this.pendingInput = -1;
    this.lastFrameTop = this.top;
    let seen = this.lastObservedScroll;
    if (seen.top != this.top || seen.left != this.left) {
      seen.top = this.top;
      seen.left = this.left;
      let event = new Event("scroll");
      this.plugins.observe("scroll", event);
      this.scrollDOM.dispatchEvent(event);
    }
    this.plugins.runMeasures();
    this.scheduleTreeSync();
    if (animating)
      this.requestFrame();
    if (!this.lines.identity && this.lines.dirty)
      this.scheduleIdleMeasure();
    if (this.atlas.ligaturesWanted && !this.probeTimer)
      this.probeTimer = setTimeout(this.probeLigatures, 0);
  }
  probeTimer = 0;
  probeLigatures = () => {
    this.probeTimer = 0;
    if (!this.destroyed && this.atlas.probeLigatures())
      this.requestFrame();
  };
  scheduleTreeSync() {
    let pub = this.syntax.canonicalTree(this.state.doc);
    if (!pub || pub.id == this.syncedTree)
      return;
    let urgent = !this.interacting && this.treeBehindScreen();
    if (this.treeSyncTimer != null) {
      if (!urgent || this.treeSyncUrgent)
        return;
      clearTimeout(this.treeSyncTimer);
    }
    this.treeSyncUrgent = urgent;
    this.treeSyncTimer = setTimeout(this.syncTree, urgent ? 0 : 250);
  }
  treeBehindScreen() {
    let pub = this.syntax.canonicalTree(this.state.doc);
    return !!pub && syntaxTree(this.state).length < Math.min(pub.len, this.syntax.visibleEnd);
  }
  flushTreeSync() {
    if (!this.plugins.isUpdating && this.treeBehindScreen())
      this.syncTree();
  }
  onPointerDownFirst = () => this.flushTreeSync();
  syncTree = () => {
    if (this.treeSyncTimer != null)
      clearTimeout(this.treeSyncTimer);
    this.treeSyncTimer = null;
    if (this.destroyed)
      return;
    if (this.plugins.isUpdating) {
      this.scheduleTreeSync();
      return;
    }
    let state = this.state, pub = this.syntax.canonicalTree(state.doc);
    let field = state.field(Language2.state, false);
    if (!pub || !field)
      return;
    this.syncedTree = pub.id;
    if (syntaxTree(state).length >= pub.len)
      return;
    let partial = pub.len < state.doc.length;
    let cx = new ParseContext(pub.parser, state, TreeFragment2.addTree(pub.tree, [], partial), pub.tree, pub.len, { from: 0, to: pub.len }, [], null);
    this.dispatch({ effects: Language2.setState.of(new field.constructor(cx)) });
  };
  prepareRows() {
    let lines = this.lines;
    if (lines.identity)
      return;
    let lh = this.lineHeight, screen = Math.ceil(this.height / lh) + 1;
    for (let attempt = 0;attempt < 3; attempt++) {
      let topRow = this.rowAtHeight(this.top);
      let anchor = lines.lineAtRow(topRow);
      let offset = this.top - this.rowTop(anchor.rowStart);
      let a = lines.lineAtRow(topRow - screen).line, b = lines.lineAtRow(topRow + screen * 2).line;
      let m = lines.measure(a, b, anchor.line);
      if (!m.total)
        break;
      this.keepAnchor(anchor.line, offset);
    }
  }
  clampScrollTop() {
    let before = this.top, max = this.maxScrollTop;
    if (before <= max)
      return;
    this.top = max;
    this.scroller.shift(max - before);
    this.requestFrame();
  }
  keepAnchor(line, offset) {
    if (offset < 0)
      return;
    let before = this.top;
    let next = Math.max(0, Math.min(this.maxScrollTop, this.rowTop(this.lines.rowOf(line)) + offset));
    if (next != before) {
      this.top = next;
      this.scroller.shift(next - before);
    }
  }
  scheduleIdleMeasure() {
    if (this.idleTimer != null)
      return;
    let step = () => {
      this.idleTimer = null;
      if (this.destroyed || this.lines.identity)
        return;
      if (this.scroller.active) {
        this.idleTimer = setTimeout(step, 100);
        return;
      }
      let topRow = this.rowAtHeight(this.top);
      let anchor = this.lines.lineAtRow(topRow);
      let offset = this.top - this.rowTop(anchor.rowStart);
      let res = this.lines.measureIdle(anchor.line, anchor.line, performance.now() + 4);
      if (res.total) {
        this.keepAnchor(anchor.line, offset);
        this.requestFrame();
      }
      if (!res.done)
        this.idleTimer = setTimeout(step, 16);
    };
    this.idleTimer = setTimeout(step, 30);
  }
  visibleRows() {
    let firstRow = this.rowAtHeight(this.top), lastRow = this.rowAtHeight(this.top + this.height);
    return { firstRow, lastRow, first: this.lines.lineAtRow(firstRow).line, last: this.lines.lineAtRow(lastRow).line };
  }
  updateViewportRows() {
    let { firstRow, lastRow } = this.visibleRows(), vp = this.vp, total = this.lines.totalRows;
    let screen = lastRow - firstRow + 1;
    let lowOk = vp.first <= 0 || firstRow - vp.first >= screen * 1.5;
    let highOk = vp.last >= total - 1 || vp.last - lastRow >= screen * 1.5;
    if (vp.last >= 0 && lowOk && highOk && firstRow >= vp.first && lastRow <= vp.last)
      return false;
    vp.first = Math.max(0, firstRow - Math.ceil(screen * 2.5));
    vp.last = Math.min(total - 1, lastRow + Math.ceil(screen * 2.5));
    return true;
  }
  viewportTask = false;
  viewportChannel = null;
  scheduleViewportUpdate() {
    if (this.viewportTask)
      return;
    this.viewportTask = true;
    if (!this.viewportChannel) {
      this.viewportChannel = new MessageChannel;
      this.viewportChannel.port1.onmessage = () => {
        this.viewportTask = false;
        if (this.destroyed)
          return;
        if (this.plugins.isUpdating) {
          this.scheduleViewportUpdate();
          return;
        }
        this.applyUpdate([], 4 | 8);
      };
    }
    this.viewportChannel.port2.postMessage(null);
  }
  get gutterRight() {
    return this.gutterWidth - this.gutterPad;
  }
  ensureScene(start) {
    let { firstRow, lastRow, first, last } = this.visibleRows();
    let lines = this.lines, screen = lastRow - firstRow + 1;
    let dir = Math.sign(this.top - this.lastFrameTop);
    let wantFirst = lines.lineAtRow(firstRow - Math.ceil(screen * (dir > 0 ? 0.5 : dir < 0 ? 1.5 : 1))).line;
    let wantLast = lines.lineAtRow(lastRow + Math.ceil(screen * (dir < 0 ? 0.5 : dir > 0 ? 1.5 : 1))).line;
    let cw = this.cellWidth, room = this.width - this.contentLeft;
    let colFirst = Math.floor(this.left / cw), colLast = Math.ceil((this.left + room) / cw);
    let emitted = 0;
    for (let attempt = 0;attempt < 2; attempt++) {
      let generation = this.atlas.generation;
      let key = [
        this.atlas,
        generation,
        this.atlas.ligatures,
        this.atlas.ligatureVersion,
        this.theme,
        this.metrics,
        this.gutterWidth,
        this.lineNumbers,
        this.relativeNumbers,
        this.tabSize,
        lines.wrap,
        lines.bidiVersion,
        this.indentUnit,
        this.config.indentGuides,
        this.whitespace,
        this.rainbowState
      ];
      this.scene.ensure(this.state.doc, this.syntax, first, last, wantFirst, wantLast, colFirst, colLast, firstRow, lastRow, key, start + 4, this.lineNumbers && !this.relativeNumbers, dir >= 0);
      emitted += this.scene.emitted;
      if (this.atlas.generation == generation)
        break;
    }
    if (this.recordStats)
      this.coverage = this.scene.coverage(first, last);
    return emitted > 0;
  }
  get syntaxHighlighter() {
    return this.highlighters ?? this.theme.highlighter;
  }
  highlightStyleKey() {
    return this.highlighters ? [this.state.facet(EditorView7.styleModule), this.plugins.themeClasses] : [];
  }
  syncHighlighting() {
    let hl = stateHighlighters(this.state), same = sameHighlighters(hl, this.highlighters);
    this.highlighters = hl;
    let key = this.highlightStyleKey();
    if (same && sameKey(key, this.highlightKey))
      return;
    this.highlightKey = key;
    if (!same)
      this.syntax.setHighlighter(this.syntaxHighlighter);
    this.resetStyles();
    this.requestFrame();
  }
  styleForClass(id) {
    let style = this.classStyles[id];
    if (style == null) {
      let cls = this.syntax.classes[id];
      let tok = this.highlighters ? this.css.token(cls) ?? this.classReader.read(cls) : this.theme.tokenStyle(cls);
      if (!tok) {
        this.stylesPending = true;
        return this.defaultStyle;
      }
      let color = tok.color ?? this.theme.foreground;
      style = this.classStyles[id] = this.addStyle(color, tok.bold, tok.italic);
      this.classDeco[id] = { bg: tok.background, underline: tok.underline, strike: tok.strike, color };
    }
    return style;
  }
  styleFor(variant, color) {
    let key = color * 4 + variant;
    let found = this.variantStyles.get(key);
    if (found == null) {
      this.styles.push({ variant, color });
      this.variantStyles.set(key, found = this.styles.length - 1);
    }
    return found;
  }
  addStyle(color, bold = false, italic = false) {
    this.styles.push({ variant: fontVariant(bold, italic), color });
    return this.styles.length - 1;
  }
  decoForClass(id) {
    if (this.classStyles[id] == null)
      this.styleForClass(id);
    return this.classDeco[id] ?? null;
  }
  get guideConfig() {
    let g = this.config.indentGuides ?? true;
    return g === false ? null : { active: (g === true ? undefined : g.active) ?? true, hideOnBlankLines: g === true ? false : !!g.hideOnBlankLines };
  }
  get indentGuideColor() {
    return this.guideConfig ? this.theme.indentGuide : null;
  }
  rainbow = { key: [], value: null };
  get rainbowState() {
    let c = this.config.rainbowBrackets ?? false, guides = !!this.config.bracketPairGuides, key = [c, guides, this.theme];
    if (!key.every((v, i) => v === this.rainbow.key[i])) {
      let colors = c || guides ? c && c !== true && c.colors?.length ? c.colors : this.theme.dark ? darkRainbow : lightRainbow : null;
      this.rainbow = { key, value: colors ? new RainbowBrackets(colors.map((x) => parseColor(x))) : null };
    }
    return this.rainbow.value;
  }
  get rainbowColors() {
    return this.config.rainbowBrackets ? this.rainbowState?.colors ?? null : null;
  }
  pairCache = { key: [], value: [], inner: new Map, spans: new Map, indents: new Map };
  bracketPairs() {
    let r = this.rainbowState;
    if (!this.config.bracketPairGuides || !r)
      return NO_PAIRS;
    let doc = this.state.doc, pub = this.syntax.canonicalTree(doc), w = this.selWindow, lines = this.lines;
    let first = lines.lineAtRow(Math.max(0, w.first)).line;
    let last = lines.lineAtRow(Math.max(0, Math.min(w.last, lines.totalRows - 1))).line;
    let c = this.pairCache, k = c.key;
    if (k[0] !== doc || k[1] !== pub?.tree || k[2] !== pub?.len || k[3] !== first || k[4] !== last || k[5] !== r || k[6] !== this.tabSize || k[7] !== lines.version) {
      let tree = pub?.tree ?? null, len = pub?.len ?? 0;
      let value = bracketPairs(doc, first, last, this.tabSize, (n) => r.lineBrackets(doc, tree, len, n), (n) => r.depthAt(doc, tree, len, n));
      let inner = new Map;
      for (let p of value)
        inner.set(p.openLine * 1024 + p.col, Math.max(inner.get(p.openLine * 1024 + p.col) ?? -1, p.depth));
      this.pairCache = { key: [doc, pub?.tree, pub?.len, first, last, r, this.tabSize, lines.version], value, inner, spans: new Map, indents: new Map };
    }
    return this.pairCache.value;
  }
  lineBrackets(n) {
    let r = this.rainbowState;
    if (!r)
      return null;
    let pub = this.syntax.canonicalTree(this.state.doc);
    return r.lineBrackets(this.state.doc, pub?.tree ?? null, pub?.len ?? 0, n);
  }
  syntaxChanged(pos) {
    this.rainbowState?.invalidateFrom(this.state.doc.lineAt(Math.min(pos, this.state.doc.length)).number);
  }
  wsCache = { key: [], value: null };
  get whitespace() {
    let c = this.config.showWhitespace, key = [c, this.theme, this.plugins.specsVersion];
    if (key.every((v, i) => v === this.wsCache.key[i]))
      return this.wsCache.value;
    let spaces, trailing, breaks;
    if (c == null) {
      spaces = this.plugins.uses(nativeEquivalents.whitespace);
      trailing = this.plugins.uses(nativeEquivalents.trailingWhitespace);
      breaks = false;
    } else if (typeof c == "boolean") {
      spaces = trailing = breaks = c;
    } else {
      spaces = c.spaces ?? true;
      trailing = c.trailing ?? true;
      breaks = c.lineBreaks ?? false;
    }
    let value = spaces || trailing || breaks ? { color: this.theme.whitespace, trailing: trailing ? this.theme.trailingSpace : null, spaces, lineBreaks: breaks } : null;
    this.wsCache = { key, value };
    return value;
  }
  get indentUnit() {
    return Math.max(1, getIndentUnit(this.state) || this.tabSize);
  }
  guideStep(text) {
    return text.charCodeAt(0) == 9 ? this.tabSize : this.indentUnit;
  }
  guideOut = { indent: 0, step: 1 };
  guideInfo(n, text) {
    let out = this.guideOut;
    out.indent = this.guideIndent(n, text, out);
    return out;
  }
  indentCols(text) {
    let cols = 0, tab = this.tabSize;
    for (let i = 0;i < text.length; i++) {
      let c = text.charCodeAt(i);
      if (c == 32)
        cols++;
      else if (c == 9)
        cols += tab - cols % tab;
      else
        return cols;
    }
    return -1;
  }
  guideIndent(n, text, step) {
    let own = this.indentCols(text);
    if (step)
      step.step = this.guideStep(text);
    if (own >= 0)
      return own;
    if (this.guideConfig?.hideOnBlankLines)
      return 0;
    let doc = this.state.doc, prev = -1, next = -1, prevText = "", nextText = "";
    for (let k = n - 1;k >= Math.max(1, n - 100) && prev < 0; k--)
      prev = this.indentCols(prevText = doc.line(k).text);
    for (let k = n + 1;k <= Math.min(doc.lines, n + 100) && next < 0; k++)
      next = this.indentCols(nextText = doc.line(k).text);
    if (step)
      step.step = this.guideStep(prev >= 0 ? prevText : nextText);
    return prev < 0 ? Math.max(0, next) : next < 0 ? prev : Math.min(prev, next);
  }
  invalidateBlankNeighbors(changes) {
    if (!this.guideConfig)
      return;
    let doc = this.state.doc, ranges = [];
    changes.iterChangedRanges((_fA, _tA, fromB, toB) => {
      let a = doc.lineAt(fromB).number, b = doc.lineAt(toB).number;
      while (a > 1 && b - a < 200 && this.indentCols(doc.line(a - 1).text) < 0)
        a--;
      while (b < doc.lines && b - a < 400 && this.indentCols(doc.line(b + 1).text) < 0)
        b++;
      ranges.push(doc.line(a).from, doc.line(b).to);
    });
    this.scene.invalidate(ranges);
  }
  activeGuide() {
    let doc = this.state.doc, unitOut = { step: 1 };
    let n = doc.lineAt(this.state.selection.main.head).number;
    if (this.lines.baseLevel(doc.line(n).text))
      return null;
    let indent = this.guideIndent(n, doc.line(n).text, unitOut), unit = unitOut.step;
    let next = n < doc.lines ? this.guideIndent(n + 1, doc.line(n + 1).text) : -1;
    let col, first;
    if (next > indent) {
      col = Math.floor(indent / unit) * unit;
      first = n + 1;
    } else if (indent > 0) {
      col = Math.floor((indent - 1) / unit) * unit;
      first = n;
    } else
      return null;
    let inBlock = (k) => {
      let ind = this.indentCols(doc.line(k).text);
      return ind < 0 || ind > col;
    };
    while (first > 1 && n - first < 2000 && inBlock(first - 1))
      first--;
    let last = Math.max(n, first);
    while (last < doc.lines && last - n < 2000 && inBlock(last + 1))
      last++;
    while (last > first && this.indentCols(doc.line(last).text) < 0)
      last--;
    return { col, first, last };
  }
  waveGlyph() {
    let dpr = this.dpr, w = this.metrics.cellWidthDev, h = Math.max(3, Math.round(3 * dpr));
    return this.atlas.shape(`wave-${w}-${h}`, w, h, (cx) => {
      cx.lineWidth = Math.max(1, dpr * 0.9);
      cx.beginPath();
      for (let x = 0;x <= w; x++) {
        let y = h / 2 + Math.sin(x / w * Math.PI * 2) * (h / 2 - cx.lineWidth / 2);
        if (x)
          cx.lineTo(x, y);
        else
          cx.moveTo(x, y);
      }
      cx.stroke();
    });
  }
  imageKeys = new WeakMap;
  nextImageKey = 0;
  widgetImage(label, w, h) {
    let key = label.key;
    if (key == null) {
      key = this.imageKeys.get(label);
      if (key == null)
        this.imageKeys.set(label, key = "auto" + this.nextImageKey++);
    }
    let dw = Math.max(1, Math.round(w * this.dpr)), dh = Math.max(1, Math.round(h * this.dpr));
    return this.atlas.shape(`img-${key}-${dw}x${dh}`, dw, dh, (cx) => label.draw(cx, dw, dh), true);
  }
  pointGlyph() {
    let dpr = this.dpr, w = Math.max(3, Math.round(6 * dpr)), h = Math.max(2, Math.round(4 * dpr));
    return this.atlas.shape(`point-${w}x${h}`, w, h, (cx) => {
      cx.beginPath();
      cx.moveTo(0, h);
      cx.lineTo(w / 2, 0);
      cx.lineTo(w, h);
      cx.closePath();
      cx.fill();
    });
  }
  roundedBox(w, h, outline) {
    let dpr = this.dpr, dw = Math.max(2, Math.round(w * dpr)), dh = Math.max(2, Math.round(h * dpr)), r = Math.min(dw, dh) * 0.2;
    return this.atlas.shape(`rbox-${outline ? "o" : "f"}-${dw}x${dh}`, dw, dh, (cx) => {
      cx.beginPath();
      if (outline) {
        let lw = Math.max(1, Math.round(dpr));
        cx.lineWidth = lw;
        roundRectPath(cx, lw / 2, lw / 2, dw - lw, dh - lw, r);
        cx.stroke();
      } else {
        roundRectPath(cx, 0, 0, dw, dh, r);
        cx.fill();
      }
    });
  }
  get fontSizePx() {
    return this.font.size;
  }
  widgetSpec(widget) {
    return this.decos.widgetSpec(widget, this);
  }
  emitNumber(buf, n, right, y, style) {
    let cw = this.cellWidth;
    let str = String(n);
    for (let i = 0;i < str.length; i++) {
      let st = this.styles[style];
      let g = this.atlas.asciiGlyph(st.variant, str.charCodeAt(i));
      pushGlyph(buf, right - (str.length - i) * cw + g.ox, y + g.oy, g, st.color);
    }
  }
  dynKey = [];
  markerKey() {
    let out = [this.state.facet(gutterLineClass), this.state.facet(lineNumberMarkers), this.gutterClassVersion];
    for (let g of this.gutterColumns)
      out.push(...this.gutters.markerSets(g, this));
    return out;
  }
  gutterTints = [];
  gutterClassColors = new Map;
  gutterClassPending = new Set;
  gutterClassTimer = null;
  gutterClassVersion = 0;
  gutterClassStyles = [];
  tintGutter(x, w, line, cls, gutterClass = "") {
    if (cls && cls != "cm-activeLineGutter")
      this.gutterTints.push({ x, w, line, key: gutterClass + "\x00" + cls });
  }
  gutterClassColor(key) {
    let found = this.gutterClassColors.get(key);
    if (found !== undefined)
      return found;
    let themed;
    for (let c of key.slice(key.indexOf("\x00") + 1).split(" "))
      themed = this.theme.classStyle(c)?.background ?? themed;
    if (themed) {
      let color = parseColor(themed);
      this.gutterClassColors.set(key, color);
      return color;
    }
    let split = key.indexOf("\x00"), css = this.css.gutterElement(key.slice(0, split), key.slice(split + 1));
    if (css !== undefined) {
      this.gutterClassColors.set(key, css);
      return css;
    }
    this.gutterClassPending.add(key);
    this.gutterClassTimer ??= setTimeout(() => this.readGutterClasses(), 0);
    return;
  }
  readGutterClasses() {
    this.gutterClassTimer = null;
    if (this.destroyed || !this.gutterClassPending.size)
      return;
    let wrap = document.createElement("div");
    wrap.className = "cm-gutters";
    wrap.style.cssText = "position: absolute; left: 0; top: 0; visibility: hidden; pointer-events: none";
    let probes = [];
    for (let key of this.gutterClassPending) {
      let gutter2 = document.createElement("div"), split = key.indexOf("\x00");
      gutter2.className = ("cm-gutter " + key.slice(0, split)).trim();
      let el = gutter2.appendChild(document.createElement("div"));
      el.className = "cm-gutterElement " + key.slice(split + 1);
      wrap.appendChild(gutter2);
      probes.push([key, el]);
    }
    this.dom.appendChild(wrap);
    for (let [key, el] of probes) {
      let color = parseColor(getComputedStyle(el).backgroundColor);
      this.gutterClassColors.set(key, color >>> 24 ? color : null);
    }
    wrap.remove();
    this.gutterClassPending.clear();
    this.gutterClassVersion++;
    this.requestFrame();
  }
  buildGutterClasses(rowY) {
    let state = this.state, doc = state.doc, lines = this.lines, { first, last } = this.selWindow;
    let styles = [this.plugins.themeClasses, this.theme, state.facet(EditorView7.styleModule)];
    if (styles.some((v, i) => v !== this.gutterClassStyles[i])) {
      this.gutterClassStyles = styles;
      this.gutterClassColors.clear();
    }
    let from = doc.line(lines.lineAtRow(first).line).from, to = lines.vline(lines.lineAtRow(last).line).to;
    let gw = this.gutterWidth - 1;
    for (let set of state.facet(gutterLineClass))
      set.between(from, to, (pos, _to, m) => this.tintGutter(0, gw, doc.lineAt(pos).number, m.elementClass));
    if (this.lineNumbers) {
      let x = this.gutterLeft, w = this.gutterRight - this.gutterLeft;
      for (let set of state.facet(lineNumberMarkers))
        set.between(from, to, (pos, _to, m) => this.tintGutter(x, w, doc.lineAt(pos).number, m.elementClass, "cm-lineNumbers"));
    }
    let gutter2 = this.gutterRects, lh = this.lineHeight;
    for (let { x, w, line, key } of this.gutterTints) {
      if (lines.hidden(line) || lines.covered(line))
        continue;
      let color = this.gutterClassColor(key);
      if (color == null)
        continue;
      let vl = lines.vline(line), row = lines.rowOf(vl.first);
      if (row + vl.rows > first && row <= last)
        pushRect(gutter2, x, rowY(row), w, vl.rows * lh, color);
    }
    this.gutterTints.length = 0;
  }
  buildDynamic() {
    let t2 = this.theme;
    let { firstRow, lastRow } = this.visibleRows();
    let w = this.selWindow;
    if (firstRow < w.first || lastRow > w.last) {
      let screen = lastRow - firstRow + 1;
      w.first = Math.max(0, firstRow - screen);
      w.last = lastRow + screen;
    }
    let key = [
      this.state.selection,
      this.state.doc,
      this.scene.origin,
      w.first,
      w.last,
      this.theme,
      this.metrics,
      this.width,
      this.atlas.generation,
      this.composition,
      this.touchSelection.version,
      this.lines.version,
      foldedRanges(this.state),
      this.focused,
      this.gutterHover,
      syntaxTree(this.state),
      this.config.placeholder,
      this.config.highlightActiveLine,
      this.config.cursorWidth,
      this.config.cursorStyle,
      this.config.bracketPairGuides,
      this.bracketPairs(),
      ...this.vimKey(),
      this.relativeNumbers,
      this.dropPos,
      this.maxCols,
      ...this.markerKey()
    ];
    if (key.some((v, i) => v !== this.dynKey[i])) {
      this.dynKey = key;
      this.buildSelectionLayers();
    }
    let th = this.thumbs, ch = this.scrollHeightPx, maxLeft = this.maxScrollLeft;
    let room = this.width - this.contentLeft;
    let vSize = ch > this.height ? Math.max(24, this.height * this.height / ch) : 0;
    let hSize = maxLeft > 0 ? Math.max(24, room * room / (room + maxLeft)) : 0;
    let thumbKey = [this.width, this.height, this.contentLeft, t2];
    if (vSize != th.vSize || hSize != th.hSize || thumbKey.some((v, i) => v !== th.key?.[i])) {
      th.vSize = vSize;
      th.hSize = hSize;
      th.key = thumbKey;
      this.vThumb.reset();
      this.hThumb.reset();
      if (vSize)
        pushRect(this.vThumb, this.width - SCROLLBAR - 2, 0, SCROLLBAR, vSize, t2.scrollbar);
      if (hSize)
        pushRect(this.hThumb, this.contentLeft, this.height - SCROLLBAR - 2, hSize, SCROLLBAR, t2.scrollbar);
    }
    th.vY = vSize && this.maxScrollTop ? this.top / this.maxScrollTop * (this.height - vSize) : 0;
    th.hX = hSize ? this.left / maxLeft * (room - hSize) : 0;
  }
  rangeRows(from, to, first, last, extend, f) {
    let lines = this.lines, doc = this.state.doc;
    let startLine = lines.vlineStart(doc.lineAt(from).number);
    let firstVisible = lines.lineAtRow(first).line;
    let n = Math.max(startLine, firstVisible), endLine = doc.lineAt(to).number;
    while (n <= endLine && n <= doc.lines) {
      let vl = lines.vline(n), base = lines.rowOf(vl.first);
      if (base > last)
        break;
      let endsHere = to <= vl.to;
      if (vl.cover) {
        if (from < vl.to && to > vl.from) {
          let right = (this.left + this.width - this.contentLeft) / this.cellWidth;
          for (let r = Math.max(0, first - base);r < vl.rows && base + r <= last; r++)
            f(base + r, 0, right);
        }
        n = vl.last + 1;
        continue;
      }
      if (vl.bidi) {
        let ca = from > vl.from ? lines.colAt(vl, from - vl.from, 1) : 0;
        let cb = endsHere ? lines.colAt(vl, to - vl.from, -1) : vl.width;
        lines.colSpans(vl, ca, cb, (r, x, w) => {
          if (base + r >= first && base + r <= last)
            f(base + r, x, x + w);
        });
        let lastRow = base + vl.rows - 1;
        if (!endsHere && extend && lastRow >= first && lastRow <= last) {
          let right = lines.rowRight(vl, vl.rows - 1);
          f(lastRow, right, right + 1);
        }
        n = vl.last + 1;
        continue;
      }
      if (vl.inner && extend)
        for (let b2 of vl.inner) {
          if (from < b2.point.to && to > b2.point.from) {
            let right = (this.left + this.width - this.contentLeft) / this.cellWidth;
            for (let r = b2.row;r < b2.row + b2.rows; r++)
              if (base + r >= first && base + r <= last)
                f(base + r, 0, right);
          }
        }
      let a = from > vl.from ? lines.coordsIn(vl, from - vl.from, 1) : { row: 0, x: 0 };
      let rowEnd = (r) => lines.rowEndCol(vl, r) - lines.rowStartCol(vl, r) + lines.rowX(vl, r);
      let b = endsHere ? lines.coordsIn(vl, to - vl.from, -1) : { row: vl.rows - 1, x: rowEnd(vl.rows - 1) + (extend ? 1 : 0) };
      for (let r = a.row;r <= b.row; r++) {
        if (base + r < first || base + r > last || vl.inner && lines.innerAt(vl, r))
          continue;
        let x1 = r == a.row ? a.x : extend ? 0 : lines.rowX(vl, r);
        let x2 = r == b.row ? b.x : rowEnd(r);
        if (x2 > x1 || r != b.row)
          f(base + r, x1, Math.max(x1, x2));
      }
      n = vl.last + 1;
    }
  }
  buildSelectionLayers() {
    let t2 = this.theme, origin = this.scene.origin;
    let under = this.underRects, over = this.overRects, gutter2 = this.gutterRects;
    under.reset();
    over.reset();
    gutter2.reset();
    this.dynGlyphs.reset();
    this.placeholderGlyphs.reset();
    let doc = this.state.doc, sel = this.state.selection, lines = this.lines;
    let lh = this.lineHeight, cw = this.cellWidth, gw = this.gutterWidth;
    let { first, last } = this.selWindow;
    let rowY = (row) => (row - origin) * lh;
    let active = new Map;
    for (let range of sel.ranges) {
      if (!range.empty)
        continue;
      let vl = lines.vline(doc.lineAt(range.head).number);
      if (!vl.cover && !active.has(vl.first))
        active.set(vl.first, { row: lines.rowOf(vl.first), rows: vl.rows });
    }
    let highlightActive = this.config.highlightActiveLine ?? true;
    let frame = t2.activeLineBorder >>> 24 ? t2.activeLineBorder : 0, bw = t2.activeLineBorderWidth;
    let frameLeft = this.gutterWidth - this.contentLeft, frameRight = this.maxScrollLeft + this.width - this.contentLeft;
    if (highlightActive)
      for (let { row, rows } of active.values()) {
        if (row + rows <= first || row > last)
          continue;
        let y = rowY(row), h = rows * lh;
        pushRect(under, -FAR2, y, 2 * FAR2, h, t2.activeLine);
        if (frame) {
          let w = frameRight - frameLeft;
          pushRect(under, frameLeft, y, w, bw, frame);
          pushRect(under, frameLeft, y + h - bw, w, bw, frame);
          pushRect(under, frameLeft, y + bw, bw, h - 2 * bw, frame);
          pushRect(under, frameRight - bw, y + bw, bw, h - 2 * bw, frame);
        }
      }
    for (let range of sel.ranges) {
      if (range.empty)
        continue;
      this.rangeRows(range.from, range.to, first, last, true, (row, x1, x2) => pushRect(under, x1 * cw, rowY(row), (x2 - x1) * cw, lh, t2.selection));
    }
    this.cursorRects.reset();
    this.cursorGlyphs.reset();
    let touchSelection = this.touchSelection.mode == "selection";
    let vim = this.vimCursor(), shape = vim?.shape ?? this.config.cursorStyle ?? "line";
    let mainAt = null;
    for (let range of sel.ranges) {
      if (touchSelection && !range.empty)
        continue;
      let { head, assoc } = range, main = range == sel.main;
      if (vim) {
        if (vim.visualBlock && !main)
          continue;
        if (range.anchor < head && shape != "line" && doc.sliceString(head - 1, head) != `
`) {
          head--;
          assoc = 1;
        }
      }
      let { row, x } = this.posCoords(head, assoc);
      if (row < first || row > last)
        continue;
      if (main)
        mainAt = { x: x * cw, y: this.rowTop(row) };
      this.pushCursor(shape, head, row, x, rowY(row));
    }
    this.noteCaret(mainAt, sel.ranges.length == 1);
    let base = this.cursorBase;
    base.rects = this.cursorRects.u32.slice(0, this.cursorRects.count * RECT_STRIDE);
    base.glyphs = this.cursorGlyphs.u32.slice(0, this.cursorGlyphs.count * GLYPH_STRIDE);
    base.level = 1;
    if (this.dropPos != null) {
      let { row, x } = this.posCoords(this.dropPos);
      let cwidth = Math.max(1, Math.min(10, this.config.cursorWidth ?? 2));
      if (row >= first && row <= last)
        pushRect(over, x * cw - cwidth / 2, rowY(row), cwidth, lh, t2.cursor);
    }
    for (let c of this.composition ?? []) {
      let thick = c.thick ? 2 : 1;
      this.rangeRows(c.from, c.to, first, last, false, (row, x1, x2) => pushRect(over, x1 * cw, rowY(row) + lh - thick - 1, Math.max(1, (x2 - x1) * cw), thick, t2.foreground));
    }
    this.buildHandles(rowY);
    let guide = this.guideConfig?.active ? this.activeGuide() : null;
    if (guide) {
      let r0 = Math.max(first, lines.rowOf(guide.first));
      let lastVl = lines.vline(guide.last), r1 = Math.min(last + 1, lines.rowOf(lastVl.first) + lastVl.rows);
      let x = guide.col * cw, spanFrom = -1, spanTo = -1;
      let flushSpan = () => {
        if (spanTo > spanFrom)
          pushRect(over, x, rowY(spanFrom), 1, (spanTo - spanFrom) * lh, t2.activeIndentGuide);
      };
      for (let r = r0;r < r1; ) {
        let { line, rowStart } = lines.lineAtRow(r), vl = lines.vline(line);
        let add = (a, b) => {
          a = Math.max(r0, rowStart + a);
          b = Math.min(r1, rowStart + b);
          if (b <= a)
            return;
          if (a != spanTo) {
            flushSpan();
            spanFrom = a;
          }
          spanTo = b;
        };
        lines.guideRows(vl, guide.col, add);
        add(vl.rows, vl.rows + vl.blockRows);
        r = Math.max(r + 1, rowStart + vl.rows + vl.blockRows);
      }
      flushSpan();
    }
    this.buildPairGuides(rowY);
    if (gw) {
      pushRect(gutter2, 0, -FAR2, gw, 2 * FAR2, t2.gutterBackground);
      pushRect(gutter2, gw - 1, -FAR2, 1, 2 * FAR2, t2.gutterBorder);
      this.buildGutterMarkers(rowY);
    }
    if (this.lineNumbers) {
      if (this.relativeNumbers) {
        let cur = doc.lineAt(sel.main.head).number;
        for (let n = lines.lineAtRow(first).line, end = lines.lineAtRow(last).line;n <= end; ) {
          let vl = lines.vline(n);
          let g = this.gutterRow(n);
          if (!active.has(n) && !vl.cover)
            this.emitNumber(this.dynGlyphs, Math.abs(g.line - cur), this.gutterRight, rowY(g.row), this.gutterStyle);
          n = vl.last + 1;
        }
      }
      for (let n of active.keys()) {
        let { row, line } = this.gutterRow(n);
        if (row < first || row > last)
          continue;
        pushRect(gutter2, 0, rowY(row), gw, lh, t2.gutterBackground);
        if (highlightActive)
          pushRect(gutter2, 0, rowY(row), gw, lh, t2.activeLineGutter);
        this.emitNumber(this.dynGlyphs, line, this.gutterRight, rowY(row), highlightActive ? this.gutterActiveStyle : this.gutterStyle);
      }
      this.buildFoldMarkers(active, rowY);
    }
    if (gw)
      this.buildGutterClasses(rowY);
    this.buildPlaceholder(rowY);
  }
  buildGutterMarkers(rowY) {
    if (!this.gutterColumns.length)
      return;
    let doc = this.state.doc, lines = this.lines, { first, last } = this.selWindow;
    let w = this.gutterColumnWidth, lh = this.lineHeight, dpr = this.dpr;
    let from = doc.line(lines.lineAtRow(first).line).from, to = lines.vline(lines.lineAtRow(last).line).to;
    let s = Math.max(5, Math.round(Math.min(w, lh) * 0.5 * dpr));
    let overlay = this.overlayMarkers;
    let draw = (marker, col, n) => {
      if (lines.hidden(n) || lines.covered(n))
        return;
      let box = overlay ? this.overlayBox(n) : { x: col * w, w };
      let look = this.gutters.look(marker, this), x0 = box.x, y = rowY(this.gutterRow(n).row);
      if (look.shape) {
        let shape = look.shape;
        let g = this.atlas.shape(`gm-${shape}-${s}`, shape == "bar" ? Math.max(2, Math.round(dpr * 3)) : s, shape == "bar" ? Math.round(lh * dpr) : s, (cx) => {
          cx.beginPath();
          if (shape == "dot")
            cx.arc(s / 2, s / 2, s / 2, 0, Math.PI * 2);
          else if (shape == "triangle") {
            cx.moveTo(s / 2, 0);
            cx.lineTo(s, s);
            cx.lineTo(0, s);
          } else
            cx.rect(0, 0, cx.canvas.width, cx.canvas.height);
          cx.fill();
        });
        let gw = g.w / dpr, gh = g.h / dpr;
        pushGlyph(this.dynGlyphs, shape == "bar" ? x0 + 1 : Math.max(0, x0 + (box.w - gw) / 2), y + (lh - gh) / 2, g, look.color ?? this.theme.gutterForeground);
      } else if (look.text) {
        let st = this.styles[this.gutterStyle], cw = this.cellWidth, text = look.text;
        let x = Math.max(0, x0 + (box.w - Math.min(text.length, 2) * cw) / 2);
        for (let i = 0;i < text.length && i < 2; i++) {
          let g = text.charCodeAt(i) < 128 ? this.atlas.asciiGlyph(st.variant, text.charCodeAt(i)) : this.atlas.glyph(st.variant, text[i]);
          if (g.w)
            pushGlyph(this.dynGlyphs, x + i * cw + g.ox, y + g.oy, g, look.textColor ?? look.color ?? st.color);
        }
      }
    };
    for (let col = 0;col < (overlay ? 1 : this.markerColumnCount); col++) {
      let taken = new Set;
      let put = (marker, n) => {
        if (taken.has(n))
          return;
        taken.add(n);
        draw(marker, col, n);
      };
      for (let config of this.columnConfigs(col)) {
        let mark = (marker, n) => {
          if (marker.elementClass)
            this.tintGutter(overlay ? 0 : col * w, overlay ? this.gutterWidth - 1 : w, n, marker.elementClass, config.class);
          put(marker, n);
        };
        for (let set of this.gutters.markerSets(config, this))
          set.between(from, to, (pos, _to, marker) => {
            mark(marker, doc.lineAt(pos).number);
          });
        if (this.gutters.hasLineMarker(config)) {
          for (let n = lines.lineAtRow(first).line, end = lines.lineAtRow(last).line;n <= end; ) {
            let vl = lines.vline(n), m = config.lineMarker(this, this.lineBlockAt(vl.from), []);
            if (m)
              mark(m, n);
            n = vl.last + 1;
          }
        }
      }
    }
  }
  buildPairGuides(rowY) {
    let buf = this.pairRects;
    buf.reset();
    let mode = this.config.bracketPairGuides, pairs = this.bracketPairs();
    if (!mode || !pairs.length)
      return;
    let colors = this.rainbowState.colors, cw = this.cellWidth, lh = this.lineHeight;
    let head = this.state.selection.main.head, active = null;
    for (let p of pairs)
      if ((p.open < 0 || p.open < head) && (p.close < 0 || head <= p.close) && (!active || p.open > active.open))
        active = p;
    let inner = this.pairCache.inner;
    for (let p of pairs) {
      let isActive = p == active;
      if (mode == "active" && !isActive)
        continue;
      if (!isActive && inner.get(p.openLine * 1024 + p.col) > p.depth)
        continue;
      let c = colors[p.depth % colors.length];
      if (!isActive)
        c = c & 16777215 | Math.round((c >>> 24) * 0.45) << 24;
      let spans = this.pairSpans(p), x = p.col * cw;
      for (let i = 0;i < spans.length; i += 2)
        pushRect(buf, x, rowY(spans[i]), 1, (spans[i + 1] - spans[i]) * lh, c);
    }
  }
  pairSpans(p) {
    let cached = this.pairCache.spans.get(p);
    if (cached)
      return cached;
    let lines = this.lines, doc = this.state.doc, { first, last } = this.selWindow, spans = [];
    let r0 = Math.max(first, p.open >= 0 ? this.posCoords(p.open, 1).row + 1 : first);
    let r1 = Math.min(last + 1, p.close >= 0 ? this.posCoords(p.close, 1).row : last + 1);
    let indents = this.pairCache.indents;
    for (let r = r0;r < r1; ) {
      let { line, rowStart } = lines.lineAtRow(r), vl = lines.vline(line);
      let next = Math.max(r + 1, rowStart + vl.rows + vl.blockRows);
      let ind = indents.get(vl.first);
      if (ind == null)
        indents.set(vl.first, ind = indentWidth(doc.line(vl.first).text, this.tabSize));
      if (!vl.cover && (ind < 0 || ind > p.col)) {
        let a = Math.max(r0, r), b = Math.min(r1, next);
        if (spans.length && spans[spans.length - 1] == a)
          spans[spans.length - 1] = b;
        else if (b > a)
          spans.push(a, b);
      }
      r = next;
    }
    this.pairCache.spans.set(p, spans);
    return spans;
  }
  pushCursor(shape, head, row, x, y) {
    let t2 = this.theme, cw = this.cellWidth, lh = this.lineHeight, px = x * cw;
    if (shape == "line" || shape == "line-thin") {
      let w2 = shape == "line-thin" ? 1 : Math.max(1, Math.min(10, this.config.cursorWidth ?? 2));
      pushRect(this.cursorRects, px - w2 / 2, y, w2, lh, t2.cursor);
      return;
    }
    let line = this.state.doc.lineAt(head), left = px, w = cw, ch = "";
    if (head < line.to) {
      let next = line.from + findClusterBreak3(line.text, head - line.from);
      let end = this.posCoords(next, -1);
      if (end.row == row && end.x != x) {
        left = Math.min(end.x, x) * cw;
        w = Math.abs(end.x - x) * cw;
      }
      ch = line.text.slice(head - line.from, next - line.from);
    }
    if (shape == "block") {
      pushRect(this.cursorRects, left, y, w, lh, t2.cursor);
      if (ch && ch.trim() && ch.charCodeAt(0) >= 32 && !rtlChars.test(ch)) {
        let g = this.atlas.glyph(0, ch);
        if (g.w)
          pushGlyph(this.cursorGlyphs, left + g.ox, y + g.oy, g, this.solidBackground);
      }
    } else if (shape == "block-outline") {
      pushRect(this.cursorRects, left, y, w, 1, t2.cursor);
      pushRect(this.cursorRects, left, y + lh - 1, w, 1, t2.cursor);
      pushRect(this.cursorRects, left, y + 1, 1, lh - 2, t2.cursor);
      pushRect(this.cursorRects, left + w - 1, y + 1, 1, lh - 2, t2.cursor);
    } else {
      let h = shape == "underline-thin" ? 1 : 2;
      pushRect(this.cursorRects, left, y + lh - h, w, h, t2.cursor);
    }
  }
  vimKey() {
    let cm = this.cm, vim = cm?.state?.vim;
    return vim ? [vim.insertMode, vim.visualMode, vim.visualBlock, cm.state.overwrite] : [];
  }
  vimCursor() {
    let cm = this.cm, vim = cm?.state?.vim;
    if (!vim)
      return null;
    let shape = cm.state.overwrite ? "underline" : vim.insertMode ? "line" : "block";
    return { shape, visualBlock: !!vim.visualBlock };
  }
  noteCaret(at, single) {
    let mode = this.config.cursorSmoothCaretAnimation ?? "off", prev = this.caretAt;
    let edited = this.caretEdited;
    this.caretEdited = false;
    this.caretAt = at;
    if (!at || !prev || prev.x == at.x && prev.y == at.y)
      return;
    if (mode == "off" || !single || mode == "explicit" && edited || !this.focused || Math.abs(prev.y - at.y) > this.visibleHeight) {
      this.caretAnim = null;
      this.caretOffset.x = this.caretOffset.y = 0;
      return;
    }
    this.caretAnim = { dx: prev.x + this.caretOffset.x - at.x, dy: prev.y + this.caretOffset.y - at.y, start: performance.now() };
    this.requestFrame();
  }
  stepCaret(now) {
    let a = this.caretAnim, o = this.caretOffset;
    if (!a)
      return false;
    let t2 = (now - a.start) / CARET_MS;
    if (t2 >= 1) {
      this.caretAnim = null;
      o.x = o.y = 0;
      return false;
    }
    let k = 1 - easeOut(Math.max(0, t2));
    o.x = a.dx * k;
    o.y = a.dy * k;
    return true;
  }
  stepBlink(now) {
    let mode = this.config.cursorBlinking ?? "blink", rate = this.config.cursorBlinkRate ?? 1200;
    let level = 1;
    if (mode != "blink" && mode != "solid" && rate > 0 && this.focused) {
      let b = blinkLevel(mode, (now - this.blinkStart) % rate / rate);
      level = b.level;
      if (this.blinkTimer != null)
        clearTimeout(this.blinkTimer);
      this.blinkTimer = null;
      if (b.wait > 0)
        this.blinkTimer = setTimeout(() => {
          this.blinkTimer = null;
          this.requestFrame();
        }, b.wait * rate);
      else
        this.requestFrame();
    }
    let base = this.cursorBase;
    if (level == base.level)
      return;
    base.level = level;
    let expand2 = mode == "expand";
    let rects = this.cursorRects, f = rects.f32, u = rects.u32;
    for (let i = 0;i < rects.count; i++) {
      let at = i * RECT_STRIDE, c = base.rects[at + 4];
      if (expand2) {
        let y = new Float32Array(base.rects.buffer, at * 4, 4);
        f[at + 1] = y[1] + y[3] * (1 - level) / 2;
        f[at + 3] = y[3] * level;
      } else {
        u[at + 4] = c & 16777215 | Math.round((c >>> 24) * level) << 24;
      }
    }
    rects.touch(0);
    let glyphs = this.cursorGlyphs;
    for (let i = 0;i < glyphs.count; i++) {
      let at = i * GLYPH_STRIDE + 4, c = base.glyphs[at];
      glyphs.u32[at] = c & 16777215 | Math.round((c >>> 24) * (expand2 ? level > 0.5 ? 1 : 0 : level)) << 24;
    }
    glyphs.touch(0);
  }
  buildPlaceholder(rowY) {
    let text = this.config.placeholder;
    if (!text || this.state.doc.length)
      return;
    let st = this.styles[this.gutterStyle], cw = this.cellWidth, clusters = this.layouts.get(text);
    if (!clusters) {
      for (let i = 0;i < text.length; i++) {
        let g = this.atlas.asciiGlyph(st.variant, text.charCodeAt(i));
        if (g.w)
          pushGlyph(this.placeholderGlyphs, i * cw + g.ox, rowY(0) + g.oy, g, st.color);
      }
    } else {
      for (let c of clusters) {
        if (c.kind == 1 /* Tab */)
          continue;
        let g = c.kind == 3 /* Shaped */ ? this.atlas.shapedGlyph(st.variant, c.text, c.cells) : this.atlas.glyph(st.variant, c.text);
        if (g.w)
          pushGlyph(this.placeholderGlyphs, c.col * cw + g.ox, rowY(0) + g.oy, g, st.color);
      }
    }
  }
  buildFoldMarkers(_active, rowY) {
    let mode = this.config.foldMarkers ?? "fade";
    if (mode == "none")
      return;
    let state = this.state, doc = state.doc, lines = this.lines, { first, last } = this.selWindow;
    let dpr = this.dpr, lh = this.lineHeight;
    let pad = this.gutterPad;
    let lw = Math.max(1, Math.round(1.3 * dpr));
    let s = Math.round(Math.min(pad - 2, this.cellWidth * 0.85, lh * 0.5) * dpr) + 2 * lw;
    let mx = this.gutterRight + (pad - s / dpr) / 2;
    let markX = (_n) => mx;
    let color = this.theme.gutterForeground;
    let marker = (open2) => this.atlas.shape(`fold-chevron-${open2 ? "open" : "closed"}-${s}`, s, s, (cx) => {
      let arm = (s - 2 * lw) / 2, at = (s - arm) / 2;
      cx.lineWidth = lw;
      cx.lineCap = cx.lineJoin = "round";
      cx.strokeStyle = cx.fillStyle;
      cx.beginPath();
      if (open2) {
        cx.moveTo(lw, at);
        cx.lineTo(s / 2, at + arm);
        cx.lineTo(s - lw, at);
      } else {
        cx.moveTo(at, lw);
        cx.lineTo(at + arm, s / 2);
        cx.lineTo(at, s - lw);
      }
      cx.stroke();
    });
    let now = performance.now(), fading = false;
    this.hoverFade.set(this.gutterHover ? 1 : 0, now);
    let hoverAlpha = mode == "always" ? 1 : this.hoverFade.value(now);
    if (!this.hoverFade.settled(now))
      fading = true;
    let cur = mode == "fade" ? this.cursorFoldLine() : 0;
    for (let [n, f] of this.markerFades) {
      if (n != cur)
        f.set(0, now);
      if (f.to == 0 && f.settled(now))
        this.markerFades.delete(n);
    }
    if (cur && !this.markerFades.has(cur))
      this.markerFades.set(cur, new Fade);
    this.markerFades.get(cur)?.set(1, now);
    let cursorAlpha = (n) => {
      let f = this.markerFades.get(n);
      if (!f)
        return 0;
      if (!f.settled(now))
        fading = true;
      return f.value(now);
    };
    let folded = foldedRanges(state);
    let seen = new Set;
    if (folded.size) {
      let from = doc.line(lines.lineAtRow(first).line).from, to = lines.vline(lines.lineAtRow(last).line).to;
      folded.between(from, to, (a) => {
        let n = lines.vlineStart(doc.lineAt(a).number);
        if (seen.has(n) || lines.covered(n))
          return;
        seen.add(n);
        pushGlyph(this.dynGlyphs, markX(n), rowY(this.gutterRow(n).row) + (lh - s / dpr) / 2, marker(false), color);
      });
    }
    let open = (n, alpha) => {
      if (seen.has(n) || lines.covered(n) || alpha <= 0)
        return;
      seen.add(n);
      let row = this.gutterRow(n).row, tint = fadeColor(color, alpha);
      if (row >= first && row <= last && tint >>> 24)
        pushGlyph(this.dynGlyphs, markX(n), rowY(row) + (lh - s / dpr) / 2, marker(true), tint);
    };
    if (hoverAlpha > 0) {
      for (let n = lines.lineAtRow(first).line, end = lines.lineAtRow(last).line;n <= end; ) {
        let vl = lines.vline(n), line = doc.line(vl.first);
        if (!seen.has(n) && foldable(state, line.from, line.to))
          open(n, Math.max(hoverAlpha, cursorAlpha(n)));
        n = vl.last + 1;
      }
    }
    for (let n of this.markerFades.keys())
      if (n <= doc.lines)
        open(n, cursorAlpha(n));
    this.foldFading = fading;
  }
  cursorFoldLine() {
    let state = this.state, key = [state.selection.main.head, state.doc, syntaxTree(state), this.lines.version];
    if (key.every((v, i) => v === this.cursorFold.key[i]))
      return this.cursorFold.line;
    let doc = state.doc, lines = this.lines, head = state.selection.main.head, found = 0;
    let cur = lines.vlineStart(doc.lineAt(head).number);
    for (let n = cur, min = Math.max(1, cur - 300);n >= min; n = lines.vlineStart(n - 1)) {
      let line = doc.line(n), range = foldable(state, line.from, line.to);
      if (range && range.to >= head) {
        found = n;
        break;
      }
      if (n == 1)
        break;
    }
    this.cursorFold = { key, line: found };
    return found;
  }
  buildHandles(rowY) {
    let buf = this.handleGlyphs, ts = this.touchSelection;
    buf.reset();
    let dpr = this.dpr, s = Math.round(ts.handleSize * dpr), r = s / 2;
    if (!s)
      return;
    let color = this.theme.selectionHandle;
    if (ts.style == "ios") {
      let k = Math.max(2, Math.round(s / 2)), bar = Math.max(1, Math.round(2 * dpr));
      let lh = Math.ceil(this.lineHeight * dpr), w = k, h = lh + k, bx = Math.floor((w - bar) / 2);
      for (let { kind, pos, side } of ts.handles()) {
        if (kind == "cursor")
          continue;
        let c = this.posCoords(pos, side), x = c.x * this.cellWidth, top = rowY(c.row);
        let start = kind == "start";
        let g = this.atlas.shape(`handle-ios-${kind}-${k}-${lh}-${bar}`, w, h, (cx) => {
          cx.fillRect(bx, start ? k / 2 : 0, bar, lh + k / 2);
          cx.beginPath();
          cx.arc(w / 2, start ? k / 2 : lh + k / 2, k / 2, 0, 2 * Math.PI);
          cx.fill();
        });
        pushGlyph(buf, x - (bx + bar / 2) / dpr, start ? top - k / dpr : top, g, color);
      }
      return;
    }
    for (let { kind, pos, side } of ts.handles()) {
      let c = this.posCoords(pos, side);
      let x = c.x * this.cellWidth, y = rowY(c.row) + this.lineHeight;
      let g, gx;
      if (kind == "cursor") {
        let d = Math.ceil(s * Math.SQRT2);
        g = this.atlas.shape(`handle-cursor-${s}`, d, d, (cx) => {
          cx.translate(d / 2, 0);
          cx.rotate(Math.PI / 4);
          cx.beginPath();
          roundRectPath(cx, 0, 0, s, s, [0, r, r, r]);
          cx.fill();
        });
        gx = x - d / 2 / dpr;
      } else {
        let radii = kind == "end" ? [0, r, r, r] : [r, 0, r, r];
        g = this.atlas.shape(`handle-${kind}-${s}`, s, s, (cx) => {
          cx.beginPath();
          roundRectPath(cx, 0, 0, s, s, radii);
          cx.fill();
        });
        gx = kind == "end" ? x : x - s / dpr;
      }
      pushGlyph(buf, gx, y, g, color);
    }
  }
  get stickyMax() {
    let s = this.config.stickyScroll;
    if (!s)
      return 0;
    let max = s === true ? 5 : Math.max(0, Math.floor(s.maxLines ?? 5));
    return Math.min(max, Math.floor(this.visibleHeight / this.lineHeight / 3));
  }
  stickyRows = {
    lineAtRow: (row) => this.lines.lineAtRow(row).line,
    lastLine: (n) => this.lines.vline(n).last,
    lastRow: () => this.lines.totalRows - 1
  };
  syncScopes() {
    let tree = syntaxTree(this.state), len = tree.length, pub = this.syntax.canonicalTree(this.state.doc);
    if (pub && pub.len > len) {
      tree = pub.tree;
      len = pub.len;
    }
    this.scopes.sync(this.state, tree, len, this.tabSize);
  }
  buildSticky() {
    let st = this.sticky, max = this.stickyMax, lh = this.lineHeight;
    let headers = null;
    if (max) {
      this.syncScopes();
      let probe3 = this.rowAtHeight(this.top + lh - 0.01);
      headers = this.scopes.headers(this.stickyRows, probe3, max, this.lines.version);
      st.push = headers.pushed < 0 ? 0 : Math.min(0, this.rowTop(probe3 + headers.pushed) - (this.top + (headers.pushed + 1) * lh));
    }
    let count = headers ? headers.lines.length : 0;
    st.height = count ? count * lh + st.push : 0;
    if (!headers) {
      if (st.lines.length)
        this.emitSticky([]);
      st.key = [];
      return;
    }
    let cur = this.relativeNumbers ? this.state.doc.lineAt(this.state.selection.main.head).number : 0;
    let key = [
      headers.lines,
      this.state.doc,
      this.styles,
      this.atlas,
      this.atlas.generation,
      this.atlas.ligatures,
      this.atlas.ligatureVersion,
      this.theme,
      this.metrics,
      this.gutterWidth,
      this.contentLeft,
      this.lineNumbers,
      cur,
      this.lines.version,
      this.rainbowState,
      this.syntax
    ];
    if (sameKey(key, st.key)) {
      if (!st.exact)
        for (let i = 0;i < st.lines.length; i++) {
          let runs = null;
          this.syntax.runsFor(st.lines[i], st.lines[i], (_n, r) => {
            runs = r;
          }, false);
          if (!sameRuns(runs, st.runs[i])) {
            st.key = [];
            break;
          }
        }
      if (st.long) {
        let { from, to } = this.visibleCols();
        if (from < st.cols.from || to > st.cols.to)
          st.key = [];
      }
      if (st.key.length)
        return;
    }
    st.key = key;
    let lines = [];
    for (let n of headers.lines)
      lines.push(this.lines.vlineStart(n));
    this.emitSticky(lines);
  }
  visibleCols() {
    let cw = this.cellWidth;
    return { from: Math.floor(this.left / cw), to: Math.ceil((this.left + this.width - this.contentLeft) / cw) };
  }
  emitSticky(lines) {
    let st = this.sticky, t2 = this.theme, lh = this.lineHeight, gw = this.gutterWidth;
    for (let p of this.stickyParts) {
      p.bg.reset();
      p.rects.reset();
      p.glyphs.reset();
      p.nums.reset();
    }
    st.lines = lines;
    st.runs.length = 0;
    st.exact = true;
    st.long = false;
    let vis = this.visibleCols(), span = vis.to - vis.from;
    st.cols = { from: Math.max(0, vis.from - span), to: vis.to + span };
    let cur = this.relativeNumbers ? this.state.doc.lineAt(this.state.selection.main.head).number : 0;
    for (let i = 0;i < lines.length; i++) {
      let part = this.stickyParts[i == lines.length - 1 ? 0 : 1], y = i * lh;
      let vl = this.lines.vline(lines[i]);
      if (t2.stickyBackground != null)
        pushRect(part.bg, 0, y, FAR2, lh, t2.stickyBackground);
      if (gw) {
        pushRect(part.bg, 0, y, gw, lh, t2.gutterBackground);
        pushRect(part.bg, gw - 1, y, 1, lh, t2.gutterBorder);
      }
      let runs = null, exact = true;
      this.syntax.runsFor(vl.first, vl.first, (_n, r, e) => {
        runs = r;
        exact = e;
      }, false);
      st.runs.push(runs);
      if (!exact)
        st.exact = false;
      if (!vl.breaks && vl.width > 512)
        st.long = true;
      this.scene.emitRow(part.glyphs, part.rects, vl, runs, this.rainbowState ? this.lineBrackets(vl.first) : null, y, st.cols.from, st.cols.to, this.syntax);
      if (this.lineNumbers) {
        let n = vl.first, shown = cur && n != cur ? Math.abs(n - cur) : n;
        this.emitNumber(part.nums, shown, this.gutterRight, y, this.gutterStyle);
      }
    }
    if (lines.length) {
      let y = lines.length * lh, bg = this.stickyParts[0].bg;
      for (let i = 0, alpha = [0.6, 0.32, 0.15, 0.05];i < alpha.length; i++)
        pushRect(bg, 0, y + i, FAR2, 1, fadeColor(t2.stickyShadow, alpha[i]));
    }
  }
  stickyInset(pos) {
    let max = this.stickyMax;
    if (!max)
      return 0;
    this.syncScopes();
    let n = this.lines.vlineStart(this.state.doc.lineAt(pos).number);
    return Math.min(max, this.scopes.chain(n).length) * this.lineHeight;
  }
  stickyAt(clientX, clientY) {
    let st = this.sticky;
    if (!st.height || !st.lines.length)
      return null;
    let rect = this.surfaceRect(), y = clientY - rect.top;
    if (y < 0 || y >= st.height || clientX < rect.left || clientX > rect.right)
      return null;
    let slot = Math.min(st.lines.length - 1, Math.floor(y / this.lineHeight));
    return { slot, line: st.lines[slot] };
  }
  stickyClick(clientX, clientY, e) {
    let hit = this.stickyAt(clientX, clientY);
    if (!hit)
      return false;
    e.preventDefault();
    let vl = this.lines.vline(hit.line), row = this.lines.rowOf(vl.first);
    let x = Math.max(0, (clientX - this.surfaceRect().left - this.contentLeft + this.left) / this.cellWidth);
    let { pos, side } = this.posAtRow(row, x);
    this.scroller.cancelFling();
    this.scrollTop = this.rowTop(row) - hit.slot * this.lineHeight;
    this.dispatch({ selection: EditorSelection6.cursor(pos, side), userEvent: "select.pointer" });
    this.focus();
    return true;
  }
  clipBlocks() {
    if (!this.decos.blockCount && !this.blocks.size)
      return;
    let h = Math.max(0, Math.round(this.sticky.height));
    if (h == this.blocksClip)
      return;
    this.blocksClip = h;
    this.blocks.dom.style.clipPath = h ? `inset(${h}px 0 0 0)` : "";
  }
  passList = [];
  clips = {
    content: { x: 0, y: 0, w: 0, h: 0 },
    gutter: { x: 0, y: 0, w: 0, h: 0 },
    text: { x: 0, y: 0, w: 0, h: 0 },
    gutterText: { x: 0, y: 0, w: 0, h: 0 },
    lastSticky: { x: 0, y: 0, w: 0, h: 0 },
    lastStickyText: { x: 0, y: 0, w: 0, h: 0 },
    lastStickyGutter: { x: 0, y: 0, w: 0, h: 0 }
  };
  passes() {
    let scene = this.scene, p = this.passList;
    let cl = this.contentLeft, gw = this.gutterWidth;
    let clips = this.clips, content = clips.content, gutter2 = clips.gutter;
    content.x = gw;
    content.w = this.width - gw;
    content.h = this.height;
    gutter2.w = gw;
    gutter2.h = this.height;
    let stickyH = this.stickyMax ? Math.max(0, this.sticky.height) : 0;
    let lastTop = this.stickyMax ? Math.max(0, this.sticky.lines.length - 1) * this.lineHeight : 0;
    let { text, gutterText } = clips;
    text.x = gw;
    text.y = stickyH;
    text.w = this.width - gw;
    text.h = Math.max(0, this.height - stickyH);
    gutterText.y = stickyH;
    gutterText.w = gw;
    gutterText.h = text.h;
    let { lastSticky: last, lastStickyText: lastText, lastStickyGutter: lastGutter } = clips;
    last.y = lastText.y = lastGutter.y = lastTop;
    last.w = this.width;
    last.h = lastText.h = lastGutter.h = Math.max(0, this.height - lastTop);
    lastText.x = gw;
    lastText.w = this.width - gw;
    lastGutter.w = gw;
    let sceneY = this.rowTop(scene.origin) - this.top, textX = cl - this.left;
    let i = 0;
    let put = (kind, buffer, offsetX, offsetY, clip) => {
      let pass = p[i] ?? (p[i] = { kind, buffer, first: 0, count: 0, offsetX: 0, offsetY: 0 });
      pass.kind = kind;
      pass.buffer = buffer;
      pass.count = buffer.count;
      pass.offsetX = offsetX;
      pass.offsetY = offsetY;
      pass.clip = clip;
      i++;
    };
    put("rect", this.underRects, textX, sceneY, text);
    put("rect", this.pairRects, textX, sceneY, text);
    put("rect", scene.rects, textX, sceneY, text);
    put("glyph", scene.glyphs, textX, sceneY, text);
    put("glyph", this.placeholderGlyphs, textX, sceneY, text);
    put("rect", this.overRects, textX, sceneY, text);
    let caret = this.caretOffset, hidden = this.focused ? !this.cursorOn : !this.steadyCursor;
    put("rect", this.cursorRects, textX + caret.x, sceneY + caret.y, text);
    if (hidden)
      p[i - 1].count = 0;
    put("glyph", this.cursorGlyphs, textX + caret.x, sceneY + caret.y, text);
    if (hidden)
      p[i - 1].count = 0;
    if (gw) {
      put("rect", this.gutterRects, 0, sceneY, gutterText);
      put("glyph", scene.gutter, 0, sceneY, gutterText);
      put("glyph", this.dynGlyphs, 0, sceneY, gutterText);
    }
    if (this.stickyMax)
      for (let j = 0;j < 2; j++) {
        let part = this.stickyParts[j], y = j == 0 ? this.sticky.push : 0;
        put("rect", part.bg, 0, y, j == 0 ? last : null);
        put("rect", part.rects, textX, y, j == 0 ? lastText : content);
        put("glyph", part.glyphs, textX, y, j == 0 ? lastText : content);
        put("glyph", part.nums, 0, y, j == 0 ? lastGutter : gutter2);
      }
    put("glyph", this.handleGlyphs, textX, sceneY, null);
    put("rect", this.vThumb, 0, this.thumbs.vY, null);
    put("rect", this.hThumb, this.thumbs.hX, 0, null);
    p.length = i;
    return p;
  }
  measure() {
    let px = this.measureLineHeight();
    if (px != null)
      this.font.lineHeight = px / this.font.size;
    else if (this.fixedLineHeight != null)
      this.font.lineHeight = this.fixedLineHeight;
    this.metrics = measureFont(this.font, this.dpr, px ?? undefined);
    this.atlas = new GlyphAtlas(this.metrics, this.backend?.maxTextureSize ?? 4096, this.theme.dark ? "#fff" : "#000");
    this.atlas.ligatures = this.config.fontLigatures ?? this.ligatures;
    this.layouts?.clear();
    this.lines?.reset();
    this.resetStyles();
    this.schedulePrewarm();
  }
  prewarmTimer = null;
  schedulePrewarm() {
    if (this.prewarmTimer != null)
      clearTimeout(this.prewarmTimer);
    let atlas = this.atlas;
    let step = () => {
      this.prewarmTimer = null;
      if (this.destroyed || atlas != this.atlas)
        return;
      if (this.scroller?.active) {
        this.prewarmTimer = setTimeout(step, 100);
        return;
      }
      let variants = [...new Set(this.styles.map((s) => s.variant))];
      let done = atlas.prewarm(variants.length ? variants : [0], performance.now() + 4);
      this.requestFrame();
      if (!done)
        this.prewarmTimer = setTimeout(step, 16);
    };
    this.prewarmTimer = setTimeout(step, 50);
  }
  resetStyles() {
    this.classStyles = [];
    this.classDeco = [];
    this.variantStyles.clear();
    let t2 = this.theme;
    this.styles = [];
    this.defaultStyle = this.addStyle(t2.foreground);
    this.gutterStyle = this.addStyle(t2.gutterForeground);
    this.gutterActiveStyle = this.addStyle(t2.gutterActiveForeground);
    this.decos?.clearStyles();
    this.scene.reset(this.scene.origin);
  }
  themeSource;
  css;
  cssKey = [];
  makeCSS() {
    let extra = this.config.themeCSS;
    this.cssKey = [this.state.facet(EditorView7.styleModule), themeClassesOf(this.state), extra];
    return themeCSSOf(this.state, extra, (name) => {
      if (!this.dom?.isConnected)
        return;
      return getComputedStyle(this.dom).getPropertyValue(name).trim() || null;
    });
  }
  cssThemeSpec() {
    return cssThemeSpec(this.state, this.css);
  }
  themeSpec() {
    let source = this.themeSource;
    return !source ? this.cssThemeSpec() : typeof source == "function" ? source(this.cssThemeSpec()) : source;
  }
  syncCSS() {
    let key = [this.state.facet(EditorView7.styleModule), themeClassesOf(this.state), this.config.themeCSS];
    if (sameKey(key, this.cssKey) && !(this.css.pending && this.dom.isConnected))
      return;
    this.css = this.makeCSS();
    if (typeof this.themeSource != "object" || !this.themeSource)
      this.applyTheme(this.themeSpec());
    else
      this.resetStyles();
    this.requestFrame();
  }
  setTheme(spec) {
    this.themeSource = spec;
    this.applyTheme(this.themeSpec());
  }
  applyTheme(spec) {
    this.theme = new CanvasTheme(spec);
    this.syncBackground();
    this.syncTransparency();
    if (!this.highlighters)
      this.syntax.setHighlighter(this.syntaxHighlighter);
    if (this.atlas.maskColor == "#fff" != this.theme.dark)
      this.measure();
    else
      this.resetStyles();
    this.lines.reset();
    this.requestFrame();
  }
  setFont(font) {
    if ("lineHeight" in font)
      this.fixedLineHeight = font.lineHeight ?? null;
    this.font = { ...this.font, ...font };
    this.measure();
    this.syncWrapping();
    this.requestFrame();
  }
  measureLineHeight() {
    let px = this.classReader.lineHeight(this.font, this.fixedLineHeight);
    this.lineHeightUnread = px == null;
    return px;
  }
  solidBackground = 0;
  syncBackground() {
    let t2 = this.theme, a = t2.background >>> 24;
    this.dom.style.background = a ? cssColor(t2.background) : "";
    let solid = t2.background;
    if (!t2.opaque) {
      let css = this.dom.isConnected ? parseColor(getComputedStyle(this.dom).backgroundColor) : 0;
      solid = (css >>> 24 ? css : a ? t2.background : parseColor(t2.dark ? "#1e1e1e" : "#fff")) | 4278190080;
      solid >>>= 0;
    }
    if (solid == this.solidBackground)
      return;
    this.solidBackground = solid;
    this.sticky.key = [];
    this.dynKey = [];
    this.requestFrame();
  }
  syncLineHeight() {
    let key = [this.state.facet(EditorView7.styleModule), this.plugins.themeClasses];
    if (!this.lineHeightUnread && sameKey(key, this.lineHeightKey))
      return;
    this.lineHeightKey = key;
    if (!this.theme.opaque)
      this.syncBackground();
    this.syncLigatures();
    let px = this.measureLineHeight();
    if (px == null || px == this.metrics.lineHeight)
      return;
    this.measure();
    this.syncWrapping();
    this.requestFrame();
  }
  ligatures = true;
  syncLigatures() {
    let on = this.ligatures = this.config.fontLigatures ?? this.classReader.ligatures() ?? this.ligatures;
    if (on == this.atlas.ligatures)
      return;
    this.atlas.ligatures = on;
    this.requestFrame();
  }
  onFontsLoaded = () => {
    GlyphAtlas.fontsChanged();
    let before = this.metrics;
    let next = measureFont(this.font, this.dpr);
    let lineHeight = this.measureLineHeight();
    if (next.cellWidthDev != before.cellWidthDev || next.advanceDev != before.advanceDev || lineHeight != null && lineHeight != before.lineHeight) {
      this.measure();
      this.syncWrapping();
    } else {
      this.atlas.clear();
    }
    this.requestFrame();
  };
  watchDPR() {
    this.dprQuery?.removeEventListener("change", this.onDPR);
    this.dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    this.dprQuery.addEventListener("change", this.onDPR);
  }
  onDPR = () => {
    this.dpr = window.devicePixelRatio || 1;
    this.measure();
    this.watchDPR();
    this.onResize();
  };
  onResize() {
    let rect = this.surfaceRect();
    let shrank = rect.height < this.height;
    let widthChanged = Math.abs(rect.width - this.width) > 0.5;
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    let cleared = this.backend?.resize(this.width, this.height, this.dpr) ?? false;
    if (widthChanged)
      this.syncWrapping();
    this.scrollTop = this.top;
    this.scrollLeft = this.left;
    this.updateKeyboardInset(false);
    if (shrank && this.hasFocus) {
      if (this.bottomInset > 0)
        this.deferReveal();
      else
        this.scrollPosIntoView(this.state.selection.main.head);
    }
    if (!this.plugins.isUpdating)
      this.applyUpdate([], 16);
    if (cleared)
      this.draw(performance.now());
    else
      this.requestFrame();
  }
  updateKeyboardInset(keepCaret = true) {
    let vv = window.visualViewport;
    let inset = 0;
    if (vv) {
      let rect = this.surfaceRect();
      let visibleBottom = vv.offsetTop + vv.height;
      inset = Math.max(0, Math.min(rect.height - this.lineHeight * 2, rect.bottom - visibleBottom));
    }
    if (Math.abs(inset - this.bottomInset) < 0.5)
      return;
    let grew = inset > this.bottomInset;
    this.bottomInset = inset;
    this.scrollTop = this.top;
    if (grew && keepCaret && this.hasFocus || this.revealTimer != null)
      this.deferReveal();
    this.requestFrame();
  }
  revealTimer = null;
  deferReveal() {
    if (this.revealTimer != null)
      clearTimeout(this.revealTimer);
    this.revealTimer = setTimeout(() => {
      this.revealTimer = null;
      if (!this.destroyed && this.hasFocus)
        this.scrollPosIntoView(this.state.selection.main.head);
    }, KEYBOARD_SETTLE);
  }
  onViewportChange = () => this.updateKeyboardInset();
  maxColsJob = 0;
  computeMaxCols() {
    let job = ++this.maxColsJob, iter = this.state.doc.iterLines(), tab = this.tabSize, max = 0;
    let scan = (deadline) => {
      for (let n = 0;; n++) {
        if ((n & 255) == 0 && performance.now() > deadline)
          return false;
        if (iter.next().done)
          return true;
        let text = iter.value;
        if (text.length * 2 > max)
          max = Math.max(max, approxCols(text, tab));
      }
    };
    let done = scan(performance.now() + 2);
    this.maxCols = max;
    if (done)
      return;
    let next = () => {
      if (job != this.maxColsJob || this.destroyed)
        return;
      if (this.interacting) {
        setTimeout(next, 150);
        return;
      }
      let finished = scan(performance.now() + 4);
      if (max > this.maxCols) {
        this.maxCols = max;
        this.requestFrame();
      }
      if (!finished)
        setTimeout(next, 16);
    };
    setTimeout(next, 50);
  }
  get debug() {
    let { first, last } = this.visibleRows();
    return {
      backend: this.backend?.kind,
      syntax: this.syntax.progress,
      origin: this.scene.origin,
      coverage: this.scene.coverage(first, last),
      rows: this.lines.totalRows,
      wrap: this.lines.wrap,
      atlasSize: this.atlas.size,
      glyphs: this.scene.glyphs.count,
      rects: this.scene.rects.count,
      gutter: this.scene.gutter.count
    };
  }
  destroy() {
    this.destroyed = true;
    this.magnifier?.destroy();
    if (this.prewarmTimer != null)
      clearTimeout(this.prewarmTimer);
    if (this.probeTimer)
      clearTimeout(this.probeTimer);
    if (this.blinkTimer != null)
      clearTimeout(this.blinkTimer);
    if (this.idleTimer != null)
      clearTimeout(this.idleTimer);
    if (this.recoveryTimer != null)
      clearTimeout(this.recoveryTimer);
    if (this.gutterClassTimer != null)
      clearTimeout(this.gutterClassTimer);
    if (this.revealTimer != null)
      clearTimeout(this.revealTimer);
    this.plugins.destroy();
    this.classReader.destroy();
    this.decos.destroy();
    this.input.destroy();
    this.scroller.destroy();
    this.syntax.destroy();
    this.resizeObserver.disconnect();
    window.visualViewport?.removeEventListener("resize", this.onViewportChange);
    window.visualViewport?.removeEventListener("scroll", this.onViewportChange);
    this.dprQuery?.removeEventListener("change", this.onDPR);
    document.fonts?.removeEventListener?.("loadingdone", this.onFontsLoaded);
    this.scrollDOM.removeEventListener("scroll", this.undoNativeScroll);
    this.scrollDOM.removeEventListener("pointerdown", this.onPointerDownFirst, true);
    this.scrollDOM.removeEventListener("pointerdown", this.onMouseDown);
    this.scrollDOM.removeEventListener("mousedown", this.preventFocusLoss);
    this.scrollDOM.removeEventListener("contextmenu", this.onContextMenu);
    this.contextMenu.destroy();
    this.scrollDOM.removeEventListener("pointermove", this.onPointerHover);
    this.scrollDOM.removeEventListener("pointerleave", this.onPointerHover);
    if (this.treeSyncTimer != null)
      clearTimeout(this.treeSyncTimer);
    this.viewportChannel?.port1.close();
    this.touchSelection.destroy();
    this.mouseSelection?.destroy();
    this.dragDrop.destroy();
    this.blocks.destroy();
    this.backend?.destroy();
    this.dom.remove();
  }
}
function stickyPart() {
  return {
    bg: new InstanceBuffer(RECT_STRIDE, 16),
    rects: new InstanceBuffer(RECT_STRIDE, 16),
    glyphs: new InstanceBuffer(GLYPH_STRIDE, 256),
    nums: new InstanceBuffer(GLYPH_STRIDE, 16)
  };
}
function createCanvas() {
  let canvas = document.createElement("canvas");
  Object.assign(canvas.style, { position: "absolute", left: "0", top: "0", width: "100%", height: "100%", display: "block" });
  return canvas;
}
var nonAscii = /[^\x00-\x7f]/;
function approxCols(text, tabSize) {
  let cols = text.length;
  if (!nonAscii.test(text)) {
    for (let i = text.indexOf("\t");i >= 0; i = text.indexOf("\t", i + 1))
      cols += tabSize - 1;
    return cols;
  }
  for (let i = 0;i < text.length; i++) {
    let c = text.charCodeAt(i);
    if (c == 9)
      cols += tabSize - 1;
    else if (c >= 4352 && (c < 55296 || c > 57343))
      cols++;
  }
  return cols;
}
function cssColor(c) {
  return `rgba(${c & 255},${c >>> 8 & 255},${c >>> 16 & 255},${(c >>> 24) / 255})`;
}
var scrollIntoViewType = EditorView7.scrollIntoView(0).type;
var cmFindFromDOM = EditorView7.findFromDOM;
EditorView7.findFromDOM = function(dom) {
  return cmFindFromDOM.call(this, dom) ?? CanvasView.findFromDOM(dom);
};
var plainInstanceOf = Function.prototype[Symbol.hasInstance];
Object.defineProperty(EditorView7, Symbol.hasInstance, {
  configurable: true,
  value(value) {
    return this === EditorView7 && value instanceof CanvasView || plainInstanceOf.call(this, value);
  }
});
function sameKey(a, b) {
  return a.length == b.length && a.every((v, i) => v === b[i]);
}
var FOLD_FADE_MS = 120;

class Fade {
  from = 0;
  to = 0;
  start = -1e9;
  value(now) {
    let t2 = Math.min(1, (now - this.start) / FOLD_FADE_MS);
    return this.from + (this.to - this.from) * t2 * t2 * (3 - 2 * t2);
  }
  set(to, now) {
    if (to == this.to)
      return;
    this.from = this.value(now);
    this.to = to;
    this.start = now;
  }
  settled(now) {
    return now - this.start >= FOLD_FADE_MS;
  }
}
function fadeColor(color, alpha) {
  if (alpha >= 1)
    return color;
  return (Math.round((color >>> 24) * alpha) << 24 | color & 16777215) >>> 0;
}
// src/view/words.ts
import { EditorState as EditorState4, Facet as Facet3 } from "@codemirror/state";
import { ViewPlugin as ViewPlugin2 } from "@codemirror/view";
var wordConfig = Facet3.define({
  combine(values) {
    let c = values[0] ?? {};
    return {
      maxOptions: c.maxOptions ?? 200,
      nearbyLines: c.nearbyLines ?? 200,
      minLength: c.minLength ?? 2,
      syncIndexLimit: c.syncIndexLimit ?? 1e5
    };
  }
});
var REBUILD_SHARE = 0.3;
var LINE_BATCH = 128;
var NEARBY_CHARS = 30000;
var SLICE_MS = 6;
function wordRegExp(wordChars) {
  let extra = wordChars.replace(/[\]\\^-]/g, "\\$&");
  return new RegExp(`[\\p{Alphabetic}\\p{Number}_${extra}]+`, "ug");
}
function skipWord(word, minLength) {
  if (word.length < minLength)
    return true;
  let c = word.charCodeAt(0);
  return c >= 48 && c <= 57;
}

class WordSet {
  wordChars;
  base;
  minLength;
  counts = new Map;
  sorted = null;
  lower = [];
  added = [];
  dead = 0;
  scanned = 1;
  built = false;
  pending = null;
  re;
  constructor(wordChars, base, minLength) {
    this.wordChars = wordChars;
    this.base = base;
    this.minLength = minLength;
    this.re = wordRegExp(wordChars);
  }
  count(text, sign) {
    let re = this.re, counts = this.counts, m;
    re.lastIndex = 0;
    while (m = re.exec(text)) {
      let w = m[0];
      if (skipWord(w, this.minLength))
        continue;
      let n = (counts.get(w) ?? 0) + sign;
      if (n > 0) {
        if (n == 1 && sign > 0 && this.sorted)
          this.added.push(w);
        counts.set(w, n);
      } else {
        counts.delete(w);
        if (this.sorted)
          this.dead++;
      }
    }
  }
  noteChanges(changes) {
    this.pending = this.pending ? this.pending.compose(changes) : changes;
  }
  build(deadline) {
    let doc = this.base;
    while (this.scanned <= doc.lines) {
      let end = Math.min(doc.lines + 1, this.scanned + LINE_BATCH);
      for (let iter = doc.iterLines(this.scanned, end);!iter.next().done; )
        this.count(iter.value, 1);
      this.scanned = end;
      if (performance.now() > deadline)
        break;
    }
    if (this.scanned <= doc.lines)
      return false;
    this.built = true;
    this.sort();
    return true;
  }
  sync(doc) {
    let changes = this.pending;
    if (!this.built || !changes)
      return true;
    this.pending = null;
    let old = this.base;
    this.base = doc;
    let spans = [], size = 0;
    changes.iterChangedRanges((fromA, toA, fromB, toB) => {
      let oFrom = old.lineAt(fromA).from, oTo = old.lineAt(toA).to;
      let nFrom = doc.lineAt(fromB).from, nTo = doc.lineAt(toB).to;
      let last = spans[spans.length - 1];
      if (last && (oFrom <= last[1] || nFrom <= last[3])) {
        size += Math.max(0, oTo - last[1]) + Math.max(0, nTo - last[3]);
        last[1] = Math.max(last[1], oTo);
        last[3] = Math.max(last[3], nTo);
      } else {
        spans.push([oFrom, oTo, nFrom, nTo]);
        size += oTo - oFrom + nTo - nFrom;
      }
    });
    if (size > (old.length + doc.length) * REBUILD_SHARE) {
      this.reset(doc);
      return false;
    }
    for (let [oFrom, oTo, nFrom, nTo] of spans) {
      this.count(old.sliceString(oFrom, oTo), -1);
      this.count(doc.sliceString(nFrom, nTo), 1);
    }
    return true;
  }
  reset(doc) {
    this.counts.clear();
    this.sorted = null;
    this.lower = [];
    this.added = [];
    this.dead = 0;
    this.scanned = 1;
    this.built = false;
    this.pending = null;
    this.base = doc;
  }
  sort() {
    let words2 = [...this.counts.keys()];
    let keyed = words2.map((w) => ({ w, l: w.toLowerCase() }));
    keyed.sort((a, b) => a.l < b.l ? -1 : a.l > b.l ? 1 : a.w < b.w ? -1 : a.w > b.w ? 1 : 0);
    this.sorted = keyed.map((k) => k.w);
    this.lower = keyed.map((k) => k.l);
    this.added = [];
    this.dead = 0;
  }
  tidy() {
    let sorted = this.sorted;
    if (this.dead > 64 && this.dead > sorted.length / 4 || this.added.length > 256) {
      this.sort();
      return;
    }
    for (let w of this.added) {
      if (!this.counts.has(w))
        continue;
      let l = w.toLowerCase(), lo = 0, hi = sorted.length;
      while (lo < hi) {
        let mid = lo + hi >> 1;
        let ml = this.lower[mid];
        if (ml < l || ml == l && sorted[mid] < w)
          lo = mid + 1;
        else
          hi = mid;
      }
      if (sorted[lo] == w)
        continue;
      sorted.splice(lo, 0, w);
      this.lower.splice(lo, 0, l);
    }
    this.added = [];
  }
  eachWithPrefix(prefix, f) {
    if (!this.sorted)
      return;
    this.tidy();
    let sorted = this.sorted, lower = this.lower, p = prefix.toLowerCase();
    let lo = 0, hi = sorted.length;
    while (lo < hi) {
      let mid = lo + hi >> 1;
      if (lower[mid] < p)
        lo = mid + 1;
      else
        hi = mid;
    }
    for (let i = lo;i < sorted.length && lower[i].startsWith(p); i++) {
      if (this.counts.has(sorted[i]) && !f(sorted[i]))
        return;
    }
  }
}
var savedSets = new WeakMap;
var requestIdle = typeof requestIdleCallback == "function" ? (f) => requestIdleCallback(f, { timeout: 300 }) : (f) => setTimeout(f, 16);
var cancelIdle = typeof cancelIdleCallback == "function" ? (id) => cancelIdleCallback(id) : (id) => clearTimeout(id);

class WordIndexPlugin {
  view;
  sets;
  doc;
  scheduled = -1;
  constructor(view) {
    this.view = view;
    this.doc = view.state.doc;
    let saved = savedSets.get(this.doc);
    this.sets = saved ?? new Map;
    if (saved) {
      savedSets.delete(this.doc);
      if ([...saved.values()].some((s) => !s.built))
        this.schedule();
    }
  }
  update(update) {
    this.doc = update.state.doc;
    if (!update.docChanged)
      return;
    for (let set of this.sets.values())
      set.noteChanges(update.changes);
  }
  set(wordChars) {
    let config = this.view.state.facet(wordConfig);
    let set = this.sets.get(wordChars);
    if (!set) {
      set = new WordSet(wordChars, this.doc, config.minLength);
      this.sets.set(wordChars, set);
    }
    if (set.built)
      set.sync(this.doc);
    if (!set.built) {
      if (set.base.length <= config.syncIndexLimit) {
        set.build(Infinity);
        if (!set.sync(this.doc))
          set.build(Infinity);
      } else {
        this.schedule();
      }
    }
    return set;
  }
  schedule() {
    if (this.scheduled >= 0)
      return;
    this.scheduled = requestIdle((deadline) => {
      this.scheduled = -1;
      let end = performance.now() + Math.max(2, Math.min(SLICE_MS, deadline ? deadline.timeRemaining() : SLICE_MS));
      for (let set of this.sets.values()) {
        if (set.built)
          continue;
        if (!set.build(end))
          break;
        set.sync(this.doc);
      }
      if ([...this.sets.values()].some((s) => !s.built))
        this.schedule();
    });
  }
  destroy() {
    if (this.scheduled >= 0)
      cancelIdle(this.scheduled);
    this.scheduled = -1;
    if (this.sets.size)
      savedSets.set(this.doc, this.sets);
  }
}
var wordIndexPlugin = ViewPlugin2.fromClass(WordIndexPlugin);
function wordIndex(config = {}) {
  return [wordConfig.of(config), wordIndexPlugin];
}
function completeWords(context) {
  let view = context.view;
  let plugin = view?.plugin(wordIndexPlugin);
  if (!plugin)
    return null;
  let { state, pos } = context;
  let config = state.facet(wordConfig);
  let wordChars = state.languageDataAt("wordChars", pos)[0] ?? "";
  let set = plugin.set(wordChars);
  let token = context.matchBefore(new RegExp(set.re.source + "$", "u"));
  if (!token && !context.explicit)
    return null;
  let from = token ? token.from : pos;
  let prefix = token ? token.text : "";
  let lowerPrefix = prefix.toLowerCase();
  let after = new RegExp("^" + set.re.source, "u").exec(state.doc.sliceString(pos, Math.min(state.doc.length, pos + 200)));
  let current2 = prefix + (after ? after[0] : "");
  let options = [], seen = new Set, truncated = false;
  let matches2 = (word) => {
    if (!lowerPrefix)
      return true;
    let lw = word.toLowerCase();
    if (lw[0] != lowerPrefix[0])
      return false;
    for (let i = 1, j = 1;i < lowerPrefix.length; i++, j++) {
      j = lw.indexOf(lowerPrefix[i], j);
      if (j < 0)
        return false;
    }
    return true;
  };
  let add = (word, boost) => {
    if (seen.has(word))
      return true;
    seen.add(word);
    if (options.length >= config.maxOptions) {
      truncated = true;
      return false;
    }
    options.push(boost ? { label: word, type: "text", boost } : { label: word, type: "text" });
    return true;
  };
  let doc = state.doc, line = doc.lineAt(pos), re = new RegExp(set.re.source, "gu");
  let half = config.nearbyLines >> 1, chars = 0;
  for (let d = 0;d <= half && chars < NEARBY_CHARS && !truncated; d++) {
    for (let n of d ? [line.number - d, line.number + d] : [line.number]) {
      if (n < 1 || n > doc.lines)
        continue;
      let l = doc.line(n), text = l.text, start = 0;
      if (text.length > NEARBY_CHARS) {
        start = n == line.number ? Math.max(0, pos - l.from - NEARBY_CHARS / 2) : 0;
        text = text.slice(start, start + NEARBY_CHARS);
      }
      chars += text.length;
      re.lastIndex = 0;
      let m;
      while (m = re.exec(text)) {
        let w = m[0], at = l.from + start + m.index;
        if (skipWord(w, config.minLength) || !matches2(w))
          continue;
        if (at <= pos && at + w.length >= pos && n == line.number)
          continue;
        if (!add(w, d <= half / 4 ? 2 : 1))
          break;
      }
    }
  }
  if (lowerPrefix && set.built && !truncated) {
    set.eachWithPrefix(prefix, (w) => {
      if (skipWord(w, config.minLength))
        return true;
      if (w == current2 && (set.counts.get(w) ?? 0) <= 1)
        return true;
      return add(w, 0);
    });
  }
  let whole = new RegExp("^" + set.re.source + "$", "u");
  return {
    from,
    options,
    validFor: truncated || !set.built ? undefined : (text) => text.toLowerCase().startsWith(lowerPrefix) && whole.test(text)
  };
}
function wordCompletion(config = {}) {
  return [wordIndex(config), EditorState4.languageData.of(() => [{ autocomplete: completeWords }])];
}
export {
  wordRangeAt,
  wordIndex,
  wordCompletion,
  themeCSSOf,
  syntaxWorker,
  splinePosition,
  parserFingerprint,
  parseColor,
  packRGBA,
  lightTheme,
  darkTheme,
  cssThemeSpec,
  computeFling,
  completeWords,
  clickExtendsSelection,
  VelocityTracker,
  TouchSelection,
  ThemeCSS,
  StyleSheetModel,
  CanvasView,
  CanvasTheme
};
