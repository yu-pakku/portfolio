import { RoomAudio, type TvSound } from "./audio";
import { Camera, type Avail } from "./camera";
import { make2d } from "./canvas";
import { CartFlight, type FlightElements, type LightRatio } from "./cart-flight";
import {
  BTN_L,
  BTN_R,
  BTN_START,
  CON_CART,
  EXPOSURE,
  IDLE_SEC,
  IMG_H,
  IMG_W,
  LED,
  PAD,
  REF_CON,
  REF_SHELF,
  SLOTS,
  SOFTS,
  cartRect,
  clamp01,
  conviewUrl,
  ease,
  type Images,
  type Point,
  type Rect,
} from "./constants";
import { WindowDrops } from "./drops";
import { Dust } from "./dust";
import { Glitch } from "./glitch";
import { Renderer } from "./renderer";
import {
  HINTS,
  hintSeen,
  initialRoomState,
  markHintSeen,
  type HintKind,
} from "./room-state";
import { CrtScreen, type ScreenState } from "./screen";
import { Weather } from "./weather";

/**
 * 雨の部屋の本体。試作（room-prototype/index.html）の run() を TypeScript にしたもの。
 * React は DOM を一度だけ描き、ここが requestAnimationFrame で canvas と DOM の style を直接書く
 * （毎フレーム React を描き直さない。UFO キャッチャーと同じ方針）。
 *
 * - タブが見えていない間は、フレームと音を止める
 * - WebGL のコンテキストが失われたら止め、復帰したら描画の資源を作り直す
 * - dispose() で WebGL・音・タイマー・イベントをすべて片付ける
 */

export type PadKey = "cart" | "left" | "right" | "start";
export const PAD_KEYS: readonly PadKey[] = ["cart", "left", "right", "start"];

/** 部屋の中の、押せる物（写真の上に重ねる見えないボタン） */
export type HitId = "s0" | "s1" | "s2" | "s3" | "s4" | "s5" | "cart" | "start";
export const HIT_IDS: readonly HitId[] = [
  "s0",
  "s1",
  "s2",
  "s3",
  "s4",
  "s5",
  "cart",
  "start",
];

export type EngineElements = {
  canvas: HTMLCanvasElement;
  hits: Record<HitId, HTMLButtonElement>;
  tip: HTMLElement;
  hint: HTMLElement;
  /** 案内の表示・上に出すときのクラス（room.css） */
  hintClass: { on: string };
  tipOnClass: string;
  flight: FlightElements;
  pad: {
    root: HTMLElement;
    led: HTMLElement;
    cv: HTMLImageElement;
    /** 押せる範囲（ゲーム機全体を4つに分けた区域） */
    buttons: Record<PadKey, HTMLButtonElement>;
    /** 押したときに沈んで見える場所（写真の中の実物のボタン） */
    visuals: Record<PadKey, HTMLElement>;
    downClass: string;
    /** 縦長で寄ったとき、ゲーム機の後ろに敷く暗がり */
    shade: HTMLElement;
  };
  /** 設定ボタンの入れ物（ここでのキー入力は部屋の操作にしない） */
  opts: HTMLElement;
};

export type EngineOptions = {
  images: Images;
  /** DotGothic16 の font-family */
  font: string;
  /** タイトル画面に出す名前 */
  title: string;
  motion: boolean;
  rain: boolean;
  sound: boolean;
};

type HitItem = {
  id: HitId;
  rect: Rect;
  label: () => string;
  tip: () => string;
  act: () => void;
  show: () => boolean;
};

/** ゲーム機のボタンの位置（切り抜き範囲に対する割合） */
const pct = (r: Rect) => ({
  left: `${((r[0] - PAD[0]) / (PAD[2] - PAD[0])) * 100}%`,
  top: `${((r[1] - PAD[1]) / (PAD[3] - PAD[1])) * 100}%`,
  width: `${((r[2] - r[0]) / (PAD[2] - PAD[0])) * 100}%`,
  height: `${((r[3] - r[1]) / (PAD[3] - PAD[1])) * 100}%`,
});
/** 押せる範囲：ゲーム機全体を4つに分ける（指で押しやすいように、見た目のボタンより大きく。写真 1x の座標） */
const PADZ: Record<PadKey, Rect> = {
  cart: [760, 712, 915, 789],
  left: [690, 789, 788.5, 905],
  right: [788.5, 789, 846, 905],
  start: [846, 789, 985, 905],
};
/** 押したときに沈んで見える場所：写真の中の実物のボタン */
const PADB: Record<PadKey, Rect> = {
  cart: CON_CART,
  left: BTN_L,
  right: BTN_R,
  start: BTN_START,
};

/** ノイズ演出を起こす画面の状態 */
const GLITCH_STATES: ReadonlySet<ScreenState> = new Set([
  "title",
  "play",
  "bars",
  "nosignal",
]);

