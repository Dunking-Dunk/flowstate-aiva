import { z } from "zod";

/** Shape of packs/vertical/<id>/catalog.json: the only source of prices, fares and specs. */
export const CatalogItemSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9]+([-_][a-z0-9]+)*$/, "use lowercase words joined by '-' or '_'"),
  label: z.string().min(1),
  price: z.number().int().nonnegative(), // whole rupees
  attrs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
});

export const CatalogFileSchema = z
  .strictObject({
    pack: z.enum(["ticketing", "tv-retail", "chennai-metro"]),
    demo: z.literal(true), // every name and price here is invented
    note: z.string().min(1),
    currency: z.literal("INR"),
    items: z.array(CatalogItemSchema).min(1),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    file.items.forEach((item, i) => {
      if (seen.has(item.id)) {
        ctx.addIssue({ code: "custom", message: `duplicate id "${item.id}"`, path: ["items", i, "id"] });
      }
      seen.add(item.id);
      // The payment step cannot charge 0, so a free item for sale would leave the order stuck.
      if (item.attrs.kind !== "addon" && item.price === 0) {
        ctx.addIssue({ code: "custom", message: `"${item.id}" is for sale and needs a price above 0`, path: ["items", i, "price"] });
      }
      if (item.attrs.stock !== undefined && typeof item.attrs.stock !== "boolean") {
        ctx.addIssue({ code: "custom", message: `"${item.id}": stock must be true or false`, path: ["items", i, "attrs"] });
      }
    });
  });

export type CatalogFile = z.infer<typeof CatalogFileSchema>;
