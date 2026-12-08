import { tick } from './worker.js';

try {
  console.log(JSON.stringify(await tick()));
} catch {
  console.error('ScoutAI worker tick failed');
  process.exitCode = 1;
}
