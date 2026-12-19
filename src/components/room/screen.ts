import { SOFTS, ease } from "./constants";
import { make2d } from "./canvas";

/**
 * ブラウン管に映すもの（640×480 の canvas）。シェーダーがこれを湾曲・走査線付きで映す。
 * 画面の平均の明るさと色は、部屋の照明（テレビの光）の強さと色合いになる。
 *
 * 状態：
 * - off：電源が切れている
 * - title：差さっているソフトのタイトル（NOW PLAYING と PRESS ● START）
 * - bars：放送休止（カラーバーと CH 05）
 * - nosignal：ソフトが差さっていない（カラーバーと NO SIGNAL）
 * - static：砂嵐（切り替わりの一瞬）
 * - play：ゲーム画面
 */
export type ScreenState = "off" | "title" | "bars" | "nosignal" | "static" | "play";

const W = 640;
const H = 480;
const NZ_W = 214;
const NZ_H = 160;

/** 仮のゲーム画面で、GRAB（●）を押してからアームが下りて戻るまでの時間（ミリ秒） */
const GRAB_MS = 1600;

export class CrtScreen {
  readonly canvas: HTMLCanvasElement;
  state: ScreenState = "title";
  /** タイトルに出すソフトの番号 */
  soft = 0;
  /** PRESS ● START の点滅 */
  blink = true;
  /** 一時的に画面中央に出す文字（「準備中」など） */
  private osdText = "";
  private osdUntil = 0;
  /** 描き直しが必要か */
  dirty = true;

  // 仮のゲーム画面の状態
  /** アームの横位置（0..1） */
  craneX = 0.5;
  /** アームの下がり具合（0..1） */
  private grab = 0;
  /** GRAB を押した時刻（0 = 動いていない） */
  grabT = 0;

  /** 部屋の照明：明るさ（0..1）・色合い・画面がついているか */
  kTarget = 0;
  tint: [number, number, number] = [1, 1, 1];
  onTarget = 1;

  private readonly g: CanvasRenderingContext2D;
  private readonly tg: CanvasRenderingContext2D;
  private readonly nzg: CanvasRenderingContext2D;
  private readonly nz: HTMLCanvasElement;
  private readonly nzd: ImageData;

  /**
   * @param font DotGothic16 の font-family（next/font が付けた名前）
   * @param title タイトルに出す名前（yuma）
   */
  constructor(
    private readonly font: string,
    private readonly title: string,
  ) {
    [this.canvas, this.g] = make2d(W, H);
    this.tg = make2d(16, 12, true)[1];
    [this.nz, this.nzg] = make2d(NZ_W, NZ_H);
    this.nzd = this.nzg.createImageData(NZ_W, NZ_H);
  }

  /** 動き続ける画面か（毎フレーム描き直す） */
  animated(now: number) {
    return (
      this.state === "static" ||
      this.state === "play" ||
      (this.osdText !== "" && now < this.osdUntil + 100)
    );
  }

  flashOsd(text: string, sec: number, now: number) {
    this.osdText = text;
    this.osdUntil = now + sec * 1000;
    this.dirty = true;
  }

  /** 仮のゲーム画面：GRAB を押す。アームが下りている間は受け付けない */
  startGrab(now: number): boolean {
    if (this.grabT) return false;
    this.grabT = now;
    return true;
  }

  /**
   * 仮のゲーム画面のアームを動かす。
   * TODO(次の PR)：ここは試作の仮の画面（アームが動くだけ）。UFO キャッチャー本体に置き換える。
   * @param hold -1 = 左を押している, 1 = 右, 0 = 離している
   */
  stepPlay(dt: number, now: number, hold: number) {
    if (this.state !== "play") return;
    if (hold && !this.grabT)
      this.craneX = Math.min(1, Math.max(0, this.craneX + hold * dt * 0.45));
    if (this.grabT) {
      const g = (now - this.grabT) / GRAB_MS;
      this.grab = g < 0.5 ? ease(g * 2) : 1 - ease((g - 0.5) * 2);
      if (g >= 1) {
        this.grabT = 0;
        this.grab = 0;
      }
    }
  }

