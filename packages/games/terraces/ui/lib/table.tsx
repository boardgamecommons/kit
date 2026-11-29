// The game frame's React 19 shell: connects to the platform shell, keeps the Adaptive Quality tier, and puts the
// stage (PixiJS, or the Compatibility SVG renderer), the accessibility mirror and the HUD together. A game gives
// it a model (frame to Scene), a PixiJS draw function and a Compatibility component, all reading the same Scene.
import { connectToShell, useTokens, type Json, type ToGame } from '@boardgamecommons/core';
import { Menu } from '@base-ui/react/menu';
import { motion } from 'motion/react';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Mirror, type Drag } from './mirror.tsx';
import { PixiStage, type Draw } from './pixi-stage.tsx';
import { detectTier, TIERS, type Tier } from './quality.ts';
import type { Item, Scene } from './scene.ts';
import { isMuted, setMuted } from './sound.ts';

export interface GameUi<S extends Scene> {
  /** The semantic presentation model. `narrow` is true on a phone held upright; `local` is the last `select` tapped. */
  model(msg: ToGame, narrow: boolean, local: string | null): S;
  draw: Draw<S>;
  Compat(props: { scene: S; drag: Drag }): ReactNode;
  /** Name of the board for screen readers, such as "Hex board". */
  board: string;
  /** Game-specific HUD under the status line (scores, seats). */
  Hud?(props: { scene: S; msg: ToGame }): ReactNode;
  /** The thumb-zone tray under the stage: actions that are not a place on the board, such as Draw or Swap.
   * Give each action button data-move-index={legal index}, like the mirror's. */
  Tray?(props: { scene: S; msg: ToGame; propose: (m: Json) => void }): ReactNode;
  /** Called after each new frame is shown, with the one before: play sounds here. */
  onFrame?(next: ToGame, prev: ToGame | null): void;
}

const NAMES: Record<Tier, string> = { ultra: 'Ultra', standard: 'Standard', low: 'Low', compatibility: 'Compatibility' };
const seconds = () => ({ '2x': 0.12, off: 0 })[document.documentElement.dataset.motion ?? ''] ?? 0.24;

function Display({ choice, tier, onChoice }: { choice: Tier | 'auto'; tier: Tier; onChoice: (t: Tier | 'auto') => void }) {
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
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

function Table<S extends Scene>({ ui, msg, propose }: { ui: GameUi<S>; msg: ToGame; propose: (m: Json) => void }) {
  const [detected, setDetected] = useState<Tier>(detectTier);
  const [choice, setChoice] = useState<Tier | 'auto'>('auto');
  const [drag, setDrag] = useState<Drag>(null);
  const [local, setLocal] = useState<string | null>(null);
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
  const pick = (i: Item) => (i.select !== undefined ? setLocal(i.select) : i.move !== undefined && propose(i.move));
  return (
    <div className="table">
      <header className="hud">
        <motion.p key={scene.status} className="status" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: seconds() }}>
          {scene.status}
        </motion.p>
        <Display choice={choice} tier={detected} onChoice={setChoice} />
      </header>
      {ui.Hud && <ui.Hud scene={scene} msg={msg} />}
      <div className="stage-area" ref={area} data-scroll-x>
        <div className="stage" data-renderer={tier === 'compatibility' ? 'compat' : 'pixi'} data-tier={tier} style={{ '--aspect': scene.width / scene.height, '--min-width': scene.minWidth && `${scene.minWidth}px` } as CSSProperties}>
          {tier === 'compatibility' ? <ui.Compat scene={scene} drag={drag} /> : <PixiStage scene={scene} draw={ui.draw} tier={tier} drag={drag} onSlower={slower} />}
          <Mirror scene={scene} label={ui.board} onPick={pick} onDrag={setDrag} />
        </div>
      </div>
      {ui.Tray && <ui.Tray scene={scene} msg={msg} propose={propose} />}
    </div>
  );
}

/** Starts the game UI in #app. Each frame is drawn before connectToShell tells the shell it was shown. */
export function mount<S extends Scene>(ui: GameUi<S>): void {
  useTokens();
  const root = createRoot(document.getElementById('app')!);
  let propose: (m: Json) => void = () => {};
  let prev: ToGame | null = null;
  connectToShell((msg) => {
    flushSync(() => root.render(<Table ui={ui} msg={msg} propose={(m) => propose(m)} />));
    ui.onFrame?.(msg, prev);
    prev = msg;
  }).then((shell) => (propose = shell.propose));
}
