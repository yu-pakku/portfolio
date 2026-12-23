import { GLITCH_FIRST, GLITCH_INTERVAL, GLITCH_MIX, GLITCH_WAIT, rnd } from "./constants";

/**
 * ブラウン管のノイズ演出（試作の「4・5・6・7・8 ミックス」）。
 * 数秒ごとに1回、画面の映像を乱す。乱れ方そのものはシェーダー（shaders.ts の uGlitch）が描き、
 * ここでは「いつ・どの種類を・どのくらいの長さで」を決める。
 */

/** シェーダーの種類（uGlitch の値） */
const SHADER = {
  /** 色ずれ明滅 */
  colorSplit: 4,
  /** ビリッ（全体が震え、白い線が走る） */
  zap: 5,
  /** ビリッ＋細い裂け */
  tear: 6,
} as const;

type Kind = keyof typeof GLITCH_MIX;
const KINDS = Object.keys(GLITCH_MIX) as Kind[];

export type GlitchHooks = {
  /** ms ミリ秒後に fn（片付けはエンジンが受け持つ） */
  after: (ms: number, fn: () => void) => void;
  /** 「ビリッ」の音（sec 秒、strong = 強い） */
  zap: (sec: number, strong: boolean) => void;
};

export class Glitch {
  /** 今の乱れ：シェーダーの種類（0 = なし）・始まった時刻・長さ（ms）・乱数の種・強さ */
  type = 0;
  t0 = 0;
  dur = 0;
  seed = 0;
  amp = 1;
  private next: number;
  /** 止めたら増やす。それより前に予約した乱れは起こさない */
  private gen = 0;

  constructor(
    private readonly hooks: GlitchHooks,
    now = performance.now(),
  ) {
    this.next = now + GLITCH_FIRST;
  }

  /**
   * 毎フレーム呼ぶ。onAir = 起こしてよい状態か（画面が映っていて、演出中でなく、MOTION がオン）。
   * 起こしてはいけない状態になったら、続きの乱れも含めてすぐに止める。
   */
  step(now: number, onAir: boolean) {
    if (this.type && now - this.t0 > this.dur) this.type = 0;
    if (!onAir) {
      this.stop();
      this.next = Math.max(this.next, now + GLITCH_WAIT);
      return;
    }
    if (!this.type && now > this.next) {
      this.fire();
      this.next = now + rnd(GLITCH_INTERVAL.min, GLITCH_INTERVAL.max);
    }
  }

  /** 進み具合 0..1（シェーダーの uGP） */
  progress(now: number) {
    return this.type ? Math.min(1, (now - this.t0) / this.dur) : 0;
  }

  /** 山なりの強さ 0..1（部屋の光のちらつきに使う） */
  envelope(now: number) {
    return this.type ? Math.sin(Math.PI * this.progress(now)) : 0;
  }

  stop() {
    if (this.type) this.type = 0;
    this.gen++;
  }

  /** 一回ぶんの乱れ（シェーダーの種類、長さ ms、強さ） */
  private hit(type: number, ms: number, amp: number) {
    this.type = type;
    this.t0 = performance.now();
    this.dur = ms;
    this.seed = Math.random() * 100;
    this.amp = amp;
  }

  /** 予約した時点から止められていなければ fn */
  private later(ms: number, fn: () => void) {
    const gen = this.gen;
    this.hooks.after(ms, () => {
      if (gen === this.gen) fn();
    });
  }

  private pick(): Kind {
    let r = Math.random();
    for (const k of KINDS) {
      r -= GLITCH_MIX[k];
      if (r < 0) return k;
    }
    return KINDS[KINDS.length - 1];
  }

  private fire() {
    const { zap } = this.hooks;
    switch (this.pick()) {
      case "colorSplit":
        this.hit(SHADER.colorSplit, 280 * rnd(0.8, 1.2), 1);
        zap(this.dur / 1000, true);
        return;
      case "zap": {
        this.hit(SHADER.zap, 140 * rnd(0.8, 1.2), 1);
        zap(this.dur / 1000, false);
        // 「ビリッ」は時々二度続けて起こす
        if (Math.random() < 0.45)
          this.later(this.dur + 60 + Math.random() * 120, () => {
            this.hit(SHADER.zap, 90, this.amp);
            zap(0.09, false);
          });
        return;
      }
      case "burst": {
        // 短い乱れを 3〜5 回、すき間をあけて続ける。ときどき細い裂けや強い一撃を混ぜる
        const n = 3 + Math.floor(Math.random() * 3);
        let at = 0;
        let strong = false;
        for (let i = 0; i < n; i++) {
          const ms = 50 + Math.random() * 80;
          const big = Math.random() < 0.25;
          const amp = big ? 1.8 + Math.random() * 0.4 : 0.7 + Math.random() * 0.7;
          const type = Math.random() < 0.35 ? SHADER.tear : SHADER.zap;
          strong = strong || big;
          this.later(at, () => this.hit(type, ms, amp));
          at += ms + 30 + Math.random() * 70;
        }
        zap(at / 1000, strong);
        return;
      }
      case "tear":
        this.hit(SHADER.tear, 160 * rnd(0.8, 1.2), 1.1);
        zap(0.16, false);
        return;
      case "strong":
        this.hit(SHADER.zap, 200 * rnd(0.8, 1.2), 2);
        zap(0.2, true);
        return;
    }
  }
}
