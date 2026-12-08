'use strict';

// Work that runs after the response is sent (tagging, the generation job). On Vercel this is
// waitUntil, which keeps the function alive until the promise settles. Tests replace `run`.
const { waitUntil } = require('@vercel/functions');

module.exports = {
  run(promise) {
    return waitUntil(promise);
  },
};
