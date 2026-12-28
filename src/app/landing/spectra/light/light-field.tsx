"use client";

import { useEffect, useRef } from "react";
import { frame, onLight, type Drawn } from "./light";

/*
 * Draws the page's light as soft washes of colour. Two layers share one
 * picture: the back one lies on the paper, under everything; the front one is
 * cut to the headings and blends lighten, so where light passes under a
 * heading its ink takes the colour while the paper around it stays paper.
 * Both sleep when there is no light. Without WebGL (or with less motion asked
 * for) the page is plain paper, which it always reads well on.
 */

const MAX_SOURCES = 12;
const MAX_TEXT = 8;

const VERTEX = `
attribute vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

const FRAGMENT = `
precision highp float;
uniform vec2 u_res;
uniform float u_scale;
uniform float u_time;
uniform int u_count;
uniform vec4 u_src[${MAX_SOURCES}];
uniform vec4 u_hue[${MAX_SOURCES}];
uniform vec4 u_box[${MAX_SOURCES}];
uniform int u_front;
uniform int u_rects;
uniform vec4 u_rect[${MAX_TEXT}];
uniform vec3 u_ramp[7];

float hash(vec2 p) {
  p = fract(p * vec2(443.897, 441.423));
  p += dot(p, p.yx + 19.19);
  return fract((p.x + p.y) * p.x);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = p * 2.03 + vec2(13.1, 7.7);
    a *= 0.5;
  }
  return v;
}

vec3 ramp(float h) {
  h = mod(h, 6.0);
  float i = floor(h);
  float f = smoothstep(0.0, 1.0, fract(h));
  vec3 a = u_ramp[0];
  vec3 b = u_ramp[1];
  for (int k = 0; k < 6; k++) {
    if (float(k) == i) { a = u_ramp[k]; b = u_ramp[k + 1]; }
  }
  return mix(a, b, f);
}

