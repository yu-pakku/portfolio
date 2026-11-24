import { useSyncExternalStore } from "react";

let cached: boolean | undefined;

/** WebGL2 が使えるか。一度だけ調べて覚えておく */
function detectWebGL(): boolean {
  if (cached !== undefined) return cached;
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgl2");
    cached = context !== null;
    context?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    cached = false;
  }
  return cached;
}

const subscribe = () => () => {};

/**
 * WebGL が使えるか。サーバー描画と hydration の間は false（2D 表示から始める）。
 * 使えない環境では UFOキャッチャーを 2D 表示のままにする。
 */
export function useWebGL(): boolean {
  return useSyncExternalStore(subscribe, detectWebGL, () => false);
}
