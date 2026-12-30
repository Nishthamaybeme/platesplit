import { describe, expect, it } from 'vitest';
import { parseStructuredBillJson } from '../../services/geminiBillScanner';
import { classifyDishDiet, diagnoseBillGap, parseReceiptText } from '../receiptParser';

describe('classifyDishDiet', () => {
  it('classifies non-veg dishes correctly even when mixed with rice/noodles/breads', () => {
    expect(classifyDishDiet('Chicken Biryani Handi')).toBe('non-veg');
    expect(classifyDishDiet('Egg Fried Rice')).toBe('non-veg');
    expect(classifyDishDiet('Butter Chicken')).toBe('non-veg');
    expect(classifyDishDiet('Prawn Ghee Roast')).toBe('non-veg');
    expect(classifyDishDiet('Mutton Rogan Josh')).toBe('non-veg');
  });

  it('respects veg variants of traditionally non-veg dish names', () => {
    expect(classifyDishDiet('Veg Shawarma Roll')).toBe('veg');
    expect(classifyDishDiet('Soya Keema Masala')).toBe('veg');
    expect(classifyDishDiet('Paneer Tikka')).toBe('veg');
    expect(classifyDishDiet('Panner Butter Masala')).toBe('veg'); // common OCR typo
  });

  it('defaults breads, drinks, and unknown dishes to shared "all"', () => {
    expect(classifyDishDiet('Garlic Naan')).toBe('all');
    expect(classifyDishDiet('Filter Coffee')).toBe('all');
    expect(classifyDishDiet('Bisleri Water 1L')).toBe('all');
    expect(classifyDishDiet('Chef Special Starter')).toBe('all');
  });
});

