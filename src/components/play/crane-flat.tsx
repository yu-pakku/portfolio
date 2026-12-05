"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, RefObject } from "react";
import type { CraneController, ShelfState } from "@/components/play/crane-controller";
import { PrizeBox } from "@/components/play/prize-list";
import { Swing } from "@/components/play/swing";
import type { Work } from "@/types/work";

/**
 * ガラスの中の 2D 表示（デザイン「④' トゥーン調（シンプル）」を CSS と SVG で組んだもの）。
 *
 * アームはチェーンで吊るす。チェーンは輪のタイルを縦に繰り返した帯で、台車の下で切り抜いて
 * 見せる。アームが下りると帯が下にずれて上から繰り出され、上がると巻き取られて見える。
 * アームの先は台車を支点にした振り子として揺れる（swing.ts。見た目だけ）。
 *
 * 動きはすべて transform だけで付け、毎フレーム React を描き直さない（requestAnimationFrame
 * で DOM の style を直接書く）。動いていない間はフレームを回さない。
 */

/** 輪郭線（墨色） */
const INK = "#141415";

/** チェーンの輪 1 つ分（正面の輪と、横から見た輪）。線は 2px */
const LINK = { width: 12, height: 20 };
const CHAIN_TILE = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${LINK.width}" height="${LINK.height}" viewBox="0 0 12 20" fill="none" stroke="${INK}" stroke-width="2"><rect x="2" y="1" width="8" height="12" rx="4"/><rect x="4.5" y="-11" width="3" height="12" rx="1.5" fill="#dcd8d0"/><rect x="4.5" y="9" width="3" height="12" rx="1.5" fill="#dcd8d0"/></svg>`,
)}")`;

/**
 * アームの先（つり具と爪）の寸法。箱の幅 96px のときの値で、実際は箱の幅に合わせて
 * 拡大・縮小する（--k）。線の太さは変えない。
 */
const HEAD = {
  /** つり具の上端から、つかんだ箱の上端まで */
  gripOffset: 40,
  /** 爪の付け根（つり具の中心からの横の距離・上端からの高さ） */
  pivot: { x: 14, y: 18 },
};

/**
 * 爪の角度（度。正の値で外へ開く）。待機（少しすぼめる）・大きく開いたとき。
 * 景品をはさむと 0（箱の幅に合う形）になる
 */
const CLAW_ANGLE = { idle: -10, open: 24 };

/** 台車の上端から、振り子の支点（台車の下端）まで */
const PIVOT_OFFSET = 11;

/** 箱の右側面の分、アームの中心を箱のボタンの中心から右にずらす（prize-list.tsx の pr-2） */
const BOX_SIDE_OFFSET = 4;

/** ガラスの中の寸法（px。ガラスの左上が原点）。リサイズ・ロットの入れ替えのたびに測る */
type Geometry = {
  /** 左端の景品の真上（スロット 0）の横の位置と、景品の間隔 */
  x0: number;
  pitch: number;
  /** 台車の下端（振り子の支点の高さ） */
  pivotY: number;
  box: { width: number; height: number; top: number };
  /** 箱の幅に合わせたアームの先の倍率 */
  k: number;
  /** つり具の上端の高さ：待機・箱をつかむ・持ち上げたとき */
  idleY: number;
  gripY: number;
  liftY: number;
  /**
   * 取り出し口の中心・落とし口の幅と、景品を放すときにアームが止まる横の位置。
   * 取り出し口はガラスの左端に寄っているので、中心の真上で爪を開くと爪の先がガラスの
   * 端にかかる（スマホ）。止まる位置だけを、爪を開ききれるところまで右にずらす
   */
  chute: { x: number; inner: number; release: number };
  glassWidth: number;
  glassHeight: number;
  /** チェーンのいちばん長いとき */
  chainMax: number;
};

