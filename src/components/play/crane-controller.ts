/**
 * UFOキャッチャーのアームの動き。
 *
 * 位置は「スロット」で持つ。0 が左端の景品の真上、1 がその右の景品の真上……。
 * 画面の大きさに依存しないので、リサイズや画面の回転で測り直しても位置がずれない。
 * 取り出し口は左端の景品より左にあるので、負のスロットになる。
 *
 * React からは操作（press / release / grab / skip / moveTo）を呼び、アームの表示
 * （crane-flat.tsx）が毎フレーム step() を呼んで state を読む。
 * 物理演算は使わず、選んだ景品は必ず取れる（揺れは表示の側で付ける見た目だけ）。
 */

export type CranePhase =
  | "idle"
  /** ← → を押している間、横に動く */
  | "moving"
  /** 景品を直接選んだので、その上へ自動で動く */
  | "auto"
  /** 下降。下りながら、いちばん近い景品の真上へ吸い寄せる */
  | "drop"
  /** 爪を閉じる */
  | "close"
  /** 景品をつかんで持ち上げる */
  | "lift"
  /** 取り出し口の上まで運ぶ */
  | "carry"
  /** 爪を開いて放す。景品が落ちる */
  | "release"
  /** 獲得のあと、つかんだ場所の上へ戻る */
  | "return";

export type CraneState = {
  phase: CranePhase;
  /** 取りに行く景品・自動で動く先（ロット内の番号） */
  target: number;
  /** アームの横の位置（スロット） */
  slot: number;
  /**
   * アームの高さ。0 が待機の高さ、1 が景品をつかむ高さ。
   * 負の値は待機より上（-1 で一番上。景品を持ち上げて運ぶ高さ）
   */
  drop: number;
  /** 爪の開き。0 が待機、1 が大きく開いた状態 */
  claw: number;
  /** 爪で景品をはさむ度合い。0 が開いたまま、1 がはさんだ状態 */
  grip: number;
  /** つかんでいる景品（ロット内の番号） */
  held: number | null;
  /** 落ちている景品と、落ち始めてからの割合（0〜1） */
  falling: { index: number; progress: number } | null;
  /** 景品台に補充されている景品と、その進み具合（0〜1） */
  refill: { index: number; progress: number } | null;
};

export type CraneEvents = {
  /** アームの真下（いちばん近い）景品が変わった */
  onSelect: (index: number) => void;
  /** 景品が取り出し口に落ちた（獲得） */
  onWin: (index: number) => void;
  /** 演出中かどうかが変わった */
  onBusyChange: (busy: boolean) => void;
  /** アームが端にいるか（← → ボタンを押せなくする） */
  onEdgeChange: (edge: { atMin: boolean; atMax: boolean }) => void;
  /** 景品台を離れている景品・補充されている景品が変わった */
  onShelfChange: (shelf: ShelfState) => void;
};

/**
 * 景品台の様子（ロット内の番号）。
 * carried：アームが運んでいる・落ちている景品（台からは消す）。
 * refill：台に補充されている景品（奥から現れる動きを見せる）。
 */
export type ShelfState = {
  carried: { index: number; falling: boolean } | null;
  refill: number | null;
};

/** 速さ（スロット / 秒） */
const SPEED = { manual: 1.6, auto: 3.4, carry: 2.4, returning: 3 };

/** 時間（秒） */
const DURATION = {
  drop: 0.8,
  close: 0.32,
  lift: 0.65,
  release: 0.26,
  fall: 0.5,
  refill: 0.55,
  /** 待機の高さへ戻る（drop が 1 動く時間） */
  settle: 0.5,
};

/** これより短く押して離したら、隣の景品まで動かす（タップ・クリック一回で1つ動く） */
const TAP_SECONDS = 0.18;

const BUSY_PHASES: readonly CranePhase[] = [
  "drop",
  "close",
  "lift",
  "carry",
  "release",
  "return",
];

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));
const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
/** value を target へ、step だけ近づける（通り越さない） */
const approach = (value: number, target: number, step: number) =>
  value < target ? Math.min(target, value + step) : Math.max(target, value - step);

export class CraneController {
  state: CraneState = {
    phase: "idle",
    target: 0,
    slot: 0,
    drop: 0,
    claw: 0,
    grip: 0,
    held: null,
    falling: null,
    refill: null,
  };

  /** 景品の数（今のロット） */
  private count = 1;
  /** 取り出し口の真上のスロット */
  private chuteSlot = -1.5;

