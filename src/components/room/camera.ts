import { CRT, IMG_H, IMG_W, PAD, ease, type Point } from "./constants";

/**
 * カメラ：部屋全体を映す状態（zoom = 0）と、テレビに寄った状態（zoom = 1）。
 * 「写真の画素 ↔ 画面の画素」の対応を求め、シェーダー（uMap）と DOM の位置合わせに使う。
 */

/** 拡大率 s（写真 1 画素 → canvas の画素数）と、画面の中心に来る写真上の点 */
type Cam = { s: number; cx: number; cy: number };
export type Box = { x: number; y: number; w: number; h: number };

/** 縦長の画面（スマホの縦持ち）か */
export const isPortrait = (vw: number, vh: number) => vw / vh < 0.8;

/**
 * 縦長で寄ったとき、ブラウン管とゲーム機を置ける範囲（css px、上端と下端）。
 * 上端は右上の設定の下、下端は実際に見えている高さ（visualViewport）から safe-area と余白を除いたところ。
 */
export type Avail = { top: number; bottom: number };

/** 縦長で寄ったとき：ゲーム機の幅（画面に対する割合と上限）、ブラウン管とゲーム機の間 */
const PAD_PORTRAIT_W = 0.98;
const PAD_PORTRAIT_MAX = 520;
const TV_PAD_GAP = 10;

export class Camera {
  /** canvas の大きさ（実画素） */
  width = 1;
  height = 1;
  dpr = 1;
  /** 画面の大きさ（css px） */
  vw = 1;
  vh = 1;
  /** 0 = 部屋, 1 = テレビに寄った状態 */
  zoom = 0;
  zoomTarget = 0;
  /** 画面の画素 → 写真の画素：[1/s, 1/s, 左上の x, 左上の y] */
  map: [number, number, number, number] = [1, 1, 0, 0];
  scale = 1;
  /** 寄ったときに、手前のゲーム機を置く場所（css px） */
  padBox: Box = { x: 0, y: 0, w: 0, h: 0 };
  /** 縦長で寄ったとき、ゲーム機の後ろに敷く暗がりの上端（css px） */
  shadeTop = 0;
  private roomCam: Cam = { s: 1, cx: 0, cy: 0 };
  private zoomCam: Cam = { s: 1, cx: 0, cy: 0 };

  get portrait() {
    return isPortrait(this.vw, this.vh);
  }

  /**
   * 画面の大きさが変わったら測り直す。
   * avail は縦長で寄ったときに使える範囲（省略時は画面全体）。
   */
  layout(vw: number, vh: number, devicePixelRatio: number, avail?: Avail) {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.dpr = dpr;
    this.vw = vw;
    this.vh = vh;
    this.width = Math.round(vw * dpr);
    this.height = Math.round(vh * dpr);
    const W = this.width;
    const H = this.height;
    const portrait = this.portrait;
    // 部屋：画面を覆うように拡大し、テレビを中心に置く
    const s = Math.max(W / IMG_W, H / IMG_H);
    const viewW = W / s;
    const viewH = H / s;
    this.roomCam = {
      s,
      cx: Math.min(Math.max(0.5 * IMG_W, viewW / 2), IMG_W - viewW / 2),
      cy: Math.min(Math.max(0.44 * IMG_H, viewH / 2), IMG_H - viewH / 2),
    };
    // 寄った状態：下に手前のゲーム機、残りの範囲にブラウン管をおさめる（css px で計算）
    const ar = (PAD[2] - PAD[0]) / (PAD[3] - PAD[1]);
    const crtW = CRT[2] - CRT[0];
    const crtH = CRT[3] - CRT[1];
    const cx = (CRT[0] + CRT[2]) / 2;
    if (portrait) {
      // スマホ：ブラウン管を上（右上の設定のすぐ下）に、ゲーム機を下に大きく。
      // ゲーム機の後ろには暗がりを敷き、部屋の中のゲーム機と二重に見えないようにする
      const top = avail?.top ?? 0;
      const bottom = avail?.bottom ?? vh;
      const pw = Math.min(vw * PAD_PORTRAIT_W, PAD_PORTRAIT_MAX);
      const ph = pw / ar;
      this.padBox = { x: (vw - pw) / 2, y: bottom - ph, w: pw, h: ph };
      // ブラウン管は画面の幅いっぱい。ゲーム機と重なるときは小さくして間を空ける
      const cs = Math.max(
        Math.min((vw * 1.02) / crtW, (this.padBox.y - TV_PAD_GAP - top) / crtH),
        0.01,
      );
      const cy = (CRT[1] + CRT[3]) / 2 - (top + (crtH * cs) / 2 - vh / 2) / cs;
      this.zoomCam = { s: cs * dpr, cx, cy };
      this.shadeTop = top + crtH * cs + 4;
    } else {
      // PC は手前に大きく引き寄せ、下端を少し画面の外に出す（手元にある感じ）
      const pw = Math.min(vw * 0.4, vh * 0.36 * ar, 760);
      const ph = pw / ar;
      this.padBox = { x: (vw - pw) / 2, y: vh + ph * 0.1 - ph, w: pw, h: ph };
      const top = vh * 0.04;
      const bottom = this.padBox.y - vh * 0.015;
      const zs = Math.min((vw * 0.92) / crtW, (bottom - top) / crtH) * dpr;
      const cy = (CRT[1] + CRT[3]) / 2 - (((top + bottom) / 2 - vh / 2) * dpr) / zs;
      this.zoomCam = { s: zs, cx, cy };
      this.shadeTop = vh;
    }
    this.updateMap();
  }

  /** zoom を目標へ近づける。演出オフのときはすぐに移る */
  step(dt: number, motion: boolean): boolean {
    const prev = this.zoom;
    const d = this.zoomTarget - this.zoom;
    if (motion) this.zoom += Math.sign(d) * Math.min(Math.abs(d), dt / 1.15);
    else this.zoom = this.zoomTarget;
    this.updateMap();
    return this.zoom !== prev;
  }

  private updateMap() {
    const e = ease(this.zoom);
    const a = this.roomCam;
    const b = this.zoomCam;
    const s = Math.exp(Math.log(a.s) * (1 - e) + Math.log(b.s) * e);
    // 拡大と移動を同時に行うと中心がずれて見えるので、寄る先を画面上で直線的に動かす
    const cx = a.cx + (b.cx - a.cx) * e;
    const cy = a.cy + (b.cy - a.cy) * e;
    this.map = [1 / s, 1 / s, cx - this.width / 2 / s, cy - this.height / 2 / s];
    this.scale = s;
  }

  /** 写真上の点 → 画面上の css px（今のカメラ） */
  toCss(x: number, y: number): Point {
    return [
      ((x - this.map[2]) * this.scale) / this.dpr,
      ((y - this.map[3]) * this.scale) / this.dpr,
    ];
  }

  /** 写真上の点 → canvas の画素（今のカメラ） */
  toDevice(x: number, y: number): Point {
    return [(x - this.map[2]) * this.scale, (y - this.map[3]) * this.scale];
  }

  /** 部屋全体を映しているときの、ゲーム機の位置（css px） */
  padInRoom(): Box {
    const c = this.roomCam;
    const ox = c.cx - this.width / 2 / c.s;
    const oy = c.cy - this.height / 2 / c.s;
    const cs = c.s / this.dpr;
    return {
      x: (PAD[0] - ox) * cs,
      y: (PAD[1] - oy) * cs,
      w: (PAD[2] - PAD[0]) * cs,
      h: (PAD[3] - PAD[1]) * cs,
    };
  }
}
