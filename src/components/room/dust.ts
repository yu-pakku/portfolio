import { rnd } from "./constants";

/**
 * 埃。テレビの前の空間をゆっくり漂い、テレビの光の円錐の中だけ見える。
 * 1 粒 = [x, y（写真の画素）, 大きさ, 明るさ] を data に詰め、シェーダー（DUST_*）が点として描く。
 */

export const DUST_COUNT = 170;

type Particle = { x: number; y: number; z: number; ph: number; sp: number };

export class Dust {
  readonly data = new Float32Array(DUST_COUNT * 4);
  private readonly ps: Particle[] = [];

  constructor() {
    for (let i = 0; i < DUST_COUNT; i++)
      this.ps.push({
        x: rnd(560, 1110),
        y: rnd(150, 760),
        z: Math.pow(Math.random(), 2.5),
        ph: rnd(0, 100),
        sp: rnd(0.6, 1.4),
      });
  }

  /**
   * @param t 経過秒
   * @param k テレビの明るさ（0..1）
   * @param motion 演出オフのときは漂わせない（光り方だけ変える）
   */
  step(t: number, dt: number, k: number, motion: boolean) {
    const d = this.data;
    for (let i = 0; i < DUST_COUNT; i++) {
      const p = this.ps[i];
      if (motion) {
        p.x +=
          (Math.sin(t * 0.13 * p.sp + p.ph) * 4 + Math.sin(t * 0.37 + p.ph * 2) * 2) * dt;
        p.y += (Math.cos(t * 0.11 * p.sp + p.ph) * 3 - 0.8) * dt;
      }
      if (p.y < 140) p.y = 770;
      if (p.x < 540) p.x = 1130;
      if (p.x > 1130) p.x = 540;
      const dx = (p.x - 836) / (120 + (p.y - 320) * 0.35 + p.z * 160);
      const dy = (p.y - 330) / 330;
      const cone =
        Math.exp(-dx * dx * 1.4) *
        Math.exp(-Math.max(0, -dy) * 3) *
        (1 - Math.min(1, Math.max(0, dy - 0.6) * 2));
      const tw = 0.7 + 0.3 * Math.sin(t * 1.7 + p.ph * 3);
      d[i * 4] = p.x;
      d[i * 4 + 1] = p.y;
      d[i * 4 + 2] = 1.2 + p.z * 6;
      d[i * 4 + 3] = cone * tw * (0.05 + k * 0.7) * (0.65 - p.z * 0.4);
    }
  }
}
