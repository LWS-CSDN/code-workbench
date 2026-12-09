const { test } = require('node:test');
const assert = require('node:assert/strict');
test('greetings follow local time boundaries and account-add context', async () => {
 const { memberGreeting } = await import('../src/member-greeting.mjs');
 for (const hour of [5, 8, 11]) assert.equal(memberGreeting(hour, false), 'Good morning.');
 for (const hour of [12, 15, 17]) assert.equal(memberGreeting(hour, false), 'Hello. Good to see you.');
 for (const hour of [18, 20, 21]) assert.equal(memberGreeting(hour, false), 'Good evening.');
 for (const hour of [22, 0, 4]) assert.equal(memberGreeting(hour, false), 'A quiet night. Welcome.');
 assert.equal(memberGreeting(8, true), 'Welcome. Add another account.');
 assert.equal(memberGreeting(23, true), 'Welcome. Add another account.');
});