/** テレビの状態 → 音 */
const TV_SOUND: Record<ScreenState, TvSound> = {
  off: "off",
  title: "title",
  play: "title",
  bars: "bars",
  nosignal: "bars",
  static: "white",
};

export class RoomEngine {
  private readonly el: EngineElements;
  private readonly images: Images;
  private motion: boolean;
  private rain: boolean;

  private readonly audio = new RoomAudio();
  private readonly cam = new Camera();
  private readonly screen: CrtScreen;
  private readonly drops = new WindowDrops();
  private readonly dust = new Dust();
  /** ブラウン管のノイズ演出（予約した乱れの片付けは this.after に任せる） */
  private readonly glitch = new Glitch({
    after: (ms, fn) => this.after(ms, fn),
    zap: (sec, strong) => this.audio.zap(sec, strong),
  });
  private readonly weather: Weather;
  private readonly flight: CartFlight;
  private readonly R = initialRoomState();
  private readonly ratio: LightRatio = { shelf: 1, con: 1 };

  private gl: WebGL2RenderingContext | null = null;
  private renderer: Renderer | null = null;
  private contextLost = false;
  private raf = 0;
  private visible = true;
  private disposed = false;

  private readonly timeouts = new Set<number>();
  private readonly intervals: number[] = [];
  private readonly cleanups: (() => void)[] = [];

  /** 写真のままの明るさ（飛んでいるカセット・ゲーム機の明るさを部屋に合わせるため） */
  private readonly baseData: Uint8ClampedArray;
  private readonly refBase = { shelf: 0, con: 0 };

  private readonly items: HitItem[];
  private hover: HitItem | null = null;
  private hintKind: HintKind | null = null;
  private hitsDirty = true;
  /** env(safe-area-inset-bottom) を読むための見えない要素 */
  private safeProbe: HTMLElement | null = null;
  /** 部屋に戻ったら START にフォーカスを移す（START が見える状態になるのを待つ） */
  private focusStartPending = false;
  /**
   * 最後の操作がキーボードだったか（pointerdown で false、keydown で true）。
   * 寄る・戻るときのフォーカス移動はキーボードのときだけ行う。
   * 指の操作は touchstart の既定の動作を止めているため、iPhone の Safari は
   * プログラムからの focus() をキーボード操作として扱い、枠を出してしまう。
   * 初期値は true（ポインターを使わない読み上げの操作でもフォーカスを移すため）
   */
  private keyboardInput = true;
  /** タッチで押し始めた部屋のボタン（離したときに同じなら動かす） */
  private touchHit: HitId | null = null;
  /** タッチで部屋のボタンを動かした時刻（直後の click を無視する） */
  private touchActAt = -Infinity;
  /** ← → を押している向き（仮のゲーム画面） */
  private hold = 0;

  // 描画ループの値
  private k = 0;
  private screenOn = 1;
  private last = 0;
  private t0 = 0;
  private dropTick = 0;
  private readonly emptyCur = [1, 0, 0, 0, 0, 0];
  private readonly emptyArr = new Float32Array(6);
  private slotEmptyCur = 1;
  private readonly slotRects = new Float32Array(
    SLOTS.flatMap((s) => [s[0] - 3, s[1] - 3, s[2] + 3, s[3] + 4]),
  );

  constructor(el: EngineElements, opts: EngineOptions) {
    this.el = el;
    this.images = opts.images;
    this.motion = opts.motion;
    this.rain = opts.rain;
    this.screen = new CrtScreen(opts.font, opts.title);
    this.weather = new Weather({
      car: (d) => this.audio.car(d),
      thunder: (d) => this.audio.thunder(d),
    });
    this.flight = new CartFlight(el.flight, this.cam, this.ratio);

    // 写真のままの明るさを読んでおく（1672×941 に縮めて）
    const [, bg] = make2d(IMG_W, IMG_H, true);
    bg.drawImage(opts.images.base, 0, 0, IMG_W, IMG_H);
    this.baseData = bg.getImageData(0, 0, IMG_W, IMG_H).data;
    this.refBase.shelf = this.refLum(REF_SHELF);
    this.refBase.con = this.refLum(REF_CON);

    // 部屋の中の、押せる物
    const R = this.R;
    this.items = [
      ...SLOTS.map((_, i): HitItem => ({
        id: HIT_IDS[i],
        rect: cartRect(i),
        label: () => `ソフト：${SOFTS[i].name}`,
        tip: () => SOFTS[i].name,
        act: () => this.choose(i),
        show: () => !R.empty[i],
      })),
      {
        id: "cart",
        rect: CON_CART,
        label: () => "差さっているソフトを抜く",
        tip: () => "抜く",
        act: () => {
          if (R.busy) return;
          this.seen("room");
          this.wake();
          this.eject();
        },
        show: () => R.cur >= 0,
      },
      {
        id: "start",
        rect: BTN_START,
        label: () => "START ボタン",
        tip: () => "START",
        act: () => this.pressStart(),
        show: () => true,
      },
    ];

    this.audio.setRain(this.rain);
    this.audio.setEnabled(opts.sound);
    this.bindDom();
    this.initGL();
    this.relayout();

    // PRESS ● START の点滅
    this.intervals.push(
      window.setInterval(() => {
        if (this.screen.state === "title") {
          this.screen.blink = !this.screen.blink;
          this.screen.dirty = true;
        }
      }, 700),
    );
    // 初めての人への案内
    if (!hintSeen("room"))
      this.later(2.2, () => {
        if (R.mode === "room" && !hintSeen("room")) this.showHint("room");
      });

    // 最初の画面：WORKS が差さった状態で、タイトルを映す
    this.setScreen("title", 0);
    this.visible = document.visibilityState !== "hidden";
    this.audio.setVisible(this.visible);
    this.t0 = this.last = performance.now();
    this.startLoop();
  }

