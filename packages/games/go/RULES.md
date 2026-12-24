# Go

A game of surrounding for 2 players: about 15 minutes on 9×9, an hour or more on 19×19.

## Setting up

Black and White play on the crossings of the lines, called points. The board starts empty and Black
plays first. The table can change three things:

| Option | Choices |
| ------ | ------- |
| Board | 9×9 (usual), 13×13 or 19×19 |
| Black's handicap | None, or 2 to 6 or 9 black stones on the marked points. White then plays first |
| White's komi | 7½ points for going second, or ½ with a handicap. The table can set 7½, 6½, 5½ or ½ |

The half point means there are no draws.

## Your turn

Place one stone on an empty point, or pass. Stones never move.

- **Groups and liberties.** Stones of one colour joined along the lines are a group. The empty points
  next to a group along the lines are its liberties.
- **Taking.** When your stone fills the last liberty of an enemy group, the whole group comes off.
- **No suicide.** You can't place a stone that leaves its own group with no liberties, unless it takes
  something.
- **No repeats.** You can't make a move that brings the board back to any earlier position, whoever
  was to play then. This covers the simple ko and every longer cycle.

## The count

Two passes in a row stop play. Both players then mark the dead stones: groups that could not avoid
being taken if play went on. Either player may mark or unmark any group, and a change clears both
players' agreement. If a mark changes just as you agree, you are asked to look again. The score updates as you mark. When both agree, the dead stones come off and the
game ends.

**If you don't agree, choose Play on.** Play goes on from where it stopped, with the player whose turn
it is. Prove your point by taking the stones. The next two passes end the game at once, and every
stone still on the board counts as alive, so there is always a way to finish.

## Scoring

Area scoring. You score one point for each of your stones on the board and one for each empty point
that only your stones reach. Stones you took don't count. White adds komi. The higher score wins.

A game that goes on for three times as many moves as the board has points (243 on 9×9) ends there and
is counted with every stone alive.

## The bots

**The Go bot is weak.** It suits someone learning the game, not someone who already plays well.
It was measured on its Hard level against GNU Go 3.8 at that program's lowest level:

| Board | Handicap for the bot | Games | The bot won |
| ----- | -------------------- | ----- | ----------- |
| 9×9 | None | 200 | 5.5% |
| 9×9 | 2 stones | 200 | 32% |
| 9×9 | 3 stones | 200 | 41% |
| 13×13 | 5 stones | 60 | 1.7% |
| 13×13 | 9 stones | 60 | 10% |
| 19×19 | 9 stones | 24 | None |

On 13×13 and 19×19 it loses by a wide margin even with a large handicap.
On 9×9, Normal beat Easy in 76% of 400 games, and Hard beat Normal in 69%. How it does against people is not
yet known. `node scripts/go-strength.ts` measures it again.
