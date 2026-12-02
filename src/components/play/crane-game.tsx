"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { CraneController } from "@/components/play/crane-controller";
import { FlatArm, FlatGlassBackdrop, FlatStand } from "@/components/play/crane-flat";
import { PrizeCard } from "@/components/play/prize-card";
import { PrizeInfo } from "@/components/play/prize-info";
import { PrizeList } from "@/components/play/prize-list";
import { useGlassLayout } from "@/components/play/use-glass-layout";
import { useReducedEffects, useSound } from "@/components/options/options-provider";
import { lotCount, lotOf, lotRange, useLotSize } from "@/lib/lots";
import { addCollected } from "@/lib/save-data";
import { useCollected } from "@/lib/use-collected";
import { useWebGL } from "@/lib/webgl";
import type { Work } from "@/types/work";

/** ガラスの中の 3D。読み込み中も 2D 表示のまま操作できる */
const CraneScene = dynamic(() => import("@/components/play/crane-scene"), { ssr: false });

const pad = (value: number) => String(value).padStart(2, "0");

/**
 * UFOキャッチャー（/play）。
 * 3D 表示では、← → を押している間アームが横に動き、GRAB で下ろして景品を取る。
 * 下降中にいちばん近い景品へ吸い寄せるので、必ず取れる（物理演算は使わない）。
 * 景品を直接選ぶと、アームが自動でその上へ動く。演出中は GRAB か Esc で獲得まで飛ばせる。
 * 2D 表示（WebGL が使えない・演出オフ・「視差効果を減らす」）では、← → で景品を1つずつ選び、
 * GRAB ですぐに獲得する。
 * どちらでも操作はすべて DOM のボタンで行い、作品情報は選んだ時点で下に出す。
 */
