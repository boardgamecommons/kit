# Backgammon

A race with dice for 2 players, about 15 minutes a game. Bring all 15 of your checkers home and take
them off the board before the other player does.

## Setting up

The board has 24 points. Each player counts them from their own side: 1 to 6 are your home, and the
other player's home is your 19 to 24. You start with two checkers on your 24, five on your 13, three on
your 8 and five on your 6. White and Red move in opposite directions.

Each player rolls one die. The higher roll goes first and plays both numbers.

## Your turn

Two dice are rolled for you as your turn starts. Move one checker by each number, or one checker by
both, always towards your home. If both dice show the same number, you play it four times.

A checker can land on any point the other player doesn't hold. Two or more checkers hold a point.

Landing on a single checker hits it: it goes to the bar in the middle. A checker on the bar has to come
in before its owner moves anything else. A 1 brings it in on their 24, a 2 on their 23, and so on.

You must play as many of your numbers as you can. If you can play either number but not both, you must
play the larger. If you can't move at all, your turn passes.

Move all your checkers first, then confirm the turn once. Until then you can put any of them back. Very
rarely a double can be played in more than 1,200 ways. You then play it two checkers at a time, and
confirm twice.

## Taking off

Once all 15 of your checkers are in your home, you can take them off. A 4 takes a checker off your 4
point. If your 4 and every point above it are empty, a 4 takes one off your highest point instead. If
one of your checkers is hit, it has to come all the way round before you take off another.

## Winning

The first player to take off all 15 wins the game. It is a gammon, worth double, if the other player
has taken off none. It is a backgammon, worth three times, if they also have a checker on the bar or in
your home.

## Options

**Match**: play one game, or games until somebody has 3, 5 or 7 points.

**Doubling cube**: before you roll, you can offer to double what the game is worth. The other player
takes it, or drops and loses the game at what it was worth before. Whoever takes the double has the
cube, and only they can double next. The cube goes up to 64.

In a match, the first game after somebody comes within one point of winning is played without the cube.
You also can't double when winning the game would already win you the match.

## The bots

All three levels weigh up every way to play the roll, and Easy and Normal make mistakes. Over 400 games
each, Normal beat Easy 93% of the time and Hard beat Normal 71%. Hard won 40% of 600 games against GNU
Backgammon looking no further than the roll in hand. How they do against people is not yet known.
