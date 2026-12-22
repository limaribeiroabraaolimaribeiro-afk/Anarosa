import assert from "node:assert/strict";
import { serializePublicProduct } from "../_shared/storefront-serializer.ts";

Deno.test("variant galleries use only matching parent photos and never expose signed variant URLs", () => {
  const blue = "https://orgbling.s3.amazonaws.com/shop/blue?Signature=parent";
  const green = "https://example.com/green.jpg";
  const product = {
    id: "parent", bling_id: "101", name: "Bermuda", slug: "bermuda", price: 90,
    images: [{url: blue, source: "internal"}, {url: green, source: "external"}],
    metadata: {imageCache: {"0": {sourcePath: "/shop/blue", publicUrl: "https://example.com/cached-blue.jpg"}}},
  };
  const result = serializePublicProduct(product, [
    {id: "blue", bling_id: "102", name: "Azul M", color: "Azul", metadata: {images: ["https://orgbling.s3.amazonaws.com/shop/blue?Signature=child"]}},
    {id: "green", bling_id: "103", name: "Verde G", color: "Verde", metadata: {images: [green, green]}},
    {id: "unknown", bling_id: "104", name: "Cinza M", color: "Cinza", metadata: {images: ["https://evil.example/shop/blue"]}},
  ], [], [], null);
  assert.deepEqual(result.variants.map(v => v.images), [["https://example.com/cached-blue.jpg"], [green], []]);
  assert.deepEqual(result.images.map(i => i.url), ["https://example.com/cached-blue.jpg", green]);
});