function measure(
  glass: HTMLElement,
  carriage: HTMLElement,
  chute: HTMLElement,
): Geometry | null {
  const origin = glass.getBoundingClientRect();
  const buttons = glass.querySelectorAll<HTMLElement>("[data-prize]");
  const first = buttons[0];
  if (!first || origin.width === 0) return null;
  // ボタンは動かさないので、そのまま測ってよい（動くのは中の箱の見た目だけ）
  const centerOf = (element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    return rect.left + rect.width / 2 - origin.left;
  };
  const firstRect = first.getBoundingClientRect();
  const x0 = centerOf(first) + BOX_SIDE_OFFSET;
  const pitch = buttons[1]
    ? centerOf(buttons[1]) - centerOf(first)
    : firstRect.width + 16;
  const box = {
    width: first.offsetWidth,
    height: first.offsetHeight,
    top: firstRect.top - origin.top,
  };
  const k = box.width / 96;
  // 台車は横にしか動かないので、上端はいつも同じ
  const pivotY = carriage.getBoundingClientRect().top - origin.top + PIVOT_OFFSET;
  const chuteRect = chute.getBoundingClientRect();

  const gripY = box.top - HEAD.gripOffset * k;
  // 持ち上げたとき、運ぶ箱の下が並んだ箱より少し上に来る高さ。チェーンは輪 2 つ分は残す
  const liftY = Math.max(
    pivotY + LINK.height * 2,
    box.top - 14 - box.height - HEAD.gripOffset * k,
  );
  const idleY = Math.min(gripY, liftY + (gripY - liftY) * 0.3);
  const geometry: Geometry = {
    x0,
    pitch,
    pivotY,
    box,
    k,
    idleY,
    gripY,
    liftY,
    chute: {
      x: chuteRect.left + chuteRect.width / 2 - origin.left,
      inner: Math.max(24, chuteRect.width - 16),
      release: 0,
    },
    glassWidth: origin.width,
    glassHeight: origin.height,
    chainMax: gripY - pivotY + LINK.height,
  };
  // 揺れていないときに爪を開ききっても、左の爪の先がガラスの端から EDGE_MARGIN 内側に収まる位置
  const openLeft = clawExtent(geometry, 0, 0, 0, CLAW_ANGLE.open).left;
  geometry.chute.release = Math.max(geometry.chute.x, EDGE_MARGIN - openLeft);
  return geometry;
}

/** つり具の上端の高さ（drop：0 が待機、1 がつかむ高さ、-1 が持ち上げた高さ） */
function headY(geometry: Geometry, drop: number): number {
  const { idleY, gripY, liftY } = geometry;
  return drop >= 0 ? idleY + drop * (gripY - idleY) : idleY + drop * (idleY - liftY);
}

const lerp = (from: number, to: number, t: number) => from + (to - from) * t;

/** 爪の形（付け根からの位置。右の爪。左の爪は左右を反対にする） */
const CLAW_POINTS = [
  { x: 46, y: 30 },
  { x: 38, y: 54 },
] as const;

/** 爪の先をガラスの端からこれだけ内側に収める（線の太さを含む） */
const EDGE_MARGIN = 5;

/** (x, y) を時計回りに radians だけ回す（CSS の rotate と同じ向き） */
const rotate = (x: number, y: number, radians: number) => ({
  x: x * Math.cos(radians) - y * Math.sin(radians),
  y: x * Math.sin(radians) + y * Math.cos(radians),
});

/**
 * 爪のいちばん外側の横の位置（ガラスの左端が 0）。振り子の揺れも含めて計算する。
 * @param x 台車の横の位置
 * @param length チェーンの長さ（支点からつり具の上端まで）
 * @param swing 振り子の角度（ラジアン）
 * @param angle 爪の開き（度）
 */
function clawExtent(
  g: Geometry,
  x: number,
  length: number,
  swing: number,
  angle: number,
) {
  let left = Infinity;
  let right = -Infinity;
  for (const side of [-1, 1] as const) {
    // 右の爪は反時計回り（-angle）、左の爪は時計回り（+angle）に回すと開く
    const clawTurn = (-side * angle * Math.PI) / 180;
    for (const point of CLAW_POINTS) {
      const local = rotate(side * point.x * g.k, point.y * g.k, clawTurn);
      const inHead = {
        x: side * HEAD.pivot.x * g.k + local.x,
        y: length + HEAD.pivot.y * g.k + local.y,
      };
      const placed = rotate(inHead.x, inHead.y, swing);
      left = Math.min(left, x + placed.x);
      right = Math.max(right, x + placed.x);
    }
  }
  return { left, right };
}

/** 爪がガラスの内側に収まるか */
function clawFits(g: Geometry, x: number, length: number, swing: number, angle: number) {
  const { left, right } = clawExtent(g, x, length, swing, angle);
  return left >= EDGE_MARGIN && right <= g.glassWidth - EDGE_MARGIN;
}

/**
 * 爪がガラスの端からはみ出さないようにする（スマホの取り出し口の上・端の景品の上で大きく揺れたとき）。
 * まず爪の開き幅を小さくし（待機の角度まで）、それでも収まらなければ揺れの角度を端の手前で止める。
 * 収まっているときは何も変えない。
 */
