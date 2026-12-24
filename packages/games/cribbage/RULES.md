# Cribbage

Two or three players for themselves, or four in two pairs who sit across from each other (Gold is the first and third seat, Silver the second and fourth).
The first side to 121 wins at once, whatever is still to be counted.

## Play

1. **Deal.** Two players get six cards each and throw two to the crib. Three get five and throw one, and one card goes straight to the crib. Four get
   five and throw one. The first dealer is random, and the deal moves one seat to the left. Everyone throws at the same time.
2. **Cut.** The starter is drawn from the cards nobody holds, once the crib is full. A jack gives the dealer 2 (his heels).
3. **Play to 31.** From the dealer's left, players add cards to a running count that can't pass 31. Aces are 1 and court cards 10. A player who can't play
   says go, which the table does for them, and the others play on. When nobody can play, the count starts again to the left of the last card.
   A card played can't be taken back.
4. **Count.** Each hand is counted with the starter, from the dealer's left round to the dealer, then the crib for the dealer.

## Score

| In play | Points |
| ------- | ------ |
| The count reaches 15 | 2 |
| The count reaches 31 | 2 |
| The last card before the count starts again, when it is not 31 | 1 |
| Two, three or four of a rank in a row | 2, 6 or 12 |
| The last three or more cards make a run, in any order | 1 a card |

| In a hand or the crib | Points |
| --------------------- | ------ |
| Each group of cards that adds to 15 | 2 |
| Two, three or four of a rank | 2, 6 or 12 |
| Each run of three or more, the longest only | 1 a card |
| Four of a suit in the hand; five with the starter | 4; 5 |
| The jack of the starter's suit in the hand (his nobs) | 1 |

A flush in the crib needs all five cards.

## Options

| Option | Default | Other values |
| ------ | ------- | ------------ |
| Play to | 121 | 61 |
| Muggins | Off | On: players count for themselves, as below |

With **muggins** the owner of each hand says what it is worth, and scores that. If it is too many, the claim is put right and the difference goes to the next side to the
left. Otherwise every opponent answers in secret with the same number or a higher one. The highest answer that is not more than the hand is worth takes the difference between
it and the claim. Two equal answers go to the player nearer the owner's left. The Kit's own rule here is the penalty for claiming too many, and the secret answers: around a real
table the first to speak takes the points.

## Checked against a second method

`src/score.ts` counts a hand twice over: `countSteps` finds each score by name, as the table shows them, and `quickCount` adds up the numbers alone, as the bots do. On
24 December 2026 `node scripts/cribbage-hands.ts` held them against each other on all 12,994,800 hands (four cards and a starter), counted as a hand and as a crib. They agreed on
every one. `test/score.test.ts` does the same for a sample of 40,000 each time the tests run.

| Points | Hands | Cribs |
| ------ | ----- | ----- |
| 0 | 1,009,008 | 1,022,208 |
| 1 | 99,792 | 99,792 |
| 2 | 2,813,796 | 2,839,800 |
| 3 | 505,008 | 508,908 |
| 4 | 2,855,676 | 2,868,960 |
| 5 | 697,508 | 703,496 |
| 6 | 1,800,268 | 1,787,176 |
| 7 | 751,324 | 755,320 |
| 8 | 1,137,236 | 1,118,336 |
| 9 | 361,224 | 358,368 |
| 10 | 388,740 | 378,240 |
| 11 | 51,680 | 43,880 |
| 12 | 317,340 | 310,956 |
| 13 | 19,656 | 16,548 |
| 14 | 90,100 | 88,132 |
| 15 | 9,168 | 9,072 |
| 16 | 58,248 | 57,288 |
| 17 | 11,196 | 11,196 |
| 18 | 2,708 | 2,264 |
| 20 | 8,068 | 7,828 |
| 21 | 2,496 | 2,472 |
| 22 | 444 | 444 |
| 23 | 356 | 356 |
| 24 | 3,680 | 3,680 |
| 28 | 76 | 76 |
| 29 | 4 | 4 |

No hand is worth 19, 25, 26 or 27. The mean hand is 4.7692.

## What each player may see

Your own hand, what you threw to the crib, and every card played. The crib stays face down, even to its dealer, until it is counted, and one nobody counted stays face down when the
game ends. The starter is not in the game's state until the cut. Partners don't see each other's cards. An answer to a claim is secret until everyone has answered, and nobody is told that a
claim was short before then. A bot is given the same view as a player in its seat: `test/bots.test.ts` swaps everything hidden and checks that its move stays the same.
