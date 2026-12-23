"use client";

/* 画像は WebGL のテクスチャと画素単位で位置を合わせているため、next/image で縮小・変換しない */
/* eslint-disable @next/next/no-img-element */

import { DotGothic16 } from "next/font/google";
import Link from "next/link";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { useOptions } from "@/components/options/options-provider";
import { mainMenu } from "@/data/menu";
import { profile } from "@/data/profile";
import {
  IMAGE_FILES,
  assetUrl,
  conviewUrl,
  type ImageName,
  type Images,
} from "./constants";
import { HIT_IDS, PAD_KEYS, RoomEngine, type HitId, type PadKey } from "./engine";
import { rainStore } from "./room-state";
import "./room.css";

/** room.css のクラス名（他のページと重ならないよう room- で始める） */
const s = {
  root: "room-root",
  gl: "room-gl",
  ui: "room-ui",
  opts: "room-opts",
  dot: "room-dot",
  load: "room-load",
  err: "room-err",
  errLinks: "room-err-links",
  errLink: "room-err-link",
  errLabel: "room-err-label",
  hit: "room-hit",
  tip: "room-tip",
  tipOn: "room-tip-on",
  hint: "room-hint",
  hintOn: "room-hint-on",
  cart: "room-cart",
  box: "room-box",
  face: "room-face",
  faceC: "room-face-c",
  side: "room-side",
  back: "room-back",
  pad: "room-pad",
  cv: "room-cv",
  pb: "room-pb",
  pv: "room-pv",
  pvDown: "room-pv-down",
  pvRound: "room-pv-round",
  padShade: "room-pad-shade",
  led: "room-led",
} as const;

/** ブラウン管の書体。/room でだけ読み込む */
const dotGothic = DotGothic16({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-dot-gothic",
  display: "swap",
});

/** ブラウン管に描く和文。canvas に描く前に、この字を含む書体のファイルを読み込んでおく */
const CRT_TEXT =
  "準備中このソフトはまだ遊べませんここにUFOキャッチャーを組み込みます◀▶移動●つかむカセットを押すと部屋へ抜く";

const PAD_LABELS: Record<PadKey, string> = {
  cart: "部屋に戻る",
  left: "左へ",
  right: "右へ",
  start: "つかむ",
};

function loadImages(onProgress: (done: number, total: number) => void): Promise<Images> {
  const names = Object.keys(IMAGE_FILES) as ImageName[];
  let done = 0;
  return Promise.all(
    names.map(
      (name) =>
        new Promise<[ImageName, HTMLImageElement]>((res, rej) => {
          const im = new Image();
          im.onload = () => {
            done++;
            onProgress(done, names.length);
            res([name, im]);
          };
          im.onerror = () => rej(new Error(IMAGE_FILES[name]));
          im.src = assetUrl(IMAGE_FILES[name]);
        }),
    ),
  ).then((list) => Object.fromEntries(list) as Images);
}

type Phase = "loading" | "ready" | "nogl";

/**
 * 雨の部屋。雨の降る深夜の暗い部屋を、背景写真と WebGL で動かす。
 * ブラウン管テレビの光が部屋を照らし、窓の水滴が流れ、カーテンや埃がわずかに動く。
 * 棚のソフトを選んでゲーム機に差し、START でテレビに寄る。
 *
 * React は DOM を一度描くだけ。動き・音・操作は RoomEngine（engine.ts）が受け持つ。
 * 右上の設定：RAIN は /room の中だけ、SOUND はサイト共通の効果音、MOTION はサイト共通の演出オフ。
 */
