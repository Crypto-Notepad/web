import { describe } from 'node:test';
import type { BrowserType } from 'playwright';
import { testApp } from './app.ts';
import { testAutoLock } from './auto-lock.ts';
import { testDrafts } from './drafts.ts';
import { testGenerator } from './generator.ts';
import { testOpened } from './opened.ts';

const appParts = 3;

/** Every browser has its own file, and the groups of tests don't share anything, so all of them run at the same time */
export function testAll(engine: BrowserType): void {
    describe(engine.name(), { concurrency: true }, () => {
        for (let part = 0; part < appParts; part++) testApp(engine, part, appParts);
        testDrafts(engine);
        testOpened(engine);
        testAutoLock(engine);
        testGenerator(engine);
    });
}
