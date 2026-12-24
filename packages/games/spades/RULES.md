# Spades

Four players in two pairs, who sit across from each other. Gold is the first and third seat, Silver the second and fourth.

## Play

- Each hand deals all 52 cards, 13 each. The deal moves one seat to the left.
- The player to the dealer's left bids first, then leads first. Each player bids once, from 1 to 13, or nil for no tricks.
- Follow the suit led if you can. The highest spade takes the trick, or the highest card of the suit led when no spade is played.
- Nobody may lead a spade until one has been played to another suit, unless spades are all they hold.
- A bid or a card can't be taken back, since your partner has seen it.

## Score

| What | Points |
| ---- | ------ |
| The pair takes as many tricks as its two bids together, or more | 10 for each trick bid |
| It takes fewer | −10 for each trick bid |
| Each trick over the bid (a bag) | 1 |
| Every tenth bag, carried from hand to hand | −100 |
| A nil bid that takes no trick | 100 |
| A nil bid that takes one or more | −100 |

A failed nil's tricks are bags. They don't count towards the partner's bid.

A pair wins at 500 points, or when the other pair sinks to −500. If both pass 500 in one hand, the higher score wins. A tie plays another hand.

## Options

| Option | Default | Other values |
| ------ | ------- | ------------ |
| Nil bids | On | Off: the lowest bid is 1 |
| Bag penalty | On | Off: bags score 1 and never cost anything |
| Play to | 500 | 200, 300 or 400, with the losing mark as far below nothing |

There is no blind nil, no passing between partners and no jokers.

## What each player may see

Your own hand, every bid, every card played and the scores. Partners see nothing of each other's hands and have no private chat. A bot is given
the same view as a player in its seat, so partner bots share only their bids and the cards they play. `test/bots.test.ts` swaps the hidden cards and checks that
the bot's move stays the same.