function fitClaw(g: Geometry, x: number, length: number, swing: number, angle: number) {
  if (clawFits(g, x, length, swing, angle)) return { angle, swing };
  let fitted = angle;
  while (fitted > CLAW_ANGLE.idle && !clawFits(g, x, length, swing, fitted)) fitted -= 1;
  fitted = Math.max(fitted, CLAW_ANGLE.idle);
  if (clawFits(g, x, length, swing, fitted)) return { angle: fitted, swing };
  // 揺れを小さくして、収まるいちばん大きな角度を探す（二分探索）
  let low = 0;
  let high = 1;
  for (let i = 0; i < 12; i++) {
    const middle = (low + high) / 2;
    if (clawFits(g, x, length, swing * middle, fitted)) low = middle;
    else high = middle;
  }
  return { angle: fitted, swing: swing * low };
}

/** ガラスの中のアームのレール。飾りなので読み上げない */
export function FlatGlassBackdrop() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      <div className="absolute inset-x-6 top-5 h-2 border-2 border-[#141415] bg-[#dcd8d0] max-md:inset-x-3 max-md:top-3" />
    </div>
  );
}

type CraneArmProps = {
  controller: CraneController;
  /** 今のロットに並ぶ作品（運ぶ箱の見た目に使う） */
  works: readonly Work[];
  collected: readonly string[];
  /** 運んでいる・落ちている箱 */
  carried: ShelfState["carried"];
  /** 演出オフ・「視差効果を減らす」。揺らさず、選んだ景品の上にすぐ置く */
  still: boolean;
  /** ロットや並べる数が変わったら測り直す */
  layoutKey: string;
};

/**
 * アーム（台車・チェーン・つり具・爪）と、取り出し口、落ちていく箱。
 * 位置は controller の state（スロット・高さ・爪の開き）から毎フレーム計算する。
 */
