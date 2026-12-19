import { rnd } from "./constants";

/**
 * 窓の外を通る車の光と、遠雷。
 * 車：数秒〜20 数秒おきに、窓の外を左右どちらかへ通る（3 台に 1 台ほどはテールランプの赤）。
 * 遠雷：1〜2 分おきに窓の近くが一瞬明るくなり、数秒遅れて低い音が鳴る。
 */

type Car = { t: number; dur: number; dir: 1 | -1; red: boolean };

export type WeatherSounds = {
  car: (dur: number) => void;
  thunder: (delay: number) => void;
};

export class Weather {
  /** 雷の明るさ（0..1） */
  flash = 0;
  private car: Car | null = null;
  private nextCar = rnd(4, 10);
  private nextFlash = rnd(35, 70);
  /** [時刻（秒）, 明るさ] の並び。稲光は 3 回またたく */
  private flashSeq: [number, number][] = [];

  constructor(private readonly sounds: WeatherSounds) {}

  /** 演出オフのときは呼ばない（車も雷も止まる） */
  step(dt: number, nowSec: number) {
    this.nextCar -= dt;
    if (!this.car && this.nextCar < 0) {
      this.car = {
        t: 0,
        dur: rnd(3.5, 6.5),
        dir: Math.random() < 0.5 ? 1 : -1,
        red: Math.random() < 0.35,
      };
      this.sounds.car(this.car.dur);
    }
    if (this.car) {
      this.car.t += dt;
      if (this.car.t > this.car.dur) {
        this.car = null;
        this.nextCar = rnd(9, 26);
      }
    }
    this.nextFlash -= dt;
    if (this.nextFlash < 0) {
      this.nextFlash = rnd(50, 130);
      const s = nowSec;
      this.flashSeq = [
        [s, 0.9],
        [s + 0.09, 0.15],
        [s + 0.18, 0.6],
        [s + 0.32, 0],
      ];
      this.sounds.thunder(rnd(2, 5));
    }
    let f = 0;
    const seq = this.flashSeq;
    for (let i = 0; i < seq.length - 1; i++)
      if (nowSec >= seq[i][0] && nowSec < seq[i + 1][0]) f = seq[i][1];
    this.flash += (f - this.flash) * Math.min(1, dt * 30);
  }

  /** シェーダーの uCar（x: 位置 0..1, y: 向き, z: 強さ, w: 赤いか） */
  carUniform(): [number, number, number, number] {
    const car = this.car;
    if (!car) return [0, 1, 0, 0];
    const cp = Math.min(1, car.t / car.dur);
    return [
      car.dir > 0 ? cp : 1 - cp,
      car.dir,
      Math.sin(cp * Math.PI) * 0.9,
      car.red ? 1 : 0,
    ];
  }
}
