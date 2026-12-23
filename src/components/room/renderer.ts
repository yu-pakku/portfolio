import { DUST_COUNT } from "./dust";
import { DUST_FS, DUST_VS, ROOM_FS, ROOM_VS } from "./shaders";
import type { Images } from "./constants";

/**
 * WebGL2 の描画。シェーダー・テクスチャ・頂点を持ち、部屋と埃を描く。
 * コンテキストが失われたら dispose せずに捨て、復帰したら new し直す（engine.ts）。
 */

/** シェーダーの sampler 名 → テクスチャ。番号はこの順にテクスチャユニットへ割り当てる */
const TEXTURE_NAMES = [
  "uBase",
  "uBaseBlur",
  "uLOff",
  "uLOn",
  "uOut",
  "uOutBlur",
  "uMask",
  "uDepth",
  "uShelfE",
  "uSlotE",
  "uConA",
  "uScreen",
  "uDrops",
] as const;
type TextureName = (typeof TEXTURE_NAMES)[number];

/** 部屋のシェーダーに毎フレーム渡す値（意味は shaders.ts のコメントを参照） */
export type RoomUniforms = {
  map: readonly number[];
  t: number;
  k: number;
  screenOn: number;
  exposure: number;
  flash: number;
  rain: number;
  sway: number;
  tint: readonly number[];
  /** 画面のノイズ演出：種類（0 = なし）・進み具合 0..1・乱数の種・強さ */
  glitch: { type: number; p: number; seed: number; amp: number };
  empty: Float32Array;
  slotRects: Float32Array;
  slotEmpty: number;
  con: number;
  conAmt: number;
  hiRect: readonly number[];
  hiAmt: number;
  led: number;
  lines: number;
  maskAmt: number;
  car: readonly number[];
};

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type);
  if (!s) throw new Error("シェーダーを作れません");
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
    throw new Error(gl.getShaderInfoLog(s) ?? "");
  return s;
}

function link(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram();
  const v = compile(gl, gl.VERTEX_SHADER, vs);
  const f = compile(gl, gl.FRAGMENT_SHADER, fs);
  gl.attachShader(p, v);
  gl.attachShader(p, f);
  gl.linkProgram(p);
  gl.deleteShader(v);
  gl.deleteShader(f);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS))
    throw new Error(gl.getProgramInfoLog(p) ?? "");
  return p;
}

export class Renderer {
  private readonly room: WebGLProgram;
  private readonly dust: WebGLProgram;
  private readonly tri: WebGLBuffer;
  private readonly dbuf: WebGLBuffer;
  private readonly vaoRoom: WebGLVertexArrayObject;
  private readonly vaoDust: WebGLVertexArrayObject;
  private readonly tex = {} as Record<TextureName, WebGLTexture>;
  private readonly uRoom = new Map<string, WebGLUniformLocation | null>();
  private readonly uDust = new Map<string, WebGLUniformLocation | null>();
  private readonly px = new Uint8Array(4 * 25);

