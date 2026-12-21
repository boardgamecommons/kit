// The game frame's React 19 shell: connects to the platform shell, keeps the Adaptive Quality tier, and puts the
// stage (PixiJS, or the Compatibility SVG renderer), the accessibility mirror and the HUD together. A game gives
// it a model (frame to Scene), a PixiJS draw function and a Compatibility component, all reading the same Scene.
// PixiJS and the draw function load only when a GPU tier first draws: a Compatibility device never downloads them.
import { connectToShell, useTokens, type GameEvent, type HudInfo, type Json, type SeatId, type ToGame } from '@boardgamecommons/core';
import { Menu } from '@base-ui/react/menu';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ComponentType, type CSSProperties, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { LiveAnnouncerProvider } from './live-announcer.ts';
import { Mirror, type Drag } from './mirror.tsx';
import type { Draw, StageProps } from './pixi-stage.tsx';
import { detectTier, TIERS, type Tier } from './quality.ts';
import { minWidthFine, type Item, type Scene } from './scene.ts';
import { buildSeatNames, formatSeat } from './seat.ts';
import { isMuted, setMuted } from './sound.ts';
// The frame's shared styles; esbuild emits them as ui/main.css, which the game's index.html links first.
import './table.css';

export { buildSeatNames, formatSeat } from './seat.ts';

export interface GameUi<S extends Scene> {
  /** The semantic presentation model. `narrow` is true on a phone held upright; `local` is the last `select` tapped. */
  model(msg: ToGame, narrow: boolean, local: string | null): S;
  /** The PixiJS draw function, loaded on demand: `stage: () => import('./draw.ts')`. Keep anything the
   * Compatibility renderer shares with it out of draw.ts, or PixiJS comes back into the first download. */
  stage(): Promise<{ draw: Draw<S> }>;
  Compat(props: { scene: S; drag: Drag; contrast: boolean }): ReactNode;
  /** Name of the board for screen readers, such as "Hex board". */
  board: string;
  /** Game-specific HUD facts beside the Display menu (scores, seats); the status line goes to the shell banner. */
  Hud?(props: { scene: S; msg: ToGame }): ReactNode;
  /** The thumb-zone tray under the stage: actions that are not a place on the board, such as Draw or Swap.
   * Give each action button data-move-index={legal index}, like the mirror's. */
  Tray?(props: { scene: S; msg: ToGame; propose: (m: Json) => void }): ReactNode;
  /** Called after each new frame is shown, with the one before: play sounds here. */
  onFrame?(next: ToGame, prev: ToGame | null): void;
  /** Optional plain-text formatter for a visible log event. Return null to fall back to the shell's default. */
  describeEvent?(event: GameEvent, seatNames: Record<SeatId, string>): string | null;
}

const NAMES: Record<Tier, string> = { ultra: 'Ultra', standard: 'Standard', low: 'Low', compatibility: 'Compatibility' };

