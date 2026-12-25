# Oh Hell

Three to seven players, each for themselves. Say how many tricks you will take, then take exactly that many.

## Play

- Every hand deals the same number of cards to each player, and the number changes from hand to hand. One more card is turned up, and its suit is
  trumps for that hand. The turned card stays out of play, and so do the cards left over.
- The deal moves one seat to the left. The player to the dealer's left bids first, then leads first.
- Each player bids once, from 0 to the number of cards in the hand.
- The dealer bids last and may not make the bids add up to the number of tricks, so somebody must miss.
- Follow the suit led if you can. If you can't, play any card, a trump included.
- The highest trump takes the trick, or the highest card of the suit led when no trump is played. Aces are high.
- Whoever takes a trick leads the next. Trumps may be led at any time.
- A bid or a card can't be taken back, since everyone has seen it.

## Hands

With hands that go down, then up, the first hand is the biggest, each hand after it has one card fewer until a hand of one card, and then
they grow again to the biggest. Shrinking stops at the hand of one card. Growing starts there and stops at the biggest.

The biggest hand is never so big that no card is left to turn up: six or seven players stop below 10 cards, at 8 and 7.

## Score

| Your hand | Points |
| --------- | ------ |
| You take exactly what you bid | 10, plus your bid |
| You take more or fewer | Nothing, unless the table chose otherwise below |

The most points after the last hand wins. Players level at the top share the win.

## Options

| Option | Default | Other values |
| ------ | ------- | ------------ |
| Hands | Down, then up | Shrinking, or growing |
| Biggest hand | 7 cards | 5 cards, or up to 10 |
| A missed bid | Scores nothing | 1 point per trick taken, or lose 1 point for each trick over or under |
| Dealer can't even the bids | On | Off: the dealer may bid any number |

## What each player may see

Your own hand, the turned-up card, every bid, every card played and the scores. You see how many cards the others hold, not which. During the
game nobody sees the cards that were not dealt. A bot is given the same view as a player in its seat.