  private osd(
    t: string,
    x: number,
    y: number,
    size: number,
    color: string,
    align: CanvasTextAlign = "left",
  ) {
    const g = this.g;
    g.textAlign = align;
    g.font = `${size}px ${this.font}, monospace`;
    g.fillStyle = "rgba(0,0,0,.85)";
    g.fillText(t, x + 2, y + 2);
    g.fillStyle = color;
    g.fillText(t, x, y);
    g.textAlign = "left";
  }

  private bars() {
    const g = this.g;
    const c = [
      "#b4b4b4",
      "#b4b41c",
      "#1cb4b4",
      "#1cb41c",
      "#b41cb4",
      "#b41c1c",
      "#1c1cb4",
    ];
    c.forEach((v, i) => {
      g.fillStyle = v;
      g.fillRect((i * W) / 7, 0, W / 7 + 1, H * 0.68);
    });
    const c2 = ["#1c1cb4", "#111", "#b41cb4", "#111", "#1cb4b4", "#111", "#b4b4b4"];
    c2.forEach((v, i) => {
      g.fillStyle = v;
      g.fillRect((i * W) / 7, H * 0.68, W / 7 + 1, H * 0.08);
    });
    g.fillStyle = "#0b1a33";
    g.fillRect(0, H * 0.76, W * 0.18, H);
    g.fillStyle = "#e8e8e8";
    g.fillRect(W * 0.18, H * 0.76, W * 0.18, H);
    g.fillStyle = "#2a0d45";
    g.fillRect(W * 0.36, H * 0.76, W * 0.18, H);
    g.fillStyle = "#111";
    g.fillRect(W * 0.54, H * 0.76, W, H);
  }

  private darkBg() {
    const g = this.g;
    const gr = g.createRadialGradient(W * 0.5, H * 0.45, 20, W * 0.5, H * 0.45, W * 0.7);
    gr.addColorStop(0, "#0d1420");
    gr.addColorStop(1, "#04060a");
    g.fillStyle = gr;
    g.fillRect(0, 0, W, H);
  }

  private staticNoise() {
    const d = this.nzd.data;
    for (let y = 0; y < NZ_H; y++) {
      const row = (Math.random() < 0.06 ? 60 : 0) + Math.random() * 30;
      for (let x = 0; x < NZ_W; x++) {
        const v = Math.min(255, row + Math.random() * 200);
        const i = (y * NZ_W + x) * 4;
        d[i] = d[i + 1] = d[i + 2] = v;
        d[i + 3] = 255;
      }
    }
    this.nzg.putImageData(this.nzd, 0, 0);
    this.g.imageSmoothingEnabled = true;
    this.g.drawImage(this.nz, 0, 0, W, H);
  }

  /**
   * TODO(次の PR)：試作の仮のゲーム画面。アームの位置だけが動く。
   * UFO キャッチャー本体（src/components/play/）を組み込むときに置き換える。
   */
  private playPlaceholder() {
    const g = this.g;
    this.darkBg();
    this.osd("WORKS", 34, 50, 26, "#d9dee6");
    this.osd("UFO CATCHER", W - 34, 50, 18, "#5d6676", "right");
    const x = 80 + this.craneX * (W - 160);
    const drop = this.grab;
    g.strokeStyle = "#3a4352";
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(60, 96);
    g.lineTo(W - 60, 96);
    g.stroke();
    g.strokeStyle = "#8d97a8";
    g.beginPath();
    g.moveTo(x, 96);
    g.lineTo(x, 120 + drop * 170);
    g.stroke();
    g.fillStyle = "#c6cdd8";
    g.fillRect(x - 16, 118 + drop * 170, 32, 8);
    g.fillRect(x - 18, 124 + drop * 170, 5, 16 - drop * 4);
    g.fillRect(x + 13, 124 + drop * 170, 5, 16 - drop * 4);
    g.fillStyle = "#1a2230";
    g.fillRect(60, 380, W - 120, 4);
    this.osd(
      "ここに UFO キャッチャーを組み込みます",
      W / 2,
      252,
      18,
      "#5d6676",
      "center",
    );
    this.osd(
      "◀ ▶ 移動　● つかむ　カセットを押すと部屋へ",
      W / 2,
      430,
      18,
      "#8a93a3",
      "center",
    );
  }

