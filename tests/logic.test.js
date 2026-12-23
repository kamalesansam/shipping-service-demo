import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { KEY, STEPS, courierPaise, isUnfinished, newWorld, nextFor, pickupDate, placeOrder, rates, receive, reprint, sign, signatureOk, webhook, weigh } from '../src/logic.js';

/** Send a webhook, then whatever the store sends because of it. */
async function deliver(world, message, options) {
  const answers = [await receive(world, message, options)];
  while (world.outbox.length) answers.push(await receive(world, world.outbox.shift(), options));
  return answers;
}
async function start(pincode = '000110', fault = 'none') {
  const world = newWorld();
  world.fault = fault;
  const order = placeOrder(world, pincode);
  return { world, order, paid: await webhook(world, 'paid', order) };
}
const codes = (answers) => answers.map((a) => a.status);
const copies = (p) => [p.label?.copies ?? 0, p.sticker?.copies ?? 0];

test('the signature is HMAC-SHA256, checked against a published vector and Node', async () => {
  const hex = '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843'; // RFC 4231, case 2
  assert.equal(await sign('what do ya want for nothing?', 'Jefe'), Buffer.from(hex, 'hex').toString('base64'));
  const body = '{"order":1001}';
  assert.equal(await sign(body, KEY), createHmac('sha256', KEY).update(body).digest('base64'));
});

test('one changed character anywhere in the body or signature is refused', async () => {
  const { world, paid } = await start();
  assert.ok(await signatureOk(paid.body, paid.signature, KEY));
  for (const part of ['body', 'signature'])
    for (let i = 0; i < paid[part].length; i++) {
      const text = paid[part].slice(0, i) + (paid[part][i] === 'x' ? 'y' : 'x') + paid[part].slice(i + 1);
      assert.equal((await receive(world, { ...paid, [part]: text })).status, 401);
    }
  assert.equal((await receive(world, { ...paid, signature: '' })).status, 401);
  assert.equal((await receive(world, { ...paid, signature: await sign(paid.body, 'another key') })).status, 401);
  assert.deepEqual([world.shipments, world.parcels, world.courier.shipments], [[], [], []]);
});

test('a paid order goes all the way, in order', async () => {
  const { world, order, paid } = await start();
  const done = [];
  const answers = await deliver(world, paid, { tell: (step, state) => state === 'done' && done.push(step) });
  assert.deepEqual(codes(answers), [200, 200]);
  assert.deepEqual(done, [...STEPS.paid, ...STEPS.shipped]);
  assert.equal(order.tracking, 'SAMPLE-0001');
  assert.equal(world.shipments[0].status, 'fulfilled');
  assert.deepEqual(copies(world.parcels[0]), [1, 1]);
  assert.equal(isUnfinished(world.parcels[0]), false);
});

test('the same webhooks again ship nothing and print nothing', async () => {
  const { world, order, paid } = await start();
  await deliver(world, paid);
  const shipped = await webhook(world, 'shipped', order);
  for (const message of [paid, shipped, paid, shipped]) assert.equal((await receive(world, message)).kind, 'nothing');
  assert.equal(world.courier.shipments.length, 1);
  assert.equal(world.courier.pickups.length, 1);
  assert.deepEqual(copies(world.parcels[0]), [1, 1]);
});

test('two copies at the same moment: one run ships, the other is told to try later', async () => {
  const { world, paid } = await start();
  const pace = () => new Promise((r) => setTimeout(r, 1));
  const both = await Promise.all([receive(world, paid, { pace }), receive(world, paid, { pace })]);
  assert.deepEqual(codes(both).sort(), [200, 500]);
  assert.equal(world.courier.shipments.length, 1);
});

test('a pincode the courier does not serve is recorded, not retried, and ships once corrected', async () => {
  const { world, order, paid } = await start('000990');
  assert.deepEqual(codes(await deliver(world, paid)), [200]);
  assert.match(world.shipments[0].error, /does not serve 000990/);
  assert.equal(world.courier.shipments.length, 0);
  order.pincode = '000110'; // changed in the shop; the webhook still says 000990
  assert.deepEqual(codes(await deliver(world, paid)), [200, 200]);
  assert.equal(world.shipments[0].status, 'fulfilled');
});