export function CraneGame({ works }: { works: readonly Work[] }) {
  const play = useSound();
  const collected = useCollected();
  const lotSize = useLotSize();
  const webgl = useWebGL();
  const reducedEffects = useReducedEffects();
  /** 3D で表示するか。WebGL が使えない・演出オフ・「視差効果を減らす」では 2D のまま */
  const use3D = webgl && !reducedEffects;
  /**
   * 3D の最初の1枚を描き終えたか。それまでは 2D 表示を見せておく。
   * 描けたら 3D を 2D の上にフェードで重ねる（2D は下に残すので、途中で空白にならない）
   */
  const [sceneReady, setSceneReady] = useState(false);
  const show3D = use3D && sceneReady;
  const onSceneReady = useCallback(() => setSceneReady(true), []);
  const glassRef = useRef<HTMLDivElement>(null);
  /** アームの動き（3D 表示のとき） */
  const [controller] = useState(() => new CraneController());
  /** アームの演出中か */
  const [busy, setBusy] = useState(false);
  /** アームが左右の端にいるか */
  const [edge, setEdge] = useState({ atMin: true, atMax: false });

  /** 選択中の作品（全体の番号）。ロットはここから決まる */
  const [selected, setSelected] = useState(0);
  /** 獲得して、取り出し口にカードが出ている作品 */
  const [won, setWon] = useState<Work | null>(null);
  /** スクリーンリーダーへのお知らせ */
  const [announcement, setAnnouncement] = useState("");

  const total = works.length;
  const lots = lotCount(total, lotSize);
  const lot = lotOf(selected, lotSize);
  const { start, end } = lotRange(lot, lotSize, total);
  const position = selected - start;
  const work = works[selected];
  const layout = useGlassLayout(glassRef, `${start}-${end}`);

  /** 獲得。選んだ景品は必ず取れる。取った景品は台に戻り（補充され）、また取れる */
  const win = useCallback(
    (prize: Work) => {
      addCollected(prize.slug);
      setWon(prize);
      play("get");
      setAnnouncement(`${prize.title} を獲得しました。図鑑に登録しました`);
    },
    [play],
  );

  // アームからの知らせ。ロット内の番号を、全体の番号に直して使う
  const latest = useRef({ start, selected, works, play, win });
  useEffect(() => {
    latest.current = { start, selected, works, play, win };
  });
  useEffect(() => {
    controller.setEvents({
      onSelect: (index) => {
        const { start, selected, play } = latest.current;
        if (start + index === selected) return;
        play("move");
        setSelected(start + index);
      },
      onWin: (index) => {
        const { start, works, win } = latest.current;
        const prize = works[start + index];
        if (prize) win(prize);
      },
      onBusyChange: setBusy,
      onEdgeChange: setEdge,
    });
  }, [controller]);

  // ロットの入れ替え・画面幅の変化・3D と 2D の切り替えでは、アームを選択中の景品の上に置き直す
  useEffect(() => {
    controller.reset(latest.current.selected - start);
  }, [controller, start, end, show3D]);

  const select = useCallback(
    (index: number) => {
      if (index === selected || busy) return;
      play("move");
      setSelected(index);
      // 景品を直接選んだら、アームが自動でその上へ動く
      if (show3D) controller.moveTo(index - start);
    },
    [play, selected, busy, show3D, controller, start],
  );

  /** 2D 表示の ← →：景品を1つずつ選ぶ */
  function move(step: -1 | 1) {
    const next = selected + step;
    if (next < start || next >= end) return;
    select(next);
  }

  function swap() {
    if (busy) return;
    const nextLot = (lot + 1) % lots;
    play("toggle");
    setSelected(lotRange(nextLot, lotSize, total).start);
    setAnnouncement(`景品を入れ替えました。LOT ${pad(nextLot + 1)} / ${pad(lots)}`);
  }

  function grab() {
    if (!show3D) {
      // 2D 表示ではアームの演出がないので、すぐに獲得にする
      win(work);
      return;
    }
    if (busy) {
      controller.skip();
      return;
    }
    play("grab");
    setWon(null);
    setAnnouncement(`アームを下ろしています。GRAB か Esc で獲得まで飛ばせます`);
    controller.grab();
  }

  // 3D 表示のキーボード操作。← → を押している間アームが動き、Esc で演出を飛ばす
  useEffect(() => {
    if (!show3D) return;
    const isTyping = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
    const onKeyDown = (event: KeyboardEvent) => {
      // 景品のボタンの ← → は、景品を1つずつ選ぶ操作（prize-list.tsx）が先に受け取る
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey)
        return;
      if (isTyping(event.target)) return;
      if (event.key === "Escape" && controller.busy) {
        controller.skip();
        return;
      }
      const direction =
        event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
      if (direction === 0) return;
      event.preventDefault();
      if (!event.repeat) controller.press(direction);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") controller.release();
    };
    // ボタンの外で指を離した・別のタブに移ったときも、アームを止める
    const stop = () => controller.release();
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("blur", stop);
    };
  }, [show3D, controller]);

  const closeCard = useCallback(() => {
    play("cancel");
    setWon(null);
  }, [play]);

  if (!work) return null;

  return (
    <div className="flex flex-col gap-12 pb-12 max-md:gap-10">
      <h1 className="sr-only">UFOキャッチャー</h1>

      <section
        aria-label="UFOキャッチャーの筐体"
        className="relative flex justify-center px-4 sm:px-12"
      >
        {/* 筐体。墨色の 2px の輪郭線と、下方向の小さな影（トゥーン調） */}
        <div className="relative flex w-full max-w-[980px] flex-col rounded-[14px] border-2 border-[#141415] bg-[#1f1f22] shadow-[0_6px_0_#cfcac1]">
          {/* 上部の帯 */}
          <div className="flex h-11 items-center justify-end px-6 max-md:h-10 max-md:px-4">
            <CabinetLabel>
              LOT {pad(lot + 1)} / {pad(lots)}
            </CabinetLabel>
          </div>

          {/* ガラスの中と、右側の SWAP */}
          <div className="flex gap-2.5 px-2.5 max-md:px-2">
            {/* 枠線は外側の箱に付ける（測る箱の内側に 3D がぴったり収まるように） */}
            <div className="flex-1 overflow-hidden rounded-[4px] border-2 border-[#141415]">
              <div
                ref={glassRef}
                className="relative h-[340px] overflow-hidden bg-[linear-gradient(180deg,#f6f3ed_0%,#f6f3ed_82%,#e6e0d5_82%)] max-md:h-[260px]"
              >
                {/* 2D 表示。3D の下にいつも残しておく */}
                <FlatGlassBackdrop />
                <div className="absolute inset-y-0 right-3.5 left-[150px] [--lot:3] max-md:right-2 max-md:left-16 sm:[--lot:4] lg:[--lot:6]">
                  <FlatArm position={position} />
                </div>
                {use3D && layout && work && (
                  <div
                    className={`absolute inset-0 z-[1] transition-opacity duration-500 ${show3D ? "opacity-100" : "opacity-0"}`}
                  >
                    <CraneScene
                      layout={layout}
                      works={works}
                      columns={lotSize}
                      controller={controller}
                      collected={collected}
                      onReady={onSceneReady}
                    />
                  </div>
                )}
                {/* 景品の並び。列数（--lot）は lots.ts の LOT_SIZE と合わせる（3 / sm:4 / lg:6）。
                    ボタンは 3D の上に重ねる */}
                <div className="absolute inset-y-0 right-3.5 left-[150px] [--lot:3] max-md:right-2 max-md:left-16 sm:[--lot:4] lg:[--lot:6]">
                  <FlatStand />
                  <div
                    data-measure="shelf"
                    className="absolute inset-x-0 bottom-6.5 z-[2] max-md:bottom-5"
                  >
                    <PrizeList
                      works={works.slice(start, end)}
                      start={start}
                      selected={selected}
                      collected={collected}
                      onSelect={select}
                      overlay={show3D}
                      hideSelection={busy}
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="flex w-21 flex-col items-center justify-center gap-2.5 max-md:hidden">
              <SwapButton disabled={lots < 2 || busy} onClick={swap} />
              <CabinetLabel>SWAP</CabinetLabel>
            </div>
          </div>

          {/* 操作盤 */}
          <div className="relative flex h-23 items-center justify-end gap-4 px-8 max-md:h-20 max-md:gap-2.5 max-md:px-3.5">
            <div className="md:hidden">
              <SwapButton disabled={lots < 2 || busy} onClick={swap} small />
            </div>
            {show3D ? (
              <>
                <HoldButton
                  label="アームを左へ（押している間動く）"
                  disabled={busy || edge.atMin}
                  onPress={() => controller.press(-1)}
                  onRelease={() => controller.release()}
                >
                  ←
                </HoldButton>
                <HoldButton
                  label="アームを右へ（押している間動く）"
                  disabled={busy || edge.atMax}
                  onPress={() => controller.press(1)}
                  onRelease={() => controller.release()}
                >
                  →
                </HoldButton>
              </>
            ) : (
              <>
                <ControlButton
                  label="左の景品へ"
                  disabled={selected <= start}
                  onClick={() => move(-1)}
                >
                  ←
                </ControlButton>
                <ControlButton
                  label="右の景品へ"
                  disabled={selected >= end - 1}
                  onClick={() => move(1)}
                >
                  →
                </ControlButton>
              </>
            )}
            <button
              type="button"
              aria-label={
                busy
                  ? "GRAB（演出を飛ばして、すぐに獲得する）"
                  : `GRAB（${work.title} を取る）`
              }
              onClick={grab}
              className={`${TOON_BUTTON} size-16.5 bg-[linear-gradient(180deg,#f3d6a8_0%,#f3d6a8_55%,#d8b27a_55%)] font-sans text-xs font-bold tracking-[0.1em] max-md:size-14 max-md:text-[11px]`}
            >
              GRAB
            </button>

            {won && <PrizeCard key={won.slug} work={won} onClose={closeCard} />}
          </div>
        </div>
      </section>

      <PrizeInfo work={work} index={selected} total={total} />

      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}

