# AUTO_RAZBOR — attribution for imported vehicle data

AUTO_RAZBOR includes adapted vehicle make, model, generation and engine data from
[vehicle-makes-models](https://github.com/gor3a/vehicle-makes-models), whose upstream
make/model/generation/engine facts are compiled from [autoevolution.com](https://www.autoevolution.com/).

The upstream dataset is licensed under the
[Open Database License (ODbL) v1.0](https://opendatacommons.org/licenses/odbl/1-0/).
This adapted database is also made available under ODbL 1.0. Changes include
normalizing records into the AUTO_RAZBOR catalog schema, translating selected
field labels, matching source models to existing catalog entries, and retaining
source/license metadata on imported records.

The AUTO_RAZBOR application code and separately authored content are not relicensed
by this data notice. See the upstream repository's `LICENSE` and `LICENSE-DATA`
files and the canonical ODbL text for the complete terms.

Imported records carry `dataSource.provider`, `dataSource.sourceUrl`,
`dataSource.license`, and retrieval timestamps. Engine specifications retain
the source's raw `specs` map where available. Coverage and technical values
should be checked against the relevant market and manufacturer documentation
before being treated as definitive.
