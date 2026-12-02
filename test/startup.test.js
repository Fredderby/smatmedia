import { test } from 'node:test';
import assert from 'node:assert/strict';

import { waitForDatabase } from '../src/server.js';

test('waitForDatabase retries transient EAI_AGAIN until schema is ready', async () => {
  let calls = 0;
  const sleeps = [];
  const schemaCheck = async () => {
    calls += 1;
    if (calls < 3) {
      const err = new Error('temporary DNS');
      err.code = 'EAI_AGAIN';
      err.syscall = 'getaddrinfo';
      err.hostname = 'db';
      throw err;
    }
  };

  await waitForDatabase({}, {
    attempts: 3,
    delayMs: 25,
    schemaCheck,
    sleep: async (ms) => { sleeps.push(ms); },
  });

  assert.equal(calls, 3);
  assert.deepEqual(sleeps, [25, 25]);
});