function Display({ choice, tier, onChoice, contrast, onContrast }: { choice: Tier | 'auto'; tier: Tier; onChoice: (t: Tier | 'auto') => void; contrast: boolean; onContrast: (on: boolean) => void }) {
  const [muted, mute] = useState(isMuted());
  return (
    <Menu.Root>
      <Menu.Trigger className="hud-button">Display</Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner sideOffset={6} align="end">
          <Menu.Popup className="menu">
            <Menu.Group>
              <Menu.GroupLabel className="menu-label">Graphics</Menu.GroupLabel>
              <Menu.RadioGroup value={choice} onValueChange={(v) => onChoice(v as Tier | 'auto')}>
                {(['auto', ...TIERS] as const).map((t) => (
                  <Menu.RadioItem key={t} value={t} className="menu-item" closeOnClick>
                    <Menu.RadioItemIndicator className="menu-mark" keepMounted>●</Menu.RadioItemIndicator>
                    {t === 'auto' ? `Automatic (${NAMES[tier]})` : NAMES[t]}
                  </Menu.RadioItem>
                ))}
              </Menu.RadioGroup>
            </Menu.Group>
            <Menu.CheckboxItem
              className="menu-item"
              checked={!muted}
              onCheckedChange={(on) => {
                setMuted(!on);
                mute(!on);
              }}
            >
              <Menu.CheckboxItemIndicator className="menu-mark" keepMounted>●</Menu.CheckboxItemIndicator>
              Sound
            </Menu.CheckboxItem>
            <Menu.CheckboxItem className="menu-item" checked={contrast} onCheckedChange={onContrast}>
              <Menu.CheckboxItemIndicator className="menu-mark" keepMounted>●</Menu.CheckboxItemIndicator>
              High contrast
            </Menu.CheckboxItem>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

function Unavailable({ onSlower }: { onSlower: (t: Tier) => void }) {
  useEffect(() => onSlower('compatibility'), []);
  return null;
}

type Stage<S extends Scene> = ComponentType<Omit<StageProps<S>, 'draw'>>;

/** PixiJS and the game's draw function as one lazy component; a failed download falls back to Compatibility. */
function lazyStage<S extends Scene>(ui: GameUi<S>): Stage<S> {
  return lazy((): Promise<{ default: Stage<S> }> =>
    Promise.all([import('./pixi-stage.tsx'), ui.stage()]).then(
      ([{ PixiStage }, { draw }]) => ({ default: (p: Omit<StageProps<S>, 'draw'>) => <PixiStage {...p} draw={draw} /> }),
      () => ({ default: Unavailable }),
    ),
  );
}

function Table<S extends Scene>({ ui, Stage, msg, propose, hud, setShellContrast }: { ui: GameUi<S>; Stage: Stage<S>; msg: ToGame; propose: (m: Json) => void; hud: (h: HudInfo) => void; setShellContrast: (c: 'more' | 'standard') => void }) {
  const [detected, setDetected] = useState<Tier>(detectTier);
  const [choice, setChoice] = useState<Tier | 'auto'>('auto');
  const [drag, setDrag] = useState<Drag>(null);
  const [local, setLocal] = useState<string | null>(null);
  // High Contrast starts from the OS; the player's choice goes on the root, where the tokens and draw() read it.
  const [contrast, setContrast] = useState(() => document.documentElement.dataset.contrast === 'more' || matchMedia('(prefers-contrast: more)').matches);
  const [, setThemeTick] = useState(0);
  useEffect(() => {
    const scheme = matchMedia('(prefers-color-scheme: dark)');
    const more = matchMedia('(prefers-contrast: more)');
    const sync = () => {
      const c = document.documentElement.dataset.contrast;
      setContrast(c === 'more' ? true : c === 'standard' ? false : more.matches);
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
  const toggleContrast = (on: boolean) => {
    const next = on ? 'more' : 'standard';
    document.documentElement.dataset.contrast = next;
    setShellContrast(next);
    setContrast(on);
  };
  // Portrait space gets the game's narrow layout: the stage then fills a phone held upright.
  const [narrow, setNarrow] = useState(innerWidth < innerHeight);
  const area = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setNarrow(e.contentRect.width < e.contentRect.height));
    ro.observe(area.current!);
    return () => ro.disconnect();
  }, []);
  const tier = choice === 'auto' ? detected : choice;
  // Frames that run slow step Automatic down; a tier the player chose stays.
  const slower = (t: Tier) => choice === 'auto' && setDetected(t);
  const scene = ui.model(msg, narrow, local);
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
  // The status line lives in the shell's one chrome row (its banner is the live region), not in a second row here.
  useEffect(() => hud({ status: scene.status, ...(logSummaries ? { logSummaries } : {}) }), [scene.status, logSummaries, hud]);
  const pick = (i: Item) => (i.select !== undefined ? setLocal(i.select) : i.move !== undefined && propose(i.move));
  const fineMinWidth = minWidthFine(scene);
  return (
    <LiveAnnouncerProvider>
      <div className="table">
        <header className="hud">
          {ui.Hud && <ui.Hud scene={scene} msg={msg} />}
          <Display choice={choice} tier={detected} onChoice={setChoice} contrast={contrast} onContrast={toggleContrast} />
        </header>
        <div className="stage-area" ref={area} data-scroll-x>
          <div className="stage" data-renderer={tier === 'compatibility' ? 'compat' : 'pixi'} data-tier={tier} style={{ '--aspect': scene.width / scene.height, '--min-width': scene.minWidth && `${scene.minWidth}px`, '--min-width-fine': fineMinWidth !== undefined ? `${fineMinWidth}px` : undefined } as CSSProperties}>
            {tier === 'compatibility' ? (
              <ui.Compat scene={scene} drag={drag} contrast={contrast} />
            ) : (
              // Until PixiJS arrives the same Scene shows as Compatibility, so the table is never blank.
              <Suspense fallback={<ui.Compat scene={scene} drag={drag} contrast={contrast} />}>
                <Stage scene={scene} tier={tier} drag={drag} contrast={contrast} onSlower={slower} />
              </Suspense>
            )}
            <Mirror scene={scene} label={ui.board} onPick={pick} onDrag={setDrag} />
          </div>
        </div>
        {ui.Tray && <ui.Tray scene={scene} msg={msg} propose={propose} />}
      </div>
    </LiveAnnouncerProvider>
  );
}

/** Starts the game UI in #app. Each frame is drawn before connectToShell tells the shell it was shown. */
export function mount<S extends Scene>(ui: GameUi<S>): void {
  useTokens();
  const Stage = lazyStage(ui);
  const root = createRoot(document.getElementById('app')!);
  let shell: { propose(m: Json): void; hud(h: HudInfo): void; setContrast(c: 'more' | 'standard'): void } | null = null;
  const propose = (m: Json) => shell?.propose(m);
  const hud = (h: HudInfo) => shell?.hud(h);
  const setShellContrast = (c: 'more' | 'standard') => shell?.setContrast(c);
  let prev: ToGame | null = null;
  connectToShell((msg) => {
    flushSync(() => root.render(<Table ui={ui} Stage={Stage} msg={msg} propose={propose} hud={hud} setShellContrast={setShellContrast} />));
    ui.onFrame?.(msg, prev);
    prev = msg;
  }).then((s) => (shell = s));
}