  // ---------- 外から変える設定 ----------

  setMotion(v: boolean) {
    this.motion = v;
  }

  setRain(v: boolean) {
    this.rain = v;
    this.audio.setRain(v);
  }

  setSound(v: boolean) {
    this.audio.setEnabled(v);
    if (v && this.R.mode === "zoom") this.audio.muffle(true);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    for (const id of this.timeouts) clearTimeout(id);
    this.timeouts.clear();
    for (const id of this.intervals) clearInterval(id);
    for (const c of this.cleanups) c();
    this.flight.cancel();
    this.audio.dispose();
    // GPU の資源を返す。loseContext() は呼ばない（開発中の Fast Refresh で同じ canvas を使い直すため）
    if (this.gl && !this.contextLost) this.renderer?.dispose();
    this.renderer = null;
    this.gl = null;
  }

  // ---------- WebGL ----------

  private initGL() {
    const gl = this.el.canvas.getContext("webgl2", {
      antialias: false,
      alpha: false,
      premultipliedAlpha: false,
    });
    if (!gl) throw new Error("WebGL2 が使えません");
    this.gl = gl;
    this.renderer = new Renderer(gl, this.images, this.screen.canvas, this.drops.canvas);
    this.screen.dirty = true;
  }

  /** 画面の大きさ・見えている範囲から、カメラと canvas を測り直す */
  private relayout() {
    this.cam.layout(innerWidth, innerHeight, devicePixelRatio, this.zoomArea());
    this.applyCanvasSize();
    this.hitsDirty = true;
  }

  /**
   * 縦長で寄ったとき、ブラウン管とゲーム機を置ける範囲（css px）。
   * 実際に見えている高さ（visualViewport）から、上は右上の設定、下は safe-area と 14px を除く。
   */
  private zoomArea(): Avail {
    // ピンチで拡大している間も配置が変わらないように、拡大率を掛けて元の大きさに戻す
    const vv = window.visualViewport;
    const vH = vv ? Math.min(vv.height * vv.scale, innerHeight) : innerHeight;
    const o = this.el.opts.getBoundingClientRect();
    // ブラウン管は右上の設定のすぐ下から
    const top = o.height > 0 ? o.bottom : 0;
    return { top, bottom: vH - this.safeBottom() - 14 };
  }

  /** env(safe-area-inset-bottom) の px。CSS の値を小さな要素の高さにして読む */
  private safeBottom(): number {
    if (!this.safeProbe) {
      const p = document.createElement("div");
      p.setAttribute("aria-hidden", "true");
      p.style.cssText =
        "position:fixed;left:0;bottom:0;width:0;visibility:hidden;pointer-events:none;height:env(safe-area-inset-bottom,0px)";
      (this.el.opts.parentElement ?? document.body).appendChild(p);
      this.cleanups.push(() => p.remove());
      this.safeProbe = p;
    }
    return this.safeProbe.getBoundingClientRect().height;
  }

  private applyCanvasSize() {
    this.el.canvas.width = this.cam.width;
    this.el.canvas.height = this.cam.height;
  }

  // ---------- タイマー ----------

  /** sec 秒後に fn。演出オフのときは待ち時間を 0.25 秒までに縮める（試作と同じ） */
  private later(sec: number, fn: () => void) {
    const id = window.setTimeout(
      () => {
        this.timeouts.delete(id);
        fn();
      },
      (this.motion ? sec : Math.min(sec, 0.25)) * 1000,
    );
    this.timeouts.add(id);
  }

  /** 演出と関係のない、短い見た目の戻し（押したボタンの影など） */
  private after(ms: number, fn: () => void) {
    const id = window.setTimeout(() => {
      this.timeouts.delete(id);
      fn();
    }, ms);
    this.timeouts.add(id);
  }

