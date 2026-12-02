"use client";

import { Edges, Outlines } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  CanvasTexture,
  Color,
  DataTexture,
  DoubleSide,
  NearestFilter,
  PerspectiveCamera,
  Plane,
  Raycaster,
  RedFormat,
  Vector2,
  Vector3,
} from "three";
import type { Group, Mesh } from "three";
import type { CraneController, CraneState } from "@/components/play/crane-controller";
import { drawPrizeFace, loadImage } from "@/components/play/prize-face";
import type { GlassLayout } from "@/components/play/use-glass-layout";
import { prizeLabel, textureSrc } from "@/data/works";
import type { Work } from "@/types/work";

/**
 * ガラスの中の 3D（筐体の内部・景品・アーム）。トゥーン調：明暗 2 段の塗りと、墨色の細い輪郭線。
 * 位置はすべて DOM の測定結果（GlassLayout）から決める。景品の箱の正面は、
 * 同じ位置にある DOM のボタンとぴったり重なる（クリック・キーボード操作は DOM で受ける）。
 */

/** カメラ。ガラスの正面やや上から、景品台を少し見下ろす */
type CameraRig = { fov: number; position: Vector3; target: Vector3 };

const CAMERA = {
  /** 少し見下ろして、景品の下に床の帯が見えるようにする（約 12°） */
  wide: { fov: 24, position: new Vector3(0, 2.1, 10), target: new Vector3(0, 0, 0) },
  /**
   * スマホ（縦長のガラス）。少し引いて画角を狭め、遠近感を弱める。
   * 見下ろす角度は PC と同じにする（高さも距離に比例させる）
   */
  narrow: { fov: 15, position: new Vector3(0, 3.36, 16), target: new Vector3(0, 0, 0) },
} as const satisfies Record<string, CameraRig>;

/** 2D 表示と同じく、Tailwind の md（768px）未満の筐体をスマホの見え方にする */
function cameraFor(layout: GlassLayout): CameraRig {
  return layout.width < 600 ? CAMERA.narrow : CAMERA.wide;
}

/** 奥行き（DOM の px に換算した長さ） */
const DEPTH = {
  /** 奥の壁 */
  back: 240,
  /** 景品台の手前の縁 */
  standFront: 34,
  /** ガラス面 */
  glass: 70,
};

type Vec3 = [number, number, number];

/** 白い化粧箱の奥行き（幅に対する比）。浅くして、隣の箱との隙間が見えるようにする */
const BOX_DEPTH_RATIO = 0.5;

const COLOR = {
  /** 輪郭線（墨色） */
  ink: "#141415",
  // 内装（デザインの #f6f3ee〜#c8c1b5 の範囲）
  wall: "#f6f3ed",
  /** 光の当たらない左の壁と天井。奥行きが分かる程度に、壁の色よりわずかに暗く */
  wallShade: "#ebe6dc",
  floor: "#e6e0d5",
  /** 落とし口 */
  hole: "#3d3933",
  rail: "#dcd8d0",
  carriage: "#ece9e2",
  hub: "#d9d5cd",
  box: "#ffffff",
  /** 陰の色。光の当たらない面は、元の色にこの色を掛けた色になる（白い箱の右側面がこの色） */
  shade: "#d3cdc1",
};

/** 輪郭線の太さ（CSS px） */
const LINE = 1.5;

function createCamera(rig: CameraRig, aspect: number): PerspectiveCamera {
  const camera = new PerspectiveCamera(rig.fov, aspect, 0.1, 80);
  camera.position.copy(rig.position);
  camera.lookAt(rig.target);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return camera;
}

type Prize = {
  slug: string;
  x: number;
  bottom: number;
  width: number;
  height: number;
  depth: number;
  /** DOM のボタンの画素寸法（テクスチャを描く大きさ） */
  pixelWidth: number;
  pixelHeight: number;
};

