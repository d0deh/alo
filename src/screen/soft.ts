import type {Colours, Line, Swing} from './cord.ts';

/** Draws the cord as a round, soft tube on two enamel surfaces, under a broad light from above. Units are CSS pixels; z comes out of the screen. */
const FLOATS = 8, ACROSS = 9, CAP = 5;
const TUBE = 0, ON_GROUND = 1, ON_CORD = 2;

const BORDER = `
uniform vec2 size; uniform float seam; uniform vec3 swing; uniform float density;
uniform vec3 farInk, nearInk, farGround, nearGround;
float nearSide(vec2 p) { return clamp((p.y - seam - swing.x * sin(3.14159 * clamp(p.x / size.x, 0., 1.)) * sin(p.x * swing.y - swing.z)) * density + .5, 0., 1.); }
vec4 seen(vec3 light) { return vec4(pow(light, vec3(1. / 2.2)), 1); }`;
const SHAPE = `#version 300 es
precision highp float;
in vec3 a, b, ta, tb; in vec2 ra, rb, corner;
uniform vec2 size; uniform int part;
out vec3 place, normal; out float across, high;
void main() {
  vec3 p = mix(a, b, corner.x), t = normalize(mix(ta, tb, corner.x)); vec2 r = mix(ra, rb, corner.x);
  vec2 along = length(t.xy) > .02 ? normalize(t.xy) : vec2(1, 0);
  vec3 side = vec3(-along.y, along.x, 0), up = cross(t, side); up *= up.z < 0. ? -1. : 1.;
  across = corner.y; high = p.z - r.x;
  vec3 n = side * sin(across * 1.5708) + up * cos(across * 1.5708);
  place = p + n * r.x; normal = n - t * r.y;
  // The higher the cord, the wider and fainter its shadow, and the further from it.
  if (part == ${ON_GROUND}) place = vec3(p.xy + side.xy * across * r.x * (1.55 + .05 * high) + vec2(.16, .3) * (r.x + high), .1);
  // Where the cord lies on itself, just under the upper strand.
  if (part == ${ON_CORD}) place = vec3(p.xy + side.xy * across * r.x * 1.8 + vec2(.1, .25) * r.x, p.z - r.x * .9);
  gl_Position = vec4((place.xy / size * 2. - 1.) * vec2(1, -1), -place.z / 400., 1);
}`;
const SKIN = `#version 300 es
precision highp float; precision highp int;
in vec3 place, normal; in float across, high;
uniform int part;${BORDER}
out vec4 colour;
const vec3 light = vec3(-.25, -.48, .84);
void main() {
  float near = nearSide(place.xy);
  vec3 ground = mix(farGround, nearGround, near);
  float soft = 1. - smoothstep(.1, 1., abs(across));
  if (part == ${ON_GROUND}) { colour = seen(ground * mix(vec3(1), mix(vec3(.3), ground, .35), soft * .5 / (1. + high * .03))); return; }
  vec3 n = normalize(normal), ink = mix(farInk, nearInk, near);
  // Soft material glows in its own colour where it is shaded.
  if (part == ${ON_CORD}) { colour = vec4(mix(vec3(1), .4 + .4 * ink / max(ink.r, max(ink.g, ink.b)), soft * .72 * smoothstep(2., 11., high)), 1); return; }
  float lit = smoothstep(-.35, .95, dot(n, light));
  // The colour of the cord never changes, only how much light it gets, and what the enamel throws back from below.
  vec3 body = ink * mix(.4 + .16 * ink / max(ink.r, max(ink.g, ink.b)), vec3(1.04), lit) + ground * .09 * smoothstep(.0, 1., dot(n, vec3(.2, .9, .1)));
  float sheen = pow(max(0., dot(n, normalize(light + vec3(0, 0, 1)))), 9.);
  // The sheen takes the cord's colour, or a deep one would look dusty. A pale one needs less, or it would turn white.
  colour = seen(body + (ink * .8 + .06) * (.3 - .1 * ink.g) * sheen);
}`;
const SHEET = `#version 300 es
in vec2 corner; void main() { gl_Position = vec4(corner * 2. - 1., .999, 1); }`;
const ENAMEL = `#version 300 es
precision highp float;${BORDER}
out vec4 colour;
void main() { colour = seen(mix(farGround, nearGround, nearSide(vec2(gl_FragCoord.x, size.y * density - gl_FragCoord.y) / density))); }`;

