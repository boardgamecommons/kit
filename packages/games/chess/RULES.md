# Chess

A game of skill for 2 players, from 10 minutes to an hour.

## Setting up

The board is 8 × 8 squares, `a` to `h` from White's left and `1` to `8` from White's side. Each player
has a king, a queen, two rooks, two bishops, two knights and eight pawns, set out in two rows. Each
queen starts on a square of its own colour. White plays first.

## Your turn

Move one of your pieces. You can't pass, and two pieces never share a square. Moving onto one of the
other player's pieces takes it off the board.

- **King:** one square in any direction.
- **Queen:** any distance along a row, a column or a diagonal.
- **Rook:** any distance along a row or a column.
- **Bishop:** any distance along a diagonal.
- **Knight:** two squares along a row or a column, then one to the side. It jumps over whatever is
  between.
- **Pawn:** one square forward, or two from where it started. It takes only diagonally forward, by
  one square.

Only the knight jumps. The others stop at the first piece in the way.

**Castling.** Once a game, the king may move two squares towards a rook, which then lands on its other
side. Neither may have moved before, the squares between them must be empty, and the king can't be
in check, or pass over or land on an attacked square.

**Taking in passing.** When a pawn moves two squares and lands beside an enemy pawn, that pawn may take
it as if it had moved only one. It has to be the very next move.

**Promotion.** A pawn that reaches the far row becomes a queen, rook, bishop or knight at once. You may
have more than one queen.

## Check and mate

A king that is attacked is in check. You must get it out with your next move, and you may never make
a move that leaves your own king in check. If there is no way out, it is checkmate, and the player who gave
it wins.

You may also resign on your turn, and the other player wins.

## Draws

The game ends in a draw at once when:

- the player to move is not in check but has no legal move, which is stalemate
- neither side has enough left to ever give mate: a king alone or with one knight or bishop, against a
  bare king, or only bishops that all stand on one colour
- the same position has come up five times, with the same player to move and the same moves open to them
- each player has made seventy-five moves in a row with nothing taken and no pawn moved. A move that gives
  mate still wins.

You may claim a draw on your turn when the same position has come up three times, or when fifty moves each
have gone by with nothing taken and no pawn moved. You may also claim if your next move can make it so.

You may offer a draw on your turn, before you move. The other player accepts it on their turn, or turns it
down by moving. After an offer, you wait ten of your own moves to make another.

## At this table

Offers, claims and resigning all wait for your own turn. There is no chess clock. A player who picks up a piece
may still put it down and move another.

## The bots

- **Easy** looks one move ahead and sometimes misjudges it. It is for someone who has just learnt the moves.
- **Normal** looks at your reply as well, and at everything that can be taken after it.
- **Hard** looks as far ahead as it has time for.

Over 600 games each, Normal beat Easy 97% of the time and Hard beat Normal 96%, counting a draw as half.

Against Stockfish 16, a free engine that can be told to play at a set rating, with 50 ms a move and 200 games each:

| Our bot | Stockfish set to | Won | Drew | Lost |
| ------- | ---------------- | --- | ---- | ---- |
| Hard    | 1320             | 148 | 22   | 30   |
| Hard    | 1700             | 85  | 35   | 80   |
| Hard    | 2000             | 50  | 50   | 100  |
| Normal  | 1320             | 84  | 24   | 92   |

So Hard is about level with Stockfish at 1700, and Normal at 1320. Those ratings are set against other engines, given
longer to think. How our bots do against people is not yet known. A strong club player should expect to beat Hard.

The bots never resign. They accept or claim a draw only when they are not ahead.
