import { useSyncExternalStore } from "react";

/**
 * UFOキャッチャーの「ロット」。1列に並べきれない作品は、ロットに分けて
 * 筐体右の SWAP で入れ替える（CLAUDE.md の「作品が増えたとき」）。
 */

/**
 * 1列に並べる数。PC（1024px 以上）は 6 個、タブレットや狭い PC（640〜1023px）は 4 個、
 * スマホ（640px 未満）は 3 個。箱が小さくなりすぎて作品名が読めなくならないようにする。
 * prize-list.tsx の grid-cols と crane-game.tsx の --lot も、この区切り（sm / lg）に合わせる。
 */
export const LOT_SIZE = { wide: 6, medium: 4, narrow: 3 } as const;

/** Tailwind の lg（1024px）と sm（640px） */
const WIDE_QUERY = "(min-width: 1024px)";
const MEDIUM_QUERY = "(min-width: 640px)";

function subscribeWidth(onChange: () => void) {
  const queries = [window.matchMedia(WIDE_QUERY), window.matchMedia(MEDIUM_QUERY)];
  queries.forEach((query) => query.addEventListener("change", onChange));
  return () => queries.forEach((query) => query.removeEventListener("change", onChange));
}

function currentLotSize(): number {
  if (window.matchMedia(WIDE_QUERY).matches) return LOT_SIZE.wide;
  if (window.matchMedia(MEDIUM_QUERY).matches) return LOT_SIZE.medium;
  return LOT_SIZE.narrow;
}

/** 今の画面幅での1ロットの数。画面の回転・リサイズで切り替わる */
export function useLotSize(): number {
  return useSyncExternalStore(
    subscribeWidth,
    currentLotSize,
    // サーバー描画では PC の並びにする（狭い画面では hydration 後に切り替わる）
    () => LOT_SIZE.wide,
  );
}

export function lotCount(total: number, lotSize: number): number {
  return Math.max(1, Math.ceil(total / lotSize));
}

/** 全体の何番目（0 始まり）が、何番目のロットに入るか */
export function lotOf(index: number, lotSize: number): number {
  return Math.floor(index / lotSize);
}

/** ロットに入る範囲（全体の番号。end は含まない） */
export function lotRange(lot: number, lotSize: number, total: number) {
  const start = lot * lotSize;
  return { start, end: Math.min(start + lotSize, total) };
}