function CabinetLabel({ children }: { children: ReactNode }) {
  return (
    <span className="font-mono text-[10px] tracking-[0.3em] whitespace-nowrap text-[#b5b1a8] max-md:text-[9px] max-md:tracking-[0.24em]">
      {children}
    </span>
  );
}

/**
 * 筐体の丸いボタン（トゥーン調）。墨色の 2px の輪郭線、上下 2 色の塗り分け、下方向の小さな影。
 * 押すと影の分だけ沈む。
 */
const TOON_BUTTON =
  "grid shrink-0 cursor-pointer place-items-center rounded-full border-2 border-[#141415] text-[#141415] shadow-[0_3px_0_#141415] outline-offset-4 focus-visible:outline-2 focus-visible:outline-[#f3d6a8] active:translate-y-[3px] active:shadow-none disabled:cursor-not-allowed disabled:opacity-40 disabled:active:translate-y-0 disabled:active:shadow-[0_3px_0_#141415]";

/** ← → SWAP の白いボタンの塗り（上が白、下が少し暗い） */
const LIGHT_FILL = "bg-[linear-gradient(180deg,#ffffff_0%,#ffffff_55%,#e1ddd5_55%)]";

function ControlButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`${TOON_BUTTON} ${LIGHT_FILL} size-12 text-[15px] font-semibold max-md:size-11`}
    >
      {children}
    </button>
  );
}

