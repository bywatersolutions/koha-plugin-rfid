# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.10.2] - 2026-12-31

### Security

- The barcode read from an RFID tag is now shown as plain text in the RFID barcode lists. A tag written with HTML in place of a barcode could run a script in the staff member's Koha session when it was placed on the pad.
- The plugin's configuration is now saved only when the Save configuration button is used. A link opened by a logged-in staff member could have saved it, turning RFID off at every library.
- MK Solutions and CircIT: the barcode from the tag is now encoded when the plugin asks the reader to change a security bit, so an unusual barcode can no longer alter that request.

## [0.10.1] - 2026-11-12

### Fixed

- Bibliotheca: items with more than one RFID tag, such as a DVD with tags on the case and the disc, now have the security bit set on every tag at checkout, checkin and renewal. Only the first tag was changed, so the item showed as "Partial" in Bibliotheca staffConnect link and could set off the security gates.

## [0.10.0] - 2026-10-29

### Added

- A warning appears at the top of the page when RFID is active in more than one visible Koha window, for example two windows side by side. Both windows would process the items placed on the RFID pad, so close or minimize one of them.

### Fixed

- Items left on the RFID pad are no longer checked in or checked out a second time when a slip prints or another Koha tab or window is opened. This caused the hold prompt to appear twice at checkin and an unexpected renewal prompt at checkout.
- The "Continue processing RFID tags" button no longer appears again each time you switch back to the Koha window.
- A Koha tab or window in the background no longer acts on items placed on the RFID pad.

## [0.8.0] - 2026-06-30

### Added

- Optional checkin/checkout halt conditions are now configurable per library. Each informational condition can be set to halt RFID auto-processing or be ignored, with a global default and an optional per-branch override. Conditions that require librarian interaction (holds, confirmations, transfers) always halt and are not configurable.
- The CircIT reader port can be overridden via the `KOHA_RFID_CIRCIT_PORT` environment variable or the `RFIDCircitPort` system preference (defaults to port 80 under `/Temporary_Listen_Addresses`)

### Fixed

- The plugin now halts on checkin confirmation and recall modals it previously missed in current Koha: the trapped-hold confirmation (`#hold-found-modal`), the recall modals (`#recalled`, `#recalledwaiting`), and the bundle contents confirmation (`#bundle-needsconfirmation-modal`). Stale selectors that no longer exist in Koha (`#hold-found2`, `ret_ispermenant`) were removed.
- Checkout now halts on hard blockers (the `#circ_impossible` alert), so the librarian notices when an item could not be checked out instead of the plugin silently moving on.
- Checkout now halts on the "needs confirmation" alert for an available item that has an untrapped hold. The confirmation on the checkout page uses the `#circ_needsconfirmation` id, not the `#circ-needsconfirmation-modal` id used on the checkin page, so the plugin no longer recognized it and could skip past the held item without the librarian acting on it.
- Batch checkout no longer cycles endlessly when already-processed items are left on the pad; the page stops resubmitting and waits for a new stack of items ([#9](https://github.com/bywatersolutions/koha-plugin-rfid/issues/9))

## [0.4.0-beta] - 2026-03-17

### Added

- Browser-level toggle to enable/disable RFID plugin functionality, stored in localStorage
- Per-branch enable/disable configuration via plugin settings
- Bootstrap 5 tabbed configuration interface (Branch Settings, Tech Logic)

## [0.3.0-alpha] - 2026-02-26

### Added

- Bibliotheca staffConnect link RFID reader support

### Fixed

- MK Solutions: Don't error on fail, fail may indicate there are no items on the reader

## [0.2.0-beta] - 2026-01-22

### Fixed

- Fixed bugs found in testing with RFID emulator

## [0.1.4-beta] - 2025-11-18

### Fixed

- Improved item reporting speed and fixed item ID polling issues

## [0.1.3-beta] - 2025-11-14

### Changed

- GitHub Actions: Updated package-lock.json

## [0.1.2-beta] - 2025-11-14

### Changed

- GitHub Actions: Removed package-lock.json from artifact

## [0.1.1-beta] - 2025-11-14

### Changed

- Updated GitHub Actions configuration

## [0.1.0-beta] - 2025-11-05

### Added

- Multi-vendor RFID abstraction layer supporting Tech Logic CircIT, MK Solutions, and Bibliotheca
- Floating RFID Controls box with reset button and drag support
- Floating RFID Barcodes box with unprocessed/processed tabs
- Tab visibility detection to pause/resume RFID scanning
- Batch item modification support for multiple stacks of items
- Checkin alert skipping for non-essential messages
- Hold dialog handling for Koha 24.05+

### Changed

- Restyled reset button
- Tidied code with Prettier
