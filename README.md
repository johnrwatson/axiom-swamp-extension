# @john/axiom

A complete swamp wrapper for the [Axiom](https://axiom.co) REST API — every v2
resource plus ingest + the v1 metrics pipeline. Eighteen models cover dataset
management, ingestion, queries (APL, MPL, batch), fields/map-fields/virtual
fields, monitors and notifiers, dashboards/views/annotations, starred queries,
and the full RBAC surface (users, orgs, roles, groups, tokens).

Fourteen bundled workflows turn day-2 ops into single commands: synthetic
ingestion probes, retention audits, deploy diffs, alert-fatigue detection,
schema sanity checks, trace lookups, and more.

The token is sourced from `AXIOM_TOKEN` so credentials never land on disk in a
model input file. An optional default dataset comes from either `AXIOM_DATASET`
or each model's `globalArguments.dataset`.

## Installation

```sh
swamp extension pull @john/axiom
swamp model create @john/axiom-dataset axiom-dataset --global-arg dataset=my_dataset
swamp model create @john/axiom-query   axiom-query   --global-arg dataset=my_dataset
# …repeat for the models you need
```

## Required environment

| Variable        | Required | Notes |
| --------------- | -------- | ----- |
| `AXIOM_TOKEN`   | yes      | An Axiom API token (`xaat-…`). Scope it to the smallest set of capabilities the workflows you intend to use need. |
| `AXIOM_DATASET` | no       | Optional fallback dataset when neither the method arg nor `globalArguments.dataset` is set. |

## Models (18)

| Model                    | API surface                                                  | Methods |
| ------------------------ | ------------------------------------------------------------ | :-----: |
| `@john/axiom-dataset`    | `/v2/datasets/*`, trim, vacuum                               | 7 |
| `@john/axiom-query`      | APL, MPL, batch                                              | 4 |
| `@john/axiom-ingest`     | `/v1/datasets/{n}/ingest` — JSON / NDJSON / CSV              | 3 |
| `@john/axiom-field`      | dataset fields (list/get/update)                             | 3 |
| `@john/axiom-mapfield`   | dataset map fields                                           | 4 |
| `@john/axiom-vfield`     | virtual fields                                               | 5 |
| `@john/axiom-metrics-info`| metrics + tag discovery                                     | 6 |
| `@john/axiom-monitor`    | monitor CRUD + history                                       | 6 |
| `@john/axiom-notifier`   | notifier CRUD                                                | 5 |
| `@john/axiom-annotation` | annotation CRUD                                              | 5 |
| `@john/axiom-starred-query`| saved APL queries                                          | 5 |
| `@john/axiom-dashboard`  | dashboards + chart patch                                     | 6 |
| `@john/axiom-view`       | views                                                        | 5 |
| `@john/axiom-token`      | API tokens (token field marked sensitive — vaulted)          | 5 |
| `@john/axiom-user`       | users + current user + role assignment                       | 7 |
| `@john/axiom-org`        | organizations                                                | 4 |
| `@john/axiom-rbac-role`  | RBAC roles                                                   | 5 |
| `@john/axiom-rbac-group` | RBAC groups                                                  | 5 |

Every method is read-injectable: pass `_client` in tests/workflows to stub the
HTTP layer. Every output is stored as a swamp resource, so workflows can chain
results via CEL: `${{ data.latest("axiom-query", "result-recent-errors").attributes.rowsMatched }}`.

The `query` and `tail` methods accept a `lookback` arg (`"30s"`, `"5m"`,
`"24h"`, `"7d"`) that derives `startTime` from `endTime` automatically.

## Bundled workflows (14)

All workflows take a `dataset` input unless they're workspace-wide. The default
predicates and group expressions follow OTel conventions — every one is
configurable so the workflows work against any team's data shape.

### Interrogation

| Workflow                    | What it does |
| --------------------------- | ------------ |
| `@john/axiom-explore`       | List datasets, tail recent events, run a bucketed summary — quick first look. |
| `@john/axiom-trace-lookup`  | Pull every span for a given `trace_id`, sorted oldest-first. |
| `@john/axiom-schema-audit`  | `getschema` + auto-detection of literal-dot shadow columns + volume per group field. |
| `@john/axiom-error-triage`  | Count errors by group + recent samples with `trace_id`s. |
| `@john/axiom-cardinality-explorer` | Distinct count + top values for a field — find unbounded dimensions before they tank your query times. |

### Day-2 operations

| Workflow                            | What it does |
| ----------------------------------- | ------------ |
| `@john/axiom-ingest-health-check`   | Synthetic probe: writes a tagged event then re-queries for it. End-to-end ingestion check. |
| `@john/axiom-quiet-dataset-detector`| Counts events + max(_time) for a dataset — surfaces collectors that have stopped emitting. |
| `@john/axiom-top-services-rollup`   | Top N services by volume / p95 latency / errors. Golden-signals weekly review. |
| `@john/axiom-deploy-window-diff`    | Six parallel queries — volume / errors / latency before vs after a deploy timestamp. |

### Governance & hygiene

| Workflow                            | What it does |
| ----------------------------------- | ------------ |
| `@john/axiom-retention-audit`       | List every dataset and its retentionDays/useRetentionPeriod for finops review. |
| `@john/axiom-monitor-coverage-audit`| Cross-reference datasets × monitors × notifiers to find alerting gaps. |
| `@john/axiom-noisy-monitor-finder`  | Pull monitor + history for a given ID to spot alert-fatigue offenders. |
| `@john/axiom-saved-query-backup`    | Bulk-export every starred query for DR / GitOps diffing. |
| `@john/axiom-rbac-snapshot`         | Inventory users + roles + groups for periodic access review. |

## Usage examples

```sh
# Synthetic ingest health check — round-trips a probe event end-to-end.
swamp workflow run "@john/axiom-ingest-health-check" \
  --input dataset=my_dataset --input probeId=health-$(date +%s)

# Deploy-window diff against a known release time.
swamp workflow run "@john/axiom-deploy-window-diff" \
  --input dataset=my_dataset \
  --input deployedAt="2026-05-26T15:30:00Z" \
  --input windowMinutes=30

# Find unbounded cardinality on a suspicious field.
swamp workflow run "@john/axiom-cardinality-explorer" \
  --input dataset=my_dataset \
  --input "field=['attributes.user_id']" \
  --input lookback=1h

# Bulk-export starred queries for GitOps.
swamp workflow run "@john/axiom-saved-query-backup"
```

```yaml
# Chain query results into another model via CEL.
jobs:
  - name: investigate
    steps:
      - name: errors
        task:
          type: model_method
          modelIdOrName: axiom-query
          methodName: apl
          inputs:
            apl: "['my_dataset'] | where level == 'error' | limit 100"
            name: recent-errors
      - name: page
        dependsOn:
          - step: errors
            condition:
              type: succeeded
        task:
          type: model_method
          modelIdOrName: pager-duty
          methodName: notify
          inputs:
            count: ${{ data.latest("axiom-query", "result-recent-errors").attributes.rowsMatched }}
```

## How it works

Every model funnels HTTP through a single shared client (`extensions/models/_lib/client.ts`)
so authentication, error envelopes, and org-ID propagation stay consistent.
Failures raise an `AxiomApiError` carrying the original status code and a
truncated response body — token-scope problems and APL syntax errors surface
with Axiom's exact server message.

Sensitive fields (e.g. API token values returned from create/regenerate) are
marked `z.meta({ sensitive: true })` on the resource schema so swamp routes them
through the configured vault rather than persisting to plaintext storage.

## License

MIT — see [LICENSE.txt](./LICENSE.txt).
