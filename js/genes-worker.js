import { breed } from './genes-core.js';

onmessage = (e) => postMessage({ done: breed(e.data.clones, e.data.goal, (round) => postMessage({ round })) });
