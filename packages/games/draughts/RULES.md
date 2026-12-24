# Draughts

A game of jumping and trapping for 2 players, also called checkers. The table picks one of two sets of rules:

| | English (usual) | International |
| --- | --- | --- |
| Board | 8 × 8 | 10 × 10 |
| Men each | 12 | 20 |
| Plays first | Black | White |
| Men take | Forwards only | Forwards and backwards |
| Kings go | One square | Any distance |
| With a choice of what to take | Take whichever you like | Take the most men you can |

## Setting up

Only the dark squares are used. They are numbered along the rows from Black's side, starting at the top
left with White nearest you: 1 to 32 on the English board, 1 to 50 on the international one. Black's men
fill the first three rows (1 to 12), or the first four on the international board (1 to 20). White's men
fill the same number of rows at the other end. The two rows between are empty.

## Your turn

Move one man one square forwards along a diagonal, to an empty square.

**Taking.** If a man of the other colour is next to yours on a diagonal, with an empty square straight
behind it, jump over it to that square. It comes off the board. Men take forwards only in the English
game, and backwards too in the international one.

**You have to take when you can.** If the same man can then take again, it has to go on, and may turn
between jumps. All of that is one move. The men it takes stay in the way until the move is over, and
none can be jumped twice.

**Which to take.** In the English game you may choose any man that can take, and any way it can go, even
if another takes more. Whichever you choose, you have to finish it. In the international game you have to
take the most men you can, and a king counts the same as a man. If two ways take equally many, choose
either.

## Kings

A man that ends its move on the far row becomes a king. It can't move again as a king until your next turn.

- **English.** A king moves one square along a diagonal, forwards or backwards, and takes both ways. A man
  that jumps onto the far row stops there, even if there is more to take.
- **International.** A king moves any distance along a clear diagonal. It can take a man further along that
  diagonal if the square behind is empty, and land on any empty square beyond, as far as the next man. If
  there is more to take, it has to land where it can take the most. A man that jumps onto the far row and
  can jump back out goes on, and is not crowned.

## Ending the game

You win when the other player has a turn and can't move, because every man is taken or none has a way to
go. The game is a draw as soon as one of these happens:

- The same position comes up a third time, with the same player to move.
- Each player has made 40 moves in a row with kings only and nothing taken. In the international game it
  is 25 each.
- International only: one player has a lone king, and the other has three men left with a king among them.
  The game is drawn after 16 more moves each. If the other has only one or two, again with a king among
  them, it is 5 more moves each. The count starts again when it changes from one of these limits to the
  other.

## Writing moves down

A move is the square a man leaves and the one it lands on: `11-15`. Taking uses a cross, with every
square it lands on: `6x13x22`.

## What isn't here

- No huffing. A move that breaks the rule about taking can't be made, so there is nothing to punish.
- No offering a draw. The game calls the draws above by itself.
- No resigning, apart from leaving the table.

## The bots

All three levels read ahead, and Hard reads furthest. Over 400 games each, with a draw counted as half a win:

| Rules | Normal against Easy | Hard against Normal |
| ----- | ------------------- | ------------------- |
| English | 96% | 98% |
| International | 96% | 91% |

How they do against people is not yet known.