type World = {
  camera: CameraRig;
  /** DOM の 1px が、景品の正面（z = 0）で何ユニットか */
  px: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  standLeft: number;
  shelf: number;
  chute: ChuteBox;
  prizes: Prize[];
  /** スロット 0（左端の景品の真上）の x と、隣の景品までの間隔 */
  slotOrigin: number;
  slotSpacing: number;
  /** 狭い画面ではアームを小さくする（2D 表示の scale-75 と合わせる） */
  armScale: number;
};

/** DOM の画素位置を、景品の正面（z = 0 の面）の 3D 座標に置き換える */
function createWorld(layout: GlassLayout, columns: number): World {
  const { width, height } = layout;
  const rig = cameraFor(layout);
  const camera = createCamera(rig, width / height);
  const raycaster = new Raycaster();
  const plane = new Plane(new Vector3(0, 0, 1), 0);
  const point = (x: number, y: number) => {
    raycaster.setFromCamera(
      new Vector2((x / width) * 2 - 1, -(y / height) * 2 + 1),
      camera,
    );
    return raycaster.ray.intersectPlane(plane, new Vector3()) ?? new Vector3();
  };
  const xAt = (x: number) => point(x, height / 2).x;
  const yAt = (y: number) => point(width / 2, y).y;

  const left = xAt(0);
  const right = xAt(width);
  const px = (right - left) / width;

  const prizes = layout.prizes.map(({ slug, rect }) => {
    const boxLeft = xAt(rect.left);
    const boxRight = xAt(rect.left + rect.width);
    const bottom = yAt(rect.top + rect.height);
    const boxWidth = boxRight - boxLeft;
    return {
      slug,
      x: (boxLeft + boxRight) / 2,
      bottom,
      width: boxWidth,
      height: yAt(rect.top) - bottom,
      depth: boxWidth * BOX_DEPTH_RATIO,
      pixelWidth: rect.width,
      pixelHeight: rect.height,
    };
  });
  const standLeft = xAt(layout.stand.left);
  const chute = chuteBox(layout, xAt, yAt, rig, prizes[0], px);
  const standWidth = xAt(layout.stand.left + layout.stand.width) - standLeft;
  // 景品が2個以上なら実際の間隔、1個だけなら景品台を列数で割った間隔
  const slotSpacing =
    prizes.length > 1 ? prizes[1].x - prizes[0].x : standWidth / Math.max(1, columns);

  return {
    camera: rig,
    px,
    left,
    right,
    top: yAt(0),
    bottom: yAt(height),
    standLeft,
    shelf: yAt(layout.shelfBottom),
    chute,
    prizes,
    slotOrigin: prizes[0]?.x ?? standLeft + slotSpacing / 2,
    slotSpacing,
    armScale: height < 300 ? 0.75 : 1,
  };
}

/** 取り出し口の囲い（左右・上端と、手前・奥の面の z） */
type ChuteBox = { left: number; right: number; top: number; front: number; back: number };

/**
 * 取り出し口の囲いの位置と大きさ。奥行きは箱と同じくらいにし、遠近で奥の縁が右へずれても
 * 1個目の箱に重ならないよう、右端を詰める。
 */
function chuteBox(
  layout: GlassLayout,
  xAt: (x: number) => number,
  yAt: (y: number) => number,
  rig: CameraRig,
  first: Prize | undefined,
  px: number,
): ChuteBox {
  const left = xAt(layout.chute.left);
  let right = xAt(layout.chute.left + layout.chute.width);
  const depth = first?.depth ?? 50 * px;
  const front = 20 * px;
  const back = -depth - 6 * px;
  if (first) {
    // 奥の面（z = back）の x は、カメラからの距離の比で中央へ寄って見える
    const distance = rig.position.z;
    const limit = ((first.x - first.width / 2 - 6 * px) * (distance - back)) / distance;
    right = Math.max(left + 24 * px, Math.min(right, limit));
  }
  return { left, right, top: yAt(layout.chute.top), front, back };
}

type CraneSceneProps = {
  layout: GlassLayout;
  /** 全作品（画像はロットを入れ替えても読み直さないよう、最初にまとめて読む） */
  works: readonly Work[];
  /** 1ロットの列数（景品が1個だけのロットで、並びの間隔を決める） */
  columns: number;
  /** アームの動き */
  controller: CraneController;
  /** 獲得済みの作品（箱に小さな印を付ける） */
  collected: readonly string[];
  /** 景品の画像を読み込み、最初の1枚を描いたら呼ぶ */
  onReady: () => void;
};

