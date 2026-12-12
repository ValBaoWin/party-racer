// Player-name filter, shared by the game and the submit-time Edge Function.
// Catches bad words even when they are disguised with:
//   look-alike numbers/symbols (sh1t, a$$, b!tch), l for I and I for l (BlTCH, sIut), swapped letters (fcuk, pron),
//   stretched letters (fuuuck), spaced or dotted letters (f u c k, f.u.c.k), a symbol for a letter (n/gg3r),
//   sound-alikes (phuk, kunt, fvck), missing vowels (btch), accents and Cyrillic look-alikes.

export const MAX_NAME = 16;

// Blocked anywhere inside a name.
const ANYWHERE = [
  'fuck', 'shit', 'bitch', 'cunt', 'pussy', 'whore', 'slut', 'bastard', 'asshole', 'asshat',
  'nigger', 'nigga', 'faggot', 'retard', 'penis', 'vagina', 'porn', 'nazi', 'hitler', 'twat',
  'jizz', 'dildo', 'molest', 'pedophile', 'kike', 'chink', 'dickhead', 'cocksucker', 'wetback', 'biatch',
  // spellings the rules above don't reach
  'nikker', 'nigguh', 'nlgger', 'nlgga', 'kneegrow', 'retrd', 'rtard', 'butthole', 'killyourself', 'siegheil',
];
// Also blocked anywhere, but without the swapped-letter spellings, which would catch normal words
// (sucks swapped is skus, as in discus).
const ANYWHERE_NO_SWAPS = ['sucks']; // ERICSUCKS: names that put another player down
// Blocked only as a whole word (with endings like -s, -y, -head), because they hide
// inside normal words: class, title, cocktail, analysis, grape, spice, raccoon.
const WHOLE = [
  'ass', 'dick', 'cock', 'cum', 'tit', 'tits', 'fag', 'anal', 'sex', 'rape', 'rapist',
  'spic', 'coon', 'pedo', 'boob', 'wank', 'tranny', 'dyke', 'kys', 'niga',
];
const ENDINGS = ['', 's', 'es', 'y', 'er', 'ers', 'ing', 'head', 'face', 'hole', 'wad', 'bag', 'sucker', 'lick', 'licker', 'boy', 'man'];
// Real words that contain a blocked spelling once disguises are undone.
const ALLOWED = ['scunthorpe', 'penistone', 'shiitake', 'shitake', 'matsushita', 'knut', 'result', 'insult', 'consult', 'sultan', 'sultry'];

const LEET = { 0: 'o', 3: 'e', 4: 'a', '@': 'a', 5: 's', $: 's', 7: 't', '+': 't', 8: 'b', 9: 'g', 6: 'g', '!': 'i' };
const LOOKALIKE = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', х: 'x', у: 'y', і: 'i', ј: 'j', к: 'k', м: 'm', т: 't', в: 'b', н: 'h',
  ԁ: 'd', һ: 'h', ӏ: 'l', ԛ: 'q', ѕ: 's', ԝ: 'w', // more Cyrillic
  α: 'a', β: 'b', ε: 'e', ι: 'i', κ: 'k', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', ϲ: 'c', ς: 'c', ƒ: 'f', ʃ: 'sh', ɡ: 'g', // Greek, IPA
  ᴀ: 'a', ʙ: 'b', ᴄ: 'c', ᴅ: 'd', ᴇ: 'e', ꜰ: 'f', ɢ: 'g', ʜ: 'h', ɪ: 'i', ᴊ: 'j', ᴋ: 'k', ʟ: 'l', ᴍ: 'm', ɴ: 'n', // small capitals
  ᴏ: 'o', ᴘ: 'p', ʀ: 'r', ꜱ: 's', ᴛ: 't', ᴜ: 'u', ᴠ: 'v', ᴡ: 'w', ʏ: 'y', ᴢ: 'z',
};
// Letters in boxes and flags (🅽 🅸 🅶, 🇳 🇮 🇬) -> a-z
const BOXED = [0x1f130, 0x1f150, 0x1f170, 0x1f1e6];
const unbox = (c) => {
  const cp = c.codePointAt(0), from = BOXED.find((b) => cp >= b && cp < b + 26);
  return from == null ? c : String.fromCharCode(97 + cp - from);
};

const soundAlike = (s) => s.replace(/ph/g, 'f').replace(/ck/g, 'k').replace(/[cq]/g, 'k').replace(/z/g, 's').replace(/x/g, 'ks').replace(/v/g, 'u');
// Strict form squeezes every repeat (fuuuck -> fuk); loose form keeps doubles (asss -> ass, but niger stays niger).
const strict = (s) => s.replace(/(.)\1+/g, '$1');
const loose = (s) => s.replace(/(.)\1{2,}/g, '$1$1');

// Letter swaps after the first letter: fuk -> fku (catches fcuk), porn -> pron.
function swaps(word) {
  const out = [];
  for (let i = 1; i < word.length - 1; i++) out.push(word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2));
  return out;
}

