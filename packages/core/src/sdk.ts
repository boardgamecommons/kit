// Shell <-> game frame protocol. The game UI runs in a cross-origin sandboxed iframe with no network;
// it only ever sees Frames (already projected for its seat) and can only propose moves.
import type { GameStory } from './story.ts';
import type { Frame, HandMoment, HandShown, Json, ReactionId, SeatId } from './types.ts';

/** Host OS family used only to tune HUD material tokens; layouts follow window width and input type (ADR 0007). */
export type Platform = 'ios' | 'macos' | 'windows' | 'android' | 'other';
/** Secondary game tool promoted into the shell's single top chrome row (e.g. Dossier, Ledger, Display). */
export type HudTool = {
  id: string;
  label: string;
  /** Concise label for inline top-row buttons; defaults to `label`. Should match the start of `label` for WCAG 2.2 SC 2.5.3 label-in-name; the shell prefixes it into the accessible name otherwise. */
  shortLabel?: string;
  icon?: 'dossier' | 'report' | 'ledger' | 'display';
  badge?: string;
  emphasis?: 'accent' | 'default';
};
/** Optional single-row status metadata a game frame sends to merge into the shell's top bar. */
export type HudInfo = {
  status?: string;
  badge?: string;
  /** Opt into header turn actions at every width. A frame-owned confirm replaces the shell's confirm. */
  actions?: 'header' | 'header-with-frame-confirm';
  /** Action-specific label for the shell confirm button (e.g. "Cast Ja", "Play 7♠"), replacing generic "Confirm move". */
  confirmLabel?: string;
  /** Game tools rendered in the shell's single top chrome row (inline on wide viewports, disclosure menu on compact). */
  tools?: HudTool[];
  /** Optional in-world display names per seat id for the shell's table drawer and move log. */
  seatNames?: Record<string, string>;
  /** Each player's colour on this table, as #rrggbb, so that the panels around it show them the same. Default: the Kit's colour for the seat. */
  seatColours?: Record<string, string>;
  /** Optional game-formatted plain-text log summaries per log entry `seq` (one entry per visible event). */
  logSummaries?: Record<number, (string | null)[]>;
  /** For a game that takes its time to show a move: the `seq` of the newest one it has shown to the end. The result waits for the last. */
  shownTo?: number;
};
/** Shell to game frame. `pending` is a chosen legal move awaiting the player's confirm. `lapsed` was chosen on an earlier frame and is still
 * legal: a game that knows the question has not changed answers `keep`, and it waits again. */
export type ToGame = { t: 'frame'; frame: Frame; pending: Json | null; lapsed?: Json };
export type GraphicsTier = 'auto' | 'ultra' | 'standard' | 'low' | 'compatibility';
/** The player's display & audio settings (PRD T-8): root text size in percent, animation speed, and optional audio/graphics preferences. */
export type Settings = {
  text: number;
  motion: '1x' | '2x' | 'off';
  contrast?: 'auto' | 'more' | 'standard';
  muted?: boolean;
  ambient?: boolean;
  volume?: number;
  turnSound?: boolean;
  notifications?: boolean;
  graphics?: GraphicsTier;
  /** False: other players don't see this one point, knock or wave. */
  shareTouch?: boolean;
  /** False: another player's shake doesn't reach this table. */
  shakes?: boolean;
  /** How strongly pieces vibrate in the hand, on the phones that can. Light when left out. */
  vibration?: 'off' | 'light' | 'strong';
};
export type AudioSettings = Pick<Settings, 'muted' | 'ambient' | 'volume'>;
/** How long a hand stays up for a high five. */
export const RAISE_MS = 6_000;
/** Other players' hands. `hands` comes first, and again on each change: whose are hidden here, and whether this player's may be sent. Until it
 * has come, the table shows no hands and sends none. */
export type ToHands = { t: 'hands'; hidden: SeatId[]; share: boolean } | { t: 'hand'; seat: SeatId; hand: HandShown }
  /** How loud a player's own voice is right now, 0 to 1, while a note plays here. 0 ends it. For
   * the player's own seat it says only that they are recording, always as the same number. */
  | { t: 'talk'; seat: SeatId; level: number }
  /** A quick reaction from someone this player hasn't muted. The shell writes it out and says it, so a game shows it at that seat or not at all. */
  | { t: 'reaction'; seat: SeatId; reaction: ReactionId };
/** Everything the shell sends on the port. connectToShell applies `settings`, `platform` and `panel-open` itself; the game UI sees only ToGame. */
export type ToFrame =
  | ToGame
  | ToHands
  | { t: 'settings'; settings: Settings }
  | { t: 'platform'; platform: Platform }
  | { t: 'panel-open'; open: boolean }
  | { t: 'tool'; id: string }
  /** What a lesson is talking about, by the ids the game gives the things on its table. An empty list points at nothing. `focus` also
   * moves the keyboard to the first of them. */
  | { t: 'point'; ids: string[]; focus?: boolean }
  /** A finished game, asked for its story. `frame` comes from storyFrame, and goes to a fresh copy of the game that is sent nothing else. */
  | { t: 'story'; frame: Frame };
