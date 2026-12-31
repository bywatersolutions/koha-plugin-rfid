console.log("RFID Plugin loaded");

let rfid_type = undefined;
let loaded_rfid_message_boxes = false;

const RFID_ENABLED_KEY = 'koha_plugin_rfid_enabled';

function isRfidEnabled() {
  const stored = localStorage.getItem(RFID_ENABLED_KEY);
  return stored === null ? true : stored === 'true';
}

function setRfidEnabled(value) {
  localStorage.setItem(RFID_ENABLED_KEY, value ? 'true' : 'false');
}

let rfid_functionality_started = false;

// Override storage functions to update the UI
const originalSetUnprocessedBarcodes = set_unprocessed_barcodes;
set_unprocessed_barcodes = function (barcodes) {
  originalSetUnprocessedBarcodes(barcodes);
  if ($('#rfid-barcode-list').length) {
    updateBarcodeList();
  }
};

const originalSetProcessedBarcodes = set_processed_barcodes;
set_processed_barcodes = function (barcodes) {
  originalSetProcessedBarcodes(barcodes);
  if ($('#rfid-processed-barcode-list').length) {
    updateProcessedBarcodeList();
  }
};

// RFID Vendor API abstraction
const rfidVendor = {
  vendors: {
    mksolutions: {
      name: 'mksolutions',
      baseUrl: "http://127.0.0.1:4039/mkStaffStationAPI",
      init: function () {
      },
      checkAlive: async function () {
        try {
          console.log(`Checking MK Solutions RFID reader status at ${this.baseUrl}/getItems`);
          const xml = await $.ajax({
            url: `${this.baseUrl}/getItems`,
            dataType: "xml"
          });
          console.log(`MK Solutions RFID reader check successful: ${xml}`);
          return xml ? true : false;
        } catch (error) {
          console.log(`${this.name} RFID reader check failed:`, error);
          return false;
        }
      },
      getItems: async function () {
        return $.ajax({
          url: `${this.baseUrl}/getItems`,
          dataType: "xml",
        }).then(function (xml) {
          console.log("MK Solutions getItems response:", xml);
          const result = {
            status: true,
            items: []
          };

          // Process each item in the XML
          $(xml).find('item').each(function () {
            console.log("Processing item:", $(this));
            const barcode = $(this).find('barcode').text();
            console.log("Barcode:", barcode);
            const isSecure = $(this).find('is_secure').text().toLowerCase() === 'true';
            console.log("Is secure:", isSecure);

            result.items.push({
              barcode: barcode,
              security: isSecure
            });
          });

          console.log("Processed items:", result);
          return result;
        }).fail(function (xhr, status, error) {
          if (error == "Not Found") {
            console.log("No items found in MK Solutions RFID reader");
          } else {
            console.error("Error fetching items from MK Solutions:", status, error);
          }
          return { items: [] };  // Return empty items on error
        });
      },
      setSecurityBit: function (item, bitValue) {
        return $.ajax({
          url: `${this.baseUrl}/setSecurity`,
          dataType: "xml",
          contentType: "text/xml",
          async: false,
          method: "PUT",
          data: `<rfid><barcode>${escapeXml(item.barcode)}</barcode><is_secure>${bitValue}</is_secure></rfid>`
        });
      }
    },
    bibliotheca: {
      name: 'bibliotheca',
      baseUrl: "http://localhost:21645/TagService/Web/",
      init: async function () {
        /* FIXME: Webservice is returning "Method not allowed", no needed then?
        try {
          console.log("Bibliotheca RFID reader init start...");
          await doAsyncPostAsPromise(this.baseUrl, "ConnectReader", null);
          console.log("Bibliotheca RFID reader init done");
        } catch (err) {
          console.log("Bibliotheca RFID reader init FAIL: " + err);
        }
        */
      },
      checkAlive: async function () {
        // IsOnline is also an option
        let is_alive = false;

        try {
          var rslt = await doAsyncGetAsPromise(this.baseUrl, "IsConnected");
          console.log("IsConnected result", rslt);
          is_alive = rslt;
        } catch (err) {
          console.log("IsConnected FAIL: " + err);
        }

        return is_alive;
      },
      getItems: async function () {
        return $.ajax({
          url: `${this.baseUrl}/GetItems`,
          dataType: "json",
        }).then(function (json) {
          console.log("Bibliotheca getItems response:", json);

          const result = {
            status: true,
            items: []
          };

          for (const item of json.GetItemsResult) {
            console.log("Processing item:", item);
            const barcode = item.Id;
            console.log("Barcode:", barcode);
            // Bibliotheca returns 0 for secured and 2 for not secure
            const isSecure = item.IsSecured ? false : true;
            console.log("Is secure:", isSecure);
            // Bibliotheca flips the security bit by tag id ( serial number ),
            // not barcode. A multi-part item ( e.g. a DVD case and its disc )
            // has one tag per part, and all of them must be flipped. Guard
            // against an item with no tags so one malformed item doesn't throw
            // and wipe out the whole batch.
            const tagIds = (item.Tags || []).map(tag => tag.Id);
            result.items.push({
              barcode: barcode,
              security: isSecure,
              tagIds: tagIds
            });
          }

          console.log("Bibliotheca Processed items:", result);
          return result;
        }).fail(function (xhr, status, error) {
          if (error == "Not Found") {
            console.log("No items found in Bibliotheca RFID reader");
          } else {
            console.error("Error fetching items from Bibliotheca:", status, error);
          }
          return { items: [] };  // Return empty items on error
        });
      },
      setSecurityBit: function (item, bitValue) {
        const requests = item.tagIds.map(tagId =>
          $.ajax({
            url: `${this.baseUrl}/SetTagSecurity`,
            dataType: "json",
            contentType: "application/json",
            async: false,
            method: "POST",
            data: JSON.stringify({
              tagId: tagId,
              isSecured: bitValue ? true : false
            })
          })
        );
        return $.when(...requests);
      }
    },
    circit: {
      name: 'circit',
      // The Tech Logic CircIT reader listens on port 80 by default, serving
      // its API under the "/Temporary_Listen_Addresses" path. The port can be
      // overridden ( e.g. for testing, or non-standard installs ) via the
      // koha_plugin_rfid.circit_port value the plugin injects into the page.
      port: 80,
      path: "/Temporary_Listen_Addresses",
      baseUrl: "",
      init: function () {
        const override =
          window.koha_plugin_rfid && window.koha_plugin_rfid.circit_port;
        const port = override || this.port;
        this.baseUrl = `http://localhost:${port}${this.path}`;
      },
      checkAlive: async function () {
        try {
          console.log(`Checking CIRCIT RFID reader status at ${this.baseUrl}/alive`);
          const response = await $.getJSON(`${this.baseUrl}/alive`);
          return response.status === true && response.statuscode === 0;
        } catch (error) {
          console.log(`CIRCIT RFID reader check failed:`, error);
          return false;
        }
      },
      getItems: function () {
        return $.getJSON(`${this.baseUrl}/getitems`);
      },
      setSecurityBit: function (item, bitValue) {
        return $.ajax({
          url: `${this.baseUrl}/setsecurity/${encodeURIComponent(item.barcode)}/${bitValue}`,
          dataType: "json",
          async: false
        });
      }
    }
  },

  // Try to initialize a specific vendor by name, returns true if alive
  _tryVendor: async function (vendorName) {
    const vendor = this.vendors[vendorName];
    if (!vendor) return false;
    try {
      console.log(`Checking ${vendorName}`);
      await vendor.init();
      const isAlive = await vendor.checkAlive();
      console.log(`Is ${vendorName} RFID reader alive?`, isAlive);
      if (isAlive) {
        this.currentVendor = vendor;
        console.log(`Using ${vendorName} RFID reader at ${vendor.baseUrl}`);
        localStorage.setItem('koha_plugin_rfid_vendor', vendorName);
        return true;
      }
    } catch (error) {
      console.error(`Error initializing ${vendorName}:`, error);
    }
    return false;
  },

  // Initialize the RFID vendor
  init: async function () {
    console.log("INITIALIZING RFID VENDOR");

    // Try cached vendor first for faster detection
    const cachedVendor = localStorage.getItem('koha_plugin_rfid_vendor');
    if (cachedVendor) {
      console.log(`Trying cached vendor: ${cachedVendor}`);
      if (await this._tryVendor(cachedVendor)) {
        return true;
      }
      console.log(`Cached vendor ${cachedVendor} not available, scanning all`);
      localStorage.removeItem('koha_plugin_rfid_vendor');
    }

    // Try to detect which vendor is available
    for (const [vendorName, vendor] of Object.entries(this.vendors)) {
      if (vendorName === cachedVendor) continue; // Already tried
      if (await this._tryVendor(vendorName)) {
        return true;
      }
    }

    console.error('No supported RFID reader found');
    display_rfid_failure();
    return false;
  },

  // Proxy methods to the current vendor
  checkAlive: function () {
    return this.currentVendor ? this.currentVendor.checkAlive() : Promise.resolve(false);
  },

  /*
  * The expected return format for a vendor's getItems is:
  {
    "items": [
      {
        "barcode": "2",
        "security": false
      },
      {
        "barcode": "5",
        "security": false
      },
      {
        "barcode": "3",
        "security": false
      }
    ]
  }
  */
  getItems: function () {
    if (!this.currentVendor) {
      return $.Deferred().reject('No RFID reader available').promise();
    }
    return this.currentVendor.getItems();
  },

  setSecurityBit: function (item, bitValue) {
    if (!this.currentVendor) {
      return $.Deferred().reject('No RFID reader available').promise();
    }
    return this.currentVendor.setSecurityBit(item, bitValue);
  }
};

