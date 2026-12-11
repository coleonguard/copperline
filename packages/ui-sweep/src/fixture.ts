import { watchFixture } from 'watchingeye';
import { eye } from './eye';

/**
 * Drop-in for `@playwright/test`'s `test`: inside a sweep every page a test drives is observed (states, rules,
 * axe, console). The e2e specs, Playwright-agent specs and Explorbot's saved flows all use it.
 */
export const { test, expect } = watchFixture(eye);
