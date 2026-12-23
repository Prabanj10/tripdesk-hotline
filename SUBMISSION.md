# Devpost submission: TripDesk Hotline

Twilio Voice AI Hackathon, Track 1 (The Voice AI Agent). Deadline: **Tue 26 Jan 2027, 6:30 am IST** (25 Jan, 5:00 pm PT). Aim to submit by 22 Jan.

Replace every `[...]` before pasting. Delete any line that stops being true.

---

## 1. Name and tagline

- **Name:** TripDesk Hotline
- **Tagline:** A 24/7 voice agent for stranded travellers: it finds the booking, explains the options and hands the case to a human in Jira Service Management.
- **Track:** Track 1: The Voice AI Agent

## 2. About the project (Markdown)

```markdown
## Inspiration
A flight is cancelled at the gate at 2 AM. Six colleagues are standing at Bengaluru airport with a hotel in Dubai booked from today. Calling the travel desk means a phone tree, or waking someone who has to dig through three tools to find the itinerary, and in the morning the traveller tells the whole story again. I'd already built TripDesk, an Atlassian app that plans group trips in Jira and supports travellers in Jira Service Management. What it lacked was the one channel stranded people actually use: a phone call.

## What it does
TripDesk Hotline answers the phone, works out who you are and which booking you mean, tells you what to do, and hands a complete case to the human duty agent.
- **Knows who's calling:** it matches caller ID to a traveller, or takes a booking reference however you say it ("E K five six seven", "M B S double eight two one three") plus a name on the booking. It shares nothing until you're identified, and that rule is enforced in code, not just in the prompt.
- **Understands what the disruption breaks:** it finds the affected booking, checks what's next (the hotel tonight, tomorrow's transfer) and sets the urgency from P1 to P3.
- **Explains real options:** rebooking (and what the desk can approve), a hotel tonight, protecting onward bookings, who to call, and local emergency numbers. The options come from the travel desk's playbooks; the model only decides how to say them.
- **Opens a Jira Service Management request:** a summary, agreed actions, bookings at risk, and other problems on the trip found by TripDesk's clash checks, with the full call transcript as an internal comment. It reads the ticket number back to you.
- **Feels like a good human agent:** it starts speaking within about a second, stops when you talk over it (and remembers what you actually heard), checks in once if you go quiet, transfers when you ask for a person or press 0, and still files your case if the call drops.

## How we built it
- **Twilio Conversation Relay** handles speech-to-text, text-to-speech, barge-in and keypad presses. Our Node.js (Fastify) server talks to it over a WebSocket and streams Claude's tokens straight into speech, so the first words play while tools are still running.
- **Claude (Anthropic API)** with streaming tool use: `find_booking`, `get_options`, `create_ticket`, `transfer_to_human` and `end_call`, in a multi-step loop with prompt caching.
- A **situation engine** in plain JavaScript decides urgency, the bookings at risk, playbook options and emergency numbers. It reuses TripDesk's booking parser and clash engine.
- The **Jira Service Management REST API** creates the request, sets the priority and adds the transcript privately. The `Trip: TRIP-1` line in each request makes the TripDesk Forge panel show the agent the full itinerary.
- Conversation Relay's `end` message with `handoffData`, and the `<Connect action>` callback, hand the call to a human with `<Dial>`.
- Safety: Twilio request signatures are checked on webhooks and the WebSocket upgrade, there are caps on concurrent calls and call length, and there is no open outbound-call trigger.
- 48 automated tests, including whole calls over a real WebSocket, plus a text-only call simulator that speaks the Conversation Relay protocol, so most of the work happened before spending a voice minute.

## Challenges we ran into
- **Spoken references.** Speech-to-text gives you "E K five six seven", "echo kilo 567" or "M B S double eight". I wrote a normaliser for NATO letters, number words, "double/triple" and O/0 and I/1 confusion, with a partial-match mode the agent must confirm out loud.
- **Interruptions in the middle of a tool loop.** When a caller cuts in, the stream is aborted, any half-finished tool call is dropped so the next request stays valid, and the history is trimmed to the words the caller actually heard.
- **Not losing the case.** People hang up, go silent or ask for a human halfway through. Every exit path files (or updates) one ticket with the transcript, and never a duplicate.
- **Ending the call politely.** Sending `end` straight away cuts off the goodbye, so the server waits roughly as long as the last sentence takes to speak.
- [Add anything real you hit when moving to the live phone number, e.g. voice choice or latency tuning.]

## Accomplishments that we're proud of
- A caller is identified, told their options and handed off with a P1 ticket in about [N] seconds of conversation.
- The identity guardrail lives in the tools, so no prompt can make the agent read out someone else's itinerary.
- 48 tests; the Twilio signature check is verified against Twilio's own SDK.
- It plugs into a real workflow: the duty agent opens the JSM request and TripDesk shows the trip next to it.

## What we learned
- Voice UX is mostly about what not to say: one question at a time, short sentences, and times said the way people say them.
- With Conversation Relay, a voice agent is a text problem, so it can be tested as text, and that's where most of the bugs were.
- [Your own lesson from the live calls.]

## What's next for TripDesk Hotline
- Read trips live from TripDesk's Jira project instead of a JSON file.
- Hindi and other languages, switching mid-call with Conversation Relay's language messages.
- An SMS follow-up with the ticket number and the options discussed.
- Live flight status, so the agent knows about a cancellation before the traveller calls.
```

