# Relay security

## Report a concern

Check the [Security tab](https://github.com/Allensy/subagent-radar/security) for **Report a vulnerability**. If the button is unavailable, open a [new issue](https://github.com/Allensy/subagent-radar/issues/new) titled “Private reporting channel requested” with no technical details. Wait for the maintainer to provide a private channel before sharing a report.

In private, include the affected commit, operating system, Node.js version, and a minimal reproduction using fictional data. Remove credentials, local paths, prompts, and identifying details. If a credential has already been shared, revoke or rotate it immediately.

## Keep local data safe

- Leave the server bound to `127.0.0.1`. Anyone with access to the server can read and submit events. Avoid public tunnels and port forwarding.
- Review the settings path before installing hooks. They execute local commands with your account permissions. Use a checkout that only trusted users can modify.
- Text capture is optional. Enabling it can store sensitive assignments and replies in plain text. Custom event senders must redact sensitive fields themselves.
- Protect `.data/`, any custom database path, and the `.bak` files beside tool settings. Disconnecting a tool leaves history and backups in place.
- Before deleting a checkout, disconnect its hooks and restart active sessions. See the [setup guide](docs/setup.md) for repair and removal.
