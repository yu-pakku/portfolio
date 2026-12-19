import type { Camera } from "./camera";
import {
  CON_CART,
  cartRect,
  cartUrl,
  center,
  clamp01,
  conviewUrl,
  ease,
  lerp,
} from "./constants";

/**
 * 棚とゲーム機の間を飛ぶカセット。飛んでいる間だけ、厚みのある箱（CSS 3D）を写真の上に出す。
 * 経路：棚から手前に引き出す → 弧を描いてゲーム機の上へ → まっすぐ下に押し込む（'out' はその逆再生）。
 * 位置は毎フレーム transform で直接書く。
 */

export type FlightElements = {
  root: HTMLElement;
  box: HTMLElement;
  /** 棚に立っているときの面 */
  faceA: HTMLImageElement;
  /** ゲーム機に差さっているときの面（横向き） */
  faceC: HTMLImageElement;
  /** 四方の側面（左・右・上・下） */
  sides: readonly [HTMLElement, HTMLElement, HTMLElement, HTMLElement];
  back: HTMLElement;
};

/** 'in' = 棚 → ゲーム機 / 'out' = ゲーム機 → 棚 */
export type FlightDir = "in" | "out";

type Flight = { t0: number; dur: number; i: number; dir: FlightDir; done?: () => void };

/** 明るさの比（部屋で実際に描いた明るさ ÷ 写真のままの明るさ） */
export type LightRatio = { shelf: number; con: number };

export class CartFlight {
  private flight: Flight | null = null;

  constructor(
    private readonly el: FlightElements,
    private readonly cam: Camera,
    private readonly ratio: LightRatio,
  ) {}

  /** 飛んでいるカセットの番号（飛んでいなければ -1） */
  get index() {
    return this.flight ? this.flight.i : -1;
  }

  fly(i: number, dir: FlightDir, motion: boolean, now: number, done?: () => void) {
    this.el.faceA.src = cartUrl(i);
    this.el.faceC.src = conviewUrl(i);
    this.flight = {
      t0: now,
      dur: motion ? (dir === "in" ? 1250 : 1050) : 1,
      i,
      dir,
      done,
    };
    this.el.root.style.display = "block";
    this.step(now);
  }

  /** 飛行を取りやめる（アンマウント時） */
  cancel() {
    this.flight = null;
    this.el.root.style.display = "none";
  }

  step(now: number) {
    const f = this.flight;
    if (!f) return;
    const { box, faceA, faceC, sides, back, root } = this.el;
    const cam = this.cam;
    const u = Math.min(1, (now - f.t0) / f.dur);
    const p = f.dir === "in" ? u : 1 - u; // 0 = 棚, 1 = ゲーム機
    const sr = cartRect(f.i);
    const [sx0, sy0] = center(sr);
    const [cx1, cy1] = center(CON_CART);
    // 大きさ：棚では縦長（写真のまま）、ゲーム機では横向きに差さった面に合わせる
    const w0 = sr[2] - sr[0];
    const h0 = sr[3] - sr[1];
    const w1 = CON_CART[3] - CON_CART[1];
    const h1 = CON_CART[2] - CON_CART[0];
    const fe = ease(clamp01((p - 0.12) / 0.7)); // 飛んでいる区間
    const push = clamp01((p - 0.82) / 0.18); // 最後に押し込む区間
    // 手前に来るぶん大きく
    const near = Math.sin(fe * Math.PI) * 0.14 + Math.min(1, p / 0.12) * 0.06 * (1 - fe);
    const w = lerp(w0, w1, fe) * (1 + near);
    const h = lerp(h0, h1, fe) * (1 + near);
    // 経路：棚から手前に引き出す → 弧を描いてゲーム機の上へ → まっすぐ下に押し込む
    const lift = Math.min(1, p / 0.12);
    const x = lerp(sx0, cx1, fe);
    let y = lerp(sy0 + lift * 6, cy1 - 26, fe) - Math.sin(fe * Math.PI) * 38;
    if (p > 0.82)
      y = lerp(cy1 - 26, cy1, ease(push)) + (push > 0.92 ? (1 - push) * 18 : 0);
    const rz = -90 * ease(clamp01((p - 0.2) / 0.5));
    const rx = Math.sin(fe * Math.PI) * 24;
    const ry = Math.sin(fe * Math.PI * 2) * 10;
    const [px, py] = cam.toCss(x, y);
    const cs = cam.scale / cam.dpr;
    const W2 = w * cs;
    const H2 = h * cs;
    const th = 9 * cs * (1 + near);
    root.style.transform = `translate(${px}px,${py}px)`;
    box.style.width = `${W2}px`;
    box.style.height = `${H2}px`;
    box.style.transform = `translate(${-W2 / 2}px,${-H2 / 2}px) rotateZ(${rz}deg) rotateX(${rx}deg) rotateY(${ry}deg)`;
    // 厚み（四方の側面）
    sides[0].style.cssText = `left:0;top:0;width:${th}px;height:${H2}px;transform-origin:0 50%;transform:rotateY(90deg)`;
    sides[1].style.cssText = `right:0;top:0;width:${th}px;height:${H2}px;transform-origin:100% 50%;transform:rotateY(-90deg)`;
    sides[2].style.cssText = `left:0;top:0;width:${W2}px;height:${th}px;transform-origin:50% 0;transform:rotateX(-90deg)`;
    sides[3].style.cssText = `left:0;bottom:0;width:${W2}px;height:${th}px;transform-origin:50% 100%;transform:rotateX(90deg)`;
    back.style.transform = `translateZ(${-th}px)`;
    // 面の見た目：棚の写真 → ゲーム機に差さった写真へ、回っている途中で入れ替える
    const cf = clamp01((p - 0.45) / 0.3);
    faceC.style.opacity = String(cf);
    faceA.style.opacity = String(1 - cf * 0.9);
    faceC.style.width = `${H2}px`;
    faceC.style.height = `${W2}px`;
    faceC.style.left = `${(W2 - H2) / 2}px`;
    faceC.style.top = `${(H2 - W2) / 2}px`;
    // 明るさを部屋の照明に合わせ、手前に来るほど影を濃く
    const L = lerp(this.ratio.shelf, this.ratio.con, ease(clamp01((p - 0.1) / 0.8)));
    root.style.filter = `brightness(${L.toFixed(3)}) drop-shadow(0 ${(6 + near * 40) * cs}px ${(4 + near * 30) * cs}px rgba(0,0,0,${0.35 + near}))`;
    if (u >= 1) {
      const d = f.done;
      this.flight = null;
      root.style.display = "none";
      d?.();
    }
  }
}