/**
 * 押している間だけ働くボタン（3D 表示の ← →）。マウス・タッチは長押し、
 * キーボードは Space / Enter を押している間。短く押すと隣の景品まで動く（crane-controller.ts）。
 * 端に来て押せなくなっても指を離したことを取りこぼさないよう、disabled ではなく aria-disabled にする。
 */
function HoldButton({
  label,
  disabled,
  onPress,
  onRelease,
  children,
}: {
  label: string;
  disabled: boolean;
  onPress: () => void;
  onRelease: () => void;
  children: ReactNode;
}) {
  const isActivationKey = (event: ReactKeyboardEvent) =>
    event.key === " " || event.key === "Enter";
  return (
    <button
      type="button"
      aria-label={label}
      aria-disabled={disabled}
      onPointerDown={(event) => {
        if (disabled || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        onPress();
      }}
      onPointerUp={onRelease}
      onPointerCancel={onRelease}
      onLostPointerCapture={onRelease}
      onKeyDown={(event) => {
        if (!isActivationKey(event)) return;
        event.preventDefault();
        if (!disabled && !event.repeat) onPress();
      }}
      onKeyUp={(event) => {
        if (isActivationKey(event)) onRelease();
      }}
      // 長押しでメニューや文字の選択が出ないようにする
      onContextMenu={(event) => event.preventDefault()}
      className={`${TOON_BUTTON} ${LIGHT_FILL} size-12 touch-none text-[15px] font-semibold select-none [-webkit-touch-callout:none] aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:active:translate-y-0 aria-disabled:active:shadow-[0_3px_0_#141415] max-md:size-11`}
    >
      {children}
    </button>
  );
}

function SwapButton({
  disabled,
  onClick,
  small,
}: {
  disabled: boolean;
  onClick: () => void;
  small?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label="SWAP（景品を次のロットに入れ替える）"
      disabled={disabled}
      onClick={onClick}
      className={`${TOON_BUTTON} ${LIGHT_FILL} ${small ? "size-11" : "size-12.5"}`}
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <path d="M3 12a9 9 0 0 1 15.5-6.3L21 8" />
        <path d="M21 3v5h-5" />
        <path d="M21 12a9 9 0 0 1-15.5 6.3L3 16" />
        <path d="M3 21v-5h5" />
      </svg>
    </button>
  );
}
