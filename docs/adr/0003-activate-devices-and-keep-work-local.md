# Activate devices and keep recruiter work local

Recruiters use personal laptops and already sign in to Algobash. To avoid a second account while restricting access to team coordination, Algobatch exchanges a single-use activation code for a revocable device credential stored in the operating system's secure storage. The maintainer manages activation and revocation outside the recruiter interface.

Playwright runs locally so the recruiter can review the live form and publish in the same browser session. Supabase holds only device authorization and coordination records. Workbooks, run history, presets and recovery data stay on the laptop, so a recruiter cannot resume a run from another device.