export function CraneArm({
  controller,
  works,
  collected,
  carried,
  still,
  layoutKey,
}: CraneArmProps) {
  const layerRef = useRef<HTMLDivElement>(null);
  const carriageRef = useRef<HTMLDivElement>(null);
  const pendulumRef = useRef<HTMLDivElement>(null);
  const chainRef = useRef<HTMLDivElement>(null);
  const chainClipRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const leftClawRef = useRef<HTMLDivElement>(null);
  const rightClawRef = useRef<HTMLDivElement>(null);
  const chuteRef = useRef<HTMLDivElement>(null);
  const fallingRef = useRef<HTMLDivElement>(null);

  const geometry = useRef<Geometry | null>(null);
  const [swing] = useState(() => new Swing());
  /** 1 フレーム分を描く（ループの外からも呼ぶ） */
  const render = useRef<(dt: number) => void>(() => {});

  // 描く処理。DOM の style を直接書き、React は描き直さない
  useLayoutEffect(() => {
    let generation = controller.generation;
    let lastPhase = controller.state.phase;
    /** 落ち始めた位置（箱の左上）。落ちている間だけ */
    let fallFrom: { x: number; y: number } | null = null;

    render.current = (dt) => {
      const g = geometry.current;
      const { state } = controller;
      if (!g) return;
      const x = g.x0 + state.slot * g.pitch;
      const head = headY(g, state.drop);
      const length = head - g.pivotY;

      // 位置を飛ばした（演出を飛ばした・ロットを入れ替えた）ときは、揺らさずに置き直す
      if (controller.generation !== generation || still) {
        generation = controller.generation;
        swing.reset();
      }
      if (!still) {
        // 景品を持ち上げた瞬間に、少し揺れを足す（箱の重みで振れる）。
        // 箱がガラスの中央の側へ振れる向きにする（端の箱が取り出し口やガラスの端にかからないように）
        if (state.phase === "lift" && lastPhase !== "lift") {
          swing.kick(x < g.glassWidth / 2 ? -1 : 1, 0.8);
        }
        const settle = state.phase === "drop" || state.phase === "close";
        const reach =
          length + HEAD.gripOffset * g.k + (state.held === null ? 0 : g.box.height / 2);
        swing.step(dt, x, reach, settle);
      }
      lastPhase = state.phase;

      const fitted = fitClaw(
        g,
        x,
        length,
        swing.angle,
        lerp(CLAW_ANGLE.idle, CLAW_ANGLE.open, state.claw) * (1 - state.grip),
      );
      // 端の手前で止めた揺れは、振り子の側にも反映する（そこで折り返す）
      if (fitted.swing !== swing.angle) swing.limit(fitted.swing);
      const angle = fitted.angle;
      carriageRef.current!.style.transform = `translate3d(${x}px,0,0)`;
      pendulumRef.current!.style.transform = `rotate(${swing.angle}rad)`;
      chainRef.current!.style.transform = `translate3d(0,${length - g.chainMax}px,0)`;
      headRef.current!.style.transform = `translate3d(0,${length}px,0)`;
      rightClawRef.current!.style.transform = `rotate(${-angle}deg)`;
      leftClawRef.current!.style.transform = `rotate(${angle}deg)`;

      // 落ちていく箱。放した位置から、取り出し口の奥へ吸い込まれるように落ちる
      const falling = fallingRef.current;
      if (state.falling && falling) {
        if (!fallFrom) {
          // 振れている分も含めて、放した瞬間の箱の位置を求める
          const radius = length + HEAD.gripOffset * g.k;
          const sin = Math.sin(swing.angle);
          const cos = Math.cos(swing.angle);
          const offset = -BOX_SIDE_OFFSET;
          fallFrom = {
            x: x + offset * cos - radius * sin - g.box.width / 2,
            y: g.pivotY + offset * sin + radius * cos,
          };
        }
        const t = Math.min(1, state.falling.progress);
        const fallX = lerp(fallFrom.x, g.chute.x - g.box.width / 2, t);
        const fallY = fallFrom.y + (g.glassHeight + 8 - fallFrom.y) * t * t;
        const scale = lerp(1, Math.min(1, g.chute.inner / g.box.width), t);
        falling.style.transform = `translate3d(${fallX}px,${fallY}px,0) scale(${scale})`;
      } else {
        fallFrom = null;
      }
    };
  }, [controller, swing, still]);

  // 寸法を測る。リサイズ・画面の回転・ロットの入れ替えのたびに測り直す
  useLayoutEffect(() => {
    // ガラスの中に置いた層の親がガラス（親の ref は子の useLayoutEffect の時点ではまだ付いていない）
    const layer = layerRef.current;
    const glass = layer?.parentElement;
    const carriage = carriageRef.current;
    const chute = chuteRef.current;
    if (!glass || !layer || !carriage || !chute) return;

    const update = () => {
      const next = measure(glass, carriage, chute);
      geometry.current = next;
      if (!next) return;
      layer.style.setProperty("--k", String(next.k));
      layer.style.setProperty("--box-w", `${next.box.width}px`);
      chainClipRef.current!.style.height = `${next.chainMax}px`;
      chainRef.current!.style.height = `${next.chainMax}px`;
      controller.setGeometry(
        glass.querySelectorAll("[data-prize]").length,
        (next.chute.release - next.x0) / next.pitch,
      );
      // 大きさが変わって位置が飛んだ分で、揺れが起きないようにする
      swing.reset();
      render.current(0);
    };
    update();

    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(glass);
    glass.querySelectorAll("[data-prize]").forEach((button) => observer.observe(button));
    window.addEventListener("orientationchange", schedule);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("orientationchange", schedule);
    };
  }, [controller, swing, layoutKey]);

  // フレームを回す。アームが動いている間と、揺れが収まるまで
  useEffect(() => {
    let frame = 0;
    let last = 0;
    let running = false;
    const tick = (now: number) => {
      const dt = last === 0 ? 1 / 60 : Math.min((now - last) / 1000, 1 / 20);
      last = now;
      if (controller.active) controller.step(dt);
      render.current(dt);
      if (controller.active || (!still && !swing.atRest)) {
        frame = requestAnimationFrame(tick);
      } else {
        running = false;
      }
    };
    const wake = () => {
      if (running) return;
      running = true;
      last = 0;
      frame = requestAnimationFrame(tick);
    };
    controller.setWake(wake);
    wake();
    return () => {
      cancelAnimationFrame(frame);
      running = false;
      controller.setWake(() => {});
    };
  }, [controller, swing, still]);

  const carriedWork = carried ? works[carried.index] : undefined;
  const isCollected = (work: Work) => collected.includes(work.slug);

  return (
    <div
      ref={layerRef}
      aria-hidden
      className="pointer-events-none absolute inset-0"
      style={{ "--k": 1, "--box-w": "96px" } as CSSProperties}
    >
      {/* 落ちていく箱（取り出し口の手前の板より奥に描く） */}
      <div
        ref={fallingRef}
        className="absolute top-0 left-0 w-(--box-w) origin-top will-change-transform"
      >
        {carriedWork && carried?.falling && (
          <PrizeBox work={carriedWork} isCollected={isCollected(carriedWork)} />
        )}
      </div>

      {/* 取り出し口（アクリルの囲いと、落とし口） */}
      <div
        ref={chuteRef}
        className="absolute bottom-0 left-3.5 h-29 w-28 rounded-t-[3px] border-2 border-b-0 border-[#141415] bg-white/40 max-md:left-2 max-md:h-16 max-md:w-16"
      >
        <div className="absolute inset-x-2 bottom-0 h-5.5 border-2 border-b-0 border-[#141415] bg-[#3d3933] max-md:inset-x-1.5 max-md:h-4" />
      </div>

      {/* 台車（レールの上を横に動く）。ここが振り子の支点 */}
      <div
        ref={carriageRef}
        className="absolute top-[18px] left-0 will-change-transform max-md:top-[10px]"
      >
        <svg
          width="36"
          height="12"
          viewBox="0 0 36 12"
          className="absolute top-0 -left-[18px] block overflow-visible"
          fill="#ece9e2"
          stroke={INK}
          strokeWidth="2"
        >
          <rect x="1" y="1" width="34" height="10" rx="2" />
        </svg>

        {/* 振り子。台車の下端を中心に回る */}
        <div
          ref={pendulumRef}
          className="absolute left-0 origin-top-left will-change-transform"
          style={{ top: PIVOT_OFFSET }}
        >
          {/* チェーン。台車の下で切り抜き、帯を上下にずらして繰り出す・巻き取る */}
          <div
            ref={chainClipRef}
            className="absolute top-0 overflow-hidden"
            style={{ left: -LINK.width / 2, width: LINK.width }}
          >
            <div
              ref={chainRef}
              className="will-change-transform"
              style={{
                width: LINK.width,
                backgroundImage: CHAIN_TILE,
                backgroundRepeat: "repeat-y",
                backgroundPosition: "center bottom",
              }}
            />
          </div>

          {/* つり具と爪。左上がチェーンの下端 */}
          <div ref={headRef} className="absolute top-0 left-0 will-change-transform">
            {/* 運んでいる箱（爪より奥に描く） */}
            {carriedWork && !carried?.falling && (
              <div
                className="absolute w-(--box-w)"
                style={{
                  left: `calc(${-BOX_SIDE_OFFSET}px - var(--box-w) / 2)`,
                  top: `calc(var(--k) * ${HEAD.gripOffset}px)`,
                }}
              >
                <PrizeBox work={carriedWork} isCollected={isCollected(carriedWork)} />
              </div>
            )}
            <Claw ref={leftClawRef} side="left" />
            <Claw ref={rightClawRef} side="right" />
            {/* つり具（上の輪にチェーンをつなぐ） */}
            <svg
              viewBox="-18 -8 36 30"
              className="absolute block overflow-visible"
              style={{
                left: "calc(var(--k) * -18px)",
                top: "calc(var(--k) * -8px)",
                width: "calc(var(--k) * 36px)",
                height: "calc(var(--k) * 30px)",
              }}
              fill="none"
              stroke={INK}
              strokeWidth="2"
              strokeLinejoin="round"
            >
              <rect
                x="-4"
                y="-7"
                width="8"
                height="9"
                rx="4"
                vectorEffect="non-scaling-stroke"
              />
              <rect
                x="-16"
                y="0"
                width="32"
                height="20"
                rx="4"
                fill="#d9d5cd"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * 爪 1 本。付け根を中心に回して開け閉めする。
 * 閉じたとき、爪の先が箱の上から 3 割ほどの高さで箱の縁に掛かる形。
 */
function Claw({
  ref,
  side,
}: {
  ref: RefObject<HTMLDivElement | null>;
  side: "left" | "right";
}) {
  const sign = side === "right" ? 1 : -1;
  // 付け根の周りに 4 の余白を取る（線が切れないように）
  const pad = 4;
  const width = 52;
  const height = 62;
  const left = side === "right" ? HEAD.pivot.x - pad : -HEAD.pivot.x - (width - pad);
  const originX = side === "right" ? pad : width - pad;
  return (
    <div
      ref={ref}
      className="absolute will-change-transform"
      style={{
        left: `calc(var(--k) * ${left}px)`,
        top: `calc(var(--k) * ${HEAD.pivot.y - pad}px)`,
        width: `calc(var(--k) * ${width}px)`,
        height: `calc(var(--k) * ${height}px)`,
        transformOrigin: `calc(var(--k) * ${originX}px) calc(var(--k) * ${pad}px)`,
      }}
    >
      <svg
        viewBox={
          side === "right"
            ? `${-pad} ${-pad} ${width} ${height}`
            : `${-(width - pad)} ${-pad} ${width} ${height}`
        }
        className="block size-full overflow-visible"
        fill="none"
        stroke={INK}
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path
          d={`M0 0 ${CLAW_POINTS.map((point) => `L${point.x * sign} ${point.y}`).join(" ")}`}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </div>
  );
}