  // ---------- テレビ ----------

  private setScreen(st: ScreenState, soft?: number) {
    const s = this.screen;
    const prev = s.state;
    s.state = st;
    if (soft != null) s.soft = soft;
    s.blink = true;
    s.dirty = true;
    this.audio.setTV(TV_SOUND[st], TV_SOUND[prev]);
  }

  private staticThen(dur: number, next: ScreenState, soft?: number) {
    this.setScreen("static");
    this.audio.fizz(dur);
    this.later(dur, () => this.setScreen(next, soft));
  }

  // ---------- ソフトの差し替え ----------

  private blinkLed(n: number, then?: () => void) {
    let i = 0;
    const step = () => {
      this.R.led = i % 2 ? 0.1 : 1.9;
      if (++i < n * 2) this.later(0.11, step);
      else {
        this.R.led = 1;
        then?.();
      }
    };
    step();
  }

  private eject(then?: () => void) {
    const R = this.R;
    const i = R.cur;
    if (i < 0) {
      then?.();
      return;
    }
    R.busy = true;
    this.audio.eject();
    R.conAmt = 0;
    R.led = 0;
    R.cur = -1;
    // 信号が途切れる：一瞬の砂嵐のあと NO SIGNAL
    this.staticThen(0.14, "nosignal");
    this.flight.fly(i, "out", this.motion, performance.now(), () => {
      R.empty[i] = 0;
      this.audio.land();
      this.later(0.18, () => {
        R.busy = false;
        then?.();
      });
    });
  }

  private insert(j: number) {
    const R = this.R;
    R.busy = true;
    R.empty[j] = 1;
    this.flight.fly(j, "in", this.motion, performance.now(), () => {
      R.con = j;
      R.conAmt = 1;
      R.cur = j;
      this.audio.insert();
      this.later(0.12, () =>
        this.blinkLed(2, () => {
          // ゲーム機が起動：NO SIGNAL → 砂嵐 → チャンネル表示とタイトル
          this.staticThen(0.55, "title", j);
          this.later(0.6, () => {
            R.busy = false;
          });
        }),
      );
    });
  }

  private choose(j: number) {
    const R = this.R;
    if (R.busy || R.mode !== "room") return;
    this.seen("room");
    this.wake();
    if (R.empty[j]) return;
    if (R.cur >= 0) this.eject(() => this.insert(j));
    else this.insert(j);
  }

  private pressStart() {
    const R = this.R;
    if (R.busy) return;
    this.audio.click();
    this.seen("room");
    this.pressFx("start");
    if (this.screen.state === "bars") {
      this.wake();
      return;
    }
    if (R.cur < 0) return;
    if (!SOFTS[R.cur].ready) {
      this.screen.flashOsd("準備中", 1.2, performance.now());
      return;
    }
    this.enterZoom();
  }

  // ---------- テレビに寄る・戻る ----------

  private enterZoom() {
    const R = this.R;
    const pad = this.el.pad;
    R.busy = true;
    R.mode = "zoom";
    this.focusStartPending = false;
    this.cam.zoomTarget = 1;
    this.audio.muffle(true);
    this.hitsDirty = true;
    pad.cv.src = conviewUrl(R.cur);
    pad.root.style.display = "block";
    this.placePad();
    this.later(0.55, () => this.staticThen(0.35, "play"));
    this.later(1.35, () => {
      R.busy = false;
      if (this.keyboardInput) pad.buttons.start.focus({ preventScroll: true });
    });
  }

  private leaveZoom() {
    const R = this.R;
    if (R.mode !== "zoom" || R.busy) return;
    R.busy = true;
    this.cam.zoomTarget = 0;
    this.audio.muffle(false);
    this.hideHint();
    this.staticThen(0.25, "title", R.cur);
    this.later(1.3, () => {
      R.mode = "room";
      R.busy = false;
      this.el.pad.root.style.display = "none";
      this.el.pad.shade.style.opacity = "0";
      // キーボードで戻ったときだけ、部屋のボタンを見える状態にしてから START にフォーカスを戻す
      // （指やマウスで戻ったときは移さない。移すと iPhone の Safari では枠が出る）
      this.focusStartPending = this.keyboardInput;
      this.placeHits();
      this.hitsDirty = false;
    });
  }

