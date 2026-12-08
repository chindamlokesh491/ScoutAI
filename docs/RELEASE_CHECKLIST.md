# Release checklist

- Verify the target commit's CI run, including browser smoke tests.
- Verify the published Supabase migration versions and user isolation with two accounts. Both browser roles should be unable to call worker RPCs.
- Configure all required values through [the deployment guide](CONFIGURATION.md).
- Deploy the same reviewed commit once to each Vercel project. Confirm API health, Google sign-in and logout, a private deep link, and a second account's inability to read the first account's request.
- Create a real multi-provider request and confirm the visible Gemini and Tavily events, saved plan, source URLs, and the eventual listings after closing the browser.
- Verify both protocols with the protected mail check. Approve one exact inquiry for a consenting recipient, confirm the real SMTP delivery, reply from that address, and see the message and verbatim quote evidence in ScoutAI. Verify no messages are sent for a rejected draft.
- If testing a permitted follow-up, explicitly enable it and confirm at most one clarification in the same thread.
- Check the worker status, Cron run history and a recent HTTP result. Use [the demo plan](DEMO.md) to rehearse the public workflow.
