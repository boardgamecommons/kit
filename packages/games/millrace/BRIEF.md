# Millrace: brief

A co-operative card game for 1 to 4, about 25 minutes. How to play is in [RULES.md](RULES.md).

## The rule that is ours

**Every card is weather on its back and an answer on its face.** Everyone can see how much rain each of your cards brings.
Nobody can see what you will do about it. You can't help without also bringing rain, and the rain you choose to bring is
the loudest thing you are allowed to say.

That is also what stops one person running the table. The part anyone can plan, the rain, is only half of every
card. The other half is known to one player each. The order you lay in tells partners something too, so no card can be taken back.

## Three sketches

Each was simulated with four bots, and compared three ways: no talking, every card face up, and cards laid at random. A
good silent game sits well above random and well below face up.

| Sketch | No talking | Face up | Random | Why it was kept or dropped |
| ------ | ---------- | ------- | ------ | -------------------------- |
| **Rain and gates.** Rain on the back, a gate on the face. | 67% | 93% | 5% | Kept. Skill counts, and so does what you can't see. Lanterns raised it to 72%. |
| **Rain from a deck.** The rain comes off a hidden deck, and cards are only gates. | 22% | not run | not run | Dropped: most losses were bad luck nobody could have seen. |
| **The night wagon.** Everyone's cards add up to move one wagon to exact stops. | 7% | 94% | 8% | Dropped: without talking, playing well was no better than playing at random. |

These were measured on an early version, before the levels were tuned, at its second level of five. The game now on the table is a little harder there.

## Levels

How often a table of bots wins, over the ten valleys at 100 games a square (`node scripts/millrace-odds.ts 100`):

| Players | Level 1 | Level 2 | Level 3 | Level 4 | Level 5 |
| ------- | ------- | ------- | ------- | ------- | ------- |
| 1 | 72% | 59% | 55% | 35% | 24% |
| 2 | 79% | 71% | 57% | 36% | 16% |
| 3 | 80% | 67% | 60% | 35% | 13% |
| 4 | 80% | 71% | 61% | 36% | 14% |
| All | 78% | 67% | 58% | 35% | 17% |

- **Valleys differ.** With 100 games in each square, level 1 runs from 60% to 91% and level 5 from 3% to 30%. Fine Flour is the hardest
  to start on, and One Shaft is among the hardest at the top.
- **One player** first won far more than four did, by knowing every card. The wind, which lays a card nobody can read, brought that back in line.
- **Every deal can be won.** The dealer picks a winning line first, takes the orders from it, and shuffles the cards only as far
  as that line can still be played. A test plays the line out through the real rules for every valley, level and number of players.
- **The order of a hand says nothing.** Everyone sees which of your cards you have held longest. Each is as likely as the next to be the one
  the winning line lays, and a test counts them. Always opening gates with the newest cards still wins a little more than laying at random
  for one player on level 1, 18% against 14%, because a card is never drawn before it could be needed.

## Played by hand

Before the last tuning, two games were played from one seat's view alone, by a language model reasoning in words. It won Four Wheels on level 3 alone,
and on level 2 with three bots, both in round 8 of 9. In the second, partners' lit cards and rain were enough to plan by, but the last order waited two rounds
because nobody could say who held a Cedar gate.

## What the bots are for

**Filling a seat, and measuring.** A bot sees only its own seat. It tries each card against guesses at what the others
hold, and looks one round ahead. It lights a lantern on a card others can build on, and gives no advice. It doesn't
read anything into which card you chose to lay, which people do, so a table of people who know each other should do better.

## The closest known games

Compared from their published rules as we know them. This is not a legal or trademark check.

| Game | What is alike | What differs here |
| ---- | ------------- | ----------------- |
| Hanabi | Working together with hidden cards and few hints | There you see everyone's cards but your own. Here you know your own, and everyone knows half of the rest |
| The Crew | Silent co-operation over a run of missions | There it is trick-taking with tasks. Here there are no tricks, and all the cards act together |
| Pandemic: Rising Tide | Holding back water in regions | There it is a map of the Netherlands, with open hands, roles and pumps. Here there is no map or movement, and water is what fills your orders |
| Flow | Co-operating against a flood | There it is played against a clock. Here there is no clock, and the water runs down a fixed hill of ponds |
| Sky Team | Two silent players placing at the same table | There it is dice in a cockpit, for two |
| Forbidden Island | Losing to rising water | There players move about an island with open hands |
| Windmill Valley, Mill City | Mills and water | Both are competitive |

We found no board game called Millrace.

## Not proven

- **No group of people has played it.** Whether it is fun, whether 25 minutes is right and how hard the levels feel need a real table.
- Only the rules ask people not to say what they hold. That is fine among friends, and a table chat can't enforce it.
- **The campaign has no unlocks yet.** All ten valleys are open from the start, and nothing is remembered between games.
