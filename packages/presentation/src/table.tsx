// The game frame's React 19 shell: connects to the platform shell, keeps the Adaptive Quality tier, and puts the
// stage (PixiJS, or the Compatibility SVG renderer), the accessibility mirror and the HUD together. A game gives
// it a model (frame to Scene), a PixiJS draw function and a Compatibility component, all reading the same Scene.
// PixiJS and the draw function load only when a GPU tier first draws: a Compatibility device never downloads them.
import { SEAT_SHAPES, canonicalJson, connectToShell, useTokens, type Frame, type GameEvent, type GameStory, type GraphicsTier, type HandMoment, type HudInfo, type HudTool, type Json, type SeatId, type Settings, type ShellBridge, type ToGame } from '@boardgamecommons/core';
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType, type CSSProperties, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { HandsLayer, makeHandsFeed, type HandsFeed, type TouchTable } from './hands/index.ts';
import { LiveAnnouncerProvider, useLiveAnnouncer } from './live-announcer.ts';
import { feel } from './feel.ts';
import { anyRolled } from './roll.ts';
import { perform, talk } from './figures/seats.ts';
import { Hand, onlyAims, refusedNow, type Drag } from './hand.ts';
import { Labels } from './labels.tsx';
import { isDarkSurface, paintSurface, surfaceColour, type Surface } from './materials.ts';
import { Mirror, place, type Aim } from './mirror.tsx';
import { solid, TRAVEL } from './motion.ts';
import { motionOff, motionSpeed, refuse, skipMotion } from './motion-setting.ts';
import type { Draw, StageProps } from './pixi-stage.tsx';
import { pointFocus, type Point } from './point.ts';
import { Pointed } from './pointed.tsx';
import { makePointer, type Pointer } from './pointer.ts';
import { detectTier, TIERS, type Tier } from './quality.ts';
import { minWidthFine, token, type Item, type Scene } from './scene.ts';
import { buildSeatNames, formatSeat } from './seat.ts';
import { onMutePersist, setMuted } from './sound.ts';
import { newMoves } from './speak.ts';
import { useTextScale } from './text-scale.ts';
// The frame's shared styles; esbuild emits them as ui/main.css, which the game's index.html links first.
import { answered, keeping, type Decision } from './kept.ts';
import './table.css';

export { buildSeatNames, formatSeat } from './seat.ts';

