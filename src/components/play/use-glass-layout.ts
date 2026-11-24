import { useCallback, useLayoutEffect, useState } from "react";
import type { RefObject } from "react";

/** 画素での矩形（ガラスの中の左上が原点） */
export type PixelRect = { left: number; top: number; width: number; height: number };

/**
 * ガラスの中の DOM の位置。3D はこれを元に景品・景品台・取り出し口を置くので、
 * DOM のボタンと 3D の見た目がずれない。
 */
export type GlassLayout = {
  width: number;
  height: number;
  /** 景品台（取り出し口の右から奥まで続く台） */
  stand: PixelRect;
  /** 景品が乗る面の高さ（箱の底） */
  shelfBottom: number;
  /** 取り出し口 */
  chute: PixelRect;
  /** 並んでいる景品のボタン（左から順） */
  prizes: { slug: string; rect: PixelRect }[];
};

function relativeRect(element: Element, origin: DOMRect): PixelRect {
  const rect = element.getBoundingClientRect();
  return {
    left: rect.left - origin.left,
    top: rect.top - origin.top,
    width: rect.width,
    height: rect.height,
  };
}

function measure(glass: HTMLElement): GlassLayout | null {
  const origin = glass.getBoundingClientRect();
  const stand = glass.querySelector("[data-measure='stand']");
  const shelf = glass.querySelector("[data-measure='shelf']");
  const chute = glass.querySelector("[data-measure='chute']");
  if (!stand || !shelf || !chute || origin.width === 0 || origin.height === 0) {
    return null;
  }
  const shelfRect = relativeRect(shelf, origin);
  return {
    width: origin.width,
    height: origin.height,
    stand: relativeRect(stand, origin),
    shelfBottom: shelfRect.top + shelfRect.height,
    chute: relativeRect(chute, origin),
    prizes: Array.from(glass.querySelectorAll<HTMLElement>("[data-prize]")).map(
      (button) => ({
        slug: button.dataset.prize ?? "",
        rect: prizeRect(button, origin),
      }),
    ),
  };
}

/**
 * 景品のボタンの矩形。2D 表示では箱を少し回しているので、回す前の大きさ
 * （offsetWidth / offsetHeight）と、回しても変わらない中心から求める。
 */
function prizeRect(button: HTMLElement, origin: DOMRect): PixelRect {
  const rect = button.getBoundingClientRect();
  const centerX = rect.left + rect.width / 2 - origin.left;
  const centerY = rect.top + rect.height / 2 - origin.top;
  const width = button.offsetWidth;
  const height = button.offsetHeight;
  return { left: centerX - width / 2, top: centerY - height / 2, width, height };
}

function sameLayout(a: GlassLayout | null, b: GlassLayout | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * ガラスの中の DOM の位置を測る。リサイズ・画面の回転・景品の入れ替え（key が変わる）の
 * たびに測り直す。
 */
export function useGlassLayout(
  glassRef: RefObject<HTMLElement | null>,
  key: string,
): GlassLayout | null {
  const [layout, setLayout] = useState<GlassLayout | null>(null);

  const update = useCallback(() => {
    const glass = glassRef.current;
    if (!glass) return;
    const next = measure(glass);
    setLayout((previous) => (sameLayout(previous, next) ? previous : next));
  }, [glassRef]);

  useLayoutEffect(() => {
    const glass = glassRef.current;
    if (!glass) return;
    update();

    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(glass);
    glass.querySelectorAll("[data-measure], [data-prize]").forEach((element) => {
      observer.observe(element);
    });
    window.addEventListener("resize", schedule);
    window.addEventListener("orientationchange", schedule);
    screen.orientation?.addEventListener("change", schedule);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("orientationchange", schedule);
      screen.orientation?.removeEventListener("change", schedule);
    };
  }, [glassRef, key, update]);

  return layout;
}