export function Room() {
  const { options, setOption, systemReducedMotion } = useOptions();
  const rain = useSyncExternalStore(
    rainStore.subscribe,
    rainStore.get,
    rainStore.getServer,
  );
  /** OS の「視差効果を減らす」設定でも、MOTION を押せばこのページの中だけ動かせる（試作と同じ。保存しない） */
  const [osOverride, setOsOverride] = useState(false);
  const motion = options.effects && (!systemReducedMotion || osOverride);
  const sound = options.sound;

  const [phase, setPhase] = useState<Phase>("loading");

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const loadRef = useRef<HTMLParagraphElement>(null);
  const tipRef = useRef<HTMLParagraphElement>(null);
  const hintRef = useRef<HTMLParagraphElement>(null);
  const optsRef = useRef<HTMLDivElement>(null);
  const hitRefs = useRef<Partial<Record<HitId, HTMLButtonElement>>>({});
  const cartRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const faceARef = useRef<HTMLImageElement>(null);
  const faceCRef = useRef<HTMLImageElement>(null);
  const sideRefs = useRef<(HTMLDivElement | null)[]>([]);
  const backRef = useRef<HTMLDivElement>(null);
  const padRef = useRef<HTMLDivElement>(null);
  const padLedRef = useRef<HTMLSpanElement>(null);
  const padCvRef = useRef<HTMLImageElement>(null);
  const padBtnRefs = useRef<Partial<Record<PadKey, HTMLButtonElement>>>({});
  const padVisRefs = useRef<Partial<Record<PadKey, HTMLSpanElement>>>({});
  const padShadeRef = useRef<HTMLDivElement>(null);
  const padHelpId = useId();

  const engineRef = useRef<RoomEngine | null>(null);
  /** エンジンを作るときに渡す、その時点の設定 */
  const settingsRef = useRef({ motion, rain, sound });
  useEffect(() => {
    settingsRef.current = { motion, rain, sound };
    engineRef.current?.setMotion(motion);
  }, [motion, rain, sound]);
  useEffect(() => {
    engineRef.current?.setRain(rain);
  }, [rain]);
  useEffect(() => {
    engineRef.current?.setSound(sound);
  }, [sound]);

  // /room の間だけ、ページ全体を黒くしてスクロールさせない。
  // 長押しで拡大鏡・選択・メニューが出ないように、html と body の選択も止める（離れたら元に戻す）
  useEffect(() => {
    const html = document.documentElement.style;
    const body = document.body.style;
    const noSelect = [
      ["-webkit-user-select", "none"],
      ["user-select", "none"],
      ["-webkit-touch-callout", "none"],
    ] as const;
    const set: (readonly [CSSStyleDeclaration, string, string])[] = [
      [html, "overflow", "hidden"],
      [html, "background", "#000"],
      [body, "overflow", "hidden"],
      ...noSelect.flatMap(([p, v]) => [[html, p, v] as const, [body, p, v] as const]),
    ];
    const prev = set.map(([st, p]) => st.getPropertyValue(p));
    for (const [st, p, v] of set) st.setProperty(p, v);
    return () => {
      set.forEach(([st, p], i) => {
        if (prev[i]) st.setProperty(p, prev[i]);
        else st.removeProperty(p);
      });
    };
  }, []);

  // 素材を読み込み、部屋を動かす
  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const setLoad = (text: string) => {
      if (loadRef.current) loadRef.current.textContent = text;
    };

    void Promise.resolve()
      .then(() => {
        const gl = canvas.getContext("webgl2", {
          antialias: false,
          alpha: false,
          premultipliedAlpha: false,
        });
        if (!gl) throw new NoWebGL();
        return loadImages((done, total) =>
          setLoad(`読み込み中 ${Math.round((done / total) * 100)}%`),
        );
      })
      .then((images) =>
        document.fonts
          .load(`48px ${dotGothic.style.fontFamily}`, `A${CRT_TEXT}`)
          .catch(() => [])
          .then(() => images),
      )
      .then((images) => {
        if (cancelled) return;
        const hits = collect(hitRefs.current, HIT_IDS);
        const buttons = collect(padBtnRefs.current, PAD_KEYS);
        const visuals = collect(padVisRefs.current, PAD_KEYS);
        const shade = padShadeRef.current;
        const sides = sideRefs.current;
        const els = [
          tipRef.current,
          hintRef.current,
          optsRef.current,
          cartRef.current,
          boxRef.current,
          faceARef.current,
          faceCRef.current,
          backRef.current,
          padRef.current,
          padLedRef.current,
          padCvRef.current,
          sides[0],
          sides[1],
          sides[2],
          sides[3],
        ] as const;
        const [
          tip,
          hint,
          opts,
          root,
          box,
          faceA,
          faceC,
          back,
          pad,
          led,
          cv,
          s0,
          s1,
          s2,
          s3,
        ] = els;
        if (
          !hits ||
          !buttons ||
          !visuals ||
          !shade ||
          !tip ||
          !hint ||
          !opts ||
          !root ||
          !box ||
          !faceA ||
          !faceC ||
          !back ||
          !pad ||
          !led ||
          !cv ||
          !s0 ||
          !s1 ||
          !s2 ||
          !s3
        )
          return;
        const st = settingsRef.current;
        engineRef.current = new RoomEngine(
          {
            canvas,
            hits,
            tip,
            hint,
            hintClass: { on: s.hintOn },
            tipOnClass: s.tipOn,
            flight: { root, box, faceA, faceC, back, sides: [s0, s1, s2, s3] },
            pad: { root: pad, led, cv, buttons, visuals, downClass: s.pvDown, shade },
            opts,
          },
          {
            images,
            font: dotGothic.style.fontFamily,
            title: profile.displayName,
            motion: st.motion,
            rain: st.rain,
            sound: st.sound,
          },
        );
        setPhase("ready");
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        if (e instanceof NoWebGL) setPhase("nogl");
        else
          setLoad(
            `読み込みに失敗しました：${e instanceof Error ? e.message : String(e)}`,
          );
      });

    return () => {
      cancelled = true;
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  const toggleMotion = () => {
    if (motion) {
      if (systemReducedMotion && osOverride) setOsOverride(false);
      else setOption("effects", false);
    } else {
      setOption("effects", true);
      if (systemReducedMotion) setOsOverride(true);
    }
  };

  return (
    <div className={`${s.root} ${dotGothic.variable}`}>
      <canvas
        ref={canvasRef}
        className={s.gl}
        role="img"
        aria-label="雨の降る深夜の部屋。中央にブラウン管テレビ、左に雨の窓、右に本棚"
      />

      {/* WebGL2 がない画面では部屋を動かさないので、設定は出さない */}
      {phase !== "nogl" && (
        <div ref={optsRef} className={`${s.ui} ${s.opts}`} role="group" aria-label="設定">
          <button type="button" aria-pressed={rain} onClick={() => rainStore.set(!rain)}>
            <span className={s.dot} />
            RAIN
          </button>
          <button
            type="button"
            aria-pressed={sound}
            onClick={() => setOption("sound", !sound)}
          >
            <span className={s.dot} />
            SOUND
          </button>
          <button type="button" aria-pressed={motion} onClick={toggleMotion}>
            <span className={s.dot} />
            MOTION
          </button>
        </div>
      )}

      <div>
        {HIT_IDS.map((id) => (
          <button
            key={id}
            ref={(b) => {
              if (b) hitRefs.current[id] = b;
              else delete hitRefs.current[id];
            }}
            type="button"
            className={s.hit}
            hidden
          />
        ))}
      </div>
      <p ref={tipRef} className={s.tip} aria-hidden="true" />
      <p ref={hintRef} className={s.hint} aria-live="polite" />

      <div ref={cartRef} className={s.cart} aria-hidden="true">
        <div ref={boxRef} className={s.box}>
          <div ref={backRef} className={s.back} />
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              ref={(d) => {
                sideRefs.current[i] = d;
              }}
              className={s.side}
            />
          ))}
          <div className={s.face}>
            <img ref={faceARef} alt="" />
            <img ref={faceCRef} className={s.faceC} alt="" src={conviewUrl(0)} />
          </div>
        </div>
      </div>

      {/* 縦長で寄ったとき、ゲーム機の後ろを暗くして、部屋の中のゲーム機と二重に見えないようにする */}
      <div ref={padShadeRef} className={s.padShade} aria-hidden="true" />
      <div
        ref={padRef}
        className={s.pad}
        role="group"
        aria-label="ゲーム機"
        aria-describedby={padHelpId}
      >
        <p id={padHelpId} hidden>
          左右のボタンでアームを動かし、丸いボタンでつかみます。差さっているソフトを押すと部屋に戻ります。
        </p>
        <img src={assetUrl(IMAGE_FILES.console)} alt="" />
        {PAD_KEYS.map((k) => (
          <button
            key={k}
            ref={(b) => {
              if (b) padBtnRefs.current[k] = b;
              else delete padBtnRefs.current[k];
            }}
            type="button"
            className={s.pb}
            data-key={k}
            aria-label={PAD_LABELS[k]}
          />
        ))}
        {/* 押したときに沈んで見える場所（写真の中の実物のボタン）。押せる範囲とは別 */}
        {PAD_KEYS.map((k) => (
          <span
            key={k}
            ref={(v) => {
              if (v) padVisRefs.current[k] = v;
              else delete padVisRefs.current[k];
            }}
            className={`${s.pv} ${k === "start" ? s.pvRound : ""}`}
            data-key={k}
          />
        ))}
        <img ref={padCvRef} className={s.cv} alt="" src={conviewUrl(0)} />
        <span ref={padLedRef} className={s.led} />
      </div>

      {phase === "loading" && (
        <p ref={loadRef} className={s.load}>
          読み込み中 0%
        </p>
      )}
      {phase === "nogl" && (
        <div className={s.err}>
          <p>この端末のブラウザでは、雨の部屋を表示できません。</p>
          <nav aria-label="サイトの中身">
            <ul className={s.errLinks}>
              {mainMenu.map((item) => (
                <li key={item.href}>
                  <Link href={item.href} className={s.errLink}>
                    <span className={s.errLabel}>{item.label}</span>
                    {item.description}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      )}
    </div>
  );
}

class NoWebGL extends Error {}

/** ref の集まりが全部そろっていれば、決まった形にして返す */
function collect<K extends string, T>(
  refs: Partial<Record<K, T>>,
  keys: readonly K[],
): Record<K, T> | null {
  const out = {} as Record<K, T>;
  for (const k of keys) {
    const v = refs[k];
    if (!v) return null;
    out[k] = v;
  }
  return out;
}