export interface GameUi<S extends Scene> {
  /** The semantic presentation model. `narrow` is true on a phone held upright; `local` is the last `select` tapped. */
  model(msg: ToGame, narrow: boolean, local: string | null, extra?: unknown): S;
  /** Optional React hook for game-specific view state (e.g. brief trick-completion pause), passed to `model` as `extra`. */
  useExtra?(msg: ToGame): unknown;
  /** The PixiJS draw function, loaded on demand: `stage: () => import('./draw.ts')`. Keep anything the
   * Compatibility renderer shares with it out of draw.ts, or PixiJS comes back into the first download. */
  stage(): Promise<{ draw: Draw<S> }>;
  Compat(props: { scene: S; drag: Drag; contrast: boolean; pointer?: Pointer; textScale: number }): ReactNode;
  /** The enlarged view under a finger, for a Scene with `aim`. `painted(art)` gives one. */
  Lens?(props: { scene: S; aim: Aim; contrast: boolean; textScale?: number }): ReactNode;
  /** The renderers handle its cards as cards (`TableArt.card`): they say when one lands, one the rules refuse shakes its head, and a press
   * anywhere on the table finishes what the others are still playing. `painted(art)` says so. */
  cards?: boolean;
  /** The table under the stage, edge to edge behind the HUD and the tray, on every renderer. */
  surface?: Surface;
  /** For games where players choose at the same time: what this player is being asked, such as the round. A move waiting for Confirm normally
   * lapses when anything happens at the table. While this stays the same, and the move stays legal, a rival's move leaves it waiting. It must
   * change with every new question, even one with the same answers. */
  decision?(frame: Frame): string | number | undefined;
  /** What a player may be seen touching, so that others see their hand there. `sceneTouch` makes one. List only what everyone at the table
   * sees: whatever has no name is private and never sent. Leave it out and the table shows no hands. */
  touch?(scene: S, frame: Frame): TouchTable;
  /** Name of the board for screen readers, such as "Hex board". */
  board: string;
  /** Game-specific HUD facts above the stage (scores, seats, last trick); the status line goes to the shell banner. */
  Hud?(props: { scene: S; msg: ToGame }): ReactNode;
  /** The thumb-zone tray under the stage: actions that are not a place on the board, such as Draw or Swap.
   * Give each action button data-move-index={legal index}, like the mirror's. */
  Tray?(props: { scene: S; msg: ToGame; propose: (m: Json) => void }): ReactNode;
  /** Laid over the whole stage, on every renderer, for a game that is played with more than taps and drags: a flick that is pulled back and let
   * go, with its guide and its keyboard controls. `choose` hands the model its next `local`, as tapping a `select` does. Mark what takes the
   * finger with data-play, so that the table does not take it for a wave. */
  Over?(props: { scene: S; msg: ToGame; propose: (m: Json) => void; choose: (local: string | null) => void; contrast: boolean }): ReactNode;
  /** Called after each new frame is shown, with the one before: play sounds here. */
  onFrame?(next: ToGame, prev: ToGame | null): void;
  /** Optional plain-text formatter for a visible log event. Return null to fall back to the shell's default. */
  describeEvent?(event: GameEvent, seatNames: Record<SeatId, string>): string | null;
  /** The same event said aloud, for a screen reader, where the written one has symbols or short forms. Null says
   * nothing. Default: `describeEvent`, then the event's `summary`. */
  sayEvent?(event: GameEvent, seatNames: Record<SeatId, string>): string | null;
  /** How a finished game was won, the moves that swung it and each player's best moment. `frame` is what a spectator sees, and players are
   * written `{s0}`. Work it out from the public log and view alone. */
  story?(frame: Frame): GameStory | Promise<GameStory>;
  /** A Scene as an image to share. `painted(art)` gives one. */
  picture?(scene: S): Promise<Blob>;
}

const NAMES: Record<Tier, string> = { ultra: 'Ultra', standard: 'Standard', low: 'Low', compatibility: 'Compatibility' };
const DISPLAY_TOOLS: HudTool[] = [{ id: 'display', label: 'Display', icon: 'display' }];

const isGraphicsTier = (v: unknown): v is GraphicsTier =>
  v === 'auto' || v === 'ultra' || v === 'standard' || v === 'low' || v === 'compatibility';

