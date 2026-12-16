import test from 'node:test';
import { createFakeServer } from './fakeServer.mjs';
import { runScenarios } from './scenarios.mjs';

runScenarios(test, createFakeServer);
