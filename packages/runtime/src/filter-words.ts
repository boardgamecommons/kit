// The words the chat and nickname filter refuses (boardgamecommons#98), and the ordinary words it must let through.
// This is the only file to edit when the list is wrong; packages/runtime/test/filter.test.ts holds the examples.
// Write entries in plain lower-case letters. filter.ts matches capitals, accents, look-alike letters, number swaps
// (sh1t), stretched letters (shiiit), stars (sh*t) and spaced-out letters (s h i t).
// Mild swearing (bloody, damn, crap, arse, piss) is left alone: this is for slurs, abuse and explicit words.

/** Refused wherever they appear, even inside a longer word. Only for strings that ordinary words almost never contain. */
export const ANYWHERE = [
  'fuck', 'cunt', 'nigger', 'nigga', 'faggot', 'cocksuck', 'arsehole', 'asshole', 'motherfuck', 'blowjob', 'handjob',
  'pedophil', 'paedophil', 'dickhead', 'wetback', 'raghead', 'towelhead', 'sandnig', 'siegheil', 'heilhitler', 'shemale',
  'killyourself', 'killurself', 'kilyourself', 'killyourselves',
  // other languages: see OTHER_LANGUAGES. These are joined to other words, or written with no spaces between words.
  'hurensohn', 'arschloch', 'kankerlijer', 'vaffanculo', 'skurwysyn', 'pierdol', 'pierdal', 'madarchod', 'behenchod', 'bhenchod', 'bhosdik', 'putangina', 'gilipollas', 'hijueputa',
  '씨발', '씨이발', '씨팔', '개새끼', '느금마', '操你妈', '操你媽', '操他妈', '操他媽', '幹你娘', '干你娘', '傻逼', '婊子', '草泥马', '鸡巴', '死ねよ',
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

/**
 * Strong words in other languages, refused as whole words. Left out on purpose, because they are ordinary words, names or places in
 * that language or another: pute (turkey, in German), ibne (son of, in Bengali names), coño (cono), porra, troia, kanker, suka, sik, piç (pic), lund, randi, gago, anjing, pula, kurva, fitta, 보지.
 */
export const OTHER_LANGUAGES = [
  // Spanish, Portuguese
  'puta', 'puto', 'maricon', 'cabron', 'mierda', 'chingada', 'malparido', 'malparida', 'sudaca', 'suicidate', 'caralho', 'buceta', 'viado', 'arrombado', 'fodase',
  // French, Italian
  'salope', 'connard', 'connasse', 'encule', 'bougnoule', 'stronzo', 'stronza', 'puttana', 'cazzo', 'frocio', 'coglione',
  // German, Dutch
  'fotze', 'wichser', 'missgeburt', 'schlampe', 'neger', 'kutwijf', 'hoerenzoon', 'klootzak', 'tyfuslijer',
  // Polish, Russian and Ukrainian, in both alphabets
  'kurwa', 'jebac', 'jebany', 'jebana', 'chuj', 'pizda', 'хуй', 'хуйня', 'нахуй', 'похуй', 'пизда', 'пиздец', 'блять', 'блядь', 'сука', 'ебать', 'ебаный', 'ебаная', 'пидор', 'пидорас', 'мудак',
  'еблан', 'blyat', 'cyka', 'pizdec', 'pidor', 'pidoras',
  // Turkish, Arabic, Hebrew
  'orospu', 'siktir', 'yarrak', 'شرموطة', 'شرموطه', 'كسمك', 'قحبة', 'sharmuta', 'זונה',
  // Hindi and Urdu, Filipino, Indonesian
  'chutiya', 'gaandu', 'bhosdi', 'मादरचोद', 'भेनचोद', 'चूतिया', 'tangina', 'kontol', 'memek', 'ngentot', 'jancok',
  // Chinese, Japanese, Korean
  '日你妈',
  '死ね', 'しね', 'まんこ', 'キチガイ', '시발', '병신', '좆',
];

/** Refused in chat, but let through as part of a player's name of two words or more: these are surnames. */
export const SURNAMES = ['neger', 'chuj'];

/** Refused as phrases, with anything but letters and numbers between the words. */
export const PHRASES = ['kill your self', 'kill yourself', 'kill urself', 'hang yourself', 'neck yourself', 'suck my dick', 'fuk you', 'fuk u', 'fuk off', 'fuk this', 'fuk that', 'heil hitler', 'sieg heil', 'gas the jews', 'white power',
  'kill yourselves', 'kill urselves', 'hijo de puta', 'hija de puta', 'chinga tu madre', 'chingas a tu madre', 'concha de tu madre', 'filho da puta', 'filha da puta', 'tomar no cu', 'foda se',
  'nique ta mere', 'nique ta race', 'ferme ta gueule', 'fils de pute', 'sale pute', 'sales putes', 'petite pute', 'figlio di puttana', 'fick dich', 'fick deine mutter', 'verpiss dich', 'auslander raus', 'иди на хуй', 'иди в пизду', 'amina koyim', 'ananin ami',
  'maa ki chut', 'putang ina', 'tang ina mo', 'كس امك', 'كس اختك', 'ابن الشرموطة', 'בן זונה', 'dit me may', 'jebem ti',
];

/** Ordinary words, names and places that hold a refused string, with or without numbers after them. A phrase allows only itself. */
export const ALLOWED = [
  // places
  'scunthorpe', 'coon rapids', 'abo akademi', 'dildo island', 'dildo newfoundland',
  // names
  'van dyke', 'jaap', 'kike hernandez', 'cummings', 'abbo', 'abbos',
  // everyday words and phrases
  'snigger', 'sniggers', 'sniggered', 'sniggering', 'sniggeringly', 'sniggerer', 'sniggerers', 'niggard', 'niggards', 'niggardly', 'rapped', 'rapping', 'chink in', 'chinks in', 'cum laude', 'offas dyke', 'cock a doodle', 'rape seed', 'cock and bull', 'coon cat', 'coon cats',
  // everyday words in other languages: late in French, a subscription in German, a cherub in Italian, grated and drunk
  'en retard', 'du retard', 'de retard', 'le retard', 'mon retard', 'ein abo', 'das abo', 'mein abo', 'im abo', 'putto', 'fromage rape', 'estoy pedo',
];
