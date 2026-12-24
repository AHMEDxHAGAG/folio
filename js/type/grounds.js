// What a page has on it before a word is written: the scribe's ruled lines, a school book's. Each is (pdf, book, n): n, the
// page's place in the book, 0 a right-hand one. (What it is written on, papyrus, parchment or paper, is the app's: paper.js.)

function ruled(pdf, book, n, ink) {
  const x = book.leftOf(n);
  const { S, L, W, H, F } = book;
  pdf.ink(ink);
  const y0 = book.top + 0.74 * S + (L - S) * 0.2 + 0.08 * S;
  for (let k = 0; k < book.N; k++) pdf.line([[x - 0.5 * S, y0 + k * L], [x + F + 0.5 * S, y0 + k * L]], 0.25);
  for (const v of [x - 0.75 * S, x - 0.35 * S, x + F + 0.35 * S, x + F + 0.75 * S]) pdf.line([[v, 0.06 * H], [v, 0.94 * H]], 0.25);
}

export const grounds = {
  parchment(pdf, book, n) {
    ruled(pdf, book, n, [0.72, 0.62, 0.47]);
  },
  // four lines to write between, and a margin
  school(pdf, book, n) {
    const x = book.leftOf(n);
    const { S, L } = book;
    const xh = book.type.r.xh * S;
    const y0 = book.top + 0.74 * S + (L - S) * 0.2;
    pdf.ink([0.62, 0.7, 0.82]);
    for (let k = 0; k < book.N; k++) for (const v of [-1.98, -1, 0, 0.98]) pdf.line([[0, y0 + k * L + v * xh], [book.W, y0 + k * L + v * xh]], v === 0 || v === -1 ? 0.35 : 0.2);
    pdf.ink([0.8, 0.42, 0.4]);
    const m = n % 2 ? x + book.F + 0.8 * S : x - 0.8 * S;
    pdf.line([[m, 0], [m, book.H]], 0.4);
  },
};

/** Rules round the title, as printers liked them in the seventeenth century. */
export function frame(pdf, book, n) {
  const x = book.leftOf(n);
  const { S } = book;
  const a = [x - 0.9 * S, book.top - 2.2 * S, x + book.F + 0.9 * S, book.top + book.N * book.L + 1.4 * S];
  for (const [d, w] of [[0, 0.9], [0.32 * S, 0.35]]) pdf.line([[a[0] + d, a[1] + d], [a[2] - d, a[1] + d], [a[2] - d, a[3] - d], [a[0] + d, a[3] - d], [a[0] + d, a[1] + d]], w);
}
