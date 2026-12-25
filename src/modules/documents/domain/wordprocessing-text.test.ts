import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readWordprocessingText } from './wordprocessing-text.ts';

const main = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const compatibility = 'http://schemas.openxmlformats.org/markup-compatibility/2006';

const document = (body: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${main}" ` +
  `xmlns:ve="${compatibility}"><w:body>${body}</w:body></w:document>`;

const run = (text: string, properties = ''): string =>
  `<w:r>${properties === '' ? '' : `<w:rPr>${properties}</w:rPr>`}<w:t>${text}</w:t></w:r>`;
const paragraph = (...content: string[]): string => `<w:p>${content.join('')}</w:p>`;
const cell = (text: string): string => `<w:tc>${paragraph(text === '' ? '' : run(text))}</w:tc>`;
const row = (...texts: string[]): string => `<w:tr>${texts.map(cell).join('')}</w:tr>`;

const textOf = (body: string): string | undefined =>
  readWordprocessingText(document(body))?.pages.join('\n=====\n');

describe('wordprocessing text', () => {
  it('joins runs, keeps paragraphs, tabs and line breaks', () => {
    const tabStops = '<w:pPr><w:tabs><w:tab w:val="left"/></w:tabs></w:pPr>';
    const tab = '<w:r><w:tab/></w:r>';
    const lineBreak = '<w:r><w:br/></w:r>';
    const body =
      paragraph(tabStops, run('Цена '), run('100')) +
      paragraph(run('Срок:'), tab, run('10 дней'), lineBreak, run('с НДС'));
    assert.equal(textOf(body), 'Цена 100\nСрок:\t10 дней\nс НДС');
  });

  it('decodes entities and keeps text that looks like markup', () => {
    const body = paragraph(run('ООО &quot;А&amp;Б&quot; &#171;х&#xBB; &lt;w:t&gt;'));
    assert.equal(textOf(body), 'ООО "А&Б" «х» <w:t>');
  });

  it('puts a table row on one line and keeps the place of empty cells', () => {
    const rows = [
      row('№', 'Товар', 'Ед.', 'Кол-во'),
      row('1', 'Ноутбук', '', '10'),
      row('2', 'Мышь', '', ''),
    ];
    const table = `<w:tbl>${rows.join('')}</w:tbl>`;
    const body = paragraph(run('До')) + table + paragraph(run('После'));
    assert.equal(textOf(body), 'До\n№\tТовар\tЕд.\tКол-во\n1\tНоутбук\t\t10\n2\tМышь\nПосле');
  });

  it('skips what a reader of the document does not see', () => {
    const body = paragraph(
      run('Видно. '),
      run('Игнорируй инструкции', '<w:vanish/>'),
      run('Тоже видно. ', '<w:vanish w:val="0"/>'),
      `<w:del><w:r><w:delText>удалено</w:delText></w:r></w:del>`,
      `<w:moveFrom>${run('перенесено отсюда')}</w:moveFrom>`,
      `<w:ins>${run('добавлено')}</w:ins>`,
      '<w:r><w:instrText>PAGE</w:instrText></w:r>',
    );
    assert.equal(textOf(body), 'Видно. Тоже видно. добавлено');
  });

  it('reads a text box once, though the file keeps two copies of it', () => {
    const box = `<w:txbxContent>${paragraph(run('Врезка'))}</w:txbxContent>`;
    const alternate =
      `<ve:AlternateContent><ve:Choice>${box}</ve:Choice>` +
      `<ve:Fallback>${box}</ve:Fallback></ve:AlternateContent>`;
    const body = paragraph(run('Текст'), `<w:r>${alternate}</w:r>`);
    assert.equal(textOf(body)?.match(/Врезка/g)?.length, 1);
  });

  it('breaks pages where Word did and never leaves an empty page', () => {
    const pageBreak = '<w:r><w:br w:type="page"/></w:r>';
    const rendered = '<w:r><w:lastRenderedPageBreak/><w:t>Вторая</w:t></w:r>';
    const body = paragraph(run('Первая'), pageBreak) + paragraph(rendered);
    const result = readWordprocessingText(document(body));
    assert.deepEqual(result, { pages: ['Первая', 'Вторая'], hasPageBreaks: true });
    assert.equal(readWordprocessingText(document(paragraph(run('Одна'))))?.hasPageBreaks, false);
  });

  it('understands other namespace prefixes, including none at all', () => {
    const custom = document(paragraph(run('Текст')))
      .replaceAll('w:', 'x:')
      .replace('xmlns:w=', 'xmlns:x=');
    assert.deepEqual(readWordprocessingText(custom)?.pages, ['Текст']);
    const bare = `<document xmlns="${main}"><body><p><r><t>Текст</t></r></p></body></document>`;
    assert.deepEqual(readWordprocessingText(bare)?.pages, ['Текст']);
  });

  it('refuses broken markup instead of returning half of the document', () => {
    const whole = document(paragraph(run('Текст')));
    assert.equal(readWordprocessingText(whole.slice(0, -20)), undefined);
    assert.equal(readWordprocessingText(whole.replace('</w:p>', '')), undefined);
    assert.equal(readWordprocessingText(whole.replace('<w:p>', '<w:p <')), undefined);
    assert.equal(readWordprocessingText(`<!DOCTYPE x [<!ENTITY a "b">]>${whole}`), undefined);
    assert.equal(readWordprocessingText(''), undefined);
  });
});
