import { FAULTS, KEY, PAGES, PINCODES, SERVICES, STEPS, TOPICS, isUnfinished, newWorld, nextFor, placeOf, placeOrder, rates, receive, reprint, sign, signatureOk, webhook, weigh } from './logic.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
};
const more = (text) => el('span', { className: 'r-more', textContent: text });
const say = (text) => {
  $('live').textContent = '';
  setTimeout(() => ($('live').textContent = text), 60);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const time = (at = new Date()) => at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const day = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** One press is one action: a double click counts once. */
const pressed = new Map();
function once(key) {
  const now = performance.now();
  if (now - (pressed.get(key) ?? -Infinity) < 600) return false;
  pressed.set(key, now);
  return true;
}
function button(key, text, act, label) {
  const b = el('button', { type: 'button', className: 'act', textContent: text });
  if (label) b.ariaLabel = label;
  b.dataset.key = key;
  b.addEventListener('click', () => once(key) && act());
  return b;
}
/** Redraws a list only when its data has changed, and keeps focus on the same button or moves it to `fallback`. */
const drawn = new Map();
function fill(id, data, row, fallback) {
  const now = JSON.stringify(data);
  if (drawn.get(id) === now) return;
  drawn.set(id, now);
  const box = $(id);
  const key = box.contains(document.activeElement) && document.activeElement.dataset.key;
  box.replaceChildren(...data.map(row));
  if (key) (box.querySelector(`[data-key="${key}"]`) ?? $(fallback)).focus();
}
function choices(id, name, options, picked, change) {
  for (const [value, label] of options) {
    const input = el('input', { type: 'radio', name, value, checked: value === picked, autocomplete: 'off' });
    input.addEventListener('change', () => change(value));
    $(id).append(el('label', {}, input, el('span', { textContent: label })));
  }
}

/* Tabs: arrow keys move between them, as in any tab list. */
const tabs = [...document.querySelectorAll('[role=tab]')];
function open(tab, focus) {
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute('aria-selected', on);
    t.tabIndex = on ? 0 : -1;
    $(t.getAttribute('aria-controls')).hidden = !on;
  }
  if (focus) tab.focus();
}
tabs.forEach((t, i) => {
  t.addEventListener('click', () => open(t));
  t.addEventListener('keydown', (e) => {
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    open(tabs[(to + tabs.length) % tabs.length], true);
  });
});

/* Orders and webhooks */
const world = newWorld();
const runs = new Map(); // order number -> what its webhooks have done so far
const log = [];
let current = placeOrder(world, PINCODES[0].code); // the next order, until its webhook is sent
const freshCard = (topic) => ({ active: false, kind: '', steps: Object.fromEntries(STEPS[topic].map((s) => [s, { state: 'waiting', note: '' }])) });

/** Sends one webhook to the service, then whatever the shop sends because of it. */
async function send(message) {
  const entry = { number: log.length + 1, message, at: time(), answer: null };
  log.unshift(entry);
  const { topic, order } = message;
  let card = null;
  if (await signatureOk(message.body, message.signature, KEY)) {
    if (!runs.has(order)) runs.set(order, { order: world.orders.get(order), cards: { paid: freshCard('paid'), shipped: freshCard('shipped') }, answers: {}, messages: {}, text: '' });
    const run = runs.get(order);
    run.messages[topic] ??= message;
    if (!run.cards[topic].active) card = run.cards[topic] = { ...freshCard(topic), active: true };
  }
  draw();
  const answer = await receive(world, message, {
    pace: () => wait(380),
    tell: (step, state, note = '') => {
      if (card) card.steps[step] = { state, note };
      draw();
    },
  });
  entry.answer = answer;
  if (card) {
    Object.assign(card, { active: false, kind: answer.kind });
    runs.get(order).answers[topic] = answer;
  }
  draw();
  for (let next; (next = nextFor(world, order)); ) await send(next);
  return answer;
}

