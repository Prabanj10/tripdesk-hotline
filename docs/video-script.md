# Demo video script (2:50)

**Rules:** public on YouTube, under 3:00, a live call within the first 10–15 seconds, no copyrighted music, and nothing private on screen (the `.env` file, tokens, your real phone number).

**Set-up before recording**
- The server is running (Render or ngrok) with `DEMO_CALLER_PHONE` = your phone, `DEMO_NOW=2027-01-08 02:00`, Jira settings filled in, and `LIVE_VIEW_TOKEN` set.
- Screen layout: the live call view (`https://YOUR-HOST/live?token=...`) on the left and the JSM queue on the right. Your phone is on speaker next to the mic, or mirrored on screen.
- Test the whole call once. Use `claude-sonnet-5-6` if Haiku sounds thin, or keep Haiku if latency matters more.
- Record the screen with OBS or the Windows Game Bar, and the phone audio through the mic. Keep the room quiet.

| Time | On screen | Audio |
|---|---|---|
| **0:00–0:05** | Title card: "TripDesk Hotline: 2 AM, flight cancelled." The live view is already open. | You (voice-over): "It's 2 AM. Our team's flight to Dubai was just cancelled at the gate. I call the travel desk." |
| **0:05–0:12** | You dial. The live view shows the call starting. | Agent: "TripDesk Hotline, this is Tara. Am I speaking with Priya?" |
| **0:12–0:40** | Transcript bubbles appear, and `find_booking` → "identified Priya Sharma on TRIP-1 (caller ID)". | You: "Yes. Our flight to Dubai was just cancelled at the gate." Agent: a filler line, then it confirms the 4:10 flight and asks how many of you there are and where. You: "All six of us, terminal two." |
| **0:40–1:10** | `get_options` → "P1 Flight cancelled: Flight BLR → DXB, 2 more at risk". | Agent explains: join the queue and call the airline at the same time, keep the group together, the desk can approve up to 25% more. **Interrupt it mid-sentence:** "Wait, what about our hotel tonight?" The agent stops and answers: it will tell Marina Bay Suites you're arriving late. |
| **1:10–1:30** | `create_ticket` → "ticket TD-…". | You: "OK, please get the team rebooking us." Agent: "I've opened ticket T D …; the duty agent will call you within fifteen minutes." You: "That's all, thanks." Agent says goodbye and hangs up. The banner shows "Call ended · ticket TD-… (P1)". |
| **1:30–2:05** | Switch to JSM: open the new request. Scroll: priority Highest, `Trip: TRIP-1`, summary, actions, bookings at risk, "Other problems on this trip" (TripDesk checks), then the internal comment with the timestamped transcript. If the TripDesk Forge panel is installed, show the itinerary panel. | Voice-over: "The duty agent wakes up to a complete case, not a voicemail: who called, which booking, what's at risk, what was agreed, and the full transcript, inside the Jira Service Management queue they already use." |
| **2:05–2:40** | The architecture diagram (`docs/architecture.md`), then quick cuts of `src/tools.js` (the guardrail) and the test run (`npm test`, 48 passing). | Voice-over: "Twilio Conversation Relay handles speech, barge-in and the keypad. My Node server streams Claude's replies straight into speech and gives it five tools. The facts (identity, urgency, options) come from code, not the model, so it can't read out someone else's trip or invent a flight. Every exit path files the ticket, even if the caller hangs up." |
| **2:40–2:50** | The README with the phone number, and the repo URL. | "Call it yourself: the number is in the description. TripDesk Hotline." |

**Fallback lines** if the agent takes a different path: keep the call going naturally. The video only needs to show identification, options, an interruption, the ticket and the JSM view. Cut dead air in editing, but don't edit out the agent's real responses.