  constructor(
    private readonly gl: WebGL2RenderingContext,
    images: Images,
    screen: HTMLCanvasElement,
    drops: HTMLCanvasElement,
  ) {
    this.room = link(gl, ROOM_VS, ROOM_FS);
    this.dust = link(gl, DUST_VS, DUST_FS);

    // 画面全体を覆う 1 枚の三角形
    this.tri = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.tri);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 3, -1, -1, 3]),
      gl.STATIC_DRAW,
    );
    this.vaoRoom = gl.createVertexArray();
    gl.bindVertexArray(this.vaoRoom);
    const pLoc = gl.getAttribLocation(this.room, "p");
    gl.enableVertexAttribArray(pLoc);
    gl.vertexAttribPointer(pLoc, 2, gl.FLOAT, false, 0, 0);

    // 埃：1 粒 4 つの float
    this.dbuf = gl.createBuffer();
    this.vaoDust = gl.createVertexArray();
    gl.bindVertexArray(this.vaoDust);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.dbuf);
    gl.bufferData(gl.ARRAY_BUFFER, DUST_COUNT * 4 * 4, gl.DYNAMIC_DRAW);
    const aLoc = gl.getAttribLocation(this.dust, "a");
    gl.enableVertexAttribArray(aLoc);
    gl.vertexAttribPointer(aLoc, 4, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    const t = this.tex;
    t.uBase = this.texture(images.base, true);
    t.uBaseBlur = this.texture(images.baseBlur, true);
    t.uLOff = this.texture(images.lightOff);
    t.uLOn = this.texture(images.lightOn);
    t.uOut = this.texture(images.outside, true);
    t.uOutBlur = this.texture(images.outsideBlur);
    t.uMask = this.texture(images.masks);
    t.uDepth = this.texture(images.depth);
    t.uShelfE = this.texture(images.shelfEmpty, true);
    t.uSlotE = this.texture(images.slotEmpty, true);
    t.uConA = this.texture(images.conviewAtlas);
    t.uScreen = this.texture(screen);
    t.uDrops = this.texture(drops);
  }

  private texture(src: TexImageSource, mip = false): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_MIN_FILTER,
      mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  /** canvas の中身をテクスチャに送り直す（ブラウン管の画面・窓の水滴） */
  upload(name: "uScreen" | "uDrops", src: HTMLCanvasElement) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tex[name]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
  }

  private loc(
    p: WebGLProgram,
    cache: Map<string, WebGLUniformLocation | null>,
    n: string,
  ) {
    if (!cache.has(n)) cache.set(n, this.gl.getUniformLocation(p, n));
    return cache.get(n) ?? null;
  }

  /** 部屋を描く */
  drawRoom(width: number, height: number, u: RoomUniforms) {
    const gl = this.gl;
    const L = (n: string) => this.loc(this.room, this.uRoom, n);
    gl.viewport(0, 0, width, height);
    gl.disable(gl.BLEND);
    gl.useProgram(this.room);
    gl.bindVertexArray(this.vaoRoom);
    TEXTURE_NAMES.forEach((n, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, this.tex[n]);
      gl.uniform1i(L(n), i);
    });
    gl.uniform4fv(L("uMap"), u.map);
    gl.uniform2f(L("uRes"), width, height);
    gl.uniform1f(L("uT"), u.t);
    gl.uniform1f(L("uK"), u.k);
    gl.uniform1f(L("uScreenOn"), u.screenOn);
    gl.uniform1f(L("uExp"), u.exposure);
    gl.uniform1f(L("uFlash"), u.flash);
    gl.uniform1f(L("uRain"), u.rain);
    gl.uniform1f(L("uSway"), u.sway);
    gl.uniform3fv(L("uTint"), u.tint);
    gl.uniform1f(L("uGlitch"), u.glitch.type);
    gl.uniform1f(L("uGP"), u.glitch.p);
    gl.uniform1f(L("uGS"), u.glitch.seed);
    gl.uniform1f(L("uGI"), u.glitch.amp);
    gl.uniform1fv(L("uEmpty"), u.empty);
    gl.uniform4fv(L("uSlot"), u.slotRects);
    gl.uniform1f(L("uSlotEmpty"), u.slotEmpty);
    gl.uniform1f(L("uCon"), u.con);
    gl.uniform1f(L("uConAmt"), u.conAmt);
    gl.uniform4fv(L("uHi"), u.hiRect);
    gl.uniform1f(L("uHiAmt"), u.hiAmt);
    gl.uniform1f(L("uLed"), u.led);
    gl.uniform1f(L("uLines"), u.lines);
    gl.uniform1f(L("uMaskAmt"), u.maskAmt);
    gl.uniform4fv(L("uCar"), u.car);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /**
   * 描いた部屋の 5×5 画素の明るさ（r+g+b の平均）。x, y は canvas の画素（上が 0）。
   * 部屋を描いた直後、埃を重ねる前に呼ぶ。
   */
  readLum(x: number, y: number, height: number): number {
    const gl = this.gl;
    gl.readPixels(x - 2, height - y - 3, 5, 5, gl.RGBA, gl.UNSIGNED_BYTE, this.px);
    let v = 0;
    for (let i = 0; i < 25; i++)
      v += this.px[i * 4] + this.px[i * 4 + 1] + this.px[i * 4 + 2];
    return v / 75;
  }

  /** 埃を加算で重ねる */
  drawDust(
    data: Float32Array,
    map: readonly number[],
    width: number,
    height: number,
    scale: number,
    tint: readonly number[],
  ) {
    const gl = this.gl;
    const L = (n: string) => this.loc(this.dust, this.uDust, n);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.dbuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(this.dust);
    gl.bindVertexArray(this.vaoDust);
    gl.uniform4fv(L("uMap"), map);
    gl.uniform2f(L("uRes"), width, height);
    gl.uniform1f(L("uScale"), scale);
    gl.uniform3fv(L("uTint"), tint);
    gl.drawArrays(gl.POINTS, 0, DUST_COUNT);
  }

  /** GPU の資源を片付ける（コンテキストが生きているとき） */
  dispose() {
    const gl = this.gl;
    for (const n of TEXTURE_NAMES) gl.deleteTexture(this.tex[n]);
    gl.deleteBuffer(this.tri);
    gl.deleteBuffer(this.dbuf);
    gl.deleteVertexArray(this.vaoRoom);
    gl.deleteVertexArray(this.vaoDust);
    gl.deleteProgram(this.room);
    gl.deleteProgram(this.dust);
  }
}
