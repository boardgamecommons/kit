# Reversi

A game of trapping and turning for 2 players, about 15 minutes.

## Setting up

The board is 8 × 8 squares, `a` to `h` from the left and `1` to `8` from the top. It starts with four
discs crossed in the middle: White on d4 and e5, Black on e4 and d5. Black plays first.

## Your turn

Place a disc of your colour on an empty square, so that at least one straight line of the other
colour lies between it and another of your discs. The line may run along a row, a column or a
diagonal, and must have no gaps.

Every disc trapped that way turns over, in all directions at once. You can't leave any out. A disc
that turns over doesn't trap others in the same move.

If no square would turn anything, you are passed over and the other player goes again. You can't
pass when you have a move.

## Ending the game

The game ends when neither player can move, even if squares are left. The player with more discs
wins. Equal discs is a draw. Empty squares count for nobody.

## The bots

All three levels read ahead and value corners. Over 400 games each, Normal beat Easy 98% of the time
and Hard beat Normal 86%. How they do against people is not yet known.
