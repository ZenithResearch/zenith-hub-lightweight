# Request presentation and density qualification

This slice changes presentation only. It does not migrate application data, alter normalized ontology definitions, rewrite stored Request bodies, resend Matrix events, rotate device keys, change receiver permissions or enable production website forwarding.

## Reading submitted data

Work Request details and expanded Matrix rows render separate Request, Organization, Contact, Scheduling and Submission sections. Unknown JSON keys appear under Additional information. Nested objects and arrays remain visible; zero, false, null and empty values have explicit displays. Strings remain escaped text and never create executable markup, links, receipt state or approval controls.

The reader accepts JSON of at most 16,000 characters, eight nested levels, 512 nodes, 64 keys/elements per object/array and 160 characters per key. Unsupported or ambiguous payloads remain readable text. The compatibility reader recognizes the exact existing Zenith deployment-map message formatter, removing only display quoting and preserving local scheduling values with their stated timezone. It cannot reconstruct fields the original formatter omitted.

The source message, received copy and local receipt keep their own identities. Only a server-projected, exact-version receipt supplies a Received state and an Open Request link. Pending or unmatched submissions may use the same field layout, but do not receive those indicators. Source edits do not reinterpret an earlier receipt.

## Compact room summaries

A closed Matrix row shows the title, organization, tiny receipt indicator and disclosure control. Details and the Open Request link appear on expansion. The chat's existing sender/time font is retained; the summary uses the shared label token. There is no large card background, status pill or repeated inbox heading.

The actual MatrixConversation and RequestCard components were browser-measured with four synthetic receipts in a 360 px wide, 280 px high timeline. Each complete sender/summary row occupied 55 px. All four fit without scrolling (timeline scrollHeight equals clientHeight, 280 px). This qualifies the collapsed fixture, not arbitrarily long expanded requests or enlarged browser text. Expanding a request intentionally uses more space.

Reproduce without contacting Matrix or creating records:

```sh
node scripts/preview-request-density.mjs
```

Open the printed loopback URL, inspect four rows and expand a row. Stop with Ctrl-C. The script uses only the checked-in website queue fixture.

## Shared ownership and navigation

Components were finalized and committed in zenith-ui-deployment before import. Exact commits and per-file hashes are retained in profiles/source-provenance.json. Historical application-database input ledgers are immutable; presentation-inputs.json adds the exact follow-up digests.

Settings, Work and navigation now use the existing Zenith corporate/technical fonts, body/label sizes, spacing and border tokens with smaller gaps, thin borders and flatter surfaces. The welcome cloud theme and floating Matrix chrome remain.

Help in the sidebar opens /help, a searchable user manual. It distinguishes installed software, Saved instances, Running and Ready; explains Frank without inventing an instance; and documents setup, room intake, verification and approved key sharing. It explicitly identifies production execution and actor/provider configuration still owned by native services. Help search and the four navigation destinations were checked at a 390 px viewport without horizontal overflow.

## Verification

- UI library: TypeScript/CSS build, source provenance and eight presentation/manual tests pass.
- Hub: 49 focused renderer/source-card, navigation and presentation-cache checks pass; type checking, source provenance and 32 design checks pass.
- Live browser: retained website Request fields display under their labelled sections; manual search finds Frank guidance; mobile navigation fits.
- No new live test messages or application mutations were required for this visual qualification.

The production build passed, including the new static Help route. It retained 23 existing dynamic-filesystem tracing warnings. The previously unused isolated check build was removed after process/open-file inspection to allow the build on a low-space machine; the live preview output was retained. The final input ledger verifies the exact changed digests without changing the historical baselines.
