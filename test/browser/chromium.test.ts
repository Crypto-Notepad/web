import { chromium } from 'playwright';
import { testApp } from './app.ts';
import { testAutoLock } from './auto-lock.ts';
import { testDrafts } from './drafts.ts';
import { testGenerator } from './generator.ts';

testApp(chromium);
testGenerator(chromium);
testAutoLock(chromium);
testDrafts(chromium);
