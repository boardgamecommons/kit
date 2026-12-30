---
name: bgc-tutorial
description: Write a game's lesson (tutorial.json), which teaches it by playing it, and check it with bgc tutorial check. Use once the rules are locked and the table works, or when a rules change breaks a lesson.
---

# Board Game Commons tutorial

A lesson is a real game on a fixed seed: the other seats play scripted moves, and each step says one thing. It is data,
`tutorial.json` beside `bgc.json`, so it needs no code. `bgc push` ships it, and the game's page then offers `Learn`.

```json
{
  "seats": 2,
  "seed": "learn-1",
  "steps": [
    { "text": "Join your two edges with one chain of stones.", "point": ["rail:left", "rail:right"] },
    { "text": "Take the stone they opened with.", "point": ["cell:3,3"], "others": [{ "seat": "s0", "move": { "kind": "place", "q": 3, "r": 3 } }], "moves": [{ "kind": "swap" }] },
    { "text": "That stone is yours now." }
  ]
}
```

| Field | Meaning |
| ----- | ------- |
| `you` | the learner's seat, `s0` unless you say otherwise |
| `options` | option values, such as the shortest length |
| `text` | what the learner reads: plain text, up to 240 characters |
| `point` | item ids from `ui/model.ts` that the text is about; each gets a ring, and `Show me` takes the keyboard to the first one that can be pressed |
| `show` | what to ring instead once the player presses `Show me`, for a step that first asks them to work it out |
| `others` | what the other seats play before the step shows, in order |
| `moves` | the learner's moves that count, any of which leads on; a field you leave out may be anything. With no `moves` the step is only read |
| `instead` | what to say to a legal move that doesn't count. An illegal one gets the rules' own reason |

The last step has no `moves`: the lesson ends there, and the learner is offered a real game.

## Write it

If the game has no `tutorial.json`, run `bgc tutorial draft <game folder>`. It uses the fewest seats, the default options
and a fixed seed. It checks one opening move from the game's bot before it writes the file. It never replaces an existing file.
Edit the draft to name the pieces on the table and explain what the move changes. Choose a different move if it teaches the goal better.

1. List what a new player must know to finish a first game, and leave out the rest. Aim for 10 to 20 steps, half of them moves.
2. Start with the goal, then have the learner play something by the second or third step.
3. Find a seed that deals what you need to teach. Try seeds in a loop with `startMatch` and stop at the first that fits.
4. Write one step at a time. `bgc tutorial show <game folder> --step <n> --json` prints the table at that step and what each
   active seat may play: copy moves from there, never by hand.
5. Say what happened after it happens, with the real number: "That scored 4." Read the number from `tutorial show`.
6. Point at everything the text names, and name it in the text too, for a learner who hears the table.
7. End on something won or a good position, and one thing to watch for in a real game.

Write to the player, in short sentences. One idea a step. Never "click" or "tap": they may be using a keyboard.

## Say what things do

In a real game, trying a card or space says what it does and why it can't be played now. The reason is the rules' `error`. The
rest is `about` on the item in `ui/model.ts`: one short sentence of what it does, such as "Whoever takes this card scores 13 points."
Set it on every item with a `move`, legal or not. Use only what the view holds.

## Done when

```
bgc tutorial check <game folder> --json   # {"ok":true,...}
```

It plays every way the learner may go on the rules as they are now, and exits non-zero naming the step that no longer plays.
Run it in the game's tests or CI, so a rules change can't break the lesson unseen: `push` refuses a broken one. The check knows moves, not
words, so after a rules change read the steps again. Then `bgc dev <game folder>`, open the `learnUrl` it prints, and finish the lesson with the keyboard alone.
