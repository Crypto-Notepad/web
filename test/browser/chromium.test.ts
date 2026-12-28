import { chromium } from 'playwright';
import { testAll } from './all.ts';

testAll(chromium);
