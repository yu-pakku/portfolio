"use client";

import Image from "next/image";
import { useRef } from "react";
import type { KeyboardEvent } from "react";
import { prizeLabel } from "@/data/works";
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
  /** アームの演出中は選択の枠を消す（つかまれた箱は台を離れるので、空いた場所に枠が残らないように） */
  hideSelection?: boolean;
  /** アームが運んでいて、台から消えている箱（ロット内の番号） */
  carried?: number | null;
  /** 台に補充されている箱（ロット内の番号）。奥から現れる動きを見せる */
  refill?: number | null;
};

/**
 * 景品台に並ぶ作品の箱。選択は常にこの DOM のボタンで行う（キーボード・スクリーンリーダー対応）。
 * ← → で選択を動かし、Tab では選択中の1個にだけ止まる。
 * アームはボタンの位置を測って動く（crane-flat.tsx の data-prize）。
 */
export function PrizeList({
  works,
  start,
  selected,
  collected,
  onSelect,
  hideSelection = false,
  carried = null,
  refill = null,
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
          // 右に箱の側面が見える分だけ空ける
          <li key={work.slug} className="flex justify-center pr-2">
            {/* 大きさは使える幅（列の幅）から決まる。広い画面でも 120px まで。
                ボタン自体は動かさない（アームが位置を測るため）。動かすのは中の箱の見た目だけ */}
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
              className={`focus-visible:outline-foreground relative block w-full max-w-30 cursor-pointer rounded-[2px] text-left outline-offset-[7px] focus-visible:outline-1 ${
                // 選択中はシャンパンゴールドの縁取り（外側に墨色の細い線）
                hideSelection
                  ? ""
                  : "aria-pressed:shadow-[0_0_0_3px_#f3d6a8,0_0_0_5px_#141415]"
              }`}
            >
              <PrizeBox
                work={work}
                isCollected={isCollected}
                className={
                  position === carried
                    ? "invisible"
                    : position === refill
                      ? "effects-on:animate-prize-refill"
                      : ""
                }
              />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * 景品の箱の見た目。白い化粧箱（2px の墨色の輪郭線）と陰になった右側面、
 * 作品画面の窓、小さな英字の作品名。アームが運ぶ箱（crane-flat.tsx）もこれを使う。
 */
export function PrizeBox({
  work,
  isCollected = false,
  className = "",
}: {
  work: Work;
  isCollected?: boolean;
  className?: string;
}) {
  return (
    <span aria-hidden className={`relative block px-1.5 pt-1.5 pb-2 ${className}`}>
      <span className="absolute inset-0 rounded-[2px] border-2 border-[#141415] bg-white">
        <span className="absolute top-1 -right-[9px] -bottom-0.5 w-[9px] rounded-r-[2px] border-2 border-l-0 border-[#141415] bg-[#d3cdc1]" />
      </span>
      <Image
        src={work.image.src}
        alt=""
        width={1280}
        height={720}
        sizes="120px"
        className="relative block aspect-[4/3] w-full border-[1.5px] border-[#141415] object-cover"
      />
      <span className="relative mt-1.5 flex items-center justify-between gap-1">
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
    </span>
  );
}
