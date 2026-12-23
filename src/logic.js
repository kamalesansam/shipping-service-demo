// The rules of the demo, with no page code, so `npm test` can check them.
// Every name, code, price and key here is invented.

export const KEY = 'sample-key-for-this-demo';

/* Signatures: HMAC-SHA256 over the exact text of the body, in base64. */
const bytes = (text) => new TextEncoder().encode(text);
export async function sign(body, key) {
  const k = await crypto.subtle.importKey('raw', bytes(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', k, bytes(body)))));
}
export async function signatureOk(body, signature, key) {
  const right = await sign(body, key);
  if (signature.length !== right.length) return false;
  let differ = 0; // looks at every character, so the time taken gives nothing away
  for (let i = 0; i < right.length; i++) differ |= right.charCodeAt(i) ^ signature.charCodeAt(i);
  return differ === 0;
}

/* The sample courier. No real pincode starts with 0. */
export const PINCODES = [
  { code: '000110', place: 'Sample Town', zone: 'near' },
  { code: '000220', place: 'Sample Hills', zone: 'far' },
  { code: '000990', place: 'Sample Island', zone: null },
];
export const placeOf = (code) => PINCODES.find((p) => p.code === code);

export const FAULTS = [
  { id: 'none', name: 'Working' },
  { id: 'down', name: 'Not answering' },
  { id: 'lost', name: 'Ships, but its reply is lost' },
  { id: 'pickup', name: 'Pickup booking is down' },
  { id: 'label', name: 'Label download is down' },
];

/** Something that may work later. The shop is asked to send the webhook again. */
export class TryLater extends Error {}

const courier = {
  up(world) {
    if (world.fault === 'down') throw new TryLater('The courier is not answering.');
  },
  serves(world, code) {
    this.up(world);
    return Boolean(placeOf(code)?.zone);
  },
  find(world, order) {
    this.up(world);
    return world.courier.shipments.find((s) => s.order === order)?.tracking ?? null;
  },
  ship(world, order) {
    this.up(world);
    const tracking = `SAMPLE-${String(world.courier.shipments.length + 1).padStart(4, '0')}`;
    world.courier.shipments.push({ order, tracking });
    if (world.fault === 'lost') throw new TryLater('No reply from the courier. It may have made the shipment, or not.');
    return tracking;
  },
  pickup(world, date) {
    this.up(world);
    if (world.fault === 'pickup') throw new TryLater('The courier could not book a pickup.');
    const booked = world.courier.pickups.find((p) => p.date === date);
    if (booked) return { ...booked, joined: true };
    const pickup = { id: `Pickup ${world.courier.pickups.length + 1}`, date };
    world.courier.pickups.push(pickup);
    return { ...pickup, joined: false };
  },
  label(world) {
    this.up(world);
    if (world.fault === 'label') throw new TryLater('The courier did not send its label.');
  },
};

/** Orders before the cut-off go with that day's pickup, later ones with the next day's. India time. */
export const CUTOFF = 13;
export function pickupDate(now) {
  const india = new Date(now.getTime() + 5.5 * 3_600_000);
  if (india.getUTCHours() >= CUTOFF) india.setUTCDate(india.getUTCDate() + 1);
  return india.toISOString().slice(0, 10);
}

/* The world: the shop's orders, the courier's books and the service's own records. */
export const newWorld = () => ({
  key: KEY,
  fault: 'none',
  orders: new Map(),
  courier: { shipments: [], pickups: [] },
  shipments: [],
  parcels: [],
  outbox: [], // webhooks the shop has still to send
});
export function placeOrder(world, pincode) {
  const order = { id: 1001 + world.orders.size, pincode, tracking: null };
  world.orders.set(order.id, order);
  return order;
}

export const TOPICS = { paid: 'Order paid', shipped: 'Order shipped' };
export async function webhook(world, topic, order) {
  const body = JSON.stringify({ order: order.id, pincode: order.pincode });
  return { topic, order: order.id, body, signature: await sign(body, world.key) };
}

/** Takes the next webhook the shop has waiting for this one order, and leaves other orders' alone. */
export function nextFor(world, orderId) {
  const at = world.outbox.findIndex((m) => m.order === orderId);
  return at < 0 ? null : world.outbox.splice(at, 1)[0];
}

export const STEPS = {
  paid: ['signature', 'claim', 'pincode', 'shipment', 'fulfil', 'pickup'],
  shipped: ['signature', 'claim', 'label', 'sticker'],
};

/**
 * The service receives one webhook. Returns { status, kind, text }.
 * 200: the shop can stop sending. 401: refused. 500: send it again later.
 * `tell(step, state, note)` reports progress and `pace()` waits, so the page can show each step.
 */
export async function receive(world, message, { tell = () => {}, pace = async () => {}, clock = () => new Date() } = {}) {
  tell('signature', 'now');
  await pace();
  if (!(await signatureOk(message.body, message.signature, world.key))) {
    tell('signature', 'failed', 'It does not match the body.');
    return { status: 401, kind: 'refused', text: 'The signature does not match the body, so nothing was shipped or printed.' };
  }
  tell('signature', 'done', 'It matches the body.');
  // Only the order's number is taken from the message. The rest is read from the shop.
  const order = world.orders.get(JSON.parse(message.body).order);
  if (!order) return { status: 200, kind: 'nothing', text: 'The shop has no such order.' };
  try {
    return await (message.topic === 'paid' ? ship : print)({ world, order, tell, pace, clock });
  } catch (err) {
    if (!(err instanceof TryLater)) throw err;
    return { status: 500, kind: 'failed', text: err.message };
  }
}

/** One run at a time owns a record. A finished record is left alone. */
function claim(list, order, fresh, finished) {
  const row = list.find((r) => r.order === order.id);
  if (!row) {
    const made = { order: order.id, ...fresh, error: null, busy: true };
    list.push(made);
    return { state: 'new', row: made };
  }
  if (finished(row)) return { state: 'finished', row };
  if (row.busy) return { state: 'busy', row };
  Object.assign(row, { busy: true, error: null });
  return { state: 'again', row };
}
const busy = (tell) => {
  tell('claim', 'failed', 'Another run has it.');
  return { status: 500, kind: 'busy', text: 'This order is already being handled. The answer asks the shop to try once more in a while.' };
};

async function ship({ world, order, tell, pace, clock }) {
  tell('claim', 'now');
  await pace();
  const { state, row } = claim(world.shipments, order, { status: 'pending', tracking: null, pickup: null }, (r) => r.status === 'fulfilled' && Boolean(r.pickup));
  if (state === 'finished') {
    tell('claim', 'earlier', 'This order is already finished.');
    return { status: 200, kind: 'nothing', text: `Nothing to do. Order ${order.id} already has tracking number ${row.tracking}.` };
  }
  if (state === 'busy') return busy(tell);
  tell('claim', 'done', state === 'again' ? 'Picked up where it stopped.' : 'Only this run may ship it.');

  let step = 'pincode';
  try {
    if (row.tracking) {
      tell('pincode', 'earlier');
      tell('shipment', 'earlier', `Tracking number ${row.tracking}.`);
    } else {
      tell('pincode', 'now');
      await pace();
      // After a failed run, ask first: the courier may have made the shipment already.
      let tracking = state === 'again' ? courier.find(world, order.id) : null;
      if (tracking) {
        tell('pincode', 'earlier');
        tell('shipment', 'earlier', `The courier already had ${tracking}. No second one was made.`);
      } else {
        if (!courier.serves(world, order.pincode)) {
          Object.assign(row, { status: 'error', error: `The courier does not serve ${order.pincode}.` });
          tell('pincode', 'failed', row.error);
          return { status: 200, kind: 'unserved', text: `Not shipped. ${row.error} Sending it again would not help, so the shop is told to stop.` };
        }
        tell('pincode', 'done', `The courier serves ${order.pincode}.`);
        step = 'shipment';
        tell('shipment', 'now');
        await pace();
        tracking = courier.ship(world, order.id);
        tell('shipment', 'done', `Tracking number ${tracking}.`);
      }
      Object.assign(row, { tracking, status: 'created' });
    }

    step = 'fulfil';
    if (row.status === 'fulfilled') tell('fulfil', 'earlier');
    else {
      tell('fulfil', 'now');
      await pace();
      order.tracking = row.tracking;
      row.status = 'fulfilled';
      world.outbox.push(await webhook(world, 'shipped', order)); // the shop says the order has shipped
      tell('fulfil', 'done', 'The shop has the tracking number.');
    }

    step = 'pickup';
    tell('pickup', 'now');
    await pace();
    const pickup = courier.pickup(world, pickupDate(clock()));
    row.pickup = pickup;
    tell('pickup', 'done', pickup.joined ? `Joins ${pickup.id}, booked earlier for that day.` : `${pickup.id} is booked.`);
    return { status: 200, kind: 'done', text: `Order ${order.id} is shipped. Tracking number ${row.tracking}.` };
  } catch (err) {
    row.error = err.message;
    if (!row.tracking) row.status = 'error';
    tell(step, 'failed', err.message);
    throw err;
  } finally {
    row.busy = false;
  }
}

/* Printing: a courier label and a box sticker for each parcel. */
export const PAGES = { label: 'Courier label', sticker: 'Box sticker' };
function printPage(world, parcel, page, clock) {
  if (page === 'label') courier.label(world); // the label is the courier's own page
  parcel[page] = { at: clock(), copies: (parcel[page]?.copies ?? 0) + 1 };
}

async function print({ world, order, tell, pace, clock }) {
  tell('claim', 'now');
  await pace();
  if (!order.tracking) {
    tell('claim', 'failed', 'No tracking number yet.');
    return { status: 200, kind: 'nothing', text: 'Nothing to print. The order has no tracking number yet.' };
  }
  const { state, row } = claim(world.parcels, order, { tracking: order.tracking, label: null, sticker: null }, (r) => Boolean(r.label && r.sticker));
  if (state === 'finished') {
    tell('claim', 'earlier', 'Both pages have already printed.');
    return { status: 200, kind: 'nothing', text: `Nothing to print. The label and sticker of order ${order.id} went out earlier.` };
  }
  if (state === 'busy') return busy(tell);
  tell('claim', 'done', state === 'again' ? 'Picked up where it stopped.' : 'Only this run may print it.');
  let failed = null;
  for (const page of ['label', 'sticker']) {
    if (row[page]) {
      tell(page, 'earlier');
      continue;
    }
    tell(page, 'now');
    await pace();
    try {
      printPage(world, row, page, clock);
      tell(page, 'done', 'Sent to the printer.');
    } catch (err) {
      // One page failing does not hold back the other.
      failed = err;
      row.error = err.message;
      tell(page, 'failed', err.message);
    }
  }
  row.busy = false;
  if (failed) throw failed;
  return { status: 200, kind: 'done', text: `The label and sticker of order ${order.id} are printed.` };
}

/** Print or Reprint, pressed by a person. Turned down if the service is already at work on that parcel. */
export function reprint(world, id, page, clock = () => new Date()) {
  const parcel = world.parcels.find((p) => p.order === id);
  if (parcel.busy) return { ok: false, text: 'This parcel is printing now. Press again when it has finished.' };
  try {
    printPage(world, parcel, page, clock);
    if (page === 'label') parcel.error = null; // only the label can fail
    return { ok: true, text: `${PAGES[page]} of order ${id} sent to the printer.` };
  } catch (err) {
    parcel.error = err.message;
    return { ok: false, text: `Not printed. ${err.message}` };
  }
}
/** A parcel with a page still to come out, and nobody printing it. */
export const isUnfinished = (parcel) => !parcel.busy && Boolean(parcel.error || !parcel.label || !parcel.sticker);

/* Checkout rates. Prices are in whole paise and invented: the first 500 g, then each further 500 g. */
const TARIFF = {
  near: { standard: [4720, 2160], express: [7640, 3830] },
  far: { standard: [6680, 3150], express: [11260, 5290] },
};
export const SERVICES = { standard: 'Standard', express: 'Express' };
export const weigh = (items) => items * 180 + 40; // grams, with packing
export function courierPaise(code, grams, service) {
  const [first, more] = TARIFF[placeOf(code).zone][service];
  return first + more * (Math.ceil(grams / 500) - 1);
}

/** The shop asks what shipping costs. The request is signed like a webhook. */
export async function rates(world, { body, signature }) {
  if (!(await signatureOk(body, signature, world.key))) return { status: 401, rates: [], text: 'Refused. The signature does not match the request.' };
  const { pincode, items } = JSON.parse(body);
  try {
    if (!courier.serves(world, pincode)) return { status: 200, rates: [], text: `No rates. The courier does not serve ${pincode}, so the shop cannot offer delivery.` };
  } catch {
    return { status: 503, rates: [], text: 'No price, because the courier is not answering. The shop shows its own backup rates instead.' };
  }
  const grams = weigh(items);
  const list = Object.keys(SERVICES).map((service) => {
    const paise = courierPaise(pincode, grams, service);
    return { service, cost: paise / 100, price: Math.ceil(paise / 100) };
  });
  return { status: 200, rates: list, text: `Two rates for ${pincode}: ${list.map((r) => `${SERVICES[r.service]} ₹${r.price}`).join(', ')}.` };
}