export default function CraneScene({
  layout,
  works,
  columns,
  controller,
  collected,
  onReady,
}: CraneSceneProps) {
  const world = useMemo(() => createWorld(layout, columns), [layout, columns]);
  const images = usePrizeImages(works);

  return (
    <Canvas
      aria-hidden
      frameloop="demand"
      dpr={[1, 1.75]}
      // トゥーン調は色をそのまま出す（トーンマッピングしない）
      flat
      camera={{ fov: world.camera.fov, near: 0.1, far: 80 }}
      gl={{ antialias: true, powerPreference: "high-performance" }}
      className="!absolute inset-0"
    >
      {/* アームの状態を最初に進めてから、アームと景品を描く */}
      <ControllerDriver controller={controller} world={world} />
      <CameraSync rig={world.camera} />
      <Lights />
      <Room world={world} />
      <Chute world={world} />
      <Rail world={world} />
      <Arm world={world} controller={controller} />
      {images && (
        <Prizes
          world={world}
          works={works}
          images={images}
          collected={collected}
          controller={controller}
        />
      )}
      {images && <Ready onReady={onReady} />}
    </Canvas>
  );
}

/** 画面幅でカメラが切り替わったら、R3F のカメラにも反映する */
function CameraSync({ rig }: { rig: CameraRig }) {
  const get = useThree((state) => state.get);
  const invalidate = useThree((state) => state.invalidate);
  useLayoutEffect(() => {
    const { camera } = get();
    if (!(camera instanceof PerspectiveCamera)) return;
    camera.fov = rig.fov;
    camera.position.copy(rig.position);
    camera.lookAt(rig.target);
    camera.updateProjectionMatrix();
    invalidate();
  }, [get, invalidate, rig]);
  return null;
}

/** 景品の画像と、作品名を描くフォントを読み込む */
function usePrizeImages(works: readonly Work[]) {
  const [images, setImages] = useState<Map<string, HTMLImageElement> | null>(null);
  useEffect(() => {
    let active = true;
    Promise.all([
      document.fonts.ready,
      ...works.map(
        async (work) => [work.slug, await loadImage(textureSrc(work))] as const,
      ),
    ]).then(([, ...entries]) => {
      if (active) setImages(new Map(entries));
    });
    return () => {
      active = false;
    };
  }, [works]);
  return images;
}

/** 描き終えたことを知らせる（frameloop="demand" なので、次のフレームを待つ） */
function Ready({ onReady }: { onReady: () => void }) {
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    invalidate();
    const frame = requestAnimationFrame(() => requestAnimationFrame(onReady));
    return () => cancelAnimationFrame(frame);
  }, [invalidate, onReady]);
  return null;
}

/**
 * 照明。陰の色の環境光と、左上手前からの平行光だけ。
 * 明暗 2 段のトゥーン材質なので、光の当たる面は元の色そのまま、当たらない面は
 * 元の色 × 陰の色（COLOR.shade）になる。影は落とさない。
 */
function Lights() {
  const { ambient, direct } = useMemo(() => {
    const ambient = new Color(COLOR.shade);
    // 環境光 + 平行光 = 白 になるようにする（光の当たる面が元の色になる）
    const direct = new Color(1 - ambient.r, 1 - ambient.g, 1 - ambient.b);
    return { ambient, direct };
  }, []);
  return (
    <>
      <ambientLight color={ambient} intensity={Math.PI} />
      <directionalLight color={direct} intensity={Math.PI} position={[-4, 7, 5]} />
    </>
  );
}

let toonRamp: DataTexture | undefined;

/** 明暗 2 段の gradientMap（すべての材質で共有する） */
function toonGradient(): DataTexture {
  if (toonRamp) return toonRamp;
  toonRamp = new DataTexture(new Uint8Array([0, 255]), 2, 1, RedFormat);
  toonRamp.minFilter = NearestFilter;
  toonRamp.magFilter = NearestFilter;
  toonRamp.generateMipmaps = false;
  toonRamp.needsUpdate = true;
  return toonRamp;
}

