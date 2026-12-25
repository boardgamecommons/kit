# Shogi

A game of skill for 2 players, from 20 minutes to an hour. It is also called Japanese chess.

## Setting up

The board is 9 × 9 squares. Files are numbered `9` to `1` from the first player's left, and ranks are lettered
`a` to `i` from the far side, so `7g` is on the seventh file, in the first player's row of pawns. Each player has a king,
a rook, a bishop, two golds, two silvers, two knights, two lances and nine pawns.

Both players' pieces look the same. A piece belongs to whoever it points away from.

## Your turn

Do one of two things: move a piece on the board, or drop one from your hand. You can't pass.

Moving onto one of the other player's pieces takes it. It goes to your hand, and is yours from then on.

| Piece | How it moves |
| ----- | ------------ |
| King | One square in any direction. |
| Rook | Any distance along a rank or a file. |
| Bishop | Any distance along a diagonal. |
| Gold | One square straight in any direction, or diagonally forward. |
| Silver | One square diagonally in any direction, or straight forward. |
| Knight | Two squares forward, then one to the side. It jumps over whatever is between. |
| Lance | Any distance straight forward. |
| Pawn | One square straight forward. It takes the same way. |

Only the knight jumps. The others stop at the first piece in the way.

## Promoting

The three ranks furthest from you are where your pieces promote. When a piece moves into them, inside them or out of
them, you may promote it, and it turns over.

- A **rook** becomes a **dragon**, which can also step one square diagonally.
- A **bishop** becomes a **horse**, which can also step one square straight.
- A **silver**, **knight**, **lance** or **pawn** moves like a gold instead.
- Golds and kings don't promote.

You must promote a piece that could never move again: a pawn or a lance on the last rank, or a knight on the last two.
A promoted piece stays promoted until it is taken. It goes to the hand as it was at first.

## Dropping

Put any piece from your hand on any empty square, not promoted. It can promote on a later move, even if you dropped it
in the far three ranks. There are three limits:

- You can't drop a piece where it could never move: a pawn or a lance on the last rank, or a knight on the last two.
- You can't drop a pawn on a file where you already have one. Promoted pawns don't count.
- You can't drop a pawn to give checkmate. You may drop one to give check, and any other piece may give mate.

## Check and mate

A king that is attacked is in check. You must end the check with your next move, and you may never leave your own king
in check. If there is no way out, it is checkmate, and the player who gave it wins.

A player who has no legal move at all loses too, which almost never happens. You may also resign on your turn.

## The same position again

The game ends when the same position comes up a fourth time, with the same pieces in hand and the same player to
move. It is a draw, unless one player gave check with every move since it first came up. That player loses.

## Winning by entering

A king that gets into the far three ranks is hard to catch, since most pieces attack forward. So you may
win on your turn by entering, if all of these are true:

- your king is in the far three ranks, and not in check
- ten or more of your other pieces are there too
- you have enough points: 28 if you play first, 27 if you play second.

A rook or a bishop is 5 points, promoted or not, and every other piece except the king is 1. Count your pieces in the far
three ranks and the ones in your hand.

## A very long game

After 500 moves, counting both players', the game is a draw. If the player to move is in check then, it goes on until a
move ends without one.

## At this table

Choose Japanese characters, or letters and arrows that show how each piece moves, when you set up the table. Everyone at
the table sees the same ones.

**Enter** appears when your king reaches the far three ranks. If you don't have enough yet, you are told what is
missing, and you play on. There are no draw offers and no handicap games.

## The bots

- **Easy** looks one move ahead and often misjudges it. It is for someone who has just learnt the moves.
- **Normal** looks at your reply as well, and at everything that can be taken after it.
- **Hard** looks as far ahead as it has time for, and looks further still for a mate by one check after another.

Over 400 games each, Normal beat Easy 98% of the time and Hard beat Normal 87%.

Against Fairy-Stockfish, a free engine that can be told to play at a set rating, with 50 ms a move and 200 games each:

| Our bot | Engine set to | Won | Lost |
| ------- | ------------- | --- | ---- |
| Hard    | 1200          | 195 | 5    |
| Hard    | 1600          | 166 | 34   |
| Hard    | 2000          | 35  | 165  |
| Normal  | 800           | 200 | 0    |

That engine sets its ratings at chess, so they are a way to compare our bots, not ratings among Shogi players. How our
bots do against people is not yet known.

The bots never resign. They win by entering when they can.