/** Sends one order's webhooks and says how it ended. */
async function follow(messages, announce = true) {
  const id = messages[0].order;
  say(`Order ${id}: webhook sent.`);
  const answers = [];
  for (const m of messages) answers.push(await send(m));
  const run = runs.get(id);
  const failed = Object.values(run.answers).filter((a) => a.status === 500);
  const kinds = answers.map((a) => a.kind);
  if (kinds.includes('busy')) run.text = answers.find((a) => a.kind === 'busy').text;
  else if (failed.length) run.text = `Order ${id} is not finished. ${failed.map((a) => a.text).join(' ')} The answer was 500, so the shop will send the webhook again.`;
  else if (kinds.includes('unserved')) run.text = answers[0].text;
  else if (kinds.every((k) => k === 'nothing')) run.text = messages.length > 1 ? 'Both webhooks came again, and nothing shipped or printed twice.' : answers[0].text;
  else run.text = `Order ${id} is shipped as ${run.order.tracking}, and its label and sticker are printed.`;
  draw();
  if (announce) say(run.text);
}
const isActive = (run) => Object.values(run.cards).some((c) => c.active);

$('order').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!once('order')) return;
  if (runs.has(current.id)) current = placeOrder(world, $('pincode').value);
  current.pincode = $('pincode').value;
  follow([await webhook(world, 'paid', current)]);
  // On a phone the steps start below the button, so bring them up.
  if ($('cards').getBoundingClientRect().top > innerHeight * 0.6) $('run-h').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
});

/** The ways on from where an order stands. */
function waysOn(run) {
  if (isActive(run)) return [];
  const id = run.order.id;
  const failed = Object.keys(run.answers).filter((t) => run.answers[t].status === 500);
  const again = (topics) => follow(topics.map((t) => run.messages[t]));
  if (failed.length)
    return [
      world.fault === 'none'
        ? { key: `${id}-again`, text: 'Send the webhook again', act: () => again(failed) }
        : { key: `${id}-again`, text: 'Bring the courier back and send again', act: () => { $('fault').value = world.fault = 'none'; again(failed); } },
    ];
  if (run.answers.paid?.kind === 'unserved') {
    const to = PINCODES[0];
    return [{ key: `${id}-again`, text: 'Correct the pincode and send again', act: () => { run.order.pincode = to.code; again(['paid']); } }];
  }
  return [];
}

/* What the service does: one card for each webhook, one for the printed pages */
const STATE = { waiting: 'Waiting', now: 'Working', done: 'Done', earlier: 'Done earlier', failed: 'Failed' };
const CARDS = {
  paid: ['First message: order paid', {
    signature: ['Check the signature', 'It proves the shop sent the message.'],
    claim: ['Reserve the order', 'So a repeat cannot ship it twice.'],
    pincode: ['Check the pincode', 'Does the courier go there?'],
    shipment: ['Make the shipment', 'The courier gives a tracking number.'],
    fulfil: ['Mark the order shipped', 'The shop can tell the customer.'],
    pickup: ['Book the pickup', 'One a day collects every parcel.'],
  }],
  shipped: ['Second message: order shipped', {
    signature: ['Check the signature', 'Every message is checked.'],
    claim: ['Reserve the parcel', 'So a repeat cannot print it twice.'],
    label: ['Print the courier label', 'The courier makes this page.'],
    sticker: ['Print the box sticker', 'It goes on the box.'],
  }],
};
function stepCard({ topic, card }) {
  const [title, names] = CARDS[topic];
  const ol = el('ol');
  for (const [key, { state, note }] of Object.entries(card.steps)) {
    const left = state === 'waiting' && !card.active && card.kind;
    const word = left ? (card.kind === 'nothing' ? 'Not needed' : 'Not reached') : STATE[state];
    ol.append(el('li', { className: `s-${state}` }, el('p', {}, names[key][0], more(note || names[key][1])), el('p', { className: 's-word', textContent: word })));
  }
  return el('section', { className: 'card' }, el('h3', { textContent: title }), ol);
}
function pagesCard({ order, place, pincode, tracking, label, sticker }) {
  const page = (name, copies, ...lines) =>
    copies ? el('div', { className: 'paper' }, el('p', { className: 'r-more', textContent: `${name}, ${copies} ${copies === 1 ? 'copy' : 'copies'}` }), ...lines) : el('div', { className: 'paper blank' }, el('p', { textContent: `${name}: not printed yet` }));
  return el('section', { className: 'card' }, el('h3', { textContent: 'Printed pages' }),
    page(PAGES.label, label, el('p', { className: 'big', textContent: tracking }), el('p', { textContent: `Order ${order}` }), el('p', { textContent: `Sample address, ${place}, ${pincode}` })),
    page(PAGES.sticker, sticker, el('p', { className: 'big', textContent: `Order ${order}` }), el('p', { textContent: 'One sample item' })));
}

