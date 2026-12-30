# RFID Plugin for Koha

This Koha plugin adds support for RFID readers to the staff interface. Staff place items on the RFID pad, and the plugin enters their barcodes, sets the security (anti-theft) bit, and submits the form on circulation and cataloging pages.

## How It Works

1. **The plugin relies on the vendor's RFID software.** That software runs on the desk PC and creates a local server, which answers questions like "what's on the pad?" and "set the security bit on this item."
2. **Koha doesn't talk to that server directly.** The plugin adds a JavaScript file to every staff page. That JavaScript fetches the item data from the RFID software on `localhost` (the desk PC the reader is plugged into) and enters the barcodes into Koha's circulation boxes.
3. **It finds the reader by asking each vendor in turn** ("MK, are you there? Bibliotheca? CircIT?") and uses the first one that answers. It remembers that one for next time.
4. **It checks the pad four times a second.** When items show up, it works out which page you're on, such as checkout or checkin.
5. **It acts like a fast librarian with a scanner.** It types the barcode into the page's barcode box. On checkout or checkin it flips the security bit (off going out, on coming back), then clicks the submit button. The page reloads and it does the next item.
6. **It remembers what it has already done**, so items left on the pad aren't checked out twice. **Reset RFID** clears that memory.
7. **It stops when Koha asks a question**, such as "hold found" or "needs confirmation." A person answers, then it carries on. Messages that are only informational can be set to stop or be ignored in the plugin's settings.

The plugin stores the configuration data and passes it to the page. The browser handles the rest.

## Supported RFID Software

The vendor's software must be installed and running on the same computer as the browser.