// Sometimes we need to halt processing on non-batch pages and continue after the issue has been resolved
let continue_processing = false;
let intervalID = "";

// Catalog of conditions that interrupt one-at-a-time checkout/checkin/renew.
//
// Each entry maps a Koha dialog/message to whether the plugin should halt
// auto-processing when it appears. "mandatory" conditions require librarian
// interaction and always halt. "optional" conditions are informational; each
// library decides whether they halt via the plugin configuration, injected as
// window.koha_plugin_rfid.halt_conditions. The 'default' is used when the
// library has expressed no preference, and reproduces the plugin's prior
// behavior.
//
// The optional 'key' values must stay in sync with @OPTIONAL_CONDITIONS in
// RFID.pm, which builds the config UI and the injected halt_conditions map.
const RFID_CONDITIONS = [
  // --- Mandatory: librarian interaction required, always halts ---
  {
    // Checkout renders an inline alert ( #circ_needsconfirmation ), checkin a
    // modal ( #circ-needsconfirmation-modal ); both wrap a "don't process"
    // deny button we wire to resume scanning.
    key: "needsconfirmation",
    actions: ["checkout", "checkin"],
    selector: "#circ-needsconfirmation-modal, #circ_needsconfirmation",
    klass: "mandatory",
    showContinueButton: false,
    custom: function () {
      const button = $(
        "#circ-needsconfirmation-modal button.deny, #circ_needsconfirmation button.deny"
      );
      // Namespaced so wiring again when the tab becomes visible doesn't stack handlers
      button.off("click.rfid").on("click.rfid", function () {
        continue_processing = true;
        initiate_rfid_scanning();
      });
    },
  },
  {
    // The built-in modal reloads the page itself when a button is clicked, so
    // we just halt and add no button of our own.
    key: "wrong_transfer",
    actions: ["checkin"],
    selector: "#wrong-transfer-modal",
    klass: "mandatory",
    showContinueButton: false,
  },
  { key: "hold_found", actions: ["checkin"], selector: "#hold-found1", klass: "mandatory" },
  { key: "hold_found_modal", actions: ["checkin"], selector: "#hold-found-modal", klass: "mandatory" },
  { key: "recalled", actions: ["checkin"], selector: "#recalled", klass: "mandatory" },
  { key: "recalled_waiting", actions: ["checkin"], selector: "#recalledwaiting", klass: "mandatory" },
  { key: "item_transfer", actions: ["checkin"], selector: "#item-transfer-modal", klass: "mandatory" },
  { key: "bundle_confirmation", actions: ["checkin"], selector: "#bundle-needsconfirmation-modal", klass: "mandatory" },
  { key: "wrong_branch", actions: ["checkin"], selector: "#wrong-branch-modal", klass: "mandatory" },
  {
    // button.approve also appears on checkout confirmation, so this is scoped
    // to the renew page only.
    key: "renew_approval",
    actions: ["renew"],
    selector: "button.approve",
    klass: "mandatory",
    showContinueButton: false,
  },

  // --- Optional: informational, library decides ( default reproduces prior behavior ) ---
  // Checkout hard blockers ( item cannot be issued; no confirm option )
  { key: "circ_impossible", actions: ["checkout"], selector: "#circ_impossible", klass: "optional", default: true },

  // Checkin messages that halted by default before this was configurable
  { key: "restricted_backdated", actions: ["checkin"], selector: "#restricted_backdated", klass: "optional", default: true },
  { key: "transfer_trigger", actions: ["checkin"], selector: "#transfer-trigger", klass: "optional", default: true },
  { key: "ret_badbarcode", actions: ["checkin"], selector: "p.problem.ret_badbarcode", klass: "optional", default: true },
  { key: "ret_blocked", actions: ["checkin"], selector: "p.problem.ret_blocked", klass: "optional", default: true },
  { key: "ret_charged", actions: ["checkin"], selector: "p.problem.ret_charged", klass: "optional", default: true },
  { key: "ret_datacorrupt", actions: ["checkin"], selector: "p.problem.ret_datacorrupt", klass: "optional", default: true },
  { key: "ret_refund", actions: ["checkin"], selector: "p.problem.ret_refund", klass: "optional", default: true },
  { key: "ret_restored", actions: ["checkin"], selector: "p.problem.ret_restored", klass: "optional", default: true },
  { key: "ret_withdrawn", actions: ["checkin"], selector: "p.problem.ret_withdrawn", klass: "optional", default: true },
  { key: "ret_checkinmsg", actions: ["checkin"], selector: "p.ret_checkinmsg", klass: "optional", default: true },

  // Checkin messages not previously halted ( default ignore preserves behavior )
  { key: "ret_notissued", actions: ["checkin"], selector: "p.problem.ret_notissued", klass: "optional", default: false },
  { key: "ret_localuse", actions: ["checkin"], selector: "p.problem.ret_localuse", klass: "optional", default: false },
  { key: "ret_transferred", actions: ["checkin"], selector: "p.problem.ret_transferred", klass: "optional", default: false },
  { key: "ret_checkedin", actions: ["checkin"], selector: "p.problem.ret_checkedin", klass: "optional", default: false },
  { key: "ret_debarred", actions: ["checkin"], selector: "p.problem.ret_debarred", klass: "optional", default: false },
  { key: "ret_prevdebarred", actions: ["checkin"], selector: "p.problem.ret_prevdebarred", klass: "optional", default: false },
  { key: "ret_foreverdebarred", actions: ["checkin"], selector: "p.problem.ret_foreverdebarred", klass: "optional", default: false },
  { key: "ret_nflupdate", actions: ["checkin"], selector: "p.problem.ret_nflupdate", klass: "optional", default: false },
  { key: "ret_location_update", actions: ["checkin"], selector: "p.problem.ret_location_update", klass: "optional", default: false },
  { key: "rotating_collection", actions: ["checkin"], selector: "#rotating-collection", klass: "optional", default: false },
  { key: "bundle_missing_items", actions: ["checkin"], selector: "#bundle_missing_items", klass: "optional", default: false },
];

