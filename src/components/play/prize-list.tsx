"use client";

import Image from "next/image";
import { useRef } from "react";
import type { KeyboardEvent } from "react";
import { prizeLabel, textureSrc } from "@/data/works";
import type { Work } from "@/types/work";

/** 箱を少しずつ傾けて、手で並べたように見せる */
const TILTS = ["-2deg", "1deg", "-1deg", "2deg", "-2deg", "1deg"];

type PrizeListProps = {
  /** 今のロットに並ぶ作品 */
  works: readonly Work[];
  /** 全体の何番目からがこのロットか（0 始まり） */
  start: number;
  /** 選択中の作品（全体の番号） */
  selected: number;
  collected: readonly string[];
  onSelect: (index: number) => void;
  /**
   * 3D の景品の上に重ねるとき true。見た目は 3D が描くので、ボタンの中身は
   * 透明にして（大きさは保つ）、フォーカスと選択の枠だけを見せる。
   */
  overlay?: boolean;
  /**
   * 箱を少し傾けるか（2D 表示）。3D に切り替わる予定のときは、読み込み中の 2D 表示でも
   * 傾けない（切り替わったときに箱が動いて見えないように）。
   */
  tilted?: boolean;
  /** アームの演出中は選択の枠を消す（つかまれた箱は台を離れるので、空いた場所に枠が残らないように） */
  hideSelection?: boolean;
};

/**
 * 景品台に並ぶ作品の箱。選択は常にこの DOM のボタンで行う（キーボード・スクリーンリーダー対応）。
 * ← → で選択を動かし、Tab では選択中の1個にだけ止まる。
 */
export function PrizeList({
  works,
  start,
  selected,
  collected,
  onSelect,
  overlay = false,
  tilted = true,
  hideSelection = false,
}: PrizeListProps) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  function moveFocus(event: KeyboardEvent, position: number) {
    const step =
      event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : undefined;
    if (step === undefined) return;
    event.preventDefault();
    const next = position + step;
    if (next < 0 || next >= works.length) return;
    onSelect(start + next);
    buttons.current[next]?.focus();
  }

  return (
    <ul
      aria-label="景品"
      className="grid grid-cols-3 items-end gap-3 sm:grid-cols-4 md:gap-3.5 lg:grid-cols-6"
    >
      {works.map((work, position) => {
        const index = start + position;
        const isSelected = index === selected;
        const isCollected = collected.includes(work.slug);
        return (
          <li key={work.slug} className="flex justify-center">
            <button
              ref={(element) => {
                buttons.current[position] = element;
              }}
              type="button"
              data-prize={work.slug}
              aria-pressed={isSelected}
              aria-label={`${work.title}${isCollected ? "（獲得済み）" : ""}`}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => onSelect(index)}
              onKeyDown={(event) => moveFocus(event, position)}
              // 3D では箱の向きを 3D 側で付ける（DOM を回すと測った位置がずれる）
              style={
                tilted && !overlay
                  ? { rotate: TILTS[position % TILTS.length] }
                  : undefined
              }
              className={`focus-visible:outline-foreground w-full max-w-26 cursor-pointer rounded-[1px] px-1.5 pt-1.5 pb-2 text-left outline-offset-[7px] focus-visible:outline-1 ${
                overlay
                  ? "bg-transparent"
                  : "bg-[linear-gradient(90deg,#e7e5e0,#ffffff_40%,#efeee9)] shadow-[5px_12px_16px_rgba(60,50,40,0.28),inset_0_1px_0_#ffffff]"
              } ${
                // 選択中はシャンパンゴールドの縁取り（外側に墨色の細い線）
                hideSelection
                  ? ""
                  : "aria-pressed:shadow-[0_0_0_3px_#f3d6a8,0_0_0_5px_#141415]"
              }`}
            >
              <span
                className={`relative block overflow-hidden ${overlay ? "invisible" : ""}`}
              >
                <Image
                  src={textureSrc(work)}
                  alt=""
                  width={512}
                  height={384}
                  sizes="104px"
                  className="block aspect-[4/3] w-full object-cover"
                />
                {/* 箱の窓のフィルムに映る光 */}
                <span className="absolute inset-0 bg-[linear-gradient(125deg,rgba(255,255,255,0.35)_0%,rgba(255,255,255,0)_40%)]" />
              </span>
              <span
                className={`mt-1.5 flex items-center justify-between gap-1 ${overlay ? "invisible" : ""}`}
              >
                <span className="text-foreground truncate font-sans text-[8px] tracking-[0.1em]">
                  {prizeLabel(work)}
                </span>
                {/* 獲得済みの印。白い箱を崩さないよう、刻印のような小さな線だけにする */}
                {isCollected && (
                  <svg
                    aria-hidden
                    width="8"
                    height="8"
                    viewBox="0 0 8 8"
                    className="text-muted shrink-0"
                  >
                    <path
                      d="M1.2 4.2 3.2 6.1 6.8 1.9"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
