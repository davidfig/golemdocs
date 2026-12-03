import { describe, expect, it } from 'vitest';
import { convertLosesContent, switchedNoticeKey } from '../src/formats/convertNotice.ts';
import { app as en } from '../src/i18n/en/app.ts';

describe('Convert To notices', () => {
  it('never says nothing was lost for a format whose file drops pictures or structure', () => {
    for (const to of ['tex', 'adoc', 'rst', 'org', 'mediawiki', 'textile', 'typst', 'docbook', 'jats', 'fb2', 'ipynb']) expect(switchedNoticeKey(to)).toBe('app.switchedMarkup');
    expect(switchedNoticeKey('opml')).toBe('app.switchedOutline');
    expect(switchedNoticeKey('csv')).toBe('app.switchedDelimited');
    expect(switchedNoticeKey('tsv')).toBe('app.switchedDelimited');
  });

  it('says what the Markdown and plain-text files leave out', () => {
    expect(en[switchedNoticeKey('md') as keyof typeof en]).toContain('pictures');
    expect(en[switchedNoticeKey('txt') as keyof typeof en]).toContain('Only the text');
    expect(en[switchedNoticeKey('txt') as keyof typeof en]).not.toContain('keeps everything');
  });

  it('keeps "nothing was lost" for formats that hold the whole document', () => {
    for (const to of ['docx', 'odt', 'rtf', 'epub', 'mhtml', 'eml', 'wdoc']) expect(switchedNoticeKey(to)).toBe('app.switchedLossless');
  });

  it('asks before converting to plain text, which keeps only the words', () => {
    expect(convertLosesContent('docx', 'txt')).toBe(true);
    expect(convertLosesContent('md', 'txt')).toBe(true);
    expect(convertLosesContent('docx', 'md')).toBe(false);
  });
});