// Is halting enabled for an optional condition? Reads the per-library config
// injected as window.koha_plugin_rfid.halt_conditions; falls back to the
// catalog default when the library has expressed no preference for this key.
function is_condition_halt_enabled(key, default_value) {
  const cfg =
    (window.koha_plugin_rfid && window.koha_plugin_rfid.halt_conditions) || {};
  if (Object.prototype.hasOwnProperty.call(cfg, key)) {
    const value = cfg[key];
    return value === true || value === "1" || value === 1;
  }
  return default_value;
}

// Walk the catalog for the current action and decide whether to halt. Returns
// whether to halt, whether to show the generic "Continue processing" button
// ( suppressed for dialogs that wire their own buttons ), and any custom button
// wiring to run.
function compute_halt(action) {
  let halt = false;
  let showContinueButton = true;
  const customWirings = [];

  RFID_CONDITIONS.forEach(function (cond) {
    if (!cond.actions.includes(action)) return;
    if (!$(cond.selector).length) return;

    const should_halt =
      cond.klass === "mandatory"
        ? true
        : is_condition_halt_enabled(cond.key, cond.default);
    if (!should_halt) return;

    halt = true;
    if (cond.showContinueButton === false) showContinueButton = false;
    if (cond.custom) customWirings.push(cond.custom);
  });

  return {
    halt: halt,
    showContinueButton: showContinueButton,
    customWirings: customWirings,
  };
}

// Append a "Continue processing RFID tags" button to a dialog and run the
// given callback when the librarian clicks it.
function render_continue_button(container, onContinue) {
  // Halt checks run again each time the tab becomes visible, only add the button once
  if (container.find("button.rfid-continue").length) return;

  const btn = `<button class="rfid-continue">Continue processing RFID tags</button>`;
  container.append(btn);
  container.on("click", "button.rfid-continue", function () {
    $("button.rfid-continue").hide();
    onContinue();
  });
}

$(document).ready(async function () {
  // Initialize the RFID vendor
  const vendorInitialized = await rfidVendor.init().then(initialized => {
    if (!initialized) {
      display_rfid_failure();
    }
    return initialized;
  });

  // If no vendor found, don't show anything
  if (!vendorInitialized) return;

  // Always show the RFID Controls box (it contains the on/off toggle)
  initFloatingResetButton();

  // Started even while RFID is disabled, so turning it on later is picked up by the other windows
  start_rfid_window_presence();

  // If RFID is disabled, stop here
  if (!isRfidEnabled()) return;

  startRfidFunctionality();
});

function startRfidFunctionality() {
  if (!rfid_functionality_started) {
    rfid_functionality_started = true;

    // Checkin option on the top bar
    $("#checkin_search-tab,a[href='#checkin_search']").on("click", function () {
      handle_action_change("checkin");
      handle_one_at_a_time("checkin", "enable", $("#ret_barcode"));
    });

    // Renewal option on the top bar
    $("#renew_search-tab,a[href='#renew_search']").on("click", function () {
      handle_action_change("renew");
      handle_one_at_a_time("renew", "disable", $("#ren_barcode"));
    });

    // Catalog search on the top bar
    $("#catalog_search-tab").on("click", function () {
      handle_action_change("search");

      let action = "search";
      let security_setting = "ignore";
      let barcode_input = $("#search-form");
      let form_submit = $("#cat-search-block button");
      let auto_submit_test_cb = () => {
        return true; //FIXME: Make a plugin setting
      };
      handle_one_and_done(
        action,
        security_setting,
        barcode_input,
        form_submit,
        auto_submit_test_cb
      );
    });
  }

  // Show barcodes box if it was previously hidden by toggle
  if ($('#rfid-barcode-box').length) {
    $('#rfid-barcode-box').show();
  }

  // Expand controls content
  if ($('#rfid-reset-content').length) {
    $('#rfid-reset-content').slideDown(200);
    $('.rfid-reset-toggle').text('−');
  }

  handle_visibility();
}

function handle_tab_inactive() {
  if (intervalID) {
    clearInterval(intervalID);
    intervalID = null;
  }
}

function initUserInterface() {
  initFloatingResetButton();
  if (isRfidEnabled()) {
    initFloatingBarcodeBox();
  }
}

function handle_tab_active() {
  if (!isRfidEnabled()) return;
  initiate_rfid_scanning();
}

