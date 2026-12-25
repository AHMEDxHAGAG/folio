// A plain text as a book. Whoever typed it left lines cut at seventy letters, underscores for italics, two hyphens for a
// dash, chapters marked by nothing but a few empty lines; or it is what a machine read off a scan, with the old pages' heads and
// numbers in it. This finds out what each piece was meant to be, and hands the compositor a story: { title, author, lang,
// blocks, notes, images … } (see epub.js for the same from an EPUB, md.js from Markdown).
//
// What it goes by, above all: would the next line's first word still have fitted on this one? In prose it never would, the
// line was full; where it would, the line was ended on purpose: verse, a list, an address.

import { I, B, SUP, LNUM } from './faces.js';
import { closeUp, gatherNotes, noEnd, noSmallPrint, oldPages, slanted, underscored } from './gather.js';
import { isMarkdown, readMd } from './md.js';
import { SPEAKS, asPlay, capitals, fromRows, markSpeakers } from './plays.js';
export { decodeText, noText } from './letterset.js';

const WORDS = {
  en: 'the and of to that was with his which not you have from this',
  de: 'und der die das nicht ist ich sich mit den ein auch dem war',
  fr: 'les des une est que qui dans pas pour vous elle avec sur',
  it: 'che di non una per con sono della più gli come era',
  es: 'que los las una por con para del como más pero había',
  la: 'et in est non ut cum quod ad qui sed quae esse atque enim',
};
/** { lang, greek (share of its letters) } */
export function tongue(text) {
  const s = text.length > 60000 ? text.slice(0, 20000) + text.slice(text.length >> 1, (text.length >> 1) + 20000) : text;
  const letters = (s.match(/\p{L}/gu) || []).length || 1;
  const greek = (s.match(/[\u0370-\u03ff\u1f00-\u1fff]/g) || []).length / letters;
  const han = (s.match(/[\u4e00-\u9fff]/g) || []).length / letters;
  if (han > 0.3) return { lang: 'zh', greek: 0, han };
  if (greek > 0.5) return { lang: /[\u1f00-\u1fff]/.test(s) ? 'grc' : 'el', greek };
  const count = new Map();
  for (const w of s.toLowerCase().match(/\p{L}+/gu) || []) count.set(w, (count.get(w) || 0) + 1);
  let best = 'en';
  let most = 0;
  for (const [l, ws] of Object.entries(WORDS)) {
    const list = ws.split(' ');
    const n = list.reduce((a, w) => a + (count.get(w) || 0), 0) / list.length;
    if (n > most) {
      most = n;
      best = l;
    }
  }
  // German as it was spelt before 1901
  if (best === 'de' && ((s.match(/\b(?:Th(?:eil|ür|al|at|ier|or)|thun|muß|daß|seyn?|gieb)/g) || []).length > 3)) best = 'de-1901';
  return { lang: best, greek, none: !most };
}

