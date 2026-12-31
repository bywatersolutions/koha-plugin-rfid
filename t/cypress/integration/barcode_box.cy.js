// The RFID barcode box lists the barcodes read from the pad. A tag can hold any
// text, so the lists must show it as text whatever it contains.

describe("RFID barcode box", () => {
  beforeEach(() => {
    cy.loginToKoha();
    cy.resetPad();
  });

  it("shows a barcode holding markup as text", () => {
    const barcode = "<img src=x onerror=window.rfid_markup_ran=1>";
    const items = [{ barcode: barcode, security: true }];

    cy.visitCheckin();
    cy.get("#rfid-barcode-box", { timeout: 20000 }).should("exist");

    // Put the barcode in both lists as a read does. The lists are checked in
    // the same tick, before the poll loop takes the unprocessed one to check in.
    cy.window().then(win => {
      win.set_processed_barcodes(items);
      win.set_unprocessed_barcodes(items);

      const $ = win.$;
      ["#rfid-processed-barcode-list", "#rfid-barcode-list"].forEach(list => {
        expect($(`${list} span.font-monospace`).text(), list).to.equal(barcode);
        expect($(`${list} img`).length, `${list} images`).to.equal(0);
      });
      expect(
        $("#rfid-barcode-list .remove-barcode").attr("data-barcode")
      ).to.equal(barcode);

      // The remove button still finds its barcode
      $("#rfid-barcode-list .remove-barcode").trigger("click");
      expect($("#rfid-barcode-list .remove-barcode").length).to.equal(0);
    });

    // An image in the list would have failed to load and run its handler by now
    cy.wait(1000);
    cy.window().its("rfid_markup_ran").should("be.undefined");
  });
});
