/**
 * 雨の部屋（/room）の定数。
 * 座標はすべて部屋の写真（1672×941）の画素が基準。素材は public/room/ にあり、
 * WebGL のテクスチャとして画素単位で位置を合わせているので、画像は加工しないこと。
 */

/** 素材を置いている場所 */
export const ASSET_DIR = "/room/";

/** 部屋の写真の大きさ */
export const IMG_W = 1672;
export const IMG_H = 941;

export type Rect = readonly [x0: number, y0: number, x1: number, y1: number];
export type Point = readonly [x: number, y: number];

/** 棚のカセット 6 本 */
export const SLOTS: readonly Rect[] = [
  [697, 593, 739, 664],
  [744, 592, 785, 664],
  [790, 592, 832, 665],
  [837, 592, 878, 665],
  [884, 592, 924, 664],
  [930, 592, 970, 664],
];
/** ブラウン管のガラス */
export const CRT: Rect = [640, 175, 1032, 462];
/** ゲーム機に差さったカセット（見えている面） */
export const CON_CART: Rect = [782, 730, 887, 788];
export const BTN_START: Rect = [871, 796, 914, 818];
export const BTN_L: Rect = [755, 799, 786, 815];
export const BTN_R: Rect = [791, 799, 822, 815];
/** テレビに寄ったとき、手前にせり上がるゲーム機の切り抜き範囲 */
export const PAD: Rect = [690, 712, 985, 905];
/** ゲーム機の電源ランプの中心 */
export const LED: Point = [836, 852.5];
/** 飛んでいるカセット・ゲーム機の明るさを測る基準の点 */
export const REF_SHELF: Point = [833, 706];
export const REF_CON: Point = [846, 799];

export type Soft = { name: string; ready: boolean };

/** 棚のソフト。今は WORKS（UFO キャッチャー）だけが遊べる */
export const SOFTS: readonly Soft[] = [
  { name: "WORKS", ready: true },
  { name: "準備中", ready: false },
  { name: "準備中", ready: false },
  { name: "準備中", ready: false },
  { name: "準備中", ready: false },
  { name: "準備中", ready: false },
];

/** 露出（試作では調整できたが、0.35 に固定） */
export const EXPOSURE = 0.35;

/** 部屋でこの秒数だけ操作がないと、テレビが放送休止（カラーバー）になる */
export const IDLE_SEC = 75;

/**
 * ブラウン管のノイズ演出。画面が映っている間（title・play・bars・nosignal）、この間隔（ms）でランダムに起こす。
 * 最初の1回は GLITCH_FIRST ms 後。演出中（busy）や映っていない間は、そこから GLITCH_WAIT ms は待つ
 */
export const GLITCH_INTERVAL = { min: 3500, max: 9000 } as const;
export const GLITCH_FIRST = 4000;
export const GLITCH_WAIT = 2500;

/**
 * 1回のノイズの中身と、選ばれる割合（合計 1）
 * - colorSplit：色ずれ明滅（約 0.28 秒）
 * - zap：ビリッ（約 0.15 秒。ときどき2回続く）
 * - burst：短い乱れを 3〜5 回続ける（中に細い裂けと強い一撃を混ぜる）
 * - tear：細い裂け（約 0.16 秒）
 * - strong：強いビリッ（約 0.2 秒、白い線2本）
 */
export const GLITCH_MIX = {
  colorSplit: 0.15,
  zap: 0.22,
  burst: 0.3,
  tear: 0.18,
  strong: 0.15,
} as const;

/** 素材の読み込み順。番号は engine.ts の Images で名前を付けて使う */
export const IMAGE_FILES = {
  base: "base.jpg",
  baseBlur: "base-blur.jpg",
  lightOff: "light-off.png",
  lightOn: "light-on.png",
  outside: "outside.jpg",
  outsideBlur: "outside-blur.jpg",
  masks: "masks.png",
  depth: "depth.png",
  shelfEmpty: "shelf-empty.jpg",
  slotEmpty: "slot-empty.jpg",
  cart0: "cart0.png",
  cart1: "cart1.png",
  cart2: "cart2.png",
  cart3: "cart3.png",
  cart4: "cart4.png",
  cart5: "cart5.png",
  conviewAtlas: "conview-atlas.png",
  console: "console.png",
} as const;

export type ImageName = keyof typeof IMAGE_FILES;
export type Images = Record<ImageName, HTMLImageElement>;

export const assetUrl = (file: string) => ASSET_DIR + file;
export const cartUrl = (i: number) => assetUrl(`cart${i}.png`);
export const conviewUrl = (i: number) => assetUrl(`conview${i}.png`);

/** 矩形を四方に n 画素広げる */
export const grow = (r: Rect, n: number): Rect => [
  r[0] - n,
  r[1] - n,
  r[2] + n,
  r[3] + n,
];
export const center = (r: Rect): Point => [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];

/** 棚のカセットの、押せる範囲・飛び立つ位置 */
export const cartRect = (i: number): Rect => grow(SLOTS[i], 2);

/** 「急に始まり、急に止まらない」動き（試作と同じ） */
export const ease = (x: number) =>
  x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const rnd = (a: number, b: number) => a + Math.random() * (b - a);