function handle_visibility() {
  if (document.hidden) {
    handle_tab_inactive();
  } else {
    handle_tab_active();
  }
}
document.addEventListener("visibilitychange", handle_visibility);

// Hidden tabs leave the pad alone, but every visible window with RFID active processes the
// items placed on it, e.g. two Koha windows side by side. Windows tell each other whether they
// are active over a BroadcastChannel so we can warn the librarian.
const RFID_WINDOW_CHANNEL = "koha_plugin_rfid_windows";
const rfid_window_id = Math.random().toString(36).slice(2);
const other_rfid_windows = {};
let rfid_window_channel = null;

function is_rfid_window_active() {
  return isRfidEnabled() && !document.hidden && !!get_current_action();
}

function announce_rfid_window(type) {
  rfid_window_channel.postMessage({
    type: type || "heartbeat",
    id: rfid_window_id,
    active: is_rfid_window_active(),
  });
}

function update_multiple_windows_warning() {
  const now = Date.now();
  let other_window_active = false;

  for (const [id, other_window] of Object.entries(other_rfid_windows)) {
    // A window that stopped sending heartbeats was closed or crashed
    if (now - other_window.last_seen > 5000) {
      delete other_rfid_windows[id];
    } else if (other_window.active) {
      other_window_active = true;
    }
  }

  if (other_window_active && is_rfid_window_active()) {
    initMultipleWindowsWarning().show();
  } else {
    $("#rfid-multiple-windows-warning").hide();
  }
}

function start_rfid_window_presence() {
  if (rfid_window_channel || !("BroadcastChannel" in window)) return;

  rfid_window_channel = new BroadcastChannel(RFID_WINDOW_CHANNEL);
  rfid_window_channel.onmessage = function (event) {
    const message = event.data || {};
    if (!message.id) return;

    if (message.type === "goodbye") {
      delete other_rfid_windows[message.id];
    } else {
      // Answer a window we haven't heard from yet so it knows about us right away
      const is_new_window = !other_rfid_windows[message.id];
      other_rfid_windows[message.id] = {
        active: message.active,
        last_seen: Date.now(),
      };
      if (is_new_window) announce_rfid_window();
    }

    update_multiple_windows_warning();
  };

  setInterval(function () {
    announce_rfid_window();
    update_multiple_windows_warning();
  }, 2000);

  document.addEventListener("visibilitychange", function () {
    announce_rfid_window();
    update_multiple_windows_warning();
  });

  window.addEventListener("pagehide", function () {
    announce_rfid_window("goodbye");
  });

  announce_rfid_window();
}

function handle_one_at_a_time(
  action,
  security_setting,
  barcode_input,
  form_submit,
  submit_form_automatically
) {
  console.log("handle_one_at_a_time");

  barcode_input = barcode_input ? barcode_input : $("#barcode");
  form_submit = form_submit
    ? form_submit
    : barcode_input.closest("form").find(":submit");

  const dialog_alert_message = $("div.alert");

  // Decide whether to halt based on the condition catalog and per-library
  // config. Mandatory conditions ( librarian interaction required ) always
  // halt; optional conditions halt only when enabled for this library.
  const halt_result = compute_halt(action);

  if (halt_result.halt && !continue_processing) {
    console.log("HALTING FOR PROBLEM MESSAGE");
    // Some dialogs ( e.g. needs confirmation ) wire up their own buttons
    halt_result.customWirings.forEach(function (wire) {
      wire();
    });
    // Dialogs with no buttons of their own get a "Continue processing" button
    // the librarian can click once the issue is resolved
    if (halt_result.showContinueButton) {
      render_continue_button(dialog_alert_message, function () {
        continue_processing = true;
        handle_one_at_a_time(
          action,
          security_setting,
          barcode_input,
          form_submit,
          submit_form_automatically
        );
      });
    }
  } else if (barcode_input.length) {
    // For one at a time pages, we can keep processing the current unproccessed items
    // once that list is empty we go looking for more items on the RFID pad
    let unprocessed_barcodes = get_unprocessed_barcodes();

    if (unprocessed_barcodes.length) {
      const item = unprocessed_barcodes.pop();

      set_unprocessed_barcodes(unprocessed_barcodes);
      add_processed_barcode(item);

      set_security_and_submit_single_barcode(
        item,
        action,
        security_setting,
        barcode_input,
        form_submit,
        submit_form_automatically
      );
    } else {
      // We have no unprocessed barcodes, let us look for some on the RFID pad

      poll_rfid_for_barcodes_batch(function (data) {
        let unprocessed_barcodes = get_unprocessed_barcodes();
        console.log("UNPROCESSED BARCODES: ", unprocessed_barcodes);

        let rfid_pad_barcodes = data.items.map(function (item) {
          return item;
        });
        console.log("NEW BARCODES: ", rfid_pad_barcodes);

        let processed_barcodes = get_processed_barcodes();

        let combined_barcodes = combine_barcodes(
          rfid_pad_barcodes,
          unprocessed_barcodes,
          processed_barcodes
        );
        console.log("COMBINED BARCODES: ", combined_barcodes);

        const item = combined_barcodes.pop();
        if (item) {
          set_unprocessed_barcodes(combined_barcodes);
          add_processed_barcode(item);

          set_security_and_submit_single_barcode(
            item,
            action,
            security_setting,
            barcode_input,
            form_submit,
            submit_form_automatically
          );
        } else {
          console.log("NO BARCODE TO PROCESS");
          // Start again, librarian may put new stack of items on the RFID pad
          handle_one_at_a_time(action, security_setting);
        }
      }, true); // The 'true' enables the 'no wait' option for 'one at a time' processing
    }
  }
}

function set_security_and_submit_single_barcode(
  item,
  action,
  security_setting,
  barcode_input,
  form_submit,
  submit_form_automatically
) {
  barcode_input.val(item.barcode);
  if (security_setting == "enable" || security_setting == "disable") {
    const security_flag_value = security_setting == "enable" ? true : false;

    console.log("ALTERING SECURITY BITS");
    const r = alter_security_bits([item], security_flag_value).then(
      function () {
        console.log("ALTERING SECURITY BITS COMPLETED");
        form_submit.click();
      }
    );
  } else {
    // No change in RFID security bits
    if (submit_form_automatically) {
      form_submit.click();
    }
  }
}

function initiate_rfid_scanning() {
  rfidVendor.getItems().then(function (data) {
    if (data.status === true) {
      detect_and_handle_rfid_for_page(data);
    } else {
      console.log("No items found on RFID reader");
    }
  }, function () {
    display_rfid_failure();
  });
}