  /** 部屋の中のゲーム機の位置から、手前の決まった位置へ（寄るのと同時に） */
  private placePad() {
    const cam = this.cam;
    const root = this.el.pad.root;
    const r0 = cam.padInRoom();
    const b = cam.padBox;
    // 寄り始めて少ししてから動く
    const e = ease(clamp01((cam.zoom - 0.1) / 0.9));
    const x = r0.x + (b.x - r0.x) * e;
    const y = r0.y + (b.y - r0.y) * e;
    const w = r0.w + (b.w - r0.w) * e;
    const h = r0.h + (b.h - r0.h) * e;
    root.style.transform = `translate(${x}px,${y}px)`;
    root.style.width = `${w}px`;
    root.style.height = `${h}px`;
    root.style.opacity = String(Math.min(1, cam.zoom * 6));
    const L = this.ratio.con + (Math.max(1, this.ratio.con) - this.ratio.con) * e;
    root.style.filter = `brightness(${L.toFixed(3)}) drop-shadow(0 ${18 * e}px ${30 * e}px rgba(0,0,0,.8))`;
    // スマホ：ブラウン管の下を暗くして、部屋の中のゲーム機が二重に見えないようにする
    const shade = this.el.pad.shade;
    shade.style.top = `${cam.shadeTop}px`;
    shade.style.opacity = String(cam.portrait ? e : 0);
  }

  private pressFx(k: PadKey) {
    const b = this.el.pad.visuals[k];
    const down = this.el.pad.downClass;
    b.classList.add(down);
    this.after(110, () => b.classList.remove(down));
    const R = this.R;
    if (R.cur >= 0 && R.led === 1) {
      R.led = 1.8;
      this.after(90, () => {
        if (R.led === 1.8) R.led = 1;
      });
    }
  }

  private padAction(k: PadKey, down: boolean) {
    const R = this.R;
    if (R.mode !== "zoom" || R.busy) return;
    if (k === "cart") {
      if (down) {
        this.audio.click(true);
        this.pressFx("cart");
        this.leaveZoom();
      }
      return;
    }
    if (k === "left" || k === "right") {
      if (down) {
        this.audio.click();
        this.pressFx(k);
        this.hold = k === "left" ? -1 : 1;
        this.audio.motor(0.25);
      } else this.hold = 0;
      return;
    }
    // TODO(次の PR)：仮のゲーム画面の「つかむ」。UFO キャッチャー本体の GRAB につなぐ
    if (k === "start" && down && this.screen.startGrab(performance.now())) {
      this.audio.click();
      this.pressFx("start");
      this.audio.motor(1.6);
    }
  }

  // ---------- 案内 ----------

  private showHint(kind: HintKind) {
    const { hint, hintClass } = this.el;
    this.hintKind = kind;
    hint.textContent = HINTS[kind];
    hint.classList.add(hintClass.on);
  }

  private hideHint() {
    this.el.hint.classList.remove(this.el.hintClass.on);
    this.hintKind = null;
  }

  private seen(kind: HintKind) {
    if (this.hintKind === kind) this.hideHint();
    markHintSeen(kind);
  }

  // ---------- 放送休止 ----------

  private wake() {
    const R = this.R;
    R.idle = 0;
    if (this.screen.state === "bars" && !R.busy) {
      R.busy = true;
      this.staticThen(0.3, "title", R.cur);
      this.later(0.35, () => {
        R.busy = false;
      });
    }
  }

  private goIdle() {
    const R = this.R;
    if (R.mode === "room" && !R.busy && this.screen.state === "title")
      this.setScreen("bars");
  }

  // ---------- 部屋の中の物を押す ----------

  private placeHits() {
    const R = this.R;
    const cam = this.cam;
    const inRoom = R.mode === "room" && cam.zoom < 0.01;
    for (const it of this.items) {
      const b = this.el.hits[it.id];
      const vis = inRoom && it.show();
      b.hidden = !vis;
      if (!vis) {
        if (this.hover === it) this.hover = null;
        continue;
      }
      b.setAttribute("aria-label", it.label());
      const [x0, y0] = cam.toCss(it.rect[0] - 2, it.rect[1] - 2);
      const [x1, y1] = cam.toCss(it.rect[2] + 2, it.rect[3] + 2);
      // 押しやすさのため、小さい物は最低 32px（スマホでは 40px）の大きさにする
      const min = cam.portrait ? 40 : 32;
      const w = Math.max(min, x1 - x0);
      const h = Math.max(min, y1 - y0);
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      b.style.left = `${cx - w / 2}px`;
      b.style.top = `${cy - h / 2}px`;
      b.style.width = `${w}px`;
      b.style.height = `${h}px`;
      // フォーカスの枠は、押せる範囲（最低の大きさまで広げたもの）ではなく、写真の中の実物の範囲に出す
      b.style.setProperty("--fx", `${x0 - (cx - w / 2)}px`);
      b.style.setProperty("--fy", `${y0 - (cy - h / 2)}px`);
      b.style.setProperty("--fw", `${x1 - x0}px`);
      b.style.setProperty("--fh", `${y1 - y0}px`);
    }
    // フレームが遅れてカメラがまだ戻りきっていないと、START は隠れていてフォーカスできない。
    // 見える状態になった最初のときに移す
    if (this.focusStartPending && !this.el.hits.start.hidden) {
      this.focusStartPending = false;
      this.el.hits.start.focus({ preventScroll: true });
    }
  }