/* Parcels */
let show = 'all';
choices('show', 'show', [['all', 'All'], ['needs', 'Not finished']], 'all', (v) => { show = v; draw(); });
const confirming = new Set(); // reprints that wait for a second press
const printErrors = new Map();
function printCell(p, page) {
  const { at, copies } = p[page] ?? {};
  const key = `${p.order}-${page}`;
  const name = PAGES[page];
  const asked = p.confirm.includes(page);
  const press = () => {
    // Copies cost paper, so printing one again is asked twice.
    if (copies && !asked) {
      confirming.add(key);
      setTimeout(() => { if (confirming.delete(key)) draw(); }, 6000);
      draw();
      say(`This prints another ${name.toLowerCase()} for order ${p.order}. Press Print another copy.`);
      return;
    }
    confirming.delete(key);
    const result = reprint(world, p.order, page);
    if (result.ok) printErrors.delete(p.order);
    else printErrors.set(p.order, result.text);
    draw();
    say(result.text);
  };
  const text = asked ? 'Print another copy' : copies ? 'Reprint' : 'Print';
  return el('div', { className: 'out' },
    el('div', {}, el('p', { className: 'r-more', textContent: name }), el('p', { className: `state ${copies ? 's-done' : 's-waiting'}`, textContent: copies ? `Sent ${time(new Date(at))}${copies > 1 ? `, ${copies} copies` : ''}` : p.busy ? 'Printing' : 'Not printed' })),
    button(key, text, press, asked ? `This prints another ${name.toLowerCase()} for order ${p.order}. Press Print another copy` : `${text} the ${name.toLowerCase()} of order ${p.order}`));
}
const parcelRow = (p) =>
  el('li', { className: 'parcel' }, el('div', {}, el('p', { className: 'number', textContent: `#${p.order}` }), more(p.tracking)), printCell(p, 'label'), printCell(p, 'sticker'), ...(p.problem ? [el('p', { className: 'failed wide', textContent: p.problem })] : []));

/* Shipments */
const STATUS = { pending: 'Working', error: 'Not shipped', created: 'Shipment made', fulfilled: 'Shipped' };
function shipmentRow(s) {
  const run = runs.get(s.order);
  return el('li', {},
    el('p', { className: 'number', textContent: `#${s.order}` }),
    el('p', { className: s.error ? 'failed' : '' }, STATUS[s.status], ...(s.error ? [more(s.error)] : [])),
    el('p', {}, s.tracking ?? 'No tracking number', more(s.pickup ? `${s.pickup.id}, ${day(s.pickup.date)}` : 'No pickup yet')),
    el('div', { className: 'r-acts' }, ...s.ways.map((_, i) => { const w = waysOn(run)[i]; return button(w.key, w.text, w.act); })));
}

