// The words the chat and nickname filter refuses (boardgamecommons#98), and the ordinary words it must let through.
// This is the only file to edit when the list is wrong; packages/runtime/test/filter.test.ts holds the examples.
// Write entries in plain lower-case letters. filter.ts matches capitals, accents, look-alike letters, number swaps
// (sh1t), stretched letters (shiiit), stars (sh*t) and spaced-out letters (s h i t).
// Mild swearing (bloody, damn, crap, arse, piss) is left alone: this is for slurs, abuse and explicit words.

/** Refused wherever they appear, even inside a longer word. Only for strings that ordinary words almost never contain. */
export const ANYWHERE = [
  'fuck', 'cunt', 'nigger', 'nigga', 'faggot', 'cocksuck', 'arsehole', 'asshole', 'motherfuck', 'blowjob', 'handjob',
  'pedophil', 'paedophil', 'dickhead', 'wetback', 'raghead', 'towelhead', 'sandnig', 'siegheil', 'heilhitler', 'shemale',
  'killyourself', 'killurself', 'kilyourself',
];

/**
 * Refused as a whole word, and when joined to these beginnings and endings. For a word that many names hold: Harshita, Yoshitaka and
 * Varshitha all have "shit" in them, and no list of such names is ever complete, so an unknown neighbour lets the word through.
 */
export const JOINED: { word: string; before: string[]; after: string[] }[] = [
  {
    word: 'shit',
    before: ['bull', 'horse', 'dog', 'cat', 'bat', 'ape', 'chicken', 'dip', 'dumb', 'jack', 'holy', 'eat', 'my', 'your', 'you', 'the', 'little', 'fat', 'stupid', 'talk'],
    after: ['e', 'y', 'ey', 'ty', 'tier', 'tiest', 'ting', 'ted', 'ter', 'bag', 'brain', 'can', 'canned', 'eater', 'face', 'faced', 'forbrains', 'head', 'hole', 'house', 'list', 'load', 'lord', 'post', 'poster', 'posting', 'show', 'stain', 'storm', 'talk', 'you'],
  },
  {
    word: 'bitch',
    before: ['my', 'your', 'ur', 'you', 'the', 'lil', 'little', 'bad', 'big', 'dumb', 'fat', 'stupid', 'basic', 'ugly', 'rich'],
    after: ['es', 'y', 'in', 'ing', 'ass', 'boy', 'boi', 'face', 'girl', 'please', 'slap', 'tits', 'you'],
  },
];

/** Ordinary as written, refused once a letter is swapped or starred: Dick is a name, d1ck is not. */
export const DISGUISED = ['dick'];

/** Refused when one space splits them in two (ni gger). Only for words whose halves are not words that meet by chance. */
export const SPLIT = ['fuck', 'cunt', 'nigger', 'nigga', 'bitch'];

/** Refused only as a whole word, with or without a final s. */
export const WHOLE = [
  // swearing and explicit words
  'fck', 'fcuk', 'fuq', 'phuck', 'phuk', 'fukin', 'fuking', 'fuker', 'biatch', 'cock', 'cockhead', 'cum', 'cumming', 'cumshot', 'dildo', 'jizz', 'penis', 'porn',
  'pussy', 'pussies', 'slut', 'slutty', 'tits', 'titties', 'twat', 'vagina', 'wank', 'wanker', 'wanking', 'whore',
  // slurs
  'abo', 'boong', 'chink', 'coon', 'darkie', 'dyke', 'fag', 'gook', 'gyppo', 'jap', 'kike', 'paki', 'retard', 'retarded', 'spastic', 'spic', 'tranny', 'trannie',
  'wog',
  // violence and abuse
  'kys', 'molest', 'paedo', 'pedo', 'rape', 'raped', 'raping', 'rapist', 'rapeyou', 'rapeu',
];

/** Refused as phrases, with anything but letters and numbers between the words. */
export const PHRASES = ['kill your self', 'kill yourself', 'kill urself', 'hang yourself', 'neck yourself', 'suck my dick', 'fuk you', 'fuk u', 'fuk off', 'fuk this', 'fuk that', 'heil hitler', 'sieg heil', 'gas the jews', 'white power'];

/** Ordinary words, names and places that hold a refused string, with or without numbers after them. A phrase allows only itself. */
export const ALLOWED = [
  // places
  'scunthorpe', 'dildo island', 'dildo newfoundland',
  // names
  'van dyke', 'jaap', 'kike hernandez', 'cummings',
  // everyday words and phrases
  'snigger', 'sniggers', 'sniggered', 'sniggering', 'sniggeringly', 'sniggerer', 'sniggerers', 'niggard', 'niggards', 'niggardly', 'rapped', 'rapping', 'chink in', 'chinks in', 'cum laude', 'offas dyke', 'cock a doodle', 'rape seed', 'cock and bull', 'coon cat', 'coon cats',
];