function Toon({ color }: { color: string }) {
  return <meshToonMaterial color={color} gradientMap={toonGradient()} />;
}

/** 箱の稜線（墨色の細い線） */
function InkEdges() {
  return <Edges color={COLOR.ink} lineWidth={LINE} threshold={20} />;
}

/** 丸い部品の輪郭（シルエット）。太さは描画バッファの画素で指定する */
function InkOutline() {
  const dpr = useThree((state) => state.viewport.dpr);
  return <Outlines color={COLOR.ink} thickness={LINE * dpr} />;
}

/** 筐体の内部（奥の壁・左右の壁・天井・床）。景品は床に直接並ぶ（台座は置かない） */
function Room({ world }: { world: World }) {
  const { px, left, right, top, bottom, shelf } = world;
  const width = right - left;
  const back = DEPTH.back * px;
  const height = top - bottom;
  const centerX = (left + right) / 2;
  const centerY = (top + bottom) / 2;
  // 手前はガラス面まで。見切れないよう、上下左右に少し余らせる
  const front = DEPTH.glass * px;
  const roomDepth = back + front;
  const roomZ = (front - back) / 2;
  // 床の厚み。手前の面は画面の下まで続ける
  const floorHeight = shelf - bottom + 60 * px;

  return (
    <group>
      {/* 内装は照明の陰を強く出さず、決めた色で塗る（左の壁と天井だけわずかに暗く） */}
      {/* 奥の壁 */}
      <mesh position={[centerX, centerY, -back]}>
        <planeGeometry args={[width * 1.4, height * 1.6]} />
        <meshBasicMaterial color={COLOR.wall} />
      </mesh>
      {/* 左右の壁（光は左から来るので、左の壁が陰になる） */}
      {[left, right].map((x, index) => (
        <mesh
          key={x}
          position={[x, centerY, roomZ]}
          rotation-y={index === 0 ? Math.PI / 2 : -Math.PI / 2}
        >
          <planeGeometry args={[roomDepth, height * 1.6]} />
          <meshBasicMaterial color={index === 0 ? COLOR.wallShade : COLOR.wall} />
        </mesh>
      ))}
      {/* 天井 */}
      <mesh position={[centerX, top, roomZ]} rotation-x={Math.PI / 2}>
        <planeGeometry args={[width, roomDepth]} />
        <meshBasicMaterial color={COLOR.wallShade} />
      </mesh>
      {/* 床。上の面に景品が乗る */}
      <mesh position={[centerX, shelf - floorHeight / 2, roomZ]}>
        <boxGeometry args={[width, floorHeight, roomDepth]} />
        <meshBasicMaterial color={COLOR.floor} />
      </mesh>
    </group>
  );
}

/**
 * 取り出し口（アクリルの囲いと、落とし口）。
 * 重い透過処理は使わず、うっすら白い板と墨色の細い縁で表す。
 */
