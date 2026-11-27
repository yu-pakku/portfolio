"use client";

import { Environment, Lightformer, RoundedBox } from "@react-three/drei";
import { Canvas, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import {
  BufferAttribute,
  CanvasTexture,
  Color,
  DoubleSide,
  NeutralToneMapping,
  PerspectiveCamera,
  Plane,
  Raycaster,
  Vector2,
  Vector3,
} from "three";
import type { DirectionalLight } from "three";
import { drawPrizeFace, loadImage } from "@/components/play/prize-face";
import type { GlassLayout } from "@/components/play/use-glass-layout";
import { prizeLabel, textureSrc } from "@/data/works";
import type { Work } from "@/types/work";

/**
 * ガラスの中の 3D（筐体の内部・照明・景品・アーム）。
 * 位置はすべて DOM の測定結果（GlassLayout）から決める。景品の箱の正面は、
 * 同じ位置にある DOM のボタンとぴったり重なる（クリック・キーボード操作は DOM で受ける）。
 */

/** カメラ。ガラスの正面やや上から、景品台を少し見下ろす */
type CameraRig = { fov: number; position: Vector3; target: Vector3 };

const CAMERA = {
  wide: { fov: 24, position: new Vector3(0, 1.1, 10), target: new Vector3(0, 0, 0) },
  /**
   * スマホ（縦長のガラス）。少し引いて画角を狭め、遠近感を弱める。
   * 見下ろす角度は PC と同じにする（高さも距離に比例させる）
   */
  narrow: { fov: 15, position: new Vector3(0, 1.76, 16), target: new Vector3(0, 0, 0) },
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

/** 箱を少しずつ傾けて、手で並べたように見せる（度。上から見た向き） */
const TILTS = [-3, 2, -1.5, 3, -2, 1.5];

type Vec3 = [number, number, number];

/** 白い化粧箱の奥行き（幅に対する比） */
const BOX_DEPTH_RATIO = 0.78;

const COLOR = {
  // 内装はデザインの #f6f3ee〜#c8c1b5 の範囲で、上ほど明るく
  wall: "#efebe4",
  sideWall: "#e2ddd4",
  ceiling: "#f6f3ee",
  stand: "#c8c1b5",
  /** 落とし口。真っ黒にせず、濃いグレーで目立ちすぎないように */
  hole: "#5b5750",
  metal: "#dedbd4",
  box: "#f7f6f2",
  /** 照明。電球色を少し白に寄せる */
  light: "#fff9f0",
};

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
  chute: { left: number; right: number; top: number };
  prizes: Prize[];
  /** 狭い画面ではアームを小さくする（2D 表示の scale-75 と合わせる） */
  armScale: number;
};

/** DOM の画素位置を、景品の正面（z = 0 の面）の 3D 座標に置き換える */
function createWorld(layout: GlassLayout): World {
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

  return {
    camera: rig,
    px,
    left,
    right,
    top: yAt(0),
    bottom: yAt(height),
    standLeft: xAt(layout.stand.left),
    shelf: yAt(layout.shelfBottom),
    chute: {
      left: xAt(layout.chute.left),
      right: xAt(layout.chute.left + layout.chute.width),
      top: yAt(layout.chute.top),
    },
    prizes: layout.prizes.map(({ slug, rect }) => {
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
    }),
    armScale: height < 300 ? 0.75 : 1,
  };
}

type CraneSceneProps = {
  layout: GlassLayout;
  /** 全作品（画像はロットを入れ替えても読み直さないよう、最初にまとめて読む） */
  works: readonly Work[];
  /** 選択中の作品 */
  selectedSlug: string;
  /** 獲得済みの作品（箱に小さな印を付ける） */
  collected: readonly string[];
  /** 景品の画像を読み込み、最初の1枚を描いたら呼ぶ */
  onReady: () => void;
};

export default function CraneScene({
  layout,
  works,
  selectedSlug,
  collected,
  onReady,
}: CraneSceneProps) {
  const world = useMemo(() => createWorld(layout), [layout]);
  const images = usePrizeImages(works);

  return (
    <Canvas
      aria-hidden
      frameloop="demand"
      dpr={[1, 1.75]}
      shadows="percentage"
      camera={{ fov: world.camera.fov, near: 0.1, far: 80 }}
      gl={{ antialias: true, powerPreference: "high-performance" }}
      onCreated={({ gl }) => {
        gl.toneMapping = NeutralToneMapping;
        gl.toneMappingExposure = 1;
      }}
      className="!absolute inset-0"
    >
      <CameraSync rig={world.camera} />
      <Lights world={world} />
      <Room world={world} />
      <Chute world={world} />
      <Rail world={world} />
      <Arm world={world} selectedSlug={selectedSlug} />
      {images && (
        <Prizes world={world} works={works} images={images} collected={collected} />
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
 * 照明。天井の電球色の照明から、景品台へ柔らかく光を落とす。
 * 金属とガラスの映り込みは、Lightformer で作った環境マップで出す（外部のファイルは読まない）。
 */
function Lights({ world }: { world: World }) {
  const invalidate = useThree((state) => state.invalidate);
  const { px, left, right, top, shelf } = world;
  const width = right - left;
  const depth = DEPTH.back * px;
  const lightRef = useRef<DirectionalLight>(null);

  useLayoutEffect(() => {
    const light = lightRef.current;
    if (!light) return;
    const camera = light.shadow.camera;
    camera.left = -width * 0.7;
    camera.right = width * 0.7;
    camera.top = depth * 1.5;
    camera.bottom = -depth * 1.5;
    camera.near = 0.1;
    camera.far = 30;
    camera.updateProjectionMatrix();
    light.target.position.set(0, shelf, -depth / 2);
    light.target.updateMatrixWorld();
    invalidate();
  }, [invalidate, width, depth, shelf]);

  return (
    <>
      <Environment resolution={128} frames={1}>
        {/* 天井の照明 */}
        <Lightformer
          form="rect"
          intensity={2.4}
          color={COLOR.light}
          position={[0, 5, 0]}
          rotation-x={Math.PI / 2}
          scale={[10, 2, 1]}
        />
        {/* 左右の壁からの柔らかい反射 */}
        <Lightformer
          form="rect"
          intensity={0.8}
          color="#f3efe8"
          position={[-5, 1, 0]}
          rotation-y={Math.PI / 2}
          scale={[8, 4, 1]}
        />
        <Lightformer
          form="rect"
          intensity={0.8}
          color="#f3efe8"
          position={[5, 1, 0]}
          rotation-y={-Math.PI / 2}
          scale={[8, 4, 1]}
        />
        {/* 正面（見ている人の後ろ）のスタジオの明るさ */}
        <Lightformer
          form="rect"
          intensity={0.5}
          color="#e5e2dc"
          position={[0, 0, 8]}
          rotation-y={Math.PI}
          scale={[12, 6, 1]}
        />
      </Environment>

      <hemisphereLight args={["#fffbf5", "#c8c1b5", 1.45]} />
      <directionalLight
        ref={lightRef}
        castShadow
        color={COLOR.light}
        intensity={1.9}
        position={[left * 0.2, top + 3, 3]}
        shadow-mapSize={[2048, 1024]}
        shadow-radius={6}
        shadow-bias={-0.0004}
        shadow-normalBias={0.02}
      />
      {/* 天井の照明の真下を少し明るく */}
      <spotLight
        color={COLOR.light}
        intensity={12}
        angle={1}
        penumbra={1}
        decay={2}
        position={[0, top - 0.05, -depth * 0.3]}
        target-position={[0, shelf, -depth * 0.3]}
      />
    </>
  );
}

/** 筐体の内部（奥の壁・左右の壁・天井・天井の照明） */
function Room({ world }: { world: World }) {
  const { px, left, right, top, bottom } = world;
  const width = right - left;
  const back = DEPTH.back * px;
  const height = top - bottom;
  const centerX = (left + right) / 2;
  const centerY = (top + bottom) / 2;
  // 手前はガラス面まで。見切れないよう、上下左右に少し余らせる
  const front = DEPTH.glass * px;
  const roomDepth = back + front;
  const roomZ = (front - back) / 2;

  return (
    <group>
      {/* 奥の壁 */}
      <mesh position={[centerX, centerY, -back]} receiveShadow>
        <planeGeometry args={[width * 1.4, height * 1.6]} />
        <meshStandardMaterial color={COLOR.wall} roughness={0.92} />
      </mesh>
      {/* 左右の壁 */}
      {[left, right].map((x, index) => (
        <mesh
          key={x}
          position={[x, centerY, roomZ]}
          rotation-y={index === 0 ? Math.PI / 2 : -Math.PI / 2}
          receiveShadow
        >
          <planeGeometry args={[roomDepth, height * 1.6]} />
          <meshStandardMaterial color={COLOR.sideWall} roughness={0.9} />
        </mesh>
      ))}
      {/* 天井 */}
      <mesh position={[centerX, top, roomZ]} rotation-x={Math.PI / 2}>
        <planeGeometry args={[width, roomDepth]} />
        <meshStandardMaterial color={COLOR.ceiling} roughness={0.9} />
      </mesh>
      {/* 天井の照明（光る帯） */}
      <mesh position={[centerX, top - 1.5 * px, -back * 0.25]}>
        <boxGeometry args={[width, 3 * px, back * 0.5]} />
        <meshBasicMaterial color="#ffffff" toneMapped={false} />
      </mesh>
      {/* 景品台 */}
      <Stand world={world} />
      {/* 取り出し口の下の床 */}
      <mesh
        position={[centerX, bottom - 2 * px, roomZ]}
        rotation-x={-Math.PI / 2}
        receiveShadow
      >
        <planeGeometry args={[width, roomDepth]} />
        <meshStandardMaterial color={COLOR.stand} roughness={0.85} />
      </mesh>
    </group>
  );
}

/** 景品台（取り出し口の右から奥まで続く台） */
function Stand({ world }: { world: World }) {
  const { px, right, standLeft, shelf, bottom } = world;
  const back = DEPTH.back * px;
  const front = DEPTH.standFront * px;
  const width = right - standLeft;
  // 手前の面は画面の下まで続ける
  const height = shelf - bottom + 60 * px;
  return (
    <mesh
      position={[standLeft + width / 2, shelf - height / 2, (front - back) / 2]}
      receiveShadow
      castShadow
    >
      <boxGeometry args={[width, height, front + back]} />
      <meshStandardMaterial color={COLOR.stand} roughness={0.8} />
    </mesh>
  );
}

/**
 * 取り出し口（アクリルの囲いと、落とし口）。
 * 重い透過処理は使わず、うっすら白い板と、光を拾う細い縁で存在を見せる。
 */
function Chute({ world }: { world: World }) {
  const { px, chute, bottom } = world;
  const width = chute.right - chute.left;
  const height = chute.top - bottom;
  const depth = 150 * px;
  const front = 30 * px;
  const back = front - depth;
  const z = front - depth / 2;
  const centerX = (chute.left + chute.right) / 2;
  const centerY = bottom + height / 2;
  const edge = 1.4 * px;
  const holeInset = 8 * px;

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
  const panels: { position: Vec3; args: [number, number]; rotationY: number }[] = [
    { position: [centerX, centerY, front], args: [width, height], rotationY: 0 },
    { position: [chute.left, centerY, z], args: [depth, height], rotationY: Math.PI / 2 },
    {
      position: [chute.right, centerY, z],
      args: [depth, height],
      rotationY: Math.PI / 2,
    },
  ];

  return (
    <group>
      {/* アクリル板（うっすら白く、映り込みを少し拾う） */}
      {panels.map(({ position, args, rotationY }, index) => (
        <mesh key={index} position={position} rotation-y={rotationY}>
          <planeGeometry args={args} />
          <meshStandardMaterial
            color="#ffffff"
            transparent
            opacity={0.14}
            roughness={0.05}
            metalness={0}
            envMapIntensity={1.5}
            depthWrite={false}
            side={DoubleSide}
          />
        </mesh>
      ))}
      {/* アクリル板の縁。細く明るく光る */}
      {edges.map(({ position, args }, index) => (
        <mesh key={index} position={position}>
          <boxGeometry args={args} />
          <meshStandardMaterial
            color="#ffffff"
            emissive="#ffffff"
            emissiveIntensity={0.45}
            roughness={0.2}
            transparent
            opacity={0.9}
          />
        </mesh>
      ))}
      {/* 落とし口 */}
      <mesh position={[centerX, bottom + 0.002, z]} rotation-x={-Math.PI / 2}>
        <planeGeometry args={[width - holeInset * 2, depth - holeInset * 2]} />
        <meshStandardMaterial color={COLOR.hole} roughness={1} />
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
    <mesh position={[(left + right) / 2, top - 22 * px, armZ(world)]} castShadow>
      <boxGeometry args={[width, 4 * px, 14 * px]} />
      <meshStandardMaterial color={COLOR.metal} metalness={1} roughness={0.3} />
    </mesh>
  );
}

/** アームが動く奥行き（景品の箱の中央の真上） */
function armZ(world: World): number {
  const depth = world.prizes[0]?.depth ?? 100 * world.px * BOX_DEPTH_RATIO;
  return -depth / 2;
}

/**
 * アーム（いまは選択中の景品の真上で止まっている）。
 * 寸法は 2D 表示のアーム（crane-flat.tsx）と揃える。
 */
function Arm({ world, selectedSlug }: { world: World; selectedSlug: string }) {
  const { px, top, armScale } = world;
  const prize =
    world.prizes.find((item) => item.slug === selectedSlug) ?? world.prizes[0];
  const x = prize?.x ?? (world.left + world.right) / 2;
  const unit = px * armScale;
  const cable = (armScale < 1 ? 64 : 70) * unit;
  const railY = top - 22 * px;

  return (
    <group position={[x, railY, armZ(world)]}>
      {/* レールを走る台車 */}
      <RoundedBox
        args={[46 * unit, 12 * unit, 30 * unit]}
        radius={2 * unit}
        smoothness={2}
        position-y={-8 * unit}
        castShadow
      >
        <Metal />
      </RoundedBox>
      {/* ワイヤー */}
      <mesh position-y={-14 * unit - cable / 2} castShadow>
        <cylinderGeometry args={[0.9 * unit, 0.9 * unit, cable, 8]} />
        <Metal roughness={0.2} />
      </mesh>
      {/* 爪の付け根 */}
      <group position-y={-14 * unit - cable}>
        <mesh position-y={-13 * unit} castShadow>
          <cylinderGeometry args={[15 * unit, 17 * unit, 26 * unit, 32]} />
          <Metal />
        </mesh>
        <mesh position-y={-26 * unit} scale-y={0.35} castShadow>
          <sphereGeometry
            args={[17 * unit, 32, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2]}
          />
          <Metal />
        </mesh>
        {/* 3本の爪。少し開いた状態 */}
        {[0, 1, 2].map((index) => (
          <group
            key={index}
            position-y={-24 * unit}
            rotation-y={(index * Math.PI * 2) / 3}
          >
            <group position-x={14 * unit} rotation-z={0.36}>
              <mesh position-y={-24 * unit} castShadow>
                <boxGeometry args={[4.5 * unit, 48 * unit, 3 * unit]} />
                <Metal />
              </mesh>
              {/* 先端は内側に曲げる */}
              <group position-y={-47 * unit} rotation-z={-0.9}>
                <mesh position-y={-6 * unit} castShadow>
                  <boxGeometry args={[4.5 * unit, 12 * unit, 3 * unit]} />
                  <Metal />
                </mesh>
              </group>
            </group>
          </group>
        ))}
      </group>
    </group>
  );
}

function Metal({ roughness = 0.28 }: { roughness?: number }) {
  return (
    <meshStandardMaterial
      color={COLOR.metal}
      metalness={1}
      roughness={roughness}
      envMapIntensity={1.2}
    />
  );
}

/** 景品の白い化粧箱。正面に作品画面の窓と作品名を描く */
function Prizes({
  world,
  works,
  images,
  collected,
}: {
  world: World;
  works: readonly Work[];
  images: Map<string, HTMLImageElement>;
  collected: readonly string[];
}) {
  return (
    <group>
      {world.prizes.map((prize, position) => {
        const work = works.find((item) => item.slug === prize.slug);
        const image = images.get(prize.slug);
        if (!work || !image) return null;
        return (
          <PrizeBox
            key={prize.slug}
            prize={prize}
            work={work}
            image={image}
            isCollected={collected.includes(prize.slug)}
            tilt={TILTS[position % TILTS.length]}
            px={world.px}
          />
        );
      })}
    </group>
  );
}

function PrizeBox({
  prize,
  work,
  image,
  isCollected,
  tilt,
  px,
}: {
  prize: Prize;
  work: Work;
  image: HTMLImageElement;
  isCollected: boolean;
  tilt: number;
  px: number;
}) {
  // テクスチャは DOM のボタンの寸法で描く（半端な小数で描き直さないよう丸める）
  const pixelWidth = Math.round(prize.pixelWidth);
  const pixelHeight = Math.round(prize.pixelHeight);
  const face = useMemo<CanvasTexture>(
    () => drawPrizeFace(image, prizeLabel(work), pixelWidth, pixelHeight, isCollected),
    [image, work, pixelWidth, pixelHeight, isCollected],
  );
  useEffect(() => () => face.dispose(), [face]);

  const radius = 1.5 * px;
  const geometry = useMemo(
    () => createBoxGeometry(prize.width, prize.height, prize.depth, radius),
    [prize.width, prize.height, prize.depth, radius],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);

  return (
    <group
      position={[prize.x, prize.bottom + prize.height / 2, -prize.depth / 2]}
      rotation-y={(tilt * Math.PI) / 180}
    >
      {/* 接地影。箱が台に溶けないよう、底のまわりを少し濃くする */}
      <mesh
        position-y={-prize.height / 2 + 0.002}
        rotation-x={-Math.PI / 2}
        renderOrder={1}
      >
        <planeGeometry args={[prize.width * 1.22, prize.depth * 1.3]} />
        <meshBasicMaterial
          map={contactShadowTexture()}
          transparent
          opacity={0.72}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
      <mesh geometry={geometry} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.55} />
      </mesh>
      <mesh position-z={prize.depth / 2 + 0.0008}>
        <planeGeometry args={[prize.width - radius, prize.height - radius]} />
        <meshStandardMaterial map={face} roughness={0.45} />
      </mesh>
    </group>
  );
}

/**
 * 白い化粧箱の形。側面と底をわずかに暗くして（頂点色）、上面・正面との差で立体感を出す。
 */
function createBoxGeometry(
  width: number,
  height: number,
  depth: number,
  radius: number,
): RoundedBoxGeometry {
  const geometry = new RoundedBoxGeometry(width, height, depth, 3, radius);
  const normals = geometry.getAttribute("normal");
  const base = new Color(COLOR.box);
  const colors = new Float32Array(normals.count * 3);
  const color = new Color();
  for (let index = 0; index < normals.count; index++) {
    const side = Math.abs(normals.getX(index));
    const down = Math.max(0, -normals.getY(index));
    // 側面は 12%、底は 25% 暗く
    color.copy(base).multiplyScalar(1 - side * 0.12 - down * 0.25);
    color.toArray(colors, index * 3);
  }
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  return geometry;
}

let contactShadow: CanvasTexture | undefined;

/** 接地影のテクスチャ（ぼかした角丸の四角）。すべての箱で共有する */
function contactShadowTexture(): CanvasTexture {
  if (contactShadow) return contactShadow;
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (context) {
    context.filter = "blur(7px)";
    context.fillStyle = "rgba(40, 32, 24, 1)";
    context.beginPath();
    context.roundRect(size * 0.13, size * 0.15, size * 0.74, size * 0.7, 6);
    context.fill();
  }
  contactShadow = new CanvasTexture(canvas);
  return contactShadow;
}
