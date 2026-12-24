// Hebrew and Arabic among other words: read from right to left, Arabic letters joined. What a reader finds under the print is
// the text as it was written.

export const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
const MARK = /[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed]/;
const TURNED = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '«': '»', '»': '«', '<': '>', '>': '<' };
// each Arabic letter: where its forms begin (alone, last, first, middle), and how many it has
const FORMS = new Map([[0x621, 0xfe80, 1], [0x622, 0xfe81, 2], [0x623, 0xfe83, 2], [0x624, 0xfe85, 2], [0x625, 0xfe87, 2], [0x626, 0xfe89, 4], [0x627, 0xfe8d, 2], [0x628, 0xfe8f, 4], [0x629, 0xfe93, 2], [0x62a, 0xfe95, 4], [0x62b, 0xfe99, 4], [0x62c, 0xfe9d, 4], [0x62d, 0xfea1, 4], [0x62e, 0xfea5, 4], [0x62f, 0xfea9, 2], [0x630, 0xfeab, 2], [0x631, 0xfead, 2], [0x632, 0xfeaf, 2], [0x633, 0xfeb1, 4], [0x634, 0xfeb5, 4], [0x635, 0xfeb9, 4], [0x636, 0xfebd, 4], [0x637, 0xfec1, 4], [0x638, 0xfec5, 4], [0x639, 0xfec9, 4], [0x63a, 0xfecd, 4], [0x641, 0xfed1, 4], [0x642, 0xfed5, 4], [0x643, 0xfed9, 4], [0x644, 0xfedd, 4], [0x645, 0xfee1, 4], [0x646, 0xfee5, 4], [0x647, 0xfee9, 4], [0x648, 0xfeed, 2], [0x649, 0xfeef, 2], [0x64a, 0xfef1, 4], [0x67e, 0xfb56, 4], [0x686, 0xfb7a, 4], [0x698, 0xfb8a, 2], [0x6a9, 0xfb8e, 4], [0x6af, 0xfb92, 4], [0x6cc, 0xfbfc, 4]].map(([c, at, n]) => [c, [at, n]]));
const LAM = new Map([[0x622, 0xfef5], [0x623, 0xfef7], [0x625, 0xfef9], [0x627, 0xfefb]]);

/** A piece of text as it is seen: [{ c: the sign, says: what it stands for }] from left to right. */
export function seen(text) {
  // letters with their points
  const units = [];
  for (const c of text) {
    if (MARK.test(c) && units.length) units[units.length - 1].says += c;
    else units.push({ c, says: c });
  }
  // Arabic: its shape depends on the letters beside it
  const joins = (u) => u && FORMS.has(u.says.codePointAt(0)) && FORMS.get(u.says.codePointAt(0))[1] === 4;
  const joined = (u) => u && FORMS.has(u.says.codePointAt(0)) && FORMS.get(u.says.codePointAt(0))[1] > 1;
  const out = [];
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    const cp = u.says.codePointAt(0);
    const f = FORMS.get(cp);
    if (!f) {
      out.push({ c: TURNED[u.c] || u.c, says: u.says });
      continue;
    }
    const before = joins(units[i - 1]);
    const nx = units[i + 1];
    if (cp === 0x644 && nx && LAM.has(nx.says.codePointAt(0))) {
      out.push({ c: String.fromCodePoint(LAM.get(nx.says.codePointAt(0)) + (before ? 1 : 0)), says: u.says + nx.says });
      i++;
      continue;
    }
    const after = f[1] === 4 && joined(nx);
    const k = before && after ? 3 : after ? 2 : before && f[1] > 1 ? 1 : 0;
    out.push({ c: String.fromCodePoint(f[0] + k), says: u.says });
  }
  // from the right; numbers and Latin words in it keep their own way
  const turned = [];
  for (let i = out.length - 1; i >= 0; ) {
    if (/[\p{Script=Latin}\d]/u.test(out[i].c)) {
      let a = i;
      while (a > 0 && /[\p{Script=Latin}\d.,:/-]/u.test(out[a - 1].c)) a--;
      turned.push(...out.slice(a, i + 1).map((u) => ({ ...u, c: u.says })));
      i = a - 1;
    } else turned.push(out[i--]);
  }
  return turned;
}
