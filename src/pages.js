// Two small HTML pages: a home page, and the live call view used in the demo video.
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const STYLE = `
  :root { color-scheme: light; --ink:#172B4D; --muted:#626F86; --line:#DCDFE4; --bg:#F7F8F9; --blue:#0C66E4; --green:#1F845A; --red:#C9372C; }
  * { box-sizing: border-box; }
  body { margin:0; font: 15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color:var(--ink); background:var(--bg); }
  main { max-width: 860px; margin: 0 auto; padding: 32px 20px; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  .sub { color: var(--muted); margin: 0 0 24px; }
`;

export function homeHtml({ displayPhone }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>TripDesk Hotline</title><style>${STYLE}
  .card { background:#fff; border:1px solid var(--line); border-radius:8px; padding:20px; }
  .num { font-size: 28px; font-weight: 600; letter-spacing: .5px; }
</style></head><body><main>
<h1>TripDesk Hotline</h1>
<p class="sub">A 24/7 voice agent for stranded travellers. Built with Twilio Conversation Relay and Claude.</p>
<div class="card">
  ${displayPhone ? `<p>Call</p><p class="num">${esc(displayPhone)}</p>` : '<p>The demo phone number is in the project README.</p>'}
  <p>Try: <em>"My flight E K five six seven was just cancelled at the gate. My name is Priya Sharma."</em><br>
  Or: <em>"I'm Rahul Menon, booking H F L three three nine zero. The hotel says they have no reservation for me."</em></p>
  <p class="sub">Demo data only. Every traveller and booking is fictional.</p>
</div>
</main></body></html>`;
}

export function liveViewHtml(token) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>TripDesk Hotline: live call</title><style>${STYLE}
  #log { display:flex; flex-direction:column; gap:10px; }
  .row { display:flex; }
  .bubble { max-width: 75%; padding: 10px 14px; border-radius: 12px; background:#fff; border:1px solid var(--line); }
  .caller { justify-content:flex-start; }
  .agent { justify-content:flex-end; }
  .agent .bubble { background:#E9F2FF; border-color:#CCE0FF; }
  .who { font-size:12px; color:var(--muted); margin-bottom:2px; }
  .tool { align-self:center; font: 13px/1.4 ui-monospace, Consolas, monospace; color:var(--muted); background:#fff; border:1px dashed var(--line); border-radius:6px; padding:4px 10px; }
  .tool.ok { border-color: #BAF3DB; }
  .tool.bad { border-color: #FFD5D2; color: var(--red); }
  .banner { align-self:stretch; padding:12px 14px; border-radius:8px; background:#DCFFF1; color:var(--green); font-weight:600; }
  .status { color: var(--muted); font-size: 13px; }
</style></head><body><main>
<h1>TripDesk Hotline: live call</h1>
<p class="sub status" id="status">Waiting for a call...</p>
<div id="log"></div>
<script>
  const log = document.getElementById('log');
  const status = document.getElementById('status');
  const add = (cls, html) => { const d = document.createElement('div'); d.className = cls; d.innerHTML = html; log.appendChild(d); d.scrollIntoView({ behavior: 'smooth', block: 'end' }); };
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' })[c]);
  const brief = (name, r) => {
    if (!r) return '';
    if (name === 'find_booking') return r.identified ? 'identified ' + esc(r.caller_name) + ' on ' + esc(r.trip?.key) + ' (' + esc(r.via) + ')' : esc(r.error || r.needs || 'not yet');
    if (name === 'get_options') return esc(r.urgency) + ' ' + esc(r.title) + (r.booking ? ': ' + esc(r.booking.summary) : '') + (r.affected?.length ? ', ' + r.affected.length + ' more at risk' : '');
    if (name === 'create_ticket') return r.ok ? 'ticket ' + esc(r.ticket_key) : esc(r.error);
    return r.ok === false ? esc(r.error) : 'ok';
  };
  const es = new EventSource('/live/events?token=${encodeURIComponent(token)}');
  es.onmessage = (m) => {
    const e = JSON.parse(m.data);
    if (e.type === 'start') { log.innerHTML = ''; status.textContent = 'Call in progress' + (e.knownCaller ? ' (caller ID recognised)' : ''); }
    if (e.type === 'say') add('row ' + (e.who === 'caller' ? 'caller' : 'agent'), '<div class="bubble"><div class="who">' + (e.who === 'caller' ? 'Caller' : 'Tara (agent)') + '</div>' + esc(e.text) + '</div>');
    if (e.type === 'tool') add('tool', '&#9881; ' + esc(e.name) + ' ' + esc(JSON.stringify(e.input)));
    if (e.type === 'tool_result') add('tool ' + (e.ok ? 'ok' : 'bad'), '&#8627; ' + brief(e.name, e.result));
    if (e.type === 'interrupt') add('tool', 'caller interrupted after: "' + esc(e.heard) + '"');
    if (e.type === 'end') add('banner', (e.reason === 'transfer' ? 'Transferred to the duty agent' : 'Call ended') + (e.ticketKey ? ' · ticket ' + esc(e.ticketKey) + (e.urgency ? ' (' + esc(e.urgency) + ')' : '') : ''));
    if (e.type === 'closed') status.textContent = 'Call finished' + (e.ticket ? ' · ticket ' + e.ticket : '');
  };
  es.onerror = () => { status.textContent = 'Reconnecting...'; };
</script>
</main></body></html>`;
}
