import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeCode, formatCode, normalizeCode, switchCategory, type FormatChoice } from '../src/sheet/format/formatCode.ts';
import { numberFormat } from '../src/sheet/format/numberFormat.ts';

const base: FormatChoice = { category: 'number', decimals: 2, thousands: true, symbol: '$', negative: 0, type: '', custom: '' };
const show = (code: string, value: number): string => numberFormat(code).format(value).text.trim();

test('Format Cells: a number with commas, a currency and the negatives', () => {
  assert.equal(formatCode(base), '#,##0.00');
  assert.equal(show(formatCode(base), 1234567.891), '1,234,567.89');
  assert.equal(formatCode({ ...base, thousands: false, decimals: 0 }), '0');
  const dollars = { ...base, category: 'currency' } as const;
  assert.equal(formatCode(dollars), '"$"#,##0.00');
  assert.equal(show(formatCode(dollars), 1234.5), '$1,234.50');
  assert.equal(show(formatCode(dollars), -1234.5), '-$1,234.50');
  assert.equal(show(formatCode({ ...dollars, decimals: 0 }), 1234.5), '$1,235');
  assert.equal(show(formatCode({ ...dollars, negative: 2 }), -1234.5), '($1,234.50)');
  assert.equal(numberFormat(formatCode({ ...dollars, negative: 3 })).format(-1).color, 0xff0000);
  assert.equal(show(formatCode({ ...dollars, symbol: '€' }), 2), '€2.00');
  assert.equal(show(formatCode({ ...base, category: 'percent', decimals: 1 }), 0.1234), '12.3%');
  assert.equal(show(formatCode({ ...base, category: 'scientific' }), 12345), '1.23E+04');
});

test('Format Cells: accounting lines up its symbol, shows zero as a dash, and drops it with no symbol', () => {
  assert.equal(formatCode({ ...base, category: 'accounting' }), '_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)');
  assert.equal(formatCode({ ...base, category: 'accounting', symbol: '', decimals: 0 }), '_(* #,##0_);_(* \\(#,##0\\);_(* "-"_);_(@_)');
});

test('Format Cells: every code the choices make reads back as the same choices', () => {
  for (const category of ['number', 'currency', 'accounting', 'percent', 'scientific'] as const) {
    for (const decimals of [0, 1, 2, 4]) {
      for (const negative of [0, 1, 2, 3] as const) {
        for (const symbol of ['$', '€', '']) {
          const choice: FormatChoice = { ...base, category, decimals, negative, symbol };
          const back = describeCode(formatCode(choice));
          assert.equal(formatCode(back), formatCode(choice), `${category} ${decimals} ${negative} ${symbol}`);
        }
      }
    }
  }
  assert.deepEqual(describeCode('m/d/yyyy').category, 'date');
  assert.deepEqual(describeCode('h:mm AM/PM').category, 'time');
  assert.deepEqual(describeCode('# ?/4').type, '# ?/4');
  assert.equal(describeCode('General').category, 'general');
  assert.equal(describeCode('@').category, 'text');
});

test("Format Cells: Excel's codes from files are recognised however they write the symbol and parentheses", () => {
  const excelCurrencyRed = '"$"#,##0.00_);[Red]\\("$"#,##0.00\\)';
  assert.deepEqual({ ...describeCode(excelCurrencyRed), custom: '' }, { ...base, category: 'currency', negative: 3, thousands: false, custom: '' });
  assert.equal(describeCode('\\$#,##0.00').category, 'currency');
  assert.equal(describeCode('[$€-407]#,##0.00').symbol, '€');
  assert.equal(describeCode('#,##0_);(#,##0)').negative, 2);
  assert.equal(normalizeCode('[RED]0'), '[Red]0');
  // Anything else is Custom, kept as written.
  const odd = describeCode('0.0," K"');
  assert.equal(odd.category, 'custom');
  assert.equal(formatCode(odd), '0.0," K"');
});

test('Format Cells: switching category keeps the decimals and picks a type', () => {
  const date = switchCategory({ ...base, decimals: 3 }, 'date');
  assert.equal(date.type, 'm/d/yyyy');
  assert.equal(switchCategory(date, 'percent').decimals, 3);
  assert.equal(switchCategory({ ...base, category: 'currency' }, 'custom').custom, '"$"#,##0.00');
});