function DisplayDialog({ choice, tier, onChoice, onClose }: { choice: Tier | 'auto'; tier: Tier; onChoice: (t: Tier | 'auto') => void; onClose: () => void }) {
  const firstRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    firstRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="display-backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="display-dialog" role="dialog" aria-modal="true" aria-label="Display">
        <div className="display-head">
          <span className="menu-label" id="display-graphics-label">Graphics</span>
          <button type="button" className="display-close" aria-label="Close display" onClick={onClose}>✕</button>
        </div>
        <div role="radiogroup" aria-labelledby="display-graphics-label" className="display-options">
          {(['auto', ...TIERS] as const).map((t) => {
            const checked = choice === t;
            return (
              <button
                key={t}
                ref={checked ? firstRef : undefined}
                type="button"
                role="radio"
                aria-checked={checked}
                className="menu-item"
                onClick={() => {
                  onChoice(t);
                  onClose();
                }}
              >
                <span className="menu-mark" data-checked={checked ? '' : undefined} aria-hidden="true">●</span>
                {t === 'auto' ? `Automatic (${NAMES[tier]})` : NAMES[t]}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** Says each new move aloud. The status line says whose turn it is, and never what the last player did. */
function Said({ ui, frame }: { ui: Pick<GameUi<Scene>, 'describeEvent' | 'sayEvent'>; frame: Frame }) {
  const { announce } = useLiveAnnouncer();
  const was = useRef<Frame | null>(null);
  useEffect(() => {
    announce(newMoves(was.current, frame, ui.sayEvent ?? ((event, names) => ui.describeEvent?.(event, names) ?? event.summary ?? null)));
    was.current = frame;
  }, [frame]);
  return null;
}

/** Until the browser has nothing more urgent to do. Safari has no idle callback. */
const idle = () => new Promise<void>((done) => ('requestIdleCallback' in window ? requestIdleCallback(() => done(), { timeout: 2000 }) : setTimeout(done, 300)));

/** The figures load once the board is up, so they never hold it back; a table without them still plays. */
const Figures = lazy((): Promise<{ default: ComponentType<{ scene: Scene; frame: Frame }> }> =>
  idle().then(() => import('./figures/layer.tsx')).then((m) => ({ default: m.Figures }), () => ({ default: () => null })),
);

function Unavailable({ onSlower }: { onSlower: (t: Tier) => void }) {
  useEffect(() => onSlower('compatibility'), []);
  return null;
}

/** The table itself, painted behind everything. A plain 2D canvas: Compatibility devices see the same felt. */
function TableTop({ surface }: { surface: Surface }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const ro = new ResizeObserver(([e]) => paintSurface(canvas, surface, e.contentRect.width, e.contentRect.height, Math.min(devicePixelRatio, 1.5)));
    ro.observe(canvas.parentElement!);
    return () => ro.disconnect();
  }, [surface]);
  return <canvas ref={ref} className="table-top" aria-hidden="true" />;
}

/** Whose hands to show, and how to send this player's, once the shell has said. */
interface AtTable {
  hidden: ReadonlySet<SeatId>;
  feed: HandsFeed;
  /** Tells the shell that this player has a piece in the hand. */
  holding(on: boolean): void;
  send?: (m: HandMoment) => void;
}

/** Draws a renderer again as the piece in the hand moves, and nothing else on the table. */
function Holding({ hand, children }: { hand: Hand; children: (drag: Drag) => ReactNode }) {
  return children(useSyncExternalStore(hand.listen, hand.now));
}

/** A dropped piece goes home if the rules have not answered by then, such as when the connection is lost. */
const ANSWER_MS = 4000;
const STEADY_MS = 1000;

type Stage<S extends Scene> = ComponentType<Omit<StageProps<S>, 'draw'>>;

const stuffOf = (i: Item) => i.stuff ?? (i.swing ? 'card' : 'tile');

/** PixiJS and the game's draw function as one lazy component; a failed download falls back to Compatibility. */
function lazyStage<S extends Scene>(ui: GameUi<S>): Stage<S> {
  return lazy((): Promise<{ default: Stage<S> }> =>
    Promise.all([import('./pixi-stage.tsx'), ui.stage()]).then(
      ([{ PixiStage }, { draw }]) => ({ default: (p: Omit<StageProps<S>, 'draw'>) => <PixiStage {...p} draw={draw} /> }),
      () => ({ default: Unavailable }),
    ),
  );
}

function Table<S extends Scene>({
  ui,
  Stage,
  msg: sent,
  propose,
  cancel,
  confirm,
  keep,
  hud,
  saveGraphics,
  toolClosed,
  displayOpen,
  onCloseDisplay,
  point,
  hands,
}: {
  ui: GameUi<S>;
  Stage: Stage<S>;
  msg: ToGame;
  propose: (m: Json, about?: string) => void;
  cancel: () => void;
  confirm: () => void;
  keep: (seq: number) => void;
  hud: (h: HudInfo) => void;
  saveGraphics: (g: GraphicsTier) => void;
  toolClosed: (id: string) => void;
  displayOpen: boolean;
  onCloseDisplay: () => void;
  point: Point;
  hands: AtTable | null;
}) {
  const decision = ui.decision?.(sent.frame);
  const was = useRef<Decision>(undefined);
  // Settled once for each message. A kept move shows at once, and the shell's answer has the last word.
  const kept = useMemo(() => keeping(was.current, sent, decision), [sent]);
  // A dropped piece is a move already made: it waits as the chosen one until the shell offers it back, is confirmed then, and lies there until
  // the rules answer. Confirming sooner would reach the shell before the choice does.
  const [drop, setDrop] = useState<{ move: Json; seq: number; sent: boolean } | null>(null);
  const same = (m: Json | null) => drop !== null && m !== null && canonicalJson(m) === canonicalJson(drop.move);
  const lying = drop !== null && (drop.seq === sent.frame.seq || (!drop.sent && same(kept.pending)));
  const msg = useMemo(() => (lying && kept.pending === null ? { ...kept, pending: drop.move } : kept), [kept, lying, drop?.move]);
  const hand = useMemo(() => {
    const h = new Hand();
    h.onMoment = (m, i) => feel(m, stuffOf(i));
    return h;
  }, []);
  /** Until when a shake leaves this player alone: always with a piece in the hand, and for a second after. */
  const steady = useRef(0);
  useEffect(() => {
    if (!hands) return;
    const held = () => hand.now() !== null && !hand.now()!.down;
    let was = held();
    return hand.listen(() => {
      const on = held();
      if (on === was) return;
      was = on;
      steady.current = on ? Infinity : performance.now() + STEADY_MS;
      hands.holding(on);
    });
  }, [hand, hands]);
  useLayoutEffect(() => {
    if (drop && !lying) setDrop(null);
    if (!lying) hand.clear();
  }, [sent, lying]);
  useEffect(() => {
    if (!drop || drop.sent || !same(sent.pending)) return;
    setDrop({ ...drop, sent: true, seq: sent.frame.seq });
    confirm();
  }, [drop, sent]);
  useEffect(() => {
    if (!drop) return;
    const late = setTimeout(() => setDrop(null), ANSWER_MS);
    return () => clearTimeout(late);
  }, [drop?.move]);
  useEffect(() => {
    was.current = answered(kept, decision);
    if (kept !== sent) keep(sent.frame.seq);
  }, [kept]);
  const [detected, setDetected] = useState<Tier>(detectTier);
  const [choice, setChoice] = useState<Tier | 'auto'>(() => {
    const saved = document.documentElement.dataset.graphics;
    return isGraphicsTier(saved) ? saved : 'auto';
  });
  const [drawn, setDrawn] = useState(false);
  const [aim, setAim] = useState<Aim | null>(null);
  const [local, setLocal] = useState<string | null>(null);
  // High Contrast starts from the OS; the player's choice goes on the root, where the tokens and draw() read it.
  const [contrast, setContrast] = useState(() => document.documentElement.dataset.contrast === 'more' || matchMedia('(prefers-contrast: more)').matches);
  const [themeTick, setThemeTick] = useState(0);
  useEffect(() => {
    const scheme = matchMedia('(prefers-color-scheme: dark)');
    const more = matchMedia('(prefers-contrast: more)');
    const sync = (e: Event) => {
      const detail = (e as CustomEvent<Settings>).detail;
      const c = document.documentElement.dataset.contrast;
      setContrast(c === 'more' ? true : c === 'standard' ? false : more.matches);
      if (detail && isGraphicsTier(detail.graphics)) setChoice(detail.graphics);
      else if (isGraphicsTier(document.documentElement.dataset.graphics)) setChoice(document.documentElement.dataset.graphics);
      setThemeTick((t) => t + 1);
    };
    window.addEventListener('bgc:settings', sync);
    scheme.addEventListener('change', sync);
    more.addEventListener('change', sync);
    return () => {
      window.removeEventListener('bgc:settings', sync);
      scheme.removeEventListener('change', sync);
      more.removeEventListener('change', sync);
    };
  }, []);
  const chooseGraphics = (next: Tier | 'auto') => {
    setChoice(next);
    document.documentElement.dataset.graphics = next;
    saveGraphics(next);
  };
  const closeDisplay = () => {
    onCloseDisplay();
    toolClosed('display');
  };
  // Portrait space gets the game's narrow layout: the stage then fills a phone held upright.
  const [narrow, setNarrow] = useState(innerWidth < innerHeight);
  const tableRef = useRef<HTMLDivElement>(null);
  const textScale = useTextScale(tableRef);
  const area = useRef<HTMLDivElement>(null);
  const pointer = useMemo(makePointer, []);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setNarrow(e.contentRect.width < e.contentRect.height));
    ro.observe(area.current!);
    return () => ro.disconnect();
  }, []);
  const tier = choice === 'auto' ? detected : choice;
  // Frames that run slow step Automatic down; a tier the player chose stays.
  const slower = (t: Tier) => choice === 'auto' && setDetected(t);
  const extra = ui.useExtra ? ui.useExtra(msg) : undefined;
  // Dragging and aiming re-render many times a second; the Scene stays the same one until the game or the layout changes.
  const scene = useMemo(() => ui.model(msg, narrow, local, extra), [ui, msg, narrow, local, extra, themeTick]);
  const touch = useMemo(() => (hands ? ui.touch?.(scene, msg.frame) : undefined), [ui, scene, msg.frame, hands === null]);
  const names = useMemo(() => buildSeatNames(msg.frame), [msg.frame]);
  const logSummaries = useMemo(() => {
    if (!ui.describeEvent) return undefined;
    const seatNames = buildSeatNames(msg.frame);
    const out: Record<number, (string | null)[]> = {};
    for (const entry of msg.frame.log) {
      const formatted = entry.events.map((ev) => ui.describeEvent!(ev, seatNames));
      if (formatted.some((s) => typeof s === 'string' && s.length > 0)) out[entry.seq] = formatted;
    }
    return out;
  }, [ui, msg.frame]);
  // The players' colours as they are on this table, for the shell's panels.
  const colours = scene.figures && JSON.stringify(Object.fromEntries(scene.figures.map((s) => [s.seat, s.tone ?? token(`--bgc-seat-${msg.frame.seats.indexOf(s.seat) % SEAT_SHAPES.length}`)])));
  // Status, badge, confirmLabel, and Display tool all live in the shell's single top chrome row.
  useEffect(
    () => hud({ status: scene.status, badge: scene.badge, confirmLabel: scene.confirmLabel, tools: DISPLAY_TOOLS, ...(scene.shownTo === undefined ? {} : { shownTo: scene.shownTo }), ...(colours ? { seatColours: JSON.parse(colours) } : {}), ...(logSummaries ? { logSummaries } : {}) }),
    [scene.status, scene.badge, scene.confirmLabel, scene.shownTo, colours, logSummaries, hud],
  );
  const pick = (i: Item) => {
    // A drop the shell never took must not confirm a later tap on the same move.
    setDrop(null);
    if (ui.cards && refusedNow(i)) refuse(i.id);
    if (i.select !== undefined) {
      setLocal(i.select);
      if (i.move !== undefined) propose(i.move, i.about);
      else if (msg.pending !== null) cancel();
    } else if (i.move !== undefined) {
      propose(i.move, i.about);
    }
  };
  const before = useRef<S>(undefined);
  const throwStrength = useRef(1);
  useEffect(() => {
    if (before.current && anyRolled(before.current, scene)) {
      feel('roll', 'tile', throwStrength.current);
      throwStrength.current = 1;
    } else if (!lying) throwStrength.current = 1;
    before.current = scene;
  }, [scene, lying]);
  const landed = useRef<ReturnType<typeof setTimeout>>(undefined);
  const dropOn = (item: Item, target: Item, brought?: Item) => {
    // A piece that is a choice was chosen when the drag began, so the place it lands on holds the move.
    const moving = (target.move !== undefined || target.select !== undefined) && (item.move === undefined || item.select !== undefined) ? target : item.move === undefined && item.select === undefined && brought ? brought : item;
    pick(moving);
    let far = 0;
    if (moving.move !== undefined && moving.moveIndex !== undefined && moving.select === undefined && !onlyAims(item, brought)) {
      far = hand.lay(item, target);
      if (item.kind === 'die') {
        const release = hand.now();
        throwStrength.current = 0.7 + Math.min(0.65, Math.hypot(release?.vx ?? 0, release?.vy ?? 0) / 1800);
      }
      setDrop({ move: moving.move, seq: msg.frame.seq, sent: false });
    }
    clearTimeout(landed.current);
    if ((ui.cards && item.swing) || solid(item) || item.kind === 'die') return;
    // The sound comes as it touches down, not as it is let go.
    landed.current = setTimeout(() => feel('land', stuffOf(item)), motionOff() ? 0 : (Math.min(520, TRAVEL * (0.55 + far / 700)) * 0.6) / motionSpeed());
  };
  useEffect(() => {
    const to = point.focus ? pointFocus(scene.items, point.ids) : undefined;
    if (to) tableRef.current!.querySelector<HTMLElement>(`[data-item="${CSS.escape(to.id)}"]`)?.focus();
  }, [point.focus]);
  const fineMinWidth = minWidthFine(scene);
  // The lens picks the nearest place, so a finger can use a board drawn at any size.
  const aimed = scene.aim ? '0px' : undefined;
  return (
    <LiveAnnouncerProvider>
      <Said ui={ui} frame={msg.frame} />
      <div ref={tableRef} className="table" data-surface={ui.surface && !contrast ? (isDarkSurface(ui.surface) ? 'dark' : 'light') : undefined} style={ui.surface && !contrast ? { backgroundColor: surfaceColour(ui.surface) } : undefined}>
        {ui.surface && !contrast && <TableTop surface={ui.surface} />}
        {ui.Hud && (
          <div className="hud-strip">
            <ui.Hud scene={scene} msg={msg} />
          </div>
        )}
        <div className="stage-area" ref={area} data-scroll-x onPointerDownCapture={ui.cards ? skipMotion : undefined} onKeyDownCapture={ui.cards ? (e) => (e.key === 'Enter' || e.key === ' ') && !e.repeat && skipMotion() : undefined}>
          <div className="stage" data-renderer={tier === 'compatibility' ? 'compat' : 'pixi'} data-tier={tier} style={{ '--aspect': scene.width / scene.height, '--min-width': scene.minWidth ? `${scene.minWidth}px` : aimed, '--min-width-fine': fineMinWidth !== undefined ? `${fineMinWidth}px` : undefined } as CSSProperties}>
            {tier === 'compatibility' ? (
              <Holding hand={hand}>{(drag) => <ui.Compat scene={scene} drag={drag} contrast={contrast} pointer={pointer} textScale={textScale} />}</Holding>
            ) : (
              // Until PixiJS has arrived, started and drawn, the same Scene shows as Compatibility, so the table is never blank.
              <>
                {!drawn && <Holding hand={hand}>{(drag) => <ui.Compat scene={scene} drag={drag} contrast={contrast} pointer={pointer} textScale={textScale} />}</Holding>}
                <Suspense fallback={null}>
                  <Holding hand={hand}>{(drag) => <Stage scene={scene} tier={tier} drag={drag} contrast={contrast} pointer={pointer} textScale={textScale} onSlower={slower} onDrawn={setDrawn} />}</Holding>
                </Suspense>
              </>
            )}
            {scene.figures && <Suspense fallback={null}><Figures scene={scene} frame={msg.frame} /></Suspense>}
            {scene.labels && <Labels scene={scene} labels={scene.labels} pointer={pointer} hand={hand} textScale={textScale} />}
            <Mirror scene={scene} label={ui.board} onPick={pick} onConfirm={msg.pending === null ? undefined : confirm} hand={hand} onDrop={dropOn} onAim={setAim} pointer={pointer} />
            {ui.Over && <ui.Over scene={scene} msg={msg} propose={propose} choose={setLocal} contrast={contrast} />}
            {hands && touch && (
              <HandsLayer table={touch} width={scene.width} height={scene.height} seats={msg.frame.seats} me={msg.frame.seat} hidden={hands.hidden} feed={hands.feed} send={hands.send} nameOf={(seat) => names[seat] ?? seat} contrast={contrast} held={() => performance.now() < steady.current} />
            )}
            {point.ids.length > 0 && <Pointed scene={scene} ids={point.ids} place={place} />}
            {aim && ui.Lens && <ui.Lens scene={scene} aim={aim} contrast={contrast} textScale={textScale} />}
          </div>
        </div>
        {ui.Tray && <ui.Tray scene={scene} msg={msg} propose={propose} />}
        {displayOpen && <DisplayDialog choice={choice} tier={detected} onChoice={chooseGraphics} onClose={closeDisplay} />}
      </div>
    </LiveAnnouncerProvider>
  );
}

