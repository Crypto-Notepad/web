import { chromium } from 'playwright';
import { testApp } from './app.ts';

testApp(chromium);
