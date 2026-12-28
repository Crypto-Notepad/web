import { firefox } from 'playwright';
import { testApp } from './app.ts';
import { testAutoLock } from './auto-lock.ts';
import { testDrafts } from './drafts.ts';
import { testGenerator } from './generator.ts';

testApp(firefox);
testGenerator(firefox);
testAutoLock(firefox);
testDrafts(firefox);
