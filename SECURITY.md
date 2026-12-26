# Security policy

Only the version live at <https://orgonag.github.io/cantre-research/>, built from `main`, is
maintained. No response time is promised.

## Report a security or privacy hole

Do not put the details in a public issue. On the repository's
[Security tab](https://github.com/orgonag/cantre-research/security), use **Report a
vulnerability** if it is offered. If it is not, open an issue that says only that you have a
security report, with no details, and wait for a private channel.

Never attach a GPS trace, private railway data or employer material.

## What counts

- A position, route or movement leaving the device in any way other than the documented
  [map tile requests](docs/DATA-LICENSES.md), or being stored on it.
- Rail data accepted without matching the size and SHA-256 hash in its manifest.
- Script injection, or content from another site running in the app.
- A known vulnerability in a library that ships in the app.

A wrong or missing milepost is not a security problem:
[open an issue](https://github.com/orgonag/cantre-research/issues/new?template=problem.yml).
