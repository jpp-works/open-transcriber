import type { MetadataRoute } from "next";

// Search robots: only the landing page is indexed. The rest (sign-in, app and above all the demo,
// which creates a new copy on every visit) stays out.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: ["/$", "/pt$", "/en$", "/_next/"],
      disallow: "/",
    },
  };
}
