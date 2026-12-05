/**
 * アームの先の揺れ（見た目だけ）。
 *
 * レールの台車を支点にした振り子として、ばねで中心に戻る角度を計算する。
 * 台車が左右に動き出す・止まるときの加速度で揺れ始め、数回揺れて収まる。
 * 揺れはアームの位置（スロット）や獲得には影響しない。
 */

/** 揺れの速さ（1 秒あたりの往復の回数 × 2π） */
const OMEGA = 2 * Math.PI * 1.5;
/** 減衰の強さ。0.14 で 3〜4 回揺れて収まる */
const DAMPING = 0.14;
/** 台車の加速度を、どのくらい揺れに伝えるか */
const GAIN = 0.75;
/** 揺れの最大の角度（ラジアン。約 11°） */
const MAX_ANGLE = 0.19;
/** これより小さくなったら止まったとみなす */
const REST = { angle: 0.0006, velocity: 0.003 };

export class Swing {
  /** 角度（ラジアン）。正の値で、アームの先が左へ振れる（時計回り） */
  angle = 0;
  /** 角速度（ラジアン / 秒） */
  private velocity = 0;
  private lastX: number | null = null;
  private lastSpeed = 0;

  /** 揺れを止めて、今の位置からやり直す（演出を飛ばしたとき・リサイズのとき） */
  reset() {
    this.angle = 0;
    this.velocity = 0;
    this.lastX = null;
    this.lastSpeed = 0;
  }

  /** 揺れを足す（景品を持ち上げたときなど）。direction は振れる向き */
  kick(direction: -1 | 1, strength = 1) {
    this.velocity += direction * 0.9 * strength;
  }

  /**
   * 1 フレーム進める。
   * @param dt 秒
   * @param x 台車の横の位置（px）
   * @param length 支点からアームの先までの長さ（px）
   * @param settle 揺れを早く収めたいとき（景品をつかむ前）true
   */
  step(dt: number, x: number, length: number, settle = false) {
    if (dt <= 0) return;
    const speed = this.lastX === null ? 0 : (x - this.lastX) / dt;
    const acceleration = (speed - this.lastSpeed) / dt;
    this.lastX = x;
    this.lastSpeed = speed;

    // 台車が右へ加速すると、アームの先は取り残されて左へ振れる
    const damping = settle ? 0.55 : DAMPING;
    const force =
      -OMEGA * OMEGA * this.angle -
      2 * damping * OMEGA * this.velocity +
      (GAIN * acceleration) / Math.max(length, 40);
    // 半陰的オイラー法（フレームの間隔が乱れても発散しにくい）
    this.velocity += force * dt;
    this.angle += this.velocity * dt;
    if (Math.abs(this.angle) > MAX_ANGLE) {
      this.angle = Math.sign(this.angle) * MAX_ANGLE;
      this.velocity *= -0.3;
    }
  }

  /**
   * 揺れの角度を limit までに抑える（爪がガラスの端に当たるとき）。
   * 外へ向かう勢いはそこで止め、折り返して戻る
   */
  limit(limit: number) {
    this.angle = limit;
    if (Math.sign(this.velocity) === Math.sign(limit)) this.velocity = 0;
  }

  /** 揺れが収まったか（収まったらフレームを回すのをやめる） */
  get atRest(): boolean {
    return Math.abs(this.angle) < REST.angle && Math.abs(this.velocity) < REST.velocity;
  }
}