  // ---------- イベント ----------

  private on<K extends keyof WindowEventMap>(
    target: Window,
    type: K,
    fn: (e: WindowEventMap[K]) => void,
    opts?: AddEventListenerOptions,
  ): void;
  private on(
    target: EventTarget,
    type: string,
    fn: (e: Event) => void,
    opts?: AddEventListenerOptions,
  ): void;
  private on(
    target: EventTarget,
    type: string,
    fn: (e: Event) => void,
    opts?: AddEventListenerOptions,
  ) {
    target.addEventListener(type, fn, opts);
    this.cleanups.push(() => target.removeEventListener(type, fn, opts));
  }

  /**
   * touchstart の既定の動作（長押しの拡大鏡・選択など）を止める。
   * pointer の処理には影響しない。passive: false でないと止められない
   */
  private noTouchDefault(b: HTMLElement) {
    this.on(b, "touchstart", (e) => e.preventDefault(), { passive: false });
  }

  private inOpts(t: EventTarget | null) {
    return t instanceof Node && this.el.opts.contains(t);
  }

  private bindDom() {
    const { el, R } = this;
    const pad = el.pad;

    // ゲーム機のボタンと、差さったカセット・LED の位置
    for (const k of PAD_KEYS) {
      Object.assign(pad.buttons[k].style, pct(PADZ[k]));
      Object.assign(pad.visuals[k].style, pct(PADB[k]));
    }
    // 押し続けて操作するので、長押しのメニューや選択を出さない
    this.on(pad.root, "contextmenu", (e) => e.preventDefault());
    this.on(pad.root, "selectstart", (e) => e.preventDefault());
    Object.assign(pad.cv.style, pct(CON_CART));
    Object.assign(pad.led.style, {
      left: `${((LED[0] - PAD[0]) / (PAD[2] - PAD[0])) * 100}%`,
      top: `${((LED[1] - PAD[1]) / (PAD[3] - PAD[1])) * 100}%`,
    });
    for (const k of PAD_KEYS) {
      const b = pad.buttons[k];
      this.noTouchDefault(b);
      this.on(b, "pointerdown", (e) => {
        e.preventDefault();
        this.padAction(k, true);
      });
      for (const ev of ["pointerup", "pointerleave", "pointercancel"])
        this.on(b, ev, () => this.padAction(k, false));
      this.on(b, "keydown", (e) => {
        if (!(e instanceof KeyboardEvent)) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          this.padAction(k, true);
        }
      });
      this.on(b, "keyup", (e) => {
        if (e instanceof KeyboardEvent && (e.key === "Enter" || e.key === " "))
          this.padAction(k, false);
      });
    }

    // 部屋の中の物
    for (const it of this.items) {
      const b = el.hits[it.id];
      b.setAttribute("aria-label", it.label());
      // タッチは touchstart の既定の動作を止める（拡大鏡を出さない）ので click が届かない。
      // 指を離したときに、押したのと同じボタンの上なら動かす。マウス・キーボード・読み上げは click のまま
      this.noTouchDefault(b);
      this.on(b, "pointerdown", (e) => {
        if (e instanceof PointerEvent && e.pointerType === "touch") this.touchHit = it.id;
      });
      this.on(b, "pointercancel", () => {
        this.touchHit = null;
      });
      this.on(b, "pointerup", (e) => {
        if (!(e instanceof PointerEvent) || e.pointerType !== "touch") return;
        const same = this.touchHit === it.id;
        this.touchHit = null;
        if (!same) return;
        this.touchActAt = performance.now();
        it.act();
      });
      this.on(b, "click", () => {
        // 指で動かした直後に、ブラウザが click も出した場合は二重に動かさない
        if (performance.now() - this.touchActAt < 600) return;
        it.act();
      });
      this.on(b, "pointerenter", () => {
        this.hover = it;
      });
      this.on(b, "pointerleave", () => {
        if (this.hover === it) this.hover = null;
      });
      this.on(b, "focus", () => {
        this.hover = it;
      });
      this.on(b, "blur", () => {
        if (this.hover === it) this.hover = null;
      });
    }

    // 最後の操作がキーボードかポインターか（寄る・戻るときにフォーカスを移すかどうかに使う）。
    // 各ボタンの処理より先に記録するため、capture で受ける
    const input = { capture: true, passive: true };
    this.on(
      window,
      "pointerdown",
      () => {
        this.keyboardInput = false;
      },
      input,
    );
    this.on(
      window,
      "keydown",
      () => {
        this.keyboardInput = true;
      },
      input,
    );

