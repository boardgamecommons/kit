# Bridge

Contract bridge for four, in two pairs. Partners sit across from each other. Each hand has two halves: an auction, where the pairs bid for how many
tricks they will take, and thirteen tricks, where the pair that won the auction tries to take them.

## The auction

- Everyone is dealt 13 cards. The dealer calls first and the turn goes round clockwise. North deals the first hand, then the deal moves one place.
- A call is a bid, a pass, a double or a redouble. A bid is a number from 1 to 7 and a suit or no trumps. It promises six tricks and that many more.
- Each bid must beat the last. From low to high: clubs, diamonds, hearts, spades, no trumps. More tricks beat fewer.
- Double a bid by the other pair to raise what it is worth, made or not. The pair that was doubled may redouble. A new bid wipes both out.
- Three passes after a bid end the auction, and that bid is the contract. If all four pass first, nobody scores.

## The play

- Whoever of the winning pair first named the suit is declarer. The player to declarer's left leads the first card.
- Once that card is on the table, declarer's partner lays their hand face up. It is dummy, and declarer plays its cards. Dummy's owner plays nothing.
- Follow the suit led if you can. If you can't, play any card.
- The highest trump takes the trick, or the highest card of the suit led when no trump is played. Aces are high. The winner leads next.
- No call and no card can be taken back, since everyone has seen it.

## After the hand

All four hands are laid open as they were dealt. Anybody may step through the tricks. The next hand is dealt when all four players have gone on.

## Score at duplicate

This is the default. The hands stand alone and the scores add up. The pair with more points after the last hand wins, and a level score is shared.

| What | Points |
| ---- | ------ |
| Each trick bid and made | 20 in clubs or diamonds, 30 in hearts or spades, 30 in no trumps and 10 more for the first |
| Contract worth under 100 | 50 |
| Contract worth 100 or more, a game | 300, or 500 vulnerable |
| Six bid and made, a small slam | 500 more, or 750 vulnerable |
| Seven bid and made, a grand slam | 1,000 more, or 1,500 vulnerable |
| Each trick over the contract | As if it had been bid. Doubled: 100, or 200 vulnerable. Redoubled: twice that |
| Doubled contract made | 50, and 100 redoubled |
| Each trick short, to the other pair | 50, or 100 vulnerable |
| Tricks short when doubled, to the other pair | 100, then 200, 200, and 300 for each after that. Vulnerable: 200, then 300 for each |
| Redoubled | Twice the doubled points for tricks bid, tricks over and tricks short |

Vulnerable pairs win and lose more. Which pairs are vulnerable follows the order printed on the boards of a duplicate set, and repeats after 16 hands.

## Score at rubber

- Points for tricks bid and made count below the line, towards a game of 100. Everything else counts above it.
- A game starts both pairs from nothing towards the next. A pair with a game is vulnerable.
- Two games win the rubber: 700 if the others have none, 500 if they have one. The pair with more points in all wins, which may be the other one.
- Four of the ace, king, queen, jack and ten of trumps in one hand score 100, and all five score 150. All four aces without trumps score 150. They are
  counted for whoever was dealt them, without a claim.
- There is no 50 for a part score. A rubber nobody has won after 24 hands stops. The only pair with a game then gets 300, and the only pair with
  points towards one gets 100.

## Options

| Option | Default | Other values |
| ------ | ------- | ------------ |
| Scoring | Duplicate | Rubber |
| Hands, at duplicate | 4 | 8, or 16 |

Everyone at the table plays the same cards once, so luck counts for more than in a duplicate club, where many tables play the same hands. Stopping a
rubber after 24 hands, counting honours without a claim and laying every hand open are choices of this version. Claiming the rest of the tricks, and a
penalty for a card played out of turn, aren't built: the table takes only legal cards.

## What a bid means

The bots bid by one simple system. The table shows what each call means in it: in the line that says whose turn it is, on the tiles, and in the Move
Log. You may bid by any system you like, but a bot partner reads your bids by this one.

| Call | Means |
| ---- | ----- |
| 1♥, 1♠ | 12 to 21 points, five cards or more |
| 1♣, 1♦ | 12 to 21 points, three cards or more, and no five-card major |
| 1NT | 15 to 17 points, balanced |
| 2♣ | 22 or more, whatever the clubs |
| 2♦, 2♥, 2♠ | Weak: 6 to 10 points and six cards |
| 2NT | 20 or 21 points, balanced |
| Three or four of a suit | Weak: a very long suit |
| 2♣ over partner's 1NT | Stayman: asks for four cards in a major |
| Double of a low bid | For the other suits, or a strong hand |
| 4NT once a suit is agreed | Blackwood: asks for aces |

An ace counts 4, a king 3, a queen 2 and a jack 1. Long suits, and short suits beside trumps, add a little. After the first calls each player adds their
points to what their partner has shown: about 25 are enough for a game, 28 for one in clubs or diamonds, and 33 for a small slam.

## The bots

Bidding is where they are weakest. They play one system, they don't work out why somebody bid strangely, and they find few slams.

A contract counts as sensible if both of these hold when every card is seen and played perfectly:

- It makes, or fails by one trick. A contract further off still counts if the score is at least as good as perfect bidding by both sides would give.
- A pair with 26 points or more, and a game to make, has bid a game.

On 1,000 dealt hands the bots reach a sensible contract on about 89 in 100. They bid a game on about 93 in 100 of the hands with 26 points that can make
one, and two of the eight slams with 33. `node scripts/bridge-contracts.ts` measures it.

- **Easy** miscounts its hand on some calls, and plays some cards at random.
- **Normal** bids by the system and plays by general rules, such as drawing trumps and playing low second.
- **Hard** bids the same. For each card it deals the unseen cards out many times, in ways that fit the bidding, and plays each to the end.

## What each player may see

Your own hand, every call, every card played, the scores, and dummy once the first card has been led. Partners see nothing of each other's hands
and have no private chat. A bot is given the same view as a player in its seat, and the hand's finished tricks.
