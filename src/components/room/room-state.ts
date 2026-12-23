import type { Rect } from "./constants";

/**
 * 部屋の状態：差さっているソフト・棚の空き・放送休止までの時間・初回の案内など。
 * 毎フレーム読み書きするので React の state には置かず、エンジン（engine.ts）が持つ。
 */
export type RoomState = {
  /** 差さっているソフト（-1 = 差さっていない） */
  cur: number;
  /** 棚のカセットが抜けているか（1 = 抜けている） */
  empty: number[];
  /** ゲーム機のスロットが空か（写真ではソフトが差さっていないので常に 1。差さったソフトは別に重ねる） */
  slotEmpty: number;
  /** ゲーム機に重ねるソフトの番号と、表示の強さ */
  con: number;
  conAmt: number;
  /** 電源ランプ（1 = 写真のまま、0 = 消灯、1 より上 = 点滅の明るい瞬間） */
  led: number;
  /** 演出中（操作を受け付けない） */
  busy: boolean;
  mode: "room" | "zoom";
  /** カーソル・フォーカスが合っている物の範囲と、明るくする強さ */
  hiAmt: number;
  hiRect: Rect;
  /** 操作がないまま経った秒数（放送休止に使う） */
  idle: number;
};

/** 最初の状態：WORKS（0 番）が差さっている */
export const initialRoomState = (): RoomState => ({
  cur: 0,
  empty: [1, 0, 0, 0, 0, 0],
  slotEmpty: 1,
  con: 0,
  conAmt: 1,
  led: 1,
  busy: false,
  mode: "room",
  hiAmt: 0,
  hiRect: [0, 0, 0, 0],
  idle: 0,
});

// ---------- 初回の案内と RAIN（ブラウザ内に保存。失敗しても動くように try/catch で囲む） ----------

const KEY_PREFIX = "yuma-portfolio:room:";

/** 初回の案内（部屋の中だけ。テレビに寄ったときの操作は、ブラウン管の中の操作説明で伝える） */
export type HintKind = "room";

export const HINTS: Record<HintKind, string> = {
  room: "棚のソフトを選んで、ゲーム機の ● で始めます",
};

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(KEY_PREFIX + key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    window.localStorage.setItem(KEY_PREFIX + key, value);
  } catch {
    // 保存できなくても、このタブの中では動く
  }
}

/** その案内をもう見たか（最初の操作で「見た」にし、次回からは出さない） */
export const hintSeen = (kind: HintKind) => read(`seen-${kind}`) === "1";
export const markHintSeen = (kind: HintKind) => write(`seen-${kind}`, "1");

/** RAIN の設定（/room の中だけ。初期はオン） */
const loadRain = () => read("rain") !== "0";
const saveRain = (v: boolean) => write("rain", v ? "1" : "0");

const rainListeners = new Set<() => void>();
let rainCache: boolean | null = null;

/** RAIN を React（useSyncExternalStore）から読むための関数 */
export const rainStore = {
  get: () => (rainCache ??= loadRain()),
  /** サーバー描画と最初の hydration では初期値（オン） */
  getServer: () => true,
  set: (v: boolean) => {
    rainCache = v;
    saveRain(v);
    for (const l of rainListeners) l();
  },
  subscribe: (l: () => void) => {
    rainListeners.add(l);
    return () => {
      rainListeners.delete(l);
    };
  },
};
