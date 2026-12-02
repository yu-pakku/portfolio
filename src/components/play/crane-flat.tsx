/**
 * ガラスの中の 2D 表示（デザイン「④' トゥーン調（シンプル）」を CSS と SVG で組んだもの）。
 * 3D が使えないとき・演出オフのとき、また 3D の最初のフレームが描かれるまで表示する。
 * 3D はこの DOM の位置（data-measure）を測って床・取り出し口を置き、描けたら上にフェードで重なる。
 * 景品のボタンはこの上に DOM で重ねる（prize-list.tsx）。
 */

/** 輪郭線（墨色） */
const INK = "#141415";

/** ガラスの中のレール・取り出し口。すべて飾りなので読み上げない */
export function FlatGlassBackdrop() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      {/* アームのレール */}
      <div className="absolute inset-x-6 top-5 h-2 border-2 border-[#141415] bg-[#dcd8d0] max-md:inset-x-3 max-md:top-3" />
      {/* 取り出し口（アクリルの囲いと、落とし口） */}
      <div
        data-measure="chute"
        className="absolute bottom-0 left-3.5 h-29 w-28 rounded-t-[3px] border-2 border-b-0 border-[#141415] bg-white/40 max-md:left-2 max-md:h-20 max-md:w-12"
      >
        <div className="absolute inset-x-2 bottom-0 h-5.5 border-2 border-b-0 border-[#141415] bg-[#3d3933] max-md:inset-x-1 max-md:h-4" />
      </div>
    </div>
  );
}

/**
 * 景品が並ぶ範囲（台座は置かず、床に直接並べる）。
 * 見た目はなく、3D が景品の並びの位置を測るためだけに置く。
 */
export function FlatStand() {
  return (
    <div
      aria-hidden
      data-measure="stand"
      className="pointer-events-none invisible absolute inset-x-0 bottom-0 h-13.5 max-md:h-10"
    />
  );
}

/**
 * アーム。選択中の景品の真上に来る。爪は 3D と同じく左右 2 本。
 * 位置は景品台の列数（CSS 変数 --lot）から計算するので、測らなくてもずれない。
 */
export function FlatArm({ position }: { position: number }) {
  return (
    <div
      aria-hidden
      style={{ left: `calc(${position + 0.5} * 100% / var(--lot))` }}
      className="effects-on:transition-[left] effects-on:duration-500 pointer-events-none absolute top-[22px] w-20 -translate-x-1/2 ease-[cubic-bezier(0.4,0,0.2,1)] max-md:top-3 max-md:origin-top max-md:scale-75"
    >
      <svg
        width="80"
        height="130"
        viewBox="0 0 80 130"
        fill="none"
        stroke={INK}
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        className="block"
      >
        <rect x="22" y="4" width="36" height="12" rx="2" fill="#ece9e2" />
        <line x1="40" y1="16" x2="40" y2="78" />
        <rect x="26" y="78" width="28" height="18" rx="4" fill="#d9d5cd" />
        <path d="M30 96 L18 112 L23 124" strokeWidth="3" />
        <path d="M50 96 L62 112 L57 124" strokeWidth="3" />
      </svg>
    </div>
  );
}