describe('parseReceiptText', () => {
  it('parses a typical Swiggy/Zomato order summary with CGST+SGST, fees, and coupons', () => {
    const raw = `
      Order #92847182
      GSTIN: 29ABCDE1234F1Z5
      Thank you for ordering!
      2 x Paneer Butter Masala ₹560.00
      1 x Butter Chicken ₹390.00
      Garlic Naan x4 ₹260.00
      Veg Combo Offer -₹100.00
      Item Total ₹1,210.00
      Delivery Fee ₹49.00
      Platform fee ₹10.00
      Packaging Charge ₹35.00
      CGST @ 2.5% ₹27.75
      SGST @ 2.5% ₹27.75
      Coupon HDFC10 -₹150.00
      Grand Total ₹1,209.50
    `;

    const result = parseReceiptText(raw);
    expect(result.items).toHaveLength(3);
    expect(result.items[0]).toMatchObject({
      name: 'Paneer Butter Masala',
      qty: 2,
      unitPricePaise: 28000,
      allocation: 'veg',
    });
    expect(result.items[1]).toMatchObject({
      name: 'Butter Chicken',
      qty: 1,
      unitPricePaise: 39000,
      allocation: 'non-veg',
    });
    expect(result.items[2]).toMatchObject({
      name: 'Garlic Naan',
      qty: 4,
      unitPricePaise: 6500,
      allocation: 'all',
    });

    expect(result.itemsSumPaise).toBe(121000);
    expect(result.detectedSubtotalPaise).toBe(121000);
    expect(result.taxPaise).toBe(5550); // CGST + SGST summed once
    expect(result.deliveryFeePaise).toBe(4900);
    expect(result.serviceFeePaise).toBe(1000);
    expect(result.packagingFeePaise).toBe(3500);
    expect(result.detectedGrandTotalPaise).toBe(120950);

    expect(result.discounts).toHaveLength(2);
    expect(result.discounts[0]).toMatchObject({
      label: 'Veg Combo Offer',
      amountPaise: 10000,
      scope: 'veg',
    });
    expect(result.discounts[1]).toMatchObject({
      label: 'Coupon HDFC10',
      amountPaise: 15000,
      scope: 'all',
    });
  });

  it('parses 4-column restaurant POS receipts without double-counting total tax', () => {
    const raw = `
      Table No: 7
      Date: 20/12/2026
      Item Qty Rate Amt
      Dal Makhani 1 320.00 320.00
      Chicken Tikka 2 350.00 700.00
      Masala Chai 3 60.00 180.00
      Sub Total 1200.00
      CGST 2.5% 30.00
      SGST 2.5% 30.00
      Total Tax 60.00
      Service Charge 50.00
      Round Off -0.00
      To Pay 1310.00
    `;

    const result = parseReceiptText(raw);
    expect(result.items).toHaveLength(3);
    expect(result.items[1]).toMatchObject({
      name: 'Chicken Tikka',
      qty: 2,
      unitPricePaise: 35000,
      allocation: 'non-veg',
    });
    expect(result.taxPaise).toBe(6000); // prefers Total Tax, never 120.00
    expect(result.serviceFeePaise).toBe(5000);
    expect(result.detectedSubtotalPaise).toBe(120000);
    expect(result.detectedGrandTotalPaise).toBe(131000);
  });

  it('handles 2-line OCR output where dish name and price appear on consecutive lines', () => {
    const raw = `
      2 x Ghee Podi Dosa
      ₹360.00
      Fresh Watermelon Juice
      ₹110.00
      Total Payable ₹470.00
    `;

    const result = parseReceiptText(raw);
    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({
      name: 'Ghee Podi Dosa',
      qty: 2,
      unitPricePaise: 18000,
      allocation: 'veg',
    });
    expect(result.items[1]).toMatchObject({
      name: 'Fresh Watermelon Juice',
      qty: 1,
      unitPricePaise: 11000,
      allocation: 'all',
    });
    expect(result.detectedGrandTotalPaise).toBe(47000);
  });

  it('parses the exact Telugu Aromas thermal POS receipt cleanly (no header/total leakage, merged wrapped names, exact GST & round off)', () => {
    const raw = `
      Telugu Aroma's ( Bengluru)
      No. 44, 1st floor Upkar Layout,
      Prasanth Extension, Whitefield,
      Bengaluru-560066.
      GST NO:-29abcde1234f1zm
      Name:
      Date: 19/10/26 Dine In: 2
      22:32
      Cashier: biller Bill No.: 86387
      Token No.: 68
      No.Item Qty. Price Amount
      1 Mokkajonna 1 219.00 219.00
      Garelu (8 Pcs)
      2 Kothimeera 1 279.00 279.00
      Paneer Biryani
      3 Mix Non Veg 1 389.00 389.00
      Biryani
      4 Velluli Karam 1 389.00 389.00
      Royyala Pulav
      5 Konaseema 1 289.00 289.00
      Kodi Pulav
      6 Mineral Water 2 30.00 60.00
      7 Apricot 1 199.00 199.00
      Total Qty: 8 Sub
      Total 1824.00
      CGST 2.5% 44.10
      SGST 2.5% 44.10
      Round off -0.20
      Grand Total ₹ 1912.00
      Thank you | Visit again..!
    `;

    const result = parseReceiptText(raw);

    // Must contain ONLY the 7 real food items — zero address/token/dine-in/subtotal/tax rows
    expect(result.items).toHaveLength(7);
    expect(result.items.map((i) => i.name)).toEqual([
      'Mokkajonna Garelu (8 Pcs)',
      'Kothimeera Paneer Biryani',
      'Mix Non Veg Biryani',
      'Velluli Karam Royyala Pulav',
      'Konaseema Kodi Pulav',
      'Mineral Water',
      'Apricot',
    ]);

    expect(result.items[0]).toMatchObject({ qty: 1, unitPricePaise: 21900, allocation: 'veg' });
    expect(result.items[1]).toMatchObject({ qty: 1, unitPricePaise: 27900, allocation: 'veg' });
    expect(result.items[2]).toMatchObject({ qty: 1, unitPricePaise: 38900, allocation: 'non-veg' });
    expect(result.items[3]).toMatchObject({ qty: 1, unitPricePaise: 38900, allocation: 'non-veg' }); // Royyala = Prawns
    expect(result.items[4]).toMatchObject({ qty: 1, unitPricePaise: 28900, allocation: 'non-veg' }); // Kodi = Chicken
    expect(result.items[5]).toMatchObject({ qty: 2, unitPricePaise: 3000, allocation: 'all' });
    expect(result.items[6]).toMatchObject({ qty: 1, unitPricePaise: 19900, allocation: 'all' });

    expect(result.itemsSumPaise).toBe(182400);
    expect(result.detectedSubtotalPaise).toBe(182400);
    expect(result.detectedQtyTotal).toBe(8);
    expect(result.taxPaise).toBe(8820); // 44.10 + 44.10
    expect(result.roundOffPaise).toBe(-20);
    expect(result.detectedGrandTotalPaise).toBe(191200);
    expect(result.discounts).toHaveLength(0); // Round off must NOT be turned into a fake discount!
  });

  it('tolerates messy OCR typos like Total Qty: 8 Sub Total 1824.00, COST/SCST, and no space in No.Item', () => {
    const raw = `
      Telugu Aroma's ( Bengluru)
      No. 44, 1st floor Upkar Layout
      GST NO:-29abcde1234f1zm
      Date: 19/10/26 Dine In: 2
      Token No.: 68
      No.Item Qty Price Amount
      1 Mokkajonna 1 219.00 219.00
      Garelu (8 Pcs)
      2 Mineral Water 2 30.00 60.00
      Total Qty: 3 Sub Total 279.00
      CCST 2.5% 5.48
      SCST 2.5% 5.48
      Round off 0.04
      Grand Tota1 ₹ 290.00
      Thank you | Visit again..!
    `;

    const result = parseReceiptText(raw);
    expect(result.items).toHaveLength(2);
    expect(result.itemsSumPaise).toBe(27900);
    expect(result.detectedSubtotalPaise).toBe(27900);
    expect(result.taxPaise).toBe(1096);
    expect(result.roundOffPaise).toBe(4);
    expect(result.detectedGrandTotalPaise).toBe(29000);
    expect(result.discounts).toHaveLength(0);
  });

  it('recovers all 7 items, exact subtotal, and symmetric CGST+SGST from real noisy hand-held Tesseract OCR output', () => {
    const realOcr = `
      Telugu Aromas ( genglurt)       ~     J
      No. 44, 1st floor Upkar Layou'                  .
      rasanth Extension, whitefield,            -    LJ
      Bengalury-560066.
      GsT NO:-29plkpt6351f1zm                         i
      Date: 19/10/56  Dine In: 2       «
      22:33
      Cashier: biller    Bill No.: 86387
      Token No,; gg
      No. Item        Qty. Price Amount
      4     -          -_—  1
      ~~       1 Mokkajonna   1 219.00 219.00
      i                  Garelu (8 Pcs)                       |
      A      Te             2 Kothimeera    1 279.00 279.00
      <7             Paneer Biryani
      T%              3 Mix Non Veg 1 389.00 389.00
      he                Biryani
      =   we?          4 Velluli Karam 1 389.90 389.00
      ST                 Royyala Pulav
      \\      5 Konaseema   1 289.00 289.00
      SEAN           Kodi Pulav
      =             6 Mineral Water 2 20.00  60.00               <
      EN             7 apricot       1199.00 199 qq         )
      .                                   Sub
      IAN                  Total Qty: 8 Total 1824.00         Sf    ”
      CGST 2.5% 44 1g            —
      ;                      SGST 2.5% 44.1
      p                        and Total 21913 gq
      Thank yo u | Visit again.             Yl
    `;

    const result = parseReceiptText(realOcr);
    expect(result.items).toHaveLength(7);
    expect(result.items.map((i) => i.name)).toEqual([
      'Mokkajonna Garelu (8 Pcs)',
      'Kothimeera Paneer Biryani',
      'Mix Non Veg Biryani',
      'Velluli Karam Royyala Pulav',
      'Konaseema Kodi Pulav',
      'Mineral Water',
      'apricot',
    ]);
    expect(result.items.map((i) => i.qty)).toEqual([1, 1, 1, 1, 1, 2, 1]);
    expect(result.items.map((i) => i.unitPricePaise)).toEqual([
      21900, 27900, 38900, 38900, 28900, 3000, 19900,
    ]);
    expect(result.items.map((i) => i.allocation)).toEqual([
      'veg', 'veg', 'non-veg', 'non-veg', 'non-veg', 'all', 'all',
    ]);
    expect(result.itemsSumPaise).toBe(182400);
    expect(result.detectedSubtotalPaise).toBe(182400);
    expect(result.detectedQtyTotal).toBe(8);
    expect(result.taxPaise).toBe(8820);
    // "and Total 21913 gq" had ₹ misread as "2" — parser strips or rejects wild bogus ₹21,913 override!
    expect(result.detectedGrandTotalPaise === null || result.detectedGrandTotalPaise === 191300).toBe(true);
  });

  it('recovers missing item when OCR turns Qty 1 into I/dropped, adds 3+ noise tokens, or leaves wy id / TT % garbage', () => {
    const noisyVariant = `
      No. Item Qty. Price Amount
      1 Mokkajonna 1 219.00 219.00
      Garelu (8 Pcs)
      2 Kothimeera 1 279.00 279.00
      wy id Paneer Biryani
      3 MixNonveg 1 389.00 389.00
      Biryani
      = a we? 4 Velluli Karam I 389 00 389.00
      Royyala Pulav
      5 Konaseema 1 289.00 289.00
      Kodi Pulav
      6 Mineral Water 2 30.00 60.00
      7 apricot 1199.00 199.00
      TT %
      Total Qty: 8 Total 1824.00
      CGST 2.5% 44.10
      SGST 2.5% 44.10
    `;

    const result = parseReceiptText(noisyVariant);
    expect(result.items).toHaveLength(7);
    expect(result.items.map((i) => i.name)).toEqual([
      'Mokkajonna Garelu (8 Pcs)',
      'Kothimeera Paneer Biryani',
      'MixNonveg Biryani',
      'Velluli Karam Royyala Pulav',
      'Konaseema Kodi Pulav',
      'Mineral Water',
      'apricot',
    ]);
    expect(result.itemsSumPaise).toBe(182400);
    expect(result.itemsQtySum).toBe(8);
    expect(result.items[6].allocation).toBe('all');
    expect(result.items[3].allocation).toBe('non-veg');
    expect(result.missingSerials).toEqual([]);
  });

  it('cross-checks left-side serial numbers and auto-recovers a missing item #4 using gap text + subtotal/qty diff', () => {
    const missingFourthPrice = `
      No.Item Qty. Price Amount
      1 Mokkajonna 1 219.00 219.00
      Garelu (8 Pcs)
      2 Kothimeera 1 279.00 279.00
      Paneer Biryani
      3 Mix Non Veg 1 389.00 389.00
      Biryani
      4 Velluli Karam ###
      Royyala Pulav
      5 Konaseema 1 289.00 289.00
      Kodi Pulav
      6 Mineral Water 2 30.00 60.00
      7 Apricot 1 199.00 199.00
      Total Qty: 8 Total 1824.00
      CGST 2.5% 44.10
      SGST 2.5% 44.10
    `;

    const result = parseReceiptText(missingFourthPrice);
    expect(result.missingSerials).toEqual([]);
    expect(result.items).toHaveLength(7);
    expect(result.items[3]).toMatchObject({
      serial: 4,
      name: 'Velluli Karam Royyala Pulav',
      qty: 1,
      unitPricePaise: 38900,
      allocation: 'non-veg',
      needsReview: true,
    });
    expect(result.itemsSumPaise).toBe(182400);
    expect(result.itemsQtySum).toBe(8);
  });

  it('handles 2-line split POS item (dish name then qty/rate/amount) and comma decimals', () => {
    const raw = `
      No.Item Qty. Price Amount
      1 Mix Non Veg Biryani 1 389,00 389,00
      2 Velluli Karam Royyala Pulav
      1 389.00 389.00
      Total Qty: 2 Total 778.00
    `;

    const result = parseReceiptText(raw);
    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({ serial: 1, unitPricePaise: 38900, qty: 1 });
    expect(result.items[1]).toMatchObject({ serial: 2, unitPricePaise: 38900, qty: 1, allocation: 'non-veg' });
    expect(result.itemsSumPaise).toBe(77800);
  });

  it('always inserts a visible #4 placeholder slot between #3 and #5 even when subtotal is unreadable', () => {
    const noSubtotalGap = `
      No.Item Qty. Price Amount
      1 Mokkajonna 1 219.00 219.00
      2 Kothimeera 1 279.00 279.00
      Paneer Biryani
      3 MixNonveg Biryani 1 389.00 389.00
      ??? garbled 4 line
      5 Konaseema Kodi Pulav 1 289.00 289.00
      6 Mineral Water 2 30.00 60.00
    `;

    const result = parseReceiptText(noSubtotalGap);
    expect(result.items.map((i) => i.serial)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(result.items[3]).toMatchObject({
      serial: 4,
      unitPricePaise: 0,
      needsReview: true,
    });
    expect(result.items[3].gapHint).toContain('garbled 4 line');
    expect(result.missingSerials).toEqual([4]);
  });

  it('parses the DotPe Table 10 biryani receipt (wrapped dish names + qty/rate/amount next line + Bill Total rounded)', () => {
    const raw = `
      Invoice
      Dine In
      Table 10 (Pax - 5)
      CUSTOMER
      SAMPLE01
      Phone: 9000000000
      Invoice WHI/26-27/150304 5 items (5 Qty)
      Nov 23 2026 09:41 PMWFIELD, WFIELD STWD 03
      Name Qty Rate Amount
      Veg Biryani Regular (Serves 1) (Basmati Rice)
      1 229 229.00
      Andhra Paneer Biryani Regular (serves 1) (Basmat
      i Rice)
      1 279 279.00
      Chicken Masaledar Biryani (Basmati Rice)
      1 219 219.00
      Chicken Biryani Half (Serves 1) (Basmati Rice)
      1 239 239.00
      Boneless Chicken 65 (4 pcs)
      1 149 149.00
      Sub Total 1,115.00
      SGST 2.5% on 1,115.00 27.88
      CGST 2.5% on 1,115.00 27.88
      Bill Total 1,170.76
      Bill Total (rounded) 1,171.00
      Payment Summary
      Card 1,171.00
      Balance 0.00
    `;

    const result = parseReceiptText(raw);
    expect(result.items).toHaveLength(5);
    expect(result.items.map((i) => i.name)).toEqual([
      'Veg Biryani Regular (Serves 1) (Basmati Rice)',
      'Andhra Paneer Biryani Regular (serves 1) (Basmati Rice)',
      'Chicken Masaledar Biryani (Basmati Rice)',
      'Chicken Biryani Half (Serves 1) (Basmati Rice)',
      'Boneless Chicken 65 (4 pcs)',
    ]);
    expect(result.items.map((i) => i.unitPricePaise)).toEqual([22900, 27900, 21900, 23900, 14900]);
    expect(result.items.map((i) => i.allocation)).toEqual([
      'veg', 'veg', 'non-veg', 'non-veg', 'non-veg',
    ]);
    expect(result.itemsSumPaise).toBe(111500);
    expect(result.detectedSubtotalPaise).toBe(111500);
    expect(result.detectedItemCount).toBe(5);
    expect(result.detectedQtyTotal).toBe(5);
    expect(result.taxPaise).toBe(5576);
    expect(result.roundOffPaise).toBe(24);
    expect(result.detectedGrandTotalPaise).toBe(117100);
  });

  it('parses the Truffles Indira Nagar receipt (skips ₹0 BBQ Sauce, handles Eggless as veg, mixed 1-line & 2-line rows)', () => {
    const raw = `
      Truffles
      Indira Nagar
      Truffles Hospitality Pvt.ltd
      307, 100 Feet Road, Binnamangala, Stage 1,
      Indiranagar
      Bengaluru, Karnataka - 560008
      www.truffles.co.in
      29ABCDE1234F1Z5
      Phone No:080-00000000
      FSSAI:10000000000000
      Order
      Dine In
      Table 19 (Pax - 6)
      Order IND997859 8 items (8 Qty)
      Dec 05 2026 09:42 PM
      Order Taking 2, Order Taking 1
      Name Qty Rate Amount
      Classic Chicken Steak 1 342.86 342.86
      BBQ Sauce 1 0 0.00
      Minced Lamb Steak 1 457.14 457.14
      BBQ Sauce 1 0 0.00
      Fiery Potato 1 190.48 190.48
      Italian Pasta Alfredo Veg Penne
      1 271.43 271.43
      Choco Mocha Frappe (400ml)
      1 214.29 214.29
      Bulls Eye Eggless 1 157.14 157.14
      Voodoo Spiced Prawns 1 347.62 347.62
      Sausages 1 214.29 214.29
      Sub Total 2,195.25
      CGST 2.5% on 2,195.25 54.88
      SGST 2.5% on 2,195.25 54.88
      Bill Total 2,305.01
      Bill Total (rounded) 2,305.00
      Powered by www.dotpe.in
    `;

    const result = parseReceiptText(raw);
    expect(result.items).toHaveLength(8);
    expect(result.items.map((i) => i.name)).toEqual([
      'Classic Chicken Steak',
      'Minced Lamb Steak',
      'Fiery Potato',
      'Italian Pasta Alfredo Veg Penne',
      'Choco Mocha Frappe (400ml)',
      'Bulls Eye Eggless',
      'Voodoo Spiced Prawns',
      'Sausages',
    ]);
    expect(result.items.map((i) => i.allocation)).toEqual([
      'non-veg', 'non-veg', 'veg', 'veg', 'all', 'veg', 'non-veg', 'non-veg',
    ]);
    expect(result.itemsSumPaise).toBe(219525);
    expect(result.detectedSubtotalPaise).toBe(219525);
    expect(result.detectedItemCount).toBe(8);
    expect(result.detectedQtyTotal).toBe(8);
    expect(result.taxPaise).toBe(10976);
    expect(result.roundOffPaise).toBe(-1);
    expect(result.detectedGrandTotalPaise).toBe(230500);
  });

  it('recovers 8/8 items + exact ₹2,195.25 subtotal + derived ₹109.76 GST from real Truffles Tesseract OCR output', () => {
    const realTrufflesOcr = `
      Truffles
      Indira Nagar
      Order IND997859
      8 items (8 Qty)
      Name
      Qty Rate Amount
      Classic Chicken Steak 1 342.86 342.86
      BBQ Sauce
      1 0 0.00
      Minced | amb Steak 1 457.14 457.14
      BBQ Sauce 1 0 0.00
      Fiery Potato 1 190.48 190.48
      Italian Pasta Alfredo Veg Penne
      1 211.43 271.43
      Choco Mocha Frappe (400m])
      1 214.29 214.99
      Bulls Eye Eggless 1157.14 157.14
      Voodoo Spiced Prawns 1 347.62 347.62
      Sausages 1 214.29 214.29
      Sub Total 2,195.25
      CGST 2.5% on 2,195.25 5 ao
      SST 2.5% on 2,195.25 54 ho
      gill Total 2,305.01
      Bill Total (rounded L350)
      powered by www. dotpe.
    `;

    const result = parseReceiptText(realTrufflesOcr);
    expect(result.items).toHaveLength(8);
    expect(result.itemsSumPaise).toBe(219525);
    expect(result.detectedSubtotalPaise).toBe(219525);
    expect(result.itemsQtySum).toBe(8);
    expect(result.taxPaise).toBe(10976);
  });

  it('recovers 7/7 items + exact ₹1,824.00 subtotal + symmetric ₹88.20 GST from real Telugu Aromas v9 OCR output', () => {
    const realTeluguV9 = `
      No.Item
      Qty. Price Amount
      1 Mokkajonna 1 219.00 219.00
      Garelu (8 Pcs)
      2 Kothimeera 1 279.00 279.00
      Paneer Biryani
      3 Mix Non Veg 1 389.00 389.00
      Biryani
      4 Velluli Karam 1 389.00 389.00
      Royyala Pulav
      5 Konaseema 1 289.00 289.00
      Kodi Pulav
      6 Mineral Water 230.00 60.00
      , Apricot 1199.00 199.
      ) Sub
      Total Qty: 8 Total 1824.00
      CGST 2.5% 44 14
      SGST 2.5% 44.10
      Round off -0.20
      grand Total €1913 gq
      Visit again. . |
    `;

    const result = parseReceiptText(realTeluguV9);
    expect(result.items).toHaveLength(7);
    expect(result.itemsSumPaise).toBe(182400);
    expect(result.detectedSubtotalPaise).toBe(182400);
    expect(result.itemsQtySum).toBe(8);
    expect(result.taxPaise).toBe(8820);
    expect(result.missingSerials).toEqual([]);
  });

  it('blocks tax/subtotal OCR remnants from leaking into food list on noisy Table 10 OCR', () => {
    const realTable10 = `
      name oo atv | Rate Amount
      Veg Biryani Regula (g ores 1 (Basmati Rice)
      A | 249 229.00
      ndhra Paneer Biryani Regular (serves 1) (Basmé
      1 Rice)
      1279 279.00
      Chicken Masaledar Biryani (Basmati Rice)
      1 219 219.00
      Chicken Biryani Hat (Serves 1) (Basmati Rice)
      1 239 239.00
      Boneless Chicken (5 (4 pes)
      LF
      <4 Total 1,115.00 |
      ey on 1,115.00 27.88
      Gl £ 115.00 27
      2.5% on 1, 1.88
      Cast 2. 1,170. 75
    `;

    const result = parseReceiptText(realTable10);
    expect(result.items.every((i) => !/on 1|115\.00|cast|2\.5%/i.test(i.name))).toBe(true);
    expect(result.detectedSubtotalPaise).toBe(111500);
    expect(result.items.length).toBeGreaterThanOrEqual(4);
  });

  it('parses markdown-fenced AI JSON replies with string numbers and skips ₹0 add-ons', () => {
    const reply = [
      'Here is your bill:',
      '```json',
      JSON.stringify({
        items: [
          { name: 'Classic Chicken Steak', qty: '1', unitPrice: '342.86', lineTotal: '342.86', diet: 'non-veg' },
          { name: 'BBQ Sauce', qty: 1, unitPrice: 0, lineTotal: 0, diet: 'all' },
          { name: 'Bulls Eye Eggless', qty: 1, unitPrice: 157.14, lineTotal: 157.14, diet: 'veg' },
          { name: 'Choco Mocha Frappe', qty: 1, unitPrice: 214.29, lineTotal: 214.29, diet: 'all' },
        ],
        subtotal: '714.29',
        taxTotal: '35.72',
        roundOff: '-0.01',
        grandTotal: '750.00',
        totalQty: 3,
        discounts: [{ label: 'Card Off', amount: '50', scope: 'all' }],
      }),
      '```',
    ].join('\n');

    const parsed = parseStructuredBillJson(reply);
    expect(parsed).not.toBeNull();
    expect(parsed!.items).toHaveLength(3);
    expect(parsed!.items.map((i) => i.allocation)).toEqual(['non-veg', 'veg', 'all']);
    expect(parsed!.itemsSumPaise).toBe(71429);
    expect(parsed!.taxPaise).toBe(3572);
    expect(parsed!.roundOffPaise).toBe(-1);
    expect(parsed!.detectedGrandTotalPaise).toBe(75000);
    expect(parsed!.discounts[0]).toMatchObject({ label: 'Card Off', amountPaise: 5000, scope: 'all' });
  });
});

describe('diagnoseBillGap', () => {
  const fmt = (paise: number) => `₹${(paise / 100).toFixed(2)}`;

  it('explains why qty 2/3 (-₹219) is short and offers the matching dish qty bump + missed item prefill', () => {
    const gap = diagnoseBillGap({
      items: [
        { id: 'a', name: 'Chicken Masaledar Biryani', qty: 1, unitPricePaise: 22900, allocation: 'non-veg', included: true },
        { id: 'b', name: 'Veg Biryani Half', qty: 1, unitPricePaise: 21900, allocation: 'veg', included: true },
      ],
      detectedSubtotalPaise: 66700,
      detectedQtyTotal: 3,
      missingSerials: [],
      formatAmount: fmt,
    });

    expect(gap.kind).toBe('missing_items');
    expect(gap.missingQty).toBe(1);
    expect(gap.missingAmountPaise).toBe(21900);
    expect(gap.missingUnitPaise).toBe(21900);
    expect(gap.matchedItemId).toBe('b');
    expect(gap.matchedNewQty).toBe(2);
    expect(gap.reason).toContain('Veg Biryani Half');
    expect(gap.reason).toContain('₹219.00');
  });

  it('explains distinct missing dish prices when no existing dish matches', () => {
    const gap = diagnoseBillGap({
      items: [{ id: 'a', name: 'Paneer Tikka', qty: 1, unitPricePaise: 32000, allocation: 'veg', included: true }],
      detectedSubtotalPaise: 50000,
      detectedQtyTotal: 2,
      missingSerials: [],
      formatAmount: fmt,
    });

    expect(gap.kind).toBe('missing_items');
    expect(gap.matchedItemId).toBeNull();
    expect(gap.missingUnitPaise).toBe(18000);
    expect(gap.reason).toContain('₹180.00');
  });

  it('flags over-counted bills, qty-only mismatches, and returns ok when exact', () => {
    const over = diagnoseBillGap({
      items: [{ id: 'a', name: 'Naan', qty: 2, unitPricePaise: 10000, allocation: 'all', included: true }],
      detectedSubtotalPaise: 15000,
      detectedQtyTotal: null,
      missingSerials: [],
      formatAmount: fmt,
    });
    expect(over.kind).toBe('over_counted');
    expect(over.reason).toContain('₹50.00');

    const qtyOnly = diagnoseBillGap({
      items: [{ id: 'a', name: 'Naan', qty: 1, unitPricePaise: 10000, allocation: 'all', included: true }],
      detectedSubtotalPaise: null,
      detectedQtyTotal: 3,
      missingSerials: [],
      formatAmount: fmt,
    });
    expect(qtyOnly.kind).toBe('qty_only');
    expect(qtyOnly.reason).toContain('2 missed items');

    const ok = diagnoseBillGap({
      items: [{ id: 'a', name: 'Naan', qty: 2, unitPricePaise: 10000, allocation: 'all', included: true }],
      detectedSubtotalPaise: 20000,
      detectedQtyTotal: 2,
      missingSerials: [],
      formatAmount: fmt,
    });
    expect(ok.kind).toBe('ok');
  });
});