const linear = (hex: string) => [1, 3, 5].map(at => (parseInt(hex.slice(at, at + 2), 16) / 255) ** 2.2);

export class Soft {
  private readonly gl: WebGL2RenderingContext;
  private readonly tube: Program;
  private readonly ground: Program;
  private readonly samples: WebGLBuffer;
  private readonly tubes: WebGLVertexArrayObject;
  private readonly sheet: WebGLVertexArrayObject;
  private data = new Float32Array(FLOATS * 2048);
  private width = 0; private height = 0; private density = 1;

  /** Null where the graphics are missing, or done by the processor. */
  static on(canvas: HTMLCanvasElement, any: boolean): Soft | null {
    const gl = canvas.getContext('webgl2', {alpha: false, antialias: true, stencil: true, failIfMajorPerformanceCaveat: !any, powerPreference: 'low-power'});
    try { return gl && new Soft(gl); } catch (problem) { if (import.meta.env.DEV) console.error(problem); return null; }
  }

  private constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.tube = program(gl, SHAPE, SKIN); this.ground = program(gl, SHEET, ENAMEL);
    this.samples = gl.createBuffer();
    this.tubes = gl.createVertexArray(); gl.bindVertexArray(this.tubes);
    const strip = Array.from({length: ACROSS}, (_, i) => [0, 1].flatMap(along => [along, i / (ACROSS - 1) * 2 - 1])).flat();
    corners(gl, this.tube.id, strip);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.samples);
    for (const [name, count, at] of [['a', 3, 0], ['ta', 3, 3], ['ra', 2, 6], ['b', 3, 8], ['tb', 3, 11], ['rb', 2, 14]] as const) {
      const slot = gl.getAttribLocation(this.tube.id, name);
      gl.enableVertexAttribArray(slot); gl.vertexAttribPointer(slot, count, gl.FLOAT, false, FLOATS * 4, at * 4); gl.vertexAttribDivisor(slot, 1);
    }
    this.sheet = gl.createVertexArray(); gl.bindVertexArray(this.sheet);
    corners(gl, this.ground.id, [0, 0, 1, 0, 0, 1, 1, 1]);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.enable(gl.STENCIL_TEST);
    this.room();
  }

  /** Gives the graphics back. */
  end() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }

  private room() { this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.samples); this.gl.bufferData(this.gl.ARRAY_BUFFER, this.data.byteLength, this.gl.DYNAMIC_DRAW); }

  fit(width: number, height: number, density: number) {
    this.width = width; this.height = height; this.density = density;
    this.gl.viewport(0, 0, this.gl.drawingBufferWidth, this.gl.drawingBufferHeight);
  }

  draw(seam: number, colours: Colours, lines: readonly Line[], radius: number, swing?: Swing) {
    const {gl, tube, ground} = this, count = this.fill(lines, radius);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.samples); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, count * FLOATS);
    for (const {id, at} of [tube, ground]) {
      gl.useProgram(id);
      gl.uniform2f(at('size'), this.width, this.height); gl.uniform1f(at('seam'), seam); gl.uniform1f(at('density'), this.density);
      gl.uniform3f(at('swing'), swing?.by ?? 0, swing ? 2 * Math.PI / swing.length : 0, swing?.phase ?? 0);
      gl.uniform3fv(at('farInk'), linear(colours.far.ink)); gl.uniform3fv(at('nearInk'), linear(colours.near.ink));
      gl.uniform3fv(at('farGround'), linear(colours.far.ground)); gl.uniform3fv(at('nearGround'), linear(colours.near.ground));
    }
    gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT); gl.stencilFunc(gl.ALWAYS, 1, 1); gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    gl.bindVertexArray(this.sheet); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    // Nothing of the name is written yet.
    if (count < 2) return;
    gl.useProgram(tube.id); gl.bindVertexArray(this.tubes);
    const pass = (part: number) => { gl.uniform1i(tube.at('part'), part); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, ACROSS * 2, count - 1); };
    // Where shadows overlap, the darkest counts, so a wound cord does not lie on a black patch.
    gl.depthMask(false); gl.enable(gl.BLEND); gl.blendEquation(gl.MIN); pass(ON_GROUND);
    gl.disable(gl.BLEND); gl.depthMask(true); gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE); pass(TUBE);
    // Only on the cord: the ground has its shadow already.
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP); gl.stencilFunc(gl.EQUAL, 1, 1);
    gl.depthMask(false); gl.enable(gl.BLEND); gl.blendEquation(gl.FUNC_ADD); gl.blendFunc(gl.DST_COLOR, gl.ZERO); pass(ON_CORD);
    gl.disable(gl.BLEND);
  }

  /** Every point with its direction and thickness. Both ends are rounded off to nothing, so the step to the next line is not seen. */
  private fill(lines: readonly Line[], radius: number): number {
    let total = 0;
    for (const line of lines) total += line.length / 3 + 2 * CAP;
    if (this.data.length < total * FLOATS) { this.data = new Float32Array(total * FLOATS * 2); this.room(); }
    const {data} = this;
    let n = 0;
    const put = (x: number, y: number, z: number, tx: number, ty: number, tz: number, r: number, slope: number) => { const at = n++ * FLOATS; data[at] = x; data[at + 1] = y; data[at + 2] = z + radius; data[at + 3] = tx; data[at + 4] = ty; data[at + 5] = tz; data[at + 6] = r; data[at + 7] = slope; };
    for (const line of lines) {
      const last = line.length - 3;
      if (last < 3) continue;
      for (let i = 0; i <= last; i += 3) {
        const from = Math.max(0, i - 3), to = Math.min(last, i + 3);
        let tx = line[to]! - line[from]!, ty = line[to + 1]! - line[from + 1]!, tz = line[to + 2]! - line[from + 2]!;
        const length = Math.hypot(tx, ty, tz) || 1; tx /= length; ty /= length; tz /= length;
        const x = line[i]!, y = line[i + 1]!, z = line[i + 2]!, end = i === 0 ? -1 : i === last ? 1 : 0;
        const cap = (k: number) => { const angle = k / CAP * Math.PI / 2, out = Math.sin(angle) * radius * end; put(x + tx * out, y + ty * out, z + tz * out, tx, ty, tz, Math.cos(angle) * radius, -end * Math.min(20, Math.tan(Math.min(1.52, angle)))); };
        if (end < 0) for (let k = CAP; k > 0; k--) cap(k);
        put(x, y, z, tx, ty, tz, radius, 0);
        if (end > 0) for (let k = 1; k <= CAP; k++) cap(k);
      }
    }
    return n;
  }
}

type Program = {id: WebGLProgram; at: (name: string) => WebGLUniformLocation | null};
function program(gl: WebGL2RenderingContext, vertex: string, fragment: string): Program {
  const id = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(id, shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader');
  }
  gl.linkProgram(id);
  if (!gl.getProgramParameter(id, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(id) ?? 'program');
  const known = new Map<string, WebGLUniformLocation | null>();
  return {id, at: name => { if (!known.has(name)) known.set(name, gl.getUniformLocation(id, name)); return known.get(name)!; }};
}
function corners(gl: WebGL2RenderingContext, id: WebGLProgram, values: number[]) {
  const slot = gl.getAttribLocation(id, 'corner');
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(values), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(slot); gl.vertexAttribPointer(slot, 2, gl.FLOAT, false, 0, 0);
}
