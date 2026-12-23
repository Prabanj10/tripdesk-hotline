# TripDesk Hotline

**A 24/7 voice agent for stranded travellers. Call at 2 AM, and it finds your booking, explains your options and hands a complete case to the human duty agent in Jira Service Management.**

Built for the [Twilio Voice AI Hackathon](https://twilio.devpost.com) (Track 1: The Voice AI Agent) with **Twilio Conversation Relay** and **Claude**.

> 📞 **Call the demo line:** `+_ __ ____ ____` *(added when the number is live)*
> Try: *"My flight E K five six seven was just cancelled at the gate. I'm Priya Sharma."*
> Or: *"I'm Rahul Menon, booking H F L three three nine zero. The hotel says they have no reservation."*
> Press **0** at any time for the (simulated) duty agent. All travellers and bookings are fictional, and the demo clock is set to 2 AM on 8 Jan 2027.

## The problem

A flight is cancelled at the gate at 2 AM. Six colleagues are standing at Bengaluru airport, with a hotel in Dubai booked from today. They call the travel desk and get a phone tree, or wake someone who has to dig through three tools to find the itinerary. By morning, the person who picks up the case has to ask the whole story again.

## What the hotline does

- **Recognises the caller.** It matches the caller ID to a traveller, or accepts a booking reference however it is spoken ("E K five six seven", "M B S double eight two one three") together with a name on the booking. It shares no details until the caller is identified.
- **Works out what the disruption breaks.** It finds the booking affected and checks what comes next (the hotel tonight, tomorrow's transfer) to set urgency from P1 to P3.
- **Explains the options in plain speech:** rebooking (and what the desk can approve), a hotel tonight, protecting onward bookings, who to call, and local emergency numbers. Every option comes from the travel desk's playbooks, not from the model's imagination.
- **Opens a Jira Service Management request** for the duty agent with the summary, the actions agreed, the bookings at risk and other problems on the trip (from TripDesk's clash checks). The full transcript is added as an internal comment. It then reads the ticket number back to the caller.
- **Behaves like a good phone agent.** Replies stream, so it starts speaking within a second or two. It stops when you talk over it and keeps track of what you actually heard. It asks once if you've gone quiet, transfers when you ask for a person (or press 0), and still files the case if you hang up halfway.

It is the phone channel for **TripDesk**, the author's Atlassian Forge app, where trips are Jira epics and bookings are child issues. The hotline uses the same booking format and clash engine. Its tickets carry `Trip: TRIP-1`, so the TripDesk panel shows the agent the full itinerary next to the request.

## How it works

```mermaid
flowchart LR
    caller(["Traveller"]) -- call --> tw["Twilio number +<br/>Conversation Relay"]
    tw <-- "WebSocket: text in, text tokens out" --> srv["Hotline server<br/>(Node, Fastify)"]
    srv <-- "streaming + tool use" --> claude["Claude"]
    srv -- "REST" --> jsm["Jira Service Management"]
    srv -- "hand-off: Dial duty agent" --> tw
```

The full diagram, a call sequence and the design decisions are in **[docs/architecture.md](docs/architecture.md)**.

## Run it locally (no phone or Twilio credit needed)

Requirements: Node 20+ (tested on 22).

```powershell
npm install
```

```powershell
npm test
```

The 48 tests cover spoken-reference parsing, caller identification and its guardrail, urgency and options, the JSM REST calls (mocked), Twilio signatures (checked against the official SDK), and whole calls through the session and over a real WebSocket: streaming, tool loop, interruptions, silence, keypad, transfer and hang-up.

To talk to the agent as text, copy `.env.example` to `.env`, set `ANTHROPIC_API_KEY`, then start the server:

```powershell
npm start
```

In a second terminal, play the demo call:

```powershell
npm run simulate -- --script demo --from +910000000101
```

Or type as the caller yourself (`/0` presses 0, `/quit` hangs up):

```powershell
npm run simulate
```

The simulator speaks the same WebSocket protocol as Conversation Relay and prints how long the first words took. Without Jira settings, tickets are saved as JSON in `data/tickets/`.

## Put it on a real phone number

1. **Twilio account and credit.** Conversation Relay isn't available on trial accounts, so upgrade the account (the hackathon's $25 promo code works) and buy a number with Voice capability.
2. **A public URL** for the server:
   - Local, with [ngrok](https://ngrok.com): run `ngrok http 8080` and put the `https://...` address in `PUBLIC_URL` in `.env`.
   - Hosted, with [Render](https://render.com): create a Blueprint from this repo (`render.yaml`) and set the secret env vars in the dashboard. Render provides the public URL. Use a paid instance while judges may call, because a free instance sleeps.
3. **Point the number at the server.** In the Twilio Console, open *Phone Numbers → Manage → Active numbers → your number → Voice configuration*. Set *A call comes in* to **Webhook**, `https://YOUR-HOST/twiml`, **HTTP POST**.
4. **Lock it down.** Set `TWILIO_AUTH_TOKEN` so that only Twilio-signed webhooks and WebSocket connections are accepted.
5. Call the number.

Optional settings in `.env`:

| Variable | What for |
|---|---|
| `JIRA_SITE`, `JIRA_EMAIL`, `JIRA_API_TOKEN`, `JSM_PROJECT_KEY`, `JSM_REQUEST_TYPE` | Create real JSM requests. `npm run check-jira` checks them without creating anything. |
| `HUMAN_AGENT_NUMBER` | A real person to transfer to. Without it, transfers end with a call-back promise. |
| `DEMO_CALLER_PHONE` | Your phone number, treated as Priya so caller-ID recognition shows in the demo. |
| `DEMO_NOW` | The trip-local time the agent acts as if it is (the demo trip is 8–13 Jan 2027). |
| `LIVE_VIEW_TOKEN` | Turns on `/live?token=...`, a live transcript of the call with tool calls, for the demo video. |
| `CR_TTS_PROVIDER`, `CR_VOICE`, `CR_LANGUAGE` | Conversation Relay voice settings (empty = Twilio defaults). |
| `ANTHROPIC_MODEL` | `claude-haiku-5-5` (default, lowest latency) or `claude-sonnet-5-6`. |
| `MAX_CONCURRENT_CALLS`, `MAX_CALL_MINUTES`, `SILENCE_MS` | Cost and abuse limits. |

## Docs

- [docs/architecture.md](docs/architecture.md): diagrams, call sequence and design choices
- [docs/video-script.md](docs/video-script.md): the 3-minute demo video plan
- [docs/manual-steps.md](docs/manual-steps.md): account, credit and hosting steps
- [SUBMISSION.md](SUBMISSION.md): Devpost texts

## Project layout

See the table in [docs/architecture.md](docs/architecture.md#files). Trip data is in `data/trips.json`, in TripDesk's booking format.

## Credits

- The server structure started from Twilio's [Conversation Relay + Anthropic starter](https://github.com/pkamp3/cr-anthropic-demo) (MIT). The tool loop, interruption handling, sessions and everything else here were written for this project.
- `src/booking.js` and `src/clashes.js` come from the author's TripDesk Forge app.

## Licence

[MIT](LICENSE)
