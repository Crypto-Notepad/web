import { chromium } from 'playwright';
import { testApp } from './app.ts';
import { testGenerator } from './generator.ts';

testApp(chromium);
testGenerator(chromium);