## 3. Built with

`twilio`, `conversation-relay`, `twilio-voice`, `node.js`, `javascript`, `fastify`, `websockets`, `anthropic`, `claude`, `jira-service-management`, `jira`, `atlassian`, `render` *(only if you deploy there)*, `ngrok` *(only if used in the demo)*

## 4. Links and testing access

- **Repository:** [https://github.com/Prabanj10/tripdesk-hotline] (public, MIT licence visible at the top)
- **Video:** [YouTube URL] (public, under 3 minutes)
- **Phone number for judges:** [+1 ...] (keep it, and the server, running until judging ends on **16 Feb 2027**)
- **Architecture:** https://github.com/[...]/tripdesk-hotline/blob/main/docs/architecture.md

### Testing instructions (paste into the form)

```markdown
### Try it (about 2 minutes)
Call **[+1 ...]**. The demo clock is set to 2 AM on 8 January 2027, two hours before a group flight to Dubai. All travellers and bookings are fictional.

**Scenario 1, a cancelled flight (P1):** say *"My flight E K five six seven was just cancelled at the gate."* When asked, give the name *Priya Sharma*. Ask about the hotel tonight, then agree to a ticket.
**Scenario 2, the hotel has no booking:** say *"I'm Rahul Menon, booking H F L three three nine zero. The hotel says they have no reservation for me."*
**Guardrail:** give the reference *E K five six seven* with any other name. The agent won't share details.
**Human hand-off:** say "agent" or press **0**.

Talk over the agent at any time; it stops and answers what you said.

### Run it yourself
Node 20+. `npm install`, `npm test`, then follow the README to run a text-only simulated call (`npm run simulate -- --script demo`) or connect a Twilio number.

### Known limitations
- English only.
- Trips come from a JSON file in TripDesk's booking format (TripDesk itself keeps them in Jira).
- The "duty agent" on the demo line is simulated: transfers end with a call-back promise. [Or: they ring a real number.]
```

## 5. New or existing project

TripDesk (the Forge app, built for Codegeist 2026) existed before this hackathon. **TripDesk Hotline is new and was written during the hackathon period (from Dec 2026).** It reuses two small modules from TripDesk (the booking parser and clash engine) and the idea of its JSM portal. The voice agent, the server, the tools, the situation engine, the JSM client and the tests are all new.

## 6. Use of AI tools

```markdown
### Use of AI tools
This project was built with help from **Claude Code** (Anthropic's AI coding assistant), used for:
- writing and refactoring code, which I reviewed, tested and deployed myself
- writing tests, docs and a first draft of this text, which I edited

At runtime, the hotline uses **Claude (Anthropic API)** to hold the conversation and choose tools, and **Twilio Conversation Relay** for speech recognition and text-to-speech. Everything the agent tells callers about their trip comes from the app's own code and data.
```

## 7. YouTube description

```text
TripDesk Hotline: a 24/7 voice agent for stranded travellers, built with Twilio Conversation Relay and Claude.
Built for the Twilio Voice AI Hackathon (https://twilio.devpost.com), Track 1.

0:00 Live call: flight cancelled at 2 AM
1:30 The ticket in Jira Service Management
2:05 How it works
2:40 Try it yourself

Code: [repo URL]
Call it: [number]
Built with: Twilio Conversation Relay, Claude, Node.js, Jira Service Management
```

## 8. Final checklist

- [ ] Repo public, MIT licence shows in the About sidebar, README has the phone number
- [ ] `.env` is NOT in the repo (it is in `.gitignore`); no keys in the code or the commit history
- [ ] The number answers from a phone that isn't yours (try a friend's)
- [ ] The video is public, under 3:00, and a live call starts in the first 10–15 seconds
- [ ] Track 1 selected; text, testing instructions, video URL, repo URL and number filled in
- [ ] Server and number kept running until 16 Feb 2027; Twilio usage trigger set
