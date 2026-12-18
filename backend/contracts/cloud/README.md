# Cloud contract

JSON Schemas of the change log the backend keeps for the FKMTime cloud,
copied from the cloud's repository. Don't edit them here: change them there
and copy them again.

`npm run contract:types` generates TypeScript types from them into
`src/generated/cloud-contract/` (not committed); `build`, `start:dev` and the
test scripts run it first. `src/cloud-contract/contract.spec.ts` checks the
examples in `src/cloud-contract/examples/` against the schemas.