function detect_and_handle_rfid_for_page(data) {
  console.log("detect_and_handle_rfid_for_page");
  const current_action = get_current_action();
  const previous_action = get_previous_action();

  if (current_action != previous_action) {
    console.log("ACTION HAS CHANGED");
    handle_action_change();
  }

  set_previous_action(current_action);

  if (current_action && !loaded_rfid_message_boxes) {
    initUserInterface();
    loaded_rfid_message_boxes = true;
  }

  console.log("CURRENT ACTION:", current_action);
  if (current_action) {
    switch (current_action) {
      case "batch_checkout":
        handle_batch(current_action, "disable");
        break;
      case "checkout":
        handle_one_at_a_time(current_action, "disable");
        break;
      case "checkin":
        handle_one_at_a_time(current_action, "enable");
        break;
      case "renew":
        handle_one_at_a_time(current_action, "disable", $('[name="barcode"]'));
        break;
      case "list_add_items":
        handle_batch(current_action, "ignore", $("#barcodes"), "", function () {
          return false;
        });
        break;
      case "batch_item_modification":
        // Reset the seen items for each batch run
        handle_action_change(current_action);
        handle_batch(
          current_action,
          "ignore",
          $("#barcodelist"),
          "",
          function () {
            return false;
          }
        );
        break;
      case "inventory":
        handle_batch(
          current_action,
          "ignore",
          $("#barcodelist"),
          "",
          function () {
            return false;
          }
        );
        break;
      case "quick-spine-label":
        handle_one_and_done(
          current_action,
          "ignore",
          $("#barcode"),
          "",
          function () {
            return false;
          }
        );
        break;
      case "transfer":
        handle_one_at_a_time(current_action, "disable");
        break;
      default:
        console.log(`ERROR: Action ${action} has no handler!`);
    }
  }
}

// We have gone from one action to another
// e.g. from checkout to checkin, or batch checkout to batch item modifer
// Clear out the queued up barcodes and start fresh
function handle_action_change(action) {
  console.log("handle_action_change");

  action = action ? action : "";

  if (intervalID) {
    clearInterval(intervalID);
    intervalID = null;
  }

  set_previous_action(action);
  set_unprocessed_barcodes([]);
  set_processed_barcodes([]);
}

function get_current_action() {
  const href = window.location.href;
  if (href.indexOf("circulation.pl") > -1) {
    if ($("h1:contains(Batch check out)").length) {
      return "batch_checkout";
    } else {
      return "checkout";
    }
  } else if (href.indexOf("returns.pl") > -1) {
    return "checkin";
  } else if (href.indexOf("circ/renew.pl") > -1) {
    return "renew";
  } else if (href.indexOf("virtualshelves/shelves.pl") > -1) {
    return "list_add_items";
  } else if (href.indexOf("batchMod.pl") > -1) {
    return "batch_item_modification";
  } else if ($("#barcodelist").length && href.indexOf("inventory.pl") > -1) {
    return "inventory";
  } else if (href.indexOf("spinelabel-home.pl") > -1) {
    return "quick-spine-label";
  } else if (href.indexOf("branchtransfers.pl") > -1) {
    return "transfer";
  }
}

// The previous action and barcode lists live in sessionStorage so each tab has its own.
// In localStorage they were shared with every Koha tab and slip popup, and any of those
// resetting its state wiped this tab's processed list, so items still on the pad were processed again.
function set_previous_action(action) {
  sessionStorage.setItem("koha_plugin_rfid_previous_action", action);
}

function get_previous_action() {
  return sessionStorage.getItem("koha_plugin_rfid_previous_action");
}

function set_unprocessed_barcodes(barcodes) {
  return sessionStorage.setItem(
    "koha_plugin_rfid_unprocessed_barcodes",
    JSON.stringify(barcodes)
  );
}

function get_unprocessed_barcodes() {
  console.log("get_unprocessed_barcodes");
  const barcodes_json = sessionStorage.getItem(
    "koha_plugin_rfid_unprocessed_barcodes"
  );
  console.log("UNPROCESSED BARCODES JSON: ", barcodes_json);
  let barcodes = barcodes_json ? JSON.parse(barcodes_json) : [];
  return barcodes;
}

function get_processed_barcodes() {
  console.log("get_processed_barcodes");
  const barcodes_json = sessionStorage.getItem(
    "koha_plugin_rfid_processed_barcodes"
  );
  console.log("PROCESSED BARCODES JSON: ", barcodes_json);
  let barcodes = barcodes_json ? JSON.parse(barcodes_json) : [];
  return barcodes;
}

function set_processed_barcodes(barcodes) {
  return sessionStorage.setItem(
    "koha_plugin_rfid_processed_barcodes",
    JSON.stringify(barcodes)
  );
}

function add_processed_barcode(item) {
  let items = get_processed_barcodes();

  if (includesItem(items, item)) {
    return false;
  } else {
    items.push(item);
    set_processed_barcodes(items);
    return true;
  }
}
function includesItem(itemsArray, itemObj) {
  return itemsArray.some(itemVal => itemObj.barcode === itemVal.barcode);
}

function display_rfid_failure() {
  console.log("NO RFID READER FOUND");
}

// This function is for pages where bacodes cannot be run in batch *or* scanned repeatedly.
// A good example of this is the barcode image generator
function handle_one_and_done(
  action,
  security_setting,
  barcode_input,
  form_submit,
  auto_submit_test_cb
) {
  console.log("handle_one_and_done");

  console.log(barcode_input);
  if (!barcode_input) {
    barcode_input = $("#barcode");
  }

  if (barcode_input.length) {
    poll_rfid_for_barcodes_batch(function (data) {
      let items = data.items.map(function (item) {
        return item;
      });
      console.log("Items: ", items);

      if (items.length > 1) {
        alert(
          "More than one RFID tag is on the reader. Please remove all but one RFID tag and click 'OK'"
        );
        handle_one_and_done(
          action,
          security_setting,
          barcode_input,
          form_submit,
          auto_submit_test_cb
        );
      } else {
        barcode_input.val(items[0].barcode);

        const submit_form_automatically = auto_submit_test_cb
          ? auto_submit_test_cb(
            action,
            security_setting,
            barcode_input,
            form_submit
          )
          : true;

        if (security_setting == "enable" || security_setting == "disable") {
          const security_flag_value =
            security_setting == "enable" ? true : false;
          const r = alter_security_bits(items, security_flag_value).then(
            function () {
              if (submit_form_automatically) {
                form_submit.click();
              }
            }
          );
        } else {
          // No change in RFID security bits
          if (submit_form_automatically) {
            form_submit.click();
          }
        }
      }
    });
  }
}

