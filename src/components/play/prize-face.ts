import { CanvasTexture, SRGBColorSpace } from "three";

/** テクスチャの解像度（DOM の 1px あたり何画素で描くか） */
const SCALE = 4;

/**
 * 景品の箱の正面（白い化粧箱・作品画面が見える窓・小さな英字の作品名）を
 * canvas に描いてテクスチャにする。寸法は DOM のボタン（prize-list.tsx）と揃える。
 */
export function drawPrizeFace(
  image: HTMLImageElement,
  label: string,
  width: number,
  height: number,
  isCollected: boolean,
): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * SCALE);
  canvas.height = Math.round(height * SCALE);
  const context = canvas.getContext("2d");
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  if (!context) return texture;

  context.scale(SCALE, SCALE);

  // 白い化粧箱。わずかに左右の陰影を付ける
  const paper = context.createLinearGradient(0, 0, width, 0);
  paper.addColorStop(0, "#ecebe6");
  paper.addColorStop(0.4, "#ffffff");
  paper.addColorStop(1, "#f1f0eb");
  context.fillStyle = paper;
  context.fillRect(0, 0, width, height);

  // 窓（prize-list.tsx の px-1.5 pt-1.5、4:3）
  const inset = 6;
  const windowWidth = width - inset * 2;
  const windowHeight = (windowWidth * 3) / 4;
  context.fillStyle = "#1a1a19";
  context.fillRect(inset - 0.5, inset - 0.5, windowWidth + 1, windowHeight + 1);
  drawCover(context, image, inset, inset, windowWidth, windowHeight);

  // 窓のフィルムに映る光
  const film = context.createLinearGradient(
    inset,
    inset,
    inset + windowWidth,
    inset + windowHeight,
  );
  film.addColorStop(0, "rgba(255,255,255,0.32)");
  film.addColorStop(0.4, "rgba(255,255,255,0)");
  context.fillStyle = film;
  context.fillRect(inset, inset, windowWidth, windowHeight);

  // 窓の縁の、わずかな段差の影
  context.strokeStyle = "rgba(0,0,0,0.18)";
  context.lineWidth = 0.6;
  context.strokeRect(inset, inset, windowWidth, windowHeight);

  // 作品名（小さな英字）
  const fontFamily = getComputedStyle(document.body).fontFamily;
  context.fillStyle = "#1a1a19";
  context.font = `400 8px ${fontFamily}`;
  context.letterSpacing = "0.8px";
  context.textBaseline = "middle";
  const labelY = inset + windowHeight + (height - inset - windowHeight) / 2;
  // 入りきらないときは潰さずに「…」で切る（DOM の truncate と同じ）
  context.fillText(
    fitText(context, label, windowWidth - (isCollected ? 12 : 0)),
    inset,
    labelY,
  );

  // 獲得済みの印。白い箱を崩さないよう、刻印のような小さな線だけにする（prize-list.tsx と同じ形）
  if (isCollected) {
    context.save();
    context.translate(inset + windowWidth - 8, labelY - 4);
    context.strokeStyle = "#5a5853";
    context.lineWidth = 1;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.moveTo(1.2, 4.2);
    context.lineTo(3.2, 6.1);
    context.lineTo(6.8, 1.9);
    context.stroke();
    context.restore();
  }

  texture.needsUpdate = true;
  return texture;
}

/** 幅に収まるように末尾を「…」で切る */
function fitText(context: CanvasRenderingContext2D, text: string, maxWidth: number) {
  if (context.measureText(text).width <= maxWidth) return text;
  let end = text.length;
  while (
    end > 1 &&
    context.measureText(`${text.slice(0, end).trimEnd()}…`).width > maxWidth
  ) {
    end--;
  }
  return `${text.slice(0, end).trimEnd()}…`;
}

/** object-fit: cover と同じように画像を切り抜いて描く */
function drawCover(
  context: CanvasRenderingContext2D,
  image: HTMLImageElement,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  if (image.naturalWidth === 0 || image.naturalHeight === 0) return;
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
  const sourceWidth = width / scale;
  const sourceHeight = height / scale;
  context.drawImage(
    image,
    (image.naturalWidth - sourceWidth) / 2,
    (image.naturalHeight - sourceHeight) / 2,
    sourceWidth,
    sourceHeight,
    x,
    y,
    width,
    height,
  );
}

/** 画像を読み込む。失敗しても白い窓で続けられるよう、reject はしない */
export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => resolve(image);
    image.src = src;
  });
}
