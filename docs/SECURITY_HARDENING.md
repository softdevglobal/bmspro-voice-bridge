# Bridge security changes and rollout

These changes are local until deployed. They do not attest to the server firewall,
reverse proxy, PBX permissions, provider settings or deployed Trade revision.

## Changes

- `/media` checks the actual socket peer. Default peers are `127.0.0.1,::1`;
  IPv4-mapped loopback is accepted. Forwarded-IP headers do not authorize media.
  Requests containing an Origin header are rejected. Browser audio must use the
  separately authenticated `/owner-voice/audio` endpoint.
- Non-loopback media requires exact `BMSPRO_MEDIA_ALLOWED_PEERS` IPs and a separate
  `BMSPRO_MEDIA_TOKEN` (32+ characters), sent by the media client in
  `X-BMSPro-Media-Token`. Do not expose `/media` through the public reverse proxy.
  The existing same-host Asterisk setup needs no media-token configuration.
- Owner audio keeps origin-bound, 30-second, single-use tickets. One authenticated
  safety identity has at most one active Deepgram audio session; replacing a pending
  ticket invalidates the previous ticket. Capacity is also enforced at upgrade.
- Owner audio rejects excessive input, misaligned PCM, replayed function results and
  model function calls outside that session's advertised tool list. Server settings,
  credentials and identity cannot be changed through browser audio messages.
- Phone calls have a default 30-minute duration limit (`BMSPRO_MAX_CALL_SECONDS`,
  60..14400) and 100 tool-call limit (`BMSPRO_MAX_TOOL_CALLS`, 10..1000).
  Owner Deepgram capacity is `BMSPRO_OWNER_MAX_SESSIONS`, default 4 (1..32).
  HTTP headers/body deadlines and `BMSPRO_MAX_CONNECTIONS` (default 128, 16..1024)
  bound unauthenticated connection consumption before provider setup.
- Local transcript files are now **off by default**. An explicit
  `BMSPRO_TRANSCRIPTS_ENABLED=true` keeps them enabled. This is separate from Trade
  call logs. Existing files are not deleted; retention, backup deletion and notices
  still require an operational policy.
- Trade signs callback, status, live-listen/join and owner-session requests. Each
  proof binds the tenant, method, path including query and exact request body.
  Proofs expire after 30 seconds and have bounded in-process replay tracking.
  Invalid supplied proofs are rejected even during the unsigned migration period.
  Authentication, tenant checks and existing action idempotency remain required.

## Rollout order

1. Upload the bridge `src` directory. Keep enforcement unset/false initially.
   Configure a new random signing key in backend secret storage as
   `BMSPRO_CONTROL_SIGNING_SECRET`. Keep it separate from the existing MCP/bearer
   secret. Never paste it into chat, browser settings or logs.
2. Deploy the changed Trade code. Configure **the same new signing key** in Trade's
   backend environment as `AI_BRIDGE_CONTROL_SIGNING_SECRET`. The value is never
   sent to the browser. Trade and bridge clocks must be synchronized.
3. In the isolated environment test inbound DID routing, customer tool denials,
   Talk to Sophie, live listening/join, owner notifications and the enabled
   invoice/quotation/scheduled call workflows. Use authorized fixture recipients;
   offline tests do not establish live call quality or deployment connectivity.
4. Then set `BMSPRO_REQUIRE_SIGNED_CONTROL=true` on the bridge and restart during
   a maintenance window with no active calls. The bridge refuses startup without
   a dedicated signing key. Unsigned requests are now rejected. A reused request
   proof must fail; an authorized retry gets a fresh proof and the same action ID.
5. Verify service health and the same workflows. Disabling signature enforcement
   is a temporary compatibility rollback, not the desired secure configuration.
   Prefer reverting to the previous known-good revision with matching settings.

Example existing same-host Asterisk settings (no endpoint or codec change):

```dotenv
BMSPRO_MEDIA_ALLOWED_PEERS=127.0.0.1,::1
BMSPRO_MAX_CALL_SECONDS=1800
BMSPRO_MAX_TOOL_CALLS=100
BMSPRO_OWNER_MAX_SESSIONS=4
BMSPRO_TRANSCRIPTS_ENABLED=false
# Set true only after steps 1–3 above, with dedicated signing secrets configured.
BMSPRO_REQUIRE_SIGNED_CONTROL=false
```

The public proxy must permit `/owner-voice/audio` WebSocket traffic only when that
feature is needed. Keep control endpoints private where possible; any public
control endpoint still requires bearer authentication and enforced signed proofs.
The bridge is a trusted service: HMAC proofs restrict requests and replay, but do
not protect against a compromised signer, host or a holder of both credentials.

## Still requires separate work

- Scoped bridge-to-Trade MCP credentials: the inbound control proof does not
  replace the bridge's existing broad backend credential. All backend tools must
  still authorize tenant, account state, workflow and action independently.
- Owner phone calls permit the linked inspection only, per the user's temporary
  saved-destination exception. Current tenant/owner, notification attempt, DID,
  destination, settings and expiry checks still apply. No general briefing tools or
  arbitrary inspection search is available. This is not strong recipient identity;
  a shared or forwarded owner phone can expose the permitted inspection details.
  Use signed-in Talk to Sophie for other private reports and management actions.
- Callback attempt results and proof replay state are in memory. A bridge restart
  loses them. Durable uncertain-outcome reconciliation is still needed; do not
  automatically redial merely because status is unavailable after restart.
- A live per-business kill switch, durable quotas and operational transcript
  retention/purge need coordinated Trade/backend changes.
- Approval enforcement for emails, SMS, prices and other owner mutations belongs
  in Trade's backend; prompt instructions or a bridge tool-name allowlist are not
  sufficient approval evidence.

## Local tests

Bridge: `npm test` (offline, mock providers and synthetic local sockets).
Trade: `npx tsx --import ./scripts/stub-server-only.mjs --test scripts/test-bridge-control.ts scripts/test-ai-owner-call.ts scripts/test-ai-voice-bridge.ts scripts/test-ai-call-logs.ts scripts/test-invoice-call-transport.ts scripts/test-owner-call-now.ts scripts/test-owner-scheduled-calls.ts scripts/test-quotation-follow-ups.ts`
