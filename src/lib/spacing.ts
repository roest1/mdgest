/** Which of the spaces read off a page are the writer's, in the scripts that
 *  set none between words: Chinese and Japanese.
 *
 * Neither pdf.js nor a gap on the page says so. pdf.js puts a space in its
 * string wherever glyphs stand a tenth of an em further apart than their
 * widths, which in these scripts is a line set a little loose, not a word's
 * end; and the end of a line stands for no space either. Korean sets spaces,
 * and is not among them. */

/** One character of these scripts, or of their punctuation, which has its
 *  blank inside its own width. The full-width letters and digits are left
 *  out: numbers set in them have spaces between, and mean them. */
const FULL =
  "[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\u3001-\\u301f\\u30fb\\u30fc\\uff01-\\uff0f\\uff1a-\\uff20\\uff3b-\\uff40\\uff5b-\\uff65]";
const MARK =
  "[\\u3001-\\u3004\\u3008-\\u301f\\uff01-\\uff0f\\uff1a-\\uff20\\uff3b-\\uff40\\uff5b-\\uff65]";

const ANY = new RegExp(FULL, "gu");
const ENDS = new RegExp(`${FULL}$`, "u");
const STARTS = new RegExp(`^${FULL}`, "u");
const BETWEEN = new RegExp(`(?<=${FULL}) (?=${FULL})`, "gu");
const AT_MARK = new RegExp(
  `(?<=${MARK}) (?=${FULL})|(?<=${FULL}) (?=${MARK})`,
  "gu",
);
/** Between two characters that each stand alone: one word, spread out to
 *  fill its column ("名 称"). */
const SPREAD = new RegExp(
  `(?<=(?<!${FULL})${FULL}) (?=${FULL}(?!${FULL}))`,
  "gu",
);

/** A space between two of these characters is wider than this (× the font
 *  size). On OmniDocBench's 981 pages (measured 2026-12-29) most of those
 *  pdf.js makes are under 0.2, and between two names or phrases they start at
 *  about 0.4. */
export const FULL_SPACE = 0.3;
/** About how wide a character of any other script is (× the font size). */
const OTHER_WIDTH = 0.5;

/** Whether text that ends as `before` does and goes on as `after` is of these
 *  scripts on both sides, so that a line's end between them is no space. */
export const unspaced = (before: string, after: string): boolean =>
  // Two units hold any one character. The pattern is tried at each place in
  // what it is given, and a block's text is given again for each line of it.
  ENDS.test(before.slice(-2)) && STARTS.test(after);

/** Whether the spaces in a run's string, `width` font sizes long, are only
 *  loose setting: its characters fill it but for less than `FULL_SPACE` for
 *  each. */
export function isLoose(str: string, width: number): boolean {
  const spaces = str.match(/ /g)?.length ?? 0;
  const full = str.match(ANY)?.length ?? 0;
  if (!spaces || !full) return false;
  const others = [...str].length - spaces - full;
  return width - full - others * OTHER_WIDTH < FULL_SPACE * spaces;
}

/** `text` with no space between two of these characters. */
export const closed = (text: string): string => text.replace(BETWEEN, "");

/** `text` without the spaces between two of these characters that no writer
 *  means, whatever their width: beside a punctuation mark, and in a word
 *  spread out. */
export const respaced = (text: string): string =>
  text.replace(AT_MARK, "").replace(SPREAD, "");