    // 指を離したときも、音を動かすきっかけにする（タッチでは pointerdown がきっかけにならないブラウザがあるため）
    for (const ev of ["pointerup", "touchend"] as const)
      this.on(window, ev, () => this.audio.userGesture(), { passive: true });

    // 操作があれば放送休止から戻る（設定ボタンの操作は除く）。音を動かすきっかけにもする
    for (const ev of ["pointerdown", "keydown", "wheel"] as const)
      this.on(
        window,
        ev,
        (e: Event) => {
          if (ev !== "wheel") this.audio.userGesture();
          if (this.screen.state === "bars" && !this.inOpts(e.target)) this.wake();
          else R.idle = 0;
        },
        { passive: true },
      );

    // キーボード（テレビに寄っている間）：Esc で戻る・← → で動かす・スペースか Enter でつかむ
    this.on(window, "keydown", (e) => {
      if (this.inOpts(e.target)) return;
      if (R.mode !== "zoom") return;
      if (e.key === "Escape") {
        e.preventDefault();
        this.padAction("cart", true);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        if (!e.repeat) this.padAction(e.key === "ArrowLeft" ? "left" : "right", true);
      } else if (
        (e.key === " " || e.key === "Enter") &&
        !(
          e.target instanceof Node &&
          PAD_KEYS.some((k) => pad.buttons[k].contains(e.target as Node))
        )
      ) {
        e.preventDefault();
        this.padAction("start", true);
      }
    });
    this.on(window, "keyup", (e) => {
      if (R.mode === "zoom" && (e.key === "ArrowLeft" || e.key === "ArrowRight"))
        this.padAction(e.key === "ArrowLeft" ? "left" : "right", false);
    });

    // 画面の大きさ・回転
    // Safari の上下のバーの出し入れは visualViewport の resize で届く
    const relayout = () => {
      this.relayout();
      this.placePad();
    };
    this.on(window, "resize", relayout);
    if (window.visualViewport) this.on(window.visualViewport, "resize", relayout);
    if (screen.orientation) this.on(screen.orientation, "change", relayout);

    // タブが見えていない間は、フレームと音を止める
    this.on(document, "visibilitychange", () => {
      this.visible = document.visibilityState !== "hidden";
      this.audio.setVisible(this.visible);
      if (this.visible) this.startLoop();
      else this.stopLoop();
    });

