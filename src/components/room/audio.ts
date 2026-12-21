/**
 * 雨の部屋の音。すべて Web Audio の合成音で、音声ファイルは使わない（試作と同じ音）。
 *
 * - 環境音（雨・水の滴り・掛け時計・車・遠雷）：bus → amb（ローパス）→ master。テレビに寄るとこもる
 * - テレビの音（電源の唸り・カラーバーの試験音・砂嵐・操作音）：tvb → master
 *
 * SOUND（サイト共通の効果音の設定）がオンのときだけ鳴らす。初期はオフ。
 * AudioContext は、ブラウザが再生を許したとき（＝ユーザーが操作したあと）に動き出す。
 * 動き出す前に音を予約すると、動き出した瞬間にまとめて鳴ってしまうため、
 * 環境音は AudioContext が running になってから始める。
 */

export type TvSound = "off" | "title" | "bars" | "white";

type Stoppable = { stop: () => void };

export class RoomAudio {
  private ac: AudioContext | null = null;
  private master: GainNode | null = null;
  /** 1 秒の白色雑音（短い音の素材） */
  private nb: AudioBuffer | null = null;
  private bus: GainNode | null = null;
  private amb: BiquadFilterNode | null = null;
  private tvb: GainNode | null = null;
  private wash: AudioBufferSourceNode | null = null;
  private tv: (Stoppable & { g: GainNode }) | null = null;
  private barsTone: { o: OscillatorNode; g: GainNode } | null = null;
  private clock: Stoppable | null = null;
  private timers: number[] = [];
  /** SOUND がオンか */
  private enabled = false;
  /** タブが見えているか */
  private visible = true;
  /** 環境音を鳴らしているか */
  private running = false;
  private rainOn = true;
  private muffled = false;
  private tvMode: TvSound = "title";
  private disposed = false;

  // ---------- 状態の切り替え ----------

  /** SOUND のオン・オフ */
  setEnabled(v: boolean) {
    if (this.enabled === v) return;
    this.enabled = v;
    this.sync();
  }

  /** タブが見えているか（visibilitychange） */
  setVisible(v: boolean) {
    if (this.visible === v) return;
    this.visible = v;
    this.sync();
  }

  /** ユーザーが操作した（クリック・キー入力）。止まっている AudioContext を動かすきっかけにする */
  userGesture() {
    if (this.enabled && this.visible && !this.running) this.sync();
  }

  setRain(v: boolean) {
    this.rainOn = v;
    if (this.wash) this.wash.playbackRate.value = v ? 1 : 0.0001;
  }

  /** テレビに寄っている間は、環境音をこもらせる */
  muffle(v: boolean) {
    this.muffled = v;
    if (!this.ok() || !this.amb || !this.bus) return;
    const t = this.ac!.currentTime;
    this.amb.frequency.setTargetAtTime(v ? 900 : 18000, t, v ? 0.35 : 0.5);
    this.bus.gain.setTargetAtTime(v ? 0.6 : 1, t, 0.4);
  }

  /** テレビの状態に合わせて、唸りやカラーバーの音を変える */
  setTV(m: TvSound, prev: TvSound = this.tvMode) {
    this.tvMode = m;
    if (this.running) this.applyTV(m, prev);
  }

  dispose() {
    this.disposed = true;
    this.stopAmb();
    const ac = this.ac;
    this.ac = null;
    if (ac) void ac.close().catch(() => {});
  }

  private sync() {
    const want = this.enabled && this.visible && !this.disposed;
    if (!want) {
      if (this.running) this.stopAmb();
      if (this.ac && this.ac.state === "running") void this.ac.suspend().catch(() => {});
      return;
    }
    if (!this.ensureContext()) return;
    const ac = this.ac!;
    const begin = () => {
      if (this.disposed || this.running || !this.enabled || !this.visible) return;
      if (ac.state !== "running") return;
      this.startAmb();
    };
    if (ac.state === "running") begin();
    else void ac.resume().then(begin, () => {});
  }

  private ensureContext(): boolean {
    if (this.ac) return true;
    try {
      const ac = new AudioContext();
      const master = ac.createGain();
      master.gain.value = 0.9;
      master.connect(ac.destination);
      this.ac = ac;
      this.master = master;
      this.nb = this.noise(1);
      return true;
    } catch {
      this.enabled = false;
      return false;
    }
  }

