// Pure seat-setup and invite-availability helpers shared by Landing (shell.tsx) and Invite (table.tsx).
import type { BotDifficulty } from '@boardgamecommons/core';

export type TableSeatInfo = { seat: string; bot: boolean; nickname: string | null };

const BOT_DIFFICULTY_LABELS: Record<BotDifficulty, string> = {
  easy: 'Easy',
  normal: 'Normal',
  hard: 'Hard',
};

/** Formats a BotDifficulty value for player-facing UI labels. */
export function formatBotDifficulty(difficulty: BotDifficulty): string {
  return BOT_DIFFICULTY_LABELS[difficulty];
}

export type SeatPreviewEntry = {
  seatNumber: number;
  kind: 'host' | 'friend' | 'bot';
  label: string;
};

/** Clamps a bot count so seat s0 always remains human (0 <= bots <= max(0, players - 1)). */
export function clampBotCount(players: number, bots: number): number {
  const maxBots = Math.max(0, Math.floor(players) - 1);
  if (!Number.isFinite(bots)) return 0;
  return Math.max(0, Math.min(Math.floor(bots), maxBots));
}

/** Returns trailing bot seat indices for POST /tables (empty for all-human or solo tables). */
export function trailingBotIndices(players: number, botCount: number): number[] {
  const count = clampBotCount(players, botCount);
  return Array.from({ length: count }, (_, i) => players - count + i);
}

/** Helper sentence describing open friend seats and bot seats for the current landing setup. */
export function landingSeatSummary(players: number, botCount: number): string {
  if (players <= 1) return 'Solo table with 1 seat for you.';
  const bots = clampBotCount(players, botCount);
  const open = players - 1 - bots;
  if (bots === 0) {
    return `${open} open ${open === 1 ? 'seat' : 'seats'} will wait for invited friends. Share the link from the table.`;
  }
  if (open === 0) {
    return `${bots} ${bots === 1 ? 'bot' : 'bots'} will fill the remaining ${bots === 1 ? 'seat' : 'seats'} when the table starts.`;
  }
  return `${open} open ${open === 1 ? 'seat' : 'seats'} for friends and ${bots} ${bots === 1 ? 'bot' : 'bots'} will fill the table.`;
}

/** Builds the seat preview pill labels matching the trailing bot seat assignment. */
export function seatPreviewEntries(players: number, botCount: number, nickname: string, botDifficulty?: BotDifficulty): SeatPreviewEntry[] {
  if (players <= 0) return [];
  const hostName = nickname.trim() || 'Player';
  const botSet = new Set(trailingBotIndices(players, botCount));
  const botLabel = botDifficulty ? `Bot (${formatBotDifficulty(botDifficulty)})` : 'Bot';
  return Array.from({ length: players }, (_, i) => {
    const seatNumber = i + 1;
    if (i === 0) return { seatNumber, kind: 'host', label: `Seat 1: ${hostName} (Host)` };
    if (botSet.has(i)) return { seatNumber, kind: 'bot', label: `Seat ${seatNumber}: ${botLabel}` };
    return { seatNumber, kind: 'friend', label: `Seat ${seatNumber}: Open for friend` };
  });
}

/** Computes invite availability and status copy from GET /tables/:id seat data. */
export function inviteAvailability(seats: TableSeatInfo[] | null): {
  loading: boolean;
  openSeats: number;
  canInvite: boolean;
  message: string;
} {
  if (!seats) {
    return { loading: true, openSeats: 0, canInvite: false, message: 'Checking open seats…' };
  }
  const openSeats = seats.filter((s) => !s.bot && s.nickname === null).length;
  if (openSeats > 0) {
    return {
      loading: false,
      openSeats,
      canInvite: true,
      message: openSeats === 1 ? '1 open seat waiting for a friend.' : `${openSeats} open seats waiting for friends.`,
    };
  }
  const botSeats = seats.filter((s) => s.bot).length;
  const humanSeats = seats.length - botSeats;
  if (botSeats > 0 && humanSeats <= 1) {
    return {
      loading: false,
      openSeats: 0,
      canInvite: false,
      message: 'All other seats belong to bots. No open friend seats remain.',
    };
  }
  if (seats.length <= 1) {
    return {
      loading: false,
      openSeats: 0,
      canInvite: false,
      message: 'This is a solo table. No open friend seats remain.',
    };
  }
  return {
    loading: false,
    openSeats: 0,
    canInvite: false,
    message: 'Every seat at this table is taken. No open friend seats remain.',
  };
}