/** Starts the game UI in #app. Each frame is drawn before connectToShell tells the shell it was shown. */
export function mount<S extends Scene>(ui: GameUi<S>): void {
  useTokens();
  const Stage = lazyStage(ui);
  const root = createRoot(document.getElementById('app')!);
  let shell: ShellBridge | null = null;
  let lastMsg: ToGame | null = null;
  let displayOpen = false;
  let point: Point = { ids: [], focus: 0 };
  let hands: AtTable | null = null;
  const feed = makeHandsFeed();
  const propose = (m: Json, about?: string) => shell?.propose(m, about);
  const cancel = () => shell?.cancel();
  const confirm = () => shell?.confirm();
  const keep = (seq: number) => shell?.keep(seq);
  const hud = (h: HudInfo) => shell?.hud(h);
  const saveGraphics = (g: GraphicsTier) => shell?.saveGraphics(g);
  const toolClosed = (id: string) => shell?.toolClosed(id);
  const render = () => {
    if (!lastMsg) return;
    flushSync(() =>
      root.render(
        <Table
          ui={ui}
          Stage={Stage}
          msg={lastMsg!}
          propose={propose}
          cancel={cancel}
          confirm={confirm}
          keep={keep}
          hud={hud}
          saveGraphics={saveGraphics}
          toolClosed={toolClosed}
          displayOpen={displayOpen}
          onCloseDisplay={() => {
            displayOpen = false;
            render();
          }}
          point={point}
          hands={hands}
        />,
      ),
    );
  };
  let prev: ToGame | null = null;
  connectToShell((msg) => {
    lastMsg = msg;
    render();
    ui.onFrame?.(msg, prev);
    prev = msg;
  }).then((s) => {
    shell = s;
    s.onStory(async (frame) => ({
      story: (await ui.story?.(frame)) ?? null,
      picture: (await ui.picture?.(ui.model({ t: 'frame', frame, pending: null }, false, null))) ?? null,
    }));
    onMutePersist((muted) => s.saveAudio({ muted }));
    if (document.documentElement.dataset.muted === 'true') setMuted(true);
    s.onPoint((ids, focus) => {
      point = { ids, focus: point.focus + (focus ? 1 : 0) };
      render();
    });
    s.onHands((m) => {
      if (m.t === 'hand') return feed.hear(m.seat, m.hand);
      if (m.t === 'talk') return talk(m.seat, m.level);
      if (m.t === 'reaction') return perform(m.seat, m.reaction);
      if (m.t !== 'hands') return; // a newer shell's message
      hands = { hidden: new Set(m.hidden), feed, holding: s.holding, send: m.share ? s.sendHand : undefined };
      render();
    });
    s.onTool((id) => {
      if (id === 'display') {
        displayOpen = !displayOpen;
        render();
      }
    });
  });
}
