// A text in TEI, the XML scholars keep their editions in (Perseus, the First Thousand Years of Greek, and many more), and the
// reading files of The Greek Library: who speaks, which line it is, what the editor added or struck out, is all said there.
// Plays and poems go through plays.js, so that they look like the same from anywhere else.

import { B, I, LNUM, SUP } from './faces.js';
import { parse, one, all, textOf } from './markup.js';
import { flat, longNames, nameOf, settle } from './plays.js';
import { open, quoted, tongue } from './txt.js';

const line = (s) => s.replace(/\s+/g, ' ').trim();
const roman = (n) => ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'][n % 10].replace(/^/, ['', 'X', 'XX', 'XXX', 'XL', 'L'][Math.floor(n / 10)] || '');
/** The books of the Iliad go by the letters: Α … Ω. */
export const bookName = (story) => (n) => (story.lang === 'grc' && +n < 25 && /ὅμηρος|homer/i.test(story.author) ? 'ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ'[+n - 1] : story.lang === 'grc' || /^\D/.test(n) ? String(n) : 'Book ' + roman(+n));

const empty = () => ({ title: '', subtitle: '', author: '', lang: '', year: 0, publisher: '', others: [], rights: [], blocks: [], notes: new Map(), images: new Map() });

export const isTei = (s) => /<TEI(?:\.2)?[\s>]/.test(s.slice(0, 6000));

