# VehiclesDB integration

AUTO_RAZBOR imports the open passenger-car identity catalogue from VehiclesDB. It does not import images, generations, engine variants or technical specifications from this dataset.

## Source and licence

- Dataset: [VehiclesDB](https://github.com/vehiclesdb/vehiclesdb)
- Open dataset licence: CC BY 4.0
- Required visible credit: **Vehicle data by [VehiclesDB](https://vehiclesdb.com)**
- Dataset upstream notices: [ATTRIBUTION.md](https://github.com/vehiclesdb/vehiclesdb/blob/main/ATTRIBUTION.md)
- Schema: [SCHEMA.md](https://github.com/vehiclesdb/vehiclesdb/blob/main/SCHEMA.md)

The upstream attribution statements are linked from the application footer and must remain accessible. The source's upstream register notices apply in addition to the VehiclesDB credit.

## What is imported

- Car makes and model names.
- Country codes where a model is evidenced, plus evidence type and source identifiers.
- Regions, body-type labels and lifecycle hints when supplied.
- Dataset version and retrieval timestamp.

The importer never treats a model's registration years as production years. It does not infer a chassis generation from a model name. New models are added with an empty \`generations\` array and \`researchStatus: "needs-verification"\`.

Existing curated makes, models, generations, photos and specifications are preserved. When a VehiclesDB model matches an existing AUTO_RAZBOR model by normalized name, the importer links source metadata to that record without replacing its content.

If a make's country of origin is not supplied by the source, the catalog uses \`Не указана\`; it does not guess the country from market availability.

## Automated sync

The weekly GitHub Actions workflow runs the NHTSA model discovery and VehiclesDB import sequentially, validates global ID uniqueness and the catalog structure, then commits the updated seed file. Sequential execution avoids two catalog jobs racing to write the same file.

Run locally:

\`\`\`bash
npm run test:vehiclesdb
npm run sync:vehiclesdb -- --dry-run
npm run validate:data
\`\`\`

A normal import is run by GitHub Actions after tests. The importer pins the individual files to the release tag named by the upstream manifest and verifies the manifest schema and CC BY 4.0 licence before changing the catalog.

## Important limits

VehiclesDB is an identity/market-presence catalogue, not a full technical specification database. Imported placeholders are not presented as verified generations. Engine, power, torque, gearbox, dimensions, common faults and buying advice must be sourced separately from official manufacturer documents, authorized APIs or other properly licensed sources.

NHTSA remains a complementary US-focused source. Auto.ru integration remains disabled until authorized API access and permitted use are confirmed.
