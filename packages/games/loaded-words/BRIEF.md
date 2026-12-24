# Loaded Words: brief

A word game for 4 to 10 in two teams, about 15 minutes. How to play is in [RULES.md](RULES.md).

## The rule that is ours

**The other team chooses half of every clue.** A weigher never says, writes or picks a clue outright. The rivals load one
pan with a word that helps as little as they can manage, and the weigher answers with a word of their own and tips the
scales. All the team learns is which of two words its secret leans to, and how hard.

So everyone has a job every round: loaders spoil, weighers make the best of it, and everyone else argues about what
"a little more *whale* than *ladder*" could mean. Nothing is typed, which suits phones, and a clue can't be rude.

## Three sketches

Each was simulated with pairs of players who agree about which of two words is closer to a third 72 times in 100. The
figure is how often a team had its secret by the third clue, from nine words on the table.

| Sketch | Found | Why it was kept or dropped |
| ------ | ----- | -------------------------- |
| **Loaded scales.** Rivals load one pan, the weigher answers on the other and tips. | 46% | Kept. A weigher who tips at random gets about 10%, so the clue carries the game. |
| Loaded scales, with the rivals choosing both words. | 27% | Dropped: the weigher has nothing to do but tip. |
| **Stepping stones.** The clue-giver lays three words in a row and the rivals take one away. | 16%, one clue | Dropped: taking the best stone ruined most clues. It was 33% with none taken. |
| **The forger.** Teammates each play a clue word and the rivals slip in a false one. | 33%, one clue | Dropped: the false word was spotted only 33% of the time, and it plays like the clue games people know. |

The simulation names a word once, from all it has heard. In the game a wrong name is also struck out, which helps.

- **Points.** Teams could at first wait for more weighings before naming. Waiting was never worth it, so now every team
  names a word every round, for 3, 2 or 1 points.
- **Length.** First to 15 took 13 rounds in the middle game, and 8 to 21 at the ends. At about a minute a round that is
  15 minutes. The minute is a guess.

## Played on paper, and by bots

- On paper, a language model given only the weighings named the secret on its first try 24 times in 100, on its second 19
  and on its third 18. Luck alone finds 33 of 100 in three tries, and this found 61. A second one found 5 of 10.
- Bots finished 60 games at each of 4, 5, 8 and 10 players. The middle game took 15 to 17 rounds, 22 to 27% of
  secrets were never found, and Brass won between 48 and 57% of games.

## What the bots are for

**Filling a seat.** A bot knows roughly which words go together, from the numbers in `src/meanings.ts`, and no more. It
misses jokes, shared history and anything a person would call clever. Each bot leans its own way, so two bots on a team
don't read each other's minds. When it is a bot's turn to hold the scales it weighs honestly but not always its best, so
that nobody can run the bot on each word and see which one fits. Still, a team is better off
with a person there, and the game is at its best with none.

## The words

447 words in three grades: 150 things, 141 places, people and doings, and 156 ideas. A word goes in when most
ten-year-olds should know it and it says nothing unkind about anybody. Every word passes the table's own chat filter in
both spellings. The grades are a judgement, not a measurement.

## Not for tables with strangers yet

A weigher can't write to their team, but they can still write to the whole table or send a voice note, and only the rules
ask them not to give the word away. Friends can police that. **Loaded Words must not open to public tables until the host
can stop a weigher's typed and spoken messages.**

## The closest known games

Compared from their published rules as we know them. This is not a legal or trademark check.

| Game | What is alike | What differs here |
| ---- | ------------- | ----------------- |
| Wavelength | A clue places something between two ideas | There the ends are printed opposites, the target is a point on a dial, and the clue-giver says any clue. Here the ends are two plain words, one chosen by the rivals, the target is a word on the table, and nobody says anything |
| Codenames | Two teams, words face up, one player who knows | There a one-word clue and a number point at several hidden words on a 5 by 5 grid, with a word that loses the game. Here there is one secret a team, no spoken clue, nothing to avoid and both teams play at once |
| Decrypto | The rivals work against your clues | There they listen in and break a code. Here they put in half of the clue |
| Just One, Cross Clues | Guessing from word clues | Everyone works together, and writes or says the clues |
| Similo | Showing that a secret is like or unlike a card | Everyone works together, with pictures, and wrong cards are cleared away each round |
| Taboo, Password | One player gets a team to name a word | Clues are spoken against a clock |

We found no board or party game called Loaded Words. The nearest name is Loaded Questions, a party game about guessing
who wrote which answer.

## Not proven

- **No people have played it.** Whether it is fun, how long a round takes and how hard the grades are need a real table.
- Loading well barely matters in the simulation: a careful loader cut the points hardly at all against a random one. If
  people find the same, give loaders a bigger tray to choose from.
- Teams of uneven size came out about even between bots. People may differ.