const QUIET = new Set(['teiheader', 'pb', 'cb', 'fw', 'figure', 'graphic', 'anchor', 'addspan', 'delspan', 'app-note', 'bibl-note']);
/** What stands in a line, a speech, a paragraph: → runs. on.note(node) is given its notes. */
function inline(node, on, s = 0) {
  const out = [];
  const add = (t, s) => {
    const p = out[out.length - 1];
    if (!t) return;
    if (p && p.t !== undefined && p.s === s && !p.sec) p.t += t;
    else out.push({ t, s });
  };
  const go = (n, s) => {
    for (const k of n.kids) {
      if (k.t !== undefined) {
        add(k.t.replace(/\s+/g, ' '), s);
        continue;
      }
      const { tag, a } = k;
      if (QUIET.has(tag)) continue;
      if (tag === 'note') {
        const id = on.note(k);
        if (id) out.push({ n: id, s });
      } else if (tag === 'milestone') {
        if (a.unit === 'line' && a.n && on.prose) out.push({ t: a.n, s: SUP | LNUM, sec: 1 }, { t: '\u2009', s: 0, sec: 1 });
      } else if (tag === 'lb') add(' ', s);
      else if (tag === 'gap') add(a.reason === 'lost' || a.rend ? '[…]' : '…', s);
      else if (tag === 'del' || tag === 'surplus') add('[', s), go(k, s), add(']', s);
      else if (tag === 'add' || tag === 'supplied') add('⟨', s), go(k, s), add('⟩', s);
      else if (tag === 'sic') add('†', s), go(k, s), add('†', s);
      else if (tag === 'choice') {
        const best = ['corr', 'reg', 'expan', 'lem'].map((x) => one(k, x)).find(Boolean) || k.kids.find((x) => x.tag);
        if (best) go(best, s);
      } else if (tag === 'app') {
        const best = one(k, 'lem') || k.kids.find((x) => x.tag);
        if (best) go(best, s);
      } else if (tag === 'q' || tag === 'quote' || tag === 'said') {
        // (a quotation begun in one verse and ended in another is written there as it goes on)
        const t = textOf(k).trim();
        const own = /^[“‘"«]/.test(t);
        if (!own && a.part !== 'M' && a.part !== 'F') add('“', s);
        go(k, s);
        if (!own && a.part !== 'M' && a.part !== 'I') add('”', s);
      } else if (tag === 'emph' || tag === 'hi' || tag === 'title' || tag === 'foreign' || tag === 'term' || tag === 'mentioned' || tag === 'stage')
        go(k, tag === 'foreign' && /grc|greek/i.test(a['xml:lang'] || a.lang || '') ? s : tag === 'term' && !a.rend ? s : tag === 'hi' && /bold/.test(a.rend || '') ? s | B : tag === 'hi' && !/ital/.test(a.rend || 'italic') ? s : s ^ I);
      else go(k, s);
    }
  };
  go(node, s);
  // (the file's own lines and columns are none of the text's)
  const all = out.filter((r) => r.n || r.t);
  while (all[0] && all[0].t !== undefined && !all[0].sec && !(all[0].t = all[0].t.trimStart())) all.shift();
  while (all.length && all[all.length - 1].t !== undefined && !(all[all.length - 1].t = all[all.length - 1].t.trimEnd())) all.pop();
  return all;
}

export function readTei(src, name = '') {
  const story = empty();
  const root = parse(src);
  const head = one(root, 'teiheader');
  const t0 = head && one(head, 'titlestmt');
  if (t0) {
    const titles = all(t0, 'title').filter((x) => !/^(?:sub|machine)$/.test(x.a.type || ''));
    story.title = line(textOf(titles[0] || t0)).replace(/\s*[(.:]?\s*(?:Machine readable text|\(Greek\)\.?|\(English\)\.?|Greek|English)\s*\)?\s*$/i, '').replace(/\s*\[.*\]$/, '');
    const by = one(t0, 'author');
    if (by) story.author = line(textOf(by));
    for (const e of all(t0, 'editor')) if (!/perseus|general/i.test(e.a.role || '')) story.others.push(line(textOf(e)));
  }
  const lic = head && (one(head, 'licence') || one(head, 'availability'));
  if (lic) story.rights.push(line(textOf(lic)).slice(0, 700));
  const body = one(root, 'body') || root;
  const main = all(body, 'div').find((d) => /^(?:edition|translation)$/.test(d.a.type || '')) || body;
  const sample = line(textOf(main)).slice(0, 400000);
  const t = tongue(sample);
  Object.assign(story, { lang: t.lang, greek: t.greek, han: !!t.han });
  story.bookName = bookName(story);

  let count = 0;
  const on = {
    note(n) {
      const text = inline(n, { note: () => null });
      if (!text.some((r) => r.t && r.t.trim()) || /^(?:crux)$/.test(n.a.type || '')) return null;
      const id = 'n' + ++count;
      story.notes.set(id, [{ k: 'p', runs: text }]);
      return id;
    },
    prose: true,
  };
  const named = longNames([], story);
  const raw = [];
  let book;
  let gap = false;
  // (a translation in prose, written down line by line of the Greek: paragraphs, with the lines' numbers in them)
  const ls = all(main, 'l').map((l) => textOf(l).trim().length).filter(Boolean);
  const long = ls.length > 5 && ls.reduce((a, b) => a + b, 0) / ls.length > 88;
  const prose = !ls.length || long;
  /** A line's number: “739b” belongs to 739; what has none is counted. */
  const lineOf = (l) => {
    const m = (l.a.n || '').match(/^(\d+)([a-z]?)/i);
    const runs = inline(l, on);
    const half = l.a.part === 'M' || l.a.part === 'F';
    if (!runs.length) return;
    if (long) {
      const mark = m && +m[1] > 1 && !m[2] ? [{ t: m[1], s: SUP | LNUM, sec: 1 }, { t: '\u2009', s: 0, sec: 1 }] : [];
      const last = raw[raw.length - 1];
      if (last && last.prose) last.runs.push({ t: ' ', s: 0 }, ...mark, ...runs);
      else raw.push({ runs: [...mark, ...runs], prose: true, book });
      return;
    }
    raw.push({ runs, sure: m && !m[2] ? +m[1] : 0, half, book, gap });
    gap = false;
  };
  const walk = (n, who) => {
    for (const k of n.kids) {
      if (k.t !== undefined) {
        const x = line(k.t);
        // (words between the lines, in no element of their own)
        if (x.length > 2 && /\p{L}{2}/u.test(x)) raw.push({ runs: [{ t: x, s: 0 }], prose: true, book });
        continue;
      }
      const { tag, a } = k;
      if (tag === 'div' || /^div\d$/.test(tag)) {
        const sub = (a.subtype || a.type || '').toLowerCase();
        const was = book;
        const own = one(k, 'head');
        if (/^(?:book|canto|liber|rhapsody|chapter|poem|fragment|epigram|hymn|letter|speech)$/.test(sub) && a.n) {
          if (one(k, 'l') && /^(?:book|canto|liber|rhapsody)$/.test(sub)) book = a.n;
          else if (!own || own.up !== k) raw.push({ head: { k: 'h', lvl: 0, lvl0: 1, depth: sub === 'chapter' ? 1 : 0, open: sub !== 'chapter', ...(sub === 'chapter' && { lvl: 1 }), runs: [{ t: sub === 'book' ? story.bookName(a.n) : a.n, s: 0 }] } });
        } else if (raw.length) gap = !!one(k, 'l') && /choral|strophe|antistrophe|epode|parodos|stasimon|lyric/.test(sub);
        walk(k, who);
        book = was;
      } else if (tag === 'head') {
        const x = inline(k, on);
        if (book === undefined && x.length) raw.push({ head: { k: 'h', lvl: 0, lvl0: 1, depth: 0, open: true, runs: x } });
      } else if (tag === 'sp') {
        const s = k.kids.find((x) => x.tag === 'speaker');
        const w = s ? nameOf(line(textOf(s))) : nameOf((a.who || a.n || '').replace(/^#/, ''));
        if (w) raw.push({ enter: named(w) });
        walk({ kids: k.kids.filter((x) => x !== s) }, w);
      } else if (tag === 'l') lineOf(k);
      else if (tag === 'lg') {
        gap = raw.length > 0;
        walk(k, who);
      } else if (tag === 'stage') raw.push({ runs: inline(k, on), stage: true });
      else if (tag === 'castlist' || tag === 'listperson' || (tag === 'note' && /πρόσωπα|persons? (?:of|represented)|dramatis/i.test(textOf(k)))) cast(k);
      else if (tag === 'note') {
        // (in a Greek play: what editors read; else a note that is called)
        if (story.lang === 'grc' && !prose) {
          const x = inline(k, { note: () => null });
          if (x.length && raw.some((r) => r.runs)) raw.push({ app: x });
          continue;
        }
        const id = on.note(k);
        const last = [...raw].reverse().find((r) => r.runs);
        if (id && last) last.runs.push({ n: id, s: 0 });
        // (before the first line of all: a word on the translation, the story so far)
        else if (id) raw.push({ runs: story.notes.get(id)[0].runs, prose: true }), story.notes.delete(id);
      } else if (tag === 'p' || tag === 'ab' || tag === 'item' || tag === 'label' || tag === 'closer' || tag === 'opener' || tag === 'salute') {
        if (one(k, 'l') && !prose) walk(k, who);
        else {
          const runs = inline(k, on);
          // (cut in the middle of a sentence, where a line of the Greek ends)
          const last = raw[raw.length - 1];
          const said = (r) => r.filter((x) => x.t !== undefined && !x.sec).map((x) => x.t).join('').trim();
          if (runs.length && last && last.prose && last.book === book && /^\p{Ll}/u.test(said(runs)) && /[^.!?:;”"’»—]$/u.test(said(last.runs))) last.runs.push({ t: ' ', s: 0 }, ...runs);
          else if (runs.length) raw.push({ runs, prose: true, book });
        }
      } else if (tag === 'q' || tag === 'quote' || tag === 'cit' || tag === 'del' || tag === 'add' || tag === 'said' || tag === 'seg') {
        // (several lines in it: what it means stands before the first and after the last)
        const ls = all(k, 'l');
        if (!ls.length && !all(k, 'sp').length) {
          const runs = inline({ kids: [k] }, on);
          if (runs.length) raw.push({ runs, prose: true, book });
          continue;
        }
        const from = raw.length;
        walk(k, who);
        const mine = raw.slice(from).filter((r) => r.runs);
        const [x, z] = tag === 'del' ? ['[', ']'] : tag === 'add' ? ['⟨', '⟩'] : tag === 'q' || tag === 'quote' || tag === 'said' ? ['“', '”'] : ['', ''];
        if (x && mine.length && !new RegExp('^[“‘"«' + (x === '[' ? '\\[' : '') + ']').test(mine[0].runs.map((r) => r.t || '').join(''))) mine[0].runs.unshift({ t: x, s: 0 }), mine[mine.length - 1].runs.push({ t: z, s: 0 });
      } else if (tag !== 'milestone' && !QUIET.has(tag)) walk(k, who);
    }
  };
  /** Those who come on: a list before the first word. */
  const cast = (n) => {
    const list = all(n, 'castitem').concat(all(n, 'persname'), all(n, 'p')).map((x) => line(textOf(x))).filter((x) => x && !/πρόσωπα|persons? (?:of|represented)|dramatis/i.test(x));
    if (!list.length) return;
    raw.push({ head: { k: 'h', lvl: 0, lvl0: 1, depth: 0, open: true, quiet: true, runs: [{ t: story.lang === 'grc' ? 'Τὰ τοῦ δράματος πρόσωπα' : 'Persons of the Play', s: 0 }] } }, ...[...new Set(list)].map((x) => ({ head: { k: 'p', cls: 'cast', runs: [{ t: x, s: 0 }] } })));
    raw.push({ head: { k: 'h', lvl: 0, lvl0: 1, depth: 0, open: true, runs: [{ t: story.title, s: 0 }] } });
  };
  walk(main, '');
  story.blocks = settle(raw, (x) => [{ t: x, s: 0 }], story);
  if (prose) for (const b of story.blocks) if (b.play && !b.who) delete b.play;
  tidyUp(story);
  return story;
}

/** Quotation marks as the language has them; what stands before the first heading is no chapter. */
function tidyUp(story) {
  const every = [...story.blocks, ...[...story.notes.values()].flat()];
  const typed = every.some((b) => b.runs && b.runs.some((r) => r.t && r.t.includes('"')));
  if (typed) for (const b of every) for (const r of b.runs || []) if (r.t) r.t = quoted(r.t, story.lang);
  open(story);
}

// ------------------------------------------------------------------ The Greek Library
export const isReadingFile = (s) => /^\s*\{/.test(s) && /"sections"\s*:/.test(s) && /"(?:urn|schemaVersion)"\s*:/.test(s);

/** Its reading files: { title, author, sections: [{ label, title, blocks: [{ type, text, ref }] }] }. */
export function readReadingFile(src) {
  const d = JSON.parse(src);
  const story = empty();
  const caps = (s) => (s && !/\p{Ll}{2}/u.test(s.replace(/\b(?:Trag|Comic|Epic|Phil|Hist)\.?$/, '')) ? nameOf(s.replace(/\s+(?:Trag|Comic|Epic|Phil|Hist|Lyr|Eleg|Med|Rhet|Scr\. Eccl)\.?$/, '')) : s || '');
  story.title = d.titleGreek || d.title || '';
  if (d.titleGreek && d.title && d.title !== d.titleGreek) story.subtitle = d.title;
  story.author = caps(d.author || d.authorityName || '');
  story.year = +(String(d.date || '').match(/\d{4}/) || [0])[0];
  for (const e of d.editors || []) story.others.push(typeof e === 'string' ? e : e.name || '');
  story.others = story.others.filter(Boolean);
  for (const x of [d.sourceCitation || d.sourceCitationShort, d.sourceUrl, d.license || d.availability]) if (typeof x === 'string' && x) story.rights.push(x);
  const texts = [];
  const each = (s, f) => {
    f(s);
    for (const c of s.children || []) if (typeof c === 'object') each(c, f);
  };
  for (const s of d.sections) each(s, (x) => (x.blocks || []).forEach((b) => texts.push(b.text || '')));
  const t = tongue(texts.join('\n').slice(0, 300000));
  Object.assign(story, { lang: t.lang, greek: t.greek, han: !!t.han });
  story.bookName = bookName(story);

  // {Τρ.} δράσω: a speaker cut short; who that is, is known from the first of his lines, if he is written out anywhere
  const full = [];
  const brief = new Set();
  let i = 0;
  for (const s of d.sections) each(s, (x) => (x.blocks || []).forEach((b) => {
    i++;
    if (b.type === 'speaker' && !/^\P{Ll}{1,4}\.$/u.test(b.text.trim())) full.push({ n: nameOf(b.text), at: i });
    const m = (b.text || '').match(/^\{([^{}]{1,40})\}/);
    if (m) (/[.]$/.test(m[1].trim()) ? brief.add(flat(m[1])) : full.push({ n: nameOf(m[1]), at: i }));
  }));
  const long = longNames(full, story);
  const raw = [];
  let begun = false;
  let verses = 0;
  for (const s of d.sections) each(s, (x) => (x.blocks || []).forEach((b) => (verses += b.type === 'line' ? 1 : 0)));
  let book;
  const PART = { strophe: 'στρ.', antistrophe: 'ἀντ.', epode: 'ἐπῳδ.', mesode: 'μεσῳδ.' };
  // (“ΠΑΙΣ (ἔσωθεν)”: who, and where from)
  const enter = (t) => {
    const m = t.match(/^(.*?)\s*\(([^()]*)\)[.:]?$/);
    raw.push({ enter: long(nameOf(m ? m[1] : t)) });
    if (m) raw.push({ runs: say(m[2]), stage: true });
  };
  const spread = (s) => {
    const m = String(s.label || '').match(/^(.*?)\s*(\d+)([a-z]?)$/i);
    const kind = m ? m[1].toLowerCase() : '';
    const n = m ? +m[2] : 0;
    // “Section 110”, “Level-Z 184”: the number of its first line
    let sure = /^(?:section|level-z|line|verse)$/.test(kind) ? n : 0;
    const was = book;
    if (/^(?:book|rhapsody)$/.test(kind)) book = m[2];
    else if (/^(?:epigram|poem|fragment|hymn|column)$/.test(kind)) raw.push({ head: { k: 'h', lvl: 1, lvl0: 2, depth: 1, open: false, runs: [{ t: s.title || String(n), s: 0 }] } });
    let gap = !!PART[kind] || /^(?:choral|lyric|parodos|stasimon|kommos)$/.test(kind);
    if (PART[kind] && (s.blocks || []).length) raw.push({ strophe: PART[kind] });
    for (const b of s.blocks || []) {
      let t = (b.text || '').trim();
      if (!t) continue;
      if (b.type === 'speaker') {
        enter(/^\(?[-–—]\)?$/.test(t) ? '—' : t);
        continue;
      }
      if (b.type === 'line') begun = true;
      if (b.type === 'stage') {
        raw.push({ runs: say(t), stage: true });
        continue;
      }
      if (b.type === 'note') {
        if (/πρόσωπα/.test(t)) raw.unshift({ head: { k: 'p', cls: 'cast', runs: say(t) } });
        // (what editors read, in Latin; what is lost, and what happens, stand where they are)
        else if (begun && verses && !/\b(?:lines?|ll?\.|missing|lost)\b/.test(t) && (/\p{Script=Latin}{2}|:/u.test(t))) raw.push({ app: say(t) });
        else raw.push({ runs: say(t), stage: true });
        continue;
      }
      // (among verse: those who come on; the head of a printed page; what is noted at its foot)
      if (b.type === 'paragraph' && verses) {
        if (/^\d{0,3}\s*\p{Script=Latin}*\p{Lu}{4,}[\p{Lu} .]*\d{0,3}$/u.test(t) && !/\p{Script=Greek}/u.test(t)) continue;
        if (begun) raw.push({ app: say(t) });
        else raw.push({ head: { k: 'p', cls: 'cast', runs: say(t) } });
        continue;
      }
      const m = t.match(/^\{([^{}]{1,40})\}\s*/);
      if (m) t = t.slice(m[0].length);
      if (m) enter(m[1]);
      if (!t) continue;
      const r = String(b.ref || '').match(/^(\d+)([a-z]?)$/i);
      // ({Αλ.} in the middle of a line: the other half is his)
      const halves = t.split(/\s*\{([^{}]{1,40})\}\s*/);
      raw.push({ runs: say(halves[0]), sure: r ? (r[2] ? 0 : +r[1]) : sure, book, gap, half: !!r && /[b-z]/i.test(r[2]) });
      for (let q = 1; q < halves.length; q += 2) if (halves[q + 1]) enter(halves[q]), raw.push({ runs: say(halves[q + 1]), half: true, book });
      sure = 0;
      gap = false;
    }
    for (const c of s.children || []) if (typeof c === 'object') spread(c);
    book = was;
  };
  const say = (t) => [{ t: t.replace(/\s+/g, ' '), s: 0 }];
  for (const s of d.sections) spread(s);
  story.blocks = settle(raw, say, story);
  tidyUp(story);
  return story;
}
