// The words the chat and nickname filter refuses (boardgamecommons#98), and the ordinary words it must let through.
// This is the only file to edit when the list is wrong; packages/runtime/test/filter.test.ts holds the examples.
// Write entries in plain lower-case letters. filter.ts matches capitals, accents, look-alike letters, number swaps
// (sh1t), stretched letters (shiiit), stars (sh*t) and spaced-out letters (s h i t).
// Mild swearing (bloody, damn, crap, arse, piss) is left alone: this is for slurs, abuse and explicit words.

/** Refused wherever they appear, even inside a longer word. Only for strings that ordinary words almost never contain. */
export const ANYWHERE = [
  'fuck', 'shit', 'cunt', 'nigger', 'nigga', 'faggot', 'cocksuck', 'arsehole', 'asshole', 'motherfuck', 'blowjob', 'handjob',
  'pedophil', 'paedophil', 'dickhead', 'wetback', 'raghead', 'towelhead', 'sandnig', 'siegheil', 'heilhitler', 'shemale',
];

/** Refused only as a whole word, with or without a final s. */
export const WHOLE = [
  // swearing and explicit words
  'fck', 'fcuk', 'fuq', 'phuck', 'biatch', 'bitch', 'bitches', 'bitchy', 'cock', 'cum', 'cumming', 'cumshot', 'dildo', 'jizz', 'penis', 'porn',
  'pussy', 'pussies', 'slut', 'slutty', 'tits', 'titties', 'twat', 'vagina', 'wank', 'wanker', 'wanking', 'whore',
  // slurs
  'abo', 'boong', 'chink', 'coon', 'darkie', 'dyke', 'fag', 'gook', 'gyppo', 'jap', 'kike', 'paki', 'retard', 'retarded', 'spastic', 'spic', 'tranny', 'trannie',
  'wog',
  // violence and abuse
  'kys', 'molest', 'paedo', 'pedo', 'rape', 'raped', 'raping', 'rapist',
];

/** Refused as phrases, with anything but letters and numbers between the words. */
export const PHRASES = ['kill your self', 'kill yourself', 'kill urself', 'hang yourself', 'neck yourself', 'suck my dick', 'fuk you', 'fuk off', 'gas the jews', 'white power'];

/** Ordinary words, names and places that hold a refused string. A phrase allows only itself. */
export const ALLOWED = [
  // places
  'scunthorpe', 'shitterton', 'dildo island', 'dildo newfoundland',
  // names
  'takeshita', 'yamashita', 'matsushita', 'kinoshita', 'morishita', 'miyashita', 'shitara', 'ashita',
  'shital', 'shitij', 'ishita', 'nishita', 'nishit', 'harshit', 'harshita', 'akshit', 'akshita', 'lakshit', 'lakshita', 'rakshit', 'rakshita', 'parikshit', 'dikshit',
  'van dyke', 'kike hernandez', 'cummings',
  // everyday words and phrases
  'shitake', 'shitakes', 'snigger', 'sniggers', 'sniggered', 'sniggering', 'mishit', 'mishits', 'chink in', 'chinks in', 'cum laude', 'offas dyke', 'cock a doodle', 'rape seed', 'cock and bull', 'coon cat', 'coon cats',
];