  private ok() {
    return this.running && this.ac !== null && this.tvb !== null;
  }

  // ---------- 音の部品 ----------

  /** 雑音のバッファ（brown = 低い音の多い雑音。雷に使う） */
  private noise(sec: number, brown = false): AudioBuffer {
    const ac = this.ac!;
    const n = Math.floor(ac.sampleRate * sec);
    const b = ac.createBuffer(1, n, ac.sampleRate);
    const d = b.getChannelData(0);
    let l = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) {
        l = (l + 0.02 * w) / 1.02;
        d[i] = l * 3.5;
      } else d[i] = w;
    }
    return b;
  }

  /** 立ち上がり a 秒で pk まで上がり、dc 秒で消える音量の山 */
  private env(
    node: AudioNode,
    t: number,
    a: number,
    pk: number,
    dc: number,
    dest: AudioNode,
  ) {
    const g = this.ac!.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(pk, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + dc);
    node.connect(g);
    g.connect(dest);
  }

  /** フィルターを通した短い雑音 */
  private burst(
    t: number,
    dur: number,
    type: BiquadFilterType,
    f: number,
    q: number,
    pk: number,
    dest: AudioNode,
  ) {
    const ac = this.ac!;
    const s = ac.createBufferSource();
    s.buffer = this.nb;
    const fl = ac.createBiquadFilter();
    fl.type = type;
    fl.frequency.value = f;
    fl.Q.value = q;
    s.connect(fl);
    this.env(fl, t, 0.002, pk, dur, dest);
    s.start(t, Math.random() * 0.8);
    s.stop(t + dur + 0.05);
  }

  /** 高さが f0 から f1 へ変わる短い音 */
  private tone(
    t: number,
    f0: number,
    f1: number,
    dur: number,
    pk: number,
    dest: AudioNode,
  ) {
    const o = this.ac!.createOscillator();
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    this.env(o, t, 0.004, pk, dur, dest);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  // ---------- 環境音 ----------

  private startAmb() {
    const ac = this.ac!;
    const t = ac.currentTime;
    this.running = true;
    // 環境音（雨・車・雷・時計）は、テレビに寄るとこもらせる
    const amb = ac.createBiquadFilter();
    amb.type = "lowpass";
    amb.frequency.value = this.muffled ? 900 : 18000;
    amb.Q.value = 0.5;
    amb.connect(this.master!);
    const bus = ac.createGain();
    bus.gain.setValueAtTime(0.0001, t);
    bus.gain.exponentialRampToValueAtTime(this.muffled ? 0.6 : 1, t + 2.5);
    bus.connect(amb);
    const tvb = ac.createGain();
    tvb.gain.value = 1;
    tvb.connect(this.master!);
    this.amb = amb;
    this.bus = bus;
    this.tvb = tvb;
    // 雨の「サー」
    const wash = ac.createBufferSource();
    wash.buffer = this.noise(4);
    wash.loop = true;
    wash.playbackRate.value = this.rainOn ? 1 : 0.0001;
    const hp = ac.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 300;
    const lp = ac.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 1600;
    const wg = ac.createGain();
    wg.gain.value = 0.006;
    wash.connect(hp);
    hp.connect(lp);
    lp.connect(wg);
    wg.connect(bus);
    wash.start();
    this.wash = wash;
    // 窓に当たる雨粒
    this.timers.push(
      window.setInterval(() => {
        if (!this.rainOn) return;
        const n = Math.random() < 0.5 ? 1 : 2;
        for (let k = 0; k < n; k++)
          this.burst(
            ac.currentTime + Math.random() * 0.05,
            0.004 + Math.random() * 0.006,
            "bandpass",
            2500 + Math.random() * 4500,
            2.5,
            0.0015 + Math.random() * 0.004,
            bus,
          );
      }, 45),
    );
    this.timers.push(
      window.setInterval(() => {
        if (!this.rainOn || Math.random() < 0.55) return;
        const f = 1300 + Math.random() * 1400;
        this.tone(
          ac.currentTime + Math.random() * 0.1,
          f,
          f * 0.55,
          0.025,
          0.003 + Math.random() * 0.004,
          bus,
        );
      }, 160),
    );
    // 軒から落ちる水滴
    const drip = () => {
      if (!this.running) return;
      if (this.rainOn) {
        const tt = ac.currentTime + 0.02;
        this.tone(tt, 950, 420, 0.06, 0.0045, bus);
        this.tone(tt + 0.05, 600, 380, 0.05, 0.0015, bus);
      }
      this.timers.push(window.setTimeout(drip, 1400 + Math.random() * 1800));
    };
    this.timers.push(window.setTimeout(drip, 900));
    this.startClock();
    this.applyTV(this.tvMode, this.tvMode);
  }

  private stopAmb() {
    this.running = false;
    if (this.tv) {
      this.tv.stop();
      this.tv = null;
    }
    if (this.barsTone) {
      try {
        this.barsTone.o.stop();
      } catch {}
      this.barsTone = null;
    }
    if (this.clock) {
      this.clock.stop();
      this.clock = null;
    }
    for (const id of this.timers) {
      clearInterval(id);
      clearTimeout(id);
    }
    this.timers = [];
    try {
      this.wash?.stop();
      this.bus?.disconnect();
      this.tvb?.disconnect();
      this.amb?.disconnect();
    } catch {}
    this.wash = null;
    this.bus = null;
    this.tvb = null;
    this.amb = null;
  }

  /** 木製の掛け時計の「コッ」（画面の外、少し右の壁） */
  private startClock() {
    const ac = this.ac!;
    const pan = ac.createStereoPanner();
    pan.pan.value = 0.35;
    const g = ac.createGain();
    g.gain.value = 1;
    pan.connect(g);
    g.connect(this.bus!);
    let next = Math.ceil(ac.currentTime) + 0.05;
    let n = 0;
    const ring = (tt: number, f: number, pk: number, d: number) => {
      const o = ac.createOscillator();
      o.frequency.value = f;
      this.env(o, tt, 0.0008, pk, d, pan);
      o.start(tt);
      o.stop(tt + d + 0.05);
    };
    const tick = (tt: number, tock: boolean) => {
      const base = (tock ? 700 : 820) * (1 + (Math.random() - 0.5) * 0.01);
      const amp = 0.028 * (1 + (Math.random() - 0.5) * 0.12);
      ring(tt, base, amp, 0.035);
      ring(tt, base * 2.32, amp * 0.45, 0.018);
      ring(tt, base * 3.9, amp * 0.18, 0.008);
      ring(tt, 290, amp * 0.6, 0.05);
      this.burst(tt, 0.003, "lowpass", 2600, 0.7, amp * 0.5, pan);
    };
    const sched = () => {
      while (next < ac.currentTime + 0.3) {
        tick(next, n++ % 2 === 1);
        next += 1 + (Math.random() - 0.5) * 0.006;
      }
    };
    sched();
    const id = window.setInterval(sched, 100);
    this.clock = {
      stop: () => {
        clearInterval(id);
        try {
          g.disconnect();
        } catch {}
      },
    };
  }

  // ---------- テレビ ----------

  /** テレビの「ジー」：電源の唸り（低い倍音）＋電気的なビリつき＋ごく小さい高音の鳴き */
  private startTV() {
    if (this.tv) return;
    const ac = this.ac!;
    const g = ac.createGain();
    g.gain.value = 0.0001;
    g.connect(this.tvb!);
    const saw = ac.createOscillator();
    saw.type = "sawtooth";
    saw.frequency.value = 120;
    const bp = ac.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 2200;
    bp.Q.value = 1.4;
    const bg = ac.createGain();
    bg.gain.value = 0.018;
    saw.connect(bp);
    bp.connect(bg);
    bg.connect(g);
    const low = ac.createOscillator();
    low.type = "sine";
    low.frequency.value = 60;
    const lg = ac.createGain();
    lg.gain.value = 0.05;
    low.connect(lg);
    lg.connect(g);
    const n = ac.createBufferSource();
    n.buffer = this.noise(3);
    n.loop = true;
    const nb2 = ac.createBiquadFilter();
    nb2.type = "bandpass";
    nb2.frequency.value = 4800;
    nb2.Q.value = 3;
    const ng = ac.createGain();
    ng.gain.value = 0.012;
    n.connect(nb2);
    nb2.connect(ng);
    ng.connect(g);
    const whine = ac.createOscillator();
    whine.type = "sine";
    whine.frequency.value = 15600;
    const wg2 = ac.createGain();
    wg2.gain.value = 0.0016;
    whine.connect(wg2);
    wg2.connect(g);
    const lfo = ac.createOscillator();
    lfo.frequency.value = 0.23;
    const lfg = ac.createGain();
    lfg.gain.value = 0.006;
    lfo.connect(lfg);
    lfg.connect(bg.gain);
    const srcs = [saw, low, n, whine, lfo];
    srcs.forEach((x) => x.start());
    this.tv = {
      g,
      stop: () =>
        srcs.forEach((x) => {
          try {
            x.stop();
          } catch {}
        }),
    };
  }

  private static tvLevel(m: TvSound) {
    return m === "off" ? 0 : m === "white" ? 0.55 : m === "bars" ? 0.45 : 0.32;
  }

  /** カラーバーの試験音（1kHz の「ピー」） */
  private setBars(v: boolean) {
    const ac = this.ac!;
    if (v && !this.barsTone) {
      const o = ac.createOscillator();
      o.frequency.value = 1000;
      const g = ac.createGain();
      const t = ac.currentTime;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.012, t + 0.04);
      o.connect(g);
      g.connect(this.tvb!);
      o.start();
      this.barsTone = { o, g };
    } else if (!v && this.barsTone) {
      const t = ac.currentTime;
      this.barsTone.g.gain.setTargetAtTime(0.0001, t, 0.02);
      const o = this.barsTone.o;
      window.setTimeout(() => {
        try {
          o.stop();
        } catch {}
      }, 200);
      this.barsTone = null;
    }
  }

  private powerOn() {
    const ac = this.ac!;
    const tvb = this.tvb!;
    const t = ac.currentTime + 0.01;
    this.tone(t, 90, 45, 0.18, 0.08, tvb);
    this.burst(t, 0.05, "lowpass", 600, 1, 0.06, tvb);
    for (let i = 0; i < 9; i++)
      this.burst(
        t + 0.05 + Math.random() * 0.5,
        0.004,
        "highpass",
        3000,
        1,
        0.006 + Math.random() * 0.01,
        tvb,
      );
    const o = ac.createOscillator();
    o.frequency.setValueAtTime(15600, t);
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.004, t + 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
    o.connect(g);
    g.connect(tvb);
    o.start(t);
    o.stop(t + 1.3);
  }

  private powerOff() {
    const t = this.ac!.currentTime + 0.01;
    this.tone(t, 1600, 70, 0.35, 0.02, this.tvb!);
    this.burst(t, 0.03, "bandpass", 1200, 2, 0.03, this.tvb!);
  }

  private applyTV(m: TvSound, prev: TvSound) {
    if (!this.ok()) return;
    const t = this.ac!.currentTime;
    if (m !== "off") {
      this.startTV();
      this.tv!.g.gain.setTargetAtTime(
        RoomAudio.tvLevel(m),
        t + (prev === "off" ? 0.15 : 0),
        prev === "off" ? 0.25 : 0.08,
      );
    } else if (this.tv) this.tv.g.gain.setTargetAtTime(0.0001, t, 0.05);
    this.setBars(m === "bars");
    if (prev === "off" && m !== "off") this.powerOn();
    if (prev !== "off" && m === "off") this.powerOff();
  }

  // ---------- 操作音・出来事の音 ----------

  /** ボタン：小さなプラスチックの「カチ」 */
  click(soft = false) {
    if (!this.ok()) return;
    const tvb = this.tvb!;
    const t = this.ac!.currentTime + 0.005;
    this.burst(t, 0.004, "bandpass", soft ? 1800 : 2600, 2, soft ? 0.03 : 0.05, tvb);
    this.tone(t, 700, 380, 0.02, 0.018, tvb);
  }

  /** 画面のノイズ演出：電気がはぜる「ビリッ」（はぜる音と、短いうなり） */
  zap(dur: number, strong: boolean) {
    if (!this.ok()) return;
    const ac = this.ac!;
    const tvb = this.tvb!;
    const t = ac.currentTime + 0.005;
    const n = Math.max(2, Math.round(dur * (strong ? 40 : 26)));
    for (let i = 0; i < n; i++)
      this.burst(
        t + Math.random() * dur,
        0.003 + Math.random() * 0.006,
        "highpass",
        2200 + Math.random() * 2600,
        0.8,
        (strong ? 0.03 : 0.018) * (0.4 + Math.random()),
        tvb,
      );
    const o = ac.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = 120;
    const f = ac.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = 1800;
    f.Q.value = 1.2;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(strong ? 0.03 : 0.018, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f);
    f.connect(g);
    g.connect(tvb);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  /** カセットが抜ける：ばねの「カシャ」と、すべる音 */
  eject() {
    if (!this.ok()) return;
    const tvb = this.tvb!;
    const t = this.ac!.currentTime + 0.005;
    this.burst(t, 0.008, "highpass", 2400, 1, 0.07, tvb);
    this.burst(t + 0.018, 0.03, "bandpass", 900, 1.5, 0.06, tvb);
    this.tone(t + 0.01, 210, 120, 0.06, 0.05, tvb);
    this.burst(t + 0.05, 0.16, "bandpass", 1700, 0.9, 0.012, tvb);
  }

  /** カセットが棚に戻る：木の上に置く軽い音 */
  land() {
    if (!this.ok()) return;
    const tvb = this.tvb!;
    const t = this.ac!.currentTime + 0.005;
    this.tone(t, 520, 340, 0.045, 0.03, tvb);
    this.burst(t, 0.02, "lowpass", 1500, 0.7, 0.03, tvb);
  }

  /** カセットを差す：すべり込む音のあとに、重い「カチッ」 */
  insert() {
    if (!this.ok()) return;
    const ac = this.ac!;
    const tvb = this.tvb!;
    const t = ac.currentTime + 0.005;
    const s = ac.createBufferSource();
    s.buffer = this.nb;
    const f = ac.createBiquadFilter();
    f.type = "bandpass";
    f.Q.value = 1.2;
    f.frequency.setValueAtTime(900, t);
    f.frequency.linearRampToValueAtTime(2200, t + 0.16);
    s.connect(f);
    this.env(f, t, 0.03, 0.014, 0.14, tvb);
    s.start(t);
    s.stop(t + 0.25);
    this.tone(t + 0.17, 150, 70, 0.09, 0.11, tvb);
    this.burst(t + 0.17, 0.03, "lowpass", 900, 0.8, 0.09, tvb);
    this.burst(t + 0.175, 0.006, "highpass", 3000, 1, 0.05, tvb);
  }

  /** 砂嵐 */
  fizz(dur: number) {
    if (!this.ok()) return;
    const ac = this.ac!;
    const t = ac.currentTime;
    const s = ac.createBufferSource();
    s.buffer = this.nb;
    s.loop = true;
    const f = ac.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = 3200;
    f.Q.value = 0.45;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.035, t + 0.02);
    g.gain.setValueAtTime(0.035, t + Math.max(0.03, dur - 0.06));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f);
    f.connect(g);
    g.connect(this.tvb!);
    s.start(t);
    s.stop(t + dur + 0.05);
  }

  /** クレーンの小さなモーター音（仮のゲーム画面用） */
  motor(dur: number) {
    if (!this.ok()) return;
    const ac = this.ac!;
    const t = ac.currentTime;
    const o = ac.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(95, t);
    o.frequency.linearRampToValueAtTime(110, t + dur);
    const f = ac.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 700;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.02, t + 0.04);
    g.gain.setValueAtTime(0.02, t + dur - 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f);
    f.connect(g);
    g.connect(this.tvb!);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  /** 窓の外を通る車 */
  car(dur: number) {
    if (!this.ok() || !this.bus) return;
    const ac = this.ac!;
    const t = ac.currentTime;
    const s = ac.createBufferSource();
    s.buffer = this.noise(dur + 0.5);
    const f = ac.createBiquadFilter();
    f.type = "bandpass";
    f.Q.value = 0.7;
    f.frequency.setValueAtTime(500, t);
    f.frequency.linearRampToValueAtTime(1500, t + dur / 2);
    f.frequency.linearRampToValueAtTime(500, t + dur);
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.012, t + dur / 2);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f);
    f.connect(g);
    g.connect(this.bus);
    s.start(t);
    s.stop(t + dur + 0.3);
  }

  /** 遠雷（稲光から delay 秒遅れて鳴る） */
  thunder(delay: number) {
    if (!this.ok() || !this.bus) return;
    const ac = this.ac!;
    const t = ac.currentTime + delay;
    const s = ac.createBufferSource();
    s.buffer = this.noise(6, true);
    const f = ac.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 160;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.09, t + 0.6);
    g.gain.exponentialRampToValueAtTime(0.03, t + 1.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 5.5);
    s.connect(f);
    f.connect(g);
    g.connect(this.bus);
    s.start(t);
    s.stop(t + 6);
  }
}