/* Webhooks */
const MODES = [['signed', 'As signed'], ['body', 'Changed body'], ['key', 'Wrong signature']];
const NOTES = {
  signed: 'This is the message exactly as the shop signed it.',
  body: 'The pincode was changed after signing, to send the parcel somewhere else.',
  key: 'The body is right, but the signature was made with a different key.',
};
choices('mode', 'mode', MODES, 'body', (v) => write(v));
$('key').textContent = KEY;
async function write(mode) {
  const { body, signature } = runs.get(current.id)?.messages.paid ?? (await webhook(world, 'paid', current));
  const other = PINCODES.find((p) => !body.includes(p.code)).code;
  $('hook-for').textContent = `Order ${current.id} is paid. Send its webhook`;
  $('mode-note').textContent = NOTES[mode];
  $('body').value = mode === 'body' ? body.replace(/"\d{6}"/, `"${other}"`) : body;
  $('signature').value = mode === 'key' ? await sign(body, 'a different key') : signature;
  $('hook-msg').textContent = '';
  for (const r of document.getElementsByName('mode')) r.checked = r.value === mode;
}
for (const id of ['body', 'signature'])
  $(id).addEventListener('input', () => {
    for (const r of document.getElementsByName('mode')) r.checked = false;
    $('mode-note').textContent = 'Changed by hand.';
    $('hook-msg').textContent = '';
  });
$('t-hooks').addEventListener('click', refresh);
$('t-hooks').addEventListener('focus', refresh);
let written = '';
/** Shows the latest order's message, without touching one the visitor is editing. */
function refresh() {
  const now = `${current.id} ${runs.has(current.id) || $('pincode').value}`;
  if (now === written) return;
  written = now;
  if (!runs.has(current.id)) current.pincode = $('pincode').value;
  write('body');
}
$('hook').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!once('hook')) return;
  const message = { topic: 'paid', order: current.id, body: $('body').value, signature: $('signature').value.trim() };
  $('hook-msg').textContent = 'Working.';
  if (await signatureOk(message.body, message.signature, KEY)) await follow([message], false);
  else await send(message);
  const { answer, number } = log.find((l) => l.message === message);
  // The shop's second message, sent because of this one, may have failed.
  const later = log.filter((l) => l.number > number && l.message.order === message.order && l.answer?.status === 500).map((l) => ` The order's second message then got 500: ${l.answer.text}`);
  $('hook-msg').textContent = `${ANSWER[answer.status]}. ${answer.text}${later.join('')}`;
  say($('hook-msg').textContent);
});
const ANSWER = { 200: '200, received', 401: '401, refused', 500: '500, send it again later' };
const logRow = (l) =>
  el('li', {}, el('p', { className: 'r-main' }, `${TOPICS[l.topic]}, order ${l.order}`, more(`Webhook ${l.number}, ${l.at}`)),
    el('p', { className: l.status && l.status !== 200 ? 'failed' : '' }, ANSWER[l.status] ?? 'Working', more(l.text)),
    el('div', { className: 'r-acts' }, button(`log-${l.number}`, 'Send again', () => resend(l.number), `Send webhook ${l.number} again`)));
async function resend(number) {
  const { message } = log.find((l) => l.number === number);
  const copy = { ...message };
  if (await signatureOk(copy.body, copy.signature, KEY)) return follow([copy]);
  say((await send(copy)).text);
}

