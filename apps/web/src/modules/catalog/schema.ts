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
    pack: z.enum(["ticketing", "tv-retail"]),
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
    });
  });

export type CatalogFile = z.infer<typeof CatalogFileSchema>;