function Chute({ world }: { world: World }) {
  const { px, chute, shelf } = world;
  const width = chute.right - chute.left;
  const height = chute.top - shelf;
  const { front, back } = chute;
  const depth = front - back;
  const z = front - depth / 2;
  const centerX = (chute.left + chute.right) / 2;
  const centerY = shelf + height / 2;
  const edge = LINE * px;
  const holeInset = Math.min(8 * px, width * 0.15);

  /** 囲いの縁（上の4辺と、縦の4本） */
  const edges: { position: Vec3; args: Vec3 }[] = [
    { position: [centerX, chute.top, front], args: [width, edge, edge] },
    { position: [centerX, chute.top, back], args: [width, edge, edge] },
    { position: [chute.left, chute.top, z], args: [edge, edge, depth] },
    { position: [chute.right, chute.top, z], args: [edge, edge, depth] },
    ...[chute.left, chute.right].flatMap((x) =>
      [front, back].map((edgeZ) => ({
        position: [x, centerY, edgeZ] as Vec3,
        args: [edge, height, edge] as Vec3,
      })),
    ),
  ];
  /** アクリル板（手前・奥・左右）。重なったところほど白く見える */
  const panels: {
    position: Vec3;
    args: [number, number];
    rotationY: number;
    opacity: number;
  }[] = [
    {
      position: [centerX, centerY, back],
      args: [width, height],
      rotationY: 0,
      opacity: 0.22,
    },
    {
      position: [chute.left, centerY, z],
      args: [depth, height],
      rotationY: Math.PI / 2,
      opacity: 0.26,
    },
    {
      position: [chute.right, centerY, z],
      args: [depth, height],
      rotationY: Math.PI / 2,
      opacity: 0.26,
    },
    {
      position: [centerX, centerY, front],
      args: [width, height],
      rotationY: 0,
      opacity: 0.34,
    },
  ];

  return (
    <group>
      {/* アクリル板（うっすら白い） */}
      {panels.map(({ position, args, rotationY, opacity }, index) => (
        <mesh
          key={index}
          position={position}
          rotation-y={rotationY}
          renderOrder={2 + index}
        >
          <planeGeometry args={args} />
          <meshBasicMaterial
            color="#ffffff"
            transparent
            opacity={opacity}
            depthWrite={false}
            side={DoubleSide}
          />
        </mesh>
      ))}
      {/* 手前の板の映り込み（トゥーン調の斜めの光の筋 2 本）。白い板だけでは明るい壁に溶けるので */}
      <mesh position={[centerX, centerY, front + 0.001]} renderOrder={8}>
        <planeGeometry args={[width, height]} />
        <meshBasicMaterial map={acrylicGlareTexture()} transparent depthWrite={false} />
      </mesh>
      {/* アクリル板の縁（墨色の細い線） */}
      {edges.map(({ position, args }, index) => (
        <mesh key={index} position={position}>
          <boxGeometry args={args} />
          <meshBasicMaterial color={COLOR.ink} />
        </mesh>
      ))}
      {/* 落とし口 */}
      <mesh position={[centerX, shelf + 0.002, z]} rotation-x={-Math.PI / 2}>
        <planeGeometry args={[width - holeInset * 2, depth - holeInset * 2]} />
        <meshBasicMaterial color={COLOR.hole} />
      </mesh>
    </group>
  );
}

/** アームのレール */
function Rail({ world }: { world: World }) {
  const { px, left, right, top } = world;
  const inset = (world.armScale < 1 ? 12 : 24) * px;
  const width = right - left - inset * 2;
  return (
    <mesh position={[(left + right) / 2, top - 22 * px, armZ(world)]}>
      <boxGeometry args={[width, 6 * px, 14 * px]} />
      <Toon color={COLOR.rail} />
      <InkEdges />
    </mesh>
  );
}

/** アームが動く奥行き（景品の箱の中央の真上） */
function armZ(world: World): number {
  const depth = world.prizes[0]?.depth ?? 100 * world.px * BOX_DEPTH_RATIO;
  return -depth / 2;
}

/** アームの寸法（DOM の px。狭い画面では armScale で縮める）。2D 表示のアームに合わせる */
const ARM = {
  /** レールの高さ（ガラスの上端から） */
  rail: 22,
  /** 台車の下から爪の付け根までのワイヤー */
  cable: 70,
  cableNarrow: 64,
  /** 一番短くしたときのワイヤー（景品を持ち上げて運ぶ高さ） */
  cableMin: 14,
  /** 爪の支点（付け根の中心からの距離・付け根の上端からの深さ） */
  pivotRadius: 14,
  pivotDepth: 24,
  /** 爪の長さと、奥行き方向の幅（箱の側面に当たる板） */
  claw: 60,
  clawWidth: 16,
  /** 待機のときの爪の開き（ラジアン） */
  restAngle: 0.36,
};

/** 景品をはさむ高さ（箱の上端から、箱の高さの何割下か） */
const GRIP_DEPTH = 0.35;

