# Owner checklist

- [ ] Approve merging #91 → #92 → #93.
- [ ] Approve production migrations and function deploy (after a backup).
- [ ] Provide Supabase deploy credentials as GitHub secrets.
- [ ] In Twilio: check which numbers and usage exist, and look in `twilio_accounts` for companies holding the platform account SID. Rotate the platform auth token if any do.
- [ ] Add `checkout.session.async_payment_succeeded` and `checkout.session.async_payment_failed` to the Stripe webhook events.
- [ ] Finance sync now needs `invoice_number` in a charge's metadata; other charges are booked by hand.
- [ ] Set up Stripe Tax and test-mode keys; confirm webhook secrets.
- [ ] Set up the info@ mailbox and Gmail OAuth.
- [ ] Decide: may trial companies buy numbers and call on the platform account?
- [ ] Decide: who may publish ads and connect accounting (now: owner/admin for publish and disconnect).
- [ ] Decide how repeat sales and refunded mission revenue should work (O2).
- [ ] Name one pilot company.
