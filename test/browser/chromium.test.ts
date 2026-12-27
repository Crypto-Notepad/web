import { chromium } from 'playwright';
import { testApp } from './app.ts';
import { testAutoLock } from './auto-lock.ts';
import { testGenerator } from './generator.ts';

testApp(chromium);
testGenerator(chromium);
testAutoLock(chromium);
