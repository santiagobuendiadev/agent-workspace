#!/usr/bin/env node
// Old name of scripts/office.mjs. A command «oficina» installed by 0.2 points here,
// so it keeps working after updating; «office install» writes the new one.
import { enforceRequirements } from '../server/requirements.mjs';
import { run } from './office.mjs';

enforceRequirements();
run(process.argv.slice(2)).then(
  (code) => (process.exitCode = code),
  (e) => {
    console.error(`\n  ${e.message}\n`);
    process.exitCode = 1;
  },
);