/* Drawing */
function draw() {
  const run = runs.get(current.id);
  const cards = run?.cards ?? { paid: freshCard('paid'), shipped: freshCard('shipped') };
  const parcelOf = (id) => world.parcels.find((p) => p.order === id);
  const mine = parcelOf(current.id);
  fill('cards', [
    { topic: 'paid', card: cards.paid },
    { topic: 'shipped', card: cards.shipped },
    { order: current.id, place: placeOf(current.pincode).place, pincode: current.pincode, tracking: mine?.tracking, label: mine?.label?.copies, sticker: mine?.sticker?.copies },
  ], (c) => (c.topic ? stepCard(c) : pagesCard(c)));

  $('run-msg').textContent = !run ? 'Place an order, and these steps fill in.' : isActive(run) || !run.text ? `Order ${current.id} is on its way through.` : run.text;
  let ways = run ? waysOn(run) : [];
  if (run && !isActive(run) && !ways.length && run.messages.shipped)
    ways = [
      { key: 'both', text: 'Send both webhooks again', act: () => follow([run.messages.paid, run.messages.shipped]) },
      { key: 'fake', text: 'Fake a webhook', act: () => open($('t-hooks'), true) },
    ];
  fill('run-acts', ways.map((w) => ({ ...w, order: current.id })), ({ key }) => { const w = ways.find((x) => x.key === key); return button(w.key, w.text, w.act); }, 'run-h');

  const parcels = [...world.parcels].reverse();
  const unfinished = parcels.filter(isUnfinished).length;
  const shown = show === 'needs' ? parcels.filter(isUnfinished) : parcels;
  $('parcels-bar').hidden = !parcels.length;
  $('parcels-sum').textContent = unfinished ? `${unfinished} ${unfinished === 1 ? 'parcel has' : 'parcels have'} a page that did not print` : parcels.some((p) => p.busy) ? 'A parcel is printing' : 'All labels and stickers are out';
  $('parcels-empty').hidden = shown.length > 0;
  $('parcels-empty').textContent = parcels.length ? 'Every page has come out.' : 'No parcel yet. One shows here as soon as its order ships.';
  fill('parcels', shown.map((p) => ({ ...p, problem: printErrors.get(p.order) ?? (p.error ? `Not printed. ${p.error}` : ''), confirm: ['label', 'sticker'].filter((k) => confirming.has(`${p.order}-${k}`)) })), parcelRow, 'parcels-h');

  $('shipments-empty').hidden = world.shipments.length > 0;
  fill('shipments', [...world.shipments].reverse().map((s) => ({ ...s, ways: runs.has(s.order) ? waysOn(runs.get(s.order)).map((w) => w.text) : [] })), shipmentRow, 't-shipments');

  $('log-empty').hidden = log.length > 0;
  fill('log', log.map((l) => ({ number: l.number, at: l.at, topic: l.message.topic, order: l.message.order, status: l.answer?.status, text: l.answer?.text ?? '' })), logRow, 'log-h');
}

/* Checkout rates */
for (const id of ['pincode', 'r-pincode']) $(id).append(...PINCODES.map((p) => new Option(`${p.code}, ${p.place}${p.zone ? '' : ' (not served)'}`, p.code)));
$('fault').append(...FAULTS.map((f) => new Option(f.name, f.id)));
$('fault').addEventListener('change', () => { world.fault = $('fault').value; draw(); });
$('r-fault').append(...FAULTS.slice(0, 2).map((f) => new Option(f.name, f.id)));
$('r-items').append(...[1, 2, 3, 4, 5].map((n) => new Option(`${n} ${n === 1 ? 'item' : 'items'}, ${weigh(n)} g packed`, n)));
$('ask-rates').addEventListener('change', () => {
  $('rates').replaceChildren();
  $('rates-msg').textContent = 'Press Get rates for the new price.';
});
$('ask-rates').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = JSON.stringify({ pincode: $('r-pincode').value, items: Number($('r-items').value) });
  const answer = await rates({ ...world, fault: $('r-fault').value }, { body, signature: await sign(body, KEY) });
  $('rates-msg').textContent = answer.text;
  $('rates').replaceChildren(...answer.rates.map((r) => el('li', {}, el('p', { className: 'r-main', textContent: SERVICES[r.service] }), el('p', {}, el('span', { className: 'number', textContent: `₹${r.price}` }), more(`The courier asks ₹${r.cost.toFixed(2)}, rounded up to a whole rupee.`)))));
  say(answer.text);
});

open($('t-parcels'));
draw();
