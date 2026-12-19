import { make2d } from "./canvas";
import { rnd } from "./constants";

/**
 * 窓の水滴。窓の外の画像（340×410）の 2 倍の解像度の canvas に、
 * 水滴の法線を色（r, g = 傾き、a = 水滴の濃さ）として描く。シェーダーがこれで外の景色を屈折させる。
 * - mist：細かい霧粒。流れた水滴の跡は拭われ、通ったあとに小さな粒が残る
 * - drops：大きな水滴。しばらく留まってから流れ落ち、ぶつかると 1 つにまとまる
 */

const DW = 680;
const DH = 820;
const MAX_DROPS = 120;

type Drop = {
  x: number;
  y: number;
  r: number;
  vy: number;
  hold: number;
  trail: number;
  wob: number;
  dead?: boolean;
};

/** 1 粒の水滴の形（法線を色にした丸） */
function makeSprite(): HTMLCanvasElement {
  const s = 64;
  const [c, g] = make2d(s, s);
  const im = g.createImageData(s, s);
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) {
      const dx = (x + 0.5 - s / 2) / (s / 2);
      const dy = (y + 0.5 - s / 2) / (s / 2);
      const r = Math.hypot(dx, dy);
      const i = (y * s + x) * 4;
      if (r > 1) continue;
      im.data[i] = 128 + dx * 127;
      im.data[i + 1] = 128 + dy * 127;
      im.data[i + 2] = 255;
      im.data[i + 3] = Math.min(1, (1 - r) * 6) * 255;
    }
  g.putImageData(im, 0, 0);
  return c;
}

export class WindowDrops {
  /** テクスチャとして送る canvas */
  readonly canvas: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D;
  private readonly mg: CanvasRenderingContext2D;
  private readonly mist: HTMLCanvasElement;
  private readonly sprite = makeSprite();
  private drops: Drop[] = [];

  constructor() {
    [this.canvas, this.g] = make2d(DW, DH);
    [this.mist, this.mg] = make2d(DW, DH);
    this.fillMist();
    for (let i = 0; i < 80; i++) this.spawn();
  }

  private fillMist() {
    this.mg.clearRect(0, 0, DW, DH);
    for (let i = 0; i < 4200; i++) {
      const r = Math.pow(Math.random(), 3) * 4 + 0.7;
      this.mg.drawImage(this.sprite, rnd(0, DW) - r, rnd(0, DH) - r, r * 2, r * 2.15);
    }
  }

  private spawn(y?: number) {
    this.drops.push({
      x: rnd(0, DW),
      y: y ?? rnd(0, DH * 0.9),
      r: Math.pow(Math.random(), 2) * 12 + 4.5,
      vy: 0,
      hold: rnd(0.2, 4),
      trail: 0,
      wob: Math.random() * 10,
    });
  }

  /** dt 秒だけ進める（演出オフのときは呼ばない） */
  step(dt: number) {
    const mg = this.mg;
    if (Math.random() < dt * 3.4) this.spawn(rnd(-10, DH * 0.7));
    if (Math.random() < dt * 9) {
      const r = Math.pow(Math.random(), 3) * 3 + 0.6;
      mg.drawImage(this.sprite, rnd(0, DW) - r, rnd(0, DH) - r, r * 2, r * 2.15);
    }
    for (const d of this.drops) {
      if (d.hold > 0) {
        d.hold -= dt;
        if (d.r < 6.5 && Math.random() < dt * 0.08) d.hold += rnd(1, 3);
        continue;
      }
      const grav = 30 + d.r * 22;
      d.vy = Math.min(d.vy + grav * dt * (d.r > 6 ? 1 : 0.25), 40 + d.r * 26);
      if (Math.random() < dt * (d.r > 8 ? 0.2 : 1.1)) {
        d.hold = rnd(0.15, 1.8) * (d.r > 8 ? 0.3 : 1);
        d.vy *= 0.2;
      }
      d.y += d.vy * dt;
      d.x += Math.sin(d.y * 0.05 + d.wob) * 0.25;
      // 流れた跡は霧が拭われる
      mg.save();
      mg.globalCompositeOperation = "destination-out";
      mg.beginPath();
      mg.ellipse(d.x, d.y, d.r * 0.8, d.r, 0, 0, 6.3);
      mg.fill();
      mg.restore();
      // 通ったあとに小さな粒を残す
      d.trail += d.vy * dt;
      if (d.trail > d.r * 1.6) {
        d.trail = 0;
        const r = d.r * rnd(0.14, 0.3);
        mg.drawImage(
          this.sprite,
          d.x - r + rnd(-1, 1),
          d.y - d.r * 1.4 - r,
          r * 2,
          r * 2.3,
        );
        d.r = Math.max(2.5, d.r - r * 0.08);
      }
    }
    // 近い水滴どうしはまとまる
    const drops = this.drops;
    drops.sort((a, b) => a.y - b.y);
    for (let i = 0; i < drops.length; i++)
      for (let j = i + 1; j < drops.length; j++) {
        const a = drops[i];
        const b = drops[j];
        if (b.y - a.y > 30) break;
        if (!a.dead && !b.dead && Math.hypot(a.x - b.x, a.y - b.y) < (a.r + b.r) * 0.75) {
          const big = a.r >= b.r ? a : b;
          const sm = big === a ? b : a;
          big.r = Math.min(16, Math.sqrt(big.r * big.r + sm.r * sm.r * 0.8));
          big.hold = Math.min(big.hold, 0.05);
          sm.dead = true;
        }
      }
    this.drops = drops.filter((d) => !d.dead && d.y < DH + 30);
    if (this.drops.length > MAX_DROPS)
      this.drops.splice(0, this.drops.length - MAX_DROPS);
  }

  /** 霧と水滴を canvas に描く（このあとテクスチャに送る） */
  draw() {
    const g = this.g;
    g.clearRect(0, 0, DW, DH);
    g.drawImage(this.mist, 0, 0);
    for (const d of this.drops) {
      const s = 1 + Math.min(d.vy / 260, 0.35);
      g.drawImage(this.sprite, d.x - d.r, d.y - d.r * s, d.r * 2, d.r * 2 * s);
    }
  }
}