  private holdDirection: -1 | 0 | 1 = 0;
  private pressed: { direction: -1 | 1; at: number; slot: number } | null = null;
  /** 下降を始めた位置（吸い寄せの起点） */
  private dropFrom = 0;
  /** 今の段階に入ってからの秒数 */
  private elapsed = 0;
  /** この回の獲得を知らせたか */
  private won = false;

  private events: Partial<CraneEvents> = {};
  private lastSelected = -1;
  private lastBusy = false;
  private lastEdge = { atMin: true, atMax: false };
  private lastShelf: ShelfState = { carried: null, refill: null };
  /** 表示に「フレームを回して」と頼む（止まっている間は回さない） */
  private wake: () => void = () => {};
  /**
   * 位置を飛ばした回数（reset・skip）。表示の側はこれが変わったら、
   * 揺れを起こさずにその場へ置き直す
   */
  generation = 0;

  setEvents(events: Partial<CraneEvents>) {
    this.events = events;
  }

  setWake(wake: () => void) {
    this.wake = wake;
  }

  /** 景品の数と取り出し口の位置。リサイズやロットの入れ替えのたびに呼ぶ */
  setGeometry(count: number, chuteSlot: number) {
    this.count = Math.max(1, count);
    this.chuteSlot = chuteSlot;
    if (!this.busy) this.state.slot = clamp(this.state.slot, 0, this.count - 1);
    this.notify();
  }

  get busy(): boolean {
    return BUSY_PHASES.includes(this.state.phase);
  }

  /** 何か動いているか（動いている間は表示がフレームを回し続ける） */
  get active(): boolean {
    const { phase, falling, refill } = this.state;
    return phase !== "idle" || falling !== null || refill !== null;
  }

  /** 演出を止めて、指定のスロットで待機にする（ロットの入れ替え・演出オフへの切り替え） */
  reset(slot: number) {
    this.finishGrab();
    this.generation++;
    this.state = {
      phase: "idle",
      target: clamp(slot, 0, this.count - 1),
      slot: clamp(slot, 0, this.count - 1),
      drop: 0,
      claw: 0,
      grip: 0,
      held: null,
      falling: null,
      refill: null,
    };
    this.holdDirection = 0;
    this.pressed = null;
    this.notify();
    this.wake();
  }

  /** ← → を押した（ボタンの長押し・キーの押しっぱなし） */
  press(direction: -1 | 1) {
    if (this.busy) return;
    this.pressed = { direction, at: performance.now(), slot: this.state.slot };
    this.holdDirection = direction;
    this.state.phase = "moving";
    this.wake();
  }

  /** ← → を離した。短く押しただけなら、隣の景品まで動かす */
  release() {
    const pressed = this.pressed;
    this.pressed = null;
    this.holdDirection = 0;
    if (!pressed || this.state.phase !== "moving") return;
    const seconds = (performance.now() - pressed.at) / 1000;
    if (seconds < TAP_SECONDS) {
      this.moveTo(Math.round(pressed.slot) + pressed.direction);
    } else {
      this.state.phase = "idle";
      this.notify();
    }
  }

  /** 景品を直接選んだ。アームがその上へ自動で動く */
  moveTo(slot: number) {
    if (this.busy) return;
    this.state.target = clamp(slot, 0, this.count - 1);
    this.holdDirection = 0;
    this.state.phase = "auto";
    this.wake();
  }

  /** GRAB。演出中なら、獲得まで飛ばす */
  grab() {
    if (this.busy) {
      this.skip();
      return;
    }
    this.holdDirection = 0;
    this.pressed = null;
    this.dropFrom = this.state.slot;
    this.state.target = clamp(Math.round(this.state.slot), 0, this.count - 1);
    this.won = false;
    this.enter("drop");
    this.wake();
  }

  /** 演出を飛ばして、獲得の状態にする（GRAB か Esc） */
  skip() {
    if (!this.busy) return;
    this.finishGrab();
    this.generation++;
    const { state } = this;
    state.phase = "idle";
    state.slot = this.state.target;
    state.drop = 0;
    state.claw = 0;
    state.grip = 0;
    state.held = null;
    state.falling = null;
    state.refill = null;
    this.notify();
    this.wake();
  }