/** アームの姿勢。景品の箱もこれを使って、つかまれている位置を決める */
type ArmPose = {
  x: number;
  /** 爪の付け根（上端）の高さ */
  hubY: number;
  /** ワイヤーの長さ */
  cable: number;
  /** 爪の開き（ラジアン） */
  angle: number;
  /** つかんでいる箱の中心の高さ（付け根からの差） */
  heldOffset: number;
};

function slotX(world: World, slot: number): number {
  return world.slotOrigin + slot * world.slotSpacing;
}

function armPose(world: World, state: CraneState): ArmPose {
  const { px, top, armScale, prizes } = world;
  const unit = px * armScale;
  const railY = top - ARM.rail * px;
  const restCable = (armScale < 1 ? ARM.cableNarrow : ARM.cable) * unit;
  const prize = prizes[state.held ?? state.falling?.index ?? state.target] ?? prizes[0];

  // 箱の幅に合わせた爪の角度。開くときは箱より外、はさむときは箱の側面に当たる
  const half = (prize?.width ?? 100 * px) / 2;
  const angleFor = (radius: number) =>
    Math.asin(clamp((radius - ARM.pivotRadius * unit) / (ARM.claw * unit), 0, 0.97));
  const gripAngle = angleFor(half + 1 * unit);
  const openAngle = Math.max(angleFor(half + 12 * unit), ARM.restAngle + 0.2);
  const base = ARM.restAngle + (openAngle - ARM.restAngle) * state.claw;
  const angle = base + (gripAngle - base) * state.grip;

  // 爪の先が箱の上から GRIP_DEPTH 下に来る高さまで下ろす
  const restHubY = railY - 14 * unit - restCable;
  let reach = 0;
  let heldOffset = 0;
  if (prize) {
    const boxTop = prize.bottom + prize.height;
    const pivotY =
      boxTop - prize.height * GRIP_DEPTH + ARM.claw * unit * Math.cos(gripAngle);
    const targetHubY = pivotY + ARM.pivotDepth * unit;
    reach = Math.max(0, restHubY - targetHubY);
    heldOffset = targetHubY - (prize.bottom + prize.height / 2);
  }
  const raise = restCable - ARM.cableMin * unit;
  const lower = state.drop >= 0 ? state.drop * reach : state.drop * raise;

  return {
    x: slotX(world, state.slot),
    hubY: restHubY - lower,
    cable: restCable + lower,
    angle,
    heldOffset,
  };
}

/** 毎フレーム、アームの状態を進める。動いている間は次のフレームを頼み続ける */
function ControllerDriver({
  controller,
  world,
}: {
  controller: CraneController;
  world: World;
}) {
  const invalidate = useThree((state) => state.invalidate);

  useEffect(() => {
    controller.setWake(() => invalidate());
    return () => controller.setWake(() => {});
  }, [controller, invalidate]);

  // 景品の数と、取り出し口の真上のスロットを伝える（リサイズのたびに測り直した値）
  useEffect(() => {
    const chuteX = (world.chute.left + world.chute.right) / 2;
    controller.setGeometry(
      world.prizes.length,
      (chuteX - world.slotOrigin) / world.slotSpacing,
    );
    invalidate();
  }, [controller, world, invalidate]);

  useFrame((_, delta) => {
    controller.step(delta);
    if (controller.active) invalidate();
  });
  return null;
}

/**
 * アーム。台車はレールを走り、ワイヤーが伸び縮みして爪が上下する。
 * 寸法は 2D 表示のアーム（crane-flat.tsx）と揃える。
 */
