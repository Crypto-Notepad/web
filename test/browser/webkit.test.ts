import { webkit } from 'playwright';
import { testApp } from './app.ts';
import { testAutoLock } from './auto-lock.ts';
import { testDrafts } from './drafts.ts';
import { testGenerator } from './generator.ts';

testApp(webkit);
testGenerator(webkit);
testAutoLock(webkit);
testDrafts(webkit);
