import { webkit } from 'playwright';
import { testApp } from './app.ts';
import { testGenerator } from './generator.ts';

testApp(webkit);
testGenerator(webkit);