function Arm({ world, controller }: { world: World; controller: CraneController }) {
  const { px, top, armScale } = world;
  const unit = px * armScale;
  const railY = top - ARM.rail * px;
  const carriage = useRef<Group>(null);
  const cable = useRef<Mesh>(null);
  const hub = useRef<Group>(null);
  const claws = useRef<(Group | null)[]>([]);

  useFrame(() => {
    const pose = armPose(world, controller.state);
    if (carriage.current) carriage.current.position.x = pose.x;
    if (cable.current) {
      cable.current.scale.y = pose.cable;
      cable.current.position.y = -14 * unit - pose.cable / 2;
    }
    if (hub.current) hub.current.position.y = pose.hubY - railY;
    for (const claw of claws.current) {
      if (claw) claw.rotation.z = pose.angle;
    }
  });

  return (
    <group
      ref={carriage}
      position={[slotX(world, controller.state.slot), railY, armZ(world)]}
    >
      {/* レールを走る台車 */}
      <mesh position-y={-8 * unit}>
        <boxGeometry args={[46 * unit, 12 * unit, 30 * unit]} />
        <Toon color={COLOR.carriage} />
        <InkEdges />
      </mesh>
      {/* ワイヤー（長さ 1 の円柱を伸ばして使う）。墨色の線 */}
      <mesh ref={cable}>
        <cylinderGeometry args={[0.9 * unit, 0.9 * unit, 1, 8]} />
        <meshBasicMaterial color={COLOR.ink} />
      </mesh>
      {/* 爪の付け根 */}
      <group ref={hub}>
        <mesh position-y={-13 * unit}>
          <cylinderGeometry args={[15 * unit, 17 * unit, 26 * unit, 32]} />
          <Toon color={COLOR.hub} />
          <InkEdges />
          <InkOutline />
        </mesh>
        {/* 左右2本の爪（墨色）。白い箱の左右の側面をはさむ */}
        {[0, 1].map((index) => (
          <group
            key={index}
            position-y={-ARM.pivotDepth * unit}
            rotation-y={index * Math.PI}
          >
            <group
              ref={(element) => {
                claws.current[index] = element;
              }}
              position-x={ARM.pivotRadius * unit}
              rotation-z={ARM.restAngle}
            >
              <mesh position-y={(-ARM.claw / 2) * unit}>
                <boxGeometry args={[4 * unit, ARM.claw * unit, ARM.clawWidth * unit]} />
                <meshBasicMaterial color={COLOR.ink} />
              </mesh>
              {/* 先端は内側に曲げる */}
              <group position-y={-(ARM.claw - 1) * unit} rotation-z={-0.9}>
                <mesh position-y={-6 * unit}>
                  <boxGeometry args={[4 * unit, 12 * unit, ARM.clawWidth * unit]} />
                  <meshBasicMaterial color={COLOR.ink} />
                </mesh>
              </group>
            </group>
          </group>
        ))}
      </group>
    </group>
  );
}

/** 景品の白い化粧箱。正面に作品画面の窓と作品名を描く */
function Prizes({
  world,
  works,
  images,
  collected,
  controller,
}: {
  world: World;
  works: readonly Work[];
  images: Map<string, HTMLImageElement>;
  collected: readonly string[];
  controller: CraneController;
}) {
  // 最初に並んだ景品は動かさず、ロットを入れ替えたときだけ奥から補充する動きを見せる
  const lotKey = world.prizes.map((prize) => prize.slug).join(",");
  const [firstLot] = useState(lotKey);
  const animateEntry = firstLot !== lotKey;

  return (
    <group>
      {world.prizes.map((prize, index) => {
        const work = works.find((item) => item.slug === prize.slug);
        const image = images.get(prize.slug);
        if (!work || !image) return null;
        return (
          <PrizeBox
            key={prize.slug}
            index={index}
            world={world}
            prize={prize}
            work={work}
            image={image}
            isCollected={collected.includes(prize.slug)}
            controller={controller}
            entryDelay={animateEntry ? index * 0.06 : null}
          />
        );
      })}
    </group>
  );
}

/** 奥から補充される動きの距離（箱の奥行きの何倍か）と時間（秒） */
const ENTRY = { distance: 1.6, duration: 0.55 };

