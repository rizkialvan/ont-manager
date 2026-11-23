# AGENTS.md — Agent Instructions for ONT Management Application

## Mission
Build an ISP operations web application for ONT monitoring and controlled remote management, integrated with the existing GenieACS and MikroTik infrastructure. Prioritize reliability, security, clear status, and compatibility across ONT vendors.

## Source of truth and constraints
- GenieACS is the primary integration for TR-069 device inventory, status, parameter access, configuration tasks and reboot.
- MikroTik is supplementary for network telemetry and verified ONT/customer mappings.
- Do not assume all ONTs implement identical TR-181/TR-098/vendor parameters or support four SSIDs.
- Do not invent parameter paths. Inspect ACS data on real devices and confirm documented/observed support before writes.
- Never expose GenieACS NBI, MongoDB or RouterOS API directly to the browser or public internet.
- Preserve existing project conventions and infrastructure. Avoid destructive changes and unnecessary dependencies.

## Working protocol
1. Inspect repository, README, existing stack, package manager, deployment files and current architecture before changing code.
2. Write/maintain `PRD.md`, `ARCHITECTURE.md` and this `AGENTS.md`; treat them as project requirements.
3. Propose or maintain a phased implementation plan. Work in small, reviewable changes.
4. Before deploying or modifying live infrastructure, inspect the environment and obtain explicit approval for impactful actions.
5. Do not make up credentials, endpoint paths, data, or integration capabilities. Use environment variables and placeholders.
6. If external services cannot be reached, implement mock/test fixtures and document what remains unverified.
7. Keep documentation updated and provide a concise change summary.

## Architecture rules
- Backend mediates every ACS and MikroTik request.
- Implement least privilege, RBAC, input validation, rate limits and audit logging.
- Use allowlisted parameter paths and capability profiles per ONT model/firmware.
- Serialize conflicting configuration operations per ONT.
- Use asynchronous task handling for writes/reboot and report queued/pending/success/fault/timeout/unknown accurately.
- Do not blindly retry potentially destructive or uncertain actions.
- Mark data stale and include timestamps/source labels.
- Keep secrets out of source code, logs, UI responses, screenshots and commits.
- Never log WiFi password values. Redact credentials and secrets from task payloads and errors.
- Make unsupported or unavailable features explicit; do not silently substitute a different parameter.

## WiFi requirements
- UI can manage up to four SSID slots only when the ONT capability profile confirms support.
- Read current values where safe; passwords must not be disclosed from backend to UI.
- Submit changes only for selected slot and fields, with confirmation and validation.
- Prefer secure WiFi settings; do not silently weaken security.
- Verify readback when supported and report partial/unknown results honestly.

## Reboot requirements
- Confirm target identity (customer, device, serial) before reboot.
- Enforce permission and rate limit.
- Create a task and track its status.
- Do not automatically repeat reboot when task outcome is uncertain.
- Record actor, timestamp, device and result in sanitized audit log.

## Bandwidth and WiFi clients
- Identify the source and definition for each metric.
- Validate mapping between customer/ONT and MikroTik identifiers; do not map by ephemeral IP alone.
- Distinguish counter from rate, and uplink aggregate from customer-specific traffic.
- Handle counter reset, wrap, missing samples and stale values.
- WiFi client information is model-dependent; display source and freshness.

## Code quality
- Type safety where supported; avoid `any` and unsafe casting without justification.
- Separate UI, API, integration adapters, domain validation and persistence.
- Provide meaningful error states and loading/empty states.
- Use accessible labels, keyboard navigation and responsive layouts.
- Avoid hard-coded integration secrets, customer records and device identifiers.
- Keep dependency additions justified and minimal.

## Testing
- Unit test validation, capability mapping, normalization, RBAC and secret redaction.
- Integration test ACS and MikroTik adapters with mocks/fixtures.
- Test task state transitions and timeout/fault behavior.
- Test unsupported parameter/model paths.
- Test WiFi configuration and reboot workflows against lab devices before production.
- Test backup/restore and deployment healthchecks.
- Do not claim tests passed unless they were actually run.

## UI guidelines
- Dashboard: concise operational overview, clear online/offline/unknown distinctions, timestamps and filters.
- Inventory: searchable and filterable, with useful customer/device identifiers.
- Device detail: separate Overview, WiFi Clients, Traffic, WiFi Settings, Operations/History.
- Destructive or disruptive actions require confirmation.
- Never show stored WiFi passwords. Show password inputs only during deliberate editing.
- Show task outcome, errors and stale/unsupported indicators without misleading success messages.

## Deployment
- Target Docker Compose deployment on the existing Docker host/LXC unless project context directs otherwise.
- Reverse proxy via existing infrastructure; do not expose DB, queue, ACS NBI or MikroTik API publicly.
- Persistent data, healthchecks, restart policies, backup procedures and configuration documentation are required.
- Keep integration endpoints configurable; provide `.env.example` without real secrets.
- Avoid modifying production networking or services without explicit approval.

## Definition of done
- Feature aligns with PRD.
- Relevant tests executed and results accurately reported.
- Secrets are redacted.
- Unsupported device cases are handled.
- Audit trail is present for operational writes.
- Documentation and deployment instructions updated.
- No production-impacting action was taken without authorization.