    // WebGL のコンテキストが失われたら止め、復帰したら作り直す
    this.on(el.canvas, "webglcontextlost", (e) => {
      e.preventDefault();
      this.contextLost = true;
      this.renderer = null;
      this.stopLoop();
    });
    this.on(el.canvas, "webglcontextrestored", () => {
      if (this.disposed) return;
      this.contextLost = false;
      try {
        this.initGL();
      } catch {
        return;
      }
      this.startLoop();
    });
  }

  // ---------- 描画ループ ----------

  private startLoop() {
    if (this.disposed || this.raf || !this.visible || !this.renderer) return;
    // 止まっていた間の時間は飛ばす（dt は 0.05 秒までに抑えている）
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private stopLoop() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private refLum(p: Point) {
    const d = this.baseData;
    let v = 0;
    for (let j = -2; j <= 2; j++)
      for (let i = -2; i <= 2; i++) {
        const o = ((p[1] + j) * IMG_W + p[0] + i) * 4;
        v += d[o] + d[o + 1] + d[o + 2];
      }
    return v / 75;
  }

  private readonly frame = (now: number) => {
    this.raf = 0;
    const renderer = this.renderer;
    if (this.disposed || !renderer) return;
    const { R, cam, screen, el, motion } = this;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const t = (now - this.t0) / 1000;

    // カメラ
    if (cam.step(dt, motion)) this.hitsDirty = true;
    const padShown = el.pad.root.style.display === "block";
    if (padShown) {
      this.placePad();
      el.pad.led.style.opacity = String(Math.max(0, R.led - 1) / 0.9);
    }
    // 仮のゲーム画面のアーム
    screen.stepPlay(dt, now, this.hold);
    if (screen.dirty || screen.animated(now)) {
      screen.draw(now);
      renderer.upload("uScreen", screen.canvas);
    }
    // 画面の明るさに、ゆっくり追いつく
    this.k += (screen.kTarget - this.k) * Math.min(1, dt * 5);
    this.screenOn += (screen.onTarget - this.screenOn) * Math.min(1, dt * 8);
    // ブラウン管のノイズ演出：画面が映っていて、演出中でなく、MOTION がオンのときだけ
    const glitch = this.glitch;
    glitch.step(now, motion && !R.busy && GLITCH_STATES.has(screen.state));
    // 部屋の光もわずかにちらつかせる（ノイズの間は乱れを足す）
    const gEnv = glitch.envelope(now);
    const flick = motion
      ? 1 +
        0.018 * Math.sin(t * 61) * Math.sin(t * 2.3) +
        gEnv * (Math.random() - 0.5) * 0.3
      : 1;
    if (motion) {
      this.drops.step(dt);
      this.weather.step(dt, now / 1000);
    }
    if (++this.dropTick % 2 === 0 || !motion) {
      this.drops.draw();
      renderer.upload("uDrops", this.drops.canvas);
    }
    this.dust.step(t, dt, this.k, motion);
    this.flight.step(now);
    for (let i = 0; i < 6; i++) {
      this.emptyCur[i] += (R.empty[i] - this.emptyCur[i]) * Math.min(1, dt * 40);
      this.emptyArr[i] = this.emptyCur[i];
    }
    this.slotEmptyCur += (R.slotEmpty - this.slotEmptyCur) * Math.min(1, dt * 40);
    // 放送休止
    if (R.mode === "room" && !R.busy && screen.state === "title") {
      R.idle += dt;
      if (R.idle > IDLE_SEC) this.goIdle();
    }
    // カーソルを合わせた物：初めての人には START をゆっくり光らせる
    let hiT = 0;
    if (this.hover && R.mode === "room" && !R.busy) {
      R.hiRect = this.hover.rect;
      hiT = 0.55;
    } else if (this.hintKind === "room" && !R.busy) {
      R.hiRect = BTN_START;
      hiT = 0.35 + 0.35 * Math.sin(t * 2.2);
    }
    R.hiAmt += (hiT - R.hiAmt) * Math.min(1, dt * 8);
    if (this.hitsDirty || this.dropTick % 6 === 0) {
      this.placeHits();
      this.hitsDirty = false;
    }
    // 名前の表示
    const tip = el.tip;
    if (this.hover && R.mode === "room" && !R.busy) {
      const r = this.hover.rect;
      const [x, y] = cam.toCss((r[0] + r[2]) / 2, r[1] - 4);
      tip.textContent = this.hover.tip();
      tip.style.left = `${x}px`;
      tip.style.top = `${y}px`;
      tip.classList.add(el.tipOnClass);
    } else tip.classList.remove(el.tipOnClass);

    const W = cam.width;
    const H = cam.height;
    const scrH = (462 - 175) * cam.scale;
    renderer.drawRoom(W, H, {
      map: cam.map,
      t: motion ? t : 0,
      k: this.k * flick,
      screenOn: this.screenOn * flick,
      exposure: EXPOSURE,
      flash: this.weather.flash,
      rain: this.rain ? 1 : 0,
      sway: motion ? 1 : 0,
      tint: screen.tint,
      glitch: {
        type: glitch.type,
        p: glitch.progress(now),
        seed: glitch.seed,
        amp: glitch.amp,
      },
      empty: this.emptyArr,
      slotRects: this.slotRects,
      slotEmpty: this.slotEmptyCur,
      con: R.con,
      conAmt: R.conAmt,
      hiRect: R.hiRect,
      hiAmt: R.hiAmt,
      led: R.led,
      lines: Math.max(90, Math.min(480, Math.floor(scrH / 3))),
      maskAmt: Math.min(1, Math.max(0, (scrH - 500) / 500)),
      car: this.weather.carUniform(),
    });

    // 基準の 2 点の、描いた明るさ ÷ 写真の明るさ（カセットが飛んでいる間と、ゲーム機を手前に出している間だけ）
    const fi = this.flight.index;
    if (fi >= 0 || padShown || this.dropTick % 30 === 0) {
      // 棚側は、飛んでいるカセットの隣にある（抜けていない）カセットの中心で測る
      let sp: Point = REF_SHELF;
      if (fi >= 0) {
        let best = 99;
        SLOTS.forEach((r, i) => {
          if (i !== fi && !R.empty[i] && Math.abs(i - fi) < best) {
            best = Math.abs(i - fi);
            sp = [Math.round((r[0] + r[2]) / 2), Math.round((r[1] + r[3]) / 2)];
          }
        });
      }
      this.refBase.shelf = this.refLum(sp);
      const pts: [keyof LightRatio, Point][] = [
        ["shelf", sp],
        ["con", REF_CON],
      ];
      for (const [key, pt] of pts) {
        const [fx, fy] = cam.toDevice(pt[0], pt[1]);
        const dx = Math.round(fx);
        const dy = Math.round(fy);
        if (dx < 3 || dy < 3 || dx > W - 4 || dy > H - 4) continue;
        const v = renderer.readLum(dx, dy, H);
        const r = Math.min(4, Math.max(0.15, v / Math.max(6, this.refBase[key])));
        this.ratio[key] += (r - this.ratio[key]) * 0.35;
      }
    }

    renderer.drawDust(this.dust.data, cam.map, W, H, cam.scale, screen.tint);
    this.raf = requestAnimationFrame(this.frame);
  };
}
