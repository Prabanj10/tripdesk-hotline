# Your manual steps (in order)

Claude builds and tests the code. These steps need you: accounts, money, keys, terms, recording and submitting. Dates are in IST.

| # | When | Step | Notes |
|---|---|---|---|
| 1 | Now | **Join the hackathon on Devpost** at https://twilio.devpost.com ("Join hackathon"). Answer the eligibility questions yourself and accept the rules. | India is eligible. |
| 2 | Now | **Create a Twilio account** at https://www.twilio.com/try-twilio (no card needed). | A trial can't use Conversation Relay. |
| 3 | Now (before **22 Jan, 1:30 am IST**) | **Request the $25 promo code** with the credit request form on the hackathon's Resources page. | No codes are sent 23 Dec–4 Jan, so expect yours around 7 Jan. Codes expire 26 Jan, 6:30 am IST. |
| 4 | When the code arrives | **Upgrade the account and redeem the code:** Console → Billing → Add more funds → Redeem promo code. | The code is in USD. Anything beyond $25 is charged to you. |
| 5 | After step 4 | **Buy a phone number** with Voice (a US number is cheapest; check the price first). Set a **usage trigger** (Console → Usage → Triggers) at about $20 so the bill can't run away. | Keep the number until 16 Feb 2027, when judging ends. |
| 6 | Any time | **Get an Anthropic API key** at https://console.anthropic.com and set a monthly spend limit. Put it in `.env` yourself. | Model costs are separate from Twilio credit. |
| 7 | Optional | **Jira API token** (https://id.atlassian.com/manage-profile/security/api-tokens) for your TripDesk dev site. Put it in `.env`, then run `npm run check-jira`. | Without it, tickets are saved as JSON locally. JSM tickets make a much stronger demo. |
| 8 | After 4–6 | **Host it.** Either run `ngrok http 8080` (free account; the URL changes each restart) or create a Render web service from the repo and enter the secrets in its dashboard. | Claude can prepare everything else. Hosting costs are yours. For judging, the server must stay up until 16 Feb. |
| 9 | After 8 | In the Twilio Console, set the number's **"A call comes in"** webhook to `https://YOUR-HOST/twiml` (HTTP POST). | |
| 10 | After 9 | **Make a test call**, then ask a friend to call from their phone. | Tell Claude what felt off, and it will tune the prompt. |
| 11 | ~18–21 Jan | **Make the repo public** on GitHub (Claude will ask before pushing). Check that the MIT licence shows in the About sidebar. | |
| 12 | ~18–21 Jan | **Record the video** (`docs/video-script.md`) and **upload it to YouTube as Public**. | It must be under 3:00, with a live call in the first 15 seconds. |
| 13 | By 22 Jan (hard deadline 26 Jan, 6:30 am IST) | **Submit on Devpost:** paste from `SUBMISSION.md`, pick Track 1, and add the repo, video and phone number. | |
| 14 | 16 Feb onwards | After judging ends, **release the number** and shut down hosting. | |
