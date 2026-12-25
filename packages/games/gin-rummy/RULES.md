# Gin rummy

Two players and one pack of 52, with aces low. Sort your cards into melds, and end the hand when what is left over is small. The first to 100 wins.

## The words

- A **meld** is a set or a run. A set is three or four cards of a rank. A run is three or more cards of a suit in a row, and an ace goes only before a two.
- A card can be in one meld at a time.
- **Deadwood** is every card in no meld. An ace counts 1, a jack, queen or king 10, and any other card its number.

## Play

1. **Deal.** Ten cards each. One more is turned up to start the discards, and the rest are the stock. The first dealer is random. After that whoever won the last hand deals.
2. **First card.** The other player may take the card turned up. If they pass, the dealer may. If both pass, the other player draws from the stock.
3. **A turn.** Take the top discard or the top card of the stock, then discard one. A card just taken from the discards can't be discarded in the same turn.
4. **Knock.** With 10 or less in deadwood once you have discarded, you may knock instead of only discarding. Your melds go down face up. With none at all it is **gin**.
5. **Lay off.** After a knock the other player may add loose cards to the knocker's melds. Nobody lays off after gin, and the knocker never does.
6. **Stock.** When a turn ends with two cards left in the stock and no knock, nobody scores, and the same dealer deals again.

The table finds the best melds for both players: the least deadwood, and then the melds a rival could add the fewest cards to. A card goes on a meld when you say so.
Once nothing more fits, the hands are counted.

## Score

| Hand | Who scores | Points |
| ---- | ---------- | ------ |
| Knock, with less deadwood than the other player | The knocker | The difference |
| Undercut: the other player has as little or less | The other player | The difference, and 25 |
| Gin | The player who went gin | The other player's deadwood, and 25 |

The first player to reach the target wins at once.

## Options

| Option | Default | Other values |
| ------ | ------- | ------------ |
| Play to | 100 | 50 or 150 |
| Oklahoma | Off | On: the first card turned up says how much deadwood you may knock with. An ace means 1 and a court card 10. |

## Where tables differ

The rules follow [Pagat's account of Gin rummy](https://www.pagat.com/rummy/ginrummy.html). These are the choices made where players differ:

- Gin and an undercut are both worth 25 more. Pagat gives 20 and 10 first, and names 25 as a common other value.
- There are no bonuses at the end for winning the game or for each hand won, so the score on the table is the whole score.
- Eleven cards all in melds count as gin, with no extra bonus.
- In Oklahoma, spades don't count double.

## Checked against a second method

`src/melds.ts` finds the best melds by adding one meld at a time. `test/melds.test.ts` holds it against a slow search that tries every way to split the hand. They agree on
100,000 hands each time the tests run. The same file tries laying off against every order of doing it.

## What each player may see

Your own hand, every card in the discards, which cards your rival took from them, and how many cards are in the stock. The rest of a rival's hand and the order of the stock are never
sent to you. A player who passes or draws tells you only that. After a hand with a knock both hands are shown. After one where the stock ran out neither is. A bot gets
the same view as a player in its seat: `test/bots.test.ts` deals every hidden card again and checks that its move stays the same.
