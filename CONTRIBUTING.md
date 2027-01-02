# Contributing

Please follow the [code of conduct](CODE_OF_CONDUCT.md) in discussions and contributions.

## Report a problem

Use the [report form](https://github.com/orgonag/cantre-research/issues/new?template=problem.yml)
for a wrong or missing milepost, or for anything else that does not work. The link in the app,
under **Menu → About**, opens the same form with the app build and data version filled in.

Reports are public. Leave out GPS traces, home addresses and private railway data. For a security
or privacy hole, follow [SECURITY.md](SECURITY.md) instead.

## Change something

1. Read the [scope and rights rules](AGENTS.md#scope-and-rights). They apply to people as well as
   to coding agents. In short: write your own code, use only public data whose licence allows it,
   use invented data in tests, and do not store or send a phone's location.
2. Work on a branch. [Run it locally](README.md#run-it-locally) has the set-up.
3. Add or update a test for each change in behaviour. Then run all the
   [app checks](README.md#checks) and [pipeline checks](pipeline/README.md#development).
4. Open a pull request. Say what changed, what you tested and what you did not. CI must pass, and
   the owner reviews it.

The code is [MIT-licensed](LICENSE). Data stay under [each source's licence](docs/DATA-LICENSES.md).
