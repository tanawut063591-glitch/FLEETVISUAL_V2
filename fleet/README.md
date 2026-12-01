# Fleet Visual

Angular fleet monitoring application. Use the project root (`fleet`) as the working directory.

## Setup and run

```bash
npm ci
npm start
```

For the office network:

```bash
npm run start:office
```

Home/office API routing uses `tools/proxy.home-public.cjs`, `tools/proxy.office.cjs`, `tools/proxy-factory.cjs` and `home-settings.example.json`. Optional machine-specific overrides belong in `home-settings.local.json` (gitignored). Private office APIs may require approved network access.

## Verification

```bash
npm run test:gateway
npm run build
npm test -- --watch=false --browsers=ChromeHeadless
```

The last two checks require installed Angular dependencies; ChromeHeadless additionally needs a compatible Chrome installation. Gateway integration test 6 also requires Angular's installed proxy loader. Tests do not establish connectivity to the live company backend.

## Map

Leaflet / OpenStreetMap settings: `src/app/shared/map/map-provider.config.ts`; shared runtime: `src/app/shared/map/fleet-map.ts`; map theme: `src/styles/themes/leaflet-map.scss`. Keep visible attribution and follow the OpenStreetMap public tile usage policy. The public service is not an unlimited or guaranteed production service.

## Cleanup (2026-11-30)

Removed the obsolete `src/angular.json` and `proxy.conf.json` (the root workspace uses the CJS proxy files), unused demo `public/test.json` and `public/sitelist.json`, and eight legacy images in `public/images/` with no matching public-image URL in the checked source. Current UI images under `src/assets/` were retained, including dynamically resolved vessel and flag images. If an external deployment or backend still links directly to one of those legacy public URLs, restore the required asset from the original archive.

Removed the broken `test:user-access` command and its dedicated config because all four referenced spec files were absent. This does not remove any existing test implementation, but dedicated user-access coverage must be restored in a future change. Existing `*.spec.ts` and gateway tests remain.

No application logic, active workspace build config, dependencies, or map attribution was modified by this cleanup.