function combine_barcodes(
  rfid_pad_items,
  unprocessed_items,
  processed_items
) {
  console.log("combine_barcodes");
  // Add the barcodes on the rfid pad to the currently unprocessed barcodes,
  // skipping any we already have queued or have already processed.
  let combined_items = [...unprocessed_items];

  rfid_pad_items.forEach(item => {
    if (
      !includesItem(combined_items, item) &&
      !includesItem(processed_items, item)
    ) {
      combined_items.push(item);
    }
  });
  console.log("COMBINED BARCODES: ", combined_items);
  return combined_items;
}

function handle_batch(
  action,
  security_setting,
  barcodes_textarea,
  form_submit,
  auto_submit_test_cb
) {
  console.log("handle_batch");

  if (!barcodes_textarea) {
    barcodes_textarea = $("#barcodelist");
  }

  if (barcodes_textarea.length) {
    poll_rfid_for_barcodes_batch(function (data) {
      let items = data.items.map(function (item) {
        return item;
      });

      if (!form_submit) {
        form_submit = barcodes_textarea.closest("form").find(":submit");
      }

      // The function add_processed_barcode will return false if the barcode has already been added to the processed list
      let unseen_barcodes = [];
      for (const item of items) {
        if (add_processed_barcode(item)) {
          unseen_barcodes.push(item);
        }
      }

      // Everything on the pad has already been processed. Don't append blank
      // lines or resubmit the form. For auto-submitting actions like batch
      // checkout, resubmitting reloads the page and the same already-seen items
      // get picked up again, which makes the screen "jump" in an endless loop.
      // Instead just keep polling so a fresh stack of items can be picked up
      // when the librarian places one on the pad.
      if (!unseen_barcodes.length) {
        handle_batch(
          action,
          security_setting,
          barcodes_textarea,
          form_submit,
          auto_submit_test_cb
        );
        return;
      }

      barcodes_textarea.val(
        barcodes_textarea.val() +
          unseen_barcodes.map(item => item.barcode).join("\r\n") +
          "\r\n"
      );

      const submit_form_automatically = auto_submit_test_cb
        ? auto_submit_test_cb(
          action,
          security_setting,
          barcodes_textarea,
          form_submit
        )
        : true;

      if (security_setting == "enable" || security_setting == "disable") {
        const security_flag_value = security_setting == "enable" ? true : false;
        const r = alter_security_bits(items, security_flag_value).then(
          function () {
            if (submit_form_automatically) {
              form_submit.click();
            } else {
              // Start looking for more barcodes, allows multiple stacks of items to be dropped on rfid pad in turn
              handle_batch(
                action,
                security_setting,
                barcodes_textarea,
                form_submit,
                auto_submit_test_cb
              );
            }
          }
        );
      } else {
        // No change in RFID security bits
        if (submit_form_automatically) {
          form_submit.click();
        } else {
          // Start looking for more barcodes, allows multiple stacks of items to be dropped on rfid pad in turn
          handle_batch(
            action,
            security_setting,
            barcodes_textarea,
            form_submit,
            auto_submit_test_cb
          );
        }
      }
    });
  }
}

let alter_security_bits = async (items, bit_value) => {
  console.log("alter_security_bits", items, bit_value);
  items.forEach(each => {
    rfidVendor.setSecurityBit(each, bit_value).done(function (data) {
      console.log("setsecurity RETURNED", data);
      return data;
    }).fail(function (data) {
      console.log("Failed to set security bits for", each, data);
      return false;
    });
  });
};

function poll_rfid_for_barcodes_batch(cb, no_wait = false) {
    console.log("poll_rfid_for_barcodes_batch", cb);

    // Only one poller per page, a forgotten one keeps acting on the pad after the tab is hidden
    if (intervalID) {
        clearInterval(intervalID);
    }

    let items_count = 0;
    let polling = false;

    const pollIntervalID = setInterval(function () {
        // A hidden tab must not act on the pad, the librarian is using it from another tab or window
        if (polling || document.hidden) return;

        polling = true;

        Promise.resolve()
            .then(function () {
                return rfidVendor.getItems();
            })
            .then(function (data) {
                // This poller was stopped or replaced while the request was in flight
                if (intervalID !== pollIntervalID) return;

                if (!data || !data.items || !data.items.length) {
                    items_count = 0;
                    return;
                }

                if (no_wait || items_count > 0) {
                    clearInterval(pollIntervalID);

                    if (intervalID === pollIntervalID) {
                        intervalID = null;
                    }

                    console.log("RFID ITEMS READY, INITIATING CALLBACK");
                    cb(data);
                } else {
                    items_count = data.items.length;
                }
            })
            .catch(function (error) {
                console.error("RFID polling failed:", error);
            })
            .finally(function () {
                polling = false;
            });
    }, 250);

    intervalID = pollIntervalID;
    return pollIntervalID;
}

