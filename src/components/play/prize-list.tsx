"use client";

import Image from "next/image";
import { useRef } from "react";
import type { KeyboardEvent } from "react";
import { prizeLabel, textureSrc } from "@/data/works";
import type { Work } from "@/types/work";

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
   * 切り替わるときは、下から現れる 3D の箱と入れ替わるようにフェードで消える。
   */
  overlay?: boolean;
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

  // 2D の箱の見た目（3D に切り替わるとフェードで消える）
  const fade = `effects-on:transition-opacity effects-on:duration-500 ${overlay ? "opacity-0" : ""}`;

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
          // 右に箱の側面（2D）・奥行き（3D）が見える分だけ空ける
          <li key={work.slug} className="flex justify-center pr-2">
            {/* 大きさは使える幅（列の幅）から決まる。広い画面でも 120px まで */}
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
              className={`focus-visible:outline-foreground relative w-full max-w-30 cursor-pointer rounded-[2px] px-1.5 pt-1.5 pb-2 text-left outline-offset-[7px] focus-visible:outline-1 ${
                // 選択中はシャンパンゴールドの縁取り（外側に墨色の細い線）
                hideSelection
                  ? ""
                  : "aria-pressed:shadow-[0_0_0_3px_#f3d6a8,0_0_0_5px_#141415]"
              }`}
            >
              {/* 白い箱（2px の墨色の輪郭線）と、陰になった右側面 */}
              <span
                aria-hidden
                className={`absolute inset-0 rounded-[2px] border-2 border-[#141415] bg-white ${fade}`}
              >
                <span className="absolute top-1 -right-[9px] -bottom-0.5 w-[9px] rounded-r-[2px] border-2 border-l-0 border-[#141415] bg-[#d3cdc1]" />
              </span>
              <span className={`relative block ${fade}`}>
                <Image
                  src={textureSrc(work)}
                  alt=""
                  width={512}
                  height={384}
                  sizes="120px"
                  className="block aspect-[4/3] w-full border-[1.5px] border-[#141415] object-cover"
                />
              </span>
              <span
                className={`relative mt-1.5 flex items-center justify-between gap-1 ${fade}`}
              >
                <span className="truncate font-sans text-[8px] font-semibold tracking-[0.08em] text-[#141415]">
                  {prizeLabel(work)}
                </span>
                {/* 獲得済みの印。白い箱を崩さないよう、刻印のような小さな線だけにする */}
                {isCollected && (
                  <svg
                    aria-hidden
                    width="8"
                    height="8"
                    viewBox="0 0 8 8"
                    className="shrink-0 text-[#141415]"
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