/** Straight quotes round, hyphens for dashes long, three points one sign. */
export function tidy(s, lang = 'en') {
  if (lang === 'zh') return s.replace(/[ \t]+/g, ' ').replace(/(?<=[\u3000-\u9fff\uff00-\uffef]) (?=[\u3000-\u9fff\uff00-\uffef])/g, '').replace(/\.{3,}|。{3,}/g, '……').replace(/"([^"\n]{0,400})"/g, '“$1”').replace(/`\s*([^`'\n]{1,120}?)\s*'/g, '‘$1’');
  const de = /^de/.test(lang);
  let t = s
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/(^|[^-])----(?!-)/g, '$1——')
    .replace(/\s*(?<!-)--(?!-)\s*/g, (m) => (de ? ' – ' : /^\s.*\s$/.test(m) ? ' — ' : '—'))
    .replace(/(?<=\p{L}\S*) - (?=\S*\p{L})/gu, de ? ' – ' : ' — ')
    .replace(/(?<![\d-])(\d{1,4})-(?=\d{1,4}(?![\d-]))/g, '$1–')
    .replace(/\. \. \.( \.)?/g, '…')
    .replace(/(?<!\.)\.\.\.\.?(?!\.)/g, '…');
  if (!/^fr/.test(lang)) t = t.replace(/(?<=[\p{L}\p{N}"'”“’)]) +(?=[,;:.!?](?:\s|$))/gu, '');
  return /["'`]/.test(t) ? quoted(t, lang) : t;
}

const STARTS = /[\s([{—–„“‘‚«»_*/\u2014-]/;
/** " and ' as a printer has them. Where nothing tells which way one faces, it closes what is open. */
export const quoted = (t, lang = 'en') => quotedSigns(t.replace(/``/g, '"').replace(/''/g, '"'), lang).join('');
/** The same, for each sign what becomes of it (so that text in pieces keeps its pieces). */
export function quotedSigns(t, lang = 'en') {
  const [o, c, o1, c1] = /^de/.test(lang) ? ['„', '“', '‚', '‘'] : /^fr/.test(lang) ? ['«\u202f', '\u202f»', '“', '”'] : ['“', '”', '‘', '’'];
  const out = [];
  let open = false;
  let single = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch !== '"' && ch !== "'") {
      out.push(ch);
      continue;
    }
    const a = i ? t[i - 1] : ' ';
    const z = i + 1 < t.length ? t[i + 1] : ' ';
    const starts = STARTS.test(a) || (a === "'" && STARTS.test(t[i - 2] || ' ')) || (a === '"' && STARTS.test(t[i - 2] || ' '));
    const ends = /[\s)\]}.,;:!?—–_*]/.test(z);
    if (ch === "'") {
      if (/[\p{L}\d]/u.test(a) && /\p{L}/u.test(z)) out.push('’');
      else if (starts && !ends) {
        // (’tis, ’em, ’89: something left out, not a quotation)
        if (/^(?:em|tis|twas|twere|twill|til|till|cause|bout|round|gainst|neath|ere|way|\d\ds?)\b/i.test(t.slice(i + 1)) || (!/^de|^en/.test(lang) && !t.slice(i + 1).includes("'"))) out.push('’');
        else out.push(o1), (single = true);
      } else if (single && !/[\p{L}\d]/u.test(z)) out.push(c1), (single = false);
      else out.push('’');
      continue;
    }
    const opening = starts && !ends ? true : ends && !starts ? false : !open;
    // (“schon vergeben,"antwortete”: the space was forgotten)
    out.push((opening && !starts && /[\p{L},;.!?]/u.test(a) ? ' ' : '') + (opening ? o : c) + (!opening && /\p{L}/u.test(z) && !starts ? ' ' : ''));
    open = opening;
  }
  return out;
}

/** The marks typists used, as runs: _italics_, *bold* or =bold=, {17} for the pages of an older edition. */
export function inline(s) {
  const runs = [];
  const push = (t, st = 0) => t && runs.push({ t, s: st });
  const re = /(?<![\p{L}\d*=&#])(\*\*?|=|&|#)(?=[\p{L}“„"'‘\d(])([^*=&#\n]{1,1500}?)(?<=[\p{L}.,;:!?”“"'’\d)])\1(?![\p{L}*=&#\d])|\{(\d{1,4}[a-f]?|[IVXLC]+)\} ?/gu;
  let at = 0;
  for (const m of s.matchAll(re)) {
    push(s.slice(at, m.index));
    if (m[3]) runs.push({ t: m[3], s: SUP | LNUM, sec: 1 }, { t: '\u2009', s: 0, sec: 1 });
    else push(m[2], m[1] === '#' ? 0 : B);
    at = m.index + m[0].length;
  }
  push(s.slice(at));
  const out = underscored(runs);
  return out.length ? out : [{ t: '', s: 0 }];
}

const NUMBER = '(?:[IVXLCDM]+|\\d{1,3}|[Oo]ne|[Tt]wo|[Tt]hree|[Ff]our|[Ff]ive|[Ss]ix|[Ss]even|[Ee]ight|[Nn]ine|[Tt]en|FIRST|SECOND|THIRD|FOURTH|THE \\w+|[A-ZÄÖÜ][\\p{L}-]{2,12})';
const PART = new RegExp(`^(?:BOOK|PART|VOLUME|ACT|Book|Part|Volume|Act|BUCH|TEIL|THEIL|Buch|Teil|Theil|Band|LIVRE|PARTIE|TOME|Livre|Partie|LIBER|Liber|LIBRO|PARTE|Libro|Parte|ACTE|Acte|AKT|Akt|ATTO|Atto|ACTO|Acto|JORNADA|Jornada|(?:Erste[rs]?|Zweite[rs]?|Dritte[rs]?|Vierte[rs]?|Fünfte[rs]?) (?:Buch|Teil|Theil|Band)|ΒΙΒΛΙΟΝ)\\b.{0,60}$`, 'u');
const CHAPTER = new RegExp(`^(?:CHAPTER|Chapter|CHAP\\.|Chap\\.|SCENE|Scene|SCÈNE|Scène|SZENE|Szene|SCENA|Scena|ESCENA|Escena|CANTO|Canto|LETTER|Letter|KAPITEL|Kapitel|CAPITEL|Capitel|CHAPITRE|Chapitre|CAPITOLO|Capitolo|CAPÍTULO|Capítulo|CAPUT|Caput|§)\\s*${NUMBER}\\b.{0,90}$`, 'u');
const ORDINAL = /^\p{Lu}\p{L}+(?:te[rs]?|ième|ier|ière) (?:Kapitel|Capitel|Aufzug|Auftritt|Akt|Act|Acte|S[cz]ene|Scène|Bild|Brief|Gesang|Abschnitt|Tableau)\b.{0,70}$/u;
const NUMERAL = /^(?:[IVXLC]+|\d{1,3})\.?$/;
const HANHEAD = /^(?:第[〇零一二三四五六七八九十百千兩\d]+[章回節节卷部篇集折幕]|卷[〇零一二三四五六七八九十百上中下\d]+|[序跋]|序言|前言|自序|後記|后记|引子|楔子|尾聲|尾声|附錄|附录)(?:[\s:：.、]|$)?.{0,40}$/u;
const HANPART = /^(?:第[〇零一二三四五六七八九十百千兩\d]+[卷部集]|[上中下][卷部編编])/u;
const SOLO = /^(?:PREFACE|INTRODUCTION|CONCLUSION|EPILOGUE|PROLOGUE|APPENDIX|FOREWORD|AFTERWORD|DEDICATION|INDEX|NOTES?|CONTENTS|VORWORT|EINLEITUNG|NACHWORT|INHALT|ANHANG|SCHLUSS|PRÉFACE|AVANT-PROPOS|PRAEFATIO|Preface|Introduction|Conclusion|Epilogue|Prologue|Appendix|Foreword|Afterword|Contents|Vorwort|Einleitung|Nachwort|Inhalt|Anhang|Préface|Praefatio)\b.{0,40}$/u;
const BREAK = /^\s*(?:(?:[*•·—–=~#_-]\s*){3,}|\[?[=_~-]{4,}\]?|\*|⁂|§|oOo)\s*$/;

const capsShare = (s) => {
  const l = s.match(/\p{L}/gu) || [];
  return l.length ? l.filter((c) => c !== c.toLowerCase()).length / l.length : 0;
};
const median = (a) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0);

const norm = (x) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const plain = (x) => x.lines.map((l) => l.trim()).join(' ').replace(/\s+/g, ' ');
const firstWord = (l) => (l.trim().match(/^\S+/) || [''])[0].length;

/** Of its lines but the last: how many could have taken the next one's first word too, if they had been w long? */
function free(lines, w) {
  if (lines.length < 2) return 0;
  let n = 0;
  for (let i = 0; i + 1 < lines.length; i++) if (lines[i].length + 1 + firstWord(lines[i + 1]) <= w) n++;
  return n / (lines.length - 1);
}

/** What Project Gutenberg says before and after a text. */
function gutenberg(s, story) {
  const start = s.search(/^\*\*\* ?START OF (?:THE|THIS) PROJECT GUTENBERG.*$/im);
  if (start >= 0) {
    const head = s.slice(0, start);
    const get = (k) => (head.match(new RegExp(`^${k}:[ \\t]*(.+(?:\\n[ \\t]+\\S.*)*)`, 'im')) || [])[1]?.replace(/\s+/g, ' ').trim();
    story.title = quoted(get('Title') || '');
    const who = get('Author') || '';
    story.author = /^(?:unknown|anonymous|various)$/i.test(who) ? '' : who;
    const tr = get('Translator');
    if (tr) story.others.push(tr);
    s = s.slice(s.indexOf('\n', start) + 1);
    const end = s.search(/^\*\*\* ?END OF (?:THE|THIS) PROJECT GUTENBERG|^End of (?:the )?Project Gutenberg/im);
    if (end >= 0) s = s.slice(0, end);
    s = s.replace(/^\s*(?:Produced by|E-text prepared|Transcribed|This e-?book was produced|Updated edition) [\s\S]{0,500}?\n\s*\n/i, '\n');
  }
  return s.replace(/^\s*\*\*\* ?END OF (?:THE|THIS) PROJECT GUTENBERG[\s\S]*$/im, '\n').replace(/^\s*End of (?:the )?Project Gutenberg[\s\S]*$/im, '\n');
}

/** What a file says of itself at its head, a line each: “Title: …”; and Eulogikon's, which has a form of its own. */
function itself(s, story) {
  const eul = s.match(/^\s*(.+)\n(?:(.+)\n)?by (.+)\neul_wid:.*\n([\s\S]*?)\nText\n-{3,}\n/);
  if (eul) {
    story.title = eul[1].trim();
    if (eul[2]) story.subtitle = eul[2].trim();
    story.author = eul[3].trim();
    const about = eul[4].split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter((p) => p && !/^(?:Period|Dialect|Domain|Format|Genre) /.test(p));
    s = s.slice(eul[0].length);
    const end = s.search(/\n[—–-]\nCanonical:/);
    if (end >= 0) s = s.slice(0, end);
    story.rights = [...about, 'Text: Eulogikon, public domain'];
    story.told = true;
    return s;
  }
  const top = s.match(/^\s*(?:---\n)?((?:(?:title|author|editor|subtitle|language|lang|year|date|translator|publisher|titel|autor|untertitel|sprache|jahr)\s*:.*\n)+)(?:---\n)?/i);
  if (!top) return s;
  for (const l of top[1].trim().split('\n')) {
    const [, k, v] = l.match(/^\s*(\w+)\s*:\s*(.*)$/);
    const val = v.trim().replace(/^["'](.*)["']$/, '$1');
    if (!val) {
      if (/^aut/i.test(k)) story.nobody = true;
      continue;
    }
    if (/^tit/i.test(k)) story.title = val;
    else if (/^aut/i.test(k)) story.author = val;
    else if (/^(sub|unt)/i.test(k)) story.subtitle = val;
    else if (/^(year|date|jahr)/i.test(k)) story.year = +(val.match(/\d{4}/) || [0])[0];
    else if (/^(tran|edi)/i.test(k)) story.others.push(val);
    else if (/^pub/i.test(k)) story.publisher = val;
  }
  story.told = !!story.title;
  return s.slice(top[0].length);
}

/**
 * “12.3⇥text”: where each line stands in the edition it is quoted by, in a column of its own. Verse gets its count beside it,
 * prose small figures where a new section begins.
 */
function byReference(lines, story) {
  // (a name on a line of its own, without a reference, is who speaks)
  const name = (l) => /^\s*[〈⟨<[]?\p{Lu}[\p{Lu}\p{M} .,'’΄〉⟩>\]]{1,40}(?:\s*\([^()]*\))?\s*$/u.test(l) && /\p{Lu}\p{M}*\p{Lu}/u.test(l);
  const rows = lines.filter((l) => l.trim() && !name(l)).map((l) => l.match(/^([^\t]{1,32})\t+(.*)$/));
  if (rows.length < 8 || rows.filter(Boolean).length < 0.7 * rows.length) return null;
  const list = lines.map((l) => l.match(/^([^\t]{1,32})\t+(.*)$/) || [l, '', l]).map(([, ref, t]) => ({ ref: ref.trim(), t: t.trim() })).filter((r) => r.t || r.ref);
  const lens = list.map((r) => r.t.length).sort((a, b) => a - b);
  const verse = lens[Math.floor(lens.length * 0.9)] < 75 || !!story.inVerse;
  if (verse) return fromRows(list, inline, story);
  // (what all references begin with says nothing)
  const same = list[1].ref.match(/^[^\d]*/)[0];
  const cut = same && list.filter((r) => r.ref.startsWith(same)).length > 0.8 * list.length ? same.length : 0;
  const out = [];
  let last = '';
  let who = '';
  for (const { ref, t } of list) {
    const r = ref.slice(cut);
    const m = t.match(/^\[(\p{L}{1,12}\.?)\]\s*(.*)$/u);
    const runs = [];
    if (r && r !== last) runs.push({ t: r.replace(/^(\d+)\.([a-e])\b/, '$1$2'), s: SUP | LNUM, sec: 1 }, { t: '\u2009', s: 0, sec: 1 });
    last = r;
    if (m) {
      runs.push({ t: m[1].replace(/\.$/, '') + '. ', s: B });
      who = m[1];
    }
    runs.push(...inline(m ? m[2] : t));
    const before = out[out.length - 1];
    // (a section that goes on in the middle of a sentence)
    if (before && before.k === 'p' && !m && !/[.!?;·:»”"]\s*$/.test(before.runs[before.runs.length - 1].t || '') && !who) before.runs.push({ t: ' ', s: 0 }, ...runs);
    else out.push({ k: 'p', runs });
  }
  return out;
}

const hanHead = (l) => l.trim().length < 46 && HANHEAD.test(l.trim()) && !/[，。；！？．]$/.test(l.trim());

/** Set in, and so are the lines after it: no new paragraph, but what hangs under the line before. */
const hanging = (lines, n, inset, g) => {
  if (/^\s*\[(?:\d{1,3}|[a-z*†‡]|Footnote)/.test(g.lines[0])) return true;
  const nx = lines[n + 1] || '';
  return nx.trim() ? nx.match(/^ */)[0].length >= inset : g.lines.length === 1 && /^\s*(?:\[|\d{1,3}[.)]|[*•-] )/.test(g.lines[0]);
};

/** The lines in groups, as empty lines (or a first line set in) part them. */
function grouped(lines) {
  const full = lines.filter((l) => l.trim());
  const lens = full.map((l) => l.length).sort((a, b) => a - b);
  const long = lens[Math.floor(lens.length * 0.92)] || 70;
  const single = long > 118; // (a paragraph to a line)
  const blanks = 1 - full.length / Math.max(1, lines.length);
  // an empty line after every line: then two of them part paragraphs
  let runsOf1 = 0;
  let parts = 0;
  for (let i = 0; i < lines.length; ) {
    if (!lines[i].trim()) {
      i++;
      continue;
    }
    let k = i;
    while (k < lines.length && lines[k].trim()) k++;
    parts++;
    if (k - i === 1) runsOf1++;
    i = k;
  }
  const spread = !single && parts > 12 && runsOf1 > 0.95 * parts && full.filter((l) => l.length > long * 0.8 && !/[.!?:;”"’'»)]\s*$/.test(l)).length > 0.35 * full.length;
  const noted = full.filter((l) => /^\s*\[(?:\d{1,3}|Footnote[^\]]*)[\]:]\s*\S/.test(l)).length > 2; // (notes one under the other)
  const groups = [];
  let g = null;
  let gap = 9;
  for (let n = 0; n < lines.length; n++) {
    const l = lines[n];
    if (!l.trim()) {
      gap++;
      if (!spread || gap > 1) g = null;
      continue;
    }
    const inset = l.match(/^[ \u3000]*/)[0].length;
    let fresh = false;
    if (g) {
      const prev = g.lines[g.lines.length - 1];
      if (hanHead(l) || hanHead(prev) || (noted && /^\s*\[(?:\d{1,3}|Footnote[^\]]*)[\]:]\s*\S/.test(l))) fresh = true;
      else if (single) fresh = l.length > 100 || prev.length > 100;
      else if (/^\u3000{2}/.test(l)) fresh = true;
      else if (blanks < 0.06) fresh = (inset > g.inset && inset - g.inset < 9 && inset > prev.match(/^ */)[0].length && !hanging(lines, n, inset, g)) || (inset === g.inset && prev.length + 1 + firstWord(l) < long * 0.86 && /[.!?:”"»]\s*$/.test(prev));
    }
    if (!g || fresh) groups.push((g = { lines: [], gap: g ? 0 : gap, inset }));
    g.lines.push(l);
    g.inset = g.lines.length === 1 ? inset : Math.min(g.inset, inset);
    gap = 0;
  }
  // (the count of an edition's lines, on a line of its own)
  for (const x of groups) if (x.lines.length > 4) x.lines = x.lines.filter((l) => !/^\s*\d{1,3}\s*$/.test(l) || +l % 5);
  return { groups, single, blanks };
}

/** What a scanner read with the text: the head and the number of every page. Gone, and paragraphs they cut are whole again. */
function unpaged(groups) {
  const one = (x) => x.lines.length === 1 && x.lines[0].trim().length < 64;
  const bare = (x) => /^\W*\d{1,4}\W*$/.test(x.lines[0]);
  const key = (x) => norm(x.lines[0].replace(/[\dIlo«°]*\d[\dIlo«°]*/g, ' ')).replace(/\b\p{L}\b/gu, '').replace(/\s+/g, ' ').trim();
  const count = new Map();
  let numbers = 0;
  for (const x of groups) {
    if (!one(x)) continue;
    if (bare(x)) numbers++;
    else if (/\d/.test(x.lines[0]) && (!(CHAPTER.test(x.lines[0].trim()) || PART.test(x.lines[0].trim())) || /[a-z]\s+\d{1,3}\W*$/i.test(x.lines[0]))) {
      const k = key(x);
      if (k.length > 2) count.set(k, (count.get(k) || 0) + 1);
    }
  }
  const heads = [...count].filter(([, n]) => n > 3);
  const total = heads.reduce((n, [, m]) => n + m, 0);
  const paged = (numbers > 25 && numbers > groups.length * 0.03) || total > 40;
  if (!paged) return { groups, paged: false };
  const often = new Set(heads.map(([k]) => k));
  // (“CHAP. I   THE MEDITERRANEAN AREA   19”: a head too, however often it comes)
  const numbered = (x) => /^\W*\d{1,3}\s{1,}\p{Lu}{4,}|\p{Lu}{4,}[^\p{Ll}]*\s\d{1,3}\W*$/u.test(x.lines[0].trim());
  const out = [];
  let cut = false;
  for (const x of groups) {
    if (one(x) && (bare(x) || numbered(x) || (often.has(key(x)) && (/\d/.test(x.lines[0]) || count.get(key(x)) > 7)))) {
      cut = true;
      continue;
    }
    const last = out[out.length - 1];
    if (cut && last && /[\p{Ll},;-]\s*$/u.test(last.lines[last.lines.length - 1]) && /^\s*\p{Ll}/u.test(x.lines[0])) last.lines.push(...x.lines);
    else out.push(x);
    cut = false;
  }
  return { groups: out, paged: true };
}

/** Columns made with spaces, or with + and |: a table's rows. */
function tableOf(lines) {
  if (lines.length < 3) return null;
  if (/^\s*[+|]/.test(lines[0])) {
    const rows = lines.filter((l) => /^\s*\|/.test(l)).map((l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
    if (rows.length > 1 && rows.every((r) => r.length === rows[0].length) && rows[0].length > 1) return rows;
  }
  const cells = lines.map((l) => l.trim().split(/ {3,}|(?<=\d) {2,}(?=\S)/).map((c) => c.trim()));
  const n = cells.map((c) => c.length).sort((a, b) => a - b)[cells.length >> 1];
  if (n < 2 || n > 9 || cells.filter((c) => c.length === n).length < 0.8 * cells.length) return null;
  // (verse with its count at the end of every fifth line is none)
  if (n === 2 && cells.filter((c) => /^\d+$/.test(c[1] || '')).length < 0.6 * cells.length && cells.some((c) => /^\d+$/.test(c[1] || ''))) return null;
  return cells.map((c) => (c.length < n ? [...Array(n - c.length).fill(''), ...c] : c.length > n ? [...c.slice(0, n - 1), c.slice(n - 1).join(' ')] : c));
}

/**
 * A list of what is in the book, at its beginning: Folio makes its own, but the names in it say which lines are headings.
 * Returns { from, to (groups), heads: Map(group → level) } or null.
 */
function contentsOf(groups, from) {
  const short = (l) => l.trim().length < 100;
  const name = (l) => norm(l.replace(/(?:[ .·…]{3,}|\s{2,})[\divxlc]+\s*$/i, '').replace(/^\s*[\divxlc]+\s{2,}/i, ''));
  const alone = new Map(); // what stands in a group of its own → where
  groups.forEach((x, i) => {
    if (x.lines.length > 3) return;
    const k = norm(plain(x));
    if (k && k.length < 120) alone.set(k, [...(alone.get(k) || []), i]);
  });
  const lists = [];
  for (let i = from; i < Math.min(groups.length, from + 60) && lists.length < 3; i++) {
    const x = groups[i];
    const said = norm(x.lines[0].replace(/[\s.]+[\divxlc]+\s*$/i, ''));
    const marked = /^(?:(?:table of |the )?contents?(?: page)?|inhalt(?:sverzeichnis|sübersicht)?|table des mati[eè]res(?: .*)?|table|indice|índice|index capitum|περιεχόμενα|περιεχομενα|目錄|目录)$/.test(said) && x.lines[0].trim().length < 40;
    // (or a heap of short lines, most of which come again later, each by itself)
    const again = !marked && x.lines.length > 5 && x.lines.every(short) && x.lines.filter((l) => (alone.get(norm(l)) || []).some((q) => q > i)).length > 0.5 * x.lines.length;
    const plates = /^(?:list of |the )?(?:illustrations|plates|figures|maps)\b/.test(said) && x.lines[0].trim().length < 60;
    if (!marked && !again && !plates) continue;
    let e = i;
    const names = [];
    const seen = new Set();
    let pages = 0;
    let far = 0; // (the widest gap inside it)
    const later = (y, e) => y.lines.filter((l) => (alone.get(norm(l)) || []).some((q) => q > e)).length > 0.4 * y.lines.length || (alone.get(norm(plain(y))) || []).some((q) => q > e);
    for (; e < groups.length; e++) {
      const y = groups[e];
      const ls = e === i && (marked || plates) ? y.lines.slice(1) : y.lines;
      if (!ls.length) continue;
      const joined = plain({ lines: ls });
      const flow = ls.length > 2 && ls.join('').length / ls.length > 55 && !/\d\s*$/.test(ls[0]);
      const k = name(joined);
      if (/^page$/i.test(joined.trim())) continue;
      // (its first name for the second time; or, after a wider gap, something that never comes again)
      if (e > i + 1 && names.length > 3 && (k === names[0].k || (k.length > 8 && names[0].k.startsWith(k)))) break;
      if (e > i + 1 && names.length > 2 && y.gap > Math.max(2, far) && !later(y, e)) break;
      if (names.length && y.gap < 6) far = Math.max(far, names.length < 5 || later(y, e) ? y.gap : 0);
      if (ls.some((l) => l.trim().length > 118) || flow || (ls.length < 3 && joined.length > 150)) break;
      // the first of them for the second time, and a text after it: the book begins
      if (e > i && names.length && (seen.has(k) || [...seen].some((q) => q.length > 8 && k.length > 5 && q.startsWith(k)) || (names[0] && k && k === names[0].k)) && groups.slice(e + 1, e + 5).some((z) => z.lines.length > 2 || plain(z).length > 130)) break;
      if (plates && e > i && !/\d\s*$/.test(joined) && ls.length < 3) break;
      if (BREAK.test(joined)) continue;
      // (a long entry goes on in a second line)
      let prev = null;
      for (const l of ls) {
        if (/\s[\divxlc]+\s*$/i.test(l)) pages++;
        const q = name(l);
        if (!q || /^page$/.test(q)) continue;
        if (ls.length < 3 && prev && /^\s*\p{Ll}/u.test(l)) {
          prev.k = norm(prev.k + ' ' + q);
          continue;
        }
        prev = { k: q, t: l.trim(), inset: l.match(/^ */)[0].length };
        names.push(prev);
      }
      for (const q of names.slice(-ls.length)) seen.add(q.k);
      if (e - i > 700) break;
    }
    if (names.length > 1) lists.push({ from: i, to: e, names: plates ? [] : names, plates, pages });
    i = Math.max(i, e - 1);
  }
  if (!lists.length) return null;
  const heads = new Map();
  const least = (ns) => Math.min(...ns.map((n) => n.inset));
  for (const list of lists) {
    let at = list.to;
    const low = list.names.length ? least(list.names) : 0;
    for (const n of list.names) {
      if (n.k.length < 1) continue;
      let hit = -1;
      for (let q = at; q < groups.length; q++) {
        const x = groups[q];
        if (x.lines.length > 4) continue;
        const k = norm(plain(x));
        if (!k) continue;
        if (k === n.k || (n.k.length > 9 && k.startsWith(n.k) && k.length < n.k.length + 60 && x.gap > 1 && !/\d\W*$/.test(plain(x))) || (k.length > 9 && n.k.startsWith(k) && x.lines.length < 3 && x.gap > 1) || (n.k.length > 14 && k.length > 14 && k.slice(0, 14) === n.k.slice(0, 14) && k.length < 140)) {
          hit = q;
          break;
        }
      }
      if (hit < 0) continue;
      heads.set(hit, PART.test(n.t) ? 1 : n.inset > low + 1 ? 3 : 2);
      at = hit + 1;
    }
  }
  const sure = lists.filter((l) => l.plates || heads.size > 2 || l.pages > 0.5 * l.names.length || l.names.length < 60);
  return sure.length ? { lists: sure, heads } : null;
}

/** Words cut at a line's end go together again; “steam-/ship” keeps its hyphen if the text writes it so elsewhere. */
function joiner(s, lang) {
  const whole = new Map();
  const both = new Set();
  for (const m of s.matchAll(/(?<![\p{L}\p{M}-])[\p{L}\p{M}]{2,}(?![\p{L}\p{M}-])/gu)) {
    const w = m[0].toLowerCase();
    whole.set(w, (whole.get(w) || 0) + 1);
  }
  for (const m of s.matchAll(/(?<=[\p{L}\p{M}])-(?=[\p{L}\p{M}])/gu)) {
    const w = (s.slice(Math.max(0, m.index - 40), m.index).match(/[\p{L}\p{M}]+$/u) || [''])[0] + '-' + s.slice(m.index + 1, m.index + 41).match(/^[\p{L}\p{M}]+/u)[0];
    both.add(w.toLowerCase());
  }
  const de = /^de/.test(lang);
  const end = /([\p{L}\p{M}]+(?:-[\p{L}\p{M}]+)*)-$/u;
  const join = (a, b) => {
    if (!/[-—–]$/.test(a)) return a + ' ' + b;
    const [x, y] = [a.slice(-90).match(end), b.slice(0, 90).match(/^[\p{L}\p{M}]+/u)];
    if (!x || !y || /--$/.test(a)) return /[-—–]$/.test(a) && !/\s[-—–]$/.test(a) ? a + b : a + ' ' + b;
    const [l, r] = [x[1].toLowerCase(), y[0].toLowerCase()];
    // “Vor- und Nachteile”
    if (/^(?:und|oder|bzw|bis|sowie|and|or|to|et|ou|och|en|of)$/.test(r) && y[0] === r) return a + ' ' + b;
    if (both.has(`${l}-${r}`)) return a + b;
    if (/^\p{Lu}/u.test(y[0]) && !/^\p{Lu}+$/u.test(x[1])) return a + b;
    if (whole.has(l + r)) return a.slice(0, -1) + b;
    if (/^fr/.test(lang) && /^(?:je|tu|il|elle|on|nous|vous|ils|elles|ce|ci|là|la|le|les|lui|leur|moi|toi|y|en|même|mêmes|être|t)$/.test(r)) return a + b;
    if (!de && l.length > 2 && r.length > 2 && (whole.get(l) || 0) > 1 && (whole.get(r) || 0) > 1) return a + b;
    return a.slice(0, -1) + b;
  };
  return (lines, han) => {
    const out = [];
    let t = lines[0];
    for (const l of lines.slice(1)) {
      if (han) out.push(t), (t = l);
      else {
        const j = join(t, l);
        // (kept short: a paragraph may have fifty thousand lines)
        const cut = j.length > 400 ? j.lastIndexOf(' ', j.length - 80) : -1;
        if (cut > 0) out.push(j.slice(0, cut + 1)), (t = j.slice(cut + 1));
        else t = j;
      }
    }
    out.push(t);
    return out.join('');
  };
}

/** The story in a plain text. name: the file's, if the text doesn't say its title. */
export function readTxt(raw, name = '') {
  let s = raw.replace(/^\ufeff/, '').replace(/\r\n?|[\u2028\u2029\u0085]/g, '\n').replace(/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/g, '').normalize('NFC');
  const story = { title: '', author: '', lang: '', year: 0, blocks: [], notes: new Map(), images: new Map(), others: [], rights: [] };
  s = gutenberg(s, story);
  // (“Title: …” at its head is no Markdown, but is said there too)
  if (isMarkdown(s, name)) return readMd(/^\s*title:/i.test(s) ? itself(s, story) : s, name, story);
  story.inVerse = /^format:?\s+verse\s*$/im.test(s.slice(0, 3000));
  s = itself(s, story);
  // pictures that are not here; a chapter's name may stand in their brackets
  s = s.replace(/^[ \t]*\[\s*(?:Illustration|Blank Page|Decoration|Picture|Frontispiece)\b((?:[^[\]]|\[[^[\]]*\]){0,1500})\]/gim, (m, t) => (t.split('\n').map((l) => l.replace(/[.\s]+$/, '').trim()).find((l) => CHAPTER.test(l) || PART.test(l)) || ''));
  s = s.replace(/^[ \t]*\/\*(?: ?[A-Z]{3,})?|\*\/[ \t]*$/gm, '').replace(/\[ln_\d+\]/g, ' | ').replace(/\[para\]/g, '');
  s = s.replace(/\[(?:pg|p\.|Pg|page) ?[\divxlc]+\]|\{\d{1,4}\}(?=\s*\n)/g, '').replace(/\f/g, '\n\n\n');
  // (two spaces between all words: how some scanners write)
  if ((s.match(/\S {2,3}(?=\S)/g) || []).length > (s.match(/\S (?=\S)/g) || []).length) s = s.replace(/(\S) {2,}(?=\S)/g, '$1 ');
  const t = tongue(s);
  story.lang = t.lang;
  story.greek = t.greek;
  story.han = !!t.han;

  let lines = s.split('\n').map((l) => l.replace(/\s+$/, ''));
  const quoted1 = byReference(lines, story);
  if (quoted1) {
    story.blocks = quoted1;
    if (!story.title) story.title = nameOf(name);
    return done(story);
  }
  lines = lines.map((l) => l.replace(/\t/g, '    '));
  // (“~Franz.~”: letters set wide, as German books stress a word)
  if (lines.filter((l) => /~[^~\s][^~]*~/.test(l)).length > 8) lines = lines.map((l) => l.replace(/~([^~\s](?:[^~]*[^~\s])?)~/g, '_$1_'));
  // (a play: every speaker on a line of his own, with a mark before it)
  const marked = story.han ? null : markSpeakers(lines);
  if (marked) lines = marked;
  const first = grouped(lines);
  const { single, blanks } = first;
  const { groups, paged } = unpaged(first.groups);
  const usual = median(groups.slice(1).map((x) => x.gap).filter((x) => x > 0)) || 1;

  // how wide the typist's lines were, if there is prose in it
  const own = (ls) => Math.max(...ls.map((l) => l.length));
  const full = groups.map((x) => (x.lines.length > 4 && free(x.lines, own(x.lines) - 1) < 0.21 && own(x.lines) > 44 ? own(x.lines) : 0));
  const proses = full.filter(Boolean);
  const W = single ? 0 : proses.length > 1 || (proses.length && groups.length < 30) ? [...proses].sort((a, b) => a - b)[Math.floor(proses.length * 0.6)] : 0;
  const wide = W || Math.max(40, [...groups.flatMap((x) => x.lines.map((l) => l.length))].sort((a, b) => a - b)[Math.floor(lines.filter((l) => l.trim()).length * 0.97)] || 70);
  // (and in this part of it: notes are often set wider than the text)
  const near = (i) => {
    if (!W) return 0;
    const l = [];
    for (let d = 1; d < 40 && l.length < 7; d++) for (const q of [i - d, i + d]) if (full[q]) l.push(full[q]);
    return l.length > 2 ? Math.min(W, median(l)) : W;
  };
  /** Lines ended on purpose? 1: yes, 0: no, ½: can't be told by themselves. */
  const ended = (ls, i) => {
    if (ls.length < 2 || story.han) return 0;
    if (ls.some((l, k) => k + 1 < ls.length && /\p{Ll}[-¬]$/u.test(l) && /^\s*\p{Ll}/u.test(ls[k + 1]))) return 0; // (a word cut in two)
    // (long verses that go on, set in, on a second line)
    const insets = ls.map((l) => l.match(/^ */)[0].length);
    const least = Math.min(...insets);
    const starts = ls.filter((l, k) => insets[k] < least + 2);
    if (insets[0] < least + 2 && starts.length > 1 && starts.length < ls.length && insets.every((q) => q < least + 2 || q > least + 2) && starts.every((l) => /^\s*[„“"‘'(\[_—-]*\p{Lu}/u.test(l)) && ls.every((l, k) => insets[k] < least + 2 || ls[k - 1].length > 0.72 * wide)) return 1;
    const most = own(ls);
    const caps = ls.slice(1).filter((l) => /^\s*[„“"‘'(\[_—-]*[\p{Lu}\p{N}]/u.test(l)).length / (ls.length - 1);
    const w = near(i);
    if (w) {
      if (free(ls, w - 1) < 0.5) return 0;
      if (caps >= 0.8) return 1;
      if (ls.length > 3) return free(ls, most - 1) >= (caps > 0.3 ? 0.35 : 0.5) || most < 0.66 * w ? 1 : 0;
      return most < 0.66 * w ? 1 : 0.5;
    }
    if (most > 100) return 0;
    return caps >= 0.7 || free(ls, most - 1) >= 0.2 || most < 66 ? 1 : 0.5;
  };

  const talks = marked ? (x) => x.lines[0].startsWith(SPEAKS) : null;
  const list = contentsOf(groups, 0);
  const said = new Set(); // groups that are the list
  if (list) for (const l of list.lists) for (let i = l.from; i < l.to; i++) said.add(i);
  const named = list && list.heads.size > 2 ? list.heads : null;
  const isHead = (x, i) => {
    if (said.has(i)) return 0;
    if (named && named.has(i)) return named.get(i);
    if (x.lines.length > 1 && x.lines.length < 5 && !story.han && x.lines.every((l) => l.trim().length < 76)) {
      const by = x.lines.map((l) => l.trim()).find((l) => PART.test(l) || CHAPTER.test(l) || ORDINAL.test(l));
      if (by && !(talks && talks(x))) return PART.test(by) ? 1 : 2;
    }
    if (x.lines.length > 3) return 0;
    const one = plain(x);
    if (one.length > 110 || BREAK.test(one)) return 0;
    if (story.han) return one.length < 46 && HANHEAD.test(one) && !/[，。；！？]$/.test(one) ? (HANPART.test(one) ? 1 : 2) : x.lines.length === 1 && one.length < 22 && !/[，。；：！？、」]/.test(one) && groups[i + 1] && plain(groups[i + 1]).length > 40 ? 3 : 0;
    if (talks && talks(x)) return 0;
    if (PART.test(one) && !/[,;]$/.test(one)) return 1;
    if (CHAPTER.test(one) || ORDINAL.test(one)) return 2;
    if (paged) return SOLO.test(one) && x.lines.length === 1 ? 2 : 0;
    if (NUMERAL.test(one) && (x.gap > usual || !single)) return 2;
    if (SOLO.test(one) && x.lines.length === 1) return 2;
    if (/[.,;:]$/.test(one) && !/^\p{Lu}+[\p{Lu}\s]*\.$/u.test(one)) return 0;
    const apart = x.gap > usual && x.gap >= 2;
    // (with a list of its chapters at hand, nothing else is guessed at)
    if (named) return 0;
    const nx = groups[i + 1];
    if (one.split(' ').length < 5 && x.gap <= usual + 1 && (!nx || nx.gap > 3) && i && plain(groups[i - 1]).length > 200) return 0; // (who signs it)
    if (capsShare(one) > 0.9 && one.length > 3 && /\p{L}{3}/u.test(one) && !/[a-zß]/.test(one) && (apart || x.lines.length === 1)) return 2;
    const next = groups.slice(i + 1, i + 4);
    if (apart && x.lines.length === 1 && one.length < 60 && next.length && next[0].gap > 0 && /^[\p{Lu}\d„“"]/u.test(one) && !/[!?]["”]$/.test(one) && next.reduce((n, q) => n + q.lines.join('').length, 0) > 160) return 3;
    return 0;
  };
  const kinds = groups.map(isHead);
  // (a loose guess is only worth something if the text does it again and again)
  if (kinds.filter((k) => k === 3).length < 3 && !named) kinds.forEach((k, i) => k === 3 && (kinds[i] = 0));

  const i0 = frontOf(story, groups, kinds, said, single);
  const poor = (x) => !/\p{L}{3}/u.test(x) || (x.match(/[^\p{L}\s.,’'—–-]/gu) || []).length > 0.12 * x.length || (x.match(/(?<!\p{L})\p{L}{1,2}(?!\p{L})/gu) || []).length > 0.4 * x.split(' ').length;
  if (!story.title || (paged && poor(story.title))) {
    // (a scan begins with whatever was on its first pages: the first words in capitals that are words)
    const big = paged && groups.slice(0, 70).map(plain).find((q) => q.length > 7 && q.length < 80 && capsShare(q) > 0.9 && !poor(q) && !/LIBRARY|UNIVERSITY|PRESS|PRINTE|COPYRIGHT|EDITION/.test(q));
    story.title = big ? nice(big) : nameOf(name);
  }

  // the old title page: short lines, one under the other, before anything is told; and what stands after the end
  const plate = new Set();
  const small = (i) => groups[i] && !said.has(i) && plain(groups[i]).length < 130 && !(named && named.has(i)) && !(talks && talks(groups[i]));
  const tells = (i) => !!groups[i] && plain(groups[i]).length > 180;
  const strong = (i) => kinds[i] && (CHAPTER.test(plain(groups[i])) || ORDINAL.test(plain(groups[i])) || [1, 2, 3, 4].some((q) => tells(i + q) || (groups[i + q] && groups[i + q].lines.length > 3)) && (SOLO.test(plain(groups[i])) || PART.test(plain(groups[i])) || NUMERAL.test(plain(groups[i]))));
  {
    let e = i0;
    while (e < Math.min(groups.length, i0 + 30) && (small(e) || said.has(e)) && !strong(e)) e++;
    // (the last of them may be the name of what follows)
    if (e < groups.length && !strong(e) && kinds[e - 1]) e--;
    if (e - i0 > 1 && (strong(e) || tells(e) || tells(e + 1)) && !story.han) for (let i = i0; i < e; i++) if (!said.has(i)) plate.add(i);
    let z = groups.length - 1;
    while (z > i0 && (small(z) || said.has(z)) && !strong(z) && groups.length - z < 12) z--;
    for (let i = z + 1; i < groups.length; i++) if (kinds[i]) plate.add(i);
  }
  const { blocks } = story;
  const levels = [1, 2, 3].filter((q) => kinds.some((k, i) => k === q && i >= i0));
  const join = joiner(s, t.lang);
  const say = (x) => inline(tidy(x, t.lang));
  // German: “Schul--und Hofmeister”, where “Schul” is no word by itself
  let alone = null;
  const lone = (w) => {
    alone ||= new Set(s.replace(/\p{L}+\s*--?\s*(?:und|oder)/gu, ' ').match(/(?<![\p{L}-])\p{L}{3,}(?![\p{L}-])/gu) || []);
    return !alone.has(w);
  };
  const texts = (x) => (/^de/.test(t.lang) && /-+ ?(?:und|oder) /.test(x) ? x.replace(/(\p{L}{3,})(?:--| - )(und|oder) (?=\p{L})/gu, (m, w, u) => (lone(w) ? `${w}- ${u} ` : m)) : x);
  let quiet = false;
  let play = null; // (mostly verse?)
  if (talks) {
    const many = groups.filter((x) => talks(x) && x.lines.length > 2);
    const total = many.reduce((n, x) => n + capitals(x.lines.slice(1), t.lang), 0);
    play = total > 3 * many.length ** 0.5 || (total > -many.length && many.filter((x) => ended(x.lines.slice(1), groups.indexOf(x)) === 1).length > 0.35 * many.length);
  }
  // (how far in speeches stand: what stands much further in goes on in another's line)
  const usualIn = talks ? median(groups.flatMap((x, i) => (talks(x) ? (x.lines.length > 1 ? x.lines.slice(1) : (groups[i + 1] || { lines: [] }).lines).slice(0, 3) : []).map((l) => l.match(/^ */)[0].length))) || 0 : 0;
  let speaks = false; // (his name stood alone, what he says is in the next group)
  const isVerse = groups.map((x, i) => (said.has(i) || kinds[i] || (talks && talks(x)) || /^\s*\[(?:\d{1,4}|[a-z*†‡]|Footnote[^\]]*)[\]:]/.test(x.lines[0]) ? 0 : null));
  // (a poem's lines begin with capitals, whatever the line before them ends with: that says more than how long they are)
  const caps = groups.map((x, i) => (isVerse[i] === null ? capitals(x.lines, t.lang) : 0));
  // (in a book of prose two such lines are chance)
  const inProse = caps.filter((c) => c < -3).length > 4 * caps.filter((c) => c > 6).length;
  isVerse.forEach((v, i) => v === null && (isVerse[i] = caps[i] > (inProse ? 8 : 3.5) ? 1 : caps[i] < -3 ? 0 : ended(groups[i].lines, i)));
  const beside = (i, by) => {
    for (let q = i + by, n = 0; groups[q] && n < 4; q += by, n++) if (Math.abs(caps[q]) > 3) return caps[q];
    return 0;
  };
  isVerse.forEach((v, i) => {
    const x = groups[i];
    if (v === 1 || said.has(i) || kinds[i] || Math.abs(caps[i]) > 3 || (talks && talks(x)) || x.lines.length < 2) return;
    const [a, b] = [beside(i, -1), beside(i, 1)];
    if (caps[i] >= 0 && a >= 0 && b >= 0 && a + b > 3) isVerse[i] = 1;
  });
  // (as long as a verse gets here: one line by itself may be one)
  const spans = groups.flatMap((x, i) => (caps[i] > 3.5 || (talks && talks(x) && capitals(x.lines.slice(1), t.lang) > 3.5) ? x.lines.slice(talks && talks(x) ? 1 : 0).map((l) => l.trim().length) : [])).sort((a, b) => a - b);
  const longest = spans[Math.floor(spans.length * 0.97)] || 0;
  // (two or three lines that could be either are what stands beside them)
  const surely = isVerse.map((v, i) => v === 1 && groups[i].lines.length > 1);
  isVerse.forEach((v, i) => v === 0.5 && (isVerse[i] = surely[i - 1] || surely[i + 1] ? 1 : 0));
  let counted = 0;
  const verses = (ls, gap) => {
    const least = talks ? Math.min(usualIn, ...ls.map((l) => l.match(/^ */)[0].length)) : Math.min(...ls.map((l) => l.match(/^ */)[0].length));
    let before = null;
    ls.forEach((l, k) => {
      const inset = l.match(/^ */)[0].length;
      let cnt = l.match(/^(.*\S)\s{2,}(\d{1,5})$/);
      // (“have earn’d395”: the count from the margin, stuck to the line)
      const glued = !cnt && l.match(/^(.*[\p{L}\p{P}])(\d{1,4})$/u);
      if (glued && +glued[2] % 5 === 0 && +glued[2] > 0 && (+glued[2] <= 30 || (+glued[2] > counted && +glued[2] <= counted + 60))) cnt = glued;
      if (cnt) counted = +cnt[2];
      const text = (cnt ? cnt[1] : l).trim();
      // (a line too long for the typist goes on, set in, on the next; or not set in, but in small letters among capitals)
      const rest = /^\p{Ll}/u.test(text) && ls.length > 3 && capitals(ls, t.lang) > 3.5;
      if (before && (rest || inset >= before.inset + 2) && before.len + 1 + firstWord(l) > wide - 1 && before.len > 0.7 * wide) {
        before.b.runs = say(texts((before.text += ' ' + text)));
        before.len = l.length;
        return;
      }
      const b = { k: 'p', cls: 'verse', in: Math.min(4, Math.round((inset - least) / (talks && inset - least > 11 ? 2 : 3))), gap: k === 0 && gap, runs: say(texts(text)), ...(cnt && { no: cnt[2] }) };
      blocks.push(b);
      before = { inset, len: l.length, text, b };
    });
  };
  for (let i = i0; i < groups.length; i++) {
    if (said.has(i)) continue;
    let x = groups[i];
    const one = plain(x);
    const prev = blocks[blocks.length - 1];
    if (BREAK.test(one)) {
      quiet = blocks.length > 0 && prev.k !== 'hr';
      if (quiet) blocks.push({ k: 'hr' });
      continue;
    }
    if (plate.has(i)) {
      // (as it stood, each line by itself)
      x.lines.forEach((l, k) => blocks.push({ k: 'p', align: 'center', gap: !k && blocks.length > 0, runs: say(l.trim()) }));
      continue;
    }
    if (kinds[i]) {
      const joined = prev && prev.k === 'h' && !prev.speaker && (prev.lvl0 < kinds[i] || (prev.lvl0 === kinds[i] && !(prev.toc && named && named.has(i)) && !CHAPTER.test(one)) || NUMERAL.test(prev.one) || (CHAPTER.test(prev.one) && prev.one.length < 18));
      // “CHAPTER I. Down the Rabbit-Hole”: its number, and its name
      const m = x.lines.length > 1 && (CHAPTER.test(x.lines[0].trim()) || NUMERAL.test(x.lines[0].trim())) ? [x.lines[0].trim(), x.lines.slice(1).map((l) => l.trim()).join(' ')] : one.match(/^((?:CHAPTER|Chapter|KAPITEL|Kapitel|BOOK|Book|PART|Part) (?:[IVXLCDM]+|\d+))[.:—–-]+\s*(\S.+)$/)?.slice(1);
      const depth = levels.indexOf(kinds[i]);
      const bits = m || [one];
      bits.forEach((b, q) => blocks.push({ k: 'h', lvl: 0, lvl0: kinds[i], one: b, depth, open: !joined && !q, join: !!joined || q > 0, ...(named && named.has(i) && { toc: true }), runs: say(b.replace(/(?<=\p{L}{2})\.$/u, '')) }));
      continue;
    }
    if (speaks || (talks && talks(x))) {
      if (talks(x)) {
        const [who, act] = x.lines[0].slice(1).split('\u0002');
        blocks.push({ k: 'h', speaker: 1, lvl: 1, open: false, runs: [...say(who.trim()), ...(act ? [{ t: '\u0002', s: 0 }, ...say(act)] : [])] });
        if ((speaks = x.lines.length === 1)) continue;
        x = { ...x, lines: x.lines.slice(1), inset: Math.min(...x.lines.slice(1).map((l) => l.match(/^ */)[0].length)) };
      } else speaks = false;
      const c = capitals(x.lines, t.lang);
      const v = x.lines.length === 1 ? play && x.lines[0].trim().length <= Math.max(longest, 0.6 * wide) : c > (play ? 2 : 6) || (c > -2 && (ended(x.lines, i) === 1 || (play && (c > 0 || ended(x.lines, i) > 0))));
      if (v) {
        verses(x.lines, false);
        continue;
      }
    } else if (isVerse[i] === 1 && !tableOf(x.lines) && !(x.lines.length > 1 && x.lines.filter((l) => /^\s*(?:\d{1,3}[.)]|[-*•–])\s+\S/.test(l)).length > 1 && /^\s*(?:\d{1,3}[.)]|[-*•–])\s/.test(x.lines[0]))) {
      verses(x.lines, prev?.cls === 'verse');
      continue;
    } else if (x.lines.length === 1 && !single && !kinds[i] && (([i - 1, i + 1].filter((q) => isVerse[q] === 1).length === 2 && one.length < 0.7 * wide) || (beside(i, -1) > 3 && beside(i, 1) > 3 && one.length <= longest && /^[“"‘'(—]*\p{Lu}/u.test(one)))) {
      verses(x.lines, prev?.cls === 'verse');
      continue;
    }
    // a list, an item to a line
    const point = /^\s*(\d{1,3}[.)]|[-*•–])\s+(?=\S)/;
    if (x.lines.length > 1 && point.test(x.lines[0]) && x.lines.filter((l) => point.test(l)).length > 1) {
      const items = [];
      for (const l of x.lines) point.test(l) || !items.length ? items.push([l]) : items[items.length - 1].push(l);
      const least = Math.min(...items.map((q) => q[0].match(/^ */)[0].length));
      for (const q of items) {
        const [, no] = q[0].match(point);
        blocks.push({ k: 'p', cls: 'item', in: Math.min(3, Math.round((q[0].match(/^ */)[0].length - least) / 3)), runs: [{ t: /\d/.test(no) ? no.replace(')', '.') + ' ' : '— ', s: 0 }, ...say(texts(join([q[0].replace(point, ''), ...q.slice(1).map((l) => l.trim())], false)))] });
      }
      continue;
    }
    const rows = !story.han && tableOf(x.lines);
    if (rows) {
      const num = (c) => /^[\d.,%$€£+–-]*$/.test(c);
      const head = rows[0].every((c) => !c || !num(c)) && rows.slice(1).some((r) => r.some((c) => c && num(c)));
      blocks.push({ k: 'table', rows: rows.map((r, n) => r.map((c) => ({ runs: c ? say(c) : [], head: head && !n }))) });
      continue;
    }
    let text = join(x.lines.map((l) => l.trim()), story.han);
    const sec = text.match(/^\*(\d{1,4})\*\s+(?=\S)/);
    if (sec) text = text.slice(sec[0].length);
    const trims = x.lines.map((l) => l.trim());
    const quote = !single && x.inset >= 3 && blanks > 0.06 && groups.filter((q) => q.inset < 2).length > groups.length / 2 && trims.length > 1;
    const right = (!single && x.lines.length < 3 && x.inset > wide * 0.42) || (trims.length === 1 && trims[0].length < 60 && /^\p{Lu}[\p{L} .]{1,30}, (?:(?:den|am|the|le) )?\d{1,2}\.? ?(?:th|st|nd|rd)? ?[\p{L}\d.]+,? \d{4}\.?$/u.test(trims[0]));
    const runs = say(texts(text));
    if (sec) runs.unshift({ t: sec[1], s: SUP | LNUM, sec: 1 }, { t: '\u2009', s: 0, sec: 1 });
    blocks.push({ k: 'p', cls: quote ? 'quote' : undefined, align: right ? 'right' : undefined, gap: !quiet && x.gap > usual + 1 && x.gap >= 3 && blocks.length > 0, runs });
    quiet = false;
  }
  return done(story);
}

const nameOf = (name) => nice(name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim()) || 'Untitled';

/** Its title and author, if it begins with them. Returns the group the text begins with. */
function frontOf(story, groups, kinds, said, single) {
  let i0 = 0;
  const { told } = story;
  const begins = (i) => PART.test(groups[i].lines[0].trim()) || CHAPTER.test(groups[i].lines[0].trim()) || SOLO.test(groups[i].lines[0].trim()) || NUMERAL.test(groups[i].lines[0].trim());
  const list = [...said].sort((a, b) => a - b)[0];
  const firstHead = kinds.findIndex((k, i) => k && begins(i));
  const lim = list > 0 && list < 14 ? list : firstHead > 0 && firstHead < 9 ? firstHead : Math.min(3, groups.length);
  for (let i = 0; i < lim; i++) {
    const one = plain(groups[i]);
    if (one.length > 140 || groups[i].lines.length > 5 || (groups[i].lines.length === 1 && single && one.length > 90)) break;
    if (told && !norm(one).includes(norm(story.title)) && norm(one) !== norm(story.author)) break;
    const by = one.match(/^(?:by|von|par|di|de|von|written by|του|τοῦ)\s+(.{3,60})$/i);
    const [ti, wo] = [norm(story.title), norm(one)];
    if (story.title && wo && (ti.includes(wo) || wo.includes(ti))) i0 = i + 1;
    else if (by && !story.author) {
      story.author = nice(by[1]);
      i0 = i + 1;
    } else if (by && (norm(by[1]) === norm(story.author) || norm(story.author).split(' ').filter((w) => w.length > 2).every((w) => norm(by[1]).includes(w)))) i0 = i + 1;
    else if (story.author && wo && (wo === norm(story.author) || norm(story.author).includes(wo))) i0 = i + 1;
    else if (/^(?:by|von|par)$/i.test(one)) i0 = i + 1;
    else if (/^\W*(?:\p{L}+\W+){0,3}(1[5-9]\d\d|20[0-2]\d)\W*$/u.test(one) && !/^\p{L}+,/u.test(one) && one.length < 34) {
      story.year = story.year || +one.match(/(1[5-9]\d\d|20[0-2]\d)/)[1];
      i0 = i + 1;
    } else if (!story.title && (firstHead > 0 || groups[i + 1]?.gap > 0) && !/[.;,]$/.test(one) && one.length < 100) {
      story.title = nice(one);
      i0 = i + 1;
    } else if (i0 === i && !story.author && !story.nobody && story.title && one.length < 50 && !kinds[i] && /^(?:\p{Lu}[\p{L}.'’-]*(?:\s+|$)|(?:of|von|van|de|der|di|da|du|le|la) ){2,6}$/u.test(one) && !/^(?:My|Dear|Sir|The|Der|Die|Das|Le|La|Il|In|To|An)\b/.test(one)) {
      story.author = nice(one);
      i0 = i + 1;
    } else break;
  }
  return i0;
}

/** Notes to their places, and which headings begin a page. */
function done(story) {
  noSmallPrint(story);
  gatherNotes(story);
  closeUp(story);
  slanted(story);
  oldPages(story);
  noEnd(story);
  open(story);
  asPlay(story);
  return story;
}
/** Which headings begin a page: chapters of a page or more, not the numbers over short pieces. */
export function open(story) {
  const { blocks } = story;
  const deep = Math.max(0, ...blocks.map((b) => (b.k === 'h' && b.open ? b.depth : 0)));
  const heads = blocks.map((b, i) => (b.k === 'h' && b.open ? i : -1)).filter((i) => i >= 0);
  const size = (a, b) => blocks.slice(a, b).reduce((n, x) => n + (x.runs || []).reduce((m, r) => m + (r.t ? r.t.length : 0), 0), 0);
  const long = heads.map((h, k) => size(h, heads[k + 1] ?? blocks.length));
  // (a name over each part, that nobody called a chapter, must have more to stand over)
  const weak = heads.filter((h) => blocks[h].lvl0 === 3).length > heads.length / 2;
  if (heads.length > 6 && median(long) < (weak ? 6000 : 1500)) {
    for (const h of heads) {
      if (blocks[h].depth < deep) continue;
      blocks[h].open = false;
      blocks[h].lvl = 1;
      for (let k = h + 1; blocks[k] && blocks[k].join; k++) blocks[k].lvl = 1;
    }
  }
}

/** SHOUTED titles in ordinary letters. */
export function nice(s) {
  const t = s.replace(/_/g, '').replace(/\s+/g, ' ').replace(/(?<=\p{L}{2})[.,]$/u, '').trim();
  if (capsShare(t) < 0.9 || t.length < 5) return tidy(t);
  const small = /^(?:a|an|and|as|at|by|for|in|of|on|or|the|to|with|und|der|die|das|von|zu|et|de|du|la|le|les)$/;
  return tidy(t.toLowerCase().split(' ').map((w, i) => (i && small.test(w) ? w : /^[ivxlcdm]+\.?$/.test(w) && w.length > 1 ? w.toUpperCase() : w.replace(/^([^\p{L}]*)(\p{L})/u, (m, a, b) => a + b.toUpperCase()))).join(' '));
}
