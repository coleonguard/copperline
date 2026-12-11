import { sweep } from 'watchingeye';
import { eye } from '../src/eye';

// Every sweep (selftest, routes, monkey, crawl) for Copperline; playwright.config.ts runs each as a project.
sweep(eye);
