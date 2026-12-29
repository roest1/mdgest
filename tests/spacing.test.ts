import { expect, test } from "vitest";
import { closed, isLoose, respaced, unspaced } from "src/lib/spacing";

test("a line's end is no space between two characters that take none", () => {
  expect(unspaced("主营", "业务")).toBe(true);
  expect(unspaced("これは", "カタカナ")).toBe(true);
  expect(unspaced("增长。", "公司")).toBe(true);
  // A character outside the basic plane is two units long.
  expect(unspaced("字𠮷", "𠮷字")).toBe(true);
  expect(unspaced("增长 20%", "以上")).toBe(false);
  expect(unspaced("주요", "사업")).toBe(false);
  expect(unspaced("", "业务")).toBe(false);
  // Numbers in full-width digits.
  expect(unspaced("５０５", "５０２")).toBe(false);
});

test("a run is set loose while its spaces are under 0.3 of an em", () => {
  expect(isLoose("成 为", 2.2)).toBe(true);
  expect(isLoose("成 为", 2.4)).toBe(false);
  expect(isLoose("成为", 2.9)).toBe(false);
  expect(isLoose("two words", 4)).toBe(false);
});

test("only a space no writer means goes", () => {
  expect(closed("主 营 业务 2024 年")).toBe("主营业务 2024 年");
  expect(respaced("公 司 评 级 买入")).toBe("公司评级 买入");
  expect(respaced("车玉明 董峻")).toBe("车玉明 董峻");
  expect(respaced("第一章 总则")).toBe("第一章 总则");
  expect(respaced("增长。 公司 （甲）")).toBe("增长。公司（甲）");
  expect(respaced("５０５ ５０２")).toBe("５０５ ５０２");
});