// Create and initialize the floating box UI
function initFloatingResetButton() {
  if ($('#rfid-reset-box').length) return $('#rfid-reset-box');

  // Create the floating reset button
  const $reset_box = $(`
        <div class="noprint" id="rfid-reset-box" style="
            position: fixed;
            bottom: 20px;  
            right: 20px;  
            background: white;
            border: 1px solid #ddd;
            border-radius: 5px;
            box-shadow: 0 2px 10px rgba(0,0,0,0.2);
            z-index: 9998;
            overflow: hidden;
            display: flex;
            flex-direction: column;
        ">
            <div style="
                background: #f8f9fa;
                padding: 8px 15px;
                border-bottom: 1px solid #ddd;
                display: flex;
                justify-content: space-between;
                align-items: center;
                cursor: move;
            ">
                <strong>RFID Controls</strong>
                <div>
                    <button class="rfid-reset-toggle" style="
                        background: none;
                        border: none;
                        cursor: pointer;
                        font-size: 16px;
                        padding: 0 5px;
                    ">−</button>
                    <button class="rfid-reset-close" style="
                        background: none;
                        border: none;
                        color: #dc3545;
                        cursor: pointer;
                        font-size: 16px;
                        padding: 0 5px;
                    ">×</button>
                </div>
            </div>
            <div id="rfid-reset-content" style="padding: 15px; transition: all 0.3s ease;">
                <button id="rfid-reset-button" class="btn btn-danger w-100">
                    <i class="fa fa-refresh" aria-hidden="true"></i> Reset RFID
                </button>
            </div>
            <div style="padding: 8px 15px; border-top: 1px solid #ddd;">
                <div class="form-check form-switch" style="min-height: auto; padding-left: 2.5em;">
                    <input class="form-check-input" type="checkbox" role="switch" id="rfid-enabled-toggle" style="cursor: pointer; width: 2.5em; height: 1.25em;" ${isRfidEnabled() ? 'checked' : ''}>
                    <label class="form-check-label" for="rfid-enabled-toggle" style="cursor: pointer;">Enable RFID Plugin</label>
                </div>
            </div>
        </div>
    `).appendTo('body');

  // Make draggable
  let isDragging = false;
  let offsetX, offsetY;

  $reset_box.find('> div').first().on('mousedown', function (e) {
    if (e.target.tagName === 'BUTTON') return;

    isDragging = true;
    offsetX = e.clientX - $reset_box[0].getBoundingClientRect().left;
    offsetY = e.clientY - $reset_box[0].getBoundingClientRect().top;
    $reset_box.css('cursor', 'grabbing');
    e.preventDefault();
  });

  $(document).on('mousemove', function (e) {
    if (!isDragging) return;

    $reset_box.css({
      left: e.clientX - offsetX + 'px',
      top: e.clientY - offsetY + 'px',
      bottom: 'auto',
      right: 'auto'
    });
  });

  $(document).on('mouseup', function () {
    isDragging = false;
    $reset_box.css('cursor', 'grab');
  });

  // Toggle visibility
  $reset_box.on('click', '.rfid-reset-toggle', function (e) {
    e.stopPropagation();
    const $content = $('#rfid-reset-content');
    const $toggle = $(this);

    if ($content.is(':visible')) {
      $content.slideUp(200);
      $toggle.text('+');
      // Store preference
      localStorage.setItem('koha_plugin_rfid_show_reset_box', 'false');
    } else {
      $content.slideDown(200);
      $toggle.text('−');
      // Store preference
      localStorage.setItem('koha_plugin_rfid_show_reset_box', 'true');
    }
  });

  // Close button
  $reset_box.on('click', '.rfid-reset-close', function (e) {
    e.stopPropagation();
    $reset_box.remove();
    localStorage.setItem('koha_plugin_rfid_show_reset_box', 'false');
  });

  // RFID enable/disable toggle
  $reset_box.on('change', '#rfid-enabled-toggle', function () {
    const enabled = $(this).is(':checked');
    setRfidEnabled(enabled);
    if (enabled) {
      startRfidFunctionality();
    } else {
      // Stop scanning
      if (intervalID) {
        clearInterval(intervalID);
        intervalID = null;
      }
      // Minimize controls content
      $('#rfid-reset-content').slideUp(200);
      $('.rfid-reset-toggle').text('+');
      // Hide barcodes box
      $('#rfid-barcode-box').hide();
    }
  });

  // Add click handler for the reset button
  $reset_box.on('click', '#rfid-reset-button', function (e) {
    e.stopPropagation();
    handle_action_change("");
    initiate_rfid_scanning();
  });

  // Minimize content if RFID is disabled or box was previously minimized
  if (!isRfidEnabled() || localStorage.getItem('koha_plugin_rfid_show_reset_box') === 'false') {
    $reset_box.find('#rfid-reset-content').hide();
    $reset_box.find('.rfid-reset-toggle').text('+');
  }

  return $reset_box;
}

// Create the warning shown while RFID is also active in another visible window
function initMultipleWindowsWarning() {
  if ($('#rfid-multiple-windows-warning').length) return $('#rfid-multiple-windows-warning');

  // Not a div.alert, halted dialogs get the "Continue processing" button appended to every div.alert
  return $(`
        <div class="noprint" id="rfid-multiple-windows-warning" role="alert" style="
            position: fixed;
            top: 10px;
            left: 50%;
            transform: translateX(-50%);
            max-width: 600px;
            background: #fff3cd;
            border: 1px solid #ffda6a;
            border-radius: 5px;
            box-shadow: 0 2px 10px rgba(0,0,0,0.2);
            color: #664d03;
            padding: 10px 15px;
            z-index: 10000;
            display: none;
        ">
            <i class="fa fa-exclamation-triangle" aria-hidden="true"></i>
            <strong>RFID is also active in another Koha window.</strong>
            Both windows will process items placed on the RFID pad. Close or minimize the other window.
        </div>
    `).appendTo('body');
}

function initFloatingBarcodeBox() {
  if ($('#rfid-barcode-box').length) return;

  // Create the floating container
  const $barcode_box = $(`
        <div id="rfid-barcode-box" style="
            position: fixed;
            bottom: 20px;
            left: 20px;
            width: 350px;
            max-height: 500px;
            background: white;
            border: 1px solid #ddd;
            border-radius: 5px;
            box-shadow: 0 2px 10px rgba(0,0,0,0.2);
            z-index: 9999;
            display: flex;
            flex-direction: column;
            overflow: hidden;
        ">
            <div style="
                background: #f8f9fa;
                padding: 8px 15px;
                border-bottom: 1px solid #ddd;
                display: flex;
                justify-content: space-between;
                align-items: center;
                cursor: move;
            ">
                <strong>RFID Barcodes</strong>
                <div>
                    <button id="rfid-box-toggle" style="
                        background: none;
                        border: none;
                        cursor: pointer;
                        font-size: 16px;
                        padding: 0 5px;
                    ">−</button>
                    <button id="rfid-box-close" style="
                        background: none;
                        border: none;
                        color: #dc3545;
                        cursor: pointer;
                        font-size: 16px;
                        padding: 0 5px;
                    ">×</button>
                </div>
            </div>
            
            <!-- Tabs -->
            <div class="nav nav-tabs" id="barcodeTabs" role="tablist" style="padding: 5px 10px 0; border-bottom: none;">
                <button class="nav-link active" id="unprocessed-tab" data-bs-toggle="tab" data-bs-target="#unprocessed-content" type="button" role="tab" style="
                    padding: 5px 10px;
                    border: 1px solid #dee2e6;
                    border-bottom: none;
                    border-radius: 4px 4px 0 0;
                    background: #fff;
                    color: #495057;
                    margin-right: 5px;
                ">
                    Unprocessed <span id="unprocessed-count" class="badge bg-primary rounded-pill">0</span>
                </button>
                <button class="nav-link" id="processed-tab" data-bs-toggle="tab" data-bs-target="#processed-content" type="button" role="tab" style="
                    padding: 5px 10px;
                    border: 1px solid #dee2e6;
                    border-bottom: none;
                    border-radius: 4px 4px 0 0;
                    background: #f8f9fa;
                    color: #495057;
                ">
                    Processed <span id="processed-count" class="badge bg-secondary rounded-pill">0</span>
                </button>
            </div>
            
            <!-- Tab content -->
            <div class="tab-content" style="flex-grow: 1; overflow: hidden; display: flex; flex-direction: column;">
                <!-- Unprocessed barcodes tab -->
                <div class="tab-pane fade show active" id="unprocessed-content" role="tabpanel" style="flex-grow: 1; overflow-y: auto;">
                    <div id="rfid-barcode-list" style="padding: 10px;">
                        <div class="text-muted text-center py-2">No unprocessed barcodes</div>
                    </div>
                </div>
                
                <!-- Processed barcodes tab -->
                <div class="tab-pane fade" id="processed-content" role="tabpanel" style="flex-grow: 1; overflow-y: auto;">
                    <div id="rfid-processed-barcode-list" style="padding: 10px;">
                        <div class="text-muted text-center py-2">No processed barcodes</div>
                    </div>
                </div>
            </div>
        </div>
    `);

  // Add to body
  $('body').append($barcode_box);

  // Make draggable
  let isDragging = false;
  let offsetX, offsetY;

  $barcode_box.find('div').first().on('mousedown', function (e) {
    if (e.target.tagName === 'BUTTON') return;

    isDragging = true;
    offsetX = e.clientX - $barcode_box[0].getBoundingClientRect().left;
    offsetY = e.clientY - $barcode_box[0].getBoundingClientRect().top;
    $barcode_box.css('cursor', 'grabbing');
    e.preventDefault();
  });

  $(document).on('mousemove', function (e) {
    if (!isDragging) return;

    $barcode_box.css({
      left: e.clientX - offsetX + 'px',
      top: e.clientY - offsetY + 'px',
      bottom: 'auto',
      right: 'auto'
    });
  });

  $(document).on('mouseup', function () {
    isDragging = false;
    $barcode_box.css('cursor', 'grab');
  });

  // Toggle visibility
  $('#rfid-box-toggle').on('click', function () {
    const $list = $('#rfid-barcode-list');
    console.log("TEST TEST TEEST TEST")
    if ($list.is(':visible')) {
      console.log("HIDING");
      $list.hide();
      $(this).text('+');
      // Store preference to not show again
      localStorage.setItem('koha_plugin_rfid_show_barcode_box', 'false');
    } else {
      console.log("SHOWING");
      $list.show();
      $(this).text('−');
    }
  });

  // Close button
  $('#rfid-box-close').on('click', function () {
    //FIXME: Add a way to remove the floating box and bring it back later
    //$barcode_box.remove();
  });

  // Initial updates
  updateBarcodeList();
  updateProcessedBarcodeList();
}

