# Model comparison

Not measured yet. The harness ([run.ts](run.ts)) and the 19 invented strata emails
([cases.ts](cases.ts)) are ready; the run is waiting for a funded API key that reaches every
candidate. This file will hold the table: cases passed, draft or skip right, US$ per 1,000 emails
at list price, and median seconds, for ten models from six makers.

How it is graded: by code only, no model grades another model. A case passes when the decision
(draft or skip) is right and, for drafts, the category is right, the reply greets the sender by
name, signs off with the firm's sign-off, is 25 to 260 words, states no amount, phone number, date
or web address that is not in the email or the firm's notes, and meets the case's own must and
must-not rules (for example: a leak tells them to call the emergency line; a contractor's quote is
taken to council and never approved in the reply).