  /** 1フレーム進める（dt は秒） */
  step(dt: number) {
    const delta = Math.min(dt, 1 / 20);
    const { state } = this;
    this.elapsed += delta;

    switch (state.phase) {
      case "idle":
        break;
      case "moving": {
        state.slot = clamp(
          state.slot + this.holdDirection * SPEED.manual * delta,
          0,
          this.count - 1,
        );
        break;
      }
      case "auto": {
        state.slot = approach(state.slot, this.state.target, SPEED.auto * delta);
        if (state.slot === this.state.target) state.phase = "idle";
        break;
      }
      case "drop": {
        const t = clamp(this.elapsed / DURATION.drop, 0, 1);
        state.drop = easeInOut(t);
        state.claw = clamp(t / 0.4, 0, 1);
        // 下りながら、いちばん近い景品の真上へ吸い寄せる（必ず取れるように）
        state.slot = this.dropFrom + (this.state.target - this.dropFrom) * easeInOut(t);
        if (t >= 1) this.enter("close");
        break;
      }
      case "close": {
        state.grip = clamp(this.elapsed / DURATION.close, 0, 1);
        if (state.grip >= 1) {
          state.held = this.state.target;
          this.enter("lift");
        }
        break;
      }
      case "lift": {
        const t = clamp(this.elapsed / DURATION.lift, 0, 1);
        state.drop = 1 - 2 * easeInOut(t);
        if (t >= 1) this.enter("carry");
        break;
      }
      case "carry": {
        state.slot = approach(state.slot, this.chuteSlot, SPEED.carry * delta);
        if (state.slot === this.chuteSlot) this.enter("release");
        break;
      }
      case "release": {
        if (state.held !== null) {
          state.falling = { index: state.held, progress: 0 };
          state.held = null;
        }
        state.grip = 1 - clamp(this.elapsed / DURATION.release, 0, 1);
        if (state.grip <= 0 && state.falling === null) this.enter("return");
        break;
      }
      case "return": {
        state.slot = approach(state.slot, this.state.target, SPEED.returning * delta);
        state.drop = approach(state.drop, 0, delta / DURATION.settle);
        state.claw = approach(state.claw, 0, delta / DURATION.settle);
        if (state.slot === this.state.target && state.drop === 0 && state.claw === 0) {
          state.phase = "idle";
        }
        break;
      }
    }

    if (state.falling) {
      state.falling.progress += delta / DURATION.fall;
      if (state.falling.progress >= 1) {
        const index = state.falling.index;
        state.falling = null;
        state.refill = { index, progress: 0 };
        this.finishGrab();
      }
    } else if (state.refill) {
      state.refill.progress += delta / DURATION.refill;
      if (state.refill.progress >= 1) state.refill = null;
    }

    this.notify();
  }

  private enter(phase: CranePhase) {
    this.state.phase = phase;
    this.elapsed = 0;
  }

  /** 獲得を知らせる（1回の GRAB につき1回だけ） */
  private finishGrab() {
    if (this.won || !this.busy) return;
    this.won = true;
    this.events.onWin?.(this.state.target);
  }

  /** 選択・演出中・端の状態が変わったら React に知らせる */
  private notify() {
    const { state } = this;
    const busy = this.busy;
    if (busy !== this.lastBusy) {
      this.lastBusy = busy;
      this.events.onBusyChange?.(busy);
    }
    // 自動で動いている間は、通り過ぎる景品を選択にしない（行き先はもう選ばれている）
    if (state.phase === "idle" || state.phase === "moving") {
      const selected = clamp(Math.round(state.slot), 0, this.count - 1);
      if (selected !== this.lastSelected) {
        this.lastSelected = selected;
        this.events.onSelect?.(selected);
      }
    }
    const edge = {
      atMin: state.slot <= 0.001,
      atMax: state.slot >= this.count - 1 - 0.001,
    };
    if (edge.atMin !== this.lastEdge.atMin || edge.atMax !== this.lastEdge.atMax) {
      this.lastEdge = edge;
      this.events.onEdgeChange?.(edge);
    }
    const carriedIndex = state.held ?? state.falling?.index ?? null;
    const shelf: ShelfState = {
      carried:
        carriedIndex === null
          ? null
          : { index: carriedIndex, falling: state.falling !== null },
      refill: state.refill?.index ?? null,
    };
    const last = this.lastShelf;
    if (
      shelf.refill !== last.refill ||
      shelf.carried?.index !== last.carried?.index ||
      shelf.carried?.falling !== last.carried?.falling
    ) {
      this.lastShelf = shelf;
      this.events.onShelfChange?.(shelf);
    }
  }
}