// Update the unprocessed barcode list in the floating box
function updateBarcodeList() {
  const barcodes = get_unprocessed_barcodes();
  const $list = $('#rfid-barcode-list');

  // Update count badge
  $('#unprocessed-count').text(barcodes.length);

  if (!barcodes || barcodes.length === 0) {
    $list.html('<div class="text-muted text-center py-2">No unprocessed barcodes</div>');
    return;
  }

  const $group = $('<div class="list-group" style="max-height: 350px; overflow-y: auto;"></div>');
  barcodes.forEach(item => {
    const $row = $(`
                <div class="list-group-item d-flex justify-content-between align-items-center">
                    <span class="font-monospace"></span>
                    <div>
                        <button class="btn btn-sm btn-outline-success process-barcode" title="Mark as processed">✓</button>
                        <button class="btn btn-sm btn-outline-danger remove-barcode" title="Remove">×</button>
                    </div>
                </div>
            `);
    $row.find('span').text(item.barcode);
    $row.find('button').attr('data-barcode', item.barcode);
    $group.append($row);
  });

  $list.empty().append($group);

  // Add click handler for remove buttons
  $('.remove-barcode').on('click', function (e) {
    e.stopPropagation();
    const barcodeToRemove = $(this).data('barcode');
    const currentBarcodes = get_unprocessed_barcodes();
    const updatedBarcodes = currentBarcodes.filter(
      b => String(b.barcode) !== String(barcodeToRemove)
    );
    set_unprocessed_barcodes(updatedBarcodes);
    updateBarcodeList();
  });

  // Add click handler for process buttons
  $('.process-barcode').on('click', function (e) {
    e.stopPropagation();
    const barcodeToProcess = $(this).data('barcode');
    const currentUnprocessed = get_unprocessed_barcodes();
    const itemToProcess = currentUnprocessed.find(
      b => String(b.barcode) === String(barcodeToProcess)
    );
    const updatedUnprocessed = currentUnprocessed.filter(
      b => String(b.barcode) !== String(barcodeToProcess)
    );
    set_unprocessed_barcodes(updatedUnprocessed);
    if (itemToProcess) {
      add_processed_barcode(itemToProcess);
    }
    updateBarcodeList();
    updateProcessedBarcodeList();
  });
}

// Update the processed barcode list in the floating box
function updateProcessedBarcodeList() {
  const barcodes = get_processed_barcodes();
  const $list = $('#rfid-processed-barcode-list');

  // Update count badge
  $('#processed-count').text(barcodes.length);

  if (!barcodes || barcodes.length === 0) {
    $list.html('<div class="text-muted text-center py-2">No processed barcodes</div>');
    return;
  }

  // Show most recently processed items first
  const reversedBarcodes = [...barcodes].reverse();

  const $group = $('<div class="list-group" style="max-height: 350px; overflow-y: auto;"></div>');
  reversedBarcodes.forEach(item => {
    const $row = $(`
                <div class="list-group-item d-flex justify-content-between align-items-center">
                    <span class="font-monospace"></span>
                    <span class="badge bg-success">Processed</span>
                </div>
            `);
    $row.find('span.font-monospace').text(item.barcode);
    $group.append($row);
  });

  $list.empty().append($group);
}

// Escape a value for use in an XML request body
function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function doAsyncPostAsPromise(baseUrl, method, args) {
  return new Promise((resolve, reject) => {
    var req = new XMLHttpRequest;
    req.open("POST", baseUrl + method, true);
    req.setRequestHeader("Content-Type", "application/json; charset=utf-8");
    req.onreadystatechange = function () {
      if (this.readyState == XMLHttpRequest.DONE) {
        if (this.status == 200) {
          resolve();
        } else {
          reject(errorDetail(this));
        }
      }
    };
    req.send(args);
  });
}

function errorDetail(req) {
    if (0 == req.status) {
        return "(send failed)";
    }
    try {
        var detail = JSON.parse(req.responseText);
        return req.status + ", " + detail.ErrorMessage;
    } catch (err) { // probably not response from tag service
        return req.status + ", " + req.statusText;
    }
}

function doAsyncGetAsPromise(baseUrl, method) {
  return new Promise((resolve, reject) => {
    var req = new XMLHttpRequest;
    req.open("GET", baseUrl + method, true);
    req.setRequestHeader("Content-Type", "application/json; charset=utf-8");
    req.onreadystatechange = function () {
      if (this.readyState == XMLHttpRequest.DONE) {
        if (this.status == 200) {
          var rslt = JSON.parse(this.responseText);
          resolve(rslt[method + "Result"]);
        } else {
          reject(errorDetail(this));
        }
      }
    };
    req.send(null);
  });
}
