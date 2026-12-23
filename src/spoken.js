// Turn what a caller says (as transcribed by speech-to-text) into a comparable reference key.
//   "E K five six seven"              -> "EK567"
//   "echo kilo 567"                   -> "EK567"
//   "M B S double eight two one three" -> "MBS88213"
//   "C P fifty-five twenty-one"       -> "CP5521"
//   "trip one"                        -> "TR1P1" (canonical form, compared against canonical stored refs)
// Pure functions.

const NATO = {
  alpha: 'A', alfa: 'A', bravo: 'B', charlie: 'C', delta: 'D', echo: 'E', foxtrot: 'F', golf: 'G',
  hotel: 'H', india: 'I', juliet: 'J', juliett: 'J', kilo: 'K', lima: 'L', mike: 'M', november: 'N',
  oscar: 'O', papa: 'P', quebec: 'Q', romeo: 'R', sierra: 'S', tango: 'T', uniform: 'U', victor: 'V',
  whiskey: 'W', whisky: 'W', xray: 'X', 'x-ray': 'X', yankee: 'Y', zulu: 'Z',
};
const ONES = { zero: 0, oh: 0, nought: 0, nil: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const TEENS = { ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const SKIP = new Set(['dash', 'hyphen', 'dot', 'point', 'slash', 'space', 'uh', 'um', 'er', 'and']);
const REPEAT = { double: 2, triple: 3 };

// Read one "number group" starting at tokens[i]. Returns [digits, nextIndex] or null.
function readNumber(tokens, i) {
  const t = tokens[i];
  if (t in ONES) return [String(ONES[t]), i + 1];
  if (t in TEENS) return [String(TEENS[t]), i + 1];
  if (t in TENS) {
    const next = tokens[i + 1];
    if (next in ONES && ONES[next] > 0) return [String(TENS[t] + ONES[next]), i + 2];
    return [String(TENS[t]), i + 1];
  }
  return null;
}

// Converts spoken words to a compact upper-case string of letters and digits.
export function spokenToCompact(text) {
  const tokens = String(text || '')
    .toLowerCase()
    .replace(/(\D)-(?=\D)/g, '$1 ') // fifty-five -> fifty five, x-ray stays handled below
    .replace(/[.,/_:;#()'"!?]/g, ' ')
    .replace(/-/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  let out = '';
  for (let i = 0; i < tokens.length; ) {
    const t = tokens[i];
    if (SKIP.has(t)) { i++; continue; }
    if (t === 'x' && tokens[i + 1] === 'ray') { out += 'X'; i += 2; continue; }
    if (t in REPEAT && i + 1 < tokens.length) {
      const n = REPEAT[t];
      const num = readNumber(tokens, i + 1);
      if (num && num[0].length === 1) { out += num[0].repeat(n); i = num[1]; continue; }
      const nxt = tokens[i + 1];
      const letter = NATO[nxt] || (/^[a-z0-9]$/.test(nxt) ? nxt.toUpperCase() : null);
      if (letter) { out += letter.repeat(n); i += 2; continue; }
      i++;
      continue;
    }
    if (t === 'hundred') {
      // "five hundred sixty seven" -> 5 + 67; "five hundred" -> 500; "five hundred and two" -> 502
      let j = i + 1;
      while (tokens[j] === 'and') j++;
      const num = readNumber(tokens, j);
      if (num) { out += num[0].padStart(2, '0'); i = num[1]; } else { out += '00'; i++; }
      continue;
    }
    const num = readNumber(tokens, i);
    if (num) { out += num[0]; i = num[1]; continue; }
    if (NATO[t]) { out += NATO[t]; i++; continue; }
    out += t.toUpperCase().replace(/[^A-Z0-9]/g, '');
    i++;
  }
  return out;
}

// Canonical key for comparing references: O and 0, I and 1 are treated as the same character,
// because speech-to-text and people mix them up.
export function canonical(text) {
  return spokenToCompact(text).replace(/O/g, '0').replace(/I/g, '1');
}

// Digits only, for a fallback match ("five six seven" when the airline code was missed).
export function digitsOf(text) {
  return spokenToCompact(text).replace(/\D/g, '');
}

// Caller ID comparison: "+91 98450 12345" vs "+919845012345" vs "09845012345".
export function samePhone(a, b) {
  const da = String(a || '').replace(/\D/g, '');
  const db = String(b || '').replace(/\D/g, '');
  if (da.length < 8 || db.length < 8) return false;
  const n = Math.min(10, da.length, db.length);
  return da.slice(-n) === db.slice(-n);
}

// "+919845012345" -> "ending 2345", for reading back without saying the whole number.
export function phoneTail(phone) {
  const d = String(phone || '').replace(/\D/g, '');
  return d ? `ending ${d.slice(-4)}` : 'unknown';
}
