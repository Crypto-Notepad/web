import { firefox } from 'playwright';
import { testApp } from './app.ts';
import { testGenerator } from './generator.ts';

testApp(firefox);
testGenerator(firefox);