for (const [fault, first, retry] of [
  ['down', [500], STEPS.paid],
  ['lost', [500], ['signature', 'claim', 'fulfil', 'pickup']],
  ['pickup', [500, 200], ['signature', 'claim', 'pickup']],
])
  test(`after "${fault}", a retry does only what is missing`, async () => {
    const { world, paid } = await start('000110', fault);
    assert.deepEqual(codes(await deliver(world, paid)), first);
    assert.ok(world.shipments[0].error);
    world.fault = 'none';
    const done = [];
    assert.equal((await receive(world, paid, { tell: (step, state) => state === 'done' && done.push(step) })).status, 200);
    while (world.outbox.length) await receive(world, world.outbox.shift());
    assert.deepEqual(done, retry);
    assert.equal(world.shipments[0].error, null);
    assert.equal(world.courier.shipments.length, 1);
    assert.deepEqual(copies(world.parcels[0]), [1, 1]);
  });

test('a missing label does not hold back the sticker, and the retry prints only the label', async () => {
  const { world, order, paid } = await start('000110', 'label');
  assert.deepEqual(codes(await deliver(world, paid)), [200, 500]);
  assert.deepEqual(copies(world.parcels[0]), [0, 1]);
  assert.ok(isUnfinished(world.parcels[0]));
  world.fault = 'none';
  await receive(world, await webhook(world, 'shipped', order));
  assert.deepEqual(copies(world.parcels[0]), [1, 1]);
  assert.equal(isUnfinished(world.parcels[0]), false);
});

test('a reprint sends one more copy, records a failure, and waits for a webhook that is printing', async () => {
  const { world, paid } = await start();
  await deliver(world, paid);
  assert.ok(reprint(world, 1001, 'label').ok);
  assert.deepEqual(copies(world.parcels[0]), [2, 1]);
  world.fault = 'down';
  assert.equal(reprint(world, 1001, 'label').ok, false);
  assert.ok(isUnfinished(world.parcels[0]));
  world.parcels[0].busy = true;
  assert.equal(reprint(world, 1001, 'sticker').ok, false);
  assert.deepEqual(copies(world.parcels[0]), [2, 1]);
});

test('one pickup a day, with a cut-off in India time', async () => {
  assert.equal(pickupDate(new Date('2026-12-23T07:29:00Z')), '2026-12-23'); // 12:59
  assert.equal(pickupDate(new Date('2026-12-23T07:30:00Z')), '2026-12-24'); // 13:00
  assert.equal(pickupDate(new Date('2026-12-31T20:00:00Z')), '2027-01-01'); // 01:30 the next day
  const { world, paid } = await start();
  const clock = () => new Date('2026-12-23T05:00:00Z');
  await deliver(world, paid, { clock });
  await deliver(world, await webhook(world, 'paid', placeOrder(world, '000220')), { clock });
  assert.equal(world.courier.pickups.length, 1);
  assert.equal(world.shipments[1].pickup.joined, true);
});

test('rates: whole rupees, never under the cost, by weight and distance', async () => {
  const world = newWorld();
  const ask = async (pincode, items) => {
    const body = JSON.stringify({ pincode, items });
    return rates(world, { body, signature: await sign(body, KEY) });
  };
  for (const pincode of ['000110', '000220'])
    for (let items = 1; items <= 5; items++)
      for (const r of (await ask(pincode, items)).rates) {
        assert.equal(Math.round(r.cost * 100), courierPaise(pincode, weigh(items), r.service));
        assert.ok(Number.isInteger(r.price) && r.price >= r.cost && r.price < r.cost + 1);
      }
  assert.deepEqual((await ask('000110', 1)).rates.map((r) => r.price), [48, 77]);
  assert.deepEqual((await ask('000110', 3)).rates.map((r) => r.price), [69, 115]);
  const none = await ask('000990', 1);
  assert.deepEqual([none.status, none.rates], [200, []]);
  world.fault = 'down';
  assert.equal((await ask('000110', 1)).status, 503);
  assert.equal((await rates(world, { body: '{}', signature: 'x' })).status, 401);
});

test('with two orders under way, each takes only its own messages', async () => {
  const world = newWorld();
  const a = placeOrder(world, '000110');
  const b = placeOrder(world, '000110');
  await Promise.all([a, b].map(async (o) => receive(world, await webhook(world, 'paid', o))));
  assert.equal(world.outbox.length, 2);
  assert.equal(nextFor(world, b.id).order, b.id);
  assert.equal(nextFor(world, b.id), null);
  assert.equal(nextFor(world, a.id).order, a.id);
  assert.equal(world.outbox.length, 0);
});
