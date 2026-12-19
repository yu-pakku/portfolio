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
 * 縦長で寄ったとき、ブラウン管とゲーム機を収める範囲（css px、上端と下端）。
 * 実際に見えている高さ（visualViewport）から、右上の設定と下の safe-area を除いたもの。
 */
export type Avail = { top: number; bottom: number };

/** 寄ったときのゲーム機は、部屋の中のゲーム機を少し大きく（PAD_GROW 倍）して描く */
const PAD_GROW = 1.08;
/** 大きくしたぶんを、上へ 3 割・下へ 7 割に振り分ける */
const PAD_GROW_UP = 0.3;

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
    // PC は手前に大きく引き寄せ、下端を少し画面の外に出す（手元にある感じ）
    let pw = portrait ? vw * 0.9 : Math.min(vw * 0.4, vh * 0.36 * ar);
    pw = Math.min(pw, 760);
    const ph = pw / ar;
    const pBottom = portrait ? vh * 0.03 : -ph * 0.1;
    this.padBox = { x: (vw - pw) / 2, y: vh - pBottom - ph, w: pw, h: ph };
    const top = portrait ? vh * 0.1 : vh * 0.04;
    const bottom = this.padBox.y - (portrait ? vh * 0.03 : vh * 0.015);
    const aw = vw * (portrait ? 1 : 0.92);
    const ah = bottom - top;
    const crtW = CRT[2] - CRT[0];
    const crtH = CRT[3] - CRT[1];
    const cxI = (CRT[0] + CRT[2]) / 2;
    let zs: number;
    let cyI: number;
    if (portrait) {
      // スマホ：ブラウン管を画面の幅いっぱいに。ゲーム機は部屋の中の位置のまま少しだけ手前に（二重に見えないように）
      // ただし、ブラウン管の上端からゲーム機の下端までが、見えている高さに収まらないときは小さくする
      const padH = PAD[3] - PAD[1];
      const padW = PAD[2] - PAD[0];
      const padTopI = PAD[1] - padH * (PAD_GROW - 1) * PAD_GROW_UP;
      const padBottomI = padTopI + padH * PAD_GROW;
      const groupH = padBottomI - CRT[1];
      const aTop = avail?.top ?? 0;
      const aBottom = avail?.bottom ?? vh;
      const byWidth = (vw * 1.02) / crtW;
      const byHeight = Math.max(aBottom - aTop, 1) / groupH;
      let cs: number;
      let cx = cxI;
      if (byHeight < byWidth) {
        // 高さで決まるとき：まとまりを左右中央、縦は使える範囲の中央に
        cs = byHeight;
        const padLI = PAD[0] - (padW * (PAD_GROW - 1)) / 2;
        const padRI = padLI + padW * PAD_GROW;
        cx = (Math.min(CRT[0], padLI) + Math.max(CRT[2], padRI)) / 2;
        cyI = (CRT[1] + padBottomI) / 2 - ((aTop + aBottom) / 2 - vh / 2) / cs;
      } else {
        cs = byWidth;
        // 今までどおりブラウン管の上端を top に。ただしゲーム機が範囲の下にはみ出すなら上げる
        const crtTop = Math.max(Math.min(top, aBottom - groupH * cs), aTop);
        cyI = (CRT[1] + CRT[3]) / 2 - (crtTop + (crtH * cs) / 2 - vh / 2) / cs;
      }
      zs = cs * dpr;
      const ox = cx - W / 2 / zs;
      const oy = cyI - H / 2 / zs;
      this.padBox = {
        x: (PAD[0] - ox) * cs - (padW * cs * (PAD_GROW - 1)) / 2,
        y: (padTopI - oy) * cs,
        w: padW * cs * PAD_GROW,
        h: padH * cs * PAD_GROW,
      };
      this.zoomCam = { s: zs, cx, cy: cyI };
    } else {
      zs = Math.min(aw / crtW, ah / crtH) * dpr;
      cyI = (CRT[1] + CRT[3]) / 2 - (((top + bottom) / 2 - vh / 2) * dpr) / zs;
      this.zoomCam = { s: zs, cx: cxI, cy: cyI };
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
