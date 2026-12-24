// The words, in Australian spelling, in three grades: things you could trip over, then places, people and doings, then ideas.
// A word goes in when most ten-year-olds know it and it says nothing unkind about anybody.
const THINGS = `anchor apple armour avalanche axe balloon banana basket battery bee bell bicycle blanket boot bottle bread bridge broom bubble bucket
butter button cactus cake camel candle canoe carpet carrot castle chain cheese chimney clock cloud coat coconut coin compass crab crocodile crown
cushion diamond doughnut dragon drum duck eagle egg elephant envelope feather fence flag flute fork fridge frog ghost giraffe glove grape guitar
hammer hat hedgehog helmet honey ice jellyfish jewellery jigsaw kangaroo kettle key kite ladder lamp lemon lighthouse lightning magnet map mask medal
mirror moon moustache mud mushroom nail needle nest octopus onion owl paint parachute pebble pencil penguin piano pillow pineapple pirate pizza
plough potato puddle pumpkin pyjamas rainbow robot rocket rope rose sandwich saxophone scarf scissors shark shell skeleton snail snow soap sock spider
spoon sword teapot telescope tiger toast tractor trophy trumpet tyre umbrella violin volcano whale wheel whistle window worm yoghurt zebra zip`;
const LIFE = `airport alarm apology argument artist astronaut audience baker balcony ballet bank barbecue bargain beach bedtime birthday breakfast builder
busker camping carnival cartoon cave ceremony chef choir cinema circus classroom clown concert corridor cousin crossword dance dentist desert detective
diary dinner disguise doctor driver election lift engine escape exam factory farm fashion festival fever flood forest gallery garage garden gossip
haircut harbour haystack hiccup holiday homework hospital hotel island joke judge jungle kitchen laundry lesson letter library lullaby lunch magician
market marathon massage mayor mechanic medicine meeting museum neighbour newspaper nightmare office orchestra parade party passport photograph picnic
playground poem postcard present prison puppet queue race radio recipe referee rehearsal restaurant robbery sailor school scientist shipwreck shop
shortcut shower sneeze soldier speech sunburn sunset supermarket swimming tattoo teacher telephone theatre thief ticket toothache tourist traffic
train tunnel twin vet village wedding wrestling`;
const IDEAS = `accident adventure advice age anger applause balance beauty beginning belief boredom bravery calm century chance chaos childhood choice colour
comfort courage curiosity danger darkness deadline debt delay disaster distance doubt dream echo edge effort energy envy error evening evidence excuse
experiment fairness fame fear flavour focus fortune freedom friendship future gravity greed growth guess habit happiness harmony heat history home honour
hope humour hunger idea illusion imagination invention jealousy journey justice kindness knowledge language laughter law laziness limit logic loneliness
luck magic manners memory mercy midnight mischief mistake mood mystery myth nature noise nonsense opinion pain past patience pattern peace permission
plan pressure pride problem profit progress promise proof punishment quality question reason regret respect revenge reward rhythm risk rumour sadness
safety science secret shadow shame silence size skill sleep smell speed spring stress style success summer surprise talent taste temper time tradition
trouble trust truth victory warning weakness wealth weight winter wisdom wish worry youth`;

/** Where the two spellings part. */
const AMERICAN: Record<string, string> = {
  armour: 'armor', colour: 'color', doughnut: 'donut', flavour: 'flavor', harbour: 'harbor', honour: 'honor', humour: 'humor', jewellery: 'jewelry', lift: 'elevator', moustache: 'mustache',
  neighbour: 'neighbor', plough: 'plow', pyjamas: 'pajamas', rumour: 'rumor', theatre: 'theater', tyre: 'tire', yoghurt: 'yogurt', zip: 'zipper',
};

export type Grade = 'easy' | 'mixed' | 'hard';
export type Spelling = 'au' | 'us';

/** Every word with its grade, 1 to 3. A word's place in this list is its number in the state and in `meanings.ts`, so add new ones there too. */
export const WORDS: readonly { word: string; grade: 1 | 2 | 3 }[] = [THINGS, LIFE, IDEAS].flatMap((list, i) => list.split(/\s+/).map((word) => ({ word, grade: (i + 1) as 1 | 2 | 3 })));

export const wordAt = (id: number, spelling: Spelling): string => (spelling === 'us' ? (AMERICAN[WORDS[id].word] ?? WORDS[id].word) : WORDS[id].word);

/** The words a table plays with: easy is things, mixed is things and life, hard is everything. */
export const wordsFor = (grade: Grade): number[] => WORDS.flatMap((w, i) => (w.grade <= { easy: 1, mixed: 2, hard: 3 }[grade] ? [i] : []));