  private titleScreen() {
    const g = this.g;
    const s = SOFTS[this.soft] ?? SOFTS[0];
    const f = this.font;
    this.darkBg();
    this.osd("CH 05", 34, 50, 34, "#7fd08a");
    this.osd("AV 1", W - 112, 50, 20, "#d9dee6");
    g.textAlign = "center";
    g.fillStyle = "#5d6676";
    g.font = `18px ${f}, monospace`;
    g.fillText("A PORTFOLIO BY", W / 2, 150);
    g.fillStyle = "#d9dee6";
    g.font = `92px ${f}, monospace`;
    g.fillText(this.title, W / 2, 238);
    g.textAlign = "left";
    g.fillStyle = "rgba(4,8,16,.8)";
    g.fillRect(44, 298, W - 88, 50);
    g.fillStyle = s.ready ? "#d8b04c" : "#4a5160";
    g.fillRect(44, 298, 7, 50);
    g.fillStyle = "#5d6676";
    g.font = `16px ${f}, monospace`;
    g.fillText("NOW PLAYING", 68, 329);
    g.fillStyle = s.ready ? "#d9dee6" : "#6c7584";
    g.font = `26px ${f}, monospace`;
    g.fillText(s.name, 214, 332);
    if (s.ready && this.blink)
      this.osd("PRESS ● START", W / 2, 410, 28, "#d9dee6", "center");
    if (!s.ready)
      this.osd("このソフトは まだ遊べません", W / 2, 410, 20, "#5d6676", "center");
  }

  /** canvas に描き、部屋の照明の目標値を求める。このあと canvas をテクスチャに送る */
  draw(now: number) {
    const g = this.g;
    const st = this.state;
    if (st === "off") {
      g.fillStyle = "#000";
      g.fillRect(0, 0, W, H);
    } else if (st === "bars") {
      this.bars();
      this.osd("CH 05", 34, 44, 34, "#7fd08a");
    } else if (st === "nosignal") {
      this.bars();
      this.osd("AV 1", 34, 44, 30, "#d9dee6");
      g.fillStyle = "rgba(0,0,0,.82)";
      g.fillRect(W / 2 - 150, H * 0.38 - 34, 300, 58);
      this.osd("NO SIGNAL", W / 2, H * 0.38 + 7, 32, "#e8ecf2", "center");
    } else if (st === "static") {
      this.staticNoise();
    } else if (st === "play") {
      this.playPlaceholder();
    } else {
      this.titleScreen();
    }
    if (this.osdText && now < this.osdUntil)
      this.osd(this.osdText, W / 2, 246, 30, "#e3e7ee", "center");

    // 画面の平均の明るさと色 → 部屋の照明
    const tg = this.tg;
    tg.drawImage(this.canvas, 0, 0, 16, 12);
    const d = tg.getImageData(0, 0, 16, 12).data;
    let r = 0;
    let gg = 0;
    let b = 0;
    for (let i = 0; i < d.length; i += 4) {
      r += d[i];
      gg += d[i + 1];
      b += d[i + 2];
    }
    const n = (d.length / 4) * 255;
    r /= n;
    gg /= n;
    b /= n;
    const lum = 0.2126 * r + 0.7152 * gg + 0.0722 * b;
    this.kTarget = st === "off" ? 0 : Math.max(lum, 0.02);
    this.onTarget = st === "off" ? 0 : 1;
    const m = Math.max(lum, 0.02);
    const tint = [r / m, gg / m, b / m].map((v) => Math.min(v, 2.2) * 0.6 + 0.4);
    this.tint = [tint[0], tint[1], tint[2]];
    this.dirty = false;
  }
}
