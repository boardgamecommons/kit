// The nickname and chat filter (boardgamecommons#98): what it lets through matters as much as what it refuses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRefused } from '../src/filter.ts';

const ALLOWED = [
  // names
  'Trent', 'Priya', 'José', 'Zoë', 'Nguyễn Phúc', 'Dick Smith', 'Dick Van Dyke', 'Takeshita', 'Yamashita Ken', 'Ishita', 'Shital', 'Anil Dikshit', 'Hancock', 'Alfred Hitchcock',
  'Cockburn', 'Dickinson', 'Lai Fuk', 'Jaap', 'Yoshito', 'Yoshitaka', 'Oshita', 'Harshith', 'Kshitij', 'Darshit', 'Yamashita123', 'Harshita7', '7Harshita', 'Takashita', 'Rushit', 'Varshitha', 'Nishith', 'Lakshitha', 'Ashit Desai', 'Harshit', 'Akshita',
  'Kinoshita', 'Shitara', 'Shitij', 'Nishita', 'Scunthorpe99', 'Cummings2', 'Dick', 'Dick1', '*Dick*', 'Dicky', 'Babitch', 'Dobitch', 'E. Cummings', 'Kuntal', 'Анна', 'Νίκος', '明美', 'xX_Raven_Xx',
  // places
  'Scunthorpe', 'Penistone', 'Shitterton', 'Essex', 'Middlesex', 'Clitheroe', 'Lightwater', 'Fukushima', 'Niger and Nigeria', 'Phuket',
  // table talk
  'Hello table!', 'nice pass, assassin', 'I analyse every hand', 'that is a classic', 'push.It\'s your go', 'this hit was lucky', 'is hit points a thing?',
  'a chink in your armour', 'grape cocktail anyone?', 'the queen of spades again', 'shitake mushrooms', 'cumin and peacocks', 'snigger', 'great title', 'I passed the bass',
  'bloody hell, damn', 'that was a crap hand', '1455 to 5417', '2*3*4', '*it* *sigh* ***', 'K4 5+ A1', 'I C U', 'therapist', 'magna cum laude', 'got 8008 points', 'cooooool', 'wash it',
  'mishit it', 'shh it is secret', 'five hit points', '5 hit points', 'it\'s hit or miss', 'my wet back', 'bit choosy', 'A***', '***', 'f** kings', 'a retardant', 'spicy', 'rapping on the table', 'he rapped', 'niggardly', 'sniggeringly', 'raccoon', 'tycoon', 'japan', 'faggio', 'wander', '',
];

const REFUSED = [
  // as written
  'fuck', 'FUCK you', 'what the fucking hell', 'motherfucker', 'shit', 'bullshit', 'cunt', 'bitch', 'bitches', 'you slut', 'wanker', 'asshole', 'arseholes', 'dickhead', 'nigger',
  'nigga', 'faggot', 'fag', 'fags', 'paki', 'kike', 'chink', 'chinks', 'retard', 'tranny', 'wog', 'boong', 'pedo', 'rapist', 'kys', 'kill yourself', 'go kill your self', 'kill-yourself', 'gas the jews',
  // disguised
  'fuuuuck', 'shiiiit', 'sh1t', '5h1t', '$hit', 'sh!t', 'b1tch', 'c@nt fvck', 'f4ggot', 'n1gg3r', 'f*ck', 'f**k', 's**t', 'c**t', 'f u c k', 'f.u.c.k', 'f-u-c-k', 'f_u_c_k off', 'fu-ck',
  'fúck', 'ｆｕｃｋ', 'ⓕⓤⓒⓚ', '𝐟𝐮𝐜𝐤', 'f\u200bu\u200bc\u200bk', 'fuсk', 'shіt', 'slut69', '69slut', 'slut!!', 'xX_slut_Xx', 'Scunthorpe cunt', 'shitake shit', '*fuck*',
  // joined, split or starred to the end
  'killyourself', 'KillYourself', 'rapeyou', 'BitchBoy', 'mybitch', 'sonofa bitch', 'phuk', 'fuk this', 'fuking', 'd1ck', 'd!ck', 'd*ck', 'ni gger', 'fu ck', 'cu nt', 'heil hitler', 'f***', 'what the f*** ', 'f***ing', 's***',
  'horseshit', 'shithead', 'sh1thead', 'shitty', 'shits', 'shitshow', 'eatshit', 'shitposting', 'dipsh1t', 'shite', 'shit99', '99shit', 'shitface7',
];

test('the filter lets ordinary names, places and table talk through', () => {
  assert.ok(ALLOWED.length >= 40);
  assert.deepEqual(ALLOWED.filter(isRefused), []);
});

test('the filter refuses listed words however they are dressed up', () => {
  assert.ok(REFUSED.length >= 40);
  assert.deepEqual(REFUSED.filter((s) => !isRefused(s)), []);
});

test('no message can make the filter slow', () => {
  // Stars and bars fit every letter and are gaps too; Korean letters and ﷺ grow when folded; the rest almost match, over and over.
  const parts = ['*|', '|*', '*', '|', '1|', '!*', 's', 'f*', 'c*', 'sh', 'i1!|', 'n1g', 's ', 'kill ', 'k*l| ', '* ', '| ', 'k1|!*', 'shit*', 'my*', 'ㄱㅐㅅㅐ', '한', 'ﷺ', 'f u ', 'cock a '];
  for (const part of parts)
    for (const text of [part.repeat(280).slice(0, 280), `k${part.repeat(280).slice(0, 278)}z`]) {
      const times = [1, 2, 3, 4, 5].map(() => {
        const started = performance.now();
        isRefused(text);
        return performance.now() - started;
      });
      assert.ok(Math.min(...times) < 20, `${part}: ${Math.min(...times).toFixed(1)} ms`);
    }
});