/** Game frame to shell. The shell checks `move` against the frame's legal moves; anything else goes to the
 * server, whose refusal carries the rules' own plain-text reason (T-4). */
/** `shown` acknowledges that the UI has drawn frame `seq`, so the shell offers the turn only on a board the player sees. */
export type ToShell =
  /** `about` says what the thing tried is, in a sentence. The shell shows it beside the rules' reason when they refuse the move. */
  | { t: 'propose'; move: Json; about?: string }
  | { t: 'cancel' }
  | { t: 'keep'; seq: number }
  | { t: 'confirm' }
  | { t: 'undo' }
  | { t: 'hud'; hud: HudInfo }
  | { t: 'tool-closed'; id: string }
  | { t: 'contrast'; contrast: 'more' | 'standard' }
  | { t: 'audio'; audio: AudioSettings }
  | { t: 'graphics'; graphics: GraphicsTier }
  /** `catchUp` says this game sends `catch-up`. The shell shows bots' moves one at a time only to a game that does. */
  | { t: 'ready'; v?: number; catchUp?: true }
  /** The player touched the table or pressed a key: show any moves still waiting their turn now. */
  | { t: 'catch-up' }
  /** The answer to `story`. Null when the game has none to tell. */
  | ({ t: 'story' } & StoryAnswer)
  /** What this player's finger does on the bare table. */
  | { t: 'hand'; hand: HandMoment }
  /** This game shows hands, shakes, high fives and nudges. The shell offers those last three, and passes them on, only to a game that says so:
   * one built with an older Kit would take each for a wave. */
  | { t: 'gestures' }
  /** This player has a piece in the hand, or has let go of it: a phone that moves meanwhile isn't being shaken. */
  | { t: 'holding'; on: boolean }
  | { t: 'shown'; seq: number }
  | { t: 'size'; height: number; viewport?: number };

/** Host protocol v1 (ticket 59): the shell's `bgc-init` names the versions it speaks and the game answers `ready { v }`.
 * Every message type added since the first six is optional, and each side ignores a type it doesn't know. A breaking
 * change adds a version number. A game that sends `ready` with no `v` speaks v1. */
export const INIT = 'bgc-init';
export const HOST_PROTOCOL_VERSIONS: readonly number[] = [1];
export type Init = { t: typeof INIT; versions?: number[] };

/** The newest version both sides speak, or null. A side that names no versions speaks v1. */
export function agreeProtocol(ours: readonly number[], theirs: readonly number[] | undefined): number | null {
  const common = ours.filter((v) => (theirs ?? [1]).includes(v));
  return common.length ? Math.max(...common) : null;
}

/** `picture` is the final board as an image, drawn from the frame that was sent and never copied off the player's screen. */
export type StoryAnswer = { story: GameStory | null; picture: Blob | null };

export type ShellBridge = {
  propose(move: Json, about?: string): void;
  cancel(): void;
  /** Keeps the lapsed move offered with frame `seq`. The shell ignores it once the player has done anything else. */
  keep(seq: number): void;
  confirm(): void;
  undo(): void;
  hud(hud: HudInfo): void;
  toolClosed(id: string): void;
  onTool(handler: (id: string) => void): () => void;
  /** Calls `handler` with what a lesson points at, now and on each change. `focus` asks for the keyboard to go to the first. */
  onPoint(handler: (ids: string[], focus: boolean) => void): () => void;
  /** Answers the shell when it asks for the story of a finished game. */
  onStory(handler: (frame: Frame) => Promise<StoryAnswer>): void;
  /** Calls `handler` with whose hands to show, and with each thing another player's hand does. */
  onHands(handler: (msg: ToHands) => void): void;
  sendHand(hand: HandMoment): void;
  holding(on: boolean): void;
  setContrast(contrast: 'more' | 'standard'): void;
  saveAudio(audio: AudioSettings): void;
  saveGraphics(graphics: GraphicsTier): void;
};

