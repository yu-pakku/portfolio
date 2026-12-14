/** 画面に出さない 2D canvas を作る */
export function make2d(
  w: number,
  h: number,
  willReadFrequently = false,
): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext(
    "2d",
    willReadFrequently ? { willReadFrequently: true } : undefined,
  );
  if (!g) throw new Error("2D canvas が使えません");
  return [c, g];
}
