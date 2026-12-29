import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dark, extraThemes, formatThemes, getContrast, getFreeName, getNameError, getStyles, isDark, light, parseColor, parseThemes } from '../../src/theme-colors.ts';

const codes = 'FFFFFF,000000,FFFFFF,F0F0F0,FFFFFF,000000,F0F0F0,000000,F0F0F0,000000,F0F0F0,0000FF';

test('themes are read and written as in the settings of the Windows app', () => {
    const text = `My%20theme:${codes}/%D0%9C%D0%BE%D1%8F%3A%2F:${codes}`;
    const themes = parseThemes(text);
    assert.deepEqual(themes.map(({ name }) => name), ['My theme', 'Моя:/']);
    assert.equal(themes[0]!.colors.statusText, '#0000FF');
    assert.equal(formatThemes(themes), text);
    assert.deepEqual(parseThemes(''), []);
});

test('damaged, repeated and extra themes are left out', () => {
    assert.deepEqual(parseThemes([`A:${codes}`, `a:${codes}`, 'B:FFFFFF', `C:${codes.replace('0000FF', 'red')}`, `:${codes}`, `%E0:${codes}`, `Dark:${codes}`, `system:${codes}`,
        `D:${codes}:1`, `E:${codes}`, `F:${codes}`, `G:${codes}`].join('/')).map(({ name }) => name), ['A', 'E', 'F']);
});

test('names', () => {
    const themes = parseThemes(`My theme:${codes}/My%20theme%202:${codes}`);
    assert.equal(getFreeName(themes), 'My theme 3');
    assert.equal(getFreeName([]), 'My theme');
    assert.match(getNameError(' ', themes)!, /Enter/);
    for (const name of ['MY THEME', 'light', 'Dark', 'System']) {
        assert.match(getNameError(name, themes)!, /already used/, name);
    }
    assert.equal(getNameError('Night', themes), null);
});

test('codes of colors', () => {
    for (const code of ['#1E90FF', '1e90ff', ' rgb(30, 144, 255) ', '30, 144, 255', '30 144 255', 'hsl(209.6, 100%, 55.9%)', 'hsv(209.6, 88.2%, 100%)', 'HSB(209.6; 88.2; 100)', 'rgb(30 144 255)']) {
        assert.equal(parseColor(code), '#1E90FF', code);
    }
    assert.equal(parseColor('#abc'), '#AABBCC');
    for (const [code, color] of [['hsl(0, 0%, 50%)', '#808080'], ['hsl(120, 100%, 25%)', '#008000'], ['hsl(360, 100%, 50%)', '#FF0000'], ['hsl(300, 50%, 75%)', '#DF9FDF'], ['hsv(60, 100%, 50%)', '#808000']] as const) {
        assert.equal(parseColor(code), color, code);
    }
    for (const code of ['', 'red', 'abc', '#12', '#1234567', 'rgb(256, 0, 0)', 'hsl(361, 0%, 0%)', 'hsl(0, 101%, 0%)', '1, 2', '1, 2, 3, 4', 'url(x)']) {
        assert.equal(parseColor(code), null, code);
    }
});

test('the standard themes are the same as in the styles of the page', () => {
    const css = readFileSync(new URL('../../src/style.css', import.meta.url), 'utf8');
    const [lightCss, darkCss] = [/:root \{(.*?)\}/s, /:root\[data-theme="dark"\] \{(.*?)\}/s].map((pattern) => pattern.exec(css)![1]!);
    for (const [colors, styles] of [[light, lightCss!], [dark, darkCss!]] as const) {
        const page = getStyles(colors).get(':root')!;
        const get = (name: string) => new RegExp(`${name}: (.*?);`).exec(styles)![1]!.toUpperCase();
        for (const name of ['--panel', '--window', '--field', '--button', '--text', '--accent', '--accent-text', '--error', '--blue', '--amber', '--red', '--green']) {
            assert.equal(page[name], get(name), name);
        }
        for (const name of ['--soft', '--line', '--divider', '--button-hover']) {
            assert.ok(getContrast(page[name]!, get(name)) < 1.35, `${name}: ${page[name]} is far from ${get(name)}`);
        }
    }
});

test('the text and the marks of the additional themes are easy to read', () => {
    assert.deepEqual([...extraThemes.keys()], ['standard-paper', 'standard-midnight', 'standard-black']);
    for (const [name, { colors }] of extraThemes) {
        for (const [part, style] of getStyles(colors)) {
            const back = style['--panel'];
            if (back) {
                assert.ok(getContrast(style['--text']!, back) >= 7, `${name} ${part} text`);
                assert.ok(getContrast(style['--soft']!, back) >= 4.5, `${name} ${part} soft`);
                assert.ok(getContrast(style['--error']!, back) >= 4.5, `${name} ${part} error`);
                assert.ok(getContrast(style['--accent']!, back) >= 4.4, `${name} ${part} accent ${getContrast(style['--accent']!, back)}`);
            }
        }
    }
});

test('dark colors and readable text', () => {
    assert.deepEqual(['#000000', '#7F7F7F', '#0000FF', '#2B2B2B'].map(isDark), [true, true, false, true]);
    assert.deepEqual(['#FFFFFF', '#808080'].map(isDark), [false, false]);
    assert.equal(getContrast('#000000', '#FFFFFF'), 21);
    assert.equal(getContrast('#123456', '#123456'), 1);
    const footer = getStyles({ ...light, statusBack: '#101010', statusText: '#EEEEEE' }).get('footer')!;
    assert.deepEqual([footer['color-scheme'], footer['--panel'], footer['--text']], ['dark', '#101010', '#EEEEEE']);
});