| Vendor | Software | Address the browser calls |
|---|---|---|
| MK Solutions | StaffStation | `http://127.0.0.1:4039/mkStaffStationAPI` |
| Bibliotheca | staffConnect link | `http://localhost:21645/TagService/Web/` |
| Tech Logic | CircIT | `http://localhost/Temporary_Listen_Addresses` (port 80, see [CircIT port](#circit-port)) |

You do not choose the vendor in the settings: the plugin uses whichever reader answers.

## Requirements

- Koha 25.11 or later
- Koha plugins enabled
- A supported RFID reader and its vendor software on each staff workstation

## Downloading

From the [release page](https://github.com/bywatersolutions/koha-plugin-rfid/releases) you can download the relevant `*.kpz` file.

## Installing

1. Enable plugins in your Koha installation:
   - Change `<enable_plugins>0</enable_plugins>` to `<enable_plugins>1</enable_plugins>` in your `koha-conf.xml` file
   - Confirm that the path to `<pluginsdir>` exists and is writable by the web server
   - Restart your webserver
   - Restart memcached if you are using it

2. Upload the `.kpz` file via **Administration › Manage plugins › Upload plugin**

3. Enable the plugin

4. Restart Plack so the plugin's JavaScript route is mounted. The script is served from `/api/v1/contrib/rfid/static/static_files/rfid.js`. No manual restart may be needed: if `<plugins_restart>1</plugins_restart>` is set in `koha-conf.xml`, Koha reloads Plack itself when a plugin is installed or enabled.

RFID is turned on for every library by default.

## Configuration

Go to **Administration › Manage plugins**, find **RFID**, and choose **Actions › Configure**.

### Enable or Disable RFID by Library

A switch for each library. When RFID is off for a library, the plugin's script is not loaded for staff logged in at that library.

### Halt Behavior for Optional Conditions

One checkbox for each configurable condition (see [When Processing Stops](#when-processing-stops)). Checked means processing stops when that message appears. Unchecked means the plugin ignores the message and carries on.

### Per-Library Halt Overrides

For each library you can set each condition to **Inherit (global)**, **Halt** or **Ignore**. Most libraries can leave these at Inherit.

The setting used is decided in this order:

1. The library's override
2. The global setting
3. The built-in default

### CircIT Port

No port needs to be set for a normal install. CircIT listens on port 80 under `/Temporary_Listen_Addresses`, a web address Windows sets aside so that ordinary programs can listen on port 80 without admin rights, and the plugin uses that by default.

The port only needs changing when CircIT runs on a different port, for example in testing, where port 80 is taken by the koha-testing-docker proxy. Set either of these (the environment variable wins if both are set):

- the `KOHA_RFID_CIRCIT_PORT` environment variable for the Koha web server
- the `RFIDCircitPort` system preference

Only a plain number is accepted. The plugin does not create the `RFIDCircitPort` system preference, so add it yourself if you need it:

```sql
INSERT INTO systempreferences (variable, value, type)
VALUES ('RFIDCircitPort', '8090', 'Integer');
```

## Supported Pages

| Page | Script | How items are processed | Security bit | Submits the form |
|---|---|---|---|---|
| Checkout | `circ/circulation.pl` | One at a time | Turned **off** | Yes |
| Batch checkout | `circ/circulation.pl` (batch) | All together | Turned **off** | Yes |
| Checkin | `circ/returns.pl` | One at a time | Turned **on** | Yes |
| Renew | `circ/renew.pl` | One at a time | Turned **off** | Yes |
| Transfers | `circ/branchtransfers.pl` | One at a time | Turned **off** | Yes |
| Lists, add items | `virtualshelves/shelves.pl` | All together | Not changed | No |
| Batch item modification | `tools/batchMod.pl` | All together | Not changed | No |
| Inventory | `tools/inventory.pl` | All together | Not changed | No |
| Quick spine label | `labels/spinelabel-home.pl` | One item only | Not changed | No |

The checkin and renew tabs in the header search bar are also supported.

- **One at a time:** every item on the pad is queued and submitted one by one, waiting for each page load. Items already processed are skipped.
- **All together:** every new barcode on the pad is added to the page's barcode box. Batch checkout submits the form. The other pages wait for you to submit, so several stacks of items can be placed on the pad in turn.
- **One item only:** if there is more than one tag on the pad, the plugin asks you to remove the extra items.

Items with more than one tag, such as a DVD with tags on the case and the disc, are supported on Bibliotheca readers: every tag of the item gets the same security setting.

## When Processing Stops

During one-at-a-time processing the plugin stops when Koha shows a message that needs attention. Deal with the message, then either use the dialog's own buttons or click **Continue processing RFID tags**.

These messages always stop processing, because a person has to make a choice:

- Checkout or checkin needs confirmation
- Hold found (checkin)
- Recall or waiting recall (checkin)
- Item needs transfer, wrong transfer, or wrong library (checkin)
- Bundle contents need confirmation (checkin)
- Renewal needs approval

These messages can be configured:

| Condition | Page | Default |
|---|---|---|
| Checkout blocked (item cannot be checked out) | Checkout | Stop |
| Backdated checkin made the patron restricted | Checkin | Stop |
| Transfer reason notice | Checkin | Stop |
| Barcode not found | Checkin | Stop |
| Return blocked (lost item) | Checkin | Stop |
| Lost item: new overdue charged | Checkin | Stop |
| Data corruption error | Checkin | Stop |
| Lost item fee refunded | Checkin | Stop |
| Lost item fee restored | Checkin | Stop |
| Item withdrawn | Checkin | Stop |
| Item type checkin message | Checkin | Stop |
| Item was not checked out | Checkin | Continue |
| Local use recorded | Checkin | Continue |
| Arrived from transfer | Checkin | Continue |
| Lost item found and checked in | Checkin | Continue |
| Patron now restricted | Checkin | Continue |
| Patron previously restricted | Checkin | Continue |
| Patron indefinitely restricted | Checkin | Continue |
| Not-for-loan status updated | Checkin | Continue |
| Shelving location updated | Checkin | Continue |
| Rotating collection transfer | Checkin | Continue |
| Bundle missing items | Checkin | Continue |

## Using the Plugin

### RFID Controls Box

A small box in the bottom-right corner of every staff page. It can be dragged to another spot.

- **Enable RFID Plugin**: turns the plugin on or off **for this browser only**. The setting is kept between sessions and does not affect other workstations.
- **Reset RFID**: clears the lists of processed and waiting items and reads the pad again. Use this if the plugin seems stuck, or to process an item that is still on the pad again.
- **−** / **+**: collapses or expands the box.

### RFID Barcodes Box

Shown on supported pages, with two tabs:

- **Unprocessed**: items read from the pad that are waiting. Each has a ✓ button to mark it as processed (skip it) and a × button to remove it.
- **Processed**: items already handled on this page.

These lists belong to the browser tab. Moving to a different kind of page, for example from checkout to checkin, clears them.

### More Than One Window

Only the Koha tab you can see reads the pad. However, two **visible** Koha windows, for example side by side, would both process items on the pad. When this happens a yellow warning appears at the top of the page: *"RFID is also active in another Koha window."* Close or minimize one of the windows.

## Troubleshooting

If the plugin is not processing items:

1. Verify that the plugin is installed and enabled, and that Plack was restarted after installing (automatically if `plugins_restart` is set, otherwise by hand).
2. Verify that RFID is enabled for your library on the configuration page.
3. Verify that the **Enable RFID Plugin** switch is on in the RFID Controls box. If the box does not appear at all, no reader answered.
4. Verify that the vendor's RFID software is running on the workstation. Open the browser console (F12): the plugin logs `NO RFID READER FOUND` when no reader answers.
5. Verify that you are on one of the [supported pages](#supported-pages).
6. If items put back on the pad are not picked up, click **Reset RFID**. The plugin skips items it has already processed.

If checkin stops on a message you don't need to see, uncheck that condition on the configuration page, globally or for your library.

The plugin logs a lot of detail to the browser console, which helps when reporting problems.

## Development and Testing

### Layout

| Path | Purpose |
|---|---|
| `Koha/Plugin/Com/ByWaterSolutions/RFID.pm` | Plugin class: configuration page, the list of optional halt conditions, loads the JavaScript into the staff interface (`intranet_js`), static file route |
| `Koha/Plugin/Com/ByWaterSolutions/RFID/configure.tt` | Configuration page template |
| `Koha/Plugin/Com/ByWaterSolutions/RFID/staticapi.json` | Route that serves `rfid.js` |
| `Koha/Plugin/Com/ByWaterSolutions/RFID/static_files/rfid.js` | Everything that runs in the browser: vendor connections, page detection, polling, halting, the on-screen boxes |
| `t/` | Perl unit tests and Cypress end-to-end tests |

### Stored Settings

Plugin data (`plugin_data` table):

| Key | Meaning |
|---|---|
| `rfid_disabled_branchcode_<branchcode>` | `1` means RFID is off for that library |
| `rfid_halt_<condition>` | Global setting: `1` stop, `0` continue |
| `rfid_halt_<condition>_branch_<branchcode>` | Library override: `1` stop, `0` continue, empty means inherit |

Browser storage:

| Key | Where | Meaning |
|---|---|---|
| `koha_plugin_rfid_enabled` | localStorage | The per-browser on/off switch |
| `koha_plugin_rfid_vendor` | localStorage | Last vendor that answered |
| `koha_plugin_rfid_show_reset_box` | localStorage | Whether the controls box is collapsed |
| `koha_plugin_rfid_previous_action` | sessionStorage | Page type last handled in this tab |
| `koha_plugin_rfid_unprocessed_barcodes` | sessionStorage | Items waiting to be processed |
| `koha_plugin_rfid_processed_barcodes` | sessionStorage | Items already processed |

`intranet_js` adds a `window.koha_plugin_rfid` object to each page with `halt_conditions` (the stop/continue setting for each condition at the current library) and, if set, `circit_port`.

### Adding a Configurable Halt Condition

The list of configurable conditions exists in two places and they must match:

- `@OPTIONAL_CONDITIONS` in `RFID.pm` (key, page, default, label)
- `RFID_CONDITIONS` in `rfid.js` (key, page, CSS selector of the Koha message, default)

### Adding a Vendor

Add an entry to `rfidVendor.vendors` in `rfid.js` with these functions:

- `init()`: setup, may be empty
- `checkAlive()`: returns true when the reader answers
- `getItems()`: returns `{ status: true, items: [ { barcode, security }, ... ] }`
- `setSecurityBit(item, value)`: sets the security bit for one item

### Building

```sh
npm install
npm run build
```

The version is kept in `package.json` and copied into `RFID.pm` by `npm version`. Changes are recorded in [CHANGELOG.md](CHANGELOG.md).

### Tests

Run the unit tests from the plugin repository within koha-testing-docker:

    prove -I. -v t/*.t

The Cypress end-to-end tests in `t/cypress/` drive the staff interface against an RFID reader emulator. See [t/cypress/README.md](t/cypress/README.md) for setup.

GitHub Actions run the unit tests against Koha main, stable and oldstable, and run the Cypress tests.

## Author

Kyle M Hall - ByWater Solutions