// Each blocked word is compared in the form that keeps its double letters only if it has any.
function buildSets(words, endings, withSwaps = true) {
  const sets = { strict: new Set(), loose: new Set() };
  for (const word of words) {
    const sounded = soundAlike(word);
    const usesLoose = /(.)\1/.test(sounded);
    const squeeze = usesLoose ? loose : strict;
    const base = squeeze(sounded);
    const spellings = withSwaps ? [base, ...swaps(base)] : [base];
    const noVowels = base.replace(/[aeiou]/g, '');
    if (noVowels.length >= 4) spellings.push(noVowels);
    for (const spelling of spellings) {
      for (const ending of endings) sets[usesLoose ? 'loose' : 'strict'].add(squeeze(spelling + soundAlike(ending)));
    }
  }
  return sets;
}
const ANYWHERE_SETS = buildSets(ANYWHERE, ['']);
for (const [form, set] of Object.entries(buildSets(ANYWHERE_NO_SWAPS, [''], false))) for (const w of set) ANYWHERE_SETS[form].add(w);
const WHOLE_SETS = buildSets(WHOLE, ENDINGS);

// A lowercase l between capitals looks like a capital I (BlTCH), and a capital I after a lowercase
// letter looks like an l (sIut). Normal words aren't written that way, so only those letters are read the other way.
function lookalikeCase(name) {
  return name
    .replace(/(?<=[A-Z])l(?![a-z])|(?<![a-z])l(?=[A-Z])/g, 'i')
    .replace(/(?<=[a-z])I/g, 'l');
}

// Every reading of the name: 1 and | may be i or l, y may stand for i, * hides a vowel (c*nt).
function readings(name) {
  const swapped = lookalikeCase(name.normalize('NFKD').replace(/\p{M}/gu, ''));
  return swapped === name ? baseReadings(name) : [...baseReadings(name), ...baseReadings(swapped)];
}

function baseReadings(name) {
  const folded = name.normalize('NFKD').replace(/\p{M}/gu, '').replace(/\p{So}/gu, unbox).toLowerCase()
    .replace(/./gu, (c) => LOOKALIKE[c] || c).replace(/\|\\\|/g, 'n'); // |\| is an N
  const out = [];
  // A symbol inside a short word, after its first one or two letters, can also hide a letter (n/gg3r, sh-t,
  // f/ck): read it as * too. Only there, because elsewhere symbols join words (evan=MC^3, mc.enjoyer).
  const hidden = folded.replace(/(?<=(?:^|\s)[a-z0-9]{1,2})[^a-z0-9\s*@$!+|](?=[a-z0-9]{1,5}(?![a-z0-9]))/g, '*');
  for (const form of hidden === folded ? [folded] : [folded, hidden]) {
    for (const one of ['i', 'l']) {
      for (const vowel of form.includes('*') ? 'aeiou' : '*') {
        const plain = form.replace(/[1|]/g, one).replace(/\*/g, vowel).replace(/./g, (c) => LEET[c] || c);
        out.push(plain, plain.replace(/y/g, 'i'));
      }
    }
  }
  return out;
}

function containsBlocked(word, minLength = 0) {
  let w = word;
  for (const ok of ALLOWED) w = w.split(ok).join(' ');
  for (const [form, squeeze] of [['strict', strict], ['loose', loose]]) {
    const parts = w.split(' ').map((p) => squeeze(soundAlike(p)));
    for (const part of parts) for (const bad of ANYWHERE_SETS[form]) if (bad.length >= minLength && part.includes(bad)) return true;
  }
  return false;
}
// Blocked even when spread over several words (kill your self)
const PHRASES = ['killyourself', 'killurself'];

function isBlockedWhole(word) {
  return WHOLE_SETS.strict.has(strict(soundAlike(word))) || WHOLE_SETS.loose.has(loose(soundAlike(word)));
}

export function isOffensive(name) {
  if (/1488/.test(name)) return true;
  for (const reading of readings(name)) {
    if (/kkk/.test(reading.replace(/[^a-z]/g, ''))) return true;
    const words = reading.split(/[^a-z]+/).filter(Boolean);
    const candidates = [...words];
    // f u c k / f.u.c.k / fu ck: names split into short pieces are also checked joined together
    if (words.length > 1 && words.some((w) => w.length <= 2)) candidates.push(words.join(''));
    if (candidates.some(containsBlocked) || candidates.some(isBlockedWhole)) return true;
    // nig ger, sieg heil: a long blocked word split into two short pieces. Only long words (5+ letters)
    // and short pieces, because two normal words often spell a short one across the gap (Nina Asia).
    for (let i = 0; i + 1 < words.length; i++) {
      if (words[i].length <= 5 && words[i + 1].length <= 5 && containsBlocked(words[i] + words[i + 1], 5)) return true;
    }
    if (PHRASES.some((p) => words.join('').includes(p))) return true;
  }
  return false;
}

// Trim, drop invisible characters, collapse spaces.
export function cleanName(name) {
  return String(name ?? '').replace(/[\p{C}]/gu, '').replace(/\s+/g, ' ').trim();
}

// -> null when the name is fine, otherwise a message for the player
export function nameProblem(name) {
  const clean = cleanName(name);
  if (!clean) return 'Type a name first';
  if (clean.length > MAX_NAME) return `Names can be up to ${MAX_NAME} characters`;
  if (isOffensive(clean)) return 'That name isn\'t allowed. Pick a different one';
  return null;
}