function PrizeBox({
  index,
  world,
  prize,
  work,
  image,
  isCollected,
  controller,
  entryDelay,
}: {
  index: number;
  world: World;
  prize: Prize;
  work: Work;
  image: HTMLImageElement;
  isCollected: boolean;
  controller: CraneController;
  /** ロットの入れ替えで現れるときの待ち時間（秒）。null なら最初から台に乗っている */
  entryDelay: number | null;
}) {
  const { px } = world;
  // テクスチャは DOM のボタンの寸法で描く（半端な小数で描き直さないよう丸める）
  const pixelWidth = Math.round(prize.pixelWidth);
  const pixelHeight = Math.round(prize.pixelHeight);
  const face = useMemo<CanvasTexture>(
    () => drawPrizeFace(image, prizeLabel(work), pixelWidth, pixelHeight, isCollected),
    [image, work, pixelWidth, pixelHeight, isCollected],
  );
  useEffect(() => () => face.dispose(), [face]);

  const box = useRef<Group>(null);
  const invalidate = useThree((state) => state.invalidate);
  /** ロットの入れ替えで現れてからの秒数 */
  const entry = useRef(entryDelay === null ? Infinity : -entryDelay);
  useEffect(() => invalidate(), [invalidate]);

  // 床と同じ高さだと底の稜線が床に埋もれるので、わずかに浮かせる
  const baseY = prize.bottom + prize.height / 2 + 0.6 * px;
  const baseZ = -prize.depth / 2;

  useFrame((_, delta) => {
    const group = box.current;
    if (!group) return;
    const state = controller.state;
    let x = prize.x;
    let y = baseY;
    let z = baseZ;
    let rotationX = 0;

    if (state.held === index) {
      // アームにつかまれている
      const pose = armPose(world, state);
      x = pose.x;
      y = pose.hubY - pose.heldOffset;
    } else if (state.falling?.index === index) {
      // 取り出し口に落ちる（落とし口の下へ消える）
      const pose = armPose(world, { ...state, held: index });
      const t = state.falling.progress;
      const fromY = pose.hubY - pose.heldOffset;
      x = pose.x;
      y = fromY - (fromY - (world.bottom - prize.height)) * t * t;
      rotationX = 0.5 * t * t;
    } else if (state.refill?.index === index) {
      // 景品台に奥から補充される
      z = baseZ - ENTRY.distance * prize.depth * (1 - easeOut(state.refill.progress));
    } else if (entry.current < ENTRY.duration) {
      entry.current += Math.min(delta, 1 / 20);
      const t = clamp(entry.current / ENTRY.duration, 0, 1);
      z = baseZ - ENTRY.distance * prize.depth * (1 - easeOut(t));
      group.visible = entry.current > 0;
      invalidate();
    }

    group.position.set(x, y, z);
    group.rotation.set(rotationX, 0, 0);
    if (entry.current >= 0) group.visible = true;
  });

  return (
    <group ref={box} position={[prize.x, baseY, baseZ]}>
      {/* 白い箱。光の当たらない右側面だけが 1 段暗くなる */}
      <mesh>
        <boxGeometry args={[prize.width, prize.height, prize.depth]} />
        <Toon color={COLOR.box} />
        <InkEdges />
      </mesh>
      {/* 正面（窓と作品名）。稜線を隠さないよう少し小さくする */}
      <mesh position-z={prize.depth / 2 + 0.0005}>
        <planeGeometry args={[prize.width - LINE * px, prize.height - LINE * px]} />
        <meshBasicMaterial map={face} />
      </mesh>
    </group>
  );
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));
const easeOut = (t: number) => 1 - (1 - t) ** 3;

let acrylicGlare: CanvasTexture | undefined;

/** アクリル板の映り込み（斜めの白い光の筋 2 本）。取り出し口の手前の板に貼る */
function acrylicGlareTexture(): CanvasTexture {
  if (acrylicGlare) return acrylicGlare;
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (context) {
    context.fillStyle = "rgba(255, 255, 255, 0.7)";
    const band = (x: number, width: number) => {
      context.beginPath();
      context.moveTo(x, size);
      context.lineTo(x + width, size);
      context.lineTo(x + width + size * 0.45, 0);
      context.lineTo(x + size * 0.45, 0);
      context.closePath();
      context.fill();
    };
    band(size * 0.08, size * 0.16);
    band(size * 0.32, size * 0.06);
  }
  acrylicGlare = new CanvasTexture(canvas);
  return acrylicGlare;
}
