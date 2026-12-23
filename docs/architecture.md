# Architecture

TripDesk Hotline is one Node.js server. Twilio handles the phone side, and Conversation Relay turns speech into text and text back into speech. Claude decides what to say. The server's own code decides what is true: who the caller is, which booking is affected, what the options are, and what goes in the ticket.

```mermaid
flowchart LR
    caller(["Traveller's phone"]) -- PSTN call --> number["Twilio phone number"]
    number -- "POST /twiml (signed)" --> server
    number <-- "Conversation Relay<br/>speech-to-text, text-to-speech,<br/>interruptions, keypad" --> relay["Twilio Conversation Relay"]
    relay <-- "WebSocket /ws (signed)<br/>setup · prompt · interrupt · dtmf<br/>text tokens · end" --> server

    subgraph server["TripDesk Hotline (Fastify)"]
        session["CallSession<br/>turn queue, abort on interrupt,<br/>silence timer, hand-off"]
        tools["Tools<br/>find_booking · get_options<br/>create_ticket · transfer_to_human · end_call"]
        store["TripStore<br/>bookings in TripDesk format,<br/>spoken-reference matching"]
        situation["Situation engine<br/>urgency, bookings at risk,<br/>playbook options, contacts<br/>+ TripDesk clash checks"]
        session --> tools
        tools --> store
        tools --> situation
    end

    session <-- "streaming Messages API<br/>with tool use" --> claude["Claude (Anthropic API)"]
    tools -- "REST: create request,<br/>priority, internal comment" --> jsm["Jira Service Management<br/>(TripDesk portal)"]
    jsm -. "Trip: TRIP-1 link" .-> forge["TripDesk Forge app panel<br/>shows the itinerary to the agent"]
    relay -- "end + handoffData → POST /handoff" --> server
    server -- "Dial duty agent, or callback promise" --> number
    server -. "SSE /live (token)" .-> live["Live call view<br/>(demo screen)"]
```

## One call, step by step

```mermaid
sequenceDiagram
    participant C as Caller
    participant T as Twilio + Conversation Relay
    participant S as Hotline server
    participant L as Claude
    participant J as Jira Service Management

    C->>T: dials the hotline at 2 AM
    T->>S: POST /twiml
    S-->>T: TwiML Connect + ConversationRelay (wss url)
    T->>S: WebSocket "setup" (callSid, from)
    S->>S: caller ID matches Priya Sharma on TRIP-1
    S-->>T: text "TripDesk Hotline, this is Tara. Am I speaking with Priya?"
    C->>T: "Yes. Our flight to Dubai was cancelled at the gate."
    T->>S: "prompt"
    S->>L: stream (system + history + tools)
    L-->>S: "One moment, I'm pulling up your trip." + find_booking
    S-->>T: tokens spoken while the tool runs
    S->>S: find_booking → identified (caller ID)
    S->>L: tool result
    L-->>S: get_options(flight_cancelled)
    S->>S: P1 · EK 567 at 04:10 · hotel tonight at risk · options
    L-->>S: explains rebooking and the hotel, streamed as tokens
    C->>T: speaks over the agent
    T->>S: "interrupt" (utteranceUntilInterrupt)
    S->>S: abort the reply, trim history to what was heard
    L-->>S: create_ticket(summary, actions)
    S->>J: POST request (Trip: TRIP-1, P1) + transcript as internal comment
    J-->>S: TD-12
    S-->>T: "Your ticket is T D 12. The duty agent will call within 15 minutes."
    L-->>S: end_call
    S-->>T: "end" (handoffData) after the goodbye is spoken
    T->>S: POST /handoff, then Hangup (or Dial the duty agent on transfer)
```

## Design choices

- **Conversation Relay, not raw audio.** Twilio handles speech recognition, text-to-speech, barge-in and keypad presses, so the server works only with text and can stream Claude's tokens straight to speech. The first words play while a tool is still running.
- **Facts come from code, words come from the model.** Claude never invents an option, a phone number or a flight. `get_options` returns the urgency, the bookings at risk and the playbook options, and Claude only chooses how to say them. The playbooks are the same ones TripDesk keeps in Confluence.
- **Identity is checked in code.** The tools give out no trip details until the caller is identified, either by caller ID or by a booking reference plus the name of a traveller on that trip. Two wrong names mean no details and an offer of a human. The prompt cannot talk its way around this.
- **Spoken references.** Callers say "E K five six seven", "M B S double eight two one three" or "echo kilo". `spoken.js` turns these into canonical keys (O and 0, I and 1 count as the same), and a partial match is flagged for the agent to confirm.
- **Interruptions.** A new `prompt` or an `interrupt` aborts the stream at once. The history keeps only the part the caller actually heard, so the model does not assume they heard the rest.
- **Nothing is lost.** If the caller hangs up, goes silent, presses 0 or the model fails, the session still files a ticket with the transcript (a safety net). A later ticket call in the same session adds a comment instead of a duplicate.
- **Hand-off.** `transfer_to_human` creates the ticket first, then sends Conversation Relay's `end` with `handoffData`. The `<Connect action>` callback dials the duty agent (`HUMAN_AGENT_NUMBER`) or promises a call back.
- **Abuse and cost limits.** Twilio signatures are checked on `/twiml`, `/handoff` and the WebSocket upgrade. There is a cap on concurrent calls and on call length, and no outbound-call trigger, which follows Twilio's anti-fraud guide for public demos.
- **Same data model as TripDesk.** Bookings use TripDesk's `Name: value` format and its parser. The clash engine is reused, so the ticket also lists other problems on the trip (an overlapping activity, a night with no hotel). Tickets carry `Trip: TRIP-1`, which the TripDesk Forge panel in JSM uses to show the agent the itinerary.

## Files

| File | What it does |
|---|---|
| `src/server.js` | Fastify routes: `/twiml`, `/ws`, `/handoff`, `/live`, `/health` |
| `src/session.js` | One call: event queue, streaming tool loop, interruptions, silence, ending |
| `src/llm.js` | Anthropic streaming adapter (any Anthropic-compatible endpoint) |
| `src/prompt.js` | System prompt (cached) and per-call context |
| `src/tools.js` | Tool schemas and implementations, identity guardrail, safety-net ticket |
| `src/situation.js` | Urgency, disrupted booking, bookings at risk, playbook options, emergency numbers |
| `src/store.js`, `src/spoken.js` | Trip data, spoken-reference and caller-ID matching |
| `src/booking.js`, `src/clashes.js` | Booking parser and clash engine shared with the TripDesk Forge app |
| `src/tickets.js` | JSM REST client, local JSON fallback, ticket text and transcript |
| `src/twilio-signature.js` | `X-Twilio-Signature` validation (checked against the Twilio SDK in tests) |
| `scripts/simulate.js` | Text-only call simulator that speaks the Conversation Relay protocol |
