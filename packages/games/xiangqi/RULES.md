# Chinese Chess

A game of skill for 2 players, from 20 minutes to an hour. It is also called Xiangqi.

## Setting up

The board has 9 files and 10 rows of points. Pieces stand on the points, where the lines cross, and move along
the lines. The gap across the middle is the **river**. The square with crossed lines at each end is that player's
**palace**.

Each player has a general, two advisors, two elephants, two horses, two chariots, two cannons and five soldiers. Red
plays first.

## Your turn

Move one of your pieces. You can't pass. Moving onto one of the other player's pieces takes it out of the game.

| Piece | Red | Black | How it moves |
| ----- | --- | ----- | ------------ |
| General | 帥 | 將 | One point along a line, inside the palace. |
| Advisor | 仕 | 士 | One point along the palace's diagonals. |
| Elephant | 相 | 象 | Exactly two points diagonally, never across the river. A piece in the middle of the step blocks it. |
| Horse | 傌 | 馬 | One point along a line, then one diagonally outward. A piece on that first point blocks it. |
| Chariot | 俥 | 車 | Any distance along a line. |
| Cannon | 炮 | 砲 | Any distance along a line. To take, it has to jump over exactly one piece, of either side. |
| Soldier | 兵 | 卒 | One point forward. Once across the river, it can also go one point sideways. Never back. |

Only the cannon jumps, and only when it takes.

## The generals may not face each other

The two generals may never stand on the same file with nothing between them. A move that would leave them like that isn't
allowed, so a general guards the whole file in front of it.

## Check and mate

A general that could be taken is in check. You must end the check with your next move, and you may never leave your own
general in check.

You win when the other player has no legal move, whether or not their general is in check. So being left without a move is a
loss here, not a draw as it is in Chess.

## The same position again

The game ends when the same position comes up a third time with the same player to move. We look at what each player did
since the first time:

- A player who gave check with **every** move loses.
- A player who chased the same piece with **every** move loses.
- If one gave check and the other chased, the one who gave check loses.
- If both did the same, or neither did either, it is a draw.

To **chase** is to make a new threat to take a piece. These don't count:

- a threat to a piece that something guards, unless a horse or a cannon threatens a chariot
- a threat to a soldier that hasn't crossed the river
- a threat made by a general or a soldier
- a threat between two pieces of the same kind that could take each other.

Rules on this differ from place to place, and those for tournaments run to many pages. This is a short form of
them. It can differ from a tournament's ruling when a player mixes checks with chases, or threatens several
pieces by turns: those are draws here.

## Other draws

The game is also a draw when:

- each player has made fifty moves in a row with nothing taken
- neither side has a piece left that can cross the river
- the players agree.

## At this table

Choose Chinese characters, or pictures with letters, when you set up the table. Everyone at the table sees the same
ones.

You can offer a draw on your turn, once in ten of your moves. Make your move as well, and the other player answers on
their turn. You can resign on your turn.

A move that would end the game by repeating says so before you confirm it.

Moves are written as the World Xiangqi Federation writes them. `C2=5` is the cannon on file 2 going across to file 5. `+` is
forward and `-` is back. Each player counts files from their own right. The letters are G for general, A for advisor, E for
elephant, H for horse, R for chariot, C for cannon and S for soldier.

## The bots

- **Easy** looks one move ahead and often misjudges it. It is for someone who has just learnt the moves.
- **Normal** looks at your reply as well, and at everything that can be taken after it.
- **Hard** looks as far ahead as it has time for.

Over 400 games each, Normal beat Easy 97% of the time and Hard beat Normal 95%.

Against Fairy-Stockfish, a free engine that can be told to play at a set rating, with 50 ms a move and 200 games each:

| Our bot | Engine set to | Won | Drawn | Lost |
| ------- | ------------- | --- | ----- | ---- |
| Hard    | 1200          | 195 | 0     | 5    |
| Hard    | 1600          | 185 | 0     | 15   |
| Hard    | 2000          | 74  | 8     | 118  |
| Normal  | 800           | 200 | 0     | 0    |
| Normal  | 1200          | 185 | 0     | 15   |
| Normal  | 1600          | 132 | 2     | 66   |

That engine sets its ratings at chess, so they are a way to compare our bots, not ratings among Chinese Chess players. How
our bots do against people is not yet known.

The bots never resign. They take a draw only when they are behind.
