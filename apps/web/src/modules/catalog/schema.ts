import { z } from "zod";
import { ruleProblems } from "./rules";

/** Shape of packs/vertical/<id>/catalog.json: the only source of prices, fares and specs. */
export const CatalogItemSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9]+([-_][a-z0-9]+)*$/, "use lowercase words joined by '-' or '_'"),
  label: z.string().min(1),
  price: z.number().int().nonnegative(), // whole rupees
  attrs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
});

export const CatalogFileSchema = z
  .strictObject({
    pack: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
    demo: z.literal(true), // every name and price here is invented
    note: z.string().min(1),
    currency: z.literal("INR"),
    items: z.array(CatalogItemSchema).min(1),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    const codes = new Set<string>();
    file.items.forEach((item, i) => {
      if (seen.has(item.id)) {
        ctx.addIssue({ code: "custom", message: `duplicate id "${item.id}"`, path: ["items", i, "id"] });
      }
      seen.add(item.id);
      const code = item.attrs.barcode === undefined ? "" : String(item.attrs.barcode);
      if (code && codes.has(code)) ctx.addIssue({ code: "custom", message: `"${item.id}": barcode ${code} is already used by another item`, path: ["items", i, "attrs"] });
      if (code) codes.add(code);
      // The payment step cannot charge 0, so a free item for sale would leave the order stuck.
      if (item.attrs.kind !== "addon" && item.price === 0) {
        ctx.addIssue({ code: "custom", message: `"${item.id}" is for sale and needs a price above 0`, path: ["items", i, "price"] });
      }
      if (item.attrs.stock !== undefined && typeof item.attrs.stock !== "boolean") {
        ctx.addIssue({ code: "custom", message: `"${item.id}": stock must be true or false`, path: ["items", i, "attrs"] });
      }
      // Modifiers, hours and combos (modules/catalog/rules.ts): a wrong time or a combo of something that is not here is refused with the reason.
      for (const message of ruleProblems(item.id, item.attrs, (id) => file.items.find((x) => x.id === id)?.attrs)) {
        ctx.addIssue({ code: "custom", message, path: ["items", i, "attrs"] });
      }
    });
  });

export type CatalogFile = z.infer<typeof CatalogFileSchema>;
