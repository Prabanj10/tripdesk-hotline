// Booking parsing, shared with the TripDesk Forge app (github: tripdesk, src/booking.js).
// A booking is a Jira issue whose description holds simple "Name: value" lines:
//   Type: Flight / From: Bengaluru (BLR) / Start: 2027-01-08 04:10 / Ref: EK 567 / Payment: Paid
// The hotline adds two optional lines: "Phone:" (the supplier's number) and "Contact:".
// Pure functions, no I/O.

export function adfToText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text || '';
  if (node.type === 'hardBreak') return '\n';
  const inner = (node.content || []).map(adfToText).join('');
  const blocks = ['paragraph', 'heading', 'listItem', 'codeBlock', 'blockquote', 'tableRow'];
  return blocks.includes(node.type) ? inner + '\n' : inner;
}

const TRANSPORT = ['flight', 'train', 'bus', 'transfer', 'ferry', 'car', 'taxi', 'cab'];
const STAY = ['hotel', 'stay', 'hostel', 'airbnb', 'resort', 'homestay', 'accommodation'];

export function categorize(type) {
  const t = String(type || '').toLowerCase();
  if (TRANSPORT.some((w) => t.includes(w))) return 'transport';
  if (STAY.some((w) => t.includes(w))) return 'stay';
  return 'activity';
}

// "2027-01-08 04:10", "2027-01-08T04:10" or "2027-01-08". Times are local to the trip,
// kept as naive UTC instants and always displayed in UTC (same rule as TripDesk).
export function parseDate(value) {
  if (!value) return null;
  const m = String(value).trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (!m) return null;
  const [, y, mo, d, h = '0', mi = '0'] = m;
  const date = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi));
  return Number.isNaN(date.getTime()) ? null : date;
}

const FIELD_NAMES = {
  type: 'type', from: 'from', to: 'to', start: 'start', 'check-in': 'start', checkin: 'start',
  depart: 'start', departs: 'start', end: 'end', 'check-out': 'end', checkout: 'end',
  arrive: 'end', arrives: 'end', location: 'location', city: 'location', cost: 'cost',
  price: 'cost', payment: 'payment', paid: 'payment', ref: 'ref', reference: 'ref',
  pnr: 'ref', travellers: 'travellers', travelers: 'travellers', notes: 'notes',
  phone: 'phone', tel: 'phone', contact: 'contact',
};

export function parseFields(text) {
  const fields = {};
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^\s*([A-Za-z-]+)\s*:\s*(.+?)\s*$/);
    if (!m) continue;
    const name = FIELD_NAMES[m[1].toLowerCase()];
    if (name && !(name in fields)) fields[name] = m[2];
  }
  return fields;
}

export function parseBooking({ key, summary, status, descriptionText }) {
  const f = parseFields(descriptionText);
  const type = f.type || guessType(summary);
  return {
    key,
    summary: summary || key,
    status: status || '',
    type: type || 'Activity',
    category: categorize(type || summary),
    from: f.from || '',
    to: f.to || '',
    location: f.location || f.to || '',
    start: parseDate(f.start),
    end: parseDate(f.end) || parseDate(f.start),
    cost: f.cost || '',
    payment: f.payment || '',
    ref: f.ref || '',
    travellers: f.travellers || '',
    notes: f.notes || '',
    phone: f.phone || '',
    contact: f.contact || '',
  };
}

function guessType(summary) {
  const s = String(summary || '').toLowerCase();
  for (const w of [...TRANSPORT, ...STAY]) if (s.includes(w)) return w[0].toUpperCase() + w.slice(1);
  return '';
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');

export function fmt(date) {
  if (!date) return 'no date';
  const d = date instanceof Date ? date : new Date(date);
  return `${DAYS[d.getUTCDay()]} ${pad(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

// Hours from `now` to `date`, one decimal place. Negative means in the past.
export function hoursBetween(now, date) {
  if (!date) return null;
  return Math.round(((date - now) / 3600000) * 10) / 10;
}