void main() {
  // CSS pixels, top-left origin.
  vec2 px = vec2(gl_FragCoord.x, u_res.y - gl_FragCoord.y) / u_scale;

  if (u_front == 1) {
    bool inside = false;
    for (int r = 0; r < ${MAX_TEXT}; r++) {
      if (r >= u_rects) break;
      vec4 b = u_rect[r];
      if (px.x >= b.x && px.y >= b.y && px.x <= b.x + b.z && px.y <= b.y + b.w) inside = true;
    }
    if (!inside) { gl_FragColor = vec4(0.0); return; }
  }

  float t = u_time;
  // The light drifts: every pool is pushed about by one slow current.
  vec2 warp = vec2(fbm(px * 0.0042 + vec2(t * 0.05, -t * 0.03)), fbm(px * 0.0042 + vec2(5.2 - t * 0.04, 1.3 + t * 0.05))) - 0.5;
  vec2 q = px + warp * 120.0;

  float total = 0.0;
  vec3 colour = vec3(0.0);
  float weight = 0.0;
  float solid = 0.0;
  for (int s = 0; s < ${MAX_SOURCES}; s++) {
    if (s >= u_count) break;
    vec4 src = u_src[s];
    vec4 hue = u_hue[s];
    // src: centre x, y, radius x, radius y (z,w packed as rx, ry); hue: h0, h1, strength, flow.
    // A negative flow marks a body (the sun): a disc with an edge and a halo, not a pool.
    bool disc = hue.w < 0.0;
    float flow = abs(hue.w);
    vec4 box = u_box[s];
    bool halo = box.x > 0.0;
    float fall;
    float r2 = 0.0;
    vec2 rel = px - src.xy;
    if (halo) {
      // Around a box: how far outside its rounded edge, against how far the light reaches.
      // The edge only breathes a little, so the light keeps the window's shape.
      vec2 e = abs(rel + warp * 26.0) - box.xy + box.z;
      float outside = length(max(e, 0.0)) + min(max(e.x, e.y), 0.0) - box.z;
      vec2 reach = vec2(src.z, src.w);
      float o = max(outside, 0.0) / mix(reach.y, reach.x, clamp(abs(rel.x) / (abs(rel.x) + abs(rel.y) + 1.0), 0.0, 1.0));
      fall = exp(-o * o * 2.2);
    } else {
      vec2 d = ((disc ? px : q) - src.xy) / vec2(src.z, src.w);
      r2 = dot(d, d);
      fall = disc ? (1.0 - smoothstep(0.86, 1.0, sqrt(r2))) * (0.74 - 0.25 * r2) + exp(-r2 * 0.55) * 0.3 : exp(-r2 * 1.6);
    }
    if (fall < 0.002) continue;
    // Wisps: the pool is uneven, and its unevenness moves. A halo is nearly even.
    float wisp = fbm(q * 0.009 + vec2(float(s) * 3.7, t * 0.18 * (0.4 + flow)));
    float body = fall * (disc ? 0.55 + 0.5 * wisp : halo ? 0.78 + 0.32 * wisp : 0.35 + 1.1 * wisp) * hue.z;
    total += body;
    if (disc) solid = max(solid, fall * hue.z);
    // A halo goes round its box through its hues, and slowly turns.
    float turn = fract(atan(rel.y * box.x / max(box.y, 1.0), rel.x) / 6.2831853 + 0.5 + t * 0.012 * flow);
    float round_ = 1.0 - abs(turn * 2.0 - 1.0);
    float along = disc ? clamp(sqrt(r2) * 0.75 + wisp * 0.3, 0.0, 1.0) : halo ? clamp(round_ + (wisp - 0.5) * 0.16, 0.0, 1.0) : fbm(q * 0.0035 + vec2(t * 0.06 * flow, float(s)));
    vec3 c = ramp(mix(hue.x, hue.y, disc || halo ? along : clamp(along * 1.6 - 0.3, 0.0, 1.0)));
    colour += c * body;
    weight += body;
  }
  if (weight <= 0.0001) { gl_FragColor = vec4(0.0); return; }
  colour /= weight;

  // The faint tail of a pool is cut, so light has a body instead of a haze everywhere.
  float density = smoothstep(0.05, 1.0, total);
  if (u_front == 1) {
    // Ink takes the light deep, not pale, so a lit heading still reads.
    vec3 deep = clamp(mix(vec3(dot(colour, vec3(0.3, 0.55, 0.15))), colour, 1.35) * 0.66, 0.0, 1.0);
    float a = smoothstep(0.04, 0.5, density) * 0.9;
    gl_FragColor = vec4(deep * a, a);
    return;
  }
  // Light lies on the paper as a soft wash, the way light falls through tinted glass; a body (the sun) is solid.
  float wash = smoothstep(0.0, 1.0, density) * 0.3;
  float alpha = clamp(max(wash, smoothstep(0.25, 0.9, solid) * 0.96), 0.0, 1.0);
  gl_FragColor = vec4(colour * alpha, alpha);
}
`;

// The prism's six wavelengths and the joint back to red (LANGUAGE.md).
const RAMP = ["#ff647f", "#ffab4a", "#f6d75d", "#48c997", "#4f9fe6", "#9176e8", "#d070b8"].flatMap((hex) => {
  const value = parseInt(hex.slice(1), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
});

type Layer = {
  gl: WebGLRenderingContext;
  canvas: HTMLCanvasElement;
  uniforms: Record<string, WebGLUniformLocation | null>;
};

/** The browser makes the program ready beside the page where it can: waited for here, it held the page up as it opened. */
async function layer(canvas: HTMLCanvasElement): Promise<Layer | null> {
  const gl = canvas.getContext("webgl", { premultipliedAlpha: true, alpha: true, antialias: false });
  if (!gl) return null;
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return shader;
  };
  const vs = compile(gl.VERTEX_SHADER, VERTEX);
  const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT);
  const program = gl.createProgram()!;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  const beside = gl.getExtension("KHR_parallel_shader_compile");
  while (beside && !gl.isContextLost() && !gl.getProgramParameter(program, beside.COMPLETION_STATUS_KHR)) await new Promise((done) => window.setTimeout(done, 40));
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    if (!gl.isContextLost()) console.warn(gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(program));
    return null;
  }
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, "a_pos");
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  const names = ["u_res", "u_scale", "u_time", "u_count", "u_src", "u_hue", "u_box", "u_front", "u_rects", "u_rect", "u_ramp"];
  const uniforms = Object.fromEntries(names.map((name) => [name, gl.getUniformLocation(program, name)]));
  gl.uniform3fv(uniforms.u_ramp!, new Float32Array(RAMP));
  return { gl, canvas, uniforms };
}

function paint(target: Layer, drawn: Drawn[], time: number, rects: Float32Array, rectCount: number, front: boolean, pad: number, across: number) {
  const { gl, canvas, uniforms } = target;
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  if (!drawn.length || (front && !rectCount)) return;
  const src = new Float32Array(MAX_SOURCES * 4);
  const hue = new Float32Array(MAX_SOURCES * 4);
  const box = new Float32Array(MAX_SOURCES * 4);
  drawn.slice(0, MAX_SOURCES).forEach((source, index) => {
    src.set([source.x, source.y + pad, source.rx, source.ry], index * 4);
    hue.set([source.h0, source.h1, source.strength, source.flow], index * 4);
    if (source.box) box.set([...source.box, 0], index * 4);
  });
  gl.uniform2f(uniforms.u_res!, canvas.width, canvas.height);
  gl.uniform1f(uniforms.u_scale!, canvas.width / Math.max(1, across));
  gl.uniform1f(uniforms.u_time!, time);
  gl.uniform1i(uniforms.u_count!, Math.min(MAX_SOURCES, drawn.length));
  gl.uniform4fv(uniforms.u_src!, src);
  gl.uniform4fv(uniforms.u_hue!, hue);
  gl.uniform4fv(uniforms.u_box!, box);
  gl.uniform1i(uniforms.u_front!, front ? 1 : 0);
  gl.uniform1i(uniforms.u_rects!, rectCount);
  gl.uniform4fv(uniforms.u_rect!, rects);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

export function LightField() {
  const backRef = useRef<HTMLCanvasElement>(null);
  const frontRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let gone = false;
    let leave = () => {};
    const { current: under } = backRef;
    const { current: over } = frontRef;
    if (!under || !over) return;
    // One after the other: they are the same program, so the second is ready at once and neither waits behind the other.
    void (async () => {
      const back = await layer(under);
      const front = back && !gone ? await layer(over) : null;
      if (!gone && back) leave = draw(back, front);
    })();
    return () => {
      gone = true;
      leave();
    };
  }, []);

  return (
    <>
      <canvas ref={backRef} className="sp-light" data-layer="back" aria-hidden />
      <canvas ref={frontRef} className="sp-light" data-layer="front" aria-hidden />
    </>
  );
}

function draw(back: Layer, front: Layer | null) {
  document.documentElement.dataset.light = "on";

  let raf = 0;
  let last = performance.now();
  const started = last;
  const rects = new Float32Array(MAX_TEXT * 4);

  // The canvases lie on the page, not on the screen, and reach past the view
  // above and below: between two paints they scroll with what they light, so
  // a quick scroll never leaves colour behind where it was.
  let pad = 0;
  // Kept from the last time the window changed: asking on every frame would lay the page out for it.
  let across = 0;
  let clear = false;
  // Washes have no detail to lose: a third of the page's resolution, smoothed up, is enough and cheap.
  const size = () => {
    pad = Math.round(window.innerHeight * 0.4);
    across = 0;
    clear = false;
    // The ink layer is cut to the headings' boxes, so it keeps a finer edge.
    for (const [target, ratio] of [[back, 0.34], [front, 0.6]] as const) {
      if (!target) continue;
      across ||= target.canvas.clientWidth;
      target.canvas.style.height = `${window.innerHeight + pad * 2}px`;
      target.canvas.width = Math.round(window.innerWidth * ratio);
      target.canvas.height = Math.round((window.innerHeight + pad * 2) * ratio);
    }
  };
  const pin = (scrollY: number) => {
    for (const target of [back, front]) if (target) target.canvas.style.transform = `translate3d(0, ${scrollY - pad}px, 0)`;
  };

  const tick = (now: number) => {
    raf = 0;
    const dt = Math.min(64, now - last);
    last = now;
    const view = { width: window.innerWidth, height: window.innerHeight, scrollY: window.scrollY };
    const { drawn, moving } = frame(now, dt, view);
    // A page without light on it costs nothing to scroll.
    if (!drawn.length && clear) {
      if (moving) raf = requestAnimationFrame(tick);
      return;
    }
    clear = !drawn.length;
    const time = (now - started) / 1000;
    paint(back, drawn, time, rects, 0, false, pad, across);
    if (front) {
      let count = 0;
      for (const element of drawn.length ? document.querySelectorAll("[data-light-text]") : []) {
        if (count >= MAX_TEXT) break;
        const box = element.getBoundingClientRect();
        if (box.bottom < 0 || box.top > view.height) continue;
        rects.set([box.left, box.top + pad, box.width, box.height], count * 4);
        count += 1;
      }
      paint(front, drawn, time, rects, count, true, pad, across);
    }
    pin(view.scrollY);
    if (moving) raf = requestAnimationFrame(tick);
  };

  const start = () => {
    if (raf || document.hidden) return;
    last = performance.now();
    raf = requestAnimationFrame(tick);
  };

  size();
  const stop = onLight(start);
  const onResize = () => {
    size();
    start();
  };
  const onScroll = () => start();
  const onVisible = () => (document.hidden ? (cancelAnimationFrame(raf), (raf = 0)) : start());
  window.addEventListener("resize", onResize);
  window.addEventListener("scroll", onScroll, { passive: true });
  document.addEventListener("visibilitychange", onVisible);
  start();
  return () => {
    stop();
    cancelAnimationFrame(raf);
    window.removeEventListener("resize", onResize);
    window.removeEventListener("scroll", onScroll);
    document.removeEventListener("visibilitychange", onVisible);
    delete document.documentElement.dataset.light;
  };
}