/** Call from the game UI bundle. Resolves once the shell hands over its MessagePort. */
export function connectToShell(onFrame: (msg: ToGame) => void): Promise<ShellBridge> {
  return new Promise((resolve) => {
    addEventListener('message', function init(e: MessageEvent) {
      if (e.source !== parent || e.data?.t !== INIT || !e.ports[0]) return;
      removeEventListener('message', init);
      const port = e.ports[0];
      const send = (msg: ToShell) => port.postMessage(msg);
      const toolListeners = new Set<(id: string) => void>();
      const pointListeners = new Set<(ids: string[], focus: boolean) => void>();
      let pointed: string[] = [];
      let hands: (msg: ToHands) => void = () => {};
      let tell: (frame: Frame) => Promise<StoryAnswer> = async () => ({ story: null, picture: null });
      // A full-height body keeps its box when its content spills past it, so overflow counts too, measured after each frame and settings change.
      const body = document.body;
      const report = () => send({ t: 'size', viewport: innerHeight, height: Math.max(document.documentElement.scrollHeight, Math.ceil(body.getBoundingClientRect().bottom + parseFloat(getComputedStyle(body).marginBottom))) });
      port.onmessage = (m) => {
        const msg = m.data as ToFrame;
        if (msg?.t === 'settings') {
          applySettings(msg.settings);
          window.dispatchEvent(new CustomEvent('bgc:settings', { detail: msg.settings }));
        } else if (msg?.t === 'platform') document.documentElement.dataset.platform = msg.platform;
        else if (msg?.t === 'panel-open') document.documentElement.dataset.shellPanelOpen = msg.open ? 'true' : 'false';
        else if (msg?.t === 'tool') {
          for (const listener of toolListeners) listener(msg.id);
        } else if (msg?.t === 'point') {
          pointed = msg.ids;
          for (const listener of pointListeners) listener(pointed, msg.focus === true);
        } else if (msg?.t === 'hands' || msg?.t === 'hand' || msg?.t === 'talk' || msg?.t === 'reaction') {
          return hands(msg); // nothing changes size, so nothing is measured
        } else if (msg?.t === 'story') {
          tell(msg.frame).then(
            (answer) => send({ t: 'story', ...answer }),
            (e) => (console.error('The game could not tell its story.', e), send({ t: 'story', story: null, picture: null })),
          );
          return;
        } else if (msg?.t === 'frame') {
          onFrame(msg); // a game UI draws synchronously here
          send({ t: 'shown', seq: msg.frame.seq });
        } // a newer shell's message type this game doesn't know is ignored
        requestAnimationFrame(report);
      };
      // With no version in common, the game names its own newest, and the shell says the game needs an update.
      send({ t: 'ready', v: agreeProtocol(HOST_PROTOCOL_VERSIONS, (e.data as Init).versions) ?? Math.max(...HOST_PROTOCOL_VERSIONS), catchUp: true });
      // Sent on the way down, so the newest table is under the pointer before the click lands on it.
      for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => send({ t: 'catch-up' }), { capture: true, passive: true });
      // A game laid out for its viewport reports its frame height and keeps the full-viewport table (ADR 0005 (b)5); one whose content is taller gets the flow layout, sized to the content.
      new ResizeObserver(report).observe(document.body);
      resolve({
        propose: (move, about) => send({ t: 'propose', move, ...(about ? { about } : {}) }),
        cancel: () => send({ t: 'cancel' }),
        keep: (seq) => send({ t: 'keep', seq }),
        confirm: () => send({ t: 'confirm' }),
        undo: () => send({ t: 'undo' }),
        hud: (hud) => send({ t: 'hud', hud }),
        toolClosed: (id) => send({ t: 'tool-closed', id }),
        onTool: (handler) => {
          toolListeners.add(handler);
          return () => toolListeners.delete(handler);
        },
        onPoint: (handler) => {
          pointListeners.add(handler);
          handler(pointed, false);
          return () => pointListeners.delete(handler);
        },
        onStory: (handler) => void (tell = handler),
        onHands: (handler) => {
          hands = handler;
          send({ t: 'gestures' });
        },
        sendHand: (hand) => send({ t: 'hand', hand }),
        holding: (on) => send({ t: 'holding', on }),
        setContrast: (contrast) => send({ t: 'contrast', contrast }),
        saveAudio: (audio) => send({ t: 'audio', audio }),
        saveGraphics: (graphics) => send({ t: 'graphics', graphics }),
      });
    });
  });
}

/** Applies settings to a document: root font size, data-motion, and optional contrast, muted, graphics and vibration overrides. */
export function applySettings({ text, motion, contrast, muted, graphics, vibration }: Settings, doc: Document = document): void {
  doc.documentElement.style.fontSize = `${Number(text)}%`;
  doc.documentElement.dataset.motion = motion;
  if (contrast === 'more' || contrast === 'standard') doc.documentElement.dataset.contrast = contrast;
  else if (contrast === 'auto') delete doc.documentElement.dataset.contrast;
  if (typeof muted === 'boolean') doc.documentElement.dataset.muted = muted ? 'true' : 'false';
  if (graphics) doc.documentElement.dataset.graphics = graphics;
  if (vibration) doc.documentElement.dataset.vibration = vibration;
}

/** Index of `move` in the frame's legal moves, or -1. */
export function legalIndex(frame: Frame, move: Json): number {
  const key = JSON.stringify(move);
  return frame.legalMoves.findIndex((m) => JSON.stringify(m) === key);
}
